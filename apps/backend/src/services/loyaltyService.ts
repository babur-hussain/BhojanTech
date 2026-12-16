import mongoose, { ClientSession } from 'mongoose';
import { Customer, ICustomer, CustomerTier, CustomerSegment } from '../models/Customer';
import { LoyaltySettings, ILoyaltySettings, ITierConfig } from '../models/LoyaltySettings';
import { LoyaltyTransaction, LoyaltyTxType } from '../models/LoyaltyTransaction';
import { Order } from '../models/Order';
import { getISTDateISO } from '../utils/istDate';

function generateReferralCode(length = 8): string {
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    return Array.from({ length }, () => chars[Math.floor(Math.random() * chars.length)]).join('');
}

function isDuplicateKeyError(err: any): boolean {
    return err?.code === 11000 || err?.code === 11001;
}

// ─── Tier resolution ─────────────────────────────────────────────────────────

export function resolveTier(totalSpend: number, tiers: ITierConfig[]): ITierConfig {
    const sorted = [...tiers].sort((a, b) => b.minSpend - a.minSpend);
    return sorted.find((t) => totalSpend >= t.minSpend) || sorted[sorted.length - 1];
}

// ─── Segment resolution ──────────────────────────────────────────────────────

export function resolveSegment(customer: {
    totalVisits: number;
    totalSpend: number;
    lastVisitDate: Date;
    firstVisitDate: Date;
}): CustomerSegment {
    const now = Date.now();
    const daysSinceLast = (now - customer.lastVisitDate.getTime()) / (1000 * 60 * 60 * 24);
    const daysSinceFirst = (now - customer.firstVisitDate.getTime()) / (1000 * 60 * 60 * 24);

    if (daysSinceLast > 60) return 'LAPSED';
    if (daysSinceFirst <= 7 && customer.totalVisits === 1) return 'NEW';
    if (customer.totalVisits >= 10 || customer.totalSpend >= 10000) return 'VIP';
    if (customer.totalVisits >= 3) return 'REGULAR';
    return 'OCCASIONAL';
}

// ─── Get or init settings ────────────────────────────────────────────────────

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
            if (isDuplicateKeyError(err)) {
                settings = await LoyaltySettings.findOne({ restaurantId }).session(session || null);
            } else {
                throw err;
            }
        }
    }
    return settings!;
}

// ─── Calculate points to earn ────────────────────────────────────────────────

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

    const date = options.visitDate || new Date();
    let multiplier = 1;

    if (options.isBirthdayMonth) {
        multiplier = Math.max(multiplier, settings.birthdayMultiplier);
    }

    // Check festival offers
    for (const fest of settings.festivalOffers || []) {
        if (date >= new Date(fest.from) && date <= new Date(fest.to)) {
            multiplier = Math.max(multiplier, fest.multiplier);
        }
    }

    const basePoints = Math.floor(amountINR * settings.pointsPerRupee * multiplier);
    const bonusPoints = options.isFirstVisit ? settings.firstVisitBonusPoints : 0;
    return { basePoints, bonusPoints, multiplier, totalPoints: basePoints + bonusPoints };
}

// ─── Apply tier discount ──────────────────────────────────────────────────────

export function applyTierDiscount(
    subtotalINR: number,
    tier: ITierConfig | undefined,
    settings?: Pick<ILoyaltySettings, 'isEnabled'>
): number {
    if (settings && settings.isEnabled === false) return 0;
    if (!tier || tier.discountPercent === 0) return 0;
    return +(subtotalINR * (tier.discountPercent / 100)).toFixed(2);
}

// ─── Redemption cap & validation ─────────────────────────────────────────────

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

// ─── Atomic ledger helpers ────────────────────────────────────────────────────

