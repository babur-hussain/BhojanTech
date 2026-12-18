import crypto from 'crypto';
import mongoose, { ClientSession } from 'mongoose';
import { Customer } from '../../models/Customer';
import { LoyaltyIncident } from '../../models/LoyaltyIncident';
import { ILoyaltyReward, LoyaltyReward } from '../../models/LoyaltyReward';
import { LoyaltyTransaction } from '../../models/LoyaltyTransaction';
import { MenuItem } from '../../models/MenuItem';
import { IRewardTemplate } from '../../models/rewardTemplate';
import { IRewardVoucher, RewardVoucher, VoucherSource } from '../../models/RewardVoucher';
import { AppError } from '../../utils/AppError';
import { getISTDateISO, getISTDayRange } from '../../utils/istDate';
import { publishLoyaltyEvent } from '../loyaltyEngine/events';
import {
  computeExpiryDate,
  consumeLotsFIFO,
  createLotAndCredit,
  isDuplicateKeyError,
} from '../loyaltyEngine/lots';
import { getOrInitSettings } from '../loyaltyEngine';
import {
  evaluateVoucher,
  tierMeetsRequirement,
  VoucherEvaluationResult,
  VoucherOrderContext,
} from './rules';

const VOUCHER_CHARSET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const VOUCHER_RESERVE_TTL_MS = 20 * 60 * 1000;

export function generateRandomVoucherCode(length = 8): string {
  let out = '';
  for (let i = 0; i < length; i++) {
    out += VOUCHER_CHARSET[crypto.randomInt(0, VOUCHER_CHARSET.length)];
  }
  return out;
}

export async function generateUniqueVoucherCode(
  restaurantId: string | mongoose.Types.ObjectId,
  session?: ClientSession | null
): Promise<string> {
  for (let attempt = 0; attempt < 15; attempt++) {
    const candidate = generateRandomVoucherCode(8);
    const exists = await RewardVoucher.exists({ restaurantId, code: candidate }).session(session || null);
    if (!exists) return candidate;
  }
  throw new AppError('Unable to allocate unique voucher code', 500, 'VOUCHER_CODE_ALLOCATION_FAILED');
}

export async function resolveTemplateSnapshot(
  restaurantId: string | mongoose.Types.ObjectId,
  template: IRewardTemplate,
  fallbackName: string,
  termsText?: string,
  session?: ClientSession | null
): Promise<IRewardTemplate & { name: string; termsText?: string }> {
  let freeItemName = template.freeItem?.name;
  if (template.kind === 'FREE_ITEM' && template.freeItem?.menuItemId && !freeItemName) {
    const mi = await MenuItem.findOne({ _id: template.freeItem.menuItemId, restaurantId })
      .select('name')
      .session(session || null)
      .lean();
    freeItemName = mi?.name || fallbackName;
  }
  return {
    name: template.name || fallbackName,
    kind: template.kind,
    ...(template.freeItem
      ? {
          freeItem: {
            menuItemId: template.freeItem.menuItemId,
            name: freeItemName,
            quantity: Math.max(1, Number(template.freeItem.quantity || 1)),
          },
        }
      : {}),
    value: Number(template.value || 0),
    maxDiscountINR: template.maxDiscountINR ?? null,
    applicability: {
      categoryIds: (template.applicability?.categoryIds || []).map(String),
      menuItemIds: (template.applicability?.menuItemIds || []).map(String),
    },
    conditions: {
      minBillINR: template.conditions?.minBillINR ?? null,
      orderTypes: template.conditions?.orderTypes || [],
      channels: template.conditions?.channels || [],
      daysOfWeek: template.conditions?.daysOfWeek || [],
      timeFrom: template.conditions?.timeFrom || undefined,
      timeTo: template.conditions?.timeTo || undefined,
    },
    ...(termsText ? { termsText } : {}),
  };
}

/**
 * Evaluates claim eligibility for a reward + customer (used by customer catalogue & claim flow).
 */
