import mongoose, { ClientSession } from 'mongoose';
import { Customer, CustomerTier, decryptCustomerList, ICustomer, withEncryptedPhoneSelect } from '../../models/Customer';
import { Invoice } from '../../models/Invoice';
import { LoyaltyLot } from '../../models/LoyaltyLot';
import { ILoyaltyRule, LoyaltyRule } from '../../models/LoyaltyRule';
import { ILoyaltySettings, LoyaltySettings } from '../../models/LoyaltySettings';
import { LoyaltyTransaction } from '../../models/LoyaltyTransaction';
import { Order } from '../../models/Order';
import { redis } from '../../config/redis';
import { TierTransition } from '../../models/TierTransition';
import { getISTDateISO, getISTDateParts, getISTDayRange } from '../../utils/istDate';
import { AppError } from '../../utils/AppError';
import { isKillSwitchActive } from '../../utils/killSwitches';
import { runInTransaction } from '../../utils/transaction';
import { publishLoyaltyEvent } from './events';
import {
    backfillMissingLots,
    computeExpiryDate,
    consumeLotsFIFO,
    createLotAndCredit,
    ensureLotsForCustomer,
    expireDueLots,
    reverseTransactionAndLot,
    sortLotsFIFO,
    verifyCustomerBalanceMatchesLots,
} from './lots';
import {
    computeEarnBaseINR,
    evaluateEarnRulesPure,
    resolveTierPure,
} from './rules';
import {
    applyRollingModeSwitchCushion,
    computeRollingSpend,
    computeTierValidUntil,
    processRollingTierDowngrades,
    recordSpendEntry,
    reverseSpendEntry,
    updateSpendEntryAmount,
} from './tiers';
import {
    LoyaltyCommitInput,
    LoyaltyEvaluateInput,
    LoyaltyEvaluateOutput,
    LoyaltySnapshot,
} from './types';
import { getOrInitWalletSettings } from '../walletService/core';

export const ENGINE_VERSION = '2.0.0';
const RULES_CACHE_TTL_SECONDS = 60;

function rulesCacheKey(restaurantId: string): string {
    return `loyalty:rules:active:${restaurantId}`;
}

export async function invalidateRulesCache(restaurantId: string): Promise<void> {
    try {
        await redis.del(rulesCacheKey(restaurantId));
    } catch {
        // Non-fatal if Redis unavailable
    }
}

export async function getCachedActiveRules(
    restaurantId: string,
    session?: ClientSession | null
): Promise<ILoyaltyRule[]> {
    const key = rulesCacheKey(restaurantId);
    const canUseCache =
        !session &&
        process.env.DISABLE_LOYALTY_QUEUE !== 'true' &&
        (process.env.NODE_ENV !== 'test' || Boolean(process.env.REDIS_URL)) &&
        redis.status === 'ready';

    if (canUseCache) {
        try {
            const cached = await redis.get(key);
            if (cached) {
                return JSON.parse(cached) as ILoyaltyRule[];
            }
        } catch {
            // Fall through to DB
        }
    }

    const rules = await LoyaltyRule.find({ restaurantId, isActive: true })
        .sort({ priority: 1 })
        .session(session || null)
        .lean();

    if (canUseCache) {
        try {
            await redis.set(key, JSON.stringify(rules), 'EX', RULES_CACHE_TTL_SECONDS);
        } catch {
            // Non-fatal
        }
    }

    return rules as unknown as ILoyaltyRule[];
}

export async function getOrInitSettings(
    restaurantId: string,
    session?: ClientSession | null
): Promise<ILoyaltySettings> {
    let settings = await LoyaltySettings.findOne({ restaurantId }).session(session || null);
    if (!settings) {
        try {
            const [created] = await LoyaltySettings.create(
                [{ restaurantId }],
                session ? { session } : undefined
            );
            settings = created;
        } catch (err: any) {
            if (err?.code === 11000) {
                settings = await LoyaltySettings.findOne({ restaurantId }).session(session || null);
            } else {
                throw err;
            }
        }
    }
    return settings!;
}

export function resolveSegmentPure(
    customer: { totalVisits: number; totalSpend: number; lastVisitDate: Date; firstVisitDate: Date },
    at: Date = new Date()
): ICustomer['segment'] {
    const now = at.getTime();
    const daysSinceLast = (now - customer.lastVisitDate.getTime()) / (1000 * 60 * 60 * 24);
    const daysSinceFirst = (now - customer.firstVisitDate.getTime()) / (1000 * 60 * 60 * 24);

    if (daysSinceLast > 60) return 'LAPSED';
    if (daysSinceFirst <= 7 && customer.totalVisits === 1) return 'NEW';
    if (customer.totalVisits >= 10 || customer.totalSpend >= 10000) return 'VIP';
    if (customer.totalVisits >= 3) return 'REGULAR';
    return 'OCCASIONAL';
}

export function computeMaxRedeemablePoints(
    billAfterOtherDiscountsINR: number,
    settings: Pick<ILoyaltySettings, 'maxRedemptionPercent' | 'pointsPerRupeeRedemption'>
): number {
    const pct =
        typeof settings.maxRedemptionPercent === 'number'
            ? Math.max(0, Math.min(100, settings.maxRedemptionPercent))
            : 100;
    const maxDiscountINR = +(Math.max(0, billAfterOtherDiscountsINR) * (pct / 100)).toFixed(2);
    return Math.floor(maxDiscountINR * settings.pointsPerRupeeRedemption);
}

export function validateRedemptionRequest(params: {
    pointsToRedeem: number;
    customerBalance: number;
    billAfterOtherDiscountsINR?: number;
    settings: Pick<
        ILoyaltySettings,
        'isEnabled' | 'minimumRedemptionPoints' | 'maxRedemptionPercent' | 'pointsPerRupeeRedemption'
    >;
}): { discountINR: number } | { error: string; maxAllowedPoints?: number } {
    const { pointsToRedeem, customerBalance, billAfterOtherDiscountsINR, settings } = params;

    if (settings.isEnabled === false) {
        return { error: 'Loyalty program is currently disabled', maxAllowedPoints: 0 };
    }
    if (!Number.isFinite(pointsToRedeem) || pointsToRedeem <= 0) {
        return { error: 'Points to redeem must be positive' };
    }
    if (pointsToRedeem < settings.minimumRedemptionPoints) {
        return { error: `Minimum redemption is ${settings.minimumRedemptionPoints} points` };
    }
    if (billAfterOtherDiscountsINR !== undefined) {
        const maxAllowedPoints = computeMaxRedeemablePoints(billAfterOtherDiscountsINR, settings);
        if (pointsToRedeem > maxAllowedPoints) {
            return {
                error: `Redemption exceeds ${settings.maxRedemptionPercent ?? 100}% bill cap. Max allowed: ${maxAllowedPoints} points`,
                maxAllowedPoints,
            };
        }
    }
    if (customerBalance < pointsToRedeem) {
        return { error: 'Insufficient loyalty points balance for redemption' };
    }

    const discountINR = +(pointsToRedeem / settings.pointsPerRupeeRedemption).toFixed(2);
    return { discountINR };
}

