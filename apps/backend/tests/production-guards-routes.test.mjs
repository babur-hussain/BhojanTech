import assert from 'node:assert/strict';
import test, { after } from 'node:test';
import express from 'express';

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-jwt-secret-key-min-32-chars-123456';
process.env.ENCRYPTION_KEY =
  process.env.ENCRYPTION_KEY || '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
process.env.FIELD_ENCRYPTION_SECRET =
  process.env.FIELD_ENCRYPTION_SECRET || 'test-field-encryption-secret-32chars';

const { assertProductionEnvConfig, assertProductionRuntimeInfra } = await import(
  '../dist/utils/productionGuards.js'
);
const { assertNotProductionEnv, assertNonProdDatabaseUri } = await import('../dist/utils/opsGuards.js');
const { extractExpressRoutes } = await import('../dist/utils/routeInventory.js');

function validProdEnv(overrides = {}) {
  return {
    NODE_ENV: 'production',
    MONGODB_URI: 'mongodb+srv://cluster.example.net/bhojantech?replicaSet=atlas-rs0',
    REDIS_URL: 'rediss://cache.example.net:6380',
    JWT_SECRET: 'J9xK2mP7qR4tV8wY1zB5cN9dF3gH6jL0s',
    REFRESH_SECRET: 'R4vT8yU2iO6pA1sD5fG9hJ3kL7zX0cV4n',
    FIELD_ENCRYPTION_SECRET: 'F7mN2bV9cX4zL8kJ1hG5fD3sA6pO0iU9y',
    GIFTCARD_HMAC_SECRET: 'G3hJ7kL1zX5cV9bN2mQ4wE8rT0yU6iO3p',
    GIFTCARD_REVEAL_KEY: 'K8mN3bV6cX1zA4sD7fG2hJ5kL9qW0eR3t',
    METRICS_TOKEN: 'M2nB5vC8xZ1lK4jH7gF0dS3aP6oI9uY2t',
    RAZORPAY_KEY_ID: ['rzp_live_', 'fixtureKey0001'].join(''),
    RAZORPAY_KEY_SECRET: 'RzpSecretLiveKeyValue987654321',
    RAZORPAY_WEBHOOK_SECRET: 'RzpWebhookLiveSecret987654321',
    ...overrides,
  };
}

test('Task 5a/5d: valid production configuration passes startup env and runtime infra guards cleanly', () => {
  const res = assertProductionEnvConfig(validProdEnv());
  assert.deepEqual(res.bypassed, []);

  assert.doesNotThrow(() =>
    assertProductionRuntimeInfra({
      nodeEnv: 'production',
      mongoConnected: true,
      transactionsSupported: true,
      redisOk: true,
    })
  );
});

test('Task 5a: rejects non-official provider URL overrides in production', () => {
  assert.throws(
    () =>
      assertProductionEnvConfig(
        validProdEnv({ RAZORPAY_API_BASE_URL: 'http://127.0.0.1:4100' })
      ),
    /RAZORPAY_API_BASE_URL/
  );
  assert.throws(
    () =>
      assertProductionEnvConfig(
        validProdEnv({ LOOMIFLOW_API_URL: 'https://localhost:4101/fake' })
      ),
    /LOOMIFLOW_API_URL/
  );
  assert.throws(
    () =>
      assertProductionEnvConfig(
        validProdEnv({ MSG91_API_URL: 'https://staging-mock.example.com' })
      ),
    /MSG91_API_URL/
  );

  // Official hosts are accepted
  assert.doesNotThrow(() =>
    assertProductionEnvConfig(
      validProdEnv({
        RAZORPAY_API_BASE_URL: 'https://api.razorpay.com',
        MSG91_API_URL: 'https://control.msg91.com',
      })
    )
  );
});

test('Task 5a: rejects test-only flags, OTP echo, fuzz, load & smoke variables in production', () => {
  for (const [k, v] of [
    ['DISABLE_LOYALTY_QUEUE', 'true'],
    ['SMOKE_TEST_OTP', '123456'],
    ['REQUIRE_REDIS_TESTS', 'true'],
    ['FUZZ_OPS', '100'],
    ['LOAD_PROFILE', 'ci'],
    ['SMOKE_ALLOW_TARGET', '127.0.0.1'],
    ['FAKE_RAZORPAY_PORT', '4090'],
  ]) {
    assert.throws(
      () => assertProductionEnvConfig(validProdEnv({ [k]: v })),
      new RegExp(k),
      `Expected ${k} to be rejected in production`
    );
  }
});

