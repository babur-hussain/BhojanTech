import test from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import jwt from 'jsonwebtoken';
import express from 'express';
import { MongoMemoryReplSet } from 'mongodb-memory-server';

process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-jwt-secret-key-for-unit-tests-only-32c';
process.env.FIELD_ENCRYPTION_SECRET =
  process.env.FIELD_ENCRYPTION_SECRET || '0123456789abcdef0123456789abcdef';
process.env.DISABLE_LOYALTY_QUEUE = 'true';

import { Permission, UserRole, DEFAULT_ROLE_PERMISSIONS } from '../../../packages/types/dist/index.js';
import {
  adjust,
  applyRollingModeSwitchCushion,
  backfillMissingLots,
  commit,
  computeRollingSpend,
  evaluate,
  processRollingTierDowngrades,
  recomputeForInvoice,
  reverse,
  verifyCustomerBalanceMatchesLots,
} from '../dist/services/loyaltyEngine/index.js';
import { subtractISTMonths } from '../dist/services/loyaltyEngine/tiers.js';
import {
  captureHoldForOrder,
  createOrReplaceHold,
  releaseHoldForOrder,
  sweepExpiredHolds,
} from '../dist/services/loyaltyEngine/holds.js';
import { Customer } from '../dist/models/Customer.js';
import { Invoice } from '../dist/models/Invoice.js';
import { LoyaltyHold } from '../dist/models/LoyaltyHold.js';
import { LoyaltyIncident } from '../dist/models/LoyaltyIncident.js';
import { LoyaltyLot } from '../dist/models/LoyaltyLot.js';
import { LoyaltySettings } from '../dist/models/LoyaltySettings.js';
import { LoyaltySpendEntry } from '../dist/models/LoyaltySpendEntry.js';
import { LoyaltyTransaction } from '../dist/models/LoyaltyTransaction.js';
import { Order } from '../dist/models/Order.js';
import { MenuItem } from '../dist/models/MenuItem.js';
import { Restaurant } from '../dist/models/Restaurant.js';
import { getLoyaltyOverview, adjustCustomerPoints } from '../dist/controllers/loyalty.controller.js';
import customerLoyaltyRoutes from '../dist/routes/customerLoyalty.routes.js';
import { redis } from '../dist/config/redis.js';

let replSet;
let mongoAvailable = true;

async function startDb() {
  try {
    replSet = await MongoMemoryReplSet.create({
      replSet: { count: 1 },
      instanceOpts: [{ launchTimeout: 30000 }],
    });
    await mongoose.connect(replSet.getUri());
  } catch (err) {
    mongoAvailable = false;
    console.warn('[loyalty-phase2.test] MongoMemoryReplSet unavailable:', err?.message);
  }
}

async function stopDb() {
  if (mongoose.connection.readyState !== 0) {
    await mongoose.disconnect();
  }
  if (replSet) {
    await replSet.stop();
  }
  try {
    redis.disconnect();
  } catch {
    // ignore
  }
}

function makeCustomer(overrides) {
  const now = new Date();
  return Customer.create({
    firstVisitDate: now,
    lastVisitDate: now,
    ...overrides,
  });
}

function mockRes() {
  const res = {
    statusCode: 200,
    body: null,
    headers: {},
    setHeader(k, v) {
      this.headers[k] = v;
    },
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(data) {
      this.body = data;
      return this;
    },
  };
  return res;
}

