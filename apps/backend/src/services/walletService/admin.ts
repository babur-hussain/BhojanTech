import mongoose, { ClientSession } from 'mongoose';
import { AppError } from '../../utils/AppError';
import { runInTransaction } from '../../utils/transaction';
import { GiftCard } from '../../models/GiftCard';
import { LoyaltyIncident } from '../../models/LoyaltyIncident';
import { Wallet } from '../../models/Wallet';
import {
  IWalletAdjustmentRequest,
  WalletAdjustmentRequest,
} from '../../models/WalletAdjustmentRequest';
import { WalletBonusLot } from '../../models/WalletBonusLot';
import {
  IWalletRefundRequest,
  WalletRefundPayoutMode,
  WalletRefundRequest,
} from '../../models/WalletRefundRequest';
import { WalletSettings } from '../../models/WalletSettings';
import { WalletTopup } from '../../models/WalletTopup';
import { WalletTransaction } from '../../models/WalletTransaction';
import { publishLoyaltyEvent } from '../loyaltyEngine/events';
import {
  applyBucketCredit,
  getOrCreateWallet,
  getOrInitWalletSettings,
  isDuplicateKeyError,
} from './core';
import { inrToPaise, paiseToInr } from './rules';

// ─── Refund Requests (paidPaise only) ────────────────────────────────────────

export async function requestRefund(params: {
  restaurantId: string;
  customerId: string;
  amountINR: number;
  payoutMode: WalletRefundPayoutMode;
  reason: string;
  actorUserId: string;
  idempotencyKey: string;
  now?: Date;
}): Promise<{ request: IWalletRefundRequest; requiresApproval: boolean; autoApproved?: boolean }> {
  const {
    restaurantId,
    customerId,
    amountINR,
    payoutMode,
    reason,
    actorUserId,
    idempotencyKey,
    now = new Date(),
  } = params;

  const existing = await WalletRefundRequest.findOne({ restaurantId, idempotencyKey });
  if (existing) {
    return {
      request: existing,
      requiresApproval: existing.status === 'PENDING_APPROVAL',
    };
  }

  const settings = await getOrInitWalletSettings(restaurantId);
  const wallet = await getOrCreateWallet(restaurantId, customerId);
  if (wallet.status === 'FROZEN') {
    throw new AppError('Wallet is frozen; unfreeze before requesting refund payout', 400, 'WALLET_FROZEN');
  }

  const amountPaise = inrToPaise(amountINR);
  if (amountPaise <= 0) {
    throw new AppError('Refund amount must be positive', 400, 'INVALID_AMOUNT');
  }
  if (amountPaise > wallet.paidPaise) {
    throw new AppError(
      `Only paid balance (${paiseToInr(wallet.paidPaise).toFixed(2)}) is refundable. Gift and bonus balances are non-refundable.`,
      400,
      'EXCEEDS_REFUNDABLE_PAID_BALANCE'
    );
  }

  const thresholdPaise = inrToPaise(settings.refundApprovalThresholdINR || 0);
  const needsSecondApproval = amountPaise >= thresholdPaise && thresholdPaise > 0;

  if (needsSecondApproval) {
    const reqDoc = await WalletRefundRequest.create({
      restaurantId,
      customerId,
      walletId: wallet._id,
      amountPaise,
      payoutMode,
      reason,
      status: 'PENDING_APPROVAL',
      requestedBy: actorUserId,
      idempotencyKey,
    });
    return { request: reqDoc, requiresApproval: true };
  }

  // Below threshold: immediate approval & guarded paidPaise debit
  const reqId = new mongoose.Types.ObjectId();
  const approvedDoc = await runInTransaction(async (session) => {
    await executeRefundDebit({
      restaurantId,
      customerId,
      walletId: wallet._id,
      refundRequestId: reqId,
      amountPaise,
      payoutMode,
      reason,
      actorUserId,
      idempotencyKey: `refund:${reqId.toString()}`,
      session,
      now,
    });
    try {
      const [doc] = await WalletRefundRequest.create(
        [
          {
            _id: reqId,
            restaurantId,
            customerId,
            walletId: wallet._id,
            amountPaise,
            payoutMode,
            reason,
            status: 'APPROVED',
            requestedBy: actorUserId,
            approvedBy: actorUserId,
            approvedAt: now,
            idempotencyKey,
          },
        ],
        session ? { session } : undefined
      );
      return doc;
    } catch (err) {
      if (!session) {
        await compensatePaidDebit({
          restaurantId,
          customerId,
          walletId: wallet._id,
          amountPaise,
          txKey: `refund:${reqId.toString()}`,
        });
      }
      throw err;
    }
  });

  publishLoyaltyEvent({
    type: 'WALLET_REFUNDED',
    restaurantId,
    customerId,
    walletId: wallet._id.toString(),
    refundRequestId: approvedDoc._id.toString(),
    amountPaise,
    payoutMode,
  });

  return { request: approvedDoc, requiresApproval: false, autoApproved: true };
}

