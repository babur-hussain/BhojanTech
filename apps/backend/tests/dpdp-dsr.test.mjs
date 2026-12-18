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

const { UserRole, DEFAULT_ROLE_PERMISSIONS } = await import('@restaurant/types');
const { redis } = await import('../dist/config/redis.js');
const { generateTokens } = await import('../dist/utils/jwt.js');

const { Restaurant } = await import('../dist/models/Restaurant.js');
const { Branch } = await import('../dist/models/Branch.js');
const { User } = await import('../dist/models/User.js');
const { Customer, computePhoneHash } = await import('../dist/models/Customer.js');
const { CustomerConsent } = await import('../dist/models/CustomerConsent.js');
const { CustomerMetrics } = await import('../dist/models/CustomerMetrics.js');
const { LoyaltySettings } = await import('../dist/models/LoyaltySettings.js');
const { LoyaltyHold } = await import('../dist/models/LoyaltyHold.js');
const { LoyaltyTransaction } = await import('../dist/models/LoyaltyTransaction.js');
const { LoyaltyLot } = await import('../dist/models/LoyaltyLot.js');
const { RewardVoucher } = await import('../dist/models/RewardVoucher.js');
const { Order } = await import('../dist/models/Order.js');
const { Invoice } = await import('../dist/models/Invoice.js');
const { Wallet } = await import('../dist/models/Wallet.js');
const { WalletSettings } = await import('../dist/models/WalletSettings.js');
const { WalletHold } = await import('../dist/models/WalletHold.js');
const { WalletRefundRequest } = await import('../dist/models/WalletRefundRequest.js');
const { MessageLog } = await import('../dist/models/MessageLog.js');
const { MessageSuppression } = await import('../dist/models/MessageSuppression.js');
const { Journey } = await import('../dist/models/Journey.js');
const { JourneyEnrollment } = await import('../dist/models/JourneyEnrollment.js');
const { AuditLog } = await import('../dist/models/AuditLog.js');

const { applyBucketCredit } = await import('../dist/services/walletService/core.js');
const { createLotAndCredit } = await import('../dist/services/loyaltyEngine/lots.js');
const { checkCustomerCanSend, recordCustomerConsent } = await import('../dist/services/messaging/consent.js');
const { stopLoyaltyEventWorker } = await import('../dist/services/loyaltyEngine/events.js');
const { stopAwardsWorker } = await import('../dist/services/rewardEngine/awardsQueue.js');
const { stopMessagingWorkers } = await import('../dist/services/messaging/queue.js');
const { errorHandler } = await import('../dist/middleware/error.middleware.js');

function unwrapRouter(mod) {
  if (typeof mod === 'function') return mod;
  if (typeof mod?.default === 'function') return mod.default;
  if (typeof mod?.default?.default === 'function') return mod.default.default;
  throw new Error('Could not unwrap router');
}

const customerRoutes = unwrapRouter(await import('../dist/routes/customer.routes.js'));

let replSet;
let server;
let baseUrl;
const T0 = new Date('2026-06-15T10:00:00.000Z');