export async function checkRewardClaimEligibility(params: {
  restaurantId: string | mongoose.Types.ObjectId;
  customer: any;
  reward: ILoyaltyReward | any;
  maxActiveVouchersPerCustomer: number;
  now?: Date;
  session?: ClientSession | null;
}): Promise<{ canClaim: boolean; lockedReason?: string; message?: string }> {
  const { restaurantId, customer, reward, maxActiveVouchersPerCustomer, now = new Date(), session = null } = params;

  if (!reward.isActive) {
    return { canClaim: false, lockedReason: 'NOT_STARTED', message: 'Reward is currently unavailable' };
  }
  if (reward.validFrom && now < new Date(reward.validFrom)) {
    return { canClaim: false, lockedReason: 'NOT_STARTED', message: 'Reward has not started yet' };
  }
  if (reward.validTo && now > new Date(reward.validTo)) {
    return { canClaim: false, lockedReason: 'EXPIRED', message: 'Reward offer has ended' };
  }
  if (reward.stockRemaining !== null && reward.stockRemaining !== undefined && reward.stockRemaining <= 0) {
    return { canClaim: false, lockedReason: 'OUT_OF_STOCK', message: 'Reward is out of stock' };
  }
  if (reward.minTier && !tierMeetsRequirement(customer.tier, reward.minTier)) {
    return { canClaim: false, lockedReason: 'TIER_REQUIRED', message: `Requires ${reward.minTier} tier or higher` };
  }

  const availablePoints = Math.max(0, (customer.loyaltyPoints || 0) - (customer.heldPoints || 0));
  if (availablePoints < reward.costPoints) {
    return {
      canClaim: false,
      lockedReason: 'INSUFFICIENT_POINTS',
      message: `Need ${reward.costPoints - availablePoints} more available points`,
    };
  }

  const activeCount = await RewardVoucher.countDocuments({
    restaurantId,
    customerId: customer._id,
    status: { $in: ['ISSUED', 'RESERVED'] },
    expiresAt: { $gt: now },
  }).session(session);
  if (activeCount >= maxActiveVouchersPerCustomer) {
    return {
      canClaim: false,
      lockedReason: 'LIMIT_REACHED',
      message: `Maximum active vouchers (${maxActiveVouchersPerCustomer}) reached`,
    };
  }

  if (reward.perCustomerLimit !== null && reward.perCustomerLimit !== undefined) {
    const claimedCount = await RewardVoucher.countDocuments({
      restaurantId,
      customerId: customer._id,
      rewardId: reward._id,
      source: 'POINTS',
      status: { $ne: 'VOID' },
    }).session(session);
    if (claimedCount >= reward.perCustomerLimit) {
      return {
        canClaim: false,
        lockedReason: 'LIMIT_REACHED',
        message: 'You have reached the claim limit for this reward',
      };
    }
  }

  if (reward.perCustomerCooldownDays && reward.perCustomerCooldownDays > 0) {
    const cutoff = new Date(now.getTime() - reward.perCustomerCooldownDays * 24 * 60 * 60 * 1000);
    const recent = await RewardVoucher.findOne({
      restaurantId,
      customerId: customer._id,
      rewardId: reward._id,
      source: 'POINTS',
      status: { $ne: 'VOID' },
      issuedAt: { $gt: cutoff },
    })
      .select('issuedAt')
      .session(session)
      .lean();
    if (recent) {
      return {
        canClaim: false,
        lockedReason: 'COOLDOWN',
        message: `Reward can only be claimed once every ${reward.perCustomerCooldownDays} day(s)`,
      };
    }
  }

  return { canClaim: true };
}

/**
 * Claims a points reward into a RewardVoucher atomically & idempotently.
 */
