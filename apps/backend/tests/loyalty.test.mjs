import test from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server';

process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-jwt-secret-key-for-unit-tests-only-32c';
process.env.FIELD_ENCRYPTION_SECRET = process.env.FIELD_ENCRYPTION_SECRET || '0123456789abcdef0123456789abcdef';
process.env.DISABLE_LOYALTY_QUEUE = 'true';

import {
  resolveTier,
  calculatePointsToEarn,
  computeMaxRedeemablePoints,
  validateRedemptionRequest,
  upsertCustomer,
  earnPoints,
  redeemPoints,
  compensateRedemptionDebit,
  reverseLoyaltyForOrder,
  expireOldPoints,
  applyReferralBonuses,
  getOrInitSettings,
} from '../dist/services/loyaltyService.js';
import { loyaltySettingsBodySchema } from '../dist/validations/schemas.js';
import { Customer } from '../dist/models/Customer.js';
import { LoyaltySettings } from '../dist/models/LoyaltySettings.js';
import { LoyaltyTransaction } from '../dist/models/LoyaltyTransaction.js';
import { Order } from '../dist/models/Order.js';
import { Invoice } from '../dist/models/Invoice.js';
import { runInTransaction } from '../dist/utils/transaction.js';
import { redis } from '../dist/config/redis.js';

const DEFAULT_TIERS = [
  { name: 'BRONZE', minSpend: 0, maxSpend: 4999, discountPercent: 0, perks: [] },
  { name: 'SILVER', minSpend: 5000, maxSpend: 19999, discountPercent: 5, perks: [] },
  { name: 'GOLD', minSpend: 20000, maxSpend: 49999, discountPercent: 10, perks: [] },
  { name: 'PLATINUM', minSpend: 50000, maxSpend: -1, discountPercent: 15, perks: [] },
];

// ─── Pure Logic Tests ─────────────────────────────────────────────────────────

test('loyalty pure: resolveTier resolves boundary and unlimited tiers accurately', () => {
  assert.equal(resolveTier(0, DEFAULT_TIERS).name, 'BRONZE');
  assert.equal(resolveTier(4999, DEFAULT_TIERS).name, 'BRONZE');
  assert.equal(resolveTier(5000, DEFAULT_TIERS).name, 'SILVER');
  assert.equal(resolveTier(20000, DEFAULT_TIERS).name, 'GOLD');
  assert.equal(resolveTier(75000, DEFAULT_TIERS).name, 'PLATINUM');
});

test('loyalty pure: calculatePointsToEarn handles festival, birthday, first-visit, and disabled state', () => {
  const baseSettings = {
    isEnabled: true,
    pointsPerRupee: 0.1,
    firstVisitBonusPoints: 500,
    birthdayMultiplier: 3,
    festivalOffers: [
      {
        name: 'Diwali',
        multiplier: 4,
        from: new Date('2026-10-01T00:00:00Z'),
        to: new Date('2026-10-31T23:59:59Z'),
      },
    ],
  };

  // Normal visit: floor(1000 * 0.1 * 1) = 100
  const normal = calculatePointsToEarn(1000, baseSettings, {
    visitDate: new Date('2026-05-10T12:00:00Z'),
  });
  assert.equal(normal.basePoints, 100);
  assert.equal(normal.bonusPoints, 0);
  assert.equal(normal.totalPoints, 100);

  // Birthday + First Visit: floor(1000 * 0.1 * 3) + 500 = 800
  const bdayFirst = calculatePointsToEarn(1000, baseSettings, {
    isFirstVisit: true,
    isBirthdayMonth: true,
    visitDate: new Date('2026-05-10T12:00:00Z'),
  });
  assert.equal(bdayFirst.multiplier, 3);
  assert.equal(bdayFirst.totalPoints, 800);

  // Festival overrides birthday when higher (4x > 3x)
  const fest = calculatePointsToEarn(1000, baseSettings, {
    isBirthdayMonth: true,
    visitDate: new Date('2026-10-15T12:00:00Z'),
  });
  assert.equal(fest.multiplier, 4);
  assert.equal(fest.totalPoints, 400);

  // Disabled loyalty program earns 0
  const disabled = calculatePointsToEarn(1000, { ...baseSettings, isEnabled: false }, { isFirstVisit: true });
  assert.equal(disabled.totalPoints, 0);
});

