import mongoose, { ClientSession } from 'mongoose';
import { Customer } from '../../models/Customer';
import { LoyaltyHold } from '../../models/LoyaltyHold';
import { LoyaltyIncident } from '../../models/LoyaltyIncident';
import { LoyaltySettings } from '../../models/LoyaltySettings';
import { isKillSwitchActive } from '../../utils/killSwitches';
import { consumeLotsFIFO, isDuplicateKeyError } from './lots';

export const HOLD_TTL_MS = 20 * 60 * 1000;

/**
 * Releases any active HELD holds for a customer before placing a new one (max 1 active hold/customer).
 */
async function releasePriorCustomerHolds(
    customerId: string | mongoose.Types.ObjectId,
    restaurantId: string | mongoose.Types.ObjectId,
    session?: ClientSession | null
): Promise<void> {
    const activeHolds = await LoyaltyHold.find({
        customerId,
        restaurantId,
        status: 'HELD',
    }).session(session || null);

    for (const h of activeHolds) {
        const flipped = await LoyaltyHold.findOneAndUpdate(
            { _id: h._id, status: 'HELD' },
            { $set: { status: 'RELEASED' } },
            { new: true, ...(session ? { session } : {}) }
        );
        if (flipped) {
            await Customer.updateOne(
                { _id: customerId, restaurantId, heldPoints: { $gte: h.points } },
                { $inc: { heldPoints: -h.points } },
                session ? { session } : undefined
            );
        }
    }
}

/**
 * Atomically places a 20-minute hold on `points` for an online Razorpay order.
 * Enforces available balance (loyaltyPoints - heldPoints >= points) and 1 active hold per customer.
 */
export async function createOrReplaceHold(params: {
    restaurantId: string | mongoose.Types.ObjectId;
    customerId: string | mongoose.Types.ObjectId;
    orderId: string | mongoose.Types.ObjectId;
    points: number;
    discountINR: number;
    session?: ClientSession | null;
    now?: Date;
}): Promise<{ hold: any; alreadyExists?: boolean } | { error: string }> {
    const {
        restaurantId,
        customerId,
        orderId,
        points,
        discountINR,
        session = null,
        now = new Date(),
    } = params;

    const idempotencyKey = `hold:${orderId.toString()}`;
    const existing = await LoyaltyHold.findOne({ idempotencyKey }).session(session);
    if (existing) {
        return { hold: existing, alreadyExists: true };
    }

    if (await isKillSwitchActive('LOYALTY_REDEMPTION_KILL_SWITCH')) {
        return { error: 'Loyalty points redemption is temporarily paused.' };
    }
    const settings = await LoyaltySettings.findOne({ restaurantId }).select('isEnabled').session(session).lean();
    if (settings?.isEnabled === false) {
        return { error: 'Loyalty program is currently disabled.' };
    }

    await releasePriorCustomerHolds(customerId, restaurantId, session);

    const updated = await Customer.findOneAndUpdate(
        {
            _id: customerId,
            restaurantId,
            $expr: {
                $gte: [
                    { $subtract: ['$loyaltyPoints', { $ifNull: ['$heldPoints', 0] }] },
                    points,
                ],
            },
        },
        { $inc: { heldPoints: points } },
        { new: true, ...(session ? { session } : {}) }
    );

    if (!updated) {
        const exists = await Customer.exists({ _id: customerId, restaurantId }).session(session);
        return { error: exists ? 'Insufficient available loyalty points' : 'Customer not found' };
    }

    const expiresAt = new Date(now.getTime() + HOLD_TTL_MS);
    try {
        const [hold] = await LoyaltyHold.create(
            [{
                restaurantId,
                customerId,
                orderId,
                points,
                discountINR,
                status: 'HELD',
                expiresAt,
                idempotencyKey,
            }],
            session ? { session } : undefined
        );
        return { hold };
    } catch (err: any) {
        if (isDuplicateKeyError(err)) {
            const dup = await LoyaltyHold.findOne({ idempotencyKey }).session(session);
            if (dup) return { hold: dup, alreadyExists: true };
        }
        throw err;
    }
}

/**
 * Releases a HELD hold (e.g. payment failed, cancelled, or expired) and decrements heldPoints.
 */
export async function releaseHoldForOrder(params: {
    restaurantId: string | mongoose.Types.ObjectId;
    orderId: string | mongoose.Types.ObjectId;
    newStatus?: 'RELEASED' | 'EXPIRED';
    session?: ClientSession | null;
}): Promise<{ released: boolean; pointsReleased: number }> {
    const { restaurantId, orderId, newStatus = 'RELEASED', session = null } = params;
    const hold = await LoyaltyHold.findOneAndUpdate(
        { restaurantId, orderId, status: 'HELD' },
        { $set: { status: newStatus } },
        { new: true, ...(session ? { session } : {}) }
    );
    if (!hold) return { released: false, pointsReleased: 0 };

    const dec = await Customer.findOneAndUpdate(
        { _id: hold.customerId, restaurantId, heldPoints: { $gte: hold.points } },
        { $inc: { heldPoints: -hold.points } },
        { new: true, ...(session ? { session } : {}) }
    );
    if (!dec) {
        await Customer.updateOne(
            { _id: hold.customerId, restaurantId },
            { $set: { heldPoints: 0 } },
            session ? { session } : undefined
        );
    }

    return { released: true, pointsReleased: hold.points };
}