test('Task 5a: fail-open flags require explicit acknowledgment reason in production', () => {
  assert.throws(
    () => assertProductionEnvConfig(validProdEnv({ IDEMPOTENCY_FAIL_OPEN: 'true' })),
    /IDEMPOTENCY_FAIL_OPEN_REASON/
  );
  assert.throws(
    () =>
      assertProductionEnvConfig(
        validProdEnv({ IDEMPOTENCY_FAIL_OPEN: 'true', IDEMPOTENCY_FAIL_OPEN_REASON: 'short' })
      ),
    /IDEMPOTENCY_FAIL_OPEN_REASON/
  );

  const okBypass = assertProductionEnvConfig(
    validProdEnv({
      IDEMPOTENCY_FAIL_OPEN: 'true',
      IDEMPOTENCY_FAIL_OPEN_REASON: 'emergency-redis-maintenance-ticket-101',
    })
  );
  assert.equal(okBypass.bypassed.length, 1);
  assert.match(okBypass.bypassed[0], /IDEMPOTENCY_FAIL_OPEN/);

  assert.throws(
    () => assertProductionEnvConfig(validProdEnv({ AUTH_BLACKLIST_FAIL_OPEN: 'true' })),
    /AUTH_BLACKLIST_FAIL_OPEN_REASON/
  );
});

test('Task 5a: rejects missing, placeholder, weak, or identical cryptographic secrets in production', () => {
  assert.throws(
    () => assertProductionEnvConfig(validProdEnv({ JWT_SECRET: 'changeme-secret-key-1234567890' })),
    /JWT_SECRET/
  );
  assert.throws(
    () => assertProductionEnvConfig(validProdEnv({ METRICS_TOKEN: 'short_tok' })),
    /METRICS_TOKEN/
  );
  assert.throws(
    () => assertProductionEnvConfig(validProdEnv({ MONGODB_URI: '' })),
    /MONGODB_URI/
  );

  // Identical key reuse rejected across JWT, REFRESH, FIELD_ENCRYPTION, GIFTCARD_HMAC, GIFTCARD_REVEAL
  const shared = 'X7mN2bV9cX4zL8kJ1hG5fD3sA6pO0iU9y';
  assert.throws(
    () =>
      assertProductionEnvConfig(
        validProdEnv({ JWT_SECRET: shared, GIFTCARD_REVEAL_KEY: shared })
      ),
    /must not share the same value/
  );
  assert.throws(
    () =>
      assertProductionEnvConfig(
        validProdEnv({ GIFTCARD_HMAC_SECRET: shared, GIFTCARD_REVEAL_KEY: shared })
      ),
    /must not share the same value/
  );
  assert.throws(
    () =>
      assertProductionEnvConfig(
        validProdEnv({ FIELD_ENCRYPTION_SECRET: shared, GIFTCARD_HMAC_SECRET: shared })
      ),
    /must not share the same value/
  );
});

test('Task 5a: runtime infra guard rejects non-replica-set Mongo and unreachable Redis in production', () => {
  assert.throws(
    () =>
      assertProductionRuntimeInfra({
        nodeEnv: 'production',
        mongoConnected: true,
        transactionsSupported: false,
        redisOk: true,
      }),
    /replica set/i
  );
  assert.throws(
    () =>
      assertProductionRuntimeInfra({
        nodeEnv: 'production',
        mongoConnected: true,
        transactionsSupported: true,
        redisOk: false,
      }),
    /Redis is unreachable/i
  );
  assert.doesNotThrow(() =>
    assertProductionRuntimeInfra({
      nodeEnv: 'development',
      mongoConnected: false,
      transactionsSupported: false,
      redisOk: false,
    })
  );
});

test('Task 5c: script DB and NODE_ENV guards refuse production and non-demo databases', () => {
  assert.throws(() => assertNotProductionEnv('seed-analytics-demo.ts', 'production'), /REFUSED/);
  assert.doesNotThrow(() => assertNotProductionEnv('seed-analytics-demo.ts', 'development'));

  assert.throws(
    () => assertNonProdDatabaseUri('mongodb://127.0.0.1:27017/restaurant_db', 'seed-analytics-demo.ts'),
    /REFUSED/
  );
  assert.equal(
    assertNonProdDatabaseUri('mongodb://127.0.0.1:27017/bhojantech_demo', 'seed-analytics-demo.ts'),
    'bhojantech_demo'
  );
  assert.equal(
    assertNonProdDatabaseUri(
      'mongodb://127.0.0.1:27017/custom_sandbox',
      'cleanup-test-data.ts',
      /(demo|test|staging|dev)/i,
      'custom_sandbox'
    ),
    'custom_sandbox'
  );
});

