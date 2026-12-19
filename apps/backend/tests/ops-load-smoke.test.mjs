import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test, { after, before, beforeEach } from 'node:test';
import express from 'express';
import mongoose from 'mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { UserRole } from '@restaurant/types';

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-jwt-secret-key-min-32-chars-123456';
process.env.ENCRYPTION_KEY =
  process.env.ENCRYPTION_KEY || '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
process.env.FIELD_ENCRYPTION_SECRET =
  process.env.FIELD_ENCRYPTION_SECRET || 'test-field-encryption-secret-32chars';
process.env.GIFTCARD_HMAC_SECRET = process.env.GIFTCARD_HMAC_SECRET || 'test-giftcard-hmac-secret-1234567890';
process.env.GIFTCARD_REVEAL_KEY = process.env.GIFTCARD_REVEAL_KEY || 'test-giftcard-reveal-key-separate-987654';
process.env.RAZORPAY_WEBHOOK_SECRET = 'smoke_test_rzp_wh_secret';
process.env.METRICS_TOKEN = 'smoke_test_metrics_token_123';

const {
  assertSafeLoadTarget,
  assertSafeMongoTarget,
  assertSafeSmokeTarget,
  computeHeapSlopeMBPerHour,
  computeLatencyStats,
  formatSmokeTable,
} = await import('../dist/utils/opsGuards.js');
const { startAllFakeServers } = await import('../scripts/load/fakes/index.mjs');

const { redis } = await import('../dist/config/redis.js');
const { generateTokens } = await import('../dist/utils/jwt.js');
const { getMetricsHandler } = await import('../dist/utils/metrics.js');
const { errorHandler } = await import('../dist/middleware/error.middleware.js');
const { Restaurant } = await import('../dist/models/Restaurant.js');
const { Branch } = await import('../dist/models/Branch.js');
const { User } = await import('../dist/models/User.js');
const { MenuCategory } = await import('../dist/models/MenuCategory.js');
const { MenuItem } = await import('../dist/models/MenuItem.js');
const { Customer } = await import('../dist/models/Customer.js');
const { LoyaltySettings } = await import('../dist/models/LoyaltySettings.js');
const { Coupon } = await import('../dist/models/Coupon.js');
const { LoyaltyReward } = await import('../dist/models/LoyaltyReward.js');
const { StampProgram } = await import('../dist/models/StampProgram.js');
const { createLotAndCredit } = await import('../dist/services/loyaltyEngine/lots.js');
const { updateWalletSettings } = await import('../dist/services/walletService/index.js');
const { stopLoyaltyEventWorker } = await import('../dist/services/loyaltyEngine/events.js');
const { stopAwardsWorker } = await import('../dist/services/rewardEngine/awardsQueue.js');
const { stopMessagingWorkers } = await import('../dist/services/messaging/queue.js');

function unwrapRouter(mod) {
  if (typeof mod === 'function') return mod;
  if (typeof mod?.default === 'function') return mod.default;
  if (typeof mod?.default?.default === 'function') return mod.default.default;
  throw new Error('Could not unwrap router');
}

const meRoutes = unwrapRouter(await import('../dist/routes/me.routes.js'));
const billingRoutes = unwrapRouter(await import('../dist/routes/billing.routes.js'));
const orderRoutes = unwrapRouter(await import('../dist/routes/order.routes.js'));
const onlineOrderRoutes = unwrapRouter(await import('../dist/routes/onlineOrder.routes.js'));
const walletRoutes = unwrapRouter(await import('../dist/routes/wallet.routes.js'));
const giftcardRoutes = unwrapRouter(await import('../dist/routes/giftcard.routes.js'));
const customerWalletRoutes = unwrapRouter(await import('../dist/routes/customerWallet.routes.js'));
const customerRoutes = unwrapRouter(await import('../dist/routes/customer.routes.js'));
const publicUnsubRoutes = unwrapRouter(await import('../dist/routes/publicUnsubscribe.routes.js'));
const opsRoutes = unwrapRouter(await import('../dist/routes/ops.routes.js'));

let replSet;
let server;
let baseUrl;