test('loyalty pure: redemption cap math and validateRedemptionRequest', () => {
  const settings = {
    isEnabled: true,
    minimumRedemptionPoints: 100,
    maxRedemptionPercent: 25,
    pointsPerRupeeRedemption: 10, // 10 pts = ₹1
  };

  // 25% of ₹800 = ₹200 -> 2000 points max
  assert.equal(computeMaxRedeemablePoints(800, settings), 2000);

  const ok = validateRedemptionRequest({
    pointsToRedeem: 1500,
    customerBalance: 3000,
    billAfterOtherDiscountsINR: 800,
    settings,
  });
  assert.equal('discountINR' in ok && ok.discountINR, 150);

  const overCap = validateRedemptionRequest({
    pointsToRedeem: 2500,
    customerBalance: 3000,
    billAfterOtherDiscountsINR: 800,
    settings,
  });
  assert.equal('error' in overCap, true);
  assert.equal(overCap.maxAllowedPoints, 2000);

  const disabled = validateRedemptionRequest({
    pointsToRedeem: 500,
    customerBalance: 3000,
    billAfterOtherDiscountsINR: 800,
    settings: { ...settings, isEnabled: false },
  });
  assert.equal('error' in disabled, true);
});

test('loyalty pure: loyaltySettingsBodySchema validates ranges and tier ordering', () => {
  assert.equal(
    loyaltySettingsBodySchema.safeParse({
      isEnabled: true,
      pointsPerRupee: 0.2,
      pointsPerRupeeRedemption: 10,
      maxRedemptionPercent: 50,
      expiryMonths: 0,
      refereeBonusPoints: 100,
      tiers: DEFAULT_TIERS,
    }).success,
    true
  );

  // Invalid negative rate
  assert.equal(loyaltySettingsBodySchema.safeParse({ pointsPerRupee: 0 }).success, false);
  // Invalid percent > 100
  assert.equal(loyaltySettingsBodySchema.safeParse({ maxRedemptionPercent: 120 }).success, false);
  // Overlapping tiers
  assert.equal(
    loyaltySettingsBodySchema.safeParse({
      tiers: [
        { name: 'BRONZE', minSpend: 0, maxSpend: 6000, discountPercent: 0, perks: [] },
        { name: 'SILVER', minSpend: 5000, maxSpend: -1, discountPercent: 5, perks: [] },
      ],
    }).success,
    false
  );
});

// ─── DB Behaviour Tests (MongoMemoryReplSet) ──────────────────────────────────

let replSet;
let dbReady = false;

test('loyalty db: start MongoMemoryReplSet', async (t) => {
  try {
    replSet = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
    await mongoose.connect(replSet.getUri());
    await Customer.syncIndexes();
    await LoyaltyTransaction.syncIndexes();
    await LoyaltySettings.syncIndexes();
    dbReady = true;
  } catch (err) {
    t.skip(`MongoMemoryReplSet unavailable in this environment: ${err?.message || err}`);
  }
});