export async function claimReward(params: {
  restaurantId: string;
  customerId: string;
  rewardId: string;
  actorUserId?: string;
  idempotencyKey: string;
  session?: ClientSession | null;
  now?: Date;
}): Promise<{ voucher: IRewardVoucher; newBalance: number; alreadyClaimed?: boolean }> {
  const { restaurantId, customerId, rewardId, actorUserId, idempotencyKey, session = null, now = new Date() } = params;

  const existingVoucher = await RewardVoucher.findOne({ idempotencyKey, restaurantId }).session(session);
  if (existingVoucher) {
    const c = await Customer.findOne({ _id: customerId, restaurantId }).select('loyaltyPoints').session(session).lean();
    return { voucher: existingVoucher, newBalance: c?.loyaltyPoints || 0, alreadyClaimed: true };
  }

  const settings = await getOrInitSettings(restaurantId, session);
  if (settings.rewardsEnabled === false || settings.isEnabled === false) {
    throw new AppError('Rewards catalogue is currently disabled', 400, 'REWARDS_DISABLED');
  }

  const [customer, reward] = await Promise.all([
    Customer.findOne({ _id: customerId, restaurantId }).session(session),
    LoyaltyReward.findOne({ _id: rewardId, restaurantId }).session(session),
  ]);
  if (!customer) throw new AppError('Customer not found', 404, 'CUSTOMER_NOT_FOUND');
  if (!reward) throw new AppError('Reward not found', 404, 'REWARD_NOT_FOUND');

  const eligibility = await checkRewardClaimEligibility({
    restaurantId,
    customer,
    reward,
    maxActiveVouchersPerCustomer: settings.maxActiveVouchersPerCustomer || 10,
    now,
    session,
  });
  if (!eligibility.canClaim) {
    throw new AppError(eligibility.message || 'Reward cannot be claimed', 400, eligibility.lockedReason || 'CLAIM_BLOCKED');
  }

  const templateSnapshot = await resolveTemplateSnapshot(
    restaurantId,
    reward.template,
    reward.name,
    reward.termsText,
    session
  );

  let decrementedStock = false;
  let debitedPoints = false;

  const compensateStandalone = async () => {
    if (session) return;
    if (debitedPoints) {
      await createLotAndCredit({
        customerId,
        restaurantId,
        points: reward.costPoints,
        txType: 'REVERSAL',
        lotSource: 'RESTORED',
        description: `Compensating restore for failed claim (${reward.name})`,
        expiresAt: computeExpiryDate(settings.expiryMonths, now),
        idempotencyKey: `claim-comp:${idempotencyKey}`,
        rewardId: reward._id as any,
      }).catch(() => {});
    }
    if (decrementedStock) {
      await LoyaltyReward.updateOne(
        { _id: reward._id, restaurantId, stockRemaining: { $ne: null } },
        { $inc: { stockRemaining: 1 } }
      ).catch(() => {});
    }
  };

  try {
    if (reward.stockRemaining !== null && reward.stockRemaining !== undefined) {
      const updatedReward = await LoyaltyReward.findOneAndUpdate(
        { _id: reward._id, restaurantId, isActive: true, stockRemaining: { $gte: 1 } },
        { $inc: { stockRemaining: -1 } },
        { new: true, ...(session ? { session } : {}) }
      );
      if (!updatedReward) {
        throw new AppError('Reward is out of stock', 400, 'OUT_OF_STOCK');
      }
      decrementedStock = true;
    }

    const debit = await consumeLotsFIFO({
      customerId,
      restaurantId,
      pointsToRedeem: reward.costPoints,
      pointsPerRupeeRedemption: settings.pointsPerRupeeRedemption,
      expiryMonths: settings.expiryMonths,
      idempotencyKey: `claim:${idempotencyKey}`,
      txType: 'REWARD_CLAIM',
      description: `Claimed reward: ${reward.name}`,
      actorUserId,
      rewardId: reward._id as any,
      allowHeldBalance: false,
      session,
      now,
    });
    if ('error' in debit) {
      throw new AppError(debit.error, 400, 'INSUFFICIENT_POINTS');
    }
    if (!debit.alreadyApplied) debitedPoints = true;

    const validityDays = Math.max(1, Math.min(365, reward.voucherValidityDays || 30));
    const expiresAt = new Date(now.getTime() + validityDays * 24 * 60 * 60 * 1000);

    let createdVoucher: IRewardVoucher | null = null;
    for (let attempt = 0; attempt < 10 && !createdVoucher; attempt++) {
      const code = await generateUniqueVoucherCode(restaurantId, session);
      try {
        const [doc] = await RewardVoucher.create(
          [
            {
              restaurantId,
              customerId: customer._id,
              rewardId: reward._id,
              source: 'POINTS',
              code,
              status: 'ISSUED',
              templateSnapshot,
              costPoints: reward.costPoints,
              issuedAt: now,
              expiresAt,
              claimTxId: debit.txId ? new mongoose.Types.ObjectId(debit.txId) : null,
              issuedBy: actorUserId ? new mongoose.Types.ObjectId(actorUserId) : null,
              idempotencyKey,
            },
          ],
          session ? { session } : undefined
        );
        createdVoucher = doc;
      } catch (err: any) {
        if (isDuplicateKeyError(err)) {
          const dupIdem = await RewardVoucher.findOne({ idempotencyKey, restaurantId }).session(session);
          if (dupIdem) {
            return { voucher: dupIdem, newBalance: debit.newBalance, alreadyClaimed: true };
          }
          // Otherwise code collision — retry loop generates a fresh code
          continue;
        }
        throw err;
      }
    }

    if (!createdVoucher) {
      throw new AppError('Failed to issue voucher after code collisions', 500, 'VOUCHER_ISSUE_FAILED');
    }

    if (debit.txId) {
      await LoyaltyTransaction.updateOne(
        { _id: debit.txId },
        { $set: { voucherId: createdVoucher._id } },
        session ? { session } : undefined
      );
    }

    publishLoyaltyEvent({
      type: 'REWARD_CLAIMED',
      restaurantId,
      customerId,
      rewardId: reward._id.toString(),
      voucherId: createdVoucher._id.toString(),
      costPoints: reward.costPoints,
    });
    publishLoyaltyEvent({
      type: 'VOUCHER_ISSUED',
      restaurantId,
      customerId,
      voucherId: createdVoucher._id.toString(),
      code: createdVoucher.code,
      source: 'POINTS',
      expiresAt: expiresAt.toISOString(),
    });

    return { voucher: createdVoucher, newBalance: debit.newBalance };
  } catch (err) {
    await compensateStandalone();
    throw err;
  }
}