async function reqJson(method, path, { token, body } = {}) {
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      ...(body ? { 'Content-Type': 'application/json' } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const text = await res.text();
  return { status: res.status, json: text ? JSON.parse(text) : null };
}

async function seedFixture() {
  const ownerId = new mongoose.Types.ObjectId();
  const restA = await Restaurant.create({
    name: 'DPDP Bistro A',
    address: '10 Main St',
    phone: '9800003300',
    ownerId,
    isActive: true,
    plan: 'PRO',
  });
  const branchA = await Branch.create({
    restaurantId: restA._id,
    name: 'Branch A',
    address: '10 Main St',
    city: 'Mumbai',
    pincode: '400001',
    phone: '9800003301',
    invoicePrefix: 'DPA',
    isActive: true,
  });
  const restB = await Restaurant.create({
    name: 'Other Tenant B',
    address: '20 Other Rd',
    phone: '9800004400',
    ownerId: new mongoose.Types.ObjectId(),
    isActive: true,
    plan: 'PRO',
  });

  const ownerA = await User.create({
    _id: ownerId,
    restaurantId: restA._id,
    branchId: branchA._id,
    firebaseUid: `uid-owner-${Date.now()}-${Math.random()}`,
    name: 'Owner A',
    email: `owner-a-${Date.now()}@test.com`,
    role: UserRole.OWNER,
    permissions: DEFAULT_ROLE_PERMISSIONS[UserRole.OWNER],
    isActive: true,
  });
  const waiterA = await User.create({
    restaurantId: restA._id,
    branchId: branchA._id,
    firebaseUid: `uid-waiter-${Date.now()}-${Math.random()}`,
    name: 'Waiter A',
    email: `waiter-a-${Date.now()}@test.com`,
    role: UserRole.WAITER,
    permissions: DEFAULT_ROLE_PERMISSIONS[UserRole.WAITER],
    isActive: true,
  });
  const ownerB = await User.create({
    restaurantId: restB._id,
    firebaseUid: `uid-owner-b-${Date.now()}-${Math.random()}`,
    name: 'Owner B',
    email: `owner-b-${Date.now()}@test.com`,
    role: UserRole.OWNER,
    permissions: DEFAULT_ROLE_PERMISSIONS[UserRole.OWNER],
    isActive: true,
  });

  await LoyaltySettings.create({ restaurantId: restA._id, isEnabled: true });
  await WalletSettings.create({ restaurantId: restA._id, walletEnabled: true, giftCardsEnabled: true });

  const custA1 = await Customer.create({
    restaurantId: restA._id,
    name: 'Priya Sharma',
    phone: '9876543211',
    email: 'priya@example.com',
    dob: new Date('1994-05-12T00:00:00.000Z'),
    birthdayMonth: 5,
    referralCode: `PR${Date.now().toString(36).toUpperCase().slice(-5)}A1`,
    firstVisitDate: T0,
    lastVisitDate: T0,
    totalVisits: 2,
    totalSpend: 900,
    smsOptIn: true,
    whatsappOptIn: true,
  });
  const custA2 = await Customer.create({
    restaurantId: restA._id,
    name: 'Rohan Verma',
    phone: '9876543222',
    email: 'rohan@example.com',
    referralCode: `RV${Date.now().toString(36).toUpperCase().slice(-5)}A2`,
    firstVisitDate: T0,
    lastVisitDate: T0,
  });
  const custB1 = await Customer.create({
    restaurantId: restB._id,
    name: 'Other Tenant Guest',
    phone: '9876543211',
    referralCode: `OB${Date.now().toString(36).toUpperCase().slice(-5)}B1`,
    firstVisitDate: T0,
    lastVisitDate: T0,
  });

  return {
    restAId: restA._id.toString(),
    branchAId: branchA._id.toString(),
    restBId: restB._id.toString(),
    ownerAId: ownerA._id.toString(),
    ownerAToken: generateTokens({
      userId: ownerA._id.toString(),
      restaurantId: restA._id.toString(),
      branchId: branchA._id.toString(),
      role: UserRole.OWNER,
      permissions: DEFAULT_ROLE_PERMISSIONS[UserRole.OWNER],
    }).accessToken,
    waiterAToken: generateTokens({
      userId: waiterA._id.toString(),
      restaurantId: restA._id.toString(),
      branchId: branchA._id.toString(),
      role: UserRole.WAITER,
      permissions: DEFAULT_ROLE_PERMISSIONS[UserRole.WAITER],
    }).accessToken,
    ownerBToken: generateTokens({
      userId: ownerB._id.toString(),
      restaurantId: restB._id.toString(),
      role: UserRole.OWNER,
      permissions: DEFAULT_ROLE_PERMISSIONS[UserRole.OWNER],
    }).accessToken,
    custA1,
    custA2,
    custB1,
  };
}

before(async () => {
  replSet = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
  await mongoose.connect(replSet.getUri());
  await Promise.all([Customer.init(), MessageSuppression.init(), CustomerMetrics.init()]);

  const app = express();
  app.use(express.json());
  app.use('/api/customers', customerRoutes);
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
});

test('DPDP Data Export: strict single-customer isolation, complete modules, tenant isolation, permissions, and AuditLog', async () => {
  const f = await seedFixture();

  // Populate A1 vs A2 vs B1
  await recordCustomerConsent({
    restaurantId: f.restAId,
    customerId: f.custA1._id,
    channel: 'WHATSAPP',
    purpose: 'MARKETING',
    status: 'GRANTED',
    source: 'POS',
    at: T0,
  });
  await recordCustomerConsent({
    restaurantId: f.restAId,
    customerId: f.custA2._id,
    channel: 'WHATSAPP',
    purpose: 'MARKETING',
    status: 'GRANTED',
    source: 'POS',
    at: T0,
  });
  await createLotAndCredit({
    restaurantId: f.restAId,
    customerId: f.custA1._id,
    points: 120,
    txType: 'EARNED',
    lotSource: 'EARN',
    description: 'Priya points',
    expiresAt: new Date(T0.getTime() + 30 * 86_400_000),
    idempotencyKey: 'a1-pts',
    now: T0,
  });
  await createLotAndCredit({
    restaurantId: f.restAId,
    customerId: f.custA2._id,
    points: 500,
    txType: 'EARNED',
    lotSource: 'EARN',
    description: 'Rohan points',
    expiresAt: new Date(T0.getTime() + 30 * 86_400_000),
    idempotencyKey: 'a2-pts',
    now: T0,
  });
  await applyBucketCredit({
    restaurantId: f.restAId,
    customerId: f.custA1._id,
    paidDelta: 25000,
    txType: 'TOPUP',
    channel: 'POS',
    idempotencyKey: 'a1-w',
    reason: 'Topup',
    now: T0,
  });
  const ordA1 = await Order.create({
    restaurantId: f.restAId,
    branchId: f.branchAId,
    customerPhone: '9876543211',
    customerName: 'Priya Sharma',
    isOnlineOrder: true,
    items: [{ name: 'Dosa', quantity: 1, priceAtOrderTime: 200, gstSlab: 5 }],
    totalAmountINR: 200,
    paymentStatus: 'PAID',
    status: 'PAID',
  });
  await Invoice.create({
    restaurantId: f.restAId,
    branchId: f.branchAId,
    orderId: ordA1._id,
    invoiceNumber: 'INV-A1',
    waiterName: 'Self',
    subtotalINR: 200,
    totalGSTINR: 10,
    roundOff: 0,
    grandTotalINR: 210,
    paymentMode: 'UPI',
    amountPaidINR: 210,
    changeINR: 0,
    totalInWords: 'Two hundred ten',
    totalInWordHindi: 'Two hundred ten',
    dailySequence: 1,
    customerPhone: '9876543211',
    customerName: 'Priya Sharma',
  });
  // Invoice for A2 MUST NOT appear in A1's export
  await Invoice.create({
    restaurantId: f.restAId,
    branchId: f.branchAId,
    orderId: new mongoose.Types.ObjectId(),
    invoiceNumber: 'INV-A2',
    waiterName: 'Self',
    subtotalINR: 400,
    totalGSTINR: 20,
    roundOff: 0,
    grandTotalINR: 420,
    paymentMode: 'CASH',
    amountPaidINR: 420,
    changeINR: 0,
    totalInWords: 'Four twenty',
    totalInWordHindi: 'Four twenty',
    dailySequence: 2,
    customerPhone: '9876543222',
    customerName: 'Rohan Verma',
  });
  await MessageLog.create({
    restaurantId: f.restAId,
    customerId: f.custA1._id,
    source: 'JOURNEY',
    channel: 'WHATSAPP',
    category: 'MARKETING',
    templateKey: 'welcome_wa',
    phoneMasked: '******3211',
    status: 'DELIVERED',
  });
  await MessageLog.create({
    restaurantId: f.restAId,
    customerId: f.custA2._id,
    source: 'JOURNEY',
    channel: 'WHATSAPP',
    category: 'MARKETING',
    templateKey: 'secret_a2',
    phoneMasked: '******3222',
    status: 'SENT',
  });
  await CustomerMetrics.create({
    restaurantId: f.restAId,
    customerId: f.custA1._id,
    firstOrderAt: T0,
    lastOrderAt: T0,
    orderCount: 1,
    totalSpendINR: 210,
    aovINR: 210,
    rfm: { r: 5, f: 3, m: 3, segment: 'Potential Loyalist' },
    churn: { score: 15, level: 'LOW', expectedNextVisitAt: null },
    clv12mINR: 2100,
  });

  // Waiter lacking LOYALTY_MANAGE -> 403
  const forbidden = await reqJson('GET', `/api/customers/${f.custA1._id}/data-export`, {
    token: f.waiterAToken,
  });
  assert.equal(forbidden.status, 403);

  // Tenant B owner trying to export A1 -> 404
  const crossTenant = await reqJson('GET', `/api/customers/${f.custA1._id}/data-export`, {
    token: f.ownerBToken,
  });
  assert.equal(crossTenant.status, 404);

  // Owner A exports A1
  const ok = await reqJson('GET', `/api/customers/${f.custA1._id}/data-export`, {
    token: f.ownerAToken,
  });
  assert.equal(ok.status, 200);
  assert.equal(ok.json.profile.name, 'Priya Sharma');
  assert.equal(ok.json.profile.phone, '9876543211');
  assert.equal(ok.json.wallet.balancesINR.paidINR, 250);
  assert.equal(ok.json.points.transactions.length, 1);
  assert.equal(ok.json.points.transactions[0].description, 'Priya points');
  assert.equal(ok.json.ordersAndInvoicesSummary.invoices.length, 1);
  assert.equal(ok.json.ordersAndInvoicesSummary.invoices[0].invoiceNumber, 'INV-A1');
  assert.equal(ok.json.messageLogEntries.length, 1);
  assert.equal(ok.json.messageLogEntries[0].templateKey, 'welcome_wa');
  assert.equal(ok.json.insightsMetrics.rfm.segment, 'Potential Loyalist');

  const audit = await AuditLog.findOne({ restaurantId: f.restAId, action: 'CUSTOMER_DATA_EXPORT' });
  assert.ok(audit);
  assert.equal(String(audit.targetId), f.custA1._id.toString());
});

test('DPDP Anonymize: blocks on non-zero wallet balance, open holds/reservations, and unpaid orders', async () => {
  const f = await seedFixture();

  // Bad body validation
  const badBody = await reqJson('POST', `/api/customers/${f.custA1._id}/anonymize`, {
    token: f.ownerAToken,
    body: { reason: 'short', confirm: true },
  });
  assert.equal(badBody.status, 400);

  // 1) Non-zero wallet balance without refund -> 409
  await applyBucketCredit({
    restaurantId: f.restAId,
    customerId: f.custA1._id,
    paidDelta: 10000,
    txType: 'TOPUP',
    channel: 'POS',
    idempotencyKey: 'blk-w-1',
    reason: 'Bal',
    now: T0,
  });
  const blkWallet = await reqJson('POST', `/api/customers/${f.custA1._id}/anonymize`, {
    token: f.ownerAToken,
    body: { reason: 'Customer erasure request verified', confirm: true },
  });
  assert.equal(blkWallet.status, 409);
  assert.equal(blkWallet.json.errorCode, 'ANONYMIZE_BLOCKED');

  // Clear wallet for next blocker checks
  await Wallet.updateOne({ restaurantId: f.restAId, customerId: f.custA1._id }, { $set: { paidPaise: 0 } });

  // 2) Open hold -> 409
  const hold = await LoyaltyHold.create({
    restaurantId: f.restAId,
    customerId: f.custA1._id,
    orderId: new mongoose.Types.ObjectId(),
    points: 50,
    discountINR: 5,
    status: 'HELD',
    expiresAt: new Date(T0.getTime() + 600_000),
    idempotencyKey: 'blk-hold-1',
  });
  const blkHold = await reqJson('POST', `/api/customers/${f.custA1._id}/anonymize`, {
    token: f.ownerAToken,
    body: { reason: 'Customer erasure request verified', confirm: true },
  });
  assert.equal(blkHold.status, 409);
  await LoyaltyHold.deleteOne({ _id: hold._id });

  // 3) Unpaid open order -> 409
  await Order.create({
    restaurantId: f.restAId,
    branchId: f.branchAId,
    customerPhone: '9876543211',
    isOnlineOrder: true,
    items: [{ name: 'Idli', quantity: 1, priceAtOrderTime: 80, gstSlab: 5 }],
    totalAmountINR: 80,
    paymentStatus: 'PENDING',
    status: 'OPEN',
  });
  const blkOrder = await reqJson('POST', `/api/customers/${f.custA1._id}/anonymize`, {
    token: f.ownerAToken,
    body: { reason: 'Customer erasure request verified', confirm: true },
  });
  assert.equal(blkOrder.status, 409);
});

test('DPDP Anonymize: pseudonymizes PII, withdraws consent, suppresses phoneHash, keeps invoices/ledgers, is idempotent, and blocks messaging', async () => {
  const f = await seedFixture();
  const origPhone = '9876543211';
  const origPhoneHash = computePhoneHash(origPhone);

  await createLotAndCredit({
    restaurantId: f.restAId,
    customerId: f.custA1._id,
    points: 100,
    txType: 'EARNED',
    lotSource: 'EARN',
    description: 'Retained tx',
    expiresAt: new Date(T0.getTime() + 30 * 86_400_000),
    idempotencyKey: 'anon-pts-1',
    now: T0,
  });
  await Invoice.create({
    restaurantId: f.restAId,
    branchId: f.branchAId,
    orderId: new mongoose.Types.ObjectId(),
    invoiceNumber: 'INV-KEEP-1',
    waiterName: 'Self',
    subtotalINR: 200,
    totalGSTINR: 10,
    roundOff: 0,
    grandTotalINR: 210,
    paymentMode: 'CASH',
    amountPaidINR: 210,
    changeINR: 0,
    totalInWords: 'Two hundred ten',
    totalInWordHindi: 'Two hundred ten',
    dailySequence: 1,
    customerPhone: origPhone,
    customerName: 'Priya Sharma',
  });
  await CustomerMetrics.create({
    restaurantId: f.restAId,
    customerId: f.custA1._id,
    firstOrderAt: T0,
    lastOrderAt: T0,
    orderCount: 1,
    totalSpendINR: 210,
    aovINR: 210,
    rfm: { r: 5, f: 5, m: 5, segment: 'Champions' },
    churn: { score: 5, level: 'LOW', expectedNextVisitAt: null },
    clv12mINR: 1000,
  });
  const j = await Journey.create({
    restaurantId: f.restAId,
    key: 'winback_30',
    name: 'Winback',
    category: 'MARKETING',
    trigger: { kind: 'SCHEDULE', lapsedDays: 30 },
    templateKey: 'wb_v1',
    isEnabled: true,
  });
  await JourneyEnrollment.create({
    restaurantId: f.restAId,
    journeyId: j._id,
    journeyKey: 'winback_30',
    customerId: f.custA1._id,
    occurrenceKey: 'occ-anon-1',
    status: 'SCHEDULED',
    scheduledFor: T0,
  });

  // Allow via completed refund with bonus remainder
  const w = await Wallet.create({
    restaurantId: f.restAId,
    customerId: f.custA1._id,
    paidPaise: 0,
    giftPaise: 0,
    bonusPaise: 500,
    heldPaise: 0,
    status: 'ACTIVE',
  });
  await WalletRefundRequest.create({
    restaurantId: f.restAId,
    customerId: f.custA1._id,
    walletId: w._id,
    amountPaise: 10000,
    payoutMode: 'CASH',
    reason: 'Account closure refund',
    status: 'PAID',
    requestedBy: f.ownerAId,
    idempotencyKey: 'ref-done-1',
  });

  const anonRes = await reqJson('POST', `/api/customers/${f.custA1._id}/anonymize`, {
    token: f.ownerAToken,
    body: { reason: 'Customer submitted DPDP right to erasure', confirm: true },
  });
  assert.equal(anonRes.status, 200);
  assert.equal(anonRes.json.anonymized, true);
  assert.equal(anonRes.json.alreadyAnonymized, false);
  assert.ok(anonRes.json.retainedInvoicePiiFields.includes('Invoice.customerPhone'));

  const updatedCust = await Customer.findByPhone(f.restAId, origPhone);
  assert.equal(updatedCust, null);

  const rawUpdated = await Customer.findById(f.custA1._id);
  rawUpdated.decryptFieldsSync?.();
  assert.equal(rawUpdated.name, 'Anonymized Customer');
  assert.ok(rawUpdated.phone.startsWith('ANON_'));
  assert.ok(rawUpdated.referralCode.startsWith('ANON_'));
  assert.equal(rawUpdated.email, undefined);
  assert.equal(rawUpdated.dob, undefined);
  assert.equal(rawUpdated.isAnonymized, true);
  assert.equal(rawUpdated.smsOptIn, false);
  assert.equal(rawUpdated.whatsappOptIn, false);

  // Suppressions inserted for ORIGINAL phoneHash across WHATSAPP & SMS
  const supps = await MessageSuppression.find({ restaurantId: f.restAId, phoneHash: origPhoneHash }).lean();
  assert.equal(supps.length, 2);

  // CustomerMetrics deleted & scheduled journeys cancelled
  assert.equal(await CustomerMetrics.countDocuments({ restaurantId: f.restAId, customerId: f.custA1._id }), 0);
  const enr = await JourneyEnrollment.findOne({ restaurantId: f.restAId, customerId: f.custA1._id });
  assert.equal(enr.status, 'CANCELLED');

  // Invoices & ledgers RETAINED intact
  assert.equal(await Invoice.countDocuments({ restaurantId: f.restAId, invoiceNumber: 'INV-KEEP-1' }), 1);
  assert.equal(await LoyaltyTransaction.countDocuments({ restaurantId: f.restAId, customerId: f.custA1._id }), 1);

  // AuditLog created
  const audit = await AuditLog.findOne({ restaurantId: f.restAId, action: 'CUSTOMER_ANONYMIZED' });
  assert.ok(audit);

  // Messaging check NEVER allows reaching anonymized customer
  for (const ch of ['WHATSAPP', 'SMS']) {
    for (const purpose of ['MARKETING', 'LOYALTY_UPDATES', 'TRANSACTIONAL']) {
      const can = await checkCustomerCanSend({
        restaurantId: f.restAId,
        customer: rawUpdated,
        channel: ch,
        purpose,
      });
      assert.equal(can.allowed, false);
    }
  }

  // Idempotent second call succeeds cleanly
  const second = await reqJson('POST', `/api/customers/${f.custA1._id}/anonymize`, {
    token: f.ownerAToken,
    body: { reason: 'Customer submitted DPDP right to erasure', confirm: true },
  });
  assert.equal(second.status, 200);
  assert.equal(second.json.alreadyAnonymized, true);
});
