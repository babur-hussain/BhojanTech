import { Response } from 'express';
import mongoose from 'mongoose';
import { AuthRequest } from '../middleware/auth.middleware';
import { Customer, decryptPopulatedCustomerList, withEncryptedPhoneSelect } from '../models/Customer';
import { LoyaltyMilestone } from '../models/LoyaltyMilestone';
import { LoyaltyReward } from '../models/LoyaltyReward';
import { LoyaltyTransaction } from '../models/LoyaltyTransaction';
import { MenuItem } from '../models/MenuItem';
import { MilestoneGrant } from '../models/MilestoneGrant';
import { Order } from '../models/Order';
import { RewardVoucher } from '../models/RewardVoucher';
import { StampCard } from '../models/StampCard';
import { StampProgram } from '../models/StampProgram';
import { computeDiscountPipeline } from '../services/discountPipeline';
import { getOrInitSettings } from '../services/loyaltyEngine';
import {
  backfillMilestone,
  buildMilestoneSummaryText,
  buildRewardSummaryText,
  buildStampSummaryText,
  checkRewardClaimEligibility,
  claimReward,
  issueDirectVoucher,
  resolveAndEvaluateVoucher,
  voidVoucher,
} from '../services/rewardEngine';
import { AppError } from '../utils/AppError';
import { resolveBranchActivityRefs, resolveScopedBranchFilter } from '../utils/branchScope';
import { ensureIdempotencyOr503 } from '../utils/idempotency';
import { runInTransaction } from '../utils/transaction';
import {
  loyaltyRewardBodySchema,
  manualVoucherIssueBodySchema,
  milestoneBodySchema,
  posRewardClaimBodySchema,
  rewardClaimBodySchema,
  stampProgramBodySchema,
  voucherVoidBodySchema,
} from '../validations/schemas';
import type { CustomerAuthRequest } from './customerLoyalty.controller';

function escapeRegex(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// ─── Admin: Loyalty Rewards Catalogue ────────────────────────────────────────

export const listRewards = async (req: AuthRequest, res: Response) => {
  try {
    const restaurantId = req.user!.restaurantId as string;
    const rewards = await LoyaltyReward.find({ restaurantId })
      .sort({ sortOrder: 1, createdAt: -1 })
      .lean();
    return res.json({
      rewards: rewards.map((r: any) => ({
        ...r,
        summary: buildRewardSummaryText(r),
      })),
    });
  } catch {
    return res.status(500).json({ error: 'Server error' });
  }
};

export const createReward = async (req: AuthRequest, res: Response) => {
  try {
    const parsed = loyaltyRewardBodySchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: parsed.error.issues[0]?.message || 'Invalid reward payload',
        details: parsed.error.issues,
      });
    }
    const restaurantId = req.user!.restaurantId as string;
    const d = parsed.data;
    let freeItemName = d.template.freeItem?.name;
    if (d.template.kind === 'FREE_ITEM' && d.template.freeItem?.menuItemId && !freeItemName) {
      const mi = await MenuItem.findOne({ _id: d.template.freeItem.menuItemId, restaurantId })
        .select('name')
        .lean();
      freeItemName = mi?.name;
    }

    const reward = await LoyaltyReward.create({
      ...d,
      restaurantId,
      stockRemaining:
        d.stockTotal !== null && d.stockTotal !== undefined
          ? (d.stockRemaining ?? d.stockTotal)
          : null,
      template: {
        ...d.template,
        ...(d.template.freeItem
          ? { freeItem: { ...d.template.freeItem, name: freeItemName } }
          : {}),
      },
    });
    const obj = reward.toObject();
    return res.status(201).json({ reward: { ...obj, summary: buildRewardSummaryText(obj) } });
  } catch {
    return res.status(500).json({ error: 'Server error' });
  }
};

export const updateReward = async (req: AuthRequest, res: Response) => {
  try {
    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ error: 'Invalid reward id' });
    }
    const parsed = loyaltyRewardBodySchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: parsed.error.issues[0]?.message || 'Invalid reward payload',
        details: parsed.error.issues,
      });
    }
    const restaurantId = req.user!.restaurantId as string;
    const d = parsed.data;
    let freeItemName = d.template.freeItem?.name;
    if (d.template.kind === 'FREE_ITEM' && d.template.freeItem?.menuItemId && !freeItemName) {
      const mi = await MenuItem.findOne({ _id: d.template.freeItem.menuItemId, restaurantId })
        .select('name')
        .lean();
      freeItemName = mi?.name;
    }

    const updated = await LoyaltyReward.findOneAndUpdate(
      { _id: id, restaurantId },
      {
        $set: {
          ...d,
          template: {
            ...d.template,
            ...(d.template.freeItem
              ? { freeItem: { ...d.template.freeItem, name: freeItemName } }
              : {}),
          },
        },
      },
      { new: true }
    ).lean();
    if (!updated) return res.status(404).json({ error: 'Reward not found' });
    return res.json({ reward: { ...updated, summary: buildRewardSummaryText(updated as any) } });
  } catch {
    return res.status(500).json({ error: 'Server error' });
  }
};

