import mongoose from 'mongoose';
import { Response } from 'express';
import { Permission } from '@restaurant/types';
import { AuthRequest } from '../middleware/auth.middleware';
import { ensureIdempotencyOr503 } from '../utils/idempotency';
import { DEFAULT_PROGRAM_NAME, LoyaltySettings, normalizeProgramName } from '../models/LoyaltySettings';
import { LoyaltyTransaction } from '../models/LoyaltyTransaction';
import { Customer, decryptPopulatedCustomerList, withEncryptedPhoneSelect } from '../models/Customer';
import { Order } from '../models/Order';
import {
    redeemPoints,
    getOrInitSettings,
    reverseLoyaltyForOrder,
} from '../services/loyaltyService';
import { releaseOrReverseCoupon } from '../services/couponEngine';
import { LoyaltyRule } from '../models/LoyaltyRule';
import {
    adjust as adjustPointsEngine,
    applyRollingModeSwitchCushion,
    evaluate,
    getExpiringPointsReport,
    invalidateRulesCache,
} from '../services/loyaltyEngine';
import {
    consumePosPointsRedeemOtpToken,
    isPointsRedeemOtpRequired,
    requestPosPointsRedeemOtp,
    verifyPosPointsRedeemOtp,
} from '../services/walletService';
import { diagnoseInvariants } from '../services/loyaltyEngine/invariants';
import { LoyaltyLot } from '../models/LoyaltyLot';
import { LoyaltyIncident } from '../models/LoyaltyIncident';
import { Invoice } from '../models/Invoice';
import { RewardVoucher } from '../models/RewardVoucher';
import { StampCard } from '../models/StampCard';
import { MilestoneGrant } from '../models/MilestoneGrant';
import { AppError } from '../utils/AppError';
import { resolveBranchActivityRefs, resolveScopedBranchFilter } from '../utils/branchScope';
import {
    loyaltyAdjustBodySchema,
    loyaltyIncidentResolveSchema,
    loyaltyRuleBodySchema,
    loyaltySettingsBodySchema,
    loyaltySimulateBodySchema,
} from '../validations/schemas';

const LOYALTY_SETTINGS_WHITELIST = [
    'isEnabled',
    'programName',
    'pointsPerRupee',
    'earnOn',
    'earnExcludesTax',
    'earnExcludesRedeemedAmount',
    'excludedCategoryIds',
    'maxMultiplier',
    'tierDiscountStacksWithPoints',
    'pointsPerRupeeRedemption',
    'minimumRedemptionPoints',
    'maxRedemptionPercent',
    'expiryMonths',
    'firstVisitBonusPoints',
    'referralBonusPoints',
    'refereeBonusPoints',
    'birthdayMultiplier',
    'festivalOffers',
    'tiers',
    'tierMode',
    'tierWindowMonths',
    'tierGraceDays',
    'tierQualifiesOn',
    'maxManualAdjustmentPoints',
    'reuseCodeAfterCancel',
    'couponsEnabled',
    'rewardsEnabled',
    'stampsEnabled',
    'milestonesEnabled',
    'insightsEnabled',
    'refundPointsOnVoucherExpiry',
    'voucherExtensionDaysOnOrderCancel',
    'maxActiveVouchersPerCustomer',
    'maxManualVouchersPerDay',
    'smsLanguage',
    'msg91AuthKey',
    'msg91SenderId',
    'msg91TemplateOtp',
    'msg91TemplateCampaign',
    'msg91TemplatePoints',
    'offerBudgetPerCustomerQuarterINR',
    'maxOffersPerCustomerPerMonth',
    'maxPointsRedeemedPerCustomerPerDay',
    'redemptionOtpThresholdPoints',
    'anomalySettings',
    'aiInsightsEnabled',
    'aiDailyLimit',
] as const;

function maskSecret(val?: string): string {
    if (!val) return '';
    if (val.length <= 4) return '****';
    return `${'*'.repeat(Math.min(8, val.length - 4))}${val.slice(-4)}`;
}

