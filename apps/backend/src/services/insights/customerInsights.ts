import mongoose from 'mongoose';
import { Coupon } from '../../models/Coupon';
import { Customer } from '../../models/Customer';
import { CustomerMetrics } from '../../models/CustomerMetrics';
import { LoyaltyLot } from '../../models/LoyaltyLot';
import { LoyaltyReward } from '../../models/LoyaltyReward';
import { LoyaltySettings } from '../../models/LoyaltySettings';
import { MenuCategory } from '../../models/MenuCategory';
import { RewardVoucher } from '../../models/RewardVoucher';
import { StampCard } from '../../models/StampCard';
import { StampProgram } from '../../models/StampProgram';
import { WalletBonusLot } from '../../models/WalletBonusLot';
import { resolveTierPure } from '../loyaltyEngine/rules';
import { CustomerNudge, NBOCandidate, computeCustomerNudges, recommendOffers } from './nbo';
import { updateCustomerMetricsIncremental } from './metrics';

export async function getCustomerInsightsAndSuggestions(params: {
  restaurantId: string;
  customerId: string;
  now?: Date;
}): Promise<{
  insights: {
    rfm: { r: number; f: number; m: number; segment: string };
    churn: { score: number; level: string; expectedNextVisitAt: Date | null };
    clv12mINR: number;
    orderCount: number;
    totalSpendINR: number;
    aovINR: number;
    medianIntervalDays: number | null;
    preferredDaypart: string;
    preferredOrderType: string;
    favoriteCategories: { categoryId: string; name: string; count: number }[];
    favoriteItems: { menuItemId: string; name: string; count: number }[];
    pointsToNextReward: number | null;
  } | null;
  suggestions: NBOCandidate[];
}> {
  const now = params.now || new Date();
  const rid = new mongoose.Types.ObjectId(params.restaurantId);
  const cid = new mongoose.Types.ObjectId(params.customerId);

  const [customer, settings] = await Promise.all([
    Customer.findOne({ _id: cid, restaurantId: rid }),
    LoyaltySettings.findOne({ restaurantId: rid }).lean(),
  ]);
  if (!customer) return { insights: null, suggestions: [] };
  if (settings?.insightsEnabled === false) return { insights: null, suggestions: [] };

  let metrics: any = await CustomerMetrics.findOne({ restaurantId: rid, customerId: cid }).lean();
  if (!metrics && (customer.totalVisits || 0) > 0) {
    const computed = await updateCustomerMetricsIncremental({
      restaurantId: params.restaurantId,
      customerId: params.customerId,
      now,
    }).catch(() => null);
    metrics = computed?.toObject ? computed.toObject() : computed;
  }

  if (!metrics) {
    return { insights: null, suggestions: [] };
  }

  const monthStart = new Date(now.getTime() - 30 * 86_400_000);
  const quarterStart = new Date(now.getTime() - 90 * 86_400_000);
  const soon3d = new Date(now.getTime() + 3 * 86_400_000);
  const soon7d = new Date(now.getTime() + 7 * 86_400_000);

  const [
    rewards,
    coupons,
    categories,
    expLots,
    expVouchersCount,
    expBonusLots,
    stampCards,
    stampPrograms,
    recentManualOrJourneyVouchers,
  ] = await Promise.all([
    LoyaltyReward.find({ restaurantId: rid, isActive: true })
      .select('_id name costPoints template')
      .lean(),
    Coupon.find({
      restaurantId: rid,
      isActive: true,
      codeMode: 'SHARED',
      $or: [{ validTo: null }, { validTo: { $gt: now } }],
    })
      .select('_id name code type value stacking')
      .limit(20)
      .lean(),
    MenuCategory.find({ restaurantId: rid, isAvailable: true }).select('_id name').lean(),
    LoyaltyLot.find({
      restaurantId: rid,
      customerId: cid,
      status: 'ACTIVE',
      pointsRemaining: { $gt: 0 },
      expiresAt: { $gte: now, $lte: soon7d },
    })
      .select('pointsRemaining')
      .lean(),
    RewardVoucher.countDocuments({
      restaurantId: rid,
      customerId: cid,
      status: 'ISSUED',
      expiresAt: { $gte: now, $lte: soon3d },
    }),
    WalletBonusLot.find({
      restaurantId: rid,
      customerId: cid,
      status: 'ACTIVE',
      remainingPaise: { $gt: 0 },
      expiresAt: { $gte: now, $lte: soon3d },
    })
      .select('remainingPaise')
      .lean(),
    StampCard.find({ restaurantId: rid, customerId: cid, status: 'ACTIVE' })
      .select('programId stampCount')
      .lean(),
    StampProgram.find({ restaurantId: rid, isActive: true })
      .select('_id name stampsRequired')
      .lean(),
    RewardVoucher.find({
      restaurantId: rid,
      customerId: cid,
      source: { $in: ['MANUAL', 'JOURNEY'] },
      issuedAt: { $gte: quarterStart },
    })
      .select('issuedAt templateSnapshot')
      .lean(),
  ]);

  const progMap = new Map<string, any>(stampPrograms.map((p: any) => [p._id.toString(), p]));
  const activeCards = stampCards
    .map((sc: any) => {
      const p = progMap.get(sc.programId?.toString());
      if (!p) return null;
      return {
        programId: p._id.toString(),
        programName: p.name,
        stampCount: sc.stampCount || 0,
        stampsRequired: p.stampsRequired,
      };
    })
    .filter(Boolean) as any[];

  const tiers = [...(settings?.tiers || [])].sort((a: any, b: any) => a.minSpend - b.minSpend);
  const curTier = tiers.find((t: any) => t.name === customer.tier) || resolveTierPure(customer.totalSpend || 0, tiers as any);
  const nextTier = tiers.find((t: any) => t.minSpend > (curTier?.minSpend ?? customer.totalSpend ?? 0)) || null;
  const spendToNextTierINR = nextTier ? Math.max(0, nextTier.minSpend - (customer.totalSpend || 0)) : null;

  let offersIssuedThisMonth = 0;
  let offerBudgetUsedQuarterINR = 0;
  for (const v of recentManualOrJourneyVouchers as any[]) {
    if (new Date(v.issuedAt) >= monthStart) offersIssuedThisMonth += 1;
    const val = Number(v.templateSnapshot?.value || 0);
    offerBudgetUsedQuarterINR += v.templateSnapshot?.kind === 'PERCENT' ? Math.round(metrics.aovINR * (val / 100)) : val;
  }

  const hasOptIn = Boolean(
    customer.consentState?.WHATSAPP?.MARKETING === 'GRANTED' ||
      customer.consentState?.SMS?.MARKETING === 'GRANTED' ||
      customer.consentState?.WHATSAPP?.LOYALTY_UPDATES === 'GRANTED'
  );

  const redeemRate = Number(settings?.pointsPerRupeeRedemption || 10);
  const expiringPoints = expLots.reduce((s: number, l: any) => s + (l.pointsRemaining || 0), 0);
  const expiringBonusINR = +(
    expBonusLots.reduce((s: number, l: any) => s + (l.remainingPaise || 0), 0) / 100
  ).toFixed(2);

  const suggestions = recommendOffers(
    {
      lastOrderAt: metrics.lastOrderAt,
      orderCount: metrics.orderCount,
      totalSpendINR: metrics.totalSpendINR,
      aovINR: metrics.aovINR,
      rfm: metrics.rfm,
      churn: metrics.churn,
      favoriteCategories: (metrics.favoriteCategories || []).map((c: any) => ({
        categoryId: c.categoryId?.toString() || '',
        name: c.name,
        count: c.count,
      })),
      favoriteItems: (metrics.favoriteItems || []).map((i: any) => ({
        menuItemId: i.menuItemId?.toString() || '',
        name: i.name,
        count: i.count,
      })),
      pointsToNextReward: metrics.pointsToNextReward,
    },
    {
      availablePoints: Math.max(0, (customer.loyaltyPoints || 0) - (customer.heldPoints || 0)),
      pointsPerRupeeRedemption: redeemRate,
      tier: customer.tier,
      tierDiscountPercent: curTier?.discountPercent || 0,
      birthdayMonth: customer.birthdayMonth,
      expiringPoints,
      expiringVouchersCount: expVouchersCount,
      expiringBonusINR,
      stampCards: activeCards,
      nextTierName: nextTier?.name || null,
      spendToNextTierINR,
      nextTierMinSpendINR: nextTier?.minSpend || null,
      offersIssuedThisMonth,
      offerBudgetUsedQuarterINR,
      hasMessagingOptIn: hasOptIn,
    },
    {
      rewards: rewards.map((r: any) => ({
        id: r._id.toString(),
        name: r.name,
        costPoints: r.costPoints,
        estimatedCostINR: Number(r.template?.value || Math.round(r.costPoints / Math.max(0.01, redeemRate))),
      })),
      coupons: coupons.map((c: any) => ({
        id: c._id.toString(),
        name: c.name,
        code: c.code,
        estimatedCostINR: c.type === 'PERCENT' ? Math.round(metrics.aovINR * ((c.value || 0) / 100)) : Number(c.value || 0),
        withTierDiscount: c.stacking?.withTierDiscount !== false,
        withPointsRedemption: c.stacking?.withPointsRedemption !== false,
      })),
      categories: categories.map((cat: any) => ({
        id: cat._id.toString(),
        name: cat.name,
      })),
    },
    {
      offerBudgetPerCustomerQuarterINR: settings?.offerBudgetPerCustomerQuarterINR ?? 500,
      maxOffersPerCustomerPerMonth: settings?.maxOffersPerCustomerPerMonth ?? 2,
      tierDiscountStacksWithPoints: settings?.tierDiscountStacksWithPoints !== false,
    },
    now
  );

  return {
    insights: {
      rfm: metrics.rfm,
      churn: metrics.churn,
      clv12mINR: metrics.clv12mINR,
      orderCount: metrics.orderCount,
      totalSpendINR: metrics.totalSpendINR,
      aovINR: metrics.aovINR,
      medianIntervalDays: metrics.medianIntervalDays,
      preferredDaypart: metrics.preferredDaypart,
      preferredOrderType: metrics.preferredOrderType,
      favoriteCategories: (metrics.favoriteCategories || []).map((c: any) => ({
        categoryId: c.categoryId?.toString() || '',
        name: c.name,
        count: c.count,
      })),
      favoriteItems: (metrics.favoriteItems || []).map((i: any) => ({
        menuItemId: i.menuItemId?.toString() || '',
        name: i.name,
        count: i.count,
      })),
      pointsToNextReward: metrics.pointsToNextReward,
    },
    suggestions,
  };
}

