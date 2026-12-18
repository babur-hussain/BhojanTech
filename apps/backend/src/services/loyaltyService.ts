import mongoose, { ClientSession } from 'mongoose';
import { Customer, ICustomer, CustomerTier } from '../models/Customer';
import { ILoyaltySettings, ITierConfig } from '../models/LoyaltySettings';
import { LoyaltyTxType } from '../models/LoyaltyTransaction';
import { LoyaltyLotSource } from '../models/LoyaltyLot';
import {
    applyReferralBonuses,
    assertDailyPointsRedeemCap,
    commit,
    computeExpiryDate,
    computeMaxRedeemablePoints,
    consumeLotsFIFO,
    createLotAndCredit,
    expireDueLots,
    getOrInitSettings,
    resolveSegmentPure,
    reverse as reverseEngine,
    validateRedemptionRequest,
} from './loyaltyEngine';
import { evaluateEarnRulesPure, resolveTierPure } from './loyaltyEngine/rules';
import { getISTDateParts } from '../utils/istDate';

// Thin compatibility wrappers delegating all money movement and calculations to LoyaltyEngine.

export {
    applyReferralBonuses,
    computeMaxRedeemablePoints,
    getOrInitSettings,
    validateRedemptionRequest,
};

export function resolveTier(totalSpend: number, tiers: ITierConfig[]): ITierConfig {
    return resolveTierPure(totalSpend, tiers) || tiers[tiers.length - 1];
}

export function resolveSegment(customer: {
    totalVisits: number;
    totalSpend: number;
    lastVisitDate: Date;
    firstVisitDate: Date;
}) {
    return resolveSegmentPure(customer);
}

export function calculatePointsToEarn(
    amountINR: number,
    settings: ILoyaltySettings,
    options: {
        isFirstVisit?: boolean;
        isBirthdayMonth?: boolean;
        visitDate?: Date;
    } = {}
): { basePoints: number; bonusPoints: number; multiplier: number; totalPoints: number } {
    if (settings.isEnabled === false) {
        return { basePoints: 0, bonusPoints: 0, multiplier: 1, totalPoints: 0 };
    }
    const at = options.visitDate || new Date();
    const result = evaluateEarnRulesPure({
        earnBaseINR: amountINR,
        subtotalINR: amountINR,
        billAmountINR: amountINR,
        settings,
        rules: [],
        channel: 'POS',
        orderType: 'DINE_IN',
        lines: [],
        at,
        isFirstVisit: Boolean(options.isFirstVisit),
        isBirthdayMonth: Boolean(options.isBirthdayMonth),
    });

    const festMult = (settings.festivalOffers || [])
        .filter((f) => at >= new Date(f.from) && at <= new Date(f.to))
        .reduce((m, f) => Math.max(m, f.multiplier), 1);
    const bdayMult = options.isBirthdayMonth ? settings.birthdayMultiplier : 1;
    const multiplier = Math.max(1, festMult, bdayMult);

    return {
        basePoints: result.basePoints,
        bonusPoints: result.bonusPoints,
        multiplier,
        totalPoints: result.totalPoints,
    };
}

export function applyTierDiscount(
    subtotalINR: number,
    tier: ITierConfig | undefined,
    settings?: Pick<ILoyaltySettings, 'isEnabled'>
): number {
    if (settings && settings.isEnabled === false) return 0;
    if (!tier || tier.discountPercent === 0) return 0;
    return +(subtotalINR * (tier.discountPercent / 100)).toFixed(2);
}

export async function creditLoyaltyPoints(params: {
    customerId: string | mongoose.Types.ObjectId;
    restaurantId: string | mongoose.Types.ObjectId;
    points: number;
    type: LoyaltyTxType;
    description: string;
    orderId?: string | mongoose.Types.ObjectId;
    expiresAt?: Date;
    idempotencyKey?: string;
    session?: ClientSession | null;
}) {
    const lotSource: LoyaltyLotSource =
        params.type === 'APOLOGY_BONUS'
            ? 'APOLOGY'
            : params.type === 'BONUS'
              ? 'BONUS'
              : params.type === 'REVERSAL'
                ? 'RESTORED'
                : 'EARN';
    return createLotAndCredit({
        customerId: params.customerId,
        restaurantId: params.restaurantId,
        points: params.points,
        txType: params.type,
        lotSource,
        description: params.description,
        orderId: params.orderId,
        expiresAt: params.expiresAt ?? null,
        idempotencyKey: params.idempotencyKey,
        session: params.session,
    });
}

