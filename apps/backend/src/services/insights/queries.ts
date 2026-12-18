import mongoose from 'mongoose';
import { AuthRequest } from '../../middleware/auth.middleware';
import { Branch } from '../../models/Branch';
import { Campaign } from '../../models/Campaign';
import { CampaignRecipient } from '../../models/CampaignRecipient';
import { Coupon } from '../../models/Coupon';
import { CouponRedemption } from '../../models/CouponRedemption';
import { Customer, decryptCustomerList, withEncryptedPhoneSelect } from '../../models/Customer';
import { CustomerMetrics } from '../../models/CustomerMetrics';
import { Invoice } from '../../models/Invoice';
import { Journey } from '../../models/Journey';
import { JourneyEnrollment } from '../../models/JourneyEnrollment';
import { LoyaltyDailySnapshot } from '../../models/LoyaltyDailySnapshot';
import { LoyaltyMilestone } from '../../models/LoyaltyMilestone';
import { LoyaltyReward } from '../../models/LoyaltyReward';
import { LoyaltySettings } from '../../models/LoyaltySettings';
import { LoyaltyTransaction } from '../../models/LoyaltyTransaction';
import { MessageLog } from '../../models/MessageLog';
import { MilestoneGrant } from '../../models/MilestoneGrant';
import { RewardVoucher } from '../../models/RewardVoucher';
import { StampCard } from '../../models/StampCard';
import { StampEntry } from '../../models/StampEntry';
import { StampProgram } from '../../models/StampProgram';
import { Wallet } from '../../models/Wallet';
import { WalletTransaction } from '../../models/WalletTransaction';
import { redis } from '../../config/redis';
import { getISTDateISO, getISTDayRange, listISTDatesBetween, shiftISTDateISO } from '../../utils/istDate';
import { getBaseQuery } from '../../utils/queryHelpers';
import { maskPhoneNumber } from '../../utils/security';
import { cohortBucket, upliftWithCI } from './rules';
import { computeDailySnapshotForRestaurant } from './snapshots';

const CACHE_TTL_SECONDS = 300; // 5 minutes
const MAX_RANGE_DAYS = 400;

export interface InsightsScope {
  restaurantId: string;
  rid: mongoose.Types.ObjectId;
  branchScopeKey: string;
  branchId: mongoose.Types.ObjectId | null;
  branchIdsAllowed: mongoose.Types.ObjectId[] | null; // null = all branches
}

export function resolveInsightsScope(req: AuthRequest): InsightsScope {
  const base = getBaseQuery(req);
  const restaurantId = String(base.restaurantId);
  const rid = new mongoose.Types.ObjectId(restaurantId);

  let branchId: mongoose.Types.ObjectId | null = null;
  let branchIdsAllowed: mongoose.Types.ObjectId[] | null = null;
  let branchScopeKey = 'all';

  if (base.branchId) {
    if (typeof base.branchId === 'string' || base.branchId instanceof mongoose.Types.ObjectId) {
      branchId = new mongoose.Types.ObjectId(base.branchId.toString());
      branchIdsAllowed = [branchId];
      branchScopeKey = branchId.toString();
    } else if (Array.isArray(base.branchId?.$in)) {
      const allowed = base.branchId.$in.map((id: any) => new mongoose.Types.ObjectId(id.toString()));
      branchIdsAllowed = allowed;
      branchScopeKey = allowed.map((b: any) => b.toString()).sort().join(',') || 'none';
    }
  }

  return { restaurantId, rid, branchScopeKey, branchId, branchIdsAllowed };
}

export function parseBoundedDateRange(query: {
  range?: unknown;
  from?: unknown;
  to?: unknown;
}): { from: string; to: string; days: number; prevFrom: string; prevTo: string } {
  const todayIST = getISTDateISO(new Date());
  const rawFrom = typeof query.from === 'string' ? query.from.trim().slice(0, 10) : '';
  const rawTo = typeof query.to === 'string' ? query.to.trim().slice(0, 10) : '';

  let from = rawFrom;
  let to = rawTo || todayIST;

  if (!from) {
    const rawRange = typeof query.range === 'string' ? query.range.trim().toLowerCase() : '30d';
    const match = /^(\d{1,3})d$/.exec(rawRange);
    const rangeDays = match ? Math.min(MAX_RANGE_DAYS, Math.max(1, Number(match[1]))) : 30;
    from = shiftISTDateISO(to, -(rangeDays - 1));
  }

  if (from > to) {
    throw new Error('Invalid date range: from must be <= to');
  }
  const dates = listISTDatesBetween(from, to);
  if (dates.length > MAX_RANGE_DAYS) {
    throw new Error(`Date range cannot exceed ${MAX_RANGE_DAYS} days`);
  }

  const days = dates.length;
  const prevTo = shiftISTDateISO(from, -1);
  const prevFrom = shiftISTDateISO(prevTo, -(days - 1));

  return { from, to, days, prevFrom, prevTo };
}

async function withInsightsCache<T>(
  scope: InsightsScope,
  endpoint: string,
  paramsObj: Record<string, unknown>,
  compute: () => Promise<T>
): Promise<T> {
  const paramStr = JSON.stringify(paramsObj, Object.keys(paramsObj).sort());
  const key = `insights:${scope.restaurantId}:${scope.branchScopeKey}:${endpoint}:${paramStr}`;
  if (redis.status === 'ready') {
    try {
      const cached = await redis.get(key);
      if (cached) return JSON.parse(cached) as T;
    } catch {
      // Fall through
    }
  }
  const result = await compute();
  if (redis.status === 'ready') {
    try {
      await redis.set(key, JSON.stringify(result), 'EX', CACHE_TTL_SECONDS);
    } catch {
      // Non-fatal
    }
  }
  return result;
}

function pctDelta(cur: number, prev: number): number | null {
  if (prev === 0) return cur > 0 ? 100 : 0;
  return +(((cur - prev) / Math.abs(prev)) * 100).toFixed(1);
}

function branchMatchFilter(scope: InsightsScope): Record<string, any> {
  if (scope.branchId) return { branchId: scope.branchId };
  if (scope.branchIdsAllowed) return { branchId: { $in: scope.branchIdsAllowed } };
  return {};
}