async function executeRefundDebit(params: {
  restaurantId: string | mongoose.Types.ObjectId;
  customerId: string | mongoose.Types.ObjectId;
  walletId: string | mongoose.Types.ObjectId;
  refundRequestId: string | mongoose.Types.ObjectId;
  amountPaise: number;
  payoutMode: string;
  reason: string;
  actorUserId: string | mongoose.Types.ObjectId;
  idempotencyKey: string;
  session?: ClientSession | null;
  now: Date;
}) {
  const existingTx = await WalletTransaction.findOne({ idempotencyKey: params.idempotencyKey }).session(
    params.session || null
  );
  if (existingTx) return;

  const updatedWallet = await Wallet.findOneAndUpdate(
    {
      _id: params.walletId,
      restaurantId: params.restaurantId,
      customerId: params.customerId,
      status: 'ACTIVE',
      paidPaise: { $gte: params.amountPaise },
      $expr: {
        $gte: [
          { $subtract: [{ $add: ['$paidPaise', '$giftPaise', '$bonusPaise'] }, { $ifNull: ['$heldPaise', 0] }] },
          params.amountPaise,
        ],
      },
    },
    { $inc: { paidPaise: -params.amountPaise, version: 1 } },
    { new: true, ...(params.session ? { session: params.session } : {}) }
  );

  if (!updatedWallet) {
    throw new AppError('Insufficient available paid balance or wallet is frozen', 400, 'REFUND_DEBIT_FAILED');
  }

  const total = updatedWallet.paidPaise + updatedWallet.giftPaise + updatedWallet.bonusPaise;
  await WalletTransaction.create(
    [
      {
        restaurantId: params.restaurantId,
        walletId: updatedWallet._id,
        customerId: params.customerId,
        type: 'REFUND_PAYOUT',
        deltas: { paid: -params.amountPaise, gift: 0, bonus: 0 },
        balancesAfter: {
          paid: updatedWallet.paidPaise,
          gift: updatedWallet.giftPaise,
          bonus: updatedWallet.bonusPaise,
          total,
        },
        refundRequestId: params.refundRequestId,
        channel: 'ADMIN',
        actorUserId: params.actorUserId,
        reason: `${params.payoutMode}: ${params.reason}`,
        idempotencyKey: params.idempotencyKey,
        at: params.now,
      },
    ],
    params.session ? { session: params.session } : undefined
  );
}

async function compensatePaidDebit(params: {
  restaurantId: string | mongoose.Types.ObjectId;
  customerId: string | mongoose.Types.ObjectId;
  walletId: string | mongoose.Types.ObjectId;
  amountPaise: number;
  txKey: string;
}) {
  await Wallet.updateOne(
    { _id: params.walletId, restaurantId: params.restaurantId },
    { $inc: { paidPaise: params.amountPaise, version: 1 } }
  );
  await WalletTransaction.deleteOne({ idempotencyKey: params.txKey });
}