export async function getCustomerPointsRedeemedTodayIST(
    restaurantId: string | mongoose.Types.ObjectId,
    customerId: string | mongoose.Types.ObjectId,
    now: Date = new Date(),
    session?: ClientSession | null
): Promise<number> {
    const { start, end } = getISTDayRange(getISTDateISO(now));
    const agg = await LoyaltyTransaction.aggregate([
        {
            $match: {
                restaurantId: new mongoose.Types.ObjectId(restaurantId.toString()),
                customerId: new mongoose.Types.ObjectId(customerId.toString()),
                type: 'REDEEMED',
                createdAt: { $gte: start, $lte: end },
            },
        },
        { $group: { _id: null, total: { $sum: { $abs: '$points' } } } },
    ]).session(session || null);
    return Number(agg[0]?.total || 0);
}

export async function assertDailyPointsRedeemCap(params: {
    restaurantId: string;
    customerId: string | mongoose.Types.ObjectId;
    requestedPoints: number;
    settings: ILoyaltySettings;
    now?: Date;
    session?: ClientSession | null;
}): Promise<{ remainingDailyCap: number | null; error?: string }> {
    const maxDaily = params.settings.maxPointsRedeemedPerCustomerPerDay;
    if (maxDaily == null || maxDaily <= 0) {
        return { remainingDailyCap: null };
    }
    const redeemedToday = await getCustomerPointsRedeemedTodayIST(
        params.restaurantId,
        params.customerId,
        params.now || new Date(),
        params.session
    );
    const remaining = Math.max(0, maxDaily - redeemedToday);
    if (params.requestedPoints > remaining) {
        return {
            remainingDailyCap: remaining,
            error: `Daily points redemption limit is ${maxDaily} pts/day (remaining today: ${remaining} pts)`,
        };
    }
    return { remainingDailyCap: remaining };
}

async function resolveCustomer(
    restaurantId: string,
    customerRef?: { id?: string; phone?: string },
    session?: ClientSession | null
): Promise<ICustomer | null> {
    if (!customerRef) return null;
    if (customerRef.id && mongoose.Types.ObjectId.isValid(customerRef.id)) {
        return Customer.findOne({ _id: customerRef.id, restaurantId }).session(session || null);
    }
    if (customerRef.phone) {
        return Customer.findByPhone(restaurantId, customerRef.phone);
    }
    return null;
}

async function getExpiringSoonForCustomer(
    customerId: string | mongoose.Types.ObjectId | undefined,
    restaurantId: string,
    at: Date,
    days = 30
): Promise<{ points: number; soonestExpiry: Date | null }> {
    if (!customerId) return { points: 0, soonestExpiry: null };
    const horizon = new Date(at.getTime() + days * 24 * 60 * 60 * 1000);
    const lots = await LoyaltyLot.find({
        customerId,
        restaurantId,
        status: 'ACTIVE',
        pointsRemaining: { $gt: 0 },
        expiresAt: { $ne: null, $lte: horizon },
    })
        .select('pointsRemaining expiresAt earnedAt')
        .lean();

    if (lots.length === 0) return { points: 0, soonestExpiry: null };
    const sorted = sortLotsFIFO(lots);
    return {
        points: lots.reduce((s, l) => s + (l.pointsRemaining || 0), 0),
        soonestExpiry: sorted[0]?.expiresAt || null,
    };
}

/**
 * Pure read-only evaluation of tier discount, redemption cap/discount, earn preview, and expiring points.
 * Never writes to the database.
 */