// ─── Get settings ─────────────────────────────────────────────────────────────

export const getLoyaltySettings = async (req: AuthRequest, res: Response) => {
    try {
        const settings = await getOrInitSettings(req.user!.restaurantId as string);
        const canManage =
            req.user?.role === 'OWNER' ||
            Boolean(req.user?.permissions?.includes(Permission.SETTINGS_MANAGE));

        const settingsObj = settings.toObject ? settings.toObject() : { ...settings };
        if (!canManage) {
            settingsObj.msg91AuthKey = maskSecret(settingsObj.msg91AuthKey);
        }
        settingsObj.maxVouchersPerOrder = 1;
        settingsObj.programName = normalizeProgramName(settingsObj.programName);

        return res.json({ settings: settingsObj });
    } catch (err) {
        return res.status(500).json({ error: 'Server error' });
    }
};

// ─── Update settings ──────────────────────────────────────────────────────────

export const updateLoyaltySettings = async (req: AuthRequest, res: Response) => {
    try {
        const parsed = loyaltySettingsBodySchema.safeParse(req.body);
        if (!parsed.success) {
            const firstIssue = parsed.error.issues[0];
            return res.status(400).json({
                error: firstIssue?.message || 'Invalid loyalty settings payload',
                details: parsed.error.issues,
            });
        }

        const restaurantId = req.user!.restaurantId as string;
        const prevSettings = await getOrInitSettings(restaurantId);
        const validated = parsed.data as Record<string, unknown>;
        const updateData: Record<string, unknown> = {};

        for (const field of LOYALTY_SETTINGS_WHITELIST) {
            if (validated[field] !== undefined) {
                if (
                    field === 'msg91AuthKey' &&
                    typeof validated[field] === 'string' &&
                    (validated[field] as string).startsWith('****')
                ) {
                    continue;
                }
                updateData[field] = validated[field];
            }
        }
        if ('programName' in updateData) {
            updateData.programName = normalizeProgramName(updateData.programName || DEFAULT_PROGRAM_NAME);
        }

        if (updateData.aiInsightsEnabled === true && !prevSettings.aiConsentAcknowledged?.acknowledged) {
            return res.status(400).json({
                error: 'AI consent disclosure must be acknowledged before enabling AI insights',
                code: 'AI_CONSENT_REQUIRED',
            });
        }

        const settings = await LoyaltySettings.findOneAndUpdate(
            { restaurantId },
            { $set: updateData },
            { new: true, upsert: true }
        );

        if (prevSettings.tierMode !== 'ROLLING' && settings?.tierMode === 'ROLLING') {
            applyRollingModeSwitchCushion(
                restaurantId,
                settings.tierWindowMonths || 12,
                settings.tierGraceDays ?? 30
            ).catch((e) => console.error('[Loyalty] Mode switch cushion error:', e));
        }

        return res.json({ settings });
    } catch (err) {
        return res.status(500).json({ error: 'Server error' });
    }
};

// ─── Get points transactions for a customer ────────────────────────────────────