export async function approveRefundRequest(params: {
  restaurantId: string;
  requestId: string;
  approverUserId: string;
  expectedAmountPaise?: number;
  now?: Date;
}): Promise<IWalletRefundRequest> {
  const { restaurantId, requestId, approverUserId, expectedAmountPaise, now = new Date() } = params;
  const reqDoc = await WalletRefundRequest.findOne({ _id: requestId, restaurantId });
  if (!reqDoc) throw new AppError('Refund request not found', 404, 'REFUND_REQUEST_NOT_FOUND');

  if (expectedAmountPaise !== undefined && Number(expectedAmountPaise) !== reqDoc.amountPaise) {
    throw new AppError('Refund request amount does not match stored request', 409, 'APPROVAL_REQUEST_MISMATCH');
  }

  if (reqDoc.requestedBy.toString() === approverUserId.toString()) {
    throw new AppError('You cannot approve your own refund request', 403, 'SELF_APPROVAL_FORBIDDEN');
  }
  if (reqDoc.status !== 'PENDING_APPROVAL') {
    throw new AppError(`Refund request is already ${reqDoc.status}`, 400, 'INVALID_STATUS');
  }

  const updated = await runInTransaction(async (session) => {
    await executeRefundDebit({
      restaurantId,
      customerId: reqDoc.customerId,
      walletId: reqDoc.walletId,
      refundRequestId: reqDoc._id,
      amountPaise: reqDoc.amountPaise,
      payoutMode: reqDoc.payoutMode,
      reason: reqDoc.reason,
      actorUserId: approverUserId,
      idempotencyKey: `refund:${reqDoc._id.toString()}`,
      session,
      now,
    });

    const flipped = await WalletRefundRequest.findOneAndUpdate(
      { _id: reqDoc._id, restaurantId, status: 'PENDING_APPROVAL' },
      { $set: { status: 'APPROVED', approvedBy: approverUserId, approvedAt: now } },
      { new: true, ...(session ? { session } : {}) }
    );
    if (!flipped) {
      throw new AppError('Refund request already processed', 409, 'ALREADY_PROCESSED');
    }
    return flipped;
  });

  publishLoyaltyEvent({
    type: 'WALLET_REFUNDED',
    restaurantId,
    customerId: reqDoc.customerId.toString(),
    walletId: reqDoc.walletId.toString(),
    refundRequestId: reqDoc._id.toString(),
    amountPaise: reqDoc.amountPaise,
    payoutMode: reqDoc.payoutMode,
  });

  return updated;
}

export async function rejectRefundRequest(params: {
  restaurantId: string;
  requestId: string;
  actorUserId: string;
  reason: string;
  now?: Date;
}): Promise<IWalletRefundRequest> {
  const updated = await WalletRefundRequest.findOneAndUpdate(
    { _id: params.requestId, restaurantId: params.restaurantId, status: 'PENDING_APPROVAL' },
    {
      $set: {
        status: 'REJECTED',
        rejectedBy: params.actorUserId,
        rejectedAt: params.now || new Date(),
        rejectedReason: params.reason,
      },
    },
    { new: true }
  );
  if (!updated) throw new AppError('Pending refund request not found', 404, 'REFUND_REQUEST_NOT_FOUND');
  return updated;
}

export async function markRefundPaid(params: {
  restaurantId: string;
  requestId: string;
  actorUserId: string;
  payoutRef: string;
  now?: Date;
}): Promise<IWalletRefundRequest> {
  const updated = await WalletRefundRequest.findOneAndUpdate(
    { _id: params.requestId, restaurantId: params.restaurantId, status: 'APPROVED' },
    {
      $set: {
        status: 'PAID',
        paidBy: params.actorUserId,
        paidAt: params.now || new Date(),
        payoutRef: params.payoutRef,
      },
    },
    { new: true }
  );
  if (!updated) {
    throw new AppError('Approved refund request not found', 404, 'REFUND_REQUEST_NOT_FOUND');
  }
  return updated;
}

