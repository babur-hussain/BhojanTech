import mongoose, { ClientSession } from 'mongoose';
import { Customer } from '../../models/Customer';
import { LoyaltyLot, LoyaltyLotSource } from '../../models/LoyaltyLot';
import { LoyaltySettings } from '../../models/LoyaltySettings';
import { LoyaltyTransaction, LoyaltyTxType } from '../../models/LoyaltyTransaction';
import { publishLoyaltyEvent } from './events';
import { addISTMonths } from '../../utils/istDate';
import { runInTransaction } from '../../utils/transaction';

export function isDuplicateKeyError(err: any): boolean {
    return err?.code === 11000 || err?.code === 11001;
}

export function computeExpiryDate(expiryMonths: number, from: Date = new Date()): Date | null {
    if (!expiryMonths || expiryMonths <= 0) return null;
    return addISTMonths(from, expiryMonths);
}

/** Sorts active lots soonest-expiry-first, with null (never-expiring) lots last. */
export function sortLotsFIFO<T extends { expiresAt: Date | null; earnedAt: Date }>(lots: T[]): T[] {
    return [...lots].sort((a, b) => {
        if (a.expiresAt && b.expiresAt) {
            const diff = new Date(a.expiresAt).getTime() - new Date(b.expiresAt).getTime();
            if (diff !== 0) return diff;
        } else if (a.expiresAt && !b.expiresAt) {
            return -1;
        } else if (!a.expiresAt && b.expiresAt) {
            return 1;
        }
        return new Date(a.earnedAt).getTime() - new Date(b.earnedAt).getTime();
    });
}

/**
 * Verifies that Customer.loyaltyPoints equals the sum of ACTIVE LoyaltyLot remainders.
 */
export async function verifyCustomerBalanceMatchesLots(
    customerId: string | mongoose.Types.ObjectId,
    restaurantId: string | mongoose.Types.ObjectId,
    session?: ClientSession | null
): Promise<{ loyaltyPoints: number; activeLotsSum: number; matches: boolean }> {
    const cust = await Customer.findOne({ _id: customerId, restaurantId })
        .select('loyaltyPoints')
        .session(session || null);
    const lots = await LoyaltyLot.find({
        customerId,
        restaurantId,
        status: 'ACTIVE',
        pointsRemaining: { $gt: 0 },
    })
        .select('pointsRemaining')
        .session(session || null)
        .lean();

    const loyaltyPoints = cust?.loyaltyPoints || 0;
    const activeLotsSum = lots.reduce((sum, l) => sum + (l.pointsRemaining || 0), 0);
    return {
        loyaltyPoints,
        activeLotsSum,
        matches: loyaltyPoints === activeLotsSum,
    };
}

/**
 * Batched backfill (200/batch) creating LEGACY lots for customers with loyaltyPoints > sum(ACTIVE lots).
 * Idempotent and safe to run repeatedly; no-op when nothing is missing.
 */
export async function backfillMissingLots(now: Date = new Date()): Promise<{
    scanned: number;
    backfilledCustomers: number;
}> {
    const settingsDocs = await LoyaltySettings.find({}).select('restaurantId expiryMonths').lean();
    const expiryByRest = new Map<string, number>(
        settingsDocs.map((s: any) => [s.restaurantId.toString(), Number(s.expiryMonths ?? 12)])
    );

    const cursor = Customer.find({ loyaltyPoints: { $gt: 0 } })
        .select('_id restaurantId loyaltyPoints')
        .cursor({ batchSize: 200 });

    let scanned = 0;
    let backfilledCustomers = 0;

    for await (const customer of cursor) {
        scanned += 1;
        const rid = customer.restaurantId.toString();
        const expiryMonths = expiryByRest.get(rid) ?? 12;
        const { loyaltyPoints, activeLotsSum } = await verifyCustomerBalanceMatchesLots(
            customer._id,
            customer.restaurantId
        );
        if (activeLotsSum < loyaltyPoints) {
            await ensureLotsForCustomer(customer._id, customer.restaurantId, expiryMonths, null, now);
            backfilledCustomers += 1;
        }
    }

    return { scanned, backfilledCustomers };
}

