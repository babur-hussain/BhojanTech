import mongoose, { ClientSession } from 'mongoose';
import { razorpay } from '../../config/razorpay';
import { createStripeCheckoutSession, toStripeUnitAmount } from '../paymentGateway';
import { AppError } from '../../utils/AppError';
import { isKillSwitchActive } from '../../utils/killSwitches';
import { walletTopupCaptureDuration } from '../../utils/metrics';
import { getZonedDateISO, getZonedDayRange } from '../../utils/timezoneDate';
import { resolveOutletContext } from '../../utils/outletContext';
import { runInTransaction } from '../../utils/transaction';
import { Customer } from '../../models/Customer';
import { LoyaltyIncident } from '../../models/LoyaltyIncident';
import { Wallet } from '../../models/Wallet';
import { WalletTopup, IWalletTopup, WalletTopupMethod } from '../../models/WalletTopup';
import { WalletTopupPlan } from '../../models/WalletTopupPlan';
import { WalletTransaction } from '../../models/WalletTransaction';
import { publishLoyaltyEvent } from '../loyaltyEngine/events';
import { tierMeetsRequirement } from '../rewardEngine/rules';
import {
  applyBucketCredit,
  computeWalletBalances,
  creditBonus,
  getOrCreateWallet,
  getOrInitWalletSettings,
  isDuplicateKeyError,
} from './core';
import {
  computePlanBonusPaise,
  fromMinorUnits,
  getMinorScale,
  inrToPaise,
  paiseToInr,
  toMinorUnits,
  validateTopupConstraints,
} from './rules';

function sanitizeReturnBase(url?: string): string {
  const fallback = (process.env.CUSTOMER_WEB_URL || process.env.FRONTEND_URL || 'https://bhojantech.lfvs.in').replace(/\/+$/, '');
  if (!url) return fallback;
  try {
    const parsed = new URL(url);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return `${parsed.protocol}//${parsed.host}`;
    }
  } catch { /* ignore */ }
  return fallback;
}

const PENDING_TOPUP_TTL_MS = 30 * 60 * 1000;

async function getCustomerTodayTopupPaise(
  restaurantId: string | mongoose.Types.ObjectId,
  customerId: string | mongoose.Types.ObjectId,
  now: Date,
  session?: ClientSession | null,
  timeZone = 'Asia/Kolkata'
): Promise<number> {
  const { start, end } = getZonedDayRange(getZonedDateISO(now, timeZone), timeZone);
  const agg = await WalletTopup.aggregate([
    {
      $match: {
        restaurantId: new mongoose.Types.ObjectId(restaurantId.toString()),
        customerId: new mongoose.Types.ObjectId(customerId.toString()),
        status: 'SUCCEEDED',
        createdAt: { $gte: start, $lte: end },
      },
    },
    { $group: { _id: null, total: { $sum: '$amountPaise' } } },
  ]).session(session || null);
  return agg[0]?.total || 0;
}

async function getActorTodayCounterTopupPaise(
  restaurantId: string | mongoose.Types.ObjectId,
  actorUserId: string | mongoose.Types.ObjectId,
  now: Date,
  session?: ClientSession | null,
  timeZone = 'Asia/Kolkata'
): Promise<number> {
  const { start, end } = getZonedDayRange(getZonedDateISO(now, timeZone), timeZone);
  const agg = await WalletTopup.aggregate([
    {
      $match: {
        restaurantId: new mongoose.Types.ObjectId(restaurantId.toString()),
        collectedByUserId: new mongoose.Types.ObjectId(actorUserId.toString()),
        method: { $in: ['CASH', 'UPI_COUNTER', 'CARD_COUNTER'] },
        status: 'SUCCEEDED',
        createdAt: { $gte: start, $lte: end },
      },
    },
    { $group: { _id: null, total: { $sum: '$amountPaise' } } },
  ]).session(session || null);
  return agg[0]?.total || 0;
}

/**
 * Starts a top-up (RAZORPAY PENDING or Counter immediate SUCCEEDED).
 * Enforces plan perCustomerLimit (SUCCEEDED + PENDING) and daily/balance limits cleanly.
 */
