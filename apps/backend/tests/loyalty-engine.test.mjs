import test from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server';

process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-jwt-secret-key-for-unit-tests-only-32c';
process.env.FIELD_ENCRYPTION_SECRET = process.env.FIELD_ENCRYPTION_SECRET || '0123456789abcdef0123456789abcdef';
process.env.DISABLE_LOYALTY_QUEUE = 'true';

import {
  evaluateEarnRulesPure,
  isWithinISTTimeWindow,
  getISTDayOfWeek,
} from '../dist/services/loyaltyEngine/rules.js';
import {
  commit,
  consumeLotsFIFO,
  createLotAndCredit,
  ensureLotsForCustomer,
  expireDueLots,
  getOrInitSettings,
  recomputeForInvoice,
  reverse,
  verifyCustomerBalanceMatchesLots,
} from '../dist/services/loyaltyEngine/index.js';
import { calculatePointsToEarn } from '../dist/services/loyaltyService.js';
import { Customer } from '../dist/models/Customer.js';
import { LoyaltyLot } from '../dist/models/LoyaltyLot.js';
import { LoyaltySettings } from '../dist/models/LoyaltySettings.js';
import { LoyaltyTransaction } from '../dist/models/LoyaltyTransaction.js';
import { Order } from '../dist/models/Order.js';
import { Invoice } from '../dist/models/Invoice.js';
import { runInTransaction } from '../dist/utils/transaction.js';
import { redis } from '../dist/config/redis.js';

const DEFAULT_TIERS = [
  { name: 'BRONZE', minSpend: 0, maxSpend: 4999, discountPercent: 0, earnMultiplier: 1, perks: [] },
  { name: 'SILVER', minSpend: 5000, maxSpend: 19999, discountPercent: 5, earnMultiplier: 1, perks: [] },
  { name: 'GOLD', minSpend: 20000, maxSpend: 49999, discountPercent: 10, earnMultiplier: 1, perks: [] },
  { name: 'PLATINUM', minSpend: 50000, maxSpend: -1, discountPercent: 15, earnMultiplier: 1, perks: [] },
];

function makeSettings(overrides = {}) {
  return {
    isEnabled: true,
    pointsPerRupee: 0.1,
    earnOn: 'GRAND_TOTAL',
    earnExcludesTax: false,
    earnExcludesRedeemedAmount: false,
    excludedCategoryIds: [],
    maxMultiplier: 5,
    tierDiscountStacksWithPoints: true,
    pointsPerRupeeRedemption: 10,
    minimumRedemptionPoints: 500,
    maxRedemptionPercent: 100,
    expiryMonths: 12,
    firstVisitBonusPoints: 500,
    referralBonusPoints: 200,
    refereeBonusPoints: 0,
    birthdayMultiplier: 3,
    festivalOffers: [
      {
        name: 'Diwali',
        multiplier: 4,
        from: new Date('2026-10-15T00:00:00.000Z'),
        to: new Date('2026-10-25T23:59:59.000Z'),
      },
    ],
    tiers: DEFAULT_TIERS,
    ...overrides,
  };
}

// ─── 1. Regression Guard (22 inputs matching Phase 0) ─────────────────────────

