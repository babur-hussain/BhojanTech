import assert from 'node:assert/strict';
import http from 'node:http';
import test, { after, before, beforeEach } from 'node:test';
import express from 'express';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server';

process.env.NODE_ENV = 'test';
process.env.JOURNEYS_ENABLED = 'true';
process.env.WHATSAPP_ENABLED = 'true';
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
const { CustomerMetrics } = await import('../dist/models/CustomerMetrics.js');
const { Invoice } = await import('../dist/models/Invoice.js');
const { Order } = await import('../dist/models/Order.js');
const { LoyaltySettings } = await import('../dist/models/LoyaltySettings.js');
const { LoyaltyTransaction } = await import('../dist/models/LoyaltyTransaction.js');
const { LoyaltyReward } = await import('../dist/models/LoyaltyReward.js');
const { RewardVoucher } = await import('../dist/models/RewardVoucher.js');
const { Coupon } = await import('../dist/models/Coupon.js');
const { CouponRedemption } = await import('../dist/models/CouponRedemption.js');
const { AuditLog } = await import('../dist/models/AuditLog.js');
const { LoyaltyDailySnapshot } = await import('../dist/models/LoyaltyDailySnapshot.js');
const { MessagingSettings } = await import('../dist/models/MessagingSettings.js');
const { Journey } = await import('../dist/models/Journey.js');
const { JourneyEnrollment } = await import('../dist/models/JourneyEnrollment.js');

const { generateTokens } = await import('../dist/utils/jwt.js');
const { getISTDateISO, shiftISTDateISO } = await import('../dist/utils/istDate.js');
const { computeDailySnapshotForRestaurant, rebuildSnapshots } = await import('../dist/services/insights/snapshots.js');
const { updateCustomerMetricsIncremental, recomputeCustomerMetricsBatch } = await import('../dist/services/insights/metrics.js');
const {
  processJourneySend,
  recordCustomerConsent,
  setTemplateLanguageStatus,
  setWhatsAppSenderForTesting,
  stopMessagingWorkers,
  updateJourney,
  updateMessagingSettings,
} = await import('../dist/services/messaging/index.js');
const { stopLoyaltyEventWorker } = await import('../dist/services/loyaltyEngine/events.js');
const { stopAwardsWorker } = await import('../dist/services/rewardEngine/awardsQueue.js');
const unwrap = (m) => m?.default?.default || m?.default || m;
const insightsRoutes = unwrap(await import('../dist/routes/insights.routes.js'));
const customerLoyaltyRoutes = unwrap(await import('../dist/routes/customerLoyalty.routes.js'));

let replSet;
let server;
let baseUrl;

function signStaff(user, extras = {}) {
  const perms = DEFAULT_ROLE_PERMISSIONS[user.role] || [];
  return generateTokens({
    userId: user._id.toString(),
    name: user.name,
    role: user.role,
    restaurantId: user.restaurantId.toString(),
    permissions: perms,
    ...extras,
  }).accessToken;
}

function signCustomer(cust) {
  return jwt.sign(
    {
      customerId: cust._id.toString(),
      phone: cust.phone,
      restaurantId: cust.restaurantId.toString(),
      type: 'customer',
    },
    process.env.JWT_SECRET,
    { expiresIn: '7d' }
  );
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
    // csv or text
  }
  return { status: res.status, json, text, headers: res.headers };
}

let seqCounter = 1;
async function makeBranch(restaurantId, name, invoicePrefix) {
  return Branch.create({
    restaurantId,
    name,
    address: `${name} Road`,
    city: 'Bengaluru',
    pincode: '560001',
    phone: '9800001234',
    invoicePrefix,
  });
}

async function makeCustomer({
  restaurantId,
  name,
  phone,
  loyaltyPoints = 0,
  totalSpend = 0,
  tier = 'BRONZE',
  whatsappOptIn = false,
}) {
  const now = new Date();
  return Customer.create({
    restaurantId,
    name,
    phone,
    loyaltyPoints,
    totalSpend,
    tier,
    whatsappOptIn,
    referralCode: `REF${seqCounter++}${Math.random().toString(36).slice(2, 6).toUpperCase()}`,
    firstVisitDate: now,
    lastVisitDate: now,
  });
}