/**
 * Lazy migration safety: if sum of ACTIVE lots is less than Customer.loyaltyPoints,
 * creates one LEGACY lot for the difference so debits always have lots to consume.
 */
export async function ensureLotsForCustomer(
    customerId: string | mongoose.Types.ObjectId,
    restaurantId: string | mongoose.Types.ObjectId,
    expiryMonths: number,
    session?: ClientSession | null,
    now: Date = new Date()
): Promise<void> {
    const { loyaltyPoints, activeLotsSum } = await verifyCustomerBalanceMatchesLots(
        customerId,
        restaurantId,
        session
    );
    const diff = loyaltyPoints - activeLotsSum;
    if (diff <= 0) return;

    await LoyaltyLot.create(
        [{
            customerId,
            restaurantId,
            sourceTxId: new mongoose.Types.ObjectId(),
            source: 'LEGACY',
            pointsOriginal: diff,
            pointsRemaining: diff,
            earnedAt: now,
            expiresAt: computeExpiryDate(expiryMonths, now),
            status: 'ACTIVE',
        }],
        session ? { session } : undefined
    );
}

/**
 * Atomically credits Customer.loyaltyPoints, writes a LoyaltyTransaction,
 * and creates a matching ACTIVE LoyaltyLot in the same session.
 */
export async function createLotAndCredit(params: {
    customerId: string | mongoose.Types.ObjectId;
    restaurantId: string | mongoose.Types.ObjectId;
    points: number;
    txType: LoyaltyTxType;
    lotSource: LoyaltyLotSource;
    description: string;
    orderId?: string | mongoose.Types.ObjectId;
    earnedAt?: Date;
    expiresAt: Date | null;
    idempotencyKey?: string;
    actorUserId?: string | mongoose.Types.ObjectId;
    reason?: string;
    rewardId?: string | mongoose.Types.ObjectId;
    voucherId?: string | mongoose.Types.ObjectId;
    milestoneId?: string | mongoose.Types.ObjectId;
    session?: ClientSession | null;
}): Promise<{ pointsCredited: number; newBalance: number; txId?: string; alreadyApplied?: boolean }> {
    const {
        customerId,
        restaurantId,
        points,
        txType,
        lotSource,
        description,
        orderId,
        earnedAt = new Date(),
        expiresAt,
        idempotencyKey,
        actorUserId,
        reason,
        rewardId,
        voucherId,
        milestoneId,
        session,
    } = params;

    const executeCredit = async (activeSession: ClientSession | null) => {
        if (idempotencyKey) {
            const existing = await LoyaltyTransaction.findOne({ idempotencyKey }).session(activeSession);
            if (existing) {
                return {
                    pointsCredited: existing.points,
                    newBalance: existing.balanceAfter,
                    txId: existing._id.toString(),
                    alreadyApplied: true,
                };
            }
        }

        const updated = await Customer.findOneAndUpdate(
            { _id: customerId, restaurantId },
            { $inc: { loyaltyPoints: points } },
            { new: true, ...(activeSession ? { session: activeSession } : {}) }
        );
        if (!updated) {
            throw new Error('Customer not found for loyalty credit');
        }

        const balanceAfter = updated.loyaltyPoints;
        const balanceBefore = balanceAfter - points;
        const validOrderId =
            orderId && mongoose.Types.ObjectId.isValid(orderId.toString())
                ? new mongoose.Types.ObjectId(orderId.toString())
                : undefined;

        const txDoc: Record<string, any> = {
            customerId: updated._id,
            restaurantId,
            type: txType,
            points,
            balanceBefore,
            balanceAfter,
            description,
            ...(validOrderId ? { orderId: validOrderId } : {}),
            ...(expiresAt ? { expiresAt } : {}),
            ...(idempotencyKey ? { idempotencyKey } : {}),
            ...(actorUserId ? { actorUserId } : {}),
            ...(reason ? { reason } : {}),
            ...(rewardId ? { rewardId } : {}),
            ...(voucherId ? { voucherId } : {}),
            ...(milestoneId ? { milestoneId } : {}),
        };

        let createdTx: any;
        try {
            const [doc] = await LoyaltyTransaction.create([txDoc], activeSession ? { session: activeSession } : undefined);
            createdTx = doc;
        } catch (err: any) {
            if (idempotencyKey && isDuplicateKeyError(err)) {
                const existing = await LoyaltyTransaction.findOne({ idempotencyKey }).session(activeSession);
                if (existing) {
                    return {
                        pointsCredited: existing.points,
                        newBalance: existing.balanceAfter,
                        txId: existing._id.toString(),
                        alreadyApplied: true,
                    };
                }
            }
            throw err;
        }

        await LoyaltyLot.create(
            [{
                customerId: updated._id,
                restaurantId,
                sourceTxId: createdTx._id,
                ...(validOrderId ? { orderId: validOrderId } : {}),
                source: lotSource,
                pointsOriginal: points,
                pointsRemaining: points,
                earnedAt,
                expiresAt,
                status: 'ACTIVE',
            }],
            activeSession ? { session: activeSession } : undefined
        );

        return {
            pointsCredited: points,
            newBalance: balanceAfter,
            txId: createdTx._id.toString(),
        };
    };

    if (session) {
        return executeCredit(session);
    }
    return runInTransaction(async (txSession) => executeCredit(txSession));
}

