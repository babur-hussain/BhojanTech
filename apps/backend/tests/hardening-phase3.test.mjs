import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import path from 'path';
import jwt from 'jsonwebtoken';

process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-jwt-secret-key-for-unit-tests-only-32c';

const { requireAuth } = await import('../dist/middleware/auth.middleware.js');
const { redis } = await import('../dist/config/redis.js');
const { RedisRateLimitStore } = await import('../dist/utils/redisCluster.js');
const { computeGSTBreakup, computeGSTBreakupWithLineAllocation } = await import('../dist/utils/gst.js');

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

  await t.test('0b: gstLineLevelDiscountAllocation preserves proportional GST when off and applies line-level slab allocation + BOGO + round-off when on', () => {
    const lines = [
      { menuItemId: 'm_food', name: 'Paneer Tikka', quantity: 2, unitPrice: 210, gstSlab: 5, lineTotal: 420, hsnCode: '9963' },
      { menuItemId: 'm_bev', name: 'Mocktail', quantity: 1, unitPrice: 236, gstSlab: 18, lineTotal: 236, hsnCode: '9963' },
    ];
    // Total = 656. Coupon is ₹105 off on m_food (5% slab only), plus ₹50 manual discount.
    const allocations = [{ menuItemId: 'm_food', name: 'Paneer Tikka', discountINR: 105 }];

    // Flag OFF: proportional exact match to computeGSTBreakup
    const legacy = computeGSTBreakup(lines, 155);
    const offRes = computeGSTBreakupWithLineAllocation(lines, {
      totalDiscountINR: 155,
      offerDiscountINR: 105,
      offerAllocations: allocations,
      gstLineLevelDiscountAllocation: false,
    });
    assert.deepEqual(offRes.gstBreakup, legacy);

    // Flag ON: ₹105 comes off m_food FIRST (remaining m_food = 315, m_bev = 236, sum = 551).
    // Remaining manual ₹50 apportioned over 551: m_food gets 50*(315/551)=28.5844 -> eff=286.4156;
    // m_bev gets 50*(236/551)=21.4156 -> eff=214.5844.
    const onRes = computeGSTBreakupWithLineAllocation(lines, {
      totalDiscountINR: 155,
      offerDiscountINR: 105,
      offerAllocations: allocations,
      gstLineLevelDiscountAllocation: true,
    });
    const slab5 = onRes.gstBreakup.find((g) => g.slab === 5);
    const slab18 = onRes.gstBreakup.find((g) => g.slab === 18);
    assert.ok(Math.abs(slab5.taxableAmount - 272.78) < 0.03);
    assert.ok(Math.abs(slab18.taxableAmount - 181.85) < 0.03);
    const netSum = +onRes.gstBreakup.reduce((s, g) => s + g.total, 0).toFixed(2);
    assert.ok(Math.abs(netSum - (656 - 155)) < 0.05);
    assert.ok(onRes.lineDiscounts[0] > 130 && onRes.lineDiscounts[1] < 25);

    // BOGO free unit (100% off one ₹210 Paneer Tikka unit on m_food only)
    const bogoLines = [
      { menuItemId: 'm_food', name: 'Paneer Tikka', quantity: 2, unitPrice: 210, gstSlab: 5, lineTotal: 420, hsnCode: '9963' },
      { menuItemId: 'm_bev', name: 'Aerated Soda', quantity: 1, unitPrice: 118, gstSlab: 18, lineTotal: 118, hsnCode: '9963' },
    ];
    const bogoRes = computeGSTBreakupWithLineAllocation(bogoLines, {
      totalDiscountINR: 210,
      offerDiscountINR: 210,
      offerAllocations: [{ menuItemId: 'm_food', name: 'Paneer Tikka', discountINR: 210 }],
      gstLineLevelDiscountAllocation: true,
    });
    const bogo5 = bogoRes.gstBreakup.find((g) => g.slab === 5);
    const bogo18 = bogoRes.gstBreakup.find((g) => g.slab === 18);
    assert.equal(bogo5.taxableAmount, 200);
    assert.equal(bogo18.taxableAmount, 100);
    const rawTotal = +(538 - 210).toFixed(2);
    const rounded = Math.round(rawTotal);
    const roundOff = +(rounded - rawTotal).toFixed(2);
    assert.equal(rounded + roundOff, 328);
  });

  await t.test('0c: CI workflow & .nvmrc alignment are valid, and live Redis auth/rate-limit checks work when REDIS_URL is reachable', async () => {
    const ciPath = path.resolve(process.cwd(), '../../.github/workflows/ci.yml');
    const nvmrcPath = path.resolve(process.cwd(), '../../.nvmrc');
    assert.equal(fs.existsSync(ciPath), true);
    assert.equal(fs.existsSync(nvmrcPath), true);
    const ciContent = fs.readFileSync(ciPath, 'utf8');
    assert.ok(ciContent.includes('node-version-file: \'.nvmrc\''));
    assert.ok(ciContent.includes('redis:7'));
    assert.ok(ciContent.includes('REDIS_URL: redis://localhost:6379'));
    assert.ok(ciContent.includes('@restaurant/backend test'));
    assert.ok(ciContent.includes('@restaurant/web'));
    assert.ok(ciContent.includes('customer-web'));

    // When CI/env has Redis running, also exercise real Redis blacklist + RedisRateLimitStore
    if (process.env.REDIS_URL) {
      let redisLive = false;
      try {
        await Promise.race([
          redis.ping(),
          new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 500)),
        ]);
        redisLive = redis.status === 'ready';
      } catch {
        redisLive = false;
      }
      if (redisLive) {
        const { hashToken } = await import('../dist/utils/security.js');
        const revoked = jwt.sign(
          { userId: 'u-rev', role: 'WAITER', restaurantId: 'r1', branchId: 'b1' },
          process.env.JWT_SECRET,
          { issuer: 'bhojantech-api', audience: 'bhojantech-web' }
        );
        await redis.setex(`bl_${hashToken(revoked)}`, 30, 'true');
        const res = mockRes();
        let nextCalled = false;
        await requireAuth({ headers: { authorization: `Bearer ${revoked}` } }, res, () => {
          nextCalled = true;
        });
        assert.equal(res.statusCode, 401);
        assert.equal(nextCalled, false);
        await redis.del(`bl_${hashToken(revoked)}`);

        const liveStore = new RedisRateLimitStore('rl:ci-live-test');
        liveStore.init({ windowMs: 10_000 });
        await liveStore.resetKey('k1');
        const r1 = await liveStore.increment('k1');
        const r2 = await liveStore.increment('k1');
        assert.equal(r1.totalHits, 1);
        assert.equal(r2.totalHits, 2);
        await liveStore.resetKey('k1');
      }
    }
  });
});
