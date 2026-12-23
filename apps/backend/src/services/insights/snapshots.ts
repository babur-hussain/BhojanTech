import mongoose from 'mongoose';
import { Branch } from '../../models/Branch';
import { CampaignRecipient } from '../../models/CampaignRecipient';
import { CouponRedemption } from '../../models/CouponRedemption';
import { Customer } from '../../models/Customer';
import { Invoice } from '../../models/Invoice';
import { JourneyEnrollment } from '../../models/JourneyEnrollment';
import { ILoyaltyDailySnapshot, LoyaltyDailySnapshot } from '../../models/LoyaltyDailySnapshot';
import { LoyaltySettings } from '../../models/LoyaltySettings';
import { LoyaltyTransaction } from '../../models/LoyaltyTransaction';
import { MessageLog } from '../../models/MessageLog';
import { Restaurant } from '../../models/Restaurant';
import { RewardVoucher } from '../../models/RewardVoucher';
import { StampCard } from '../../models/StampCard';
import { StampEntry } from '../../models/StampEntry';
import { TierTransition } from '../../models/TierTransition';
import { WalletTransaction } from '../../models/WalletTransaction';
import { redis } from '../../config/redis';
import { getISTDateISO, getISTDayRange, listISTDatesBetween, shiftISTDateISO } from '../../utils/istDate';

export async function clearInsightsCache(restaurantId: string | mongoose.Types.ObjectId): Promise<void> {
  if (!restaurantId || redis.status !== 'ready') return;
  const ridStr = restaurantId.toString();
  try {
    const stream = redis.scanStream({ match: `insights:${ridStr}:*`, count: 200 });
    const keys: string[] = [];
    for await (const batch of stream) {
      if (Array.isArray(batch) && batch.length > 0) {
        keys.push(...batch);
      }
    }
    if (keys.length > 0) {
      await redis.del(...keys);
    }
  } catch {
    // Non-fatal
  }
}

