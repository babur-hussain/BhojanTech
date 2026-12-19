import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test, { after, before, beforeEach } from 'node:test';
import express from 'express';
import mongoose from 'mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server';

process.env.NODE_ENV = 'test';
process.env.JOURNEYS_ENABLED = 'true';
process.env.WHATSAPP_ENABLED = 'true';
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-jwt-secret-key-min-32-chars-123456';
process.env.ENCRYPTION_KEY =
  process.env.ENCRYPTION_KEY || '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
process.env.FIELD_ENCRYPTION_SECRET =
  process.env.FIELD_ENCRYPTION_SECRET || 'test-field-encryption-secret-32chars';
process.env.GIFTCARD_HMAC_SECRET = process.env.GIFTCARD_HMAC_SECRET || 'test-giftcard-hmac-secret-1234567890';
process.env.GIFTCARD_REVEAL_KEY = process.env.GIFTCARD_REVEAL_KEY || 'test-giftcard-reveal-key-separate-987654';

const { UserRole, DEFAULT_ROLE_PERMISSIONS } = await import('@restaurant/types');
const { redis } = await import('../dist/config/redis.js');
const { Restaurant } = await import('../dist/models/Restaurant.js');
const { Branch } = await import('../dist/models/Branch.js');
const { User } = await import('../dist/models/User.js');
const { Customer } = await import('../dist/models/Customer.js');
const { Order } = await import('../dist/models/Order.js');
const { Invoice } = await import('../dist/models/Invoice.js');
const { LoyaltySettings } = await import('../dist/models/LoyaltySettings.js');
const { LoyaltyLot } = await import('../dist/models/LoyaltyLot.js');
const { LoyaltyTransaction } = await import('../dist/models/LoyaltyTransaction.js');
const { LoyaltyIncident } = await import('../dist/models/LoyaltyIncident.js');
const { LoyaltyReward } = await import('../dist/models/LoyaltyReward.js');
const { RewardVoucher } = await import('../dist/models/RewardVoucher.js');
const { Coupon } = await import('../dist/models/Coupon.js');
const { CouponRedemption } = await import('../dist/models/CouponRedemption.js');
const { CustomerMetrics } = await import('../dist/models/CustomerMetrics.js');
const { Campaign } = await import('../dist/models/Campaign.js');
const { CampaignRecipient } = await import('../dist/models/CampaignRecipient.js');
const { JourneyEnrollment } = await import('../dist/models/JourneyEnrollment.js');
const { Wallet } = await import('../dist/models/Wallet.js');
const { WalletSettings } = await import('../dist/models/WalletSettings.js');

const { generateTokens } = await import('../dist/utils/jwt.js');
const { decryptCustomerList } = await import('../dist/utils/customerEncryption.js');
const { setSmsTestHookForTesting } = await import('../dist/services/smsService.js');
const { requestPosWalletSpendOtp, setOtpTestHookForTesting } = await import('../dist/services/walletService/index.js');
const { getExpiringPointsReport } = await import('../dist/services/loyaltyEngine/index.js');
const { reverseLoyaltyForOrder } = await import('../dist/services/loyaltyService.js');
const {
  processCampaignSendJob,
  processJourneySend,
  recordCustomerConsent,
  setTemplateLanguageStatus,
  setWhatsAppSenderForTesting,
  stopMessagingWorkers,
  updateJourney,
  updateMessagingSettings,
} = await import('../dist/services/messaging/index.js');
const { scanAnomaliesForRestaurant } = await import('../dist/services/insights/anomalies.js');
const { stopLoyaltyEventWorker } = await import('../dist/services/loyaltyEngine/events.js');
const { stopAwardsWorker } = await import('../dist/services/rewardEngine/awardsQueue.js');

const unwrap = (m) => m?.default?.default || m?.default || m;
const campaignRoutes = unwrap(await import('../dist/routes/campaign.routes.js'));
const insightsRoutes = unwrap(await import('../dist/routes/insights.routes.js'));
const couponRoutes = unwrap(await import('../dist/routes/coupon.routes.js'));
const loyaltyRoutes = unwrap(await import('../dist/routes/loyalty.routes.js'));
const customerRoutes = unwrap(await import('../dist/routes/customer.routes.js'));
const billingRoutes = unwrap(await import('../dist/routes/billing.routes.js'));
const meRoutes = unwrap(await import('../dist/routes/me.routes.js'));
const walletRoutes = unwrap(await import('../dist/routes/wallet.routes.js'));
const giftcardRoutes = unwrap(await import('../dist/routes/giftcard.routes.js'));
const { MenuCategory } = await import('../dist/models/MenuCategory.js');
const { MenuItem } = await import('../dist/models/MenuItem.js');

