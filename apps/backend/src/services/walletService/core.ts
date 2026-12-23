import mongoose, { ClientSession } from 'mongoose';
import { AppError } from '../../utils/AppError';
import { isKillSwitchActive } from '../../utils/killSwitches';
import { walletSpendDuration } from '../../utils/metrics';
import { resolveOutletContext } from '../../utils/outletContext';
import { IWallet, Wallet } from '../../models/Wallet';
import { WalletBonusLot } from '../../models/WalletBonusLot';
import { IWalletSettings, WalletSettings } from '../../models/WalletSettings';
import {
  IWalletConsumedAllocation,
  IWalletTransaction,
  WalletChannel,
  WalletTransaction,
} from '../../models/WalletTransaction';
import { publishLoyaltyEvent } from '../loyaltyEngine/events';
import { planWalletSpend } from './rules';

export function isDuplicateKeyError(err: any): boolean {
  return Boolean(
    err &&
      (err.code === 11000 ||
        err.code === 11001 ||
        String(err?.message || '').includes('E11000 duplicate key'))
  );
}

export async function getOrInitWalletSettings(
  restaurantId: string | mongoose.Types.ObjectId,
  session?: ClientSession | null
): Promise<IWalletSettings> {
  let doc = await WalletSettings.findOne({ restaurantId }).session(session || null);
  if (!doc) {
    try {
      const [created] = await WalletSettings.create(
        [{ restaurantId }],
        session ? { session } : undefined
      );
      doc = created;
    } catch (err: any) {
      if (isDuplicateKeyError(err)) {
        doc = await WalletSettings.findOne({ restaurantId }).session(session || null);
      } else {
        throw err;
      }
    }
  }
  return doc!;
}

export async function updateWalletSettings(
  restaurantId: string | mongoose.Types.ObjectId,
  updates: Partial<IWalletSettings>
): Promise<IWalletSettings> {
  const existing = await getOrInitWalletSettings(restaurantId);
  const allowedKeys: Array<keyof IWalletSettings> = [
    'walletEnabled',
    'giftCardsEnabled',
    'maxWalletBalanceINR',
    'maxTopupPerTransactionINR',
    'maxTopupPerDayINR',
    'minTopupINR',
    'allowCustomTopupAmount',
    'customTopupGetsBonus',
    'walletSpendOtpThresholdINR',
    'earnPointsOnWalletSpend',
    'earnPointsOnTopup',
    'earnPointsOnGiftCardPurchase',
    'giftCardValidityMonths',
    'giftCardMinINR',
    'giftCardMaxINR',
    'bonusExpiryDefaultDays',
    'walletBranchRestriction',
    'walletBranchIds',
    'refundApprovalThresholdINR',
    'adjustmentApprovalThresholdINR',
    'maxManualAdjustmentINR',
    'maxCounterTopupPerDayINR',
    'walletTermsText',
  ];

  const patch: Record<string, any> = {};
  for (const k of allowedKeys) {
    if (updates[k] !== undefined) {
      patch[k as string] = updates[k];
    }
  }

  const nextMinTopup = patch.minTopupINR ?? existing.minTopupINR;
  const nextMaxTxTopup = patch.maxTopupPerTransactionINR ?? existing.maxTopupPerTransactionINR;
  if (nextMinTopup > nextMaxTxTopup) {
    throw new AppError('minTopupINR cannot exceed maxTopupPerTransactionINR', 400, 'INVALID_SETTINGS');
  }
  const nextGcMin = patch.giftCardMinINR ?? existing.giftCardMinINR;
  const nextGcMax = patch.giftCardMaxINR ?? existing.giftCardMaxINR;
  if (nextGcMin > nextGcMax) {
    throw new AppError('giftCardMinINR cannot exceed giftCardMaxINR', 400, 'INVALID_SETTINGS');
  }

  const updated = await WalletSettings.findOneAndUpdate(
    { restaurantId },
    { $set: patch },
    { new: true }
  );
  return updated!;
}

