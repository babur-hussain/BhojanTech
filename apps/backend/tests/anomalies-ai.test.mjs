import assert from 'node:assert/strict';
import http from 'node:http';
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

const { UserRole, DEFAULT_ROLE_PERMISSIONS } = await import('@restaurant/types');
const { redis } = await import('../dist/config/redis.js');
const { Restaurant } = await import('../dist/models/Restaurant.js');
const { Branch } = await import('../dist/models/Branch.js');
const { User } = await import('../dist/models/User.js');
const { Customer } = await import('../dist/models/Customer.js');
const { MenuCategory } = await import('../dist/models/MenuCategory.js');
const { MenuItem } = await import('../dist/models/MenuItem.js');
const { Order } = await import('../dist/models/Order.js');
const { Invoice } = await import('../dist/models/Invoice.js');
const { LoyaltySettings } = await import('../dist/models/LoyaltySettings.js');
const { LoyaltyTransaction } = await import('../dist/models/LoyaltyTransaction.js');
const { LoyaltyLot } = await import('../dist/models/LoyaltyLot.js');
const { Alert } = await import('../dist/models/Alert.js');
const { InsightNarrative } = await import('../dist/models/InsightNarrative.js');

const { generateTokens } = await import('../dist/utils/jwt.js');
const { scanAnomaliesForRestaurant } = await import('../dist/services/insights/anomalies.js');
const { assertNoPII, FakeLLMClient, setLLMClientForTesting } = await import('../dist/services/insights/ai.js');
const { setOtpTestHookForTesting } = await import('../dist/services/walletService/index.js');
const { stopLoyaltyEventWorker } = await import('../dist/services/loyaltyEngine/events.js');
const { stopAwardsWorker } = await import('../dist/services/rewardEngine/awardsQueue.js');
const { stopMessagingWorkers } = await import('../dist/services/messaging/index.js');

const unwrap = (m) => m?.default?.default || m?.default || m;
const insightsRoutes = unwrap(await import('../dist/routes/insights.routes.js'));
const loyaltyRoutes = unwrap(await import('../dist/routes/loyalty.routes.js'));
const billingRoutes = unwrap(await import('../dist/routes/billing.routes.js'));

let replSet;
let server;
let baseUrl;
let seq = 1;

function signStaff(user) {
  return generateTokens({
    userId: user._id.toString(),
    name: user.name,
    role: user.role,
    restaurantId: user.restaurantId.toString(),
    permissions: DEFAULT_ROLE_PERMISSIONS[user.role] || [],
  }).accessToken;
}

async function reqJson(path, token, opts = {}) {
  const res = await fetch(`${baseUrl}${path}`, {
    method: opts.method || 'GET',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      ...(opts.headers || {}),
    },
    ...(opts.body ? { body: JSON.stringify(opts.body) } : {}),
  });
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    // non-json
  }
  return { status: res.status, json, text };
}

before(async () => {
  replSet = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
  await mongoose.connect(replSet.getUri());

  const app = express();
  app.use(express.json());
  app.use('/api/insights', insightsRoutes);
  app.use('/api/loyalty', loyaltyRoutes);
  app.use('/api/billing', billingRoutes);

  server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  setLLMClientForTesting(null);
  setOtpTestHookForTesting(null);
  await stopMessagingWorkers().catch(() => {});
  await stopAwardsWorker().catch(() => {});
  await stopLoyaltyEventWorker().catch(() => {});
  if (server) {
    await new Promise((resolve) => server.close(resolve));
  }
  await mongoose.disconnect();
  if (replSet) await replSet.stop();
  try {
    await redis.quit();
  } catch {
    try {
      redis.disconnect();
    } catch {
      // ignore
    }
  }
});

beforeEach(async () => {
  setLLMClientForTesting(null);
  setOtpTestHookForTesting(null);
  const collections = await mongoose.connection.db.collections();
  for (const col of collections) {
    await col.deleteMany({});
  }
  if (redis.status === 'ready') {
    const keys = await redis.keys('insights:*');
    const otpKeys = await redis.keys('*otp*');
    if (keys.length + otpKeys.length > 0) {
      await redis.del([...keys, ...otpKeys]);
    }
  }
});