function computeExpiryDate(expiryMonths: number): Date | undefined {
    if (!expiryMonths || expiryMonths <= 0) return undefined;
    const expiresAt = new Date();
    expiresAt.setMonth(expiresAt.getMonth() + expiryMonths);
    return expiresAt;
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
}): Promise<{ pointsCredited: number; newBalance: number; alreadyApplied?: boolean }> {
    const {
        customerId,
        restaurantId,
        points,
        type,
        description,
        orderId,
        expiresAt,
        idempotencyKey,
        session,
    } = params;

    if (idempotencyKey) {
        const existing = await LoyaltyTransaction.findOne({ idempotencyKey }).session(session || null);
        if (existing) {
            return {
                pointsCredited: existing.points,
                newBalance: existing.balanceAfter,
                alreadyApplied: true,
            };
        }
    }

    if (!Number.isFinite(points) || points <= 0) {
        const cur = await Customer.findOne({ _id: customerId, restaurantId })
            .select('loyaltyPoints')
            .session(session || null);
        return { pointsCredited: 0, newBalance: cur?.loyaltyPoints || 0 };
    }

    const updated = await Customer.findOneAndUpdate(
        { _id: customerId, restaurantId },
        { $inc: { loyaltyPoints: points } },
        { new: true, ...(session ? { session } : {}) }
    );
    if (!updated) {
        throw new Error('Customer not found for loyalty credit');
    }

    const balanceAfter = updated.loyaltyPoints;
    const balanceBefore = balanceAfter - points;

    const txDoc: Record<string, any> = {
        customerId: updated._id,
        restaurantId,
        type,
        points,
        balanceBefore,
        balanceAfter,
        description,
        ...(orderId && mongoose.Types.ObjectId.isValid(orderId.toString())
            ? { orderId: new mongoose.Types.ObjectId(orderId.toString()) }
            : {}),
        ...(expiresAt ? { expiresAt } : {}),
        ...(idempotencyKey ? { idempotencyKey } : {}),
    };

    try {
        await LoyaltyTransaction.create([txDoc], session ? { session } : undefined);
    } catch (err: any) {
        if (idempotencyKey && isDuplicateKeyError(err)) {
            const existing = await LoyaltyTransaction.findOne({ idempotencyKey }).session(session || null);
            if (existing) {
                return {
                    pointsCredited: existing.points,
                    newBalance: existing.balanceAfter,
                    alreadyApplied: true,
                };
            }
        }
        throw err;
    }

    return { pointsCredited: points, newBalance: balanceAfter };
}

// ─── Referral bonus helper ────────────────────────────────────────────────────

export async function applyReferralBonuses(params: {
    restaurantId: string;
    newCustomer: ICustomer;
    referredByCode?: string;
    settings?: ILoyaltySettings;
    session?: ClientSession | null;
}): Promise<{
    applied: boolean;
    referrerPointsAwarded: number;
    refereePointsAwarded: number;
}> {
    const { restaurantId, newCustomer, referredByCode, session } = params;
    const cleanCode = typeof referredByCode === 'string' ? referredByCode.trim().toUpperCase() : '';
    if (!cleanCode) {
        return { applied: false, referrerPointsAwarded: 0, refereePointsAwarded: 0 };
    }

    const settings = params.settings || (await getOrInitSettings(restaurantId, session));
    if (settings.isEnabled === false) {
        return { applied: false, referrerPointsAwarded: 0, refereePointsAwarded: 0 };
    }

    // Must belong to a customer in the SAME restaurant and cannot be self-referral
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

    const expiresAt = computeExpiryDate(settings.expiryMonths);
    let referrerPointsAwarded = 0;
    let refereePointsAwarded = 0;

    if (settings.referralBonusPoints > 0) {
        const refRes = await creditLoyaltyPoints({
            customerId: referrer._id,
            restaurantId,
            points: settings.referralBonusPoints,
            type: 'BONUS',
            description: `Referral bonus for referring ${newCustomer.phone}`,
            expiresAt,
            idempotencyKey: `referral:${newCustomer._id.toString()}`,
            session,
        });
        if (!refRes.alreadyApplied) {
            referrerPointsAwarded = refRes.pointsCredited;
        }
    }

    if ((settings.refereeBonusPoints || 0) > 0) {
        const refereeRes = await creditLoyaltyPoints({
            customerId: newCustomer._id,
            restaurantId,
            points: settings.refereeBonusPoints,
            type: 'BONUS',
            description: `Welcome referral bonus (code ${cleanCode})`,
            expiresAt,
            idempotencyKey: `referee:${newCustomer._id.toString()}`,
            session,
        });
        if (!refereeRes.alreadyApplied) {
            refereePointsAwarded = refereeRes.pointsCredited;
            newCustomer.loyaltyPoints = refereeRes.newBalance;
        }
    }

    return { applied: true, referrerPointsAwarded, refereePointsAwarded };
}