test('loyaltyEngine regression: matches Phase 0 calculatePointsToEarn across 22 inputs', () => {
  const settings = makeSettings();
  const cases = [
    [0, false, false, '2026-05-01T10:00:00Z'],
    [9, false, false, '2026-05-01T10:00:00Z'],
    [10, false, false, '2026-05-01T10:00:00Z'],
    [19, false, false, '2026-05-01T10:00:00Z'],
    [99, false, false, '2026-05-01T10:00:00Z'],
    [100, false, false, '2026-05-01T10:00:00Z'],
    [255, false, false, '2026-05-01T10:00:00Z'],
    [1000, false, false, '2026-05-01T10:00:00Z'],
    [1000, true, false, '2026-05-01T10:00:00Z'],
    [1000, false, true, '2026-05-01T10:00:00Z'],
    [1000, true, true, '2026-05-01T10:00:00Z'],
    [1000, false, false, '2026-10-20T10:00:00Z'],
    [1000, false, true, '2026-10-20T10:00:00Z'],
    [1000, true, true, '2026-10-20T10:00:00Z'],
    [437, true, false, '2026-10-20T10:00:00Z'],
    [437, false, true, '2026-06-15T10:00:00Z'],
    [1234, false, false, '2026-06-15T10:00:00Z'],
    [9999, false, true, '2026-10-20T10:00:00Z'],
    [50, true, false, '2026-06-15T10:00:00Z'],
    [15, false, true, '2026-06-15T10:00:00Z'],
    [333, false, false, '2026-10-15T00:00:00Z'],
    [333, false, true, '2026-10-25T23:59:59Z'],
  ];

  for (const [amount, isFirstVisit, isBirthdayMonth, iso] of cases) {
    const at = new Date(iso);
    const phase0 = calculatePointsToEarn(amount, settings, {
      isFirstVisit,
      isBirthdayMonth,
      visitDate: at,
    });
    const engine = evaluateEarnRulesPure({
      earnBaseINR: amount,
      subtotalINR: amount,
      billAmountINR: amount,
      settings,
      rules: [],
      channel: 'POS',
      orderType: 'DINE_IN',
      lines: [],
      at,
      isFirstVisit,
      isBirthdayMonth,
    });

    assert.equal(engine.basePoints, phase0.basePoints, `basePoints mismatch for ${amount}`);
    assert.equal(engine.bonusPoints, phase0.bonusPoints, `bonusPoints mismatch for ${amount}`);
    assert.equal(engine.totalPoints, phase0.totalPoints, `totalPoints mismatch for ${amount}`);
  }
});

// ─── 2. Rules Engine Pure Tests ───────────────────────────────────────────────

test('loyaltyEngine rules: EXCLUSIVE priority short-circuits, STACKABLE sums (m-1) capped by maxMultiplier', () => {
  const settings = makeSettings({ maxMultiplier: 4, festivalOffers: [] });
  const at = new Date('2026-05-12T12:00:00.000Z'); // Tuesday

  const rules = [
    {
      _id: new mongoose.Types.ObjectId(),
      isActive: true,
      branchIds: [],
      name: 'Stackable 2x',
      priority: 10,
      effect: { type: 'MULTIPLIER', value: 2 },
      stacking: 'STACKABLE',
      conditions: {},
    },
    {
      _id: new mongoose.Types.ObjectId(),
      isActive: true,
      branchIds: [],
      name: 'Stackable 4x',
      priority: 20,
      effect: { type: 'MULTIPLIER', value: 4 },
      stacking: 'STACKABLE',
      conditions: {},
    },
  ];

  // Stacked: 1 + (2 - 1) + (4 - 1) = 5 -> capped at maxMultiplier = 4 -> 1000 * 0.1 * 4 = 400
  const stackedRes = evaluateEarnRulesPure({
    earnBaseINR: 1000,
    subtotalINR: 1000,
    billAmountINR: 1000,
    settings,
    rules,
    channel: 'POS',
    orderType: 'DINE_IN',
    lines: [],
    at,
    isFirstVisit: false,
    isBirthdayMonth: false,
  });
  assert.equal(stackedRes.totalPoints, 400);

  // Add lower-priority-number EXCLUSIVE rule -> wins and short-circuits
  const withExclusive = [
    ...rules,
    {
      _id: new mongoose.Types.ObjectId(),
      isActive: true,
      branchIds: [],
      name: 'VIP Exclusive Rate',
      priority: 5,
      effect: { type: 'RATE_OVERRIDE', value: 0.5 },
      stacking: 'EXCLUSIVE',
      conditions: { tiers: ['GOLD'], minBillINR: 500 },
      maxPointsPerOrder: 300,
    },
  ];
  const exclRes = evaluateEarnRulesPure({
    earnBaseINR: 1000,
    subtotalINR: 1000,
    billAmountINR: 1000,
    settings,
    rules: withExclusive,
    tierConfig: DEFAULT_TIERS[2], // GOLD
    channel: 'POS',
    orderType: 'DINE_IN',
    lines: [],
    at,
    isFirstVisit: false,
    isBirthdayMonth: false,
  });
  // 1000 * 0.5 = 500, capped by maxPointsPerOrder = 300
  assert.equal(exclRes.totalPoints, 300);
});