test('Anomalies: flags anomalous staff vs normal peers, detects referral bursts and late-night redemptions, dedupes & reviews lifecycle', async () => {
  const rest = await Restaurant.create({
    name: 'Tamarind House',
    address: 'MG Road',
    phone: '9800001001',
    ownerId: new mongoose.Types.ObjectId(),
  });
  const branch = await Branch.create({
    restaurantId: rest._id,
    name: 'Main',
    address: 'Addr',
    city: 'Mumbai',
    pincode: '400001',
    phone: '9800001002',
    invoicePrefix: 'THM',
  });
  const owner = await User.create({
    restaurantId: rest._id,
    firebaseUid: `uid-owner-${seq++}`,
    name: 'Owner',
    email: 'owner@tamarind.local',
    role: UserRole.OWNER,
  });

  // 4 normal peer waiters (10 orders each, 0 manual discounts) + 1 anomalous waiter (10 orders, 9 manual discounts)
  const peers = [];
  for (let w = 0; w < 5; w++) {
    const waiter = await User.create({
      restaurantId: rest._id,
      firebaseUid: `uid-w-${w}-${seq++}`,
      name: w === 4 ? 'Anomalous Waiter' : `Normal Waiter ${w}`,
      email: `w${w}@tamarind.local`,
      role: UserRole.WAITER,
    });
    peers.push(waiter);
  }

  const now = new Date();
  const orderTime = new Date(now.getTime() - 2 * 86_400_000);
  const ordDocs = [];
  const invDocs = [];

  for (let w = 0; w < peers.length; w++) {
    const waiter = peers[w];
    for (let i = 0; i < 10; i++) {
      const oid = new mongoose.Types.ObjectId();
      const hasDiscount = w === 4 ? i < 9 : false;
      const discountINR = hasDiscount ? 200 : 0;
      const grandTotalINR = 1000 - discountINR;
      ordDocs.push({
        _id: oid,
        restaurantId: rest._id,
        branchId: branch._id,
        tableId: new mongoose.Types.ObjectId(),
        tableNumber: `T${i + 1}`,
        waiterId: waiter._id,
        waiterName: waiter.name,
        paymentStatus: 'PAID',
        status: 'PAID',
        totalAmountINR: grandTotalINR,
        items: [{ name: 'Thali', quantity: 2, priceAtOrderTime: 500, gstSlab: 5, sentToKitchen: true }],
        createdAt: orderTime,
        updatedAt: orderTime,
      });
      invDocs.push({
        restaurantId: rest._id,
        branchId: branch._id,
        orderId: oid,
        invoiceNumber: `TH-${w}-${i}`,
        tableNumber: `T${i + 1}`,
        waiterName: waiter.name,
        orderType: 'DINE_IN',
        lineItems: [{ name: 'Thali', quantity: 2, unitPrice: 500, gstSlab: 5, lineTotal: 1000 }],
        subtotalINR: 1000,
        discountINR,
        discount: hasDiscount ? { type: 'FLAT', flatAmount: 200, reason: 'Manual override' } : undefined,
        totalGSTINR: 0,
        cgstINR: 0,
        sgstINR: 0,
        grandTotalINR,
        paymentMode: 'CASH',
        amountPaidINR: grandTotalINR,
        dailySequence: seq++,
        createdAt: orderTime,
        updatedAt: orderTime,
      });
    }
  }
  await Order.insertMany(ordDocs);
  await Invoice.insertMany(invDocs);

  // Referral burst: 6 sequential phone referees using REFBOSS within 24h
  const referrer = await Customer.create({
    restaurantId: rest._id,
    name: 'Referrer',
    phone: '9876500900',
    referralCode: 'REFBOSS',
    firstVisitDate: now,
    lastVisitDate: now,
  });
  for (let r = 0; r < 6; r++) {
    await Customer.create({
      restaurantId: rest._id,
      name: `Referee ${r}`,
      phone: `987651100${r}`,
      referralCode: `RF${r}${seq++}`,
      referredBy: 'REFBOSS',
      firstVisitDate: now,
      lastVisitDate: now,
      createdAt: new Date(now.getTime() - r * 60_000),
    });
  }

  // Late-night redemptions (02:00 IST anchored relative to `now`, independent of server TZ)
  const { getISTDateISO } = await import('../dist/utils/istDate.js');
  const todayIST = getISTDateISO(now);
  const candidateLate = new Date(`${todayIST}T02:00:00.000+05:30`);
  const lateTime =
    candidateLate.getTime() > now.getTime()
      ? new Date(candidateLate.getTime() - 86_400_000)
      : candidateLate;
  for (let k = 0; k < 6; k++) {
    await LoyaltyTransaction.create({
      restaurantId: rest._id,
      customerId: referrer._id,
      type: 'REDEEMED',
      points: -50,
      balanceBefore: 500,
      balanceAfter: 450,
      description: 'Late night redeem',
      createdAt: new Date(lateTime.getTime() - k * 86_400_000),
    });
  }

  // 1. Scan produces anomalous staff alert, NOT normal peers, plus referral & late-night alerts
  const res1 = await scanAnomaliesForRestaurant({ restaurantId: rest._id.toString(), now });
  assert.ok(res1.alertsCreated >= 3);

  const alerts = await Alert.find({ restaurantId: rest._id }).lean();
  const anomalousStaffAlert = alerts.find(
    (a) => a.kind === 'MANUAL_DISCOUNT_SPIKE' && a.subject.id === peers[4]._id.toString()
  );
  assert.ok(
    anomalousStaffAlert,
    `Expected MANUAL_DISCOUNT_SPIKE for ${peers[4]._id.toString()}, got alerts=${JSON.stringify(alerts)}`
  );
  assert.match(anomalousStaffAlert.summary, /unusual compared with peers/i);
  for (let w = 0; w < 4; w++) {
    assert.equal(
      alerts.some((a) => a.kind === 'MANUAL_DISCOUNT_SPIKE' && a.subject.id === peers[w]._id.toString()),
      false
    );
  }
  assert.ok(alerts.some((a) => a.kind === 'REFERRAL_BURST'));
  assert.ok(alerts.some((a) => a.kind === 'UNUSUAL_HOUR_REDEMPTION'));

  // 2. Dedupe: second scan creates 0 duplicate alerts
  const res2 = await scanAnomaliesForRestaurant({ restaurantId: rest._id.toString(), now });
  assert.equal(res2.alertsCreated, 0);

  // 3. HTTP alerts list, staff activity, and review lifecycle
  const ownerTok = signStaff(owner);
  const staffRes = await reqJson('/api/insights/staff?range=30d', ownerTok);
  assert.equal(staffRes.status, 200);
  assert.ok(Array.isArray(staffRes.json.staff) && staffRes.json.staff.length >= 5);

  const listRes = await reqJson('/api/insights/alerts?status=OPEN', ownerTok);
  assert.equal(listRes.status, 200);
  assert.ok(listRes.json.items.length >= 3);

  const ack = await reqJson(`/api/insights/alerts/${anomalousStaffAlert._id.toString()}`, ownerTok, {
    method: 'PATCH',
    body: { status: 'ACKNOWLEDGED', note: 'Checking receipts' },
  });
  assert.equal(ack.status, 200);
  assert.equal(ack.json.alert.status, 'ACKNOWLEDGED');

  const conf = await reqJson(`/api/insights/alerts/${anomalousStaffAlert._id.toString()}`, ownerTok, {
    method: 'PATCH',
    body: { status: 'CONFIRMED', note: 'Confirmed approved promo event' },
  });
  assert.equal(conf.status, 200);
  assert.equal(conf.json.alert.status, 'CONFIRMED');
  assert.equal(conf.json.alert.note, 'Confirmed approved promo event');
});

