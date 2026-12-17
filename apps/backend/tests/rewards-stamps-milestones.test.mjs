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
process.env.RAZORPAY_WEBHOOK_SECRET = 'test_webhook_secret_rewards_98765';

const {
  evaluateVoucher,
  computeStampAward,
  evaluateMilestones,
  claimReward,
  voidVoucher,
  resolveAndEvaluateVoucher,
  reserveOrCommitVoucher,
  captureReservedVoucher,
  releaseOrReverseVoucher,
  sweepExpiredVoucherReservations,
  processStampsForOrder,
  reverseStampsForOrder,
  processMilestonesForOrder,
  processBirthdayMilestonesCron,
  backfillMilestone,
  attemptPostCommitAwardsWithRetry,
} = await import('../dist/services/rewardEngine/index.js');

const { computeDiscountPipeline } = await import('../dist/services/discountPipeline.js');
const { computeGSTBreakup, computeGSTBreakupWithLineAllocation } = await import('../dist/utils/gst.js');
const { runInTransaction } = await import('../dist/utils/transaction.js');
const { processPayment, updateInvoice } = await import('../dist/controllers/billing.controller.js');
const { cancelOrder } = await import('../dist/controllers/order.controller.js');
const { verifyPaymentWebhook } = await import('../dist/controllers/onlineOrder.controller.js');
const { getLoyaltyOverview } = await import('../dist/controllers/loyalty.controller.js');
const {
  getRewardsOverview,
  listCustomerVouchers,
} = await import('../dist/controllers/reward.controller.js');
const customerRewardRoutes = await import('../dist/routes/customerReward.routes.js');

const { Coupon } = await import('../dist/models/Coupon.js');
const { Customer } = await import('../dist/models/Customer.js');
const { Invoice } = await import('../dist/models/Invoice.js');
const { LoyaltyHold } = await import('../dist/models/LoyaltyHold.js');
const { LoyaltyIncident } = await import('../dist/models/LoyaltyIncident.js');
const { LoyaltyLot } = await import('../dist/models/LoyaltyLot.js');
const { LoyaltyMilestone } = await import('../dist/models/LoyaltyMilestone.js');
const { LoyaltyReward } = await import('../dist/models/LoyaltyReward.js');
const { LoyaltySettings } = await import('../dist/models/LoyaltySettings.js');
const { LoyaltyTransaction } = await import('../dist/models/LoyaltyTransaction.js');
const { MenuItem } = await import('../dist/models/MenuItem.js');
const { MilestoneGrant } = await import('../dist/models/MilestoneGrant.js');
const { Order } = await import('../dist/models/Order.js');
const { Restaurant } = await import('../dist/models/Restaurant.js');
const { RewardVoucher } = await import('../dist/models/RewardVoucher.js');
const { StampCard } = await import('../dist/models/StampCard.js');
const { StampEntry } = await import('../dist/models/StampEntry.js');
const { StampProgram } = await import('../dist/models/StampProgram.js');
const { redis } = await import('../dist/config/redis.js');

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

async function seedCustomerWithPoints({ restaurantId, phone, name, points, tier = 'BRONZE', dob, totalVisits = 0, totalSpend = 0, heldPoints = 0 }) {
  const now = new Date();
  const c = await Customer.create({
    restaurantId,
    phone,
    name,
    referralCode: `REF${crypto.randomBytes(3).toString('hex').toUpperCase()}`,
    loyaltyPoints: points,
    heldPoints,
    tier,
    dob,
    totalVisits,
    totalSpend,
    firstVisitDate: now,
    lastVisitDate: now,
  });
  if (points > 0) {
    const tx = await LoyaltyTransaction.create({
      restaurantId,
      customerId: c._id,
      type: 'EARNED',
      points,
      balanceBefore: 0,
      balanceAfter: points,
      description: 'Seeded points',
    });
    await LoyaltyLot.create({
      restaurantId,
      customerId: c._id,
      sourceTxId: tx._id,
      source: 'EARN',
      pointsOriginal: points,
      pointsRemaining: points,
      earnedAt: now,
      expiresAt: null,
      status: 'ACTIVE',
    });
  }
  return c;
}

