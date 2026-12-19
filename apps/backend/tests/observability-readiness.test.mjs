import assert from 'node:assert/strict';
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
process.env.RAZORPAY_WEBHOOK_SECRET = 'rzp_obs_test_secret';
process.env.WHATSAPP_WEBHOOK_SECRET = 'wa_obs_test_secret';

const { UserRole, DEFAULT_ROLE_PERMISSIONS } = await import('@restaurant/types');
const { redis } = await import('../dist/config/redis.js');
const { generateTokens } = await import('../dist/utils/jwt.js');
const { AppError } = await import('../dist/utils/AppError.js');
const { captureMoneyError, isExpectedBusinessError } = await import('../dist/config/sentry.js');
const { getMetricsHandler, markCronSuccess, markWorkerHeartbeat } = await import('../dist/utils/metrics.js');
const { diagnoseInvariants, formatInvariantsCsv } = await import(
  '../dist/services/loyaltyEngine/invariants.js'
);
const { createLotAndCredit } = await import('../dist/services/loyaltyEngine/lots.js');
const { stopLoyaltyEventWorker } = await import('../dist/services/loyaltyEngine/events.js');
const { stopAwardsWorker } = await import('../dist/services/rewardEngine/awardsQueue.js');
const { stopMessagingWorkers } = await import('../dist/services/messaging/queue.js');

const { Restaurant } = await import('../dist/models/Restaurant.js');
const { Branch } = await import('../dist/models/Branch.js');
const { User } = await import('../dist/models/User.js');
const { Customer } = await import('../dist/models/Customer.js');
const { Wallet } = await import('../dist/models/Wallet.js');
const { LoyaltySettings } = await import('../dist/models/LoyaltySettings.js');
const { LoyaltyIncident } = await import('../dist/models/LoyaltyIncident.js');
const { LoyaltyHold } = await import('../dist/models/LoyaltyHold.js');
const { Coupon } = await import('../dist/models/Coupon.js');
const { CouponRedemption } = await import('../dist/models/CouponRedemption.js');
const { RewardVoucher } = await import('../dist/models/RewardVoucher.js');
const { Invoice } = await import('../dist/models/Invoice.js');
const { Journey } = await import('../dist/models/Journey.js');
const { MessageTemplate } = await import('../dist/models/MessageTemplate.js');
const { errorHandler } = await import('../dist/middleware/error.middleware.js');

function unwrapRouter(mod) {
  if (typeof mod === 'function') return mod;
  if (typeof mod?.default === 'function') return mod.default;
  if (typeof mod?.default?.default === 'function') return mod.default.default;
  throw new Error('Could not unwrap router');
}

const healthRoutes = unwrapRouter(await import('../dist/routes/health.routes.js'));
const opsRoutes = unwrapRouter(await import('../dist/routes/ops.routes.js'));
const loyaltyRoutes = unwrapRouter(await import('../dist/routes/loyalty.routes.js'));

let replSet;
let server;
let baseUrl;
const T0 = new Date('2026-06-15T10:00:00.000Z');

async function seedFixture() {
  const ownerId = new mongoose.Types.ObjectId();
  const restaurant = await Restaurant.create({
    name: 'Obs Restaurant',
    address: '10 Obs Rd',
    phone: '9800005500',
    ownerId,
    isActive: true,
    plan: 'PRO',
  });
  const branch = await Branch.create({
    restaurantId: restaurant._id,
    name: 'Main',
    address: '10 Obs Rd',
    city: 'Mumbai',
    pincode: '400001',
    phone: '9800005501',
    invoicePrefix: 'OBS',
    isActive: true,
  });
  const owner = await User.create({
    _id: ownerId,
    restaurantId: restaurant._id,
    branchId: branch._id,
    firebaseUid: `uid-obs-owner-${Date.now()}-${Math.random()}`,
    name: 'Obs Owner',
    email: `obs-owner-${Date.now()}@test.com`,
    role: UserRole.OWNER,
    permissions: DEFAULT_ROLE_PERMISSIONS[UserRole.OWNER],
    isActive: true,
  });
  const waiter = await User.create({
    restaurantId: restaurant._id,
    branchId: branch._id,
    firebaseUid: `uid-obs-waiter-${Date.now()}-${Math.random()}`,
    name: 'Obs Waiter',
    email: `obs-waiter-${Date.now()}@test.com`,
    role: UserRole.WAITER,
    permissions: DEFAULT_ROLE_PERMISSIONS[UserRole.WAITER],
    isActive: true,
  });
  const customer = await Customer.create({
    restaurantId: restaurant._id,
    name: 'Obs Guest',
    phone: '9876543299',
    referralCode: `OBS${Date.now().toString(36).toUpperCase().slice(-5)}`,
    firstVisitDate: T0,
    lastVisitDate: T0,
  });
  await LoyaltySettings.create({ restaurantId: restaurant._id, isEnabled: true });

  return {
    restaurantId: restaurant._id.toString(),
    customerId: customer._id.toString(),
    ownerToken: generateTokens({
      userId: owner._id.toString(),
      restaurantId: restaurant._id.toString(),
      branchId: branch._id.toString(),
      role: UserRole.OWNER,
      permissions: DEFAULT_ROLE_PERMISSIONS[UserRole.OWNER],
    }).accessToken,
    waiterToken: generateTokens({
      userId: waiter._id.toString(),
      restaurantId: restaurant._id.toString(),
      branchId: branch._id.toString(),
      role: UserRole.WAITER,
      permissions: DEFAULT_ROLE_PERMISSIONS[UserRole.WAITER],
    }).accessToken,
  };
}