test('loyaltyEngine rules: category-scoped earning, midnight-crossing IST window, and IST day-of-week', () => {
  const settings = makeSettings({ festivalOffers: [] });
  const cakeCatId = new mongoose.Types.ObjectId();
  const drinkCatId = new mongoose.Types.ObjectId();

  // 2026-05-15T18:00:00Z = 2026-05-15 23:30 IST (Friday = 5)
  const lateFridayUTC = new Date('2026-05-15T18:00:00.000Z');
  // 2026-05-15T20:00:00Z = 2026-05-16 01:30 IST (Saturday = 6)
  const earlySatUTC = new Date('2026-05-15T20:00:00.000Z');
  // 2026-05-15T06:30:00Z = 2026-05-15 12:00 IST (Friday = 5)
  const noonFriUTC = new Date('2026-05-15T06:30:00.000Z');

  assert.equal(getISTDayOfWeek(lateFridayUTC), 5);
  assert.equal(getISTDayOfWeek(earlySatUTC), 6);
  assert.equal(isWithinISTTimeWindow(lateFridayUTC, '22:00', '02:00'), true);
  assert.equal(isWithinISTTimeWindow(earlySatUTC, '22:00', '02:00'), true);
  assert.equal(isWithinISTTimeWindow(noonFriUTC, '22:00', '02:00'), false);

  const catRule = {
    _id: new mongoose.Types.ObjectId(),
    isActive: true,
    branchIds: [],
    name: 'Late Night Cake 3x',
    priority: 1,
    effect: { type: 'MULTIPLIER', value: 3 },
    stacking: 'STACKABLE',
    conditions: {
      categoryIds: [cakeCatId],
      daysOfWeek: [5],
      timeFrom: '22:00',
      timeTo: '02:00',
    },
  };

  // Lines: ₹400 Cake + ₹600 Drink = ₹1000
  // Base global = 100 pts; extra 2x on ₹400 Cake = +80 pts -> 180 pts total
  const res = evaluateEarnRulesPure({
    earnBaseINR: 1000,
    subtotalINR: 1000,
    billAmountINR: 1000,
    settings,
    rules: [catRule],
    channel: 'POS',
    orderType: 'DINE_IN',
    lines: [
      { categoryId: cakeCatId.toString(), quantity: 1, lineTotalINR: 400 },
      { categoryId: drinkCatId.toString(), quantity: 1, lineTotalINR: 600 },
    ],
    at: lateFridayUTC,
    isFirstVisit: false,
    isBirthdayMonth: false,
  });
  assert.equal(res.totalPoints, 180);
});

// ─── 3. Lots, FIFO, Reversal, Expiry, Billing Integration Tests ───────────────

let replSet;
let dbReady = false;

test('loyaltyEngine db: start MongoMemoryReplSet', async (t) => {
  try {
    replSet = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
    await mongoose.connect(replSet.getUri());
    await Customer.syncIndexes();
    await LoyaltyLot.syncIndexes();
    await LoyaltyTransaction.syncIndexes();
    await LoyaltySettings.syncIndexes();
    dbReady = true;
  } catch (err) {
    t.skip(`MongoMemoryReplSet unavailable: ${err?.message || err}`);
  }
});