test('Preventive controls: maxPointsRedeemedPerCustomerPerDay cap and single-use POINTS_REDEEM OTP in POS billing (and default null behavior unchanged)', async () => {
  const rest = await Restaurant.create({
    name: 'OTP Diner',
    address: 'Church St',
    phone: '9800002001',
    ownerId: new mongoose.Types.ObjectId(),
  });
  const branch = await Branch.create({
    restaurantId: rest._id,
    name: 'Central',
    address: 'Church St 2',
    city: 'Bengaluru',
    pincode: '560001',
    phone: '9800002002',
    invoicePrefix: 'OTP',
  });
  const cashier = await User.create({
    restaurantId: rest._id,
    firebaseUid: `uid-cash-${seq++}`,
    name: 'Manager Cashier',
    email: 'cashier@otp.local',
    role: UserRole.MANAGER,
  });
  const cat = await MenuCategory.create({ restaurantId: rest._id, name: 'Starters' });
  const item = await MenuItem.create({
    restaurantId: rest._id,
    categoryId: cat._id,
    name: 'Biryani',
    isVeg: false,
    variants: [{ name: 'Regular', priceINR: 500 }],
    gstSlab: 5,
    branchAvailability: [{ branchId: branch._id, isAvailable: true }],
  });

  const phone = '9876540001';
  const cust = await Customer.create({
    restaurantId: rest._id,
    name: 'Vikram',
    phone,
    loyaltyPoints: 1000,
    referralCode: `RV${seq++}`,
    firstVisitDate: new Date(),
    lastVisitDate: new Date(),
  });
  await LoyaltyLot.create({
    restaurantId: rest._id,
    customerId: cust._id,
    source: 'EARN',
    sourceTxId: new mongoose.Types.ObjectId(),
    pointsOriginal: 1000,
    pointsRemaining: 1000,
    earnedAt: new Date(),
    expiresAt: new Date(Date.now() + 90 * 86_400_000),
    status: 'ACTIVE',
  });

  await LoyaltySettings.create({
    restaurantId: rest._id,
    isEnabled: true,
    pointsPerRupee: 0.1,
    pointsPerRupeeRedemption: 1,
    minimumRedemptionPoints: 10,
    maxRedemptionPercent: 100,
    maxPointsRedeemedPerCustomerPerDay: null,
    redemptionOtpThresholdPoints: null,
  });

  const tok = signStaff(cashier);
  const baseBillBody = {
    orderType: 'TAKEAWAY',
    items: [{ menuItemId: item._id.toString(), quantity: 1 }],
    paymentMode: 'CASH',
    customerPhone: phone,
    customerName: 'Vikram',
    sendWhatsApp: false,
    sendToKitchen: false,
  };

  // 1. Default settings (both null): redeems 100 pts with NO OTP required
  const bill1 = await reqJson('/api/billing/direct', tok, {
    method: 'POST',
    headers: { 'Idempotency-Key': 'k-bill-1' },
    body: { ...baseBillBody, redeemPoints: 100 },
  });
  assert.equal(bill1.status, 201);
  assert.equal(bill1.json.loyaltyInfo.loyaltyRedemptionDiscountINR, 100);

  // 2. Enable threshold OTP >= 150 pts & daily cap 300 pts (100 already spent today -> 200 remaining)
  await LoyaltySettings.updateOne(
    { restaurantId: rest._id },
    { $set: { redemptionOtpThresholdPoints: 150, maxPointsRedeemedPerCustomerPerDay: 300 } }
  );

  // Daily cap exceeded (100 already redeemed + 250 > 300)
  const capFail = await reqJson('/api/billing/direct', tok, {
    method: 'POST',
    headers: { 'Idempotency-Key': 'k-bill-cap' },
    body: { ...baseBillBody, redeemPoints: 250 },
  });
  assert.ok(capFail.status === 400 || capFail.status === 403);

  // Threshold exceeded (160 >= 150) without OTP token -> rejected
  const otpMissing = await reqJson('/api/billing/direct', tok, {
    method: 'POST',
    headers: { 'Idempotency-Key': 'k-bill-nootp' },
    body: { ...baseBillBody, redeemPoints: 160 },
  });
  assert.ok(otpMissing.status === 400 || otpMissing.status === 403);
  assert.equal(otpMissing.json?.errorCode, 'POINTS_OTP_REQUIRED');

  // Capture OTP and test wrong-points token rejection
  let capturedOtp = null;
  setOtpTestHookForTesting(({ otp }) => {
    capturedOtp = otp;
  });
  const otpReq = await reqJson('/api/loyalty/otp/request', tok, {
    method: 'POST',
    body: { customerPhone: phone, points: 160 },
  });
  assert.equal(otpReq.status, 200);
  assert.ok(capturedOtp);

  const otpVer = await reqJson('/api/loyalty/otp/verify', tok, {
    method: 'POST',
    body: { customerPhone: phone, points: 160, otp: capturedOtp },
  });
  assert.equal(otpVer.status, 200);
  assert.ok(otpVer.json.pointsOtpToken);

  // Wrong points (180 vs bound 160) rejected even with valid token
  const wrongPts = await reqJson('/api/billing/direct', tok, {
    method: 'POST',
    headers: { 'Idempotency-Key': 'k-bill-wrongpts' },
    body: { ...baseBillBody, redeemPoints: 180, pointsOtpToken: otpVer.json.pointsOtpToken },
  });
  assert.ok(wrongPts.status >= 400);

  // Exact matching points succeeds (201)
  const goodBill = await reqJson('/api/billing/direct', tok, {
    method: 'POST',
    headers: { 'Idempotency-Key': 'k-bill-goodotp' },
    body: { ...baseBillBody, redeemPoints: 160, pointsOtpToken: otpVer.json.pointsOtpToken },
  });
  assert.equal(goodBill.status, 201);

  // Replay of same single-use OTP token rejected
  const replay = await reqJson('/api/billing/direct', tok, {
    method: 'POST',
    headers: { 'Idempotency-Key': 'k-bill-replay' },
    body: { ...baseBillBody, redeemPoints: 160, pointsOtpToken: otpVer.json.pointsOtpToken },
  });
  assert.ok(replay.status >= 400);
});

