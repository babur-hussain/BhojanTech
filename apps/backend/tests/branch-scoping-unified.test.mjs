import assert from 'node:assert/strict';
import http from 'node:http';
import test, { after, before, beforeEach } from 'node:test';
import express from 'express';
import mongoose from 'mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server';

process.env.NODE_ENV = 'test';
process.env.JOURNEYS_ENABLED = 'true';
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-jwt-secret-key-min-32-chars-123456';
process.env.ENCRYPTION_KEY =
  process.env.ENCRYPTION_KEY || '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
process.env.GIFTCARD_HMAC_SECRET = process.env.GIFTCARD_HMAC_SECRET || 'test-giftcard-hmac-secret-1234567890';
process.env.GIFTCARD_REVEAL_KEY = process.env.GIFTCARD_REVEAL_KEY || 'test-giftcard-reveal-key-separate-987654';

const { UserRole, Permission, DEFAULT_ROLE_PERMISSIONS } = await import('@restaurant/types');
const { redis } = await import('../dist/config/redis.js');
const { Restaurant } = await import('../dist/models/Restaurant.js');
const { Branch } = await import('../dist/models/Branch.js');
const { User } = await import('../dist/models/User.js');
const { Customer } = await import('../dist/models/Customer.js');
const { CustomerMetrics } = await import('../dist/models/CustomerMetrics.js');
const { Order } = await import('../dist/models/Order.js');
const { Invoice } = await import('../dist/models/Invoice.js');
const { LoyaltySettings } = await import('../dist/models/LoyaltySettings.js');
const { LoyaltyTransaction } = await import('../dist/models/LoyaltyTransaction.js');
const { LoyaltyIncident } = await import('../dist/models/LoyaltyIncident.js');
const { RewardVoucher } = await import('../dist/models/RewardVoucher.js');
const { Coupon } = await import('../dist/models/Coupon.js');
const { CouponRedemption } = await import('../dist/models/CouponRedemption.js');
const { Wallet } = await import('../dist/models/Wallet.js');
const { WalletTopup } = await import('../dist/models/WalletTopup.js');
const { GiftCard } = await import('../dist/models/GiftCard.js');
const { MessageLog } = await import('../dist/models/MessageLog.js');
const { Alert } = await import('../dist/models/Alert.js');
const { generateTokens } = await import('../dist/utils/jwt.js');
const { stopLoyaltyEventWorker } = await import('../dist/services/loyaltyEngine/events.js');
const { stopAwardsWorker } = await import('../dist/services/rewardEngine/awardsQueue.js');
const { stopMessagingWorkers } = await import('../dist/services/messaging/index.js');

const unwrap = (m) => m?.default?.default || m?.default || m;
const loyaltyRoutes = unwrap(await import('../dist/routes/loyalty.routes.js'));
const rewardRoutes = unwrap(await import('../dist/routes/reward.routes.js'));
const voucherRoutes = unwrap(await import('../dist/routes/voucher.routes.js'));
const couponRoutes = unwrap(await import('../dist/routes/coupon.routes.js'));
const walletRoutes = unwrap(await import('../dist/routes/wallet.routes.js'));
const giftcardRoutes = unwrap(await import('../dist/routes/giftcard.routes.js'));
const messagingRoutes = unwrap(await import('../dist/routes/messaging.routes.js'));
const insightsRoutes = unwrap(await import('../dist/routes/insights.routes.js'));
const customerRoutes = unwrap(await import('../dist/routes/customer.routes.js'));

let replSet;
let server;
let baseUrl;

function signUser(user, permsOverride) {
  const perms = permsOverride || DEFAULT_ROLE_PERMISSIONS[user.role] || [];
  return generateTokens({
    userId: user._id.toString(),
    name: user.name,
    role: user.role,
    restaurantId: user.restaurantId.toString(),
    ...(user.branchId ? { branchId: user.branchId.toString() } : {}),
    ...(user.accessibleBranches?.length
      ? { accessibleBranches: user.accessibleBranches.map((b) => b.toString()) }
      : {}),
    permissions: perms,
  }).accessToken;
}

