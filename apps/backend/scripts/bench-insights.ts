import mongoose from 'mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { UserRole } from '@restaurant/types';
import { redis } from '../src/config/redis';
import { Alert } from '../src/models/Alert';
import { CustomerMetrics } from '../src/models/CustomerMetrics';
import { Invoice } from '../src/models/Invoice';
import { LoyaltyDailySnapshot } from '../src/models/LoyaltyDailySnapshot';
import { LoyaltyTransaction } from '../src/models/LoyaltyTransaction';
import { Order } from '../src/models/Order';
import { scanAnomaliesForRestaurant, getStaffActivity } from '../src/services/insights/anomalies';
import { recomputeCustomerMetricsBatch } from '../src/services/insights/metrics';
import {
  getInsightsBranches,
  getInsightsCohorts,
  getInsightsCustomers,
  getInsightsOffers,
  getInsightsOverview,
  getInsightsSegments,
  getInsightsTiers,
  InsightsScope,
} from '../src/services/insights/queries';
import { computeDailySnapshotForRestaurant, rebuildSnapshots } from '../src/services/insights/snapshots';
import { getISTDateISO, getISTDayRange, shiftISTDateISO } from '../src/utils/istDate';
import { seedAnalyticsDemoDataset } from './seed-analytics-demo';
import { assertNotProductionEnv, assertNonProdDatabaseUri, assertSafeMongoTarget } from '../src/utils/opsGuards';

function extractPlanStage(plan: any): string {
  if (!plan) return 'UNKNOWN';
  if (plan.stage === 'COLLSCAN') return 'COLLSCAN';
  if (plan.stage === 'IXSCAN') return 'IXSCAN';
  if (plan.inputStage) return extractPlanStage(plan.inputStage);
  if (Array.isArray(plan.inputStages)) {
    for (const s of plan.inputStages) {
      const found = extractPlanStage(s);
      if (found === 'COLLSCAN') return 'COLLSCAN';
      if (found === 'IXSCAN') return 'IXSCAN';
    }
  }
  if (Array.isArray(plan.shards)) {
    for (const sh of plan.shards) {
      const found = extractPlanStage(sh.executionStages || sh.winningPlan);
      if (found) return found;
    }
  }
  return plan.stage || 'UNKNOWN';
}

async function explainStage(label: string, promise: Promise<any>) {
  const exp = await promise;
  const stats = exp?.executionStats || exp?.stages?.[0]?.$cursor?.executionStats;
  const winningPlan = exp?.queryPlanner?.winningPlan || exp?.stages?.[0]?.$cursor?.queryPlanner?.winningPlan;
  const stage = extractPlanStage(stats?.executionStages || winningPlan);
  const docsExamined = stats?.totalDocsExamined ?? '?';
  const keysExamined = stats?.totalKeysExamined ?? '?';
  console.log(`  [Explain] ${label}: stage=${stage} keysExamined=${keysExamined} docsExamined=${docsExamined}`);
  if (stage === 'COLLSCAN') {
    throw new Error(`Hot-path COLLSCAN detected on ${label}`);
  }
}

async function timeIt<T>(label: string, fn: () => Promise<T>): Promise<T> {
  const t0 = performance.now();
  const res = await fn();
  const ms = (performance.now() - t0).toFixed(1);
  console.log(`  [Bench] ${label}: ${ms} ms`);
  return res;
}

