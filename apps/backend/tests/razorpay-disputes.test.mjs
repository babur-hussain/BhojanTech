import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import test, { after, before, beforeEach } from 'node:test';
import express from 'express';
import mongoose from 'mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server';

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-jwt-secret-key-min-32-chars-123456';
process.env.ENCRYPTION_KEY =
  process.env.ENCRYPTION_KEY || '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
process.env.GIFTCARD_HMAC_SECRET = process.env.GIFTCARD_HMAC_SECRET || 'test-giftcard-hmac-secret-1234567890';
process.env.GIFTCARD_REVEAL_KEY = process.env.GIFTCARD_REVEAL_KEY || 'test-giftcard-reveal-key-separate-987654';
process.env.RAZORPAY_WEBHOOK_SECRET = 'rzp_test_webhook_secret_xyz123';

const { UserRole, DEFAULT_ROLE_PERMISSIONS } = await import('@restaurant/types');
const { redis } = await import('../dist/config/redis.js');
const { generateTokens } = await import('../dist/utils/jwt.js');

const { Restaurant } = await import('../dist/models/Restaurant.js');
const { Branch } = await import('../dist/models/Branch.js');
const { User } = await import('../dist/models/User.js');
const { Customer } = await import('../dist/models/Customer.js');
const { Order } = await import('../dist/models/Order.js');
const { LoyaltySettings } = await import('../dist/models/LoyaltySettings.js');
const { Wallet } = await import('../dist/models/Wallet.js');
const { WalletSettings } = await import('../dist/models/WalletSettings.js');
const { WalletTopup } = await import('../dist/models/WalletTopup.js');
const { WalletTransaction } = await import('../dist/models/WalletTransaction.js');
const { GiftCard } = await import('../dist/models/GiftCard.js');
const { LoyaltyIncident } = await import('../dist/models/LoyaltyIncident.js');
const { AuditLog } = await import('../dist/models/AuditLog.js');
const { Coupon } = await import('../dist/models/Coupon.js');
const { CouponRedemption } = await import('../dist/models/CouponRedemption.js');
const { StampProgram } = await import('../dist/models/StampProgram.js');
const { StampCard } = await import('../dist/models/StampCard.js');
const { StampEntry } = await import('../dist/models/StampEntry.js');

const { createLotAndCredit } = await import('../dist/services/loyaltyEngine/lots.js');
const { reserveOrCommitCoupon } = await import('../dist/services/couponEngine/index.js');
const { processStampsForOrder } = await import('../dist/services/rewardEngine/stamps.js');
const {
  topupStart,
  topupConfirmFromWebhook,
  spend,
  purchaseGiftCardStart,
  activateGiftCardFromWebhook,
  redeemGiftCard,
  getOrCreateWallet,
} = await import('../dist/services/walletService/index.js');
const { stopLoyaltyEventWorker } = await import('../dist/services/loyaltyEngine/events.js');
const { stopAwardsWorker } = await import('../dist/services/rewardEngine/awardsQueue.js');
const { stopMessagingWorkers } = await import('../dist/services/messaging/queue.js');
const { errorHandler } = await import('../dist/middleware/error.middleware.js');

function unwrapRouter(mod) {
  if (typeof mod === 'function') return mod;
  if (typeof mod?.default === 'function') return mod.default;
  if (typeof mod?.default?.default === 'function') return mod.default.default;
  throw new Error('Could not unwrap router');
}

const onlineOrderRoutes = unwrapRouter(await import('../dist/routes/onlineOrder.routes.js'));
const orderRoutes = unwrapRouter(await import('../dist/routes/order.routes.js'));

let replSet;
let server;
let baseUrl;
const T0 = new Date('2026-06-15T10:00:00.000Z');

function signRazorpay(bodyStr, secret = process.env.RAZORPAY_WEBHOOK_SECRET) {
  return crypto.createHmac('sha256', secret).update(bodyStr).digest('hex');
}

async function sendWebhook(payloadObj, sigOverride) {
  const raw = JSON.stringify(payloadObj);
  const signature = sigOverride ?? signRazorpay(raw);
  const res = await fetch(`${baseUrl}/api/online-orders/webhook`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-razorpay-signature': signature,
    },
    body: raw,
  });
  const json = await res.json();
  return { status: res.status, json };
}