// ─── Manual Adjustments (requires second approver above threshold) ───────────

async function executeWalletAdjustment(params: {
  restaurantId: string | mongoose.Types.ObjectId;
  customerId: string | mongoose.Types.ObjectId;
  bucket: 'PAID' | 'GIFT' | 'BONUS';
  amountPaise: number;
  bonusExpiryDays?: number | null;
  reason: string;
  actorUserId: string | mongoose.Types.ObjectId;
  adjustmentRequestId?: string | mongoose.Types.ObjectId;
  idempotencyKey: string;
  session?: ClientSession | null;
  now: Date;
}) {
  const {
    restaurantId,
    customerId,
    bucket,
    amountPaise,
    bonusExpiryDays,
    reason,
    actorUserId,
    adjustmentRequestId,
    idempotencyKey,
    session = null,
    now,
  } = params;

  if (amountPaise > 0) {
    const settings = await getOrInitWalletSettings(restaurantId, session);
    const expDays = bonusExpiryDays ?? settings.bonusExpiryDefaultDays ?? null;
    const bonusExpiresAt = bucket === 'BONUS' && expDays && expDays > 0
      ? new Date(now.getTime() + expDays * 86400_000)
      : null;

    await applyBucketCredit({
      restaurantId,
      customerId,
      paidDelta: bucket === 'PAID' ? amountPaise : 0,
      giftDelta: bucket === 'GIFT' ? amountPaise : 0,
      bonusDelta: bucket === 'BONUS' ? amountPaise : 0,
      txType: 'ADJUSTMENT',
      channel: 'ADMIN',
      idempotencyKey,
      bonusExpiresAt,
      adjustmentRequestId,
      actorUserId,
      reason,
      allowFrozen: true,
      session,
      now,
    });
    return;
  }

  // Negative adjustment
  const absPaise = Math.abs(amountPaise);
  const existing = await WalletTransaction.findOne({ idempotencyKey }).session(session);
  if (existing) return;

  const wallet = await getOrCreateWallet(restaurantId, customerId, session);
  const field = bucket === 'PAID' ? 'paidPaise' : bucket === 'GIFT' ? 'giftPaise' : 'bonusPaise';

  const updatedWallet = await Wallet.findOneAndUpdate(
    { _id: wallet._id, restaurantId, [field]: { $gte: absPaise } },
    { $inc: { [field]: -absPaise, version: 1 } },
    { new: true, ...(session ? { session } : {}) }
  );
  if (!updatedWallet) {
    throw new AppError(`Insufficient ${bucket} bucket balance for negative adjustment`, 400, 'INSUFFICIENT_BUCKET_BALANCE');
  }

  if (bucket === 'BONUS') {
    let rem = absPaise;
    const lots = await WalletBonusLot.find({
      restaurantId,
      customerId,
      status: 'ACTIVE',
      remainingPaise: { $gt: 0 },
    })
      .sort({ expiresAt: 1, earnedAt: 1 })
      .session(session);

    for (const lot of lots) {
      if (rem <= 0) break;
      const take = Math.min(lot.remainingPaise, rem);
      rem -= take;
      const newRem = lot.remainingPaise - take;
      await WalletBonusLot.updateOne(
        { _id: lot._id },
        { $inc: { remainingPaise: -take }, $set: { status: newRem === 0 ? 'CONSUMED' : 'ACTIVE' } },
        session ? { session } : undefined
      );
    }
  }

  const totalAfter = updatedWallet.paidPaise + updatedWallet.giftPaise + updatedWallet.bonusPaise;
  await WalletTransaction.create(
    [
      {
        restaurantId,
        walletId: updatedWallet._id,
        customerId,
        type: 'ADJUSTMENT',
        deltas: {
          paid: bucket === 'PAID' ? -absPaise : 0,
          gift: bucket === 'GIFT' ? -absPaise : 0,
          bonus: bucket === 'BONUS' ? -absPaise : 0,
        },
        balancesAfter: {
          paid: updatedWallet.paidPaise,
          gift: updatedWallet.giftPaise,
          bonus: updatedWallet.bonusPaise,
          total: totalAfter,
        },
        adjustmentRequestId,
        channel: 'ADMIN',
        actorUserId,
        reason,
        idempotencyKey,
        at: now,
      },
    ],
    session ? { session } : undefined
  );
}