export const deleteReward = async (req: AuthRequest, res: Response) => {
  try {
    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ error: 'Invalid reward id' });
    }
    const restaurantId = req.user!.restaurantId as string;
    const hasVouchers = await RewardVoucher.exists({ restaurantId, rewardId: id });
    if (hasVouchers) {
      const soft = await LoyaltyReward.findOneAndUpdate(
        { _id: id, restaurantId },
        { $set: { isActive: false } },
        { new: true }
      ).lean();
      if (!soft) return res.status(404).json({ error: 'Reward not found' });
      return res.json({ deleted: false, deactivated: true, reward: soft });
    }
    const removed = await LoyaltyReward.findOneAndDelete({ _id: id, restaurantId });
    if (!removed) return res.status(404).json({ error: 'Reward not found' });
    return res.json({ deleted: true });
  } catch {
    return res.status(500).json({ error: 'Server error' });
  }
};

// ─── Admin: Stamp Programs ───────────────────────────────────────────────────

export const listStampPrograms = async (req: AuthRequest, res: Response) => {
  try {
    const restaurantId = req.user!.restaurantId as string;
    const programs = await StampProgram.find({ restaurantId }).sort({ createdAt: -1 }).lean();
    return res.json({
      programs: programs.map((p: any) => ({
        ...p,
        summary: buildStampSummaryText(p),
      })),
    });
  } catch {
    return res.status(500).json({ error: 'Server error' });
  }
};

export const createStampProgram = async (req: AuthRequest, res: Response) => {
  try {
    const parsed = stampProgramBodySchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: parsed.error.issues[0]?.message || 'Invalid stamp program payload',
        details: parsed.error.issues,
      });
    }
    const restaurantId = req.user!.restaurantId as string;
    const d = parsed.data;
    const defaultOrderMax = d.earnMode === 'PER_ITEM' ? 5 : 1;
    const defaultDayMax = d.earnMode === 'PER_ITEM' ? null : 1;

    const prog = await StampProgram.create({
      ...d,
      restaurantId,
      maxStampsPerOrder: d.maxStampsPerOrder ?? defaultOrderMax,
      maxStampsPerDay: d.maxStampsPerDay !== undefined ? d.maxStampsPerDay : defaultDayMax,
    });
    const obj = prog.toObject();
    return res.status(201).json({ program: { ...obj, summary: buildStampSummaryText(obj) } });
  } catch {
    return res.status(500).json({ error: 'Server error' });
  }
};

export const updateStampProgram = async (req: AuthRequest, res: Response) => {
  try {
    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ error: 'Invalid program id' });
    }
    const parsed = stampProgramBodySchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: parsed.error.issues[0]?.message || 'Invalid stamp program payload',
        details: parsed.error.issues,
      });
    }
    const restaurantId = req.user!.restaurantId as string;
    const updated = await StampProgram.findOneAndUpdate(
      { _id: id, restaurantId },
      { $set: parsed.data },
      { new: true }
    ).lean();
    if (!updated) return res.status(404).json({ error: 'Stamp program not found' });
    return res.json({ program: { ...updated, summary: buildStampSummaryText(updated as any) } });
  } catch {
    return res.status(500).json({ error: 'Server error' });
  }
};

export const deleteStampProgram = async (req: AuthRequest, res: Response) => {
  try {
    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ error: 'Invalid program id' });
    }
    const restaurantId = req.user!.restaurantId as string;
    const hasCards = await StampCard.exists({ restaurantId, programId: id });
    if (hasCards) {
      const soft = await StampProgram.findOneAndUpdate(
        { _id: id, restaurantId },
        { $set: { isActive: false } },
        { new: true }
      ).lean();
      if (!soft) return res.status(404).json({ error: 'Stamp program not found' });
      return res.json({ deleted: false, deactivated: true, program: soft });
    }
    const removed = await StampProgram.findOneAndDelete({ _id: id, restaurantId });
    if (!removed) return res.status(404).json({ error: 'Stamp program not found' });
    return res.json({ deleted: true });
  } catch {
    return res.status(500).json({ error: 'Server error' });
  }
};

