import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'crypto';
import mongoose from 'mongoose';
import jwt from 'jsonwebtoken';
import express from 'express';
import { MongoMemoryReplSet } from 'mongodb-memory-server';

process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-jwt-secret-key-for-unit-tests-only-32c';
process.env.FIELD_ENCRYPTION_SECRET =
  process.env.FIELD_ENCRYPTION_SECRET || '0123456789abcdef0123456789abcdef';
process.env.GIFTCARD_HMAC_SECRET =
  process.env.GIFTCARD_HMAC_SECRET || 'test-giftcard-hmac-secret-at-least-32-chars';
process.env.DISABLE_LOYALTY_QUEUE = 'true';
process.env.RAZORPAY_WEBHOOK_SECRET = 'test_webhook_secret_wallet_12345';

import { Permission, UserRole, DEFAULT_ROLE_PERMISSIONS } from '../../../packages/types/dist/index.js';
import { assertProductionWalletSecrets } from '../dist/utils/security.js';
import {
  inrToPaise,
  paiseToInr,
  generateGiftCardCode,
  formatGiftCardCode,
  normalizeGiftCardCode,
  verifyGiftCardCodeSyntax,
  computeGiftCardCodeHash,
  computePlanBonusPaise,
  validateTopupConstraints,
  planWalletSpend,
} from '../dist/services/walletService/rules.js';
import {
  getOrInitWalletSettings,
  updateWalletSettings,
  getOrCreateWallet,
  creditBonus,
  spend,
  spendReversal,
  freezeWallet,
  unfreezeWallet,
  topupStart,
  topupConfirmFromWebhook,
  sweepExpiredPendingTopups,
  holdForOrder,
  captureHold,
  releaseHold,
  sweepExpiredWalletHolds,
  purchaseGiftCardStart,
  activateGiftCardFromWebhook,
  revealGiftCardCode,
  issueGiftCardAtPosOrAdmin,
  redeemGiftCard,
  voidGiftCard,
  expireGiftCardsCron,
  requestRefund,
  approveRefundRequest,
  markRefundPaid,
  adjustWallet,
  expireBonusLotsCron,
  reconcileWalletsCron,
  requestPosWalletSpendOtp,
  verifyPosWalletSpendOtp,
  consumePosWalletSpendOtpToken,
} from '../dist/services/walletService/index.js';
import { runInTransaction } from '../dist/utils/transaction.js';
import {
  processPayment,
  createDirectBill,
  updateInvoice,
  eodSummary,
  billingCustomerLookup,
} from '../dist/controllers/billing.controller.js';
import { createOnlineOrder, verifyPaymentWebhook } from '../dist/controllers/onlineOrder.controller.js';
import { cancelOrder } from '../dist/controllers/order.controller.js';
import walletRoutes from '../dist/routes/wallet.routes.js';
import customerWalletRoutes from '../dist/routes/customerWallet.routes.js';

import { Branch } from '../dist/models/Branch.js';
import { Customer } from '../dist/models/Customer.js';
import { GiftCard } from '../dist/models/GiftCard.js';
import { Invoice } from '../dist/models/Invoice.js';
import { LoyaltyIncident } from '../dist/models/LoyaltyIncident.js';
import { LoyaltySettings } from '../dist/models/LoyaltySettings.js';
import { LoyaltyTransaction } from '../dist/models/LoyaltyTransaction.js';
import { MenuItem } from '../dist/models/MenuItem.js';
import { Order } from '../dist/models/Order.js';
import { Restaurant } from '../dist/models/Restaurant.js';
import { Wallet } from '../dist/models/Wallet.js';
import { WalletAdjustmentRequest } from '../dist/models/WalletAdjustmentRequest.js';
import { WalletBonusLot } from '../dist/models/WalletBonusLot.js';
import { WalletHold } from '../dist/models/WalletHold.js';
import { WalletRefundRequest } from '../dist/models/WalletRefundRequest.js';
import { WalletSettings } from '../dist/models/WalletSettings.js';
import { WalletTopup } from '../dist/models/WalletTopup.js';
import { WalletTopupPlan } from '../dist/models/WalletTopupPlan.js';
import { WalletTransaction } from '../dist/models/WalletTransaction.js';
import { redis } from '../dist/config/redis.js';

let replSet;
let mongoAvailable = true;

function mockRes() {
  return {
    statusCode: 200,
    body: null,
    status(c) {
      this.statusCode = c;
      return this;
    },
    json(d) {
      this.body = d;
      return this;
    },
  };
}

function makeCustomer(overrides) {
  const now = new Date();
  return Customer.create({
    firstVisitDate: now,
    lastVisitDate: now,
    referralCode: 'W' + crypto.randomBytes(4).toString('hex').toUpperCase(),
    ...overrides,
  });
}

function signWebhookPayload(payloadObj) {
  const raw = JSON.stringify(payloadObj);
  const sig = crypto
    .createHmac('sha256', process.env.RAZORPAY_WEBHOOK_SECRET)
    .update(raw)
    .digest('hex');
  return {
    rawBody: Buffer.from(raw),
    headers: { 'x-razorpay-signature': sig },
    body: payloadObj,
  };
}