async function seedFixture() {
  const ownerId = new mongoose.Types.ObjectId();
  const restaurant = await Restaurant.create({
    name: 'Dispute Diner',
    address: '99 Food St',
    phone: '9800002200',
    ownerId,
    isActive: true,
    plan: 'PRO',
  });
  const branch = await Branch.create({
    restaurantId: restaurant._id,
    name: 'Main Branch',
    address: '99 Food St',
    city: 'Mumbai',
    pincode: '400001',
    phone: '9800002201',
    invoicePrefix: 'DD',
    isActive: true,
  });
  const owner = await User.create({
    _id: ownerId,
    restaurantId: restaurant._id,
    branchId: branch._id,
    firebaseUid: `uid-owner-${Date.now()}-${Math.random()}`,
    name: 'Owner',
    email: `owner-${Date.now()}-${Math.random()}@test.com`,
    role: UserRole.OWNER,
    permissions: DEFAULT_ROLE_PERMISSIONS[UserRole.OWNER],
    isActive: true,
  });
  const customer = await Customer.create({
    restaurantId: restaurant._id,
    name: 'Alice Guest',
    phone: '9876500001',
    referralCode: `D${Date.now().toString(36).toUpperCase().slice(-6)}1`,
    firstVisitDate: T0,
    lastVisitDate: T0,
  });
  const recipient = await Customer.create({
    restaurantId: restaurant._id,
    name: 'Bob Recipient',
    phone: '9876500002',
    referralCode: `D${Date.now().toString(36).toUpperCase().slice(-6)}2`,
    firstVisitDate: T0,
    lastVisitDate: T0,
  });

  await LoyaltySettings.create({
    restaurantId: restaurant._id,
    isEnabled: true,
    couponsEnabled: true,
    rewardsEnabled: true,
    stampsEnabled: true,
    milestonesEnabled: true,
  });
  await WalletSettings.create({
    restaurantId: restaurant._id,
    walletEnabled: true,
    giftCardsEnabled: true,
    maxWalletBalanceINR: 50000,
  });

  const ownerToken = generateTokens({
    userId: owner._id.toString(),
    restaurantId: restaurant._id.toString(),
    branchId: branch._id.toString(),
    role: UserRole.OWNER,
    permissions: DEFAULT_ROLE_PERMISSIONS[UserRole.OWNER],
  }).accessToken;

  return {
    restaurantId: restaurant._id.toString(),
    branchId: branch._id.toString(),
    ownerId: owner._id.toString(),
    ownerToken,
    customerId: customer._id.toString(),
    recipientId: recipient._id.toString(),
  };
}

before(async () => {
  replSet = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
  await mongoose.connect(replSet.getUri());
  await Promise.all([LoyaltyIncident.init(), WalletTransaction.init(), CouponRedemption.init(), StampCard.init()]);

  const app = express();
  app.use(
    express.json({
      limit: '128kb',
      verify: (req, _res, buf) => {
        req.rawBody = buf;
      },
    })
  );
  app.use('/api/online-orders', onlineOrderRoutes);
  app.use('/api/orders', orderRoutes);
  app.use(errorHandler);

  await new Promise((resolve) => {
    server = app.listen(0, () => {
      baseUrl = `http://127.0.0.1:${server.address().port}`;
      resolve();
    });
  });
});

after(async () => {
  await stopMessagingWorkers().catch(() => {});
  await stopAwardsWorker().catch(() => {});
  await stopLoyaltyEventWorker().catch(() => {});
  if (server) {
    server.closeAllConnections?.();
    await new Promise((resolve) => server.close(resolve));
  }
  await mongoose.disconnect().catch(() => {});
  await replSet?.stop().catch(() => {});
  await redis.quit().catch(() => {});
  try { redis.disconnect(); } catch {}
});

beforeEach(async () => {
  const cols = await mongoose.connection.db.listCollections().toArray();
  for (const c of cols) {
    await mongoose.connection.db.collection(c.name).deleteMany({});
  }
});

test('Webhook security & unknown events: bad signature returns 401 and unknown event returns 200 ignored', async () => {
  const bad = await sendWebhook({ event: 'refund.processed', payload: {} }, 'bad-signature');
  assert.equal(bad.status, 401);

  const ignored = await sendWebhook({ event: 'payment.authorized', payload: {} });
  assert.equal(ignored.status, 200);
  assert.equal(ignored.json.status, 'ignored');
});