// ─── Admin: Milestones ───────────────────────────────────────────────────────

export const listMilestones = async (req: AuthRequest, res: Response) => {
  try {
    const restaurantId = req.user!.restaurantId as string;
    const milestones = await LoyaltyMilestone.find({ restaurantId }).sort({ createdAt: -1 }).lean();
    return res.json({
      milestones: milestones.map((m: any) => ({
        ...m,
        summary: buildMilestoneSummaryText(m),
      })),
    });
  } catch {
    return res.status(500).json({ error: 'Server error' });
  }
};

export const createMilestone = async (req: AuthRequest, res: Response) => {
  try {
    const parsed = milestoneBodySchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: parsed.error.issues[0]?.message || 'Invalid milestone payload',
        details: parsed.error.issues,
      });
    }
    const restaurantId = req.user!.restaurantId as string;
    const ms = await LoyaltyMilestone.create({ ...parsed.data, restaurantId });
    const obj = ms.toObject();
    return res.status(201).json({ milestone: { ...obj, summary: buildMilestoneSummaryText(obj as any) } });
  } catch {
    return res.status(500).json({ error: 'Server error' });
  }
};

export const updateMilestone = async (req: AuthRequest, res: Response) => {
  try {
    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ error: 'Invalid milestone id' });
    }
    const parsed = milestoneBodySchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: parsed.error.issues[0]?.message || 'Invalid milestone payload',
        details: parsed.error.issues,
      });
    }
    const restaurantId = req.user!.restaurantId as string;
    const updated = await LoyaltyMilestone.findOneAndUpdate(
      { _id: id, restaurantId },
      { $set: parsed.data },
      { new: true }
    ).lean();
    if (!updated) return res.status(404).json({ error: 'Milestone not found' });
    return res.json({ milestone: { ...updated, summary: buildMilestoneSummaryText(updated as any) } });
  } catch {
    return res.status(500).json({ error: 'Server error' });
  }
};

export const deleteMilestone = async (req: AuthRequest, res: Response) => {
  try {
    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ error: 'Invalid milestone id' });
    }
    const restaurantId = req.user!.restaurantId as string;
    const hasGrants = await MilestoneGrant.exists({ restaurantId, milestoneId: id });
    if (hasGrants) {
      const soft = await LoyaltyMilestone.findOneAndUpdate(
        { _id: id, restaurantId },
        { $set: { isActive: false } },
        { new: true }
      ).lean();
      if (!soft) return res.status(404).json({ error: 'Milestone not found' });
      return res.json({ deleted: false, deactivated: true, milestone: soft });
    }
    const removed = await LoyaltyMilestone.findOneAndDelete({ _id: id, restaurantId });
    if (!removed) return res.status(404).json({ error: 'Milestone not found' });
    return res.json({ deleted: true });
  } catch {
    return res.status(500).json({ error: 'Server error' });
  }
};

export const triggerMilestoneBackfill = async (req: AuthRequest, res: Response) => {
  try {
    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ error: 'Invalid milestone id' });
    }
    const dryRun = req.body?.dryRun !== false;
    const result = await backfillMilestone({
      restaurantId: req.user!.restaurantId as string,
      milestoneId: id,
      dryRun,
    });
    return res.json(result);
  } catch (err: any) {
    if (err?.statusCode) return res.status(err.statusCode).json({ error: err.message });
    return res.status(500).json({ error: 'Server error' });
  }
};

// ─── Admin: Vouchers & Overview ──────────────────────────────────────────────