async function main() {
  assertNotProductionEnv('bench-insights.ts');
  let replSet: MongoMemoryReplSet | null = null;
  let restaurantId = process.env.DEMO_RESTAURANT_ID || '';

  if (process.env.MONGODB_URI) {
    assertSafeMongoTarget(process.env.MONGODB_URI);
    assertNonProdDatabaseUri(process.env.MONGODB_URI, 'bench-insights.ts', /demo|test|bench/i);
    await mongoose.connect(process.env.MONGODB_URI);
  } else {
    console.log('[Bench] No MONGODB_URI set — launching ephemeral MongoMemoryReplSet for synthetic benchmark...');
    replSet = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
    await mongoose.connect(replSet.getUri());
  }

  // Ensure all model indexes are built before benchmarking & explaining
  await Promise.all([
    Invoice.syncIndexes(),
    Order.syncIndexes(),
    CustomerMetrics.syncIndexes(),
    LoyaltyDailySnapshot.syncIndexes(),
    LoyaltyTransaction.syncIndexes(),
    Alert.syncIndexes(),
  ]);

  if (!restaurantId) {
    const customersCount = Number(process.env.BENCH_CUSTOMERS || 5000);
    const ordersCount = Number(process.env.BENCH_ORDERS || 50000);
    const daysSpan = Number(process.env.BENCH_DAYS || 365);
    const seeded = await seedAnalyticsDemoDataset({ customersCount, ordersCount, daysSpan });
    restaurantId = seeded.restaurantId;
  }

  const rid = new mongoose.Types.ObjectId(restaurantId);
  const todayIST = getISTDateISO(new Date());
  const ydayIST = shiftISTDateISO(todayIST, -1);
  const { start, end } = getISTDayRange(ydayIST);
  const scope: InsightsScope = {
    restaurantId,
    rid,
    branchScopeKey: 'all',
    branchId: null,
    branchIdsAllowed: null,
  };

  console.log(`\n=== Running Insights Scale Benchmark (restaurantId=${restaurantId}) ===`);
  await timeIt('Nightly snapshot (1 IST day)', () =>
    computeDailySnapshotForRestaurant({ restaurantId, branchId: null, dateStr: ydayIST })
  );
  await timeIt('Rebuild snapshots (30 IST days)', () =>
    rebuildSnapshots({ restaurantId, from: shiftISTDateISO(ydayIST, -29), to: ydayIST })
  );
  await timeIt('CustomerMetrics full batch recompute (cursor 500)', () =>
    recomputeCustomerMetricsBatch({ restaurantId })
  );
  await timeIt('Anomaly scan (7d + 30d)', () =>
    scanAnomaliesForRestaurant({ restaurantId })
  );

  await timeIt('GET /insights/overview?range=30d', () => getInsightsOverview(scope, { range: '30d' }));
  await timeIt('GET /insights/cohorts?cohorts=12', () => getInsightsCohorts(scope, { cohorts: 12 }));
  await timeIt('GET /insights/segments', () => getInsightsSegments(scope));
  await timeIt('GET /insights/customers?limit=25', () => getInsightsCustomers(scope, { limit: 25 }, false));
  await timeIt('GET /insights/tiers?range=30d', () => getInsightsTiers(scope, { range: '30d' }));
  await timeIt('GET /insights/branches?range=30d', () => getInsightsBranches(scope, { range: '30d' }));
  await timeIt('GET /insights/offers?range=30d', () => getInsightsOffers(scope, { range: '30d' }));
  await timeIt('GET /insights/staff?range=30d', () => getStaffActivity(scope, { range: '30d' }));

  console.log('\n=== Hot-Path Query Index Explain ===');
  await explainStage(
    'Invoice (restaurantId + createdAt range)',
    Invoice.collection.find({ restaurantId: rid, createdAt: { $gte: start, $lte: end } }).explain('executionStats')
  );
  await explainStage(
    'Invoice (restaurantId + customerPhone)',
    Invoice.collection.find({ restaurantId: rid, customerPhone: '9100000001' }).explain('executionStats')
  );
  await explainStage(
    'LoyaltyDailySnapshot (restaurantId + branchId + date)',
    LoyaltyDailySnapshot.collection
      .find({ restaurantId: rid, branchId: null, date: { $gte: shiftISTDateISO(ydayIST, -29), $lte: ydayIST } })
      .explain('executionStats')
  );
  await explainStage(
    'CustomerMetrics (restaurantId + rfm.segment)',
    CustomerMetrics.collection.find({ restaurantId: rid, 'rfm.segment': 'Champions' }).explain('executionStats')
  );
  await explainStage(
    'CustomerMetrics (restaurantId + churn.level)',
    CustomerMetrics.collection.find({ restaurantId: rid, 'churn.level': 'HIGH' }).explain('executionStats')
  );
  await explainStage(
    'LoyaltyTransaction (restaurantId + createdAt)',
    LoyaltyTransaction.collection.find({ restaurantId: rid, createdAt: { $gte: start, $lte: end } }).explain('executionStats')
  );
  await explainStage(
    'Alert (restaurantId + status)',
    Alert.collection.find({ restaurantId: rid, status: 'OPEN' }).explain('executionStats')
  );

  await mongoose.disconnect();
  if (replSet) await replSet.stop();
  if (redis) {
    try {
      await redis.quit();
    } catch {
      try {
        redis.disconnect();
      } catch {
        // ignore
      }
    }
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