/**
 * Issues a voucher directly without points debit (STAMP_CARD, MILESTONE, or staff MANUAL gift).
 */
export async function issueDirectVoucher(params: {
  restaurantId: string;
  customerId: string;
  source: Exclude<VoucherSource, 'POINTS'>;
  rewardTemplate: IRewardTemplate & { name: string; termsText?: string };
  rewardId?: string;
  voucherValidityDays?: number;
  issuedBy?: string;
  idempotencyKey?: string;
  session?: ClientSession | null;
  now?: Date;
}): Promise<{ voucher: IRewardVoucher; alreadyIssued?: boolean }> {
  const {
    restaurantId,
    customerId,
    source,
    rewardTemplate,
    rewardId,
    voucherValidityDays = 30,
    issuedBy,
    idempotencyKey,
    session = null,
    now = new Date(),
  } = params;

  if (idempotencyKey) {
    const existing = await RewardVoucher.findOne({ idempotencyKey, restaurantId }).session(session);
    if (existing) return { voucher: existing, alreadyIssued: true };
  }

  const settings = await getOrInitSettings(restaurantId, session);
  if (source === 'MANUAL' && issuedBy) {
    const maxDaily = settings.maxManualVouchersPerDay || 20;
    const { start, end } = getISTDayRange(getISTDateISO(now));
    const countToday = await RewardVoucher.countDocuments({
      restaurantId,
      source: 'MANUAL',
      issuedBy: new mongoose.Types.ObjectId(issuedBy),
      issuedAt: { $gte: start, $lte: end },
    }).session(session);
    if (countToday >= maxDaily) {
      throw new AppError(`Daily manual voucher cap (${maxDaily}/day) reached`, 400, 'MANUAL_VOUCHER_CAP_REACHED');
    }
  }

  const snapshot = await resolveTemplateSnapshot(
    restaurantId,
    rewardTemplate,
    rewardTemplate.name,
    rewardTemplate.termsText,
    session
  );
  const days = Math.max(1, Math.min(365, voucherValidityDays || 30));
  const expiresAt = new Date(now.getTime() + days * 24 * 60 * 60 * 1000);

  for (let attempt = 0; attempt < 10; attempt++) {
    const code = await generateUniqueVoucherCode(restaurantId, session);
    try {
      const [voucher] = await RewardVoucher.create(
        [
          {
            restaurantId,
            customerId: new mongoose.Types.ObjectId(customerId),
            rewardId: rewardId ? new mongoose.Types.ObjectId(rewardId) : null,
            source,
            code,
            status: 'ISSUED',
            templateSnapshot: snapshot,
            costPoints: 0,
            issuedAt: now,
            expiresAt,
            issuedBy: issuedBy ? new mongoose.Types.ObjectId(issuedBy) : null,
            ...(idempotencyKey ? { idempotencyKey } : {}),
          },
        ],
        session ? { session } : undefined
      );

      publishLoyaltyEvent({
        type: 'VOUCHER_ISSUED',
        restaurantId,
        customerId,
        voucherId: voucher._id.toString(),
        code: voucher.code,
        source,
        expiresAt: expiresAt.toISOString(),
      });

      return { voucher };
    } catch (err: any) {
      if (isDuplicateKeyError(err)) {
        if (idempotencyKey) {
          const dup = await RewardVoucher.findOne({ idempotencyKey, restaurantId }).session(session);
          if (dup) return { voucher: dup, alreadyIssued: true };
        }
        continue;
      }
      throw err;
    }
  }

  throw new AppError('Failed to issue direct voucher', 500, 'VOUCHER_ISSUE_FAILED');
}