export const listAdminVouchers = async (req: AuthRequest, res: Response) => {
  try {
    const scope = await resolveScopedBranchFilter(req);
    const refs = await resolveBranchActivityRefs(scope);
    const restaurantId = scope.restaurantId;
    const statusParam = typeof req.query.status === 'string' ? req.query.status.toUpperCase() : '';
    const search = typeof req.query.customer === 'string' ? req.query.customer.trim() : '';
    const cursor = typeof req.query.cursor === 'string' ? req.query.cursor : undefined;
    const limit = 30;

    const filter: Record<string, any> = { restaurantId };
    if (['ISSUED', 'RESERVED', 'USED', 'EXPIRED', 'VOID'].includes(statusParam)) {
      filter.status = statusParam;
    }
    if (cursor && mongoose.Types.ObjectId.isValid(cursor)) {
      filter._id = { $lt: new mongoose.Types.ObjectId(cursor) };
    }
    const andFilters: Record<string, any>[] = [];
    if (refs) {
      andFilters.push({
        $or: [
          { usedOrderId: { $in: refs.orderIds } },
          { reservedOrderId: { $in: refs.orderIds } },
          { usedOrderId: null, reservedOrderId: null, customerId: { $in: refs.customerIds } },
        ],
      });
    }
    if (search) {
      const rx = new RegExp(escapeRegex(search), 'i');
      const custMatches = await Customer.find({
        restaurantId,
        ...(refs ? { _id: { $in: refs.customerIds } } : {}),
        $or: [{ name: rx }, { phoneLast4: escapeRegex(search) }],
      })
        .select('_id')
        .limit(50)
        .lean();
      const custIds = custMatches.map((c: any) => c._id);
      andFilters.push({
        $or: [{ code: rx }, ...(custIds.length > 0 ? [{ customerId: { $in: custIds } }] : [])],
      });
    }
    if (andFilters.length > 0) {
      filter.$and = andFilters;
    }

    const docs = decryptPopulatedCustomerList(
      await RewardVoucher.find(filter)
        .sort({ _id: -1 })
        .limit(limit + 1)
        .populate('customerId', withEncryptedPhoneSelect('name phone'))
        .lean()
    );
    const hasMore = docs.length > limit;
    const items = hasMore ? docs.slice(0, limit) : docs;
    return res.json({
      vouchers: items,
      nextCursor: hasMore && items.length > 0 ? items[items.length - 1]._id.toString() : null,
      hasMore,
    });
  } catch (err: any) {
    if (err instanceof AppError) return res.status(err.statusCode).json({ error: err.message });
    return res.status(500).json({ error: 'Server error' });
  }
};

export const adminVoidVoucher = async (req: AuthRequest, res: Response) => {
  try {
    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ error: 'Invalid voucher id' });
    }
    const parsed = voucherVoidBodySchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: parsed.error.issues[0]?.message || 'Invalid void payload',
        details: parsed.error.issues,
      });
    }
    const result = await voidVoucher({
      restaurantId: req.user!.restaurantId as string,
      voucherId: id,
      reason: parsed.data.reason,
      refundPoints: parsed.data.refundPoints,
      actorUserId: req.user!.userId as string,
    });
    return res.json(result);
  } catch (err: any) {
    if (err instanceof AppError) {
      return res.status(err.statusCode).json({ error: err.message, code: (err as any).errorCode || (err as any).code });
    }
    return res.status(500).json({ error: 'Server error' });
  }
};

export const adminIssueManualVoucher = async (req: AuthRequest, res: Response) => {
  try {
    const { customerId } = req.params;
    if (!mongoose.Types.ObjectId.isValid(customerId)) {
      return res.status(400).json({ error: 'Invalid customer id' });
    }
    const parsed = manualVoucherIssueBodySchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: parsed.error.issues[0]?.message || 'Invalid issue payload',
        details: parsed.error.issues,
      });
    }
    const restaurantId = req.user!.restaurantId as string;
    const customer = await Customer.findOne({ _id: customerId, restaurantId }).select('_id').lean();
    if (!customer) return res.status(404).json({ error: 'Customer not found' });

    const d = parsed.data;
    let rewardTemplate = d.rewardTemplate as any;
    let validityDays = d.voucherValidityDays || 30;
    let rewardId: string | undefined;

    if (d.rewardId) {
      const rw = await LoyaltyReward.findOne({ _id: d.rewardId, restaurantId }).lean();
      if (!rw) return res.status(404).json({ error: 'Reward not found' });
      rewardTemplate = { ...rw.template, name: rw.name, termsText: rw.termsText };
      validityDays = rw.voucherValidityDays || validityDays;
      rewardId = rw._id.toString();
    }

    const issued = await issueDirectVoucher({
      restaurantId,
      customerId,
      source: 'MANUAL',
      rewardTemplate,
      rewardId,
      voucherValidityDays: validityDays,
      issuedBy: req.user!.userId as string,
      idempotencyKey: `manual-issue:${d.idempotencyKey}`,
    });

    return res.status(issued.alreadyIssued ? 200 : 201).json({
      voucher: issued.voucher,
      alreadyIssued: Boolean(issued.alreadyIssued),
    });
  } catch (err: any) {
    if (err instanceof AppError) {
      return res.status(err.statusCode).json({ error: err.message, code: (err as any).errorCode || (err as any).code });
    }
    return res.status(500).json({ error: 'Server error' });
  }
};

