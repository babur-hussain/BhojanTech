import mongoose, { ClientSession } from 'mongoose';
import { AppError } from '../../utils/AppError';
import { LoyaltyIncident } from '../../models/LoyaltyIncident';
import { Wallet } from '../../models/Wallet';
import { WalletHold } from '../../models/WalletHold';
import { WalletTransaction } from '../../models/WalletTransaction';
import { computeWalletBalances, getOrCreateWallet, getOrInitWalletSettings, isDuplicateKeyError, spend } from './core';
import { isKillSwitchActive } from '../../utils/killSwitches';
import { paiseToInr } from './rules';

export const WALLET_HOLD_TTL_MS = 20 * 60 * 1000;

async function releasePriorWalletHolds(
  restaurantId: string | mongoose.Types.ObjectId,
  customerId: string | mongoose.Types.ObjectId,
  session?: ClientSession | null
): Promise<void> {
  const active = await WalletHold.find({
    restaurantId,
    customerId,
    status: 'HELD',
  }).session(session || null);

  for (const h of active) {
    const flipped = await WalletHold.findOneAndUpdate(
      { _id: h._id, status: 'HELD' },
      { $set: { status: 'RELEASED' } },
      { new: true, ...(session ? { session } : {}) }
    );
    if (flipped) {
      await Wallet.updateOne(
        { _id: h.walletId, restaurantId, heldPaise: { $gte: h.amountPaise } },
        { $inc: { heldPaise: -h.amountPaise, version: 1 } },
        session ? { session } : undefined
      );
    }
  }
}

/**
 * Places a 20-minute wallet hold for split wallet + Razorpay online checkout.
 * Enforces available = paid + gift + bonus - held >= amountPaise and at most 1 HELD hold per customer.
 */
export async function holdForOrder(params: {
  restaurantId: string | mongoose.Types.ObjectId;
  customerId: string | mongoose.Types.ObjectId;
  orderId: string | mongoose.Types.ObjectId;
  amountPaise: number;
  session?: ClientSession | null;
  now?: Date;
}): Promise<{ hold: any; alreadyExists?: boolean }> {
  const { restaurantId, customerId, orderId, amountPaise, session = null, now = new Date() } = params;
  if (!Number.isInteger(amountPaise) || amountPaise <= 0) {
    throw new AppError('Wallet hold amount must be positive integer paise', 400, 'INVALID_PAISE');
  }

  const idempotencyKey = `hold:${orderId.toString()}`;
  const existing = await WalletHold.findOne({ restaurantId, idempotencyKey }).session(session);
  if (existing) {
    return { hold: existing, alreadyExists: true };
  }

  if (await isKillSwitchActive('WALLET_KILL_SWITCH')) {
    throw new AppError('Store wallet transactions are temporarily paused', 503, 'WALLET_KILL_SWITCH');
  }
  const wSettings = await getOrInitWalletSettings(restaurantId, session);
  if (!wSettings.walletEnabled) {
    throw new AppError('Store wallet is currently disabled', 400, 'WALLET_DISABLED');
  }

  const wallet = await getOrCreateWallet(restaurantId, customerId, session);
  if (wallet.status === 'FROZEN') {
    throw new AppError('Wallet is frozen and cannot be used', 400, 'WALLET_FROZEN');
  }

  await releasePriorWalletHolds(restaurantId, customerId, session);

  const reservedWallet = await Wallet.findOneAndUpdate(
    {
      _id: wallet._id,
      restaurantId,
      customerId,
      status: 'ACTIVE',
      $expr: {
        $gte: [
          { $subtract: [{ $add: ['$paidPaise', '$giftPaise', '$bonusPaise'] }, { $ifNull: ['$heldPaise', 0] }] },
          amountPaise,
        ],
      },
    },
    { $inc: { heldPaise: amountPaise, version: 1 } },
    { new: true, ...(session ? { session } : {}) }
  );

  if (!reservedWallet) {
    throw new AppError('Insufficient available wallet balance', 400, 'INSUFFICIENT_WALLET_BALANCE');
  }

  const expiresAt = new Date(now.getTime() + WALLET_HOLD_TTL_MS);
  try {
    const [hold] = await WalletHold.create(
      [
        {
          restaurantId,
          customerId,
          walletId: reservedWallet._id,
          orderId,
          amountPaise,
          status: 'HELD',
          expiresAt,
          idempotencyKey,
        },
      ],
      session ? { session } : undefined
    );
    return { hold };
  } catch (err: any) {
    if (!session) {
      await Wallet.updateOne(
        { _id: reservedWallet._id, heldPaise: { $gte: amountPaise } },
        { $inc: { heldPaise: -amountPaise, version: 1 } }
      );
    }
    if (isDuplicateKeyError(err)) {
      const dup = await WalletHold.findOne({ restaurantId, idempotencyKey }).session(session);
      if (dup) return { hold: dup, alreadyExists: true };
    }
    throw err;
  }
}

export async function releaseHold(params: {
  restaurantId: string | mongoose.Types.ObjectId;
  orderId: string | mongoose.Types.ObjectId;
  newStatus?: 'RELEASED' | 'EXPIRED';
  session?: ClientSession | null;
}): Promise<{ released: boolean; paiseReleased: number }> {
  const { restaurantId, orderId, newStatus = 'RELEASED', session = null } = params;
  const hold = await WalletHold.findOneAndUpdate(
    { restaurantId, orderId, status: 'HELD' },
    { $set: { status: newStatus } },
    { new: true, ...(session ? { session } : {}) }
  );
  if (!hold) return { released: false, paiseReleased: 0 };

  const dec = await Wallet.findOneAndUpdate(
    { _id: hold.walletId, restaurantId, heldPaise: { $gte: hold.amountPaise } },
    { $inc: { heldPaise: -hold.amountPaise, version: 1 } },
    { new: true, ...(session ? { session } : {}) }
  );
  if (!dec) {
    await Wallet.updateOne(
      { _id: hold.walletId, restaurantId },
      { $set: { heldPaise: 0 }, $inc: { version: 1 } },
      session ? { session } : undefined
    );
  }
  return { released: true, paiseReleased: hold.amountPaise };
}