/**
 * Admin void with optional point refund + stock restoration.
 */
export async function voidVoucher(params: {
  restaurantId: string;
  voucherId: string;
  reason: string;
  refundPoints: boolean;
  actorUserId: string;
  now?: Date;
}): Promise<{ voucher: IRewardVoucher; refundedPoints: number }> {
  const { restaurantId, voucherId, reason, refundPoints, actorUserId, now = new Date() } = params;

  const voucher = await RewardVoucher.findOneAndUpdate(
    { _id: voucherId, restaurantId, status: { $in: ['ISSUED', 'RESERVED', 'EXPIRED'] } },
    {
      $set: {
        status: 'VOID',
        voidedReason: reason,
        reservedOrderId: null,
        reservedUntil: null,
      },
    },
    { new: true }
  );

  if (!voucher) {
    const existing = await RewardVoucher.findOne({ _id: voucherId, restaurantId }).select('status').lean();
    if (!existing) throw new AppError('Voucher not found', 404, 'VOUCHER_NOT_FOUND');
    throw new AppError(`Cannot void a voucher with status ${existing.status}`, 400, 'INVALID_VOUCHER_STATUS');
  }

  let refundedPoints = 0;
  if (refundPoints && voucher.costPoints > 0 && voucher.source === 'POINTS') {
    const settings = await getOrInitSettings(restaurantId);
    const credit = await createLotAndCredit({
      customerId: voucher.customerId,
      restaurantId,
      points: voucher.costPoints,
      txType: 'REVERSAL',
      lotSource: 'RESTORED',
      description: `Refund for voided voucher ${voucher.code}: ${reason}`,
      earnedAt: now,
      expiresAt: computeExpiryDate(settings.expiryMonths, now),
      idempotencyKey: `void-refund:${voucher._id.toString()}`,
      actorUserId,
      reason,
      rewardId: voucher.rewardId || undefined,
      voucherId: voucher._id as any,
    });
    refundedPoints = credit.pointsCredited;

    if (voucher.rewardId) {
      await LoyaltyReward.updateOne(
        { _id: voucher.rewardId, restaurantId, stockRemaining: { $ne: null } },
        { $inc: { stockRemaining: 1 } }
      );
    }
  }

  return { voucher, refundedPoints };
}

export async function resolveAndEvaluateVoucher(params: {
  restaurantId: string;
  code: string;
  orderContext: VoucherOrderContext;
  customerId?: string;
  customerPhone?: string;
  now?: Date;
}): Promise<{
  voucher: IRewardVoucher | null;
  resolvedCode: string;
  customerId?: string;
  evaluation: VoucherEvaluationResult;
}> {
  const { restaurantId, orderContext, customerPhone, now = new Date() } = params;
  const cleanCode = typeof params.code === 'string' ? params.code.trim().toUpperCase() : '';
  const settings = await getOrInitSettings(restaurantId);
  if (settings.isEnabled === false || settings.rewardsEnabled === false) {
    return {
      voucher: null,
      resolvedCode: cleanCode,
      evaluation: {
        eligible: false,
        discountINR: 0,
        allocations: [],
        reasonCode: 'VOUCHER_NOT_FOUND',
        reasonMessage: 'Rewards module is currently disabled',
      },
    };
  }
  if (!cleanCode) {
    return {
      voucher: null,
      resolvedCode: '',
      evaluation: evaluateVoucher(null, orderContext, null, now),
    };
  }

  let resolvedCustomerId = params.customerId;
  if (!resolvedCustomerId && customerPhone && customerPhone.length >= 10) {
    const cust = await Customer.findByPhone(restaurantId, customerPhone);
    resolvedCustomerId = cust?._id?.toString();
  }

  const voucher = await RewardVoucher.findOne({ restaurantId, code: cleanCode }).lean();
  // Never reveal existence of another customer's voucher
  if (!voucher || (resolvedCustomerId && String(voucher.customerId) !== String(resolvedCustomerId))) {
    return {
      voucher: null,
      resolvedCode: cleanCode,
      customerId: resolvedCustomerId,
      evaluation: evaluateVoucher(null, orderContext, null, now),
    };
  }

  if (!resolvedCustomerId) {
    return {
      voucher: null,
      resolvedCode: cleanCode,
      evaluation: evaluateVoucher(null, orderContext, null, now),
    };
  }

  const evaluation = evaluateVoucher(voucher as any, orderContext, { customerId: resolvedCustomerId }, now);
  return {
    voucher: voucher as any,
    resolvedCode: cleanCode,
    customerId: resolvedCustomerId,
    evaluation,
  };
}