export const getCustomerTransactions = async (req: AuthRequest, res: Response) => {
    try {
        const { customerId } = req.params;
        const restaurantId = req.user!.restaurantId;

        const customer = await Customer.findOne({ _id: customerId, restaurantId });
        if (!customer) return res.status(404).json({ error: 'Customer not found' });

        const [transactions, lots, vouchers, stampCards, milestoneGrants] = await Promise.all([
            LoyaltyTransaction.find({ customerId, restaurantId })
                .sort({ createdAt: -1 })
                .limit(100)
                .populate('orderId', 'tableNumber createdAt'),
            LoyaltyLot.find({ customerId, restaurantId, status: 'ACTIVE', pointsRemaining: { $gt: 0 } })
                .sort({ expiresAt: 1, earnedAt: 1 })
                .lean(),
            RewardVoucher.find({ customerId, restaurantId })
                .sort({ issuedAt: -1 })
                .limit(50)
                .lean(),
            StampCard.find({ customerId, restaurantId })
                .sort({ updatedAt: -1 })
                .limit(30)
                .populate('programId', 'name stampsRequired artwork rewardTemplate')
                .populate('voucherId', 'code status expiresAt')
                .lean(),
            MilestoneGrant.find({ customerId, restaurantId })
                .sort({ at: -1 })
                .limit(50)
                .populate('milestoneId', 'name trigger grant')
                .populate('voucherId', 'code status')
                .lean(),
        ]);

        return res.json({
            transactions,
            lots,
            vouchers,
            stampCards,
            milestoneGrants,
            currentBalance: customer.loyaltyPoints,
            heldPoints: customer.heldPoints || 0,
            tier: customer.tier,
            tierValidUntil: customer.tierValidUntil || null,
        });
    } catch (err) {
        return res.status(500).json({ error: 'Server error' });
    }
};

// ─── Redeem points ────────────────────────────────────────────────────────────

export const redeemCustomerPoints = async (req: AuthRequest, res: Response) => {
    try {
        const { customerId } = req.params;
        const { pointsToRedeem, orderId, billAmountINR, pointsOtpToken } = req.body;
        const hasDbOrderKey = typeof orderId === 'string' && mongoose.Types.ObjectId.isValid(orderId);
        // If orderId is present, LoyaltyTransaction enforces unique idempotencyKey redeem:<orderId>; otherwise fail closed in prod when Redis down
        if (
            !ensureIdempotencyOr503(res, 'loyalty_redeem', {
                failClosed: true,
                dbIdempotencyFallback: hasDbOrderKey,
                dbIdempotencyNote: 'LoyaltyTransaction unique idempotencyKey redeem:<orderId> when orderId is supplied',
            })
        ) {
            return;
        }
        const restaurantId = req.user!.restaurantId as string;

        const settings = await getOrInitSettings(restaurantId);
        if (settings.isEnabled === false) {
            return res.status(400).json({ error: 'Loyalty program is currently disabled' });
        }

        if (isPointsRedeemOtpRequired(settings, Number(pointsToRedeem || 0))) {
            await consumePosPointsRedeemOtpToken({
                token: pointsOtpToken,
                restaurantId,
                customerId,
                requiredPoints: Number(pointsToRedeem),
            });
        }

        let effectiveBillINR: number | undefined =
            typeof billAmountINR === 'number' && Number.isFinite(billAmountINR)
                ? billAmountINR
                : undefined;

        if (effectiveBillINR === undefined && orderId && mongoose.Types.ObjectId.isValid(orderId)) {
            const order = await Order.findOne({ _id: orderId, restaurantId })
                .select('totalAmountINR')
                .lean();
            if (order) {
                effectiveBillINR = Number(order.totalAmountINR || 0);
            }
        }

        const result = await redeemPoints(
            customerId,
            restaurantId,
            Number(pointsToRedeem),
            orderId,
            settings,
            { billAfterOtherDiscountsINR: effectiveBillINR }
        );

        if ('error' in result) {
            return res.status(400).json({
                error: result.error,
                ...(result.maxAllowedPoints !== undefined
                    ? { maxAllowedPoints: result.maxAllowedPoints }
                    : {}),
            });
        }
        return res.json(result);
    } catch (err) {
        return res.status(500).json({ error: 'Server error' });
    }
};

// ─── Reverse loyalty for order (admin / refund) ──────────────────────────────