test('Wallet top-up refund: unspent balance reversed cleanly via TOPUP_REVERSAL without freeze; replays are idempotent', async () => {
  const f = await seedFixture();
  const started = await topupStart({
    restaurantId: f.restaurantId,
    customerId: f.customerId,
    amountINR: 500,
    method: 'RAZORPAY',
    idempotencyKey: 'topup-ref-1',
    now: T0,
  });
  await topupConfirmFromWebhook({
    topupId: started.topup._id.toString(),
    capturedAmountPaise: 50000,
    razorpayPaymentId: 'pay_topup_full_1',
    now: T0,
  });

  const payload = {
    event: 'refund.processed',
    payload: {
      refund: { entity: { id: 'rfnd_full_1', payment_id: 'pay_topup_full_1', amount: 50000, status: 'processed' } },
      payment: { entity: { id: 'pay_topup_full_1', amount: 50000, notes: { kind: 'WALLET_TOPUP', topup_id: started.topup._id.toString() } } },
    },
  };

  const r1 = await sendWebhook(payload);
  assert.equal(r1.status, 200);
  assert.equal(r1.json.reversedPaise, 50000);
  assert.equal(r1.json.shortfallPaise, 0);
  assert.equal(r1.json.walletFrozen, false);

  const w = await getOrCreateWallet(f.restaurantId, f.customerId);
  assert.equal(w.paidPaise, 0);
  assert.equal(w.status, 'ACTIVE');

  const topupDoc = await WalletTopup.findById(started.topup._id);
  assert.equal(topupDoc.status, 'REVERSED');

  const txCount = await WalletTransaction.countDocuments({ topupId: started.topup._id, type: 'TOPUP_REVERSAL' });
  assert.equal(txCount, 1);

  // Replay refund.processed -> no double debit, no duplicate incident
  const r2 = await sendWebhook(payload);
  assert.equal(r2.status, 200);
  assert.equal(r2.json.status, 'already_processed');
  assert.equal(await WalletTransaction.countDocuments({ topupId: started.topup._id, type: 'TOPUP_REVERSAL' }), 1);
  assert.equal(await LoyaltyIncident.countDocuments({ topupId: started.topup._id }), 1);
});

test('Wallet top-up dispute: partially spent top-up reverses remaining unspent paidPaise, freezes wallet, and deduplicates dispute lifecycle events', async () => {
  const f = await seedFixture();
  const started = await topupStart({
    restaurantId: f.restaurantId,
    customerId: f.customerId,
    amountINR: 400,
    method: 'RAZORPAY',
    idempotencyKey: 'topup-disp-1',
    now: T0,
  });
  await topupConfirmFromWebhook({
    topupId: started.topup._id.toString(),
    capturedAmountPaise: 40000,
    razorpayPaymentId: 'pay_disp_1',
    now: T0,
  });

  // Customer spends Rs 250 before dispute arrives -> Rs 150 remains
  await spend({
    restaurantId: f.restaurantId,
    customerId: f.customerId,
    amountPaise: 25000,
    orderId: new mongoose.Types.ObjectId(),
    channel: 'POS',
    idempotencyKey: 'spend-before-disp',
    now: T0,
  });

  const dispCreated = await sendWebhook({
    event: 'payment.dispute.created',
    payload: {
      dispute: {
        entity: {
          id: 'disp_123',
          payment_id: 'pay_disp_1',
          amount: 40000,
          reason_code: 'fraud',
          status: 'open',
        },
      },
    },
  });
  assert.equal(dispCreated.status, 200);
  assert.equal(dispCreated.json.reversedPaise, 15000);
  assert.equal(dispCreated.json.shortfallPaise, 25000);
  assert.equal(dispCreated.json.walletFrozen, true);

  const w = await getOrCreateWallet(f.restaurantId, f.customerId);
  assert.equal(w.paidPaise, 0);
  assert.equal(w.status, 'FROZEN');

  const inc = await LoyaltyIncident.findOne({ topupId: started.topup._id });
  assert.equal(inc.kind, 'WALLET_TOPUP_REFUND_DISPUTE');
  assert.equal(inc.shortfallINR, 250);

  // Subsequent dispute lifecycle events for the SAME dispute id must NOT double-debit or duplicate incidents
  for (const nextEvent of ['payment.dispute.under_review', 'payment.dispute.action_required', 'payment.dispute.lost']) {
    const nextRes = await sendWebhook({
      event: nextEvent,
      payload: {
        dispute: { entity: { id: 'disp_123', payment_id: 'pay_disp_1', amount: 40000, status: nextEvent.split('.').pop() } },
      },
    });
    assert.equal(nextRes.status, 200);
  }
  assert.equal(await WalletTransaction.countDocuments({ topupId: started.topup._id, type: 'TOPUP_REVERSAL' }), 1);
  assert.equal(await LoyaltyIncident.countDocuments({ topupId: started.topup._id }), 1);
});