export async function topupStart(params: {
  restaurantId: string | mongoose.Types.ObjectId;
  branchId?: string | mongoose.Types.ObjectId;
  customerId: string | mongoose.Types.ObjectId;
  planId?: string;
  amountINR?: number;
  method: WalletTopupMethod;
  paymentRef?: string;
  collectedByUserId?: string | mongoose.Types.ObjectId;
  shiftOrRegisterRef?: string;
  returnBaseUrl?: string;
  idempotencyKey: string;
  now?: Date;
}): Promise<{
  topup: IWalletTopup;
  gateway?: 'RAZORPAY' | 'STRIPE';
  razorpayOrderId?: string;
  checkoutUrl?: string;
  stripeSessionId?: string;
  currency?: string;
  amountPaise: number;
  bonusPaise: number;
  alreadyExists?: boolean;
}> {
  const {
    restaurantId,
    branchId,
    customerId,
    planId,
    amountINR,
    method,
    paymentRef,
    collectedByUserId,
    shiftOrRegisterRef,
    returnBaseUrl,
    idempotencyKey,
    now = new Date(),
  } = params;

  const existing = await WalletTopup.findOne({ restaurantId, idempotencyKey });
  if (existing) {
    return {
      topup: existing,
      gateway: existing.stripeSessionId ? 'STRIPE' : 'RAZORPAY',
      razorpayOrderId: existing.razorpayOrderId,
      stripeSessionId: existing.stripeSessionId,
      amountPaise: existing.amountPaise,
      bonusPaise: existing.bonusPaise,
      alreadyExists: true,
    };
  }

  const isCounter = method !== 'RAZORPAY' && method !== 'STRIPE';
  if (isCounter && (method === 'UPI_COUNTER' || method === 'CARD_COUNTER') && !paymentRef) {
    throw new AppError('paymentRef is required for UPI/CARD counter top-ups', 400, 'PAYMENT_REF_REQUIRED');
  }

  if (await isKillSwitchActive('WALLET_KILL_SWITCH')) {
    throw new AppError('Wallet top-ups are temporarily paused', 503, 'WALLET_KILL_SWITCH');
  }

  const settings = await getOrInitWalletSettings(restaurantId);
  if (!settings.walletEnabled) {
    throw new AppError('Store wallet is currently disabled', 400, 'WALLET_DISABLED');
  }

  const [customer, wallet] = await Promise.all([
    Customer.findOne({ _id: customerId, restaurantId }).select('tier').lean(),
    getOrCreateWallet(restaurantId, customerId),
  ]);
  if (!customer) throw new AppError('Customer not found', 404, 'CUSTOMER_NOT_FOUND');
  if (wallet.status === 'FROZEN') {
    throw new AppError('Wallet is frozen and cannot accept top-ups', 400, 'WALLET_FROZEN');
  }

  const outletCtx = await resolveOutletContext(restaurantId.toString(), branchId ? branchId.toString() : null);
  const scale = getMinorScale(wallet) || outletCtx.minorScale || 100;

  let planDoc: any = null;
  let resolvedAmountPaise = 0;
  let resolvedBonusPaise = 0;
  let resolvedBonusExpiryDays: number | null = settings.bonusExpiryDefaultDays ?? null;

  if (planId) {
    if (!mongoose.Types.ObjectId.isValid(planId)) {
      throw new AppError('Invalid top-up plan id', 400, 'INVALID_PLAN_ID');
    }
    planDoc = await WalletTopupPlan.findOne({ _id: planId, restaurantId, isActive: true }).lean();
    if (!planDoc) throw new AppError('Top-up plan not found or inactive', 404, 'PLAN_NOT_FOUND');
    if (planDoc.validFrom && now < new Date(planDoc.validFrom)) {
      throw new AppError('Top-up plan has not started yet', 400, 'PLAN_NOT_STARTED');
    }
    if (planDoc.validTo && now > new Date(planDoc.validTo)) {
      throw new AppError('Top-up plan has expired', 400, 'PLAN_EXPIRED');
    }
    if (planDoc.minTier && !tierMeetsRequirement(customer.tier, planDoc.minTier)) {
      throw new AppError(`This top-up plan requires ${planDoc.minTier} tier or higher`, 400, 'TIER_REQUIRED');
    }
    resolvedAmountPaise = scale === 100 ? planDoc.amountPaise : toMinorUnits(paiseToInr(planDoc.amountPaise), scale);
    const rawPlanBonus = computePlanBonusPaise({ amountPaise: planDoc.amountPaise, plan: planDoc });
    resolvedBonusPaise = scale === 100 ? rawPlanBonus : toMinorUnits(paiseToInr(rawPlanBonus), scale);
    if (typeof planDoc.bonusExpiryDays === 'number' && planDoc.bonusExpiryDays > 0) {
      resolvedBonusExpiryDays = planDoc.bonusExpiryDays;
    }
  } else {
    if (typeof amountINR !== 'number' || !Number.isFinite(amountINR) || amountINR <= 0) {
      throw new AppError('Valid amountINR or planId is required', 400, 'INVALID_AMOUNT');
    }
    resolvedAmountPaise = toMinorUnits(amountINR, scale);
    resolvedBonusPaise = 0;
    if (settings.customTopupGetsBonus) {
      // If customTopupGetsBonus is enabled, find best active matching tier-eligible plan with amount <= resolvedAmountPaise
      const activePlans = await WalletTopupPlan.find({ restaurantId, isActive: true }).sort({ amountPaise: -1 }).lean();
      const majorAmt = fromMinorUnits(resolvedAmountPaise, scale);
      const matched = activePlans.find(
        (p: any) =>
          paiseToInr(p.amountPaise) <= majorAmt &&
          (!p.validFrom || now >= new Date(p.validFrom)) &&
          (!p.validTo || now <= new Date(p.validTo)) &&
          (!p.minTier || tierMeetsRequirement(customer.tier, p.minTier))
      );
      if (matched) {
        resolvedBonusPaise = computePlanBonusPaise({ amountPaise: resolvedAmountPaise, plan: matched });
        if (typeof matched.bonusExpiryDays === 'number' && matched.bonusExpiryDays > 0) {
          resolvedBonusExpiryDays = matched.bonusExpiryDays;
        }
      }
    }
  }

  const [todayCustomerPaise, todayActorPaise] = await Promise.all([
    getCustomerTodayTopupPaise(restaurantId, customerId, now, null, outletCtx.timezone),
    isCounter && collectedByUserId
      ? getActorTodayCounterTopupPaise(restaurantId, collectedByUserId, now, null, outletCtx.timezone)
      : Promise.resolve(0),
  ]);

  const bal = computeWalletBalances(wallet);
  const check = validateTopupConstraints({
    amountPaise: resolvedAmountPaise,
    bonusPaise: resolvedBonusPaise,
    currentBalancePaise: bal.total,
    todayCustomerTopupPaise: todayCustomerPaise,
    todayCounterActorPaise: todayActorPaise,
    isCounter,
    isCustomAmount: !planId,
    minorScale: scale,
    settings,
  });
  if (!check.ok) {
    throw new AppError(check.error, 400, check.code);
  }

  // Run creation (and immediate credit if counter; or plan limit atomic check)
  const created = await runInTransaction(async (session) => {
    const insideDup = await WalletTopup.findOne({ restaurantId, idempotencyKey }).session(session);
    if (insideDup) {
      return { topup: insideDup, alreadyExists: true };
    }

    if (planDoc?.perCustomerLimit) {
      // Lock customer wallet doc temporarily to serialize plan perCustomerLimit checks atomically in txn
      await Wallet.findOneAndUpdate(
        { _id: wallet._id, restaurantId },
        { $inc: { version: 1 } },
        session ? { session } : undefined
      );
      const count = await WalletTopup.countDocuments({
        restaurantId,
        customerId,
        planId: planDoc._id,
        status: { $in: ['SUCCEEDED', 'PENDING'] },
      }).session(session);
      if (count >= planDoc.perCustomerLimit) {
        throw new AppError(
          `You have reached the limit of ${planDoc.perCustomerLimit} for this plan`,
          400,
          'PLAN_LIMIT_REACHED'
        );
      }
    }

    const topupId = new mongoose.Types.ObjectId();
    const initialStatus = isCounter ? 'SUCCEEDED' : 'PENDING';
    const expiresAt = isCounter ? undefined : new Date(now.getTime() + PENDING_TOPUP_TTL_MS);

    const [doc] = await WalletTopup.create(
      [
        {
          _id: topupId,
          restaurantId,
          branchId,
          customerId,
          planId: planDoc?._id || null,
          amountPaise: resolvedAmountPaise,
          bonusPaise: resolvedBonusPaise,
          ...(scale !== 100 ? { minorScale: scale } : {}),
          bonusExpiryDays: resolvedBonusExpiryDays,
          method: isCounter ? method : outletCtx.activeOnlineGateway,
          status: initialStatus,
          paymentRef,
          collectedByUserId,
          shiftOrRegisterRef,
          expiresAt,
          completedAt: isCounter ? now : undefined,
          idempotencyKey,
        },
      ],
      session ? { session } : undefined
    );

    if (isCounter) {
      const creditRes = await creditTopupBalances({
        topup: doc,
        channel: 'POS',
        actorUserId: collectedByUserId,
        maxWalletBalanceINR: settings.maxWalletBalanceINR,
        session,
        now,
      });
      if (!session && creditRes.paidCredited) {
        // succeeded
      }
    }

    return { topup: doc, alreadyExists: false };
  });

  if (created.alreadyExists) {
    return {
      topup: created.topup,
      razorpayOrderId: created.topup.razorpayOrderId,
      amountPaise: created.topup.amountPaise,
      bonusPaise: created.topup.bonusPaise,
      alreadyExists: true,
    };
  }

  if (!isCounter) {
    const gatewayAmount = resolvedAmountPaise;
    const majorAmount = fromMinorUnits(resolvedAmountPaise, scale);
    if (outletCtx.activeOnlineGateway === 'STRIPE') {
      const base = sanitizeReturnBase(returnBaseUrl);
      const stripeSession = await createStripeCheckoutSession({
        amountMajor: majorAmount,
        currencyCode: outletCtx.currencyCode,
        productName: 'Store Wallet Top-Up',
        productDescription: planDoc ? planDoc.name : 'Wallet credit top-up',
        successUrl: `${base}/wallet?payment=success&topupId=${created.topup._id.toString()}`,
        cancelUrl: `${base}/wallet?payment=cancelled&topupId=${created.topup._id.toString()}`,
        clientReferenceId: created.topup._id.toString(),
        metadata: {
          kind: 'WALLET_TOPUP',
          topup_id: created.topup._id.toString(),
          restaurant_id: restaurantId.toString(),
          customer_id: customerId.toString(),
        },
        idempotencyKey: `stripe:topup:${idempotencyKey}`,
      });
      const updatedTopup = await WalletTopup.findByIdAndUpdate(
        created.topup._id,
        { $set: { stripeSessionId: stripeSession.id, method: 'STRIPE' } },
        { new: true }
      );
      return {
        topup: updatedTopup || created.topup,
        gateway: 'STRIPE',
        checkoutUrl: stripeSession.url,
        stripeSessionId: stripeSession.id,
        currency: outletCtx.currencyCode,
        amountPaise: gatewayAmount,
        bonusPaise: resolvedBonusPaise,
      };
    }

    if (!razorpay) {
      // Allow test mocks or mark failed cleanly when Razorpay missing in runtime
      return {
        topup: created.topup,
        gateway: 'RAZORPAY',
        currency: outletCtx.currencyCode,
        amountPaise: gatewayAmount,
        bonusPaise: resolvedBonusPaise,
      };
    }
    const rpOrder = await razorpay.orders.create({
      amount: gatewayAmount,
      currency: outletCtx.currencyCode,
      receipt: created.topup._id.toString(),
      notes: {
        kind: 'WALLET_TOPUP',
        topup_id: created.topup._id.toString(),
        restaurant_id: restaurantId.toString(),
        customer_id: customerId.toString(),
      },
    });
    const updatedTopup = await WalletTopup.findByIdAndUpdate(
      created.topup._id,
      { $set: { razorpayOrderId: rpOrder.id } },
      { new: true }
    );
    return {
      topup: updatedTopup || created.topup,
      gateway: 'RAZORPAY',
      razorpayOrderId: rpOrder.id,
      currency: outletCtx.currencyCode,
      amountPaise: gatewayAmount,
      bonusPaise: resolvedBonusPaise,
    };
  }

  publishLoyaltyEvent({
    type: 'WALLET_TOPUP_SUCCEEDED',
    restaurantId: restaurantId.toString(),
    customerId: customerId.toString(),
    walletId: wallet._id.toString(),
    topupId: created.topup._id.toString(),
    amountPaise: resolvedAmountPaise,
    bonusPaise: resolvedBonusPaise,
    method,
  });

  return {
    topup: created.topup,
    amountPaise: resolvedAmountPaise,
    bonusPaise: resolvedBonusPaise,
  };
}