async function makeUser({ restaurantId, name, email, role, accessibleBranches }) {
  return User.create({
    restaurantId,
    firebaseUid: `uid-${seqCounter++}-${Date.now()}`,
    name,
    email,
    role,
    ...(accessibleBranches ? { accessibleBranches } : {}),
  });
}

async function makeOrder({
  restaurantId,
  branchId,
  tableNumber = 'T1',
  customerPhone,
  totalAmountINR,
  items,
  createdAt,
  isOnlineOrder = false,
}) {
  return Order.create({
    restaurantId,
    branchId,
    tableId: new mongoose.Types.ObjectId(),
    tableNumber,
    waiterId: new mongoose.Types.ObjectId(),
    waiterName: 'Staff 1',
    isOnlineOrder,
    ...(customerPhone ? { customerPhone } : {}),
    paymentStatus: 'PAID',
    status: 'PAID',
    totalAmountINR,
    items,
    createdAt,
    updatedAt: createdAt,
  });
}

async function makeInvoice({
  restaurantId,
  branchId,
  orderId,
  invoiceNumber,
  tableNumber = 'T1',
  orderType = 'DINE_IN',
  lineItems,
  subtotalINR,
  discountINR = 0,
  loyaltyDiscountINR = 0,
  loyaltyPointsRedeemed = 0,
  grandTotalINR,
  customerPhone,
  createdAt,
}) {
  return Invoice.create({
    restaurantId,
    branchId,
    orderId,
    invoiceNumber,
    tableNumber,
    waiterName: 'Staff 1',
    orderType,
    lineItems,
    subtotalINR,
    discountINR,
    loyaltyDiscountINR,
    loyaltyPointsRedeemed,
    totalGSTINR: 0,
    cgstINR: 0,
    sgstINR: 0,
    grandTotalINR,
    paymentMode: 'UPI',
    amountPaidINR: grandTotalINR,
    dailySequence: seqCounter++,
    ...(customerPhone ? { customerPhone } : {}),
    createdAt,
    updatedAt: createdAt,
  });
}

before(async () => {
  replSet = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
  await mongoose.connect(replSet.getUri());

  const app = express();
  app.use(express.json());
  app.use('/api/insights', insightsRoutes);
  app.use('/api/customer/loyalty', customerLoyaltyRoutes);

  server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  baseUrl = `http://127.0.0.1:${addr.port}`;
});

after(async () => {
  setWhatsAppSenderForTesting(null);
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
  const collections = await mongoose.connection.db.collections();
  for (const col of collections) {
    await col.deleteMany({});
  }
  if (redis.status === 'ready') {
    const rlKeys = await redis.keys('rl:insights_export:*');
    const cacheKeys = await redis.keys('insights:*');
    if (rlKeys.length + cacheKeys.length > 0) {
      await redis.del([...rlKeys, ...cacheKeys]);
    }
  }
});