export async function evaluate(input: LoyaltyEvaluateInput): Promise<LoyaltyEvaluateOutput> {
    const [settings, rules, customer, redeemKilled] = await Promise.all([
        getOrInitSettings(input.restaurantId),
        getCachedActiveRules(input.restaurantId),
        resolveCustomer(input.restaurantId, input.customer),
        isKillSwitchActive('LOYALTY_REDEMPTION_KILL_SWITCH'),
    ]);

    const enabled = settings.isEnabled !== false;
    const redemptionAllowed = enabled && !redeemKilled;
    const tierMode = settings.tierMode || 'LIFETIME';
    const windowMonths = settings.tierWindowMonths || 12;
    const totalSpend = customer?.totalSpend || 0;

    let tier = enabled ? resolveTierPure(totalSpend, settings.tiers) : undefined;
    let spendNeededToRetain: number | undefined;
    if (enabled && tierMode === 'ROLLING') {
        const rollingSpend = customer
            ? await computeRollingSpend(input.restaurantId, customer._id, windowMonths, input.at)
            : 0;
        const currentTierCfg = customer
            ? settings.tiers.find((t) => t.name === customer.tier)
            : undefined;
        tier = currentTierCfg || resolveTierPure(rollingSpend, settings.tiers);
        if (tier) {
            spendNeededToRetain = Math.max(0, +(tier.minSpend - rollingSpend).toFixed(2));
        }
    }

    const tierDiscountINR =
        enabled && input.applyTierDiscount && tier && tier.discountPercent > 0
            ? +(input.subtotalINR * (tier.discountPercent / 100)).toFixed(2)
            : 0;

    const billAfterOtherDiscountsINR = Math.max(
        0,
        +(input.subtotalINR - input.discountsINR - tierDiscountINR).toFixed(2)
    );

    const maxByBill = redemptionAllowed ? computeMaxRedeemablePoints(billAfterOtherDiscountsINR, settings) : 0;
    const availableBalance = Math.max(0, (customer?.loyaltyPoints || 0) - (customer?.heldPoints || 0));
    let remainingDailyRedeemPoints: number | null = null;
    if (enabled && customer && settings.maxPointsRedeemedPerCustomerPerDay != null && settings.maxPointsRedeemedPerCustomerPerDay > 0) {
        const redeemedToday = await getCustomerPointsRedeemedTodayIST(
            input.restaurantId,
            customer._id,
            input.at,
            null
        );
        remainingDailyRedeemPoints = Math.max(0, settings.maxPointsRedeemedPerCustomerPerDay - redeemedToday);
    }
    const maxRedeemablePoints = redemptionAllowed
        ? Math.min(
              availableBalance,
              maxByBill,
              remainingDailyRedeemPoints !== null ? remainingDailyRedeemPoints : Number.MAX_SAFE_INTEGER
          )
        : 0;

    let redemption: LoyaltyEvaluateOutput['redemption'] = { points: 0, discountINR: 0 };
    if (input.requestedRedeemPoints && input.requestedRedeemPoints > 0) {
        if (!redemptionAllowed) {
            redemption = {
                points: 0,
                discountINR: 0,
                error: redeemKilled
                    ? 'Loyalty points redemption is temporarily paused.'
                    : 'Loyalty program is currently disabled.',
                maxAllowedPoints: 0,
            };
        } else if (remainingDailyRedeemPoints !== null && input.requestedRedeemPoints > remainingDailyRedeemPoints) {
            redemption = {
                points: 0,
                discountINR: 0,
                error: `Daily points redemption limit is ${settings.maxPointsRedeemedPerCustomerPerDay} pts/day (remaining today: ${remainingDailyRedeemPoints} pts)`,
                maxAllowedPoints: maxRedeemablePoints,
            };
        } else {
            const validation = validateRedemptionRequest({
                pointsToRedeem: input.requestedRedeemPoints,
                customerBalance: availableBalance,
                billAfterOtherDiscountsINR,
                settings,
            });
            if ('error' in validation) {
                redemption = {
                    points: 0,
                    discountINR: 0,
                    error: validation.error,
                    ...(validation.maxAllowedPoints !== undefined
                        ? { maxAllowedPoints: validation.maxAllowedPoints }
                        : {}),
                };
            } else {
                redemption = {
                    points: input.requestedRedeemPoints,
                    discountINR: validation.discountINR,
                };
            }
        }
    }

    const walletPaidINR = Number(input.walletPaidINR || 0);
    const earnPointsOnWalletSpend =
        walletPaidINR > 0
            ? (await getOrInitWalletSettings(input.restaurantId)).earnPointsOnWalletSpend !== false
            : true;

    const earnBaseINR = computeEarnBaseINR({
        subtotalINR: input.subtotalINR,
        discountsINR: input.discountsINR + tierDiscountINR + redemption.discountINR,
        taxINR: input.taxINR,
        grandTotalINR: input.grandTotalINR,
        redemptionDiscountINR: redemption.discountINR,
        walletPaidINR,
        earnPointsOnWalletSpend,
        lines: input.lines || [],
        settings,
    });

    const isFirstVisit = input.isFirstVisit ?? !customer;
    const isBirthdayMonth =
        input.isBirthdayMonth ??
        Boolean(customer?.birthdayMonth && customer.birthdayMonth === getISTDateParts(input.at).month);

    const earnPreview = evaluateEarnRulesPure({
        earnBaseINR,
        subtotalINR: input.subtotalINR,
        billAmountINR: input.grandTotalINR,
        settings,
        rules,
        tierConfig: tier,
        segment: customer?.segment,
        branchId: input.branchId,
        channel: input.channel,
        orderType: input.orderType,
        lines: input.lines || [],
        at: input.at,
        isFirstVisit,
        isBirthdayMonth,
    });

    const expiringSoon = await getExpiringSoonForCustomer(
        customer?._id,
        input.restaurantId,
        input.at
    );

    return {
        enabled,
        tier,
        tierMode,
        tierValidUntil: customer?.tierValidUntil || null,
        ...(spendNeededToRetain !== undefined ? { spendNeededToRetain } : {}),
        availableBalance,
        tierDiscountINR,
        maxRedeemablePoints,
        redemptionOtpThresholdPoints: settings.redemptionOtpThresholdPoints ?? null,
        maxPointsRedeemedPerCustomerPerDay: settings.maxPointsRedeemedPerCustomerPerDay ?? null,
        remainingDailyRedeemPoints,
        redemption,
        earnBaseINR,
        earnPreview,
        expiringSoon,
    };
}

function generateReferralCode(length = 8): string {
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    return Array.from({ length }, () => chars[Math.floor(Math.random() * chars.length)]).join('');
}

export async function applyReferralBonuses(params: {
    restaurantId: string;
    newCustomer: ICustomer;
    referredByCode?: string;
    settings?: ILoyaltySettings;
    session?: ClientSession | null;
    at?: Date;
}): Promise<{ applied: boolean; referrerPointsAwarded: number; refereePointsAwarded: number }> {
    const { restaurantId, newCustomer, referredByCode, session, at = new Date() } = params;
    const cleanCode = typeof referredByCode === 'string' ? referredByCode.trim().toUpperCase() : '';
    if (!cleanCode) {
        return { applied: false, referrerPointsAwarded: 0, refereePointsAwarded: 0 };
    }

    const settings = params.settings || (await getOrInitSettings(restaurantId, session));
    if (settings.isEnabled === false) {
        return { applied: false, referrerPointsAwarded: 0, refereePointsAwarded: 0 };
    }

    const referrer = await Customer.findOne({ restaurantId, referralCode: cleanCode }).session(session || null);
    if (!referrer || referrer._id.toString() === newCustomer._id.toString()) {
        return { applied: false, referrerPointsAwarded: 0, refereePointsAwarded: 0 };
    }

    if (!newCustomer.referredBy) {
        await Customer.updateOne(
            { _id: newCustomer._id, restaurantId, referredBy: { $exists: false } },
            { $set: { referredBy: cleanCode } },
            session ? { session } : undefined
        );
        newCustomer.referredBy = cleanCode;
    }

    const expiresAt = computeExpiryDate(settings.expiryMonths, at);
    let referrerPointsAwarded = 0;
    let refereePointsAwarded = 0;

    if (settings.referralBonusPoints > 0) {
        const refRes = await createLotAndCredit({
            customerId: referrer._id,
            restaurantId,
            points: settings.referralBonusPoints,
            txType: 'BONUS',
            lotSource: 'REFERRAL',
            description: `Referral bonus for referring ${newCustomer.phone}`,
            earnedAt: at,
            expiresAt,
            idempotencyKey: `referral:${newCustomer._id.toString()}`,
            session,
        });
        if (!refRes.alreadyApplied) referrerPointsAwarded = refRes.pointsCredited;
    }

    if ((settings.refereeBonusPoints || 0) > 0) {
        const refereeRes = await createLotAndCredit({
            customerId: newCustomer._id,
            restaurantId,
            points: settings.refereeBonusPoints,
            txType: 'BONUS',
            lotSource: 'REFERRAL',
            description: `Welcome referral bonus (code ${cleanCode})`,
            earnedAt: at,
            expiresAt,
            idempotencyKey: `referee:${newCustomer._id.toString()}`,
            session,
        });
        if (!refereeRes.alreadyApplied) {
            refereePointsAwarded = refereeRes.pointsCredited;
            newCustomer.loyaltyPoints = refereeRes.newBalance;
        }
    }

    if (referrerPointsAwarded > 0 || refereePointsAwarded > 0) {
        publishLoyaltyEvent({
            type: 'REFERRAL_REWARDED',
            restaurantId,
            referrerId: referrer._id.toString(),
            refereeId: newCustomer._id.toString(),
            referrerPoints: referrerPointsAwarded,
            refereePoints: refereePointsAwarded,
        });
    }

    return { applied: true, referrerPointsAwarded, refereePointsAwarded };
}