async function creditTopupBalances(params: {
  topup: IWalletTopup;
  channel: 'ONLINE' | 'POS';
  actorUserId?: string | mongoose.Types.ObjectId;
  maxWalletBalanceINR: number;
  isLateCapture?: boolean;
  session?: ClientSession | null;
  now?: Date;
}): Promise<{ paidCredited: boolean; incidentCreated?: boolean }> {
  const {
    topup,
    channel,
    actorUserId,
    maxWalletBalanceINR,
    isLateCapture = false,
    session = null,
    now = new Date(),
  } = params;

  const paidRes = await applyBucketCredit({
    restaurantId: topup.restaurantId,
    customerId: topup.customerId,
    paidDelta: topup.amountPaise,
    txType: 'TOPUP',
    channel,
    topupId: topup._id,
    actorUserId,
    reason: isLateCapture
      ? `Late webhook capture for wallet top-up (${topup.method})`
      : `Wallet top-up (${topup.method})`,
    idempotencyKey: `topup:${topup._id.toString()}`,
    allowFrozen: true, // payment already captured; never silently drop captured customer money
    session,
    now,
  });

  let bonusWallet = paidRes.wallet;
  if (topup.bonusPaise > 0) {
    const expDays = topup.bonusExpiryDays ?? null;
    const expiresAt = expDays && expDays > 0 ? new Date(now.getTime() + expDays * 86400_000) : null;
    const bRes = await creditBonus({
      restaurantId: topup.restaurantId,
      customerId: topup.customerId,
      bonusPaise: topup.bonusPaise,
      expiresAt,
      topupId: topup._id,
      channel,
      actorUserId,
      reason: `Top-up promotional bonus`,
      idempotencyKey: `bonus:${topup._id.toString()}`,
      allowFrozen: true,
      session,
      now,
    });
    bonusWallet = bRes.wallet;
  }

  let incidentCreated = false;
  const scale = getMinorScale(bonusWallet);
  const maxBalPaise = toMinorUnits(maxWalletBalanceINR || 20000, scale);
  const newTotal = bonusWallet.paidPaise + bonusWallet.giftPaise + bonusWallet.bonusPaise;
  if (newTotal > maxBalPaise) {
    await LoyaltyIncident.create(
      [
        {
          restaurantId: topup.restaurantId,
          customerId: topup.customerId,
          walletId: bonusWallet._id,
          topupId: topup._id,
          kind: 'WALLET_BALANCE_CAP_OVERRUN',
          shortfallPoints: 0,
          shortfallINR: fromMinorUnits(newTotal - maxBalPaise, scale),
          status: 'OPEN',
          notes: `Top-up ${topup._id.toString()} pushed balance to ${fromMinorUnits(newTotal, scale)} (cap ${maxWalletBalanceINR}). Credited because payment was captured.`,
        },
      ],
      session ? { session } : undefined
    );
    incidentCreated = true;
  }

  if (isLateCapture) {
    await LoyaltyIncident.create(
      [
        {
          restaurantId: topup.restaurantId,
          customerId: topup.customerId,
          walletId: bonusWallet._id,
          topupId: topup._id,
          kind: 'WALLET_LATE_CAPTURE',
          shortfallPoints: 0,
          shortfallINR: fromMinorUnits(topup.amountPaise, scale),
          status: 'OPEN',
          notes: `Late payment capture webhook after top-up ${topup._id.toString()} expired. Money honoured and credited.`,
        },
      ],
      session ? { session } : undefined
    );
    incidentCreated = true;
  }

  return { paidCredited: true, incidentCreated };
}