test('loyaltyEngine db: FIFO consumption consumes soonest-expiry first and null-expiry last', async (t) => {
  if (!dbReady) return t.skip('DB not ready');
  const restaurantId = new mongoose.Types.ObjectId();
  const cust = await Customer.create({
    restaurantId,
    phone: '9911001100',
    name: 'FIFO User',
    firstVisitDate: new Date(),
    lastVisitDate: new Date(),
    referralCode: 'FIFO1001',
    loyaltyPoints: 0,
  });

  const soon = new Date(Date.now() + 10 * 24 * 60 * 60 * 1000);
  const later = new Date(Date.now() + 60 * 24 * 60 * 60 * 1000);

  await createLotAndCredit({
    customerId: cust._id,
    restaurantId,
    points: 100,
    txType: 'EARNED',
    lotSource: 'EARN',
    description: 'Never expires lot',
    expiresAt: null,
    idempotencyKey: `lot-never-${cust._id}`,
  });
  await createLotAndCredit({
    customerId: cust._id,
    restaurantId,
    points: 100,
    txType: 'EARNED',
    lotSource: 'EARN',
    description: 'Later expiry lot',
    expiresAt: later,
    idempotencyKey: `lot-later-${cust._id}`,
  });
  await createLotAndCredit({
    customerId: cust._id,
    restaurantId,
    points: 100,
    txType: 'EARNED',
    lotSource: 'EARN',
    description: 'Soon expiry lot',
    expiresAt: soon,
    idempotencyKey: `lot-soon-${cust._id}`,
  });

  const consumeRes = await consumeLotsFIFO({
    customerId: cust._id,
    restaurantId,
    pointsToRedeem: 150,
    pointsPerRupeeRedemption: 10,
    expiryMonths: 12,
    idempotencyKey: `redeem-fifo-${cust._id}`,
  });
  assert.equal('discountINR' in consumeRes && consumeRes.newBalance, 150);

  const lots = await LoyaltyLot.find({ customerId: cust._id, restaurantId }).lean();
  const soonLot = lots.find((l) => l.expiresAt && new Date(l.expiresAt).getTime() === soon.getTime());
  const laterLot = lots.find((l) => l.expiresAt && new Date(l.expiresAt).getTime() === later.getTime());
  const neverLot = lots.find((l) => l.expiresAt === null);

  assert.equal(soonLot.pointsRemaining, 0);
  assert.equal(soonLot.status, 'CONSUMED');
  assert.equal(laterLot.pointsRemaining, 50);
  assert.equal(neverLot.pointsRemaining, 100);

  const check = await verifyCustomerBalanceMatchesLots(cust._id, restaurantId);
  assert.equal(check.matches, true);
  assert.equal(check.loyaltyPoints, 150);
});

test('loyaltyEngine db: concurrent FIFO redeem cannot overspend and preserves lot invariant', async (t) => {
  if (!dbReady) return t.skip('DB not ready');
  const restaurantId = new mongoose.Types.ObjectId();
  const cust = await Customer.create({
    restaurantId,
    phone: '9911001101',
    name: 'Concurrent FIFO',
    firstVisitDate: new Date(),
    lastVisitDate: new Date(),
    referralCode: 'CFIF1001',
    loyaltyPoints: 0,
  });

  await createLotAndCredit({
    customerId: cust._id,
    restaurantId,
    points: 100,
    txType: 'EARNED',
    lotSource: 'EARN',
    description: 'Initial',
    expiresAt: null,
    idempotencyKey: `c-init-${cust._id}`,
  });

  const [r1, r2] = await Promise.all([
    consumeLotsFIFO({
      customerId: cust._id,
      restaurantId,
      pointsToRedeem: 80,
      pointsPerRupeeRedemption: 10,
      expiryMonths: 12,
      idempotencyKey: `c-red-1-${cust._id}`,
    }),
    consumeLotsFIFO({
      customerId: cust._id,
      restaurantId,
      pointsToRedeem: 80,
      pointsPerRupeeRedemption: 10,
      expiryMonths: 12,
      idempotencyKey: `c-red-2-${cust._id}`,
    }),
  ]);

  assert.equal([r1, r2].filter((r) => !('error' in r)).length, 1);
  assert.equal([r1, r2].filter((r) => 'error' in r).length, 1);

  const check = await verifyCustomerBalanceMatchesLots(cust._id, restaurantId);
  assert.equal(check.matches, true);
  assert.equal(check.loyaltyPoints, 20);
});

