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
process.env.RAZORPAY_WEBHOOK_SECRET = 'test_webhook_secret_12345';

import {
  adjust,
  commit,
  consumeLotsFIFO,
  evaluate,
  expireDueLots,
  reverse,
} from '../dist/services/loyaltyEngine/index.js';
import { createOrReplaceHold } from '../dist/services/loyaltyEngine/holds.js';
import { redeemPoints, validateRedemptionRequest } from '../dist/services/loyaltyService.js';
import { verifyPaymentWebhook } from '../dist/controllers/onlineOrder.controller.js';
import {
  listLoyaltyIncidents,
  resolveLoyaltyIncident,
} from '../dist/controllers/loyalty.controller.js';
import customerLoyaltyRoutes from '../dist/routes/customerLoyalty.routes.js';
import { Customer } from '../dist/models/Customer.js';
import { LoyaltyHold } from '../dist/models/LoyaltyHold.js';
import { LoyaltyIncident } from '../dist/models/LoyaltyIncident.js';
import { LoyaltyLot } from '../dist/models/LoyaltyLot.js';
import { LoyaltySettings } from '../dist/models/LoyaltySettings.js';
import { LoyaltySpendEntry } from '../dist/models/LoyaltySpendEntry.js';
import { LoyaltyTransaction } from '../dist/models/LoyaltyTransaction.js';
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
  return Customer.create({
    firstVisitDate: now,
    lastVisitDate: now,
    ...overrides,
  });
}

function signWebhook(bodyObj) {
  const raw = JSON.stringify(bodyObj);
  const sig = crypto
    .createHmac('sha256', process.env.RAZORPAY_WEBHOOK_SECRET)
    .update(raw)
    .digest('hex');
  return { raw, sig };
}