/**
 * Commits customer upsert, optional FIFO redemption, and idempotent earn + LoyaltyLot creation.
 * Returns a LoyaltySnapshot for storage on Invoice.loyaltySnapshot.
 */
export async function commit(
    input: LoyaltyCommitInput,
    session?: ClientSession | null
): Promise<LoyaltySnapshot> {
    const [settings, rules] = await Promise.all([
        getOrInitSettings(input.restaurantId, session),
        getCachedActiveRules(input.restaurantId, session),
    ]);

    const at = input.at || new Date();
    const phone = input.customer?.phone;
    let customer = await resolveCustomer(input.restaurantId, input.customer, session);
    const isFirstVisit = input.isFirstVisit ?? !customer;
    const isExistingCustomer = Boolean(customer);
    const customerBeforeSnapshot = {
        totalVisits: customer ? (customer.totalVisits || 0) : 0,
        totalSpend: customer ? (customer.totalSpend || 0) : 0,
        tier: customer ? (customer.tier || 'BRONZE') : 'BRONZE',
        dob: customer?.dob || input.customerDob || null,
        birthdayMonth: customer?.birthdayMonth || null,
    };

    if (!customer) {
        if (!phone) {
            throw new AppError('Customer phone or id is required for loyalty commit', 400, 'CUSTOMER_REQUIRED');
        }
        let referralCode = generateReferralCode();
        while (await Customer.findOne({ referralCode }).session(session || null)) {
            referralCode = generateReferralCode();
        }
        const [created] = await Customer.create(
            [{
                restaurantId: input.restaurantId,
                phone,
                name: input.customerName || 'Guest',
                firstVisitDate: at,
                lastVisitDate: at,
                totalVisits: 1,
                totalSpend: input.grandTotalINR,
                avgOrderValue: input.grandTotalINR,
                tier: 'BRONZE',
                segment: 'NEW',
                referralCode,
                loyaltyPoints: 0,
                dob: input.customerDob || undefined,
                birthdayMonth: input.customerDob ? getISTDateParts(input.customerDob).month : undefined,
            }],
            session ? { session } : undefined
        );
        customer = created;

        if (input.referredByCode) {
            await applyReferralBonuses({
                restaurantId: input.restaurantId,
                newCustomer: customer,
                referredByCode: input.referredByCode,
                settings,
                session,
                at,
            });
        }
    } else {
        customer.name = input.customerName || customer.name;
        customer.totalVisits += 1;
        customer.totalSpend = +((customer.totalSpend || 0) + input.grandTotalINR).toFixed(2);
        customer.avgOrderValue = +(customer.totalSpend / Math.max(1, customer.totalVisits)).toFixed(2);
        customer.lastVisitDate = at;
        if (input.customerDob) {
            customer.dob = input.customerDob;
            customer.birthdayMonth = getISTDateParts(input.customerDob).month;
        } else if (input.customerDob === null) {
            customer.dob = undefined;
            customer.birthdayMonth = undefined;
        }
    }

    // Update favorite items
    for (const line of input.lines || []) {
        if (!line.menuItemId || !mongoose.Types.ObjectId.isValid(line.menuItemId)) continue;
        const existing = customer.favoriteItems.find(
            (fi) => fi.menuItemId.toString() === line.menuItemId
        );
        if (existing) {
            existing.count += line.quantity;
        } else {
            customer.favoriteItems.push({
                menuItemId: new mongoose.Types.ObjectId(line.menuItemId) as any,
                name: line.name || 'Item',
                count: line.quantity,
            });
        }
    }
    customer.favoriteItems.sort((a, b) => b.count - a.count);
    if (customer.favoriteItems.length > 10) customer.favoriteItems = customer.favoriteItems.slice(0, 10);

    const tierMode = settings.tierMode || 'LIFETIME';
    const windowMonths = settings.tierWindowMonths || 12;
    const graceDays = settings.tierGraceDays ?? 30;
    const prevTierName = customer.tier;
    let tierConfig =
        tierMode === 'ROLLING'
            ? settings.tiers.find((t) => t.name === customer.tier) || resolveTierPure(0, settings.tiers)
            : resolveTierPure(customer.totalSpend, settings.tiers);

    if (tierMode === 'LIFETIME' && tierConfig) {
        if (tierConfig.name !== customer.tier) {
            const prevCfg = settings.tiers.find((t) => t.name === customer.tier);
            customer.tier = tierConfig.name as CustomerTier;
            if (!prevCfg || tierConfig.minSpend > prevCfg.minSpend) {
                customer.tierSince = at;
                TierTransition.create({
                    restaurantId: input.restaurantId,
                    branchId: input.branchId || null,
                    customerId: customer._id,
                    fromTier: prevTierName,
                    toTier: tierConfig.name,
                    direction: 'UPGRADE',
                    date: getISTDateISO(at),
                    at,
                }).catch(() => {});
                publishLoyaltyEvent({
                    type: 'TIER_UPGRADED',
                    restaurantId: input.restaurantId,
                    customerId: customer._id.toString(),
                    from: prevTierName,
                    to: tierConfig.name,
                    reason: 'LIFETIME_SPEND_UPGRADE',
                });
            }
        }
    } else if (tierMode === 'ROLLING' && !customer.tierSince) {
        customer.tierSince = at;
        if (!customer.tierValidUntil) {
            customer.tierValidUntil = computeTierValidUntil(at, windowMonths, graceDays);
        }
    }
    customer.segment = resolveSegmentPure(customer, at);
    if (isExistingCustomer) {
        const $set: Record<string, any> = {
            name: customer.name,
            avgOrderValue: customer.avgOrderValue,
            lastVisitDate: at,
            favoriteItems: customer.favoriteItems,
            tier: customer.tier,
            segment: customer.segment,
        };
        if (customer.tierSince) $set.tierSince = customer.tierSince;
        if (customer.tierValidUntil) $set.tierValidUntil = customer.tierValidUntil;
        const $unset: Record<string, any> = {};
        if (input.customerDob) {
            $set.dob = customer.dob;
            $set.birthdayMonth = customer.birthdayMonth;
        } else if (input.customerDob === null) {
            $unset.dob = 1;
            $unset.birthdayMonth = 1;
        }
        await Customer.updateOne(
            { _id: customer._id, restaurantId: input.restaurantId },
            {
                $set,
                $inc: { totalVisits: 1, totalSpend: +input.grandTotalINR },
                ...(Object.keys($unset).length > 0 ? { $unset } : {}),
            },
            session ? { session } : undefined
        );
    } else {
        await customer.save(session ? { session } : undefined);
    }

    let pointsRedeemed = 0;
    let redemptionDiscountINR = 0;
    let newBalance = customer.loyaltyPoints;

    const tierDiscountINR =
        settings.isEnabled !== false && input.applyTierDiscount && tierConfig && tierConfig.discountPercent > 0
            ? +(input.subtotalINR * (tierConfig.discountPercent / 100)).toFixed(2)
            : 0;

    if (!input.skipRedemption && input.requestedRedeemPoints && input.requestedRedeemPoints > 0) {
        if (await isKillSwitchActive('LOYALTY_REDEMPTION_KILL_SWITCH')) {
            throw new AppError('Loyalty points redemption is temporarily paused', 503, 'LOYALTY_REDEMPTION_KILL_SWITCH');
        }
        if (settings.isEnabled === false) {
            throw new AppError('Loyalty program is currently disabled', 400, 'LOYALTY_DISABLED');
        }
        const capCheck = await assertDailyPointsRedeemCap({
            restaurantId: input.restaurantId,
            customerId: customer._id,
            requestedPoints: input.requestedRedeemPoints,
            settings,
            now: at,
            session,
        });
        if (capCheck.error) {
            throw new AppError(capCheck.error, 400, 'DAILY_REDEEM_CAP_EXCEEDED');
        }

        const billAfterOtherDiscountsINR = Math.max(
            0,
            +(input.subtotalINR - input.discountsINR - tierDiscountINR).toFixed(2)
        );
        const validation = validateRedemptionRequest({
            pointsToRedeem: input.requestedRedeemPoints,
            customerBalance: customer.loyaltyPoints,
            billAfterOtherDiscountsINR,
            settings,
        });
        if ('error' in validation) {
            throw new AppError(validation.error, 400, 'REDEMPTION_FAILED');
        }

        const consumeRes = await consumeLotsFIFO({
            customerId: customer._id,
            restaurantId: input.restaurantId,
            pointsToRedeem: input.requestedRedeemPoints,
            pointsPerRupeeRedemption: settings.pointsPerRupeeRedemption,
            expiryMonths: settings.expiryMonths,
            orderId: input.orderId,
            idempotencyKey: `redeem:${input.orderId}`,
            session,
            now: at,
        });
        if ('error' in consumeRes) {
            throw new AppError(consumeRes.error, 400, 'REDEMPTION_FAILED');
        }
        pointsRedeemed = input.requestedRedeemPoints;
        redemptionDiscountINR = consumeRes.discountINR;
        newBalance = consumeRes.newBalance;

        if (!consumeRes.alreadyApplied) {
            publishLoyaltyEvent({
                type: 'POINTS_REDEEMED',
                restaurantId: input.restaurantId,
                customerId: customer._id.toString(),
                orderId: input.orderId,
                points: pointsRedeemed,
                discountINR: redemptionDiscountINR,
                newBalance,
            });
        }
    }

    const commitWalletPaidINR = Number(input.walletPaidINR || 0);
    const commitEarnWallet =
        commitWalletPaidINR > 0
            ? (await getOrInitWalletSettings(input.restaurantId, session)).earnPointsOnWalletSpend !== false
            : true;

    const earnBaseINR = computeEarnBaseINR({
        subtotalINR: input.subtotalINR,
        discountsINR: input.discountsINR + tierDiscountINR + redemptionDiscountINR,
        taxINR: input.taxINR,
        grandTotalINR: input.grandTotalINR,
        redemptionDiscountINR,
        walletPaidINR: commitWalletPaidINR,
        earnPointsOnWalletSpend: commitEarnWallet,
        lines: input.lines || [],
        settings,
    });

    if (tierMode === 'ROLLING') {
        const qualifyingAmount =
            settings.tierQualifiesOn === 'EARN_BASE' ? earnBaseINR : input.grandTotalINR;
        await recordSpendEntry({
            restaurantId: input.restaurantId,
            customerId: customer._id,
            orderId: input.orderId,
            amountINR: qualifyingAmount,
            at,
            session,
        });
        const rollingSpend = await computeRollingSpend(
            input.restaurantId,
            customer._id,
            windowMonths,
            at,
            session
        );
        const qualifiedTier = resolveTierPure(rollingSpend, settings.tiers);
        const currentMinSpend = tierConfig?.minSpend || 0;
        let customerTierDirty = false;
        if (qualifiedTier && qualifiedTier.minSpend > currentMinSpend) {
            const fromTier = customer.tier;
            customer.tier = qualifiedTier.name as CustomerTier;
            customer.tierSince = at;
            customer.tierValidUntil = computeTierValidUntil(at, windowMonths, graceDays);
            tierConfig = qualifiedTier;
            customerTierDirty = true;
            TierTransition.create({
                restaurantId: input.restaurantId,
                branchId: input.branchId || null,
                customerId: customer._id,
                fromTier,
                toTier: qualifiedTier.name,
                direction: 'UPGRADE',
                date: getISTDateISO(at),
                at,
            }).catch(() => {});
            publishLoyaltyEvent({
                type: 'TIER_UPGRADED',
                restaurantId: input.restaurantId,
                customerId: customer._id.toString(),
                from: fromTier,
                to: qualifiedTier.name,
                reason: 'ROLLING_SPEND_UPGRADE',
            });
        } else if (rollingSpend >= currentMinSpend) {
            customer.tierValidUntil = computeTierValidUntil(at, windowMonths, graceDays);
            if (!customer.tierSince) customer.tierSince = at;
            customerTierDirty = true;
        }
        if (customerTierDirty) {
            await Customer.updateOne(
                { _id: customer._id, restaurantId: input.restaurantId },
                {
                    $set: {
                        tier: customer.tier,
                        ...(customer.tierSince ? { tierSince: customer.tierSince } : {}),
                        ...(customer.tierValidUntil ? { tierValidUntil: customer.tierValidUntil } : {}),
                    },
                },
                session ? { session } : undefined
            );
        }
    }

    const isBirthdayMonth =
        input.isBirthdayMonth ??
        Boolean(customer.birthdayMonth && customer.birthdayMonth === getISTDateParts(at).month);

    const earnResult = evaluateEarnRulesPure({
        earnBaseINR,
        subtotalINR: input.subtotalINR,
        billAmountINR: input.grandTotalINR,
        settings,
        rules,
        tierConfig,
        segment: customer.segment,
        branchId: input.branchId,
        channel: input.channel,
        orderType: input.orderType,
        lines: input.lines || [],
        at,
        isFirstVisit,
        isBirthdayMonth,
    });

    let pointsEarned = 0;
    const revSuffix = typeof input.revision === 'number' && input.revision > 0 ? `:rev${input.revision}` : '';

    if (earnResult.totalPoints > 0 && settings.isEnabled !== false) {
        const expiresAt = computeExpiryDate(settings.expiryMonths, at);
        const creditRes = await createLotAndCredit({
            customerId: customer._id,
            restaurantId: input.restaurantId,
            points: earnResult.totalPoints,
            txType: isFirstVisit && settings.firstVisitBonusPoints > 0 ? 'BONUS' : 'EARNED',
            lotSource: isFirstVisit && settings.firstVisitBonusPoints > 0 ? 'BONUS' : 'EARN',
            description: isFirstVisit
                ? `Welcome bonus + ₹${input.grandTotalINR} spend`
                : `Earned for ₹${input.grandTotalINR} spend`,
            orderId: input.orderId,
            earnedAt: at,
            expiresAt,
            idempotencyKey: `earn:${input.orderId}${revSuffix}`,
            session,
        });
        pointsEarned = creditRes.pointsCredited;
        newBalance = creditRes.newBalance;

        if (!creditRes.alreadyApplied) {
            publishLoyaltyEvent({
                type: 'POINTS_EARNED',
                restaurantId: input.restaurantId,
                customerId: customer._id.toString(),
                orderId: input.orderId,
                points: pointsEarned,
                newBalance,
            });
            if (isFirstVisit) {
                publishLoyaltyEvent({
                    type: 'FIRST_VISIT',
                    restaurantId: input.restaurantId,
                    customerId: customer._id.toString(),
                    orderId: input.orderId,
                });
            }
        }
    }

    if (!session && (!input.revision || input.revision === 0)) {
        const { attemptPostCommitAwardsWithRetry } = await import('../rewardEngine/awardsQueue');
        const orderDocForCreatedAt = mongoose.Types.ObjectId.isValid(input.orderId)
            ? await Order.findById(input.orderId).select('createdAt').lean()
            : null;
        await attemptPostCommitAwardsWithRetry({
            restaurantId: input.restaurantId,
            orderId: input.orderId,
            customerId: customer._id.toString(),
            branchId: input.branchId,
            channel: input.channel,
            orderType: input.orderType,
            subtotalINR: input.subtotalINR,
            grandTotalINR: input.grandTotalINR,
            lines: (input.lines || []).map((l) => ({
                menuItemId: l.menuItemId,
                categoryId: l.categoryId,
                name: l.name,
                quantity: l.quantity,
                lineTotalINR: l.lineTotalINR,
            })),
            customerBefore: customerBeforeSnapshot,
            customerAfter: {
                totalVisits: customer.totalVisits || 0,
                totalSpend: customer.totalSpend || 0,
                tier: customer.tier || 'BRONZE',
                dob: customer.dob || null,
                birthdayMonth: customer.birthdayMonth || null,
            },
            orderCreatedAt: (orderDocForCreatedAt as any)?.createdAt
                ? new Date((orderDocForCreatedAt as any).createdAt).toISOString()
                : at.toISOString(),
            at: at.toISOString(),
        });
    }

    return {
        engineVersion: ENGINE_VERSION,
        tier: tierConfig?.name || customer.tier,
        pointsEarned,
        pointsRedeemed,
        redemptionDiscountINR,
        tierDiscountINR,
        earnBaseINR,
        rulesApplied: earnResult.breakdown.map((b) => ({
            ...(b.ruleId ? { ruleId: b.ruleId } : {}),
            name: b.name,
            effect: b.effect,
            points: b.points,
        })),
        newBalance,
        customerId: customer._id.toString(),
        customerName: customer.name,
        segment: customer.segment,
    };
}