// ─── Upsert customer on billing ──────────────────────────────────────────────

export async function upsertCustomer(
    restaurantId: string,
    phone: string,
    name: string,
    amountPaid: number,
    _orderId: string,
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
    const now = new Date();

    let customer = await Customer.findByPhone(restaurantId, phone);
    const isFirstVisit = !customer;

    if (!customer) {
        let referralCode = generateReferralCode();
        while (await Customer.findOne({ referralCode }).session(session || null)) {
            referralCode = generateReferralCode();
        }

        const [created] = await Customer.create(
            [{
                restaurantId,
                phone,
                name,
                firstVisitDate: now,
                lastVisitDate: now,
                totalVisits: 1,
                totalSpend: amountPaid,
                avgOrderValue: amountPaid,
                tier: 'BRONZE',
                segment: 'NEW',
                referralCode,
                loyaltyPoints: 0,
                dob,
                birthdayMonth: dob ? dob.getMonth() + 1 : undefined,
            }],
            session ? { session } : undefined
        );
        customer = created;

        if (referredByCode) {
            await applyReferralBonuses({
                restaurantId,
                newCustomer: customer,
                referredByCode,
                settings,
                session,
            });
        }
    } else {
        customer.name = name || customer.name;
        customer.totalVisits += 1;
        customer.totalSpend += amountPaid;
        customer.avgOrderValue = +(customer.totalSpend / customer.totalVisits).toFixed(2);
        customer.lastVisitDate = now;
        if (dob) {
            customer.dob = dob;
            customer.birthdayMonth = dob.getMonth() + 1;
        } else if (dob === null) {
            customer.dob = undefined;
            customer.birthdayMonth = undefined;
        }
    }

    // Update favorite items
    for (const item of orderItems) {
        const existing = customer.favoriteItems.find(
            (fi) => fi.menuItemId.toString() === item.menuItemId
        );
        if (existing) {
            existing.count += item.quantity;
        } else {
            customer.favoriteItems.push({
                menuItemId: new mongoose.Types.ObjectId(item.menuItemId) as any,
                name: item.name,
                count: item.quantity,
            });
        }
    }
    customer.favoriteItems.sort((a, b) => b.count - a.count);
    if (customer.favoriteItems.length > 10) customer.favoriteItems = customer.favoriteItems.slice(0, 10);

    // Recompute tier & segment
    const tierConfig = resolveTier(customer.totalSpend, settings.tiers);
    customer.tier = tierConfig.name as CustomerTier;
    customer.segment = resolveSegment(customer) as any;

    await customer.save(session ? { session } : undefined);

    const isBirthdayMonth = !!(customer.birthdayMonth && customer.birthdayMonth === now.getMonth() + 1);

    return { customer, isFirstVisit, isBirthdayMonth, tierConfig, settings };
}

