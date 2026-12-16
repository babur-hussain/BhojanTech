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
process.env.DISABLE_LOYALTY_QUEUE = 'true';
process.env.RAZORPAY_WEBHOOK_SECRET = 'test_webhook_secret_coupons_12345';

import { Permission, UserRole, DEFAULT_ROLE_PERMISSIONS } from '../../../packages/types/dist/index.js';
import { evaluateCoupon } from '../dist/services/couponEngine/rules.js';
import { computeDiscountPipeline } from '../dist/services/discountPipeline.js';
import {
  captureReservedCoupon,
  generateUniqueCouponCodes,
  releaseOrReverseCoupon,
  reserveOrCommitCoupon,
  resolveAndEvaluateCoupon,
  sweepExpiredCouponReservations,
} from '../dist/services/couponEngine/index.js';
import { computeGSTBreakup } from '../dist/utils/gst.js';
import { runInTransaction } from '../dist/utils/transaction.js';
import { processPayment, updateInvoice } from '../dist/controllers/billing.controller.js';
import { cancelOrder } from '../dist/controllers/order.controller.js';
import { verifyPaymentWebhook } from '../dist/controllers/onlineOrder.controller.js';
import billingRoutes from '../dist/routes/billing.routes.js';
import customerCouponRoutes from '../dist/routes/customerCoupon.routes.js';
import { Coupon } from '../dist/models/Coupon.js';
import { CouponCode } from '../dist/models/CouponCode.js';
import { CouponCustomerUsage } from '../dist/models/CouponCustomerUsage.js';
import { CouponRedemption } from '../dist/models/CouponRedemption.js';
import { Customer } from '../dist/models/Customer.js';
import { Invoice } from '../dist/models/Invoice.js';
import { LoyaltyIncident } from '../dist/models/LoyaltyIncident.js';
import { LoyaltySettings } from '../dist/models/LoyaltySettings.js';
import { MenuItem } from '../dist/models/MenuItem.js';
import { Order } from '../dist/models/Order.js';
import { Restaurant } from '../dist/models/Restaurant.js';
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
  return Customer.create({ firstVisitDate: now, lastVisitDate: now, ...overrides });
}

function makeCoupon(overrides = {}) {
  return {
    _id: new mongoose.Types.ObjectId(),
    name: 'Test Promo',
    isActive: true,
    codeMode: 'SHARED',
    code: 'SAVE20',
    type: 'PERCENT',
    value: 20,
    maxDiscountINR: null,
    validFrom: new Date('2026-01-01T00:00:00Z'),
    validTo: new Date('2027-01-01T00:00:00Z'),
    totalUsageLimit: null,
    perCustomerLimit: null,
    usageCount: 0,
    audience: { type: 'ALL', tiers: [], segments: [], customerIds: [] },
    requiresCustomer: false,
    stacking: { withTierDiscount: false, withPointsRedemption: true },
    ...overrides,
  };
}