export async function adjustWallet(params: {
  restaurantId: string;
  customerId: string;
  bucket: 'PAID' | 'GIFT' | 'BONUS';
  amountINR: number;
  bonusExpiryDays?: number | null;
  reason: string;
  actorUserId: string;
  idempotencyKey: string;
  now?: Date;
}): Promise<{
  requiresApproval: boolean;
  request?: IWalletAdjustmentRequest;
  applied?: boolean;
}> {
  const {
    restaurantId,
    customerId,
    bucket,
    amountINR,
    bonusExpiryDays,
    reason,
    actorUserId,
    idempotencyKey,
    now = new Date(),
  } = params;

  const settings = await getOrInitWalletSettings(restaurantId);
  const amountPaise = inrToPaise(amountINR);
  const absPaise = Math.abs(amountPaise);
  const maxPaise = inrToPaise(settings.maxManualAdjustmentINR || 5000);

  if (absPaise <= 0 || absPaise > maxPaise) {
    throw new AppError(
      `Adjustment must be between 0.01 and ${settings.maxManualAdjustmentINR}`,
      400,
      'EXCEEDS_MAX_ADJUSTMENT'
    );
  }

  const wallet = await getOrCreateWallet(restaurantId, customerId);
  const existingReq = await WalletAdjustmentRequest.findOne({ restaurantId, idempotencyKey });
  if (existingReq) {
    return {
      requiresApproval: existingReq.status === 'PENDING_APPROVAL',
      request: existingReq,
      applied: existingReq.status === 'APPROVED',
    };
  }

  const existingTx = await WalletTransaction.findOne({ idempotencyKey });
  if (existingTx) {
    return { requiresApproval: false, applied: true };
  }

  const thresholdPaise = inrToPaise(settings.adjustmentApprovalThresholdINR || 0);
  if (thresholdPaise > 0 && absPaise >= thresholdPaise) {
    const reqDoc = await WalletAdjustmentRequest.create({
      restaurantId,
      customerId,
      walletId: wallet._id,
      bucket,
      amountPaise,
      bonusExpiryDays,
      reason,
      status: 'PENDING_APPROVAL',
      requestedBy: actorUserId,
      idempotencyKey,
    });
    return { requiresApproval: true, request: reqDoc };
  }

  await runInTransaction(async (session) => {
    await executeWalletAdjustment({
      restaurantId,
      customerId,
      bucket,
      amountPaise,
      bonusExpiryDays,
      reason,
      actorUserId,
      idempotencyKey,
      session,
      now,
    });
  });

  return { requiresApproval: false, applied: true };
}

