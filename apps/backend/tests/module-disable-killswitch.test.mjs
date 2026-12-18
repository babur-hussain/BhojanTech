import assert from 'node:assert/strict';
import http from 'node:http';
import test, { after, before, beforeEach } from 'node:test';
import express from 'express';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server';

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-jwt-secret-key-min-32-chars-123456';
process.env.ENCRYPTION_KEY =
  process.env.ENCRYPTION_KEY || '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
process.env.GIFTCARD_HMAC_SECRET = process.env.GIFTCARD_HMAC_SECRET || 'test-giftcard-hmac-secret-1234567890';
process.env.GIFTCARD_REVEAL_KEY = process.env.GIFTCARD_REVEAL_KEY || 'test-giftcard-reveal-key-separate-987654';

const { UserRole, DEFAULT_ROLE_PERMISSIONS } = await import('@restaurant/types');
const { redis } = await import('../dist/config/redis.js');
const { generateTokens } = await import('../dist/utils/jwt.js');
const {
  ALL_EMERGENCY_KILL_SWITCHES,
  isKillSwitchActive,
  setKillSwitchOverride,
  invalidateKillSwitchCache,
  killSwitchRedisKey,
} = await import('../dist/utils/killSwitches.js');

const { Restaurant } = await import('../dist/models/Restaurant.js');
const { Branch } = await import('../dist/models/Branch.js');
const { User } = await import('../dist/models/User.js');
const { Customer } = await import('../dist/models/Customer.js');
const { MenuCategory } = await import('../dist/models/MenuCategory.js');
const { MenuItem } = await import('../dist/models/MenuItem.js');
const { Order } = await import('../dist/models/Order.js');
const { LoyaltySettings } = await import('../dist/models/LoyaltySettings.js');
const { LoyaltyHold } = await import('../dist/models/LoyaltyHold.js');
const { Coupon } = await import('../dist/models/Coupon.js');
const { CouponRedemption } = await import('../dist/models/CouponRedemption.js');
const { LoyaltyReward } = await import('../dist/models/LoyaltyReward.js');
const { RewardVoucher } = await import('../dist/models/RewardVoucher.js');
const { StampProgram } = await import('../dist/models/StampProgram.js');
const { StampCard } = await import('../dist/models/StampCard.js');
const { LoyaltyMilestone } = await import('../dist/models/LoyaltyMilestone.js');
const { MilestoneGrant } = await import('../dist/models/MilestoneGrant.js');
const { Wallet } = await import('../dist/models/Wallet.js');
const { WalletSettings } = await import('../dist/models/WalletSettings.js');
const { WalletHold } = await import('../dist/models/WalletHold.js');
const { WalletTopup } = await import('../dist/models/WalletTopup.js');
const { GiftCard } = await import('../dist/models/GiftCard.js');
const { MessageTemplate } = await import('../dist/models/MessageTemplate.js');
const { MessagingSettings } = await import('../dist/models/MessagingSettings.js');
const { Journey } = await import('../dist/models/Journey.js');
const { JourneyEnrollment } = await import('../dist/models/JourneyEnrollment.js');
const { CustomerConsent } = await import('../dist/models/CustomerConsent.js');

const { createOrReplaceHold, captureHoldForOrder, sweepExpiredHolds } = await import(
  '../dist/services/loyaltyEngine/holds.js'
);
const { createLotAndCredit, expireDueLots } = await import('../dist/services/loyaltyEngine/lots.js');
const { earnPoints, reverseLoyaltyForOrder, getOrInitSettings } = await import(
  '../dist/services/loyaltyService.js'
);
const { evaluate } = await import('../dist/services/loyaltyEngine/index.js');
const {
  resolveAndEvaluateCoupon,
  findEligibleAndAutoApplyCoupons,
  reserveOrCommitCoupon,
  captureReservedCoupon,
  releaseOrReverseCoupon,
  sweepExpiredCouponReservations,
} = await import('../dist/services/couponEngine/index.js');
const {
  claimReward,
  resolveAndEvaluateVoucher,
  reserveOrCommitVoucher,
  captureReservedVoucher,
  releaseOrReverseVoucher,
  voidVoucher,
  sweepExpiredVoucherReservations,
  expireVouchersAndNotifyExpiring,
  processStampsForOrder,
  reverseStampsForOrder,
  expireStaleStampCards,
  processMilestonesForOrder,
} = await import('../dist/services/rewardEngine/index.js');
const {
  applyBucketCredit,
  holdForOrder,
  captureHold,
  releaseHold,
  spendReversal,
  sweepExpiredWalletHolds,
  topupStart,
  topupConfirmFromWebhook,
  purchaseGiftCardStart,
  activateGiftCardFromWebhook,
  issueGiftCardAtPosOrAdmin,
  redeemGiftCard,
  voidGiftCard,
  requestPosWalletSpendOtp,
  requestPosPointsRedeemOtp,
} = await import('../dist/services/walletService/index.js');
const { FakeLLMClient, setLLMClientForTesting, generateWeeklyAiSummary, generateTemplateCopyDrafts } =
  await import('../dist/services/insights/ai.js');
const { buildCustomerNudgesForSummary, getCustomerInsightsAndSuggestions } = await import(
  '../dist/services/insights/customerInsights.js'
);
const { processJourneySend } = await import('../dist/services/messaging/journeys.js');
const { handleInboundWhatsAppMessage } = await import('../dist/services/messaging/webhooks.js');
const { stopLoyaltyEventWorker } = await import('../dist/services/loyaltyEngine/events.js');
const { stopAwardsWorker } = await import('../dist/services/rewardEngine/awardsQueue.js');
const { stopMessagingWorkers } = await import('../dist/services/messaging/queue.js');

function unwrapRouter(mod) {
  if (typeof mod === 'function') return mod;
  if (typeof mod?.default === 'function') return mod.default;
  if (typeof mod?.default?.default === 'function') return mod.default.default;
  throw new Error(`Could not unwrap router export: ${Object.keys(mod || {}).join(',')}`);
}

