/**
 * Read-only scanner for candidate non-production / test records and orphaned loyalty documents.
 *
 * SAFETY & PRIVACY RULES:
 * - Strictly READ-ONLY (never mutates any document).
 * - Output contains ONLY aggregate counts and Mongo ObjectId strings — never customer names, phones, emails, or codes.
 * - Refuses execution when NODE_ENV=production.
 */
import mongoose from 'mongoose';
import { Branch } from '../../src/models/Branch';
import { CouponRedemption } from '../../src/models/CouponRedemption';
import { Customer } from '../../src/models/Customer';
import { LoyaltyHold } from '../../src/models/LoyaltyHold';
import { LoyaltyLot } from '../../src/models/LoyaltyLot';
import { LoyaltyTransaction } from '../../src/models/LoyaltyTransaction';
import { Order } from '../../src/models/Order';
import { Restaurant } from '../../src/models/Restaurant';
import { RewardVoucher } from '../../src/models/RewardVoucher';
import { User } from '../../src/models/User';
import { WalletHold } from '../../src/models/WalletHold';
import { WalletTransaction } from '../../src/models/WalletTransaction';
import { assertNotProductionEnv, extractDatabaseNameFromUri } from '../../src/utils/opsGuards';

export const TEST_NAME_PATTERN = /^(?:SMOKE-|DEMO-|TEST-|Load |Smoke Guest|Hot Contention Guest|Concurrent Guest|New Guest|Fuzz )|\b(smoke|demo|seed|fuzz)\b/i;
export const TEST_PREFIX_PATTERN = /^(?:SMK|LD\d+|FZ-|SMOKE-)/i;
export const TEST_EMAIL_PATTERN = /^(?:smoke|load|demo|test)[-_].*@|\@example\.com$/i;
export const TEST_REFERRAL_PATTERN = /^(?:SMKREF|HOTREF|RACEREF|FZZ|REF\d)/i;

export interface CandidateBucket {
  count: number;
  ids: string[];
}

export interface FindTestDataReport {
  databaseName: string;
  scannedAt: string;
  candidates: {
    restaurants: CandidateBucket;
    branches: CandidateBucket;
    users: CandidateBucket;
    customers: CandidateBucket;
    orders: CandidateBucket;
  };
  orphans: {
    loyaltyHolds: CandidateBucket;
    walletHolds: CandidateBucket;
    loyaltyLots: CandidateBucket;
    couponRedemptions: CandidateBucket;
    rewardVouchers: CandidateBucket;
    loyaltyTransactions: CandidateBucket;
    walletTransactions: CandidateBucket;
  };
}

function toBucket(docs: Array<{ _id: any }>): CandidateBucket {
  return {
    count: docs.length,
    ids: docs.map((d) => String(d._id)),
  };
}