test('Gift card refund & dispute: voids unredeemed card, blocks out-of-order late capture, and reverses unspent gift balance when already redeemed', async () => {
  const f = await seedFixture();

  // Case A: Out-of-order refund arrives BEFORE payment.captured on PENDING_PAYMENT gift card
  const pendingGc = await purchaseGiftCardStart({
    restaurantId: f.restaurantId,
    purchaserCustomerId: f.customerId,
    amountINR: 300,
    recipient: { name: 'R1', phone: '9111111111' },
    idempotencyKey: 'gc-ooo-1',
    now: T0,
  });
  const oooRes = await sendWebhook({
    event: 'refund.created',
    payload: {
      refund: { entity: { id: 'rfnd_gc_ooo', amount: 30000, notes: { kind: 'GIFTCARD_PURCHASE', giftcard_id: pendingGc.giftCard._id.toString() } } },
    },
  });
  assert.equal(oooRes.status, 200);
  assert.equal(oooRes.json.status, 'giftcard_voided');
  assert.equal((await GiftCard.findById(pendingGc.giftCard._id)).status, 'VOID');

  // Subsequent late payment.captured MUST NOT activate voided card
  const lateCap = await activateGiftCardFromWebhook({
    giftCardId: pendingGc.giftCard._id.toString(),
    capturedAmountPaise: 30000,
    razorpayPaymentId: 'pay_gc_ooo_late',
    now: T0,
  });
  assert.equal((await GiftCard.findById(pendingGc.giftCard._id)).status, 'VOID');
  assert.equal(lateCap.activated, false);

  // Case B: ACTIVE unredeemed card -> voided on dispute
  const activeStart = await purchaseGiftCardStart({
    restaurantId: f.restaurantId,
    purchaserCustomerId: f.customerId,
    amountINR: 500,
    recipient: { name: 'R2', phone: '9222222222' },
    idempotencyKey: 'gc-act-1',
    now: T0,
  });
  const actRes = await activateGiftCardFromWebhook({
    giftCardId: activeStart.giftCard._id.toString(),
    capturedAmountPaise: 50000,
    razorpayPaymentId: 'pay_gc_active_1',
    now: T0,
  });
  const dispActive = await sendWebhook({
    event: 'payment.dispute.created',
    payload: { dispute: { entity: { id: 'disp_gc_act', payment_id: 'pay_gc_active_1', amount: 50000 } } },
  });
  assert.equal(dispActive.status, 200);
  assert.equal(dispActive.json.status, 'giftcard_voided');
  assert.equal((await GiftCard.findById(activeStart.giftCard._id)).status, 'VOID');

  // Case C: REDEEMED gift card where recipient already spent part of gift balance -> reverse unspent + freeze recipient wallet
  const redStart = await purchaseGiftCardStart({
    restaurantId: f.restaurantId,
    purchaserCustomerId: f.customerId,
    amountINR: 600,
    recipient: { name: 'Bob', phone: '9876500002' },
    idempotencyKey: 'gc-red-1',
    now: T0,
  });
  const redAct = await activateGiftCardFromWebhook({
    giftCardId: redStart.giftCard._id.toString(),
    capturedAmountPaise: 60000,
    razorpayPaymentId: 'pay_gc_red_1',
    now: T0,
  });
  await redeemGiftCard({
    restaurantId: f.restaurantId,
    customerId: f.recipientId,
    code: redAct.code,
    idempotencyKey: 'gc-redeem-bob',
    now: T0,
  });
  // Bob spends Rs 200 of Rs 600 gift balance -> Rs 400 remains
  await spend({
    restaurantId: f.restaurantId,
    customerId: f.recipientId,
    amountPaise: 20000,
    orderId: new mongoose.Types.ObjectId(),
    channel: 'POS',
    idempotencyKey: 'bob-spend-1',
    now: T0,
  });

  const dispRed = await sendWebhook({
    event: 'refund.processed',
    payload: { refund: { entity: { id: 'rfnd_gc_red', payment_id: 'pay_gc_red_1', amount: 60000 } } },
  });
  assert.equal(dispRed.status, 200);
  assert.equal(dispRed.json.reversedPaise, 40000);
  assert.equal(dispRed.json.shortfallPaise, 20000);
  assert.equal(dispRed.json.walletFrozen, true);

  const bobWallet = await getOrCreateWallet(f.restaurantId, f.recipientId);
  assert.equal(bobWallet.giftPaise, 0);
  assert.equal(bobWallet.status, 'FROZEN');
});