/**
 * Reverses loyalty transactions (EARNED/BONUS/REDEEMED) for an order, updates/restores lots,
 * and adjusts Customer totalSpend/totalVisits/tier/segment.
 */
export async function reverse(
    orderId: string,
    restaurantId: string,
    reason: string,
    session?: ClientSession | null
): Promise<{ reversedCount: number; netPointsDelta: number }> {
    if (!mongoose.Types.ObjectId.isValid(orderId)) {
        return { reversedCount: 0, netPointsDelta: 0 };
    }

    const orderObjectId = new mongoose.Types.ObjectId(orderId);
    const txs = await LoyaltyTransaction.find({
        orderId: orderObjectId,
        restaurantId,
        type: { $in: ['EARNED', 'BONUS', 'REDEEMED'] },
    })
        .sort({ createdAt: 1 })
        .session(session || null);

    if (txs.length === 0) {
        return { reversedCount: 0, netPointsDelta: 0 };
    }

    let reversedCount = 0;
    let netPointsDelta = 0;
    const customerIds = new Set<string>();

    for (const tx of txs) {
        const res = await reverseTransactionAndLot({
            tx,
            restaurantId,
            reason,
            session,
        });
        if (res.reversed) {
            reversedCount += 1;
            netPointsDelta += res.delta;
            customerIds.add(tx.customerId.toString());
        }
    }

    if (reversedCount > 0) {
        await reverseSpendEntry(restaurantId, orderId, session);
        const { reverseStampsForOrder } = await import('../rewardEngine/stamps');
        await reverseStampsForOrder({ restaurantId, orderId, reason }).catch((err) => {
            console.error('[Stamps] Order reversal failed:', err);
        });
        const order = await Order.findOne({ _id: orderObjectId, restaurantId })
            .select('totalAmountINR')
            .session(session || null);
        const orderAmount = Number(order?.totalAmountINR || 0);
        const settings = await getOrInitSettings(restaurantId, session);

        for (const cid of Array.from(customerIds)) {
            const cust = await Customer.findOne({ _id: cid, restaurantId }).session(session || null);
            if (!cust) continue;
            cust.totalVisits = Math.max(0, (cust.totalVisits || 0) - 1);
            cust.totalSpend = Math.max(0, +((cust.totalSpend || 0) - orderAmount).toFixed(2));
            cust.avgOrderValue =
                cust.totalVisits > 0 ? +(cust.totalSpend / cust.totalVisits).toFixed(2) : 0;
            if ((settings.tierMode || 'LIFETIME') !== 'ROLLING') {
                cust.tier = (resolveTierPure(cust.totalSpend, settings.tiers)?.name || cust.tier) as CustomerTier;
            }
            cust.segment = resolveSegmentPure(cust);
            await cust.save(session ? { session } : undefined);
        }
    }

    if (!session) {
        import('../messaging/attribution')
            .then(({ reverseAttributionForOrder }) =>
                reverseAttributionForOrder({
                    restaurantId,
                    orderId: orderObjectId.toString(),
                })
            )
            .catch(() => {});
    }

    return { reversedCount, netPointsDelta };
}