test('Rewards, Vouchers, Stamps & Milestones Suite', async (t) => {
  // 1. PURE UNIT TESTS
  await t.test('Pure evaluateVoucher: FREE_ITEM present, absent+suggestedAddition, cheapest unit, qty>1, PERCENT cap, FLAT, and all reason codes', () => {
    const now = new Date('2026-06-15T12:00:00.000Z'); // Mon 17:30 IST
    const custId = 'cust-1';
    const itemA = 'item-chai';
    const baseOrder = {
      branchId: 'b1',
      channel: 'POS',
      orderType: 'DINE_IN',
      subtotalINR: 500,
      lines: [
        { menuItemId: itemA, categoryId: 'cat-bev', name: 'Masala Chai (Small)', quantity: 1, lineTotalINR: 80 },
        { menuItemId: itemA, categoryId: 'cat-bev', name: 'Masala Chai (Large)', quantity: 2, lineTotalINR: 240 }, // ₹120/unit
        { menuItemId: 'item-thali', categoryId: 'cat-main', name: 'Special Thali', quantity: 1, lineTotalINR: 180 },
      ],
    };

    const makeFreeVoucher = (overrides = {}) => ({
      _id: 'v1',
      customerId: custId,
      status: 'ISSUED',
      expiresAt: new Date('2026-12-31T00:00:00Z'),
      templateSnapshot: {
        name: 'Free Chai',
        kind: 'FREE_ITEM',
        freeItem: { menuItemId: itemA, menuItemName: 'Masala Chai', quantity: 2 },
        applicability: { categoryIds: [], menuItemIds: [] },
        conditions: {},
      },
      ...overrides,
    });

    // Multiple matching lines + qty=2 -> picks cheapest units first: 1x ₹80 + 1x ₹120 = ₹200
    const resCheapest = evaluateVoucher(makeFreeVoucher(), baseOrder, { customerId: custId }, now);
    assert.equal(resCheapest.eligible, true);
    assert.equal(resCheapest.discountINR, 200);
    assert.equal(resCheapest.allocations.length, 2);

    // FREE_ITEM absent -> ineligible + suggestedAddition
    const noChaiOrder = {
      ...baseOrder,
      subtotalINR: 180,
      lines: [{ menuItemId: 'item-thali', categoryId: 'cat-main', name: 'Special Thali', quantity: 1, lineTotalINR: 180 }],
    };
    const resAbsent = evaluateVoucher(makeFreeVoucher(), noChaiOrder, { customerId: custId }, now);
    assert.equal(resAbsent.eligible, false);
    assert.equal(resAbsent.reasonCode, 'FREE_ITEM_NOT_IN_ORDER');
    assert.deepEqual(resAbsent.suggestedAddition, {
      menuItemId: itemA,
      name: 'Free Chai',
      quantity: 2,
    });

    // PERCENT with maxDiscountINR cap
    const pctVoucher = {
      _id: 'v2',
      customerId: custId,
      status: 'ISSUED',
      expiresAt: new Date('2026-12-31T00:00:00Z'),
      templateSnapshot: {
        name: '25% Off Main Course (Max ₹40)',
        kind: 'PERCENT',
        value: 25,
        maxDiscountINR: 40,
        applicability: { categoryIds: ['cat-main'], menuItemIds: [] },
        conditions: {},
      },
    };
    const pctRes = evaluateVoucher(pctVoucher, baseOrder, { customerId: custId }, now);
    assert.equal(pctRes.eligible, true);
    assert.equal(pctRes.discountINR, 40); // 25% of 180 = 45, capped at 40

    // Reason codes coverage
    assert.equal(evaluateVoucher(null, baseOrder, { customerId: custId }, now).reasonCode, 'VOUCHER_NOT_FOUND');
    assert.equal(evaluateVoucher(makeFreeVoucher(), baseOrder, { customerId: 'other' }, now).reasonCode, 'NOT_YOUR_VOUCHER');
    assert.equal(evaluateVoucher(makeFreeVoucher({ status: 'USED' }), baseOrder, { customerId: custId }, now).reasonCode, 'VOUCHER_USED');
    assert.equal(evaluateVoucher(makeFreeVoucher({ status: 'VOID' }), baseOrder, { customerId: custId }, now).reasonCode, 'VOUCHER_VOID');
    assert.equal(evaluateVoucher(makeFreeVoucher({ expiresAt: new Date('2026-06-01T00:00:00Z') }), baseOrder, { customerId: custId }, now).reasonCode, 'VOUCHER_EXPIRED');
    assert.equal(
      evaluateVoucher(makeFreeVoucher({ status: 'RESERVED', reservedOrderId: 'ord-1', reservedUntil: new Date('2026-06-15T12:15:00Z') }), { ...baseOrder, currentOrderId: 'ord-2' }, { customerId: custId }, now).reasonCode,
      'VOUCHER_RESERVED_ELSEWHERE'
    );
    assert.equal(
      evaluateVoucher(makeFreeVoucher({ templateSnapshot: { name: 'Chan', kind: 'FLAT', value: 50, conditions: { channels: ['ONLINE'] } } }), baseOrder, { customerId: custId }, now).reasonCode,
      'WRONG_CHANNEL'
    );
    assert.equal(
      evaluateVoucher(makeFreeVoucher({ templateSnapshot: { name: 'Type', kind: 'FLAT', value: 50, conditions: { orderTypes: ['DELIVERY'] } } }), baseOrder, { customerId: custId }, now).reasonCode,
      'WRONG_ORDER_TYPE'
    );
    assert.equal(
      evaluateVoucher(makeFreeVoucher({ templateSnapshot: { name: 'Window', kind: 'FLAT', value: 50, conditions: { timeFrom: '20:00', timeTo: '23:00' } } }), baseOrder, { customerId: custId }, now).reasonCode,
      'OUTSIDE_TIME_WINDOW'
    );
    assert.equal(
      evaluateVoucher(makeFreeVoucher({ templateSnapshot: { name: 'Min', kind: 'FLAT', value: 50, conditions: { minBillINR: 1000 } } }), baseOrder, { customerId: custId }, now).reasonCode,
      'MIN_BILL_NOT_MET'
    );
    assert.equal(
      evaluateVoucher({
        _id: 'v3',
        customerId: custId,
        status: 'ISSUED',
        expiresAt: new Date('2026-12-31T00:00:00Z'),
        templateSnapshot: { name: 'Cat', kind: 'FLAT', value: 50, applicability: { categoryIds: ['cat-dessert'], menuItemIds: [] }, conditions: {} },
      }, baseOrder, { customerId: custId }, now).reasonCode,
      'NO_ELIGIBLE_ITEMS'
    );
  });

  await t.test('Pure computeStampAward & evaluateMilestones cover modes, caps, IST windows, FIRST_ORDER/VISIT/SPEND/TIER/BIRTHDAY', () => {
    const now = new Date('2026-06-15T12:00:00.000Z'); // 17:30 IST Monday (day 1)
    const order = {
      branchId: 'b1',
      channel: 'POS',
      orderType: 'DINE_IN',
      subtotalINR: 600,
      grandTotalINR: 630,
      lines: [
        { menuItemId: 'coffee', categoryId: 'bev', quantity: 4, lineTotalINR: 400 },
        { menuItemId: 'toast', categoryId: 'food', quantity: 1, lineTotalINR: 200 },
      ],
    };

    // PER_ITEM capped by maxStampsPerOrder=3 and maxStampsPerDay=4 (earned 2 today -> max 2 left)
    const resPerItem = computeStampAward({
      program: {
        name: 'Coffee Stamps',
        isActive: true,
        stampsRequired: 6,
        earnMode: 'PER_ITEM',
        qualifying: { menuItemIds: ['coffee'] },
        maxStampsPerOrder: 3,
        maxStampsPerDay: 4,
      },
      order,
      stampsEarnedToday: 2,
      now,
    });
    assert.equal(resPerItem.stampsToAdd, 2);

    // MIN_BILL check
    assert.equal(
      computeStampAward({
        program: { name: 'Big Spend', isActive: true, stampsRequired: 5, earnMode: 'MIN_BILL', minBillINR: 700, maxStampsPerOrder: 1 },
        order,
        stampsEarnedToday: 0,
        now,
      }).stampsToAdd,
      0
    );

    // PER_VISIT with expired card flag
    const expiredCardRes = computeStampAward({
      program: { name: 'Visit Club', isActive: true, stampsRequired: 5, earnMode: 'PER_VISIT', maxStampsPerOrder: 1 },
      order,
      card: { expiresAt: new Date('2026-06-01T00:00:00Z') },
      stampsEarnedToday: 0,
      now,
    });
    assert.equal(expiredCardRes.cardExpired, true);
    assert.equal(expiredCardRes.stampsToAdd, 1);

    // Milestones: FIRST_ORDER, VISIT_COUNT ONCE & EVERY_N, LIFETIME_SPEND, TIER_REACHED, BIRTHDAY DAY & MONTH (IST)
    const milestones = [
      { _id: 'm_first', name: 'First', isActive: true, trigger: { type: 'FIRST_ORDER' }, grant: { type: 'BONUS_POINTS', points: 50 } },
      { _id: 'm_v3', name: '3rd', isActive: true, trigger: { type: 'VISIT_COUNT', threshold: 3, repeat: 'ONCE' }, grant: { type: 'BONUS_POINTS', points: 100 } },
      { _id: 'm_every5', name: 'Every5', isActive: true, trigger: { type: 'VISIT_COUNT', threshold: 5, repeat: 'EVERY_N' }, grant: { type: 'BONUS_POINTS', points: 150 } },
      { _id: 'm_spend', name: 'Spend2k', isActive: true, trigger: { type: 'LIFETIME_SPEND', threshold: 2000 }, grant: { type: 'BONUS_POINTS', points: 200 } },
      { _id: 'm_gold', name: 'Gold', isActive: true, trigger: { type: 'TIER_REACHED', tier: 'GOLD' }, grant: { type: 'BONUS_POINTS', points: 250 } },
      { _id: 'm_bday', name: 'BdayDay', isActive: true, trigger: { type: 'BIRTHDAY', birthdayWindow: 'DAY', repeat: 'YEARLY' }, grant: { type: 'BONUS_POINTS', points: 300 } },
    ];

    // IST test: dob stored as 1995-06-14T19:00:00.000Z -> in IST that's 1995-06-15 00:30 AM!
    const grants = evaluateMilestones({
      milestones,
      customerBefore: { totalVisits: 0, totalSpend: 1500, tier: 'SILVER', dob: '1995-06-14T19:00:00.000Z' },
      customerAfter: { totalVisits: 5, totalSpend: 2500, tier: 'GOLD', dob: '1995-06-14T19:00:00.000Z' },
      alreadyGranted: new Set(['m_first:first']),
      now, // 2026-06-15 IST
    });
    const keys = grants.map((g) => `${g.milestone._id}:${g.occurrenceKey}`);
    assert.ok(!keys.includes('m_first:first')); // already granted blocked
    assert.ok(keys.includes('m_v3:visit:3'));
    assert.ok(keys.includes('m_every5:visit:5'));
    assert.ok(keys.includes('m_spend:spend:2000'));
    assert.ok(keys.includes('m_gold:tier:GOLD'));
    assert.ok(keys.includes('m_bday:birthday:2026'));
  });

  // Start MongoMemoryReplSet for DB & Integration Tests
  try {
    replSet = await MongoMemoryReplSet.create({ replSet: { count: 1, storageEngine: 'wiredTiger' } });
    await mongoose.connect(replSet.getUri());
    await Promise.all([
      Coupon.init(),
      Customer.init(),
      Invoice.init(),
      LoyaltyHold.init(),
      LoyaltyIncident.init(),
      LoyaltyLot.init(),
      LoyaltyMilestone.init(),
      LoyaltyReward.init(),
      LoyaltySettings.init(),
      LoyaltyTransaction.init(),
      MenuItem.init(),
      MilestoneGrant.init(),
      Order.init(),
      Restaurant.init(),
      RewardVoucher.init(),
      StampCard.init(),
      StampEntry.init(),
      StampProgram.init(),
    ]);
  } catch (err) {
    mongoAvailable = false;
    console.warn('MongoMemoryReplSet unavailable; skipping DB tests:', err?.message);
  }

  t.after(async () => {
    try {
      await mongoose.disconnect();
    } catch {
      // ignore
    }
    if (replSet) {
      await replSet.stop();
    }
    try {
      redis.disconnect();
    } catch {
      // ignore
    }
  });

  if (!mongoAvailable) return;

  // 2. CLAIM TESTS
  await t.test('Reward claim: concurrent stock/points safety, heldPoints, idempotency, cooldown, limit, minTier, maxActive, void refund', async () => {
    const restaurantId = new mongoose.Types.ObjectId();
    await LoyaltySettings.create({
      restaurantId,
      isEnabled: true,
      rewardsEnabled: true,
      maxActiveVouchersPerCustomer: 2,
    });

    // Customer has 300 points, 150 held -> available = 150
    const cust = await seedCustomerWithPoints({
      restaurantId,
      phone: '9911000001',
      name: 'Claimant',
      points: 300,
      heldPoints: 150,
      tier: 'SILVER',
    });

    const reward = await LoyaltyReward.create({
      restaurantId,
      name: 'Free Dessert',
      isActive: true,
      costPoints: 100,
      minTier: 'SILVER',
      stockTotal: 2,
      stockRemaining: 2,
      perCustomerLimit: 2,
      perCustomerCooldownDays: 0,
      voucherValidityDays: 30,
      template: { name: 'Free Dessert', kind: 'FLAT', value: 100 },
    });

    // Two concurrent claim attempts: available is 150 and cost is 100, so ONLY 1 succeeds!
    const results = await Promise.allSettled([
      runInTransaction((session) =>
        claimReward({ restaurantId: restaurantId.toString(), customerId: cust._id.toString(), rewardId: reward._id.toString(), idempotencyKey: 'claim-1', session })
      ),
      runInTransaction((session) =>
        claimReward({ restaurantId: restaurantId.toString(), customerId: cust._id.toString(), rewardId: reward._id.toString(), idempotencyKey: 'claim-2', session })
      ),
    ]);
    const fulfilled = results.filter((r) => r.status === 'fulfilled');
    const rejected = results.filter((r) => r.status === 'rejected');
    assert.equal(fulfilled.length, 1);
    assert.equal(rejected.length, 1);

    // Idempotent replay of claim-1 returns same voucher without deducting again
    const replay = await claimReward({
      restaurantId: restaurantId.toString(),
      customerId: cust._id.toString(),
      rewardId: reward._id.toString(),
      idempotencyKey: fulfilled[0].value.voucher.idempotencyKey,
    });
    assert.equal(replay.alreadyClaimed, true);
    assert.equal(replay.voucher._id.toString(), fulfilled[0].value.voucher._id.toString());

    // Void with refundPoints=true restores points + stock
    const voided = await voidVoucher({
      restaurantId: restaurantId.toString(),
      voucherId: fulfilled[0].value.voucher._id.toString(),
      reason: 'Customer requested cancellation',
      refundPoints: true,
      actorUserId: new mongoose.Types.ObjectId().toString(),
    });
    assert.equal(voided.refundedPoints, 100);
    const updatedCust = await Customer.findById(cust._id);
    assert.equal(updatedCust.loyaltyPoints, 300);
    const updatedReward = await LoyaltyReward.findById(reward._id);
    assert.equal(updatedReward.stockRemaining, 2);

    // Concurrent stock test across 2 customers when stockRemaining=1
    const cust2 = await seedCustomerWithPoints({
      restaurantId,
      phone: '9911000002',
      name: 'Claimant 2',
      points: 500,
      tier: 'GOLD',
    });
    await LoyaltyReward.updateOne({ _id: reward._id }, { $set: { stockRemaining: 1 } });
    const raceStock = await Promise.allSettled([
      runInTransaction((session) =>
        claimReward({ restaurantId: restaurantId.toString(), customerId: cust._id.toString(), rewardId: reward._id.toString(), idempotencyKey: 'race-a', session })
      ),
      runInTransaction((session) =>
        claimReward({ restaurantId: restaurantId.toString(), customerId: cust2._id.toString(), rewardId: reward._id.toString(), idempotencyKey: 'race-b', session })
      ),
    ]);
    assert.equal(raceStock.filter((r) => r.status === 'fulfilled').length, 1);

    // minTier enforcement
    const goldReward = await LoyaltyReward.create({
      restaurantId,
      name: 'Gold Only',
      isActive: true,
      costPoints: 50,
      minTier: 'GOLD',
      template: { name: 'Gold Only', kind: 'FLAT', value: 50 },
    });
    await assert.rejects(() =>
      claimReward({ restaurantId: restaurantId.toString(), customerId: cust._id.toString(), rewardId: goldReward._id.toString(), idempotencyKey: 'gold-fail' })
    );

    // Cooldown & maxActiveVouchersPerCustomer check
    const coolReward = await LoyaltyReward.create({
      restaurantId,
      name: 'Weekly Treat',
      isActive: true,
      costPoints: 20,
      perCustomerCooldownDays: 7,
      template: { name: 'Weekly Treat', kind: 'FLAT', value: 20 },
    });
    await claimReward({ restaurantId: restaurantId.toString(), customerId: cust2._id.toString(), rewardId: coolReward._id.toString(), idempotencyKey: 'cool-1' });
    await assert.rejects(() =>
      claimReward({ restaurantId: restaurantId.toString(), customerId: cust2._id.toString(), rewardId: coolReward._id.toString(), idempotencyKey: 'cool-2' })
    );
  });

  // 3. VOUCHER BILLING, MUTUAL EXCLUSIVITY, EDIT, CANCEL, ONLINE WEBHOOK & GST ALLOCATION
  await t.test('Voucher billing: single use, rollback, idempotency, cancel extends expiry, updateInvoice 400, online webhook capture/late overrun, GST line allocation', async () => {
    const restaurantId = new mongoose.Types.ObjectId();
    const branchId = new mongoose.Types.ObjectId();
    await Restaurant.create({
      _id: restaurantId,
      name: 'Bhojan Spice',
      slug: `bhojan-spice-${Date.now()}`,
      ownerId: new mongoose.Types.ObjectId(),
      gstLineLevelDiscountAllocation: true,
    });
    await LoyaltySettings.create({
      restaurantId,
      isEnabled: true,
      voucherExtensionDaysOnOrderCancel: 7,
      pointsPerRupee: 0.1,
    });

    const cat5 = new mongoose.Types.ObjectId();
    const cat18 = new mongoose.Types.ObjectId();
    const item5 = await MenuItem.create({
      restaurantId,
      name: 'Paneer Tikka',
      categoryId: cat5,
      isAvailable: true,
      gstSlab: 5,
      variants: [{ name: 'Regular', priceINR: 300 }],
    });
    const item18 = await MenuItem.create({
      restaurantId,
      name: 'Artisan Mocktail',
      categoryId: cat18,
      isAvailable: true,
      gstSlab: 18,
      variants: [{ name: 'Regular', priceINR: 200 }],
    });

    const cust = await seedCustomerWithPoints({
      restaurantId,
      phone: '9911220001',
      name: 'Voucher Diner',
      points: 100,
    });

    const origExpiry = new Date(Date.now() + 5 * 86400_000);
    const voucher = await RewardVoucher.create({
      restaurantId,
      customerId: cust._id,
      source: 'MANUAL',
      code: 'CHEF100X',
      status: 'ISSUED',
      templateSnapshot: {
        name: '₹100 Off 5% Slab Items',
        kind: 'FLAT',
        value: 100,
        applicability: { categoryIds: [cat5.toString()], menuItemIds: [] },
        conditions: { minBillINR: 400 },
      },
      issuedAt: new Date(),
      expiresAt: origExpiry,
    });

    // Compare GST with flag off vs flag on using allocations from evaluateVoucher
    const evalOut = await resolveAndEvaluateVoucher({
      restaurantId: restaurantId.toString(),
      code: 'CHEF100X',
      orderContext: {
        branchId: branchId.toString(),
        channel: 'POS',
        orderType: 'DINE_IN',
        subtotalINR: 500,
        lines: [
          { menuItemId: item5._id.toString(), categoryId: cat5.toString(), name: 'Paneer Tikka', quantity: 1, lineTotalINR: 300 },
          { menuItemId: item18._id.toString(), categoryId: cat18.toString(), name: 'Artisan Mocktail', quantity: 1, lineTotalINR: 200 },
        ],
      },
      customerId: cust._id.toString(),
    });
    assert.equal(evalOut.evaluation.eligible, true);
    assert.equal(evalOut.evaluation.discountINR, 100);

    const gstLines = [
      { menuItemId: item5._id.toString(), name: 'Paneer Tikka', quantity: 1, unitPrice: 300, lineTotal: 300, gstSlab: 5, hsnCode: '996331' },
      { menuItemId: item18._id.toString(), name: 'Artisan Mocktail', quantity: 1, unitPrice: 200, lineTotal: 200, gstSlab: 18, hsnCode: '996331' },
    ];
    const gstOff = computeGSTBreakupWithLineAllocation(gstLines, {
      totalDiscountINR: 100,
      offerDiscountINR: 100,
      offerAllocations: evalOut.evaluation.allocations,
      gstLineLevelDiscountAllocation: false,
    });
    const gstOn = computeGSTBreakupWithLineAllocation(gstLines, {
      totalDiscountINR: 100,
      offerDiscountINR: 100,
      offerAllocations: evalOut.evaluation.allocations,
      gstLineLevelDiscountAllocation: true,
    });
    const slab5On = gstOn.gstBreakup.find((g) => g.slab === 5);
    const slab5Off = gstOff.gstBreakup.find((g) => g.slab === 5);
    const slab18On = gstOn.gstBreakup.find((g) => g.slab === 18);
    assert.ok(slab5On && slab5Off && slab18On);
    assert.notEqual(slab5On.taxableAmount, slab5Off.taxableAmount);
    assert.deepEqual(gstOn.lineDiscounts, [100, 0]);

    // Failed transaction rolls back voucher ISSUED status
    await assert.rejects(() =>
      runInTransaction(async (session) => {
        await reserveOrCommitVoucher({
          restaurantId,
          voucherId: voucher._id,
          customerId: cust._id,
          orderId: new mongoose.Types.ObjectId(),
          discountINR: 100,
          mode: 'COMMIT',
          session,
        });
        throw new Error('Simulated invoice crash');
      })
    );
    assert.equal((await RewardVoucher.findById(voucher._id)).status, 'ISSUED');

    // Coupon + Voucher mutual exclusivity rejected at pipeline / billing
    const order = await Order.create({
      restaurantId,
      branchId,
      tableId: new mongoose.Types.ObjectId(),
      tableNumber: 'T1',
      waiterId: new mongoose.Types.ObjectId(),
      waiterName: 'Waiter',
      items: [
        { menuItemId: item5._id, name: 'Paneer Tikka', quantity: 1, priceAtOrderTime: 300, gstSlab: 5, sentToKitchen: true },
        { menuItemId: item18._id, name: 'Artisan Mocktail', quantity: 1, priceAtOrderTime: 200, gstSlab: 18, sentToKitchen: true },
      ],
      totalAmountINR: 500,
      status: 'OPEN',
    });

    const bothRes = mockRes();
    await processPayment(
      {
        user: { restaurantId: restaurantId.toString(), userId: new mongoose.Types.ObjectId().toString(), role: 'OWNER', name: 'Owner' },
        body: {
          orderId: order._id.toString(),
          paymentMode: 'CASH',
          customerPhone: '9911220001',
          customerName: 'Voucher Diner',
          couponCode: 'SOMECOUP',
          voucherCode: 'CHEF100X',
        },
      },
      bothRes
    );
    assert.equal(bothRes.statusCode, 400);

    // Real pay with voucherCode
    const payReq = {
      user: { restaurantId: restaurantId.toString(), userId: new mongoose.Types.ObjectId().toString(), role: 'OWNER', name: 'Owner' },
      body: {
        orderId: order._id.toString(),
        paymentMode: 'CASH',
        customerPhone: '9911220001',
        customerName: 'Voucher Diner',
        voucherCode: 'CHEF100X',
      },
    };
    const payRes = mockRes();
    await processPayment(payReq, payRes);
    assert.equal(payRes.statusCode, 201);
    assert.equal(payRes.body.invoice.voucherSnapshot.code, 'CHEF100X');
    assert.equal(payRes.body.invoice.voucherSnapshot.discountINR, 100);
    assert.equal((await RewardVoucher.findById(voucher._id)).status, 'USED');

    // Duplicate pay idempotent
    const dupRes = mockRes();
    await processPayment(payReq, dupRes);
    assert.equal(dupRes.statusCode, 200);

    // updateInvoice dropping below minBillINR (₹400) rejects with 400
    const editRes = mockRes();
    await updateInvoice(
      {
        params: { id: payRes.body.invoice._id.toString() },
        user: payReq.user,
        body: {
          paymentMode: 'CASH',
          items: [{ menuItemId: item5._id.toString(), quantity: 1 }], // ₹300 < ₹400
        },
      },
      editRes
    );
    assert.equal(editRes.statusCode, 400);

    // Cancel reverses USED voucher back to ISSUED + extends expiry by 7 days
    await Order.updateOne({ _id: order._id }, { $set: { status: 'OPEN' } });
    const cancelRes = mockRes();
    await cancelOrder({ params: { id: order._id.toString() }, query: {}, headers: {}, user: payReq.user }, cancelRes);
    assert.equal(cancelRes.statusCode, 200);
    const vAfterCancel = await RewardVoucher.findById(voucher._id);
    assert.equal(vAfterCancel.status, 'ISSUED');
    assert.ok(vAfterCancel.expiresAt.getTime() > origExpiry.getTime());

    // Online Razorpay: reserve -> sweep expiry -> late webhook capture -> VOUCHER_OVERRUN incident
    const orderOnline = new mongoose.Types.ObjectId();
    await reserveOrCommitVoucher({
      restaurantId,
      voucherId: voucher._id,
      customerId: cust._id,
      orderId: orderOnline,
      discountINR: 100,
      mode: 'RESERVE',
      now: new Date(Date.now() - 30 * 60_000), // already expired 10 mins ago
    });
    const swept = await sweepExpiredVoucherReservations(new Date());
    assert.ok(swept.releasedCount >= 1);
    assert.equal((await RewardVoucher.findById(voucher._id)).status, 'ISSUED');

    // Simulate voucher consumed elsewhere before late webhook
    await RewardVoucher.updateOne({ _id: voucher._id }, { $set: { status: 'USED' } });
    const lateCap = await captureReservedVoucher({
      restaurantId,
      orderId: orderOnline,
      voucherCode: voucher.code,
      discountINR: 100,
    });
    assert.equal(lateCap.incidentCreated, true);
    const inc = await LoyaltyIncident.findOne({ orderId: orderOnline, kind: 'VOUCHER_OVERRUN' });
    assert.ok(inc);

    // Full verifyPaymentWebhook integration with Razorpay signature & RESERVED voucher + payment.failed
    const vOnline = await RewardVoucher.create({
      restaurantId,
      customerId: cust._id,
      source: 'MANUAL',
      code: 'WEB50NOW',
      status: 'RESERVED',
      reservedOrderId: new mongoose.Types.ObjectId(),
      reservedUntil: new Date(Date.now() + 20 * 60_000),
      templateSnapshot: { name: '₹50 Off', kind: 'FLAT', value: 50 },
      issuedAt: new Date(),
      expiresAt: new Date(Date.now() + 30 * 86400_000),
    });
    const rzpOrderId = 'order_rzp_voucher_test_1';
    await Order.create({
      _id: vOnline.reservedOrderId,
      restaurantId,
      branchId,
      isOnlineOrder: true,
      orderType: 'DELIVERY',
      customerPhone: cust.phone,
      customerName: cust.name,
      paymentMode: 'RAZORPAY',
      paymentStatus: 'PENDING',
      razorpayOrderId: rzpOrderId,
      status: 'OPEN',
      items: [{ menuItemId: item5._id, name: 'Paneer Tikka', quantity: 2, priceAtOrderTime: 300, gstSlab: 5, sentToKitchen: false }],
      totalAmountINR: 550,
    });
    const webhookPayload = JSON.stringify({
      event: 'payment.captured',
      payload: { payment: { entity: { id: 'pay_v_1', order_id: rzpOrderId, status: 'captured', amount: 55000, notes: { order_id: vOnline.reservedOrderId.toString() } } } },
    });
    const sig = crypto.createHmac('sha256', process.env.RAZORPAY_WEBHOOK_SECRET).update(webhookPayload).digest('hex');
    const whRes = mockRes();
    await verifyPaymentWebhook({ headers: { 'x-razorpay-signature': sig }, rawBody: Buffer.from(webhookPayload), body: JSON.parse(webhookPayload) }, whRes);
    assert.equal(whRes.statusCode, 200);
    assert.equal((await RewardVoucher.findById(vOnline._id)).status, 'USED');

    // payment.failed releases a reserved voucher
    const failOrderId = new mongoose.Types.ObjectId();
    const vFail = await RewardVoucher.create({
      restaurantId,
      customerId: cust._id,
      source: 'MANUAL',
      code: 'FAILREL1',
      status: 'RESERVED',
      reservedOrderId: failOrderId,
      reservedUntil: new Date(Date.now() + 20 * 60_000),
      templateSnapshot: { name: 'Fail Release', kind: 'FLAT', value: 50 },
      issuedAt: new Date(),
      expiresAt: new Date(Date.now() + 30 * 86400_000),
    });
    await Order.create({
      _id: failOrderId,
      restaurantId,
      branchId,
      isOnlineOrder: true,
      orderType: 'DELIVERY',
      customerPhone: cust.phone,
      customerName: cust.name,
      paymentMode: 'RAZORPAY',
      paymentStatus: 'PENDING',
      status: 'OPEN',
      items: [{ menuItemId: item5._id, name: 'Paneer Tikka', quantity: 1, priceAtOrderTime: 300, gstSlab: 5, sentToKitchen: false }],
      totalAmountINR: 250,
    });
    const failPayload = JSON.stringify({
      event: 'payment.failed',
      payload: { payment: { entity: { notes: { order_id: failOrderId.toString() } } } },
    });
    const failSig = crypto.createHmac('sha256', process.env.RAZORPAY_WEBHOOK_SECRET).update(failPayload).digest('hex');
    const failWhRes = mockRes();
    await verifyPaymentWebhook({ headers: { 'x-razorpay-signature': failSig }, rawBody: Buffer.from(failPayload), body: JSON.parse(failPayload) }, failWhRes);
    assert.equal(failWhRes.statusCode, 200);
    assert.equal((await RewardVoucher.findById(vFail._id)).status, 'ISSUED');
  });

  // 4. STAMPS LIFECYCLE TESTS
  await t.test('Stamps: parallel single-award idempotency, completion issues 1 voucher, carry-over, card expiry, reverse void & USED-voucher incident, queue fallback', async () => {
    const restaurantId = new mongoose.Types.ObjectId();
    const cust = await seedCustomerWithPoints({ restaurantId, phone: '9911330001', name: 'Stamp Lover', points: 0 });
    const coffeeCat = new mongoose.Types.ObjectId();
    const program = await StampProgram.create({
      restaurantId,
      name: 'Coffee Punch',
      isActive: true,
      stampsRequired: 3,
      earnMode: 'PER_ITEM',
      qualifying: { categoryIds: [coffeeCat] },
      maxStampsPerOrder: 5,
      maxStampsPerDay: null,
      carryOverExtraStamps: true,
      rewardName: 'Free Coffee',
      rewardTemplate: { name: 'Free Coffee', kind: 'FLAT', value: 120 },
      voucherValidityDays: 30,
    });

    const ord1 = new mongoose.Types.ObjectId();
    const stampInput = {
      restaurantId: restaurantId.toString(),
      orderId: ord1.toString(),
      customerId: cust._id.toString(),
      channel: 'POS',
      orderType: 'TAKEAWAY',
      subtotalINR: 400,
      grandTotalINR: 400,
      lines: [{ menuItemId: new mongoose.Types.ObjectId().toString(), categoryId: coffeeCat.toString(), quantity: 4, lineTotalINR: 400 }],
    };

    // Parallel calls for same order -> only ONE StampEntry created; 4 stamps into 3-stamp card -> 1 completed card (voucher issued) + 1 active carry-over card with 1 stamp
    await Promise.all([
      processStampsForOrder(stampInput),
      processStampsForOrder(stampInput),
    ]);
    assert.equal(await StampEntry.countDocuments({ programId: program._id, orderId: ord1 }), 1);
    const vouchersIssued = await RewardVoucher.find({ restaurantId, customerId: cust._id, source: 'STAMP_CARD' });
    assert.equal(vouchersIssued.length, 1);

    const activeCard = await StampCard.findOne({ restaurantId, customerId: cust._id, programId: program._id, status: 'ACTIVE' });
    assert.ok(activeCard);
    assert.equal(activeCard.stampCount, 1); // overflow carried over!

    // Reverse unused voucher order -> voids stamp voucher
    const ord2 = new mongoose.Types.ObjectId();
    const program2 = await StampProgram.create({
      restaurantId,
      name: 'Simple 2-Visit',
      isActive: true,
      stampsRequired: 2,
      earnMode: 'PER_VISIT',
      maxStampsPerOrder: 1,
      rewardName: 'Treat',
      rewardTemplate: { name: 'Treat', kind: 'FLAT', value: 80 },
    });
    // Stamp #1
    await processStampsForOrder({
      restaurantId: restaurantId.toString(),
      orderId: new mongoose.Types.ObjectId().toString(),
      customerId: cust._id.toString(),
      channel: 'POS',
      orderType: 'DINE_IN',
      subtotalINR: 200,
      grandTotalINR: 200,
      lines: [],
    });
    // Stamp #2 completes program2 card
    await processStampsForOrder({
      restaurantId: restaurantId.toString(),
      orderId: ord2.toString(),
      customerId: cust._id.toString(),
      channel: 'POS',
      orderType: 'DINE_IN',
      subtotalINR: 200,
      grandTotalINR: 200,
      lines: [],
    });
    const completed2 = await StampCard.findOne({ restaurantId, customerId: cust._id, programId: program2._id, status: 'COMPLETED' });
    assert.ok(completed2?.voucherId);
    await reverseStampsForOrder({ restaurantId: restaurantId.toString(), orderId: ord2.toString(), reason: 'Cancel unused' });
    assert.equal((await RewardVoucher.findById(completed2.voucherId)).status, 'VOID');

    // If voucher is ALREADY USED before reversal -> STAMP_REVERSAL_AFTER_USE LoyaltyIncident created
    const ord3 = new mongoose.Types.ObjectId();
    await processStampsForOrder({
      restaurantId: restaurantId.toString(),
      orderId: ord3.toString(),
      customerId: cust._id.toString(),
      channel: 'POS',
      orderType: 'DINE_IN',
      subtotalINR: 200,
      grandTotalINR: 200,
      lines: [],
    });
    const completed3 = await StampCard.findOne({ restaurantId, customerId: cust._id, programId: program2._id, status: 'COMPLETED' });
    await RewardVoucher.updateOne({ _id: completed3.voucherId }, { $set: { status: 'USED' } });
    const revUsed = await reverseStampsForOrder({ restaurantId: restaurantId.toString(), orderId: ord3.toString(), reason: 'Late refund' });
    assert.equal(revUsed.incidentsCreated, 1);
    const incStamp = await LoyaltyIncident.findOne({ orderId: ord3, kind: 'STAMP_REVERSAL_AFTER_USE' });
    assert.ok(incStamp);

    // Retry wrapper never throws into billing even when inline runner throws
    const retryRes = await attemptPostCommitAwardsWithRetry(
      { restaurantId: restaurantId.toString(), orderId: ord3.toString(), customerId: cust._id.toString(), channel: 'POS', orderType: 'DINE_IN', subtotalINR: 100, grandTotalINR: 100, lines: [] },
      async () => { throw new Error('Simulated DB transient error'); }
    );
    assert.equal(retryRes.inlineOk, false);
  });

  // 5. MILESTONES, BACKFILL & BIRTHDAY CRON
  await t.test('Milestones: concurrent grant idempotency, createdAt cutoff, backfill dryRun vs apply, birthday cron idempotent', async () => {
    const restaurantId = new mongoose.Types.ObjectId();
    const todayIST = new Date('2026-06-15T06:00:00.000Z'); // June 15 IST
    const milestone = await LoyaltyMilestone.create({
      restaurantId,
      name: '5th Visit Bonus',
      isActive: true,
      createdAt: new Date('2026-06-01T00:00:00Z'),
      trigger: { type: 'VISIT_COUNT', threshold: 5, repeat: 'ONCE' },
      grant: { type: 'BONUS_POINTS', points: 250 },
    });

    const cust = await seedCustomerWithPoints({
      restaurantId,
      phone: '9911440001',
      name: 'Milestone Diner',
      points: 100,
      dob: new Date('1994-06-15T00:00:00.000Z'),
      totalVisits: 5,
    });

    // Order created BEFORE milestone.createdAt should NOT grant automatically
    const preRes = await processMilestonesForOrder({
      restaurantId: restaurantId.toString(),
      orderId: new mongoose.Types.ObjectId().toString(),
      customerId: cust._id.toString(),
      customerBefore: { totalVisits: 4, totalSpend: 1000, tier: 'BRONZE' },
      customerAfter: { totalVisits: 5, totalSpend: 1500, tier: 'BRONZE' },
      orderCreatedAt: new Date('2026-05-15T00:00:00Z'),
      at: todayIST,
    });
    assert.equal(preRes.grantedCount, 0);

    // Parallel calls for qualifying order -> exactly ONE MilestoneGrant
    await Promise.all([
      processMilestonesForOrder({
        restaurantId: restaurantId.toString(),
        orderId: new mongoose.Types.ObjectId().toString(),
        customerId: cust._id.toString(),
        customerBefore: { totalVisits: 4, totalSpend: 1000, tier: 'BRONZE' },
        customerAfter: { totalVisits: 5, totalSpend: 1500, tier: 'BRONZE' },
        orderCreatedAt: todayIST,
        at: todayIST,
      }),
      processMilestonesForOrder({
        restaurantId: restaurantId.toString(),
        orderId: new mongoose.Types.ObjectId().toString(),
        customerId: cust._id.toString(),
        customerBefore: { totalVisits: 4, totalSpend: 1000, tier: 'BRONZE' },
        customerAfter: { totalVisits: 5, totalSpend: 1500, tier: 'BRONZE' },
        orderCreatedAt: todayIST,
        at: todayIST,
      }),
    ]);
    assert.equal(await MilestoneGrant.countDocuments({ milestoneId: milestone._id, customerId: cust._id }), 1);

    // Backfill dryRun vs apply on a milestone created AFTER a customer already hit 5 visits
    const lateMilestone = await LoyaltyMilestone.create({
      restaurantId,
      name: 'Retro Visit 5',
      isActive: true,
      trigger: { type: 'VISIT_COUNT', threshold: 5, repeat: 'ONCE' },
      grant: { type: 'BONUS_POINTS', points: 100 },
    });
    const dry = await backfillMilestone({ restaurantId: restaurantId.toString(), milestoneId: lateMilestone._id.toString(), dryRun: true });
    assert.equal(dry.matchedCount, 1);
    assert.equal(await MilestoneGrant.countDocuments({ milestoneId: lateMilestone._id }), 0);
    const applied = await backfillMilestone({ restaurantId: restaurantId.toString(), milestoneId: lateMilestone._id.toString(), dryRun: false });
    assert.equal(applied.grantedCount, 1);

    // Birthday cron idempotent across reruns
    const bdayM = await LoyaltyMilestone.create({
      restaurantId,
      name: 'Happy Birthday',
      isActive: true,
      createdAt: new Date('2026-01-01T00:00:00Z'),
      trigger: { type: 'BIRTHDAY', birthdayWindow: 'DAY', repeat: 'YEARLY' },
      grant: { type: 'BONUS_POINTS', points: 300 },
    });
    const run1 = await processBirthdayMilestonesCron(todayIST);
    const run2 = await processBirthdayMilestonesCron(todayIST);
    assert.ok(run1.grantedCount >= 1);
    assert.equal(run2.grantedCount, 0);
    assert.equal(await MilestoneGrant.countDocuments({ milestoneId: bdayM._id, customerId: cust._id }), 1);
  });

  // 6. SECURITY & OVERVIEW AGGREGATIONS
  await t.test('Security & Overviews: voucher isolation, JWT identity, 10/min rate limit, getLoyaltyOverview REWARD_CLAIM & getRewardsOverview', async () => {
    const restA = new mongoose.Types.ObjectId();
    const restB = new mongoose.Types.ObjectId();
    const custA = await seedCustomerWithPoints({ restaurantId: restA, phone: '9911550001', name: 'Cust A', points: 500 });
    const custB = await seedCustomerWithPoints({ restaurantId: restA, phone: '9911550002', name: 'Cust B', points: 500 });

    const voucherB = await RewardVoucher.create({
      restaurantId: restA,
      customerId: custB._id,
      source: 'MANUAL',
      code: 'ONLYFORB',
      status: 'ISSUED',
      templateSnapshot: { name: 'B Gift', kind: 'FLAT', value: 50 },
      issuedAt: new Date(),
      expiresAt: new Date(Date.now() + 86400_000),
    });

    // Cross-customer voucher blocked on evaluation & listing
    const evalCrossCust = await resolveAndEvaluateVoucher({
      restaurantId: restA.toString(),
      code: 'ONLYFORB',
      orderContext: { channel: 'ONLINE', orderType: 'DELIVERY', subtotalINR: 300, lines: [{ quantity: 1, lineTotalINR: 300 }] },
      customerId: custA._id.toString(),
    });
    assert.equal(evalCrossCust.evaluation.reasonCode, 'VOUCHER_NOT_FOUND');

    // Cross-restaurant invisibility
    const evalCrossRest = await resolveAndEvaluateVoucher({
      restaurantId: restB.toString(),
      code: 'ONLYFORB',
      orderContext: { channel: 'ONLINE', orderType: 'DELIVERY', subtotalINR: 300, lines: [{ quantity: 1, lineTotalINR: 300 }] },
      customerId: custB._id.toString(),
    });
    assert.equal(evalCrossRest.evaluation.reasonCode, 'VOUCHER_NOT_FOUND');

    // Customer endpoint ignores any attempt to query as another customer; strictly uses JWT
    const listRes = mockRes();
    await listCustomerVouchers(
      { customerAuth: { customerId: custA._id.toString(), restaurantId: restA.toString() }, query: { customerId: custB._id.toString() } },
      listRes
    );
    assert.equal(listRes.body.vouchers.length, 0);

    // Seed REWARD_CLAIM tx + reward + voucher for overview check
    const reward = await LoyaltyReward.create({
      restaurantId: restA,
      name: 'Tea Reward',
      isActive: true,
      costPoints: 50,
      template: { name: 'Tea Reward', kind: 'FLAT', value: 50 },
    });
    await claimReward({
      restaurantId: restA.toString(),
      customerId: custA._id.toString(),
      rewardId: reward._id.toString(),
      idempotencyKey: 'overview-claim-1',
    });

    const loyaltyOvRes = mockRes();
    await getLoyaltyOverview({ user: { restaurantId: restA.toString() }, query: { range: '30d' } }, loyaltyOvRes);
    assert.equal(loyaltyOvRes.body.pointsRedeemedOnRewards, 50);
    assert.ok(loyaltyOvRes.body.pointsRedeemed >= 50);
    assert.ok(loyaltyOvRes.body.dailySeries.some((d) => d.rewardClaimed === 50));

    const rewardsOvRes = mockRes();
    await getRewardsOverview({ user: { restaurantId: restA.toString() }, query: {} }, rewardsOvRes);
    assert.ok(rewardsOvRes.body.vouchersIssued >= 2);
    assert.equal(rewardsOvRes.body.pointsSpentOnRewards, 50);

    // Customer claim route rate limit (10/min -> 11th returns 429)
    const app = express();
    app.use(express.json());
    const customerRewardsRouter = customerRewardRoutes.default?.default || customerRewardRoutes.default;
    app.use('/api/customer', customerRewardsRouter);
    const server = app.listen(0);
    const port = server.address().port;
    try {
      const tokenA = jwt.sign(
        { customerId: custA._id.toString(), restaurantId: restA.toString(), type: 'customer' },
        process.env.JWT_SECRET
      );
      let got429 = false;
      for (let i = 0; i < 12; i++) {
        const r = await fetch(`http://127.0.0.1:${port}/api/customer/rewards/${reward._id.toString()}/claim`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${tokenA}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ idempotencyKey: `rl-${i}`, customerId: custB._id.toString() }),
        });
        if (r.status === 429) {
          got429 = true;
          break;
        }
      }
      assert.equal(got429, true);
    } finally {
      server.close();
    }
  });
});