// ─── Earn points after billing ───────────────────────────────────────────────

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

    const expiresAt = computeExpiryDate(settings.expiryMonths);
    const res = await creditLoyaltyPoints({
        customerId: customer._id,
        restaurantId: customer.restaurantId,
        points: totalPoints,
        type: isFirstVisit && settings.firstVisitBonusPoints > 0 ? 'BONUS' : 'EARNED',
        description: isFirstVisit
            ? `Welcome bonus + ₹${amountINR} spend`
            : `Earned for ₹${amountINR} spend`,
        orderId,
        expiresAt,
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

// ─── Redeem points ───────────────────────────────────────────────────────────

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
    const session = options.session || null;
    const idempotencyKey = options.idempotencyKey ?? (orderId ? `redeem:${orderId}` : undefined);

    if (settings.isEnabled === false) {
        return { error: 'Loyalty program is currently disabled', maxAllowedPoints: 0 };
    }
    if (!Number.isFinite(pointsToRedeem) || pointsToRedeem <= 0) {
        return { error: 'Points to redeem must be positive' };
    }
    if (pointsToRedeem < settings.minimumRedemptionPoints) {
        return { error: `Minimum redemption is ${settings.minimumRedemptionPoints} points` };
    }
    if (options.billAfterOtherDiscountsINR !== undefined) {
        const maxAllowedPoints = computeMaxRedeemablePoints(options.billAfterOtherDiscountsINR, settings);
        if (pointsToRedeem > maxAllowedPoints) {
            return {
                error: `Redemption exceeds ${settings.maxRedemptionPercent ?? 100}% bill cap. Max allowed: ${maxAllowedPoints} points`,
                maxAllowedPoints,
            };
        }
    }

    if (idempotencyKey) {
        const existing = await LoyaltyTransaction.findOne({ idempotencyKey }).session(session);
        if (existing) {
            const discountINR = +(Math.abs(existing.points) / settings.pointsPerRupeeRedemption).toFixed(2);
            return {
                discountINR,
                newBalance: existing.balanceAfter,
                alreadyApplied: true,
            };
        }
    }

    const updated = await Customer.findOneAndUpdate(
        { _id: customerId, restaurantId, loyaltyPoints: { $gte: pointsToRedeem } },
        { $inc: { loyaltyPoints: -pointsToRedeem } },
        { new: true, ...(session ? { session } : {}) }
    );

    if (!updated) {
        const exists = await Customer.exists({ _id: customerId, restaurantId }).session(session);
        return { error: exists ? 'Insufficient points' : 'Customer not found' };
    }

    const discountINR = +(pointsToRedeem / settings.pointsPerRupeeRedemption).toFixed(2);
    const balanceAfter = updated.loyaltyPoints;
    const balanceBefore = balanceAfter + pointsToRedeem;

    const txDoc: Record<string, any> = {
        customerId: updated._id,
        restaurantId,
        type: 'REDEEMED',
        points: -pointsToRedeem,
        balanceBefore,
        balanceAfter,
        description: `Redeemed ${pointsToRedeem} pts for ₹${discountINR} discount`,
        ...(orderId && mongoose.Types.ObjectId.isValid(orderId)
            ? { orderId: new mongoose.Types.ObjectId(orderId) }
            : {}),
        ...(idempotencyKey ? { idempotencyKey } : {}),
    };

    try {
        await LoyaltyTransaction.create([txDoc], session ? { session } : undefined);
    } catch (err: any) {
        if (idempotencyKey && isDuplicateKeyError(err)) {
            const existing = await LoyaltyTransaction.findOne({ idempotencyKey }).session(session);
            if (existing) {
                return {
                    discountINR,
                    newBalance: existing.balanceAfter,
                    alreadyApplied: true,
                };
            }
        }
        throw err;
    }

    return { discountINR, newBalance: balanceAfter };
}

// ─── Compensating credit for standalone Mongo fallback ────────────────────────

export async function compensateRedemptionDebit(params: {
    customerId: string;
    restaurantId: string;
    points: number;
    orderId: string;
}): Promise<void> {
    await creditLoyaltyPoints({
        customerId: params.customerId,
        restaurantId: params.restaurantId,
        points: params.points,
        type: 'REVERSAL',
        description: `Compensating credit after failed checkout for order ${params.orderId}`,
        orderId: params.orderId,
        idempotencyKey: `compensate:redeem:${params.orderId}`,
    });
}

// ─── Reversals (refund / void / cancel) ──────────────────────────────────────

export async function reverseLoyaltyForOrder(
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
        const reverseKey = `reverse:${tx._id.toString()}`;
        const existingRev = await LoyaltyTransaction.findOne({ idempotencyKey: reverseKey }).session(
            session || null
        );
        if (existingRev) continue;

        customerIds.add(tx.customerId.toString());
        const oppositeDelta = -tx.points;

        if (oppositeDelta === 0) continue;

        let appliedDelta = oppositeDelta;
        let balanceBefore = 0;
        let balanceAfter = 0;
        let shortfall = 0;

        if (oppositeDelta > 0) {
            const updated = await Customer.findOneAndUpdate(
                { _id: tx.customerId, restaurantId },
                { $inc: { loyaltyPoints: oppositeDelta } },
                { new: true, ...(session ? { session } : {}) }
            );
            if (!updated) continue;
            balanceAfter = updated.loyaltyPoints;
            balanceBefore = balanceAfter - oppositeDelta;
        } else {
            // Reversing a credit (EARNED/BONUS): never let balance go below 0
            const requestedDebit = Math.abs(oppositeDelta);
            const cur = await Customer.findOne({ _id: tx.customerId, restaurantId })
                .select('loyaltyPoints')
                .session(session || null);
            if (!cur) continue;

            let debited = false;
            let attempt = Math.min(requestedDebit, Math.max(0, cur.loyaltyPoints));
            while (!debited) {
                if (attempt === 0) {
                    balanceBefore = cur.loyaltyPoints;
                    balanceAfter = cur.loyaltyPoints;
                    appliedDelta = 0;
                    shortfall = requestedDebit;
                    debited = true;
                    break;
                }
                const updated = await Customer.findOneAndUpdate(
                    { _id: tx.customerId, restaurantId, loyaltyPoints: { $gte: attempt } },
                    { $inc: { loyaltyPoints: -attempt } },
                    { new: true, ...(session ? { session } : {}) }
                );
                if (updated) {
                    balanceAfter = updated.loyaltyPoints;
                    balanceBefore = balanceAfter + attempt;
                    appliedDelta = -attempt;
                    shortfall = requestedDebit - attempt;
                    debited = true;
                } else {
                    const latest = await Customer.findOne({ _id: tx.customerId, restaurantId })
                        .select('loyaltyPoints')
                        .session(session || null);
                    if (!latest) break;
                    attempt = Math.min(requestedDebit, Math.max(0, latest.loyaltyPoints));
                }
            }
        }

        const descParts = [`Reversal (${tx.type}): ${reason}`];
        if (shortfall > 0) {
            descParts.push(`shortfall ${shortfall} pts clamped at 0`);
        }

        try {
            await LoyaltyTransaction.create(
                [{
                    customerId: tx.customerId,
                    restaurantId,
                    orderId: orderObjectId,
                    type: 'REVERSAL',
                    points: appliedDelta,
                    balanceBefore,
                    balanceAfter,
                    description: descParts.join(' — '),
                    idempotencyKey: reverseKey,
                }],
                session ? { session } : undefined
            );
            reversedCount += 1;
            netPointsDelta += appliedDelta;
        } catch (err: any) {
            if (!isDuplicateKeyError(err)) throw err;
        }
    }

    // Subtract order spend & visit and recompute tier/segment (only if we actually reversed at least one tx)
    if (reversedCount > 0) {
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
            cust.tier = resolveTier(cust.totalSpend, settings.tiers).name as CustomerTier;
            cust.segment = resolveSegment(cust);
            await cust.save(session ? { session } : undefined);
        }
    }

    return { reversedCount, netPointsDelta };
}