async function computeLivePeriodSummary(
  scope: InsightsScope,
  from: string,
  to: string
): Promise<{
  members: number;
  newMembers: number;
  activeMembers30d: number;
  activeMembers90d: number;
  orders: number;
  revenueINR: number;
  memberOrders: number;
  memberRevenueINR: number;
  anonymousOrders: number;
  anonymousRevenueINR: number;
  repeatMemberCount: number;
  uniqueMemberOrderers: number;
  pointsIssued: number;
  pointsRedeemed: number;
  pointsExpired: number;
  pointsReversed: number;
  pointsLiability: number;
  pointsLiabilityINR: number;
  couponDiscountINR: number;
  voucherDiscountINR: number;
  walletTopupsINR: number;
  walletSpendINR: number;
  walletLiabilityINR: { paid: number; gift: number; bonus: number; total: number };
  messagesSent: number;
  messagesDelivered: number;
  messageCostINR: number;
  attributedRevenueINR: number;
}> {
  const { start } = getISTDayRange(from);
  const { end } = getISTDayRange(to);
  const start30d = getISTDayRange(shiftISTDateISO(to, -29)).start;
  const start90d = getISTDayRange(shiftISTDateISO(to, -89)).start;
  const bf = branchMatchFilter(scope);

  const settings = await LoyaltySettings.findOne({ restaurantId: scope.rid })
    .select('pointsPerRupeeRedemption')
    .lean();
  const redeemRate = Number(settings?.pointsPerRupeeRedemption || 10);

  const [
    invAgg,
    memberRepeatAgg,
    active30Agg,
    active90Agg,
    memberCount,
    newMemberCount,
    loyAgg,
    loyLiabAgg,
    walletDayAgg,
    walletLiabAgg,
    msgAgg,
    jAttrAgg,
    cAttrAgg,
  ] = await Promise.all([
    Invoice.aggregate([
      { $match: { restaurantId: scope.rid, ...bf, createdAt: { $gte: start, $lte: end } } },
      {
        $project: {
          grandTotalINR: 1,
          isMember: { $gt: [{ $strLenCP: { $ifNull: ['$customerPhone', ''] } }, 0] },
          couponDiscountINR: { $ifNull: ['$couponSnapshot.discountINR', 0] },
          voucherDiscountINR: { $ifNull: ['$voucherSnapshot.discountINR', 0] },
          pointsEarned: { $ifNull: ['$loyaltySnapshot.pointsEarned', 0] },
          pointsRedeemed: { $ifNull: ['$loyaltySnapshot.pointsRedeemed', 0] },
          walletPaidINR: { $ifNull: ['$walletPaidINR', 0] },
        },
      },
      {
        $group: {
          _id: null,
          orders: { $sum: 1 },
          revenueINR: { $sum: '$grandTotalINR' },
          memberOrders: { $sum: { $cond: ['$isMember', 1, 0] } },
          memberRevenueINR: { $sum: { $cond: ['$isMember', '$grandTotalINR', 0] } },
          anonymousOrders: { $sum: { $cond: ['$isMember', 0, 1] } },
          anonymousRevenueINR: { $sum: { $cond: ['$isMember', 0, '$grandTotalINR'] } },
          couponDiscountINR: { $sum: '$couponDiscountINR' },
          voucherDiscountINR: { $sum: '$voucherDiscountINR' },
          invPointsEarned: { $sum: '$pointsEarned' },
          invPointsRedeemed: { $sum: '$pointsRedeemed' },
          invWalletSpendINR: { $sum: '$walletPaidINR' },
        },
      },
    ]).option({ maxTimeMS: 10000 }),
    Invoice.aggregate([
      {
        $match: {
          restaurantId: scope.rid,
          ...bf,
          createdAt: { $gte: start, $lte: end },
          customerPhone: { $nin: [null, ''] },
        },
      },
      { $group: { _id: '$customerPhone', cnt: { $sum: 1 } } },
      {
        $group: {
          _id: null,
          uniqueMembers: { $sum: 1 },
          repeatMembers: { $sum: { $cond: [{ $gte: ['$cnt', 2] }, 1, 0] } },
        },
      },
    ]).option({ maxTimeMS: 10000 }),
    Invoice.aggregate([
      {
        $match: {
          restaurantId: scope.rid,
          ...bf,
          createdAt: { $gte: start30d, $lte: end },
          customerPhone: { $nin: [null, ''] },
        },
      },
      { $group: { _id: '$customerPhone' } },
      { $count: 'count' },
    ]).option({ maxTimeMS: 10000 }),
    Invoice.aggregate([
      {
        $match: {
          restaurantId: scope.rid,
          ...bf,
          createdAt: { $gte: start90d, $lte: end },
          customerPhone: { $nin: [null, ''] },
        },
      },
      { $group: { _id: '$customerPhone' } },
      { $count: 'count' },
    ]).option({ maxTimeMS: 10000 }),
    Customer.countDocuments({ restaurantId: scope.rid, createdAt: { $lte: end } }).maxTimeMS(10000),
    Customer.countDocuments({ restaurantId: scope.rid, createdAt: { $gte: start, $lte: end } }).maxTimeMS(10000),
    LoyaltyTransaction.aggregate([
      { $match: { restaurantId: scope.rid, createdAt: { $gte: start, $lte: end } } },
      { $group: { _id: '$type', total: { $sum: '$points' } } },
    ]).option({ maxTimeMS: 10000 }),
    LoyaltyTransaction.aggregate([
      { $match: { restaurantId: scope.rid, createdAt: { $lte: end } } },
      { $group: { _id: null, total: { $sum: '$points' } } },
    ]).option({ maxTimeMS: 10000 }),
    WalletTransaction.aggregate([
      { $match: { restaurantId: scope.rid, at: { $gte: start, $lte: end } } },
      {
        $group: {
          _id: '$type',
          paid: { $sum: '$deltas.paid' },
          gift: { $sum: '$deltas.gift' },
          bonus: { $sum: '$deltas.bonus' },
        },
      },
    ]).option({ maxTimeMS: 10000 }),
    Wallet.aggregate([
      { $match: { restaurantId: scope.rid } },
      {
        $group: {
          _id: null,
          paid: { $sum: '$paidPaise' },
          gift: { $sum: '$giftPaise' },
          bonus: { $sum: '$bonusPaise' },
        },
      },
    ]).option({ maxTimeMS: 10000 }),
    MessageLog.aggregate([
      {
        $match: {
          restaurantId: scope.rid,
          createdAt: { $gte: start, $lte: end },
          status: { $in: ['SENT', 'DELIVERED', 'READ'] },
        },
      },
      {
        $group: {
          _id: null,
          sent: { $sum: 1 },
          delivered: { $sum: { $cond: [{ $in: ['$status', ['DELIVERED', 'READ']] }, 1, 0] } },
          cost: { $sum: '$estimatedCostINR' },
        },
      },
    ]).option({ maxTimeMS: 10000 }),
    JourneyEnrollment.aggregate([
      {
        $match: {
          restaurantId: scope.rid,
          'converted.at': { $gte: start, $lte: end },
          'converted.reversedAt': null,
        },
      },
      { $group: { _id: null, rev: { $sum: '$converted.amountINR' } } },
    ]).option({ maxTimeMS: 10000 }),
    CampaignRecipient.aggregate([
      {
        $match: {
          restaurantId: scope.rid,
          responded: true,
          respondedAt: { $gte: start, $lte: end },
          reversedAt: null,
        },
      },
      { $group: { _id: null, rev: { $sum: '$revenueFromOrder' } } },
    ]).option({ maxTimeMS: 10000 }),
  ]);

  const inv = invAgg[0] || {};
  const isBranchScoped = Boolean(scope.branchId || scope.branchIdsAllowed);

  let pointsIssued = isBranchScoped ? (inv.invPointsEarned || 0) : 0;
  let pointsRedeemed = isBranchScoped ? (inv.invPointsRedeemed || 0) : 0;
  let pointsExpired = 0;
  let pointsReversed = 0;
  if (!isBranchScoped) {
    for (const row of loyAgg) {
      if (row._id === 'EARNED' || row._id === 'BONUS' || row._id === 'APOLOGY_BONUS') {
        pointsIssued += Math.max(0, row.total || 0);
      } else if (row._id === 'REDEEMED') {
        pointsRedeemed += Math.abs(row.total || 0);
      } else if (row._id === 'EXPIRED') {
        pointsExpired += Math.abs(row.total || 0);
      } else if (row._id === 'REVERSAL') {
        pointsReversed += Math.abs(row.total || 0);
      }
    }
  }

  let walletTopupsINR = 0;
  let walletSpendINR = isBranchScoped ? +(inv.invWalletSpendINR || 0).toFixed(2) : 0;
  if (!isBranchScoped) {
    for (const w of walletDayAgg) {
      if (w._id === 'TOPUP') walletTopupsINR += Math.max(0, w.paid || 0) / 100;
      else if (w._id === 'SPEND') walletSpendINR += Math.abs((w.paid || 0) + (w.gift || 0) + (w.bonus || 0)) / 100;
    }
  }

  const wLiab = walletLiabAgg[0] || { paid: 0, gift: 0, bonus: 0 };
  const wPaid = +(Math.max(0, wLiab.paid) / 100).toFixed(2);
  const wGift = +(Math.max(0, wLiab.gift) / 100).toFixed(2);
  const wBonus = +(Math.max(0, wLiab.bonus) / 100).toFixed(2);

  const pointsLiability = Math.max(0, loyLiabAgg[0]?.total || 0);
  const pointsLiabilityINR = +(pointsLiability / Math.max(0.01, redeemRate)).toFixed(2);

  return {
    members: memberCount,
    newMembers: newMemberCount,
    activeMembers30d: active30Agg[0]?.count || 0,
    activeMembers90d: active90Agg[0]?.count || 0,
    orders: inv.orders || 0,
    revenueINR: +(inv.revenueINR || 0).toFixed(2),
    memberOrders: inv.memberOrders || 0,
    memberRevenueINR: +(inv.memberRevenueINR || 0).toFixed(2),
    anonymousOrders: inv.anonymousOrders || 0,
    anonymousRevenueINR: +(inv.anonymousRevenueINR || 0).toFixed(2),
    repeatMemberCount: memberRepeatAgg[0]?.repeatMembers || 0,
    uniqueMemberOrderers: memberRepeatAgg[0]?.uniqueMembers || 0,
    pointsIssued,
    pointsRedeemed,
    pointsExpired,
    pointsReversed,
    pointsLiability,
    pointsLiabilityINR,
    couponDiscountINR: +(inv.couponDiscountINR || 0).toFixed(2),
    voucherDiscountINR: +(inv.voucherDiscountINR || 0).toFixed(2),
    walletTopupsINR: +walletTopupsINR.toFixed(2),
    walletSpendINR: +walletSpendINR.toFixed(2),
    walletLiabilityINR: {
      paid: wPaid,
      gift: wGift,
      bonus: wBonus,
      total: +(wPaid + wGift + wBonus).toFixed(2),
    },
    messagesSent: msgAgg[0]?.sent || 0,
    messagesDelivered: msgAgg[0]?.delivered || 0,
    messageCostINR: +(msgAgg[0]?.cost || 0).toFixed(2),
    attributedRevenueINR: +((jAttrAgg[0]?.rev || 0) + (cAttrAgg[0]?.rev || 0)).toFixed(2),
  };
}