export const getRewardsOverview = async (req: AuthRequest, res: Response) => {
  try {
    const scope = await resolveScopedBranchFilter(req);
    const refs = await resolveBranchActivityRefs(scope);
    const restaurantId = scope.restaurantId;
    const restObjectId = scope.rid;
    const rangeStr = String(req.query.range || '30d');
    const match = /^(\d+)d$/i.exec(rangeStr);
    const rangeDays = match ? Math.min(365, Math.max(1, Number(match[1]))) : 30;
    const since = new Date(Date.now() - rangeDays * 24 * 60 * 60 * 1000);

    const voucherBranchOr = refs
      ? {
          $or: [
            { usedOrderId: { $in: refs.orderIds } },
            { reservedOrderId: { $in: refs.orderIds } },
            { usedOrderId: null, reservedOrderId: null, customerId: { $in: refs.customerIds } },
          ],
        }
      : {};
    const custBranchMatch = refs ? { customerId: { $in: refs.customerIds } } : {};

    const [
      voucherStatusAgg,
      unusedIssuedVouchers,
      rewardClaimAgg,
      stampStarted,
      stampCompleted,
      milestoneGrantsAgg,
      topRewardsAgg,
    ] = await Promise.all([
      RewardVoucher.aggregate([
        { $match: { restaurantId: restObjectId, issuedAt: { $gte: since }, ...voucherBranchOr } },
        { $group: { _id: '$status', count: { $sum: 1 } } },
      ]),
      RewardVoucher.find({
        restaurantId: restObjectId,
        status: { $in: ['ISSUED', 'RESERVED'] },
        expiresAt: { $gt: new Date() },
        ...(refs ? { customerId: { $in: refs.customerIds } } : {}),
      })
        .select('templateSnapshot')
        .lean(),
      LoyaltyTransaction.aggregate([
        {
          $match: {
            restaurantId: restObjectId,
            type: 'REWARD_CLAIM',
            createdAt: { $gte: since },
            ...custBranchMatch,
          },
        },
        {
          $group: {
            _id: null,
            claims: { $sum: 1 },
            pointsSpent: { $sum: { $abs: '$points' } },
          },
        },
      ]),
      StampCard.countDocuments({ restaurantId: restObjectId, startedAt: { $gte: since }, ...custBranchMatch }),
      StampCard.countDocuments({
        restaurantId: restObjectId,
        status: 'COMPLETED',
        completedAt: { $gte: since },
        ...custBranchMatch,
      }),
      MilestoneGrant.aggregate([
        { $match: { restaurantId: restObjectId, at: { $gte: since }, ...custBranchMatch } },
        {
          $lookup: {
            from: 'loyaltymilestones',
            localField: 'milestoneId',
            foreignField: '_id',
            as: 'ms',
          },
        },
        { $unwind: { path: '$ms', preserveNullAndEmptyArrays: true } },
        {
          $group: {
            _id: { $ifNull: ['$ms.trigger.type', 'OTHER'] },
            count: { $sum: 1 },
          },
        },
      ]),
      RewardVoucher.aggregate([
        {
          $match: {
            restaurantId: restObjectId,
            source: 'POINTS',
            rewardId: { $ne: null },
            issuedAt: { $gte: since },
            ...voucherBranchOr,
          },
        },
        {
          $group: {
            _id: '$rewardId',
            name: { $first: '$templateSnapshot.name' },
            claims: { $sum: 1 },
            pointsSpent: { $sum: '$costPoints' },
          },
        },
        { $sort: { claims: -1 } },
        { $limit: 5 },
      ]),
    ]);

    // Estimate unused voucher liability from template values & free-item catalog prices
    const freeItemIds = unusedIssuedVouchers
      .map((v: any) => v.templateSnapshot?.freeItem?.menuItemId)
      .filter((id: any) => id && mongoose.Types.ObjectId.isValid(id));
    const freeMenuItems =
      freeItemIds.length > 0
        ? await MenuItem.find({ _id: { $in: freeItemIds }, restaurantId }).select('variants').lean()
        : [];
    const priceByItem = new Map<string, number>(
      freeMenuItems.map((m: any) => [
        m._id.toString(),
        m.variants?.[0]?.specialPriceINR ?? m.variants?.[0]?.priceINR ?? 0,
      ])
    );

    let estimatedUnusedLiabilityINR = 0;
    for (const v of unusedIssuedVouchers) {
      const tpl = (v as any).templateSnapshot;
      if (!tpl) continue;
      if (tpl.kind === 'FLAT') {
        estimatedUnusedLiabilityINR += Number(tpl.value || 0);
      } else if (tpl.kind === 'FREE_ITEM' && tpl.freeItem?.menuItemId) {
        const unit = priceByItem.get(String(tpl.freeItem.menuItemId)) || 0;
        estimatedUnusedLiabilityINR += unit * Math.max(1, Number(tpl.freeItem.quantity || 1));
      } else if (tpl.kind === 'PERCENT') {
        estimatedUnusedLiabilityINR += Number(tpl.maxDiscountINR || 0);
      }
    }

    const voucherCounts: Record<string, number> = {
      ISSUED: 0,
      RESERVED: 0,
      USED: 0,
      EXPIRED: 0,
      VOID: 0,
    };
    let vouchersIssuedTotal = 0;
    for (const row of voucherStatusAgg) {
      voucherCounts[row._id] = row.count;
      vouchersIssuedTotal += row.count;
    }

    return res.json({
      rangeDays,
      claimsCount: rewardClaimAgg[0]?.claims || 0,
      pointsSpentOnRewards: rewardClaimAgg[0]?.pointsSpent || 0,
      vouchersIssued: vouchersIssuedTotal,
      vouchersByStatus: voucherCounts,
      estimatedUnusedLiabilityINR: +estimatedUnusedLiabilityINR.toFixed(2),
      activeUnusedVoucherCount: unusedIssuedVouchers.length,
      stampCardsStarted: stampStarted,
      stampCardsCompleted: stampCompleted,
      stampCompletionRate:
        stampStarted > 0 ? +((stampCompleted / stampStarted) * 100).toFixed(2) : 0,
      milestoneGrantsByType: milestoneGrantsAgg.map((m) => ({ type: m._id, count: m.count })),
      topRewards: topRewardsAgg.map((r) => ({
        rewardId: r._id?.toString(),
        name: r.name || 'Reward',
        claims: r.claims,
        pointsSpent: r.pointsSpent,
      })),
    });
  } catch (err: any) {
    if (err instanceof AppError) return res.status(err.statusCode).json({ error: err.message });
    return res.status(500).json({ error: 'Server error' });
  }
};