test('Coupons Engine Suite', async (t) => {
  await t.test('Pure evaluateCoupon covers all reason codes, caps, BOGO, IST midnight window, and audiences', () => {
    const now = new Date('2026-06-15T12:00:00.000Z'); // Monday 17:30 IST
    const baseOrder = {
      branchId: 'b1',
      channel: 'POS',
      orderType: 'DINE_IN',
      subtotalINR: 1000,
      lines: [
        { menuItemId: 'm1', categoryId: 'c1', name: 'Margherita', quantity: 2, lineTotalINR: 600 },
        { menuItemId: 'm2', categoryId: 'c2', name: 'Coke', quantity: 2, lineTotalINR: 400 },
      ],
    };

    assert.equal(evaluateCoupon(null, baseOrder, null, now).reasonCode, 'NOT_FOUND');
    assert.equal(evaluateCoupon(makeCoupon({ isActive: false }), baseOrder, null, now).reasonCode, 'INACTIVE');
    assert.equal(evaluateCoupon(makeCoupon({ validFrom: new Date('2026-12-01T00:00:00Z') }), baseOrder, null, now).reasonCode, 'NOT_STARTED');
    assert.equal(evaluateCoupon(makeCoupon({ validTo: new Date('2026-05-01T00:00:00Z') }), baseOrder, null, now).reasonCode, 'EXPIRED');
    assert.equal(evaluateCoupon(makeCoupon({ branchIds: ['b2'] }), baseOrder, null, now).reasonCode, 'WRONG_BRANCH');
    assert.equal(evaluateCoupon(makeCoupon({ conditions: { channels: ['ONLINE'] } }), baseOrder, null, now).reasonCode, 'WRONG_CHANNEL');
    assert.equal(evaluateCoupon(makeCoupon({ conditions: { orderTypes: ['DELIVERY'] } }), baseOrder, null, now).reasonCode, 'WRONG_ORDER_TYPE');

    // Midnight crossing window 22:00 - 02:00 IST: 17:30 IST outside, 23:30 IST (18:00Z) & 01:00 IST (19:30Z) inside
    const midnightCoupon = makeCoupon({ conditions: { timeFrom: '22:00', timeTo: '02:00' } });
    assert.equal(evaluateCoupon(midnightCoupon, baseOrder, null, now).reasonCode, 'OUTSIDE_TIME_WINDOW');
    assert.equal(evaluateCoupon(midnightCoupon, baseOrder, null, new Date('2026-06-15T18:00:00.000Z')).eligible, true);
    assert.equal(evaluateCoupon(midnightCoupon, baseOrder, null, new Date('2026-06-15T19:30:00.000Z')).eligible, true);

    // Day of week IST (Mon = 1)
    assert.equal(evaluateCoupon(makeCoupon({ conditions: { daysOfWeek: [0, 6] } }), baseOrder, null, now).reasonCode, 'OUTSIDE_TIME_WINDOW');
    assert.equal(evaluateCoupon(makeCoupon({ conditions: { daysOfWeek: [1] } }), baseOrder, null, now).eligible, true);

    assert.equal(evaluateCoupon(makeCoupon({ conditions: { minBillINR: 1500 } }), baseOrder, null, now).reasonCode, 'MIN_BILL_NOT_MET');
    assert.equal(evaluateCoupon(makeCoupon({ applicability: { categoryIds: ['c99'] } }), baseOrder, null, now).reasonCode, 'NO_ELIGIBLE_ITEMS');
    assert.equal(evaluateCoupon(makeCoupon({ requiresCustomer: true }), baseOrder, null, now).reasonCode, 'CUSTOMER_REQUIRED');
    assert.equal(evaluateCoupon(makeCoupon({ audience: { type: 'NEW_CUSTOMERS' } }), baseOrder, { customerId: 'u1', paidVisitsCount: 2 }, now).reasonCode, 'NEW_CUSTOMERS_ONLY');
    assert.equal(evaluateCoupon(makeCoupon({ audience: { type: 'NEW_CUSTOMERS' } }), baseOrder, { customerId: 'u1', paidVisitsCount: 0 }, now).eligible, true);
    assert.equal(evaluateCoupon(makeCoupon({ audience: { type: 'NEW_CUSTOMERS' } }), baseOrder, null, now).eligible, true);

    assert.equal(evaluateCoupon(makeCoupon({ audience: { type: 'TIERS', tiers: ['GOLD'] } }), baseOrder, { customerId: 'u1', tier: 'BRONZE' }, now).reasonCode, 'AUDIENCE_MISMATCH');
    assert.equal(evaluateCoupon(makeCoupon({ audience: { type: 'SEGMENTS', segments: ['VIP'] } }), baseOrder, { customerId: 'u1', segment: 'NEW' }, now).reasonCode, 'AUDIENCE_MISMATCH');
    assert.equal(evaluateCoupon(makeCoupon({ audience: { type: 'SPECIFIC_CUSTOMERS', customerIds: ['u2'] } }), baseOrder, { customerId: 'u1' }, now).reasonCode, 'AUDIENCE_MISMATCH');
    assert.equal(evaluateCoupon(makeCoupon({ totalUsageLimit: 5, usageCount: 5 }), baseOrder, null, now).reasonCode, 'USAGE_LIMIT_REACHED');
    assert.equal(evaluateCoupon(makeCoupon({ perCustomerLimit: 1 }), baseOrder, { customerId: 'u1', customerUsageCount: 1 }, now).reasonCode, 'CUSTOMER_LIMIT_REACHED');
    assert.equal(evaluateCoupon(makeCoupon({ stacking: { withTierDiscount: false } }), { ...baseOrder, hasTierDiscount: true }, null, now).reasonCode, 'NOT_STACKABLE');
    assert.equal(evaluateCoupon(makeCoupon({ _id: 'c1' }), { ...baseOrder, alreadyAppliedCouponId: 'c2' }, null, now).reasonCode, 'ALREADY_APPLIED');

    // PERCENT with maxDiscountINR cap
    const pctCap = evaluateCoupon(makeCoupon({ type: 'PERCENT', value: 50, maxDiscountINR: 150 }), baseOrder, null, now);
    assert.equal(pctCap.discountINR, 150);

    // FLAT capped to eligible lines (only c2 = 400)
    const flatCap = evaluateCoupon(
      makeCoupon({ type: 'FLAT', value: 500, applicability: { categoryIds: ['c2'] } }),
      baseOrder,
      null,
      now
    );
    assert.equal(flatCap.discountINR, 400);

    // BOGO SAME_CATEGORY multiple groups picking cheapest units at 50% off
    const bogoOrder = {
      channel: 'POS',
      orderType: 'DINE_IN',
      subtotalINR: 1000,
      lines: [
        { menuItemId: 'p1', categoryId: 'pizza', name: 'Expensive Pizza', quantity: 2, lineTotalINR: 600 }, // 300 each
        { menuItemId: 'p2', categoryId: 'pizza', name: 'Cheap Pizza', quantity: 2, lineTotalINR: 400 }, // 200 each
      ],
    };
    const bogoRes = evaluateCoupon(
      makeCoupon({
        type: 'BOGO',
        value: 0,
        bogo: { buyQty: 1, getQty: 1, getDiscountPercent: 50, scope: 'SAME_CATEGORY', freeUnitRule: 'CHEAPEST' },
      }),
      bogoOrder,
      null,
      now
    );
    // 4 items in same category -> 2 complete (1+1) groups -> 2 cheapest units (₹200, ₹200) @ 50% = ₹200
    assert.equal(bogoRes.eligible, true);
    assert.equal(bogoRes.discountINR, 200);
  });

  await t.test('Pure discountPipeline ordering & GST breakup consistency (including BOGO)', () => {
    const settings = {
      isEnabled: true,
      pointsPerRupeeRedemption: 10,
      minimumRedemptionPoints: 50,
      maxRedemptionPercent: 50,
      tierDiscountStacksWithPoints: true,
    };

    // Case 1: Best-of (coupon 120 vs tier 10% of 1000 = 100) -> coupon wins, tier dropped
    const p1 = computeDiscountPipeline({
      subtotalINR: 1000,
      coupon: {
        couponId: 'c1',
        evaluation: { eligible: true, discountINR: 120, allocations: [], reasonCode: 'ELIGIBLE', reasonMessage: '' },
        stacking: { withTierDiscount: false, withPointsRedemption: true },
      },
      tierDiscountPercent: 10,
      applyTierDiscount: true,
      requestedRedeemPoints: 4000, // 50% of (1000 - 120) = 440 -> max 4400 pts
      customerAvailableBalance: 5000,
      customerExists: true,
      loyaltySettings: settings,
    });
    assert.equal(p1.couponDiscountINR, 120);
    assert.equal(p1.tierDiscountINR, 0);
    assert.equal(p1.droppedDiscount, 'TIER');
    assert.equal(p1.maxRedeemablePoints, 4400);
    assert.equal(p1.pointsDiscountINR, 400);
    assert.equal(p1.totalDiscountINR, 520);

    // Case 2: Tier wins over smaller coupon when withTierDiscount = false
    const p2 = computeDiscountPipeline({
      subtotalINR: 1000,
      coupon: {
        couponId: 'c1',
        evaluation: { eligible: true, discountINR: 80, allocations: [], reasonCode: 'ELIGIBLE', reasonMessage: '' },
        stacking: { withTierDiscount: false, withPointsRedemption: false },
      },
      tierDiscountPercent: 15,
      applyTierDiscount: true,
      customerAvailableBalance: 5000,
      loyaltySettings: settings,
    });
    assert.equal(p2.couponDiscountINR, 0);
    assert.equal(p2.tierDiscountINR, 150);
    assert.equal(p2.droppedDiscount, 'COUPON');
    assert.equal(p2.maxRedeemablePoints, 4250); // coupon was dropped so points aren't blocked

    // Case 3: Stacking withTierDiscount = true applies tier on remaining subtotal (1000 - 200 = 800 * 10% = 80)
    const p3 = computeDiscountPipeline({
      subtotalINR: 1000,
      coupon: {
        couponId: 'c1',
        evaluation: { eligible: true, discountINR: 200, allocations: [], reasonCode: 'ELIGIBLE', reasonMessage: '' },
        stacking: { withTierDiscount: true, withPointsRedemption: false },
      },
      tierDiscountPercent: 10,
      applyTierDiscount: true,
      requestedRedeemPoints: 100,
      customerAvailableBalance: 500,
      loyaltySettings: settings,
    });
    assert.equal(p3.couponDiscountINR, 200);
    assert.equal(p3.tierDiscountINR, 80);
    assert.ok(p3.redemptionError);
    assert.equal(p3.totalDiscountINR, 280);

    // GST consistency check with BOGO coupon vs without
    const lines = [
      { name: 'Pasta', quantity: 2, unitPrice: 300, gstSlab: 5, lineTotal: 600, hsnCode: '9963' },
      { name: 'Drink', quantity: 1, unitPrice: 100, gstSlab: 18, lineTotal: 100, hsnCode: '9963' },
    ];
    const noDiscGst = computeGSTBreakup(lines, 0);
    const noDiscTotal = +noDiscGst.reduce((s, g) => s + g.total, 0).toFixed(2);
    assert.ok(Math.abs(noDiscTotal - 700) < 0.05);

    const bogoGst = computeGSTBreakup(lines, 300); // BOGO Pasta free (-₹300 flat on ₹700 subtotal)
    const bogoTotal = +bogoGst.reduce((s, g) => s + g.total, 0).toFixed(2);
    assert.ok(Math.abs(bogoTotal - 400) < 0.05);
  });

  await t.test('Permission.COUPON_MANAGE granted to roles with SETTINGS_MANAGE', () => {
    for (const role of Object.values(UserRole)) {
      const perms = DEFAULT_ROLE_PERMISSIONS[role] || [];
      if (perms.includes(Permission.SETTINGS_MANAGE)) {
        assert.ok(perms.includes(Permission.COUPON_MANAGE));
      }
    }
  });

  // ── DB Integration Tests (MongoMemoryReplSet) ───────────────────────────────
  try {
    replSet = await MongoMemoryReplSet.create({
      replSet: { count: 1 },
      instanceOpts: [{ launchTimeout: 30000 }],
    });
    await mongoose.connect(replSet.getUri());
    await Promise.all([
      Coupon.init(),
      CouponCode.init(),
      CouponCustomerUsage.init(),
      CouponRedemption.init(),
      Invoice.init(),
    ]);
  } catch {
    mongoAvailable = false;
  }

  t.after(async () => {
    if (mongoose.connection.readyState !== 0) await mongoose.disconnect();
    if (replSet) await replSet.stop();
    try {
      redis.disconnect();
    } catch {
      // ignore
    }
  });

  if (!mongoAvailable) return;

  await t.test('Concurrency: totalUsageLimit, perCustomerLimit, and UNIQUE codes cannot be overspent in parallel', async () => {
    const restaurantId = new mongoose.Types.ObjectId();
    const shared = await Coupon.create({
      restaurantId,
      name: 'Flash 2',
      codeMode: 'SHARED',
      code: 'FLASH2',
      type: 'FLAT',
      value: 50,
      totalUsageLimit: 2,
      perCustomerLimit: 1,
    });

    const customers = await Promise.all(
      [1, 2, 3, 4].map((i) =>
        makeCustomer({
          restaurantId,
          phone: `984444440${i}`,
          name: `Cust ${i}`,
          referralCode: `FL0000${i}`,
        })
      )
    );

    // 4 parallel attempts for limit 2
    const results = await Promise.allSettled(
      customers.map((c) =>
        reserveOrCommitCoupon({
          restaurantId,
          coupon: shared,
          code: 'FLASH2',
          customerId: c._id,
          orderId: new mongoose.Types.ObjectId(),
          channel: 'POS',
          discountINR: 50,
          mode: 'COMMIT',
        })
      )
    );
    const okCount = results.filter((r) => r.status === 'fulfilled').length;
    assert.equal(okCount, 2);
    const updatedShared = await Coupon.findById(shared._id);
    assert.equal(updatedShared.usageCount, 2);

    // Per-customer limit race for same customer (limit 1, 4 parallel orders on unlimited total coupon)
    const perCustCoupon = await Coupon.create({
      restaurantId,
      name: 'Once Per Cust',
      codeMode: 'SHARED',
      code: 'ONCE1',
      type: 'FLAT',
      value: 50,
      totalUsageLimit: null,
      perCustomerLimit: 1,
    });
    const r2 = await Promise.allSettled(
      [1, 2, 3, 4].map(() =>
        reserveOrCommitCoupon({
          restaurantId,
          coupon: perCustCoupon,
          code: 'ONCE1',
          customerId: customers[0]._id,
          orderId: new mongoose.Types.ObjectId(),
          channel: 'POS',
          discountINR: 50,
          mode: 'COMMIT',
        })
      )
    );
    assert.equal(r2.filter((r) => r.status === 'fulfilled').length, 1);

    // UNIQUE code single-use under parallel attempts + unambiguous charset check
    const uniquePromo = await Coupon.create({
      restaurantId,
      name: 'Unique Pool',
      codeMode: 'UNIQUE',
      type: 'FLAT',
      value: 100,
      perCustomerLimit: null,
    });
    const codes = await generateUniqueCouponCodes({ restaurantId, couponId: uniquePromo._id, count: 5 });
    assert.equal(codes.length, 5);
    for (const c of codes) {
      assert.equal(c.code.length, 8);
      assert.equal(/[0O1IL]/.test(c.code), false);
    }
    const targetCode = codes[0];
    const r3 = await Promise.allSettled(
      [1, 2, 3].map(() =>
        reserveOrCommitCoupon({
          restaurantId,
          coupon: uniquePromo,
          codeId: targetCode._id,
          code: targetCode.code,
          orderId: new mongoose.Types.ObjectId(),
          channel: 'POS',
          discountINR: 100,
          mode: 'COMMIT',
        })
      )
    );
    assert.equal(r3.filter((r) => r.status === 'fulfilled').length, 1);
  });

  await t.test('Transaction rollback, standalone compensation, idempotency, cancelOrder release & edited invoice rejection', async () => {
    const restaurantId = new mongoose.Types.ObjectId();
    const branchId = new mongoose.Types.ObjectId();
    await Restaurant.create({
      _id: restaurantId,
      name: 'Tx Rest',
      slug: `tx-rest-${Date.now()}`,
      ownerId: new mongoose.Types.ObjectId(),
    });
    const coupon = await Coupon.create({
      restaurantId,
      name: 'Min 500 Off 100',
      codeMode: 'SHARED',
      code: 'MIN500',
      type: 'FLAT',
      value: 100,
      conditions: { minBillINR: 500 },
      totalUsageLimit: 10,
      perCustomerLimit: 5,
    });
    const cust = await makeCustomer({
      restaurantId,
      phone: '9855555555',
      name: 'Tx User',
      referralCode: 'TX555555',
    });

    // Failed transaction rolls back coupon usage
    const failOrderId = new mongoose.Types.ObjectId();
    await assert.rejects(() =>
      runInTransaction(async (session) => {
        await reserveOrCommitCoupon({
          restaurantId,
          coupon,
          code: 'MIN500',
          customerId: cust._id,
          orderId: failOrderId,
          channel: 'POS',
          discountINR: 100,
          mode: 'COMMIT',
          session,
        });
        throw new Error('Simulated invoice write failure');
      })
    );
    const cAfterFail = await Coupon.findById(coupon._id);
    assert.equal(cAfterFail.usageCount, 0);

    // Real pay via processPayment, duplicate pay idempotent, edit rejected when below minBillINR, cancel releases
    const catId = new mongoose.Types.ObjectId();
    const mi = await MenuItem.create({
      restaurantId,
      name: 'Thali',
      categoryId: catId,
      isAvailable: true,
      gstSlab: 5,
      variants: [{ name: 'Regular', priceINR: 300 }],
    });
    const order = await Order.create({
      restaurantId,
      branchId,
      tableId: new mongoose.Types.ObjectId(),
      tableNumber: 'T2',
      waiterId: new mongoose.Types.ObjectId(),
      waiterName: 'Waiter',
      items: [{ menuItemId: mi._id, name: 'Thali', quantity: 2, priceAtOrderTime: 300, gstSlab: 5, sentToKitchen: true }],
      totalAmountINR: 600,
      status: 'OPEN',
    });

    const payReq = {
      user: { restaurantId: restaurantId.toString(), userId: new mongoose.Types.ObjectId().toString(), role: 'OWNER', name: 'Owner' },
      body: {
        orderId: order._id.toString(),
        paymentMode: 'CASH',
        customerPhone: '9855555555',
        customerName: 'Tx User',
        couponCode: 'MIN500',
      },
    };
    const payRes = mockRes();
    await processPayment(payReq, payRes);
    assert.equal(payRes.statusCode, 201);
    assert.equal(payRes.body.invoice.couponSnapshot.discountINR, 100);
    assert.equal(payRes.body.invoice.grandTotalINR, 500);

    // Duplicate pay is idempotent
    const dupRes = mockRes();
    await processPayment(payReq, dupRes);
    assert.equal(dupRes.statusCode, 200);
    const cAfterPay = await Coupon.findById(coupon._id);
    assert.equal(cAfterPay.usageCount, 1);

    // Edited invoice dropping below minBillINR (qty 1 = ₹300 < 500) is rejected with 400
    const editRes = mockRes();
    await updateInvoice(
      {
        params: { id: payRes.body.invoice._id.toString() },
        user: payReq.user,
        body: {
          paymentMode: 'CASH',
          items: [{ menuItemId: mi._id.toString(), quantity: 1 }],
        },
      },
      editRes
    );
    assert.equal(editRes.statusCode, 400);
    assert.equal(editRes.body.reasonCode, 'MIN_BILL_NOT_MET');

    // Reversal releases coupon usage & per-customer count
    const revOut = await releaseOrReverseCoupon({
      restaurantId,
      orderId: order._id,
      reason: 'Cancelled',
      targetStatus: 'REVERSED',
    });
    assert.equal(revOut.released, true);
    const cAfterRev = await Coupon.findById(coupon._id);
    assert.equal(cAfterRev.usageCount, 0);

    // cancelOrder also releases RESERVED/APPLIED coupon
    const openOrder = await Order.create({
      restaurantId,
      branchId,
      tableId: new mongoose.Types.ObjectId(),
      tableNumber: 'T3',
      waiterId: new mongoose.Types.ObjectId(),
      waiterName: 'Waiter',
      items: [],
      totalAmountINR: 600,
      status: 'OPEN',
    });
    await reserveOrCommitCoupon({
      restaurantId,
      coupon,
      code: 'MIN500',
      customerId: cust._id,
      orderId: openOrder._id,
      channel: 'ONLINE',
      discountINR: 100,
      mode: 'RESERVE',
    });
    const cancelRes = mockRes();
    await cancelOrder(
      { params: { id: openOrder._id.toString() }, query: {}, headers: {}, user: payReq.user },
      cancelRes
    );
    assert.equal(cancelRes.statusCode, 200);
    const cAfterCancel = await Coupon.findById(coupon._id);
    assert.equal(cAfterCancel.usageCount, 0);
  });

  await t.test('Online coupon reserve -> sweep expiry -> late webhook COUPON_OVERRUN incident', async () => {
    const restaurantId = new mongoose.Types.ObjectId();
    const coupon = await Coupon.create({
      restaurantId,
      name: 'Limited 1',
      codeMode: 'SHARED',
      code: 'LIM1',
      type: 'FLAT',
      value: 75,
      totalUsageLimit: 1,
      perCustomerLimit: null,
    });
    const cust = await makeCustomer({
      restaurantId,
      phone: '9866666666',
      name: 'Late Coupon User',
      referralCode: 'LC666666',
    });
    const orderId = new mongoose.Types.ObjectId();
    await reserveOrCommitCoupon({
      restaurantId,
      coupon,
      code: 'LIM1',
      customerId: cust._id,
      orderId,
      channel: 'ONLINE',
      discountINR: 75,
      mode: 'RESERVE',
      now: new Date(Date.now() - 30 * 60_000),
    });

    // Sweep expires reservation
    const swept = await sweepExpiredCouponReservations(new Date());
    assert.ok(swept.releasedCount >= 1);

    // Meanwhile another customer consumes the single allowed slot
    await reserveOrCommitCoupon({
      restaurantId,
      coupon,
      code: 'LIM1',
      orderId: new mongoose.Types.ObjectId(),
      channel: 'POS',
      discountINR: 75,
      mode: 'COMMIT',
    });

    // Late webhook arrives -> payment wins, coupon captured, LoyaltyIncident kind=COUPON_OVERRUN created
    const cap = await captureReservedCoupon({ restaurantId, orderId });
    assert.equal(cap.captured, true);
    assert.equal(cap.incidentCreated, true);
    const inc = await LoyaltyIncident.findOne({ orderId, kind: 'COUPON_OVERRUN' });
    assert.ok(inc);
    assert.equal(inc.shortfallINR, 75);
  });

  await t.test('Security: assigned UNIQUE code isolation, cross-restaurant invisibility, and rate limits', async () => {
    const restA = new mongoose.Types.ObjectId();
    const restB = new mongoose.Types.ObjectId();
    const cust1 = await makeCustomer({ restaurantId: restA, phone: '9877777771', name: 'Cust 1', referralCode: 'SEC00001' });
    const cust2 = await makeCustomer({ restaurantId: restA, phone: '9877777772', name: 'Cust 2', referralCode: 'SEC00002' });

    const uniq = await Coupon.create({ restaurantId: restA, name: 'VIP Gift', codeMode: 'UNIQUE', type: 'FLAT', value: 100 });
    const [assignedCode] = await generateUniqueCouponCodes({
      restaurantId: restA,
      couponId: uniq._id,
      count: 1,
      assignedCustomerIds: [cust1._id],
    });
    const restBCoupon = await Coupon.create({
      restaurantId: restB,
      name: 'Other Rest',
      codeMode: 'SHARED',
      code: 'OTHER10',
      type: 'FLAT',
      value: 50,
    });

    // Cust 2 trying Cust 1's assigned code gets neutral NOT_FOUND
    const wrongCust = await resolveAndEvaluateCoupon({
      restaurantId: restA.toString(),
      code: assignedCode.code,
      orderContext: { channel: 'ONLINE', orderType: 'DELIVERY', subtotalINR: 500, lines: [{ quantity: 1, lineTotalINR: 500 }] },
      customerId: cust2._id.toString(),
      logFailures: false,
    });
    assert.equal(wrongCust.evaluation.reasonCode, 'NOT_FOUND');

    // Cross-restaurant coupon invisible on restA
    const crossRest = await resolveAndEvaluateCoupon({
      restaurantId: restA.toString(),
      code: restBCoupon.code,
      orderContext: { channel: 'ONLINE', orderType: 'DELIVERY', subtotalINR: 500, lines: [{ quantity: 1, lineTotalINR: 500 }] },
      customerId: cust1._id.toString(),
      logFailures: false,
    });
    assert.equal(crossRest.evaluation.reasonCode, 'NOT_FOUND');

    // Rate limits (customer validate: 30/min, staff validate: 120/min)
    const app = express();
    app.use(express.json());
    app.use('/api/customer/coupons', customerCouponRoutes.default || customerCouponRoutes);
    app.use('/api/billing', billingRoutes.default || billingRoutes);
    const server = app.listen(0);
    const port = server.address().port;
    try {
      const token1 = jwt.sign(
        { customerId: cust1._id.toString(), restaurantId: restA.toString(), type: 'customer' },
        process.env.JWT_SECRET
      );
      let got429 = false;
      for (let i = 0; i < 32; i++) {
        const r = await fetch(`http://127.0.0.1:${port}/api/customer/coupons/validate`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${token1}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ code: 'NONEXISTENT', subtotalINR: 500 }),
        });
        if (r.status === 429) {
          got429 = true;
          break;
        }
      }
      assert.equal(got429, true);

      const staffToken = jwt.sign(
        {
          userId: new mongoose.Types.ObjectId().toString(),
          restaurantId: restA.toString(),
          role: 'OWNER',
          permissions: [Permission.POS_ACCESS, Permission.INVOICE_CREATE],
        },
        process.env.JWT_SECRET,
        { issuer: 'bhojantech-api', audience: 'bhojantech-web' }
      );
      let staff429 = false;
      for (let i = 0; i < 122; i++) {
        const r = await fetch(`http://127.0.0.1:${port}/api/billing/coupon/validate`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${staffToken}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ code: 'NONEXISTENT', subtotalINR: 500 }),
        });
        if (r.status === 429) {
          staff429 = true;
          break;
        }
      }
      assert.equal(staff429, true);
    } finally {
      server.close();
    }
  });
});