async function aggregateSnapshotsForRange(
  scope: InsightsScope,
  from: string,
  to: string
): Promise<{
  snapshots: any[];
  hasCompleteSnapshots: boolean;
}> {
  const dates = listISTDatesBetween(from, to);
  let snapBranchMatch: Record<string, any> = { branchId: null };
  if (scope.branchId) snapBranchMatch = { branchId: scope.branchId };
  else if (scope.branchIdsAllowed) snapBranchMatch = { branchId: { $in: scope.branchIdsAllowed } };

  const rows = await LoyaltyDailySnapshot.find({
    restaurantId: scope.rid,
    ...snapBranchMatch,
    date: { $gte: from, $lte: to },
  })
    .sort({ date: 1 })
    .maxTimeMS(10000)
    .lean();

  // If multiple branches in $in, roll up per date
  const byDate = new Map<string, any>();
  for (const r of rows as any[]) {
    const existing = byDate.get(r.date);
    if (!existing) {
      byDate.set(r.date, { ...r });
    } else {
      existing.members += r.members || 0;
      existing.newMembers += r.newMembers || 0;
      existing.activeMembers30d += r.activeMembers30d || 0;
      existing.activeMembers90d += r.activeMembers90d || 0;
      existing.orders += r.orders || 0;
      existing.revenueINR += r.revenueINR || 0;
      existing.memberOrders += r.memberOrders || 0;
      existing.memberRevenueINR += r.memberRevenueINR || 0;
      existing.anonymousOrders += r.anonymousOrders || 0;
      existing.anonymousRevenueINR += r.anonymousRevenueINR || 0;
      existing.pointsIssued += r.pointsIssued || 0;
      existing.pointsRedeemed += r.pointsRedeemed || 0;
      existing.pointsExpired += r.pointsExpired || 0;
      existing.pointsReversed += r.pointsReversed || 0;
      existing.couponDiscountINR += r.couponDiscountINR || 0;
      existing.voucherDiscountINR += r.voucherDiscountINR || 0;
      existing.tierUpgrades += r.tierUpgrades || 0;
      existing.tierDowngrades += r.tierDowngrades || 0;
    }
  }

  const rolled = Array.from(byDate.values()).sort((a, b) => a.date.localeCompare(b.date));
  return {
    snapshots: rolled,
    hasCompleteSnapshots: rolled.length >= Math.max(1, dates.length),
  };
}

