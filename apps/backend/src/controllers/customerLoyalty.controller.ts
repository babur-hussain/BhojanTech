import mongoose from 'mongoose';
import { NextFunction, Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import { Customer } from '../models/Customer';
import { LoyaltyTransaction } from '../models/LoyaltyTransaction';
import { MenuItem } from '../models/MenuItem';
import { Restaurant } from '../models/Restaurant';
import {
    computeRollingSpend,
    evaluate,
    getOrInitSettings,
} from '../services/loyaltyEngine';
import { normalizeProgramName } from '../models/LoyaltySettings';
import { resolveTierPure } from '../services/loyaltyEngine/rules';
import { resolveAndEvaluateCoupon } from '../services/couponEngine';
import { resolveAndEvaluateVoucher } from '../services/rewardEngine';
import { computeDiscountPipeline } from '../services/discountPipeline';
import { buildCustomerNudgesForSummary } from '../services/insights/customerInsights';
import { customerQuoteBodySchema } from '../validations/schemas';

export interface CustomerAuthRequest extends Request {
    customerAuth?: {
        customerId: string;
        restaurantId: string;
        phone?: string;
    };
}

export const requireCustomerAuth = (
    req: CustomerAuthRequest,
    res: Response,
    next: NextFunction
) => {
    try {
        const auth = req.headers.authorization?.split(' ')[1];
        if (!auth) {
            return res.status(401).json({ error: 'Unauthorized' });
        }
        const JWT_SECRET = process.env.JWT_SECRET;
        if (!JWT_SECRET) {
            return res.status(500).json({ error: 'Server misconfiguration' });
        }

        const decoded: any = jwt.verify(auth, JWT_SECRET);
        if (
            !decoded?.customerId ||
            !decoded?.restaurantId ||
            !mongoose.Types.ObjectId.isValid(decoded.customerId) ||
            !mongoose.Types.ObjectId.isValid(decoded.restaurantId)
        ) {
            return res.status(401).json({ error: 'Invalid customer token' });
        }
        if (decoded.type && decoded.type !== 'customer') {
            return res.status(401).json({ error: 'Invalid customer token' });
        }

        req.customerAuth = {
            customerId: String(decoded.customerId),
            restaurantId: String(decoded.restaurantId),
            phone: decoded.phone || decoded.phoneNumber,
        };
        return next();
    } catch {
        return res.status(401).json({ error: 'Invalid token' });
    }
};

export const getCustomerLoyaltySummary = async (
    req: CustomerAuthRequest,
    res: Response
) => {
    try {
        const { customerId, restaurantId } = req.customerAuth!;
        const [customer, settings, restaurant] = await Promise.all([
            Customer.findOne({ _id: customerId, restaurantId }).select('-otp -otpExpiresAt'),
            getOrInitSettings(restaurantId),
            Restaurant.findById(restaurantId).select('name').lean(),
        ]);

        if (!customer) {
            return res.status(404).json({ error: 'Customer not found' });
        }

        const evalRes = await evaluate({
            restaurantId,
            customer: { id: customerId },
            channel: 'ONLINE',
            orderType: 'DELIVERY',
            lines: [],
            subtotalINR: 0,
            discountsINR: 0,
            taxINR: 0,
            grandTotalINR: 0,
            at: new Date(),
        });

        const tierMode = settings.tierMode || 'LIFETIME';
        const sortedTiers = [...(settings.tiers || [])].sort((a, b) => a.minSpend - b.minSpend);
        const effectiveSpend =
            tierMode === 'ROLLING'
                ? await computeRollingSpend(
                      restaurantId,
                      customer._id,
                      settings.tierWindowMonths || 12
                  )
                : customer.totalSpend || 0;

        const currentTierCfg =
            tierMode === 'ROLLING'
                ? sortedTiers.find((t) => t.name === customer.tier) ||
                  resolveTierPure(effectiveSpend, sortedTiers)
                : resolveTierPure(effectiveSpend, sortedTiers);

        const nextTierCfg =
            sortedTiers.find((t) => t.minSpend > (currentTierCfg?.minSpend ?? effectiveSpend)) ||
            null;
        const spendNeeded = nextTierCfg
            ? Math.max(0, +(nextTierCfg.minSpend - effectiveSpend).toFixed(2))
            : 0;

        const heldPoints = customer.heldPoints || 0;
        const availablePoints = Math.max(0, (customer.loyaltyPoints || 0) - heldPoints);
        const nudges = await buildCustomerNudgesForSummary({
            restaurantId,
            customerId,
            availablePoints,
            expiringPoints: evalRes.expiringSoon?.points || 0,
            soonestExpiryISO: evalRes.expiringSoon?.soonestExpiry
                ? new Date(evalRes.expiringSoon.soonestExpiry).toISOString()
                : null,
            nextTier: nextTierCfg ? { name: nextTierCfg.name, spendNeededINR: spendNeeded } : null,
            birthdayMonth: customer.birthdayMonth,
        }).catch(() => []);

        return res.json({
            isLoyaltyEnabled: settings.isEnabled !== false,
            balance: customer.loyaltyPoints,
            heldPoints,
            availablePoints,
            nudges,
            tier: customer.tier,
            tierMode,
            tierValidUntil: customer.tierValidUntil || null,
            ...(evalRes.spendNeededToRetain !== undefined
                ? { spendNeededToRetain: evalRes.spendNeededToRetain }
                : {}),
            tierProgress: {
                currentTier: currentTierCfg?.name || customer.tier,
                nextTier: nextTierCfg?.name || null,
                spendNeeded,
                currentSpend: effectiveSpend,
                nextTierMinSpend: nextTierCfg?.minSpend ?? null,
            },
            perks: currentTierCfg?.perks || [],
            expiringSoon: evalRes.expiringSoon,
            referral: {
                code: customer.referralCode,
                referralBonusPoints: settings.referralBonusPoints,
                refereeBonusPoints: settings.refereeBonusPoints || 0,
            },
            restaurantName: restaurant?.name || '',
            programName: normalizeProgramName(settings.programName),
            pointsPerRupee: settings.pointsPerRupee,
            pointsPerRupeeRedemption: settings.pointsPerRupeeRedemption,
            minimumRedemptionPoints: settings.minimumRedemptionPoints,
            maxRedemptionPercent: settings.maxRedemptionPercent ?? 100,
            expiryMonths: settings.expiryMonths,
            redemptionValuePerPoint: +(1 / settings.pointsPerRupeeRedemption).toFixed(4),
        });
    } catch {
        return res.status(500).json({ error: 'Server error' });
    }
};

export const getCustomerLoyaltyHistory = async (
    req: CustomerAuthRequest,
    res: Response
) => {
    try {
        const { customerId, restaurantId } = req.customerAuth!;
        const cursor = typeof req.query.cursor === 'string' ? req.query.cursor.trim() : '';
        const limit = 20;

        const filter: Record<string, any> = {
            customerId: new mongoose.Types.ObjectId(customerId),
            restaurantId: new mongoose.Types.ObjectId(restaurantId),
        };
        if (cursor) {
            if (!mongoose.Types.ObjectId.isValid(cursor)) {
                return res.status(400).json({ error: 'Invalid cursor' });
            }
            filter._id = { $lt: new mongoose.Types.ObjectId(cursor) };
        }

        const docs = await LoyaltyTransaction.find(filter)
            .sort({ _id: -1 })
            .limit(limit + 1)
            .lean();

        const hasMore = docs.length > limit;
        const items = hasMore ? docs.slice(0, limit) : docs;
        const nextCursor = hasMore ? items[items.length - 1]._id.toString() : null;

        return res.json({ items, nextCursor, hasMore });
    } catch {
        return res.status(500).json({ error: 'Server error' });
    }
};

export const quoteCustomerLoyalty = async (
    req: CustomerAuthRequest,
    res: Response
) => {
    try {
        const parsed = customerQuoteBodySchema.safeParse(req.body);
        if (!parsed.success) {
            return res.status(400).json({
                error: parsed.error.issues[0]?.message || 'Invalid quote payload',
                details: parsed.error.issues,
            });
        }

        const { customerId, restaurantId } = req.customerAuth!;
        const d = parsed.data;

        const lines: { menuItemId?: string; categoryId?: string; quantity: number; lineTotalINR: number }[] = [];
        const subtotalINR = d.subtotalINR ?? 0;

        if (d.lines && d.lines.length > 0) {
            const itemIds = d.lines
                .map((l) => l.menuItemId)
                .filter((id): id is string => Boolean(id && mongoose.Types.ObjectId.isValid(id)));
            const dbItems =
                itemIds.length > 0
                    ? await MenuItem.find({
                          _id: { $in: itemIds },
                          restaurantId,
                      })
                          .select('categoryId')
                          .lean()
                    : [];
            const itemMap = new Map(dbItems.map((m) => [m._id.toString(), m]));

            for (const line of d.lines) {
                const dbItem = line.menuItemId ? itemMap.get(line.menuItemId) : undefined;
                lines.push({
                    menuItemId: line.menuItemId,
                    categoryId: line.categoryId || dbItem?.categoryId?.toString(),
                    quantity: line.quantity,
                    lineTotalINR: line.lineTotalINR,
                });
            }
        }

        const taxINR = d.taxINR ?? 0;
        const discountsINR = d.discountsINR ?? 0;
        const grandTotalINR =
            d.grandTotalINR ?? Math.max(0, +(subtotalINR - discountsINR + taxINR).toFixed(2));
        const now = new Date();
        if (d.couponCode && d.voucherCode) {
            return res.status(400).json({
                error: 'Only one coupon or voucher can be applied per order',
                code: 'OFFER_SLOT_EXCLUSIVE',
            });
        }

        const [settings, customer, couponRes, voucherRes] = await Promise.all([
            getOrInitSettings(restaurantId),
            Customer.findOne({ _id: customerId, restaurantId }).select('loyaltyPoints heldPoints').lean(),
            d.couponCode
                ? resolveAndEvaluateCoupon({
                      restaurantId,
                      code: d.couponCode,
                      orderContext: {
                          branchId: d.branchId,
                          channel: 'ONLINE',
                          orderType: d.orderType,
                          subtotalINR,
                          lines: lines.map((l) => ({ ...l })),
                      },
                      customerId,
                      now,
                  })
                : Promise.resolve(null),
            d.voucherCode
                ? resolveAndEvaluateVoucher({
                      restaurantId,
                      code: d.voucherCode,
                      orderContext: {
                          channel: 'ONLINE',
                          orderType: d.orderType,
                          subtotalINR,
                          lines: lines.map((l) => ({ ...l })),
                      },
                      customerId,
                      now,
                  })
                : Promise.resolve(null),
        ]);

        const availableBalance = Math.max(
            0,
            (customer?.loyaltyPoints || 0) - (customer?.heldPoints || 0)
        );
        const pipeline = computeDiscountPipeline({
            subtotalINR,
            coupon: couponRes
                ? {
                      couponId: couponRes.coupon?._id?.toString(),
                      code: couponRes.resolvedCode,
                      name: couponRes.coupon?.name,
                      type: couponRes.coupon?.type,
                      evaluation: couponRes.evaluation,
                      stacking: couponRes.coupon?.stacking,
                  }
                : null,
            voucher: voucherRes?.voucher
                ? {
                      voucherId: voucherRes.voucher._id.toString(),
                      code: voucherRes.resolvedCode,
                      name: voucherRes.voucher.templateSnapshot?.name,
                      templateKind: voucherRes.voucher.templateSnapshot?.kind,
                      evaluation: voucherRes.evaluation,
                  }
                : null,
            tierDiscountPercent: 0,
            applyTierDiscount: false,
            requestedRedeemPoints: d.redeemPoints,
            customerAvailableBalance: availableBalance,
            customerExists: Boolean(customer),
            loyaltySettings: settings,
            manualDiscountINR: discountsINR,
        });

        const evalRes = await evaluate({
            restaurantId,
            branchId: d.branchId,
            customer: { id: customerId },
            channel: 'ONLINE',
            orderType: d.orderType,
            lines,
            subtotalINR,
            discountsINR: pipeline.offerDiscountINR + pipeline.manualDiscountINR,
            taxINR,
            grandTotalINR: Math.max(0, +(grandTotalINR - pipeline.totalDiscountINR).toFixed(2)),
            requestedRedeemPoints: pipeline.redeemedPoints,
            at: now,
        });

        return res.json({
            enabled: evalRes.enabled,
            availableBalance,
            maxRedeemablePoints: pipeline.maxRedeemablePoints,
            redemption: pipeline.redemptionError
                ? {
                      points: 0,
                      discountINR: 0,
                      error: pipeline.redemptionError,
                      ...(pipeline.redemptionMaxAllowedPoints !== undefined
                          ? { maxAllowedPoints: pipeline.redemptionMaxAllowedPoints }
                          : {}),
                  }
                : {
                      points: pipeline.redeemedPoints,
                      discountINR: pipeline.pointsDiscountINR,
                  },
            coupon: couponRes
                ? {
                      code: couponRes.resolvedCode,
                      name: couponRes.coupon?.name,
                      eligible: couponRes.evaluation.eligible,
                      discountINR: pipeline.couponDiscountINR,
                      reasonCode: couponRes.evaluation.reasonCode,
                      reasonMessage: couponRes.evaluation.reasonMessage,
                  }
                : null,
            voucher: voucherRes
                ? {
                      code: voucherRes.resolvedCode,
                      name: voucherRes.voucher?.templateSnapshot?.name,
                      templateKind: voucherRes.voucher?.templateSnapshot?.kind,
                      eligible: voucherRes.evaluation.eligible,
                      discountINR: pipeline.voucherDiscountINR,
                      reasonCode: voucherRes.evaluation.reasonCode,
                      reasonMessage: voucherRes.evaluation.reasonMessage,
                      suggestedAddition: voucherRes.evaluation.suggestedAddition,
                  }
                : null,
            pipeline,
            earnPreview: evalRes.earnPreview,
            tier: evalRes.tier?.name || null,
            tierDiscountINR: pipeline.tierDiscountINR,
            expiringSoon: evalRes.expiringSoon,
        });
    } catch {
        return res.status(500).json({ error: 'Server error' });
    }
};