/**
 * Atomically marks a voucher RESERVED (online Razorpay) or USED (POS settle) for an order.
 * Idempotent on same orderId.
 */
export async function reserveOrCommitVoucher(params: {
  restaurantId: string | mongoose.Types.ObjectId;
  voucherId: string | mongoose.Types.ObjectId;
  customerId: string | mongoose.Types.ObjectId;
  orderId: string | mongoose.Types.ObjectId;
  discountINR: number;
  mode: 'RESERVE' | 'COMMIT';
  now?: Date;
  session?: ClientSession | null;
}): Promise<{ voucher: IRewardVoucher; alreadyApplied?: boolean }> {
  const { restaurantId, voucherId, customerId, orderId, discountINR, mode, now = new Date(), session = null } = params;

  const existingSameOrder = await RewardVoucher.findOne({
    _id: voucherId,
    restaurantId,
    $or: [
      { usedOrderId: orderId, status: 'USED' },
      ...(mode === 'RESERVE' ? [{ reservedOrderId: orderId, status: 'RESERVED' }] : []),
    ],
  }).session(session);
  if (existingSameOrder) {
    return { voucher: existingSameOrder, alreadyApplied: true };
  }

  const isCompletingReservation =
    mode === 'COMMIT' &&
    Boolean(
      await RewardVoucher.findOne({
        _id: voucherId,
        restaurantId,
        reservedOrderId: orderId,
        status: 'RESERVED',
      })
        .select('_id')
        .session(session)
        .lean()
    );
  if (!isCompletingReservation) {
    const rSettings = await getOrInitSettings(String(restaurantId), session);
    if (rSettings.isEnabled === false || rSettings.rewardsEnabled === false) {
      throw new AppError('Rewards module is currently disabled', 400, 'REWARDS_DISABLED');
    }
  }

  const updateFields =
    mode === 'RESERVE'
      ? {
          status: 'RESERVED',
          reservedOrderId: orderId,
          reservedUntil: new Date(now.getTime() + VOUCHER_RESERVE_TTL_MS),
          reservedDiscountINR: discountINR,
        }
      : {
          status: 'USED',
          usedOrderId: orderId,
          usedAt: now,
          reservedOrderId: null,
          reservedUntil: null,
          reservedDiscountINR: null,
        };

  const flipped = await RewardVoucher.findOneAndUpdate(
    {
      _id: voucherId,
      restaurantId,
      customerId,
      expiresAt: { $gt: now },
      $or: [
        { status: 'ISSUED' },
        { status: 'RESERVED', reservedOrderId: orderId },
        { status: 'RESERVED', reservedUntil: { $lte: now } },
      ],
    },
    { $set: updateFields },
    { new: true, ...(session ? { session } : {}) }
  );

  if (!flipped) {
    throw new AppError('Voucher is no longer available or has expired', 400, 'VOUCHER_UNAVAILABLE');
  }

  if (mode === 'COMMIT') {
    publishLoyaltyEvent({
      type: 'VOUCHER_USED',
      restaurantId: restaurantId.toString(),
      customerId: customerId.toString(),
      voucherId: flipped._id.toString(),
      code: flipped.code,
      orderId: orderId.toString(),
      discountINR,
    });
  }

  return { voucher: flipped };
}