test('loyaltyEngine db: lazy LEGACY lot creation + per-lot expiry + reversal restores expired lot as RESTORED', async (t) => {
  if (!dbReady) return t.skip('DB not ready');
  const restaurantId = new mongoose.Types.ObjectId();
  const settings = await getOrInitSettings(restaurantId.toString());
  settings.expiryMonths = 6;
  await settings.save();

  // Customer with legacy balance = 200 and 0 LoyaltyLot rows
  const cust = await Customer.create({
    restaurantId,
    phone: '9911001102',
    name: 'Legacy + Expiry',
    firstVisitDate: new Date(),
    lastVisitDate: new Date(),
    referralCode: 'LEGC1001',
    loyaltyPoints: 200,
  });

  await ensureLotsForCustomer(cust._id, restaurantId, 6);
  const checkAfterLegacy = await verifyCustomerBalanceMatchesLots(cust._id, restaurantId);
  assert.equal(checkAfterLegacy.matches, true);
  assert.equal(checkAfterLegacy.activeLotsSum, 200);

  // Add an already-expired lot (50 pts) and consume it via an order, then reverse after expiry
  const past = new Date(Date.now() - 24 * 60 * 60 * 1000);
  await createLotAndCredit({
    customerId: cust._id,
    restaurantId,
    points: 50,
    txType: 'EARNED',
    lotSource: 'EARN',
    description: 'Soon-expired lot',
    expiresAt: past,
    idempotencyKey: `past-lot-${cust._id}`,
  });

  const order = await Order.create({
    restaurantId,
    tableId: new mongoose.Types.ObjectId(),
    tableNumber: 'T3',
    waiterId: new mongoose.Types.ObjectId(),
    waiterName: 'Staff',
    items: [],
    totalAmountINR: 300,
    status: 'COMPLETED',
    paymentStatus: 'PAID',
  });

  // Consumes the past lot (50 pts) first via FIFO
  await consumeLotsFIFO({
    customerId: cust._id,
    restaurantId,
    pointsToRedeem: 50,
    pointsPerRupeeRedemption: 10,
    expiryMonths: 6,
    orderId: order._id,
    idempotencyKey: `redeem:${order._id.toString()}`,
  });

  // Reverse the redemption: original lot had past expiresAt -> must create a RESTORED lot (+30d)
  await reverse(order._id.toString(), restaurantId.toString(), 'Refunded');
  const restoredLot = await LoyaltyLot.findOne({ customerId: cust._id, source: 'RESTORED' });
  assert.ok(restoredLot);
  assert.equal(restoredLot.pointsRemaining, 50);

  // Test per-lot expiry on a new past-due ACTIVE lot
  await createLotAndCredit({
    customerId: cust._id,
    restaurantId,
    points: 40,
    txType: 'EARNED',
    lotSource: 'EARN',
    description: 'Will expire',
    expiresAt: past,
    idempotencyKey: `exp-due-${cust._id}`,
  });
  const expRes = await expireDueLots(new Date());
  assert.equal(expRes.expiredLots >= 1, true);

  const checkEnd = await verifyCustomerBalanceMatchesLots(cust._id, restaurantId);
  assert.equal(checkEnd.matches, true);
});