before(async () => {
  replSet = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
  await mongoose.connect(replSet.getUri());

  const app = express();
  app.use(express.json());
  app.get('/metrics', getMetricsHandler);
  app.use('/health', healthRoutes);
  app.use('/api/ops', opsRoutes);
  app.use('/api/loyalty', loyaltyRoutes);
  app.use(errorHandler);

  await new Promise((resolve) => {
    server = app.listen(0, () => {
      baseUrl = `http://127.0.0.1:${server.address().port}`;
      resolve();
    });
  });
});

after(async () => {
  delete process.env.METRICS_TOKEN;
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
  delete process.env.METRICS_TOKEN;
  const cols = await mongoose.connection.db.listCollections().toArray();
  for (const c of cols) {
    await mongoose.connection.db.collection(c.name).deleteMany({});
  }
});

test('Metrics & Deep Health: disabled without METRICS_TOKEN, 401 on wrong token, exposes counters/gauges/heartbeats with zero PII', async () => {
  const f = await seedFixture();
  await createLotAndCredit({
    restaurantId: f.restaurantId,
    customerId: f.customerId,
    points: 50,
    txType: 'EARNED',
    lotSource: 'EARN',
    description: 'Obs credit',
    expiresAt: new Date(T0.getTime() + 86_400_000),
    idempotencyKey: 'obs-pts-1',
    now: T0,
  });
  await markCronSuccess('wallet_nightly_reconciliation', T0.getTime());
  await markWorkerHeartbeat('loyalty-events', T0.getTime());

  // 1) Disabled when METRICS_TOKEN unset
  const noTokM = await fetch(`${baseUrl}/metrics`);
  assert.equal(noTokM.status, 404);
  const noTokH = await fetch(`${baseUrl}/health/deep`);
  assert.equal(noTokH.status, 404);

  process.env.METRICS_TOKEN = 'obs-super-secret-token-123';

  // 2) Wrong bearer token rejected
  const badM = await fetch(`${baseUrl}/metrics`, { headers: { Authorization: 'Bearer wrong' } });
  assert.equal(badM.status, 401);
  const badH = await fetch(`${baseUrl}/health/deep`, { headers: { Authorization: 'Bearer wrong' } });
  assert.equal(badH.status, 401);

  // 3) Valid bearer token returns Prometheus metrics + zero PII
  const okM = await fetch(`${baseUrl}/metrics`, {
    headers: { Authorization: 'Bearer obs-super-secret-token-123' },
  });
  assert.equal(okM.status, 200);
  const body = await okM.text();
  assert.ok(body.includes('loyalty_earn_total'));
  assert.ok(body.includes('bullmq_queue_depth'));
  assert.ok(body.includes('bullmq_oldest_job_age_seconds'));
  assert.ok(body.includes('cron_last_success_timestamp_seconds'));
  assert.ok(body.includes('backlog_holds_and_reservations'));
  assert.ok(body.includes('reconciliation_mismatches_open'));
  assert.ok(body.includes('mongodb_transactions_supported'));
  assert.ok(!body.includes('9876543299'));
  assert.ok(!body.includes('Obs Guest'));

  // 4) Deep health returns Mongo, Redis, workers, crons, loomiflow & boolean envPresence ONLY
  const okH = await fetch(`${baseUrl}/health/deep`, {
    headers: { Authorization: 'Bearer obs-super-secret-token-123' },
  });
  assert.equal(okH.status, 200);
  const deep = await okH.json();
  assert.equal(deep.mongo.ok, true);
  assert.equal(typeof deep.mongo.transactionsSupported, 'boolean');
  assert.equal(deep.redis.ok, true);
  assert.ok('loyalty-events' in deep.workers);
  assert.ok('wallet_nightly_reconciliation' in deep.crons);
  assert.equal(typeof deep.loomiflow.isOpen, 'boolean');
  assert.equal(deep.envPresence.METRICS_TOKEN, true);
  assert.equal(deep.envPresence.RAZORPAY_WEBHOOK_SECRET, true);
  assert.ok(!JSON.stringify(deep).includes('obs-super-secret-token-123'));
  assert.ok(!JSON.stringify(deep).includes('rzp_obs_test_secret'));
});