test('Snapshots & CustomerMetrics: rebuild equals single-day compute, incremental equals full recompute, and business docs stay untouched', async () => {
  const rest = await Restaurant.create({
    name: 'Spice Route',
    address: '1 MG Road',
    phone: '9800000001',
    ownerId: new mongoose.Types.ObjectId(),
  });
  const branchA = await makeBranch(rest._id, 'Koramangala', 'KOR');
  await LoyaltySettings.create({ restaurantId: rest._id, isEnabled: true, insightsEnabled: true, pointsPerRupeeRedemption: 1 });

  const c1Phone = '9876500001';
  const c1 = await makeCustomer({
    restaurantId: rest._id,
    name: 'Asha',
    phone: c1Phone,
    loyaltyPoints: 400,
    tier: 'SILVER',
  });

  const yesterdayIST = shiftISTDateISO(getISTDateISO(new Date()), -1);
  const d1 = new Date(`${yesterdayIST}T08:00:00.000Z`); // afternoon IST inside yesterdayIST
  const dPrev = new Date(d1.getTime() - 10 * 86_400_000);
  const dPrev2 = new Date(d1.getTime() - 20 * 86_400_000);

  const ord0 = await makeOrder({
    restaurantId: rest._id,
    branchId: branchA._id,
    tableNumber: 'T1',
    customerPhone: c1Phone,
    totalAmountINR: 450,
    items: [{ name: 'Idli', quantity: 3, priceAtOrderTime: 150, gstSlab: 5, sentToKitchen: true }],
    createdAt: dPrev2,
  });
  await makeInvoice({
    restaurantId: rest._id,
    branchId: branchA._id,
    orderId: ord0._id,
    invoiceNumber: 'INV-100',
    lineItems: [{ name: 'Idli', quantity: 3, unitPrice: 150, gstSlab: 5, lineTotal: 450 }],
    subtotalINR: 450,
    grandTotalINR: 450,
    customerPhone: c1Phone,
    createdAt: dPrev2,
  });

  const ord1 = await makeOrder({
    restaurantId: rest._id,
    branchId: branchA._id,
    tableNumber: 'T1',
    customerPhone: c1Phone,
    totalAmountINR: 600,
    items: [{ name: 'Dosa', quantity: 2, priceAtOrderTime: 300, gstSlab: 5, sentToKitchen: true }],
    createdAt: dPrev,
  });
  await makeInvoice({
    restaurantId: rest._id,
    branchId: branchA._id,
    orderId: ord1._id,
    invoiceNumber: 'INV-101',
    lineItems: [{ name: 'Dosa', quantity: 2, unitPrice: 300, gstSlab: 5, lineTotal: 600 }],
    subtotalINR: 600,
    grandTotalINR: 600,
    customerPhone: c1Phone,
    createdAt: dPrev,
  });

  const ord2 = await makeOrder({
    restaurantId: rest._id,
    branchId: branchA._id,
    tableNumber: 'T2',
    customerPhone: c1Phone,
    totalAmountINR: 1000,
    items: [{ name: 'Thali', quantity: 2, priceAtOrderTime: 500, gstSlab: 5, sentToKitchen: true }],
    createdAt: d1,
  });
  await makeInvoice({
    restaurantId: rest._id,
    branchId: branchA._id,
    orderId: ord2._id,
    invoiceNumber: 'INV-102',
    tableNumber: 'T2',
    lineItems: [{ name: 'Thali', quantity: 2, unitPrice: 500, gstSlab: 5, lineTotal: 1000 }],
    subtotalINR: 1000,
    discountINR: 50,
    grandTotalINR: 950,
    customerPhone: c1Phone,
    createdAt: d1,
  });

  // 1. Idempotency & rebuild == incremental
  const snap1 = await computeDailySnapshotForRestaurant({ restaurantId: rest._id, dateStr: yesterdayIST });
  const snap2 = await computeDailySnapshotForRestaurant({ restaurantId: rest._id, dateStr: yesterdayIST });
  assert.equal(snap1.revenueINR, 950);
  assert.equal(snap2.revenueINR, 950);
  assert.equal(snap2.orders, 1);

  await LoyaltyDailySnapshot.deleteMany({ restaurantId: rest._id });
  await rebuildSnapshots({ restaurantId: rest._id, from: yesterdayIST, to: yesterdayIST });
  const rebuilt = await LoyaltyDailySnapshot.findOne({ restaurantId: rest._id, branchId: null, date: yesterdayIST }).lean();
  assert.equal(rebuilt.revenueINR, snap1.revenueINR);
  assert.equal(rebuilt.memberOrders, snap1.memberOrders);
  assert.equal(await Invoice.countDocuments({ restaurantId: rest._id }), 3);

  // 2. Incremental CustomerMetrics == Full batch recompute
  const fixedNow = new Date(d1.getTime() + 2 * 86_400_000);
  const inc = await updateCustomerMetricsIncremental({
    restaurantId: rest._id,
    customerId: c1._id,
    now: fixedNow,
  });
  await recomputeCustomerMetricsBatch({ restaurantId: rest._id, now: fixedNow });
  const full = await CustomerMetrics.findOne({ restaurantId: rest._id, customerId: c1._id }).lean();

  assert.equal(inc.orderCount, 3);
  assert.equal(full.orderCount, 3);
  assert.equal(inc.totalSpendINR, 2000);
  assert.equal(full.totalSpendINR, 2000);
  assert.equal(full.aovINR, inc.aovINR);
  assert.equal(full.rfm.segment, inc.rfm.segment);
  assert.equal(full.churn.score, inc.churn.score);
  assert.equal(full.clv12mINR, inc.clv12mINR);
});