test('loyaltyEngine db: failed transaction rolls back lot consumption, duplicate commit is idempotent, and recomputeForInvoice works', async (t) => {
  if (!dbReady) return t.skip('DB not ready');
  const restaurantId = new mongoose.Types.ObjectId();
  const settings = await getOrInitSettings(restaurantId.toString());
  settings.minimumRedemptionPoints = 10;
  await settings.save();

  const cust = await Customer.create({
    restaurantId,
    phone: '9911001103',
    name: 'Billing Engine Tester',
    firstVisitDate: new Date(),
    lastVisitDate: new Date(),
    referralCode: 'BILL1001',
    loyaltyPoints: 0,
  });

  await createLotAndCredit({
    customerId: cust._id,
    restaurantId,
    points: 300,
    txType: 'EARNED',
    lotSource: 'EARN',
    description: 'Seed points',
    expiresAt: null,
    idempotencyKey: `seed-${cust._id}`,
  });

  const failedOrderId = new mongoose.Types.ObjectId();
  await assert.rejects(
    () =>
      runInTransaction(async (session) => {
        const res = await consumeLotsFIFO({
          customerId: cust._id,
          restaurantId,
          pointsToRedeem: 100,
          pointsPerRupeeRedemption: 10,
          expiryMonths: 12,
          orderId: failedOrderId,
          idempotencyKey: `redeem:${failedOrderId}`,
          session,
        });
        assert.equal('discountINR' in res, true);
        throw new Error('Invoice write failed');
      }),
    /Invoice write failed/
  );

  // Lot & balance rolled back completely
  const afterFail = await verifyCustomerBalanceMatchesLots(cust._id, restaurantId);
  assert.equal(afterFail.matches, true);
  assert.equal(afterFail.loyaltyPoints, 300);

  // Duplicate commit with same orderId is idempotent
  const okOrder = await Order.create({
    restaurantId,
    tableId: new mongoose.Types.ObjectId(),
    tableNumber: 'T4',
    waiterId: new mongoose.Types.ObjectId(),
    waiterName: 'Staff',
    items: [],
    totalAmountINR: 1000,
    status: 'COMPLETED',
    paymentStatus: 'PAID',
  });

  const snap1 = await commit({
    restaurantId: restaurantId.toString(),
    customer: { phone: '9911001103' },
    orderId: okOrder._id.toString(),
    channel: 'POS',
    orderType: 'DINE_IN',
    lines: [],
    subtotalINR: 1000,
    discountsINR: 0,
    taxINR: 0,
    grandTotalINR: 1000,
    requestedRedeemPoints: 100,
    at: new Date(),
  });
  assert.equal(snap1.pointsRedeemed, 100);
  assert.equal(snap1.pointsEarned, 100);
  assert.equal(snap1.newBalance, 300);

  // Duplicate commit same orderId: skipRedemption=false, same earn/redeem keys -> no double earn/redeem
  const snap2 = await commit({
    restaurantId: restaurantId.toString(),
    customer: { phone: '9911001103' },
    orderId: okOrder._id.toString(),
    channel: 'POS',
    orderType: 'DINE_IN',
    lines: [],
    subtotalINR: 1000,
    discountsINR: 0,
    taxINR: 0,
    grandTotalINR: 1000,
    requestedRedeemPoints: 100,
    at: new Date(),
  });
  assert.equal(snap2.newBalance, 300);

  // Create invoice with loyaltySnapshot, then test recomputeForInvoice
  const inv = await Invoice.create({
    invoiceNumber: `TST-${Date.now()}`,
    restaurantId,
    orderId: okOrder._id,
    waiterName: 'Staff',
    orderType: 'DINE_IN',
    lineItems: [],
    subtotalINR: 1000,
    gstBreakup: [],
    totalGSTINR: 0,
    roundOff: 0,
    grandTotalINR: 1000,
    paymentMode: 'UPI',
    amountPaidINR: 1000,
    dailySequence: 1,
    customerPhone: '9911001103',
    loyaltySnapshot: snap1,
  });

  // Reject edit if newGrandTotalINR < prior redemptionDiscountINR (₹10)
  await assert.rejects(
    () =>
      recomputeForInvoice(inv._id.toString(), restaurantId.toString(), {
        oldGrandTotalINR: 1000,
        newSubtotalINR: 5,
        newDiscountsINR: 0,
        newTaxINR: 0,
        newGrandTotalINR: 5,
        lines: [],
        revision: 1,
      }),
    /cannot be less than loyalty redemption discount/
  );

  // Valid edit to ₹1500: reverses 100 earned pts and earns 150 pts -> balance 350
  const recomputed = await recomputeForInvoice(inv._id.toString(), restaurantId.toString(), {
    oldGrandTotalINR: 1000,
    newSubtotalINR: 1500,
    newDiscountsINR: 0,
    newTaxINR: 0,
    newGrandTotalINR: 1500,
    lines: [],
    revision: 1,
  });
  assert.equal(recomputed.pointsEarned, 150);
  assert.equal(recomputed.newBalance, 350);

  const checkFinal = await verifyCustomerBalanceMatchesLots(cust._id, restaurantId);
  assert.equal(checkFinal.matches, true);
  assert.equal(checkFinal.loyaltyPoints, 350);
});

test('loyaltyEngine db: close MongoMemoryReplSet', async () => {
  if (mongoose.connection.readyState !== 0) {
    await mongoose.disconnect();
  }
  if (replSet) {
    await replSet.stop();
  }
  redis.disconnect();
});