export async function findTestDataInDb(opts?: {
  databaseName?: string;
  allowRestaurantIds?: string[];
  allowCustomerIds?: string[];
}): Promise<FindTestDataReport> {
  assertNotProductionEnv('scripts/ops/find-test-data.ts');

  const allowRestIds = (opts?.allowRestaurantIds || [])
    .filter((id) => mongoose.Types.ObjectId.isValid(id))
    .map((id) => new mongoose.Types.ObjectId(id));
  const allowCustIds = (opts?.allowCustomerIds || [])
    .filter((id) => mongoose.Types.ObjectId.isValid(id))
    .map((id) => new mongoose.Types.ObjectId(id));

  const restDocs = await Restaurant.find({
    $or: [
      { name: TEST_NAME_PATTERN },
      ...(allowRestIds.length > 0 ? [{ _id: { $in: allowRestIds } }] : []),
    ],
  })
    .select('_id')
    .lean();
  const candRestObjectIds = restDocs.map((d) => d._id as mongoose.Types.ObjectId);

  const [branchDocs, userDocs, custDocs, orderDocs] = await Promise.all([
    Branch.find({
      $or: [
        ...(candRestObjectIds.length > 0 ? [{ restaurantId: { $in: candRestObjectIds } }] : []),
        { name: TEST_NAME_PATTERN },
        { invoicePrefix: TEST_PREFIX_PATTERN },
      ],
    })
      .select('_id')
      .lean(),
    User.find({
      $or: [
        ...(candRestObjectIds.length > 0 ? [{ restaurantId: { $in: candRestObjectIds } }] : []),
        { name: TEST_NAME_PATTERN },
        { email: TEST_EMAIL_PATTERN },
        { firebaseUid: /^(?:smoke|load|fuzz|demo|test)[-_]/i },
      ],
    })
      .select('_id')
      .lean(),
    Customer.find({
      $or: [
        ...(candRestObjectIds.length > 0 ? [{ restaurantId: { $in: candRestObjectIds } }] : []),
        ...(allowCustIds.length > 0 ? [{ _id: { $in: allowCustIds } }] : []),
        { name: TEST_NAME_PATTERN },
        { referralCode: TEST_REFERRAL_PATTERN },
      ],
    })
      .select('_id')
      .lean(),
    Order.find({
      $or: [
        ...(candRestObjectIds.length > 0 ? [{ restaurantId: { $in: candRestObjectIds } }] : []),
        { customerName: TEST_NAME_PATTERN },
        { tableNumber: TEST_PREFIX_PATTERN },
      ],
    })
      .select('_id')
      .lean(),
  ]);

  // Scan orphaned loyalty/wallet/coupon/voucher records whose parent Customer or Restaurant is missing
  const [existingRestIdsRaw, existingCustIdsRaw] = await Promise.all([
    Restaurant.find({}).select('_id').lean(),
    Customer.find({}).select('_id').lean(),
  ]);
  const existingRestSet = new Set(existingRestIdsRaw.map((d) => String(d._id)));
  const existingCustSet = new Set(existingCustIdsRaw.map((d) => String(d._id)));

  const filterOrphans = (rows: Array<{ _id: any; restaurantId?: any; customerId?: any }>, requireCustomer = true) =>
    rows
      .filter((r) => {
        if (!r.restaurantId || !existingRestSet.has(String(r.restaurantId))) return true;
        if (requireCustomer && (!r.customerId || !existingCustSet.has(String(r.customerId)))) return true;
        return false;
      })
      .map((r) => ({ _id: r._id }));

  const [lHolds, wHolds, lLots, cRedemps, rVouchers, lTxs, wTxs] = await Promise.all([
    LoyaltyHold.find({}).select('_id restaurantId customerId').lean(),
    WalletHold.find({}).select('_id restaurantId customerId').lean(),
    LoyaltyLot.find({}).select('_id restaurantId customerId').lean(),
    CouponRedemption.find({}).select('_id restaurantId customerId').lean(),
    RewardVoucher.find({}).select('_id restaurantId customerId').lean(),
    LoyaltyTransaction.find({}).select('_id restaurantId customerId').lean(),
    WalletTransaction.find({}).select('_id restaurantId customerId').lean(),
  ]);

  const dbName =
    opts?.databaseName ||
    mongoose.connection.db?.databaseName ||
    'unknown';

  return {
    databaseName: dbName,
    scannedAt: new Date().toISOString(),
    candidates: {
      restaurants: toBucket(restDocs),
      branches: toBucket(branchDocs),
      users: toBucket(userDocs),
      customers: toBucket(custDocs),
      orders: toBucket(orderDocs),
    },
    orphans: {
      loyaltyHolds: toBucket(filterOrphans(lHolds, true)),
      walletHolds: toBucket(filterOrphans(wHolds, true)),
      loyaltyLots: toBucket(filterOrphans(lLots, true)),
      couponRedemptions: toBucket(filterOrphans(cRedemps, false)),
      rewardVouchers: toBucket(filterOrphans(rVouchers, true)),
      loyaltyTransactions: toBucket(filterOrphans(lTxs, true)),
      walletTransactions: toBucket(filterOrphans(wTxs, true)),
    },
  };
}

async function main() {
  assertNotProductionEnv('scripts/ops/find-test-data.ts');
  const uri = process.env.MONGODB_URI || process.env.MONGO_URI || '';
  if (!uri) {
    throw new Error('MONGODB_URI (or MONGO_URI) is required.');
  }
  const dbName = extractDatabaseNameFromUri(uri);
  const allowRest = (process.env.OPS_TEST_RESTAURANT_IDS || '').split(',').map((s) => s.trim()).filter(Boolean);
  const allowCust = (process.env.OPS_TEST_CUSTOMER_IDS || '').split(',').map((s) => s.trim()).filter(Boolean);

  await mongoose.connect(uri);
  try {
    const report = await findTestDataInDb({
      databaseName: dbName || undefined,
      allowRestaurantIds: allowRest,
      allowCustomerIds: allowCust,
    });
    console.log(JSON.stringify(report, null, 2));
  } finally {
    await mongoose.disconnect();
  }
}

if (require.main === module) {
  main().catch((err) => {
    console.error('[find-test-data] Refused / Failed:', err?.message || err);
    process.exit(1);
  });
}