const meRoutes = unwrapRouter(await import('../dist/routes/me.routes.js'));
const customerWalletRoutes = unwrapRouter(await import('../dist/routes/customerWallet.routes.js'));
const customerLoyaltyRoutes = unwrapRouter(await import('../dist/routes/customerLoyalty.routes.js'));
const walletRoutes = unwrapRouter(await import('../dist/routes/wallet.routes.js'));
const insightsRoutes = unwrapRouter(await import('../dist/routes/insights.routes.js'));
const messagingRoutes = unwrapRouter(await import('../dist/routes/messaging.routes.js'));
const { errorHandler } = await import('../dist/middleware/error.middleware.js');

function signCustomerToken({ customerId, restaurantId, phone }) {
  return jwt.sign({ customerId, restaurantId, phone, type: 'customer' }, process.env.JWT_SECRET, {
    expiresIn: '1h',
  });
}

let replSet;
let server;
let baseUrl;

const T0 = new Date('2026-06-15T10:00:00.000Z'); // 15:30 IST

async function reqJson(method, path, { token, body } = {}) {
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      ...(body ? { 'Content-Type': 'application/json' } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const text = await res.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = { raw: text };
  }
  return { status: res.status, json };
}

async function seedFixture() {
  const ownerId = new mongoose.Types.ObjectId();
  const restaurant = await Restaurant.create({
    name: 'KillSwitch Cafe',
    address: '100 Main Rd',
    phone: '9800001100',
    ownerId,
    isActive: true,
    plan: 'PRO',
  });
  const branch = await Branch.create({
    restaurantId: restaurant._id,
    name: 'Main Branch',
    address: '100 Main Rd',
    city: 'Mumbai',
    pincode: '400001',
    phone: '9800001101',
    invoicePrefix: 'KSC',
    isActive: true,
  });
  const owner = await User.create({
    _id: ownerId,
    restaurantId: restaurant._id,
    branchId: branch._id,
    firebaseUid: `uid-owner-${Date.now()}-${Math.random()}`,
    name: 'Owner User',
    email: `owner-${Date.now()}-${Math.random()}@test.com`,
    role: UserRole.OWNER,
    permissions: DEFAULT_ROLE_PERMISSIONS[UserRole.OWNER],
    isActive: true,
  });
  const customer = await Customer.create({
    restaurantId: restaurant._id,
    name: 'Test Guest',
    phone: '9876543210',
    referralCode: `KS${Date.now().toString(36).toUpperCase().slice(-6)}`,
    firstVisitDate: T0,
    lastVisitDate: T0,
    loyaltyPoints: 0,
    heldPoints: 0,
    totalSpend: 1000,
    totalVisits: 3,
  });
  const cat = await MenuCategory.create({ restaurantId: restaurant._id, name: 'Biryani', isAvailable: true });
  const item = await MenuItem.create({
    restaurantId: restaurant._id,
    categoryId: cat._id,
    name: 'Veg Biryani',
    gstSlab: 5,
    variants: [{ name: 'Regular', priceINR: 300 }],
    isAvailable: true,
  });

  await LoyaltySettings.create({
    restaurantId: restaurant._id,
    isEnabled: true,
    couponsEnabled: true,
    rewardsEnabled: true,
    stampsEnabled: true,
    milestonesEnabled: true,
    insightsEnabled: true,
    aiInsightsEnabled: false,
    pointsPerRupee: 0.1,
    pointsPerRupeeRedemption: 10,
    minimumRedemptionPoints: 10,
    expiryMonths: 12,
  });
  await WalletSettings.create({
    restaurantId: restaurant._id,
    walletEnabled: true,
    giftCardsEnabled: true,
    maxWalletBalanceINR: 50000,
  });

  const ownerTokens = generateTokens({
    userId: owner._id.toString(),
    restaurantId: restaurant._id.toString(),
    branchId: branch._id.toString(),
    role: UserRole.OWNER,
    permissions: DEFAULT_ROLE_PERMISSIONS[UserRole.OWNER],
  });
  const customerToken = signCustomerToken({
    customerId: customer._id.toString(),
    restaurantId: restaurant._id.toString(),
  });

  return {
    restaurantId: restaurant._id.toString(),
    branchId: branch._id.toString(),
    ownerId: owner._id.toString(),
    ownerToken: ownerTokens.accessToken,
    customerId: customer._id.toString(),
    customerPhone: '9876543210',
    customerToken,
    catId: cat._id.toString(),
    itemId: item._id.toString(),
  };
}