/**
 * Atomically debits Customer.loyaltyPoints (guarded >= pointsToRedeem), consumes ACTIVE
 * LoyaltyLots in FIFO order (soonest expiry first, null last), and writes a REDEEMED tx.
 */
export async function consumeLotsFIFO(params: {
    customerId: string | mongoose.Types.ObjectId;
    restaurantId: string | mongoose.Types.ObjectId;
    pointsToRedeem: number;
    pointsPerRupeeRedemption: number;
    expiryMonths: number;
    orderId?: string | mongoose.Types.ObjectId;
    idempotencyKey?: string;
    txType?: LoyaltyTxType;
    description?: string;
    actorUserId?: string | mongoose.Types.ObjectId;
    reason?: string;
    rewardId?: string | mongoose.Types.ObjectId;
    voucherId?: string | mongoose.Types.ObjectId;
    allowHeldBalance?: boolean;
    session?: ClientSession | null;
    now?: Date;
}): Promise<
    | { discountINR: number; newBalance: number; consumed: { lotId: mongoose.Types.ObjectId; points: number }[]; txId?: string; alreadyApplied?: boolean }
    | { error: string }
> {
    const {
        customerId,
        restaurantId,
        pointsToRedeem,
        pointsPerRupeeRedemption,
        expiryMonths,
        orderId,
        idempotencyKey,
        txType = 'REDEEMED',
        description,
        actorUserId,
        reason,
        rewardId,
        voucherId,
        allowHeldBalance = false,
        session = null,
        now = new Date(),
    } = params;

    if (idempotencyKey) {
        const existing = await LoyaltyTransaction.findOne({ idempotencyKey }).session(session);
        if (existing) {
            const discountINR = +(Math.abs(existing.points) / pointsPerRupeeRedemption).toFixed(2);
            return {
                discountINR,
                newBalance: existing.balanceAfter,
                consumed: existing.consumed || [],
                txId: existing._id.toString(),
                alreadyApplied: true,
            };
        }
    }

    await ensureLotsForCustomer(customerId, restaurantId, expiryMonths, session, now);

    const balanceGuard = allowHeldBalance
        ? { loyaltyPoints: { $gte: pointsToRedeem } }
        : {
              $expr: {
                  $gte: [
                      { $subtract: ['$loyaltyPoints', { $ifNull: ['$heldPoints', 0] }] },
                      pointsToRedeem,
                  ],
              },
          };

    const updated = await Customer.findOneAndUpdate(
        { _id: customerId, restaurantId, ...balanceGuard },
        { $inc: { loyaltyPoints: -pointsToRedeem } },
        { new: true, ...(session ? { session } : {}) }
    );

    if (!updated) {
        const exists = await Customer.exists({ _id: customerId, restaurantId }).session(session);
        return {
            error: exists
                ? allowHeldBalance
                    ? 'Insufficient points'
                    : 'Insufficient available loyalty points'
                : 'Customer not found',
        };
    }

    const activeLots = await LoyaltyLot.find({
        customerId: updated._id,
        restaurantId,
        status: 'ACTIVE',
        pointsRemaining: { $gt: 0 },
    }).session(session);

    const orderedLots = sortLotsFIFO(activeLots);
    let remainingToConsume = pointsToRedeem;
    const consumed: { lotId: mongoose.Types.ObjectId; points: number }[] = [];

    for (const lot of orderedLots) {
        if (remainingToConsume <= 0) break;
        const take = Math.min(lot.pointsRemaining, remainingToConsume);
        if (take <= 0) continue;

        lot.pointsRemaining -= take;
        if (lot.pointsRemaining === 0) {
            lot.status = 'CONSUMED';
        }
        await lot.save(session ? { session } : undefined);
        consumed.push({ lotId: lot._id as mongoose.Types.ObjectId, points: take });
        remainingToConsume -= take;
    }

    const discountINR = +(pointsToRedeem / pointsPerRupeeRedemption).toFixed(2);
    const balanceAfter = updated.loyaltyPoints;
    const balanceBefore = balanceAfter + pointsToRedeem;
    const validOrderId =
        orderId && mongoose.Types.ObjectId.isValid(orderId.toString())
            ? new mongoose.Types.ObjectId(orderId.toString())
            : undefined;

    const txDoc: Record<string, any> = {
        customerId: updated._id,
        restaurantId,
        type: txType,
        points: -pointsToRedeem,
        balanceBefore,
        balanceAfter,
        description: description || `Redeemed ${pointsToRedeem} pts for ₹${discountINR} discount`,
        consumed,
        ...(validOrderId ? { orderId: validOrderId } : {}),
        ...(idempotencyKey ? { idempotencyKey } : {}),
        ...(actorUserId ? { actorUserId } : {}),
        ...(reason ? { reason } : {}),
        ...(rewardId ? { rewardId } : {}),
        ...(voucherId ? { voucherId } : {}),
    };

    try {
        const [createdTx] = await LoyaltyTransaction.create([txDoc], session ? { session } : undefined);
        return { discountINR, newBalance: balanceAfter, consumed, txId: createdTx._id.toString() };
    } catch (err: any) {
        if (idempotencyKey && isDuplicateKeyError(err)) {
            const existing = await LoyaltyTransaction.findOne({ idempotencyKey }).session(session);
            if (existing) {
                return {
                    discountINR,
                    newBalance: existing.balanceAfter,
                    consumed: existing.consumed || [],
                    txId: existing._id.toString(),
                    alreadyApplied: true,
                };
            }
        }
        throw err;
    }
}