/**
 * Recomputes loyalty earn for an edited invoice using revision-based idempotency keys.
 * Rejects edits where the new total is lower than the redemption discount already given.
 */
export async function recomputeForInvoice(
    invoiceId: string,
    restaurantId: string,
    params: {
        oldGrandTotalINR: number;
        newSubtotalINR: number;
        newDiscountsINR: number;
        newTaxINR: number;
        newGrandTotalINR: number;
        lines: LoyaltyCommitInput['lines'];
        revision: number;
    },
    session?: ClientSession | null
): Promise<LoyaltySnapshot | null> {
    const invoice = await Invoice.findOne({ _id: invoiceId, restaurantId }).session(session || null);
    if (!invoice || !invoice.customerPhone) return null;

    const priorRedeemDiscount = invoice.loyaltySnapshot?.redemptionDiscountINR || 0;
    if (priorRedeemDiscount > 0 && params.newGrandTotalINR < priorRedeemDiscount) {
        throw new AppError(
            `Edited invoice total (₹${params.newGrandTotalINR}) cannot be less than loyalty redemption discount already applied (₹${priorRedeemDiscount})`,
            400,
            'EDIT_BELOW_REDEMPTION'
        );
    }

    const orderIdStr = invoice.orderId.toString();
    const customer = await Customer.findByPhone(restaurantId, invoice.customerPhone);
    if (!customer) return null;

    const settings = await getOrInitSettings(restaurantId, session);
    const rules = await getCachedActiveRules(restaurantId, session);

    // Reverse prior EARNED/BONUS txs for this order using revision-scoped idempotency keys
    const earnTxs = await LoyaltyTransaction.find({
        orderId: invoice.orderId,
        restaurantId,
        type: { $in: ['EARNED', 'BONUS'] },
    })
        .sort({ createdAt: 1 })
        .session(session || null);

    for (const tx of earnTxs) {
        await reverseTransactionAndLot({
            tx,
            restaurantId,
            reason: `Invoice edit rev ${params.revision}`,
            reverseKey: `reverse:${tx._id.toString()}:rev${params.revision}`,
            session,
        });
    }

    // Adjust customer totalSpend by delta (never double-counting visit) and recompute segment
    const spendDelta = +(params.newGrandTotalINR - params.oldGrandTotalINR).toFixed(2);
    customer.totalSpend = Math.max(0, +((customer.totalSpend || 0) + spendDelta).toFixed(2));
    customer.avgOrderValue =
        customer.totalVisits > 0 ? +(customer.totalSpend / customer.totalVisits).toFixed(2) : 0;
    customer.segment = resolveSegmentPure(customer);
    await customer.save(session ? { session } : undefined);

    const tierConfig = resolveTierPure(customer.totalSpend, settings.tiers);
    const editWalletPaidINR = Number(invoice.walletPaidINR || 0);
    const editEarnWallet =
        editWalletPaidINR > 0
            ? (await getOrInitWalletSettings(restaurantId, session)).earnPointsOnWalletSpend !== false
            : true;
    const earnBaseINR = computeEarnBaseINR({
        subtotalINR: params.newSubtotalINR,
        discountsINR: params.newDiscountsINR,
        taxINR: params.newTaxINR,
        grandTotalINR: params.newGrandTotalINR,
        redemptionDiscountINR: priorRedeemDiscount,
        walletPaidINR: editWalletPaidINR,
        earnPointsOnWalletSpend: editEarnWallet,
        lines: params.lines,
        settings,
    });

    if ((settings.tierMode || 'LIFETIME') === 'ROLLING') {
        const qualifyingAmount =
            settings.tierQualifiesOn === 'EARN_BASE' ? earnBaseINR : params.newGrandTotalINR;
        await updateSpendEntryAmount(restaurantId, orderIdStr, qualifyingAmount, session);
    }

    const at = new Date();
    const earnResult = evaluateEarnRulesPure({
        earnBaseINR,
        subtotalINR: params.newSubtotalINR,
        billAmountINR: params.newGrandTotalINR,
        settings,
        rules,
        tierConfig,
        segment: customer.segment,
        branchId: invoice.branchId?.toString(),
        channel: 'POS',
        orderType: invoice.orderType || 'DINE_IN',
        lines: params.lines,
        at,
        isFirstVisit: false,
        isBirthdayMonth: Boolean(customer.birthdayMonth && customer.birthdayMonth === getISTDateParts(at).month),
    });

    let pointsEarned = 0;
    let newBalance = customer.loyaltyPoints;
    if (earnResult.totalPoints > 0 && settings.isEnabled !== false) {
        const creditRes = await createLotAndCredit({
            customerId: customer._id,
            restaurantId,
            points: earnResult.totalPoints,
            txType: 'EARNED',
            lotSource: 'EARN',
            description: `Recomputed earn for edited invoice ${invoice.invoiceNumber} (rev ${params.revision})`,
            orderId: orderIdStr,
            earnedAt: at,
            expiresAt: computeExpiryDate(settings.expiryMonths, at),
            idempotencyKey: `earn:${orderIdStr}:rev${params.revision}`,
            session,
        });
        pointsEarned = creditRes.pointsCredited;
        newBalance = creditRes.newBalance;
    }

    const snapshot: LoyaltySnapshot = {
        engineVersion: ENGINE_VERSION,
        tier: tierConfig?.name || customer.tier,
        pointsEarned,
        pointsRedeemed: invoice.loyaltySnapshot?.pointsRedeemed || 0,
        redemptionDiscountINR: priorRedeemDiscount,
        tierDiscountINR: invoice.loyaltySnapshot?.tierDiscountINR || 0,
        earnBaseINR,
        rulesApplied: earnResult.breakdown.map((b) => ({
            ...(b.ruleId ? { ruleId: b.ruleId } : {}),
            name: b.name,
            effect: b.effect,
            points: b.points,
        })),
        newBalance,
        customerId: customer._id.toString(),
        customerName: customer.name,
        segment: customer.segment,
    };

    invoice.loyaltySnapshot = snapshot as any;
    await invoice.save(session ? { session } : undefined);

    if (!session) {
        const { reverseStampsForOrder, processStampsForOrder } = await import('../rewardEngine/stamps');
        await reverseStampsForOrder({
            restaurantId,
            orderId: orderIdStr,
            reason: `Invoice edit rev ${params.revision}`,
        }).catch(() => {});
        await processStampsForOrder({
            restaurantId,
            orderId: orderIdStr,
            customerId: customer._id.toString(),
            branchId: invoice.branchId?.toString(),
            channel: 'POS',
            orderType: invoice.orderType || 'DINE_IN',
            subtotalINR: params.newSubtotalINR,
            grandTotalINR: params.newGrandTotalINR,
            lines: (params.lines || []).map((l) => ({
                menuItemId: l.menuItemId,
                categoryId: l.categoryId,
                name: l.name,
                quantity: l.quantity,
                lineTotalINR: l.lineTotalINR,
            })),
            at,
        }).catch(() => {});
    }

    return snapshot;
}

