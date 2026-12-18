import test, { before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server';

process.env.NODE_ENV = 'test';

const { resolveMongoAutoIndex } = await import('../dist/config/db.js');
const { runIndexPreflight, runSyncIndexes } = await import('../dist/utils/indexSafety.js');
const {
  runInTransaction,
  probeTransactionSupport,
  getTransactionVisibilityStatus,
  setTransactionFallbackHook,
  setTransactionsSupportedForTesting,
} = await import('../dist/utils/transaction.js');
const { Wallet } = await import('../dist/models/Wallet.js');
const { StampCard } = await import('../dist/models/StampCard.js');
const { Coupon } = await import('../dist/models/Coupon.js');

let replSet;

before(async () => {
  replSet = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
  mongoose.set('autoIndex', false);
  await mongoose.connect(replSet.getUri(), { autoIndex: false });
});

after(async () => {
  await mongoose.disconnect();
  await replSet?.stop();
});

beforeEach(async () => {
  const cols = await mongoose.connection.db.listCollections().toArray();
  for (const c of cols) {
    await mongoose.connection.db.collection(c.name).deleteMany({});
  }
});

test('Task 3c: MONGO_AUTO_INDEX defaults false in production and true otherwise', () => {
  const origEnv = process.env.NODE_ENV;
  const origFlag = process.env.MONGO_AUTO_INDEX;
  try {
    delete process.env.MONGO_AUTO_INDEX;
    process.env.NODE_ENV = 'production';
    assert.equal(resolveMongoAutoIndex(), false);

    process.env.NODE_ENV = 'development';
    assert.equal(resolveMongoAutoIndex(), true);

    process.env.NODE_ENV = 'production';
    process.env.MONGO_AUTO_INDEX = 'true';
    assert.equal(resolveMongoAutoIndex(), true);
  } finally {
    process.env.NODE_ENV = origEnv;
    if (origFlag === undefined) delete process.env.MONGO_AUTO_INDEX;
    else process.env.MONGO_AUTO_INDEX = origFlag;
  }
});

test('Task 3b: preflight-indexes detects injected duplicates read-only without mutating data', async () => {
  const db = mongoose.connection.db;
  const rid = new mongoose.Types.ObjectId();
  const cid = new mongoose.Types.ObjectId();
  const pid = new mongoose.Types.ObjectId();

  // Inject duplicate wallets, duplicate ACTIVE stamp cards, and duplicate typed coupons
  await db.collection('wallets').insertMany([
    { restaurantId: rid, customerId: cid, paidPaise: 100, giftPaise: 0, bonusPaise: 0, heldPaise: 0, status: 'ACTIVE' },
    { restaurantId: rid, customerId: cid, paidPaise: 200, giftPaise: 0, bonusPaise: 0, heldPaise: 0, status: 'ACTIVE' },
  ]);
  await db.collection('stampcards').insertMany([
    { restaurantId: rid, customerId: cid, programId: pid, status: 'ACTIVE', currentStamps: 1, stampsRequired: 5, cardNumber: 1 },
    { restaurantId: rid, customerId: cid, programId: pid, status: 'ACTIVE', currentStamps: 2, stampsRequired: 5, cardNumber: 2 },
    // COMPLETED card for same customer+program should NOT violate partial ACTIVE unique filter
    { restaurantId: rid, customerId: cid, programId: pid, status: 'COMPLETED', currentStamps: 5, stampsRequired: 5, cardNumber: 0 },
  ]);
  await db.collection('coupons').insertMany([
    { restaurantId: rid, name: 'A1', code: 'DUP50', type: 'FLAT', value: 50 },
    { restaurantId: rid, name: 'A2', code: 'DUP50', type: 'FLAT', value: 50 },
    // Coupons with no code field should NOT violate partialFilterExpression
    { restaurantId: rid, name: 'Auto1', type: 'FLAT', value: 25 },
    { restaurantId: rid, name: 'Auto2', type: 'FLAT', value: 30 },
  ]);

  const report = await runIndexPreflight(db);
  assert.equal(report.readOnly, true);
  assert.equal(report.ok, false);

  const walletDup = report.violations.find((v) => v.collection === 'wallets' && v.indexName === 'wallet_rest_cust_unique');
  const stampDup = report.violations.find((v) => v.collection === 'stampcards' && v.indexName === 'stampcard_active_unique');
  const couponDup = report.violations.find((v) => v.collection === 'coupons' && v.indexName === 'coupon_code_partial_unique');

  assert.ok(walletDup);
  assert.equal(walletDup.excessDocuments, 1);
  assert.equal(walletDup.samples[0].count, 2);
  assert.equal(walletDup.samples[0].sampleIds.length, 2);

  assert.ok(stampDup);
  assert.equal(stampDup.excessDocuments, 1);

  assert.ok(couponDup);
  assert.equal(couponDup.excessDocuments, 1);

  // Confirm strictly read-only: counts untouched
  assert.equal(await db.collection('wallets').countDocuments(), 2);
  assert.equal(await db.collection('stampcards').countDocuments(), 3);
  assert.equal(await db.collection('coupons').countDocuments(), 4);
});

test('Task 3c: sync-indexes --dry-run lists missing, --apply creates missing & never drops extra indexes', async () => {
  const db = mongoose.connection.db;
  // Create an extra legacy index on wallets
  await db.collection('wallets').createIndex({ legacyTag: 1 }, { name: 'legacy_tag_idx' });

  const dry = await runSyncIndexes({ apply: false });
  assert.equal(dry.mode, 'dry-run');
  assert.ok(dry.missing.some((m) => m.collection === 'wallets'));
  assert.equal(dry.created.length, 0);
  const hasLegacy = dry.extraDropCandidates.some((e) => e.existingName === 'legacy_tag_idx');
  assert.equal(hasLegacy, true);

  // Apply creates missing indexes cleanly without dropping legacy_tag_idx
  const applied = await runSyncIndexes({ apply: true });
  assert.equal(applied.mode, 'apply');
  assert.ok(applied.created.some((m) => m.collection === 'wallets'));
  const walletIndexes = await Wallet.collection.indexes();
  assert.ok(walletIndexes.some((idx) => idx.name === 'legacy_tag_idx'));
  void StampCard;
  void Coupon;
});

test('Task 4: runInTransaction reports replica-set mode and increments fallback telemetry on standalone error', async () => {
  const supported = await probeTransactionSupport();
  assert.equal(supported, true);

  const txRes = await runInTransaction(async (session) => {
    assert.ok(session, 'Expected non-null ClientSession on replica set');
    return 42;
  });
  assert.equal(txRes, 42);
  assert.equal(getTransactionVisibilityStatus().transactionsSupported, true);

  // Simulate standalone error (code 20) from startSession/withTransaction
  let fallbackHits = 0;
  setTransactionFallbackHook(() => {
    fallbackHits += 1;
  });
  const origStart = mongoose.startSession;
  mongoose.startSession = async () =>
    ({
      withTransaction: async () => {
        const err = new Error('Transaction numbers are only allowed on a replica set');
        err.code = 20;
        throw err;
      },
      endSession: async () => {},
    });

  try {
    setTransactionsSupportedForTesting(null);
    const fbRes = await runInTransaction(async (session) => {
      assert.equal(session, null);
      return 'standalone_ok';
    });
    assert.equal(fbRes, 'standalone_ok');
    assert.equal(fallbackHits, 1);
    const vis = getTransactionVisibilityStatus();
    assert.equal(vis.transactionsSupported, false);
    assert.ok(vis.fallbackCount >= 1);
  } finally {
    mongoose.startSession = origStart;
    setTransactionFallbackHook(null);
    await probeTransactionSupport();
  }
});