test('Online order dispute & admin reverse-loyalty: opens incident cleanly and admin action reverses points, coupon, stamps, wallet spend with AuditLog', async () => {
  const f = await seedFixture();
  const order = await Order.create({
    restaurantId: f.restaurantId,
    branchId: f.branchId,
    customerPhone: '9876500001',
    isOnlineOrder: true,
    items: [{ name: 'Paneer Tikka', quantity: 1, priceAtOrderTime: 500, gstSlab: 5 }],
    totalAmountINR: 500,
    paymentStatus: 'PAID',
    status: 'PAID',
    razorpayOrderId: 'order_rzp_food_1',
    razorpayPaymentId: 'pay_food_1',
  });

  // Seed coupon redemption + stamps + earned loyalty points for order
  const coupon = await Coupon.create({
    restaurantId: f.restaurantId,
    name: 'Food50',
    code: 'FOOD50',
    codeMode: 'SHARED',
    type: 'FLAT',
    value: 50,
    isActive: true,
  });
  await reserveOrCommitCoupon({
    restaurantId: f.restaurantId,
    coupon,
    code: 'FOOD50',
    customerId: f.customerId,
    orderId: order._id,
    channel: 'ONLINE',
    discountINR: 50,
    mode: 'COMMIT',
    now: T0,
  });
  await StampProgram.create({
    restaurantId: f.restaurantId,
    name: 'Diner Stamps',
    stampsRequired: 5,
    earnMode: 'PER_VISIT',
    rewardTemplate: { name: 'Free Dessert', kind: 'FLAT', value: 100 },
    isActive: true,
  });
  await processStampsForOrder({
    restaurantId: f.restaurantId,
    orderId: order._id.toString(),
    customerId: f.customerId,
    channel: 'ONLINE',
    orderType: 'DELIVERY',
    subtotalINR: 500,
    grandTotalINR: 500,
    lines: [],
    at: T0,
  });
  await createLotAndCredit({
    restaurantId: f.restaurantId,
    customerId: f.customerId,
    points: 50,
    txType: 'EARNED',
    lotSource: 'EARN',
    description: 'Earned on food order',
    orderId: order._id,
    expiresAt: new Date(T0.getTime() + 30 * 86_400_000),
    idempotencyKey: `earn:${order._id.toString()}`,
    now: T0,
  });

  // Dispute webhook arrives (no notes on payment; resolved via order.razorpayPaymentId)
  const ordDisp = await sendWebhook({
    event: 'payment.dispute.created',
    payload: {
      dispute: {
        entity: {
          id: 'disp_food_99',
          payment_id: 'pay_food_1',
          amount: 50000,
          reason_code: 'product_not_received',
          status: 'open',
        },
      },
    },
  });
  assert.equal(ordDisp.status, 200);
  assert.equal(ordDisp.json.entityKind, 'ONLINE_ORDER');
  assert.equal(ordDisp.json.status, 'order_incident_opened');

  const inc = await LoyaltyIncident.findById(ordDisp.json.incidentId);
  assert.equal(inc.kind, 'ORDER_REFUND_DISPUTE');
  assert.equal(String(inc.orderId), order._id.toString());

  // Admin calls POST /api/orders/:id/reverse-loyalty
  const revRes = await fetch(`${baseUrl}/api/orders/${order._id.toString()}/reverse-loyalty`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${f.ownerToken}`,
    },
    body: JSON.stringify({ reason: 'Lost Razorpay dispute disp_food_99' }),
  });
  const revJson = await revRes.json();
  assert.equal(revRes.status, 200);
  assert.equal(revJson.success, true);
  assert.equal(revJson.result.couponReleased.released, true);
  assert.equal(revJson.result.stampsReversed.reversedEntries, 1);
  assert.equal(revJson.result.loyaltyReversed.reversedCount, 1);

  const cAfter = await Customer.findById(f.customerId);
  assert.equal(cAfter.loyaltyPoints, 0);

  const audit = await AuditLog.findOne({ restaurantId: f.restaurantId, action: 'ORDER_LOYALTY_REVERSED' });
  assert.ok(audit);
  assert.equal(String(audit.targetId), order._id.toString());
});
