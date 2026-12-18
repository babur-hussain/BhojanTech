import type { ChurnLevel, RFMSegment } from '../../models/CustomerMetrics';
import { getISTDateParts } from '../../utils/istDate';

export type NBOReasonCode =
  | 'POINTS_NEAR_REWARD'
  | 'EXPIRING_SOON'
  | 'STAMP_CARD_NEAR'
  | 'TIER_UPGRADE_NEAR'
  | 'WINBACK_CHURN'
  | 'BIRTHDAY_MONTH'
  | 'CHAMPION_FAVORITE_COMPLIMENTARY'
  | 'CATEGORY_CROSS_SELL';

export interface NBOCustomerMetricsInput {
  lastOrderAt?: Date | string | null;
  orderCount: number;
  totalSpendINR: number;
  aovINR: number;
  rfm: { r: number; f: number; m: number; segment: RFMSegment };
  churn: { score: number; level: ChurnLevel };
  favoriteCategories?: { categoryId: string; name: string; count: number }[];
  favoriteItems?: { menuItemId: string; name: string; count: number }[];
  pointsToNextReward?: number | null;
}

export interface NBOLoyaltyStateInput {
  availablePoints: number;
  pointsPerRupeeRedemption: number;
  tier: string;
  tierDiscountPercent: number;
  birthdayMonth?: number | null;
  expiringPoints?: number;
  expiringVouchersCount?: number;
  expiringBonusINR?: number;
  stampCards?: {
    programId: string;
    programName: string;
    stampCount: number;
    stampsRequired: number;
  }[];
  nextTierName?: string | null;
  spendToNextTierINR?: number | null;
  nextTierMinSpendINR?: number | null;
  offersIssuedThisMonth?: number;
  offerBudgetUsedQuarterINR?: number;
  hasMessagingOptIn?: boolean;
}

export interface NBOEligibleOffersInput {
  rewards?: {
    id: string;
    name: string;
    costPoints: number;
    estimatedCostINR: number;
  }[];
  coupons?: {
    id: string;
    name: string;
    code: string;
    estimatedCostINR: number;
    withTierDiscount?: boolean;
    withPointsRedemption?: boolean;
  }[];
  categories?: {
    id: string;
    name: string;
  }[];
}

export interface NBOSettingsInput {
  offerBudgetPerCustomerQuarterINR?: number;
  maxOffersPerCustomerPerMonth?: number;
  tierDiscountStacksWithPoints?: boolean;
}

export interface NBOCandidate {
  reasonCode: NBOReasonCode;
  title: string;
  reason: string;
  estimatedCostINR: number;
  deliveryMode: 'MESSAGEABLE' | 'IN_PERSON_ONLY';
  stackingCompatible: boolean;
  score: number;
  engineAction: {
    kind: 'CLAIM_REWARD' | 'APPLY_COUPON' | 'ISSUE_VOUCHER' | 'EARN_POINTS' | 'COLLECT_STAMP';
    rewardId?: string;
    couponId?: string;
    couponCode?: string;
    voucherKind?: 'FLAT' | 'PERCENT';
    voucherValue?: number;
    voucherName?: string;
    menuItemId?: string;
    categoryId?: string;
  };
}

/**
 * Pure deterministic Next-Best-Offer recommender (no DB, no clock).
 * Consent, quiet hours, and frequency caps are enforced by the messaging pipeline;
 * this marks candidates as MESSAGEABLE vs IN_PERSON_ONLY and enforces:
 * - No offers if customer ordered in the last 3 days
 * - Per-customer quarterly cost cap (`offerBudgetPerCustomerQuarterINR`, default 500)
 * - Per-customer monthly offer count cap (`maxOffersPerCustomerPerMonth`, default 2)
 * - Discount stacking rules
 */