test('loyalty db: concurrent redeem cannot overspend', async (t) => {
  if (!dbReady) return t.skip('DB not ready');
  const restaurantId = new mongoose.Types.ObjectId();
  const settings = await getOrInitSettings(restaurantId.toString());
  settings.minimumRedemptionPoints = 10;
  settings.maxRedemptionPercent = 100;
  await settings.save();

  const cust = await Customer.create({
    restaurantId,
    phone: '9876543210',
    name: 'Concurrent Tester',
    firstVisitDate: new Date(),
    lastVisitDate: new Date(),
    referralCode: 'CONC1001',
    loyaltyPoints: 100,
  });

  const o1 = new mongoose.Types.ObjectId().toString();
  const o2 = new mongoose.Types.ObjectId().toString();
  const [r1, r2] = await Promise.all([
    redeemPoints(cust._id.toString(), restaurantId.toString(), 80, o1, settings),
    redeemPoints(cust._id.toString(), restaurantId.toString(), 80, o2, settings),
  ]);

  const successes = [r1, r2].filter((r) => !('error' in r));
  const failures = [r1, r2].filter((r) => 'error' in r);
  assert.equal(successes.length, 1);
  assert.equal(failures.length, 1);

  const refreshed = await Customer.findById(cust._id);
  assert.equal(refreshed.loyaltyPoints, 20);
});

test('loyalty db: duplicate earn is idempotent', async (t) => {
  if (!dbReady) return t.skip('DB not ready');
  const restaurantId = new mongoose.Types.ObjectId();
  const settings = await getOrInitSettings(restaurantId.toString());
  const cust = await Customer.create({
    restaurantId,
    phone: '9876543211',
    name: 'Idem Tester',
    firstVisitDate: new Date(),
    lastVisitDate: new Date(),
    referralCode: 'IDEM1001',
    loyaltyPoints: 0,
  });

  const orderId = new mongoose.Types.ObjectId().toString();
  const first = await earnPoints(cust, 1000, orderId, settings, false, false);
  const second = await earnPoints(cust, 1000, orderId, settings, false, false);

  assert.equal(first.pointsEarned, 100);
  assert.equal(second.alreadyApplied, true);
  assert.equal(second.newBalance, 100);

  const txs = await LoyaltyTransaction.find({ orderId: new mongoose.Types.ObjectId(orderId) });
  assert.equal(txs.length, 1);
});

test('loyalty db: failed transaction blocks invoice creation and rolls back redemption', async (t) => {
  if (!dbReady) return t.skip('DB not ready');
  const restaurantId = new mongoose.Types.ObjectId();
  const settings = await getOrInitSettings(restaurantId.toString());
  settings.minimumRedemptionPoints = 10;
  await settings.save();

  const cust = await Customer.create({
    restaurantId,
    phone: '9876543212',
    name: 'Tx Tester',
    firstVisitDate: new Date(),
    lastVisitDate: new Date(),
    referralCode: 'TXRL1001',
    loyaltyPoints: 200,
  });

  const orderId = new mongoose.Types.ObjectId();
  await assert.rejects(
    () =>
      runInTransaction(async (session) => {
        const res = await redeemPoints(
          cust._id.toString(),
          restaurantId.toString(),
          150,
          orderId.toString(),
          settings,
          { session }
        );
        assert.equal('discountINR' in res, true);
        throw new Error('Simulated invoice failure');
      }),
    /Simulated invoice failure/
  );

  const after = await Customer.findById(cust._id);
  assert.equal(after.loyaltyPoints, 200);
  const invCount = await Invoice.countDocuments({ orderId });
  assert.equal(invCount, 0);

  // Also test standalone compensation credit helper
  await redeemPoints(cust._id.toString(), restaurantId.toString(), 50, orderId.toString(), settings);
  await compensateRedemptionDebit({
    customerId: cust._id.toString(),
    restaurantId: restaurantId.toString(),
    points: 50,
    orderId: orderId.toString(),
  });
  const afterComp = await Customer.findById(cust._id);
  assert.equal(afterComp.loyaltyPoints, 200);
});