export async function getExpiringPointsReport(
    restaurantId: string,
    days = 30,
    now: Date = new Date(),
    customerIds?: mongoose.Types.ObjectId[] | null
): Promise<{
    days: number;
    totalExpiringPoints: number;
    customerCount: number;
    customers: { customerId: string; name: string; phone: string; expiringPoints: number; soonestExpiry: Date }[];
}> {
    if (customerIds && customerIds.length === 0) {
        return { days, totalExpiringPoints: 0, customerCount: 0, customers: [] };
    }
    const horizon = new Date(now.getTime() + days * 24 * 60 * 60 * 1000);
    const lots = await LoyaltyLot.find({
        restaurantId,
        status: 'ACTIVE',
        pointsRemaining: { $gt: 0 },
        expiresAt: { $ne: null, $lte: horizon },
        ...(customerIds ? { customerId: { $in: customerIds } } : {}),
    })
        .select('customerId pointsRemaining expiresAt')
        .lean();

    if (lots.length === 0) {
        return { days, totalExpiringPoints: 0, customerCount: 0, customers: [] };
    }

    const byCustomer = new Map<string, { points: number; soonest: Date }>();
    for (const lot of lots) {
        const cid = lot.customerId.toString();
        const exp = new Date(lot.expiresAt as Date);
        const cur = byCustomer.get(cid);
        if (!cur) {
            byCustomer.set(cid, { points: lot.pointsRemaining, soonest: exp });
        } else {
            cur.points += lot.pointsRemaining;
            if (exp < cur.soonest) cur.soonest = exp;
        }
    }

    const custDocs = decryptCustomerList(
        await Customer.find({
            _id: { $in: Array.from(byCustomer.keys()) },
            restaurantId,
        }).select(withEncryptedPhoneSelect('name phone'))
    );
    const custMap = new Map(custDocs.map((c) => [c._id.toString(), c]));

    const rows = Array.from(byCustomer.entries()).map(([cid, info]) => {
        const c = custMap.get(cid);
        return {
            customerId: cid,
            name: c?.name || 'Guest',
            phone: c?.phone || '',
            expiringPoints: info.points,
            soonestExpiry: info.soonest,
        };
    });

    rows.sort((a, b) => a.soonestExpiry.getTime() - b.soonestExpiry.getTime());
    const totalExpiringPoints = rows.reduce((s, r) => s + r.expiringPoints, 0);

    return {
        days,
        totalExpiringPoints,
        customerCount: rows.length,
        customers: rows,
    };
}