// ─── Expire old points (daily cron) ──────────────────────────────────────────
// INTERIM expiry implementation — full FIFO-lot expiry will replace this in Phase 1.

export async function expireOldPoints(): Promise<{ expiredCustomers: number }> {
    const settings = await LoyaltySettings.find({
        isEnabled: { $ne: false },
        expiryMonths: { $gt: 0 },
    }).lean();

    const todayISO = getISTDateISO();
    let expiredCustomers = 0;

    for (const setting of settings) {
        const cutoff = new Date();
        cutoff.setMonth(cutoff.getMonth() - setting.expiryMonths);

        const cursor = Customer.find({
            restaurantId: setting.restaurantId,
            loyaltyPoints: { $gt: 0 },
            lastVisitDate: { $lt: cutoff },
        }).cursor({ batchSize: 200 });

        for await (const customer of cursor) {
            const expectedBalance = customer.loyaltyPoints;
            if (expectedBalance <= 0) continue;

            // Guarded update: only zero if loyaltyPoints still equals expectedBalance (concurrent earn safe)
            const updated = await Customer.findOneAndUpdate(
                {
                    _id: customer._id,
                    restaurantId: setting.restaurantId,
                    loyaltyPoints: expectedBalance,
                },
                { $set: { loyaltyPoints: 0 } },
                { new: true }
            );

            if (!updated) continue;

            const expireKey = `expire:${customer._id.toString()}:${todayISO}`;
            try {
                await LoyaltyTransaction.create({
                    customerId: customer._id,
                    restaurantId: setting.restaurantId,
                    type: 'EXPIRED',
                    points: -expectedBalance,
                    balanceBefore: expectedBalance,
                    balanceAfter: 0,
                    description: `Points expired due to ${setting.expiryMonths} months inactivity`,
                    idempotencyKey: expireKey,
                });
                expiredCustomers += 1;
            } catch (err: any) {
                if (!isDuplicateKeyError(err)) throw err;
            }
        }
    }

    return { expiredCustomers };
}