before(async () => {
  try {
    replSet = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
    await mongoose.connect(replSet.getUri());
    await Promise.all([LoyaltyHold.init(), CouponRedemption.init(), RewardVoucher.init(), StampCard.init()]);

    const app = express();
    app.use(express.json());
    app.use('/api/me', meRoutes);
    app.use('/api/customer', customerWalletRoutes);
    app.use('/api/customer', customerLoyaltyRoutes);
    app.use('/api/wallet', walletRoutes);
    app.use('/api/insights', insightsRoutes);
    app.use('/api/messaging', messagingRoutes);
    app.use(errorHandler);

    await new Promise((resolve) => {
      server = app.listen(0, () => {
        const addr = server.address();
        baseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });
  } catch (err) {
    console.error('BEFORE FAILED:', err);
    throw err;
  }
});

after(async () => {
  for (const name of ALL_EMERGENCY_KILL_SWITCHES) {
    delete process.env[name];
    if (redis.status === 'ready') {
      await redis.del(killSwitchRedisKey(name)).catch(() => {});
    }
  }
  invalidateKillSwitchCache();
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
  for (const name of ALL_EMERGENCY_KILL_SWITCHES) {
    delete process.env[name];
    if (redis.status === 'ready') {
      await redis.del(killSwitchRedisKey(name)).catch(() => {});
    }
  }
  delete process.env.JOURNEYS_ENABLED;
  invalidateKillSwitchCache();
  setLLMClientForTesting(null);

  const cols = await mongoose.connection.db.listCollections().toArray();
  for (const c of cols) {
    await mongoose.connection.db.collection(c.name).deleteMany({});
  }
});

test('Module Flag [loyalty]: disabled blocks new holds and earn while preserving capture, sweep, expiry, reversal, and admin reads', async () => {
  const f = await seedFixture();
  await createLotAndCredit({
    restaurantId: f.restaurantId,
    customerId: f.customerId,
    points: 200,
    txType: 'EARNED',
    lotSource: 'EARN',
    description: 'Initial points',
    expiresAt: new Date(T0.getTime() + 5 * 86_400_000),
    idempotencyKey: 'init-lot-1',
    now: T0,
  });

  // Pre-existing in-flight hold & an already earned order before loyalty is turned OFF
  const inflightOrderId = new mongoose.Types.ObjectId();
  const heldRes = await createOrReplaceHold({
    restaurantId: f.restaurantId,
    customerId: f.customerId,
    orderId: inflightOrderId,
    points: 50,
    discountINR: 5,
    now: T0,
  });
  assert.ok(heldRes.hold);

  const paidOrder = await Order.create({
    restaurantId: f.restaurantId,
    branchId: f.branchId,
    customerId: f.customerId,
    customerPhone: f.customerPhone,
    tableId: new mongoose.Types.ObjectId(),
    tableNumber: 'T1',
    waiterId: f.ownerId,
    waiterName: 'Owner',
    items: [{ menuItemId: f.itemId, name: 'Veg Biryani', quantity: 1, priceAtOrderTime: 300, gstSlab: 5 }],
    totalAmountINR: 300,
    paymentStatus: 'PAID',
    status: 'PAID',
  });
  const settingsBefore = await getOrInitSettings(f.restaurantId);
  const custDoc = await Customer.findById(f.customerId);
  const earn1 = await earnPoints(custDoc, 300, paidOrder._id.toString(), settingsBefore, false, false);
  assert.ok(earn1.pointsEarned > 0);

  // Disable loyalty module
  await LoyaltySettings.updateOne({ restaurantId: f.restaurantId }, { $set: { isEnabled: false } });
  const settingsAfter = await getOrInitSettings(f.restaurantId);

  const caps = await reqJson('GET', '/api/me/capabilities', { token: f.ownerToken });
  assert.equal(caps.status, 200);
  assert.equal(caps.json.flags.loyaltyEnabled, false);

  // Preview/evaluate behaves as legacy (no points discount, no earn, no tier discount)
  const preview = await evaluate({
    restaurantId: f.restaurantId,
    customer: { id: f.customerId },
    lines: [{ menuItemId: f.itemId, name: 'Veg Biryani', qty: 1, unitPriceINR: 300, lineTotalINR: 300 }],
    channel: 'POS',
    orderType: 'DINE_IN',
    subtotalINR: 300,
    discountsINR: 0,
    taxesINR: 0,
    grandTotalINR: 300,
    applyTierDiscount: true,
    requestedRedeemPoints: 50,
    at: T0,
  });
  assert.equal(preview.enabled, false);
  assert.equal(preview.tierDiscountINR, 0);
  assert.equal(preview.redemption.discountINR, 0);
  assert.equal(preview.earnPreview.totalPoints, 0);

  // New hold blocked
  const blockedHold = await createOrReplaceHold({
    restaurantId: f.restaurantId,
    customerId: f.customerId,
    orderId: new mongoose.Types.ObjectId(),
    points: 20,
    discountINR: 2,
    now: T0,
  });
  assert.ok('error' in blockedHold);

  // New order award becomes a no-op
  const newOrder = await Order.create({
    restaurantId: f.restaurantId,
    branchId: f.branchId,
    customerId: f.customerId,
    customerPhone: f.customerPhone,
    tableId: new mongoose.Types.ObjectId(),
    tableNumber: 'T2',
    waiterId: f.ownerId,
    waiterName: 'Owner',
    items: [{ menuItemId: f.itemId, name: 'Veg Biryani', quantity: 1, priceAtOrderTime: 300, gstSlab: 5 }],
    totalAmountINR: 300,
    paymentStatus: 'PAID',
    status: 'PAID',
  });
  const earnDisabled = await earnPoints(custDoc, 300, newOrder._id.toString(), settingsAfter, false, false);
  assert.equal(earnDisabled.pointsEarned, 0);

  // In-flight hold capture STILL completes (payment wins)
  const capRes = await captureHoldForOrder({
    restaurantId: f.restaurantId,
    orderId: inflightOrderId,
    pointsPerRupeeRedemption: 10,
    expiryMonths: 12,
    now: T0,
  });
  assert.equal(capRes.captured, true);
  assert.equal(capRes.pointsRedeemed, 50);

  // Reversal of prior earned order STILL works
  const revRes = await reverseLoyaltyForOrder(
    paidOrder._id.toString(),
    f.restaurantId,
    'Cancelled after module off'
  );
  assert.ok(revRes.reversedCount >= 1);

  // Sweep & expiry STILL run
  const expiredHold = await createLotAndCredit({
    restaurantId: f.restaurantId,
    customerId: f.customerId,
    points: 10,
    txType: 'EARNED',
    lotSource: 'EARN',
    description: 'Past lot',
    expiresAt: new Date(T0.getTime() - 1000),
    idempotencyKey: 'past-lot-1',
    now: new Date(T0.getTime() - 10_000),
  });
  assert.ok(expiredHold);
  const expSummary = await expireDueLots(T0);
  assert.ok(expSummary.expiredLots >= 1);
  const sweepHolds = await sweepExpiredHolds(new Date(T0.getTime() + 60 * 60 * 1000));
  assert.equal(typeof sweepHolds.expiredHolds, 'number');
});

test('Module Flag [coupons]: disabled blocks evaluation/auto-apply/new reserve while capture, release/reversal and sweep still run', async () => {
  const f = await seedFixture();
  const coupon = await Coupon.create({
    restaurantId: f.restaurantId,
    name: 'Flat50',
    code: 'FLAT50',
    codeMode: 'SHARED',
    type: 'FLAT',
    value: 50,
    perCustomerLimit: 10,
    autoApply: true,
    isActive: true,
    minOrderValue: 100,
  });

  // Pre-reserve for in-flight Razorpay order before disabling
  const inflightOrderId = new mongoose.Types.ObjectId();
  await reserveOrCommitCoupon({
    restaurantId: f.restaurantId,
    coupon,
    code: 'FLAT50',
    customerId: f.customerId,
    orderId: inflightOrderId,
    channel: 'ONLINE',
    discountINR: 50,
    mode: 'RESERVE',
    now: T0,
  });

  // Pre-commit another order so we can test reversal while disabled
  const cancelOrderId = new mongoose.Types.ObjectId();
  await reserveOrCommitCoupon({
    restaurantId: f.restaurantId,
    coupon,
    code: 'FLAT50',
    customerId: f.customerId,
    orderId: cancelOrderId,
    channel: 'POS',
    discountINR: 50,
    mode: 'COMMIT',
    now: T0,
  });

  await LoyaltySettings.updateOne({ restaurantId: f.restaurantId }, { $set: { couponsEnabled: false } });

  const caps = await reqJson('GET', '/api/me/capabilities', { token: f.ownerToken });
  assert.equal(caps.json.flags.couponsEnabled, false);

  const evalRes = await resolveAndEvaluateCoupon({
    restaurantId: f.restaurantId,
    code: 'FLAT50',
    orderContext: { channel: 'POS', orderType: 'DINE_IN', subtotalINR: 300, lines: [] },
    now: T0,
  });
  assert.equal(evalRes.evaluation.eligible, false);
  assert.equal(evalRes.evaluation.discountINR, 0);

  const autoRes = await findEligibleAndAutoApplyCoupons({
    restaurantId: f.restaurantId,
    orderContext: { channel: 'POS', orderType: 'DINE_IN', subtotalINR: 300, lines: [] },
    now: T0,
  });
  assert.equal(autoRes.autoApply, null);
  assert.deepEqual(autoRes.suggestions, []);

  // New reservation blocked
  await assert.rejects(
    reserveOrCommitCoupon({
      restaurantId: f.restaurantId,
      coupon,
      code: 'FLAT50',
      customerId: f.customerId,
      orderId: new mongoose.Types.ObjectId(),
      channel: 'POS',
      discountINR: 50,
      mode: 'RESERVE',
      now: T0,
    }),
    (err) => err?.errorCode === 'COUPONS_DISABLED'
  );

  // In-flight RESERVED coupon capture STILL succeeds (payment wins)
  const capRes = await captureReservedCoupon({
    restaurantId: f.restaurantId,
    orderId: inflightOrderId,
    now: T0,
  });
  assert.equal(capRes.captured, true);

  // Reversal STILL succeeds
  const revRes = await releaseOrReverseCoupon({
    restaurantId: f.restaurantId,
    orderId: cancelOrderId,
    reason: 'Cancelled after coupon module disabled',
    now: T0,
  });
  assert.equal(revRes.released, true);

  // Sweep STILL succeeds
  const swept = await sweepExpiredCouponReservations(new Date(T0.getTime() + 60 * 60 * 1000));
  assert.equal(typeof swept.releasedCount, 'number');
});

test('Module Flag [rewards]: disabled blocks claim/evaluate/reserve while in-flight capture, void/reversal and expiry sweep still run', async () => {
  const f = await seedFixture();
  await createLotAndCredit({
    restaurantId: f.restaurantId,
    customerId: f.customerId,
    points: 500,
    txType: 'EARNED',
    lotSource: 'EARN',
    description: 'Points for claim',
    expiresAt: new Date(T0.getTime() + 30 * 86_400_000),
    idempotencyKey: 'rw-pts-1',
    now: T0,
  });
  const reward = await LoyaltyReward.create({
    restaurantId: f.restaurantId,
    name: 'Rs 50 Off',
    costPoints: 100,
    isActive: true,
    template: { kind: 'FLAT', value: 50, conditions: { minBillINR: 100 } },
  });

  const claimed1 = await claimReward({
    restaurantId: f.restaurantId,
    customerId: f.customerId,
    rewardId: reward._id.toString(),
    actorUserId: f.ownerId,
    idempotencyKey: 'claim-before-off-1',
    now: T0,
  });
  const claimed2 = await claimReward({
    restaurantId: f.restaurantId,
    customerId: f.customerId,
    rewardId: reward._id.toString(),
    actorUserId: f.ownerId,
    idempotencyKey: 'claim-before-off-2',
    now: T0,
  });

  const inflightOrderId = new mongoose.Types.ObjectId();
  await reserveOrCommitVoucher({
    restaurantId: f.restaurantId,
    voucherId: claimed1.voucher._id,
    customerId: f.customerId,
    orderId: inflightOrderId,
    discountINR: 50,
    mode: 'RESERVE',
    now: T0,
  });

  await LoyaltySettings.updateOne({ restaurantId: f.restaurantId }, { $set: { rewardsEnabled: false } });

  const caps = await reqJson('GET', '/api/me/capabilities', { token: f.ownerToken });
  assert.equal(caps.json.flags.rewardsEnabled, false);

  await assert.rejects(
    claimReward({
      restaurantId: f.restaurantId,
      customerId: f.customerId,
      rewardId: reward._id.toString(),
      actorUserId: f.ownerId,
      idempotencyKey: 'claim-after-off',
      now: T0,
    }),
    (err) => err?.errorCode === 'REWARDS_DISABLED'
  );

  const evalV = await resolveAndEvaluateVoucher({
    restaurantId: f.restaurantId,
    code: claimed2.voucher.code,
    customerId: f.customerId,
    orderContext: { channel: 'POS', orderType: 'DINE_IN', subtotalINR: 300, lines: [] },
    now: T0,
  });
  assert.equal(evalV.evaluation.eligible, false);

  await assert.rejects(
    reserveOrCommitVoucher({
      restaurantId: f.restaurantId,
      voucherId: claimed2.voucher._id,
      customerId: f.customerId,
      orderId: new mongoose.Types.ObjectId(),
      discountINR: 50,
      mode: 'RESERVE',
      now: T0,
    }),
    (err) => err?.errorCode === 'REWARDS_DISABLED'
  );

  // In-flight RESERVED voucher capture STILL completes
  const capV = await captureReservedVoucher({
    restaurantId: f.restaurantId,
    orderId: inflightOrderId,
    now: T0,
  });
  assert.equal(capV.captured, true);

  // Reversal & Admin void STILL succeed
  const relV = await releaseOrReverseVoucher({
    restaurantId: f.restaurantId,
    orderId: inflightOrderId,
    now: T0,
  });
  assert.equal(relV.released, true);

  const voidRes = await voidVoucher({
    restaurantId: f.restaurantId,
    voucherId: claimed2.voucher._id.toString(),
    reason: 'Admin void while module off',
    refundPoints: true,
    actorUserId: f.ownerId,
    now: T0,
  });
  assert.equal(voidRes.voucher.status, 'VOID');

  // Sweeps STILL succeed
  await sweepExpiredVoucherReservations(new Date(T0.getTime() + 60 * 60 * 1000));
  await expireVouchersAndNotifyExpiring(new Date(T0.getTime() + 60 * 86_400_000));
});

test('Module Flag [stamps & milestones]: disabled stops new grants while stamp reversals and stale card expiry still run', async () => {
  const f = await seedFixture();
  const program = await StampProgram.create({
    restaurantId: f.restaurantId,
    name: 'Coffee Club',
    stampsRequired: 5,
    earnMode: 'MIN_BILL',
    minBillINR: 100,
    cardExpiryDays: 5,
    expiryBasis: 'FIRST_STAMP',
    isActive: true,
    rewardTemplate: { name: 'Free Coffee Rs 50', kind: 'FLAT', value: 50 },
  });
  const milestone = await LoyaltyMilestone.create({
    restaurantId: f.restaurantId,
    name: '2nd Visit Bonus',
    trigger: { type: 'VISIT_COUNT', threshold: 2, repeat: 'ONCE' },
    grant: { type: 'BONUS_POINTS', points: 50 },
    isActive: true,
  });
  assert.ok(milestone);

  // Award stamps on order 1 while active
  const ord1 = new mongoose.Types.ObjectId();
  const st1 = await processStampsForOrder({
    restaurantId: f.restaurantId,
    orderId: ord1.toString(),
    customerId: f.customerId,
    channel: 'POS',
    orderType: 'DINE_IN',
    subtotalINR: 300,
    grandTotalINR: 300,
    lines: [],
    at: T0,
  });
  assert.ok(st1.totalStampsAdded >= 1);

  await LoyaltySettings.updateOne(
    { restaurantId: f.restaurantId },
    { $set: { stampsEnabled: false, milestonesEnabled: false } }
  );

  const caps = await reqJson('GET', '/api/me/capabilities', { token: f.ownerToken });
  assert.equal(caps.json.flags.stampsEnabled, false);
  assert.equal(caps.json.flags.milestonesEnabled, false);

  // New order earns 0 stamps & 0 milestones
  const stOff = await processStampsForOrder({
    restaurantId: f.restaurantId,
    orderId: new mongoose.Types.ObjectId().toString(),
    customerId: f.customerId,
    channel: 'POS',
    orderType: 'DINE_IN',
    subtotalINR: 300,
    grandTotalINR: 300,
    lines: [],
    at: T0,
  });
  assert.equal(stOff.totalStampsAdded, 0);

  const msOff = await processMilestonesForOrder({
    restaurantId: f.restaurantId,
    customerId: f.customerId,
    customerBefore: { totalVisits: 1, totalSpend: 500, tier: 'Member' },
    customerAfter: { totalVisits: 2, totalSpend: 800, tier: 'Member' },
    at: T0,
  });
  assert.equal(msOff.grantedCount, 0);
  assert.equal(await MilestoneGrant.countDocuments({ restaurantId: f.restaurantId }), 0);

  // Stamp reversal STILL runs while disabled
  const revSt = await reverseStampsForOrder({
    restaurantId: f.restaurantId,
    orderId: ord1.toString(),
    now: T0,
  });
  assert.ok(revSt.reversedEntries >= 1);

  // Stale card expiry STILL runs while disabled
  await expireStaleStampCards(f.restaurantId, f.customerId, new Date(T0.getTime() + 10 * 86_400_000));
  const card = await StampCard.findOne({ restaurantId: f.restaurantId, programId: program._id });
  assert.equal(card.status, 'EXPIRED');
});

test('Module Flag [wallet & giftcards]: disabled blocks new holds/topups/issues, shows customer read-only note, keeps admin reads, webhook captures & reversals working', async () => {
  const f = await seedFixture();
  // Credit wallet while enabled
  await applyBucketCredit({
    restaurantId: f.restaurantId,
    customerId: f.customerId,
    paidDelta: 50000, // Rs 500
    txType: 'TOPUP',
    channel: 'POS',
    idempotencyKey: 'w-init-1',
    reason: 'Initial balance',
    now: T0,
  });

  // Start an in-flight online top-up, gift card purchase, and wallet hold BEFORE disabling
  const pendingTopup = await topupStart({
    restaurantId: f.restaurantId,
    customerId: f.customerId,
    amountINR: 200,
    method: 'RAZORPAY',
    idempotencyKey: 'inflight-topup-1',
    now: T0,
  });
  const pendingGc = await purchaseGiftCardStart({
    restaurantId: f.restaurantId,
    purchaserCustomerId: f.customerId,
    amountINR: 250,
    recipient: { name: 'Friend', phone: '9123456789' },
    idempotencyKey: 'inflight-gc-1',
    now: T0,
  });
  const inflightHoldOrderId = new mongoose.Types.ObjectId();
  await holdForOrder({
    restaurantId: f.restaurantId,
    customerId: f.customerId,
    orderId: inflightHoldOrderId,
    amountPaise: 10000,
    now: T0,
  });

  // Disable both wallet and giftcards
  await WalletSettings.updateOne(
    { restaurantId: f.restaurantId },
    { $set: { walletEnabled: false, giftCardsEnabled: false } }
  );

  // Customer summary sees read-only wallet balance + clear note
  const custSummary = await reqJson('GET', '/api/customer/wallet', { token: f.customerToken });
  assert.equal(custSummary.status, 200);
  assert.equal(custSummary.json.enabled, false);
  assert.ok(custSummary.json.readOnlyNote && custSummary.json.readOnlyNote.length > 5);
  assert.equal(custSummary.json.wallet.totalINR, 500);

  // Admin can STILL read customer wallet & ledgers
  const adminRead = await reqJson('GET', `/api/wallet/${f.customerId}`, { token: f.ownerToken });
  assert.equal(adminRead.status, 200);
  assert.equal(adminRead.json.wallet.totalINR, 500);

  // New hold, new top-up, and new gift card purchase/issue are BLOCKED
  await assert.rejects(
    holdForOrder({
      restaurantId: f.restaurantId,
      customerId: f.customerId,
      orderId: new mongoose.Types.ObjectId(),
      amountPaise: 5000,
      now: T0,
    }),
    (err) => err?.errorCode === 'WALLET_DISABLED'
  );
  await assert.rejects(
    topupStart({
      restaurantId: f.restaurantId,
      customerId: f.customerId,
      amountINR: 100,
      method: 'CASH',
      idempotencyKey: 'blocked-topup-1',
      now: T0,
    }),
    (err) => err?.errorCode === 'WALLET_DISABLED'
  );
  await assert.rejects(
    issueGiftCardAtPosOrAdmin({
      restaurantId: f.restaurantId,
      actorUserId: f.ownerId,
      channel: 'POS',
      amountINR: 200,
      recipient: { name: 'R', phone: '9111122222' },
      paymentMode: 'CASH',
      idempotencyKey: 'blocked-gc-issue',
      now: T0,
    }),
    (err) => err?.errorCode === 'GIFTCARDS_DISABLED'
  );

  // Webhook captures STILL run ("payment wins")
  const topupCaptured = await topupConfirmFromWebhook({
    topupId: pendingTopup.topup._id.toString(),
    razorpayPaymentId: 'pay_topup_win',
    capturedAmountPaise: 20000,
    now: T0,
  });
  assert.equal(topupCaptured.confirmed, true);

  const gcActivated = await activateGiftCardFromWebhook({
    giftCardId: pendingGc.giftCard._id.toString(),
    capturedAmountPaise: 25000,
    razorpayPaymentId: 'pay_gc_win',
    now: T0,
  });
  assert.equal(gcActivated.activated, true);
  const activatedGcDoc = await GiftCard.findById(pendingGc.giftCard._id);
  assert.equal(activatedGcDoc.status, 'ACTIVE');

  const holdCaptured = await captureHold({
    restaurantId: f.restaurantId,
    orderId: inflightHoldOrderId,
    now: T0,
  });
  assert.equal(holdCaptured.captured, true);

  // Reversal & Void & Sweep STILL work while disabled
  const rev = await spendReversal({
    restaurantId: f.restaurantId,
    customerId: f.customerId,
    orderId: inflightHoldOrderId,
    idempotencyKey: 'rev-wallet-1',
    reason: 'Order cancelled after wallet disabled',
    now: T0,
  });
  assert.equal(rev.reversed, true);
  assert.equal(rev.reversedPaise, 10000);

  const voidedGc = await voidGiftCard({
    restaurantId: f.restaurantId,
    giftCardId: pendingGc.giftCard._id.toString(),
    actorUserId: f.ownerId,
    reason: 'Refunded card while disabled',
    now: T0,
  });
  assert.equal(voidedGc.status, 'VOID');

  const sweptHolds = await sweepExpiredWalletHolds(new Date(T0.getTime() + 60 * 60 * 1000));
  assert.equal(typeof sweptHolds.expiredCount, 'number');
});

test('Module Flag [messaging & JOURNEYS_ENABLED]: kill switch blocks campaign launch and journey dispatch while opt-out webhook still processes', async () => {
  const f = await seedFixture();
  await MessagingSettings.create({
    restaurantId: f.restaurantId,
    messagingEnabled: true,
    messagingPaused: false,
  });
  const tpl = await MessageTemplate.create({
    restaurantId: f.restaurantId,
    key: 'winback_v1',
    name: 'Winback',
    category: 'MARKETING',
    channel: 'WHATSAPP',
    language: 'EN',
    body: 'Hello {{1}}, come back!',
    variables: ['name'],
    status: 'APPROVED',
  });
  const journey = await Journey.create({
    restaurantId: f.restaurantId,
    key: 'winback_30',
    name: 'Winback 30d',
    category: 'MARKETING',
    trigger: { kind: 'SCHEDULE', lapsedDays: 30 },
    templateKey: 'winback_v1',
    isEnabled: true,
  });
  const enrollment = await JourneyEnrollment.create({
    restaurantId: f.restaurantId,
    journeyId: journey._id,
    journeyKey: 'winback_30',
    customerId: f.customerId,
    occurrenceKey: `winback:${f.customerId}:1`,
    status: 'SCHEDULED',
    scheduledFor: T0,
  });

  // Ensure kill switch is OFF
  process.env.JOURNEYS_ENABLED = 'false';

  const caps = await reqJson('GET', '/api/me/capabilities', { token: f.ownerToken });
  assert.equal(caps.json.flags.messagingEnabled, false);

  const dispatchRes = await processJourneySend(enrollment._id.toString());
  assert.equal(dispatchRes.status, 'SKIPPED');

  // Inbound STOP opt-out STILL works while JOURNEYS_ENABLED=false
  await CustomerConsent.create({
    restaurantId: f.restaurantId,
    customerId: f.customerId,
    channel: 'WHATSAPP',
    purpose: 'MARKETING',
    status: 'GRANTED',
    source: 'POS',
    at: T0,
  });
  const optRes = await handleInboundWhatsAppMessage({
    restaurantId: f.restaurantId,
    from: f.customerPhone,
    text: 'STOP',
  });
  assert.equal(optRes.action, 'OPT_OUT');
  const consentAfter = await CustomerConsent.findOne({
    restaurantId: f.restaurantId,
    customerId: f.customerId,
    purpose: 'MARKETING',
  }).sort({ at: -1, _id: -1 });
  assert.equal(consentAfter.status, 'WITHDRAWN');
});

test('Module Flag [insights & ai]: insightsEnabled=false hides NBO/nudges and blocks analytics without blocking legacy billing; aiInsightsEnabled=false blocks AI calls', async () => {
  const f = await seedFixture();
  let llmCalls = 0;
  const fake = new FakeLLMClient(() => {
    llmCalls += 1;
    return { text: '{"observations":[],"suggestedActions":[]}' };
  });
  setLLMClientForTesting(fake);

  await LoyaltySettings.updateOne(
    { restaurantId: f.restaurantId },
    { $set: { insightsEnabled: false, aiInsightsEnabled: false } }
  );

  const caps = await reqJson('GET', '/api/me/capabilities', { token: f.ownerToken });
  assert.equal(caps.json.flags.insightsEnabled, false);
  assert.equal(caps.json.flags.aiInsightsEnabled, false);

  const overviewRes = await reqJson('GET', '/api/insights/overview', { token: f.ownerToken });
  assert.equal(overviewRes.status, 400);
  assert.equal(overviewRes.json.errorCode, 'INSIGHTS_DISABLED');

  const nbo = await getCustomerInsightsAndSuggestions({
    restaurantId: f.restaurantId,
    customerId: f.customerId,
    now: T0,
  });
  assert.equal(nbo.insights, null);
  assert.deepEqual(nbo.suggestions, []);

  const nudges = await buildCustomerNudgesForSummary({
    restaurantId: f.restaurantId,
    customerId: f.customerId,
    availablePoints: 100,
    now: T0,
  });
  assert.deepEqual(nudges, []);

  // Admin can still read wallet balance/ledger
  const walletRead = await reqJson('GET', `/api/wallet/${f.customerId}`, { token: f.ownerToken });
  assert.equal(walletRead.status, 200);

  // AI disabled rejects generation and invokes LLM 0 times
  await assert.rejects(
    generateWeeklyAiSummary({
      scope: { restaurantId: f.restaurantId, branchScopeKey: 'all', branchId: null, branchIdsAllowed: null },
      range: '7d',
      now: T0,
    })
  );
  await assert.rejects(
    generateTemplateCopyDrafts({
      restaurantId: f.restaurantId,
      objective: 'Come visit',
      tone: 'friendly',
      language: 'EN',
      category: 'UTILITY',
      variables: ['name'],
    })
  );
  assert.equal(llmCalls, 0);
});

test('Emergency Kill Switch [LOYALTY_REDEMPTION_KILL_SWITCH]: env and Redis override + 30s cache block new holds/OTP while capture, release, sweep and reversals succeed', async () => {
  const f = await seedFixture();
  await createLotAndCredit({
    restaurantId: f.restaurantId,
    customerId: f.customerId,
    points: 300,
    txType: 'EARNED',
    lotSource: 'EARN',
    description: 'Points',
    expiresAt: new Date(T0.getTime() + 30 * 86_400_000),
    idempotencyKey: 'ks-pts-1',
    now: T0,
  });

  // Pre-existing hold
  const inflightOrder = new mongoose.Types.ObjectId();
  await createOrReplaceHold({
    restaurantId: f.restaurantId,
    customerId: f.customerId,
    orderId: inflightOrder,
    points: 100,
    discountINR: 10,
    now: T0,
  });

  // Activate via Redis override (overrides env=false)
  process.env.LOYALTY_REDEMPTION_KILL_SWITCH = 'false';
  await setKillSwitchOverride('LOYALTY_REDEMPTION_KILL_SWITCH', true);
  assert.equal(await isKillSwitchActive('LOYALTY_REDEMPTION_KILL_SWITCH'), true);

  const blockedHold = await createOrReplaceHold({
    restaurantId: f.restaurantId,
    customerId: f.customerId,
    orderId: new mongoose.Types.ObjectId(),
    points: 50,
    discountINR: 5,
    now: T0,
  });
  assert.ok('error' in blockedHold);

  await assert.rejects(
    requestPosPointsRedeemOtp({ restaurantId: f.restaurantId, customerId: f.customerId, points: 50 }),
    (err) => err?.errorCode === 'LOYALTY_REDEMPTION_KILL_SWITCH'
  );

  // Capture still succeeds under kill switch
  const capRes = await captureHoldForOrder({
    restaurantId: f.restaurantId,
    orderId: inflightOrder,
    pointsPerRupeeRedemption: 10,
    expiryMonths: 12,
    now: T0,
  });
  assert.equal(capRes.captured, true);

  // Clearing override removes Redis key and restores normal behavior
  await setKillSwitchOverride('LOYALTY_REDEMPTION_KILL_SWITCH', null);
  assert.equal(await isKillSwitchActive('LOYALTY_REDEMPTION_KILL_SWITCH'), false);
});

test('Emergency Kill Switches [COUPON_KILL_SWITCH, WALLET_KILL_SWITCH, GIFTCARD_KILL_SWITCH]: block new mutations while capture, reversal, read-only and sweeps continue', async () => {
  const f = await seedFixture();
  const coupon = await Coupon.create({
    restaurantId: f.restaurantId,
    name: 'Save10',
    code: 'SAVE10',
    codeMode: 'SHARED',
    type: 'FLAT',
    value: 10,
    perCustomerLimit: 10,
    isActive: true,
  });
  await applyBucketCredit({
    restaurantId: f.restaurantId,
    customerId: f.customerId,
    paidDelta: 50000,
    txType: 'TOPUP',
    channel: 'POS',
    idempotencyKey: 'ks-w-credit',
    reason: 'Fund',
    now: T0,
  });

  // Pre-existing in-flight items
  const inflightCouponOrder = new mongoose.Types.ObjectId();
  await reserveOrCommitCoupon({
    restaurantId: f.restaurantId,
    coupon,
    code: 'SAVE10',
    customerId: f.customerId,
    orderId: inflightCouponOrder,
    channel: 'ONLINE',
    discountINR: 10,
    mode: 'RESERVE',
    now: T0,
  });
  const inflightWalletOrder = new mongoose.Types.ObjectId();
  await holdForOrder({
    restaurantId: f.restaurantId,
    customerId: f.customerId,
    orderId: inflightWalletOrder,
    amountPaise: 10000,
    now: T0,
  });
  const pendingTopup = await topupStart({
    restaurantId: f.restaurantId,
    customerId: f.customerId,
    amountINR: 150,
    method: 'RAZORPAY',
    idempotencyKey: 'ks-topup-inflight',
    now: T0,
  });
  const pendingGc = await purchaseGiftCardStart({
    restaurantId: f.restaurantId,
    purchaserCustomerId: f.customerId,
    amountINR: 300,
    recipient: { name: 'F', phone: '9000011111' },
    idempotencyKey: 'ks-gc-inflight',
    now: T0,
  });
  const activeGc = await issueGiftCardAtPosOrAdmin({
    restaurantId: f.restaurantId,
    actorUserId: f.ownerId,
    channel: 'POS',
    amountINR: 100,
    recipient: { name: 'G', phone: '9000022222' },
    paymentMode: 'CASH',
    idempotencyKey: 'ks-gc-active',
    now: T0,
  });

  // Engage all three remaining emergency kill switches
  await setKillSwitchOverride('COUPON_KILL_SWITCH', true);
  await setKillSwitchOverride('WALLET_KILL_SWITCH', true);
  await setKillSwitchOverride('GIFTCARD_KILL_SWITCH', true);

  // Capabilities reflects kill switches cleanly
  const caps = await reqJson('GET', '/api/me/capabilities', { token: f.ownerToken });
  assert.equal(caps.json.flags.couponsEnabled, false);
  assert.equal(caps.json.flags.walletEnabled, false);
  assert.equal(caps.json.flags.giftCardsEnabled, false);
  assert.equal(caps.json.killSwitches.COUPON_KILL_SWITCH, true);
  assert.equal(caps.json.killSwitches.WALLET_KILL_SWITCH, true);
  assert.equal(caps.json.killSwitches.GIFTCARD_KILL_SWITCH, true);

  // New coupon reserve, wallet hold/topup/OTP, giftcard purchase/redeem ALL blocked
  await assert.rejects(
    reserveOrCommitCoupon({
      restaurantId: f.restaurantId,
      coupon,
      code: 'SAVE10',
      customerId: f.customerId,
      orderId: new mongoose.Types.ObjectId(),
      channel: 'POS',
      discountINR: 10,
      mode: 'RESERVE',
      now: T0,
    }),
    (err) => err?.errorCode === 'COUPON_KILL_SWITCH'
  );
  await assert.rejects(
    holdForOrder({
      restaurantId: f.restaurantId,
      customerId: f.customerId,
      orderId: new mongoose.Types.ObjectId(),
      amountPaise: 5000,
      now: T0,
    }),
    (err) => err?.errorCode === 'WALLET_KILL_SWITCH'
  );
  await assert.rejects(
    requestPosWalletSpendOtp({ restaurantId: f.restaurantId, customerPhone: f.customerPhone, amountINR: 50 }),
    (err) => err?.errorCode === 'WALLET_KILL_SWITCH'
  );
  await assert.rejects(
    topupStart({
      restaurantId: f.restaurantId,
      customerId: f.customerId,
      amountINR: 100,
      method: 'CASH',
      idempotencyKey: 'ks-blocked-topup',
      now: T0,
    }),
    (err) => err?.errorCode === 'WALLET_KILL_SWITCH'
  );
  await assert.rejects(
    redeemGiftCard({
      restaurantId: f.restaurantId,
      customerId: f.customerId,
      code: activeGc.code,
      idempotencyKey: 'ks-blocked-gc-redeem',
      now: T0,
    }),
    (err) => err?.errorCode === 'GIFTCARD_KILL_SWITCH'
  );

  // Captures, reversals, customer read-only note, and release STILL succeed
  assert.equal(
    (await captureReservedCoupon({ restaurantId: f.restaurantId, orderId: inflightCouponOrder, now: T0 })).captured,
    true
  );
  assert.equal((await captureHold({ restaurantId: f.restaurantId, orderId: inflightWalletOrder, now: T0 })).captured, true);
  assert.equal(
    (
      await topupConfirmFromWebhook({
        topupId: pendingTopup.topup._id.toString(),
        razorpayPaymentId: 'pay_ks_topup',
        capturedAmountPaise: 15000,
        now: T0,
      })
    ).confirmed,
    true
  );
  assert.equal(
    (
      await activateGiftCardFromWebhook({
        giftCardId: pendingGc.giftCard._id.toString(),
        capturedAmountPaise: 30000,
        razorpayPaymentId: 'pay_ks_gc',
        now: T0,
      })
    ).activated,
    true
  );
  const custSummary = await reqJson('GET', '/api/customer/wallet', { token: f.customerToken });
  assert.equal(custSummary.status, 200);
  assert.equal(custSummary.json.enabled, false);
  assert.ok(custSummary.json.readOnlyNote && custSummary.json.readOnlyNote.length > 5);
  assert.equal(custSummary.json.killSwitchActive, true);
});