export async function getOrCreateWallet(
  restaurantId: string | mongoose.Types.ObjectId,
  customerId: string | mongoose.Types.ObjectId,
  session?: ClientSession | null,
  minorScaleHint?: 1 | 100 | 1000
): Promise<IWallet> {
  let wallet = await Wallet.findOne({ restaurantId, customerId }).session(session || null);
  if (!wallet) {
    let resolvedScale = minorScaleHint;
    if (!resolvedScale) {
      try {
        const ctx = await resolveOutletContext(restaurantId.toString());
        resolvedScale = ctx.minorScale;
      } catch {
        resolvedScale = 100;
      }
    }
    try {
      const [created] = await Wallet.create(
        [
          {
            restaurantId,
            customerId,
            paidPaise: 0,
            giftPaise: 0,
            bonusPaise: 0,
            heldPaise: 0,
            ...(resolvedScale && resolvedScale !== 100 ? { minorScale: resolvedScale } : {}),
            version: 0,
          },
        ],
        session ? { session } : undefined
      );
      wallet = created;
    } catch (err: any) {
      if (isDuplicateKeyError(err)) {
        wallet = await Wallet.findOne({ restaurantId, customerId }).session(session || null);
      } else {
        throw err;
      }
    }
  }
  return wallet!;
}

export function computeWalletBalances(wallet: Pick<IWallet, 'paidPaise' | 'giftPaise' | 'bonusPaise' | 'heldPaise'>) {
  const paid = wallet.paidPaise || 0;
  const gift = wallet.giftPaise || 0;
  const bonus = wallet.bonusPaise || 0;
  const held = wallet.heldPaise || 0;
  const total = paid + gift + bonus;
  const available = Math.max(0, total - held);
  return { paid, gift, bonus, held, total, available };
}

export async function applyBucketCredit(params: {
  restaurantId: string | mongoose.Types.ObjectId;
  customerId: string | mongoose.Types.ObjectId;
  paidDelta?: number;
  giftDelta?: number;
  bonusDelta?: number;
  txType: IWalletTransaction['type'];
  channel: WalletChannel;
  idempotencyKey: string;
  bonusExpiresAt?: Date | null;
  orderId?: string | mongoose.Types.ObjectId;
  invoiceId?: string | mongoose.Types.ObjectId;
  topupId?: string | mongoose.Types.ObjectId;
  giftCardId?: string | mongoose.Types.ObjectId;
  adjustmentRequestId?: string | mongoose.Types.ObjectId;
  actorUserId?: string | mongoose.Types.ObjectId;
  reason?: string;
  allowFrozen?: boolean;
  session?: ClientSession | null;
  now?: Date;
}): Promise<{ wallet: IWallet; tx: IWalletTransaction; alreadyApplied?: boolean }> {
  const stopTimer = walletSpendDuration.startTimer();
  const {
    restaurantId,
    customerId,
    paidDelta = 0,
    giftDelta = 0,
    bonusDelta = 0,
    txType,
    channel,
    idempotencyKey,
    bonusExpiresAt = null,
    orderId,
    invoiceId,
    topupId,
    giftCardId,
    adjustmentRequestId,
    actorUserId,
    reason,
    allowFrozen = false,
    session = null,
    now = new Date(),
  } = params;

  const existingTx = await WalletTransaction.findOne({ idempotencyKey }).session(session);
  if (existingTx) {
    const wallet = await getOrCreateWallet(restaurantId, customerId, session);
    return { wallet, tx: existingTx, alreadyApplied: true };
  }

  if (paidDelta < 0 || giftDelta < 0 || bonusDelta < 0) {
    throw new AppError('Credit delta cannot be negative', 400, 'INVALID_DELTA');
  }
  if (!Number.isInteger(paidDelta) || !Number.isInteger(giftDelta) || !Number.isInteger(bonusDelta)) {
    throw new AppError('Wallet credit must be integer paise', 400, 'INVALID_PAISE');
  }

  await getOrCreateWallet(restaurantId, customerId, session);

  const filter: Record<string, any> = { restaurantId, customerId };
  if (!allowFrozen) {
    filter.status = 'ACTIVE';
  }

  const updatedWallet = await Wallet.findOneAndUpdate(
    filter,
    {
      $inc: {
        paidPaise: paidDelta,
        giftPaise: giftDelta,
        bonusPaise: bonusDelta,
        version: 1,
      },
    },
    { new: true, ...(session ? { session } : {}) }
  );

  if (!updatedWallet) {
    throw new AppError('Wallet is frozen and cannot accept credits', 400, 'WALLET_FROZEN');
  }

  const txId = new mongoose.Types.ObjectId();
  const totalAfter = updatedWallet.paidPaise + updatedWallet.giftPaise + updatedWallet.bonusPaise;

  try {
    const [tx] = await WalletTransaction.create(
      [
        {
          _id: txId,
          restaurantId,
          walletId: updatedWallet._id,
          customerId,
          type: txType,
          deltas: { paid: paidDelta, gift: giftDelta, bonus: bonusDelta },
          balancesAfter: {
            paid: updatedWallet.paidPaise,
            gift: updatedWallet.giftPaise,
            bonus: updatedWallet.bonusPaise,
            total: totalAfter,
          },
          orderId,
          invoiceId,
          topupId,
          giftCardId,
          adjustmentRequestId,
          channel,
          actorUserId,
          reason,
          ...(updatedWallet.minorScale ? { minorScale: updatedWallet.minorScale } : {}),
          idempotencyKey,
          at: now,
        },
      ],
      session ? { session } : undefined
    );

    if (bonusDelta > 0) {
      await WalletBonusLot.create(
        [
          {
            restaurantId,
            walletId: updatedWallet._id,
            customerId,
            sourceTxId: txId,
            amountPaiseOriginal: bonusDelta,
            remainingPaise: bonusDelta,
            earnedAt: now,
            expiresAt: bonusExpiresAt,
            status: 'ACTIVE',
          },
        ],
        session ? { session } : undefined
      );
    }

    return { wallet: updatedWallet, tx };
  } catch (err: any) {
    if (isDuplicateKeyError(err)) {
      if (!session) {
        // Undo $inc if standalone duplicate tx happened concurrently
        await Wallet.updateOne(
          { _id: updatedWallet._id },
          {
            $inc: {
              paidPaise: -paidDelta,
              giftPaise: -giftDelta,
              bonusPaise: -bonusDelta,
              version: 1,
            },
          }
        );
      }
      const dupTx = await WalletTransaction.findOne({ idempotencyKey }).session(session);
      const latestWallet = await getOrCreateWallet(restaurantId, customerId, session);
      if (dupTx) return { wallet: latestWallet, tx: dupTx, alreadyApplied: true };
    }
    throw err;
  }
}