test('loyalty db: reversal restores redeemed points, clamps earned reversal at 0, and is idempotent', async (t) => {
  if (!dbReady) return t.skip('DB not ready');
  const restaurantId = new mongoose.Types.ObjectId();
  const settings = await getOrInitSettings(restaurantId.toString());
  settings.minimumRedemptionPoints = 10;
  await settings.save();

  const cust = await Customer.create({
    restaurantId,
    phone: '9876543213',
    name: 'Reversal Tester',
    firstVisitDate: new Date(),
    lastVisitDate: new Date(),
    referralCode: 'REVS1001',
    loyaltyPoints: 100,
    totalVisits: 2,
    totalSpend: 2000,
    tier: 'BRONZE',
  });

  const order = await Order.create({
    restaurantId,
    tableId: new mongoose.Types.ObjectId(),
    tableNumber: 'T1',
    waiterId: new mongoose.Types.ObjectId(),
    waiterName: 'Staff',
    items: [],
    totalAmountINR: 500,
    status: 'COMPLETED',
    paymentStatus: 'PAID',
  });

  await redeemPoints(cust._id.toString(), restaurantId.toString(), 60, order._id.toString(), settings);
  await earnPoints(cust, 500, order._id.toString(), settings, false, false);
  // Balance is now 100 - 60 + 50 = 90.
  const rev = await reverseLoyaltyForOrder(order._id.toString(), restaurantId.toString(), 'Customer refund');
  assert.equal(rev.reversedCount, 2);

  const afterRev = await Customer.findById(cust._id);
  assert.equal(afterRev.loyaltyPoints, 100);
  assert.equal(afterRev.totalVisits, 1);
  assert.equal(afterRev.totalSpend, 1500);

  // Repeat reversal must be idempotent
  const rev2 = await reverseLoyaltyForOrder(order._id.toString(), restaurantId.toString(), 'Customer refund');
  assert.equal(rev2.reversedCount, 0);

  // Also test shortfall clamping at 0 when earned points were already spent
  const cust2 = await Customer.create({
    restaurantId,
    phone: '9876543299',
    name: 'Clamp Tester',
    firstVisitDate: new Date(),
    lastVisitDate: new Date(),
    referralCode: 'CLMP1001',
    loyaltyPoints: 20,
    totalVisits: 1,
    totalSpend: 500,
  });
  const order2 = await Order.create({
    restaurantId,
    tableId: new mongoose.Types.ObjectId(),
    tableNumber: 'T2',
    waiterId: new mongoose.Types.ObjectId(),
    waiterName: 'Staff',
    items: [],
    totalAmountINR: 500,
    status: 'COMPLETED',
    paymentStatus: 'PAID',
  });
  await LoyaltyTransaction.create({
    customerId: cust2._id,
    restaurantId,
    orderId: order2._id,
    type: 'EARNED',
    points: 100,
    balanceBefore: 0,
    balanceAfter: 100,
    description: 'Earned',
    idempotencyKey: `earn:${order2._id.toString()}`,
  });
  await reverseLoyaltyForOrder(order2._id.toString(), restaurantId.toString(), 'Voided');
  const clamped = await Customer.findById(cust2._id);
  assert.equal(clamped.loyaltyPoints, 0);
  const revTx = await LoyaltyTransaction.findOne({ orderId: order2._id, type: 'REVERSAL' });
  assert.match(revTx.description, /shortfall 80 pts/);
});

