import assert from 'node:assert/strict';
import test, { after, before } from 'node:test';
import mongoose from 'mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { UserRole } from '@restaurant/types';

process.env.NODE_ENV = 'test';
process.env.ENCRYPTION_KEY =
  process.env.ENCRYPTION_KEY || '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
process.env.FIELD_ENCRYPTION_SECRET =
  process.env.FIELD_ENCRYPTION_SECRET || 'test-field-encryption-secret-32chars';

const { Restaurant } = await import('../dist/models/Restaurant.js');
const { Branch } = await import('../dist/models/Branch.js');
const { User } = await import('../dist/models/User.js');
const { Customer } = await import('../dist/models/Customer.js');
const { Order } = await import('../dist/models/Order.js');
const { LoyaltyHold } = await import('../dist/models/LoyaltyHold.js');
const { LoyaltyLot } = await import('../dist/models/LoyaltyLot.js');
const { RewardVoucher } = await import('../dist/models/RewardVoucher.js');

let replSet;

before(async () => {
  replSet = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
  await mongoose.connect(replSet.getUri('bhojantech_test'));
});

after(async () => {
  await mongoose.disconnect().catch(() => {});
  await replSet?.stop().catch(() => {});
});

test('Task 6: find-test-data detects synthetic records & orphans with zero PII in output, and cleanup-test-data enforces dry-run + DB safety guards', async () => {
  const tsxBin = path.resolve(process.cwd(), 'node_modules', '.bin', 'tsx');

  // Seed 1 legitimate production-like restaurant + guest and 1 SMOKE test restaurant + orphan hold/lot
  const realRest = await Restaurant.create({
    name: 'Spice Garden Kitchen',
    address: '10 Main Market',
    phone: '9111112222',
    ownerId: new mongoose.Types.ObjectId(),
    plan: 'PRO',
    isActive: true,
  });
  const realCust = await Customer.create({
    restaurantId: realRest._id,
    phone: '9123450001',
    phoneLast4: '0001',
    name: 'Genuine Patron',
    firstVisitDate: new Date(),
    lastVisitDate: new Date(),
    referralCode: 'SPG9981',
  });
  const realOrder = await Order.create({
    restaurantId: realRest._id,
    orderType: 'DINE_IN',
    tableId: new mongoose.Types.ObjectId(),
    tableNumber: 'T1',
    waiterId: new mongoose.Types.ObjectId(),
    waiterName: 'Staff',
    items: [{ name: 'Paneer Tikka', quantity: 1, priceAtOrderTime: 320, gstSlab: 5 }],
    totalAmountINR: 320,
    status: 'PAID',
    paymentStatus: 'PAID',
    customerPhone: '9123450001',
    customerName: 'Genuine Patron',
  });

  const smokeRest = await Restaurant.create({
    name: 'SMOKE-Bistro',
    address: '1 Test Rd',
    phone: '9000000010',
    ownerId: new mongoose.Types.ObjectId(),
    plan: 'PRO',
    isActive: true,
  });
  await Branch.create({
    restaurantId: smokeRest._id,
    name: 'SMOKE-Branch',
    address: '1 Test Rd',
    city: 'TestCity',
    pincode: '560001',
    phone: '9000000011',
    invoicePrefix: 'SMK',
    isActive: true,
  });
  await User.create({
    firebaseUid: 'smoke-owner-uid-1',
    name: 'Smoke Owner',
    email: 'smoke-owner@example.com',
    role: UserRole.OWNER,
    restaurantId: smokeRest._id,
    isActive: true,
  });
  const orphanCustId = new mongoose.Types.ObjectId();
  await LoyaltyHold.create({
    restaurantId: realRest._id,
    customerId: orphanCustId,
    orderId: new mongoose.Types.ObjectId(),
    points: 50,
    discountINR: 50,
    idempotencyKey: 'orphan-hold-1',
    status: 'HELD',
    expiresAt: new Date(Date.now() + 60_000),
  });
  await LoyaltyLot.create({
    restaurantId: realRest._id,
    customerId: orphanCustId,
    sourceTxId: new mongoose.Types.ObjectId(),
    source: 'EARN',
    pointsOriginal: 20,
    pointsRemaining: 20,
    earnedAt: new Date(),
    status: 'ACTIVE',
  });
  await RewardVoucher.create({
    restaurantId: realRest._id,
    customerId: orphanCustId,
    rewardId: new mongoose.Types.ObjectId(),
    code: 'ORPHANV1',
    status: 'ISSUED',
    source: 'POINTS',
    templateSnapshot: { name: 'Orphan Voucher', kind: 'FLAT', value: 10, conditions: {} },
    expiresAt: new Date(Date.now() + 60_000),
  });

  const runCli = (scriptRel, args = [], extraEnv = {}) =>
    new Promise((resolve, reject) => {
      const child = spawn(tsxBin, [path.resolve(scriptRel), ...args], {
        env: { ...process.env, ...extraEnv },
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      let stdout = '';
      let stderr = '';
      const timer = setTimeout(() => {
        child.kill('SIGKILL');
        reject(new Error(`Timeout running ${scriptRel}: ${stderr}\n${stdout}`));
      }, 20000);
      child.stdout.on('data', (d) => (stdout += d.toString()));
      child.stderr.on('data', (d) => (stderr += d.toString()));
      child.on('error', (err) => {
        clearTimeout(timer);
        reject(err);
      });
      child.on('close', (status) => {
        clearTimeout(timer);
        resolve({ status, stdout, stderr });
      });
    });

  // 1) Run read-only find-test-data.ts against bhojantech_test URI
  const uri = replSet.getUri('bhojantech_test');
  const findRes = await runCli('scripts/ops/find-test-data.ts', [], { MONGODB_URI: uri, NODE_ENV: 'test' });
  assert.equal(findRes.status, 0, findRes.stderr);
  const report = JSON.parse(findRes.stdout);
  assert.equal(report.candidates.restaurants.count, 1);
  assert.equal(report.candidates.restaurants.ids[0], smokeRest._id.toString());
  assert.equal(report.candidates.branches.count, 1);
  assert.equal(report.candidates.users.count, 1);
  assert.equal(report.orphans.loyaltyHolds.count, 1);
  assert.equal(report.orphans.loyaltyLots.count, 1);
  assert.equal(report.orphans.rewardVouchers.count, 1);

  // Strict PII check: zero customer names, phone numbers, or emails in JSON output
  for (const forbidden of ['Genuine Patron', '9123450001', '9000000010', 'smoke-owner@example.com', 'SMOKE-Bistro']) {
    assert.equal(findRes.stdout.includes(forbidden), false, `Output leaked sensitive string "${forbidden}"`);
  }

  // 2) Negative safety checks on cleanup-test-data.ts
  const prodEnvRes = await runCli(
    'scripts/ops/cleanup-test-data.ts',
    ['--apply', '--confirm=bhojantech_test', '--backup-acknowledged'],
    { MONGODB_URI: uri, NODE_ENV: 'production' }
  );
  assert.notEqual(prodEnvRes.status, 0);
  assert.match(prodEnvRes.stderr, /REFUSED/);

  const nonTestDbRes = await runCli(
    'scripts/ops/cleanup-test-data.ts',
    ['--apply', '--confirm=bhojantech_live', '--backup-acknowledged'],
    { MONGODB_URI: uri.replace('/bhojantech_test', '/bhojantech_live'), NODE_ENV: 'test' }
  );
  assert.notEqual(nonTestDbRes.status, 0);
  assert.match(nonTestDbRes.stderr, /void, reversal.*anonymize/i);

  const missingBackupRes = await runCli(
    'scripts/ops/cleanup-test-data.ts',
    ['--apply', '--confirm=bhojantech_test'],
    { MONGODB_URI: uri, NODE_ENV: 'test' }
  );
  assert.notEqual(missingBackupRes.status, 0);
  assert.match(missingBackupRes.stderr, /--backup-acknowledged/);

  // 3) Dry-run leaves everything intact
  const dryRes = await runCli('scripts/ops/cleanup-test-data.ts', [], { MONGODB_URI: uri, NODE_ENV: 'test' });
  assert.equal(dryRes.status, 0, dryRes.stderr);
  const dryJson = JSON.parse(dryRes.stdout);
  assert.equal(dryJson.dryRun, true);
  assert.equal(dryJson.deletedCounts.restaurants, 0);
  assert.ok(await Restaurant.findById(smokeRest._id));

  // 4) Authorized --apply removes test + orphan records while preserving real restaurant/customer/order
  const applyRes = await runCli(
    'scripts/ops/cleanup-test-data.ts',
    ['--apply', '--confirm=bhojantech_test', '--backup-acknowledged'],
    { MONGODB_URI: uri, NODE_ENV: 'test' }
  );
  assert.equal(applyRes.status, 0, applyRes.stderr);
  const applyJson = JSON.parse(applyRes.stdout);
  assert.equal(applyJson.dryRun, false);
  assert.equal(applyJson.deletedCounts.restaurants, 1);
  assert.equal(applyJson.deletedCounts.branches, 1);
  assert.equal(applyJson.deletedCounts.users, 1);
  assert.equal(applyJson.deletedCounts.loyaltyHolds, 1);
  assert.equal(applyJson.deletedCounts.loyaltyLots, 1);
  assert.equal(applyJson.deletedCounts.rewardVouchers, 1);

  assert.equal(await Restaurant.findById(smokeRest._id), null);
  assert.ok(await Restaurant.findById(realRest._id));
  assert.ok(await Customer.findById(realCust._id));
  assert.ok(await Order.findById(realOrder._id));
});
