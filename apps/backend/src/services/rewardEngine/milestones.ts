import mongoose from 'mongoose';
import { Customer } from '../../models/Customer';
import { LoyaltyMilestone } from '../../models/LoyaltyMilestone';
import { MilestoneGrant } from '../../models/MilestoneGrant';
import { Restaurant } from '../../models/Restaurant';
import { getZonedDateParts, isLocalHourMatch, sanitizeTimezone } from '../../utils/timezoneDate';
import { getOrInitSettings } from '../loyaltyEngine';
import { publishLoyaltyEvent } from '../loyaltyEngine/events';
import { computeExpiryDate, createLotAndCredit, isDuplicateKeyError } from '../loyaltyEngine/lots';
import {
  CustomerMilestoneSnapshot,
  evaluateMilestones,
  isCustomerBirthdayMatch,
} from './rules';
import { issueDirectVoucher } from './vouchers';

async function executeMilestoneGrant(params: {
  restaurantId: string;
  customerId: string;
  milestone: any;
  occurrenceKey: string;
  orderId?: string;
  now: Date;
}): Promise<boolean> {
  const { restaurantId, customerId, milestone, occurrenceKey, orderId, now } = params;

  let grantDoc: any;
  try {
    grantDoc = await MilestoneGrant.create({
      restaurantId,
      milestoneId: milestone._id,
      customerId,
      occurrenceKey,
      at: now,
    });
  } catch (err: any) {
    if (isDuplicateKeyError(err)) {
      return false; // Already granted idempotently
    }
    throw err;
  }

  const settings = await getOrInitSettings(restaurantId);
  let voucherId: string | undefined;
  let txId: string | undefined;

  if (milestone.grant.type === 'BONUS_POINTS' && (milestone.grant.points || 0) > 0) {
    const credit = await createLotAndCredit({
      customerId,
      restaurantId,
      points: milestone.grant.points,
      txType: 'BONUS',
      lotSource: 'MILESTONE',
      description: `Milestone reward: ${milestone.name} (${occurrenceKey})`,
      orderId,
      earnedAt: now,
      expiresAt: computeExpiryDate(settings.expiryMonths, now),
      idempotencyKey: `milestone:${milestone._id.toString()}:${customerId}:${occurrenceKey}`,
      milestoneId: milestone._id,
    });
    txId = credit.txId;
  } else if (milestone.grant.type === 'VOUCHER' && milestone.grant.rewardTemplate) {
    const vRes = await issueDirectVoucher({
      restaurantId,
      customerId,
      source: 'MILESTONE',
      rewardTemplate: milestone.grant.rewardTemplate,
      voucherValidityDays: milestone.grant.voucherValidityDays || 30,
      idempotencyKey: `milestonevoucher:${milestone._id.toString()}:${customerId}:${occurrenceKey}`,
      now,
    });
    voucherId = vRes.voucher._id.toString();
  }

  if (txId || voucherId) {
    await MilestoneGrant.updateOne(
      { _id: grantDoc._id },
      {
        $set: {
          ...(txId ? { txId: new mongoose.Types.ObjectId(txId) } : {}),
          ...(voucherId ? { voucherId: new mongoose.Types.ObjectId(voucherId) } : {}),
        },
      }
    );
  }

  publishLoyaltyEvent({
    type: 'MILESTONE_GRANTED',
    restaurantId,
    customerId,
    milestoneId: milestone._id.toString(),
    occurrenceKey,
    grantType: milestone.grant.type,
    ...(milestone.grant.type === 'BONUS_POINTS' ? { points: milestone.grant.points } : {}),
    ...(voucherId ? { voucherId } : {}),
  });

  return true;
}

export async function processMilestonesForOrder(params: {
  restaurantId: string;
  orderId?: string;
  customerId: string;
  customerBefore: CustomerMilestoneSnapshot;
  customerAfter: CustomerMilestoneSnapshot;
  branchId?: string;
  orderCreatedAt?: Date;
  at?: Date;
}): Promise<{ grantedCount: number }> {
  const {
    restaurantId,
    orderId,
    customerId,
    customerBefore,
    customerAfter,
    branchId,
    orderCreatedAt,
    at = new Date(),
  } = params;

  const settings = await getOrInitSettings(restaurantId);
  if (!settings.isEnabled || !settings.milestonesEnabled) return { grantedCount: 0 };

  const cutoff = orderCreatedAt || at;
  // Milestones only apply to events after milestone creation
  const milestones = await LoyaltyMilestone.find({
    restaurantId,
    isActive: true,
    createdAt: { $lte: cutoff },
  }).lean();
  if (milestones.length === 0) return { grantedCount: 0 };

  const existingGrants = await MilestoneGrant.find({ restaurantId, customerId })
    .select('milestoneId occurrenceKey')
    .lean();
  const alreadyGranted = new Set(
    existingGrants.map((g: any) => `${g.milestoneId.toString()}:${g.occurrenceKey}`)
  );

  const candidates = evaluateMilestones({
    milestones: milestones as any,
    customerBefore,
    customerAfter,
    branchId,
    alreadyGranted,
    now: at,
  });

  let grantedCount = 0;
  for (const c of candidates) {
    const ok = await executeMilestoneGrant({
      restaurantId,
      customerId,
      milestone: c.milestone,
      occurrenceKey: c.occurrenceKey,
      orderId,
      now: at,
    });
    if (ok) grantedCount += 1;
  }

  return { grantedCount };
}

