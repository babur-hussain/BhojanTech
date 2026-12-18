import crypto from 'crypto';
import mongoose, { ClientSession } from 'mongoose';
import { Coupon, ICoupon } from '../../models/Coupon';
import { CouponCode, ICouponCode } from '../../models/CouponCode';
import { CouponCustomerUsage } from '../../models/CouponCustomerUsage';
import { CouponRedemption } from '../../models/CouponRedemption';
import { Customer } from '../../models/Customer';
import { LoyaltyIncident } from '../../models/LoyaltyIncident';
import { LoyaltySettings } from '../../models/LoyaltySettings';
import { AppError } from '../../utils/AppError';
import { isKillSwitchActive } from '../../utils/killSwitches';
import logger from '../../utils/logger';
import { publishLoyaltyEvent } from '../loyaltyEngine/events';
import {
  CouponCustomerContext,
  CouponEvaluationResult,
  CouponOrderContext,
  evaluateCoupon,
} from './rules';

// Charset without ambiguous characters (no 0/O/1/I/L)
const CODE_CHARSET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
const UNIQUE_CODE_LENGTH = 8;
export const COUPON_RESERVE_TTL_MS = 20 * 60 * 1000;

function randomUniqueCode(): string {
  let out = '';
  for (let i = 0; i < UNIQUE_CODE_LENGTH; i++) {
    out += CODE_CHARSET[crypto.randomInt(0, CODE_CHARSET.length)];
  }
  return out;
}

function isDuplicateKey(err: any): boolean {
  return err?.code === 11000 || String(err?.message || '').includes('E11000');
}

export async function generateUniqueCouponCodes(params: {
  restaurantId: string | mongoose.Types.ObjectId;
  couponId: string | mongoose.Types.ObjectId;
  count: number;
  assignedCustomerIds?: (string | mongoose.Types.ObjectId)[];
}): Promise<ICouponCode[]> {
  const { restaurantId, couponId, count, assignedCustomerIds = [] } = params;
  if (!Number.isInteger(count) || count < 1 || count > 10_000) {
    throw new AppError('Code count must be an integer between 1 and 10,000', 400, 'INVALID_COUNT');
  }

  const coupon = await Coupon.findOne({ _id: couponId, restaurantId });
  if (!coupon) {
    throw new AppError('Coupon not found', 404, 'COUPON_NOT_FOUND');
  }
  if (coupon.codeMode !== 'UNIQUE') {
    throw new AppError('Unique codes can only be generated for UNIQUE codeMode coupons', 400, 'INVALID_CODE_MODE');
  }

  const created: ICouponCode[] = [];
  let remaining = count;
  let attempts = 0;

  while (remaining > 0 && attempts < 8) {
    attempts++;
    const seen = new Set<string>();
    const docs: any[] = [];
    while (docs.length < remaining) {
      const code = randomUniqueCode();
      if (seen.has(code)) continue;
      seen.add(code);
      const globalIdx = created.length + docs.length;
      const assigned =
        assignedCustomerIds[globalIdx] && mongoose.Types.ObjectId.isValid(String(assignedCustomerIds[globalIdx]))
          ? assignedCustomerIds[globalIdx]
          : null;
      docs.push({
        restaurantId,
        couponId,
        code,
        assignedCustomerId: assigned,
        status: 'AVAILABLE',
      });
    }

    try {
      const inserted = await CouponCode.insertMany(docs, { ordered: false });
      created.push(...(inserted as unknown as ICouponCode[]));
      remaining = count - created.length;
    } catch (err: any) {
      if (Array.isArray(err?.insertedDocs)) {
        created.push(...err.insertedDocs);
      }
      remaining = count - created.length;
      if (!isDuplicateKey(err) && err?.writeErrors?.every((w: any) => w.code !== 11000)) {
        throw err;
      }
    }
  }

  return created;
}

export interface ResolvedCouponEvaluation {
  coupon: ICoupon | null;
  codeDoc: ICouponCode | null;
  resolvedCode: string;
  customerId?: string;
  evaluation: CouponEvaluationResult;
}