test('Insights API matches hand-computed metrics, enforces RBAC/branch/tenant isolation, CSV audit + rate limit', async () => {
  const ownerId = new mongoose.Types.ObjectId();
  const rest1 = await Restaurant.create({ name: 'Rest One', address: 'A', phone: '9800000010', ownerId });
  const rest2 = await Restaurant.create({ name: 'Rest Two', address: 'B', phone: '9800000020', ownerId });

  const branchA = await makeBranch(rest1._id, 'Branch A', 'BRA');
  const branchB = await makeBranch(rest1._id, 'Branch B', 'BRB');

  await LoyaltySettings.create({ restaurantId: rest1._id, isEnabled: true, insightsEnabled: true, pointsPerRupeeRedemption: 1 });
  await LoyaltySettings.create({ restaurantId: rest2._id, isEnabled: true, insightsEnabled: true, pointsPerRupeeRedemption: 1 });

  const ownerUser = await makeUser({
    restaurantId: rest1._id,
    name: 'Owner 1',
    email: 'owner1@test.local',
    role: UserRole.OWNER,
  });
  const managerUser = await makeUser({
    restaurantId: rest1._id,
    name: 'Manager 1',
    email: 'mgr1@test.local',
    role: UserRole.MANAGER,
  });
  const branchMgrUser = await makeUser({
    restaurantId: rest1._id,
    name: 'Branch Mgr A',
    email: 'bmA@test.local',
    role: UserRole.BRANCH_MANAGER,
    accessibleBranches: [branchA._id],
  });
  const waiterUser = await makeUser({
    restaurantId: rest1._id,
    name: 'Waiter 1',
    email: 'waiter@test.local',
    role: UserRole.WAITER,
  });
  const rest2Owner = await makeUser({
    restaurantId: rest2._id,
    name: 'Owner 2',
    email: 'owner2@test.local',
    role: UserRole.OWNER,
  });

  const cAPhone = '9876543210';
  const cA = await makeCustomer({
    restaurantId: rest1._id,
    name: 'Priya',
    phone: cAPhone,
    loyaltyPoints: 500,
    tier: 'GOLD',
  });

  const todayIST = getISTDateISO(new Date());
  const ydayIST = shiftISTDateISO(todayIST, -1);
  const ts = new Date(`${ydayIST}T09:00:00.000Z`);

  // Hand-computed invoices in Rest 1:
  // Branch A member order: grandTotal 1000, loyaltyDiscountINR 100 (100 pts value)
  const ordA = await makeOrder({
    restaurantId: rest1._id,
    branchId: branchA._id,
    tableNumber: 'T1',
    customerPhone: cAPhone,
    totalAmountINR: 1000,
    items: [{ name: 'Paneer Tikka', quantity: 2, priceAtOrderTime: 550, gstSlab: 5, sentToKitchen: true }],
    createdAt: ts,
  });
  await makeInvoice({
    restaurantId: rest1._id,
    branchId: branchA._id,
    orderId: ordA._id,
    invoiceNumber: 'R1-A1',
    lineItems: [{ name: 'Paneer Tikka', quantity: 2, unitPrice: 550, gstSlab: 5, lineTotal: 1100 }],
    subtotalINR: 1100,
    discountINR: 100,
    loyaltyDiscountINR: 100,
    loyaltyPointsRedeemed: 100,
    grandTotalINR: 1000,
    customerPhone: cAPhone,
    createdAt: ts,
  });

  // Branch B anonymous order: grandTotal 500
  const ordB = await makeOrder({
    restaurantId: rest1._id,
    branchId: branchB._id,
    tableNumber: 'T2',
    totalAmountINR: 500,
    items: [{ name: 'Naan', quantity: 5, priceAtOrderTime: 100, gstSlab: 5, sentToKitchen: true }],
    createdAt: ts,
  });
  await makeInvoice({
    restaurantId: rest1._id,
    branchId: branchB._id,
    orderId: ordB._id,
    invoiceNumber: 'R1-B1',
    tableNumber: 'T2',
    orderType: 'TAKEAWAY',
    lineItems: [{ name: 'Naan', quantity: 5, unitPrice: 100, gstSlab: 5, lineTotal: 500 }],
    subtotalINR: 500,
    grandTotalINR: 500,
    createdAt: ts,
  });

  await LoyaltyTransaction.create([
    {
      restaurantId: rest1._id,
      customerId: cA._id,
      type: 'EARNED',
      points: 200,
      balanceBefore: 400,
      balanceAfter: 600,
      description: 'Order earn',
      createdAt: ts,
    },
    {
      restaurantId: rest1._id,
      customerId: cA._id,
      type: 'REDEEMED',
      points: -100,
      balanceBefore: 600,
      balanceAfter: 500,
      description: 'Order redeem',
      createdAt: ts,
    },
  ]);

  await recomputeCustomerMetricsBatch({ restaurantId: rest1._id });
  await computeDailySnapshotForRestaurant({ restaurantId: rest1._id, dateStr: ydayIST });

  const ownerTok = signStaff(ownerUser);
  const mgrTok = signStaff(managerUser);
  const branchMgrTok = signStaff(branchMgrUser, { accessibleBranches: [branchA._id.toString()] });
  const waiterTok = signStaff(waiterUser);
  const rest2Tok = signStaff(rest2Owner);

  // Hand-computed overview for Rest 1
  const ov = await reqJson(`/api/insights/overview?from=${ydayIST}&to=${ydayIST}`, ownerTok);
  assert.equal(ov.status, 200);
  assert.equal(ov.json.kpis.orders, 2);
  assert.equal(ov.json.kpis.revenueINR, 1500);
  assert.equal(ov.json.kpis.memberOrders, 1);
  assert.equal(ov.json.kpis.anonymousOrders, 1);
  assert.equal(ov.json.kpis.memberRevenueINR, 1000);
  assert.equal(ov.json.kpis.anonymousRevenueINR, 500);
  assert.equal(ov.json.kpis.pointsEconomics.issued, 200);
  assert.equal(ov.json.kpis.pointsEconomics.redeemed, 100);
  assert.match(ov.json.metadata.memberDefinition, /identified customer/i);

  // Cohorts, segments, tiers, branches, offers respond 200
  const [coh, seg, tier, br, off] = await Promise.all([
    reqJson('/api/insights/cohorts?cohorts=6', ownerTok),
    reqJson('/api/insights/segments', ownerTok),
    reqJson('/api/insights/tiers?range=30d', ownerTok),
    reqJson(`/api/insights/branches?from=${ydayIST}&to=${ydayIST}`, ownerTok),
    reqJson(`/api/insights/offers?from=${ydayIST}&to=${ydayIST}`, ownerTok),
  ]);
  assert.equal(coh.status, 200);
  assert.equal(seg.status, 200);
  assert.equal(tier.status, 200);
  assert.equal(br.status, 200);
  assert.equal(br.json.branches.length, 2);
  assert.equal(off.status, 200);

  // Permissions: Waiter forbidden; Manager can view masked phones but cannot CSV export
  assert.equal((await reqJson('/api/insights/overview?range=7d', waiterTok)).status, 403);
  const mgrCust = await reqJson('/api/insights/customers?limit=10', mgrTok);
  assert.equal(mgrCust.status, 200);
  assert.notEqual(mgrCust.json.items[0].phone, '9876543210'); // masked
  assert.match(mgrCust.json.items[0].phone, /\*+3210$/);
  assert.equal((await reqJson('/api/insights/customers/export', mgrTok)).status, 403);

  // Owner sees unmasked phone + CSV export creates AuditLog & hits rate limit after 10 requests
  const ownerCust = await reqJson('/api/insights/customers?limit=10', ownerTok);
  assert.equal(ownerCust.json.items[0].phone, '9876543210');

  // Branch manager only sees Branch A
  const bmOv = await reqJson(`/api/insights/overview?from=${ydayIST}&to=${ydayIST}`, branchMgrTok);
  assert.equal(bmOv.status, 200);
  assert.equal(bmOv.json.kpis.orders, 1);
  assert.equal(bmOv.json.kpis.revenueINR, 1000);

  // Tenant isolation: Rest 2 sees 0 orders / 0 customers
  const r2Ov = await reqJson(`/api/insights/overview?from=${ydayIST}&to=${ydayIST}`, rest2Tok);
  assert.equal(r2Ov.status, 200);
  assert.equal(r2Ov.json.kpis.orders, 0);
  const r2Cust = await reqJson('/api/insights/customers?limit=10', rest2Tok);
  assert.equal(r2Cust.json.items.length, 0);

  // CSV export audit & rate limit (10 per 15 min)
  const exp1 = await reqJson('/api/insights/customers/export', ownerTok);
  assert.equal(exp1.status, 200);
  assert.match(exp1.text, /9876543210/);
  const audit = await AuditLog.findOne({ restaurantId: rest1._id, action: 'ANALYTICS_CSV_EXPORT' }).lean();
  assert.ok(audit);
  assert.equal(audit.metadata.rowCount, 1);

  for (let i = 2; i <= 10; i++) {
    const r = await reqJson('/api/insights/customers/export', ownerTok);
    assert.equal(r.status, 200);
  }
  const rateLimited = await reqJson('/api/insights/customers/export', ownerTok);
  assert.equal(rateLimited.status, 429);
});