export async function creditBonus(params: {
  restaurantId: string | mongoose.Types.ObjectId;
  customerId: string | mongoose.Types.ObjectId;
  bonusPaise: number;
  expiresAt?: Date | null;
  topupId?: string | mongoose.Types.ObjectId;
  channel?: WalletChannel;
  actorUserId?: string | mongoose.Types.ObjectId;
  reason?: string;
  idempotencyKey: string;
  allowFrozen?: boolean;
  session?: ClientSession | null;
  now?: Date;
}) {
  return applyBucketCredit({
    restaurantId: params.restaurantId,
    customerId: params.customerId,
    bonusDelta: params.bonusPaise,
    bonusExpiresAt: params.expiresAt ?? null,
    txType: 'BONUS',
    channel: params.channel || 'SYSTEM',
    topupId: params.topupId,
    actorUserId: params.actorUserId,
    reason: params.reason,
    idempotencyKey: params.idempotencyKey,
    allowFrozen: params.allowFrozen ?? false,
    session: params.session,
    now: params.now,
  });
}

/**
 * Spends integer paise from a customer's wallet atomically in strict bucket order:
 * bonus (soonest-expiry lots first) -> gift -> paid.
 * Idempotent via `idempotencyKey` (default `walletspend:<orderId>`).
 */
