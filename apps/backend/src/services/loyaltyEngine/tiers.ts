import mongoose, { ClientSession } from 'mongoose';
import { Customer, CustomerTier } from '../../models/Customer';
import { LoyaltySettings } from '../../models/LoyaltySettings';
import { LoyaltySpendEntry } from '../../models/LoyaltySpendEntry';
import { getISTDateParts } from '../../utils/istDate';
import { publishLoyaltyEvent } from './events';
import { TierTransition } from '../../models/TierTransition';
import { getISTDateISO } from '../../utils/istDate';
import { resolveTierPure } from './rules';

const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;

function daysInMonth(year: number, month1To12: number): number {
    return new Date(Date.UTC(year, month1To12, 0)).getUTCDate();
}

/**
 * Subtracts `months` calendar months in IST (+05:30), clamping the day to the
 * target month's last day while preserving IST wall-clock time-of-day.
 */
export function subtractISTMonths(at: Date, months: number): Date {
    const shifted = new Date(at.getTime() + IST_OFFSET_MS);
    const { year, month, day, hours, minutes } = getISTDateParts(at);
    const seconds = shifted.getUTCSeconds();
    const ms = shifted.getUTCMilliseconds();

    const totalMonths = year * 12 + (month - 1) - months;
    const targetYear = Math.floor(totalMonths / 12);
    const targetMonth = ((totalMonths % 12) + 12) % 12 + 1;
    const clampedDay = Math.min(day, daysInMonth(targetYear, targetMonth));

    const iso = `${targetYear}-${String(targetMonth).padStart(2, '0')}-${String(clampedDay).padStart(2, '0')}T${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}.${String(ms).padStart(3, '0')}+05:30`;
    return new Date(iso);
}

/**
 * Computes tierValidUntil = (at + windowMonths in IST) + graceDays.
 */
export function computeTierValidUntil(at: Date, windowMonths: number, graceDays: number): Date {
    const shifted = new Date(at.getTime() + IST_OFFSET_MS);
    const { year, month, day, hours, minutes } = getISTDateParts(at);
    const seconds = shifted.getUTCSeconds();
    const ms = shifted.getUTCMilliseconds();

    const totalMonths = year * 12 + (month - 1) + windowMonths;
    const targetYear = Math.floor(totalMonths / 12);
    const targetMonth = ((totalMonths % 12) + 12) % 12 + 1;
    const clampedDay = Math.min(day, daysInMonth(targetYear, targetMonth));

    const iso = `${targetYear}-${String(targetMonth).padStart(2, '0')}-${String(clampedDay).padStart(2, '0')}T${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}.${String(ms).padStart(3, '0')}+05:30`;
    const baseEnd = new Date(iso);
    return new Date(baseEnd.getTime() + Math.max(0, graceDays) * 24 * 60 * 60 * 1000);
}

export async function computeRollingSpend(
    restaurantId: string | mongoose.Types.ObjectId,
    customerId: string | mongoose.Types.ObjectId,
    windowMonths: number,
    at: Date = new Date(),
    session?: ClientSession | null
): Promise<number> {
    const windowStart = subtractISTMonths(at, windowMonths);
    const entries = await LoyaltySpendEntry.find({
        restaurantId,
        customerId,
        $or: [{ reversedAt: { $exists: false } }, { reversedAt: null }],
        at: { $gte: windowStart, $lte: at },
    })
        .select('amountINR')
        .session(session || null)
        .lean();

    return +entries.reduce((s, e) => s + (e.amountINR || 0), 0).toFixed(2);
}

export async function recordSpendEntry(params: {
    restaurantId: string | mongoose.Types.ObjectId;
    customerId: string | mongoose.Types.ObjectId;
    orderId: string | mongoose.Types.ObjectId;
    amountINR: number;
    at: Date;
    session?: ClientSession | null;
}): Promise<void> {
    if (!mongoose.Types.ObjectId.isValid(params.orderId.toString())) return;
    await LoyaltySpendEntry.updateOne(
        {
            restaurantId: params.restaurantId,
            orderId: new mongoose.Types.ObjectId(params.orderId.toString()),
        },
        {
            $setOnInsert: {
                restaurantId: params.restaurantId,
                customerId: params.customerId,
                orderId: new mongoose.Types.ObjectId(params.orderId.toString()),
                amountINR: Math.max(0, params.amountINR),
                at: params.at,
            },
        },
        { upsert: true, ...(params.session ? { session: params.session } : {}) }
    );
}

export async function reverseSpendEntry(
    restaurantId: string | mongoose.Types.ObjectId,
    orderId: string | mongoose.Types.ObjectId,
    session?: ClientSession | null
): Promise<void> {
    if (!mongoose.Types.ObjectId.isValid(orderId.toString())) return;
    await LoyaltySpendEntry.updateOne(
        {
            restaurantId,
            orderId: new mongoose.Types.ObjectId(orderId.toString()),
        },
        { $set: { reversedAt: new Date() } },
        session ? { session } : undefined
    );
}