/**
 * Builds customer-facing nudges[] strictly from the customer's own data.
 * Never exposes churn, RFM, or CLV.
 */
export async function buildCustomerNudgesForSummary(params: {
  restaurantId: string;
  customerId: string;
  availablePoints: number;
  expiringPoints?: number;
  soonestExpiryISO?: string | null;
  nextTier?: { name: string; spendNeededINR: number } | null;
  birthdayMonth?: number | null;
  now?: Date;
}): Promise<CustomerNudge[]> {
  const now = params.now || new Date();
  const rid = new mongoose.Types.ObjectId(params.restaurantId);
  const cid = new mongoose.Types.ObjectId(params.customerId);
  const soon3d = new Date(now.getTime() + 3 * 86_400_000);

  const [settings, rewards, expVouchersCount, expBonusLots, stampCards, stampPrograms] = await Promise.all([
    LoyaltySettings.findOne({ restaurantId: rid }).select('insightsEnabled').lean(),
    LoyaltyReward.find({ restaurantId: rid, isActive: true }).select('name costPoints').lean(),
    RewardVoucher.countDocuments({
      restaurantId: rid,
      customerId: cid,
      status: 'ISSUED',
      expiresAt: { $gte: now, $lte: soon3d },
    }),
    WalletBonusLot.find({
      restaurantId: rid,
      customerId: cid,
      status: 'ACTIVE',
      remainingPaise: { $gt: 0 },
      expiresAt: { $gte: now, $lte: soon3d },
    })
      .select('remainingPaise')
      .lean(),
    StampCard.find({ restaurantId: rid, customerId: cid, status: 'ACTIVE' })
      .select('programId stampCount')
      .lean(),
    StampProgram.find({ restaurantId: rid, isActive: true })
      .select('_id name stampsRequired')
      .lean(),
  ]);
  if (settings?.insightsEnabled === false) return [];

  const sortedRewards = [...rewards].filter((r: any) => r.costPoints > 0).sort((a: any, b: any) => a.costPoints - b.costPoints);
  const nextRewardDoc = sortedRewards.find((r: any) => r.costPoints > params.availablePoints) || null;
  const progMap = new Map<string, any>(stampPrograms.map((p: any) => [p._id.toString(), p]));

  const expiringBonusINR = +(
    expBonusLots.reduce((s: number, l: any) => s + (l.remainingPaise || 0), 0) / 100
  ).toFixed(2);

  return computeCustomerNudges({
    availablePoints: params.availablePoints,
    nextReward: nextRewardDoc ? { name: nextRewardDoc.name, costPoints: nextRewardDoc.costPoints } : null,
    expiringPoints: params.expiringPoints,
    expiringPointsDate: params.soonestExpiryISO
      ? new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium' }).format(
          new Date(params.soonestExpiryISO)
        )
      : null,
    expiringVouchersCount: expVouchersCount,
    expiringBonusINR,
    stampCards: stampCards
      .map((sc: any) => {
        const p = progMap.get(sc.programId?.toString());
        if (!p) return null;
        return { programName: p.name, stampCount: sc.stampCount || 0, stampsRequired: p.stampsRequired };
      })
      .filter(Boolean) as any[],
    nextTier: params.nextTier || null,
    birthdayMonth: params.birthdayMonth,
    now,
  });
}
