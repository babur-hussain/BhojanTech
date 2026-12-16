import mongoose from 'mongoose';
import { Response } from 'express';
import { Permission } from '@restaurant/types';
import { AuthRequest } from '../middleware/auth.middleware';
import { LoyaltySettings } from '../models/LoyaltySettings';
import { LoyaltyTransaction } from '../models/LoyaltyTransaction';
import { Customer } from '../models/Customer';
import { Order } from '../models/Order';
import {
    redeemPoints,
    getOrInitSettings,
    reverseLoyaltyForOrder,
} from '../services/loyaltyService';
import { LoyaltyRule } from '../models/LoyaltyRule';
import {
    evaluate,
    getExpiringPointsReport,
    invalidateRulesCache,
} from '../services/loyaltyEngine';
import {
    loyaltyRuleBodySchema,
    loyaltySettingsBodySchema,
    loyaltySimulateBodySchema,
} from '../validations/schemas';

const LOYALTY_SETTINGS_WHITELIST = [
    'isEnabled',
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
    'smsLanguage',
    'msg91AuthKey',
    'msg91SenderId',
    'msg91TemplateOtp',
    'msg91TemplateCampaign',
    'msg91TemplatePoints',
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

        const restaurantId = req.user!.restaurantId;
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

        const settings = await LoyaltySettings.findOneAndUpdate(
            { restaurantId },
            { $set: updateData },
            { new: true, upsert: true }
        );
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

        const transactions = await LoyaltyTransaction.find({ customerId, restaurantId })
            .sort({ createdAt: -1 })
            .limit(100)
            .populate('orderId', 'tableNumber createdAt');

        return res.json({ transactions, currentBalance: customer.loyaltyPoints });
    } catch (err) {
        return res.status(500).json({ error: 'Server error' });
    }
};

// ─── Redeem points ────────────────────────────────────────────────────────────

export const redeemCustomerPoints = async (req: AuthRequest, res: Response) => {
    try {
        const { customerId } = req.params;
        const { pointsToRedeem, orderId, billAmountINR } = req.body;
        const restaurantId = req.user!.restaurantId as string;

        const settings = await getOrInitSettings(restaurantId);
        if (settings.isEnabled === false) {
            return res.status(400).json({ error: 'Loyalty program is currently disabled' });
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
        const restaurantId = req.user!.restaurantId as string;
        const rules = await LoyaltyRule.find({ restaurantId }).sort({ priority: 1, createdAt: -1 }).lean();
        return res.json({ rules });
    } catch {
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
        const restaurantId = req.user!.restaurantId as string;
        const daysRaw = Number(req.query.days ?? 30);
        const days = Number.isFinite(daysRaw) && daysRaw > 0 ? Math.min(365, Math.floor(daysRaw)) : 30;
        const report = await getExpiringPointsReport(restaurantId, days);
        return res.json(report);
    } catch {
        return res.status(500).json({ error: 'Server error' });
    }
};