export async function captureReservedVoucher(params: {
  restaurantId: string | mongoose.Types.ObjectId;
  orderId: string | mongoose.Types.ObjectId;
  voucherCode?: string;
  discountINR?: number;
  now?: Date;
  session?: ClientSession | null;
}): Promise<{ captured: boolean; alreadyCaptured?: boolean; incidentCreated?: boolean; discountINR?: number; voucher?: IRewardVoucher | null }> {
  const { restaurantId, orderId, voucherCode, discountINR, now = new Date(), session = null } = params;

  const alreadyUsed = await RewardVoucher.findOne({ restaurantId, usedOrderId: orderId, status: 'USED' }).session(session);
  if (alreadyUsed) {
    return {
      captured: true,
      alreadyCaptured: true,
      discountINR: discountINR ?? alreadyUsed.reservedDiscountINR ?? 0,
      voucher: alreadyUsed,
    };
  }

  let target = await RewardVoucher.findOne({ restaurantId, reservedOrderId: orderId }).session(session);
  if (!target && voucherCode) {
    target = await RewardVoucher.findOne({ restaurantId, code: voucherCode.trim().toUpperCase() }).session(session);
  }
  if (!target) {
    return { captured: false };
  }

  const effectiveDiscount = discountINR ?? target.reservedDiscountINR ?? 0;

  // Try normal capture from RESERVED / ISSUED / EXPIRED (late webhook after expiry still honours payment)
  const captured = await RewardVoucher.findOneAndUpdate(
    {
      _id: target._id,
      restaurantId,
      status: { $in: ['RESERVED', 'ISSUED', 'EXPIRED'] },
    },
    {
      $set: {
        status: 'USED',
        usedOrderId: orderId,
        usedAt: now,
        reservedOrderId: null,
        reservedUntil: null,
      },
    },
    { new: true, ...(session ? { session } : {}) }
  );

  if (captured) {
    publishLoyaltyEvent({
      type: 'VOUCHER_USED',
      restaurantId: restaurantId.toString(),
      customerId: captured.customerId.toString(),
      voucherId: captured._id.toString(),
      code: captured.code,
      orderId: orderId.toString(),
      discountINR: effectiveDiscount,
    });
    return { captured: true, discountINR: effectiveDiscount, voucher: captured };
  }

  // Voucher was already USED/VOID elsewhere after reservation expired -> payment wins, log LoyaltyIncident
  await LoyaltyIncident.create(
    [
      {
        restaurantId,
        customerId: target.customerId,
        orderId,
        kind: 'VOUCHER_OVERRUN',
        voucherId: target._id,
        shortfallPoints: 0,
        shortfallINR: effectiveDiscount,
        status: 'OPEN',
        notes: `Late payment capture for voucher ${target.code} already ${target.status}`,
      },
    ],
    session ? { session } : undefined
  );

  return { captured: true, incidentCreated: true, discountINR: effectiveDiscount, voucher: target };
}

export async function releaseOrReverseVoucher(params: {
  restaurantId: string | mongoose.Types.ObjectId;
  orderId: string | mongoose.Types.ObjectId;
  now?: Date;
  session?: ClientSession | null;
}): Promise<{ released: boolean; voucher?: IRewardVoucher | null }> {
  const { restaurantId, orderId, now = new Date(), session = null } = params;

  const voucher = await RewardVoucher.findOne({
    restaurantId,
    $or: [
      { reservedOrderId: orderId, status: 'RESERVED' },
      { usedOrderId: orderId, status: 'USED' },
    ],
  }).session(session);

  if (!voucher) return { released: false };

  const settings = await getOrInitSettings(restaurantId.toString(), session);
  const extDays = Math.max(0, Math.min(30, Number(settings.voucherExtensionDaysOnOrderCancel ?? 7)));
  const extendedExpiry = new Date(now.getTime() + extDays * 24 * 60 * 60 * 1000);
  const finalExpiry =
    voucher.status === 'USED' && extendedExpiry > new Date(voucher.expiresAt)
      ? extendedExpiry
      : new Date(voucher.expiresAt);

  const updated = await RewardVoucher.findOneAndUpdate(
    { _id: voucher._id, restaurantId, status: voucher.status },
    {
      $set: {
        status: 'ISSUED',
        reservedOrderId: null,
        reservedUntil: null,
        reservedDiscountINR: null,
        usedOrderId: null,
        usedAt: null,
        expiresAt: finalExpiry,
      },
    },
    { new: true, ...(session ? { session } : {}) }
  );

  return { released: Boolean(updated), voucher: updated };
}