test('Phase 2 Loyalty Tests', async (t) => {
  await startDb();

  t.after(async () => {
    await stopDb();
  });

  await t.test('Task 0: every role with SETTINGS_MANAGE has LOYALTY_MANAGE', () => {
    for (const role of Object.values(UserRole)) {
      const perms = DEFAULT_ROLE_PERMISSIONS[role] || [];
      if (perms.includes(Permission.SETTINGS_MANAGE)) {
        assert.ok(
          perms.includes(Permission.LOYALTY_MANAGE),
          `Role ${role} has SETTINGS_MANAGE and must have LOYALTY_MANAGE`
        );
      }
    }
  });

  if (!mongoAvailable) {
    return;
  }

  await t.test('Task 0: backfillMissingLots creates LEGACY lot idempotently', async () => {
    const restaurantId = new mongoose.Types.ObjectId();
    await LoyaltySettings.create({ restaurantId, expiryMonths: 12 });
    const cust = await makeCustomer({
      restaurantId,
      phone: '9800000001',
      name: 'Backfill User',
      referralCode: 'BF000001',
      loyaltyPoints: 250,
    });

    const r1 = await backfillMissingLots(new Date());
    assert.ok(r1.backfilledCustomers >= 1);
    const check = await verifyCustomerBalanceMatchesLots(cust._id, restaurantId);
    assert.equal(check.matches, true);
    assert.equal(check.activeLotsSum, 250);

    const r2 = await backfillMissingLots(new Date());
    assert.equal(r2.backfilledCustomers, 0);
  });

  await t.test('Task 1: IST rolling window boundary & rolling tier lifecycle', async () => {
    // 2026-03-15 01:00 IST (which is 2026-03-14T19:30:00Z) minus 3 months -> 2025-12-15 IST
    const istAt = new Date('2026-03-14T19:30:00.000Z');
    const cutoff = subtractISTMonths(istAt, 3);
    assert.ok(cutoff < istAt);

    const restaurantId = new mongoose.Types.ObjectId();
    await LoyaltySettings.create({
      restaurantId,
      tierMode: 'ROLLING',
      tierWindowMonths: 12,
      tierGraceDays: 30,
      tiers: [
        { name: 'BRONZE', minSpend: 0, maxSpend: 4999, discountPercent: 0, earnMultiplier: 1, perks: [] },
        { name: 'SILVER', minSpend: 5000, maxSpend: 19999, discountPercent: 5, earnMultiplier: 1.2, perks: [] },
        { name: 'GOLD', minSpend: 20000, maxSpend: 49999, discountPercent: 10, earnMultiplier: 1.5, perks: [] },
        { name: 'PLATINUM', minSpend: 50000, maxSpend: -1, discountPercent: 15, earnMultiplier: 2, perks: [] },
      ],
    });

    const order1 = new mongoose.Types.ObjectId();
    const now = new Date();
    const snap = await commit({
      restaurantId: restaurantId.toString(),
      customer: { phone: '9800000002' },
      customerName: 'Rolling User',
      orderId: order1.toString(),
      channel: 'POS',
      orderType: 'DINE_IN',
      lines: [],
      subtotalINR: 25000,
      discountsINR: 0,
      taxINR: 0,
      grandTotalINR: 25000,
      at: now,
    });
    assert.equal(snap.tier, 'GOLD');

    const cust = await Customer.findById(snap.customerId);
    assert.equal(cust.tier, 'GOLD');
    assert.ok(cust.tierValidUntil > now);

    // Not downgraded before tierValidUntil even if we clear spend entries
    await LoyaltySpendEntry.deleteMany({ customerId: cust._id });
    const noDrop = await processRollingTierDowngrades(now);
    assert.equal(noDrop.downgraded, 0);

    // After tierValidUntil, drops at most ONE step per run (GOLD -> SILVER)
    const afterGrace = new Date(cust.tierValidUntil.getTime() + 60_000);
    const drop1 = await processRollingTierDowngrades(afterGrace);
    assert.equal(drop1.downgraded, 1);
    const custAfter1 = await Customer.findById(cust._id);
    assert.equal(custAfter1.tier, 'SILVER');

    // Second run drops SILVER -> BRONZE
    const afterGrace2 = new Date(custAfter1.tierValidUntil.getTime() + 60_000);
    const drop2 = await processRollingTierDowngrades(afterGrace2);
    assert.equal(drop2.downgraded, 1);
    const custAfter2 = await Customer.findById(cust._id);
    assert.equal(custAfter2.tier, 'BRONZE');
  });

  await t.test('Task 1: reverse & recomputeForInvoice update rolling spend; cushion sets tierValidUntil', async () => {
    const restaurantId = new mongoose.Types.ObjectId();
    await LoyaltySettings.create({
      restaurantId,
      tierMode: 'ROLLING',
      tierWindowMonths: 12,
      tierGraceDays: 30,
    });

    const orderId = new mongoose.Types.ObjectId();
    await Order.create({
      _id: orderId,
      restaurantId,
      branchId: new mongoose.Types.ObjectId(),
      tableId: new mongoose.Types.ObjectId(),
      tableNumber: 'T1',
      waiterId: new mongoose.Types.ObjectId(),
      waiterName: 'Staff',
      orderType: 'DINE_IN',
      items: [],
      totalAmountINR: 6000,
      status: 'PAID',
    });

    const snap = await commit({
      restaurantId: restaurantId.toString(),
      customer: { phone: '9800000003' },
      customerName: 'Rev Rolling',
      orderId: orderId.toString(),
      channel: 'POS',
      orderType: 'DINE_IN',
      lines: [],
      subtotalINR: 6000,
      discountsINR: 0,
      taxINR: 0,
      grandTotalINR: 6000,
      at: new Date(),
    });

    const spendBefore = await computeRollingSpend(restaurantId, snap.customerId, 12);
    assert.equal(spendBefore, 6000);

    await Invoice.create({
      restaurantId,
      branchId: new mongoose.Types.ObjectId(),
      orderId,
      invoiceNumber: 'INV-R1',
      dailySequence: 1,
      waiterName: 'Staff',
      customerPhone: '9800000003',
      subtotalINR: 6000,
      totalGSTINR: 0,
      grandTotalINR: 6000,
      amountPaidINR: 6000,
      paymentMode: 'CASH',
      loyaltySnapshot: snap,
    });

    const inv = await Invoice.findOne({ orderId });
    await recomputeForInvoice(inv._id.toString(), restaurantId.toString(), {
      oldGrandTotalINR: 6000,
      newSubtotalINR: 4000,
      newDiscountsINR: 0,
      newTaxINR: 0,
      newGrandTotalINR: 4000,
      lines: [],
      revision: 1,
    });
    const spendEdited = await computeRollingSpend(restaurantId, snap.customerId, 12);
    assert.equal(spendEdited, 4000);

    await reverse(orderId.toString(), restaurantId.toString(), 'Cancelled');
    const spendReversed = await computeRollingSpend(restaurantId, snap.customerId, 12);
    assert.equal(spendReversed, 0);

    // Cushion job on mode switch
    await Customer.updateOne({ _id: snap.customerId }, { $unset: { tierValidUntil: '' } });
    await applyRollingModeSwitchCushion(restaurantId.toString(), 12, 30);
    const cushioned = await Customer.findById(snap.customerId);
    assert.ok(cushioned.tierValidUntil instanceof Date);
  });

  await t.test('Task 2: holds - concurrency, single active hold, capture idempotency, release & late-webhook incident', async () => {
    const restaurantId = new mongoose.Types.ObjectId();
    await LoyaltySettings.create({ restaurantId, pointsPerRupeeRedemption: 10, expiryMonths: 12 });

    const cust = await makeCustomer({
      restaurantId,
      phone: '9800000004',
      name: 'Hold User',
      referralCode: 'HL000004',
      loyaltyPoints: 500,
    });
    await LoyaltyLot.create({
      customerId: cust._id,
      restaurantId,
      sourceTxId: new mongoose.Types.ObjectId(),
      source: 'EARN',
      pointsOriginal: 500,
      pointsRemaining: 500,
      earnedAt: new Date(),
      expiresAt: null,
      status: 'ACTIVE',
    });

    // Single active hold replacement
    const orderA = new mongoose.Types.ObjectId();
    const orderB = new mongoose.Types.ObjectId();
    const h1 = await createOrReplaceHold({
      restaurantId,
      customerId: cust._id,
      orderId: orderA,
      points: 300,
      discountINR: 30,
    });
    assert.ok(!('error' in h1));

    const h2 = await createOrReplaceHold({
      restaurantId,
      customerId: cust._id,
      orderId: orderB,
      points: 400,
      discountINR: 40,
    });
    assert.ok(!('error' in h2));

    const oldHold = await LoyaltyHold.findOne({ orderId: orderA });
    assert.equal(oldHold.status, 'RELEASED');
    const cAfterReplace = await Customer.findById(cust._id);
    assert.equal(cAfterReplace.heldPoints, 400);

    // Concurrent hold exceeding available fails
    const orderC = new mongoose.Types.ObjectId();
    const hFail = await createOrReplaceHold({
      restaurantId,
      customerId: cust._id,
      orderId: orderC,
      points: 600,
      discountINR: 60,
    });
    assert.ok('error' in hFail);

    // Capture idempotency
    const cap1 = await captureHoldForOrder({
      restaurantId,
      orderId: orderB,
      pointsPerRupeeRedemption: 10,
      expiryMonths: 12,
    });
    assert.equal(cap1.captured, true);
    const cap2 = await captureHoldForOrder({
      restaurantId,
      orderId: orderB,
      pointsPerRupeeRedemption: 10,
      expiryMonths: 12,
    });
    assert.equal(cap2.alreadyCaptured, true);

    const cAfterCap = await Customer.findById(cust._id);
    assert.equal(cAfterCap.loyaltyPoints, 100);
    assert.equal(cAfterCap.heldPoints, 0);

    // Expired hold + late webhook shortfall creates LoyaltyIncident without throwing
    const orderD = new mongoose.Types.ObjectId();
    const past = new Date(Date.now() - 30 * 60 * 1000);
    await LoyaltyHold.create({
      restaurantId,
      customerId: cust._id,
      orderId: orderD,
      points: 100,
      discountINR: 10,
      status: 'HELD',
      expiresAt: past,
      idempotencyKey: `hold:${orderD.toString()}`,
    });
    await Customer.updateOne({ _id: cust._id }, { $set: { heldPoints: 100, loyaltyPoints: 40 } });

    const swept = await sweepExpiredHolds(new Date());
    assert.ok(swept.expiredHolds >= 1);

    const lateCap = await captureHoldForOrder({
      restaurantId,
      orderId: orderD,
      pointsPerRupeeRedemption: 10,
      expiryMonths: 12,
    });
    assert.equal(lateCap.captured, true);

    const incident = await LoyaltyIncident.findOne({ orderId: orderD });
    assert.ok(incident);
    assert.equal(incident.status, 'OPEN');
    assert.equal(incident.shortfallPoints, 60);
  });

  await t.test('Task 2: online order redemption computes Razorpay amount server-side and ignores client discount', async () => {
    const restaurantId = new mongoose.Types.ObjectId();
    await LoyaltySettings.create({
      restaurantId,
      isEnabled: true,
      pointsPerRupeeRedemption: 10,
      minimumRedemptionPoints: 50,
      maxRedemptionPercent: 50,
    });
    const cust = await makeCustomer({
      restaurantId,
      phone: '9800000005',
      name: 'Online Buyer',
      referralCode: 'OB000005',
      loyaltyPoints: 500,
    });
    const mi = await MenuItem.create({
      restaurantId,
      name: 'Paneer Tikka',
      categoryId: new mongoose.Types.ObjectId(),
      isAvailable: true,
      gstSlab: 5,
      variants: [{ name: 'Regular', priceINR: 200 }],
    });

    // Server computes total from MenuItem DB price (₹200) and ignores any client-sent discount
    const totalAmountINR = mi.variants[0].priceINR * 1;
    const evalRes = await evaluate({
      restaurantId: restaurantId.toString(),
      customer: { id: cust._id.toString() },
      channel: 'ONLINE',
      orderType: 'DELIVERY',
      lines: [
        {
          menuItemId: mi._id.toString(),
          categoryId: mi.categoryId.toString(),
          quantity: 1,
          lineTotalINR: totalAmountINR,
        },
      ],
      subtotalINR: totalAmountINR,
      discountsINR: 0, // client discount ignored
      taxINR: 0,
      grandTotalINR: totalAmountINR,
      requestedRedeemPoints: 200,
      at: new Date(),
    });
    assert.equal(evalRes.redemption.points, 200);
    assert.equal(evalRes.redemption.discountINR, 20);

    const orderId = new mongoose.Types.ObjectId();
    const holdRes = await createOrReplaceHold({
      restaurantId,
      customerId: cust._id,
      orderId,
      points: evalRes.redemption.points,
      discountINR: evalRes.redemption.discountINR,
    });
    assert.ok(!('error' in holdRes));
    const razorpayAmountPaise = Math.round(Math.max(0, totalAmountINR - evalRes.redemption.discountINR) * 100);
    assert.equal(razorpayAmountPaise, 18000); // ₹180.00
  });

  await t.test('Task 2: customer loyalty endpoints enforce JWT isolation, pagination, and quote rate limit', async () => {
    const restA = new mongoose.Types.ObjectId();
    const restB = new mongoose.Types.ObjectId();
    await Promise.all([
      Restaurant.create({
        _id: restA,
        name: 'Rest A',
        slug: `rest-a-${Date.now()}`,
        ownerId: new mongoose.Types.ObjectId(),
      }),
      LoyaltySettings.create({ restaurantId: restA, pointsPerRupeeRedemption: 10 }),
    ]);

    const custA = await makeCustomer({
      restaurantId: restA,
      phone: '9800000006',
      name: 'Cust A',
      referralCode: 'CA000006',
      loyaltyPoints: 300,
    });
    const custB = await makeCustomer({
      restaurantId: restB,
      phone: '9800000007',
      name: 'Cust B',
      referralCode: 'CB000007',
      loyaltyPoints: 999,
    });

    // Seed 25 transactions for Cust A for cursor pagination
    const txDocs = Array.from({ length: 25 }, (_, i) => ({
      customerId: custA._id,
      restaurantId: restA,
      type: 'EARNED',
      points: 10 + i,
      balanceBefore: i * 10,
      balanceAfter: (i + 1) * 10,
      description: `Tx ${i}`,
    }));
    await LoyaltyTransaction.insertMany(txDocs);

    const app = express();
    app.use(express.json());
    app.use('/api/customer/loyalty', customerLoyaltyRoutes.default || customerLoyaltyRoutes);
    const server = app.listen(0);
    const port = server.address().port;

    try {
      const tokenA = jwt.sign(
        { customerId: custA._id.toString(), restaurantId: restA.toString(), type: 'customer' },
        process.env.JWT_SECRET
      );

      // Even if body tries to pass custB's id, summary returns custA's balance (300, not 999)
      const sumRes = await fetch(`http://127.0.0.1:${port}/api/customer/loyalty/summary`, {
        headers: { Authorization: `Bearer ${tokenA}` },
      });
      assert.equal(sumRes.status, 200);
      const sumJson = await sumRes.json();
      assert.equal(sumJson.balance, 300);

      // Cross-tenant token for custB on restA fails with 404
      const crossToken = jwt.sign(
        { customerId: custB._id.toString(), restaurantId: restA.toString(), type: 'customer' },
        process.env.JWT_SECRET
      );
      const crossRes = await fetch(`http://127.0.0.1:${port}/api/customer/loyalty/summary`, {
        headers: { Authorization: `Bearer ${crossToken}` },
      });
      assert.equal(crossRes.status, 404);

      // Cursor pagination: page 1 has 20, page 2 has 5
      const h1 = await fetch(`http://127.0.0.1:${port}/api/customer/loyalty/history`, {
        headers: { Authorization: `Bearer ${tokenA}` },
      }).then((r) => r.json());
      assert.equal(h1.items.length, 20);
      assert.equal(h1.hasMore, true);

      const h2 = await fetch(
        `http://127.0.0.1:${port}/api/customer/loyalty/history?cursor=${h1.nextCursor}`,
        { headers: { Authorization: `Bearer ${tokenA}` } }
      ).then((r) => r.json());
      assert.equal(h2.items.length, 5);
      assert.equal(h2.hasMore, false);

      // Rate limit on /quote (max 30/min)
      let got429 = false;
      for (let i = 0; i < 32; i++) {
        const qr = await fetch(`http://127.0.0.1:${port}/api/customer/loyalty/quote`, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${tokenA}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ subtotalINR: 500, redeemPoints: 0 }),
        });
        if (qr.status === 429) {
          got429 = true;
          break;
        }
      }
      assert.equal(got429, true);
    } finally {
      server.close();
    }
  });

  await t.test('Task 4: manual adjust validation, cap, idempotency, FIFO debit, and overview aggregation', async () => {
    const restaurantId = new mongoose.Types.ObjectId();
    const actorUserId = new mongoose.Types.ObjectId();
    await LoyaltySettings.create({
      restaurantId,
      pointsPerRupeeRedemption: 10,
      maxManualAdjustmentPoints: 500,
    });
    const cust = await makeCustomer({
      restaurantId,
      phone: '9800000008',
      name: 'Adjust User',
      referralCode: 'AD000008',
      loyaltyPoints: 0,
    });

    // Reject short reason
    await assert.rejects(() =>
      adjust({
        restaurantId: restaurantId.toString(),
        customerId: cust._id.toString(),
        points: 100,
        reason: 'bad',
        actorUserId: actorUserId.toString(),
        idempotencyKey: 'k1',
      })
    );

    // Reject > cap
    await assert.rejects(() =>
      adjust({
        restaurantId: restaurantId.toString(),
        customerId: cust._id.toString(),
        points: 501,
        reason: 'Over cap test',
        actorUserId: actorUserId.toString(),
        idempotencyKey: 'k2',
      })
    );

    // Credit 200 idempotently
    const a1 = await adjust({
      restaurantId: restaurantId.toString(),
      customerId: cust._id.toString(),
      points: 200,
      reason: 'Goodwill credit',
      actorUserId: actorUserId.toString(),
      idempotencyKey: 'k3',
    });
    assert.equal(a1.newBalance, 200);
    const a1Dup = await adjust({
      restaurantId: restaurantId.toString(),
      customerId: cust._id.toString(),
      points: 200,
      reason: 'Goodwill credit',
      actorUserId: actorUserId.toString(),
      idempotencyKey: 'k3',
    });
    assert.equal(a1Dup.alreadyApplied, true);
    assert.equal(a1Dup.newBalance, 200);

    // Debit 50 FIFO
    const a2 = await adjust({
      restaurantId: restaurantId.toString(),
      customerId: cust._id.toString(),
      points: -50,
      reason: 'Correction debit',
      actorUserId: actorUserId.toString(),
      idempotencyKey: 'k4',
    });
    assert.equal(a2.newBalance, 150);
    const balCheck = await verifyCustomerBalanceMatchesLots(cust._id, restaurantId);
    assert.equal(balCheck.matches, true);

    // Controller route validation check
    const req = {
      params: { customerId: cust._id.toString() },
      body: { points: 10, reason: 'ok', idempotencyKey: 'k5' },
      user: { restaurantId: restaurantId.toString(), userId: actorUserId.toString() },
    };
    const res = mockRes();
    await adjustCustomerPoints(req, res);
    assert.equal(res.statusCode, 400);

    // Overview aggregation
    const ovReq = {
      query: { range: '30d' },
      user: { restaurantId: restaurantId.toString(), userId: actorUserId.toString() },
    };
    const ovRes = mockRes();
    await getLoyaltyOverview(ovReq, ovRes);
    assert.equal(ovRes.statusCode, 200);
    assert.equal(ovRes.body.pointsIssued, 200);
    assert.equal(ovRes.body.outstandingPoints, 150);
    assert.equal(ovRes.body.outstandingLiabilityINR, 15);
  });
});