export async function resolveAndEvaluateCoupon(params: {
  restaurantId: string;
  code: string;
  orderContext: CouponOrderContext;
  customerPhone?: string;
  customerId?: string;
  now?: Date;
  logFailures?: boolean;
}): Promise<ResolvedCouponEvaluation> {
  const { restaurantId, orderContext, customerPhone, now = new Date(), logFailures = true } = params;
  const cleanCode = typeof params.code === 'string' ? params.code.trim().toUpperCase() : '';

  const [settings, killed] = await Promise.all([
    LoyaltySettings.findOne({ restaurantId }).select('isEnabled couponsEnabled').lean(),
    isKillSwitchActive('COUPON_KILL_SWITCH'),
  ]);
  if (killed || settings?.isEnabled === false || settings?.couponsEnabled === false) {
    return {
      coupon: null,
      codeDoc: null,
      resolvedCode: cleanCode,
      evaluation: {
        eligible: false,
        reasonCode: 'INACTIVE',
        reasonMessage: killed ? 'Coupons are temporarily paused' : 'Coupons module is disabled',
        discountINR: 0,
        allocations: [],
      },
    };
  }

  if (!cleanCode) {
    return {
      coupon: null,
      codeDoc: null,
      resolvedCode: '',
      evaluation: evaluateCoupon(null, orderContext, null, now),
    };
  }

  let customer: any = null;
  if (params.customerId && mongoose.Types.ObjectId.isValid(params.customerId)) {
    customer = await Customer.findOne({ _id: params.customerId, restaurantId })
      .select('tier segment totalVisits')
      .lean();
  } else if (customerPhone && customerPhone.length >= 10) {
    customer = await Customer.findByPhone(restaurantId, customerPhone);
  }

  const resolvedCustomerId = customer?._id?.toString();

  // 1. Check SHARED coupon first
  let coupon: any = await Coupon.findOne({
    restaurantId,
    codeMode: 'SHARED',
    code: cleanCode,
  }).lean();
  let codeDoc: any = null;

  // 2. Fallback to UNIQUE code pool
  if (!coupon) {
    codeDoc = await CouponCode.findOne({ restaurantId, code: cleanCode }).lean();
    if (codeDoc) {
      // Never leak existence of a UNIQUE code assigned to another customer
      if (
        codeDoc.assignedCustomerId &&
        (!resolvedCustomerId || String(codeDoc.assignedCustomerId) !== resolvedCustomerId)
      ) {
        const res = evaluateCoupon(null, orderContext, null, now);
        if (logFailures) {
          logger.warn('[CouponValidationFailed]', { restaurantId, reasonCode: res.reasonCode });
        }
        return { coupon: null, codeDoc: null, resolvedCode: cleanCode, customerId: resolvedCustomerId, evaluation: res };
      }

      if (codeDoc.status !== 'AVAILABLE') {
        const reasonCode = codeDoc.status === 'USED' || codeDoc.status === 'RESERVED' ? 'USAGE_LIMIT_REACHED' : 'INACTIVE';
        const reasonMessage =
          codeDoc.status === 'USED'
            ? 'This unique coupon code has already been used'
            : codeDoc.status === 'RESERVED'
              ? 'This coupon code is currently reserved for another pending order'
              : 'This coupon code is no longer valid';
        const evaluation: CouponEvaluationResult = {
          eligible: false,
          discountINR: 0,
          allocations: [],
          reasonCode,
          reasonMessage,
        };
        if (logFailures) {
          logger.warn('[CouponValidationFailed]', { restaurantId, couponId: codeDoc.couponId, reasonCode });
        }
        return {
          coupon: null,
          codeDoc,
          resolvedCode: cleanCode,
          customerId: resolvedCustomerId,
          evaluation,
        };
      }

      coupon = await Coupon.findOne({ _id: codeDoc.couponId, restaurantId }).lean();
    }
  }

  if (!coupon) {
    const res = evaluateCoupon(null, orderContext, null, now);
    if (logFailures) {
      logger.warn('[CouponValidationFailed]', { restaurantId, reasonCode: res.reasonCode });
    }
    return { coupon: null, codeDoc: null, resolvedCode: cleanCode, customerId: resolvedCustomerId, evaluation: res };
  }

  let customerUsageCount = 0;
  if (resolvedCustomerId) {
    const usage = await CouponCustomerUsage.findOne({
      couponId: coupon._id,
      customerId: resolvedCustomerId,
    })
      .select('count')
      .lean();
    customerUsageCount = usage?.count || 0;
  }

  const customerCtx: CouponCustomerContext = {
    customerId: resolvedCustomerId,
    tier: customer?.tier,
    segment: customer?.segment,
    paidVisitsCount: customer?.totalVisits ?? 0,
    customerUsageCount,
    assignedCustomerId: codeDoc?.assignedCustomerId ? String(codeDoc.assignedCustomerId) : null,
  };

  const evaluation = evaluateCoupon(coupon, orderContext, customerCtx, now);
  if (!evaluation.eligible && logFailures) {
    logger.warn('[CouponValidationFailed]', {
      restaurantId,
      couponId: coupon._id.toString(),
      reasonCode: evaluation.reasonCode,
    });
  }

  return {
    coupon,
    codeDoc,
    resolvedCode: cleanCode,
    customerId: resolvedCustomerId,
    evaluation,
  };
}

