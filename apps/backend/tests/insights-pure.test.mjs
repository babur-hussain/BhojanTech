import assert from 'node:assert/strict';
import test, { after } from 'node:test';

import { redis } from '../dist/config/redis.js';
import {
  cohortBucket,
  computeChurn,
  estimateCLV12m,
  rfmSegmentOf,
  scoreRFM,
  scoreRFMFixed,
  upliftWithCI,
} from '../dist/services/insights/rules.js';
import { recommendOffers } from '../dist/services/insights/nbo.js';
import { robustZScore } from '../dist/services/insights/anomalies.js';

after(async () => {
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

test('scoreRFM uses fixed thresholds when n < 50 and empirical quintiles when n >= 50', () => {
  // Small cohort (< 50): fixed thresholds
  const small = scoreRFM([
    { id: 'c1', recencyDays: 3, frequency: 12, monetaryINR: 12000 },
    { id: 'c2', recencyDays: 120, frequency: 1, monetaryINR: 300 },
  ]);
  assert.deepEqual(small.get('c1'), { r: 5, f: 5, m: 5, segment: 'Champions' });
  assert.deepEqual(small.get('c2'), { r: 1, f: 1, m: 1, segment: 'Lost' });

  // Fixed threshold boundaries
  assert.equal(scoreRFMFixed({ id: 'x', recencyDays: 7, frequency: 10, monetaryINR: 10000 }).r, 5);
  assert.equal(scoreRFMFixed({ id: 'x', recencyDays: 91, frequency: 1, monetaryINR: 799 }).m, 1);

  // Large cohort (n = 60 >= 50): empirical quintiles
  const largeInput = Array.from({ length: 60 }, (_, i) => ({
    id: `u${i}`,
    recencyDays: i + 1, // 1..60
    frequency: 60 - i, // 60..1
    monetaryINR: (60 - i) * 100, // 6000..100
  }));
  const large = scoreRFM(largeInput);
  assert.equal(large.size, 60);
  // Most recent, highest frequency & spend -> 5,5,5 Champions
  assert.deepEqual(large.get('u0'), { r: 5, f: 5, m: 5, segment: 'Champions' });
  // Oldest, lowest frequency & spend -> 1,1,1 Lost
  assert.deepEqual(large.get('u59'), { r: 1, f: 1, m: 1, segment: 'Lost' });
  // Mid cohort member should sit near middle quintiles
  const mid = large.get('u30');
  assert.ok(mid.r >= 2 && mid.r <= 4);
  assert.ok(mid.f >= 2 && mid.f <= 4);
});

test('rfmSegmentOf maps all 11 standard CRM segments deterministically', () => {
  assert.equal(rfmSegmentOf(5, 5, 5), 'Champions');
  assert.equal(rfmSegmentOf(4, 3, 4), 'Loyal');
  assert.equal(rfmSegmentOf(4, 2, 1), 'Potential Loyalist');
  assert.equal(rfmSegmentOf(5, 1, 2), 'New');
  assert.equal(rfmSegmentOf(4, 1, 2), 'Promising');
  assert.equal(rfmSegmentOf(3, 2, 2), 'Needs Attention');
  assert.equal(rfmSegmentOf(3, 1, 1), 'About to Sleep');
  assert.equal(rfmSegmentOf(1, 5, 5), 'Cannot Lose');
  assert.equal(rfmSegmentOf(2, 3, 2), 'At Risk');
  assert.equal(rfmSegmentOf(2, 1, 1), 'Hibernating');
  assert.equal(rfmSegmentOf(1, 2, 2), 'Hibernating');
  assert.equal(rfmSegmentOf(1, 1, 1), 'Lost');
});

test('computeChurn handles regular, irregular, new (<3 orders), and long-gap customers', () => {
  const day = 86_400_000;
  const now = new Date('2026-06-15T12:00:00Z');

  // 1. Regular visitor ordering every 10 days; last ordered 5 days ago -> ratio 0.5 -> LOW
  const regular = computeChurn({
    now,
    orderDates: [
      new Date(now.getTime() - 35 * day),
      new Date(now.getTime() - 25 * day),
      new Date(now.getTime() - 15 * day),
      new Date(now.getTime() - 5 * day),
    ],
  });
  assert.equal(regular.expectedIntervalDays, 10);
  assert.equal(regular.level, 'LOW');
  assert.ok(regular.score < 30);
  assert.ok(regular.expectedNextVisitAt instanceof Date);

  // 2. Irregular visitor: gaps 2, 28, 4, 30, 5 -> median sorted [2,4,5,28,30] = 5 days; last ordered 12 days ago -> ratio 2.4 -> HIGH
  const irregular = computeChurn({
    now,
    orderDates: [
      new Date(now.getTime() - 81 * day),
      new Date(now.getTime() - 79 * day),
      new Date(now.getTime() - 51 * day),
      new Date(now.getTime() - 47 * day),
      new Date(now.getTime() - 17 * day),
      new Date(now.getTime() - 12 * day),
    ],
  });
  assert.equal(irregular.expectedIntervalDays, 5);
  assert.equal(irregular.level, 'HIGH');
  assert.ok(irregular.score >= 60 && irregular.score < 85);

  // 3. New customer (< 3 orders): uses restaurantMedianIntervalDays clamped [7, 90]
  const newCustomer = computeChurn({
    now,
    orderDates: [new Date(now.getTime() - 24 * day)],
    restaurantMedianIntervalDays: 20,
  });
  assert.equal(newCustomer.expectedIntervalDays, 20);
  assert.equal(newCustomer.level, 'MEDIUM');

  // 4. Very long gap -> saturates at 100 LAPSED
  const lapsed = computeChurn({
    now,
    orderDates: [
      new Date(now.getTime() - 400 * day),
      new Date(now.getTime() - 390 * day),
      new Date(now.getTime() - 380 * day),
    ],
  });
  assert.equal(lapsed.score, 100);
  assert.equal(lapsed.level, 'LAPSED');

  // 5. No orders -> score 100 LAPSED, expectedNextVisitAt null
  const empty = computeChurn({ now, orderDates: [] });
  assert.equal(empty.score, 100);
  assert.equal(empty.level, 'LAPSED');
  assert.equal(empty.expectedNextVisitAt, null);
});

test('estimateCLV12m caps by tenure/orderCount and attenuates with churnScore', () => {
  const now = new Date('2026-06-15T00:00:00Z');
  const yearAgo = new Date('2025-06-15T00:00:00Z');

  // 1 order in 365 days -> annualized 1 order * AOV 1000 * 1.0 = 1000
  const oneOrder = estimateCLV12m({ aovINR: 1000, orderCount: 1, firstOrderAt: yearAgo, now });
  assert.equal(oneOrder, 1000);

  // 10 orders over 30 days -> annualized ~121 -> capped at 52 * AOV 500 = 26000
  const highFreq = estimateCLV12m({
    aovINR: 500,
    orderCount: 10,
    firstOrderAt: new Date('2026-05-20T00:00:00Z'),
    now,
    churnScore: 0,
  });
  assert.equal(highFreq, 26000);

  // High churn lowers estimate vs low churn
  const withChurn = estimateCLV12m({
    aovINR: 500,
    orderCount: 10,
    firstOrderAt: new Date('2026-05-20T00:00:00Z'),
    now,
    churnScore: 80,
  });
  assert.ok(withChurn < highFreq);
  assert.equal(estimateCLV12m({ aovINR: 0, orderCount: 5, firstOrderAt: yearAgo, now }), 0);
});

test('cohortBucket respects IST (+05:30) calendar month boundaries', () => {
  // 2026-03-31 18:29:59 UTC == 2026-03-31 23:59:59 IST -> 2026-03
  assert.equal(cohortBucket(new Date('2026-03-31T18:29:59Z')), '2026-03');
  // 2026-03-31 18:30:00 UTC == 2026-04-01 00:00:00 IST -> 2026-04
  assert.equal(cohortBucket(new Date('2026-03-31T18:30:00Z')), '2026-04');
});

test('upliftWithCI returns insufficientData below sample threshold and normal-approx CI above', () => {
  const small = upliftWithCI({
    treatmentConverted: 10,
    treatmentTotal: 25,
    controlConverted: 5,
    controlTotal: 40,
  });
  assert.equal(small.insufficientData, true);
  assert.equal(small.upliftPct, null);
  assert.equal(small.ci95LowPct, null);
  assert.equal(small.ci95HighPct, null);

  const large = upliftWithCI({
    treatmentConverted: 60,
    treatmentTotal: 200,
    controlConverted: 30,
    controlTotal: 200,
  });
  assert.equal(large.insufficientData, false);
  assert.equal(large.upliftPct, 15);
  assert.ok(large.ci95LowPct !== null && large.ci95LowPct > 0 && large.ci95LowPct < 15);
  assert.ok(large.ci95HighPct !== null && large.ci95HighPct > 15);
});

test('recommendOffers covers all 8 candidates and enforces 3-day cooldown, cost caps, and stacking', () => {
  const now = new Date('2026-06-15T12:00:00Z');
  const tenDaysAgo = new Date(now.getTime() - 10 * 86_400_000);
  const twoDaysAgo = new Date(now.getTime() - 2 * 86_400_000);

  const baseMetrics = {
    lastOrderAt: tenDaysAgo,
    orderCount: 15,
    totalSpendINR: 15000,
    aovINR: 1000,
    rfm: { r: 5, f: 5, m: 5, segment: 'Champions' },
    churn: { score: 72, level: 'HIGH' },
    favoriteCategories: [{ categoryId: 'cat1', name: 'Mains', count: 10 }],
    favoriteItems: [{ menuItemId: 'item1', name: 'Butter Chicken', count: 8 }],
    pointsToNextReward: 50,
  };

  const baseLoyalty = {
    availablePoints: 450,
    pointsPerRupeeRedemption: 1,
    tier: 'GOLD',
    tierDiscountPercent: 10,
    birthdayMonth: 6, // June
    expiringPoints: 100,
    stampCards: [{ programId: 'sp1', programName: 'Chai Club', stampCount: 8, stampsRequired: 9 }],
    nextTierName: 'PLATINUM',
    spendToNextTierINR: 1000,
    nextTierMinSpendINR: 20000,
    offersIssuedThisMonth: 0,
    offerBudgetUsedQuarterINR: 0,
    hasMessagingOptIn: false,
  };

  const offers = {
    rewards: [{ id: 'rw1', name: 'Free Dessert', costPoints: 500, estimatedCostINR: 120 }],
    coupons: [
      { id: 'cp1', name: 'Welcome Back 100', code: 'BACK100', estimatedCostINR: 100, withTierDiscount: true },
    ],
    categories: [
      { id: 'cat1', name: 'Mains' },
      { id: 'cat2', name: 'Desserts' },
    ],
  };

  // Guardrail 1: No recommendations when ordered within last 3 days
  const recentBlocked = recommendOffers(
    { ...baseMetrics, lastOrderAt: twoDaysAgo },
    baseLoyalty,
    offers,
    {},
    now
  );
  assert.deepEqual(recentBlocked, []);

  // Guardrail 2: High cap lets all paid + zero-cost candidates appear, with IN_PERSON_ONLY when no opt-in
  const allHighCap = recommendOffers(
    baseMetrics,
    { ...baseLoyalty, hasMessagingOptIn: false },
    offers,
    { offerBudgetPerCustomerQuarterINR: 1000, maxOffersPerCustomerPerMonth: 10 },
    now
  );
  const codes = new Set(allHighCap.map((c) => c.reasonCode));
  assert.ok(codes.has('POINTS_NEAR_REWARD'));
  assert.ok(codes.has('EXPIRING_SOON'));
  assert.ok(codes.has('STAMP_CARD_NEAR'));
  assert.ok(codes.has('TIER_UPGRADE_NEAR'));
  assert.ok(codes.has('WINBACK_CHURN'));
  assert.ok(codes.has('BIRTHDAY_MONTH'));
  assert.ok(codes.has('CHAMPION_FAVORITE_COMPLIMENTARY'));
  assert.ok(codes.has('CATEGORY_CROSS_SELL'));
  assert.ok(allHighCap.every((c) => c.deliveryMode === 'IN_PERSON_ONLY'));

  // With opt-in + monthly cap of 1 paid offer & tight quarter budget
  const capped = recommendOffers(
    baseMetrics,
    { ...baseLoyalty, hasMessagingOptIn: true, offerBudgetUsedQuarterINR: 420 },
    offers,
    { offerBudgetPerCustomerQuarterINR: 500, maxOffersPerCustomerPerMonth: 1, tierDiscountStacksWithPoints: false },
    now
  );
  assert.ok(capped.every((c) => c.deliveryMode === 'MESSAGEABLE'));
  const paidCount = capped.filter((c) => c.estimatedCostINR > 0).length;
  const totalPaidCost = capped.reduce((s, c) => s + c.estimatedCostINR, 0);
  assert.ok(paidCount <= 1);
  assert.ok(totalPaidCost <= 80); // 500 - 420 = 80 budget left
  const pointsCand = capped.find((c) => c.reasonCode === 'POINTS_NEAR_REWARD');
  assert.equal(pointsCand?.stackingCompatible, false);
});

test('robustZScore computes median/MAD accurately and handles zero-variance baselines', () => {
  // Normal baseline with variance: median = 10, absDevs = [2, 1, 0, 1, 2], MAD = 1
  const res = robustZScore(25, [8, 9, 10, 11, 12]);
  assert.equal(res.median, 10);
  assert.equal(res.mad, 1);
  assert.ok(res.score > 9); // (25 - 10) / 1.4826 = 10.12

  // Zero-variance baseline (all identical 10): does not return NaN or Infinity
  const zeroVar = robustZScore(20, [10, 10, 10, 10, 10]);
  assert.equal(zeroVar.median, 10);
  assert.equal(zeroVar.mad, 0);
  assert.ok(Number.isFinite(zeroVar.score) && zeroVar.score > 0);

  // All-zero baseline with custom scale
  const allZero = robustZScore(5, [0, 0, 0, 0, 0], { zeroVarianceScale: 1 });
  assert.equal(allZero.median, 0);
  assert.equal(allZero.score, 5);

  // Empty baseline
  assert.deepEqual(robustZScore(5, []), { score: 0, median: 0, mad: 0 });
});