/**
 * Reverses a single LoyaltyTransaction (EARNED/BONUS/REDEEMED) and updates/restores lots.
 */
export async function reverseTransactionAndLot(params: {
    tx: any;
    restaurantId: string | mongoose.Types.ObjectId;
    reason: string;
    reverseKey?: string;
    session?: ClientSession | null;
    now?: Date;
}): Promise<{ reversed: boolean; delta: number }> {
    const { tx, restaurantId, reason, session = null, now = new Date() } = params;
    const reverseKey = params.reverseKey || `reverse:${tx._id.toString()}`;

    const existingRev = await LoyaltyTransaction.findOne({ idempotencyKey: reverseKey }).session(session);
    if (existingRev) {
        return { reversed: false, delta: 0 };
    }

    const oppositeDelta = -tx.points;
    if (oppositeDelta === 0) return { reversed: false, delta: 0 };

    let appliedDelta = oppositeDelta;
    let balanceBefore = 0;
    let balanceAfter = 0;
    let shortfall = 0;

    if (oppositeDelta > 0) {
        // Reversing a REDEEMED debit -> restore points to original lots if still active/unexpired, else RESTORED lot (30d)
        const updated = await Customer.findOneAndUpdate(
            { _id: tx.customerId, restaurantId },
            { $inc: { loyaltyPoints: oppositeDelta } },
            { new: true, ...(session ? { session } : {}) }
        );
        if (!updated) return { reversed: false, delta: 0 };
        balanceAfter = updated.loyaltyPoints;
        balanceBefore = balanceAfter - oppositeDelta;

        const consumedEntries: { lotId: mongoose.Types.ObjectId; points: number }[] = Array.isArray(tx.consumed)
            ? tx.consumed
            : [];

        let restoredTotal = 0;
        const thirtyDaysFromNow = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000);

        for (const entry of consumedEntries) {
            const origLot = await LoyaltyLot.findOne({ _id: entry.lotId, restaurantId }).session(session);
            const canRestoreOriginal =
                origLot &&
                (origLot.status === 'ACTIVE' || origLot.status === 'CONSUMED') &&
                (origLot.expiresAt === null || new Date(origLot.expiresAt) > now);

            if (canRestoreOriginal && origLot) {
                origLot.pointsRemaining += entry.points;
                origLot.status = 'ACTIVE';
                await origLot.save(session ? { session } : undefined);
            } else {
                await LoyaltyLot.create(
                    [{
                        customerId: tx.customerId,
                        restaurantId,
                        sourceTxId: tx._id,
                        orderId: tx.orderId,
                        source: 'RESTORED',
                        pointsOriginal: entry.points,
                        pointsRemaining: entry.points,
                        earnedAt: now,
                        expiresAt: thirtyDaysFromNow,
                        status: 'ACTIVE',
                    }],
                    session ? { session } : undefined
                );
            }
            restoredTotal += entry.points;
        }

        if (restoredTotal < oppositeDelta) {
            const rem = oppositeDelta - restoredTotal;
            await LoyaltyLot.create(
                [{
                    customerId: tx.customerId,
                    restaurantId,
                    sourceTxId: tx._id,
                    orderId: tx.orderId,
                    source: 'RESTORED',
                    pointsOriginal: rem,
                    pointsRemaining: rem,
                    earnedAt: now,
                    expiresAt: thirtyDaysFromNow,
                    status: 'ACTIVE',
                }],
                session ? { session } : undefined
            );
        }
    } else {
        // Reversing a credit (EARNED/BONUS) -> clamp Customer.loyaltyPoints >= 0 and reduce/reverse source lot
        const requestedDebit = Math.abs(oppositeDelta);
        const cur = await Customer.findOne({ _id: tx.customerId, restaurantId })
            .select('loyaltyPoints')
            .session(session);
        if (!cur) return { reversed: false, delta: 0 };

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
                    .session(session);
                if (!latest) break;
                attempt = Math.min(requestedDebit, Math.max(0, latest.loyaltyPoints));
            }
        }

        // Reduce/zero the source lot (and if customer spent from this lot earlier, reduce other active lots up to attempt)
        const sourceLot = await LoyaltyLot.findOne({
            sourceTxId: tx._id,
            restaurantId,
        }).session(session);

        let lotToReduce = Math.abs(appliedDelta);
        if (sourceLot && sourceLot.status === 'ACTIVE' && sourceLot.pointsRemaining > 0) {
            const take = Math.min(sourceLot.pointsRemaining, lotToReduce);
            sourceLot.pointsRemaining -= take;
            if (sourceLot.pointsRemaining === 0) {
                sourceLot.status = 'REVERSED';
            }
            await sourceLot.save(session ? { session } : undefined);
            lotToReduce -= take;
        }
        if (lotToReduce > 0) {
            const extraLots = sortLotsFIFO(
                await LoyaltyLot.find({
                    customerId: tx.customerId,
                    restaurantId,
                    status: 'ACTIVE',
                    pointsRemaining: { $gt: 0 },
                }).session(session)
            );
            for (const el of extraLots) {
                if (lotToReduce <= 0) break;
                const take = Math.min(el.pointsRemaining, lotToReduce);
                el.pointsRemaining -= take;
                if (el.pointsRemaining === 0) el.status = 'REVERSED';
                await el.save(session ? { session } : undefined);
                lotToReduce -= take;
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
                orderId: tx.orderId,
                type: 'REVERSAL',
                points: appliedDelta,
                balanceBefore,
                balanceAfter,
                description: descParts.join(' — '),
                idempotencyKey: reverseKey,
            }],
            session ? { session } : undefined
        );
        return { reversed: true, delta: appliedDelta };
    } catch (err: any) {
        if (!isDuplicateKeyError(err)) throw err;
        return { reversed: false, delta: 0 };
    }
}