/**
 * Captures a WalletHold upon Razorpay webhook confirmation.
 * - Normal HELD: decrements `heldPaise` then runs `spend` cleanly (FIFO buckets).
 * - Late webhook after expiry: payment wins! Debits up to total available (ignoring freeze if needed via shortfall incident) and records `WALLET_HOLD_SHORTFALL` if balance fell short.
 */
export async function captureHold(params: {
  restaurantId: string | mongoose.Types.ObjectId;
  orderId: string | mongoose.Types.ObjectId;
  session?: ClientSession | null;
  now?: Date;
}): Promise<{
  captured: boolean;
  alreadyCaptured?: boolean;
  spentPaise: number;
  incidentCreated?: boolean;
}> {
  const { restaurantId, orderId, session = null, now = new Date() } = params;

  const hold = await WalletHold.findOne({ restaurantId, orderId }).session(session);
  if (!hold) {
    return { captured: false, spentPaise: 0 };
  }
  if (hold.status === 'CAPTURED') {
    return { captured: true, alreadyCaptured: true, spentPaise: hold.amountPaise };
  }

  // If spend transaction already exists idempotently
  const existingTx = await WalletTransaction.findOne({
    restaurantId,
    idempotencyKey: `walletspend:${orderId.toString()}`,
  }).session(session);
  if (existingTx) {
    await WalletHold.updateOne(
      { _id: hold._id, status: 'HELD' },
      { $set: { status: 'CAPTURED' } },
      session ? { session } : undefined
    );
    return { captured: true, alreadyCaptured: true, spentPaise: hold.amountPaise };
  }

  const flipped = await WalletHold.findOneAndUpdate(
    { _id: hold._id, status: 'HELD' },
    { $set: { status: 'CAPTURED' } },
    { new: true, ...(session ? { session } : {}) }
  );

  if (flipped) {
    // Release heldPaise before guarded spend
    await Wallet.updateOne(
      { _id: hold.walletId, restaurantId, heldPaise: { $gte: hold.amountPaise } },
      { $inc: { heldPaise: -hold.amountPaise, version: 1 } },
      session ? { session } : undefined
    );
  }

  // Try full spend first; if late capture or frozen causes shortfall, absorb via WALLET_HOLD_SHORTFALL incident
  try {
    await spend({
      restaurantId,
      customerId: hold.customerId,
      amountPaise: hold.amountPaise,
      orderId,
      channel: 'ONLINE',
      reason: flipped ? 'Split Razorpay order capture' : `Late webhook capture after hold ${hold.status}`,
      session,
      now,
      bypassDisableCheck: true,
    });
    return { captured: true, spentPaise: hold.amountPaise };
  } catch {
    // Late webhook or wallet became frozen / underfunded: debit whatever available & record shortfall incident
    const wallet = await getOrCreateWallet(restaurantId, hold.customerId, session);
    const bal = computeWalletBalances(wallet);
    const debitable = wallet.status === 'ACTIVE' ? Math.min(bal.available, hold.amountPaise) : 0;
    let actualSpent = 0;

    if (debitable > 0) {
      try {
        await spend({
          restaurantId,
          customerId: hold.customerId,
          amountPaise: debitable,
          orderId,
          channel: 'ONLINE',
          reason: 'Partial late capture',
          session,
          now,
          bypassDisableCheck: true,
        });
        actualSpent = debitable;
      } catch {
        actualSpent = 0;
      }
    }

    const shortfall = hold.amountPaise - actualSpent;
    await WalletHold.updateOne(
      { _id: hold._id },
      { $set: { status: 'CAPTURED' } },
      session ? { session } : undefined
    );

    if (shortfall > 0) {
      await LoyaltyIncident.create(
        [
          {
            restaurantId,
            customerId: hold.customerId,
            orderId,
            walletId: wallet._id,
            kind: 'WALLET_HOLD_SHORTFALL',
            shortfallPoints: 0,
            shortfallINR: paiseToInr(shortfall),
            status: 'OPEN',
            notes: `Late payment webhook for split wallet hold (${hold.status}): requested ₹${paiseToInr(hold.amountPaise)}, collected ₹${paiseToInr(actualSpent)}, shortfall ₹${paiseToInr(shortfall)}.`,
          },
        ],
        session ? { session } : undefined
      );
      return { captured: true, spentPaise: actualSpent, incidentCreated: true };
    }
    return { captured: true, spentPaise: actualSpent };
  }
}

export async function sweepExpiredWalletHolds(now: Date = new Date()): Promise<{ expiredCount: number }> {
  const expired = await WalletHold.find({
    status: 'HELD',
    expiresAt: { $lte: now },
  })
    .select('restaurantId orderId')
    .limit(500)
    .lean();

  let expiredCount = 0;
  for (const h of expired) {
    const r = await releaseHold({
      restaurantId: h.restaurantId,
      orderId: h.orderId,
      newStatus: 'EXPIRED',
    });
    if (r.released) expiredCount += 1;
  }
  return { expiredCount };
}