export const reverseOrderLoyalty = async (req: AuthRequest, res: Response) => {
    try {
        const { orderId } = req.params;
        const restaurantId = req.user!.restaurantId as string;
        const reason =
            typeof req.body?.reason === 'string' && req.body.reason.trim()
                ? req.body.reason.trim()
                : 'Manual reversal';

        if (!mongoose.Types.ObjectId.isValid(orderId)) {
            return res.status(400).json({ error: 'Invalid orderId' });
        }

        const result = await reverseLoyaltyForOrder(orderId, restaurantId, reason);
        await releaseOrReverseCoupon({ restaurantId, orderId, reason, targetStatus: 'REVERSED' }).catch(() => {});
        return res.json(result);
    } catch (err) {
        return res.status(500).json({ error: 'Server error' });
    }
};

// ─── Points liability across all customers ────────────────────────────────────

export const getPointsLiability = async (req: AuthRequest, res: Response) => {
    try {
        const restaurantId = req.user!.restaurantId as string;
        const settings = await getOrInitSettings(restaurantId);

        const agg = await Customer.aggregate([
            { $match: { restaurantId: new mongoose.Types.ObjectId(restaurantId) } },
            {
                $group: {
                    _id: null,
                    totalPoints: { $sum: '$loyaltyPoints' },
                    customerCount: { $sum: 1 },
                },
            },
        ]);

        const totalPoints = agg[0]?.totalPoints || 0;
        const totalLiabilityINR = +(totalPoints / settings.pointsPerRupeeRedemption).toFixed(2);

        return res.json({ totalPoints, totalLiabilityINR, customerCount: agg[0]?.customerCount || 0 });
    } catch (err) {
        return res.status(500).json({ error: 'Server error' });
    }
};

// ─── Loyalty Rules CRUD + Simulate + Expiring ─────────────────────────────────

export const listLoyaltyRules = async (req: AuthRequest, res: Response) => {
    try {
        const scope = await resolveScopedBranchFilter(req);
        const filter: Record<string, any> = { restaurantId: scope.restaurantId };
        if (scope.isScoped && scope.branchIds !== null) {
            filter.$or = [
                { branchIds: { $exists: false } },
                { branchIds: { $size: 0 } },
                ...(scope.branchIds.length > 0 ? [{ branchIds: { $in: scope.branchIds } }] : []),
            ];
        }
        const rules = await LoyaltyRule.find(filter).sort({ priority: 1, createdAt: -1 }).lean();
        return res.json({ rules });
    } catch (err: any) {
        if (err instanceof AppError) return res.status(err.statusCode).json({ error: err.message });
        return res.status(500).json({ error: 'Server error' });
    }
};

export const createLoyaltyRule = async (req: AuthRequest, res: Response) => {
    try {
        const parsed = loyaltyRuleBodySchema.safeParse(req.body);
        if (!parsed.success) {
            return res.status(400).json({
                error: parsed.error.issues[0]?.message || 'Invalid loyalty rule',
                details: parsed.error.issues,
            });
        }
        const restaurantId = req.user!.restaurantId as string;
        const rule = await LoyaltyRule.create({
            restaurantId,
            ...parsed.data,
        });
        await invalidateRulesCache(restaurantId);
        return res.status(201).json({ rule });
    } catch {
        return res.status(500).json({ error: 'Server error' });
    }
};

export const updateLoyaltyRule = async (req: AuthRequest, res: Response) => {
    try {
        const { id } = req.params;
        if (!mongoose.Types.ObjectId.isValid(id)) {
            return res.status(400).json({ error: 'Invalid rule id' });
        }
        const parsed = loyaltyRuleBodySchema.partial().safeParse(req.body);
        if (!parsed.success) {
            return res.status(400).json({
                error: parsed.error.issues[0]?.message || 'Invalid loyalty rule update',
                details: parsed.error.issues,
            });
        }
        const restaurantId = req.user!.restaurantId as string;
        const rule = await LoyaltyRule.findOneAndUpdate(
            { _id: id, restaurantId },
            { $set: parsed.data },
            { new: true }
        );
        if (!rule) return res.status(404).json({ error: 'Rule not found' });
        await invalidateRulesCache(restaurantId);
        return res.json({ rule });
    } catch {
        return res.status(500).json({ error: 'Server error' });
    }
};