export async function computeDailySnapshotForRestaurant(params: {
  restaurantId: string | mongoose.Types.ObjectId;
  branchId?: string | mongoose.Types.ObjectId | null;
  dateStr: string;
}): Promise<ILoyaltyDailySnapshot> {
  const rid = new mongoose.Types.ObjectId(params.restaurantId.toString());
  const bid = params.branchId ? new mongoose.Types.ObjectId(params.branchId.toString()) : null;
  const { start: dayStart, end: dayEnd } = getISTDayRange(params.dateStr);
  const start30d = getISTDayRange(shiftISTDateISO(params.dateStr, -29)).start;
  const start90d = getISTDayRange(shiftISTDateISO(params.dateStr, -89)).start;

  const settings = await LoyaltySettings.findOne({ restaurantId: rid })
    .select('pointsPerRupeeRedemption')
    .lean();
  const redeemRate = Number(settings?.pointsPerRupeeRedemption || 10);

  const invMatchDay: Record<string, any> = {
    restaurantId: rid,
    ...(bid ? { branchId: bid } : {}),
    createdAt: { $gte: dayStart, $lte: dayEnd },
  };

  const [invAgg, active30Agg, active90Agg, tierTransAgg] = await Promise.all([
    Invoice.aggregate([
      { $match: invMatchDay },
      {
        $project: {
          grandTotalINR: 1,
          isMember: {
            $gt: [{ $strLenCP: { $ifNull: ['$customerPhone', ''] } }, 0],
          },
          couponDiscountINR: { $ifNull: ['$couponSnapshot.discountINR', 0] },
          hasCoupon: { $cond: [{ $ifNull: ['$couponSnapshot.code', false] }, 1, 0] },
          voucherDiscountINR: { $ifNull: ['$voucherSnapshot.discountINR', 0] },
          hasVoucher: { $cond: [{ $ifNull: ['$voucherSnapshot.code', false] }, 1, 0] },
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
          couponRedemptions: { $sum: '$hasCoupon' },
          couponDiscountINR: { $sum: '$couponDiscountINR' },
          voucherUses: { $sum: '$hasVoucher' },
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
          restaurantId: rid,
          ...(bid ? { branchId: bid } : {}),
          createdAt: { $gte: start30d, $lte: dayEnd },
          customerPhone: { $nin: [null, ''] },
        },
      },
      { $group: { _id: '$customerPhone' } },
      { $count: 'count' },
    ]).option({ maxTimeMS: 10000 }),
    Invoice.aggregate([
      {
        $match: {
          restaurantId: rid,
          ...(bid ? { branchId: bid } : {}),
          createdAt: { $gte: start90d, $lte: dayEnd },
          customerPhone: { $nin: [null, ''] },
        },
      },
      { $group: { _id: '$customerPhone' } },
      { $count: 'count' },
    ]).option({ maxTimeMS: 10000 }),
    TierTransition.aggregate([
      {
        $match: {
          restaurantId: rid,
          ...(bid ? { branchId: bid } : {}),
          date: params.dateStr,
        },
      },
      { $group: { _id: '$direction', count: { $sum: 1 } } },
    ]).option({ maxTimeMS: 10000 }),
  ]);

  const inv = invAgg[0] || {
    orders: 0,
    revenueINR: 0,
    memberOrders: 0,
    memberRevenueINR: 0,
    anonymousOrders: 0,
    anonymousRevenueINR: 0,
    couponRedemptions: 0,
    couponDiscountINR: 0,
    voucherUses: 0,
    voucherDiscountINR: 0,
    invPointsEarned: 0,
    invPointsRedeemed: 0,
    invWalletSpendINR: 0,
  };

  let tierUpgrades = 0;
  let tierDowngrades = 0;
  for (const row of tierTransAgg) {
    if (row._id === 'UPGRADE') tierUpgrades = row.count;
    if (row._id === 'DOWNGRADE') tierDowngrades = row.count;
  }

  let members = 0;
  let newMembers = 0;
  let pointsIssued = inv.invPointsEarned || 0;
  let pointsRedeemed = inv.invPointsRedeemed || 0;
  let pointsExpired = 0;
  let pointsReversed = 0;
  let pointsLiability = 0;
  let rewardClaims = 0;
  let couponRedemptions = inv.couponRedemptions || 0;
  let couponDiscountINR = +(inv.couponDiscountINR || 0).toFixed(2);
  let voucherUses = inv.voucherUses || 0;
  let voucherDiscountINR = +(inv.voucherDiscountINR || 0).toFixed(2);
  let stampsAdded = 0;
  let cardsCompleted = 0;
  let walletTopupsINR = 0;
  let walletSpendINR = +(inv.invWalletSpendINR || 0).toFixed(2);
  let walletLiabilityINR = { paid: 0, gift: 0, bonus: 0, total: 0 };
  const tierCounts: Record<string, number> = { BRONZE: 0, SILVER: 0, GOLD: 0, PLATINUM: 0 };
  let messagesSent = 0;
  let messagesDelivered = 0;
  let messageCostINR = 0;
  let attributedRevenueINR = 0;

  if (!bid) {
    // Restaurant-wide snapshot computes exact ledger, rewards, wallet, tiers, and messaging aggregates
    const [
      memberCount,
      newMemberCount,
      loyDayAgg,
      loyLiabAgg,
      rewardClaimCount,
      couponDayAgg,
      voucherDayAgg,
      stampAgg,
      cardCompCount,
      walletDayAgg,
      walletLiabAgg,
      tierAgg,
      msgAgg,
      journeyAttrAgg,
      campAttrAgg,
    ] = await Promise.all([
      Customer.countDocuments({ restaurantId: rid, createdAt: { $lte: dayEnd } }).maxTimeMS(10000),
      Customer.countDocuments({ restaurantId: rid, createdAt: { $gte: dayStart, $lte: dayEnd } }).maxTimeMS(10000),
      LoyaltyTransaction.aggregate([
        { $match: { restaurantId: rid, createdAt: { $gte: dayStart, $lte: dayEnd } } },
        { $group: { _id: '$type', total: { $sum: '$points' } } },
      ]).option({ maxTimeMS: 10000 }),
      LoyaltyTransaction.aggregate([
        { $match: { restaurantId: rid, createdAt: { $lte: dayEnd } } },
        { $group: { _id: null, total: { $sum: '$points' } } },
      ]).option({ maxTimeMS: 10000 }),
      RewardVoucher.countDocuments({
        restaurantId: rid,
        source: 'POINTS',
        issuedAt: { $gte: dayStart, $lte: dayEnd },
      }).maxTimeMS(10000),
      CouponRedemption.aggregate([
        { $match: { restaurantId: rid, status: 'APPLIED', createdAt: { $gte: dayStart, $lte: dayEnd } } },
        { $group: { _id: null, count: { $sum: 1 }, discountINR: { $sum: '$discountINR' } } },
      ]).option({ maxTimeMS: 10000 }),
      RewardVoucher.aggregate([
        { $match: { restaurantId: rid, status: 'USED', usedAt: { $gte: dayStart, $lte: dayEnd } } },
        { $group: { _id: null, count: { $sum: 1 }, discountINR: { $sum: { $ifNull: ['$reservedDiscountINR', 0] } } } },
      ]).option({ maxTimeMS: 10000 }),
      StampEntry.aggregate([
        { $match: { restaurantId: rid, at: { $gte: dayStart, $lte: dayEnd }, reversedAt: null } },
        { $group: { _id: null, count: { $sum: '$count' } } },
      ]).option({ maxTimeMS: 10000 }),
      StampCard.countDocuments({
        restaurantId: rid,
        status: 'COMPLETED',
        completedAt: { $gte: dayStart, $lte: dayEnd },
      }).maxTimeMS(10000),
      WalletTransaction.aggregate([
        { $match: { restaurantId: rid, at: { $gte: dayStart, $lte: dayEnd } } },
        {
          $group: {
            _id: '$type',
            paid: { $sum: '$deltas.paid' },
            gift: { $sum: '$deltas.gift' },
            bonus: { $sum: '$deltas.bonus' },
          },
        },
      ]).option({ maxTimeMS: 10000 }),
      WalletTransaction.aggregate([
        { $match: { restaurantId: rid, at: { $lte: dayEnd } } },
        {
          $group: {
            _id: null,
            paid: { $sum: '$deltas.paid' },
            gift: { $sum: '$deltas.gift' },
            bonus: { $sum: '$deltas.bonus' },
          },
        },
      ]).option({ maxTimeMS: 10000 }),
      Customer.aggregate([
        { $match: { restaurantId: rid, createdAt: { $lte: dayEnd } } },
        { $group: { _id: '$tier', count: { $sum: 1 } } },
      ]).option({ maxTimeMS: 10000 }),
      MessageLog.aggregate([
        {
          $match: {
            restaurantId: rid,
            createdAt: { $gte: dayStart, $lte: dayEnd },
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
            restaurantId: rid,
            'converted.at': { $gte: dayStart, $lte: dayEnd },
            'converted.reversedAt': null,
          },
        },
        { $group: { _id: null, rev: { $sum: '$converted.amountINR' } } },
      ]).option({ maxTimeMS: 10000 }),
      CampaignRecipient.aggregate([
        {
          $match: {
            restaurantId: rid,
            responded: true,
            respondedAt: { $gte: dayStart, $lte: dayEnd },
            reversedAt: null,
          },
        },
        { $group: { _id: null, rev: { $sum: '$revenueFromOrder' } } },
      ]).option({ maxTimeMS: 10000 }),
    ]);

    members = memberCount;
    newMembers = newMemberCount;
    pointsIssued = 0;
    pointsRedeemed = 0;
    for (const row of loyDayAgg) {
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
    pointsLiability = Math.max(0, loyLiabAgg[0]?.total || 0);
    rewardClaims = rewardClaimCount;
    if (couponDayAgg[0]) {
      couponRedemptions = couponDayAgg[0].count || 0;
      couponDiscountINR = +(couponDayAgg[0].discountINR || 0).toFixed(2);
    }
    if (voucherDayAgg[0]) {
      voucherUses = Math.max(voucherUses, voucherDayAgg[0].count || 0);
      voucherDiscountINR = Math.max(voucherDiscountINR, +(voucherDayAgg[0].discountINR || 0).toFixed(2));
    }
    stampsAdded = stampAgg[0]?.count || 0;
    cardsCompleted = cardCompCount;

    let topupPaise = 0;
    let spendPaise = 0;
    for (const w of walletDayAgg) {
      if (w._id === 'TOPUP') {
        topupPaise += Math.max(0, w.paid || 0);
      } else if (w._id === 'SPEND') {
        spendPaise += Math.abs((w.paid || 0) + (w.gift || 0) + (w.bonus || 0));
      }
    }
    walletTopupsINR = +(topupPaise / 100).toFixed(2);
    walletSpendINR = +(spendPaise / 100).toFixed(2);

    const wLiab = walletLiabAgg[0] || { paid: 0, gift: 0, bonus: 0 };
    const wPaid = +Math.max(0, wLiab.paid / 100).toFixed(2);
    const wGift = +Math.max(0, wLiab.gift / 100).toFixed(2);
    const wBonus = +Math.max(0, wLiab.bonus / 100).toFixed(2);
    walletLiabilityINR = {
      paid: wPaid,
      gift: wGift,
      bonus: wBonus,
      total: +(wPaid + wGift + wBonus).toFixed(2),
    };

    for (const t of tierAgg) {
      if (t._id) tierCounts[String(t._id)] = t.count;
    }

    if (msgAgg[0]) {
      messagesSent = msgAgg[0].sent || 0;
      messagesDelivered = msgAgg[0].delivered || 0;
      messageCostINR = +(msgAgg[0].cost || 0).toFixed(2);
    }
    attributedRevenueINR = +((journeyAttrAgg[0]?.rev || 0) + (campAttrAgg[0]?.rev || 0)).toFixed(2);
  } else {
    // Per-branch member counts from invoices at that branch
    const [branchMembersAgg, branchNewMembersAgg] = await Promise.all([
      Invoice.aggregate([
        {
          $match: {
            restaurantId: rid,
            branchId: bid,
            createdAt: { $lte: dayEnd },
            customerPhone: { $nin: [null, ''] },
          },
        },
        { $group: { _id: '$customerPhone' } },
        { $count: 'count' },
      ]).option({ maxTimeMS: 10000 }),
      Invoice.aggregate([
        {
          $match: {
            restaurantId: rid,
            branchId: bid,
            createdAt: { $lte: dayEnd },
            customerPhone: { $nin: [null, ''] },
          },
        },
        { $group: { _id: '$customerPhone', firstAt: { $min: '$createdAt' } } },
        { $match: { firstAt: { $gte: dayStart, $lte: dayEnd } } },
        { $count: 'count' },
      ]).option({ maxTimeMS: 10000 }),
    ]);
    members = branchMembersAgg[0]?.count || 0;
    newMembers = branchNewMembersAgg[0]?.count || 0;
  }

  const pointsLiabilityINR = +(pointsLiability / Math.max(0.01, redeemRate)).toFixed(2);

  const payload = {
    restaurantId: rid,
    branchId: bid,
    date: params.dateStr,
    members,
    newMembers,
    activeMembers30d: active30Agg[0]?.count || 0,
    activeMembers90d: active90Agg[0]?.count || 0,
    orders: inv.orders || 0,
    revenueINR: +(inv.revenueINR || 0).toFixed(2),
    memberOrders: inv.memberOrders || 0,
    memberRevenueINR: +(inv.memberRevenueINR || 0).toFixed(2),
    anonymousOrders: inv.anonymousOrders || 0,
    anonymousRevenueINR: +(inv.anonymousRevenueINR || 0).toFixed(2),
    pointsIssued,
    pointsRedeemed,
    pointsExpired,
    pointsReversed,
    pointsLiability,
    pointsLiabilityINR,
    rewardClaims,
    couponRedemptions,
    couponDiscountINR,
    voucherUses,
    voucherDiscountINR,
    stampsAdded,
    cardsCompleted,
    walletTopupsINR,
    walletSpendINR,
    walletLiabilityINR,
    tierCounts,
    tierUpgrades,
    tierDowngrades,
    messagesSent,
    messagesDelivered,
    messageCostINR,
    attributedRevenueINR,
  };

  const doc = await LoyaltyDailySnapshot.findOneAndUpdate(
    { restaurantId: rid, branchId: bid, date: params.dateStr },
    { $set: payload },
    { upsert: true, new: true }
  );

  return doc!;
}

/**
 * Computes snapshots for all restaurants (restaurant-wide + active branches) for a given IST date
 * (defaults to yesterday in IST). Uses a cursor over restaurants so it scales cleanly and is safe to re-run.
 */
export async function computeSnapshotsForAllRestaurants(
  dateStr?: string,
  options?: { onlyMatchingHour?: number; now?: Date }
): Promise<{
  date: string;
  restaurantsProcessed: number;
  snapshotsWritten: number;
}> {
  const {
    getZonedDateISO,
    isLocalHourMatch,
    sanitizeTimezone,
    shiftZonedDateISO,
  } = await import('../../utils/timezoneDate');

  const now = options?.now || new Date();
  const defaultTargetDate = dateStr || shiftZonedDateISO(getZonedDateISO(now, 'Asia/Kolkata'), -1);
  const cursor = Restaurant.find({}).select('_id timezone').cursor({ batchSize: 100 });

  let restaurantsProcessed = 0;
  let snapshotsWritten = 0;

  for await (const rest of cursor) {
    try {
      const tz = sanitizeTimezone((rest as any).timezone);
      if (
        options?.onlyMatchingHour !== undefined &&
        !isLocalHourMatch(now, options.onlyMatchingHour, tz)
      ) {
        continue;
      }
      const rid = rest._id;
      const targetDate = dateStr || shiftZonedDateISO(getZonedDateISO(now, tz), -1);
      await computeDailySnapshotForRestaurant({ restaurantId: rid, branchId: null, dateStr: targetDate });
      snapshotsWritten += 1;

      const branches = await Branch.find({ restaurantId: rid, isActive: true }).select('_id').lean();
      for (const br of branches) {
        await computeDailySnapshotForRestaurant({
          restaurantId: rid,
          branchId: br._id as mongoose.Types.ObjectId,
          dateStr: targetDate,
        });
        snapshotsWritten += 1;
      }

      await clearInsightsCache(rid);
      restaurantsProcessed += 1;
    } catch (err) {
      console.error(`[Insights] Daily snapshot failed for restaurant ${rest._id}:`, err);
    }
  }

  return { date: defaultTargetDate, restaurantsProcessed, snapshotsWritten };
}

/**
 * Rebuilds derived LoyaltyDailySnapshot rows for one restaurant across [from, to] IST dates (max 180 days).
 * Never mutates business collections.
 */
export async function rebuildSnapshots(params: {
  restaurantId: string;
  from: string;
  to: string;
}): Promise<{ days: number; snapshotsWritten: number; from: string; to: string }> {
  const fromClean = params.from.slice(0, 10);
  const toClean = params.to.slice(0, 10);
  const dates = listISTDatesBetween(fromClean, toClean);
  if (dates.length === 0) {
    throw new Error('Invalid date range: from must be <= to');
  }
  if (dates.length > 180) {
    throw new Error('Snapshot rebuild range cannot exceed 180 days');
  }

  const branches = await Branch.find({ restaurantId: params.restaurantId, isActive: true })
    .select('_id')
    .lean();

  let snapshotsWritten = 0;
  for (const dateStr of dates) {
    await computeDailySnapshotForRestaurant({
      restaurantId: params.restaurantId,
      branchId: null,
      dateStr,
    });
    snapshotsWritten += 1;
    for (const br of branches) {
      await computeDailySnapshotForRestaurant({
        restaurantId: params.restaurantId,
        branchId: br._id as mongoose.Types.ObjectId,
        dateStr,
      });
      snapshotsWritten += 1;
    }
  }

  await clearInsightsCache(params.restaurantId);
  return { days: dates.length, snapshotsWritten, from: fromClean, to: toClean };
}