export async function spend(params: {
  restaurantId: string | mongoose.Types.ObjectId;
  customerId: string | mongoose.Types.ObjectId;
  amountPaise: number;
  orderId: string | mongoose.Types.ObjectId;
  invoiceId?: string | mongoose.Types.ObjectId;
  channel: WalletChannel;
  actorUserId?: string | mongoose.Types.ObjectId;
  idempotencyKey?: string;
  reason?: string;
  session?: ClientSession | null;
  now?: Date;
  /** True ONLY for internal webhook capture of an already-placed in-flight WalletHold ("payment wins"). */
  bypassDisableCheck?: boolean;
}): Promise<{ wallet: IWallet; tx: IWalletTransaction; alreadyApplied?: boolean }> {
  const stopTimer = walletSpendDuration.startTimer();
  const {
    restaurantId,
    customerId,
    amountPaise,
    orderId,
    invoiceId,
    channel,
    actorUserId,
    idempotencyKey = `walletspend:${orderId.toString()}`,
    reason,
    session = null,
    now = new Date(),
    bypassDisableCheck = false,
  } = params;

  if (!Number.isInteger(amountPaise) || amountPaise <= 0) {
    throw new AppError('Wallet spend amount must be a positive integer (paise)', 400, 'INVALID_PAISE');
  }

  const existing = await WalletTransaction.findOne({ idempotencyKey }).session(session);
  if (existing) {
    const wallet = await getOrCreateWallet(restaurantId, customerId, session);
    return { wallet, tx: existing, alreadyApplied: true };
  }

  if (!bypassDisableCheck) {
    if (await isKillSwitchActive('WALLET_KILL_SWITCH')) {
      throw new AppError('Store wallet transactions are temporarily paused', 503, 'WALLET_KILL_SWITCH');
    }
    const wSettings = await getOrInitWalletSettings(restaurantId, session);
    if (!wSettings.walletEnabled) {
      throw new AppError('Store wallet is currently disabled', 400, 'WALLET_DISABLED');
    }
  }

  for (let attempt = 0; attempt < 3; attempt++) {
    const wallet = await getOrCreateWallet(restaurantId, customerId, session);
    if (wallet.status === 'FROZEN') {
      throw new AppError('Wallet is frozen and cannot be spent from', 400, 'WALLET_FROZEN');
    }

    const activeLots = await WalletBonusLot.find({
      restaurantId,
      customerId,
      status: 'ACTIVE',
      remainingPaise: { $gt: 0 },
    }).session(session);

    const planned = planWalletSpend({
      amountPaise,
      paidPaise: wallet.paidPaise,
      giftPaise: wallet.giftPaise,
      bonusPaise: wallet.bonusPaise,
      heldPaise: wallet.heldPaise || 0,
      activeLots: activeLots as any,
      now,
    });

    if (!planned.ok) {
      throw new AppError(planned.error, 400, planned.code);
    }

    const { deltas, consumed, lotUpdates } = planned.plan;
    const paidDeduct = -deltas.paid;
    const giftDeduct = -deltas.gift;
    const bonusDeduct = -deltas.bonus;

    const updatedWallet = await Wallet.findOneAndUpdate(
      {
        _id: wallet._id,
        restaurantId,
        customerId,
        status: 'ACTIVE',
        version: wallet.version,
        paidPaise: { $gte: paidDeduct },
        giftPaise: { $gte: giftDeduct },
        bonusPaise: { $gte: bonusDeduct },
        $expr: {
          $gte: [
            { $subtract: [{ $add: ['$paidPaise', '$giftPaise', '$bonusPaise'] }, { $ifNull: ['$heldPaise', 0] }] },
            amountPaise,
          ],
        },
      },
      {
        $inc: {
          paidPaise: deltas.paid,
          giftPaise: deltas.gift,
          bonusPaise: deltas.bonus,
          version: 1,
        },
      },
      { new: true, ...(session ? { session } : {}) }
    );

    if (!updatedWallet) {
      // Concurrent modification detected; check idempotency or retry
      const raceTx = await WalletTransaction.findOne({ idempotencyKey }).session(session);
      if (raceTx) {
        const latestW = await getOrCreateWallet(restaurantId, customerId, session);
        return { wallet: latestW, tx: raceTx, alreadyApplied: true };
      }
      if (attempt < 2) continue;
      throw new AppError('Insufficient available wallet balance', 400, 'INSUFFICIENT_WALLET_BALANCE');
    }

    const appliedLots: Array<{ lotId: string; deductPaise: number }> = [];
    let lotConflict = false;
    for (const lu of lotUpdates) {
      const lotDoc = await WalletBonusLot.findOneAndUpdate(
        {
          _id: lu.lotId,
          restaurantId,
          customerId,
          status: 'ACTIVE',
          remainingPaise: { $gte: lu.deductPaise },
        },
        [
          {
            $set: {
              remainingPaise: { $subtract: ['$remainingPaise', lu.deductPaise] },
              status: {
                $cond: [
                  { $lte: [{ $subtract: ['$remainingPaise', lu.deductPaise] }, 0] },
                  'CONSUMED',
                  'ACTIVE',
                ],
              },
            },
          },
        ],
        { new: true, ...(session ? { session } : {}) }
      );
      if (!lotDoc) {
        lotConflict = true;
        break;
      }
      appliedLots.push({ lotId: lu.lotId, deductPaise: lu.deductPaise });
    }

    if (lotConflict) {
      if (!session) {
        // Standalone rollback of partial lot updates & wallet debit before retry
        for (const al of appliedLots) {
          await WalletBonusLot.updateOne(
            { _id: al.lotId },
            { $inc: { remainingPaise: al.deductPaise }, $set: { status: 'ACTIVE' } }
          );
        }
        await Wallet.updateOne(
          { _id: wallet._id },
          {
            $inc: {
              paidPaise: paidDeduct,
              giftPaise: giftDeduct,
              bonusPaise: bonusDeduct,
              version: 1,
            },
          }
        );
        continue;
      }
      throw new AppError('Concurrent wallet bonus lot update; please retry', 409, 'WALLET_CONTENTION');
    }

    const totalAfter = updatedWallet.paidPaise + updatedWallet.giftPaise + updatedWallet.bonusPaise;
    try {
      const [tx] = await WalletTransaction.create(
        [
          {
            restaurantId,
            walletId: updatedWallet._id,
            customerId,
            type: 'SPEND',
            deltas,
            balancesAfter: {
              paid: updatedWallet.paidPaise,
              gift: updatedWallet.giftPaise,
              bonus: updatedWallet.bonusPaise,
              total: totalAfter,
            },
            orderId,
            invoiceId,
            consumed,
            channel,
            actorUserId,
            reason,
            ...(updatedWallet.minorScale ? { minorScale: updatedWallet.minorScale } : {}),
            idempotencyKey,
            at: now,
          },
        ],
        session ? { session } : undefined
      );

      publishLoyaltyEvent({
        type: 'WALLET_SPENT',
        restaurantId: restaurantId.toString(),
        customerId: customerId.toString(),
        walletId: updatedWallet._id.toString(),
        orderId: orderId.toString(),
        amountPaise,
        channel,
      });

      stopTimer();
      return { wallet: updatedWallet, tx };
    } catch (err: any) {
      if (isDuplicateKeyError(err)) {
        if (!session) {
          for (const al of appliedLots) {
            await WalletBonusLot.updateOne(
              { _id: al.lotId },
              { $inc: { remainingPaise: al.deductPaise }, $set: { status: 'ACTIVE' } }
            );
          }
          await Wallet.updateOne(
            { _id: wallet._id },
            {
              $inc: {
                paidPaise: paidDeduct,
                giftPaise: giftDeduct,
                bonusPaise: bonusDeduct,
                version: 1,
              },
            }
          );
        }
        const dup = await WalletTransaction.findOne({ idempotencyKey }).session(session);
        const latestW = await getOrCreateWallet(restaurantId, customerId, session);
        if (dup) return { wallet: latestW, tx: dup, alreadyApplied: true };
      }
      throw err;
    }
  }

  throw new AppError('Wallet debit failed due to concurrent activity', 409, 'WALLET_CONTENTION');
}