export const deleteLoyaltyRule = async (req: AuthRequest, res: Response) => {
    try {
        const { id } = req.params;
        if (!mongoose.Types.ObjectId.isValid(id)) {
            return res.status(400).json({ error: 'Invalid rule id' });
        }
        const restaurantId = req.user!.restaurantId as string;
        const deleted = await LoyaltyRule.findOneAndDelete({ _id: id, restaurantId });
        if (!deleted) return res.status(404).json({ error: 'Rule not found' });
        await invalidateRulesCache(restaurantId);
        return res.json({ success: true });
    } catch {
        return res.status(500).json({ error: 'Server error' });
    }
};

export const simulateLoyalty = async (req: AuthRequest, res: Response) => {
    try {
        const parsed = loyaltySimulateBodySchema.safeParse(req.body);
        if (!parsed.success) {
            return res.status(400).json({
                error: parsed.error.issues[0]?.message || 'Invalid simulation payload',
                details: parsed.error.issues,
            });
        }
        const restaurantId = req.user!.restaurantId as string;
        const d = parsed.data;
        const result = await evaluate({
            restaurantId,
            branchId: d.branchId,
            customer: d.customerId || d.phone ? { id: d.customerId, phone: d.phone } : undefined,
            channel: d.channel,
            orderType: d.orderType,
            lines: d.lines,
            subtotalINR: d.subtotalINR,
            discountsINR: d.discountsINR,
            taxINR: d.taxINR,
            grandTotalINR: d.grandTotalINR,
            requestedRedeemPoints: d.requestedRedeemPoints,
            at: d.at || new Date(),
            isFirstVisit: d.isFirstVisit,
            isBirthdayMonth: d.isBirthdayMonth,
        });
        return res.json(result);
    } catch {
        return res.status(500).json({ error: 'Server error' });
    }
};

export const getExpiringLoyaltyPoints = async (req: AuthRequest, res: Response) => {
    try {
        const scope = await resolveScopedBranchFilter(req);
        const refs = await resolveBranchActivityRefs(scope);
        const daysRaw = Number(req.query.days ?? 30);
        const days = Number.isFinite(daysRaw) && daysRaw > 0 ? Math.min(365, Math.floor(daysRaw)) : 30;
        const report = await getExpiringPointsReport(
            scope.restaurantId,
            days,
            new Date(),
            refs ? refs.customerIds : null
        );
        return res.json(report);
    } catch (err: any) {
        if (err instanceof AppError) return res.status(err.statusCode).json({ error: err.message });
        return res.status(500).json({ error: 'Server error' });
    }
};

export const adjustCustomerPoints = async (req: AuthRequest, res: Response) => {
    try {
        const { customerId } = req.params;
        const parsed = loyaltyAdjustBodySchema.safeParse(req.body);
        if (!parsed.success) {
            return res.status(400).json({
                error: parsed.error.issues[0]?.message || 'Invalid adjustment payload',
                details: parsed.error.issues,
            });
        }

        const restaurantId = req.user!.restaurantId as string;
        const actorUserId = req.user!.userId as string;
        const result = await adjustPointsEngine({
            restaurantId,
            customerId,
            points: parsed.data.points,
            reason: parsed.data.reason,
            actorUserId,
            idempotencyKey: parsed.data.idempotencyKey,
        });
        return res.json(result);
    } catch (err: any) {
        if (err?.statusCode) {
            return res.status(err.statusCode).json({ error: err.message, code: err.code });
        }
        return res.status(500).json({ error: 'Server error' });
    }
};