export async function findEligibleAndAutoApplyCoupons(params: {
  restaurantId: string;
  orderContext: CouponOrderContext;
  customerPhone?: string;
  customerId?: string;
  now?: Date;
}): Promise<{
  autoApply: { coupon: ICoupon; evaluation: CouponEvaluationResult } | null;
  suggestions: { coupon: ICoupon; evaluation: CouponEvaluationResult }[];
}> {
  const { restaurantId, orderContext, customerPhone, now = new Date() } = params;

  const [settings, killed] = await Promise.all([
    LoyaltySettings.findOne({ restaurantId }).select('isEnabled couponsEnabled').lean(),
    isKillSwitchActive('COUPON_KILL_SWITCH'),
  ]);
  if (killed || settings?.isEnabled === false || settings?.couponsEnabled === false) {
    return { autoApply: null, suggestions: [] };
  }

  const coupons = await Coupon.find({
    restaurantId,
    isActive: true,
    codeMode: 'SHARED',
    validFrom: { $lte: now },
    $or: [{ validTo: null }, { validTo: { $exists: false } }, { validTo: { $gte: now } }],
  })
    .sort({ createdAt: -1 })
    .lean();

  let customer: any = null;
  if (params.customerId && mongoose.Types.ObjectId.isValid(params.customerId)) {
    customer = await Customer.findOne({ _id: params.customerId, restaurantId })
      .select('tier segment totalVisits')
      .lean();
  } else if (customerPhone && customerPhone.length >= 10) {
    customer = await Customer.findByPhone(restaurantId, customerPhone);
  }
  const resolvedCustomerId = customer?._id?.toString();

  const usages =
    resolvedCustomerId && coupons.length > 0
      ? await CouponCustomerUsage.find({
          customerId: resolvedCustomerId,
          couponId: { $in: coupons.map((c) => c._id) },
        }).lean()
      : [];
  const usageMap = new Map(usages.map((u) => [u.couponId.toString(), u.count || 0]));

  const eligibleAuto: { coupon: any; evaluation: CouponEvaluationResult }[] = [];
  const eligiblePublic: { coupon: any; evaluation: CouponEvaluationResult }[] = [];

  for (const coupon of coupons) {
    const customerCtx: CouponCustomerContext = {
      customerId: resolvedCustomerId,
      tier: customer?.tier,
      segment: customer?.segment,
      paidVisitsCount: customer?.totalVisits ?? 0,
      customerUsageCount: usageMap.get(coupon._id.toString()) || 0,
    };
    const evaluation = evaluateCoupon(coupon, orderContext, customerCtx, now);
    if (!evaluation.eligible || evaluation.discountINR <= 0) continue;

    if (coupon.autoApply) {
      eligibleAuto.push({ coupon, evaluation });
    }
    if (coupon.visibility === 'PUBLIC') {
      eligiblePublic.push({ coupon, evaluation });
    }
  }

  eligibleAuto.sort((a, b) => b.evaluation.discountINR - a.evaluation.discountINR);
  eligiblePublic.sort((a, b) => b.evaluation.discountINR - a.evaluation.discountINR);

  return {
    autoApply: eligibleAuto[0] || null,
    suggestions: eligiblePublic.slice(0, 5),
  };
}

/**
 * Atomically reserves or commits a coupon redemption for an order.
 * Supports multi-doc transaction OR standalone compensation when session is null.
 */