export async function approveAdjustmentRequest(params: {
  restaurantId: string;
  requestId: string;
  approverUserId: string;
  expectedAmountPaise?: number;
  expectedBucket?: string;
  now?: Date;
}): Promise<IWalletAdjustmentRequest> {
  const { restaurantId, requestId, approverUserId, expectedAmountPaise, expectedBucket, now = new Date() } = params;
  const reqDoc = await WalletAdjustmentRequest.findOne({ _id: requestId, restaurantId });
  if (!reqDoc) throw new AppError('Adjustment request not found', 404, 'ADJUSTMENT_REQUEST_NOT_FOUND');

  if (
    (expectedAmountPaise !== undefined && Number(expectedAmountPaise) !== reqDoc.amountPaise) ||
    (expectedBucket !== undefined && String(expectedBucket) !== String(reqDoc.bucket))
  ) {
    throw new AppError('Adjustment request parameters do not match stored request', 409, 'APPROVAL_REQUEST_MISMATCH');
  }

  if (reqDoc.requestedBy.toString() === approverUserId.toString()) {
    throw new AppError('You cannot approve your own adjustment request', 403, 'SELF_APPROVAL_FORBIDDEN');
  }
  if (reqDoc.status !== 'PENDING_APPROVAL') {
    throw new AppError(`Adjustment request is already ${reqDoc.status}`, 400, 'INVALID_STATUS');
  }

  return runInTransaction(async (session) => {
    await executeWalletAdjustment({
      restaurantId,
      customerId: reqDoc.customerId,
      bucket: reqDoc.bucket,
      amountPaise: reqDoc.amountPaise,
      bonusExpiryDays: reqDoc.bonusExpiryDays,
      reason: reqDoc.reason,
      actorUserId: approverUserId,
      adjustmentRequestId: reqDoc._id,
      idempotencyKey: `adj:${reqDoc._id.toString()}`,
      session,
      now,
    });

    const flipped = await WalletAdjustmentRequest.findOneAndUpdate(
      { _id: reqDoc._id, restaurantId, status: 'PENDING_APPROVAL' },
      { $set: { status: 'APPROVED', approvedBy: approverUserId, approvedAt: now } },
      { new: true, ...(session ? { session } : {}) }
    );
    if (!flipped) throw new AppError('Adjustment request already processed', 409, 'ALREADY_PROCESSED');
    return flipped;
  });
}

export async function rejectAdjustmentRequest(params: {
  restaurantId: string;
  requestId: string;
  actorUserId: string;
  reason: string;
  now?: Date;
}): Promise<IWalletAdjustmentRequest> {
  const updated = await WalletAdjustmentRequest.findOneAndUpdate(
    { _id: params.requestId, restaurantId: params.restaurantId, status: 'PENDING_APPROVAL' },
    {
      $set: {
        status: 'REJECTED',
        rejectedBy: params.actorUserId,
        rejectedAt: params.now || new Date(),
        rejectedReason: params.reason,
      },
    },
    { new: true }
  );
  if (!updated) throw new AppError('Pending adjustment request not found', 404, 'ADJUSTMENT_REQUEST_NOT_FOUND');
  return updated;
}

// ─── Bonus Expiry Cron (03:15 IST) ───────────────────────────────────────────