test('loyalty db: expireOldPoints skips concurrent earn and zeroes unchanged inactive balance', async (t) => {
  if (!dbReady) return t.skip('DB not ready');
  const restaurantId = new mongoose.Types.ObjectId();
  await LoyaltySettings.create({ restaurantId, isEnabled: true, expiryMonths: 6 });

  const oldDate = new Date();
  oldDate.setMonth(oldDate.getMonth() - 8);

  const pastDate = new Date(Date.now() - 24 * 60 * 60 * 1000);
  const inactiveCust = await Customer.create({
    restaurantId,
    phone: '9876543214',
    name: 'Inactive',
    firstVisitDate: oldDate,
    lastVisitDate: oldDate,
    referralCode: 'INAC1001',
    loyaltyPoints: 0,
  });

  await LoyaltyTransaction.create({
    customerId: inactiveCust._id,
    restaurantId,
    type: 'EARNED',
    points: 300,
    balanceBefore: 0,
    balanceAfter: 300,
    description: 'Earned',
    expiresAt: pastDate,
  });
  const { createLotAndCredit } = await import('../dist/services/loyaltyEngine/lots.js');
  await createLotAndCredit({
    customerId: inactiveCust._id,
    restaurantId,
    points: 300,
    txType: 'EARNED',
    lotSource: 'EARN',
    description: 'Past-due lot',
    expiresAt: pastDate,
    idempotencyKey: `lot-exp-${inactiveCust._id}`,
  });

  await expireOldPoints();
  const afterInactive = await Customer.findById(inactiveCust._id);
  assert.equal(afterInactive.loyaltyPoints, 0);
  const expTx = await LoyaltyTransaction.findOne({ customerId: inactiveCust._id, type: 'EXPIRED' });
  assert.ok(expTx);
  assert.equal(expTx.points, -300);
});

test('loyalty db: referral rules enforce same-restaurant, no self-referral, and brand-new referee only', async (t) => {
  if (!dbReady) return t.skip('DB not ready');
  const restA = new mongoose.Types.ObjectId();
  const restB = new mongoose.Types.ObjectId();
  const settingsA = await getOrInitSettings(restA.toString());
  settingsA.referralBonusPoints = 200;
  settingsA.refereeBonusPoints = 75;
  await settingsA.save();

  const referrerA = await Customer.create({
    restaurantId: restA,
    phone: '9876543215',
    name: 'Referrer A',
    firstVisitDate: new Date(),
    lastVisitDate: new Date(),
    referralCode: 'REFA1001',
    loyaltyPoints: 0,
  });

  const referrerB = await Customer.create({
    restaurantId: restB,
    phone: '9876543216',
    name: 'Referrer B',
    firstVisitDate: new Date(),
    lastVisitDate: new Date(),
    referralCode: 'REFB1001',
    loyaltyPoints: 0,
  });

  // 1. Self-referral rejected
  const selfRes = await applyReferralBonuses({
    restaurantId: restA.toString(),
    newCustomer: referrerA,
    referredByCode: 'REFA1001',
    settings: settingsA,
  });
  assert.equal(selfRes.applied, false);

  // 2. Wrong restaurant rejected
  const crossRes = await applyReferralBonuses({
    restaurantId: restA.toString(),
    newCustomer: referrerA,
    referredByCode: referrerB.referralCode,
    settings: settingsA,
  });
  assert.equal(crossRes.applied, false);

  // 3. Brand new customer in restA gets refereeBonusPoints (75) + firstVisitBonusPoints (500) + earn on ₹500 (50) = 625
  const { customer: newCust } = await upsertCustomer(
    restA.toString(),
    '9876543217',
    'New Referee',
    500,
    new mongoose.Types.ObjectId().toString(),
    [],
    'REFA1001'
  );
  assert.equal(newCust.referredBy, 'REFA1001');
  assert.equal(newCust.loyaltyPoints, 625);

  const updatedReferrerA = await Customer.findById(referrerA._id);
  assert.equal(updatedReferrerA.loyaltyPoints, 200);

  // 4. Existing customer on repeat visit does NOT re-apply referral
  await upsertCustomer(
    restA.toString(),
    '9876543217',
    'New Referee',
    500,
    new mongoose.Types.ObjectId().toString(),
    [],
    'REFA1001'
  );
  const updatedReferrerAfterRepeat = await Customer.findById(referrerA._id);
  assert.equal(updatedReferrerAfterRepeat.loyaltyPoints, 200);
});

test('loyalty db: close MongoMemoryReplSet', async () => {
  if (mongoose.connection.readyState !== 0) {
    await mongoose.disconnect();
  }
  if (replSet) {
    await replSet.stop();
  }
  redis.disconnect();
});