test('Wallet & Gift Cards Suite', async (t) => {
  await t.test('Pure unit math: integer paise, gift card check char, HMAC, bonus, topup caps & FIFO spend order', () => {
    // 1. Paise conversions (floating-point binary artifact free)
    assert.equal(inrToPaise(19.99), 1999);
    assert.equal(inrToPaise(0.1 + 0.2), 30);
    assert.equal(inrToPaise(0), 0);
    assert.equal(paiseToInr(1999), 19.99);
    assert.throws(() => inrToPaise(NaN), /finite/);
    assert.throws(() => inrToPaise(Infinity), /finite/);

    // 2. Gift card code syntax, unambiguous charset & check char
    for (let i = 0; i < 20; i++) {
      const gc = generateGiftCardCode();
      assert.equal(gc.raw.length, 16);
      assert.match(gc.formatted, /^[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}$/);
      assert.equal(/[0OIL1]/.test(gc.raw), false, 'Ambiguous char found in generated code');
      assert.equal(verifyGiftCardCodeSyntax(gc.formatted), true);
      assert.equal(verifyGiftCardCodeSyntax(gc.raw.toLowerCase()), true);
      // Corrupt check character
      const badChar = gc.raw[15] === 'A' ? 'B' : 'A';
      assert.equal(verifyGiftCardCodeSyntax(gc.raw.slice(0, 15) + badChar), false);
    }

    assert.equal(formatGiftCardCode('ABCDEFGHJKMNPQRS'), 'ABCD-EFGH-JKMN-PQRS');
    assert.equal(normalizeGiftCardCode('abcd efgh-jkmn-pqrs'), 'ABCDEFGHJKMNPQRS');

    // 3. HMAC determinism & secret separation
    const h1 = computeGiftCardCodeHash('ABCDEFGHJKMNPQRS', 'secret_one_123456');
    const h2 = computeGiftCardCodeHash('ABCDEFGHJKMNPQRS', 'secret_one_123456');
    const h3 = computeGiftCardCodeHash('ABCDEFGHJKMNPQRS', 'secret_two_123456');
    assert.equal(h1, h2);
    assert.notEqual(h1, h3);

    // 4. Bonus calculation (flat vs percent)
    assert.equal(computePlanBonusPaise({ amountPaise: 100000, plan: { bonusPaise: 15000, bonusPercent: null } }), 15000);
    assert.equal(computePlanBonusPaise({ amountPaise: 100000, plan: { bonusPaise: null, bonusPercent: 12 } }), 12000);

    // 5. Top-up constraints
    const validTopup = validateTopupConstraints({
      amountPaise: 50000,
      bonusPaise: 5000,
      currentBalancePaise: 100000,
      todayCustomerTopupPaise: 0,
      isCounter: false,
      isCustomAmount: true,
      settings: {
        walletEnabled: true,
        minTopupINR: 100,
        maxTopupPerTransactionINR: 10000,
        maxTopupPerDayINR: 20000,
        maxWalletBalanceINR: 20000,
        allowCustomTopupAmount: true,
      },
    });
    assert.equal(validTopup.ok, true);

    const belowMin = validateTopupConstraints({
      amountPaise: 5000, // ₹50 < ₹100 min
      bonusPaise: 0,
      currentBalancePaise: 0,
      todayCustomerTopupPaise: 0,
      isCounter: false,
      isCustomAmount: true,
      settings: {
        walletEnabled: true,
        minTopupINR: 100,
        maxTopupPerTransactionINR: 10000,
        maxTopupPerDayINR: 20000,
        maxWalletBalanceINR: 20000,
        allowCustomTopupAmount: true,
      },
    });
    assert.equal(belowMin.ok, false);
    assert.equal(belowMin.code, 'BELOW_MIN_TOPUP');

    // 6. Strict spend order: Bonus (soonest expiry first, null last) -> Gift -> Paid
    const now = new Date('2026-06-01T10:00:00Z');
    const spent = planWalletSpend({
      amountPaise: 35000, // ₹350
      paidPaise: 50000,
      giftPaise: 10000,
      bonusPaise: 15000,
      heldPaise: 0,
      activeLots: [
        { _id: 'lot-null', remainingPaise: 5000, expiresAt: null, earnedAt: new Date('2026-05-01T00:00:00Z') },
        { _id: 'lot-later', remainingPaise: 6000, expiresAt: new Date('2026-06-20T00:00:00Z'), earnedAt: new Date('2026-05-02T00:00:00Z') },
        { _id: 'lot-soon', remainingPaise: 4000, expiresAt: new Date('2026-06-05T00:00:00Z'), earnedAt: new Date('2026-05-03T00:00:00Z') },
      ],
      now,
    });
    assert.equal(spent.ok, true);
    assert.deepEqual(spent.plan.deltas, { bonus: -15000, gift: -10000, paid: -10000 });
    assert.equal(spent.plan.consumed[0].lotId, 'lot-soon');
    assert.equal(spent.plan.consumed[1].lotId, 'lot-later');
    assert.equal(spent.plan.consumed[2].lotId, 'lot-null');
    assert.equal(spent.plan.consumed[3].bucket, 'GIFT');
    assert.equal(spent.plan.consumed[4].bucket, 'PAID');
  });

  await t.test('Startup production check requires GIFTCARD_HMAC_SECRET and permissions map properly', () => {
    const prevEnv = process.env.NODE_ENV;
    const prevSecret = process.env.GIFTCARD_HMAC_SECRET;
    try {
      process.env.NODE_ENV = 'production';
      delete process.env.GIFTCARD_HMAC_SECRET;
      assert.throws(() => assertProductionWalletSecrets(), /GIFTCARD_HMAC_SECRET/);

      process.env.GIFTCARD_HMAC_SECRET = 'short';
      assert.throws(() => assertProductionWalletSecrets(), /min 16 chars/);

      process.env.GIFTCARD_HMAC_SECRET = 'valid-production-hmac-secret-12345';
      assert.doesNotThrow(() => assertProductionWalletSecrets());
    } finally {
      process.env.NODE_ENV = prevEnv;
      process.env.GIFTCARD_HMAC_SECRET = prevSecret;
    }

    assert.equal(DEFAULT_ROLE_PERMISSIONS[UserRole.OWNER].includes(Permission.WALLET_MANAGE), true);
    assert.equal(DEFAULT_ROLE_PERMISSIONS[UserRole.OWNER].includes(Permission.WALLET_APPROVE), true);
    assert.equal(DEFAULT_ROLE_PERMISSIONS[UserRole.MANAGER].includes(Permission.WALLET_TOPUP), true);
    assert.equal(DEFAULT_ROLE_PERMISSIONS[UserRole.WAITER].includes(Permission.WALLET_REFUND), false);
    assert.equal(DEFAULT_ROLE_PERMISSIONS[UserRole.WAITER].includes(Permission.WALLET_APPROVE), false);
    assert.equal(DEFAULT_ROLE_PERMISSIONS[UserRole.MANAGER].includes(Permission.WALLET_APPROVE), false);
  });

  try {
    replSet = await MongoMemoryReplSet.create({ replSet: { count: 1, storageEngine: 'wiredTiger' } });
    await mongoose.connect(replSet.getUri());
    await Promise.all([
      WalletSettings.init(),
      Wallet.init(),
      WalletBonusLot.init(),
      WalletTransaction.init(),
      WalletTopupPlan.init(),
      WalletTopup.init(),
      WalletHold.init(),
      GiftCard.init(),
      WalletRefundRequest.init(),
      WalletAdjustmentRequest.init(),
      LoyaltyIncident.init(),
      Customer.init(),
      Order.init(),
      Invoice.init(),
    ]);
  } catch (err) {
    mongoAvailable = false;
    console.warn('[wallet-giftcards.test] MongoMemoryReplSet unavailable:', err?.message);
    return;
  }

  let restaurantId;
  let branchId;
  let otherRestaurantId;
  let ownerUserId;
  let managerUserId;
  let cashierUserId;
  let menuItemId;

  await t.test('Seed fixtures (WalletSettings default false -> enabled for feature tests)', async () => {
    ownerUserId = new mongoose.Types.ObjectId();
    managerUserId = new mongoose.Types.ObjectId();
    cashierUserId = new mongoose.Types.ObjectId();

    const rest = await Restaurant.create({
      name: 'Bhojan Wallet Bistro',
      address: 'Connaught Place, Delhi',
      contactNumber: '9876543210',
      ownerId: ownerUserId,
    });
    restaurantId = rest._id;
    const otherRest = await Restaurant.create({
      name: 'Other Tenant Bistro',
      address: 'Mumbai',
      contactNumber: '9811111111',
      ownerId: new mongoose.Types.ObjectId(),
    });
    otherRestaurantId = otherRest._id;

    const branch = await Branch.create({
      restaurantId,
      name: 'Main Branch',
      address: 'CP',
      city: 'Delhi',
      pincode: '110001',
      phone: '9876543210',
      invoicePrefix: 'MAIN',
      isDefault: true,
    });
    branchId = branch._id;

    await LoyaltySettings.create({ restaurantId, isEnabled: true, pointsPerRupee: 0.1, minRedeemPoints: 10 });
    const item = await MenuItem.create({
      restaurantId,
      branchId,
      categoryId: new mongoose.Types.ObjectId(),
      name: 'Paneer Tikka',
      priceINR: 500,
      gstSlab: 5,
      isVeg: true,
      variants: [{ name: 'Regular', priceINR: 500, isDefault: true }],
    });
    menuItemId = item._id;

    // Default WalletSettings must start disabled
    const defSettings = await getOrInitWalletSettings(restaurantId.toString());
    assert.equal(defSettings.walletEnabled, false);
    assert.equal(defSettings.giftCardsEnabled, false);
  });

  await t.test('Disabled regression: walletEnabled=false rejects topup/giftcard and returns wallet.enabled=false on lookup', async () => {
    const cust = await makeCustomer({ restaurantId, phone: '9111111101', name: 'Disabled Test' });
    try {
      await assert.rejects(
        () =>
          topupStart({
            restaurantId: restaurantId.toString(),
            customerId: cust._id.toString(),
            amountINR: 500,
            method: 'CASH',
            idempotencyKey: 'dis_1',
          }),
        (err) => err?.errorCode === 'WALLET_DISABLED'
      );

      const req = {
        params: { phone: '9111111101' },
        query: {},
        user: { restaurantId: restaurantId.toString(), branchId: branchId.toString() },
      };
      const res = mockRes();
      await billingCustomerLookup(req, res, (e) => {
        throw e;
      });
      assert.equal(res.statusCode, 200);
      assert.equal(res.body.wallet.enabled, false);
    } finally {
      // Enable wallet and gift cards for subsequent tests
      await updateWalletSettings(restaurantId.toString(), {
        walletEnabled: true,
        giftCardsEnabled: true,
        maxWalletBalanceINR: 5000,
        maxTopupPerTransactionINR: 4000,
        maxTopupPerDayINR: 6000,
        minTopupINR: 100,
        walletSpendOtpThresholdINR: 500,
        refundApprovalThresholdINR: 500,
        adjustmentApprovalThresholdINR: 500,
        maxManualAdjustmentINR: 3000,
        earnPointsOnWalletSpend: false,
      });
    }
  });

  await t.test('Top-ups: webhook replay, mismatch incident, balance cap overrun incident, late EXPIRED capture & plan perCustomerLimit race', async () => {
    const cust = await makeCustomer({ restaurantId, phone: '9111111102', name: 'Topup Cust' });
    const plan = await WalletTopupPlan.create({
      restaurantId,
      name: 'Load 1000 Get 200',
      amountPaise: 100000,
      bonusPaise: 20000,
      bonusExpiryDays: 30,
      perCustomerLimit: 1,
      isActive: true,
    });

    // Parallel topupStart against perCustomerLimit=1: only 1 succeeds!
    const [r1, r2] = await Promise.allSettled([
      topupStart({
        restaurantId: restaurantId.toString(),
        customerId: cust._id.toString(),
        planId: plan._id.toString(),
        method: 'RAZORPAY',
        idempotencyKey: 'top_race_1',
      }),
      topupStart({
        restaurantId: restaurantId.toString(),
        customerId: cust._id.toString(),
        planId: plan._id.toString(),
        method: 'RAZORPAY',
        idempotencyKey: 'top_race_2',
      }),
    ]);
    const okTopups = [r1, r2].filter((r) => r.status === 'fulfilled').map((r) => r.value);
    assert.equal(okTopups.length, 1);
    const createdTopup = okTopups[0].topup;
    assert.equal(createdTopup.amountPaise, 100000);
    assert.equal(createdTopup.bonusPaise, 20000);

    // 1. Mismatch captured amount -> WALLET_TOPUP_MISMATCH incident, no credit!
    const mismatchPayload = signWebhookPayload({
      event: 'payment.captured',
      payload: {
        payment: {
          entity: {
            id: 'pay_mismatch_1',
            amount: 50000,
            order_id: createdTopup.razorpayOrderId,
            notes: { kind: 'WALLET_TOPUP', topup_id: createdTopup._id.toString() },
          },
        },
      },
    });
    const mRes = mockRes();
    await verifyPaymentWebhook(mismatchPayload, mRes, (e) => {
      throw e;
    });
    assert.equal(mRes.statusCode, 200);
    const mismatchInc = await LoyaltyIncident.findOne({ restaurantId, topupId: createdTopup._id, kind: 'WALLET_TOPUP_MISMATCH' });
    assert.ok(mismatchInc);
    const wAfterMismatch = await Wallet.findOne({ restaurantId, customerId: cust._id });
    assert.equal(wAfterMismatch?.paidPaise || 0, 0);

    // 2. Valid webhook + parallel replay: credits ₹1000 paid + ₹200 bonus EXACTLY once
    const validPayload = {
      event: 'payment.captured',
      payload: {
        payment: {
          entity: {
            id: 'pay_ok_1',
            amount: 100000,
            order_id: createdTopup.razorpayOrderId,
            notes: { kind: 'WALLET_TOPUP', topup_id: createdTopup._id.toString() },
          },
        },
      },
    };
    await Promise.all([
      verifyPaymentWebhook(signWebhookPayload(validPayload), mockRes(), (e) => {
        throw e;
      }),
      verifyPaymentWebhook(signWebhookPayload(validPayload), mockRes(), (e) => {
        throw e;
      }),
    ]);
    const wAfterOk = await Wallet.findOne({ restaurantId, customerId: cust._id });
    assert.equal(wAfterOk.paidPaise, 100000);
    assert.equal(wAfterOk.bonusPaise, 20000);
    const txs = await WalletTransaction.find({ restaurantId, customerId: cust._id });
    assert.equal(txs.length, 2); // TOPUP + BONUS

    // 3. Late webhook on EXPIRED topup + balance cap overrun -> still credits & records BOTH incidents!
    const customTop = await topupStart({
      restaurantId: restaurantId.toString(),
      customerId: cust._id.toString(),
      amountINR: 3500, // 1200 + 3500 = 4700 <= 5000 max at initiation
      method: 'RAZORPAY',
      idempotencyKey: 'top_expired_overrun',
    });
    // Push wallet up by ₹500 before webhook settles so webhook crosses 5000 cap
    await creditBonus({
      restaurantId: restaurantId.toString(),
      customerId: cust._id.toString(),
      bonusPaise: 50000,
      idempotencyKey: 'top_fill_before_webhook',
    });
    await WalletTopup.updateOne({ _id: customTop.topup._id }, { $set: { status: 'EXPIRED' } });
    const confirmLate = await topupConfirmFromWebhook({
      topupId: customTop.topup._id.toString(),
      capturedAmountPaise: 350000,
      razorpayPaymentId: 'pay_late_over',
    });
    assert.equal(confirmLate.confirmed, true);
    assert.equal(confirmLate.incidentCreated, true);
    const lateInc = await LoyaltyIncident.findOne({ restaurantId, topupId: customTop.topup._id, kind: 'WALLET_LATE_CAPTURE' });
    const overrunInc = await LoyaltyIncident.findOne({ restaurantId, topupId: customTop.topup._id, kind: 'WALLET_BALANCE_CAP_OVERRUN' });
    assert.ok(lateInc);
    assert.ok(overrunInc);
    const wFinal = await Wallet.findOne({ restaurantId, customerId: cust._id });
    assert.equal(wFinal.paidPaise, 450000);
  });

  await t.test('Spend: bucket order, concurrency race, OTP threshold & replay, transaction rollback, cancelOrder & updateInvoice', async () => {
    const cust = await makeCustomer({ restaurantId, phone: '9111111103', name: 'Spend Race' });
    await topupStart({
      restaurantId: restaurantId.toString(),
      branchId: branchId.toString(),
      customerId: cust._id.toString(),
      amountINR: 800,
      method: 'CASH',
      collectedByUserId: cashierUserId.toString(),
      idempotencyKey: 'sp_cash_800',
    });
    await creditBonus({
      restaurantId: restaurantId.toString(),
      customerId: cust._id.toString(),
      bonusPaise: 20000,
      expiresAt: new Date(Date.now() + 86400_000),
      reason: 'Welcome bonus',
      idempotencyKey: 'sp_bonus_200',
    });

    // Total available = ₹1000 (₹200 bonus + ₹800 paid). Two parallel ₹800 spends -> only 1 succeeds
    const [s1, s2] = await Promise.allSettled([
      spend({
        restaurantId: restaurantId.toString(),
        customerId: cust._id.toString(),
        amountPaise: 80000,
        orderId: new mongoose.Types.ObjectId(),
        channel: 'POS',
        idempotencyKey: 'race_sp_1',
      }),
      spend({
        restaurantId: restaurantId.toString(),
        customerId: cust._id.toString(),
        amountPaise: 80000,
        orderId: new mongoose.Types.ObjectId(),
        channel: 'POS',
        idempotencyKey: 'race_sp_2',
      }),
    ]);
    const won = [s1, s2].filter((x) => x.status === 'fulfilled');
    const lost = [s1, s2].filter((x) => x.status === 'rejected');
    assert.equal(won.length, 1);
    assert.equal(lost.length, 1);
    const wNow = await Wallet.findOne({ restaurantId, customerId: cust._id });
    assert.equal(wNow.bonusPaise, 0);
    assert.equal(wNow.paidPaise, 20000); // ₹200 left

    // Top up again for POS OTP + DirectPOS + Cancel + Edit tests
    await topupStart({
      restaurantId: restaurantId.toString(),
      branchId: branchId.toString(),
      customerId: cust._id.toString(),
      amountINR: 2000,
      method: 'CASH',
      collectedByUserId: cashierUserId.toString(),
      idempotencyKey: 'sp_cash_2000',
    });

    // EOD summary check includes walletCashTopupINR (800 + 2000 = 2800)
    const eodReq = { query: {}, headers: {}, user: { restaurantId: restaurantId.toString(), branchId: branchId.toString(), role: UserRole.WAITER } };
    const eodRes = mockRes();
    await eodSummary(eodReq, eodRes, (e) => {
      throw e;
    });
    assert.equal(eodRes.body.walletTopupsCashINR, 2800);

    // Spend above threshold (500) without OTP fails at createDirectBill
    const noOtpRes = mockRes();
    let capturedErr = null;
    await createDirectBill(
      {
        headers: {},
        body: {
          orderType: 'TAKEAWAY',
          items: [{ menuItemId: menuItemId.toString(), name: 'Paneer Tikka', quantity: 2, priceAtOrderTime: 500, gstSlab: 5 }],
          paymentMode: 'WALLET',
          amountPaidINR: 1000,
          walletAmountINR: 1000,
          customerPhone: '9111111103',
          customerName: cust.name,
        },
        user: { restaurantId: restaurantId.toString(), branchId: branchId.toString(), userId: cashierUserId.toString(), role: UserRole.WAITER },
      },
      noOtpRes,
      (err) => {
        capturedErr = err;
      }
    );
    assert.equal(capturedErr?.statusCode ?? noOtpRes.statusCode, 400);
    assert.equal(capturedErr?.errorCode ?? noOtpRes.body?.errorCode, 'WALLET_OTP_REQUIRED');

    // Request OTP (returns generated message even when SMS gateway is unconfigured in test env)
    const otpReq = await requestPosWalletSpendOtp({
      restaurantId: restaurantId.toString(),
      customerPhone: '9111111103',
      amountINR: 1000,
    });
    assert.equal(typeof otpReq.sent, 'boolean');
    await assert.rejects(
      () =>
        verifyPosWalletSpendOtp({
          restaurantId: restaurantId.toString(),
          customerPhone: '9111111103',
          amountINR: 1000,
          otp: '000000',
        }),
      (err) => err?.errorCode === 'INVALID_OTP'
    );
    await assert.rejects(
      () =>
        consumePosWalletSpendOtpToken({
          restaurantId: restaurantId.toString(),
          customerId: cust._id.toString(),
          requiredAmountPaise: 100000,
          token: 'forged-or-replayed-token',
        }),
      (err) => err?.errorCode === 'WALLET_OTP_INVALID'
    );
    // Amount mismatch OTP token rejected + single-use replay rejected
    const lowAmtOtpTok = jwt.sign(
      {
        type: 'wallet_spend_otp',
        jti: crypto.randomUUID(),
        restaurantId: restaurantId.toString(),
        customerId: cust._id.toString(),
        amountPaise: 50000,
      },
      process.env.JWT_SECRET,
      { expiresIn: '5m' }
    );
    await assert.rejects(
      () =>
        consumePosWalletSpendOtpToken({
          restaurantId: restaurantId.toString(),
          customerId: cust._id.toString(),
          requiredAmountPaise: 100000,
          token: lowAmtOtpTok,
        }),
      (err) => err?.errorCode === 'WALLET_OTP_AMOUNT_MISMATCH'
    );
    const unregisteredOtpTok = jwt.sign(
      {
        type: 'wallet_spend_otp',
        jti: crypto.randomUUID(),
        restaurantId: restaurantId.toString(),
        customerId: cust._id.toString(),
        amountPaise: 100000,
      },
      process.env.JWT_SECRET,
      { expiresIn: '5m' }
    );
    await assert.rejects(
      () =>
        consumePosWalletSpendOtpToken({
          restaurantId: restaurantId.toString(),
          customerId: cust._id.toString(),
          requiredAmountPaise: 100000,
          token: unregisteredOtpTok,
        }),
      (err) => err?.errorCode === 'WALLET_OTP_REPLAYED'
    );

    // Create direct bill <= threshold (₹500) without OTP -> succeeds!
    const okPosRes = mockRes();
    await createDirectBill(
      {
        headers: {},
        body: {
          orderType: 'TAKEAWAY',
          items: [{ menuItemId: menuItemId.toString(), name: 'Paneer Tikka', quantity: 1, priceAtOrderTime: 500, gstSlab: 5 }],
          paymentMode: 'WALLET',
          amountPaidINR: 500,
          walletAmountINR: 500,
          customerPhone: '9111111103',
          customerName: cust.name,
          idempotencyKey: 'dir_wallet_500',
        },
        user: { restaurantId: restaurantId.toString(), branchId: branchId.toString(), userId: cashierUserId.toString(), role: UserRole.WAITER },
      },
      okPosRes,
      (e) => {
        throw e;
      }
    );
    assert.equal(okPosRes.statusCode, 201);
    const dirOrderId = okPosRes.body.invoice.orderId.toString();
    const dirInvId = okPosRes.body.invoice._id.toString();
    assert.equal(okPosRes.body.invoice.walletPaidINR, 500);

    // Cancel an OPEN wallet-paid order restores wallet spend via cancelOrder
    const openWalletOrder = await Order.create({
      restaurantId,
      branchId,
      orderNumber: 'ONL-CAN-WAL',
      orderType: 'DELIVERY',
      status: 'OPEN',
      waiterId: cashierUserId,
      waiterName: 'Online Order',
      tableId: new mongoose.Types.ObjectId(),
      tableNumber: 'ONLINE',
      items: [{ menuItemId, name: 'Paneer Tikka', quantity: 1, priceAtOrderTime: 300, gstSlab: 0 }],
      customerId: cust._id,
      customerPhone: '9111111103',
      customerName: cust.name,
      paymentStatus: 'PAID',
      paymentMode: 'WALLET',
    });
    const balBeforeCancel = (await Wallet.findOne({ restaurantId, customerId: cust._id })).paidPaise;
    await spend({
      restaurantId: restaurantId.toString(),
      customerId: cust._id.toString(),
      amountPaise: 30000,
      orderId: openWalletOrder._id,
      channel: 'ONLINE',
    });
    const canRes = mockRes();
    await cancelOrder(
      {
        query: {},
        headers: {},
        params: { id: openWalletOrder._id.toString() },
        body: { reason: 'Customer changed mind' },
        user: { restaurantId: restaurantId.toString(), userId: ownerUserId.toString(), role: UserRole.OWNER },
      },
      canRes,
      (e) => {
        throw e;
      }
    );
    assert.equal(canRes.statusCode, 200);
    const revTx = await WalletTransaction.findOne({
      restaurantId,
      orderId: openWalletOrder._id,
      type: 'SPEND_REVERSAL',
    });
    assert.ok(revTx);
    assert.equal((await Wallet.findOne({ restaurantId, customerId: cust._id })).paidPaise, balBeforeCancel);

    // Compensation rollback test on standalone session=null when post-debit fails
    const balBeforeFail = (await Wallet.findOne({ restaurantId, customerId: cust._id })).paidPaise;
    const failOrderId = new mongoose.Types.ObjectId();
    await spend({
      restaurantId: restaurantId.toString(),
      customerId: cust._id.toString(),
      amountPaise: 30000,
      orderId: failOrderId,
      channel: 'POS',
      session: null,
    });
    await spendReversal({
      restaurantId: restaurantId.toString(),
      orderId: failOrderId,
      reason: 'Invoice write failed rollback',
      session: null,
    });
    const balAfterRollback = (await Wallet.findOne({ restaurantId, customerId: cust._id })).paidPaise;
    assert.equal(balAfterRollback, balBeforeFail);

    // Verify edit invoice downward credits difference back (real menu item price: 2x ₹200 -> 1x ₹200)
    const snackItem = await MenuItem.create({
      restaurantId,
      branchId,
      categoryId: new mongoose.Types.ObjectId(),
      name: 'Masala Papad',
      priceINR: 200,
      gstSlab: 0,
      isVeg: true,
      variants: [{ name: 'Regular', priceINR: 200, isDefault: true }],
    });
    const inv2Res = mockRes();
    await createDirectBill(
      {
        headers: {},
        body: {
          orderType: 'TAKEAWAY',
          items: [{ menuItemId: snackItem._id.toString(), name: 'Masala Papad', quantity: 2, priceAtOrderTime: 200, gstSlab: 0 }],
          paymentMode: 'WALLET',
          amountPaidINR: 400,
          walletAmountINR: 400,
          customerPhone: '9111111103',
          customerName: cust.name,
          idempotencyKey: 'dir_edit_400',
        },
        user: { restaurantId: restaurantId.toString(), branchId: branchId.toString(), userId: cashierUserId.toString(), role: UserRole.WAITER },
      },
      inv2Res,
      (e) => {
        throw e;
      }
    );
    assert.equal(inv2Res.statusCode, 201, JSON.stringify(inv2Res.body));
    const editInvId = inv2Res.body.invoice._id.toString();
    const balBeforeEdit = (await Wallet.findOne({ restaurantId, customerId: cust._id })).paidPaise;
    const updRes = mockRes();
    await updateInvoice(
      {
        headers: {},
        query: {},
        params: { id: editInvId },
        body: {
          paymentMode: 'WALLET',
          payments: [{ mode: 'WALLET', amountINR: 200 }],
          amountPaidINR: 200,
          items: [{ menuItemId: snackItem._id.toString(), name: 'Masala Papad', quantity: 1, priceAtOrderTime: 200, gstSlab: 0 }],
        },
        user: { restaurantId: restaurantId.toString(), userId: ownerUserId.toString(), role: UserRole.OWNER },
      },
      updRes,
      (e) => {
        throw e;
      }
    );
    assert.equal(updRes.statusCode, 200, JSON.stringify(updRes.body));
    const balAfterEdit = (await Wallet.findOne({ restaurantId, customerId: cust._id })).paidPaise;
    assert.equal(balAfterEdit - balBeforeEdit, 20000); // ₹200 credited back
    assert.ok(dirInvId);
  });

  await t.test('Online checkout: full WALLET, split WALLET+RAZORPAY (<₹1 blocked), hold capture, payment.failed release, sweep & late shortfall', async () => {
    const cust = await makeCustomer({ restaurantId, phone: '9111111104', name: 'Online Wallet' });
    await topupStart({
      restaurantId: restaurantId.toString(),
      customerId: cust._id.toString(),
      amountINR: 1500,
      method: 'CASH',
      collectedByUserId: cashierUserId.toString(),
      idempotencyKey: 'onl_cash_1500',
    });

    const onlineCustToken = jwt.sign(
      { customerId: cust._id.toString(), restaurantId: restaurantId.toString(), phone: '9111111104', type: 'customer' },
      process.env.JWT_SECRET,
      { expiresIn: '1h' }
    );

    // 1. Reject split leaving < ₹1 for Razorpay
    const minErrRes = mockRes();
    let minErr = null;
    await createOnlineOrder(
      {
        headers: { authorization: `Bearer ${onlineCustToken}` },
        body: {
          restaurantId: restaurantId.toString(),
          items: [{ menuItemId: menuItemId.toString(), name: 'Paneer Tikka', quantity: 1, priceAtOrderTime: 500 }],
          customerName: cust.name,
          customerPhone: '9111111104',
          paymentMode: 'RAZORPAY',
          walletAmountINR: 499.5,
        },
      },
      minErrRes,
      (e) => {
        minErr = e;
      }
    );
    assert.equal(minErr?.statusCode ?? minErrRes.statusCode, 400);

    // 2. Full wallet checkout completes without Razorpay order!
    const fullRes = mockRes();
    await createOnlineOrder(
      {
        headers: { authorization: `Bearer ${onlineCustToken}` },
        body: {
          restaurantId: restaurantId.toString(),
          items: [{ menuItemId: menuItemId.toString(), name: 'Paneer Tikka', quantity: 1, priceAtOrderTime: 500 }],
          customerName: cust.name,
          customerPhone: '9111111104',
          paymentMode: 'WALLET',
          walletAmountINR: 500,
        },
      },
      fullRes,
      (e) => {
        throw e;
      }
    );
    assert.equal(fullRes.statusCode, 200);
    assert.equal(fullRes.body.paymentMode, 'WALLET');
    assert.equal(fullRes.body.razorpayOrderId, undefined);

    // Remaining available = ₹1000. Place split hold ₹600 + Razorpay ₹400 on a ₹1000 order:
    const ord = await Order.create({
      restaurantId,
      branchId,
      orderNumber: 'ONL-SPLIT-1',
      orderType: 'DELIVERY',
      status: 'OPEN',
      waiterId: cashierUserId,
      waiterName: 'Online Order',
      tableId: new mongoose.Types.ObjectId(),
      tableNumber: 'ONLINE',
      items: [{ menuItemId, name: 'Paneer Tikka', quantity: 2, priceAtOrderTime: 500, gstSlab: 0 }],
      customerId: cust._id,
      customerPhone: '9111111104',
      customerName: cust.name,
      paymentStatus: 'PENDING',
      razorpayOrderId: 'rzp_ord_split_1',
    });
    await holdForOrder({
      restaurantId: restaurantId.toString(),
      customerId: cust._id.toString(),
      orderId: ord._id.toString(),
      amountPaise: 60000,
    });
    assert.equal((await Wallet.findOne({ restaurantId, customerId: cust._id })).heldPaise, 60000);

    // Simulate payment.failed webhook -> releases hold cleanly
    await verifyPaymentWebhook(
      signWebhookPayload({
        event: 'payment.failed',
        payload: {
          payment: {
            entity: {
              id: 'pay_fail_split',
              order_id: 'rzp_ord_split_1',
              notes: { kind: 'FOOD_ORDER', order_id: ord._id.toString() },
            },
          },
        },
      }),
      mockRes(),
      (e) => {
        throw e;
      }
    );
    assert.equal((await Wallet.findOne({ restaurantId, customerId: cust._id })).heldPaise, 0);

    // Hold again -> expire sweep -> spend ₹900 elsewhere -> late capture records WALLET_HOLD_SHORTFALL without failing
    const ord2 = await Order.create({
      restaurantId,
      branchId,
      orderNumber: 'ONL-SPLIT-2',
      orderType: 'DELIVERY',
      status: 'OPEN',
      waiterId: cashierUserId,
      waiterName: 'Online Order',
      tableId: new mongoose.Types.ObjectId(),
      tableNumber: 'ONLINE',
      items: [{ menuItemId, name: 'Paneer Tikka', quantity: 2, priceAtOrderTime: 500, gstSlab: 0 }],
      customerId: cust._id,
      customerPhone: '9111111104',
      customerName: cust.name,
      paymentStatus: 'PENDING',
      razorpayOrderId: 'rzp_ord_split_2',
    });
    const h2 = await holdForOrder({
      restaurantId: restaurantId.toString(),
      customerId: cust._id.toString(),
      orderId: ord2._id.toString(),
      amountPaise: 60000,
    });
    await WalletHold.updateOne({ _id: h2.hold._id }, { $set: { expiresAt: new Date(Date.now() - 60000) } });
    const swept = await sweepExpiredWalletHolds();
    assert.equal(swept.expiredCount >= 1, true);

    // Drain ₹900 from ₹1000 wallet -> leaving ₹100
    await spend({
      restaurantId: restaurantId.toString(),
      customerId: cust._id.toString(),
      amountPaise: 90000,
      orderId: new mongoose.Types.ObjectId(),
      channel: 'POS',
      idempotencyKey: 'drain_900',
    });

    // Late capture for ₹600 hold when only ₹100 exists -> absorbs ₹500 shortfall as WALLET_HOLD_SHORTFALL
    const capRes = await captureHold({
      restaurantId: restaurantId.toString(),
      orderId: ord2._id.toString(),
    });
    assert.equal(capRes.captured, true);
    assert.equal(capRes.spentPaise, 10000);
    assert.equal(capRes.incidentCreated, true);
    const shortInc = await LoyaltyIncident.findOne({ restaurantId, orderId: ord2._id, kind: 'WALLET_HOLD_SHORTFALL' });
    assert.ok(shortInc);
    assert.equal(shortInc.shortfallINR, 500);
  });

  await t.test('Gift Cards: parallel redeem race, 5-fail 1h lockout, neutral error, cap overrun stays ACTIVE, no plaintext in DB/logs', async () => {
    const cust = await makeCustomer({ restaurantId, phone: '9111111105', name: 'GC Cust' });
    const otherCust = await makeCustomer({ restaurantId, phone: '9111111106', name: 'GC Thief' });

    // Intercept console.log/error/warn to verify plaintext gift card code is NEVER logged
    const capturedLogs = [];
    const origLog = console.log;
    const origErr = console.error;
    console.log = (...args) => capturedLogs.push(args.join(' '));
    console.error = (...args) => capturedLogs.push(args.join(' '));

    try {
      // Purchase & activate online -> one-time reveal
      const pStart = await purchaseGiftCardStart({
        restaurantId: restaurantId.toString(),
        purchaserCustomerId: cust._id.toString(),
        amountINR: 1000,
        recipient: { name: 'Friend', phone: '9999998888', message: 'Happy Bday' },
        idempotencyKey: 'gc_buy_1',
      });
      await activateGiftCardFromWebhook({
        giftCardId: pStart.giftCard._id.toString(),
        capturedAmountPaise: 100000,
        razorpayPaymentId: 'pay_gc_1',
      });
      const revealed = await revealGiftCardCode({
        restaurantId: restaurantId.toString(),
        customerId: cust._id.toString(),
        giftCardId: pStart.giftCard._id.toString(),
      });
      assert.equal(verifyGiftCardCodeSyntax(revealed.code), true);
      // Second reveal must fail 410 ALREADY_REVEALED
      await assert.rejects(
        () =>
          revealGiftCardCode({
            restaurantId: restaurantId.toString(),
            customerId: cust._id.toString(),
            giftCardId: pStart.giftCard._id.toString(),
          }),
        (err) => err?.errorCode === 'ALREADY_REVEALED'
      );

      // Verify NO plaintext code stored anywhere on GiftCard or WalletTransaction
      const rawCardDoc = await GiftCard.findById(pStart.giftCard._id).lean();
      assert.equal(JSON.stringify(rawCardDoc).includes(revealed.code.replace(/-/g, '')), false);

      // Parallel redeem race -> only ONE succeeds
      const [g1, g2] = await Promise.allSettled([
        redeemGiftCard({
          restaurantId: restaurantId.toString(),
          customerId: cust._id.toString(),
          code: revealed.code,
          ip: '10.0.0.1',
          idempotencyKey: 'gc_red_1',
        }),
        redeemGiftCard({
          restaurantId: restaurantId.toString(),
          customerId: otherCust._id.toString(),
          code: revealed.code,
          ip: '10.0.0.2',
          idempotencyKey: 'gc_red_2',
        }),
      ]);
      assert.equal([g1, g2].filter((x) => x.status === 'fulfilled').length, 1);
      assert.equal([g1, g2].filter((x) => x.status === 'rejected').length, 1);

      // Attacker 5 failed redemptions -> 429 GIFTCARD_LOCKED + neutral INVALID_CODE on 1..5
      for (let i = 0; i < 5; i++) {
        await assert.rejects(
          () =>
            redeemGiftCard({
              restaurantId: restaurantId.toString(),
              customerId: otherCust._id.toString(),
              code: 'BAD0-CODE-XXXX-YYYY',
              ip: '192.168.1.99',
              idempotencyKey: `gc_bad_${i}`,
            }),
          (err) => err?.errorCode === 'INVALID_CODE'
        );
      }
      await assert.rejects(
        () =>
          redeemGiftCard({
            restaurantId: restaurantId.toString(),
            customerId: otherCust._id.toString(),
            code: revealed.code,
            ip: '192.168.1.99',
            idempotencyKey: 'gc_locked_6',
          }),
        (err) => err?.errorCode === 'GIFTCARD_LOCKED'
      );

      // Voided card cannot be redeemed; over-maxWalletBalanceINR leaves card ACTIVE!
      await topupStart({
        restaurantId: restaurantId.toString(),
        customerId: cust._id.toString(),
        amountINR: 1000,
        method: 'CASH',
        collectedByUserId: cashierUserId.toString(),
        idempotencyKey: 'gc_cap_seed_1000',
      });
      const issued = await issueGiftCardAtPosOrAdmin({
        restaurantId: restaurantId.toString(),
        channel: 'POS',
        amountINR: 4500,
        recipient: { name: 'VIP', phone: '9888888888' },
        paymentMode: 'CASH',
        actorUserId: cashierUserId.toString(),
        idempotencyKey: 'gc_pos_4500',
      });
      await assert.rejects(
        () =>
          redeemGiftCard({
            restaurantId: restaurantId.toString(),
            customerId: cust._id.toString(), // cust has >= ₹1000 -> + ₹4500 > 5000 max
            code: issued.code,
            ip: '10.0.0.3',
            idempotencyKey: 'gc_over_cap',
          }),
        (err) => err?.errorCode === 'GIFTCARD_WOULD_EXCEED_WALLET_LIMIT'
      );
      const stillActive = await GiftCard.findById(issued.giftCard._id);
      assert.equal(stillActive.status, 'ACTIVE');

      await voidGiftCard({
        restaurantId: restaurantId.toString(),
        giftCardId: issued.giftCard._id.toString(),
        reason: 'Issued by mistake',
      });
      const thirdCust = await makeCustomer({ restaurantId, phone: '9111111199', name: 'GC Void Check' });
      await assert.rejects(
        () =>
          redeemGiftCard({
            restaurantId: restaurantId.toString(),
            customerId: thirdCust._id.toString(),
            code: issued.code,
            ip: '10.0.0.4',
            idempotencyKey: 'gc_void_red',
          }),
        (err) => err?.errorCode === 'INVALID_CODE'
      );

      // Ensure logs never printed the plaintext codes
      const allLogStr = capturedLogs.join('\n');
      assert.equal(allLogStr.includes(revealed.code), false);
      assert.equal(allLogStr.includes(issued.code), false);
    } finally {
      console.log = origLog;
      console.error = origErr;
    }
  });

  await t.test('Bonus expiry idempotency, reconciliation mismatch detection, refund self-approval block, freeze & cross-tenant isolation', async () => {
    const cust = await makeCustomer({ restaurantId, phone: '9111111107', name: 'Ops Cust' });
    await topupStart({
      restaurantId: restaurantId.toString(),
      customerId: cust._id.toString(),
      amountINR: 1200,
      method: 'CASH',
      collectedByUserId: cashierUserId.toString(),
      idempotencyKey: 'ops_cash_1200',
    });
    const bon = await creditBonus({
      restaurantId: restaurantId.toString(),
      customerId: cust._id.toString(),
      bonusPaise: 30000,
      expiresAt: new Date(Date.now() - 3600_000), // already expired
      idempotencyKey: 'ops_exp_300',
    });

    // Bonus expiry cron runs twice -> idempotent
    const expLot = await WalletBonusLot.findOne({ sourceTxId: bon.tx._id });
    await expireBonusLotsCron(new Date());
    await expireBonusLotsCron(new Date());
    const wExp = await Wallet.findOne({ restaurantId, customerId: cust._id });
    assert.equal(wExp.bonusPaise, 0);
    assert.equal((await WalletBonusLot.findById(expLot._id)).status, 'EXPIRED');

    // Refund request > threshold (₹600 > ₹500): CANNOT exceed paidPaise, and creator CANNOT approve own request!
    await assert.rejects(
      () =>
        requestRefund({
          restaurantId: restaurantId.toString(),
          customerId: cust._id.toString(),
          amountINR: 2000,
          payoutMode: 'CASH',
          reason: 'Try over paid balance',
          actorUserId: managerUserId.toString(),
          idempotencyKey: 'ref_over',
        }),
      (err) => err?.errorCode === 'EXCEEDS_REFUNDABLE_PAID_BALANCE'
    );

    const refReq = await requestRefund({
      restaurantId: restaurantId.toString(),
      customerId: cust._id.toString(),
      amountINR: 600,
      payoutMode: 'UPI_MANUAL',
      reason: 'Customer relocating',
      actorUserId: managerUserId.toString(),
      idempotencyKey: 'ref_600',
    });
    assert.equal(refReq.requiresApproval, true);
    await assert.rejects(
      () =>
        approveRefundRequest({
          restaurantId: restaurantId.toString(),
          requestId: refReq.request._id.toString(),
          approverUserId: managerUserId.toString(),
        }),
      (err) => err?.errorCode === 'SELF_APPROVAL_FORBIDDEN'
    );
    await approveRefundRequest({
      restaurantId: restaurantId.toString(),
      requestId: refReq.request._id.toString(),
      approverUserId: ownerUserId.toString(),
    });
    await markRefundPaid({
      restaurantId: restaurantId.toString(),
      requestId: refReq.request._id.toString(),
      actorUserId: ownerUserId.toString(),
      payoutRef: 'UTR123456',
    });
    assert.equal((await Wallet.findOne({ restaurantId, customerId: cust._id })).paidPaise, 60000);

    // Freeze blocks spend, allows adjust/reversal
    await freezeWallet({ restaurantId: restaurantId.toString(), customerId: cust._id.toString(), reason: 'Chargeback check' });
    await assert.rejects(
      () =>
        spend({
          restaurantId: restaurantId.toString(),
          customerId: cust._id.toString(),
          amountPaise: 10000,
          orderId: new mongoose.Types.ObjectId(),
          channel: 'POS',
        }),
      (err) => err?.errorCode === 'WALLET_FROZEN'
    );
    await adjustWallet({
      restaurantId: restaurantId.toString(),
      customerId: cust._id.toString(),
      bucket: 'PAID',
      amountINR: 100, // <= 500 threshold -> auto approved even when frozen
      reason: 'Fee waived',
      actorUserId: ownerUserId.toString(),
      idempotencyKey: 'adj_frozen_100',
    });
    assert.equal((await Wallet.findOne({ restaurantId, customerId: cust._id })).paidPaise, 70000);
    await unfreezeWallet({ restaurantId: restaurantId.toString(), customerId: cust._id.toString() });

    // Reconciliation detects mismatch WITHOUT auto-mutating balance
    await Wallet.updateOne({ restaurantId, customerId: cust._id }, { $set: { bonusPaise: 12345 } });
    const rec = await reconcileWalletsCron();
    assert.equal(rec.incidentsCreated >= 1, true);
    const wRec = await Wallet.findOne({ restaurantId, customerId: cust._id });
    assert.equal(wRec.bonusPaise, 12345, 'Reconciliation must NOT silently mutate corrupted balance');

    // Cross-tenant isolation via Express customer router
    const otherCust = await makeCustomer({ restaurantId: otherRestaurantId, phone: '9111111108', name: 'Other Co' });
    const custToken = jwt.sign(
      { customerId: cust._id.toString(), restaurantId: restaurantId.toString(), phone: cust.phone, type: 'customer' },
      process.env.JWT_SECRET,
      { expiresIn: '1h' }
    );
    const app = express();
    app.use(express.json());
    app.use('/api/customer', customerWalletRoutes.default || customerWalletRoutes);
    app.use('/api/wallet', walletRoutes.default || walletRoutes);
    const server = app.listen(0);
    try {
      const port = server.address().port;
      // Customer gets ONLY own restaurant wallet
      const wResp = await fetch(`http://127.0.0.1:${port}/api/customer/wallet`, {
        headers: { Authorization: `Bearer ${custToken}` },
      });
      assert.equal(wResp.status, 200);
      const wJson = await wResp.json();
      assert.equal(wJson.wallet.paidINR, 700);

      const waiterToken = jwt.sign(
        {
          userId: cashierUserId.toString(),
          restaurantId: restaurantId.toString(),
          role: UserRole.WAITER,
          permissions: DEFAULT_ROLE_PERMISSIONS[UserRole.WAITER],
        },
        process.env.JWT_SECRET,
        { expiresIn: '1h', issuer: 'bhojantech-api', audience: 'bhojantech-web' }
      );
      const sumResp = await fetch(`http://127.0.0.1:${port}/api/wallet/summary`, {
        headers: { Authorization: `Bearer ${waiterToken}` },
      });
      assert.equal(sumResp.status, 403);

      // Owner of restaurant A cannot read customer of restaurant B
      const ownerToken = jwt.sign(
        {
          userId: ownerUserId.toString(),
          restaurantId: restaurantId.toString(),
          role: UserRole.OWNER,
          permissions: DEFAULT_ROLE_PERMISSIONS[UserRole.OWNER],
        },
        process.env.JWT_SECRET,
        { expiresIn: '1h', issuer: 'bhojantech-api', audience: 'bhojantech-web' }
      );
      const crossResp = await fetch(`http://127.0.0.1:${port}/api/wallet/customers/${otherCust._id.toString()}`, {
        headers: { Authorization: `Bearer ${ownerToken}` },
      });
      assert.equal(crossResp.status, 404);
    } finally {
      server.close();
    }
  });

  await t.after(async () => {
    await mongoose.disconnect().catch(() => {});
    if (replSet) await replSet.stop().catch(() => {});
    if (redis && typeof redis.disconnect === 'function') {
      try {
        redis.disconnect();
      } catch {
        // ignore
      }
    }
  });
});