// ─── POS: Claim Reward & Validate Voucher ────────────────────────────────────

export const posClaimReward = async (req: AuthRequest, res: Response) => {
  try {
    // RewardVoucher enforces unique sparse idempotencyKey claim:<idempotencyKey> in MongoDB
    if (
      !ensureIdempotencyOr503(res, 'reward_claim', {
        failClosed: true,
        dbIdempotencyFallback: true,
        dbIdempotencyNote: 'RewardVoucher unique idempotencyKey claim:<key> prevents duplicate claims',
      })
    ) {
      return;
    }
    const { rewardId } = req.params;
    if (!mongoose.Types.ObjectId.isValid(rewardId)) {
      return res.status(400).json({ error: 'Invalid reward id' });
    }
    const parsed = posRewardClaimBodySchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: parsed.error.issues[0]?.message || 'Invalid claim payload',
        details: parsed.error.issues,
      });
    }
    const restaurantId = req.user!.restaurantId as string;
    const customer = await Customer.findByPhone(restaurantId, parsed.data.customerPhone);
    if (!customer) {
      return res.status(404).json({ error: 'Customer not found' });
    }

    const result = await runInTransaction((session) =>
      claimReward({
        restaurantId,
        customerId: customer._id.toString(),
        rewardId,
        actorUserId: req.user!.userId as string,
        idempotencyKey: parsed.data.idempotencyKey,
        session,
      })
    );
    return res.status(result.alreadyClaimed ? 200 : 201).json(result);
  } catch (err: any) {
    if (err instanceof AppError) {
      return res.status(err.statusCode).json({ error: err.message, code: (err as any).errorCode || (err as any).code });
    }
    return res.status(500).json({ error: 'Server error' });
  }
};