export async function getInsightsOverview(
  scope: InsightsScope,
  query: { range?: unknown; from?: unknown; to?: unknown }
) {
  const { from, to, days, prevFrom, prevTo } = parseBoundedDateRange(query);

  return withInsightsCache(scope, 'overview', { from, to }, async () => {
    const [{ snapshots, hasCompleteSnapshots }, prevSnapRes, settings] = await Promise.all([
      aggregateSnapshotsForRange(scope, from, to),
      aggregateSnapshotsForRange(scope, prevFrom, prevTo),
      LoyaltySettings.findOne({ restaurantId: scope.rid }).select('pointsPerRupeeRedemption').lean(),
    ]);

    const redeemRate = Number(settings?.pointsPerRupeeRedemption || 10);

    const summarizeFromSnaps = async (snaps: any[], f: string, t: string) => {
      const last = snaps[snaps.length - 1];
      const bf = branchMatchFilter(scope);
      const { start } = getISTDayRange(f);
      const { end } = getISTDayRange(t);
      const repeatAgg = await Invoice.aggregate([
        {
          $match: {
            restaurantId: scope.rid,
            ...bf,
            createdAt: { $gte: start, $lte: end },
            customerPhone: { $nin: [null, ''] },
          },
        },
        { $group: { _id: '$customerPhone', cnt: { $sum: 1 } } },
        {
          $group: {
            _id: null,
            uniqueMembers: { $sum: 1 },
            repeatMembers: { $sum: { $cond: [{ $gte: ['$cnt', 2] }, 1, 0] } },
          },
        },
      ]).option({ maxTimeMS: 10000 });

      return {
        members: last.members || 0,
        newMembers: snaps.reduce((s, r) => s + (r.newMembers || 0), 0),
        activeMembers30d: last.activeMembers30d || 0,
        activeMembers90d: last.activeMembers90d || 0,
        orders: snaps.reduce((s, r) => s + (r.orders || 0), 0),
        revenueINR: +snaps.reduce((s, r) => s + (r.revenueINR || 0), 0).toFixed(2),
        memberOrders: snaps.reduce((s, r) => s + (r.memberOrders || 0), 0),
        memberRevenueINR: +snaps.reduce((s, r) => s + (r.memberRevenueINR || 0), 0).toFixed(2),
        anonymousOrders: snaps.reduce((s, r) => s + (r.anonymousOrders || 0), 0),
        anonymousRevenueINR: +snaps.reduce((s, r) => s + (r.anonymousRevenueINR || 0), 0).toFixed(2),
        repeatMemberCount: repeatAgg[0]?.repeatMembers || 0,
        uniqueMemberOrderers: repeatAgg[0]?.uniqueMembers || 0,
        pointsIssued: snaps.reduce((s, r) => s + (r.pointsIssued || 0), 0),
        pointsRedeemed: snaps.reduce((s, r) => s + (r.pointsRedeemed || 0), 0),
        pointsExpired: snaps.reduce((s, r) => s + (r.pointsExpired || 0), 0),
        pointsReversed: snaps.reduce((s, r) => s + (r.pointsReversed || 0), 0),
        pointsLiability: last.pointsLiability || 0,
        pointsLiabilityINR: last.pointsLiabilityINR || 0,
        couponDiscountINR: +snaps.reduce((s, r) => s + (r.couponDiscountINR || 0), 0).toFixed(2),
        voucherDiscountINR: +snaps.reduce((s, r) => s + (r.voucherDiscountINR || 0), 0).toFixed(2),
        walletTopupsINR: +snaps.reduce((s, r) => s + (r.walletTopupsINR || 0), 0).toFixed(2),
        walletSpendINR: +snaps.reduce((s, r) => s + (r.walletSpendINR || 0), 0).toFixed(2),
        walletLiabilityINR: last.walletLiabilityINR || { paid: 0, gift: 0, bonus: 0, total: 0 },
        messagesSent: snaps.reduce((s, r) => s + (r.messagesSent || 0), 0),
        messagesDelivered: snaps.reduce((s, r) => s + (r.messagesDelivered || 0), 0),
        messageCostINR: +snaps.reduce((s, r) => s + (r.messageCostINR || 0), 0).toFixed(2),
        attributedRevenueINR: +snaps.reduce((s, r) => s + (r.attributedRevenueINR || 0), 0).toFixed(2),
      };
    };

    const cur = hasCompleteSnapshots
      ? await summarizeFromSnaps(snapshots, from, to)
      : await computeLivePeriodSummary(scope, from, to);

    const prev = prevSnapRes.hasCompleteSnapshots
      ? await summarizeFromSnaps(prevSnapRes.snapshots, prevFrom, prevTo)
      : await computeLivePeriodSummary(scope, prevFrom, prevTo);

    const buildMetrics = (m: typeof cur) => {
      const activeRatePct = m.members > 0 ? +((m.activeMembers30d / m.members) * 100).toFixed(1) : 0;
      const aovMemberINR = m.memberOrders > 0 ? +(m.memberRevenueINR / m.memberOrders).toFixed(2) : 0;
      const aovAnonymousINR = m.anonymousOrders > 0 ? +(m.anonymousRevenueINR / m.anonymousOrders).toFixed(2) : 0;
      const aovOverallINR = m.orders > 0 ? +(m.revenueINR / m.orders).toFixed(2) : 0;
      const memberRevenueSharePct = m.revenueINR > 0 ? +((m.memberRevenueINR / m.revenueINR) * 100).toFixed(1) : 0;
      const repeatVisitRateMemberPct =
        m.uniqueMemberOrderers > 0 ? +((m.repeatMemberCount / m.uniqueMemberOrderers) * 100).toFixed(1) : 0;
      const redemptionRatePct = m.pointsIssued > 0 ? +((m.pointsRedeemed / m.pointsIssued) * 100).toFixed(1) : 0;
      const breakagePct = m.pointsIssued > 0 ? +((m.pointsExpired / m.pointsIssued) * 100).toFixed(1) : 0;
      const pointsRedeemedValueINR = +(m.pointsRedeemed / Math.max(0.01, redeemRate)).toFixed(2);
      const totalRewardCostINR = +(pointsRedeemedValueINR + m.couponDiscountINR + m.voucherDiscountINR).toFixed(2);
      const rewardCostPctOfMemberRevenue =
        m.memberRevenueINR > 0 ? +((totalRewardCostINR / m.memberRevenueINR) * 100).toFixed(2) : 0;
      const returningMemberOrders = Math.max(0, m.memberOrders - m.newMembers);

      return {
        members: m.members,
        newMembers: m.newMembers,
        activeMembers30d: m.activeMembers30d,
        activeMembers90d: m.activeMembers90d,
        activeRatePct,
        orders: m.orders,
        revenueINR: m.revenueINR,
        memberOrders: m.memberOrders,
        memberRevenueINR: m.memberRevenueINR,
        anonymousOrders: m.anonymousOrders,
        anonymousRevenueINR: m.anonymousRevenueINR,
        newVsReturning: {
          newMembers: m.newMembers,
          returningMemberOrders,
        },
        repeatVisitRate: {
          memberPct: repeatVisitRateMemberPct,
          anonymousPct: null as number | null,
          anonymousNote: 'Anonymous orders have no customer identifier to track repeat visits',
        },
        aov: {
          overallINR: aovOverallINR,
          memberINR: aovMemberINR,
          anonymousINR: aovAnonymousINR,
        },
        memberRevenueSharePct,
        pointsEconomics: {
          issued: m.pointsIssued,
          redeemed: m.pointsRedeemed,
          expired: m.pointsExpired,
          reversed: m.pointsReversed,
          redemptionRatePct,
          breakagePct,
          liabilityPoints: m.pointsLiability,
          liabilityINR: m.pointsLiabilityINR,
        },
        rewardCost: {
          pointsRedeemedValueINR,
          couponDiscountINR: m.couponDiscountINR,
          voucherDiscountINR: m.voucherDiscountINR,
          totalRewardCostINR,
          pctOfMemberRevenue: rewardCostPctOfMemberRevenue,
        },
        wallet: {
          topupsINR: m.walletTopupsINR,
          spendINR: m.walletSpendINR,
          liabilityINR: m.walletLiabilityINR,
        },
        messaging: {
          sent: m.messagesSent,
          delivered: m.messagesDelivered,
          costINR: m.messageCostINR,
          attributedRevenueINR: m.attributedRevenueINR,
          roiMultiple:
            m.messageCostINR > 0 ? +(m.attributedRevenueINR / m.messageCostINR).toFixed(2) : null,
        },
      };
    };

    const currentMetrics = buildMetrics(cur);
    const previousMetrics = buildMetrics(prev);

    return {
      metadata: {
        memberDefinition: 'An order linked to an identified customer record (customerPhone present)',
        range: { from, to, days, prevFrom, prevTo },
        source: hasCompleteSnapshots ? 'snapshots' : 'live',
      },
      kpis: currentMetrics,
      previous: previousMetrics,
      deltas: {
        members: pctDelta(currentMetrics.members, previousMetrics.members),
        activeRatePct: +(currentMetrics.activeRatePct - previousMetrics.activeRatePct).toFixed(1),
        orders: pctDelta(currentMetrics.orders, previousMetrics.orders),
        revenueINR: pctDelta(currentMetrics.revenueINR, previousMetrics.revenueINR),
        memberRevenueSharePct: +(
          currentMetrics.memberRevenueSharePct - previousMetrics.memberRevenueSharePct
        ).toFixed(1),
        aovMemberINR: pctDelta(currentMetrics.aov.memberINR, previousMetrics.aov.memberINR),
        aovAnonymousINR: pctDelta(currentMetrics.aov.anonymousINR, previousMetrics.aov.anonymousINR),
        pointsIssued: pctDelta(currentMetrics.pointsEconomics.issued, previousMetrics.pointsEconomics.issued),
        pointsRedeemed: pctDelta(currentMetrics.pointsEconomics.redeemed, previousMetrics.pointsEconomics.redeemed),
        rewardCostPctOfMemberRevenue: +(
          currentMetrics.rewardCost.pctOfMemberRevenue - previousMetrics.rewardCost.pctOfMemberRevenue
        ).toFixed(2),
      },
      series: snapshots.map((s) => ({
        date: s.date,
        orders: s.orders || 0,
        revenueINR: s.revenueINR || 0,
        memberOrders: s.memberOrders || 0,
        anonymousOrders: s.anonymousOrders || 0,
        activeMembers30d: s.activeMembers30d || 0,
        pointsIssued: s.pointsIssued || 0,
        pointsRedeemed: s.pointsRedeemed || 0,
        pointsExpired: s.pointsExpired || 0,
        walletLiabilityTotalINR: s.walletLiabilityINR?.total || 0,
        walletLiabilityPaidINR: s.walletLiabilityINR?.paid || 0,
        walletLiabilityGiftINR: s.walletLiabilityINR?.gift || 0,
        walletLiabilityBonusINR: s.walletLiabilityINR?.bonus || 0,
      })),
    };
  });
}