export const getLoyaltyOverview = async (req: AuthRequest, res: Response) => {
    try {
        const scope = await resolveScopedBranchFilter(req);
        const restaurantId = scope.restaurantId;
        const restObjectId = scope.rid;
        const refs = await resolveBranchActivityRefs(scope);
        const rangeStr = String(req.query.range || '30d');
        const match = /^(\d+)d$/i.exec(rangeStr);
        const rangeDays = match ? Math.min(365, Math.max(1, Number(match[1]))) : 30;
        const since = new Date(Date.now() - rangeDays * 24 * 60 * 60 * 1000);

        const settings = await getOrInitSettings(restaurantId);

        const txMatch: Record<string, any> = { restaurantId: restObjectId, createdAt: { $gte: since } };
        const custMatch: Record<string, any> = { restaurantId: restObjectId };
        const incFilter: Record<string, any> = { restaurantId: restObjectId, status: 'OPEN' };
        const invMatch: Record<string, any> = {
            restaurantId: restObjectId,
            createdAt: { $gte: since },
            'loyaltySnapshot.rulesApplied.0': { $exists: true },
        };

        if (refs) {
            txMatch.$or = [
                { orderId: { $in: refs.orderIds } },
                { orderId: null, customerId: { $in: refs.customerIds } },
            ];
            custMatch._id = { $in: refs.customerIds };
            incFilter.$or = [
                { orderId: { $in: refs.orderIds } },
                { orderId: null, customerId: { $in: refs.customerIds } },
            ];
            invMatch.branchId = refs.branchMatch;
        }

        const [txTotals, dailySeriesRaw, memberAgg, expiringReport, openIncidents, topRulesRaw] =
            await Promise.all([
                LoyaltyTransaction.aggregate([
                    { $match: txMatch },
                    {
                        $group: {
                            _id: '$type',
                            positivePoints: {
                                $sum: { $cond: [{ $gt: ['$points', 0] }, '$points', 0] },
                            },
                            negativePoints: {
                                $sum: { $cond: [{ $lt: ['$points', 0] }, { $abs: '$points' }, 0] },
                            },
                        },
                    },
                ]),
                LoyaltyTransaction.aggregate([
                    { $match: txMatch },
                    {
                        $group: {
                            _id: {
                                $dateToString: {
                                    format: '%Y-%m-%d',
                                    date: '$createdAt',
                                    timezone: 'Asia/Kolkata',
                                },
                            },
                            issued: {
                                $sum: {
                                    $cond: [
                                        {
                                            $and: [
                                                { $in: ['$type', ['EARNED', 'BONUS', 'ADJUSTMENT']] },
                                                { $gt: ['$points', 0] },
                                            ],
                                        },
                                        '$points',
                                        0,
                                    ],
                                },
                            },
                            redeemed: {
                                $sum: {
                                    $cond: [
                                        { $in: ['$type', ['REDEEMED', 'REWARD_CLAIM']] },
                                        { $abs: '$points' },
                                        0,
                                    ],
                                },
                            },
                            pointsDiscountRedeemed: {
                                $sum: {
                                    $cond: [
                                        { $eq: ['$type', 'REDEEMED'] },
                                        { $abs: '$points' },
                                        0,
                                    ],
                                },
                            },
                            rewardClaimed: {
                                $sum: {
                                    $cond: [
                                        { $eq: ['$type', 'REWARD_CLAIM'] },
                                        { $abs: '$points' },
                                        0,
                                    ],
                                },
                            },
                            expired: {
                                $sum: {
                                    $cond: [
                                        { $eq: ['$type', 'EXPIRED'] },
                                        { $abs: '$points' },
                                        0,
                                    ],
                                },
                            },
                        },
                    },
                    { $sort: { _id: 1 } },
                ]),
                Customer.aggregate([
                    { $match: custMatch },
                    {
                        $group: {
                            _id: '$tier',
                            count: { $sum: 1 },
                            points: { $sum: '$loyaltyPoints' },
                        },
                    },
                ]),
                getExpiringPointsReport(restaurantId, 30, new Date(), refs ? refs.customerIds : null),
                LoyaltyIncident.countDocuments(incFilter),
                Invoice.aggregate([
                    { $match: invMatch },
                    { $unwind: '$loyaltySnapshot.rulesApplied' },
                    {
                        $group: {
                            _id: {
                                ruleId: '$loyaltySnapshot.rulesApplied.ruleId',
                                name: '$loyaltySnapshot.rulesApplied.name',
                            },
                            points: { $sum: '$loyaltySnapshot.rulesApplied.points' },
                            uses: { $sum: 1 },
                        },
                    },
                    { $sort: { points: -1 } },
                    { $limit: 10 },
                ]),
            ]);

        let pointsIssued = 0;
        let pointsRedeemed = 0;
        let pointsRedeemedOnRewards = 0;
        let pointsExpired = 0;
        let pointsReversed = 0;

        for (const row of txTotals) {
            if (row._id === 'EARNED' || row._id === 'BONUS') {
                pointsIssued += row.positivePoints || 0;
            } else if (row._id === 'ADJUSTMENT') {
                pointsIssued += row.positivePoints || 0;
            } else if (row._id === 'REDEEMED') {
                pointsRedeemed += row.negativePoints || 0;
            } else if (row._id === 'REWARD_CLAIM') {
                pointsRedeemed += row.negativePoints || 0;
                pointsRedeemedOnRewards += row.negativePoints || 0;
            } else if (row._id === 'EXPIRED') {
                pointsExpired += row.negativePoints || 0;
            } else if (row._id === 'REVERSAL') {
                pointsReversed += row.negativePoints || 0;
            }
        }

        const redemptionRate =
            pointsIssued > 0 ? +((pointsRedeemed / pointsIssued) * 100).toFixed(2) : 0;

        const outstandingPoints = memberAgg.reduce((s, r) => s + (r.points || 0), 0);
        const outstandingLiabilityINR = +(
            outstandingPoints / settings.pointsPerRupeeRedemption
        ).toFixed(2);
        const totalMembers = memberAgg.reduce((s, r) => s + (r.count || 0), 0);
        const membersByTier = memberAgg.map((r) => ({
            tier: r._id || 'BRONZE',
            count: r.count,
            points: r.points,
        }));

        return res.json({
            rangeDays,
            pointsIssued,
            pointsRedeemed,
            pointsRedeemedOnRewards,
            pointsExpired,
            pointsReversed,
            redemptionRate,
            outstandingPoints,
            outstandingLiabilityINR,
            totalMembers,
            membersByTier,
            expiringSoon: {
                totalPoints: expiringReport.totalExpiringPoints,
                customerCount: expiringReport.customerCount,
            },
            openIncidents,
            topRules: topRulesRaw.map((r) => ({
                ruleId: r._id?.ruleId || null,
                name: r._id?.name || 'Rule',
                points: r.points,
                uses: r.uses,
            })),
            dailySeries: dailySeriesRaw.map((d) => ({
                date: d._id,
                issued: d.issued,
                redeemed: d.redeemed,
                pointsDiscountRedeemed: d.pointsDiscountRedeemed || 0,
                rewardClaimed: d.rewardClaimed || 0,
                expired: d.expired,
            })),
        });
    } catch (err: any) {
        if (err instanceof AppError) return res.status(err.statusCode).json({ error: err.message });
        return res.status(500).json({ error: 'Server error' });
    }
};