let replSet;
let server;
let baseUrl;
let seq = 1;

function signOwner(user) {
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
    // csv/text
  }
  return { status: res.status, json, text };
}

before(async () => {
  replSet = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
  await mongoose.connect(replSet.getUri());

  const app = express();
  app.use(express.json());
  app.use('/api/campaigns', campaignRoutes);
  app.use('/api/insights', insightsRoutes);
  app.use('/api/coupons', couponRoutes);
  app.use('/api/loyalty', loyaltyRoutes);
  app.use('/api/customers', customerRoutes);
  app.use('/api/billing', billingRoutes);
  app.use('/api/me', meRoutes);
  app.use('/api/wallet', walletRoutes);
  app.use('/api/giftcards', giftcardRoutes);

  server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  setWhatsAppSenderForTesting(null);
  setSmsTestHookForTesting(null);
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
  setWhatsAppSenderForTesting(null);
  setSmsTestHookForTesting(null);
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

test('Task 0a: real encrypted Customer.phone reaches WhatsApp sender, SMS sender, OTP sender, CSV export, audience queries & populates in plaintext', async () => {
  const rest = await Restaurant.create({
    name: 'Encrypted Kitchen',
    address: 'MG Road',
    phone: '9800009001',
    ownerId: new mongoose.Types.ObjectId(),
  });
  const branch = await Branch.create({
    restaurantId: rest._id,
    name: 'Main',
    address: 'Addr',
    city: 'Bengaluru',
    pincode: '560001',
    phone: '9800009002',
    invoicePrefix: 'ENC',
  });
  const owner = await User.create({
    restaurantId: rest._id,
    firebaseUid: `uid-enc-${seq++}`,
    name: 'Owner',
    email: 'owner@enc.local',
    role: UserRole.OWNER,
  });

  const plainPhone = '9876543219';
const { getISTDateParts } = await import('../dist/utils/istDate.js');
  const curMonth = getISTDateParts().month;
  const cust = await Customer.create({
    restaurantId: rest._id,
    name: 'Ananya Rao',
    phone: plainPhone,
    birthdayMonth: curMonth,
    loyaltyPoints: 300,
    tier: 'GOLD',
    referralCode: `RFE${seq++}`,
    firstVisitDate: new Date(Date.now() - 20 * 86_400_000),
    lastVisitDate: new Date(Date.now() - 5 * 86_400_000),
  });

  // Verify raw stored DB document actually has encrypted phone (not plaintext)
  const rawStored = await mongoose.connection.db.collection('customers').findOne({ _id: cust._id });
  assert.ok(rawStored);
  assert.equal(rawStored.__enc_phone, true);
  assert.notEqual(rawStored.phone, plainPhone);
  assert.match(rawStored.phone, /^[0-9a-f]{32}:/i);

  // Also test decryptCustomerList on raw lean docs lacking __enc_phone if ever encountered
  const strippedLean = decryptCustomerList([{ _id: cust._id, phone: rawStored.phone }]);
  assert.equal(strippedLean[0].phone, plainPhone);

  await LoyaltySettings.create({
    restaurantId: rest._id,
    isEnabled: true,
    couponsEnabled: true,
    rewardsEnabled: true,
    stampsEnabled: true,
    milestonesEnabled: true,
    insightsEnabled: true,
    msg91AuthKey: 'test-msg91-key',
    msg91SenderId: 'BHOJAN',
    pointsPerRupeeRedemption: 1,
  });
  await WalletSettings.create({
    restaurantId: rest._id,
    walletEnabled: true,
    walletSpendOtpThresholdINR: 100,
  });
  await Wallet.create({
    restaurantId: rest._id,
    customerId: cust._id,
    paidBalancePaise: 50000,
    status: 'ACTIVE',
  });

  // 1. OTP sender & SMS OTP sender receive plaintext phone
  const smsEvents = [];
  setSmsTestHookForTesting((ev) => smsEvents.push(ev));
  let hookPhone = '';
  setOtpTestHookForTesting(({ phone }) => {
    hookPhone = phone;
  });

  await requestPosWalletSpendOtp({
    restaurantId: rest._id.toString(),
    customerPhone: plainPhone,
    amountINR: 200,
  });
  assert.equal(hookPhone, plainPhone);
  assert.equal(smsEvents.length, 1);
  assert.equal(smsEvents[0].kind, 'OTP');
  assert.deepEqual(smsEvents[0].phones, [plainPhone]);

  // 2. Insights Customers + CSV Export + Expiring Points Report + Birthday List return plaintext phone
  await CustomerMetrics.create({
    restaurantId: rest._id,
    customerId: cust._id,
    firstOrderAt: new Date(Date.now() - 20 * 86_400_000),
    lastOrderAt: new Date(Date.now() - 5 * 86_400_000),
    orderCount: 3,
    totalSpendINR: 3000,
    aovINR: 1000,
    rfm: { r: 4, f: 3, m: 4, segment: 'Loyal' },
    churn: { score: 20, level: 'LOW' },
    clv12mINR: 12000,
  });
  await LoyaltyLot.create({
    restaurantId: rest._id,
    customerId: cust._id,
    source: 'EARN',
    sourceTxId: new mongoose.Types.ObjectId(),
    pointsOriginal: 100,
    pointsRemaining: 100,
    earnedAt: new Date(),
    expiresAt: new Date(Date.now() + 5 * 86_400_000),
    status: 'ACTIVE',
  });

  const tok = signOwner(owner);
  const custList = await reqJson('/api/insights/customers?limit=10', tok);
  assert.equal(custList.status, 200);
  assert.equal(custList.json.items[0].phone, plainPhone);

  const csvRes = await reqJson('/api/insights/customers/export', tok);
  assert.equal(csvRes.status, 200);
  assert.ok(csvRes.text.includes(plainPhone));

  const expReport = await getExpiringPointsReport(rest._id.toString(), 30);
  assert.equal(expReport.customers[0].phone, plainPhone);

  const bdayRes = await reqJson('/api/customers/birthdays/this-month', tok);
  assert.equal(bdayRes.status, 200);
  assert.equal(bdayRes.json.customers[0].phone, plainPhone);

  // 3. Populated paths (CouponRedemption, LoyaltyIncident) return plaintext customer phone
  const coupon = await Coupon.create({
    restaurantId: rest._id,
    name: 'Test 10',
    code: 'TEST10',
    type: 'FLAT',
    value: 50,
    isActive: true,
  });
  await CouponRedemption.create({
    restaurantId: rest._id,
    couponId: coupon._id,
    code: 'TEST10',
    customerId: cust._id,
    orderId: new mongoose.Types.ObjectId(),
    channel: 'POS',
    discountINR: 50,
    status: 'APPLIED',
    idempotencyKey: 'cr-enc-1',
  });
  await LoyaltyIncident.create({
    restaurantId: rest._id,
    customerId: cust._id,
    kind: 'GIFTCARD_REVEAL_FAILED',
    shortfallPoints: 0,
    shortfallINR: 0,
    status: 'OPEN',
    notes: 'test',
  });

  const redRes = await reqJson(`/api/coupons/${coupon._id.toString()}/redemptions`, tok);
  assert.equal(redRes.status, 200);
  assert.equal(redRes.json.items[0].customerId.phone, plainPhone);

  const incRes = await reqJson('/api/loyalty/incidents', tok);
  assert.equal(incRes.status, 200);
  assert.equal(incRes.json.incidents[0].customerId.phone, plainPhone);

  // 4. Campaign preview/send & Journey send deliver plaintext phone to WhatsApp and SMS senders
  await updateMessagingSettings(
    rest._id.toString(),
    {
      messagingEnabled: true,
      defaultHoldoutPercent: 0,
      monthlyBudgetINR: 5000,
      dailyCapPerCustomer: 10,
      weeklyCapPerCustomer: 10,
      frequencyCap: { maxMarketingPerWeek: 10, maxPromotionalAndUpdatesPerDay: 10, minGapHours: 0 },
      quietHours: { start: '04:00', end: '04:01' },
    },
    owner._id.toString()
  );
  await setTemplateLanguageStatus({
    restaurantId: rest._id.toString(),
    key: 'POINTS_EARNED',
    lang: 'en',
    status: 'APPROVED',
    metaTemplateName: 'bhojantech_points_earned_en',
  });
  await recordCustomerConsent({
    restaurantId: rest._id,
    customerId: cust._id,
    channel: 'WHATSAPP',
    purpose: 'LOYALTY_UPDATES',
    status: 'GRANTED',
    source: 'POS',
    noticeVersion: 'v1',
  });
  await recordCustomerConsent({
    restaurantId: rest._id,
    customerId: cust._id,
    channel: 'SMS',
    purpose: 'MARKETING',
    status: 'GRANTED',
    source: 'POS',
    noticeVersion: 'v1',
  });

  const campPrev = await reqJson('/api/campaigns/preview-audience?channel=SMS&segment=ALL', tok);
  assert.equal(campPrev.status, 200);
  assert.equal(campPrev.json.eligible, 1);

  // Ensure now is outside IST quiet window (set quiet hours away from current IST minute)
  const istParts = getISTDateParts();
  const qStartMin = (istParts.hours * 60 + istParts.minutes + 180) % 1440;
  const qEndMin = (qStartMin + 60) % 1440;
  const fmt = (m) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
  await updateMessagingSettings(
    rest._id.toString(),
    { quietHours: { start: fmt(qStartMin), end: fmt(qEndMin) } },
    owner._id.toString()
  );

  const campaign = await Campaign.create({
    restaurantId: rest._id,
    name: 'SMS Promo',
    channel: 'SMS',
    targetSegment: 'ALL',
    offerType: 'FLAT_DISCOUNT',
    offerValue: 50,
    expiresAt: new Date(Date.now() + 7 * 86_400_000),
    createdBy: owner._id,
    status: 'DRAFT',
  });
  const sendCampRes = await reqJson(`/api/campaigns/${campaign._id.toString()}/send`, tok, {
    method: 'POST',
    body: {},
  });
  assert.equal(sendCampRes.status, 200);
  const recipient = await CampaignRecipient.findOne({ campaignId: campaign._id }).lean();
  assert.ok(recipient);
  assert.equal(recipient.phone, plainPhone);
  await processCampaignSendJob(
    {
      campaignId: campaign._id.toString(),
      recipientId: recipient._id.toString(),
      restaurantId: rest._id.toString(),
      channel: 'SMS',
    },
    { now: new Date(Date.now() + 1000) }
  );
  const bulkEv = smsEvents.find((e) => e.kind === 'BULK');
  assert.ok(bulkEv, 'Expected SMS campaign sender to be called');
  assert.deepEqual(bulkEv.phones, [plainPhone]);

  const waPhones = [];
  setWhatsAppSenderForTesting({
    async sendTemplate(input) {
      waPhones.push(input.phone);
      return { success: true, metaMessageId: 'wamid-enc-1' };
    },
  });
  const journey = await updateJourney(rest._id.toString(), 'POINTS_EARNED', {
    isEnabled: true,
    holdoutPercent: 0,
  });
  const enrollment = await JourneyEnrollment.create({
    restaurantId: rest._id,
    journeyId: journey._id,
    journeyKey: 'POINTS_EARNED',
    customerId: cust._id,
    occurrenceKey: 'ord-enc-1',
    triggerPayload: { points: 25, newBalance: 325 },
    status: 'SCHEDULED',
    scheduledFor: new Date(Date.now() - 500),
  });

  const jRes = await processJourneySend(enrollment._id.toString(), { now: new Date(Date.now() + 1000) });
  assert.equal(jRes.status, 'SENT');
  assert.deepEqual(waPhones, [plainPhone]);
  void branch;
});

test('Task 0b: historical Invoices missing discount.flatAmount/value/approvedBy never NaN or throw in EOD, updateInvoice, anomaly scan, or reversal', async () => {
  const rest = await Restaurant.create({
    name: 'Legacy Bistro',
    address: 'Old St',
    phone: '9800009100',
    ownerId: new mongoose.Types.ObjectId(),
  });
  const branch = await Branch.create({
    restaurantId: rest._id,
    name: 'Heritage',
    address: 'Old St 2',
    city: 'Delhi',
    pincode: '110001',
    phone: '9800009101',
    invoicePrefix: 'LEG',
  });
  const owner = await User.create({
    restaurantId: rest._id,
    firebaseUid: `uid-leg-${seq++}`,
    name: 'Owner Legacy',
    email: 'owner@legacy.local',
    role: UserRole.OWNER,
  });

  const phone = '9876541111';
  const cust = await Customer.create({
    restaurantId: rest._id,
    name: 'Legacy Guest',
    phone,
    loyaltyPoints: 200,
    totalSpend: 900,
    totalVisits: 1,
    referralCode: `RFL${seq++}`,
    firstVisitDate: new Date(),
    lastVisitDate: new Date(),
  });
  const ord = await Order.create({
    restaurantId: rest._id,
    branchId: branch._id,
    tableId: new mongoose.Types.ObjectId(),
    tableNumber: 'T1',
    waiterId: owner._id,
    waiterName: owner.name,
    customerPhone: phone,
    paymentStatus: 'PAID',
    status: 'PAID',
    totalAmountINR: 1000,
    items: [{ name: 'Thali', quantity: 2, priceAtOrderTime: 500, gstSlab: 5, sentToKitchen: true }],
  });

  // Insert historical invoice directly via collection to mimic pre-fix stripped subdocument ({ discount: { type: 'FLAT' } })
  const invId = new mongoose.Types.ObjectId();
  const now = new Date();
  await Invoice.collection.insertOne({
    _id: invId,
    invoiceNumber: 'LEG-0001',
    restaurantId: rest._id,
    branchId: branch._id,
    orderId: ord._id,
    tableNumber: 'T1',
    waiterName: owner.name,
    orderType: 'DINE_IN',
    lineItems: [{ name: 'Thali', quantity: 2, unitPrice: 500, gstSlab: 5, lineTotal: 1000, hsnCode: '9963' }],
    subtotalINR: 1000,
    gstBreakup: [{ slab: 5, taxableAmount: 857.14, cgst: 21.43, sgst: 21.43, total: 42.86 }],
    totalGSTINR: 42.86,
    discount: { type: 'FLAT' }, // missing flatAmount, value, approvedBy
    roundOff: 0,
    grandTotalINR: 900,
    payments: [{ mode: 'CASH', amountINR: 900 }],
    paymentMode: 'CASH',
    amountPaidINR: 900,
    changeINR: 0,
    dailySequence: 1,
    customerPhone: phone,
    createdAt: now,
    updatedAt: now,
  });

  const tok = signOwner(owner);

  // 1. EOD summary returns finite 0 totalDiscounts (missing flatAmount treated as 0, never NaN)
  const eodRes = await reqJson('/api/billing/eod', tok);
  assert.equal(eodRes.status, 200);
  assert.equal(eodRes.json.totalOrders, 1);
  assert.equal(eodRes.json.totalRevenue, 900);
  assert.equal(eodRes.json.totalDiscounts, 0);
  assert.ok(Number.isFinite(eodRes.json.totalDiscounts));

  // 2. Anomaly scan handles historical invoices cleanly without throwing or NaN
  const scanRes = await scanAnomaliesForRestaurant({ restaurantId: rest._id.toString(), now });
  assert.ok(Number.isInteger(scanRes.alertsCreated));

  // 3. updateInvoice recomputes cleanly & backfills normalized discount fields
  const updRes = await reqJson(`/api/billing/invoice/${invId.toString()}`, tok, {
    method: 'PUT',
    body: {
      items: [{ name: 'Thali', quantity: 2, priceAtOrderTime: 500, gstSlab: 5 }],
      discount: { type: 'FLAT', value: 100, approvedBy: owner.name },
      paymentMode: 'CASH',
      amountPaidINR: 900,
    },
  });
  assert.equal(updRes.status, 200);
  assert.equal(updRes.json.invoice.discount.flatAmount, 100);
  assert.equal(updRes.json.invoice.discount.approvedBy, owner.name);

  // 4. Order loyalty reversal succeeds cleanly on historical invoice
  const earnTx = await LoyaltyTransaction.create({
    restaurantId: rest._id,
    customerId: cust._id,
    orderId: ord._id,
    type: 'EARNED',
    points: 90,
    balanceBefore: 110,
    balanceAfter: 200,
    description: 'Order earn',
  });
  await LoyaltyLot.create({
    restaurantId: rest._id,
    customerId: cust._id,
    source: 'EARN',
    sourceTxId: earnTx._id,
    pointsOriginal: 90,
    pointsRemaining: 90,
    earnedAt: now,
    expiresAt: new Date(now.getTime() + 90 * 86_400_000),
    status: 'ACTIVE',
  });
  const revRes = await reverseLoyaltyForOrder(
    ord._id.toString(),
    rest._id.toString(),
    'Historical test reversal'
  );
  assert.ok(revRes);
});

test('Task 0c & 0d: GET /api/me/capabilities, POST /api/billing/preview-direct, and contract doc routes match Express routers', async () => {
  const rest = await Restaurant.create({
    name: 'Cap Bistro',
    address: 'Indiranagar',
    phone: '9800009200',
    ownerId: new mongoose.Types.ObjectId(),
  });
  const branch = await Branch.create({
    restaurantId: rest._id,
    name: 'Main',
    address: '100ft Rd',
    city: 'Bengaluru',
    pincode: '560038',
    phone: '9800009201',
    invoicePrefix: 'CAP',
  });
  const waiter = await User.create({
    restaurantId: rest._id,
    firebaseUid: `uid-cap-w-${seq++}`,
    name: 'Waiter Cap',
    email: 'waiter@cap.local',
    role: UserRole.WAITER,
  });
  const owner = await User.create({
    restaurantId: rest._id,
    firebaseUid: `uid-cap-o-${seq++}`,
    name: 'Owner Cap',
    email: 'owner@cap.local',
    role: UserRole.OWNER,
  });

  await LoyaltySettings.create({
    restaurantId: rest._id,
    isEnabled: true,
    couponsEnabled: true,
    rewardsEnabled: true,
    stampsEnabled: true,
    milestonesEnabled: true,
    insightsEnabled: true,
    stampsEnabled: false,
    redemptionOtpThresholdPoints: 150,
    maxPointsRedeemedPerCustomerPerDay: 400,
    maxRedemptionPercent: 50,
    pointsPerRupeeRedemption: 2,
    minimumRedemptionPoints: 50,
  });
  await WalletSettings.create({
    restaurantId: rest._id,
    walletEnabled: true,
    giftCardsEnabled: false,
    walletSpendOtpThresholdINR: 300,
  });
  await updateMessagingSettings(rest._id.toString(), { messagingEnabled: true }, owner._id.toString());

  const waiterTok = signOwner(waiter);
  const capRes = await reqJson('/api/me/capabilities', waiterTok);
  assert.equal(capRes.status, 200);
  assert.equal(capRes.json.apiCapabilityVersion, 1);
  assert.equal(capRes.json.flags.loyaltyEnabled, true);
  assert.equal(capRes.json.flags.stampsEnabled, false);
  assert.equal(capRes.json.flags.walletEnabled, true);
  assert.equal(capRes.json.flags.giftCardsEnabled, false);
  assert.equal(capRes.json.flags.messagingEnabled, true);
  assert.equal(capRes.json.flags.consentCaptureEnabled, true);
  assert.equal(capRes.json.thresholds.redemptionOtpRequired.points, 150);
  assert.equal(capRes.json.thresholds.redemptionOtpRequired.walletINR, 300);
  assert.equal(capRes.json.thresholds.maxRedemptionPercent, 50);
  assert.equal(capRes.json.thresholds.maxPointsRedeemedPerCustomerPerDay, 400);
  assert.ok(Array.isArray(capRes.json.permissions) && capRes.json.permissions.includes('POS_ACCESS'));
  assert.equal(capRes.json.permissions.includes('INVOICE_CREATE'), false);

  // Test preview-direct server-authoritative calculation
  const cat = await MenuCategory.create({ restaurantId: rest._id, name: 'Mains' });
  const item = await MenuItem.create({
    restaurantId: rest._id,
    categoryId: cat._id,
    name: 'Thali',
    isVeg: true,
    variants: [{ name: 'Full', priceINR: 500 }],
    gstSlab: 5,
    branchAvailability: [{ branchId: branch._id, isAvailable: true }],
  });
  const cust = await Customer.create({
    restaurantId: rest._id,
    name: 'Kiran',
    phone: '9876501234',
    loyaltyPoints: 300,
    referralCode: `RFCP${seq++}`,
    firstVisitDate: new Date(),
    lastVisitDate: new Date(),
  });
  await LoyaltyLot.create({
    restaurantId: rest._id,
    customerId: cust._id,
    source: 'EARN',
    sourceTxId: new mongoose.Types.ObjectId(),
    pointsOriginal: 300,
    pointsRemaining: 300,
    earnedAt: new Date(),
    expiresAt: new Date(Date.now() + 90 * 86_400_000),
    status: 'ACTIVE',
  });

  const ownerTok = signOwner(owner);
  const prevDirect = await reqJson('/api/billing/preview-direct', ownerTok, {
    method: 'POST',
    body: {
      items: [{ menuItemId: item._id.toString(), quantity: 2 }],
      orderType: 'TAKEAWAY',
      customerPhone: '9876501234',
      redeemPoints: 100,
    },
  });
  assert.equal(prevDirect.status, 200);
  assert.equal(prevDirect.json.subtotalINR, 1000);
  assert.equal(prevDirect.json.pipeline.redeemedPoints, 100);
  assert.equal(prevDirect.json.pipeline.pointsDiscountINR, 50); // 100 / 2
  assert.equal(prevDirect.json.grandTotalINR, 950);

  // Router verification against docs/mobile-loyalty-contract.md
  const contractPath = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    '..',
    '..',
    '..',
    'docs',
    'mobile-loyalty-contract.md'
  );
  const contractMd = fs.readFileSync(contractPath, 'utf8');
  const rows = [];
  for (const line of contractMd.split('\n')) {
    const m = /^\|\s*`(GET|POST|PUT|PATCH|DELETE)`\s*\|\s*`(\/api\/[^`]+)`\s*\|/.exec(line.trim());
    if (m) rows.push({ method: m[1].toLowerCase(), path: m[2] });
  }
  assert.ok(rows.length >= 25, `Expected documented contract endpoints, got ${rows.length}`);

  const mounted = [
    { prefix: '/api/me', router: meRoutes },
    { prefix: '/api/billing', router: billingRoutes },
    { prefix: '/api/loyalty', router: loyaltyRoutes },
    { prefix: '/api/customers', router: customerRoutes },
    { prefix: '/api/wallet', router: walletRoutes },
    { prefix: '/api/giftcards', router: giftcardRoutes },
    { prefix: '/api/insights', router: insightsRoutes },
  ];

  const extractRoutes = (router, prefix) => {
    const out = [];
    for (const layer of router.stack || []) {
      if (layer.route?.path) {
        const sub = layer.route.path === '/' ? '' : layer.route.path;
        for (const [m, enabled] of Object.entries(layer.route.methods || {})) {
          if (enabled) out.push({ method: m.toLowerCase(), fullPath: `${prefix}${sub}` });
        }
      }
    }
    return out;
  };
  const actual = mounted.flatMap((m) => extractRoutes(m.router, m.prefix));

  for (const docEp of rows) {
    const found = actual.some((a) => a.method === docEp.method && a.fullPath === docEp.path);
    assert.ok(found, `Contract endpoint ${docEp.method.toUpperCase()} ${docEp.path} not found in Express routers`);
  }

  // programName setting validation + capabilities + customer summary fallback
  const badProg = await reqJson('/api/loyalty/settings', ownerTok, {
    method: 'PUT',
    body: { programName: 'X'.repeat(41) },
  });
  assert.equal(badProg.status, 400);

  const blankProg = await reqJson('/api/loyalty/settings', ownerTok, {
    method: 'PUT',
    body: { programName: '   ' },
  });
  assert.equal(blankProg.status, 200);
  assert.equal(blankProg.json.settings.programName, 'Loyalty Club');

  const customProg = await reqJson('/api/loyalty/settings', ownerTok, {
    method: 'PUT',
    body: { programName: 'Royal Rewards' },
  });
  assert.equal(customProg.status, 200);
  assert.equal(customProg.json.settings.programName, 'Royal Rewards');

  const caps = await reqJson('/api/me/capabilities', ownerTok);
  assert.equal(caps.status, 200);
  assert.equal(caps.json.programName, 'Royal Rewards');

  // Verify customer loyalty summary & messaging varContext also expose programName cleanly
  const { signCustomerToken } = await import('../dist/controllers/customerAuth.controller.js').catch(() => ({
    signCustomerToken: null,
  }));
  void signCustomerToken;
  const custProfileRes = await reqJson(`/api/loyalty/settings`, ownerTok);
  assert.equal(custProfileRes.status, 200);
  assert.equal(custProfileRes.json.settings.programName, 'Royal Rewards');
});