test('Task 5b: Route inventory audit enumerates all routers and finds zero test/demo/seed/debug/mock/dev paths', async () => {
  const unwrap = (m) => m?.default?.default || m?.default || m;
  const app = express();

  const mounts = [
    ['/api/restaurant', '../dist/routes/restaurant.routes.js'],
    ['/api/v1/public', '../dist/routes/public/public.routes.js'],
    ['/api/auth', '../dist/routes/auth.routes.js'],
    ['/api/menu', '../dist/routes/menu.routes.js'],
    ['/api/media', '../dist/routes/media.routes.js'],
    ['/api/tables', '../dist/routes/table.routes.js'],
    ['/api/orders', '../dist/routes/order.routes.js'],
    ['/api/kots', '../dist/routes/kot.routes.js'],
    ['/api/billing', '../dist/routes/billing.routes.js'],
    ['/api/inventory', '../dist/routes/inventory.routes.js'],
    ['/api/staff', '../dist/routes/staff.routes.js'],
    ['/api/analytics', '../dist/routes/analytics.routes.js'],
    ['/api/ai', '../dist/routes/ai.routes.js'],
    ['/api/qr', '../dist/routes/qr.routes.js'],
    ['/api/online-orders', '../dist/routes/onlineOrder.routes.js'],
    ['/api/integrations', '../dist/routes/integration.routes.js'],
    ['/api/accounting', '../dist/routes/accounting.routes.js'],
    ['/api/expenses', '../dist/routes/expense.routes.js'],
    ['/api/tds', '../dist/routes/tds.routes.js'],
    ['/api/customers', '../dist/routes/customer.routes.js'],
    ['/api/branches', '../dist/routes/branch.routes.js'],
    ['/api/retail-items', '../dist/routes/retailItem.routes.js'],
    ['/api/bookings', '../dist/routes/bookingRoutes.js'],
    ['/api/loyalty', '../dist/routes/loyalty.routes.js'],
    ['/api/customer/loyalty', '../dist/routes/customerLoyalty.routes.js'],
    ['/api/coupons', '../dist/routes/coupon.routes.js'],
    ['/api/customer/coupons', '../dist/routes/customerCoupon.routes.js'],
    ['/api/rewards', '../dist/routes/reward.routes.js'],
    ['/api/stamp-programs', '../dist/routes/stampProgram.routes.js'],
    ['/api/milestones', '../dist/routes/milestone.routes.js'],
    ['/api/vouchers', '../dist/routes/voucher.routes.js'],
    ['/api/customer', '../dist/routes/customerReward.routes.js'],
    ['/api/wallet', '../dist/routes/wallet.routes.js'],
    ['/api/giftcards', '../dist/routes/giftcard.routes.js'],
    ['/api/customer', '../dist/routes/customerWallet.routes.js'],
    ['/api/qz', '../dist/routes/qz.routes.js'],
    ['/api/customer-ledger', '../dist/routes/customerLedger.routes.js'],
    ['/api/whatsapp', '../dist/routes/whatsapp.routes.js'],
    ['/api/messaging', '../dist/routes/messaging.routes.js'],
    ['/api/public', '../dist/routes/publicUnsubscribe.routes.js'],
    ['/api/customer/preferences', '../dist/routes/customerPreferences.routes.js'],
    ['/api/insights', '../dist/routes/insights.routes.js'],
    ['/api/me', '../dist/routes/me.routes.js'],
    ['/api/ops', '../dist/routes/ops.routes.js'],
    ['/health', '../dist/routes/health.routes.js'],
    ['/api/health', '../dist/routes/health.routes.js'],
  ];

  for (const [prefix, rel] of mounts) {
    const mod = await import(rel);
    app.use(prefix, unwrap(mod));
  }
  app.get('/metrics', (_req, res) => res.sendStatus(200));

  const routes = extractExpressRoutes(app);
  assert.ok(routes.length >= 120, `Expected full backend route inventory (>=120), got ${routes.length}`);

  const ALLOW_LIST = new Map([
    [
      'POST /api/messaging/test-send',
      'Permitted admin template preview sending only to authenticated caller user phoneNumber (requireMessagingPerm + testSendLimiter)',
    ],
  ]);
  const SUSPECT_SEGMENT_RE = /(?:^|\/|[-_])(test|tests|demo|seed|debug|mock|dev)(?:$|\/|[-_])/i;

  const offending = routes.filter(
    (r) => SUSPECT_SEGMENT_RE.test(r.path) && !ALLOW_LIST.has(`${r.method} ${r.path}`)
  );
  assert.deepEqual(
    offending,
    [],
    `Found forbidden test/demo/seed/debug/mock/dev route(s): ${JSON.stringify(offending)}`
  );
});

after(async () => {
  try {
    const { menuSyncQueue, redisConnection } = await import('../dist/config/queue.js');
    await menuSyncQueue.close().catch(() => {});
    await redisConnection?.quit?.().catch(() => {});
    redisConnection?.disconnect?.();
  } catch {}
  try {
    const { stopMessagingWorkers } = await import('../dist/services/messaging/queue.js');
    await stopMessagingWorkers().catch(() => {});
  } catch {}
  try {
    const { stopAwardsWorker } = await import('../dist/services/rewardEngine/awardsQueue.js');
    await stopAwardsWorker().catch(() => {});
  } catch {}
  try {
    const { stopLoyaltyEventWorker } = await import('../dist/services/loyaltyEngine/events.js');
    await stopLoyaltyEventWorker().catch(() => {});
  } catch {}
  try {
    const { redis } = await import('../dist/config/redis.js');
    await redis.quit().catch(() => {});
    redis.disconnect();
  } catch {}
});