export async function upsertCustomer(
    restaurantId: string,
    phone: string,
    name: string,
    amountPaid: number,
    orderId: string,
    orderItems: { name: string; menuItemId: string; quantity: number }[],
    referredByCode?: string,
    dob?: Date | null,
    session?: ClientSession | null
): Promise<{
    customer: ICustomer;
    isFirstVisit: boolean;
    isBirthdayMonth: boolean;
    tierConfig: ITierConfig | undefined;
    settings: ILoyaltySettings;
}> {
    const settings = await getOrInitSettings(restaurantId, session);
    const existing = await Customer.findByPhone(restaurantId, phone);
    const isFirstVisit = !existing;
    const now = new Date();

    const snap = await commit(
        {
            restaurantId,
            customer: { phone },
            customerName: name,
            customerDob: dob,
            referredByCode,
            orderId,
            channel: 'POS',
            orderType: 'DINE_IN',
            lines: orderItems.map((i) => ({
                menuItemId: i.menuItemId,
                name: i.name,
                quantity: i.quantity,
                lineTotalINR: 0,
            })),
            subtotalINR: amountPaid,
            discountsINR: 0,
            taxINR: 0,
            grandTotalINR: amountPaid,
            at: now,
            isFirstVisit,
            skipRedemption: true,
        },
        session
    );

    const customer = (await Customer.findOne({ _id: snap.customerId, restaurantId }).session(session || null))!;
    const tierConfig = resolveTier(customer.totalSpend, settings.tiers);
    const isBirthdayMonth = !!(customer.birthdayMonth && customer.birthdayMonth === getISTDateParts(now).month);
    return { customer, isFirstVisit, isBirthdayMonth, tierConfig, settings };
}

export async function earnPoints(
    customer: ICustomer,
    amountINR: number,
    orderId: string,
    settings: ILoyaltySettings,
    isFirstVisit: boolean,
    isBirthdayMonth: boolean,
    session?: ClientSession | null
): Promise<{ pointsEarned: number; newBalance: number; alreadyApplied?: boolean }> {
    if (settings.isEnabled === false) {
        return { pointsEarned: 0, newBalance: customer.loyaltyPoints };
    }
    const { totalPoints } = calculatePointsToEarn(amountINR, settings, {
        isFirstVisit,
        isBirthdayMonth,
    });
    if (totalPoints <= 0) {
        return { pointsEarned: 0, newBalance: customer.loyaltyPoints };
    }
    const res = await createLotAndCredit({
        customerId: customer._id,
        restaurantId: customer.restaurantId,
        points: totalPoints,
        txType: isFirstVisit && settings.firstVisitBonusPoints > 0 ? 'BONUS' : 'EARNED',
        lotSource: isFirstVisit && settings.firstVisitBonusPoints > 0 ? 'BONUS' : 'EARN',
        description: isFirstVisit
            ? `Welcome bonus + ₹${amountINR} spend`
            : `Earned for ₹${amountINR} spend`,
        orderId,
        expiresAt: computeExpiryDate(settings.expiryMonths),
        idempotencyKey: `earn:${orderId}`,
        session,
    });
    customer.loyaltyPoints = res.newBalance;
    return {
        pointsEarned: res.pointsCredited,
        newBalance: res.newBalance,
        ...(res.alreadyApplied ? { alreadyApplied: true } : {}),
    };
}

export async function redeemPoints(
    customerId: string,
    restaurantId: string,
    pointsToRedeem: number,
    orderId: string,
    settings: ILoyaltySettings,
    options: {
        billAfterOtherDiscountsINR?: number;
        idempotencyKey?: string;
        session?: ClientSession | null;
    } = {}
): Promise<{ discountINR: number; newBalance: number; alreadyApplied?: boolean } | { error: string; maxAllowedPoints?: number }> {
    const cust = await Customer.findOne({ _id: customerId, restaurantId })
        .select('loyaltyPoints heldPoints')
        .session(options.session || null);
    if (!cust) return { error: 'Customer not found' };

    const availableBalance = Math.max(0, (cust.loyaltyPoints || 0) - (cust.heldPoints || 0));
    const validation = validateRedemptionRequest({
        pointsToRedeem,
        customerBalance: availableBalance,
        billAfterOtherDiscountsINR: options.billAfterOtherDiscountsINR,
        settings,
    });
    if ('error' in validation) return validation;

    const capCheck = await assertDailyPointsRedeemCap({
        restaurantId,
        customerId,
        requestedPoints: pointsToRedeem,
        settings,
        session: options.session,
    });
    if (capCheck.error) {
        return {
            error: capCheck.error,
            maxAllowedPoints: capCheck.remainingDailyCap ?? 0,
        };
    }

    return consumeLotsFIFO({
        customerId,
        restaurantId,
        pointsToRedeem,
        pointsPerRupeeRedemption: settings.pointsPerRupeeRedemption,
        expiryMonths: settings.expiryMonths,
        orderId,
        idempotencyKey: options.idempotencyKey ?? (orderId ? `redeem:${orderId}` : undefined),
        session: options.session,
    });
}

export async function compensateRedemptionDebit(params: {
    customerId: string;
    restaurantId: string;
    points: number;
    orderId: string;
}): Promise<void> {
    await createLotAndCredit({
        customerId: params.customerId,
        restaurantId: params.restaurantId,
        points: params.points,
        txType: 'REVERSAL',
        lotSource: 'RESTORED',
        description: `Compensating credit after failed checkout for order ${params.orderId}`,
        orderId: params.orderId,
        expiresAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
        idempotencyKey: `compensate:redeem:${params.orderId}`,
    });
}

export async function reverseLoyaltyForOrder(
    orderId: string,
    restaurantId: string,
    reason: string,
    session?: ClientSession | null
): Promise<{ reversedCount: number; netPointsDelta: number }> {
    return reverseEngine(orderId, restaurantId, reason, session);
}

export async function expireOldPoints(): Promise<{ expiredLots: number; expiredPoints: number }> {
    return expireDueLots(new Date());
}