test('Sentry filtering: expected business errors are ignored while 5xx internal errors are tagged and fingerprinted', () => {
  assert.equal(isExpectedBusinessError(new AppError('Insufficient points', 400, 'INSUFFICIENT_POINTS')), true);
  assert.equal(isExpectedBusinessError(new AppError('OTP required', 403, 'POINTS_REDEEM_OTP_REQUIRED')), true);
  assert.equal(isExpectedBusinessError(new AppError('Conflict', 409, 'ANONYMIZE_BLOCKED')), true);
  assert.equal(
    captureMoneyError(new AppError('Limit reached', 400, 'CUSTOMER_LIMIT_REACHED'), {
      module: 'coupons',
      restaurantId: 'r1',
    }),
    false
  );
  assert.equal(
    captureMoneyError(new AppError('DB timeout', 503, 'MONGO_TIMEOUT'), {
      module: 'wallet',
      restaurantId: 'r1',
    }),
    true
  );
});

test('Ops Readiness: GET /api/ops/readiness gates by SETTINGS_MANAGE and evaluates all 15 checks cleanly', async () => {
  const f = await seedFixture();
  const tpl = await MessageTemplate.create({
    restaurantId: f.restaurantId,
    key: 'wb_bad',
    name: 'Winback',
    category: 'MARKETING',
    channel: 'WHATSAPP',
    language: 'EN',
    body: 'Hi {{1}}',
    variables: ['name'],
    status: 'DRAFT',
  });
  assert.ok(tpl);
  await Journey.create({
    restaurantId: f.restaurantId,
    key: 'wb_1',
    name: 'Winback 30d',
    category: 'MARKETING',
    trigger: { kind: 'SCHEDULE', lapsedDays: 30 },
    templateKey: 'wb_bad',
    isEnabled: true,
  });
  await LoyaltyIncident.create({
    restaurantId: f.restaurantId,
    kind: 'WALLET_RECONCILIATION',
    shortfallPoints: 0,
    shortfallINR: 25,
    status: 'OPEN',
  });

  const denied = await fetch(`${baseUrl}/api/ops/readiness`, {
    headers: { Authorization: `Bearer ${f.waiterToken}` },
  });
  assert.equal(denied.status, 403);

  const ok = await fetch(`${baseUrl}/api/ops/readiness`, {
    headers: { Authorization: `Bearer ${f.ownerToken}` },
  });
  assert.equal(ok.status, 200);
  const report = await ok.json();
  assert.equal(report.restaurantId, f.restaurantId);
  assert.equal(report.checks.length, 15);
  assert.equal(report.openIncidentsByKind.WALLET_RECONCILIATION, 1);

  const tplCheck = report.checks.find((c) => c.key === 'journey_templates');
  assert.equal(tplCheck.status, 'fail');
  const reconCheck = report.checks.find((c) => c.key === 'reconciliation_status');
  assert.equal(reconCheck.status, 'fail');

  // With RAZORPAY_KEY_ID unset and no active LoomiFlow integration, missing webhook secrets warns rather than failing,
  // unless an active journey/LoomiFlow or RAZORPAY_KEY_ID requires its secret.
  const prevRzpSec = process.env.RAZORPAY_WEBHOOK_SECRET;
  const prevWaSec = process.env.WHATSAPP_WEBHOOK_SECRET;
  try {
    delete process.env.RAZORPAY_WEBHOOK_SECRET;
    delete process.env.WHATSAPP_WEBHOOK_SECRET;

    const okFailWh = await fetch(`${baseUrl}/api/ops/readiness`, {
      headers: { Authorization: `Bearer ${f.ownerToken}` },
    });
    const rFailWh = await okFailWh.json();
    assert.equal(rFailWh.checks.find((c) => c.key === 'webhook_secrets').status, 'fail');

    await Journey.updateOne({ _id: { $exists: true } }, { $set: { isEnabled: false } });
    const ok2 = await fetch(`${baseUrl}/api/ops/readiness`, {
      headers: { Authorization: `Bearer ${f.ownerToken}` },
    });
    const report2 = await ok2.json();
    assert.equal(report2.checks.find((c) => c.key === 'webhook_secrets').status, 'warn');
  } finally {
    process.env.RAZORPAY_WEBHOOK_SECRET = prevRzpSec;
    process.env.WHATSAPP_WEBHOOK_SECRET = prevWaSec;
  }
});