export function recommendOffers(
  customerMetrics: NBOCustomerMetricsInput,
  loyaltyState: NBOLoyaltyStateInput,
  eligibleOffers: NBOEligibleOffersInput,
  settings: NBOSettingsInput,
  now: Date
): NBOCandidate[] {
  // Guardrail 1: No offer for customers who ordered in the last 3 days
  if (customerMetrics.lastOrderAt) {
    const lastMs = new Date(customerMetrics.lastOrderAt).getTime();
    if (!isNaN(lastMs) && now.getTime() - lastMs <= 3 * 86_400_000) {
      return [];
    }
  }

  const maxOffersMonth = settings.maxOffersPerCustomerPerMonth ?? 2;
  const issuedMonth = loyaltyState.offersIssuedThisMonth ?? 0;
  if (issuedMonth >= maxOffersMonth) {
    return [];
  }

  const quarterCapINR = settings.offerBudgetPerCustomerQuarterINR ?? 500;
  const usedQuarterINR = loyaltyState.offerBudgetUsedQuarterINR ?? 0;
  const remainingQuarterINR = Math.max(0, quarterCapINR - usedQuarterINR);

  const deliveryMode: 'MESSAGEABLE' | 'IN_PERSON_ONLY' = loyaltyState.hasMessagingOptIn
    ? 'MESSAGEABLE'
    : 'IN_PERSON_ONLY';

  const hasTierDiscount = (loyaltyState.tierDiscountPercent || 0) > 0;
  const candidates: NBOCandidate[] = [];

  // 1. Points near a reward
  const sortedRewards = [...(eligibleOffers.rewards || [])]
    .filter((r) => r.costPoints > 0)
    .sort((a, b) => a.costPoints - b.costPoints);
  const nextReward = sortedRewards.find((r) => r.costPoints > loyaltyState.availablePoints);
  const ptsGap =
    customerMetrics.pointsToNextReward != null
      ? customerMetrics.pointsToNextReward
      : nextReward
      ? nextReward.costPoints - loyaltyState.availablePoints
      : null;

  if (nextReward && ptsGap != null && ptsGap > 0 && ptsGap <= Math.max(150, Math.round(nextReward.costPoints * 0.25))) {
    candidates.push({
      reasonCode: 'POINTS_NEAR_REWARD',
      title: `Almost unlocked: ${nextReward.name}`,
      reason: `Only ${ptsGap} more points needed to claim ${nextReward.name}`,
      estimatedCostINR: 0,
      deliveryMode,
      stackingCompatible: settings.tierDiscountStacksWithPoints !== false || !hasTierDiscount,
      score: 92,
      engineAction: { kind: 'EARN_POINTS', rewardId: nextReward.id },
    });
  }

  // 2. Expiring points, vouchers, or bonus
  if ((loyaltyState.expiringPoints || 0) > 0 || (loyaltyState.expiringVouchersCount || 0) > 0 || (loyaltyState.expiringBonusINR || 0) > 0) {
    const parts: string[] = [];
    if ((loyaltyState.expiringPoints || 0) > 0) parts.push(`${loyaltyState.expiringPoints} pts`);
    if ((loyaltyState.expiringVouchersCount || 0) > 0) parts.push(`${loyaltyState.expiringVouchersCount} voucher(s)`);
    if ((loyaltyState.expiringBonusINR || 0) > 0) parts.push(`₹${loyaltyState.expiringBonusINR} wallet bonus`);
    candidates.push({
      reasonCode: 'EXPIRING_SOON',
      title: 'Use expiring balance before it lapses',
      reason: `Customer has ${parts.join(', ')} expiring soon`,
      estimatedCostINR: 0,
      deliveryMode,
      stackingCompatible: true,
      score: 95,
      engineAction: { kind: 'CLAIM_REWARD' },
    });
  }

  // 3. Stamp card needing 1-2 more stamps
  const nearStamp = (loyaltyState.stampCards || []).find((sc) => {
    const rem = sc.stampsRequired - sc.stampCount;
    return rem >= 1 && rem <= 2;
  });
  if (nearStamp) {
    const rem = nearStamp.stampsRequired - nearStamp.stampCount;
    candidates.push({
      reasonCode: 'STAMP_CARD_NEAR',
      title: `${rem} stamp${rem > 1 ? 's' : ''} away: ${nearStamp.programName}`,
      reason: `Needs ${rem} more stamp${rem > 1 ? 's' : ''} to complete ${nearStamp.programName}`,
      estimatedCostINR: 0,
      deliveryMode,
      stackingCompatible: true,
      score: 88,
      engineAction: { kind: 'COLLECT_STAMP' },
    });
  }

  // 4. Tier upgrade near
  if (
    loyaltyState.nextTierName &&
    loyaltyState.spendToNextTierINR != null &&
    loyaltyState.spendToNextTierINR > 0 &&
    loyaltyState.spendToNextTierINR <= Math.max(2000, (loyaltyState.nextTierMinSpendINR || 0) * 0.2)
  ) {
    candidates.push({
      reasonCode: 'TIER_UPGRADE_NEAR',
      title: `Close to ${loyaltyState.nextTierName} tier`,
      reason: `Spend ₹${Math.ceil(loyaltyState.spendToNextTierINR).toLocaleString()} more to unlock ${loyaltyState.nextTierName}`,
      estimatedCostINR: 0,
      deliveryMode,
      stackingCompatible: true,
      score: 80,
      engineAction: { kind: 'EARN_POINTS' },
    });
  }

  // 5. Win-back for HIGH / LAPSED churn sized by RFM segment
  if (customerMetrics.churn.level === 'HIGH' || customerMetrics.churn.level === 'LAPSED') {
    const seg = customerMetrics.rfm.segment;
    const winbackValue =
      seg === 'Champions' || seg === 'Cannot Lose' || seg === 'Loyal'
        ? 200
        : seg === 'At Risk' || seg === 'Needs Attention'
        ? 100
        : 50;

    const matchingCoupon = (eligibleOffers.coupons || []).find(
      (c) => c.estimatedCostINR <= remainingQuarterINR && (!hasTierDiscount || c.withTierDiscount !== false)
    );
    if (matchingCoupon) {
      candidates.push({
        reasonCode: 'WINBACK_CHURN',
        title: `Win-back coupon ${matchingCoupon.code}`,
        reason: `${seg} guest at ${customerMetrics.churn.level} churn risk — offer ${matchingCoupon.name}`,
        estimatedCostINR: matchingCoupon.estimatedCostINR,
        deliveryMode,
        stackingCompatible: !hasTierDiscount || matchingCoupon.withTierDiscount !== false,
        score: 90,
        engineAction: {
          kind: 'APPLY_COUPON',
          couponId: matchingCoupon.id,
          couponCode: matchingCoupon.code,
        },
      });
    } else {
      candidates.push({
        reasonCode: 'WINBACK_CHURN',
        title: `Win-back ₹${winbackValue} voucher`,
        reason: `${seg} guest at ${customerMetrics.churn.level} churn risk — sized ₹${winbackValue} welcome-back treat`,
        estimatedCostINR: winbackValue,
        deliveryMode,
        stackingCompatible: true,
        score: 89,
        engineAction: {
          kind: 'ISSUE_VOUCHER',
          voucherKind: 'FLAT',
          voucherValue: winbackValue,
          voucherName: `We Miss You ₹${winbackValue} Off`,
        },
      });
    }
  }

  // 6. Birthday month
  const istMonth = getISTDateParts(now).month;
  if (loyaltyState.birthdayMonth && loyaltyState.birthdayMonth === istMonth) {
    const bdayVal = 150;
    candidates.push({
      reasonCode: 'BIRTHDAY_MONTH',
      title: 'Birthday Celebration Treat',
      reason: 'Customer birthday month — offer a birthday voucher',
      estimatedCostINR: bdayVal,
      deliveryMode,
      stackingCompatible: true,
      score: 86,
      engineAction: {
        kind: 'ISSUE_VOUCHER',
        voucherKind: 'FLAT',
        voucherValue: bdayVal,
        voucherName: 'Happy Birthday Treat',
      },
    });
  }

  // 7. Complimentary favourite item for Champions
  if (customerMetrics.rfm.segment === 'Champions' && (customerMetrics.favoriteItems || []).length > 0) {
    const fav = customerMetrics.favoriteItems![0];
    const compCost = Math.min(200, Math.max(80, Math.round(customerMetrics.aovINR * 0.2)));
    candidates.push({
      reasonCode: 'CHAMPION_FAVORITE_COMPLIMENTARY',
      title: `Complimentary ${fav.name} for Champion`,
      reason: `Top Champion guest — delight with their favourite (${fav.name})`,
      estimatedCostINR: compCost,
      deliveryMode,
      stackingCompatible: true,
      score: 84,
      engineAction: {
        kind: 'ISSUE_VOUCHER',
        voucherKind: 'FLAT',
        voucherValue: compCost,
        voucherName: `Champion Complimentary ${fav.name}`,
        menuItemId: fav.menuItemId,
      },
    });
  }

  // 8. Cross-sell of an untried category
  const triedCats = new Set((customerMetrics.favoriteCategories || []).map((c) => c.categoryId));
  const untriedCat = (eligibleOffers.categories || []).find((c) => !triedCats.has(c.id));
  if (untriedCat) {
    const crossSellCost = 50;
    candidates.push({
      reasonCode: 'CATEGORY_CROSS_SELL',
      title: `Try ${untriedCat.name}`,
      reason: `Has not ordered from ${untriedCat.name} yet — suggest a cross-sell taster`,
      estimatedCostINR: crossSellCost,
      deliveryMode,
      stackingCompatible: true,
      score: 65,
      engineAction: {
        kind: 'ISSUE_VOUCHER',
        voucherKind: 'FLAT',
        voucherValue: crossSellCost,
        voucherName: `Explore ${untriedCat.name} ₹50 Off`,
        categoryId: untriedCat.id,
      },
    });
  }

  // Enforce per-customer quarterly budget cap & monthly offer count cap
  const sorted = candidates.sort((a, b) => b.score - a.score);
  const filtered: NBOCandidate[] = [];
  let budgetLeft = remainingQuarterINR;
  const maxRemainingOffers = Math.max(0, maxOffersMonth - issuedMonth);
  let paidOffersCount = 0;

  for (const cand of sorted) {
    if (cand.estimatedCostINR > 0) {
      if (cand.estimatedCostINR > budgetLeft) continue;
      if (paidOffersCount >= maxRemainingOffers) continue;
      budgetLeft -= cand.estimatedCostINR;
      paidOffersCount += 1;
    }
    filtered.push(cand);
  }

  return filtered;
}

