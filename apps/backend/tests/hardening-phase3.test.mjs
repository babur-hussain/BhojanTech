import test from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';

process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-jwt-secret-key-for-unit-tests-only-32c';

const { requireAuth } = await import('../dist/middleware/auth.middleware.js');
const { redis } = await import('../dist/config/redis.js');
const { RedisRateLimitStore } = await import('../dist/utils/redisCluster.js');

function mockRes() {
  return {
    statusCode: 200,
    headers: {},
    body: null,
    setHeader(k, v) {
      this.headers[k] = v;
    },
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

test('Phase 3 Hardening Suite (Task 0)', async (t) => {
  t.after(() => {
    try {
      redis.disconnect();
    } catch {
      // ignore
    }
  });

  await t.test('0a: requireAuth fails CLOSED in production unless AUTH_BLACKLIST_FAIL_OPEN=true, and fails OPEN in dev/test', async () => {
    const token = jwt.sign(
      { userId: 'u1', role: 'WAITER', restaurantId: 'r1', branchId: 'b1' },
      process.env.JWT_SECRET,
      { issuer: 'bhojantech-api', audience: 'bhojantech-web' }
    );

    const origEnv = process.env.NODE_ENV;
    const origFailOpen = process.env.AUTH_BLACKLIST_FAIL_OPEN;
    const origStatus = redis.status;
    // Force disconnected status cleanly via defineProperty or restore after
    Object.defineProperty(redis, 'status', { value: 'reconnecting', configurable: true });

    try {
      // Mode 1: NODE_ENV=production without override -> 503 + Retry-After
      process.env.NODE_ENV = 'production';
      delete process.env.AUTH_BLACKLIST_FAIL_OPEN;
      let nextCalled = false;
      const res1 = mockRes();
      await requireAuth({ headers: { authorization: `Bearer ${token}` } }, res1, () => {
        nextCalled = true;
      });
      assert.equal(res1.statusCode, 503);
      assert.ok(res1.headers['Retry-After']);
      assert.equal(nextCalled, false);

      // Mode 2: NODE_ENV=production + AUTH_BLACKLIST_FAIL_OPEN=true -> fails open (calls next)
      process.env.AUTH_BLACKLIST_FAIL_OPEN = 'true';
      nextCalled = false;
      const res2 = mockRes();
      await requireAuth({ headers: { authorization: `Bearer ${token}` } }, res2, () => {
        nextCalled = true;
      });
      assert.equal(nextCalled, true);

      // Mode 3: NODE_ENV=development/test without override -> fails open (calls next)
      process.env.NODE_ENV = 'development';
      delete process.env.AUTH_BLACKLIST_FAIL_OPEN;
      nextCalled = false;
      const res3 = mockRes();
      await requireAuth({ headers: { authorization: `Bearer ${token}` } }, res3, () => {
        nextCalled = true;
      });
      assert.equal(nextCalled, true);
    } finally {
      Object.defineProperty(redis, 'status', { value: origStatus, configurable: true });
      process.env.NODE_ENV = origEnv;
      if (origFailOpen === undefined) delete process.env.AUTH_BLACKLIST_FAIL_OPEN;
      else process.env.AUTH_BLACKLIST_FAIL_OPEN = origFailOpen;
    }
  });

  await t.test('0a: RedisRateLimitStore falls back to in-memory counting instead of returning 1 when Redis is down', async () => {
    const origStatus = redis.status;
    Object.defineProperty(redis, 'status', { value: 'reconnecting', configurable: true });
    try {
      const store = new RedisRateLimitStore('rl:test-fallback');
      store.init({ windowMs: 60_000 });
      const first = await store.increment('127.0.0.1');
      const second = await store.increment('127.0.0.1');
      const third = await store.increment('127.0.0.1');
      assert.equal(first.totalHits, 1);
      assert.equal(second.totalHits, 2);
      assert.equal(third.totalHits, 3);
    } finally {
      Object.defineProperty(redis, 'status', { value: origStatus, configurable: true });
    }
  });
});
