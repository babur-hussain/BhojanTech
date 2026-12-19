/**
 * Cleanup tooling for synthetic / test data in non-production environments ONLY.
 *
 * PRODUCTION POLICY (MANDATORY):
 *   On a production database, financial ledger rows (`LoyaltyTransaction`, `WalletTransaction`,
 *   `LoyaltyLot`, `Invoice`, `AuditLog`) MUST NEVER be deleted. Any stray test bills, top-ups,
 *   or test customers in production MUST be handled strictly through the existing audited APIs:
 *     - Void unredeemed gift cards / vouchers (`POST /api/giftcards/:id/void`, `POST /api/vouchers/:id/void`)
 *     - Reverse order loyalty & offers (`POST /api/orders/:id/reverse-loyalty`)
 *     - Anonymize test customer PII (`POST /api/customers/:id/anonymize`)
 *
 * CLI USAGE:
 *   Dry-run (default):
 *     MONGODB_URI=<uri> pnpm exec tsx scripts/ops/cleanup-test-data.ts
 *   Apply (ONLY allowed when target DB name matches /staging|test|demo|dev/i):
 *     MONGODB_URI=<uri> pnpm exec tsx scripts/ops/cleanup-test-data.ts --apply --confirm=<dbName> --backup-acknowledged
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
import { findTestDataInDb, FindTestDataReport } from './find-test-data';

const NON_PROD_DB_PATTERN = /(staging|test|demo|dev)/i;

export const PRODUCTION_GUIDANCE_MESSAGE =
  'REFUSED: Destructive cleanup --apply is strictly restricted to databases whose name contains staging, test, demo, or dev. ' +
  'For a production database, test records MUST be handled via existing void, reversal (POST /orders/:id/reverse-loyalty), ' +
  'and anonymize (POST /customers/:id/anonymize) tools because ledger rows are never deleted.';

export interface CleanupOptions {
  apply?: boolean;
  confirmDbName?: string;
  backupAcknowledged?: boolean;
  databaseName?: string;
  allowRestaurantIds?: string[];
  allowCustomerIds?: string[];
  nodeEnv?: string;
}

export interface CleanupResult {
  dryRun: boolean;
  databaseName: string;
  report: FindTestDataReport;
  deletedCounts: Record<string, number>;
}

export function assertSafeCleanupApply(opts: {
  databaseName: string;
  confirmDbName?: string;
  backupAcknowledged?: boolean;
  nodeEnv?: string;
}): void {
  assertNotProductionEnv('scripts/ops/cleanup-test-data.ts', opts.nodeEnv);
  if (!opts.databaseName || !NON_PROD_DB_PATTERN.test(opts.databaseName)) {
    throw new Error(`${PRODUCTION_GUIDANCE_MESSAGE} (target="${opts.databaseName || 'unknown'}")`);
  }
  if (!opts.backupAcknowledged) {
    throw new Error('REFUSED: --apply requires explicit --backup-acknowledged flag.');
  }
  if (!opts.confirmDbName || opts.confirmDbName !== opts.databaseName) {
    throw new Error(
      `REFUSED: --apply requires --confirm=${opts.databaseName} matching the target database name.`
    );
  }
}

export async function cleanupTestDataInDb(opts: CleanupOptions = {}): Promise<CleanupResult> {
  assertNotProductionEnv('scripts/ops/cleanup-test-data.ts', opts.nodeEnv);
  const dbName = opts.databaseName || mongoose.connection.db?.databaseName || 'unknown';
  const report = await findTestDataInDb({
    databaseName: dbName,
    allowRestaurantIds: opts.allowRestaurantIds,
    allowCustomerIds: opts.allowCustomerIds,
  });

  const deletedCounts: Record<string, number> = {
    restaurants: 0,
    branches: 0,
    users: 0,
    customers: 0,
    orders: 0,
    loyaltyHolds: 0,
    walletHolds: 0,
    loyaltyLots: 0,
    couponRedemptions: 0,
    rewardVouchers: 0,
    loyaltyTransactions: 0,
    walletTransactions: 0,
  };

  if (!opts.apply) {
    return { dryRun: true, databaseName: dbName, report, deletedCounts };
  }

  assertSafeCleanupApply({
    databaseName: dbName,
    confirmDbName: opts.confirmDbName,
    backupAcknowledged: opts.backupAcknowledged,
    nodeEnv: opts.nodeEnv,
  });

  const toIds = (ids: string[]) => ids.map((id) => new mongoose.Types.ObjectId(id));

  const delPairs: Array<[string, any, string[]]> = [
    ['loyaltyHolds', LoyaltyHold, report.orphans.loyaltyHolds.ids],
    ['walletHolds', WalletHold, report.orphans.walletHolds.ids],
    ['loyaltyLots', LoyaltyLot, report.orphans.loyaltyLots.ids],
    ['couponRedemptions', CouponRedemption, report.orphans.couponRedemptions.ids],
    ['rewardVouchers', RewardVoucher, report.orphans.rewardVouchers.ids],
    ['loyaltyTransactions', LoyaltyTransaction, report.orphans.loyaltyTransactions.ids],
    ['walletTransactions', WalletTransaction, report.orphans.walletTransactions.ids],
    ['orders', Order, report.candidates.orders.ids],
    ['customers', Customer, report.candidates.customers.ids],
    ['users', User, report.candidates.users.ids],
    ['branches', Branch, report.candidates.branches.ids],
    ['restaurants', Restaurant, report.candidates.restaurants.ids],
  ];

  for (const [key, Model, idList] of delPairs) {
    if (idList.length === 0) continue;
    const res = await Model.deleteMany({ _id: { $in: toIds(idList) } });
    deletedCounts[key] = res.deletedCount || 0;
  }

  return { dryRun: false, databaseName: dbName, report, deletedCounts };
}

export function parseCleanupCliArgs(argv: string[]) {
  const apply = argv.includes('--apply');
  const backupAcknowledged = argv.includes('--backup-acknowledged');
  const confirmArg = argv.find((a) => a.startsWith('--confirm='));
  const confirmDbName = confirmArg ? confirmArg.slice('--confirm='.length).trim() : undefined;
  return { apply, backupAcknowledged, confirmDbName };
}

async function main() {
  assertNotProductionEnv('scripts/ops/cleanup-test-data.ts');
  const uri = process.env.MONGODB_URI || process.env.MONGO_URI || '';
  if (!uri) {
    throw new Error('MONGODB_URI (or MONGO_URI) is required.');
  }
  const dbName = extractDatabaseNameFromUri(uri);
  const { apply, backupAcknowledged, confirmDbName } = parseCleanupCliArgs(process.argv.slice(2));

  if (apply) {
    assertSafeCleanupApply({
      databaseName: dbName,
      confirmDbName,
      backupAcknowledged,
      nodeEnv: process.env.NODE_ENV,
    });
  }

  const allowRest = (process.env.OPS_TEST_RESTAURANT_IDS || '').split(',').map((s) => s.trim()).filter(Boolean);
  const allowCust = (process.env.OPS_TEST_CUSTOMER_IDS || '').split(',').map((s) => s.trim()).filter(Boolean);

  await mongoose.connect(uri);
  try {
    const out = await cleanupTestDataInDb({
      apply,
      confirmDbName,
      backupAcknowledged,
      databaseName: dbName || mongoose.connection.db?.databaseName,
      allowRestaurantIds: allowRest,
      allowCustomerIds: allowCust,
    });
    console.log(JSON.stringify(out, null, 2));
  } finally {
    await mongoose.disconnect();
  }
}

if (require.main === module) {
  main().catch((err) => {
    console.error('[cleanup-test-data] Refused / Failed:', err?.message || err);
    process.exit(1);
  });
}