/**
 * Manual loyalty points adjustment (+/-) with mandatory reason, per-call cap,
 * idempotency key, and FIFO lot handling.
 */
export async function adjust(params: {
    restaurantId: string;
    customerId: string;
    points: number;
    reason: string;
    actorUserId: string;
    idempotencyKey: string;
    session?: ClientSession | null;
}): Promise<{
    pointsAdjusted: number;
    newBalance: number;
    alreadyApplied?: boolean;
}> {
    const cleanReason = typeof params.reason === 'string' ? params.reason.trim() : '';
    if (cleanReason.length < 5) {
        throw new AppError('Adjustment reason must be at least 5 characters', 400, 'INVALID_REASON');
    }
    if (!Number.isInteger(params.points) || params.points === 0) {
        throw new AppError('Adjustment points must be a non-zero integer', 400, 'INVALID_POINTS');
    }
    const cleanKey = typeof params.idempotencyKey === 'string' ? params.idempotencyKey.trim() : '';
    if (!cleanKey) {
        throw new AppError('idempotencyKey is required', 400, 'IDEMPOTENCY_KEY_REQUIRED');
    }
    if (!mongoose.Types.ObjectId.isValid(params.customerId)) {
        throw new AppError('Invalid customerId', 400, 'INVALID_CUSTOMER_ID');
    }

    const settings = await getOrInitSettings(params.restaurantId, params.session);
    const maxCap = settings.maxManualAdjustmentPoints ?? 5000;
    if (Math.abs(params.points) > maxCap) {
        throw new AppError(
            `Manual adjustment cannot exceed ${maxCap} points per call`,
            400,
            'ADJUSTMENT_CAP_EXCEEDED'
        );
    }

    const now = new Date();
    const scopedKey = `adjust:${params.restaurantId}:${cleanKey}`;

    const runAdjust = async (txSession: ClientSession | null) => {
        if (params.points > 0) {
            const res = await createLotAndCredit({
                customerId: params.customerId,
                restaurantId: params.restaurantId,
                points: params.points,
                txType: 'ADJUSTMENT',
                lotSource: 'ADJUSTMENT',
                description: `Manual adjustment (+${params.points}): ${cleanReason}`,
                earnedAt: now,
                expiresAt: computeExpiryDate(settings.expiryMonths, now),
                idempotencyKey: scopedKey,
                actorUserId: params.actorUserId,
                reason: cleanReason,
                session: txSession,
            });
            return {
                pointsAdjusted: res.pointsCredited,
                newBalance: res.newBalance,
                alreadyApplied: res.alreadyApplied,
            };
        }

        const absPoints = Math.abs(params.points);
        const cust = await Customer.findOne({ _id: params.customerId, restaurantId: params.restaurantId })
            .select('loyaltyPoints heldPoints')
            .session(txSession || null);
        if (!cust) {
            throw new AppError('Customer not found', 404, 'CUSTOMER_NOT_FOUND');
        }
        const available = Math.max(0, (cust.loyaltyPoints || 0) - (cust.heldPoints || 0));
        if (available < absPoints) {
            throw new AppError(
                `Insufficient available points (available: ${available})`,
                400,
                'INSUFFICIENT_POINTS'
            );
        }

        const consumeRes = await consumeLotsFIFO({
            customerId: params.customerId,
            restaurantId: params.restaurantId,
            pointsToRedeem: absPoints,
            pointsPerRupeeRedemption: settings.pointsPerRupeeRedemption,
            expiryMonths: settings.expiryMonths,
            idempotencyKey: scopedKey,
            txType: 'ADJUSTMENT',
            description: `Manual adjustment (-${absPoints}): ${cleanReason}`,
            actorUserId: params.actorUserId,
            reason: cleanReason,
            session: txSession,
            now,
        });
        if ('error' in consumeRes) {
            throw new AppError(consumeRes.error, 400, 'ADJUSTMENT_DEBIT_FAILED');
        }
        return {
            pointsAdjusted: -absPoints,
            newBalance: consumeRes.newBalance,
            alreadyApplied: consumeRes.alreadyApplied,
        };
    };

    if (params.session !== undefined) {
        return runAdjust(params.session);
    }
    return runInTransaction((txSession) => runAdjust(txSession));
}

export {
    applyRollingModeSwitchCushion,
    backfillMissingLots,
    computeExpiryDate,
    computeRollingSpend,
    computeTierValidUntil,
    consumeLotsFIFO,
    createLotAndCredit,
    ensureLotsForCustomer,
    expireDueLots,
    processRollingTierDowngrades,
    verifyCustomerBalanceMatchesLots,
};