/**
 * Reverses full or partial wallet spend using the original `SPEND` transaction's `consumed[]` buckets.
 * - PAID -> restores to `paidPaise`
 * - GIFT -> restores to `giftPaise`
 * - BONUS -> restores to original lot if ACTIVE and unexpired, else creates a new 7-day restored bonus lot.
 * Allowed on FROZEN wallets (reversal rule).
 */
export async function spendReversal(params: {
  restaurantId: string | mongoose.Types.ObjectId;
  orderId: string | mongoose.Types.ObjectId;
  reversePaise?: number; // omit = reverse entire remaining spend for the order
  reason?: string;
  actorUserId?: string | mongoose.Types.ObjectId;
  channel?: WalletChannel;
  idempotencyKey?: string;
  session?: ClientSession | null;
  now?: Date;
}): Promise<{ reversed: boolean; reversedPaise: number; tx?: IWalletTransaction; alreadyApplied?: boolean }> {
  const stopTimer = walletSpendDuration.startTimer();
  const {
    restaurantId,
    orderId,
    reversePaise,
    reason = 'Order cancelled / reversed',
    actorUserId,
    channel = 'SYSTEM',
    idempotencyKey = `walletrev:${orderId.toString()}`,
    session = null,
    now = new Date(),
  } = params;

  const existingRev = await WalletTransaction.findOne({ restaurantId, idempotencyKey }).session(session);
  if (existingRev) {
    const revAmt =
      (existingRev.deltas.paid || 0) +
      (existingRev.deltas.gift || 0) +
      (existingRev.deltas.bonus || 0);
    return { reversed: true, reversedPaise: revAmt, tx: existingRev, alreadyApplied: true };
  }

  const spendTx = await WalletTransaction.findOne({
    restaurantId,
    orderId,
    type: 'SPEND',
  }).session(session);
  if (!spendTx) {
    return { reversed: false, reversedPaise: 0 };
  }

  const totalSpent =
    Math.abs(spendTx.deltas.paid) +
    Math.abs(spendTx.deltas.gift) +
    Math.abs(spendTx.deltas.bonus);

  // Sum any previous partial reversals for this order
  const priorReversals = await WalletTransaction.find({
    restaurantId,
    orderId,
    type: 'SPEND_REVERSAL',
  })
    .select('deltas')
    .session(session)
    .lean();

  const alreadyReversedTotal = priorReversals.reduce(
    (s, r: any) => s + (r.deltas?.paid || 0) + (r.deltas?.gift || 0) + (r.deltas?.bonus || 0),
    0
  );
  const remainingReversible = Math.max(0, totalSpent - alreadyReversedTotal);
  if (remainingReversible <= 0) {
    return { reversed: false, reversedPaise: 0 };
  }

  const targetReverse =
    reversePaise !== undefined ? Math.min(remainingReversible, Math.max(0, Math.round(reversePaise))) : remainingReversible;
  if (targetReverse <= 0) {
    return { reversed: false, reversedPaise: 0 };
  }

  // Refund order across original consumed entries: PAID first (customer cash back into paid),
  // then GIFT, then BONUS (matches LIFO / reverse-of-spend order cleanly!).
  let rem = targetReverse;
  let paidRestore = 0;
  let giftRestore = 0;
  let bonusRestore = 0;
  const restoredEntries: IWalletConsumedAllocation[] = [];
  const consumedReversedOrder = [...(spendTx.consumed || [])].reverse();

  // Compute remaining capacity per bucket based on already-reversed totals
  const paidSpentOrig = Math.abs(spendTx.deltas.paid || 0);
  const giftSpentOrig = Math.abs(spendTx.deltas.gift || 0);
  const paidAlready = priorReversals.reduce((s, r: any) => s + (r.deltas?.paid || 0), 0);
  const giftAlready = priorReversals.reduce((s, r: any) => s + (r.deltas?.gift || 0), 0);
  let bonusAlready = priorReversals.reduce((s, r: any) => s + (r.deltas?.bonus || 0), 0);

  let paidCap = Math.max(0, paidSpentOrig - paidAlready);
  let giftCap = Math.max(0, giftSpentOrig - giftAlready);

  for (const item of consumedReversedOrder) {
    if (rem <= 0) break;
    if (item.bucket === 'PAID') {
      const take = Math.min(rem, item.paise, paidCap);
      if (take > 0) {
        paidRestore += take;
        paidCap -= take;
        rem -= take;
        restoredEntries.push({ bucket: 'PAID', paise: take });
      }
    } else if (item.bucket === 'GIFT') {
      const take = Math.min(rem, item.paise, giftCap);
      if (take > 0) {
        giftRestore += take;
        giftCap -= take;
        rem -= take;
        restoredEntries.push({ bucket: 'GIFT', paise: take });
      }
    } else if (item.bucket === 'BONUS') {
      // Skip bonus portions previously reversed by earlier partial reversals
      const skip = Math.min(bonusAlready, item.paise);
      bonusAlready -= skip;
      const lotAvail = item.paise - skip;
      const take = Math.min(rem, lotAvail);
      if (take > 0) {
        bonusRestore += take;
        rem -= take;
        restoredEntries.push({ bucket: 'BONUS', lotId: item.lotId, paise: take });
      }
    }
  }

  const totalRestore = paidRestore + giftRestore + bonusRestore;
  if (totalRestore <= 0) return { reversed: false, reversedPaise: 0 };

  const wallet = await Wallet.findOneAndUpdate(
    { _id: spendTx.walletId, restaurantId },
    {
      $inc: {
        paidPaise: paidRestore,
        giftPaise: giftRestore,
        bonusPaise: bonusRestore,
        version: 1,
      },
    },
    { new: true, ...(session ? { session } : {}) }
  );
  if (!wallet) return { reversed: false, reversedPaise: 0 };

  const revTxId = new mongoose.Types.ObjectId();
  const totalAfter = wallet.paidPaise + wallet.giftPaise + wallet.bonusPaise;
  const restored7d = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000);

  for (const entry of restoredEntries) {
    if (entry.bucket !== 'BONUS') continue;
    let restoredToOriginal = false;
    if (entry.lotId) {
      const origLot = await WalletBonusLot.findOne({
        _id: entry.lotId,
        restaurantId,
      }).session(session);
      if (
        origLot &&
        (origLot.status === 'ACTIVE' || origLot.status === 'CONSUMED') &&
        (!origLot.expiresAt || origLot.expiresAt > now)
      ) {
        await WalletBonusLot.updateOne(
          { _id: origLot._id },
          { $inc: { remainingPaise: entry.paise }, $set: { status: 'ACTIVE' } },
          session ? { session } : undefined
        );
        restoredToOriginal = true;
      }
    }
    if (!restoredToOriginal) {
      await WalletBonusLot.create(
        [
          {
            restaurantId,
            walletId: wallet._id,
            customerId: wallet.customerId,
            sourceTxId: revTxId,
            amountPaiseOriginal: entry.paise,
            remainingPaise: entry.paise,
            earnedAt: now,
            expiresAt: restored7d,
            status: 'ACTIVE',
          },
        ],
        session ? { session } : undefined
      );
    }
  }

  const [revTx] = await WalletTransaction.create(
    [
      {
        _id: revTxId,
        restaurantId,
        walletId: wallet._id,
        customerId: wallet.customerId,
        type: 'SPEND_REVERSAL',
        deltas: { paid: paidRestore, gift: giftRestore, bonus: bonusRestore },
        balancesAfter: {
          paid: wallet.paidPaise,
          gift: wallet.giftPaise,
          bonus: wallet.bonusPaise,
          total: totalAfter,
        },
        orderId,
        consumed: restoredEntries,
        channel,
        actorUserId,
        reason,
        idempotencyKey,
        at: now,
      },
    ],
    session ? { session } : undefined
  );

  return { reversed: true, reversedPaise: totalRestore, tx: revTx };
}