/**
 * Webhook confirmation for Razorpay wallet top-ups (`notes.kind === 'WALLET_TOPUP'`).
 * - Verifies capturedAmountPaise === topup.amountPaise exactly; mismatch -> LoyaltyIncident and NO credit.
 * - Replayed webhooks on SUCCEEDED topups are safe no-ops.
 * - Stale EXPIRED top-ups still credit because Razorpay captured customer money, with WALLET_LATE_CAPTURE incident.
 */
export async function topupConfirmFromWebhook(params: {
  topupId: string;
  capturedAmountPaise: number;
  razorpayPaymentId?: string;
  stripePaymentIntentId?: string;
  gateway?: 'RAZORPAY' | 'STRIPE';
  currencyCode?: string;
  now?: Date;
}): Promise<{ confirmed: boolean; alreadyConfirmed?: boolean; mismatch?: boolean; incidentCreated?: boolean }> {
  const stopTimer = walletTopupCaptureDuration.startTimer();
  const {
    topupId,
    capturedAmountPaise,
    razorpayPaymentId,
    stripePaymentIntentId,
    gateway = 'RAZORPAY',
    currencyCode,
    now = new Date(),
  } = params;
  if (!mongoose.Types.ObjectId.isValid(topupId)) {
    throw new AppError('Invalid topupId', 400, 'INVALID_TOPUP_ID');
  }

  const topup = await WalletTopup.findById(topupId);
  if (!topup) {
    throw new AppError('Wallet top-up not found', 404, 'TOPUP_NOT_FOUND');
  }

  if (topup.status === 'SUCCEEDED') {
    return { confirmed: true, alreadyConfirmed: true };
  }

  const scale = getMinorScale(topup);
  const expectedAmountUnits =
    gateway === 'STRIPE' && currencyCode
      ? toStripeUnitAmount(fromMinorUnits(topup.amountPaise, scale), currencyCode)
      : topup.amountPaise;

  // Exact integer amount match verification
  if (Number(capturedAmountPaise) !== expectedAmountUnits) {
    await LoyaltyIncident.create({
      restaurantId: topup.restaurantId,
      customerId: topup.customerId,
      topupId: topup._id,
      kind: 'WALLET_TOPUP_MISMATCH',
      shortfallPoints: 0,
      shortfallINR: fromMinorUnits(Math.abs(expectedAmountUnits - Number(capturedAmountPaise || 0)), scale),
      status: 'OPEN',
      notes: `${gateway} captured ${capturedAmountPaise} minor units for top-up ${topup._id.toString()} expected ${expectedAmountUnits}. Wallet NOT credited.`,
    });
    return { confirmed: false, mismatch: true, incidentCreated: true };
  }

  const settings = await getOrInitWalletSettings(topup.restaurantId);
  const wasExpired = topup.status === 'EXPIRED';

  const result = await runInTransaction(async (session) => {
    const flipped = await WalletTopup.findOneAndUpdate(
      { _id: topup._id, status: { $in: ['PENDING', 'EXPIRED', 'FAILED'] } },
      {
        $set: {
          status: 'SUCCEEDED',
          completedAt: now,
          ...(razorpayPaymentId ? { razorpayPaymentId } : {}),
          ...(stripePaymentIntentId ? { stripePaymentIntentId, paymentRef: stripePaymentIntentId } : {}),
        },
      },
      { new: true, ...(session ? { session } : {}) }
    );
    if (!flipped) {
      return { confirmed: true, alreadyConfirmed: true, incidentCreated: false };
    }

    const creditRes = await creditTopupBalances({
      topup: flipped,
      channel: 'ONLINE',
      maxWalletBalanceINR: settings.maxWalletBalanceINR,
      isLateCapture: wasExpired,
      session,
      now,
    });

    return {
      confirmed: true,
      alreadyConfirmed: false,
      incidentCreated: Boolean(creditRes.incidentCreated),
    };
  });

  if (!result.alreadyConfirmed) {
    const w = await getOrCreateWallet(topup.restaurantId, topup.customerId);
    publishLoyaltyEvent({
      type: 'WALLET_TOPUP_SUCCEEDED',
      restaurantId: topup.restaurantId.toString(),
      customerId: topup.customerId.toString(),
      walletId: w._id.toString(),
      topupId: topup._id.toString(),
      amountPaise: topup.amountPaise,
      bonusPaise: topup.bonusPaise,
      method: topup.method,
    });
  }

  stopTimer();
  return result;
}

export async function topupFailFromWebhook(topupId: string): Promise<{ failed: boolean }> {
  if (!mongoose.Types.ObjectId.isValid(topupId)) return { failed: false };
  const updated = await WalletTopup.findOneAndUpdate(
    { _id: topupId, status: 'PENDING' },
    { $set: { status: 'FAILED' } },
    { new: true }
  );
  return { failed: Boolean(updated) };
}

export async function sweepExpiredPendingTopups(now: Date = new Date()): Promise<{ expiredCount: number }> {
  const res = await WalletTopup.updateMany(
    { status: 'PENDING', expiresAt: { $lte: now } },
    { $set: { status: 'EXPIRED' } }
  );
  return { expiredCount: res.modifiedCount || 0 };
}