export const listLoyaltyIncidents = async (req: AuthRequest, res: Response) => {
    try {
        const scope = await resolveScopedBranchFilter(req);
        const refs = await resolveBranchActivityRefs(scope);
        const statusParam = typeof req.query.status === 'string' ? req.query.status.toUpperCase() : '';
        const filter: Record<string, any> = { restaurantId: scope.restaurantId };
        if (statusParam === 'OPEN' || statusParam === 'RESOLVED') {
            filter.status = statusParam;
        }
        if (refs) {
            filter.$or = [
                { orderId: { $in: refs.orderIds } },
                { orderId: null, customerId: { $in: refs.customerIds } },
            ];
        }
        const incidents = decryptPopulatedCustomerList(
            await LoyaltyIncident.find(filter)
                .sort({ createdAt: -1 })
                .limit(100)
                .populate('customerId', withEncryptedPhoneSelect('name phone'))
                .lean()
        );
        return res.json({ incidents });
    } catch (err: any) {
        if (err instanceof AppError) return res.status(err.statusCode).json({ error: err.message });
        return res.status(500).json({ error: 'Server error' });
    }
};

export const resolveLoyaltyIncident = async (req: AuthRequest, res: Response) => {
    try {
        const { id } = req.params;
        if (!mongoose.Types.ObjectId.isValid(id)) {
            return res.status(400).json({ error: 'Invalid incident id' });
        }
        const parsed = loyaltyIncidentResolveSchema.safeParse(req.body);
        if (!parsed.success) {
            return res.status(400).json({
                error: parsed.error.issues[0]?.message || 'Invalid resolve payload',
                details: parsed.error.issues,
            });
        }
        const restaurantId = req.user!.restaurantId as string;
        const incident = await LoyaltyIncident.findOneAndUpdate(
            { _id: id, restaurantId, status: 'OPEN' },
            {
                $set: {
                    status: 'RESOLVED',
                    resolutionNote: parsed.data.resolutionNote,
                    action: parsed.data.action,
                    resolvedAt: new Date(),
                    resolvedBy: req.user!.userId,
                },
            },
            { new: true }
        );
        if (!incident) {
            const exists = await LoyaltyIncident.exists({ _id: id, restaurantId });
            return res.status(exists ? 400 : 404).json({
                error: exists ? 'Incident is already resolved' : 'Incident not found',
            });
        }
        return res.json({ incident });
    } catch {
        return res.status(500).json({ error: 'Server error' });
    }
};