export async function updateSpendEntryAmount(
    restaurantId: string | mongoose.Types.ObjectId,
    orderId: string | mongoose.Types.ObjectId,
    amountINR: number,
    session?: ClientSession | null
): Promise<void> {
    if (!mongoose.Types.ObjectId.isValid(orderId.toString())) return;
    await LoyaltySpendEntry.updateOne(
        {
            restaurantId,
            orderId: new mongoose.Types.ObjectId(orderId.toString()),
        },
        { $set: { amountINR: Math.max(0, amountINR) } },
        session ? { session } : undefined
    );
}

/**
 * Mode-switch cushion job: when switching LIFETIME -> ROLLING, sets
 * tierValidUntil = now + window + grace for all customers of the restaurant
 * so nobody is demoted due to missing historical spend entries.
 */
export async function applyRollingModeSwitchCushion(
    restaurantId: string | mongoose.Types.ObjectId,
    windowMonths: number,
    graceDays: number,
    now: Date = new Date()
): Promise<{ updatedCount: number }> {
    const validUntil = computeTierValidUntil(now, windowMonths, graceDays);
    const cursor = Customer.find({ restaurantId }).select('_id tierSince').cursor({ batchSize: 200 });
    let updatedCount = 0;

    for await (const cust of cursor) {
        await Customer.updateOne(
            { _id: cust._id, restaurantId },
            {
                $set: {
                    tierValidUntil: validUntil,
                    ...(cust.tierSince ? {} : { tierSince: now }),
                },
            }
        );
        updatedCount += 1;
    }

    return { updatedCount };
}

/**
 * Daily cron (02:30 IST): downgrades customers in ROLLING mode whose tierValidUntil < now
 * and whose rolling spend is below their current tier's minSpend — at most ONE tier step per run.
 */
export async function processRollingTierDowngrades(
    now: Date = new Date()
): Promise<{ checked: number; downgraded: number }> {
    const rollingSettings = await LoyaltySettings.find({
        tierMode: 'ROLLING',
        isEnabled: { $ne: false },
    }).lean();

    let checked = 0;
    let downgraded = 0;

    for (const setting of rollingSettings) {
        const sortedAsc = [...(setting.tiers || [])].sort((a, b) => a.minSpend - b.minSpend);
        if (sortedAsc.length <= 1) continue;
        const lowestTierName = sortedAsc[0].name;
        const windowMonths = setting.tierWindowMonths || 12;
        const graceDays = setting.tierGraceDays ?? 30;

        const cursor = Customer.find({
            restaurantId: setting.restaurantId,
            tier: { $ne: lowestTierName },
            tierValidUntil: { $lt: now },
        }).cursor({ batchSize: 200 });

        for await (const customer of cursor) {
            checked += 1;
            const currentIdx = sortedAsc.findIndex((t) => t.name === customer.tier);
            if (currentIdx <= 0) continue;

            const rollingSpend = await computeRollingSpend(
                setting.restaurantId,
                customer._id,
                windowMonths,
                now
            );
            const qualified = resolveTierPure(rollingSpend, sortedAsc);
            const qualifiedIdx = qualified ? sortedAsc.findIndex((t) => t.name === qualified.name) : 0;

            if (qualifiedIdx < currentIdx) {
                // Drop at most ONE tier step per run
                const nextTier = sortedAsc[currentIdx - 1];
                const prevTierName = customer.tier;
                customer.tier = nextTier.name as CustomerTier;
                customer.tierSince = now;
                customer.tierValidUntil = computeTierValidUntil(now, windowMonths, graceDays);
                await customer.save();
                downgraded += 1;

                TierTransition.create({
                    restaurantId: setting.restaurantId,
                    branchId: null,
                    customerId: customer._id,
                    fromTier: prevTierName,
                    toTier: nextTier.name,
                    direction: 'DOWNGRADE',
                    date: getISTDateISO(now),
                    at: now,
                }).catch(() => {});

                publishLoyaltyEvent({
                    type: 'TIER_DOWNGRADED',
                    restaurantId: setting.restaurantId.toString(),
                    customerId: customer._id.toString(),
                    from: prevTierName,
                    to: nextTier.name,
                    reason: `Rolling ${windowMonths}m spend ₹${rollingSpend} below ${prevTierName} minimum`,
                });
            } else {
                // Still qualifies for current tier -> extend validity
                customer.tierValidUntil = computeTierValidUntil(now, windowMonths, graceDays);
                await customer.save();
            }
        }
    }

    return { checked, downgraded };
}