before(async () => {
  replSet = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
  await mongoose.connect(replSet.getUri());

  const app = express();
  app.use(
    express.json({
      limit: '128kb',
      verify: (req, _res, buf) => {
        req.rawBody = buf;
      },
    })
  );
  app.get('/metrics', getMetricsHandler);
  app.use('/api/me', meRoutes);
  app.use('/api/billing', billingRoutes);
  app.use('/api/orders', orderRoutes);
  app.use('/api/online-orders', onlineOrderRoutes);
  app.use('/api/wallet', walletRoutes);
  app.use('/api/giftcards', giftcardRoutes);
  app.use('/api/customer', customerWalletRoutes);
  app.use('/api/customers', customerRoutes);
  app.use('/api/public', publicUnsubRoutes);
  app.use('/api/ops', opsRoutes);
  app.use(errorHandler);

  await new Promise((resolve) => {
    server = app.listen(0, '127.0.0.1', () => {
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
  try {
    redis.disconnect();
  } catch {}
});

beforeEach(async () => {
  const cols = await mongoose.connection.db.listCollections().toArray();
  for (const c of cols) {
    await mongoose.connection.db.collection(c.name).deleteMany({});
  }
});

test('Task 1 & 2 Safety Guards: reject non-localhost & unapproved targets cleanly', () => {
  assert.doesNotThrow(() => assertSafeLoadTarget('http://127.0.0.1:8080/api'));
  assert.doesNotThrow(() => assertSafeLoadTarget('http://localhost:8080'));
  assert.doesNotThrow(() => assertSafeLoadTarget('https://staging.example.com', 'staging.example.com'));
  assert.throws(() => assertSafeLoadTarget('https://prod.example.com', ''), /REFUSED/);
  assert.throws(() => assertSafeLoadTarget('https://prod.example.com', 'staging.example.com'), /REFUSED/);

  assert.doesNotThrow(() => assertSafeMongoTarget('mongodb://127.0.0.1:27017/load_db'));
  assert.throws(() => assertSafeMongoTarget('mongodb+srv://cluster.example.net/prod'), /REFUSED/);
  assert.throws(() => assertSafeMongoTarget('mongodb://db.remote.internal:27017/app', ''), /REFUSED/);

  assert.throws(() => assertSafeSmokeTarget('https://staging.example.com', ''), /SMOKE_ALLOW_TARGET is empty/);
  assert.throws(() => assertSafeSmokeTarget('https://prod.example.com', 'staging.example.com'), /does not match/);
  assert.doesNotThrow(() => assertSafeSmokeTarget('http://127.0.0.1:8080', '127.0.0.1'));
});

test('Task 1 Fake Servers: simulate Razorpay, LoomiFlow (HMAC + dedupe), MSG91, latency, and fault injection', async () => {
  const fakes = await startAllFakeServers({
    razorpay: { latencyMs: 10, failureRate: 0 },
    loomiflow: { latencyMs: 5, failureRate: 0, expectedApiSecret: 'fake-lf-secret' },
    msg91: { latencyMs: 5, failureRate: 0 },
  });

  try {
    // 1) Fake Razorpay
    const t0 = performance.now();
    const ordRes = await fetch(`${fakes.urls.razorpayBaseUrl}/v1/orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ amount: 50000, currency: 'INR', receipt: 'rcpt_1' }),
    });
    assert.equal(ordRes.status, 200);
    const ordJson = await ordRes.json();
    assert.ok(ordJson.id.startsWith('order_fake_'));
    assert.ok(performance.now() - t0 >= 8);

    // Fault injection
    fakes.razorpay.setBehavior({ failureRate: 1, failureStatus: 502 });
    const failRes = await fetch(`${fakes.urls.razorpayBaseUrl}/v1/orders`, {
      method: 'POST',
      body: '{}',
    });
    assert.equal(failRes.status, 502);
    assert.equal(fakes.razorpay.stats.failuresInjected, 1);

    // 2) Fake LoomiFlow HMAC + correlation dedupe tracking
    const badSig = await fetch(`${fakes.urls.loomiflowApiUrl}/send-template`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-signature': 'wrong', 'x-timestamp': 't' },
      body: JSON.stringify({ correlationId: 'c-1' }),
    });
    assert.equal(badSig.status, 401);

    const body = JSON.stringify({ to: '919000000001', templateName: 'tpl', correlationId: 'corr-1' });
    const ts = new Date().toISOString();
    const sig = crypto
      .createHmac('sha256', 'fake-lf-secret')
      .update(`${ts}POST/api/v1/external/send-template${body}`)
      .digest('hex');

    const ok1 = await fetch(`${fakes.urls.loomiflowApiUrl}/send-template`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-timestamp': ts, 'x-signature': sig },
      body,
    });
    assert.equal(ok1.status, 200);
    const ok2 = await fetch(`${fakes.urls.loomiflowApiUrl}/send-template`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-timestamp': ts, 'x-signature': sig },
      body,
    });
    assert.equal(ok2.status, 200);
    assert.equal(fakes.loomiflow.stats.templatesSent, 2);
    assert.equal(fakes.loomiflow.stats.duplicateCorrelations, 1);

    // 3) Fake MSG91
    const otpRes = await fetch(`${fakes.urls.msg91ApiUrl}/api/v5/sendotp.php?mobile=919000000001&otp=123456`);
    assert.equal(otpRes.status, 200);
    const bulkRes = await fetch(`${fakes.urls.msg91ApiUrl}/api/sendhttp.php?mobiles=919000000001,919000000002`);
    assert.equal(bulkRes.status, 200);
    assert.equal(fakes.msg91.stats.otpDispatched, 1);
    assert.equal(fakes.msg91.stats.bulkDispatched, 2);
  } finally {
    await fakes.stopAll();
  }
});

test('Task 1 & 2 Metrics, Slope Calculation, and Smoke Table Formatting', () => {
  const stats = computeLatencyStats([10, 20, 30, 40, 50, 100]);
  assert.equal(stats.count, 6);
  assert.equal(stats.p50Ms, 30);
  assert.equal(stats.p95Ms, 100);

  const slope = computeHeapSlopeMBPerHour([
    { atMs: 0, rssMB: 100, heapUsedMB: 50, cpuUserMs: 0, cpuSystemMs: 0, loadAvg1m: 1, mongoReadyState: 1, mongoActiveSockets: 1, redisUsedMemoryMB: 1, maxQueueDepth: 0, maxOldestJobAgeSec: 0 },
    { atMs: 1_800_000, rssMB: 110, heapUsedMB: 60, cpuUserMs: 0, cpuSystemMs: 0, loadAvg1m: 1, mongoReadyState: 1, mongoActiveSockets: 1, redisUsedMemoryMB: 1, maxQueueDepth: 0, maxOldestJobAgeSec: 0 },
  ]);
  assert.equal(slope, 20); // +10 MB in 0.5h = 20 MB/hr

  const tbl = formatSmokeTable([
    { step: 'capabilities', status: 'PASS', durationMs: 12.3, detail: 'v1 ok' },
    { step: 'wallet-otp', status: 'SKIP', durationMs: 0.4, detail: 'No OTP hook' },
  ]);
  assert.ok(tbl.includes('capabilities'));
  assert.ok(tbl.includes('PASS'));
  assert.ok(tbl.includes('SKIP'));
});

test('Task 2 End-to-End Staging Smoke Script executes cleanly against local Express stack and cleans up', async () => {
  const now = new Date();
  const validFrom = new Date(now.getTime() - 86400_000);
  const validTo = new Date(now.getTime() + 30 * 86400_000);
  const rest = await Restaurant.create({
    name: 'Smoke Bistro',
    address: '10 Smoke Lane',
    phone: '9000000010',
    ownerId: new mongoose.Types.ObjectId(),
    plan: 'PRO',
    isActive: true,
  });
  const rid = rest._id.toString();
  const branch = await Branch.create({
    restaurantId: rest._id,
    name: 'Smoke Branch',
    address: '10 Smoke Lane',
    city: 'TestCity',
    pincode: '560001',
    phone: '9000000011',
    invoicePrefix: 'SMK',
    isActive: true,
  });
  const owner = await User.create({
    firebaseUid: `smoke-owner-${Date.now()}`,
    name: 'Smoke Owner',
    email: 'smoke-owner@example.com',
    role: UserRole.OWNER,
    restaurantId: rest._id,
    branchId: branch._id,
    isActive: true,
  });
  const waiter = await User.create({
    firebaseUid: `smoke-waiter-${Date.now()}`,
    name: 'Smoke Waiter',
    email: 'smoke-waiter@example.com',
    role: UserRole.WAITER,
    restaurantId: rest._id,
    branchId: branch._id,
    isActive: true,
  });
  const cat = await MenuCategory.create({ restaurantId: rest._id, name: 'Smoke Mains' });
  const item = await MenuItem.create({
    restaurantId: rest._id,
    branchId: branch._id,
    categoryId: cat._id,
    name: 'Smoke Thali',
    isVeg: true,
    variants: [{ name: 'Regular', priceINR: 200 }],
    gstSlab: 5,
    isAvailable: true,
  });

  await LoyaltySettings.create({
    restaurantId: rest._id,
    isEnabled: true,
    couponsEnabled: true,
    rewardsEnabled: true,
    stampsEnabled: true,
    milestonesEnabled: true,
    insightsEnabled: true,
    pointsPerRupee: 0.1,
    pointsPerRupeeRedemption: 1,
    minimumRedemptionPoints: 10,
    minOrderForPoints: 50,
    maxRedemptionPercent: 50,
  });
  await updateWalletSettings(rid, {
    walletEnabled: true,
    giftCardsEnabled: true,
    maxWalletBalanceINR: 50000,
    maxTopupPerDayINR: 50000,
  });
  await Coupon.create({
    restaurantId: rest._id,
    name: 'Smoke Coupon',
    codeMode: 'SHARED',
    code: 'SMOKE10',
    type: 'FLAT',
    value: 20,
    isActive: true,
    validFrom,
    validTo,
  });
  const reward = await LoyaltyReward.create({
    restaurantId: rest._id,
    name: 'Smoke Reward',
    costPoints: 10,
    isActive: true,
    template: { kind: 'FLAT', value: 20, conditions: { minBillINR: 50 } },
  });
  await StampProgram.create({
    restaurantId: rest._id,
    name: 'Smoke Stamps',
    stampsRequired: 5,
    earnMode: 'PER_VISIT',
    minBillINR: 50,
    isActive: true,
    rewardTemplate: { name: 'Smoke Stamp Bonus', kind: 'FLAT', value: 30 },
  });

  const cust = await Customer.create({
    restaurantId: rest._id,
    phone: '9000000099',
    phoneLast4: '0099',
    name: 'Smoke Guest',
    firstVisitDate: now,
    lastVisitDate: now,
    referralCode: 'SMKREF1',
  });
  await createLotAndCredit({
    restaurantId: rid,
    customerId: cust._id.toString(),
    points: 100,
    txType: 'EARNED',
    lotSource: 'EARN',
    description: 'Smoke initial points',
    expiresAt: validTo,
    idempotencyKey: 'smoke-seed-pts',
  });

  const ownerToken = generateTokens({
    userId: owner._id.toString(),
    role: UserRole.OWNER,
    restaurantId: rid,
    branchId: branch._id.toString(),
  }).accessToken;
  const waiterToken = generateTokens({
    userId: waiter._id.toString(),
    role: UserRole.WAITER,
    restaurantId: rid,
    branchId: branch._id.toString(),
  }).accessToken;
  const customerToken = generateTokens({
    userId: cust._id.toString(),
    role: 'CUSTOMER',
    restaurantId: rid,
    customerId: cust._id.toString(),
  }).accessToken;

  const reportPath = path.join(os.tmpdir(), `smoke-report-${process.pid}-${Date.now()}.json`);
  const tsxBin = path.resolve(process.cwd(), 'node_modules', '.bin', 'tsx');
  const scriptPath = path.resolve(process.cwd(), 'scripts', 'smoke-loyalty.ts');
  const runCli = () =>
    new Promise((resolve, reject) => {
      const child = spawn(tsxBin, [scriptPath], {
        cwd: process.cwd(),
        env: {
          ...process.env,
          SMOKE_BASE_URL: baseUrl,
          SMOKE_ALLOW_TARGET: '127.0.0.1',
          SMOKE_OWNER_TOKEN: ownerToken,
          SMOKE_WAITER_TOKEN: waiterToken,
          SMOKE_CUSTOMER_TOKEN: customerToken,
          SMOKE_CUSTOMER_PHONE: '9000000099',
          SMOKE_CUSTOMER_ID: cust._id.toString(),
          SMOKE_MENU_ITEM_ID: item._id.toString(),
          SMOKE_COUPON_CODE: 'SMOKE10',
          SMOKE_REWARD_ID: reward._id.toString(),
          SMOKE_WEBHOOK_SECRET: process.env.RAZORPAY_WEBHOOK_SECRET,
          SMOKE_METRICS_TOKEN: process.env.METRICS_TOKEN,
          SMOKE_REPORT_JSON: reportPath,
        },
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      let stdout = '';
      let stderr = '';
      child.stdout.on('data', (d) => {
        stdout += d.toString();
      });
      child.stderr.on('data', (d) => {
        stderr += d.toString();
      });
      child.on('error', reject);
      child.on('close', (code) => resolve({ code, stdout, stderr }));
    });

  const cliRes = await runCli();
  assert.equal(cliRes.code, 0, `Smoke CLI failed (exit ${cliRes.code}):\n${cliRes.stdout}\n${cliRes.stderr}`);
  const parsed = JSON.parse(fs.readFileSync(reportPath, 'utf8'));
  fs.rmSync(reportPath, { force: true });
  const { ok, results } = parsed;

  assert.equal(ok, true, `Smoke failures:\n${cliRes.stdout}`);
  assert.ok(results.some((r) => r.step === 'giftcard-issue-and-redeem' && r.status === 'PASS'));
  assert.ok(results.some((r) => r.step === 'dpdp-data-export' && r.status === 'PASS'));
  assert.ok(results.some((r) => r.step === 'metrics-token-check' && r.status === 'PASS'));
});

test('Concurrency Regression: parallel commitLoyalty + transactional claimReward maintain exact lot/ledger/balance invariants', async () => {
  const { commit: commitLoyalty } = await import('../dist/services/loyaltyEngine/index.js');
  const { claimReward } = await import('../dist/services/rewardEngine/vouchers.js');
  const { diagnoseInvariants } = await import('../dist/services/loyaltyEngine/invariants.js');
  const { runInTransaction } = await import('../dist/utils/transaction.js');

  const now = new Date();
  const validTo = new Date(now.getTime() + 30 * 86400_000);
  const rest = await Restaurant.create({
    name: 'Race Guard Bistro',
    address: '12 Concurrency Rd',
    phone: '9000000020',
    ownerId: new mongoose.Types.ObjectId(),
    plan: 'PRO',
    isActive: true,
  });
  const rid = rest._id.toString();
  await LoyaltySettings.create({
    restaurantId: rest._id,
    isEnabled: true,
    couponsEnabled: true,
    rewardsEnabled: true,
    stampsEnabled: true,
    milestonesEnabled: true,
    insightsEnabled: true,
    pointsPerRupee: 0.1,
    pointsPerRupeeRedemption: 1,
    minimumRedemptionPoints: 10,
    minOrderForPoints: 50,
    maxRedemptionPercent: 50,
  });
  const reward = await LoyaltyReward.create({
    restaurantId: rest._id,
    name: 'Race Reward',
    costPoints: 20,
    isActive: true,
    template: { kind: 'FLAT', value: 20, conditions: { minBillINR: 50 } },
  });
  const cust = await Customer.create({
    restaurantId: rest._id,
    phone: '9000000088',
    phoneLast4: '0088',
    name: 'Concurrent Guest',
    firstVisitDate: now,
    lastVisitDate: now,
    referralCode: 'RACEREF1',
  });
  await createLotAndCredit({
    restaurantId: rid,
    customerId: cust._id.toString(),
    points: 100,
    txType: 'EARNED',
    lotSource: 'EARN',
    description: 'Initial seed',
    expiresAt: validTo,
    idempotencyKey: 'race-seed-pts',
  });

  // 8 parallel post-bill earn commits + 6 parallel transactional reward claims on the SAME customer
  const ops = [];
  for (let i = 0; i < 8; i++) {
    ops.push(
      commitLoyalty({
        restaurantId: rid,
        customer: { phone: '9000000088' },
        customerName: 'Concurrent Guest',
        orderId: new mongoose.Types.ObjectId().toString(),
        channel: 'POS',
        orderType: 'TAKEAWAY',
        lines: [],
        subtotalINR: 500,
        discountsINR: 0,
        taxINR: 23.8,
        grandTotalINR: 500,
        at: now,
        skipRedemption: true,
      })
    );
  }
  for (let j = 0; j < 6; j++) {
    ops.push(
      runInTransaction((session) =>
        claimReward({
          restaurantId: rid,
          customerId: cust._id.toString(),
          rewardId: reward._id.toString(),
          idempotencyKey: `race-claim-${j}`,
          session,
          now,
        })
      )
    );
  }

  const settled = await Promise.allSettled(ops);
  const unexpectedRejections = settled.filter((r) => r.status === 'rejected');
  assert.equal(unexpectedRejections.length, 0, `Unexpected rejections: ${unexpectedRejections.map((r) => r.reason?.message)}`);

  const report = await diagnoseInvariants({ restaurantId: rid });
  assert.equal(report.mismatches.length, 0, `Invariant drift detected: ${JSON.stringify(report.mismatches)}`);
});
