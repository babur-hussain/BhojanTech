import type { ChurnLevel, Daypart, RFMSegment } from '../../models/CustomerMetrics';
import { getISTDateParts, getISTMonthISO } from '../../utils/istDate';

export type { ChurnLevel, Daypart, RFMSegment };

export interface RFMInput {
  id: string;
  recencyDays: number;
  frequency: number;
  monetaryINR: number;
}

export interface RFMScore {
  r: number;
  f: number;
  m: number;
  segment: RFMSegment;
}

export function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

export function computeMedian(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return sorted[mid];
  return (sorted[mid - 1] + sorted[mid]) / 2;
}

/**
 * Computes empirical percentile cutoffs [p20, p40, p60, p80] for an ascending array.
 */
function quintileCutoffs(sortedAsc: number[]): [number, number, number, number] {
  const pick = (q: number) => {
    const idx = Math.min(sortedAsc.length - 1, Math.max(0, Math.floor(q * (sortedAsc.length - 1))));
    return sortedAsc[idx];
  };
  return [pick(0.2), pick(0.4), pick(0.6), pick(0.8)];
}

/**
 * Scores a value 1..5 using fixed Indian-restaurant thresholds when n < 50:
 * - Recency (days since last order, lower is better): <=7->5, <=21->4, <=45->3, <=90->2, >90->1
 * - Frequency (paid orders): >=10->5, >=6->4, >=3->3, >=2->2, 1->1
 * - Monetary (total spend INR): >=10000->5, >=5000->4, >=2000->3, >=800->2, <800->1
 */
export function scoreRFMFixed(input: RFMInput): RFMScore {
  const r =
    input.recencyDays <= 7 ? 5 : input.recencyDays <= 21 ? 4 : input.recencyDays <= 45 ? 3 : input.recencyDays <= 90 ? 2 : 1;
  const f =
    input.frequency >= 10 ? 5 : input.frequency >= 6 ? 4 : input.frequency >= 3 ? 3 : input.frequency >= 2 ? 2 : 1;
  const m =
    input.monetaryINR >= 10000 ? 5 : input.monetaryINR >= 5000 ? 4 : input.monetaryINR >= 2000 ? 3 : input.monetaryINR >= 800 ? 2 : 1;
  return { r, f, m, segment: rfmSegmentOf(r, f, m) };
}

/**
 * Maps (R, F, M) quintile scores (1..5) into 11 standard CRM segments.
 *
 * Mapping table:
 * - Champions         : R >= 4, F >= 4, M >= 4
 * - Loyal             : R >= 3, F >= 3, M >= 3 (excluding Champions)
 * - Potential Loyalist: R >= 4, F in 2..3
 * - New               : R == 5, F == 1
 * - Promising         : R == 4, F == 1
 * - Needs Attention   : R == 3, (F >= 3 or (F >= 2 and M >= 2))
 * - About to Sleep    : R == 3, F <= 2 (not Needs Attention)
 * - Cannot Lose       : R <= 2, F >= 4, M >= 4
 * - At Risk           : (R == 2 and F >= 2) or (R == 1 and F >= 2 and M >= 3)
 * - Hibernating       : (R == 2 and F == 1) or (R == 1 and F >= 2 and M < 3)
 * - Lost              : R == 1, F == 1
 */
export function rfmSegmentOf(r: number, f: number, m: number): RFMSegment {
  if (r >= 4 && f >= 4 && m >= 4) return 'Champions';
  if (r >= 3 && f >= 3 && m >= 3) return 'Loyal';
  if (r >= 4 && f >= 2 && f <= 3) return 'Potential Loyalist';
  if (r === 5 && f === 1) return 'New';
  if (r === 4 && f === 1) return 'Promising';
  if (r === 3 && (f >= 3 || (f >= 2 && m >= 2))) return 'Needs Attention';
  if (r === 3) return 'About to Sleep';
  if (r <= 2 && f >= 4 && m >= 4) return 'Cannot Lose';
  if ((r === 2 && f >= 2) || (r === 1 && f >= 2 && m >= 3)) return 'At Risk';
  if ((r === 2 && f === 1) || (r === 1 && f >= 2)) return 'Hibernating';
  return 'Lost';
}

/**
 * Scores a cohort of restaurant customers using per-dimension empirical quintiles when n >= 50,
 * or falls back to deterministic fixed thresholds (`scoreRFMFixed`) when n < 50.
 */