/**
 * Expires all ACTIVE lots with expiresAt < now and pointsRemaining > 0.
 * Writes one EXPIRED LoyaltyTransaction per lot (idempotencyKey: expire:<lotId>)
 * and decrements Customer.loyaltyPoints atomically.
 */
export async function expireDueLots(now: Date = new Date()): Promise<{ expiredLots: number; expiredPoints: number }> {
    const cursor = LoyaltyLot.find({
        status: 'ACTIVE',
        pointsRemaining: { $gt: 0 },
        expiresAt: { $ne: null, $lt: now },
    }).cursor({ batchSize: 200 });

    let expiredLots = 0;
    let expiredPoints = 0;

    for await (const lot of cursor) {
        const expectedRem = lot.pointsRemaining;
        if (expectedRem <= 0) continue;

        const claimed = await LoyaltyLot.findOneAndUpdate(
            {
                _id: lot._id,
                status: 'ACTIVE',
                pointsRemaining: expectedRem,
            },
            { $set: { pointsRemaining: 0, status: 'EXPIRED' } },
            { new: true }
        );
        if (!claimed) continue;

        // Atomically decrement Customer.loyaltyPoints (clamped >= 0)
        let balanceBefore = expectedRem;
        let balanceAfter = 0;
        let actualDebit = expectedRem;

        const updatedCust = await Customer.findOneAndUpdate(
            {
                _id: lot.customerId,
                restaurantId: lot.restaurantId,
                loyaltyPoints: { $gte: expectedRem },
            },
            { $inc: { loyaltyPoints: -expectedRem } },
            { new: true }
        );

        if (updatedCust) {
            balanceAfter = updatedCust.loyaltyPoints;
            balanceBefore = balanceAfter + expectedRem;
        } else {
            const cur = await Customer.findOne({ _id: lot.customerId, restaurantId: lot.restaurantId }).select('loyaltyPoints');
            if (cur) {
                actualDebit = Math.max(0, Math.min(expectedRem, cur.loyaltyPoints));
                const clampedCust = await Customer.findOneAndUpdate(
                    { _id: lot.customerId, restaurantId: lot.restaurantId, loyaltyPoints: { $gte: actualDebit } },
                    { $inc: { loyaltyPoints: -actualDebit } },
                    { new: true }
                );
                if (clampedCust) {
                    balanceAfter = clampedCust.loyaltyPoints;
                    balanceBefore = balanceAfter + actualDebit;
                }
            }
        }

        const expireKey = `expire:${lot._id.toString()}`;
        try {
            await LoyaltyTransaction.create({
                customerId: lot.customerId,
                restaurantId: lot.restaurantId,
                orderId: lot.orderId,
                type: 'EXPIRED',
                points: -actualDebit,
                balanceBefore,
                balanceAfter,
                description: `Lot expired (${actualDebit} pts)`,
                idempotencyKey: expireKey,
            });
            expiredLots += 1;
            expiredPoints += actualDebit;
            publishLoyaltyEvent({
                type: 'POINTS_EXPIRED',
                restaurantId: lot.restaurantId.toString(),
                customerId: lot.customerId.toString(),
                lotId: lot._id.toString(),
                points: actualDebit,
                newBalance: balanceAfter,
            });
        } catch (err: any) {
            if (!isDuplicateKeyError(err)) throw err;
        }
    }

    return { expiredLots, expiredPoints };
}