export async function reserveOrCommitCoupon(params: {
  restaurantId: string | mongoose.Types.ObjectId;
  coupon: ICoupon;
  codeId?: string | mongoose.Types.ObjectId | null;
  code: string;
  customerId?: string | mongoose.Types.ObjectId | null;
  orderId: string | mongoose.Types.ObjectId;
  invoiceId?: string | mongoose.Types.ObjectId | null;
  channel: 'POS' | 'ONLINE' | 'QR';
  discountINR: number;
  mode: 'COMMIT' | 'RESERVE';
  now?: Date;
  session?: ClientSession | null;
}): Promise<{ redemption: any; alreadyApplied?: boolean }> {
  const {
    restaurantId,
    coupon,
    codeId = null,
    code,
    customerId = null,
    orderId,
    invoiceId = null,
    channel,
    discountINR,
    mode,
    now = new Date(),
    session = null,
  } = params;

  const idempotencyKey = `coupon:${orderId.toString()}`;
  const existing = await CouponRedemption.findOne({ idempotencyKey }).session(session);
  if (existing) {
    if (existing.status === 'APPLIED' || (mode === 'RESERVE' && existing.status === 'RESERVED')) {
      return { redemption: existing, alreadyApplied: true };
    }
  }

  const isCompletingReservation = mode === 'COMMIT' && existing?.status === 'RESERVED';
  if (!isCompletingReservation) {
    if (await isKillSwitchActive('COUPON_KILL_SWITCH')) {
      throw new AppError('Coupons are temporarily paused', 503, 'COUPON_KILL_SWITCH');
    }
    const cSettings = await LoyaltySettings.findOne({ restaurantId })
      .select('isEnabled couponsEnabled')
      .session(session)
      .lean();
    if (cSettings?.isEnabled === false || cSettings?.couponsEnabled === false) {
      throw new AppError('Coupons module is currently disabled', 400, 'COUPONS_DISABLED');
    }
  }

  let didIncTotal = false;
  let didIncCustomer = false;
  let didFlipCode = false;

  const compensate = async () => {
    if (session) return; // Transaction abort rolls everything back atomically
    if (didFlipCode && codeId) {
      await CouponCode.updateOne(
        { _id: codeId, restaurantId, usedByOrderId: orderId },
        { $set: { status: 'AVAILABLE', usedByOrderId: null, usedAt: null } }
      ).catch(() => {});
    }
    if (didIncCustomer && customerId) {
      await CouponCustomerUsage.updateOne(
        { couponId: coupon._id, customerId, count: { $gt: 0 } },
        { $inc: { count: -1 } }
      ).catch(() => {});
    }
    if (didIncTotal) {
      await Coupon.updateOne(
        { _id: coupon._id, restaurantId, usageCount: { $gt: 0 } },
        { $inc: { usageCount: -1 } }
      ).catch(() => {});
    }
  };

  try {
    // 1. Guarded Coupon.usageCount increment
    const totalGuard =
      coupon.totalUsageLimit !== null && coupon.totalUsageLimit !== undefined
        ? { usageCount: { $lt: coupon.totalUsageLimit } }
        : {};
    const incTotal = await Coupon.findOneAndUpdate(
      { _id: coupon._id, restaurantId, ...totalGuard },
      { $inc: { usageCount: 1 } },
      { new: true, ...(session ? { session } : {}) }
    );
    if (!incTotal) {
      throw new AppError('Coupon usage limit reached', 400, 'USAGE_LIMIT_REACHED');
    }
    didIncTotal = true;

    // 2. Guarded per-customer usage increment
    if (coupon.perCustomerLimit !== null && coupon.perCustomerLimit !== undefined) {
      if (!customerId) {
        throw new AppError('Customer required for per-customer coupon limit', 400, 'CUSTOMER_REQUIRED');
      }
      try {
        const upCust = await CouponCustomerUsage.findOneAndUpdate(
          {
            couponId: coupon._id,
            customerId,
            count: { $lt: coupon.perCustomerLimit },
          },
          {
            $inc: { count: 1 },
            $setOnInsert: { restaurantId },
          },
          { new: true, upsert: true, ...(session ? { session } : {}) }
        );
        if (!upCust) {
          throw new AppError('Customer coupon usage limit reached', 400, 'CUSTOMER_LIMIT_REACHED');
        }
        didIncCustomer = true;
      } catch (err: any) {
        if (isDuplicateKey(err)) {
          throw new AppError('Customer coupon usage limit reached', 400, 'CUSTOMER_LIMIT_REACHED');
        }
        throw err;
      }
    }

    // 3. Unique code status transition
    if (codeId) {
      const codeStatusTarget = mode === 'RESERVE' ? 'RESERVED' : 'USED';
      const custFilter = customerId
        ? { $or: [{ assignedCustomerId: null }, { assignedCustomerId: customerId }] }
        : { assignedCustomerId: null };
      const flipped = await CouponCode.findOneAndUpdate(
        { _id: codeId, restaurantId, status: 'AVAILABLE', ...custFilter },
        {
          $set: {
            status: codeStatusTarget,
            usedByOrderId: orderId,
            ...(mode === 'COMMIT' ? { usedAt: now } : {}),
          },
        },
        { new: true, ...(session ? { session } : {}) }
      );
      if (!flipped) {
        throw new AppError('Coupon code is no longer available', 400, 'USAGE_LIMIT_REACHED');
      }
      didFlipCode = true;
    }

    // 4. Write CouponRedemption
    const [redemption] = await CouponRedemption.create(
      [
        {
          restaurantId,
          couponId: coupon._id,
          codeId,
          code,
          customerId,
          orderId,
          invoiceId,
          channel,
          discountINR,
          status: mode === 'RESERVE' ? 'RESERVED' : 'APPLIED',
          expiresAt: mode === 'RESERVE' ? new Date(now.getTime() + COUPON_RESERVE_TTL_MS) : null,
          idempotencyKey,
        },
      ],
      session ? { session } : undefined
    );

    if (mode === 'COMMIT') {
      publishLoyaltyEvent({
        type: 'COUPON_APPLIED',
        restaurantId: restaurantId.toString(),
        couponId: coupon._id.toString(),
        code,
        orderId: orderId.toString(),
        ...(customerId ? { customerId: customerId.toString() } : {}),
        discountINR,
      });
    }

    return { redemption };
  } catch (err: any) {
    await compensate();
    if (isDuplicateKey(err)) {
      const dup = await CouponRedemption.findOne({ idempotencyKey }).session(session);
      if (dup) return { redemption: dup, alreadyApplied: true };
    }
    throw err;
  }
}