export interface CustomerNudge {
  id: string;
  kind:
    | 'POINTS_NEAR_REWARD'
    | 'POINTS_EXPIRING'
    | 'VOUCHER_EXPIRING'
    | 'BONUS_EXPIRING'
    | 'STAMP_NEAR'
    | 'TIER_NEAR'
    | 'BIRTHDAY';
  params: Record<string, string | number>;
  priority: number;
}

/**
 * Pure customer-facing nudges computed ONLY from the customer's own loyalty state.
 * Never exposes churn, RFM, or CLV to customers.
 */
export function computeCustomerNudges(input: {
  availablePoints: number;
  nextReward?: { name: string; costPoints: number } | null;
  expiringPoints?: number;
  expiringPointsDate?: string | null;
  expiringVouchersCount?: number;
  expiringBonusINR?: number;
  stampCards?: { programName: string; stampCount: number; stampsRequired: number }[];
  nextTier?: { name: string; spendNeededINR: number } | null;
  birthdayMonth?: number | null;
  now: Date;
}): CustomerNudge[] {
  const nudges: CustomerNudge[] = [];

  if (input.expiringPoints && input.expiringPoints > 0 && input.expiringPointsDate) {
    nudges.push({
      id: 'points-expiring',
      kind: 'POINTS_EXPIRING',
      params: { points: input.expiringPoints, date: input.expiringPointsDate },
      priority: 100,
    });
  }

  if (input.expiringVouchersCount && input.expiringVouchersCount > 0) {
    nudges.push({
      id: 'voucher-expiring',
      kind: 'VOUCHER_EXPIRING',
      params: { count: input.expiringVouchersCount },
      priority: 95,
    });
  }

  if (input.expiringBonusINR && input.expiringBonusINR > 0) {
    nudges.push({
      id: 'bonus-expiring',
      kind: 'BONUS_EXPIRING',
      params: { amountINR: input.expiringBonusINR },
      priority: 92,
    });
  }

  if (input.nextReward && input.nextReward.costPoints > input.availablePoints) {
    const gap = input.nextReward.costPoints - input.availablePoints;
    if (gap <= Math.max(200, Math.round(input.nextReward.costPoints * 0.3))) {
      nudges.push({
        id: 'points-near-reward',
        kind: 'POINTS_NEAR_REWARD',
        params: { pointsNeeded: gap, rewardName: input.nextReward.name },
        priority: 85,
      });
    }
  }

  for (const sc of input.stampCards || []) {
    const remaining = sc.stampsRequired - sc.stampCount;
    if (remaining >= 1 && remaining <= 2) {
      nudges.push({
        id: `stamp-near-${sc.programName}`,
        kind: 'STAMP_NEAR',
        params: { remaining, programName: sc.programName },
        priority: 80,
      });
    }
  }

  if (input.nextTier && input.nextTier.spendNeededINR > 0) {
    nudges.push({
      id: 'tier-near',
      kind: 'TIER_NEAR',
      params: { amountINR: Math.ceil(input.nextTier.spendNeededINR), tierName: input.nextTier.name },
      priority: 70,
    });
  }

  if (input.birthdayMonth && input.birthdayMonth === getISTDateParts(input.now).month) {
    nudges.push({
      id: 'birthday-month',
      kind: 'BIRTHDAY',
      params: {},
      priority: 75,
    });
  }

  return nudges.sort((a, b) => b.priority - a.priority);
}