export async function getInsightsCohorts(
  scope: InsightsScope,
  query: { cohorts?: unknown; splitByLoyalty?: unknown }
) {
  const numCohorts = Math.min(24, Math.max(1, Number(query.cohorts || 12)));
  const splitByLoyalty = String(query.splitByLoyalty || 'false') === 'true';

  return withInsightsCache(scope, 'cohorts', { numCohorts, splitByLoyalty }, async () => {
    const now = new Date();
    const curMonth = cohortBucket(now);
    const months: string[] = [];
    {
      const [y, m] = curMonth.split('-').map(Number);
      for (let i = numCohorts - 1; i >= 0; i--) {
        const dt = new Date(Date.UTC(y, m - 1 - i, 1));
        months.push(`${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}`);
      }
    }
    const oldestStart = new Date(`${months[0]}-01T00:00:00.000+05:30`);
    const bf = branchMatchFilter(scope);

    // Aggregate per identified customerPhone: firstOrderAt, activeMonths[] (IST YYYY-MM)
    const custOrdersAgg = await Invoice.aggregate([
      {
        $match: {
          restaurantId: scope.rid,
          ...bf,
          createdAt: { $gte: oldestStart },
          customerPhone: { $nin: [null, ''] },
        },
      },
      {
        $project: {
          customerPhone: 1,
          ym: {
            $dateToString: {
              format: '%Y-%m',
              date: '$createdAt',
              timezone: 'Asia/Kolkata',
            },
          },
        },
      },
      {
        $group: {
          _id: '$customerPhone',
          firstMonth: { $min: '$ym' },
          activeMonths: { $addToSet: '$ym' },
        },
      },
    ]).option({ maxTimeMS: 10000 });

    const monthIndex = new Map<string, number>(months.map((m, idx) => [m, idx]));

    let loyaltyPhones: Set<string> | null = null;
    if (splitByLoyalty) {
      const custs = decryptCustomerList(
        await Customer.find({
          restaurantId: scope.rid,
          $or: [{ loyaltyPoints: { $gt: 0 } }, { tier: { $ne: 'BRONZE' } }, { totalVisits: { $gte: 1 } }],
        })
          .select(withEncryptedPhoneSelect('phone loyaltyPoints'))
          .limit(50000)
      );
      // Note: customers with LoyaltyTransaction are considered loyalty-joined
      const loyCustIds = await LoyaltyTransaction.distinct('customerId', { restaurantId: scope.rid });
      const loyIdSet = new Set(loyCustIds.map((id: any) => id.toString()));
      loyaltyPhones = new Set<string>();
      for (const c of custs) {
        if (c.phone && (loyIdSet.has(c._id.toString()) || (c.loyaltyPoints || 0) > 0)) {
          loyaltyPhones.add(c.phone);
        }
      }
    }

    const buildMatrix = (rows: any[]) => {
      const cohortBuckets = new Map<string, { size: number; offsets: number[] }>();
      for (const m of months) {
        cohortBuckets.set(m, { size: 0, offsets: new Array(months.length).fill(0) });
      }
      for (const r of rows) {
        const startIdx = monthIndex.get(r.firstMonth);
        if (startIdx === undefined) continue;
        const entry = cohortBuckets.get(r.firstMonth)!;
        entry.size += 1;
        for (const am of r.activeMonths as string[]) {
          const amIdx = monthIndex.get(am);
          if (amIdx !== undefined && amIdx >= startIdx) {
            entry.offsets[amIdx - startIdx] += 1;
          }
        }
      }
      return months.map((m, idx) => {
        const entry = cohortBuckets.get(m)!;
        const maxOffset = months.length - 1 - idx;
        return {
          cohortMonth: m,
          cohortSize: entry.size,
          retention: Array.from({ length: maxOffset + 1 }, (_, off) => ({
            monthOffset: off,
            customers: entry.offsets[off],
            pct: entry.size > 0 ? +((entry.offsets[off] / entry.size) * 100).toFixed(1) : 0,
          })),
        };
      });
    };

    const overall = buildMatrix(custOrdersAgg);
    if (!splitByLoyalty || !loyaltyPhones) {
      return { months, cohorts: overall };
    }
    const joinedRows = custOrdersAgg.filter((r: any) => loyaltyPhones!.has(r._id));
    const nonJoinedRows = custOrdersAgg.filter((r: any) => !loyaltyPhones!.has(r._id));
    return {
      months,
      cohorts: overall,
      split: {
        joinedLoyalty: buildMatrix(joinedRows),
        nonLoyalty: buildMatrix(nonJoinedRows),
      },
    };
  });
}

async function getBranchCustomerIdFilter(scope: InsightsScope): Promise<mongoose.Types.ObjectId[] | null> {
  if (!scope.branchId && !scope.branchIdsAllowed) return null;
  const bf = branchMatchFilter(scope);
  const phones = await Invoice.distinct('customerPhone', {
    restaurantId: scope.rid,
    ...bf,
    customerPhone: { $nin: [null, ''] },
  }).maxTimeMS(10000);
  if (phones.length === 0) return [];
  const custs = decryptCustomerList(
    await Customer.find({ restaurantId: scope.rid }).select(withEncryptedPhoneSelect('_id phone')).limit(50000)
  );
  const phoneSet = new Set(phones as string[]);
  return custs.filter((c) => c.phone && phoneSet.has(c.phone)).map((c) => c._id);
}

export async function getInsightsSegments(scope: InsightsScope) {
  return withInsightsCache(scope, 'segments', {}, async () => {
    const allowedCustIds = await getBranchCustomerIdFilter(scope);
    const match: Record<string, any> = { restaurantId: scope.rid };
    if (allowedCustIds !== null) {
      match.customerId = { $in: allowedCustIds };
    }

    const agg = await CustomerMetrics.aggregate([
      { $match: match },
      {
        $group: {
          _id: '$rfm.segment',
          count: { $sum: 1 },
          totalRevenueINR: { $sum: '$totalSpendINR' },
          avgOrderValueINR: { $avg: '$aovINR' },
          avgChurnScore: { $avg: '$churn.score' },
          avgClv12mINR: { $avg: '$clv12mINR' },
        },
      },
      { $sort: { totalRevenueINR: -1 } },
    ]).option({ maxTimeMS: 10000 });

    return {
      segments: agg.map((s: any) => ({
        segment: s._id,
        count: s.count,
        totalRevenueINR: +(s.totalRevenueINR || 0).toFixed(2),
        avgOrderValueINR: +(s.avgOrderValueINR || 0).toFixed(2),
        avgChurnScore: +(s.avgChurnScore || 0).toFixed(1),
        avgClv12mINR: +(s.avgClv12mINR || 0).toFixed(2),
      })),
    };
  });
}