test('Invariant Diagnostics: detects injected ledger/lot/coupon/invoice discrepancies, exports CSV, and requires OWNER role', async () => {
  const f = await seedFixture();

  // Waiter receives 403 on GET /api/loyalty/diagnostics
  const denied = await fetch(`${baseUrl}/api/loyalty/diagnostics`, {
    headers: { Authorization: `Bearer ${f.waiterToken}` },
  });
  assert.equal(denied.status, 403);

  // Clean state -> ok: true
  const cleanRes = await fetch(`${baseUrl}/api/loyalty/diagnostics`, {
    headers: { Authorization: `Bearer ${f.ownerToken}` },
  });
  assert.equal(cleanRes.status, 200);
  const cleanJson = await cleanRes.json();
  assert.equal(cleanJson.ok, true);
  assert.equal(cleanJson.mismatches.length, 0);

  // Inject drift: Customer loyaltyPoints = 999 with 0 lots/ledger + negative/over-discounted Invoice + Coupon usage drift
  await Customer.updateOne({ _id: f.customerId }, { $set: { loyaltyPoints: 999, heldPoints: 50 } });
  await Coupon.create({
    restaurantId: f.restaurantId,
    name: 'Drifted',
    code: 'DRIFT1',
    codeMode: 'SHARED',
    type: 'FLAT',
    value: 50,
    usageCount: 3,
    isActive: true,
  });
  await Invoice.create({
    restaurantId: f.restaurantId,
    branchId: new mongoose.Types.ObjectId(),
    orderId: new mongoose.Types.ObjectId(),
    invoiceNumber: 'INV-BAD-1',
    waiterName: 'Staff',
    subtotalINR: 100,
    totalGSTINR: 5,
    discount: { type: 'FLAT', value: 200, flatAmount: 200 },
    roundOff: 0,
    grandTotalINR: 50,
    paymentMode: 'CASH',
    amountPaidINR: 50,
    changeINR: 0,
    totalInWords: 'Fifty',
    totalInWordHindi: 'Fifty',
    dailySequence: 1,
  });

  const brokenRes = await fetch(`${baseUrl}/api/loyalty/diagnostics`, {
    headers: { Authorization: `Bearer ${f.ownerToken}` },
  });
  assert.equal(brokenRes.status, 200);
  const broken = await brokenRes.json();
  assert.equal(broken.ok, false);
  const cats = new Set(broken.mismatches.map((m) => m.category));
  assert.ok(cats.has('LOYALTY_LOT_MISMATCH'));
  assert.ok(cats.has('LOYALTY_LEDGER_MISMATCH'));
  assert.ok(cats.has('LOYALTY_HOLD_MISMATCH'));
  assert.ok(cats.has('COUPON_USAGE_MISMATCH'));
  assert.ok(cats.has('INVOICE_DISCOUNT_OVERFLOW'));
  assert.ok(cats.has('INVOICE_TAX_MISMATCH'));

  const csv = formatInvariantsCsv(broken);
  assert.ok(csv.startsWith('restaurantId,category,entityType,entityId,delta,detail'));
  assert.ok(csv.includes('LOYALTY_LOT_MISMATCH'));
});