export const validatePosVoucher = async (req: AuthRequest, res: Response) => {
  try {
    const restaurantId = req.user!.restaurantId as string;
    const { code, orderId, lines, subtotalINR, customerPhone, orderType, redeemPoints, manualDiscountINR } = req.body;
    const cleanCode = typeof code === 'string' ? code.trim().toUpperCase() : '';
    if (!cleanCode) {
      return res.status(400).json({ error: 'Voucher code is required' });
    }

    let evalLines = Array.isArray(lines) ? lines : [];
    let resolvedSubtotal = Number(subtotalINR || 0);
    let resolvedOrderType: 'DINE_IN' | 'TAKEAWAY' | 'DELIVERY' = orderType || 'DINE_IN';
    let resolvedChannel: 'POS' | 'ONLINE' | 'QR' = 'POS';
    let phone = customerPhone;

    if (orderId && mongoose.Types.ObjectId.isValid(orderId)) {
      const order = await Order.findOne({ _id: orderId, restaurantId }).lean();
      if (!order) return res.status(404).json({ error: 'Order not found' });
      const menuIds = (order.items || []).map((i: any) => i.menuItemId).filter(Boolean);
      const menuDocs = menuIds.length > 0 ? await MenuItem.find({ _id: { $in: menuIds } }).select('categoryId').lean() : [];
      const catMap = new Map(menuDocs.map((m: any) => [m._id.toString(), m.categoryId?.toString()]));
      evalLines = (order.items || []).map((i: any) => ({
        menuItemId: i.menuItemId?.toString(),
        categoryId: i.menuItemId ? catMap.get(i.menuItemId.toString()) : undefined,
        name: i.name,
        quantity: i.quantity,
        lineTotalINR: +(i.priceAtOrderTime * i.quantity).toFixed(2),
      }));
      resolvedSubtotal = +evalLines.reduce((s: number, l: any) => s + l.lineTotalINR, 0).toFixed(2);
      resolvedOrderType = order.tableNumber === 'TAKEAWAY' ? 'TAKEAWAY' : 'DINE_IN';
      resolvedChannel = order.isOnlineOrder ? 'ONLINE' : 'POS';
      phone = phone || order.customerPhone;
    }

    const now = new Date();
    const resolved = await resolveAndEvaluateVoucher({
      restaurantId,
      code: cleanCode,
      orderContext: {
        channel: resolvedChannel,
        orderType: resolvedOrderType,
        subtotalINR: resolvedSubtotal,
        lines: evalLines,
        currentOrderId: orderId,
      },
      customerPhone: phone,
      now,
    });

    const settings = await getOrInitSettings(restaurantId);
    const customer = phone ? await Customer.findByPhone(restaurantId, phone) : null;
    const avail = customer ? Math.max(0, (customer.loyaltyPoints || 0) - (customer.heldPoints || 0)) : 0;

    const pipeline = computeDiscountPipeline({
      subtotalINR: resolvedSubtotal,
      voucher: resolved.voucher
        ? {
            voucherId: resolved.voucher._id.toString(),
            code: resolved.resolvedCode,
            name: resolved.voucher.templateSnapshot?.name,
            templateKind: resolved.voucher.templateSnapshot?.kind,
            evaluation: resolved.evaluation,
          }
        : null,
      loyaltySettings: settings,
      customerAvailableBalance: avail,
      customerExists: Boolean(customer),
      requestedRedeemPoints: Number(redeemPoints || 0),
      manualDiscountINR: Number(manualDiscountINR || 0),
    });

    return res.json({
      code: resolved.resolvedCode,
      voucher: resolved.voucher
        ? {
            _id: resolved.voucher._id,
            code: resolved.resolvedCode,
            name: resolved.voucher.templateSnapshot?.name,
            templateSnapshot: resolved.voucher.templateSnapshot,
            expiresAt: resolved.voucher.expiresAt,
          }
        : null,
      evaluation: resolved.evaluation,
      pipeline,
    });
  } catch {
    return res.status(500).json({ error: 'Server error' });
  }
};

// ─── Customer JWT Endpoints (identity strictly from req.customerAuth) ─────────