export async function getInsightsCustomers(
  scope: InsightsScope,
  query: { segment?: unknown; risk?: unknown; cursor?: unknown; limit?: unknown },
  includeUnmaskedPhone: boolean
) {
  const segment = typeof query.segment === 'string' && query.segment.trim() ? query.segment.trim() : undefined;
  const risk = typeof query.risk === 'string' && query.risk.trim() ? query.risk.trim().toUpperCase() : undefined;
  const cursor = typeof query.cursor === 'string' && mongoose.Types.ObjectId.isValid(query.cursor) ? query.cursor : undefined;
  const limit = Math.min(100, Math.max(1, Number(query.limit || 25)));

  const allowedCustIds = await getBranchCustomerIdFilter(scope);
  const filter: Record<string, any> = { restaurantId: scope.rid };
  if (allowedCustIds !== null) {
    filter.customerId = { $in: allowedCustIds };
  }
  if (segment) filter['rfm.segment'] = segment;
  if (risk && ['LOW', 'MEDIUM', 'HIGH', 'LAPSED'].includes(risk)) filter['churn.level'] = risk;
  if (cursor) filter._id = { $lt: new mongoose.Types.ObjectId(cursor) };

  const docs = await CustomerMetrics.find(filter)
    .sort({ _id: -1 })
    .limit(limit + 1)
    .maxTimeMS(10000)
    .lean();

  const hasMore = docs.length > limit;
  const page = hasMore ? docs.slice(0, limit) : docs;
  const nextCursor = hasMore ? page[page.length - 1]._id.toString() : null;

  const custIds = page.map((d: any) => d.customerId);
  const customers = decryptCustomerList(
    await Customer.find({ _id: { $in: custIds }, restaurantId: scope.rid })
      .select(withEncryptedPhoneSelect('name phone tier loyaltyPoints'))
      .maxTimeMS(10000)
  );
  const custMap = new Map<string, any>(customers.map((c) => [c._id.toString(), c]));
  const items = page.map((m: any) => {
    const c = custMap.get(m.customerId.toString());
    const rawPhone = c?.phone || '';
    return {
      metricsId: m._id.toString(),
      customerId: m.customerId.toString(),
      name: c?.name || 'Guest',
      phone: includeUnmaskedPhone ? rawPhone : maskPhoneNumber(rawPhone),
      tier: c?.tier || 'BRONZE',
      loyaltyPoints: c?.loyaltyPoints || 0,
      orderCount: m.orderCount,
      totalSpendINR: m.totalSpendINR,
      aovINR: m.aovINR,
      lastOrderAt: m.lastOrderAt,
      rfm: m.rfm,
      churn: m.churn,
      clv12mINR: m.clv12mINR,
      favoriteCategories: m.favoriteCategories || [],
      favoriteItems: m.favoriteItems || [],
    };
  });

  return { items, nextCursor, hasMore };
}

export async function exportInsightsCustomersCsv(
  scope: InsightsScope,
  query: { segment?: unknown; risk?: unknown }
): Promise<{ csv: string; rowCount: number; filters: Record<string, any> }> {
  const segment = typeof query.segment === 'string' && query.segment.trim() ? query.segment.trim() : undefined;
  const risk = typeof query.risk === 'string' && query.risk.trim() ? query.risk.trim().toUpperCase() : undefined;

  const allowedCustIds = await getBranchCustomerIdFilter(scope);
  const filter: Record<string, any> = { restaurantId: scope.rid };
  if (allowedCustIds !== null) filter.customerId = { $in: allowedCustIds };
  if (segment) filter['rfm.segment'] = segment;
  if (risk && ['LOW', 'MEDIUM', 'HIGH', 'LAPSED'].includes(risk)) filter['churn.level'] = risk;

  const docs = await CustomerMetrics.find(filter)
    .sort({ totalSpendINR: -1 })
    .limit(10000)
    .maxTimeMS(10000)
    .lean();

  const custIds = docs.map((d: any) => d.customerId);
  const customers = decryptCustomerList(
    await Customer.find({ _id: { $in: custIds }, restaurantId: scope.rid })
      .select(withEncryptedPhoneSelect('name phone tier loyaltyPoints'))
      .maxTimeMS(10000)
  );
  const custMap = new Map<string, any>(customers.map((c) => [c._id.toString(), c]));

  const csvCell = (val: unknown) => {
    let s = String(val ?? '');
    if (/^[=+\-@]/.test(s)) s = `'${s}`;
    return `"${s.replace(/"/g, '""')}"`;
  };

  const headers = [
    'CustomerId',
    'Name',
    'Phone',
    'Tier',
    'LoyaltyPoints',
    'Segment',
    'ChurnLevel',
    'ChurnScore',
    'OrderCount',
    'TotalSpendINR',
    'AOVINR',
    'CLV12mINR',
    'LastOrderAt',
  ];
  const lines = [headers.join(',')];

  for (const m of docs as any[]) {
    const c = custMap.get(m.customerId.toString());
    lines.push(
      [
        csvCell(m.customerId.toString()),
        csvCell(c?.name || 'Guest'),
        csvCell(c?.phone || ''),
        csvCell(c?.tier || 'BRONZE'),
        csvCell(c?.loyaltyPoints || 0),
        csvCell(m.rfm?.segment || ''),
        csvCell(m.churn?.level || ''),
        csvCell(m.churn?.score ?? ''),
        csvCell(m.orderCount || 0),
        csvCell(m.totalSpendINR || 0),
        csvCell(m.aovINR || 0),
        csvCell(m.clv12mINR || 0),
        csvCell(m.lastOrderAt ? new Date(m.lastOrderAt).toISOString() : ''),
      ].join(',')
    );
  }

  return {
    csv: lines.join('\n'),
    rowCount: docs.length,
    filters: { ...(segment ? { segment } : {}), ...(risk ? { risk } : {}) },
  };
}

export async function getInsightsTiers(
  scope: InsightsScope,
  query: { range?: unknown; from?: unknown; to?: unknown }
) {
  const { from, to } = parseBoundedDateRange(query);

  return withInsightsCache(scope, 'tiers', { from, to }, async () => {
    const [tierCountsAgg, snapRows] = await Promise.all([
      Customer.aggregate([
        { $match: { restaurantId: scope.rid } },
        { $group: { _id: '$tier', count: { $sum: 1 } } },
      ]).option({ maxTimeMS: 10000 }),
      LoyaltyDailySnapshot.find({
        restaurantId: scope.rid,
        branchId: null,
        date: { $gte: from, $lte: to },
      })
        .sort({ date: 1 })
        .select('date tierCounts tierUpgrades tierDowngrades')
        .maxTimeMS(10000)
        .lean(),
    ]);

    const currentDistribution: Record<string, number> = { BRONZE: 0, SILVER: 0, GOLD: 0, PLATINUM: 0 };
    for (const row of tierCountsAgg) {
      if (row._id) currentDistribution[String(row._id)] = row.count;
    }

    const totalUpgrades = snapRows.reduce((s: number, r: any) => s + (r.tierUpgrades || 0), 0);
    const totalDowngrades = snapRows.reduce((s: number, r: any) => s + (r.tierDowngrades || 0), 0);

    return {
      range: { from, to },
      currentDistribution,
      upgrades: totalUpgrades,
      downgrades: totalDowngrades,
      series: snapRows.map((r: any) => ({
        date: r.date,
        tierCounts: r.tierCounts || currentDistribution,
        upgrades: r.tierUpgrades || 0,
        downgrades: r.tierDowngrades || 0,
      })),
    };
  });
}