async function reqJson(path, token) {
  const res = await fetch(`${baseUrl}${path}`, {
    headers: { Authorization: `Bearer ${token}` },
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
  app.use('/api/loyalty', loyaltyRoutes);
  app.use('/api/rewards', rewardRoutes);
  app.use('/api/vouchers', voucherRoutes);
  app.use('/api/coupons', couponRoutes);
  app.use('/api/wallet', walletRoutes);
  app.use('/api/giftcards', giftcardRoutes);
  app.use('/api/messaging', messagingRoutes);
  app.use('/api/insights', insightsRoutes);
  app.use('/api/customers', customerRoutes);

  await new Promise((resolve) => {
    server = http.createServer(app);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      baseUrl = `http://127.0.0.1:${addr.port}`;
      resolve();
    });
  });
});

after(async () => {
  await stopLoyaltyEventWorker().catch(() => {});
  await stopAwardsWorker().catch(() => {});
  await stopMessagingWorkers().catch(() => {});
  if (server) await new Promise((r) => server.close(r));
  await mongoose.disconnect().catch(() => {});
  if (replSet) await replSet.stop().catch(() => {});
  if (redis && typeof redis.quit === 'function') {
    await redis.quit().catch(() => {});
  }
});

beforeEach(async () => {
  const collections = Object.values(mongoose.connection.collections);
  for (const col of collections) {
    await col.deleteMany({});
  }
});