/**
 * Captures a RESERVED (or late expired/released) coupon on Razorpay payment.captured.
 * Never throws into the webhook; absorbs late-webhook limit overruns as a LoyaltyIncident.
 */
export async function captureReservedCoupon(params: {
  restaurantId: string | mongoose.Types.ObjectId;
  orderId: string | mongoose.Types.ObjectId;
  invoiceId?: string | mongoose.Types.ObjectId;
  now?: Date;
  session?: ClientSession | null;
}): Promise<{ captured: boolean; alreadyCaptured?: boolean; discountINR: number; incidentCreated?: boolean }> {
  const { restaurantId, orderId, invoiceId, now = new Date(), session = null } = params;
  const redemption = await CouponRedemption.findOne({ restaurantId, orderId }).session(session);
  if (!redemption) return { captured: false, discountINR: 0 };

  if (redemption.status === 'APPLIED') {
    return { captured: true, alreadyCaptured: true, discountINR: redemption.discountINR };
  }

  let incidentCreated = false;

  if (redemption.status === 'RESERVED') {
    redemption.status = 'APPLIED';
    if (invoiceId) redemption.invoiceId = invoiceId as any;
    await redemption.save(session ? { session } : undefined);

    if (redemption.codeId) {
      await CouponCode.updateOne(
        { _id: redemption.codeId, restaurantId },
        { $set: { status: 'USED', usedByOrderId: orderId, usedAt: now } },
        session ? { session } : undefined
      );
    }
  } else if (redemption.status === 'RELEASED') {
    // Late webhook after expiry: payment wins; try re-claiming usage, else record COUPON_OVERRUN incident
    const coupon = await Coupon.findOne({ _id: redemption.couponId, restaurantId }).session(session);
    let overrun = false;

    if (coupon) {
      const limitGuard =
        coupon.totalUsageLimit !== null && coupon.totalUsageLimit !== undefined
          ? { usageCount: { $lt: coupon.totalUsageLimit } }
          : {};
      const claimed = await Coupon.findOneAndUpdate(
        { _id: coupon._id, restaurantId, ...limitGuard },
        { $inc: { usageCount: 1 } },
        { new: true, ...(session ? { session } : {}) }
      );
      if (!claimed) {
        overrun = true;
        await Coupon.updateOne(
          { _id: coupon._id, restaurantId },
          { $inc: { usageCount: 1 } },
          session ? { session } : undefined
        );
      }

      if (coupon.perCustomerLimit !== null && redemption.customerId) {
        await CouponCustomerUsage.updateOne(
          { couponId: coupon._id, customerId: redemption.customerId },
          { $inc: { count: 1 }, $setOnInsert: { restaurantId } },
          { upsert: true, ...(session ? { session } : {}) }
        );
      }
    }

    if (redemption.codeId) {
      const codeUp = await CouponCode.findOneAndUpdate(
        { _id: redemption.codeId, restaurantId, status: 'AVAILABLE' },
        { $set: { status: 'USED', usedByOrderId: orderId, usedAt: now } },
        { new: true, ...(session ? { session } : {}) }
      );
      if (!codeUp) overrun = true;
    }

    redemption.status = 'APPLIED';
    if (invoiceId) redemption.invoiceId = invoiceId as any;
    await redemption.save(session ? { session } : undefined);

    if (overrun) {
      await LoyaltyIncident.create(
        [
          {
            restaurantId,
            ...(redemption.customerId ? { customerId: redemption.customerId } : {}),
            orderId,
            kind: 'COUPON_OVERRUN',
            couponId: redemption.couponId,
            shortfallPoints: 0,
            shortfallINR: redemption.discountINR,
            status: 'OPEN',
            notes: `Late payment capture after coupon reservation expired (code ${redemption.code || redemption.couponId})`,
          },
        ],
        session ? { session } : undefined
      );
      incidentCreated = true;
    }
  }

  publishLoyaltyEvent({
    type: 'COUPON_APPLIED',
    restaurantId: restaurantId.toString(),
    couponId: redemption.couponId.toString(),
    code: redemption.code || '',
    orderId: orderId.toString(),
    ...(redemption.customerId ? { customerId: redemption.customerId.toString() } : {}),
    discountINR: redemption.discountINR,
  });

  return { captured: true, discountINR: redemption.discountINR, incidentCreated };
}