export async function getInsightsBranches(
  scope: InsightsScope,
  query: { range?: unknown; from?: unknown; to?: unknown }
) {
  const { from, to } = parseBoundedDateRange(query);

  return withInsightsCache(scope, 'branches', { from, to }, async () => {
    const branchFilter: Record<string, any> = { restaurantId: scope.rid };
    if (scope.branchId) branchFilter._id = scope.branchId;
    else if (scope.branchIdsAllowed) branchFilter._id = { $in: scope.branchIdsAllowed };

    const branches = await Branch.find(branchFilter).select('_id name city isActive').maxTimeMS(10000).lean();
    const branchMap = new Map<string, any>(branches.map((b: any) => [b._id.toString(), b]));

    const { start } = getISTDayRange(from);
    const { end } = getISTDayRange(to);
    const bf = branchMatchFilter(scope);

    const invAgg = await Invoice.aggregate([
      { $match: { restaurantId: scope.rid, ...bf, createdAt: { $gte: start, $lte: end } } },
      {
        $project: {
          branchId: 1,
          grandTotalINR: 1,
          isMember: { $gt: [{ $strLenCP: { $ifNull: ['$customerPhone', ''] } }, 0] },
          couponDiscountINR: { $ifNull: ['$couponSnapshot.discountINR', 0] },
          voucherDiscountINR: { $ifNull: ['$voucherSnapshot.discountINR', 0] },
          pointsEarned: { $ifNull: ['$loyaltySnapshot.pointsEarned', 0] },
          pointsRedeemed: { $ifNull: ['$loyaltySnapshot.pointsRedeemed', 0] },
        },
      },
      {
        $group: {
          _id: '$branchId',
          orders: { $sum: 1 },
          revenueINR: { $sum: '$grandTotalINR' },
          memberOrders: { $sum: { $cond: ['$isMember', 1, 0] } },
          memberRevenueINR: { $sum: { $cond: ['$isMember', '$grandTotalINR', 0] } },
          couponDiscountINR: { $sum: '$couponDiscountINR' },
          voucherDiscountINR: { $sum: '$voucherDiscountINR' },
          pointsIssued: { $sum: '$pointsEarned' },
          pointsRedeemed: { $sum: '$pointsRedeemed' },
        },
      },
      { $sort: { revenueINR: -1 } },
    ]).option({ maxTimeMS: 10000 });

    return {
      range: { from, to },
      branches: invAgg.map((row: any) => {
        const bidStr = row._id ? row._id.toString() : 'unassigned';
        const br = branchMap.get(bidStr);
        const orders = row.orders || 0;
        const revenueINR = +(row.revenueINR || 0).toFixed(2);
        const memberRevenueINR = +(row.memberRevenueINR || 0).toFixed(2);
        return {
          branchId: bidStr,
          branchName: br?.name || (bidStr === 'unassigned' ? 'Default / Online' : 'Branch'),
          city: br?.city || '',
          orders,
          revenueINR,
          memberOrders: row.memberOrders || 0,
          memberRevenueINR,
          memberSharePct: revenueINR > 0 ? +((memberRevenueINR / revenueINR) * 100).toFixed(1) : 0,
          aovINR: orders > 0 ? +(revenueINR / orders).toFixed(2) : 0,
          couponDiscountINR: +(row.couponDiscountINR || 0).toFixed(2),
          voucherDiscountINR: +(row.voucherDiscountINR || 0).toFixed(2),
          pointsIssued: row.pointsIssued || 0,
          pointsRedeemed: row.pointsRedeemed || 0,
        };
      }),
    };
  });
}

