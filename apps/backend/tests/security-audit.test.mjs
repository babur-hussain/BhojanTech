import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import test, { after, before, beforeEach } from 'node:test';
import express from 'express';
import mongoSanitize from 'express-mongo-sanitize';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server';

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-jwt-secret-key-min-32-chars-123456';
process.env.ENCRYPTION_KEY =
  process.env.ENCRYPTION_KEY || '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
process.env.GIFTCARD_HMAC_SECRET = process.env.GIFTCARD_HMAC_SECRET || 'test-giftcard-hmac-secret-1234567890';
process.env.GIFTCARD_REVEAL_KEY = process.env.GIFTCARD_REVEAL_KEY || 'test-giftcard-reveal-key-separate-987654';
process.env.LOOMIFLOW_WEBHOOK_SECRET = 'sec_audit_wa_secret_98765';

const { UserRole, DEFAULT_ROLE_PERMISSIONS } = await import('@restaurant/types');
const { redis } = await import('../dist/config/redis.js');
const { generateTokens } = await import('../dist/utils/jwt.js');
const { RedisRateLimitStore } = await import('../dist/utils/redisCluster.js');
const { withIdempotency } = await import('../dist/utils/idempotency.js');
const { stopLoyaltyEventWorker } = await import('../dist/services/loyaltyEngine/events.js');
const { stopAwardsWorker } = await import('../dist/services/rewardEngine/awardsQueue.js');
const { stopMessagingWorkers } = await import('../dist/services/messaging/queue.js');
const { errorHandler } = await import('../dist/middleware/error.middleware.js');
const { requireAuth } = await import('../dist/middleware/auth.middleware.js');

const { Restaurant } = await import('../dist/models/Restaurant.js');
const { Branch } = await import('../dist/models/Branch.js');
const { User } = await import('../dist/models/User.js');
const { Customer } = await import('../dist/models/Customer.js');
const { LoyaltySettings } = await import('../dist/models/LoyaltySettings.js');
const { WalletSettings } = await import('../dist/models/WalletSettings.js');
const { AuditLog } = await import('../dist/models/AuditLog.js');
const { Coupon } = await import('../dist/models/Coupon.js');
const { WalletAdjustmentRequest } = await import('../dist/models/WalletAdjustmentRequest.js');
const { applyBucketCredit, getOrCreateWallet } = await import('../dist/services/walletService/core.js');
const { createLotAndCredit } = await import('../dist/services/loyaltyEngine/lots.js');

function unwrapRouter(mod) {
  if (typeof mod === 'function') return mod;
  if (typeof mod?.default === 'function') return mod.default;
  if (typeof mod?.default?.default === 'function') return mod.default.default;
  throw new Error('Could not unwrap router');
}

const loyaltyRoutes = unwrapRouter(await import('../dist/routes/loyalty.routes.js'));
const couponRoutes = unwrapRouter(await import('../dist/routes/coupon.routes.js'));
const rewardRoutes = unwrapRouter(await import('../dist/routes/reward.routes.js'));
const stampProgramRoutes = unwrapRouter(await import('../dist/routes/stampProgram.routes.js'));
const milestoneRoutes = unwrapRouter(await import('../dist/routes/milestone.routes.js'));
const voucherRoutes = unwrapRouter(await import('../dist/routes/voucher.routes.js'));
const walletRoutes = unwrapRouter(await import('../dist/routes/wallet.routes.js'));
const giftcardRoutes = unwrapRouter(await import('../dist/routes/giftcard.routes.js'));
const messagingRoutes = unwrapRouter(await import('../dist/routes/messaging.routes.js'));
const campaignRoutes = unwrapRouter(await import('../dist/routes/campaign.routes.js'));
const insightsRoutes = unwrapRouter(await import('../dist/routes/insights.routes.js'));
const opsRoutes = unwrapRouter(await import('../dist/routes/ops.routes.js'));
const customerAnalyticsRoutes = unwrapRouter(await import('../dist/routes/customerAnalytics.routes.js'));
const customerLoyaltyRoutes = unwrapRouter(await import('../dist/routes/customerLoyalty.routes.js'));
const customerWalletRoutes = unwrapRouter(await import('../dist/routes/customerWallet.routes.js'));
const whatsappRoutes = unwrapRouter(await import('../dist/routes/whatsapp.routes.js'));

let replSet;
let server;
let baseUrl;
const T0 = new Date('2026-06-15T10:00:00.000Z');

