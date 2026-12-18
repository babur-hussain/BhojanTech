import test, { describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server';

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-jwt-secret-key-min-32-chars-123456';
process.env.ENCRYPTION_KEY = process.env.ENCRYPTION_KEY || '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
process.env.GIFTCARD_HMAC_SECRET = process.env.GIFTCARD_HMAC_SECRET || 'test-giftcard-hmac-secret-1234567890';
process.env.GIFTCARD_REVEAL_KEY = process.env.GIFTCARD_REVEAL_KEY || 'test-giftcard-reveal-key-separate-987654';
process.env.DISABLE_LOYALTY_QUEUE = 'true';

const { UserRole, DEFAULT_ROLE_PERMISSIONS } = await import('@restaurant/types');
const { Restaurant } = await import('../dist/models/Restaurant.js');
const { User } = await import('../dist/models/User.js');
const { Customer } = await import('../dist/models/Customer.js');
const { Order } = await import('../dist/models/Order.js');
const { Invoice } = await import('../dist/models/Invoice.js');
const { Coupon } = await import('../dist/models/Coupon.js');
const { CouponRedemption } = await import('../dist/models/CouponRedemption.js');
const { CouponCustomerUsage } = await import('../dist/models/CouponCustomerUsage.js');
const { LoyaltyReward } = await import('../dist/models/LoyaltyReward.js');
const { RewardVoucher } = await import('../dist/models/RewardVoucher.js');
const { LoyaltyLot } = await import('../dist/models/LoyaltyLot.js');
const { LoyaltyTransaction } = await import('../dist/models/LoyaltyTransaction.js');
const { LoyaltyHold } = await import('../dist/models/LoyaltyHold.js');
const { Wallet } = await import('../dist/models/Wallet.js');
const { WalletBonusLot } = await import('../dist/models/WalletBonusLot.js');
const { WalletHold } = await import('../dist/models/WalletHold.js');
const { WalletTopup } = await import('../dist/models/WalletTopup.js');
const { WalletTransaction } = await import('../dist/models/WalletTransaction.js');
const { redis } = await import('../dist/config/redis.js');

const { runInTransaction } = await import('../dist/utils/transaction.js');
const { computeGSTBreakup } = await import('../dist/utils/gst.js');
const { computeDiscountPipeline } = await import('../dist/services/discountPipeline.js');
const {
  evaluate: evaluateLoyalty,
  commit: commitLoyalty,
  reverse: reverseLoyalty,
  adjust: adjustLoyalty,
  recomputeForInvoice,
} = await import('../dist/services/loyaltyEngine/index.js');
const { verifyCustomerBalanceMatchesLots, expireDueLots } = await import('../dist/services/loyaltyEngine/lots.js');
const {
  createOrReplaceHold,
  captureHoldForOrder,
  releaseHoldForOrder,
  sweepExpiredHolds,
} = await import('../dist/services/loyaltyEngine/holds.js');
const {
  reserveOrCommitCoupon,
  releaseOrReverseCoupon,
  resolveAndEvaluateCoupon,
} = await import('../dist/services/couponEngine/index.js');
const {
  claimReward,
  reserveOrCommitVoucher,
  releaseOrReverseVoucher,
  resolveAndEvaluateVoucher,
  expireVouchersAndNotifyExpiring,
} = await import('../dist/services/rewardEngine/index.js');
const {
  updateWalletSettings,
  getOrCreateWallet,
  topupStart,
  topupConfirmFromWebhook,
  holdForOrder,
  captureHold,
  releaseHold,
  sweepExpiredWalletHolds,
  spend: spendWallet,
  spendReversal,
  issueGiftCardAtPosOrAdmin,
  redeemGiftCard,
  expireBonusLotsCron,
} = await import('../dist/services/walletService/index.js');

function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    let t = (a += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

describe('Task 0f: Deterministic Money-Invariant Fuzz Test', () => {
  let replSet;
  const FUZZ_SEED = Number(process.env.FUZZ_SEED || 133742);
  const FUZZ_OPS = Number(process.env.FUZZ_OPS || 300);

  before(async () => {
    replSet = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
    await mongoose.connect(replSet.getUri());
    if (process.env.REDIS_URL) {
      await redis.ping().catch(() => {});
    }
  });

  after(async () => {
    await mongoose.disconnect();
    if (replSet) await replSet.stop();
    try { await redis.quit(); } catch { try { redis.disconnect(); } catch {} }
  });

  test(`executes ${FUZZ_OPS} seeded mixed financial ops (seed=${FUZZ_SEED}) holding all balance & tax invariants`, async () => {
    const rng = mulberry32(FUZZ_SEED);
    const pick = (arr) => arr[Math.floor(rng() * arr.length)];
    const randInt = (min, max) => Math.floor(rng() * (max - min + 1)) + min;

    const rest = await Restaurant.create({ name: 'Fuzz Kitchen', ownerId: new mongoose.Types.ObjectId() });
    const restaurantId = rest._id.toString();
    const owner = await User.create({
      firebaseUid: `uid-fuzz-${Date.now()}`,
      name: 'Fuzz Owner',
      role: UserRole.OWNER,
      restaurantId: rest._id,
      permissions: DEFAULT_ROLE_PERMISSIONS[UserRole.OWNER],
    });
    const actorId = owner._id.toString();

    await updateWalletSettings(restaurantId, {
      walletEnabled: true,
      giftCardsEnabled: true,
      maxWalletBalanceINR: 100000,
      maxTopupPerDayINR: 100000,
      maxTopupPerTransactionINR: 20000,
      earnPointsOnWalletSpend: true,
    });

    const customers = [];
    const phones = ['9800000001', '9800000002', '9800000003', '9800000004'];
    for (let i = 0; i < phones.length; i++) {
      const c = await Customer.create({
        restaurantId: rest._id,
        phone: phones[i],
        name: `FuzzGuest${i + 1}`,
        referralCode: `FUZZ0${i + 1}`,
        firstVisitDate: new Date(),
        lastVisitDate: new Date(),
      });
      await getOrCreateWallet(restaurantId, c._id.toString());
      await adjustLoyalty({
        restaurantId,
        customerId: c._id.toString(),
        points: 200,
        reason: 'Initial fuzz seed points',
        actorUserId: actorId,
        idempotencyKey: `fuzz_init_${i}`,
      });
      customers.push({ doc: c, phone: phones[i] });
    }

    const coupon = await Coupon.create({
      restaurantId: rest._id,
      name: 'Fuzz Flat 50',
      isActive: true,
      codeMode: 'SHARED',
      code: 'FUZZ50',
      type: 'FLAT',
      value: 50,
      conditions: { minBillINR: 150, orderTypes: [], channels: [], daysOfWeek: [] },
      applicability: { categoryIds: [], menuItemIds: [], excludedMenuItemIds: [], excludedCategoryIds: [] },
      audience: { type: 'ALL', tiers: [], segments: [], customerIds: [] },
      stacking: { withTierDiscount: true, withPointsRedemption: true },
      totalUsageLimit: 100,
      perCustomerLimit: 25,
      createdBy: owner._id,
    });

    const reward = await LoyaltyReward.create({
      restaurantId: rest._id,
      name: 'Fuzz Free Dessert',
      isActive: true,
      costPoints: 100,
      voucherValidityDays: 30,
      template: {
        name: 'Fuzz Free Dessert',
        kind: 'FLAT',
        value: 40,
        applicability: { categoryIds: [], menuItemIds: [] },
        conditions: { minBillINR: 100 },
      },
    });

    const activeOrders = [];
    const activeHolds = [];
    const unredeemedCards = [];
    let seq = 0;

    async function assertAllInvariants(step) {
      const prefix = `[FUZZ_SEED=${FUZZ_SEED} op=${step}]`;

      // 1. Customer Loyalty Points == ACTIVE Lots & Held Points == HELD Holds
      const allCusts = await Customer.find({ restaurantId: rest._id }).lean();
      for (const c of allCusts) {
        assert.ok(c.loyaltyPoints >= 0, `${prefix} negative loyaltyPoints for ${c._id}`);
        assert.ok((c.heldPoints || 0) >= 0, `${prefix} negative heldPoints for ${c._id}`);

        const lotMatch = await verifyCustomerBalanceMatchesLots(c._id.toString(), restaurantId);
        assert.equal(
          lotMatch.matches,
          true,
          `${prefix} lot mismatch for ${c._id}: loyaltyPoints=${lotMatch.loyaltyPoints} activeLotsSum=${lotMatch.activeLotsSum}`
        );

        const txAgg = await LoyaltyTransaction.aggregate([
          { $match: { restaurantId: rest._id, customerId: c._id } },
          { $group: { _id: null, sum: { $sum: '$points' } } },
        ]);
        const ledgerSum = txAgg[0]?.sum || 0;
        assert.equal(c.loyaltyPoints, ledgerSum, `${prefix} loyaltyPoints (${c.loyaltyPoints}) !== ledger (${ledgerSum})`);

        const holdAgg = await LoyaltyHold.aggregate([
          { $match: { restaurantId: rest._id, customerId: c._id, status: 'HELD' } },
          { $group: { _id: null, sum: { $sum: '$points' } } },
        ]);
        assert.equal(c.heldPoints || 0, holdAgg[0]?.sum || 0, `${prefix} heldPoints mismatch`);
      }

      // 2. Wallet buckets == ledger sums, bonus == ACTIVE bonus lots, held == HELD WalletHolds
      const wallets = await Wallet.find({ restaurantId: rest._id }).lean();
      for (const w of wallets) {
        assert.ok(w.paidPaise >= 0 && w.giftPaise >= 0 && w.bonusPaise >= 0 && w.heldPaise >= 0, `${prefix} negative wallet bucket`);

        const wTxAgg = await WalletTransaction.aggregate([
          { $match: { restaurantId: rest._id, walletId: w._id } },
          {
            $group: {
              _id: null,
              paid: { $sum: '$deltas.paid' },
              gift: { $sum: '$deltas.gift' },
              bonus: { $sum: '$deltas.bonus' },
            },
          },
        ]);
        const sums = wTxAgg[0] || { paid: 0, gift: 0, bonus: 0 };
        assert.equal(w.paidPaise, sums.paid, `${prefix} paidPaise mismatch`);
        assert.equal(w.giftPaise, sums.gift, `${prefix} giftPaise mismatch`);
        assert.equal(w.bonusPaise, sums.bonus, `${prefix} bonusPaise mismatch`);

        const bonusLotsAgg = await WalletBonusLot.aggregate([
          { $match: { restaurantId: rest._id, walletId: w._id, status: 'ACTIVE' } },
          { $group: { _id: null, sum: { $sum: '$remainingPaise' } } },
        ]);
        assert.equal(w.bonusPaise, bonusLotsAgg[0]?.sum || 0, `${prefix} bonusPaise != ACTIVE bonus lots`);

        const wHoldAgg = await WalletHold.aggregate([
          { $match: { restaurantId: rest._id, customerId: w.customerId, status: 'HELD' } },
          { $group: { _id: null, sum: { $sum: '$amountPaise' } } },
        ]);
        assert.equal(w.heldPaise, wHoldAgg[0]?.sum || 0, `${prefix} wallet heldPaise mismatch`);
      }

      // 3. Every SUCCEEDED WalletTopup has exactly 1 TOPUP WalletTransaction
      const succeededTopups = await WalletTopup.find({ restaurantId: rest._id, status: 'SUCCEEDED' }).lean();
      for (const tu of succeededTopups) {
        const cnt = await WalletTransaction.countDocuments({
          restaurantId: rest._id,
          topupId: tu._id,
          type: 'TOPUP',
        });
        assert.equal(cnt, 1, `${prefix} SUCCEEDED topup ${tu._id} expected 1 TOPUP tx, found ${cnt}`);
      }

      // 4. Coupon usageCount & per-customer usage match non-reversed/non-released CouponRedemption
      const freshCoupon = await Coupon.findById(coupon._id).lean();
      const activeReds = await CouponRedemption.countDocuments({
        couponId: coupon._id,
        status: { $in: ['RESERVED', 'APPLIED'] },
      });
      assert.equal(freshCoupon.usageCount, activeReds, `${prefix} Coupon.usageCount (${freshCoupon.usageCount}) !== activeReds (${activeReds})`);
      const usages = await CouponCustomerUsage.find({ couponId: coupon._id }).lean();
      for (const u of usages) {
        const cCnt = await CouponRedemption.countDocuments({
          couponId: coupon._id,
          customerId: u.customerId,
          status: { $in: ['RESERVED', 'APPLIED'] },
        });
        assert.equal(u.count, cCnt, `${prefix} CouponCustomerUsage mismatch for ${u.customerId}`);
      }

      // 5. Voucher states are consistent with invoices
      const vouchers = await RewardVoucher.find({ restaurantId: rest._id }).lean();
      for (const v of vouchers) {
        if (v.status === 'USED') {
          assert.ok(v.usedOrderId, `${prefix} USED voucher ${v._id} missing usedOrderId`);
          const invExists = await Invoice.exists({ restaurantId: rest._id, orderId: v.usedOrderId });
          assert.ok(invExists, `${prefix} USED voucher ${v._id} references missing invoice for order ${v.usedOrderId}`);
        } else if (v.status === 'ISSUED') {
          assert.ok(!v.usedOrderId, `${prefix} ISSUED voucher ${v._id} unexpectedly has usedOrderId`);
        }
      }

      // 6. Invoice discount & GST reconciliation
      const invoices = await Invoice.find({ restaurantId: rest._id }).lean();
      for (const inv of invoices) {
        assert.ok(inv.discount <= inv.subtotal + 0.01, `${prefix} Invoice discount > subtotal`);
        const expected = +(inv.subtotal - inv.discount + inv.totalGST + (inv.roundOff || 0)).toFixed(2);
        assert.ok(Math.abs(inv.grandTotalINR - expected) <= 0.02, `${prefix} Invoice GST reconciliation mismatch (${inv.grandTotalINR} vs ${expected})`);
      }
    }

    try {
      for (let i = 0; i < FUZZ_OPS; i++) {
        seq++;
        const opRoll = rng();
        const custEntry = pick(customers);
        const custId = custEntry.doc._id.toString();

        if (opRoll < 0.28) {
          // POS Bill with optional coupon, voucher, points redeem, wallet spend
          const subtotal = randInt(2, 8) * 100;
          const reqPts = rng() < 0.4 ? randInt(10, 60) : 0;
          const useCoupon = rng() < 0.35;
          const orderId = new mongoose.Types.ObjectId();

          let cRes = null;
          if (useCoupon) {
            const evalC = await resolveAndEvaluateCoupon({
              restaurantId,
              code: 'FUZZ50',
              orderContext: { channel: 'POS', orderType: 'DINE_IN', subtotalINR: subtotal, lines: [] },
              customerId: custId,
              customerPhone: custEntry.phone,
            }).catch(() => null);
            if (evalC?.evaluation?.eligible) cRes = evalC;
          }

          let voucherCode = null;
          let voucherEval = null;
          const availVouchers = await RewardVoucher.find({ restaurantId: rest._id, customerId: custId, status: 'ISSUED' }).limit(1).lean();
          if (availVouchers.length > 0 && rng() < 0.5) {
            const vRes = await resolveAndEvaluateVoucher({
              restaurantId,
              code: availVouchers[0].code,
              orderContext: { channel: 'POS', orderType: 'DINE_IN', subtotalINR: subtotal, lines: [] },
              customerPhone: custEntry.phone,
            }).catch(() => null);
            if (vRes?.evaluation?.eligible) {
              voucherCode = availVouchers[0].code;
              voucherEval = vRes;
            }
          }

          const ev = await evaluateLoyalty({
            restaurantId,
            customer: { phone: custEntry.phone },
            channel: 'POS',
            orderType: 'DINE_IN',
            lines: [],
            subtotalINR: subtotal,
            discountsINR: 0,
            taxINR: 0,
            grandTotalINR: subtotal,
            requestedRedeemPoints: reqPts,
            at: new Date(),
          });

          const pipe = computeDiscountPipeline({
            subtotalINR: subtotal,
            coupon: !voucherCode && cRes ? { couponId: cRes.coupon._id.toString(), code: 'FUZZ50', evaluation: cRes.evaluation } : null,
            voucher: voucherEval ? { voucherId: voucherEval.voucher._id.toString(), code: voucherCode, evaluation: voucherEval.evaluation } : null,
            loyaltySettings: { pointsPerRupeeRedemption: 2, maxRedemptionPercent: 100, minRedeemPoints: 1 },
            customerAvailableBalance: ev.maxRedeemablePoints,
            customerExists: true,
            requestedRedeemPoints: reqPts,
          });

          const gst = computeGSTBreakup([{ name: 'Fuzz Dish', quantity: 1, unitPrice: subtotal, gstSlab: 5, lineTotal: subtotal, hsnCode: '' }], pipe.totalDiscountINR);

          const wallet = await Wallet.findOne({ restaurantId: rest._id, customerId: custId }).lean();
          const availPaise = Math.max(0, (wallet?.paidPaise || 0) + (wallet?.giftPaise || 0) + (wallet?.bonusPaise || 0) - (wallet?.heldPaise || 0));
          const maxWalletPaise = Math.min(availPaise, Math.round(gst.grandTotal * 100));
          const spendPaise = maxWalletPaise > 100 && rng() < 0.4 ? randInt(100, maxWalletPaise) : 0;

          try {
            await runInTransaction(async (session) => {
              if (!voucherCode && cRes && pipe.couponDiscountINR > 0) {
                await reserveOrCommitCoupon({
                  restaurantId,
                  coupon: cRes.coupon,
                  customerId: custId,
                  orderId,
                  channel: 'POS',
                  discountINR: pipe.couponDiscountINR,
                  mode: 'COMMIT',
                  session,
                });
              }
              if (voucherEval && pipe.voucherDiscountINR > 0) {
                await reserveOrCommitVoucher({
                  restaurantId,
                  voucherId: voucherEval.voucher._id,
                  customerId: custId,
                  orderId,
                  discountINR: pipe.voucherDiscountINR,
                  mode: 'COMMIT',
                  session,
                });
              }
              if (spendPaise > 0) {
                await spendWallet({
                  restaurantId,
                  customerId: custId,
                  amountPaise: spendPaise,
                  orderId: orderId.toString(),
                  channel: 'POS',
                  reason: 'Fuzz POS payment',
                  session,
                });
              }
            });

            await Order.create({
              _id: orderId,
              restaurantId: rest._id,
              orderType: 'DINE_IN',
              items: [{ name: 'Fuzz Dish', quantity: 1, priceAtOrderTime: subtotal }],
              totalAmountINR: gst.grandTotal,
              status: 'PAID',
              paymentStatus: 'PAID',
              customerPhone: custEntry.phone,
            });
            const inv = await Invoice.create({
              restaurantId: rest._id,
              orderId,
              invoiceNumber: `FZ-${seq}`,
              orderType: 'DINE_IN',
              items: [{ name: 'Fuzz Dish', quantity: 1, unitPrice: subtotal, gstSlab: 5, lineTotal: subtotal, hsnCode: '' }],
              subtotal,
              discount: pipe.totalDiscountINR,
              cgstTotal: gst.cgstTotal,
              sgstTotal: gst.sgstTotal,
              totalGST: gst.totalGST,
              roundOff: gst.roundOff,
              grandTotalINR: gst.grandTotal,
              paymentMode: 'CASH',
              customerPhone: custEntry.phone,
            });
            await commitLoyalty({
              restaurantId,
              customer: { phone: custEntry.phone },
              customerName: custEntry.doc.name,
              orderId: orderId.toString(),
              channel: 'POS',
              orderType: 'DINE_IN',
              lines: [],
              subtotalINR: subtotal,
              discountsINR: pipe.totalDiscountINR,
              taxINR: gst.totalGST,
              grandTotalINR: gst.grandTotal,
              requestedRedeemPoints: pipe.pointsRedeemed,
              at: new Date(),
            });
            activeOrders.push({ orderId: orderId.toString(), invoiceId: inv._id.toString(), subtotal, phone: custEntry.phone, grandTotal: gst.grandTotal });
          } catch {
            // Expected rejections (e.g. cap exceeded / limit reached) keep invariants intact
          }
        } else if (opRoll < 0.42) {
          // Wallet Top-up + Webhook confirm
          const topAmt = pick([100, 200, 500]);
          const tRes = await topupStart({
            restaurantId,
            customerId: custId,
            amountINR: topAmt,
            method: 'RAZORPAY',
            idempotencyKey: `fuzz_tu_${seq}`,
          }).catch(() => null);
          if (tRes?.topup?._id) {
            await topupConfirmFromWebhook({
              topupId: tRes.topup._id.toString(),
              capturedAmountPaise: tRes.amountPaise,
              razorpayPaymentId: `pay_fuzz_${seq}`,
            }).catch(() => {});
          }
        } else if (opRoll < 0.56) {
          // Gift Card Issue or Redeem
          if (unredeemedCards.length > 0 && rng() < 0.5) {
            const card = unredeemedCards.pop();
            await redeemGiftCard({
              restaurantId,
              customerId: custId,
              code: card.code,
              idempotencyKey: `fuzz_gcred_${seq}`,
            }).catch(() => {});
          } else {
            const gc = await issueGiftCardAtPosOrAdmin({
              restaurantId,
              channel: 'POS',
              amountINR: pick([100, 250]),
              recipient: { name: 'Fuzz Recip', phone: '9911223344' },
              paymentMode: 'CASH',
              actorUserId: actorId,
              idempotencyKey: `fuzz_gc_${seq}`,
            }).catch(() => null);
            if (gc?.code) unredeemedCards.push({ code: gc.code });
          }
        } else if (opRoll < 0.70) {
          // Claim reward voucher
          await runInTransaction((session) =>
            claimReward({
              restaurantId,
              customerId: custId,
              rewardId: reward._id.toString(),
              idempotencyKey: `fuzz_claim_${seq}`,
              session,
            })
          ).catch(() => {});
        } else if (opRoll < 0.82) {
          // Online Holds: placeHold / holdForOrder -> capture or release
          if (activeHolds.length > 0 && rng() < 0.6) {
            const h = activeHolds.pop();
            if (rng() < 0.5) {
              await captureHoldForOrder({ restaurantId, orderId: h.orderId }).catch(() => {});
              await captureHold({ restaurantId, orderId: h.orderId }).catch(() => {});
            } else {
              await releaseHoldForOrder({ restaurantId, orderId: h.orderId, newStatus: 'RELEASED' }).catch(() => {});
              await releaseHold({ restaurantId, orderId: h.orderId, newStatus: 'RELEASED' }).catch(() => {});
            }
          } else {
            const oid = new mongoose.Types.ObjectId().toString();
            const cFresh = await Customer.findById(custId).lean();
            const availPts = Math.max(0, (cFresh.loyaltyPoints || 0) - (cFresh.heldPoints || 0));
            if (availPts >= 20) {
              await createOrReplaceHold({
                restaurantId,
                customerId: custId,
                orderId: oid,
                points: 20,
                discountINR: 10,
              }).catch(() => {});
            }
            const wFresh = await Wallet.findOne({ restaurantId: rest._id, customerId: custId }).lean();
            const availW = Math.max(0, (wFresh?.paidPaise || 0) + (wFresh?.giftPaise || 0) + (wFresh?.bonusPaise || 0) - (wFresh?.heldPaise || 0));
            if (availW >= 1000) {
              await holdForOrder({ restaurantId, customerId: custId, orderId: oid, amountPaise: 1000 }).catch(() => {});
            }
            activeHolds.push({ orderId: oid });
          }
        } else if (opRoll < 0.90 && activeOrders.length > 0) {
          // Cancel & Reverse OR Recompute Invoice
          const ord = activeOrders.pop();
          if (rng() < 0.5) {
            await reverseLoyalty(ord.orderId, restaurantId, 'Fuzz cancel').catch(() => {});
            await releaseOrReverseCoupon({ restaurantId, orderId: ord.orderId, reason: 'Fuzz cancel' }).catch(() => {});
            await releaseOrReverseVoucher({ restaurantId, orderId: ord.orderId }).catch(() => {});
            await spendReversal({ restaurantId, orderId: ord.orderId, reason: 'Fuzz cancel', actorUserId: actorId }).catch(() => {});
          } else {
            const nextSub = ord.subtotal + 100;
            const nextGst = computeGSTBreakup([{ name: 'Fuzz Dish', quantity: 1, unitPrice: nextSub, gstSlab: 5, lineTotal: nextSub, hsnCode: '' }], 0);
            await recomputeForInvoice(ord.invoiceId, restaurantId, {
              oldGrandTotalINR: ord.grandTotal,
              newSubtotalINR: nextSub,
              newDiscountsINR: 0,
              newTaxINR: nextGst.totalGST,
              newGrandTotalINR: nextGst.grandTotal,
              lines: [],
              revision: seq,
            }).catch(() => {});
          }
        } else {
          // Expiry sweeps + concurrent burst adjustment
          await Promise.all([
            sweepExpiredHolds(),
            sweepExpiredWalletHolds(),
            expireDueLots(),
            expireBonusLotsCron(),
            expireVouchersAndNotifyExpiring(),
          ]).catch(() => {});
          await Promise.allSettled([
            adjustLoyalty({ restaurantId, customerId: custId, points: -15, reason: 'Burst debit 1', actorUserId: actorId, idempotencyKey: `b1_${seq}` }),
            adjustLoyalty({ restaurantId, customerId: custId, points: 30, reason: 'Burst credit 2', actorUserId: actorId, idempotencyKey: `b2_${seq}` }),
          ]);
        }

        await assertAllInvariants(`${i + 1}:${opRoll.toFixed(2)}`);
      }

      await assertAllInvariants(FUZZ_OPS);
    } catch (err) {
      console.error(`MONEY FUZZ FAILURE — replay with FUZZ_SEED=${FUZZ_SEED}`);
      throw err;
    }
  });
});
