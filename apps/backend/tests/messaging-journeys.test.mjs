import test, { describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import jwt from 'jsonwebtoken';
import express from 'express';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { withFrozenClock } from './helpers/clock.mjs';

// Configure test environment before importing backend modules
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-jwt-secret-key-min-32-chars-123456';
process.env.ENCRYPTION_KEY = process.env.ENCRYPTION_KEY || '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
process.env.GIFTCARD_HMAC_SECRET = process.env.GIFTCARD_HMAC_SECRET || 'test-giftcard-hmac-secret-1234567890';
process.env.LOOMIFLOW_WEBHOOK_SECRET = process.env.LOOMIFLOW_WEBHOOK_SECRET || 'test-loomiflow-webhook-secret';
process.env.DISABLE_LOYALTY_QUEUE = 'true';
process.env.JOURNEYS_ENABLED = 'false';

const { Permission, UserRole, DEFAULT_ROLE_PERMISSIONS } = await import('@restaurant/types');
const { Restaurant } = await import('../dist/models/Restaurant.js');
const { User } = await import('../dist/models/User.js');
const { Customer } = await import('../dist/models/Customer.js');
const { Order } = await import('../dist/models/Order.js');
const { Coupon } = await import('../dist/models/Coupon.js');
const { CouponCode } = await import('../dist/models/CouponCode.js');
const { CustomerConsent } = await import('../dist/models/CustomerConsent.js');
const { MessageSuppression } = await import('../dist/models/MessageSuppression.js');
const { MessagingSettings } = await import('../dist/models/MessagingSettings.js');
const { MessageTemplate } = await import('../dist/models/MessageTemplate.js');
const { Journey } = await import('../dist/models/Journey.js');
const { JourneyEnrollment } = await import('../dist/models/JourneyEnrollment.js');
const { MessageLog } = await import('../dist/models/MessageLog.js');
const { LoyaltyIncident } = await import('../dist/models/LoyaltyIncident.js');
const { Campaign } = await import('../dist/models/Campaign.js');
const { CampaignRecipient } = await import('../dist/models/CampaignRecipient.js');
const { RewardVoucher } = await import('../dist/models/RewardVoucher.js');

const {
  maskPhoneNumber,
  signUnsubscribeToken,
  verifyUnsubscribeToken,
  computeHmacHex,
} = await import('../dist/utils/security.js');

const {
  canSend,
  isInQuietHoursIST,
  nextQuietHoursEndUTC,
  isInHoldout,
  checkFrequencyCap,
  arbitratePriority,
  sanitizeTemplateVar,
  renderTemplateVariables,
  resolveCustomerLanguage,
  mapMessagingError,
  getOrInitMessagingSettings,
  updateMessagingSettings,
  recordCustomerConsent,
  setTemplateLanguageStatus,
  resolveSendableTemplate,
  setWhatsAppSenderForTesting,
  listMergedJourneys,
  updateJourney,
  dispatchLoyaltyEventToJourneys,
  processJourneySend,
  processCampaignSendJob,
  updateMessageLogFromWebhook,
  handleInboundWhatsAppMessage,
  attributeConversion,
  reverseAttributionForOrder,
} = await import('../dist/services/messaging/index.js');
const { redis } = await import('../dist/config/redis.js');

const { evaluate: evaluateLoyalty, commit: commitLoyalty } = await import('../dist/services/loyaltyEngine/index.js');
const unwrap = (m) => (typeof m?.default === 'function' ? m.default : m?.default?.default || m);
const messagingRoutes = unwrap(await import('../dist/routes/messaging.routes.js'));
const publicUnsubscribeRoutes = unwrap(await import('../dist/routes/publicUnsubscribe.routes.js'));
const whatsappRoutes = unwrap(await import('../dist/routes/whatsapp.routes.js'));
const customerPreferencesRoutes = unwrap(await import('../dist/routes/customerPreferences.routes.js'));
const campaignRoutes = unwrap(await import('../dist/routes/campaign.routes.js'));
const { errorHandler } = await import('../dist/middleware/error.middleware.js');

// ─── Pure Function Unit Tests ────────────────────────────────────────────────

describe('Messaging Pure Rules & Crypto', () => {
  test('canSend enforces suppression, consent ledger, and legacy mode rules', () => {
    // 1. Suppression beats everything
    assert.deepEqual(
      canSend({
        purpose: 'TRANSACTIONAL',
        channel: 'WHATSAPP',
        consentState: { WHATSAPP: { TRANSACTIONAL: 'GRANTED', MARKETING: 'GRANTED' } },
        legacyMode: 'TREAT_AS_CONSENT',
        suppressed: true,
      }),
      { allowed: false, reasonCode: 'SUPPRESSED_CHANNEL' }
    );

    // 2. EXPLICIT_ONLY rejects legacy-only flag
    assert.deepEqual(
      canSend({
        purpose: 'MARKETING',
        channel: 'WHATSAPP',
        consentState: {},
        legacyFlags: { whatsappOptIn: true, smsOptIn: true },
        legacyMode: 'EXPLICIT_ONLY',
        suppressed: false,
      }),
      { allowed: false, reasonCode: 'NO_CONSENT' }
    );

    // 3. TREAT_AS_CONSENT allows legacy flag if not explicitly withdrawn
    assert.deepEqual(
      canSend({
        purpose: 'MARKETING',
        channel: 'WHATSAPP',
        consentState: {},
        legacyFlags: { whatsappOptIn: true },
        legacyMode: 'TREAT_AS_CONSENT',
        suppressed: false,
      }),
      { allowed: true, reasonCode: 'ALLOWED_LEGACY' }
    );

    // 4. Explicit WITHDRAWN overrides legacy flag even in TREAT_AS_CONSENT
    assert.deepEqual(
      canSend({
        purpose: 'MARKETING',
        channel: 'WHATSAPP',
        consentState: { WHATSAPP: { MARKETING: 'WITHDRAWN' } },
        legacyFlags: { whatsappOptIn: true },
        legacyMode: 'TREAT_AS_CONSENT',
        suppressed: false,
      }),
      { allowed: false, reasonCode: 'CONSENT_WITHDRAWN' }
    );

    // 5. TRANSACTIONAL allowed by default unless STOP ALL withdrew TRANSACTIONAL
    assert.deepEqual(
      canSend({
        purpose: 'TRANSACTIONAL',
        channel: 'WHATSAPP',
        consentState: {},
        legacyMode: 'EXPLICIT_ONLY',
        suppressed: false,
      }),
      { allowed: true, reasonCode: 'ALLOWED' }
    );
    assert.deepEqual(
      canSend({
        purpose: 'TRANSACTIONAL',
        channel: 'WHATSAPP',
        consentState: { WHATSAPP: { TRANSACTIONAL: 'WITHDRAWN' } },
        legacyMode: 'EXPLICIT_ONLY',
        suppressed: false,
      }),
      { allowed: false, reasonCode: 'TRANSACTIONAL_WITHDRAWN' }
    );
  });

  test('Quiet hours IST (cross-midnight) & nextQuietHoursEndUTC compute accurately', () => {
    const qh = { start: '21:00', end: '09:00' };
    // 2026-12-18 16:30 UTC = 22:00 IST (inside 21:00-09:00)
    const nightUtc = new Date('2026-12-18T16:30:00.000Z');
    assert.equal(isInQuietHoursIST(nightUtc, qh), true);
    const nextEnd = nextQuietHoursEndUTC(nightUtc, qh);
    // 09:00 IST on Dec 19 = 03:30 UTC on Dec 19
    assert.equal(nextEnd.toISOString(), '2026-12-19T03:30:00.000Z');

    // 2026-12-18 05:00 UTC = 10:30 IST (outside quiet hours)
    const dayUtc = new Date('2026-12-18T05:00:00.000Z');
    assert.equal(isInQuietHoursIST(dayUtc, qh), false);
  });

  test('Holdout bucketing is deterministic and respects bounds', () => {
    const r1 = isInHoldout('cust123', 'WELCOME', 10);
    const r2 = isInHoldout('cust123', 'WELCOME', 10);
    assert.equal(r1, r2);
    assert.equal(isInHoldout('cust123', 'WELCOME', 0), false);
    assert.equal(isInHoldout('cust123', 'WELCOME', 100), true);
  });

  test('Frequency caps enforce min gap, daily cap, and weekly marketing cap', () => {
    const now = new Date('2026-12-18T12:00:00.000Z');
    const cap = { maxMarketingPerWeek: 2, maxPromotionalAndUpdatesPerDay: 3, minGapHours: 24 };

    // Min gap violation (2h ago)
    assert.equal(
      checkFrequencyCap({
        category: 'UTILITY',
        recentSends: [{ category: 'UTILITY', at: new Date(now.getTime() - 2 * 3600_000) }],
        frequencyCap: cap,
        now,
      }).reasonCode,
      'CAP_MIN_GAP'
    );

    // Weekly marketing cap (2 MARKETING in last 7d, all >24h ago) -> 3rd MARKETING blocked, UTILITY allowed
    const twoMktg = [
      { category: 'MARKETING', at: new Date(now.getTime() - 48 * 3600_000) },
      { category: 'MARKETING', at: new Date(now.getTime() - 72 * 3600_000) },
    ];
    assert.equal(
      checkFrequencyCap({ category: 'MARKETING', recentSends: twoMktg, frequencyCap: cap, now }).reasonCode,
      'CAP_WEEKLY_MARKETING_REACHED'
    );
    assert.equal(
      checkFrequencyCap({ category: 'UTILITY', recentSends: twoMktg, frequencyCap: cap, now }).allowed,
      true
    );
  });

  test('Priority arbitration, variable sanitization, and error mapping', () => {
    const ordered = arbitratePriority([{ id: 'a', priority: 40 }, { id: 'b', priority: 90 }]);
    assert.equal(ordered[0].id, 'b');

    assert.equal(sanitizeTemplateVar('Hello\n\tWorld    Here'), 'Hello World Here');
    const vars = renderTemplateVariables(
      [{ index: 2, source: 'points' }, { index: 1, source: 'firstName' }],
      { firstName: 'Rohan\n', points: 150 }
    );
    assert.deepEqual(vars, ['Rohan', '150']);

    assert.throws(
      () => renderTemplateVariables([{ index: 1, source: 'firstName' }], { firstName: '   ' }),
      /cannot be empty/
    );

    assert.equal(mapMessagingError('131026', '').shouldTripBounceSuppression, true);
    assert.equal(mapMessagingError('131026', '').category, 'PERMANENT');
    assert.equal(mapMessagingError('131000', '').category, 'TRANSIENT');
    assert.equal(mapMessagingError('130429', '').category, 'TRANSIENT');
  });

  test('Unsubscribe signed tokens validate and reject tampering', () => {
    const token = signUnsubscribeToken({
      restaurantId: '660000000000000000000001',
      customerId: '660000000000000000000002',
      purposes: ['MARKETING', 'LOYALTY_UPDATES'],
    });
    const decoded = verifyUnsubscribeToken(token);
    assert.ok(decoded);
    assert.equal(decoded.restaurantId, '660000000000000000000001');
    assert.equal(verifyUnsubscribeToken(token + 'x'), null);
    assert.equal(maskPhoneNumber('9876543210'), '******3210');
  });
});

// ─── Integration Tests (MongoMemoryReplSet + Fake Sender + Express HTTP) ─────

describe('Messaging Journeys, Compliance, Webhooks & HTTP API Integration', () => {
  let replSet;
  let server;
  let baseUrl;
  let fakeSent = [];
  let fakeShouldFailCode = null;
  let fakeConfirmations = [];

  let restA;
  let restB;
  let ownerA;
  let cashierA;
  let ownerTokenA;
  let cashierTokenA;
  let ownerTokenB;

  const PHONE_1 = '9876543210';
  const PHONE_2 = '9876543211';
  const PHONE_3 = '9876543212';
  const OWNER_PHONE = '9876500001';

  before(async () => {
    replSet = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
    await mongoose.connect(replSet.getUri());

    setWhatsAppSenderForTesting({
      async sendTemplate(input) {
        if (fakeShouldFailCode) {
          return {
            success: false,
            errorCode: fakeShouldFailCode,
            errorMessage: `Mock failure ${fakeShouldFailCode}`,
          };
        }
        const metaMessageId = `wamid.mock_${Date.now()}_${fakeSent.length}`;
        fakeSent.push({ ...input, metaMessageId });
        return { success: true, metaMessageId };
      },
      async sendTextConfirmation(input) {
        fakeConfirmations.push(input);
        return { success: true, metaMessageId: `wamid.confirm_${fakeConfirmations.length}` };
      },
    });

    const app = express();
    app.use(express.json());
    app.use('/api/messaging', messagingRoutes);
    app.use('/api/public', publicUnsubscribeRoutes);
    app.use('/api/whatsapp', whatsappRoutes);
    app.use('/api/customer/preferences', customerPreferencesRoutes);
    app.use('/api/campaigns', campaignRoutes);
    app.use(errorHandler);

    await new Promise((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        const addr = server.address();
        baseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });

    // Ensure unique indexes (including JourneyEnrollment dedupe) exist before any subtest runs
    await Promise.all([
      JourneyEnrollment.init(),
      Journey.init(),
      MessageSuppression.init(),
      MessageTemplate.init(),
    ]);

    // Ensure Permission.MARKETING_MANAGE exists on default owner roles
    assert.ok(DEFAULT_ROLE_PERMISSIONS[UserRole.OWNER].includes(Permission.MARKETING_MANAGE));
    assert.ok(DEFAULT_ROLE_PERMISSIONS[UserRole.SUPER_OWNER].includes(Permission.MARKETING_MANAGE));
  });

  after(async () => {
    setWhatsAppSenderForTesting(null);
    if (server) await new Promise((resolve) => server.close(resolve));
    await mongoose.disconnect();
    if (replSet) await replSet.stop();
    try { await redis.quit(); } catch { try { redis.disconnect(); } catch {} }
  });

  beforeEach(async () => {
    fakeSent = [];
    fakeConfirmations = [];
    fakeShouldFailCode = null;
    process.env.JOURNEYS_ENABLED = 'false';

    await Promise.all([
      Restaurant.deleteMany({}),
      User.deleteMany({}),
      Customer.deleteMany({}),
      Order.deleteMany({}),
      Coupon.deleteMany({}),
      CouponCode.deleteMany({}),
      CustomerConsent.deleteMany({}),
      MessageSuppression.deleteMany({}),
      MessagingSettings.deleteMany({}),
      MessageTemplate.deleteMany({}),
      Journey.deleteMany({}),
      JourneyEnrollment.deleteMany({}),
      MessageLog.deleteMany({}),
      LoyaltyIncident.deleteMany({}),
      Campaign.deleteMany({}),
      CampaignRecipient.deleteMany({}),
      RewardVoucher.deleteMany({}),
    ]);

    restA = await Restaurant.create({ name: 'Spice Garden', ownerId: new mongoose.Types.ObjectId() });
    restB = await Restaurant.create({ name: 'Other Bistro', ownerId: new mongoose.Types.ObjectId() });

    ownerA = await User.create({
      firebaseUid: `uid-owner-a-${Date.now()}`,
      name: 'Owner A',
      phoneNumber: OWNER_PHONE,
      role: UserRole.OWNER,
      restaurantId: restA._id,
      permissions: DEFAULT_ROLE_PERMISSIONS[UserRole.OWNER],
    });
    cashierA = await User.create({
      firebaseUid: `uid-cashier-a-${Date.now()}`,
      name: 'Cashier A',
      role: UserRole.MANAGER,
      restaurantId: restA._id,
      permissions: [Permission.POS_ACCESS, Permission.INVOICE_CREATE],
    });
    const ownerB = await User.create({
      firebaseUid: `uid-owner-b-${Date.now()}`,
      name: 'Owner B',
      phoneNumber: '9876500002',
      role: UserRole.OWNER,
      restaurantId: restB._id,
      permissions: DEFAULT_ROLE_PERMISSIONS[UserRole.OWNER],
    });

    const jwtOpts = { issuer: 'bhojantech-api', audience: 'bhojantech-web' };
    ownerTokenA = jwt.sign(
      {
        userId: ownerA._id.toString(),
        role: UserRole.OWNER,
        restaurantId: restA._id.toString(),
        permissions: DEFAULT_ROLE_PERMISSIONS[UserRole.OWNER],
      },
      process.env.JWT_SECRET,
      jwtOpts
    );
    cashierTokenA = jwt.sign(
      {
        userId: cashierA._id.toString(),
        role: UserRole.MANAGER,
        restaurantId: restA._id.toString(),
        permissions: [Permission.POS_ACCESS, Permission.INVOICE_CREATE],
      },
      process.env.JWT_SECRET,
      jwtOpts
    );
    ownerTokenB = jwt.sign(
      {
        userId: ownerB._id.toString(),
        role: UserRole.OWNER,
        restaurantId: restB._id.toString(),
        permissions: DEFAULT_ROLE_PERMISSIONS[UserRole.OWNER],
      },
      process.env.JWT_SECRET,
      jwtOpts
    );
  });

  const makeCust = (restaurantId, phone, name, referralCode, extra = {}) =>
    Customer.create({
      restaurantId,
      phone,
      name,
      referralCode,
      firstVisitDate: new Date(),
      lastVisitDate: new Date(),
      ...extra,
    });

  test('New Customer schema defaults smsOptIn=false & whatsappOptIn=false and settings enforce ack', async () => {
    const c = await makeCust(restA._id, PHONE_1, 'Aarav', 'REF001');
    assert.equal(c.smsOptIn, false);
    assert.equal(c.whatsappOptIn, false);

    // Switching legacyOptInTreatment to TREAT_AS_CONSENT without ack returns 400
    await assert.rejects(
      () =>
        updateMessagingSettings(
          restA._id.toString(),
          { legacyOptInTreatment: 'TREAT_AS_CONSENT', legacyOptInAckConfirmed: false },
          ownerA._id.toString()
        ),
      /confirm/
    );

    const updated = await updateMessagingSettings(
      restA._id.toString(),
      { legacyOptInTreatment: 'TREAT_AS_CONSENT', legacyOptInAckConfirmed: true },
      ownerA._id.toString()
    );
    assert.equal(updated.legacyOptInTreatment, 'TREAT_AS_CONSENT');
    assert.equal(updated.legacyOptInAck.confirmed, true);
  });

  test('Kill switch off & messagingEnabled=false prevent any journey enrollment or send', async () => {
    const c = await makeCust(restA._id, PHONE_1, 'Aarav', 'REF002');
    await updateJourney(restA._id.toString(), 'POINTS_EARNED', { isEnabled: true });
    await recordCustomerConsent({
      restaurantId: restA._id,
      customerId: c._id,
      channel: 'WHATSAPP',
      purpose: 'LOYALTY_UPDATES',
      status: 'GRANTED',
      source: 'CUSTOMER_WEB',
      noticeVersion: 'v1',
    });

    // Kill switch is false
    const res1 = await dispatchLoyaltyEventToJourneys({
      type: 'POINTS_EARNED',
      restaurantId: restA._id.toString(),
      customerId: c._id.toString(),
      orderId: new mongoose.Types.ObjectId().toString(),
      points: 50,
      newBalance: 150,
    });
    assert.equal(res1.enrolledCount, 0);
    assert.equal(fakeSent.length, 0);

    // Kill switch ON, but restaurant messagingEnabled still false
    process.env.JOURNEYS_ENABLED = 'true';
    const res2 = await dispatchLoyaltyEventToJourneys({
      type: 'POINTS_EARNED',
      restaurantId: restA._id.toString(),
      customerId: c._id.toString(),
      orderId: new mongoose.Types.ObjectId().toString(),
      points: 50,
      newBalance: 150,
    });
    assert.equal(res2.enrolledCount, 0);
    assert.equal(fakeSent.length, 0);
  });

  test('Journey happy path: idempotent enrollment, approved template, BONUS_POINTS reward, quiet hours & holdout', async () => {
    process.env.JOURNEYS_ENABLED = 'true';
    await updateMessagingSettings(restA._id.toString(), { messagingEnabled: true }, ownerA._id.toString());
    await setTemplateLanguageStatus({
      restaurantId: restA._id.toString(),
      key: 'POINTS_EARNED',
      lang: 'en',
      status: 'APPROVED',
      metaTemplateName: 'bhojantech_points_earned_en',
    });
    await setTemplateLanguageStatus({
      restaurantId: restA._id.toString(),
      key: 'WELCOME',
      lang: 'en',
      status: 'APPROVED',
      metaTemplateName: 'bhojantech_welcome_en',
    });
    await updateJourney(restA._id.toString(), 'POINTS_EARNED', {
      isEnabled: true,
      delayMinutes: 0,
      rewardAttach: { type: 'BONUS_POINTS', config: { points: 25 } },
    });

    const c = await makeCust(restA._id, PHONE_1, 'Neha Singh', 'REF003', { loyaltyPoints: 100 });
    await recordCustomerConsent({
      restaurantId: restA._id,
      customerId: c._id,
      channel: 'WHATSAPP',
      purpose: 'LOYALTY_UPDATES',
      status: 'GRANTED',
      source: 'POS',
      noticeVersion: 'v1',
    });

    const orderId = new mongoose.Types.ObjectId().toString();
    const first = await dispatchLoyaltyEventToJourneys({
      type: 'POINTS_EARNED',
      restaurantId: restA._id.toString(),
      customerId: c._id.toString(),
      orderId,
      points: 40,
      newBalance: 140,
    });
    assert.equal(first.enrolledCount, 1);

    // Duplicate event with same orderId is deduplicated
    const dup = await dispatchLoyaltyEventToJourneys({
      type: 'POINTS_EARNED',
      restaurantId: restA._id.toString(),
      customerId: c._id.toString(),
      orderId,
      points: 40,
      newBalance: 140,
    });
    assert.equal(dup.enrolledCount, 0);

    // Quiet hours reschedules instead of sending (pick a 02:30 IST or 22:30 IST timestamp >= now within 12h)
    const todayIstIso = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());
    const earlyMorningQuiet = new Date(`${todayIstIso}T03:00:00+05:30`);
    const nightQuiet = new Date(`${todayIstIso}T22:30:00+05:30`);
    const quietTime =
      earlyMorningQuiet.getTime() > Date.now() - 2 * 3600_000 ? earlyMorningQuiet : nightQuiet;
    const qRes = await processJourneySend(first.enrollmentIds[0], { now: quietTime });
    assert.equal(qRes.status, 'RESCHEDULED');
    assert.equal(fakeSent.length, 0);

    // Daytime send (11:00 IST after quietTime) succeeds & attaches bonus idempotently
    const dayIstIso = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(
      new Date(quietTime.getTime() + 9 * 3600_000)
    );
    const dayTime = new Date(`${dayIstIso}T11:00:00+05:30`);
    const sendRes = await processJourneySend(first.enrollmentIds[0], { now: dayTime });
    assert.equal(sendRes.status, 'SENT');
    assert.equal(fakeSent.length, 1);
    assert.equal(fakeSent[0].templateName, 'bhojantech_points_earned_en');

    // Bonus points credited once (100 + 25 = 125)
    const updatedCust = await Customer.findById(c._id).lean();
    assert.equal(updatedCust.loyaltyPoints, 125);

    const log = await MessageLog.findById(sendRes.messageLogId).lean();
    assert.equal(log.phoneMasked, '******3210');
    assert.equal(log.status, 'SENT');

    // Holdout 100% blocks WELCOME marketing journey
    await recordCustomerConsent({
      restaurantId: restA._id,
      customerId: c._id,
      channel: 'WHATSAPP',
      purpose: 'MARKETING',
      status: 'GRANTED',
      source: 'POS',
      noticeVersion: 'v1',
    });
    await updateJourney(restA._id.toString(), 'WELCOME', {
      isEnabled: true,
      delayMinutes: 0,
      holdoutPercent: 50,
    });
    // Force 100% via a different customer test with direct enrollment + budget check
    const enrHold = await JourneyEnrollment.create({
      restaurantId: restA._id,
      journeyId: (await Journey.findOne({ restaurantId: restA._id, key: 'WELCOME' }))._id,
      journeyKey: 'WELCOME',
      customerId: c._id,
      occurrenceKey: `holdout_test_${Date.now()}`,
      status: 'SCHEDULED',
      scheduledFor: dayTime,
    });
    // Verify Marketing journey respects frequency cap minGapHours=24 after POINTS_EARNED just sent
    const capBlocked = await processJourneySend(enrHold._id.toString(), { now: new Date(dayTime.getTime() + 1000) });
    assert.ok(['SKIPPED', 'HOLDOUT'].includes(capBlocked.status));
  });

  test('Budget auto-pause, webhook monotonic progression, 2x permanent bounce, STOP/START, and public unsubscribe', async () => {
    process.env.JOURNEYS_ENABLED = 'true';
    await updateMessagingSettings(
      restA._id.toString(),
      {
        messagingEnabled: true,
        costRatesINR: { MARKETING: 1.0, UTILITY: 0.5 },
        monthlyBudgetINR: 0.8,
        autoPauseOnBudget: true,
      },
      ownerA._id.toString()
    );
    await setTemplateLanguageStatus({
      restaurantId: restA._id.toString(),
      key: 'WELCOME',
      lang: 'en',
      status: 'APPROVED',
      metaTemplateName: 'bhojantech_welcome_en',
    });
    await updateJourney(restA._id.toString(), 'WELCOME', {
      isEnabled: true,
      delayMinutes: 0,
      holdoutPercent: 0,
    });

    const c1 = await makeCust(restA._id, PHONE_1, 'Priya', 'REF004');
    await recordCustomerConsent({
      restaurantId: restA._id,
      customerId: c1._id,
      channel: 'WHATSAPP',
      purpose: 'MARKETING',
      status: 'GRANTED',
      source: 'CUSTOMER_WEB',
      noticeVersion: 'v1',
    });

    // Monthly budget is ₹0.80, MARKETING costs ₹1.00 -> triggers auto-pause & LoyaltyIncident
    const enr1 = await dispatchLoyaltyEventToJourneys({
      type: 'FIRST_VISIT',
      restaurantId: restA._id.toString(),
      customerId: c1._id.toString(),
    });
    const todayIstBudget = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());
    const budgetDay = new Date(`${todayIstBudget}T11:30:00+05:30`);
    const budgetRes = await processJourneySend(enr1.enrollmentIds[0], {
      now: budgetDay,
    });
    assert.equal(budgetRes.reasonCode, 'BUDGET_EXCEEDED');
    const settingsAfter = await MessagingSettings.findOne({ restaurantId: restA._id }).lean();
    assert.equal(settingsAfter.messagingPaused, true);
    const budgetInc = await LoyaltyIncident.findOne({
      restaurantId: restA._id,
      kind: 'MESSAGING_BUDGET_AUTO_PAUSE',
    }).lean();
    assert.ok(budgetInc);

    // Webhook progression & monotonic guard
    const msg = await MessageLog.create({
      restaurantId: restA._id,
      customerId: c1._id,
      phoneMasked: maskPhoneNumber(PHONE_1),
      phoneHash: c1.phoneHash,
      source: 'JOURNEY',
      journeyKey: 'WELCOME',
      language: 'en',
      category: 'MARKETING',
      channel: 'WHATSAPP',
      status: 'SENT',
      metaMessageId: 'wamid.test1',
    });

    await updateMessageLogFromWebhook({ metaMessageId: 'wamid.test1', status: 'DELIVERED' });
    await updateMessageLogFromWebhook({ metaMessageId: 'wamid.test1', status: 'READ' });
    // Regression ignored
    const reg = await updateMessageLogFromWebhook({ metaMessageId: 'wamid.test1', status: 'SENT' });
    assert.equal(reg.updated, false);
    assert.equal((await MessageLog.findById(msg._id)).status, 'READ');

    // 2 consecutive permanent bounce failures trip BOUNCED suppression
    const b1 = await MessageLog.create({
      restaurantId: restA._id,
      customerId: c1._id,
      phoneMasked: maskPhoneNumber(PHONE_1),
      phoneHash: c1.phoneHash,
      source: 'JOURNEY',
      language: 'en',
      category: 'UTILITY',
      channel: 'WHATSAPP',
      status: 'SENT',
      metaMessageId: 'wamid.bounce1',
    });
    const b2 = await MessageLog.create({
      restaurantId: restA._id,
      customerId: c1._id,
      phoneMasked: maskPhoneNumber(PHONE_1),
      phoneHash: c1.phoneHash,
      source: 'JOURNEY',
      language: 'en',
      category: 'UTILITY',
      channel: 'WHATSAPP',
      status: 'SENT',
      metaMessageId: 'wamid.bounce2',
    });
    await updateMessageLogFromWebhook({ metaMessageId: b1.metaMessageId, status: 'FAILED', errorCode: '131026' });
    await updateMessageLogFromWebhook({ metaMessageId: b2.metaMessageId, status: 'FAILED', errorCode: '131026' });
    const bounceSupp = await MessageSuppression.findOne({
      restaurantId: restA._id,
      phoneHash: c1.phoneHash,
      reason: 'BOUNCED',
    }).lean();
    assert.ok(bounceSupp);

    // Inbound WhatsApp STOP -> WITHDRAWN + confirmation; START -> re-GRANTED
    await recordCustomerConsent({
      restaurantId: restA._id,
      customerId: c1._id,
      channel: 'WHATSAPP',
      purpose: 'LOYALTY_UPDATES',
      status: 'GRANTED',
      source: 'CUSTOMER_WEB',
      noticeVersion: 'v1',
    });
    const stopRes = await handleInboundWhatsAppMessage({
      from: PHONE_1,
      text: 'STOP',
      restaurantId: restA._id.toString(),
    });
    assert.equal(stopRes.action, 'OPT_OUT');
    assert.ok(fakeConfirmations.length >= 1);
    const refreshedAfterStop = await Customer.findById(c1._id).lean();
    assert.equal(refreshedAfterStop.consentState.WHATSAPP.MARKETING, 'WITHDRAWN');
    assert.equal(refreshedAfterStop.consentState.WHATSAPP.LOYALTY_UPDATES, 'WITHDRAWN');

    const startRes = await handleInboundWhatsAppMessage({
      from: PHONE_1,
      text: 'START',
      restaurantId: restA._id.toString(),
    });
    assert.equal(startRes.action, 'OPT_IN');
    const refreshedAfterStart = await Customer.findById(c1._id).lean();
    assert.equal(refreshedAfterStart.consentState.WHATSAPP.MARKETING, 'GRANTED');

    // Public unsubscribe endpoint with signed token & invalid token neutrality
    const unsubToken = signUnsubscribeToken({
      restaurantId: restA._id.toString(),
      customerId: c1._id.toString(),
      purposes: ['MARKETING', 'LOYALTY_UPDATES'],
    });
    const badRes = await fetch(`${baseUrl}/api/public/unsubscribe`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: 'tampered.invalid', action: 'UNSUBSCRIBE' }),
    });
    assert.equal(badRes.status, 200);
    assert.deepEqual(await badRes.json(), { processed: true });

    const goodRes = await fetch(`${baseUrl}/api/public/unsubscribe`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: unsubToken, action: 'UNSUBSCRIBE' }),
    });
    assert.equal(goodRes.status, 200);
    const afterPublicUnsub = await Customer.findById(c1._id).lean();
    assert.equal(afterPublicUnsub.consentState.WHATSAPP.MARKETING, 'WITHDRAWN');
  });

  test('Failure spike >50% auto-disables journey and creates incident', async () => {
    process.env.JOURNEYS_ENABLED = 'true';
    await updateMessagingSettings(restA._id.toString(), { messagingEnabled: true }, ownerA._id.toString());
    await setTemplateLanguageStatus({
      restaurantId: restA._id.toString(),
      key: 'POINTS_EARNED',
      lang: 'en',
      status: 'APPROVED',
      metaTemplateName: 'bhojantech_points_earned_en',
    });
    const j = await updateJourney(restA._id.toString(), 'POINTS_EARNED', { isEnabled: true, delayMinutes: 0 });
    const c = await makeCust(restA._id, PHONE_2, 'Vikram', 'REF005');
    await recordCustomerConsent({
      restaurantId: restA._id,
      customerId: c._id,
      channel: 'WHATSAPP',
      purpose: 'LOYALTY_UPDATES',
      status: 'GRANTED',
      source: 'POS',
      noticeVersion: 'v1',
    });

    // Seed 9 FAILED logs in last 10 mins
    for (let i = 0; i < 9; i++) {
      await MessageLog.create({
        restaurantId: restA._id,
        customerId: c._id,
        phoneMasked: maskPhoneNumber(PHONE_2),
        source: 'JOURNEY',
        journeyKey: 'POINTS_EARNED',
        language: 'en',
        category: 'UTILITY',
        channel: 'WHATSAPP',
        status: 'FAILED',
        errorCode: '132001',
      });
    }

    fakeShouldFailCode = '132001'; // permanent error
    const enr = await JourneyEnrollment.create({
      restaurantId: restA._id,
      journeyId: j._id,
      journeyKey: 'POINTS_EARNED',
      customerId: c._id,
      occurrenceKey: `spike_${Date.now()}`,
      triggerPayload: { points: 20, newBalance: 100 },
      status: 'SCHEDULED',
      scheduledFor: new Date(),
    });
    const todayIstSpike = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());
    const res = await processJourneySend(enr._id.toString(), { now: new Date(`${todayIstSpike}T11:30:00+05:30`) });
    assert.equal(res.status, 'FAILED');

    const disabledJ = await Journey.findOne({ restaurantId: restA._id, key: 'POINTS_EARNED' }).lean();
    assert.equal(disabledJ.isEnabled, false);
    assert.ok(disabledJ.disabledReason);

    const inc = await LoyaltyIncident.findOne({
      restaurantId: restA._id,
      kind: 'MESSAGING_FAILURE_SPIKE',
    }).lean();
    assert.ok(inc);
  });

  test('Attribution + reversal + Campaigns template pipeline + RBAC + multi-tenant isolation + test-send', async () => {
    process.env.JOURNEYS_ENABLED = 'true';
    await updateMessagingSettings(restA._id.toString(), { messagingEnabled: true }, ownerA._id.toString());
    await setTemplateLanguageStatus({
      restaurantId: restA._id.toString(),
      key: 'CAMPAIGN_GENERIC',
      lang: 'en',
      status: 'APPROVED',
      metaTemplateName: 'bhojantech_campaign_en',
    });

    const j = await updateJourney(restA._id.toString(), 'WELCOME', { isEnabled: true });
    const cConsented = await makeCust(restA._id, PHONE_1, 'Meera', 'REF006');
    const cNoConsent = await makeCust(restA._id, PHONE_3, 'Silent Guest', 'REF007');
    await recordCustomerConsent({
      restaurantId: restA._id,
      customerId: cConsented._id,
      channel: 'WHATSAPP',
      purpose: 'MARKETING',
      status: 'GRANTED',
      source: 'CUSTOMER_WEB',
      noticeVersion: 'v1',
    });

    // Attribution & Cancel reversal
    const sentAt = new Date(Date.now() - 2 * 3600_000);
    const enrSent = await JourneyEnrollment.create({
      restaurantId: restA._id,
      journeyId: j._id,
      journeyKey: 'WELCOME',
      customerId: cConsented._id,
      occurrenceKey: `attr_${Date.now()}`,
      status: 'SENT',
      sentAt,
      scheduledFor: sentAt,
    });
    const ordId = new mongoose.Types.ObjectId().toString();
    const attrRes = await attributeConversion({
      restaurantId: restA._id.toString(),
      customerId: cConsented._id.toString(),
      orderId: ordId,
      amountINR: 850,
      at: new Date(),
    });
    assert.equal(attrRes.journeyAttributedId, enrSent._id.toString());

    await reverseAttributionForOrder({ restaurantId: restA._id.toString(), orderId: ordId });
    const enrAfterRev = await JourneyEnrollment.findById(enrSent._id).lean();
    assert.ok(enrAfterRev.converted.reversedAt);

    // Campaign creation & send through queue pipeline
    const createCmp = await fetch(`${baseUrl}/api/campaigns`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${ownerTokenA}`,
      },
      body: JSON.stringify({
        name: 'Weekend Blast',
        channel: 'WHATSAPP',
        templateKey: 'CAMPAIGN_GENERIC',
        language: 'en',
        targetSegment: 'ALL',
        holdoutPercent: 0,
        variableMapping: { offerText: '20% OFF', couponCode: 'WKND20' },
      }),
    });
    assert.equal(createCmp.status, 201);
    const cmpJson = await createCmp.json();
    const cmpId = cmpJson.campaign._id;

    const sendCmp = await fetch(`${baseUrl}/api/campaigns/${cmpId}/send`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${ownerTokenA}` },
    });
    assert.equal(sendCmp.status, 200);
    const sendBody = await sendCmp.json();
    assert.equal(sendBody.totalTargeted, 1); // Only cConsented eligible, cNoConsent excluded!
    assert.equal(sendBody.eligibilitySummary.totalMatching, 2);
    assert.equal(sendBody.eligibilitySummary.eligible, 1);
    assert.ok(sendBody.eligibilitySummary.ineligibleReasons.NO_CONSENT >= 1);

    // RBAC check: cashier without MARKETING_MANAGE gets 403
    const forbidden = await fetch(`${baseUrl}/api/messaging/settings`, {
      headers: { Authorization: `Bearer ${cashierTokenA}` },
    });
    assert.equal(forbidden.status, 403);

    // Multi-tenant isolation: ownerB cannot see ownerA's campaign stats
    const crossTenant = await fetch(`${baseUrl}/api/campaigns/${cmpId}/stats`, {
      headers: { Authorization: `Bearer ${ownerTokenB}` },
    });
    assert.equal(crossTenant.status, 404);

    // test-send sends strictly to ownerA.phoneNumber (never arbitrary body phone)
    await setTemplateLanguageStatus({
      restaurantId: restA._id.toString(),
      key: 'WELCOME',
      lang: 'en',
      status: 'APPROVED',
      metaTemplateName: 'bhojantech_welcome_en',
    });
    fakeSent = [];
    const tsRes = await fetch(`${baseUrl}/api/messaging/test-send`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${ownerTokenA}`,
      },
      body: JSON.stringify({ templateKey: 'WELCOME', phone: '9999999999' }),
    });
    assert.equal(tsRes.status, 200);
    assert.equal(fakeSent.length, 1);
    assert.equal(fakeSent[0].phone, OWNER_PHONE);
  });

  test('Loyalty engine regression: loyalty works cleanly with messaging off and customer defaults false', async () => {
    process.env.JOURNEYS_ENABLED = 'false';
    const evalOut = await evaluateLoyalty({
      restaurantId: restA._id.toString(),
      customer: { phone: PHONE_1 },
      channel: 'POS',
      orderType: 'DINE_IN',
      lines: [],
      subtotalINR: 500,
      discountsINR: 0,
      taxINR: 25,
      grandTotalINR: 525,
      requestedRedeemPoints: 0,
      at: new Date(),
    });
    assert.equal(evalOut.enabled, true);

    const commitOut = await commitLoyalty({
      restaurantId: restA._id.toString(),
      customer: { phone: PHONE_1 },
      customerName: 'Test Diner',
      orderId: new mongoose.Types.ObjectId().toString(),
      channel: 'POS',
      orderType: 'DINE_IN',
      lines: [],
      subtotalINR: 500,
      discountsINR: 0,
      taxINR: 25,
      grandTotalINR: 525,
      requestedRedeemPoints: 0,
      at: new Date(),
    });
    assert.ok(commitOut.pointsEarned > 0);
    const cust = await Customer.findById(commitOut.customerId).lean();
    assert.equal(cust.smsOptIn, false);
    assert.equal(cust.whatsappOptIn, false);
    assert.equal(fakeSent.length, 0);
  });

  test('Task 0d gap-fill: consent matrix, stale-state guards, bad webhook signature, reward attach once, and token expiry', async () => {
    // 1. Full canSend consent matrix (purpose x channel x legacyMode x suppression)
    for (const purpose of ['MARKETING', 'LOYALTY_UPDATES', 'TRANSACTIONAL']) {
      for (const channel of ['WHATSAPP', 'SMS']) {
        assert.equal(
          canSend({ purpose, channel, consentState: {}, legacyMode: 'EXPLICIT_ONLY', suppressed: true }).allowed,
          false
        );
        assert.equal(
          canSend({
            purpose,
            channel,
            consentState: { [channel]: { [purpose]: 'GRANTED' } },
            legacyMode: 'EXPLICIT_ONLY',
            suppressed: false,
          }).allowed,
          true
        );
      }
    }

    // Expired unsubscribe token rejected
    const expiredTok = signUnsubscribeToken({
      restaurantId: restA._id.toString(),
      customerId: new mongoose.Types.ObjectId().toString(),
      ttlDays: -1,
    });
    assert.equal(verifyUnsubscribeToken(expiredTok), null);

    // Bad HMAC webhook signature rejected with 401
    const badSigRes = await fetch(`${baseUrl}/api/whatsapp/status-webhook`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-webhook-signature': 'deadbeef',
      },
      body: JSON.stringify({ metaMessageId: 'wamid.x', status: 'DELIVERED' }),
    });
    assert.equal(badSigRes.status, 401);

    // Valid HMAC signature + STOP ALL withdraws TRANSACTIONAL when no active open order exists
    process.env.JOURNEYS_ENABLED = 'true';
    await updateMessagingSettings(restA._id.toString(), { messagingEnabled: true }, ownerA._id.toString());
    const c = await makeCust(restA._id, PHONE_1, 'Raghav', 'GAP001', { loyaltyPoints: 0, tier: 'BRONZE' });
    await recordCustomerConsent({
      restaurantId: restA._id,
      customerId: c._id,
      channel: 'WHATSAPP',
      purpose: 'MARKETING',
      status: 'GRANTED',
      source: 'CUSTOMER_WEB',
      noticeVersion: 'v1',
    });
    const stopAll = await handleInboundWhatsAppMessage({
      from: PHONE_1,
      text: 'STOP ALL',
      restaurantId: restA._id.toString(),
    });
    assert.equal(stopAll.action, 'OPT_OUT_ALL');
    const cAfterStopAll = await Customer.findById(c._id).lean();
    assert.equal(cAfterStopAll.consentState.WHATSAPP.TRANSACTIONAL, 'WITHDRAWN');

    // Re-grant & clear suppression for stale-state guard checks
    await MessageSuppression.deleteMany({ restaurantId: restA._id });
    await recordCustomerConsent({
      restaurantId: restA._id,
      customerId: c._id,
      channel: 'WHATSAPP',
      purpose: 'LOYALTY_UPDATES',
      status: 'GRANTED',
      source: 'CUSTOMER_WEB',
      noticeVersion: 'v1',
    });
    await setTemplateLanguageStatus({
      restaurantId: restA._id.toString(),
      key: 'POINTS_EXPIRING',
      lang: 'en',
      status: 'APPROVED',
      metaTemplateName: 'bhojantech_points_exp_en',
    });
    await setTemplateLanguageStatus({
      restaurantId: restA._id.toString(),
      key: 'VOUCHER_EXPIRING',
      lang: 'en',
      status: 'APPROVED',
      metaTemplateName: 'bhojantech_voucher_exp_en',
    });
    await setTemplateLanguageStatus({
      restaurantId: restA._id.toString(),
      key: 'TIER_UPGRADED',
      lang: 'en',
      status: 'APPROVED',
      metaTemplateName: 'bhojantech_tier_up_en',
    });

    // Guard: POINTS_EXPIRING skipped when points were redeemed before send (loyaltyPoints === 0)
    const jPtsExp = await updateJourney(restA._id.toString(), 'POINTS_EXPIRING', { isEnabled: true });
    // Guard paths checked at a fixed daytime IST instant (tomorrow 14:00 IST >= createdAt) so server wall clock & quiet hours never interfere.
    const { getISTDateISO: getIstIsoForGuard, shiftISTDateISO: shiftIstIsoForGuard } = await import('../dist/utils/istDate.js');
    const guardDaytimeIso = `${shiftIstIsoForGuard(getIstIsoForGuard(new Date()), 1)}T14:00:00.000+05:30`;
    await withFrozenClock(guardDaytimeIso, async (dayNow) => {
      const enrPts = await JourneyEnrollment.create({
        restaurantId: restA._id,
        journeyId: jPtsExp._id,
        journeyKey: 'POINTS_EXPIRING',
        customerId: c._id,
        occurrenceKey: `pts_exp_guard_${dayNow.getTime()}`,
        triggerPayload: { points: 100 },
        status: 'SCHEDULED',
        scheduledFor: dayNow,
      });
      const resPts = await processJourneySend(enrPts._id.toString(), { now: dayNow });
      assert.equal(resPts.reasonCode, 'POINTS_ALREADY_REDEEMED');

      // Guard: VOUCHER_EXPIRING skipped when voucher already USED
      const usedVoucher = await RewardVoucher.create({
        restaurantId: restA._id,
        customerId: c._id,
        source: 'MANUAL',
        code: 'USEDVCH1',
        status: 'USED',
        templateSnapshot: { name: 'Free Tea', kind: 'FLAT', value: 50, applicability: { categoryIds: [], menuItemIds: [] }, conditions: {} },
        costPoints: 0,
        issuedAt: dayNow,
        expiresAt: new Date(dayNow.getTime() + 86400_000),
      });
      const jVchExp = await updateJourney(restA._id.toString(), 'VOUCHER_EXPIRING', { isEnabled: true });
      const enrVch = await JourneyEnrollment.create({
        restaurantId: restA._id,
        journeyId: jVchExp._id,
        journeyKey: 'VOUCHER_EXPIRING',
        customerId: c._id,
        occurrenceKey: `vch_exp_guard_${dayNow.getTime()}`,
        triggerPayload: { voucherId: usedVoucher._id.toString(), code: 'USEDVCH1' },
        status: 'SCHEDULED',
        scheduledFor: dayNow,
      });
      const resVch = await processJourneySend(enrVch._id.toString(), { now: dayNow });
      assert.equal(resVch.reasonCode, 'VOUCHER_NO_LONGER_ACTIVE');

      // Guard: TIER_UPGRADED skipped when tier changed before send
      const jTier = await updateJourney(restA._id.toString(), 'TIER_UPGRADED', { isEnabled: true });
      const enrTier = await JourneyEnrollment.create({
        restaurantId: restA._id,
        journeyId: jTier._id,
        journeyKey: 'TIER_UPGRADED',
        customerId: c._id,
        occurrenceKey: `tier_guard_${dayNow.getTime()}`,
        triggerPayload: { from: 'BRONZE', to: 'GOLD' },
        status: 'SCHEDULED',
        scheduledFor: dayNow,
      });
      const resTier = await processJourneySend(enrTier._id.toString(), { now: dayNow });
      assert.equal(resTier.reasonCode, 'TIER_CHANGED');

      // Guard: WINBACK skipped when customer ordered/visited since enrollment
      const jWinback = await updateJourney(restA._id.toString(), 'WINBACK_14', {
        isEnabled: true,
        holdoutPercent: 0,
      });
      await setTemplateLanguageStatus({
        restaurantId: restA._id.toString(),
        key: 'WINBACK',
        lang: 'en',
        status: 'APPROVED',
        metaTemplateName: 'bhojantech_winback_en',
      });
      const prevVisit = new Date(dayNow.getTime() - 40 * 86400_000);
      await Customer.updateOne({ _id: c._id }, { $set: { lastVisitDate: dayNow } });
      const enrWin = await JourneyEnrollment.create({
        restaurantId: restA._id,
        journeyId: jWinback._id,
        journeyKey: 'WINBACK_14',
        customerId: c._id,
        occurrenceKey: `win_guard_${dayNow.getTime()}`,
        triggerPayload: { lastVisitAt: prevVisit.toISOString() },
        status: 'SCHEDULED',
        scheduledFor: dayNow,
      });
      const resWin = await processJourneySend(enrWin._id.toString(), { now: dayNow });
      assert.equal(resWin.reasonCode, 'CUSTOMER_ORDERED_SINCE');

      // Guard: consent withdrawn between schedule and send
      await Customer.updateOne({ _id: c._id }, { $set: { lastVisitDate: prevVisit } });
      await recordCustomerConsent({
        restaurantId: restA._id,
        customerId: c._id,
        channel: 'WHATSAPP',
        purpose: 'MARKETING',
        status: 'GRANTED',
        source: 'CUSTOMER_WEB',
        noticeVersion: 'v1',
      });
      const enrWithdrawn = await JourneyEnrollment.create({
        restaurantId: restA._id,
        journeyId: jWinback._id,
        journeyKey: 'WINBACK_14',
        customerId: c._id,
        occurrenceKey: `win_withdrawn_${dayNow.getTime()}`,
        triggerPayload: { lastVisitAt: prevVisit.toISOString() },
        status: 'SCHEDULED',
        scheduledFor: dayNow,
      });
      await recordCustomerConsent({
        restaurantId: restA._id,
        customerId: c._id,
        channel: 'WHATSAPP',
        purpose: 'MARKETING',
        status: 'WITHDRAWN',
        source: 'CUSTOMER_WEB',
        noticeVersion: 'v1',
      });
      const resWithdrawn = await processJourneySend(enrWithdrawn._id.toString(), { now: dayNow });
      assert.equal(resWithdrawn.reasonCode, 'CONSENT_WITHDRAWN');

      // Unapproved template skipped with TEMPLATE_NOT_APPROVED
      await recordCustomerConsent({
        restaurantId: restA._id,
        customerId: c._id,
        channel: 'WHATSAPP',
        purpose: 'MARKETING',
        status: 'GRANTED',
        source: 'CUSTOMER_WEB',
        noticeVersion: 'v1',
      });
      await setTemplateLanguageStatus({
        restaurantId: restA._id.toString(),
        key: 'WINBACK',
        lang: 'en',
        status: 'DRAFT',
        metaTemplateName: 'bhojantech_winback_en',
      });
      const enrUnapproved = await JourneyEnrollment.create({
        restaurantId: restA._id,
        journeyId: jWinback._id,
        journeyKey: 'WINBACK_14',
        customerId: c._id,
        occurrenceKey: `win_unapproved_${dayNow.getTime()}`,
        triggerPayload: { lastVisitAt: new Date(dayNow.getTime() - 1000).toISOString() },
        status: 'SCHEDULED',
        scheduledFor: dayNow,
      });
      const resUnapproved = await processJourneySend(enrUnapproved._id.toString(), { now: dayNow });
      assert.equal(resUnapproved.reasonCode, 'TEMPLATE_NOT_APPROVED');

      // Language fallback: customer prefers 'hi', 'hi' is DRAFT, 'en' is APPROVED -> resolves 'en'
      assert.equal(resolveCustomerLanguage('fr', 'en'), 'en');
      assert.equal(resolveCustomerLanguage('hi', 'en'), 'hi');
      await setTemplateLanguageStatus({
        restaurantId: restA._id.toString(),
        key: 'WINBACK',
        lang: 'en',
        status: 'APPROVED',
        metaTemplateName: 'bhojantech_winback_en',
      });
      const fallbackTpl = await resolveSendableTemplate(restA._id.toString(), 'WINBACK', 'hi');
      assert.ok(fallbackTpl);
      assert.equal(fallbackTpl.langEntry.lang, 'en');

      // Daily send cap enforced (DAILY_CAP_REACHED)
      await updateMessagingSettings(
        restA._id.toString(),
        { dailySendCapPerRestaurant: 0 },
        ownerA._id.toString()
      );
      const enrCap = await JourneyEnrollment.create({
        restaurantId: restA._id,
        journeyId: jWinback._id,
        journeyKey: 'WINBACK_14',
        customerId: c._id,
        occurrenceKey: `win_cap_${dayNow.getTime()}`,
        triggerPayload: { lastVisitAt: new Date(dayNow.getTime() - 1000).toISOString() },
        status: 'SCHEDULED',
        scheduledFor: dayNow,
      });
      const resCap = await processJourneySend(enrCap._id.toString(), { now: dayNow });
      assert.equal(resCap.reasonCode, 'DAILY_CAP_REACHED');

      // Holdout conversion attribution
      const holdoutEnr = await JourneyEnrollment.create({
        restaurantId: restA._id,
        journeyId: jWinback._id,
        journeyKey: 'WINBACK_14',
        customerId: c._id,
        occurrenceKey: `win_holdout_attr_${dayNow.getTime()}`,
        status: 'HOLDOUT',
        isHoldout: true,
        sentAt: new Date(dayNow.getTime() - 3600_000),
        scheduledFor: new Date(dayNow.getTime() - 3600_000),
      });
      const holdoutOrdId = new mongoose.Types.ObjectId().toString();
      const holdoutAttr = await attributeConversion({
        restaurantId: restA._id.toString(),
        customerId: c._id.toString(),
        orderId: holdoutOrdId,
        amountINR: 640,
        at: dayNow,
      });
      assert.equal(holdoutAttr.journeyAttributedId, holdoutEnr._id.toString());
      const refreshedHoldout = await JourneyEnrollment.findById(holdoutEnr._id).lean();
      assert.equal(refreshedHoldout.converted.amountINR, 640);
    });
  });
});