test('Task 0 Hardening Suite', async (t) => {
  try {
    replSet = await MongoMemoryReplSet.create({
      replSet: { count: 1 },
      instanceOpts: [{ launchTimeout: 30000 }],
    });
    await mongoose.connect(replSet.getUri());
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

  await t.test('0a: non-hold debits guard available = loyaltyPoints - heldPoints; expiry & reversal can still run', async () => {
    const restaurantId = new mongoose.Types.ObjectId();
    const actorUserId = new mongoose.Types.ObjectId();
    const settings = await LoyaltySettings.create({
      restaurantId,
      pointsPerRupeeRedemption: 10,
      minimumRedemptionPoints: 10,
      maxRedemptionPercent: 100,
      expiryMonths: 1,
    });

    const cust = await makeCustomer({
      restaurantId,
      phone: '9811111111',
      name: 'Held Guard Customer',
      referralCode: 'HG111111',
      loyaltyPoints: 500,
      heldPoints: 300, // available = 200
    });

    const pastExpiry = new Date(Date.now() - 86_400_000);
    await LoyaltyLot.create({
      customerId: cust._id,
      restaurantId,
      sourceTxId: new mongoose.Types.ObjectId(),
      source: 'EARN',
      pointsOriginal: 300,
      pointsRemaining: 300,
      earnedAt: new Date(Date.now() - 40 * 86_400_000),
      expiresAt: pastExpiry,
      status: 'ACTIVE',
    });
    await LoyaltyLot.create({
      customerId: cust._id,
      restaurantId,
      sourceTxId: new mongoose.Types.ObjectId(),
      source: 'EARN',
      pointsOriginal: 200,
      pointsRemaining: 200,
      earnedAt: new Date(),
      expiresAt: null,
      status: 'ACTIVE',
    });

    // 1. evaluate maxRedeemablePoints respects available (200)
    const ev = await evaluate({
      restaurantId: restaurantId.toString(),
      customer: { id: cust._id.toString() },
      channel: 'POS',
      orderType: 'DINE_IN',
      lines: [],
      subtotalINR: 1000,
      discountsINR: 0,
      taxINR: 0,
      grandTotalINR: 1000,
      at: new Date(),
    });
    assert.equal(ev.maxRedeemablePoints, 200);

    // 2. consumeLotsFIFO rejects > 200 when heldPoints=300
    const fifoFail = await consumeLotsFIFO({
      customerId: cust._id,
      restaurantId,
      pointsToRedeem: 250,
      pointsPerRupeeRedemption: 10,
      expiryMonths: 1,
    });
    assert.ok('error' in fifoFail);

    // 3. loyaltyService.redeemPoints (used by POS /loyalty/:id/redeem) rejects > 200
    const svcFail = await redeemPoints(
      cust._id.toString(),
      restaurantId.toString(),
      250,
      new mongoose.Types.ObjectId().toString(),
      settings
    );
    assert.ok('error' in svcFail);

    // 4. adjust debit rejects > 200
    await assert.rejects(() =>
      adjust({
        restaurantId: restaurantId.toString(),
        customerId: cust._id.toString(),
        points: -250,
        reason: 'Trying to debit held',
        actorUserId: actorUserId.toString(),
        idempotencyKey: 'adj-held-1',
      })
    );

    // 5. validateRedemptionRequest rejects > available (200) as used in processPayment / createDirectBill
    const posValFail = validateRedemptionRequest({
      pointsToRedeem: 250,
      customerBalance: Math.max(0, cust.loyaltyPoints - cust.heldPoints),
      billAfterOtherDiscountsINR: 1000,
      settings,
    });
    assert.ok('error' in posValFail);

    // 6. Expiry proceeds even if remaining loyaltyPoints dips below heldPoints (300)
    const expRes = await expireDueLots(new Date());
    assert.equal(expRes.expiredPoints, 300);
    const custAfterExp = await Customer.findById(cust._id);
    assert.equal(custAfterExp.loyaltyPoints, 200);
    assert.equal(custAfterExp.heldPoints, 300);

    // 7. Reversal of an earn can proceed even when loyaltyPoints <= heldPoints
    const earnOrder = new mongoose.Types.ObjectId();
    await Customer.updateOne({ _id: cust._id }, { $set: { loyaltyPoints: 200, heldPoints: 300 } });
    const snap = await commit({
      restaurantId: restaurantId.toString(),
      customer: { id: cust._id.toString(), phone: cust.phone },
      orderId: earnOrder.toString(),
      channel: 'POS',
      orderType: 'DINE_IN',
      lines: [],
      subtotalINR: 100,
      discountsINR: 0,
      taxINR: 0,
      grandTotalINR: 100,
      at: new Date(),
    });
    assert.ok(snap.pointsEarned > 0);
    const revRes = await reverse(earnOrder.toString(), restaurantId.toString(), 'Refund');
    assert.ok(revRes.reversedCount >= 1);
  });

  await t.test('0b: verifyPaymentWebhook captures hold, consumes lots, applies earn + spend entry, replays idempotently, and handles payment.failed', async () => {
    const restaurantId = new mongoose.Types.ObjectId();
    const branchId = new mongoose.Types.ObjectId();
    await LoyaltySettings.create({
      restaurantId,
      tierMode: 'ROLLING',
      pointsPerRupee: 0.1,
      pointsPerRupeeRedemption: 10,
      minimumRedemptionPoints: 50,
    });

    const cust = await makeCustomer({
      restaurantId,
      phone: '9822222222',
      name: 'Webhook Buyer',
      referralCode: 'WB222222',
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

    const orderId = new mongoose.Types.ObjectId();
    const dummyMenuId = new mongoose.Types.ObjectId();
    const dummyCatId = new mongoose.Types.ObjectId();
    await Order.create({
      _id: orderId,
      restaurantId,
      branchId,
      isOnlineOrder: true,
      customerName: 'Webhook Buyer',
      customerPhone: '9822222222',
      paymentMode: 'RAZORPAY',
      paymentStatus: 'PENDING',
      items: [
        {
          menuItemId: dummyMenuId,
          categoryId: dummyCatId,
          name: 'Biryani',
          quantity: 1,
          priceAtOrderTime: 500,
          gstSlab: 5,
          sentToKitchen: false,
        },
      ],
      totalAmountINR: 500,
      status: 'OPEN',
    });

    const holdRes = await createOrReplaceHold({
      restaurantId,
      customerId: cust._id,
      orderId,
      points: 200,
      discountINR: 20,
    });
    assert.ok(!('error' in holdRes));

    // Deliver signed payment.captured webhook
    const capPayload = {
      event: 'payment.captured',
      payload: { payment: { entity: { notes: { order_id: orderId.toString() } } } },
    };
    const { raw, sig } = signWebhook(capPayload);
    const req1 = { body: capPayload, rawBody: raw, headers: { 'x-razorpay-signature': sig } };
    const res1 = mockRes();
    await verifyPaymentWebhook(req1, res1);
    assert.equal(res1.statusCode, 200);

    const holdAfter = await LoyaltyHold.findOne({ orderId });
    assert.equal(holdAfter.status, 'CAPTURED');
    const custAfterCap = await Customer.findById(cust._id);
    assert.equal(custAfterCap.heldPoints, 0);
    // Earned on paid total ₹480: floor(480 * 0.1) = 48 pts; 500 - 200 + 48 = 348
    assert.equal(custAfterCap.loyaltyPoints, 348);

    const spendEntry = await LoyaltySpendEntry.findOne({ restaurantId, orderId });
    assert.ok(spendEntry);
    assert.equal(spendEntry.amountINR, 480);

    // Replay webhook -> no-op
    const res2 = mockRes();
    await verifyPaymentWebhook(req1, res2);
    assert.equal(res2.statusCode, 200);
    const custAfterReplay = await Customer.findById(cust._id);
    assert.equal(custAfterReplay.loyaltyPoints, 348);

    // payment.failed releases hold
    const failOrderId = new mongoose.Types.ObjectId();
    await Order.create({
      _id: failOrderId,
      restaurantId,
      branchId,
      isOnlineOrder: true,
      customerName: 'Webhook Buyer',
      customerPhone: '9822222222',
      paymentMode: 'RAZORPAY',
      paymentStatus: 'PENDING',
      items: [{ name: 'Biryani', quantity: 1, priceAtOrderTime: 300, gstSlab: 5, sentToKitchen: false }],
      totalAmountINR: 300,
      status: 'OPEN',
    });
    await createOrReplaceHold({
      restaurantId,
      customerId: cust._id,
      orderId: failOrderId,
      points: 100,
      discountINR: 10,
    });
    const failPayload = {
      event: 'payment.failed',
      payload: { payment: { entity: { notes: { order_id: failOrderId.toString() } } } },
    };
    const { raw: rawFail, sig: sigFail } = signWebhook(failPayload);
    const resFail = mockRes();
    await verifyPaymentWebhook(
      { body: failPayload, rawBody: rawFail, headers: { 'x-razorpay-signature': sigFail } },
      resFail
    );
    assert.equal(resFail.statusCode, 200);
    const releasedHold = await LoyaltyHold.findOne({ orderId: failOrderId });
    assert.equal(releasedHold.status, 'RELEASED');
    const custAfterFail = await Customer.findById(cust._id);
    assert.equal(custAfterFail.heldPoints, 0);
  });

  await t.test('0c: customer endpoints block cross-customer/cross-tenant access on summary/history/quote and keep pagination stable under inserts', async () => {
    const restA = new mongoose.Types.ObjectId();
    const restB = new mongoose.Types.ObjectId();
    await Restaurant.create({
      _id: restA,
      name: 'Iso Rest A',
      slug: `iso-a-${Date.now()}`,
      ownerId: new mongoose.Types.ObjectId(),
    });
    await LoyaltySettings.create({ restaurantId: restA, pointsPerRupeeRedemption: 10 });

    const custA = await makeCustomer({
      restaurantId: restA,
      phone: '9833333331',
      name: 'Cust A',
      referralCode: 'ISOA0001',
      loyaltyPoints: 400,
    });
    const custB = await makeCustomer({
      restaurantId: restB,
      phone: '9833333332',
      name: 'Cust B',
      referralCode: 'ISOB0002',
      loyaltyPoints: 999,
    });

    const txs = Array.from({ length: 22 }, (_, i) => ({
      customerId: custA._id,
      restaurantId: restA,
      type: 'EARNED',
      points: 10 + i,
      balanceBefore: i * 10,
      balanceAfter: (i + 1) * 10,
      description: `Tx ${i}`,
    }));
    await LoyaltyTransaction.insertMany(txs);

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
      const tokenBInRestA = jwt.sign(
        { customerId: custB._id.toString(), restaurantId: restA.toString(), type: 'customer' },
        process.env.JWT_SECRET
      );

      // Cross-tenant/customer isolation on summary, history, quote
      for (const [method, path, body] of [
        ['GET', '/api/customer/loyalty/summary', undefined],
        ['GET', '/api/customer/loyalty/history', undefined],
        ['POST', '/api/customer/loyalty/quote', JSON.stringify({ subtotalINR: 500, redeemPoints: 100 })],
      ]) {
        const res = await fetch(`http://127.0.0.1:${port}${path}`, {
          method,
          headers: {
            Authorization: `Bearer ${tokenBInRestA}`,
            ...(body ? { 'Content-Type': 'application/json' } : {}),
          },
          ...(body ? { body } : {}),
        });
        const data = await res.json();
        if (path.endsWith('history')) {
          assert.equal(data.items.length, 0);
        } else if (path.endsWith('quote')) {
          assert.equal(data.availableBalance, 0);
        } else {
          assert.equal(res.status, 404);
        }
      }

      // Page 1, insert a brand new transaction concurrently, then fetch Page 2 -> no duplicates or skips!
      const p1 = await fetch(`http://127.0.0.1:${port}/api/customer/loyalty/history`, {
        headers: { Authorization: `Bearer ${tokenA}` },
      }).then((r) => r.json());
      assert.equal(p1.items.length, 20);

      await LoyaltyTransaction.create({
        customerId: custA._id,
        restaurantId: restA,
        type: 'BONUS',
        points: 50,
        balanceBefore: 400,
        balanceAfter: 450,
        description: 'Concurrent insert',
      });

      const p2 = await fetch(
        `http://127.0.0.1:${port}/api/customer/loyalty/history?cursor=${p1.nextCursor}`,
        { headers: { Authorization: `Bearer ${tokenA}` } }
      ).then((r) => r.json());
      assert.equal(p2.items.length, 2);
      const ids1 = new Set(p1.items.map((x) => x._id));
      for (const item of p2.items) {
        assert.equal(ids1.has(item._id), false);
      }
    } finally {
      server.close();
    }
  });

  await t.test('0d: GET /loyalty/incidents and POST /loyalty/incidents/:id/resolve', async () => {
    const restaurantId = new mongoose.Types.ObjectId();
    const userId = new mongoose.Types.ObjectId();
    const inc = await LoyaltyIncident.create({
      restaurantId,
      customerId: new mongoose.Types.ObjectId(),
      orderId: new mongoose.Types.ObjectId(),
      kind: 'LOYALTY_SHORTFALL',
      shortfallPoints: 40,
      shortfallINR: 4,
      status: 'OPEN',
      notes: 'Test shortfall',
    });

    const listReq = { query: { status: 'OPEN' }, user: { restaurantId: restaurantId.toString() } };
    const listRes = mockRes();
    await listLoyaltyIncidents(listReq, listRes);
    assert.equal(listRes.statusCode, 200);
    assert.equal(listRes.body.incidents.length, 1);

    // Reject short resolutionNote
    const badRes = mockRes();
    await resolveLoyaltyIncident(
      {
        params: { id: inc._id.toString() },
        body: { resolutionNote: 'ok', action: 'WRITTEN_OFF' },
        user: { restaurantId: restaurantId.toString(), userId: userId.toString() },
      },
      badRes
    );
    assert.equal(badRes.statusCode, 400);

    // Resolve validly
    const okRes = mockRes();
    await resolveLoyaltyIncident(
      {
        params: { id: inc._id.toString() },
        body: { resolutionNote: 'Verified with finance and written off', action: 'WRITTEN_OFF' },
        user: { restaurantId: restaurantId.toString(), userId: userId.toString() },
      },
      okRes
    );
    assert.equal(okRes.statusCode, 200);
    assert.equal(okRes.body.incident.status, 'RESOLVED');
    assert.equal(okRes.body.incident.action, 'WRITTEN_OFF');
  });
});