/**
 * Captures a hold upon payment.captured webhook.
 * - Normal path (HELD): releases heldPoints, consumes lots FIFO, writes REDEEMED tx (redeem:<orderId>).
 * - Late webhook after EXPIRED/RELEASED: payment is truth; consumes available lots and logs a
 *   LoyaltyIncident for any shortfall without ever failing the webhook.
 */
export async function captureHoldForOrder(params: {
    restaurantId: string | mongoose.Types.ObjectId;
    orderId: string | mongoose.Types.ObjectId;
    pointsPerRupeeRedemption: number;
    expiryMonths: number;
    session?: ClientSession | null;
    now?: Date;
}): Promise<{
    captured: boolean;
    alreadyCaptured?: boolean;
    pointsRedeemed: number;
    discountINR: number;
    incidentCreated?: boolean;
}> {
    const {
        restaurantId,
        orderId,
        pointsPerRupeeRedemption,
        expiryMonths,
        session = null,
        now = new Date(),
    } = params;

    const hold = await LoyaltyHold.findOne({ restaurantId, orderId }).session(session);
    if (!hold) {
        return { captured: false, pointsRedeemed: 0, discountINR: 0 };
    }
    if (hold.status === 'CAPTURED') {
        return {
            captured: true,
            alreadyCaptured: true,
            pointsRedeemed: hold.points,
            discountINR: hold.discountINR,
        };
    }

    const wasHeld = hold.status === 'HELD';
    if (wasHeld) {
        await Customer.updateOne(
            { _id: hold.customerId, restaurantId, heldPoints: { $gte: hold.points } },
            { $inc: { heldPoints: -hold.points } },
            session ? { session } : undefined
        );
    }

    const redeemKey = `redeem:${orderId.toString()}`;
    const consumeRes = await consumeLotsFIFO({
        customerId: hold.customerId,
        restaurantId,
        pointsToRedeem: hold.points,
        pointsPerRupeeRedemption,
        expiryMonths,
        orderId,
        idempotencyKey: redeemKey,
        allowHeldBalance: true,
        session,
        now,
    });

    let incidentCreated = false;
    let actualRedeemed = hold.points;

    if ('error' in consumeRes) {
        // Late webhook after expiry where customer spent points elsewhere: debit whatever is available + log incident
        const cust = await Customer.findOne({ _id: hold.customerId, restaurantId })
            .select('loyaltyPoints')
            .session(session);
        const availableNow = Math.max(0, cust?.loyaltyPoints || 0);
        if (availableNow > 0) {
            await consumeLotsFIFO({
                customerId: hold.customerId,
                restaurantId,
                pointsToRedeem: availableNow,
                pointsPerRupeeRedemption,
                expiryMonths,
                orderId,
                idempotencyKey: redeemKey,
                allowHeldBalance: true,
                session,
                now,
            });
        }
        actualRedeemed = availableNow;
        const shortfallPoints = Math.max(0, hold.points - availableNow);
        const shortfallINR = +(shortfallPoints / pointsPerRupeeRedemption).toFixed(2);
        await LoyaltyIncident.create(
            [{
                restaurantId,
                customerId: hold.customerId,
                orderId,
                shortfallPoints,
                shortfallINR,
                status: 'OPEN',
                notes: `Late payment capture after hold ${hold.status}; ${shortfallPoints} pts shortfall absorbed`,
            }],
            session ? { session } : undefined
        );
        incidentCreated = true;
    }

    hold.status = 'CAPTURED';
    await hold.save(session ? { session } : undefined);

    return {
        captured: true,
        pointsRedeemed: actualRedeemed,
        discountINR: hold.discountINR,
        ...(incidentCreated ? { incidentCreated: true } : {}),
    };
}

/**
 * 5-minute cron backstop: expires HELD holds whose expiresAt <= now.
 */
export async function sweepExpiredHolds(now: Date = new Date()): Promise<{ expiredHolds: number }> {
    const cursor = LoyaltyHold.find({
        status: 'HELD',
        expiresAt: { $lte: now },
    })
        .select('restaurantId orderId')
        .cursor({ batchSize: 200 });

    let expiredHolds = 0;
    for await (const hold of cursor) {
        const res = await releaseHoldForOrder({
            restaurantId: hold.restaurantId,
            orderId: hold.orderId,
            newStatus: 'EXPIRED',
        });
        if (res.released) expiredHolds += 1;
    }

    const { sweepExpiredCouponReservations } = await import('../couponEngine');
    const { sweepExpiredVoucherReservations } = await import('../rewardEngine/vouchers');
    await sweepExpiredCouponReservations(now).catch(() => {});
    await sweepExpiredVoucherReservations(now).catch(() => {});

    return { expiredHolds };
}