export function scoreRFM(customers: RFMInput[]): Map<string, RFMScore> {
  const result = new Map<string, RFMScore>();
  if (customers.length === 0) return result;

  if (customers.length < 50) {
    for (const c of customers) {
      result.set(c.id, scoreRFMFixed(c));
    }
    return result;
  }

  const rVals = customers.map((c) => c.recencyDays).sort((a, b) => a - b);
  const fVals = customers.map((c) => c.frequency).sort((a, b) => a - b);
  const mVals = customers.map((c) => c.monetaryINR).sort((a, b) => a - b);

  const [r20, r40, r60, r80] = quintileCutoffs(rVals);
  const [f20, f40, f60, f80] = quintileCutoffs(fVals);
  const [m20, m40, m60, m80] = quintileCutoffs(mVals);

  const scoreAsc = (val: number, cut: [number, number, number, number]) => {
    if (val <= cut[0]) return 1;
    if (val <= cut[1]) return 2;
    if (val <= cut[2]) return 3;
    if (val <= cut[3]) return 4;
    return 5;
  };

  // For recencyDays, smaller = more recent = higher score (5)
  const scoreRecency = (days: number) => {
    if (days <= r20) return 5;
    if (days <= r40) return 4;
    if (days <= r60) return 3;
    if (days <= r80) return 2;
    return 1;
  };

  for (const c of customers) {
    const r = scoreRecency(c.recencyDays);
    const f = scoreAsc(c.frequency, [f20, f40, f60, f80]);
    const m = scoreAsc(c.monetaryINR, [m20, m40, m60, m80]);
    result.set(c.id, { r, f, m, segment: rfmSegmentOf(r, f, m) });
  }

  return result;
}

export interface ChurnComputation {
  score: number;
  level: ChurnLevel;
  expectedNextVisitAt: Date | null;
  expectedIntervalDays: number;
  ratio: number;
}

/**
 * Deterministic churn scorer (no ML, no clock).
 *
 * Expected interval:
 * - >= 3 paid orders: median of the last up to 6 inter-order gaps (each clamped >= 1 day), clamped to [3, 180] days.
 * - < 3 paid orders: restaurantMedianIntervalDays (default 21), clamped to [7, 90] days.
 *
 * Ratio = daysSinceLast / expectedInterval -> piecewise linear score [0..100]:
 * - ratio <= 0.75 -> 0..15
 * - 0.75 < ratio <= 1.25 -> 15..35
 * - 1.25 < ratio <= 2.00 -> 35..65
 * - 2.00 < ratio <= 3.50 -> 65..90
 * - ratio > 3.50 -> 90..100 (saturates at ratio = 6.0)
 *
 * Levels: LOW (<30), MEDIUM (30..59), HIGH (60..84), LAPSED (>=85).
 */
export function computeChurn(input: {
  orderDates: Date[];
  now: Date;
  restaurantMedianIntervalDays?: number;
}): ChurnComputation {
  const sorted = [...input.orderDates]
    .map((d) => new Date(d))
    .filter((d) => !isNaN(d.getTime()))
    .sort((a, b) => a.getTime() - b.getTime());

  if (sorted.length === 0) {
    return {
      score: 100,
      level: 'LAPSED',
      expectedNextVisitAt: null,
      expectedIntervalDays: clamp(input.restaurantMedianIntervalDays ?? 21, 7, 90),
      ratio: 6,
    };
  }

  const lastOrder = sorted[sorted.length - 1];
  const daysSinceLast = Math.max(0, (input.now.getTime() - lastOrder.getTime()) / 86_400_000);

  let expectedIntervalDays: number;
  if (sorted.length >= 3) {
    const gaps: number[] = [];
    for (let i = 1; i < sorted.length; i++) {
      const gap = Math.max(1, (sorted[i].getTime() - sorted[i - 1].getTime()) / 86_400_000);
      gaps.push(gap);
    }
    const recentGaps = gaps.slice(-6);
    expectedIntervalDays = clamp(computeMedian(recentGaps), 3, 180);
  } else {
    expectedIntervalDays = clamp(input.restaurantMedianIntervalDays ?? 21, 7, 90);
  }

  const ratio = daysSinceLast / expectedIntervalDays;
  let score: number;
  if (ratio <= 0.75) {
    score = Math.round((ratio / 0.75) * 15);
  } else if (ratio <= 1.25) {
    score = Math.round(15 + ((ratio - 0.75) / 0.5) * 20);
  } else if (ratio <= 2.0) {
    score = Math.round(35 + ((ratio - 1.25) / 0.75) * 30);
  } else if (ratio <= 3.5) {
    score = Math.round(65 + ((ratio - 2.0) / 1.5) * 25);
  } else {
    score = Math.round(90 + Math.min(1, (ratio - 3.5) / 2.5) * 10);
  }
  score = clamp(score, 0, 100);

  const level: ChurnLevel =
    score < 30 ? 'LOW' : score < 60 ? 'MEDIUM' : score < 85 ? 'HIGH' : 'LAPSED';

  const expectedNextVisitAt = new Date(lastOrder.getTime() + expectedIntervalDays * 86_400_000);

  return {
    score,
    level,
    expectedNextVisitAt,
    expectedIntervalDays: +expectedIntervalDays.toFixed(1),
    ratio: +ratio.toFixed(3),
  };
}