export async function expireBonusLotsCron(now: Date = new Date()): Promise<{
  expiredLots: number;
  expiredPaise: number;
  notifiedCount: number;
}> {
  let expiredLots = 0;
  let expiredPaise = 0;

  const cursor = WalletBonusLot.find({
    status: 'ACTIVE',
    remainingPaise: { $gt: 0 },
    expiresAt: { $ne: null, $lte: now },
  }).cursor({ batchSize: 200 });

  for await (const lot of cursor) {
    const idempotencyKey = `bonusexpiry:${lot._id.toString()}`;
    const already = await WalletTransaction.exists({ idempotencyKey });
    if (already) {
      await WalletBonusLot.updateOne(
        { _id: lot._id, status: 'ACTIVE' },
        { $set: { status: 'EXPIRED', remainingPaise: 0 } }
      );
      continue;
    }

    const flippedLot = await WalletBonusLot.findOneAndUpdate(
      { _id: lot._id, status: 'ACTIVE', remainingPaise: { $gt: 0 } },
      { $set: { status: 'EXPIRED', remainingPaise: 0 } },
      { new: false }
    );
    if (!flippedLot) continue;

    const rem = flippedLot.remainingPaise;
    const updatedWallet = await Wallet.findOneAndUpdate(
      { _id: flippedLot.walletId, restaurantId: flippedLot.restaurantId, bonusPaise: { $gte: rem } },
      { $inc: { bonusPaise: -rem, version: 1 } },
      { new: true }
    );
    const finalWallet =
      updatedWallet ||
      (await Wallet.findOneAndUpdate(
        { _id: flippedLot.walletId, restaurantId: flippedLot.restaurantId },
        { $set: { bonusPaise: 0 }, $inc: { version: 1 } },
        { new: true }
      ));
    if (!finalWallet) continue;

    const total = finalWallet.paidPaise + finalWallet.giftPaise + finalWallet.bonusPaise;
    try {
      await WalletTransaction.create({
        restaurantId: flippedLot.restaurantId,
        walletId: flippedLot.walletId,
        customerId: flippedLot.customerId,
        type: 'BONUS_EXPIRY',
        deltas: { paid: 0, gift: 0, bonus: -rem },
        balancesAfter: {
          paid: finalWallet.paidPaise,
          gift: finalWallet.giftPaise,
          bonus: finalWallet.bonusPaise,
          total,
        },
        channel: 'SYSTEM',
        reason: `Promotional bonus expired (${rem} paise)`,
        idempotencyKey,
        at: now,
      });
      expiredLots += 1;
      expiredPaise += rem;
    } catch (err: any) {
      if (!isDuplicateKeyError(err)) throw err;
    }
  }

  // Emit 3-day WALLET_BONUS_EXPIRING notice once per lot
  const horizon = new Date(now.getTime() + 3 * 24 * 60 * 60 * 1000);
  const dueSoon = await WalletBonusLot.find({
    status: 'ACTIVE',
    remainingPaise: { $gt: 0 },
    expiresAt: { $gt: now, $lte: horizon },
    expiringNotifiedAt: null,
  })
    .select('_id restaurantId customerId walletId remainingPaise expiresAt')
    .limit(500)
    .lean();

  let notifiedCount = 0;
  for (const lot of dueSoon) {
    const marked = await WalletBonusLot.findOneAndUpdate(
      { _id: lot._id, expiringNotifiedAt: null },
      { $set: { expiringNotifiedAt: now } },
      { new: true }
    );
    if (marked) {
      notifiedCount += 1;
      publishLoyaltyEvent({
        type: 'WALLET_BONUS_EXPIRING',
        restaurantId: lot.restaurantId.toString(),
        customerId: lot.customerId.toString(),
        walletId: lot.walletId.toString(),
        lotId: lot._id.toString(),
        remainingPaise: lot.remainingPaise,
        expiresAt: lot.expiresAt!.toISOString(),
      });
    }
  }

  return { expiredLots, expiredPaise, notifiedCount };
}

// ─── Nightly Reconciliation (04:00 IST, never auto-fixes) ─────────────────────