test('Loyalty Club endpoints filter accurately by branchId and enforce allowed-branch & tenant isolation', async () => {
  const ownerId = new mongoose.Types.ObjectId();
  const rest1 = await Restaurant.create({ name: 'Rest One', address: 'A', phone: '9800000010', ownerId });
  const rest2 = await Restaurant.create({ name: 'Rest Two', address: 'B', phone: '9800000020', ownerId });

  const branchA = await Branch.create({
    restaurantId: rest1._id,
    name: 'Branch A',
    address: 'Road A',
    city: 'BLR',
    pincode: '560001',
    phone: '9800000011',
    invoicePrefix: 'BA',
  });
  const branchB = await Branch.create({
    restaurantId: rest1._id,
    name: 'Branch B',
    address: 'Road B',
    city: 'BLR',
    pincode: '560002',
    phone: '9800000012',
    invoicePrefix: 'BB',
  });
  const branchOtherRest = await Branch.create({
    restaurantId: rest2._id,
    name: 'Rest 2 Branch',
    address: 'Road C',
    city: 'DEL',
    pincode: '110001',
    phone: '9800000021',
    invoicePrefix: 'R2',
  });

  await LoyaltySettings.create({ restaurantId: rest1._id, isEnabled: true, pointsPerRupeeRedemption: 1 });

  const owner = await User.create({
    restaurantId: rest1._id,
    firebaseUid: 'uid-owner-1',
    name: 'Owner 1',
    email: 'owner1@test.local',
    role: UserRole.OWNER,
  });
  const branchMgrA = await User.create({
    restaurantId: rest1._id,
    firebaseUid: 'uid-bm-a',
    name: 'Branch Mgr A',
    email: 'bma@test.local',
    role: UserRole.BRANCH_MANAGER,
    accessibleBranches: [branchA._id],
  });
  const rest2Owner = await User.create({
    restaurantId: rest2._id,
    firebaseUid: 'uid-owner-2',
    name: 'Owner 2',
    email: 'owner2@test.local',
    role: UserRole.OWNER,
  });

  const now = new Date();
  const custA = await Customer.create({
    restaurantId: rest1._id,
    name: 'Asha Branch A',
    phone: '9876543210',
    loyaltyPoints: 300,
    tier: 'GOLD',
    segment: 'VIP',
    referralCode: 'REF_A',
    firstVisitDate: now,
    lastVisitDate: now,
    consentState: { WHATSAPP: { MARKETING: 'GRANTED' } },
  });
  const custB = await Customer.create({
    restaurantId: rest1._id,
    name: 'Bala Branch B',
    phone: '9876543299',
    loyaltyPoints: 150,
    tier: 'SILVER',
    segment: 'LAPSED',
    referralCode: 'REF_B',
    firstVisitDate: now,
    lastVisitDate: now,
    consentState: { WHATSAPP: { MARKETING: 'WITHDRAWN' } },
  });

  await CustomerMetrics.create([
    {
      restaurantId: rest1._id,
      customerId: custA._id,
      firstOrderAt: now,
      lastOrderAt: now,
      orderCount: 5,
      totalSpendINR: 5000,
      aovINR: 1000,
      rfm: { r: 5, f: 5, m: 5, segment: 'Champions' },
      churn: { score: 10, level: 'LOW', expectedNextVisitAt: now },
      clv12mINR: 12000,
    },
    {
      restaurantId: rest1._id,
      customerId: custB._id,
      firstOrderAt: now,
      lastOrderAt: now,
      orderCount: 2,
      totalSpendINR: 1200,
      aovINR: 600,
      rfm: { r: 1, f: 2, m: 2, segment: 'At Risk' },
      churn: { score: 80, level: 'HIGH', expectedNextVisitAt: now },
      clv12mINR: 2000,
    },
  ]);

  const ordA = await Order.create({
    restaurantId: rest1._id,
    branchId: branchA._id,
    tableId: new mongoose.Types.ObjectId(),
    tableNumber: 'T1',
    waiterId: owner._id,
    waiterName: 'Owner',
    customerPhone: '9876543210',
    totalAmountINR: 1000,
    status: 'PAID',
    items: [{ name: 'Dosa', quantity: 2, priceAtOrderTime: 500, gstSlab: 5, sentToKitchen: true }],
  });
  const ordB = await Order.create({
    restaurantId: rest1._id,
    branchId: branchB._id,
    tableId: new mongoose.Types.ObjectId(),
    tableNumber: 'T2',
    waiterId: owner._id,
    waiterName: 'Owner',
    customerPhone: '9876543299',
    totalAmountINR: 600,
    status: 'PAID',
    items: [{ name: 'Idli', quantity: 2, priceAtOrderTime: 300, gstSlab: 5, sentToKitchen: true }],
  });

  const invA = await Invoice.create({
    restaurantId: rest1._id,
    branchId: branchA._id,
    orderId: ordA._id,
    invoiceNumber: 'BA-001',
    dailySequence: 1,
    tableNumber: 'T1',
    waiterName: 'Owner',
    orderType: 'DINE_IN',
    lineItems: [{ name: 'Dosa', quantity: 2, unitPrice: 500, gstSlab: 5, lineTotal: 1000 }],
    subtotalINR: 1000,
    totalGSTINR: 0,
    grandTotalINR: 1000,
    amountPaidINR: 1000,
    customerPhone: '9876543210',
    paymentMode: 'CASH',
  });
  const invB = await Invoice.create({
    restaurantId: rest1._id,
    branchId: branchB._id,
    orderId: ordB._id,
    invoiceNumber: 'BB-001',
    dailySequence: 1,
    tableNumber: 'T2',
    waiterName: 'Owner',
    orderType: 'DINE_IN',
    lineItems: [{ name: 'Idli', quantity: 2, unitPrice: 300, gstSlab: 5, lineTotal: 600 }],
    subtotalINR: 600,
    totalGSTINR: 0,
    grandTotalINR: 600,
    amountPaidINR: 600,
    customerPhone: '9876543299',
    paymentMode: 'CASH',
  });

  await LoyaltyTransaction.create([
    {
      restaurantId: rest1._id,
      customerId: custA._id,
      orderId: ordA._id,
      type: 'EARNED',
      points: 200,
      balanceBefore: 100,
      balanceAfter: 300,
      description: 'Order A',
    },
    {
      restaurantId: rest1._id,
      customerId: custB._id,
      orderId: ordB._id,
      type: 'EARNED',
      points: 50,
      balanceBefore: 100,
      balanceAfter: 150,
      description: 'Order B',
    },
  ]);

  await LoyaltyIncident.create([
    {
      restaurantId: rest1._id,
      customerId: custA._id,
      orderId: ordA._id,
      kind: 'LOYALTY_SHORTFALL',
      shortfallPoints: 10,
      shortfallINR: 10,
      status: 'OPEN',
    },
    {
      restaurantId: rest1._id,
      customerId: custB._id,
      orderId: ordB._id,
      kind: 'LOYALTY_SHORTFALL',
      shortfallPoints: 20,
      shortfallINR: 20,
      status: 'OPEN',
    },
  ]);

  await RewardVoucher.create([
    {
      restaurantId: rest1._id,
      customerId: custA._id,
      source: 'MANUAL',
      code: 'VCH_A1',
      status: 'ISSUED',
      templateSnapshot: { name: 'Free Coffee', kind: 'FLAT', value: 100 },
      issuedAt: now,
      expiresAt: new Date(Date.now() + 10 * 86400_000),
    },
    {
      restaurantId: rest1._id,
      customerId: custB._id,
      source: 'MANUAL',
      code: 'VCH_B1',
      status: 'ISSUED',
      templateSnapshot: { name: 'Free Dessert', kind: 'FLAT', value: 120 },
      issuedAt: now,
      expiresAt: new Date(Date.now() + 10 * 86400_000),
    },
  ]);

  const couponA = await Coupon.create({
    restaurantId: rest1._id,
    name: 'Branch A Special',
    code: 'BRANCHAROCKS',
    codeMode: 'SHARED',
    type: 'FLAT',
    value: 100,
    branchIds: [branchA._id],
  });
  await CouponRedemption.create([
    {
      restaurantId: rest1._id,
      couponId: couponA._id,
      customerId: custA._id,
      orderId: ordA._id,
      invoiceId: invA._id,
      channel: 'POS',
      discountINR: 100,
      status: 'APPLIED',
      idempotencyKey: 'cr_a1',
    },
    {
      restaurantId: rest1._id,
      couponId: couponA._id,
      customerId: custB._id,
      orderId: ordB._id,
      invoiceId: invB._id,
      channel: 'POS',
      discountINR: 250,
      status: 'APPLIED',
      idempotencyKey: 'cr_b1',
    },
  ]);

  await Wallet.create([
    { restaurantId: rest1._id, customerId: custA._id, paidPaise: 50000, giftPaise: 0, bonusPaise: 0, heldPaise: 0 },
    { restaurantId: rest1._id, customerId: custB._id, paidPaise: 90000, giftPaise: 0, bonusPaise: 0, heldPaise: 0 },
  ]);
  await WalletTopup.create([
    {
      restaurantId: rest1._id,
      branchId: branchA._id,
      customerId: custA._id,
      amountPaise: 50000,
      bonusPaise: 0,
      method: 'CASH',
      status: 'SUCCEEDED',
      idempotencyKey: 'wt_a1',
    },
    {
      restaurantId: rest1._id,
      branchId: branchB._id,
      customerId: custB._id,
      amountPaise: 90000,
      bonusPaise: 0,
      method: 'CASH',
      status: 'SUCCEEDED',
      idempotencyKey: 'wt_b1',
    },
  ]);
  await GiftCard.create([
    {
      restaurantId: rest1._id,
      branchId: branchA._id,
      codeHash: 'hash_a1',
      codeLast4: '1111',
      faceValuePaise: 50000,
      balancePaise: 50000,
      status: 'ACTIVE',
      purchaseChannel: 'POS',
      recipient: { name: 'Asha', phone: '9876543210' },
      expiresAt: new Date(Date.now() + 90 * 86400_000),
      idempotencyKey: 'gc_a1',
    },
    {
      restaurantId: rest1._id,
      branchId: branchB._id,
      codeHash: 'hash_b1',
      codeLast4: '2222',
      faceValuePaise: 80000,
      balancePaise: 80000,
      status: 'ACTIVE',
      purchaseChannel: 'POS',
      recipient: { name: 'Bala', phone: '9876543299' },
      expiresAt: new Date(Date.now() + 90 * 86400_000),
      idempotencyKey: 'gc_b1',
    },
  ]);

  await MessageLog.create([
    {
      restaurantId: rest1._id,
      customerId: custA._id,
      phoneMasked: '******3210',
      source: 'JOURNEY',
      category: 'MARKETING',
      channel: 'WHATSAPP',
      status: 'DELIVERED',
      estimatedCostINR: 1.5,
    },
    {
      restaurantId: rest1._id,
      customerId: custB._id,
      phoneMasked: '******3299',
      source: 'JOURNEY',
      category: 'MARKETING',
      channel: 'WHATSAPP',
      status: 'DELIVERED',
      estimatedCostINR: 2.5,
    },
  ]);

  await Alert.create([
    {
      restaurantId: rest1._id,
      kind: 'HIGH_DISCOUNT',
      subject: { type: 'BRANCH', id: branchA._id.toString(), label: 'Branch A' },
      window: { days: 7, endDate: '2026-12-19' },
      metrics: { count: 5 },
      peerBaseline: { median: 1, mad: 0.5, peerCount: 2, comparisonMode: 'PEERS' },
      score: 4.1,
      summary: 'Branch A alert',
      status: 'OPEN',
    },
    {
      restaurantId: rest1._id,
      kind: 'HIGH_DISCOUNT',
      subject: { type: 'BRANCH', id: branchB._id.toString(), label: 'Branch B' },
      window: { days: 7, endDate: '2026-12-19' },
      metrics: { count: 8 },
      peerBaseline: { median: 1, mad: 0.5, peerCount: 2, comparisonMode: 'PEERS' },
      score: 5.2,
      summary: 'Branch B alert',
      status: 'OPEN',
    },
  ]);

  const ownerTok = signUser(owner);
  const bmNoExportPerms = [
    Permission.LOYALTY_MANAGE,
    Permission.COUPON_MANAGE,
    Permission.WALLET_MANAGE,
    Permission.MARKETING_MANAGE,
    Permission.ANALYTICS_VIEW,
    Permission.CUSTOMER_VIEW,
  ];
  const bmATok = signUser(branchMgrA, bmNoExportPerms);
  const rest2Tok = signUser(rest2Owner);

  // 1. Loyalty overview & incidents scoped to Branch A
  const loyAll = await reqJson('/api/loyalty/overview?range=30d', ownerTok);
  assert.equal(loyAll.status, 200);
  assert.equal(loyAll.json.pointsIssued, 250);
  assert.equal(loyAll.json.openIncidents, 2);

  const loyA = await reqJson(`/api/loyalty/overview?range=30d&branchId=${branchA._id}`, ownerTok);
  assert.equal(loyA.status, 200);
  assert.equal(loyA.json.pointsIssued, 200);
  assert.equal(loyA.json.openIncidents, 1);

  const incA = await reqJson(`/api/loyalty/incidents?status=OPEN&branchId=${branchA._id}`, ownerTok);
  assert.equal(incA.status, 200);
  assert.equal(incA.json.incidents.length, 1);

  // 2. Rewards overview & vouchers scoped to Branch A
  const rewA = await reqJson(`/api/rewards/overview?range=30d&branchId=${branchA._id}`, ownerTok);
  assert.equal(rewA.status, 200);
  assert.equal(rewA.json.vouchersIssued, 1);

  const vchA = await reqJson(`/api/vouchers?branchId=${branchA._id}`, ownerTok);
  assert.equal(vchA.status, 200);
  assert.equal(vchA.json.vouchers.length, 1);
  assert.equal(vchA.json.vouchers[0].code, 'VCH_A1');

  // 3. Coupons overview scoped to Branch A
  const coupA = await reqJson(`/api/coupons/overview?range=30d&branchId=${branchA._id}`, ownerTok);
  assert.equal(coupA.status, 200);
  assert.equal(coupA.json.redemptionsCount, 1);
  assert.equal(coupA.json.totalDiscountINR, 100);

  // 4. Wallet overview, customers, giftcards scoped to Branch A
  const walA = await reqJson(`/api/wallet/overview?range=30d&branchId=${branchA._id}`, ownerTok);
  assert.equal(walA.status, 200);
  assert.equal(walA.json.topupsTotalINR, 500);
  assert.equal(walA.json.liability.paidINR, 500);

  const walCustA = await reqJson(`/api/wallet/customers?branchId=${branchA._id}`, ownerTok);
  assert.equal(walCustA.status, 200);
  assert.equal(walCustA.json.wallets.length, 1);

  const gcA = await reqJson(`/api/giftcards?branchId=${branchA._id}`, ownerTok);
  assert.equal(gcA.status, 200);
  assert.equal(gcA.json.giftCards.length, 1);
  assert.equal(gcA.json.giftCards[0].codeLast4, '1111');

  // 5. Messaging overview scoped to Branch A
  const msgA = await reqJson(`/api/messaging/overview?range=30d&branchId=${branchA._id}`, ownerTok);
  assert.equal(msgA.status, 200);
  assert.equal(msgA.json.statusCounts.DELIVERED, 1);
  assert.equal(msgA.json.totalCostINR, 1.5);

  // 6. Insights alerts scoped to Branch A
  const alertsA = await reqJson(`/api/insights/alerts?status=OPEN&branchId=${branchA._id}`, ownerTok);
  assert.equal(alertsA.status, 200);
  assert.equal(alertsA.json.items.length, 1);
  assert.equal(alertsA.json.items[0].summary, 'Branch A alert');

  // 7. Customer directory filters + branch isolation + phone masking
  const dirBM = await reqJson('/api/customers?mode=directory&maskPhones=1', bmATok);
  assert.equal(dirBM.status, 200);
  assert.equal(dirBM.json.customers.length, 1);
  assert.equal(dirBM.json.customers[0].name, 'Asha Branch A');
  assert.match(dirBM.json.customers[0].phone, /\*+3210$/);
  assert.notEqual(dirBM.json.customers[0].phone, '9876543210');

  const dirOwner = await reqJson(
    `/api/customers?mode=directory&maskPhones=1&rfmSegment=At%20Risk&risk=HIGH&consent=WA_MARKETING_WITHDRAWN&branchId=${branchB._id}`,
    ownerTok
  );
  assert.equal(dirOwner.status, 200);
  assert.equal(dirOwner.json.customers.length, 1);
  assert.equal(dirOwner.json.customers[0].phone, '9876543299'); // Owner unmasked

  // 8. Unauthorized branch & cross-restaurant enforcement (403)
  assert.equal((await reqJson(`/api/loyalty/overview?branchId=${branchB._id}`, bmATok)).status, 403);
  assert.equal((await reqJson(`/api/rewards/overview?branchId=${branchB._id}`, bmATok)).status, 403);
  assert.equal((await reqJson(`/api/coupons/overview?branchId=${branchB._id}`, bmATok)).status, 403);
  assert.equal((await reqJson(`/api/wallet/overview?branchId=${branchB._id}`, bmATok)).status, 403);
  assert.equal((await reqJson(`/api/messaging/overview?branchId=${branchB._id}`, bmATok)).status, 403);
  assert.equal((await reqJson(`/api/insights/overview?branchId=${branchB._id}`, bmATok)).status, 403);
  assert.equal((await reqJson(`/api/customers?branchId=${branchB._id}`, bmATok)).status, 403);

  // Owner probing another restaurant's branchId -> 403
  assert.equal((await reqJson(`/api/loyalty/overview?branchId=${branchOtherRest._id}`, ownerTok)).status, 403);
  assert.equal((await reqJson(`/api/insights/overview?branchId=${branchOtherRest._id}`, ownerTok)).status, 403);
  // Rest 2 owner probing Rest 1 branchId -> 403
  assert.equal((await reqJson(`/api/wallet/overview?branchId=${branchA._id}`, rest2Tok)).status, 403);
});