export async function getInsightsOffers(
  scope: InsightsScope,
  query: { range?: unknown; from?: unknown; to?: unknown }
) {
  const { from, to } = parseBoundedDateRange(query);

  return withInsightsCache(scope, 'offers', { from, to }, async () => {
    const { start } = getISTDayRange(from);
    const { end } = getISTDayRange(to);
    const bf = branchMatchFilter(scope);

    const settings = await LoyaltySettings.findOne({ restaurantId: scope.rid })
      .select('pointsPerRupeeRedemption')
      .lean();
    const redeemRate = Number(settings?.pointsPerRupeeRedemption || 10);

    const [
      coupons,
      couponInvAgg,
      rewards,
      voucherAgg,
      stamps,
      stampEntryAgg,
      stampCardAgg,
      milestones,
      milestoneGrantAgg,
      journeys,
      journeyAgg,
      campaigns,
      campaignAgg,
    ] = await Promise.all([
      Coupon.find({ restaurantId: scope.rid }).select('name code type value usageCount').maxTimeMS(10000).lean(),
      Invoice.aggregate([
        {
          $match: {
            restaurantId: scope.rid,
            ...bf,
            createdAt: { $gte: start, $lte: end },
            'couponSnapshot.couponId': { $exists: true, $ne: null },
          },
        },
        {
          $group: {
            _id: '$couponSnapshot.couponId',
            uses: { $sum: 1 },
            costINR: { $sum: { $ifNull: ['$couponSnapshot.discountINR', 0] } },
            attributedRevenueINR: { $sum: '$grandTotalINR' },
          },
        },
      ]).option({ maxTimeMS: 10000 }),
      LoyaltyReward.find({ restaurantId: scope.rid }).select('name costPoints').maxTimeMS(10000).lean(),
      RewardVoucher.aggregate([
        {
          $match: {
            restaurantId: scope.rid,
            issuedAt: { $gte: start, $lte: end },
            rewardId: { $ne: null },
          },
        },
        {
          $group: {
            _id: '$rewardId',
            issued: { $sum: 1 },
            used: { $sum: { $cond: [{ $eq: ['$status', 'USED'] }, 1, 0] } },
            costINR: {
              $sum: {
                $cond: [{ $eq: ['$status', 'USED'] }, { $ifNull: ['$reservedDiscountINR', 0] }, 0],
              },
            },
          },
        },
      ]).option({ maxTimeMS: 10000 }),
      StampProgram.find({ restaurantId: scope.rid }).select('name stampsRequired').maxTimeMS(10000).lean(),
      StampEntry.aggregate([
        { $match: { restaurantId: scope.rid, at: { $gte: start, $lte: end }, reversedAt: null } },
        { $group: { _id: '$programId', stampsAdded: { $sum: '$count' } } },
      ]).option({ maxTimeMS: 10000 }),
      StampCard.aggregate([
        { $match: { restaurantId: scope.rid, completedAt: { $gte: start, $lte: end }, status: 'COMPLETED' } },
        { $group: { _id: '$programId', completed: { $sum: 1 } } },
      ]).option({ maxTimeMS: 10000 }),
      LoyaltyMilestone.find({ restaurantId: scope.rid }).select('name bonusPoints').maxTimeMS(10000).lean(),
      MilestoneGrant.aggregate([
        { $match: { restaurantId: scope.rid, grantedAt: { $gte: start, $lte: end } } },
        { $group: { _id: '$milestoneId', grants: { $sum: 1 }, bonusPoints: { $sum: '$pointsGranted' } } },
      ]).option({ maxTimeMS: 10000 }),
      Journey.find({ restaurantId: scope.rid }).select('key name').maxTimeMS(10000).lean(),
      JourneyEnrollment.aggregate([
        { $match: { restaurantId: scope.rid, createdAt: { $gte: start, $lte: end } } },
        {
          $group: {
            _id: '$journeyKey',
            sentTotal: { $sum: { $cond: [{ $eq: ['$status', 'SENT'] }, 1, 0] } },
            sentConverted: {
              $sum: {
                $cond: [
                  {
                    $and: [
                      { $eq: ['$status', 'SENT'] },
                      { $ne: ['$converted.orderId', null] },
                      { $eq: ['$converted.reversedAt', null] },
                    ],
                  },
                  1,
                  0,
                ],
              },
            },
            holdoutTotal: { $sum: { $cond: [{ $eq: ['$isHoldout', true] }, 1, 0] } },
            holdoutConverted: {
              $sum: {
                $cond: [
                  {
                    $and: [
                      { $eq: ['$isHoldout', true] },
                      { $ne: ['$converted.orderId', null] },
                      { $eq: ['$converted.reversedAt', null] },
                    ],
                  },
                  1,
                  0,
                ],
              },
            },
            attributedRevenueINR: {
              $sum: {
                $cond: [
                  { $and: [{ $eq: ['$status', 'SENT'] }, { $eq: ['$converted.reversedAt', null] }] },
                  { $ifNull: ['$converted.amountINR', 0] },
                  0,
                ],
              },
            },
          },
        },
      ]).option({ maxTimeMS: 10000 }),
      Campaign.find({ restaurantId: scope.rid }).select('name totalSent').maxTimeMS(10000).lean(),
      CampaignRecipient.aggregate([
        { $match: { restaurantId: scope.rid, createdAt: { $gte: start, $lte: end } } },
        {
          $group: {
            _id: '$campaignId',
            sentTotal: { $sum: { $cond: [{ $eq: ['$status', 'SENT'] }, 1, 0] } },
            sentConverted: {
              $sum: {
                $cond: [
                  {
                    $and: [
                      { $eq: ['$status', 'SENT'] },
                      { $eq: ['$responded', true] },
                      { $eq: ['$reversedAt', null] },
                    ],
                  },
                  1,
                  0,
                ],
              },
            },
            holdoutTotal: { $sum: { $cond: [{ $eq: ['$isHoldout', true] }, 1, 0] } },
            holdoutConverted: {
              $sum: {
                $cond: [
                  {
                    $and: [
                      { $eq: ['$isHoldout', true] },
                      { $eq: ['$responded', true] },
                      { $eq: ['$reversedAt', null] },
                    ],
                  },
                  1,
                  0,
                ],
              },
            },
            attributedRevenueINR: {
              $sum: {
                $cond: [
                  { $and: [{ $eq: ['$status', 'SENT'] }, { $eq: ['$reversedAt', null] }] },
                  { $ifNull: ['$revenueFromOrder', 0] },
                  0,
                ],
              },
            },
          },
        },
      ]).option({ maxTimeMS: 10000 }),
    ]);

    const cInvMap = new Map<string, any>(couponInvAgg.map((r: any) => [String(r._id), r]));
    const vMap = new Map<string, any>(voucherAgg.map((r: any) => [String(r._id), r]));
    const seMap = new Map<string, any>(stampEntryAgg.map((r: any) => [String(r._id), r]));
    const scMap = new Map<string, any>(stampCardAgg.map((r: any) => [String(r._id), r]));
    const mgMap = new Map<string, any>(milestoneGrantAgg.map((r: any) => [String(r._id), r]));
    const jAggMap = new Map<string, any>(journeyAgg.map((r: any) => [String(r._id), r]));
    const cmpAggMap = new Map<string, any>(campaignAgg.map((r: any) => [String(r._id), r]));

    // Message cost by journeyKey & campaignId
    const [jCostAgg, cmpCostAgg] = await Promise.all([
      MessageLog.aggregate([
        { $match: { restaurantId: scope.rid, source: 'JOURNEY', createdAt: { $gte: start, $lte: end } } },
        { $group: { _id: '$journeyKey', costINR: { $sum: '$estimatedCostINR' } } },
      ]).option({ maxTimeMS: 10000 }),
      MessageLog.aggregate([
        { $match: { restaurantId: scope.rid, source: 'CAMPAIGN', createdAt: { $gte: start, $lte: end } } },
        { $group: { _id: '$campaignId', costINR: { $sum: '$estimatedCostINR' } } },
      ]).option({ maxTimeMS: 10000 }),
    ]);
    const jCostMap = new Map<string, number>(jCostAgg.map((r: any) => [String(r._id), r.costINR || 0]));
    const cmpCostMap = new Map<string, number>(cmpCostAgg.map((r: any) => [String(r._id), r.costINR || 0]));

    const rows: any[] = [];

    for (const c of coupons as any[]) {
      const agg = cInvMap.get(c._id.toString());
      const uses = agg?.uses || 0;
      const costINR = +(agg?.costINR || 0).toFixed(2);
      const attributedRevenueINR = +(agg?.attributedRevenueINR || 0).toFixed(2);
      rows.push({
        kind: 'COUPON',
        id: c._id.toString(),
        name: `${c.name} (${c.code})`,
        uses,
        costINR,
        attributedRevenueINR,
        redemptionRatePct: null,
        roiMultiple: costINR > 0 ? +(attributedRevenueINR / costINR).toFixed(2) : null,
        uplift: null,
      });
    }

    for (const r of rewards as any[]) {
      const agg = vMap.get(r._id.toString());
      const issued = agg?.issued || 0;
      const used = agg?.used || 0;
      const costINR = +(agg?.costINR || 0).toFixed(2);
      rows.push({
        kind: 'REWARD',
        id: r._id.toString(),
        name: r.name,
        uses: used,
        issued,
        costINR,
        attributedRevenueINR: 0,
        redemptionRatePct: issued > 0 ? +((used / issued) * 100).toFixed(1) : 0,
        roiMultiple: null,
        uplift: null,
      });
    }

    for (const sp of stamps as any[]) {
      const pid = sp._id.toString();
      const added = seMap.get(pid)?.stampsAdded || 0;
      const completed = scMap.get(pid)?.completed || 0;
      rows.push({
        kind: 'STAMP_PROGRAM',
        id: pid,
        name: sp.name,
        uses: completed,
        stampsAdded: added,
        costINR: 0,
        attributedRevenueINR: 0,
        redemptionRatePct: added > 0 ? +(((completed * sp.stampsRequired) / added) * 100).toFixed(1) : 0,
        roiMultiple: null,
        uplift: null,
      });
    }

    for (const ms of milestones as any[]) {
      const mid = ms._id.toString();
      const mg = mgMap.get(mid);
      const grants = mg?.grants || 0;
      const pts = mg?.bonusPoints || 0;
      const costINR = +(pts / Math.max(0.01, redeemRate)).toFixed(2);
      rows.push({
        kind: 'MILESTONE',
        id: mid,
        name: ms.name,
        uses: grants,
        costINR,
        attributedRevenueINR: 0,
        redemptionRatePct: null,
        roiMultiple: null,
        uplift: null,
      });
    }

    for (const j of journeys as any[]) {
      const agg = jAggMap.get(j.key);
      if (!agg && j.key) continue;
      const sentTotal = agg?.sentTotal || 0;
      const sentConverted = agg?.sentConverted || 0;
      const holdoutTotal = agg?.holdoutTotal || 0;
      const holdoutConverted = agg?.holdoutConverted || 0;
      const costINR = +(jCostMap.get(j.key) || 0).toFixed(2);
      const attributedRevenueINR = +(agg?.attributedRevenueINR || 0).toFixed(2);
      const uplift =
        holdoutTotal > 0
          ? upliftWithCI({
              treatmentConverted: sentConverted,
              treatmentTotal: sentTotal,
              controlConverted: holdoutConverted,
              controlTotal: holdoutTotal,
            })
          : null;

      rows.push({
        kind: 'JOURNEY',
        id: j._id.toString(),
        name: j.name,
        uses: sentTotal,
        conversions: sentConverted,
        costINR,
        attributedRevenueINR,
        redemptionRatePct: sentTotal > 0 ? +((sentConverted / sentTotal) * 100).toFixed(1) : 0,
        roiMultiple: costINR > 0 ? +(attributedRevenueINR / costINR).toFixed(2) : null,
        uplift,
      });
    }

    for (const cmp of campaigns as any[]) {
      const cid = cmp._id.toString();
      const agg = cmpAggMap.get(cid);
      const sentTotal = agg?.sentTotal || 0;
      const sentConverted = agg?.sentConverted || 0;
      const holdoutTotal = agg?.holdoutTotal || 0;
      const holdoutConverted = agg?.holdoutConverted || 0;
      const costINR = +(cmpCostMap.get(cid) || 0).toFixed(2);
      const attributedRevenueINR = +(agg?.attributedRevenueINR || 0).toFixed(2);
      const uplift =
        holdoutTotal > 0
          ? upliftWithCI({
              treatmentConverted: sentConverted,
              treatmentTotal: sentTotal,
              controlConverted: holdoutConverted,
              controlTotal: holdoutTotal,
            })
          : null;

      rows.push({
        kind: 'CAMPAIGN',
        id: cid,
        name: cmp.name,
        uses: sentTotal,
        conversions: sentConverted,
        costINR,
        attributedRevenueINR,
        redemptionRatePct: sentTotal > 0 ? +((sentConverted / sentTotal) * 100).toFixed(1) : 0,
        roiMultiple: costINR > 0 ? +(attributedRevenueINR / costINR).toFixed(2) : null,
        uplift,
      });
    }

    return {
      range: { from, to },
      attributionNote:
        'Attributed revenue reflects orders placed within the configured attribution window after message or offer interaction. Attribution is not proof of causation; uplift is shown only when a randomized holdout group exists.',
      offers: rows,
    };
  });
}