// ─── Points Redemption OTP (POS Preventive Control) ───────────────────────────

export const requestPointsRedeemOtp = async (req: AuthRequest, res: Response) => {
    try {
        const restaurantId = req.user!.restaurantId as string;
        const { customerId, customerPhone, points } = req.body;
        const r = await requestPosPointsRedeemOtp({
            restaurantId,
            customerId,
            customerPhone,
            points: Number(points),
        });
        return res.json(r);
    } catch (err: any) {
        if (err?.isOperational || err?.statusCode) {
            return res.status(err.statusCode || 400).json({ error: err.message, errorCode: err.errorCode });
        }
        return res.status(500).json({ error: 'Server error' });
    }
};

export const verifyPointsRedeemOtp = async (req: AuthRequest, res: Response) => {
    try {
        const restaurantId = req.user!.restaurantId as string;
        const { customerId, customerPhone, points, otp } = req.body;
        if (!otp || typeof otp !== 'string') {
            return res.status(400).json({ error: 'OTP is required' });
        }
        const r = await verifyPosPointsRedeemOtp({
            restaurantId,
            customerId,
            customerPhone,
            points: Number(points),
            otp: otp.trim(),
        });
        return res.json(r);
    } catch (err: any) {
        if (err?.isOperational || err?.statusCode) {
            return res.status(err.statusCode || 400).json({ error: err.message, errorCode: err.errorCode });
        }
        return res.status(500).json({ error: 'Server error' });
    }
};

export const getLoyaltyDiagnostics = async (req: AuthRequest, res: Response) => {
    try {
        if (!req.user || (req.user.role !== 'OWNER' && req.user.role !== 'SUPER_OWNER')) {
            return res.status(403).json({ error: 'Owner role required for diagnostics' });
        }
        const restaurantId = String(req.user.restaurantId);
        const report = await diagnoseInvariants({ restaurantId, maxRuntimeMs: 6000 });
        return res.json(report);
    } catch (err: any) {
        return res.status(500).json({ error: err?.message || 'Diagnostics check failed' });
    }
};