export async function sweepExpiredVoucherReservations(now: Date = new Date()): Promise<{ releasedCount: number }> {
  const cursor = RewardVoucher.find({
    status: 'RESERVED',
    reservedUntil: { $lte: now },
  })
    .select('_id restaurantId')
    .cursor({ batchSize: 200 });

  let releasedCount = 0;
  for await (const v of cursor) {
    const res = await RewardVoucher.updateOne(
      { _id: v._id, restaurantId: v.restaurantId, status: 'RESERVED', reservedUntil: { $lte: now } },
      { $set: { status: 'ISSUED', reservedOrderId: null, reservedUntil: null } }
    );
    if (res.modifiedCount > 0) releasedCount += 1;
  }
  return { releasedCount };
}

/**
 * Daily 03:00 IST lifecycle job: emits VOUCHER_EXPIRING 3 days prior (once) and expires ISSUED vouchers past expiresAt.
 */
export async function expireVouchersAndNotifyExpiring(now: Date = new Date()): Promise<{
  notifiedCount: number;
  expiredCount: number;
  refundedCount: number;
}> {
  const threeDaysOut = new Date(now.getTime() + 3 * 24 * 60 * 60 * 1000);
  let notifiedCount = 0;
  let expiredCount = 0;
  let refundedCount = 0;

  const expiringCursor = RewardVoucher.find({
    status: 'ISSUED',
    expiresAt: { $gt: now, $lte: threeDaysOut },
    $or: [{ expiringNotifiedAt: null }, { expiringNotifiedAt: { $exists: false } }],
  }).cursor({ batchSize: 200 });

  for await (const v of expiringCursor) {
    const marked = await RewardVoucher.updateOne(
      { _id: v._id, status: 'ISSUED', $or: [{ expiringNotifiedAt: null }, { expiringNotifiedAt: { $exists: false } }] },
      { $set: { expiringNotifiedAt: now } }
    );
    if (marked.modifiedCount > 0) {
      publishLoyaltyEvent({
        type: 'VOUCHER_EXPIRING',
        restaurantId: v.restaurantId.toString(),
        customerId: v.customerId.toString(),
        voucherId: v._id.toString(),
        code: v.code,
        expiresAt: v.expiresAt.toISOString(),
      });
      notifiedCount += 1;
    }
  }

  const settingsCache = new Map<string, any>();
  const dueCursor = RewardVoucher.find({
    status: 'ISSUED',
    expiresAt: { $lte: now },
  }).cursor({ batchSize: 200 });

  for await (const v of dueCursor) {
    const flipped = await RewardVoucher.findOneAndUpdate(
      { _id: v._id, restaurantId: v.restaurantId, status: 'ISSUED', expiresAt: { $lte: now } },
      { $set: { status: 'EXPIRED' } },
      { new: true }
    );
    if (!flipped) continue;
    expiredCount += 1;

    const rid = v.restaurantId.toString();
    let settings = settingsCache.get(rid);
    if (!settings) {
      settings = await getOrInitSettings(rid);
      settingsCache.set(rid, settings);
    }

    let refunded = 0;
    if (settings.refundPointsOnVoucherExpiry === true && v.costPoints > 0 && v.source === 'POINTS') {
      const credit = await createLotAndCredit({
        customerId: v.customerId,
        restaurantId: v.restaurantId,
        points: v.costPoints,
        txType: 'REVERSAL',
        lotSource: 'RESTORED',
        description: `Points refunded on expired voucher ${v.code}`,
        earnedAt: now,
        expiresAt: computeExpiryDate(settings.expiryMonths, now),
        idempotencyKey: `voucher-exp-refund:${v._id.toString()}`,
        rewardId: v.rewardId || undefined,
        voucherId: v._id as any,
      });
      refunded = credit.pointsCredited;
      if (refunded > 0) refundedCount += 1;

      if (v.rewardId) {
        await LoyaltyReward.updateOne(
          { _id: v.rewardId, restaurantId: v.restaurantId, stockRemaining: { $ne: null } },
          { $inc: { stockRemaining: 1 } }
        );
      }
    }

    publishLoyaltyEvent({
      type: 'VOUCHER_EXPIRED',
      restaurantId: rid,
      customerId: v.customerId.toString(),
      voucherId: v._id.toString(),
      code: v.code,
      ...(refunded > 0 ? { refundedPoints: refunded } : {}),
    });
  }

  return { notifiedCount, expiredCount, refundedCount };
}