export async function freezeWallet(params: {
  restaurantId: string | mongoose.Types.ObjectId;
  customerId: string | mongoose.Types.ObjectId;
  reason: string;
  actorUserId: string | mongoose.Types.ObjectId;
}): Promise<IWallet> {
  const wallet = await getOrCreateWallet(params.restaurantId, params.customerId);
  const updated = await Wallet.findOneAndUpdate(
    { _id: wallet._id, restaurantId: params.restaurantId },
    {
      $set: {
        status: 'FROZEN',
        frozenReason: params.reason,
        frozenAt: new Date(),
        frozenBy: params.actorUserId,
      },
      $inc: { version: 1 },
    },
    { new: true }
  );
  return updated!;
}

export async function unfreezeWallet(params: {
  restaurantId: string | mongoose.Types.ObjectId;
  customerId: string | mongoose.Types.ObjectId;
}): Promise<IWallet> {
  const wallet = await getOrCreateWallet(params.restaurantId, params.customerId);
  const updated = await Wallet.findOneAndUpdate(
    { _id: wallet._id, restaurantId: params.restaurantId },
    {
      $set: { status: 'ACTIVE' },
      $unset: { frozenReason: '', frozenAt: '', frozenBy: '' },
      $inc: { version: 1 },
    },
    { new: true }
  );
  return updated!;
}