/**
 * Estimated 12-month revenue (no margin): AOV * expected orders in next 12 months,
 * capped by customer tenure/order-count confidence and attenuated by churn score.
 */
export function estimateCLV12m(input: {
  aovINR: number;
  orderCount: number;
  firstOrderAt: Date;
  now: Date;
  churnScore?: number;
}): number {
  if (input.aovINR <= 0 || input.orderCount <= 0) return 0;
  const tenureDays = Math.max(30, (input.now.getTime() - input.firstOrderAt.getTime()) / 86_400_000);
  const annualizedFreq = (input.orderCount / tenureDays) * 365;
  const tenureCap = input.orderCount <= 1 ? 4 : input.orderCount === 2 ? 12 : 52;
  const expectedOrders = Math.min(annualizedFreq, tenureCap);
  const survivalFactor = input.churnScore != null ? clamp(1 - input.churnScore / 130, 0.15, 1) : 1;
  return +Math.max(0, input.aovINR * expectedOrders * survivalFactor).toFixed(2);
}

/**
 * Returns IST calendar month bucket YYYY-MM for cohort grouping.
 */
export function cohortBucket(date: Date): string {
  return getISTMonthISO(date);
}

export interface UpliftResult {
  insufficientData: boolean;
  upliftPct: number | null;
  ci95LowPct: number | null;
  ci95HighPct: number | null;
  pTreatmentPct: number;
  pControlPct: number;
  treatmentTotal: number;
  controlTotal: number;
}

/**
 * Two-proportion uplift difference with normal-approximation 95% confidence interval.
 * Returns `insufficientData: true` if either arm has fewer than `minSamplePerArm` (default 30) observations.
 */
export function upliftWithCI(input: {
  treatmentConverted: number;
  treatmentTotal: number;
  controlConverted: number;
  controlTotal: number;
  minSamplePerArm?: number;
}): UpliftResult {
  const minSample = input.minSamplePerArm ?? 30;
  const tTot = Math.max(0, input.treatmentTotal);
  const cTot = Math.max(0, input.controlTotal);
  const tConv = clamp(input.treatmentConverted, 0, tTot);
  const cConv = clamp(input.controlConverted, 0, cTot);

  const p1 = tTot > 0 ? tConv / tTot : 0;
  const p0 = cTot > 0 ? cConv / cTot : 0;

  if (tTot < minSample || cTot < minSample) {
    return {
      insufficientData: true,
      upliftPct: null,
      ci95LowPct: null,
      ci95HighPct: null,
      pTreatmentPct: +(p1 * 100).toFixed(2),
      pControlPct: +(p0 * 100).toFixed(2),
      treatmentTotal: tTot,
      controlTotal: cTot,
    };
  }

  const diff = p1 - p0;
  const se = Math.sqrt((p1 * (1 - p1)) / tTot + (p0 * (1 - p0)) / cTot);
  const margin = 1.96 * se;

  return {
    insufficientData: false,
    upliftPct: +(diff * 100).toFixed(2),
    ci95LowPct: +((diff - margin) * 100).toFixed(2),
    ci95HighPct: +((diff + margin) * 100).toFixed(2),
    pTreatmentPct: +(p1 * 100).toFixed(2),
    pControlPct: +(p0 * 100).toFixed(2),
    treatmentTotal: tTot,
    controlTotal: cTot,
  };
}

/**
 * Classifies an order timestamp into an IST daypart.
 */
export function resolveDaypartIST(date: Date): Daypart {
  const { hours } = getISTDateParts(date);
  if (hours >= 6 && hours < 11) return 'BREAKFAST';
  if (hours >= 11 && hours < 16) return 'LUNCH';
  if (hours >= 16 && hours < 19) return 'SNACKS';
  if (hours >= 19 && hours < 23) return 'DINNER';
  return 'LATE_NIGHT';
}