export async function releaseOrReverseCoupon(params: {
  restaurantId: string | mongoose.Types.ObjectId;
  orderId: string | mongoose.Types.ObjectId;
  reason?: string;
  targetStatus?: 'RELEASED' | 'REVERSED';
  session?: ClientSession | null;
}): Promise<{ released: boolean }> {
  const { restaurantId, orderId, session = null } = params;
  const existing = await CouponRedemption.findOne({
    restaurantId,
    orderId,
    status: { $in: ['RESERVED', 'APPLIED'] },
  }).session(session);
  if (!existing) return { released: false };

  const prevStatus = existing.status;
  const nextStatus = params.targetStatus || (prevStatus === 'RESERVED' ? 'RELEASED' : 'REVERSED');

  const flipped = await CouponRedemption.findOneAndUpdate(
    { _id: existing._id, status: prevStatus },
    { $set: { status: nextStatus } },
    { new: true, ...(session ? { session } : {}) }
  );
  if (!flipped) return { released: false };

  await Coupon.updateOne(
    { _id: existing.couponId, restaurantId, usageCount: { $gt: 0 } },
    { $inc: { usageCount: -1 } },
    session ? { session } : undefined
  );

  if (existing.customerId) {
    await CouponCustomerUsage.updateOne(
      { couponId: existing.couponId, customerId: existing.customerId, count: { $gt: 0 } },
      { $inc: { count: -1 } },
      session ? { session } : undefined
    );
  }

  if (existing.codeId) {
    let reuseCode = prevStatus === 'RESERVED';
    if (!reuseCode) {
      const settings = await LoyaltySettings.findOne({ restaurantId }).select('reuseCodeAfterCancel').lean();
      reuseCode = Boolean(settings?.reuseCodeAfterCancel);
    }
    if (reuseCode) {
      await CouponCode.updateOne(
        { _id: existing.codeId, restaurantId },
        { $set: { status: 'AVAILABLE', usedByOrderId: null, usedAt: null } },
        session ? { session } : undefined
      );
    } else {
      await CouponCode.updateOne(
        { _id: existing.codeId, restaurantId },
        { $set: { status: 'VOID' } },
        session ? { session } : undefined
      );
    }
  }

  if (nextStatus === 'REVERSED') {
    publishLoyaltyEvent({
      type: 'COUPON_REVERSED',
      restaurantId: restaurantId.toString(),
      couponId: existing.couponId.toString(),
      code: existing.code || '',
      orderId: orderId.toString(),
      ...(existing.customerId ? { customerId: existing.customerId.toString() } : {}),
      discountINR: existing.discountINR,
    });
  }

  return { released: true };
}

export async function sweepExpiredCouponReservations(now: Date = new Date()): Promise<{ releasedCount: number }> {
  const expired = await CouponRedemption.find({
    status: 'RESERVED',
    expiresAt: { $lte: now },
  })
    .select('restaurantId orderId')
    .limit(500)
    .lean();

  let releasedCount = 0;
  for (const r of expired) {
    const res = await releaseOrReverseCoupon({
      restaurantId: r.restaurantId,
      orderId: r.orderId,
      reason: 'Reservation expired',
      targetStatus: 'RELEASED',
    });
    if (res.released) releasedCount++;
  }
  return { releasedCount };
}