/**
 * Reverses unspent PAID (top-up) or GIFT (gift card) balance on external Razorpay refund/dispute.
 * Never makes any bucket negative; freezes wallet atomically if part of the amount was already spent.
 */
export async function reverseExternalTopupOrGiftBucket(params: {
  restaurantId: string | mongoose.Types.ObjectId;
  customerId: string | mongoose.Types.ObjectId;
  bucket: 'PAID' | 'GIFT';
  targetPaise: number;
  topupId?: string | mongoose.Types.ObjectId;
  giftCardId?: string | mongoose.Types.ObjectId;
  idempotencyKey: string;
  freezeReasonIfShortfall: string;
  reason: string;
  session?: ClientSession | null;
  now?: Date;
}): Promise<{
  wallet: IWallet;
  tx: IWalletTransaction;
  reversedPaise: number;
  shortfallPaise: number;
  frozen: boolean;
  alreadyApplied?: boolean;
}> {
  const stopTimer = walletSpendDuration.startTimer();
  const {
    restaurantId,
    customerId,
    bucket,
    targetPaise,
    topupId,
    giftCardId,
    idempotencyKey,
    freezeReasonIfShortfall,
    reason,
    session = null,
    now = new Date(),
  } = params;

  if (!Number.isInteger(targetPaise) || targetPaise < 0) {
    throw new AppError('targetPaise must be a non-negative integer', 400, 'INVALID_PAISE');
  }

  const existingTx = await WalletTransaction.findOne({ restaurantId, idempotencyKey }).session(session);
  if (existingTx) {
    const wallet = await getOrCreateWallet(restaurantId, customerId, session);
    const revAmt = Math.abs(bucket === 'PAID' ? existingTx.deltas.paid : existingTx.deltas.gift);
    return {
      wallet,
      tx: existingTx,
      reversedPaise: revAmt,
      shortfallPaise: Math.max(0, targetPaise - revAmt),
      frozen: wallet.status === 'FROZEN',
      alreadyApplied: true,
    };
  }

  const bucketField = bucket === 'PAID' ? 'paidPaise' : 'giftPaise';

  for (let attempt = 0; attempt < 4; attempt++) {
    const wallet = await getOrCreateWallet(restaurantId, customerId, session);
    const currentBucket = bucket === 'PAID' ? wallet.paidPaise : wallet.giftPaise;
    const totalAvail = Math.max(
      0,
      wallet.paidPaise + wallet.giftPaise + wallet.bonusPaise - (wallet.heldPaise || 0)
    );
    const deductPaise = Math.min(targetPaise, currentBucket, totalAvail);
    const shortfallPaise = Math.max(0, targetPaise - deductPaise);

    const setFields: Record<string, any> =
      shortfallPaise > 0
        ? {
            status: 'FROZEN',
            frozenReason: freezeReasonIfShortfall,
            frozenAt: wallet.frozenAt || now,
          }
        : {};

    const updatedWallet = await Wallet.findOneAndUpdate(
      {
        _id: wallet._id,
        restaurantId,
        version: wallet.version,
        ...(deductPaise > 0 ? { [bucketField]: { $gte: deductPaise } } : {}),
      },
      {
        ...(deductPaise > 0
          ? { $inc: { [bucketField]: -deductPaise, version: 1 } }
          : { $inc: { version: 1 } }),
        ...(Object.keys(setFields).length > 0 ? { $set: setFields } : {}),
      },
      { new: true, ...(session ? { session } : {}) }
    );

    if (!updatedWallet) {
      const raceTx = await WalletTransaction.findOne({ restaurantId, idempotencyKey }).session(session);
      if (raceTx) {
        const latestW = await getOrCreateWallet(restaurantId, customerId, session);
        const revAmt = Math.abs(bucket === 'PAID' ? raceTx.deltas.paid : raceTx.deltas.gift);
        return {
          wallet: latestW,
          tx: raceTx,
          reversedPaise: revAmt,
          shortfallPaise: Math.max(0, targetPaise - revAmt),
          frozen: latestW.status === 'FROZEN',
          alreadyApplied: true,
        };
      }
      if (attempt < 3) continue;
      throw new AppError('Concurrent wallet modification during reversal', 409, 'WALLET_CONFLICT');
    }

    const paidDelta = bucket === 'PAID' ? -deductPaise : 0;
    const giftDelta = bucket === 'GIFT' ? -deductPaise : 0;
    const totalAfter = updatedWallet.paidPaise + updatedWallet.giftPaise + updatedWallet.bonusPaise;

    try {
      const [tx] = await WalletTransaction.create(
        [
          {
            restaurantId,
            walletId: updatedWallet._id,
            customerId,
            type: 'TOPUP_REVERSAL',
            deltas: { paid: paidDelta, gift: giftDelta, bonus: 0 },
            balancesAfter: {
              paid: updatedWallet.paidPaise,
              gift: updatedWallet.giftPaise,
              bonus: updatedWallet.bonusPaise,
              total: totalAfter,
            },
            topupId,
            giftCardId,
            channel: 'SYSTEM',
            reason,
            idempotencyKey,
            at: now,
          },
        ],
        session ? { session } : undefined
      );

      return {
        wallet: updatedWallet,
        tx,
        reversedPaise: deductPaise,
        shortfallPaise,
        frozen: updatedWallet.status === 'FROZEN',
      };
    } catch (err: any) {
      if (isDuplicateKeyError(err)) {
        if (!session && deductPaise > 0) {
          await Wallet.updateOne(
            { _id: updatedWallet._id, restaurantId },
            { $inc: { [bucketField]: deductPaise, version: 1 } }
          );
        }
        const dupTx = await WalletTransaction.findOne({ restaurantId, idempotencyKey }).session(session);
        const latestW = await getOrCreateWallet(restaurantId, customerId, session);
        if (dupTx) {
          const revAmt = Math.abs(bucket === 'PAID' ? dupTx.deltas.paid : dupTx.deltas.gift);
          return {
            wallet: latestW,
            tx: dupTx,
            reversedPaise: revAmt,
            shortfallPaise: Math.max(0, targetPaise - revAmt),
            frozen: latestW.status === 'FROZEN',
            alreadyApplied: true,
          };
        }
      }
      throw err;
    }
  }

  throw new AppError('Wallet external reversal failed after retries', 500, 'WALLET_REVERSAL_FAILED');
}