export async function reconcileWalletsCron(
  targetRestaurantId?: string
): Promise<{ checkedRestaurants: number; checkedWallets: number; incidentsCreated: number }> {
  const filter: Record<string, any> = { walletEnabled: true };
  if (targetRestaurantId) filter.restaurantId = targetRestaurantId;

  const settingsList = await WalletSettings.find(filter).select('restaurantId').lean();
  let checkedWallets = 0;
  let incidentsCreated = 0;

  for (const s of settingsList) {
    const rid = s.restaurantId;

    // 1. Per-wallet bucket sum vs ledger sum, and bonusPaise vs ACTIVE lots sum
    const wallets = await Wallet.find({ restaurantId: rid }).lean();
    for (const w of wallets) {
      checkedWallets += 1;
      const [txAgg, lotAgg] = await Promise.all([
        WalletTransaction.aggregate([
          { $match: { restaurantId: rid, walletId: w._id } },
          {
            $group: {
              _id: null,
              paid: { $sum: '$deltas.paid' },
              gift: { $sum: '$deltas.gift' },
              bonus: { $sum: '$deltas.bonus' },
            },
          },
        ]),
        WalletBonusLot.aggregate([
          { $match: { restaurantId: rid, walletId: w._id, status: 'ACTIVE' } },
          { $group: { _id: null, rem: { $sum: '$remainingPaise' } } },
        ]),
      ]);

      const ledgerPaid = txAgg[0]?.paid || 0;
      const ledgerGift = txAgg[0]?.gift || 0;
      const ledgerBonus = txAgg[0]?.bonus || 0;
      const activeLotsSum = lotAgg[0]?.rem || 0;

      const mismatchReasons: string[] = [];
      if (w.paidPaise !== ledgerPaid) mismatchReasons.push(`paid wallet=${w.paidPaise} vs ledger=${ledgerPaid}`);
      if (w.giftPaise !== ledgerGift) mismatchReasons.push(`gift wallet=${w.giftPaise} vs ledger=${ledgerGift}`);
      if (w.bonusPaise !== ledgerBonus) mismatchReasons.push(`bonus wallet=${w.bonusPaise} vs ledger=${ledgerBonus}`);
      if (w.bonusPaise !== activeLotsSum) mismatchReasons.push(`bonusPaise=${w.bonusPaise} vs activeLots=${activeLotsSum}`);

      if (mismatchReasons.length > 0) {
        await LoyaltyIncident.create({
          restaurantId: rid,
          customerId: w.customerId,
          walletId: w._id,
          kind: 'WALLET_RECONCILIATION',
          shortfallPoints: 0,
          shortfallINR: paiseToInr(
            Math.abs(w.paidPaise - ledgerPaid) +
              Math.abs(w.giftPaise - ledgerGift) +
              Math.abs(w.bonusPaise - ledgerBonus)
          ),
          status: 'OPEN',
          notes: `Wallet reconciliation mismatch: ${mismatchReasons.join('; ')}`,
        });
        incidentsCreated += 1;
      }
    }

    // 2. Verify every SUCCEEDED RAZORPAY top-up has exactly one TOPUP ledger row
    const rpTopups = await WalletTopup.find({
      restaurantId: rid,
      method: 'RAZORPAY',
      status: 'SUCCEEDED',
    })
      .select('_id customerId amountPaise')
      .lean();

    for (const tu of rpTopups) {
      const cnt = await WalletTransaction.countDocuments({
        restaurantId: rid,
        topupId: tu._id,
        type: 'TOPUP',
      });
      if (cnt !== 1) {
        await LoyaltyIncident.create({
          restaurantId: rid,
          customerId: tu.customerId,
          topupId: tu._id,
          kind: 'WALLET_RECONCILIATION',
          shortfallPoints: 0,
          shortfallINR: paiseToInr(tu.amountPaise),
          status: 'OPEN',
          notes: `Razorpay top-up ${tu._id.toString()} has ${cnt} TOPUP ledger entries (expected 1).`,
        });
        incidentsCreated += 1;
      }
    }

    // 3. Verify REDEEMED gift cards total vs GIFTCARD_REDEEM ledger sum
    const [gcAgg, gcTxAgg] = await Promise.all([
      GiftCard.aggregate([
        { $match: { restaurantId: rid, status: 'REDEEMED' } },
        { $group: { _id: null, total: { $sum: '$faceValuePaise' } } },
      ]),
      WalletTransaction.aggregate([
        { $match: { restaurantId: rid, type: 'GIFTCARD_REDEEM' } },
        { $group: { _id: null, total: { $sum: '$deltas.gift' } } },
      ]),
    ]);
    const gcRedeemedTotal = gcAgg[0]?.total || 0;
    const gcLedgerTotal = gcTxAgg[0]?.total || 0;
    if (gcRedeemedTotal !== gcLedgerTotal) {
      await LoyaltyIncident.create({
        restaurantId: rid,
        kind: 'WALLET_RECONCILIATION',
        shortfallPoints: 0,
        shortfallINR: paiseToInr(Math.abs(gcRedeemedTotal - gcLedgerTotal)),
        status: 'OPEN',
        notes: `Gift card reconciliation mismatch: REDEEMED total=${gcRedeemedTotal}p vs ledger GIFTCARD_REDEEM=${gcLedgerTotal}p.`,
      });
      incidentsCreated += 1;
    }
  }

  return { checkedRestaurants: settingsList.length, checkedWallets, incidentsCreated };
}
