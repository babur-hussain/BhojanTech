import test, { describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server';

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-jwt-secret-key-min-32-chars-123456';
process.env.ENCRYPTION_KEY = process.env.ENCRYPTION_KEY || '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
process.env.GIFTCARD_HMAC_SECRET = process.env.GIFTCARD_HMAC_SECRET || 'test-giftcard-hmac-secret-1234567890';
process.env.GIFTCARD_REVEAL_KEY = process.env.GIFTCARD_REVEAL_KEY || 'test-giftcard-reveal-key-separate-987654';
delete process.env.DISABLE_LOYALTY_QUEUE;

const { UserRole, DEFAULT_ROLE_PERMISSIONS } = await import('@restaurant/types');
const { Restaurant } = await import('../dist/models/Restaurant.js');
const { User } = await import('../dist/models/User.js');
const { Customer } = await import('../dist/models/Customer.js');
const { GiftCard } = await import('../dist/models/GiftCard.js');
const { LoyaltyIncident } = await import('../dist/models/LoyaltyIncident.js');
const { AuditLog } = await import('../dist/models/AuditLog.js');
const { MessagingSettings } = await import('../dist/models/MessagingSettings.js');
const { Journey } = await import('../dist/models/Journey.js');
const { JourneyEnrollment } = await import('../dist/models/JourneyEnrollment.js');
const { Campaign } = await import('../dist/models/Campaign.js');
const { CampaignRecipient } = await import('../dist/models/CampaignRecipient.js');
const { LoyaltyHold } = await import('../dist/models/LoyaltyHold.js');
const { WalletHold } = await import('../dist/models/WalletHold.js');
const { Coupon } = await import('../dist/models/Coupon.js');
const { CouponRedemption } = await import('../dist/models/CouponRedemption.js');
const { RewardVoucher } = await import('../dist/models/RewardVoucher.js');
const { StampProgram } = await import('../dist/models/StampProgram.js');
const { StampCard } = await import('../dist/models/StampCard.js');

const { evaluateIdempotencyAvailability, withIdempotency } = await import('../dist/utils/idempotency.js');
const { assertProductionWalletSecrets, getGiftCardRevealSecret } = await import('../dist/utils/security.js');
const { redis } = await import('../dist/config/redis.js');

const {
  purchaseGiftCardStart,
  activateGiftCardFromWebhook,
  revealGiftCardCode,
  reissueGiftCard,
  redeemGiftCard,
  updateWalletSettings,
  getOrCreateWallet,
  adjustWallet,
  holdForOrder,
  sweepExpiredWalletHolds,
} = await import('../dist/services/walletService/index.js');

const { createOrReplaceHold, sweepExpiredHolds } = await import('../dist/services/loyaltyEngine/holds.js');
const { startLoyaltyEventWorker, stopLoyaltyEventWorker, publishLoyaltyEvent, scheduleHoldExpiry } = await import('../dist/services/loyaltyEngine/events.js');
const { attemptPostCommitAwardsWithRetry, startAwardsWorker, stopAwardsWorker } = await import('../dist/services/rewardEngine/awardsQueue.js');
const {
  updateMessagingSettings,
  setTemplateLanguageStatus,
  setWhatsAppSenderForTesting,
  updateJourney,
  listMergedJourneys,
  recordCustomerConsent,
  enqueueJourneySendJob,
  enqueueCampaignSendJob,
  startMessagingWorkers,
  stopMessagingWorkers,
} = await import('../dist/services/messaging/index.js');

describe('Task 0a/0b/0c Hardening: Idempotency, GiftCard Reveal Recovery & Win-Back Bounds', () => {
  let replSet;
  let rest;
  let owner;
  let cust;

  before(async () => {
    replSet = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
    await mongoose.connect(replSet.getUri());
  });

  after(async () => {
    await mongoose.disconnect();
    if (replSet) await replSet.stop();
    if (!redisReachable) {
      try { redis.disconnect(); } catch {}
    }
  });

  beforeEach(async () => {
    await Promise.all([
      Restaurant.deleteMany({}),
      User.deleteMany({}),
      Customer.deleteMany({}),
      GiftCard.deleteMany({}),
      LoyaltyIncident.deleteMany({}),
      AuditLog.deleteMany({}),
      MessagingSettings.deleteMany({}),
      Journey.deleteMany({}),
    ]);
    rest = await Restaurant.create({ name: 'Hardening Cafe', ownerId: new mongoose.Types.ObjectId() });
    owner = await User.create({
      firebaseUid: `uid-h-${Date.now()}`,
      name: 'Owner',
      role: UserRole.OWNER,
      restaurantId: rest._id,
      permissions: DEFAULT_ROLE_PERMISSIONS[UserRole.OWNER],
    });
    cust = await Customer.create({
      restaurantId: rest._id,
      phone: '9876500111',
      name: 'Buyer',
      referralCode: 'HRD001',
      firstVisitDate: new Date(),
      lastVisitDate: new Date(),
    });
    await updateWalletSettings(rest._id.toString(), { walletEnabled: true, giftCardsEnabled: true });
  });

  test('Task 0a: withIdempotency fails closed (503 + Retry-After) in production without Redis unless fail-open or DB fallback', async () => {
    const prevEnv = process.env.NODE_ENV;
    const prevOpen = process.env.IDEMPOTENCY_FAIL_OPEN;
    try {
      // Simulate non-ready Redis if Redis isn't connected, or test evaluateIdempotencyAvailability directly
      // When redis.status !== 'ready':
      const origStatus = redis.status;
      Object.defineProperty(redis, 'status', { value: 'end', configurable: true });

      process.env.NODE_ENV = 'production';
      delete process.env.IDEMPOTENCY_FAIL_OPEN;

      assert.equal(evaluateIdempotencyAvailability('direct_bill', { failClosed: true }).block503, true);
      assert.equal(
        evaluateIdempotencyAvailability('wallet_topup', { failClosed: true, dbIdempotencyFallback: true }).bypassReason,
        'db_idempotency_fallback'
      );

      // Mock Express req/res
      let capturedStatus = 200;
      let capturedHeaders = {};
      let capturedBody = null;
      const mockRes = {
        setHeader: (k, v) => { capturedHeaders[k] = v; },
        status: (code) => {
          capturedStatus = code;
          return { json: (b) => { capturedBody = b; return mockRes; } };
        },
        json: (b) => { capturedBody = b; return mockRes; },
      };
      let handlerCalled = false;
      await withIdempotency(
        { body: { idempotencyKey: 'idem_key_123456' }, headers: {}, user: { restaurantId: 'r1', userId: 'u1' } },
        mockRes,
        'direct_bill',
        async () => {
          handlerCalled = true;
          return { statusCode: 201, body: { ok: true } };
        },
        { failClosed: true }
      );
      assert.equal(handlerCalled, false);
      assert.equal(capturedStatus, 503);
      assert.equal(capturedHeaders['Retry-After'], '5');

      // IDEMPOTENCY_FAIL_OPEN=true allows bypass
      process.env.IDEMPOTENCY_FAIL_OPEN = 'true';
      capturedStatus = 200;
      await withIdempotency(
        { body: { idempotencyKey: 'idem_key_123456' }, headers: {}, user: { restaurantId: 'r1', userId: 'u1' } },
        mockRes,
        'direct_bill',
        async () => {
          handlerCalled = true;
          return { statusCode: 201, body: { ok: true } };
        },
        { failClosed: true }
      );
      assert.equal(handlerCalled, true);
      assert.equal(capturedStatus, 201);

      // NODE_ENV=test / development bypasses cleanly
      delete process.env.IDEMPOTENCY_FAIL_OPEN;
      process.env.NODE_ENV = 'test';
      assert.equal(evaluateIdempotencyAvailability('direct_bill', { failClosed: true }).bypassReason, 'non_prod');
      process.env.NODE_ENV = 'development';
      assert.equal(evaluateIdempotencyAvailability('direct_bill', { failClosed: true }).bypassReason, 'non_prod');

      Object.defineProperty(redis, 'status', { value: origStatus, configurable: true });
    } finally {
      process.env.NODE_ENV = prevEnv;
      if (prevOpen === undefined) delete process.env.IDEMPOTENCY_FAIL_OPEN;
      else process.env.IDEMPOTENCY_FAIL_OPEN = prevOpen;
    }
  });

  test('Task 0b: GIFTCARD_REVEAL_KEY must be distinct in production; reveal failure opens incident and admin reissue links & replaces card', async () => {
    const prevEnv = process.env.NODE_ENV;
    const prevReveal = process.env.GIFTCARD_REVEAL_KEY;
    try {
      process.env.NODE_ENV = 'production';
      process.env.GIFTCARD_REVEAL_KEY = process.env.JWT_SECRET;
      assert.throws(() => assertProductionWalletSecrets(), /dedicated secret/);
      process.env.GIFTCARD_REVEAL_KEY = process.env.GIFTCARD_HMAC_SECRET;
      assert.throws(() => assertProductionWalletSecrets(), /dedicated secret/);
      process.env.GIFTCARD_REVEAL_KEY = 'distinct-production-reveal-key-32-chars';
      assert.equal(getGiftCardRevealSecret(), 'distinct-production-reveal-key-32-chars');
    } finally {
      process.env.NODE_ENV = prevEnv;
      process.env.GIFTCARD_REVEAL_KEY = prevReveal;
    }

    // Start online gift card purchase
    const started = await purchaseGiftCardStart({
      restaurantId: rest._id,
      purchaserCustomerId: cust._id,
      purchaserPhone: '9876500111',
      amountINR: 500,
      recipient: { name: 'Riya', phone: '9876500222', message: 'Happy Bday' },
      idempotencyKey: 'gc_buy_test_1',
    });

    // Simulate production reveal write failure (Redis disconnected) during webhook activation
    const prevNodeEnv = process.env.NODE_ENV;
    const origStatus = redis.status;
    Object.defineProperty(redis, 'status', { value: 'end', configurable: true });
    process.env.NODE_ENV = 'production';
    const act = await activateGiftCardFromWebhook({
      giftCardId: started.giftCard._id.toString(),
      capturedAmountPaise: 50000,
      razorpayPaymentId: 'pay_gc_1',
    });
    process.env.NODE_ENV = prevNodeEnv;
    Object.defineProperty(redis, 'status', { value: origStatus, configurable: true });
    assert.equal(act.activated, true);

    const afterAct = await GiftCard.findById(started.giftCard._id).lean();
    assert.equal(afterAct.revealFailed, true);
    const inc = await LoyaltyIncident.findOne({
      restaurantId: rest._id,
      giftCardId: started.giftCard._id,
      kind: 'GIFTCARD_REVEAL_FAILED',
      status: 'OPEN',
    }).lean();
    assert.ok(inc);

    // Buyer reveal fails gracefully with REVEAL_FAILED_CONTACT_RESTAURANT
    await assert.rejects(
      () =>
        revealGiftCardCode({
          restaurantId: rest._id.toString(),
          customerId: cust._id.toString(),
          giftCardId: started.giftCard._id.toString(),
        }),
      (err) => err.errorCode === 'REVEAL_FAILED_CONTACT_RESTAURANT'
    );

    // Admin reissues card -> voids old, creates linked new card, resolves incident, writes AuditLog, returns new plaintext once
    const reissued = await reissueGiftCard({
      restaurantId: rest._id.toString(),
      giftCardId: started.giftCard._id.toString(),
      reason: 'Reveal expired before customer copied code',
      actorUserId: owner._id.toString(),
    });
    assert.equal(reissued.oldCard.status, 'VOID');
    assert.equal(reissued.oldCard.reissuedToId.toString(), reissued.newCard._id.toString());
    assert.equal(reissued.newCard.status, 'ACTIVE');
    assert.equal(reissued.newCard.reissuedFromId.toString(), reissued.oldCard._id.toString());
    assert.equal(reissued.newCard.faceValuePaise, 50000);
    assert.ok(reissued.code);

    const resolvedInc = await LoyaltyIncident.findById(inc._id).lean();
    assert.equal(resolvedInc.status, 'RESOLVED');

    const audit = await AuditLog.findOne({
      restaurantId: rest._id,
      action: 'GIFTCARD_REISSUE',
      targetId: reissued.oldCard._id.toString(),
    }).lean();
    assert.ok(audit);

    // New code redeems cleanly
    const redRes = await redeemGiftCard({
      restaurantId: rest._id.toString(),
      customerId: cust._id.toString(),
      code: reissued.code,
      idempotencyKey: 'redeem_reissued_1',
    });
    assert.equal(redRes.creditedINR, 500);

    // Cannot reissue an already redeemed card
    await assert.rejects(
      () =>
        reissueGiftCard({
          restaurantId: rest._id.toString(),
          giftCardId: reissued.newCard._id.toString(),
          actorUserId: owner._id.toString(),
        }),
      (err) => err.errorCode === 'CANNOT_REISSUE_GIFTCARD'
    );
  });

  test('Task 0c: Win-back defaults are 30/60/90 and enforce 7..365 strictly increasing validation', async () => {
    const merged = await listMergedJourneys(rest._id.toString());
    const w1 = merged.find((j) => j.key === 'WINBACK_14');
    const w2 = merged.find((j) => j.key === 'WINBACK_30');
    const w3 = merged.find((j) => j.key === 'WINBACK_60');
    assert.equal(w1.trigger.lapsedDays, 30);
    assert.equal(w2.trigger.lapsedDays, 60);
    assert.equal(w3.trigger.lapsedDays, 90);

    // Reject out-of-range
    await assert.rejects(
      () => updateJourney(rest._id.toString(), 'WINBACK_14', { lapsedDays: 3 }),
      /between 7 and 365/
    );
    // Reject non-increasing (stage 1 >= stage 2 = 60)
    await assert.rejects(
      () => updateJourney(rest._id.toString(), 'WINBACK_14', { lapsedDays: 60 }),
      /strictly increasing/
    );
    // Valid edit succeeds
    const upd = await updateJourney(rest._id.toString(), 'WINBACK_14', { lapsedDays: 21 });
    assert.equal(upd.trigger.lapsedDays, 21);
  });
});

// ─── Task 0e: Real-Queue Integration Tests (BullMQ + Live Redis) ─────────────

import net from 'node:net';

async function checkRedisReachable(urlStr) {
  if (!urlStr) return false;
  let host = '127.0.0.1';
  let port = 6379;
  try {
    const u = new URL(urlStr);
    host = u.hostname || '127.0.0.1';
    port = u.port ? Number(u.port) : 6379;
  } catch {
    return false;
  }
  return new Promise((resolve) => {
    const sock = net.createConnection({ host, port });
    const timer = setTimeout(() => {
      sock.destroy();
      resolve(false);
    }, 800);
    sock.once('connect', () => {
      clearTimeout(timer);
      sock.destroy();
      resolve(true);
    });
    sock.once('error', () => {
      clearTimeout(timer);
      sock.destroy();
      resolve(false);
    });
  });
}

const requireRedis = process.env.REQUIRE_REDIS_TESTS === 'true';
const redisReachable = await checkRedisReachable(process.env.REDIS_URL);
if (!redisReachable) {
  process.env.DISABLE_LOYALTY_QUEUE = 'true';
}

describe('Task 0e Real-Queue BullMQ Integration (requiresRedis)', () => {
  if (!redisReachable) {
    test('Real Redis BullMQ worker verification', { skip: !requireRedis ? 'Live Redis not reachable (set REDIS_URL or run test:redis / CI)' : false }, () => {
      assert.fail('REQUIRE_REDIS_TESTS=true requires a reachable Redis server at REDIS_URL');
    });
    return;
  }

  let replSet;
  let rest;
  let owner;
  let cust;
  let fakeSent = [];

  before(async () => {
    await redis.ping();
    replSet = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
    await mongoose.connect(replSet.getUri());

    setWhatsAppSenderForTesting({
      async sendTemplate(input) {
        const metaMessageId = `wamid.q_${Date.now()}_${fakeSent.length}`;
        fakeSent.push({ ...input, metaMessageId });
        return { success: true, metaMessageId };
      },
    });
    startLoyaltyEventWorker();
    startAwardsWorker();
    startMessagingWorkers();
  });

  after(async () => {
    setWhatsAppSenderForTesting(null);
    await stopMessagingWorkers();
    await stopAwardsWorker();
    await stopLoyaltyEventWorker();
    await mongoose.disconnect();
    if (replSet) await replSet.stop();
    try { await redis.quit(); } catch { try { redis.disconnect(); } catch {} }
  });

  beforeEach(async () => {
    fakeSent = [];
    process.env.JOURNEYS_ENABLED = 'true';
    await Promise.all([
      Restaurant.deleteMany({}),
      User.deleteMany({}),
      Customer.deleteMany({}),
      Journey.deleteMany({}),
      JourneyEnrollment.deleteMany({}),
      Campaign.deleteMany({}),
      CampaignRecipient.deleteMany({}),
      LoyaltyHold.deleteMany({}),
      WalletHold.deleteMany({}),
      Coupon.deleteMany({}),
      CouponRedemption.deleteMany({}),
      RewardVoucher.deleteMany({}),
    ]);
    rest = await Restaurant.create({ name: 'Queue Bistro', ownerId: new mongoose.Types.ObjectId() });
    owner = await User.create({
      firebaseUid: `uid-q-${Date.now()}`,
      name: 'Queue Owner',
      role: UserRole.OWNER,
      restaurantId: rest._id,
    });
    cust = await Customer.create({
      restaurantId: rest._id,
      phone: '9876540001',
      name: 'Queue Guest',
      referralCode: 'Q001',
      loyaltyPoints: 500,
      firstVisitDate: new Date(),
      lastVisitDate: new Date(),
    });
    await updateMessagingSettings(
      rest._id.toString(),
      { messagingEnabled: true, quietHours: { start: '04:00', end: '04:01' } },
      owner._id.toString()
    );
    await setTemplateLanguageStatus({
      restaurantId: rest._id.toString(),
      key: 'POINTS_EARNED',
      lang: 'en',
      status: 'APPROVED',
      metaTemplateName: 'bhojantech_points_earned_en',
    });
    await setTemplateLanguageStatus({
      restaurantId: rest._id.toString(),
      key: 'CAMPAIGN_GENERIC',
      lang: 'en',
      status: 'APPROVED',
      metaTemplateName: 'bhojantech_campaign_en',
    });
    await recordCustomerConsent({
      restaurantId: rest._id,
      customerId: cust._id,
      channel: 'WHATSAPP',
      purpose: 'LOYALTY_UPDATES',
      status: 'GRANTED',
      source: 'CUSTOMER_WEB',
      noticeVersion: 'v1',
    });
    await recordCustomerConsent({
      restaurantId: rest._id,
      customerId: cust._id,
      channel: 'WHATSAPP',
      purpose: 'MARKETING',
      status: 'GRANTED',
      source: 'CUSTOMER_WEB',
      noticeVersion: 'v1',
    });
  });

  async function waitFor(predicate, timeoutMs = 8000) {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
      if (await predicate()) return;
      await new Promise((r) => setTimeout(r, 100));
    }
    throw new Error('Timed out waiting for BullMQ queue worker');
  }

  test('journey-send delayed job & loyalty-events dispatch execute end to end through Redis BullMQ', async () => {
    const custDelay = await Customer.create({
      restaurantId: rest._id,
      phone: '9876540099',
      name: 'Delay Guest',
      referralCode: 'QDELAY1',
      loyaltyPoints: 400,
      firstVisitDate: new Date(),
      lastVisitDate: new Date(),
    });
    await recordCustomerConsent({
      restaurantId: rest._id,
      customerId: custDelay._id,
      channel: 'WHATSAPP',
      purpose: 'LOYALTY_UPDATES',
      status: 'GRANTED',
      source: 'CUSTOMER_WEB',
      noticeVersion: 'v1',
    });

    const j = await updateJourney(rest._id.toString(), 'POINTS_EARNED', { isEnabled: true, delayMinutes: 0 });
    const enr = await JourneyEnrollment.create({
      restaurantId: rest._id,
      journeyId: j._id,
      journeyKey: 'POINTS_EARNED',
      customerId: custDelay._id,
      occurrenceKey: `delayed_${Date.now()}`,
      triggerPayload: { points: 25, newBalance: 425 },
      status: 'SCHEDULED',
      scheduledFor: new Date(Date.now() + 80),
    });
    const okDelay = await enqueueJourneySendJob(enr._id.toString(), 80);
    assert.equal(okDelay, true);

    publishLoyaltyEvent({
      type: 'POINTS_EARNED',
      restaurantId: rest._id.toString(),
      customerId: cust._id.toString(),
      orderId: new mongoose.Types.ObjectId().toString(),
      points: 30,
      newBalance: 530,
    });

    await waitFor(async () => {
      const enrs = await JourneyEnrollment.find({ restaurantId: rest._id, journeyId: j._id, status: 'SENT' }).lean();
      return enrs.length >= 2;
    });
    assert.ok(fakeSent.length >= 2);
  });

  test('campaign-send with limiter & loyalty-awards retry run via real BullMQ workers', async () => {
    const cust2 = await Customer.create({
      restaurantId: rest._id,
      phone: '9876540002',
      name: 'Queue Guest 2',
      referralCode: 'Q002',
      loyaltyPoints: 100,
      firstVisitDate: new Date(),
      lastVisitDate: new Date(),
    });
    await recordCustomerConsent({
      restaurantId: rest._id,
      customerId: cust2._id,
      channel: 'WHATSAPP',
      purpose: 'MARKETING',
      status: 'GRANTED',
      source: 'CUSTOMER_WEB',
      noticeVersion: 'v1',
    });

    const cmp = await Campaign.create({
      restaurantId: rest._id,
      name: 'Queue Campaign',
      targetSegment: 'ALL',
      offerType: 'FLAT_DISCOUNT',
      offerValue: 50,
      channel: 'WHATSAPP',
      templateKey: 'CAMPAIGN_GENERIC',
      language: 'en',
      holdoutPercent: 0,
      expiresAt: new Date(Date.now() + 86400_000),
      createdBy: owner._id,
    });
    const [rec1, rec2] = await CampaignRecipient.create([
      {
        campaignId: cmp._id,
        customerId: cust._id,
        restaurantId: rest._id,
        phone: '9876540001',
        channel: 'WHATSAPP',
        status: 'SCHEDULED',
      },
      {
        campaignId: cmp._id,
        customerId: cust2._id,
        restaurantId: rest._id,
        phone: '9876540002',
        channel: 'WHATSAPP',
        status: 'SCHEDULED',
      },
    ]);

    const ok1 = await enqueueCampaignSendJob({
      campaignId: cmp._id.toString(),
      recipientId: rec1._id.toString(),
      channel: 'WHATSAPP',
      purpose: 'MARKETING',
    });
    const ok2 = await enqueueCampaignSendJob({
      campaignId: cmp._id.toString(),
      recipientId: rec2._id.toString(),
      channel: 'WHATSAPP',
      purpose: 'MARKETING',
    });
    assert.equal(ok1, true);
    assert.equal(ok2, true);

    await waitFor(async () => {
      const [u1, u2] = await Promise.all([
        CampaignRecipient.findById(rec1._id).lean(),
        CampaignRecipient.findById(rec2._id).lean(),
      ]);
      return u1?.status === 'SENT' && u2?.status === 'SENT';
    });

    // Seed an active StampProgram so the retried loyalty-awards job visibly updates StampCard
    const prog = await StampProgram.create({
      restaurantId: rest._id,
      name: 'Retry Coffee Stamps',
      isActive: true,
      stampsRequired: 5,
      earnMode: 'PER_VISIT',
      minBillINR: 50,
      orderTypes: ['DINE_IN', 'TAKEAWAY', 'DELIVERY'],
      channels: ['POS', 'ONLINE', 'QR'],
      maxStampsPerOrder: 1,
      rewardTemplate: { name: 'Free Coffee', kind: 'FLAT', value: 100, applicability: { categoryIds: [], menuItemIds: [] }, conditions: {} },
    });

    const awardOrderId = new mongoose.Types.ObjectId().toString();
    const awardRes = await attemptPostCommitAwardsWithRetry(
      {
        restaurantId: rest._id.toString(),
        orderId: awardOrderId,
        customerId: cust._id.toString(),
        channel: 'POS',
        orderType: 'DINE_IN',
        subtotalINR: 200,
        grandTotalINR: 210,
        lines: [],
        customerBefore: { totalVisits: 0, totalSpend: 0, tier: 'BRONZE' },
        customerAfter: { totalVisits: 1, totalSpend: 210, tier: 'BRONZE' },
      },
      async () => {
        throw new Error('Transient DB blip');
      }
    );
    assert.equal(awardRes.inlineOk, false);
    assert.equal(awardRes.queued, true);

    await waitFor(async () => {
      const card = await StampCard.findOne({ restaurantId: rest._id, programId: prog._id, customerId: cust._id }).lean();
      return (card?.stampCount || 0) >= 1;
    });
  });

  test('HOLD_EXPIRY delayed job & sweep expire LoyaltyHold, WalletHold, and coupon/voucher reservations', async () => {
    await updateWalletSettings(rest._id.toString(), { walletEnabled: true, adjustmentApprovalThresholdINR: 1000 });
    await getOrCreateWallet(rest._id.toString(), cust._id.toString());
    await adjustWallet({
      restaurantId: rest._id.toString(),
      customerId: cust._id.toString(),
      bucket: 'PAID',
      amountINR: 500,
      reason: 'Seed wallet for hold test',
      actorUserId: owner._id.toString(),
      idempotencyKey: 'seed_q_hold',
    });

    const oid = new mongoose.Types.ObjectId();
    const lHoldRes = await createOrReplaceHold({
      restaurantId: rest._id.toString(),
      customerId: cust._id.toString(),
      orderId: oid.toString(),
      points: 100,
      discountINR: 50,
    });
    await holdForOrder({
      restaurantId: rest._id.toString(),
      customerId: cust._id.toString(),
      orderId: oid.toString(),
      amountPaise: 5000,
    });
    const coupon = await Coupon.create({
      restaurantId: rest._id,
      name: 'Hold Expiry Coupon',
      isActive: true,
      codeMode: 'SHARED',
      code: 'HOLDEXP1',
      type: 'FLAT',
      value: 50,
      conditions: { minBillINR: 0, orderTypes: [], channels: [], daysOfWeek: [] },
      applicability: { categoryIds: [], menuItemIds: [], excludedMenuItemIds: [], excludedCategoryIds: [] },
      audience: { type: 'ALL', tiers: [], segments: [], customerIds: [] },
      stacking: { withTierDiscount: true, withPointsRedemption: true },
      usageCount: 1,
      createdBy: owner._id,
    });
    await CouponRedemption.create({
      restaurantId: rest._id,
      couponId: coupon._id,
      code: 'HOLDEXP1',
      customerId: cust._id,
      orderId: oid,
      channel: 'ONLINE',
      discountINR: 50,
      status: 'RESERVED',
      expiresAt: new Date(Date.now() + 60_000),
      idempotencyKey: `coupon:${oid.toString()}`,
    });
    const vch1 = await RewardVoucher.create({
      restaurantId: rest._id,
      customerId: cust._id,
      source: 'MANUAL',
      code: 'HOLDVCH1',
      status: 'RESERVED',
      reservedOrderId: oid,
      reservedUntil: new Date(Date.now() + 60_000),
      templateSnapshot: { name: 'Hold Voucher', kind: 'FLAT', value: 40, applicability: { categoryIds: [], menuItemIds: [] }, conditions: {} },
      costPoints: 0,
      issuedAt: new Date(),
      expiresAt: new Date(Date.now() + 86400_000),
    });

    scheduleHoldExpiry(lHoldRes.hold._id.toString(), rest._id.toString(), oid.toString(), 50);
    await waitFor(async () => {
      const [lh, wh, cr, rv] = await Promise.all([
        LoyaltyHold.findOne({ orderId: oid }).lean(),
        WalletHold.findOne({ orderId: oid }).lean(),
        CouponRedemption.findOne({ orderId: oid }).lean(),
        RewardVoucher.findById(vch1._id).lean(),
      ]);
      return lh?.status === 'EXPIRED' && wh?.status === 'EXPIRED' && cr?.status === 'RELEASED' && rv?.status === 'ISSUED';
    });

    // Also verify sweep on expired LoyaltyHold, WalletHold, CouponRedemption, and RewardVoucher
    const oid2 = new mongoose.Types.ObjectId();
    await LoyaltyHold.create({
      restaurantId: rest._id,
      customerId: cust._id,
      orderId: oid2,
      points: 50,
      discountINR: 25,
      status: 'HELD',
      expiresAt: new Date(Date.now() - 60_000),
      idempotencyKey: `hold:${oid2.toString()}`,
    });
    await Customer.updateOne({ _id: cust._id }, { $inc: { heldPoints: 50 } });

    const wallet = await getOrCreateWallet(rest._id.toString(), cust._id.toString());
    await WalletHold.create({
      restaurantId: rest._id,
      customerId: cust._id,
      walletId: wallet._id,
      orderId: oid2,
      amountPaise: 2500,
      status: 'HELD',
      expiresAt: new Date(Date.now() - 60_000),
      idempotencyKey: `whold:${oid2.toString()}`,
    });
    await CouponRedemption.create({
      restaurantId: rest._id,
      couponId: coupon._id,
      code: 'HOLDEXP1',
      customerId: cust._id,
      orderId: oid2,
      channel: 'ONLINE',
      discountINR: 50,
      status: 'RESERVED',
      expiresAt: new Date(Date.now() - 60_000),
      idempotencyKey: `coupon:${oid2.toString()}`,
    });
    const vch2 = await RewardVoucher.create({
      restaurantId: rest._id,
      customerId: cust._id,
      source: 'MANUAL',
      code: 'HOLDVCH2',
      status: 'RESERVED',
      reservedOrderId: oid2,
      reservedUntil: new Date(Date.now() - 60_000),
      templateSnapshot: { name: 'Hold Voucher 2', kind: 'FLAT', value: 40, applicability: { categoryIds: [], menuItemIds: [] }, conditions: {} },
      costPoints: 0,
      issuedAt: new Date(),
      expiresAt: new Date(Date.now() + 86400_000),
    });

    await sweepExpiredHolds();
    await sweepExpiredWalletHolds();
    assert.equal((await LoyaltyHold.findOne({ orderId: oid2 })).status, 'EXPIRED');
    assert.equal((await WalletHold.findOne({ orderId: oid2 })).status, 'EXPIRED');
    assert.equal((await CouponRedemption.findOne({ orderId: oid2 })).status, 'RELEASED');
    assert.equal((await RewardVoucher.findById(vch2._id)).status, 'ISSUED');
  });
});