export const listCustomerRewards = async (req: CustomerAuthRequest, res: Response) => {
  try {
    const { customerId, restaurantId } = req.customerAuth!;
    const now = new Date();

    const [settings, customer, rewards] = await Promise.all([
      getOrInitSettings(restaurantId),
      Customer.findOne({ _id: customerId, restaurantId })
        .select('loyaltyPoints heldPoints tier')
        .lean(),
      LoyaltyReward.find({ restaurantId, isActive: true }).sort({ sortOrder: 1, costPoints: 1 }).lean(),
    ]);

    if (!customer) return res.status(404).json({ error: 'Customer not found' });
    const rewardsEnabled = settings.rewardsEnabled !== false && settings.isEnabled !== false;

    const items = await Promise.all(
      rewards.map(async (rw: any) => {
        if (!rewardsEnabled) {
          return {
            ...rw,
            summary: buildRewardSummaryText(rw),
            canClaim: false,
            lockedReason: 'NOT_STARTED',
            lockedMessage: 'Rewards catalogue is currently disabled',
          };
        }
        const elig = await checkRewardClaimEligibility({
          restaurantId,
          customer,
          reward: rw,
          maxActiveVouchersPerCustomer: settings.maxActiveVouchersPerCustomer || 10,
          now,
        });
        return {
          ...rw,
          summary: buildRewardSummaryText(rw),
          canClaim: elig.canClaim,
          lockedReason: elig.lockedReason || null,
          lockedMessage: elig.message || null,
        };
      })
    );

    return res.json({
      rewardsEnabled,
      availablePoints: Math.max(0, (customer.loyaltyPoints || 0) - (customer.heldPoints || 0)),
      rewards: items,
    });
  } catch {
    return res.status(500).json({ error: 'Server error' });
  }
};

export const claimCustomerReward = async (req: CustomerAuthRequest, res: Response) => {
  try {
    // RewardVoucher enforces unique sparse idempotencyKey claim:<idempotencyKey> in MongoDB
    if (
      !ensureIdempotencyOr503(res, 'reward_claim', {
        failClosed: true,
        dbIdempotencyFallback: true,
        dbIdempotencyNote: 'RewardVoucher unique idempotencyKey claim:<key> prevents duplicate claims',
      })
    ) {
      return;
    }
    const { customerId, restaurantId } = req.customerAuth!;
    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ error: 'Invalid reward id' });
    }
    const parsed = rewardClaimBodySchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: parsed.error.issues[0]?.message || 'Invalid claim payload',
        details: parsed.error.issues,
      });
    }

    const result = await runInTransaction((session) =>
      claimReward({
        restaurantId,
        customerId,
        rewardId: id,
        idempotencyKey: parsed.data.idempotencyKey,
        session,
      })
    );

    return res.status(result.alreadyClaimed ? 200 : 201).json(result);
  } catch (err: any) {
    if (err instanceof AppError) {
      return res.status(err.statusCode).json({ error: err.message, code: (err as any).errorCode || (err as any).code });
    }
    return res.status(500).json({ error: 'Server error' });
  }
};

export const listCustomerVouchers = async (req: CustomerAuthRequest, res: Response) => {
  try {
    const { customerId, restaurantId } = req.customerAuth!;
    const statusParam = typeof req.query.status === 'string' ? req.query.status.toUpperCase() : '';
    const filter: Record<string, any> = { restaurantId, customerId };
    if (['ISSUED', 'RESERVED', 'USED', 'EXPIRED', 'VOID'].includes(statusParam)) {
      filter.status = statusParam;
    }

    const vouchers = await RewardVoucher.find(filter).sort({ expiresAt: 1, issuedAt: -1 }).lean();
    return res.json({ vouchers });
  } catch {
    return res.status(500).json({ error: 'Server error' });
  }
};

export const listCustomerStamps = async (req: CustomerAuthRequest, res: Response) => {
  try {
    const { customerId, restaurantId } = req.customerAuth!;
    const now = new Date();
    const [settings, programs, cards] = await Promise.all([
      getOrInitSettings(restaurantId),
      StampProgram.find({ restaurantId, isActive: true }).sort({ createdAt: -1 }).lean(),
      StampCard.find({ restaurantId, customerId })
        .sort({ updatedAt: -1 })
        .populate('voucherId', 'code status expiresAt')
        .lean(),
    ]);

    const activeCardsByProgram = new Map<string, any>();
    for (const c of cards as any[]) {
      if (c.status === 'ACTIVE' && (!c.expiresAt || new Date(c.expiresAt) > now)) {
        activeCardsByProgram.set(c.programId.toString(), c);
      }
    }

    return res.json({
      stampsEnabled: settings.stampsEnabled !== false && settings.isEnabled !== false,
      programs: programs.map((p: any) => ({
        ...p,
        summary: buildStampSummaryText(p),
        activeCard: activeCardsByProgram.get(p._id.toString()) || null,
      })),
      completedCards: (cards as any[]).filter((c) => c.status === 'COMPLETED'),
      expiredCards: (cards as any[]).filter((c) => c.status === 'EXPIRED'),
    });
  } catch {
    return res.status(500).json({ error: 'Server error' });
  }
};