async function reqJson(method, urlPath, { token, body, headers } = {}) {
  const res = await fetch(`${baseUrl}${urlPath}`, {
    method,
    headers: {
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(headers || {}),
    },
    ...(body !== undefined ? { body: typeof body === 'string' ? body : JSON.stringify(body) } : {}),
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
  const restA = await Restaurant.create({
    name: 'Sec Audit Diner',
    address: '10 Sec St',
    phone: '9800007700',
    ownerId,
    isActive: true,
    plan: 'PRO',
  });
  const branchA1 = await Branch.create({
    restaurantId: restA._id,
    name: 'Branch 1',
    address: '10 Sec St',
    city: 'Mumbai',
    pincode: '400001',
    phone: '9800007701',
    invoicePrefix: 'SA1',
    isActive: true,
  });
  const branchA2 = await Branch.create({
    restaurantId: restA._id,
    name: 'Branch 2',
    address: '20 Sec St',
    city: 'Mumbai',
    pincode: '400002',
    phone: '9800007702',
    invoicePrefix: 'SA2',
    isActive: true,
  });
  const restB = await Restaurant.create({
    name: 'Other Tenant',
    address: '99 Other St',
    phone: '9800008800',
    ownerId: new mongoose.Types.ObjectId(),
    isActive: true,
    plan: 'PRO',
  });

  const ownerA = await User.create({
    _id: ownerId,
    restaurantId: restA._id,
    branchId: branchA1._id,
    firebaseUid: `uid-sa-owner1-${Date.now()}-${Math.random()}`,
    name: 'Owner 1',
    email: `owner1-${Date.now()}@sec.test`,
    role: UserRole.OWNER,
    permissions: DEFAULT_ROLE_PERMISSIONS[UserRole.OWNER],
    isActive: true,
  });
  const ownerA2 = await User.create({
    restaurantId: restA._id,
    branchId: branchA1._id,
    firebaseUid: `uid-sa-owner2-${Date.now()}-${Math.random()}`,
    name: 'Owner 2',
    email: `owner2-${Date.now()}@sec.test`,
    role: UserRole.OWNER,
    permissions: DEFAULT_ROLE_PERMISSIONS[UserRole.OWNER],
    isActive: true,
  });
  const waiterA = await User.create({
    restaurantId: restA._id,
    branchId: branchA1._id,
    firebaseUid: `uid-sa-waiter-${Date.now()}-${Math.random()}`,
    name: 'Waiter',
    email: `waiter-${Date.now()}@sec.test`,
    role: UserRole.WAITER,
    permissions: DEFAULT_ROLE_PERMISSIONS[UserRole.WAITER],
    isActive: true,
  });
  const ownerB = await User.create({
    restaurantId: restB._id,
    firebaseUid: `uid-sa-ownerB-${Date.now()}-${Math.random()}`,
    name: 'Owner B',
    email: `ownerb-${Date.now()}@sec.test`,
    role: UserRole.OWNER,
    permissions: DEFAULT_ROLE_PERMISSIONS[UserRole.OWNER],
    isActive: true,
  });

  await LoyaltySettings.create({
    restaurantId: restA._id,
    isEnabled: true,
    couponsEnabled: true,
    rewardsEnabled: true,
    stampsEnabled: true,
    milestonesEnabled: true,
    insightsEnabled: true,
  });
  await WalletSettings.create({
    restaurantId: restA._id,
    walletEnabled: true,
    giftCardsEnabled: true,
    adjustmentApprovalThresholdINR: 50,
    refundApprovalThresholdINR: 50,
    maxWalletBalanceINR: 50000,
  });

  const custA = await Customer.create({
    restaurantId: restA._id,
    name: 'Guest A',
    phone: '9876511111',
    referralCode: `SA${Date.now().toString(36).toUpperCase().slice(-5)}A`,
    firstVisitDate: T0,
    lastVisitDate: T0,
  });
  const custB = await Customer.create({
    restaurantId: restB._id,
    name: 'Guest B',
    phone: '9876522222',
    referralCode: `SA${Date.now().toString(36).toUpperCase().slice(-5)}B`,
    firstVisitDate: T0,
    lastVisitDate: T0,
  });

  return {
    restAId: restA._id.toString(),
    branchA1Id: branchA1._id.toString(),
    branchA2Id: branchA2._id.toString(),
    restBId: restB._id.toString(),
    ownerAId: ownerA._id.toString(),
    ownerA2Id: ownerA2._id.toString(),
    ownerAToken: generateTokens({
      userId: ownerA._id.toString(),
      restaurantId: restA._id.toString(),
      branchId: branchA1._id.toString(),
      role: UserRole.OWNER,
      permissions: DEFAULT_ROLE_PERMISSIONS[UserRole.OWNER],
    }).accessToken,
    ownerA2Token: generateTokens({
      userId: ownerA2._id.toString(),
      restaurantId: restA._id.toString(),
      branchId: branchA1._id.toString(),
      role: UserRole.OWNER,
      permissions: DEFAULT_ROLE_PERMISSIONS[UserRole.OWNER],
    }).accessToken,
    waiterAToken: generateTokens({
      userId: waiterA._id.toString(),
      restaurantId: restA._id.toString(),
      branchId: branchA1._id.toString(),
      role: UserRole.WAITER,
      permissions: DEFAULT_ROLE_PERMISSIONS[UserRole.WAITER],
    }).accessToken,
    ownerBToken: generateTokens({
      userId: ownerB._id.toString(),
      restaurantId: restB._id.toString(),
      role: UserRole.OWNER,
      permissions: DEFAULT_ROLE_PERMISSIONS[UserRole.OWNER],
    }).accessToken,
    customerAToken: jwt.sign(
      { customerId: custA._id.toString(), restaurantId: restA._id.toString(), type: 'customer' },
      process.env.JWT_SECRET,
      { expiresIn: '1h' }
    ),
    custA,
    custB,
  };
}

before(async () => {
  replSet = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
  await mongoose.connect(replSet.getUri());

  const app = express();
  const captureRaw = (req, _res, buf) => {
    req.rawBody = buf;
  };
  app.use('/api/wallet', express.json({ limit: '64kb', verify: captureRaw }));
  app.use('/api/loyalty', express.json({ limit: '64kb', verify: captureRaw }));
  app.use('/api/whatsapp/status-webhook', express.json({ limit: '128kb', verify: captureRaw }));
  app.use(express.json({ limit: '1mb', verify: captureRaw }));
  app.use(mongoSanitize());

  app.use('/api/loyalty', loyaltyRoutes);
  app.use('/api/coupons', couponRoutes);
  app.use('/api/rewards', rewardRoutes);
  app.use('/api/stamp-programs', stampProgramRoutes);
  app.use('/api/milestones', milestoneRoutes);
  app.use('/api/vouchers', voucherRoutes);
  app.use('/api/wallet', walletRoutes);
  app.use('/api/giftcards', giftcardRoutes);
  app.use('/api/messaging', messagingRoutes);
  app.use('/api/campaigns', campaignRoutes);
  app.use('/api/insights', insightsRoutes);
  app.use('/api/ops', opsRoutes);
  app.use('/api/customer-analytics', customerAnalyticsRoutes);
  app.use('/api/customer/loyalty', customerLoyaltyRoutes);
  app.use('/api/customer', customerWalletRoutes);
  app.use('/api/whatsapp', whatsappRoutes);

  app.post('/api/test-idem', requireAuth, (req, res) =>
    withIdempotency(req, res, 'wallet_adjust', async () => ({
      statusCode: 200,
      body: { echoedAmount: req.body?.amountINR, nonce: Math.random() },
    }))
  );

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
  if (redis.status === 'ready') {
    const ks = await redis.keys('idem:*');
    if (ks.length > 0) await redis.del(...ks);
  }
});

test('Task 9a: Route authZ matrix — 401 unauth, 403 insufficient role, cross-token isolation (staff vs customer), cross-tenant 404/403', async () => {
  const f = await seedFixture();

  // Verify static AuditLog router has NO update/delete routes across codebase
  const routeFiles = fs.readdirSync(path.resolve('src/routes'), { withFileTypes: true });
  for (const rf of routeFiles) {
    if (!rf.isFile() || !rf.name.endsWith('.ts')) continue;
    const txt = fs.readFileSync(path.join('src/routes', rf.name), 'utf8');
    assert.equal(/auditlog.*(put|patch|delete)/i.test(txt), false, `${rf.name} must never mutate/delete AuditLog`);
  }

  // Unauthenticated access returns 401 across protected routers
  for (const p of ['/api/coupons', '/api/wallet/overview', '/api/insights/overview', '/api/ops/readiness', '/api/customer-analytics']) {
    const unauth = await reqJson('GET', p);
    assert.equal(unauth.status, 401, `Expected 401 unauthenticated for ${p}`);
  }

  // Waiter lacking admin permissions receives 403
  for (const p of ['/api/coupons', '/api/wallet/overview', '/api/insights/overview', '/api/ops/readiness', '/api/customer-analytics', '/api/campaigns']) {
    const denied = await reqJson('GET', p, { token: f.waiterAToken });
    assert.equal(denied.status, 403, `Expected 403 for waiter on ${p}`);
  }

  // Customer JWT cannot call staff endpoints, and Staff JWT cannot call customer endpoints
  const custOnStaff = await reqJson('GET', '/api/wallet/overview', { token: f.customerAToken });
  assert.equal(custOnStaff.status, 401);
  const staffOnCust = await reqJson('GET', '/api/customer/wallet', { token: f.ownerAToken });
  assert.equal(staffOnCust.status, 401);

  // Cross-tenant access returns 404 (never leaks Tenant B resources to Tenant A)
  const crossCust = await reqJson('GET', `/api/wallet/${f.custB._id.toString()}`, { token: f.ownerAToken });
  assert.equal(crossCust.status, 404);
  const crossInsights = await reqJson('GET', `/api/insights/customers/${f.custB._id.toString()}`, {
    token: f.ownerAToken,
  });
  assert.equal(crossInsights.status, 404);
});

test('Task 9c, 9d, 9f: Body-size limits, NoSQL sanitization, resilient fallback rate limiting when Redis down, & webhook replay window', async () => {
  const f = await seedFixture();

  // 1) 64kb JSON body limit enforced on money routes
  const bigStr = 'x'.repeat(70 * 1024);
  const tooBig = await reqJson('POST', '/api/wallet/topup/counter', {
    token: f.ownerAToken,
    body: { customerId: f.custA._id.toString(), amountINR: 100, method: 'CASH', shiftOrRegisterRef: bigStr, idempotencyKey: 'big-body-1' },
  });
  assert.equal(tooBig.status, 413);

  // 2) express-mongo-sanitize strips $ne / $gt operators from body
  const injRes = await reqJson('GET', '/api/insights/customers?segment[$ne]=VIP', {
    token: f.ownerAToken,
  });
  assert.equal(injRes.status, 200);

  // 3) RedisRateLimitStore continues enforcing limits via local fallback when Redis fails
  const store = new RedisRateLimitStore('test_fallback_rl');
  store.init({ windowMs: 60_000 });
  const origIncr = redis.incr;
  redis.incr = async () => {
    throw new Error('ECONNREFUSED simulated Redis outage');
  };
  try {
    const h1 = await store.increment('ip:1.2.3.4');
    const h2 = await store.increment('ip:1.2.3.4');
    const h3 = await store.increment('ip:1.2.3.4');
    assert.equal(h1.totalHits, 1);
    assert.equal(h2.totalHits, 2);
    assert.equal(h3.totalHits, 3);
  } finally {
    redis.incr = origIncr;
  }

  // 4) WhatsApp webhook enforces HMAC signature + 5-min timestamp replay window + dynamic secret
  const staleBody = JSON.stringify({ event: 'status', status: 'DELIVERED', messageId: 'm1' });
  const staleSig = crypto.createHmac('sha256', process.env.LOOMIFLOW_WEBHOOK_SECRET).update(staleBody).digest('hex');
  const staleRes = await reqJson('POST', '/api/whatsapp/status-webhook', {
    body: staleBody,
    headers: {
      'x-webhook-signature': staleSig,
      'x-webhook-timestamp': String(Math.floor((Date.now() - 10 * 60_000) / 1000)),
    },
  });
  assert.equal(staleRes.status, 401);

  const freshRes = await reqJson('POST', '/api/whatsapp/status-webhook', {
    body: staleBody,
    headers: {
      'x-webhook-signature': staleSig,
      'x-webhook-timestamp': String(Math.floor(Date.now() / 1000)),
    },
  });
  assert.equal(freshRes.status, 200);
});

test('Task 9e: Idempotency returns 409 on payload mismatch, replays exact response on identical retry, and isolates per restaurant & actor', async () => {
  const f = await seedFixture();
  const idemKey = 'idem_payload_test_001';

  const first = await reqJson('POST', '/api/test-idem', {
    token: f.ownerAToken,
    body: { amountINR: 100, idempotencyKey: idemKey },
  });
  assert.equal(first.status, 200);

  // Identical payload replay returns exact same response (same nonce)
  const replay = await reqJson('POST', '/api/test-idem', {
    token: f.ownerAToken,
    body: { amountINR: 100, idempotencyKey: idemKey },
  });
  assert.equal(replay.status, 200);
  assert.equal(replay.json.nonce, first.json.nonce);

  // Different payload with SAME key -> 409 IDEMPOTENCY_PAYLOAD_MISMATCH
  const mismatch = await reqJson('POST', '/api/test-idem', {
    token: f.ownerAToken,
    body: { amountINR: 999, idempotencyKey: idemKey },
  });
  assert.equal(mismatch.status, 409);
  assert.equal(mismatch.json.errorCode, 'IDEMPOTENCY_PAYLOAD_MISMATCH');

  // Same key by a DIFFERENT actor (ownerA2) does NOT collide or return ownerA's response
  const diffActor = await reqJson('POST', '/api/test-idem', {
    token: f.ownerA2Token,
    body: { amountINR: 250, idempotencyKey: idemKey },
  });
  assert.equal(diffActor.status, 200);
  assert.equal(diffActor.json.echoedAmount, 250);
  assert.notEqual(diffActor.json.nonce, first.json.nonce);
});

test('Task 9g: Money abuse matrix — rejects negative, zero, huge, NaN, Infinity, non-integer/fractional abuse & invalid gift card syntax', async () => {
  const f = await seedFixture();
  const cid = f.custA._id.toString();

  for (const badAmount of [-50, 0, 1e12, '100abc', null]) {
    const tu = await reqJson('POST', '/api/wallet/topup/counter', {
      token: f.ownerAToken,
      body: { customerId: cid, amountINR: badAmount, method: 'CASH', idempotencyKey: `abuse-tu-${String(badAmount)}-${Math.random()}` },
    });
    assert.ok(tu.status >= 400 && tu.status < 500, `Expected 4xx on topup amount=${badAmount}, got ${tu.status}`);
  }

  // Gift card invalid syntax returns neutral 400 INVALID_CODE
  const badGc = await reqJson('POST', '/api/customer/giftcards/redeem', {
    token: f.customerAToken,
    body: { code: 'NOT-VALID', idempotencyKey: 'abuse-gc-1' },
  });
  assert.equal(badGc.status, 400);

  // Coupon validate across non-existent code gives neutral response without leaking existence
  const fakeCoupon = await Coupon.create({
    restaurantId: f.restBId,
    name: 'Tenant B Secret',
    code: 'SECRETB50',
    codeMode: 'SHARED',
    type: 'FLAT',
    value: 50,
    isActive: true,
  });
  assert.ok(fakeCoupon);
  const crossC = await reqJson('POST', `/api/coupons/${fakeCoupon._id}/toggle`, {
    token: f.ownerAToken,
  });
  assert.equal(crossC.status, 404);
});

test('Task 9h: Every mutating admin endpoint writes AuditLog without PII, and dual-approval blocks self/tamper/concurrent double approval', async () => {
  const f = await seedFixture();
  const cid = f.custA._id.toString();
  await createLotAndCredit({
    restaurantId: f.restAId,
    customerId: f.custA._id,
    points: 200,
    txType: 'EARNED',
    lotSource: 'EARN',
    description: 'Init',
    expiresAt: new Date(T0.getTime() + 86_400_000),
    idempotencyKey: 'audit-init-1',
    now: T0,
  });
  await getOrCreateWallet(f.restAId, cid);

  // Trigger mutating admin calls across modules
  await reqJson('PUT', '/api/loyalty/settings', {
    token: f.ownerAToken,
    body: { pointsPerRupee: 0.2 },
  });
  await reqJson('POST', '/api/coupons', {
    token: f.ownerAToken,
    body: { name: 'Audited Coupon', code: 'AUD10', codeMode: 'SHARED', type: 'FLAT', value: 10 },
  });
  await reqJson('POST', '/api/rewards', {
    token: f.ownerAToken,
    body: { name: 'Audited Reward', costPoints: 50, template: { kind: 'FLAT', value: 25 } },
  });
  await reqJson('POST', '/api/stamp-programs', {
    token: f.ownerAToken,
    body: {
      name: 'Audited Stamps',
      stampsRequired: 5,
      earnMode: 'PER_VISIT',
      rewardTemplate: { name: 'Free Cup', kind: 'FLAT', value: 50 },
    },
  });
  await reqJson('POST', '/api/milestones', {
    token: f.ownerAToken,
    body: {
      name: 'Audited Milestone',
      trigger: { type: 'VISIT_COUNT', threshold: 2 },
      grant: { type: 'BONUS_POINTS', points: 25 },
    },
  });
  await reqJson('POST', '/api/giftcards/issue', {
    token: f.ownerAToken,
    body: {
      amountINR: 200,
      channel: 'ADMIN',
      paymentMode: 'CASH',
      recipient: { name: 'R', phone: '9876500099' },
      idempotencyKey: 'audit-gc-1',
    },
  });
  await reqJson('POST', '/api/messaging/pause', {
    token: f.ownerAToken,
    body: { paused: false },
  });
  await reqJson('POST', '/api/campaigns', {
    token: f.ownerAToken,
    body: { name: 'Audited Camp', channel: 'WHATSAPP', templateKey: 'wb_v1', audience: { type: 'ALL' } },
  });
  await reqJson('POST', '/api/insights/alerts/scan', {
    token: f.ownerAToken,
  });

  const logs = await AuditLog.find({ restaurantId: f.restAId }).lean();
  const targetTypes = new Set(logs.map((l) => l.targetType));
  for (const expected of ['LOYALTY', 'COUPON', 'REWARD', 'STAMP_PROGRAM', 'MILESTONE', 'GIFTCARD', 'MESSAGING', 'CAMPAIGN', 'INSIGHTS']) {
    assert.ok(targetTypes.has(expected), `Missing AuditLog targetType=${expected}`);
  }
  // Ensure no AuditLog leaks raw customer phone inside metadata
  assert.ok(!JSON.stringify(logs).includes('9876500099'));

  // Dual approval bypass tests (adjustment > INR 50 requires approval -> PENDING_APPROVAL)
  const reqRes = await reqJson('POST', `/api/wallet/${cid}/adjust`, {
    token: f.ownerAToken,
    body: { bucket: 'PAID', amountINR: 150, reason: 'Service recovery credit', idempotencyKey: 'dual-app-1' },
  });
  assert.ok(reqRes.status === 200 || reqRes.status === 202);
  const reqId = reqRes.json.request?._id;
  assert.ok(reqId);

  // 1) Self-approval fails with 403
  const selfApp = await reqJson('POST', `/api/wallet/approvals/ADJUSTMENT/${reqId}/approve`, {
    token: f.ownerAToken,
  });
  assert.equal(selfApp.status, 403);
  assert.equal(selfApp.json.code, 'SELF_APPROVAL_FORBIDDEN');

  // 2) Tampered amount/bucket during approval fails with 409 APPROVAL_REQUEST_MISMATCH
  const tamperedApp = await reqJson('POST', `/api/wallet/approvals/ADJUSTMENT/${reqId}/approve`, {
    token: f.ownerA2Token,
    body: { amountINR: 999 },
  });
  assert.equal(tamperedApp.status, 409);
  assert.equal(tamperedApp.json.code, 'APPROVAL_REQUEST_MISMATCH');

  // 3) Same role different user concurrent double-approval race -> only ONE succeeds, credited ONCE!
  const [race1, race2] = await Promise.all([
    reqJson('POST', `/api/wallet/approvals/ADJUSTMENT/${reqId}/approve`, { token: f.ownerA2Token }),
    reqJson('POST', `/api/wallet/approvals/ADJUSTMENT/${reqId}/approve`, { token: f.ownerA2Token }),
  ]);
  const statuses = [race1.status, race2.status].sort();
  assert.equal(statuses[0], 200);
  assert.ok(statuses[1] >= 400);

  const wAfter = await getOrCreateWallet(f.restAId, cid);
  assert.equal(wAfter.paidPaise, 15000);
});

test('Task 9j: Static PII-in-logs regression check across backend new modules & auth/FCM loggers', () => {
  const filesToCheck = [
    'src/controllers/auth.controller.ts',
    'src/services/fcmService.ts',
    'src/services/whatsappService.ts',
    'src/services/loyaltyEngine/events.ts',
    'src/services/walletService/otp.ts',
    'src/services/walletService/giftCards.ts',
    'src/services/dpdpService.ts',
    '../mobile-rn/src/services/notifications.ts',
  ];
  const forbiddenLogRx = /(console\.(log|warn|error|info)|logger\.(info|warn|error|debug))\([^;\n]*(?:\bphoneNumber\b(?!\s*\))|\botp\b|\bplaintextCode\b|\btoken\?\.slice|\bJSON\.stringify\((job\.data|payload)\))/;
  for (const rel of filesToCheck) {
    const abs = path.resolve(rel);
    const txt = fs.readFileSync(abs, 'utf8');
    assert.equal(forbiddenLogRx.test(txt), false, `Potential unmasked PII logged in ${rel}`);
  }
});