test('BY_SEGMENT journey reward attach assigns segment-specific voucher idempotently and nudges expose only own data', async () => {
  const rest = await Restaurant.create({
    name: 'Nudge Kitchen',
    address: 'Lane 5',
    phone: '9800000030',
    ownerId: new mongoose.Types.ObjectId(),
  });
  await LoyaltySettings.create({
    restaurantId: rest._id,
    isEnabled: true,
    rewardsEnabled: true,
    insightsEnabled: true,
    pointsPerRupeeRedemption: 1,
    tiers: [
      { name: 'BRONZE', minSpend: 0, discountPercent: 0 },
      { name: 'SILVER', minSpend: 1000, discountPercent: 5 },
    ],
  });
  await LoyaltyReward.create({
    restaurantId: rest._id,
    name: 'Free Gulab Jamun',
    costPoints: 500,
    isActive: true,
    template: { name: 'Free Gulab Jamun', kind: 'FLAT', value: 80 },
  });

  const c1 = await makeCustomer({
    restaurantId: rest._id,
    name: 'Kavya',
    phone: '9876500111',
    loyaltyPoints: 470,
    totalSpend: 900,
    whatsappOptIn: true,
  });
  const c2 = await makeCustomer({
    restaurantId: rest._id,
    name: 'Rohan',
    phone: '9876500222',
    loyaltyPoints: 10,
    totalSpend: 100,
  });

  await CustomerMetrics.create({
    restaurantId: rest._id,
    customerId: c1._id,
    firstOrderAt: new Date(Date.now() - 40 * 86_400_000),
    lastOrderAt: new Date(Date.now() - 30 * 86_400_000),
    orderCount: 5,
    totalSpendINR: 5000,
    aovINR: 1000,
    rfm: { r: 4, f: 4, m: 4, segment: 'Champions' },
    churn: { score: 70, level: 'HIGH' },
    clv12mINR: 12000,
    pointsToNextReward: 30,
  });

  // 1. Customer summary nudges contain only customer's own data & never churn/rfm/CLV
  const c1Tok = signCustomer(c1);
  const sumRes = await reqJson('/api/customer/loyalty/summary', c1Tok);
  assert.equal(sumRes.status, 200);
  assert.ok(Array.isArray(sumRes.json.nudges) && sumRes.json.nudges.length >= 1);
  const pNudge1 = sumRes.json.nudges.find((n) => n.kind === 'POINTS_NEAR_REWARD');
  assert.equal(pNudge1?.params?.pointsNeeded, 30);
  assert.equal(sumRes.json.rfm, undefined);
  assert.equal(sumRes.json.churn, undefined);
  assert.equal(sumRes.json.clv12mINR, undefined);
  assert.ok(!JSON.stringify(sumRes.json.nudges).includes('Rohan'));
  assert.ok(!JSON.stringify(sumRes.json.nudges).includes('Champions'));

  const c2Tok = signCustomer(c2);
  const sumC2 = await reqJson('/api/customer/loyalty/summary', c2Tok);
  assert.equal(sumC2.status, 200);
  assert.ok(!sumC2.json.nudges.some((n) => n.kind === 'POINTS_NEAR_REWARD'));
  const tNudge2 = sumC2.json.nudges.find((n) => n.kind === 'TIER_NEAR');
  assert.equal(tNudge2?.params?.amountINR, 900);

  // 2. BY_SEGMENT journey rewardAttach executes idempotently under retry
  process.env.JOURNEYS_ENABLED = 'true';
  process.env.WHATSAPP_ENABLED = 'true';
  const actorId = new mongoose.Types.ObjectId();
  await Customer.updateOne(
    { _id: c1._id },
    { $set: { lastVisitDate: new Date(Date.now() - 35 * 86_400_000), firstVisitDate: new Date(Date.now() - 60 * 86_400_000) } }
  );
  await updateMessagingSettings(
    rest._id.toString(),
    {
      messagingEnabled: true,
      monthlyBudgetINR: 5000,
      defaultHoldoutPercent: 0,
      dailyCapPerCustomer: 3,
      weeklyCapPerCustomer: 5,
      quietHours: { start: '04:00', end: '04:01' },
    },
    actorId.toString()
  );
  await setTemplateLanguageStatus({
    restaurantId: rest._id.toString(),
    key: 'WINBACK',
    lang: 'en',
    status: 'APPROVED',
    metaTemplateName: 'bhojantech_winback_en',
  });
  await recordCustomerConsent({
    restaurantId: rest._id,
    customerId: c1._id,
    channel: 'WHATSAPP',
    purpose: 'MARKETING',
    status: 'GRANTED',
    source: 'CUSTOMER_WEB',
    noticeVersion: 'v1',
  });

  const journey = await updateJourney(rest._id.toString(), 'WINBACK_30', {
    isEnabled: true,
    holdoutPercent: 0,
    rewardAttach: {
      type: 'BY_SEGMENT',
      config: {
        segmentMap: {
          Champions: { type: 'VOUCHER', config: { kind: 'FLAT', value: 250, voucherValidityDays: 14 } },
          default: { type: 'VOUCHER', config: { kind: 'FLAT', value: 50, voucherValidityDays: 14 } },
        },
      },
    },
  });

  const enrollment = await JourneyEnrollment.create({
    restaurantId: rest._id,
    journeyId: journey._id,
    journeyKey: 'WINBACK_30',
    customerId: c1._id,
    occurrenceKey: '2026-06-15',
    triggerPayload: { lastVisitAt: new Date(Date.now() - 35 * 86_400_000).toISOString() },
    status: 'SCHEDULED',
    scheduledFor: new Date(Date.now() - 1000),
  });

  let sendCount = 0;
  setWhatsAppSenderForTesting({
    async sendTemplate() {
      sendCount += 1;
      if (sendCount === 1) {
        return { success: false, errorCode: '131016', errorMessage: 'Service unavailable transient' };
      }
      return { success: true, metaMessageId: `wamid-${sendCount}` };
    },
  });

  // Set fixed quiet hours away from current IST hour so it's never quiet during test
  const istNow = new Date(Date.now() + 330 * 60_000);
  const qStartMin = (istNow.getUTCHours() * 60 + istNow.getUTCMinutes() + 180) % 1440;
  const qEndMin = (qStartMin + 60) % 1440;
  const fmt = (m) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
  await updateMessagingSettings(
    rest._id.toString(),
    { quietHours: { start: fmt(qStartMin), end: fmt(qEndMin) } },
    actorId.toString()
  );

  const sendNow = new Date(Date.now() + 1000);
  let threwErr = null;
  let res1 = null;
  try {
    res1 = await processJourneySend(enrollment._id.toString(), { attemptNumber: 1, maxAttempts: 3, now: sendNow });
  } catch (err) {
    threwErr = err;
  }
  assert.ok(threwErr, `Expected transient error throw on attempt 1, got: ${JSON.stringify(res1)}`);
  const res2 = await processJourneySend(enrollment._id.toString(), {
    attemptNumber: 2,
    maxAttempts: 3,
    now: sendNow,
  });
  assert.equal(res2.status, 'SENT');

  const vouchers = await RewardVoucher.find({ restaurantId: rest._id, customerId: c1._id }).lean();
  assert.equal(vouchers.length, 1);
  assert.equal(vouchers[0].templateSnapshot.value, 250); // Matched 'Champions'
});