test('AI Layer with FakeLLMClient: off by default, consent gate, PII blocking, schema validation, daily limit, cache, non-fatal GET & copy assistant', async () => {
  // 1. Unit-test assertNoPII against adversarial payloads
  assertNoPII({ orders: 42, revenueINR: 15000, nested: [{ bucket: '2026-06', aov: 357 }] });
  assert.throws(() => assertNoPII({ summary: 'Call customer +91 9876543210 asap' }), /PII/i);
  assert.throws(() => assertNoPII({ orders: 10, customerEmail: 'guest@example.com' }), /PII/i);
  assert.throws(() => assertNoPII({ metrics: { name: 'Ravi' } }), /PII/i);
  assert.throws(() => assertNoPII({ metrics: { feedback: 'Great butter chicken!' } }), /PII/i);
  assert.throws(() => assertNoPII({ rows: [{ customerPhone: '123' }] }), /PII/i);

  const rest = await Restaurant.create({
    name: 'AI Bistro',
    address: 'Indiranagar',
    phone: '9800003001',
    ownerId: new mongoose.Types.ObjectId(),
  });
  const owner = await User.create({
    restaurantId: rest._id,
    firebaseUid: `uid-ai-${seq++}`,
    name: 'AI Owner',
    email: 'owner@aibistro.local',
    role: UserRole.OWNER,
  });
  await LoyaltySettings.create({
    restaurantId: rest._id,
    isEnabled: true,
    aiInsightsEnabled: false,
    aiConsentAcknowledged: false,
    aiDailyLimit: 2,
  });

  let llmCalls = 0;
  setLLMClientForTesting(
    new FakeLLMClient(async (req) => {
      llmCalls += 1;
      if (req.userPrompt.includes('"placeholders"')) {
        return {
          text: JSON.stringify({
            drafts: [
              'Hi {{1}}, your order {{2}} is confirmed. Free discount offer HURRY!',
              'Hello {{1}}, order {{2}} status update for your table.',
            ],
          }),
          model: 'fake-llm',
          inputTokens: 40,
          outputTokens: 30,
        };
      }
      return {
        text: JSON.stringify({
          observations: [{ text: 'Member revenue share grew cleanly.', metricKeys: ['revenueINR'] }],
          suggestedActions: [{ text: 'Promote stamp card to repeat visitors.', relatedMetricKeys: ['orders'] }],
        }),
        model: 'fake-llm',
        inputTokens: 100,
        outputTokens: 50,
      };
    })
  );

  const tok = signStaff(owner);

  // 2. Disabled by default -> 403 AI_DISABLED
  const disabledRes = await reqJson('/api/insights/ai/summary/generate', tok, { method: 'POST', body: {} });
  assert.equal(disabledRes.status, 403);
  assert.equal(disabledRes.json.errorCode, 'AI_DISABLED');

  // 3. Enabled without consent acknowledgement -> 403 AI_CONSENT_REQUIRED
  await LoyaltySettings.updateOne({ restaurantId: rest._id }, { $set: { aiInsightsEnabled: true } });
  const noConsentRes = await reqJson('/api/insights/ai/summary/generate', tok, { method: 'POST', body: {} });
  assert.equal(noConsentRes.status, 403);
  assert.equal(noConsentRes.json.errorCode, 'AI_CONSENT_REQUIRED');

  // 4. Acknowledge consent -> records actor & timestamp, generates summary, caches by inputHash
  const ackRes = await reqJson('/api/insights/ai/acknowledge', tok, { method: 'POST', body: { enable: true } });
  assert.equal(ackRes.status, 200);
  assert.equal(ackRes.json.settings.aiConsentAcknowledged.acknowledged, true);

  const gen1 = await reqJson('/api/insights/ai/summary/generate', tok, { method: 'POST', body: {} });
  assert.equal(gen1.status, 200);
  assert.equal(gen1.json.cached, false);
  assert.equal(gen1.json.narrative.observations.length, 1);
  assert.equal(llmCalls, 1);

  const genCached = await reqJson('/api/insights/ai/summary/generate', tok, { method: 'POST', body: {} });
  assert.equal(genCached.status, 200);
  assert.equal(genCached.json.cached, true);
  assert.equal(llmCalls, 1); // Served from inputHash cache

  // GET summary returns cached narrative non-fatally
  const getSum = await reqJson('/api/insights/ai/summary', tok);
  assert.equal(getSum.status, 200);
  assert.ok(getSum.json.latest);

  // 5. Malformed output rejected by schema validation (502), while GET remains non-fatal
  await InsightNarrative.deleteMany({ restaurantId: rest._id });
  setLLMClientForTesting(
    new FakeLLMClient(async () => ({
      text: '{"bad_key": true}',
      model: 'fake-llm',
      inputTokens: 10,
      outputTokens: 5,
    }))
  );
  const badSchema = await reqJson('/api/insights/ai/summary/generate', tok, { method: 'POST', body: {} });
  assert.equal(badSchema.status, 502);
  const nonFatalGet = await reqJson('/api/insights/ai/summary', tok);
  assert.equal(nonFatalGet.status, 200);

  // 6. Copy assistant validates placeholders & detects risky promo wording in UTILITY; aiDailyLimit (2/day) enforces 429
  // Wait: gen1 + badSchema count or only successful calls count? Reset daily limit test cleanly via valid client:
  await LoyaltySettings.updateOne({ restaurantId: rest._id }, { $set: { aiDailyLimit: 2 } });
  setLLMClientForTesting(
    new FakeLLMClient(async () => ({
      text: JSON.stringify({
        drafts: [
          'Hi {{1}}, your order {{2}} has a FREE discount offer!',
          'Hello {{1}}, order {{2}} is ready at counter.',
        ],
      }),
      model: 'fake-llm',
      inputTokens: 40,
      outputTokens: 30,
    }))
  );

  // Clear InsightNarrative & use unique range or copy-assistant until limit hits 429
  let hit429 = false;
  let copySuccess = null;
  for (let i = 0; i < 4; i++) {
    const r = await reqJson('/api/insights/ai/copy-assistant', tok, {
      method: 'POST',
      body: {
        objective: `Order status update ${i}`,
        tone: 'PROFESSIONAL',
        language: 'en',
        category: 'UTILITY',
        variables: ['firstName', 'orderNumber'],
      },
    });
    if (r.status === 200 && !copySuccess) copySuccess = r.json;
    if (r.status === 429) {
      hit429 = true;
      break;
    }
  }
  assert.ok(copySuccess);
  assert.equal(copySuccess.drafts.length, 2);
  assert.ok(copySuccess.drafts[0].warnings.some((w) => /promotional/i.test(w)));
  assert.equal(hit429, true);
});