/**
 * Hourly/daily cron job: evaluates BIRTHDAY milestones per restaurant in the restaurant's own timezone.
 */
export async function processBirthdayMilestonesCron(
  now: Date = new Date(),
  options?: { onlyMatchingHour?: number }
): Promise<{ grantedCount: number }> {
  const milestones = await LoyaltyMilestone.find({
    isActive: true,
    'trigger.type': 'BIRTHDAY',
    createdAt: { $lte: now },
  }).lean();
  if (milestones.length === 0) return { grantedCount: 0 };

  const byRest = new Map<string, any[]>();
  for (const m of milestones) {
    if (m.validFrom && now < new Date(m.validFrom)) continue;
    if (m.validTo && now > new Date(m.validTo)) continue;
    const rid = m.restaurantId.toString();
    if (!byRest.has(rid)) byRest.set(rid, []);
    byRest.get(rid)!.push(m);
  }

  const restaurantIds = Array.from(byRest.keys());
  const restaurantDocs = await Restaurant.find({ _id: { $in: restaurantIds } })
    .select('_id timezone')
    .lean();
  const tzMap = new Map(restaurantDocs.map((r: any) => [r._id.toString(), sanitizeTimezone(r.timezone)]));

  let grantedCount = 0;
  for (const [restaurantId, restMilestones] of Array.from(byRest.entries())) {
    const tz = tzMap.get(restaurantId) || 'Asia/Kolkata';
    if (
      options?.onlyMatchingHour !== undefined &&
      !isLocalHourMatch(now, options.onlyMatchingHour, tz)
    ) {
      continue;
    }

    const zonedNow = getZonedDateParts(now, tz);
    const occurrenceKey = `birthday:${zonedNow.year}`;

    const settings = await getOrInitSettings(restaurantId);
    if (!settings.isEnabled) continue;

    const cursor = Customer.find({
      restaurantId,
      $or: [{ dob: { $ne: null } }, { birthdayMonth: zonedNow.month }],
    })
      .select('_id dob birthdayMonth')
      .cursor({ batchSize: 200 });

    for await (const cust of cursor) {
      for (const m of restMilestones) {
        const win = m.trigger?.birthdayWindow || 'DAY';
        if (!isCustomerBirthdayMatch(cust, win, now, tz)) continue;
        const ok = await executeMilestoneGrant({
          restaurantId,
          customerId: cust._id.toString(),
          milestone: m,
          occurrenceKey,
          now,
        });
        if (ok) grantedCount += 1;
      }
    }
  }

  return { grantedCount };
}

/**
 * Admin-triggered historical backfill for a specific milestone (dryRun defaults to true).
 */
export async function backfillMilestone(params: {
  restaurantId: string;
  milestoneId: string;
  dryRun?: boolean;
  now?: Date;
}): Promise<{
  dryRun: boolean;
  matchedCount: number;
  alreadyGrantedCount: number;
  grantedCount: number;
}> {
  const { restaurantId, milestoneId, dryRun = true, now = new Date() } = params;
  const milestone = await LoyaltyMilestone.findOne({ _id: milestoneId, restaurantId }).lean();
  if (!milestone) {
    throw Object.assign(new Error('Milestone not found'), { statusCode: 404 });
  }

  const cursor = Customer.find({ restaurantId })
    .select('_id totalVisits totalSpend tier dob birthdayMonth')
    .cursor({ batchSize: 200 });

  const existing = await MilestoneGrant.find({ restaurantId, milestoneId })
    .select('customerId occurrenceKey')
    .lean();
  const grantedSet = new Set(existing.map((e: any) => `${e.customerId.toString()}:${e.occurrenceKey}`));

  let matchedCount = 0;
  let alreadyGrantedCount = 0;
  let grantedCount = 0;

  for await (const cust of cursor) {
    const fakeBefore: CustomerMilestoneSnapshot = {
      totalVisits: 0,
      totalSpend: 0,
      tier: 'BRONZE',
      dob: cust.dob,
      birthdayMonth: cust.birthdayMonth,
    };
    const after: CustomerMilestoneSnapshot = {
      totalVisits: cust.totalVisits || 0,
      totalSpend: cust.totalSpend || 0,
      tier: cust.tier || 'BRONZE',
      dob: cust.dob,
      birthdayMonth: cust.birthdayMonth,
    };

    const candidates = evaluateMilestones({
      milestones: [milestone as any],
      customerBefore: fakeBefore,
      customerAfter: after,
      now,
    });

    for (const c of candidates) {
      matchedCount += 1;
      const cid = cust._id.toString();
      if (grantedSet.has(`${cid}:${c.occurrenceKey}`)) {
        alreadyGrantedCount += 1;
        continue;
      }
      if (!dryRun) {
        const ok = await executeMilestoneGrant({
          restaurantId,
          customerId: cid,
          milestone,
          occurrenceKey: c.occurrenceKey,
          now,
        });
        if (ok) grantedCount += 1;
      } else {
        grantedCount += 1; // Would-be grant count in dryRun preview
      }
    }
  }

  return { dryRun, matchedCount, alreadyGrantedCount, grantedCount };
}
