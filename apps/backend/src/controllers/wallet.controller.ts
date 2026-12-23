import { Response } from 'express';
import mongoose from 'mongoose';
import { AuthRequest } from '../middleware/auth.middleware';
import { Customer } from '../models/Customer';
import { GiftCard } from '../models/GiftCard';
import { LoyaltyIncident } from '../models/LoyaltyIncident';
import { User } from '../models/User';
import { Wallet } from '../models/Wallet';
import { WalletAdjustmentRequest } from '../models/WalletAdjustmentRequest';
import { WalletBonusLot } from '../models/WalletBonusLot';
import { WalletRefundRequest } from '../models/WalletRefundRequest';
import { WalletTopup } from '../models/WalletTopup';
import { WalletTopupPlan } from '../models/WalletTopupPlan';
import { WalletTransaction } from '../models/WalletTransaction';
import { AppError } from '../utils/AppError';
import { sanitizeSpreadsheetCell } from '../utils/security';
import { resolveBranchActivityRefs, resolveScopedBranchFilter } from '../utils/branchScope';
import { isKillSwitchActive } from '../utils/killSwitches';
import { ensureIdempotencyOr503 } from '../utils/idempotency';
import { getZonedDateISO, getZonedDayRange } from '../utils/timezoneDate';
import { resolveOutletContext } from '../utils/outletContext';
import { escapeRegex } from '../utils/security';
import { CustomerAuthRequest } from './customerLoyalty.controller';
import {
  adjustWallet,
  approveAdjustmentRequest,
  approveRefundRequest,
  buildTopupPlanSummaryText,
  computePlanBonusPaise,
  computeWalletBalances,
  extendGiftCardExpiry,
  freezeWallet,
  fromMinorUnits,
  getMinorScale,
  getOrCreateWallet,
  getOrInitWalletSettings,
  inrToPaise,
  issueGiftCardAtPosOrAdmin,
  markRefundPaid,
  maskPhoneLast4,
  paiseToInr,
  purchaseGiftCardStart,
  redeemGiftCard,
  rejectAdjustmentRequest,
  rejectRefundRequest,
  reissueGiftCard,
  requestPosWalletSpendOtp,
  requestRefund,
  revealGiftCardCode,
  topupStart,
  unfreezeWallet,
  updateWalletSettings,
  verifyPosWalletSpendOtp,
  voidGiftCard,
} from '../services/walletService';
import { tierMeetsRequirement } from '../services/rewardEngine/rules';
import {
  counterWalletTopupBodySchema,
  customerWalletTopupBodySchema,
  giftCardExtendSchema,
  giftCardIssuePosSchema,
  giftCardPurchaseOnlineSchema,
  giftCardRedeemSchema,
  giftCardVoidSchema,
  walletAdjustSchema,
  walletApprovalRejectSchema,
  walletFreezeSchema,
  walletMarkPaidSchema,
  walletOtpRequestSchema,
  walletOtpVerifySchema,
  walletRefundRequestSchema,
  walletSettingsBodySchema,
  walletTopupPlanBodySchema,
} from '../validations/schemas';

function handleErr(res: Response, err: any) {
  if (err instanceof AppError) {
    return res.status(err.statusCode).json({ error: err.message, code: err.errorCode });
  }
  console.error('[WalletController]', err);
  return res.status(500).json({ error: 'Server error' });
}

// ─── Admin: Settings ──────────────────────────────────────────────────────────

export const getAdminWalletSettings = async (req: AuthRequest, res: Response) => {
  try {
    const settings = await getOrInitWalletSettings(req.user!.restaurantId as string);
    return res.json({ settings });
  } catch (err) {
    return handleErr(res, err);
  }
};

export const putAdminWalletSettings = async (req: AuthRequest, res: Response) => {
  try {
    const parsed = walletSettingsBodySchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: parsed.error.issues[0]?.message || 'Invalid wallet settings payload',
        details: parsed.error.issues,
      });
    }
    const updated = await updateWalletSettings(req.user!.restaurantId as string, parsed.data as any);
    return res.json({ settings: updated });
  } catch (err) {
    return handleErr(res, err);
  }
};

// ─── Admin / POS: Top-up Plans ────────────────────────────────────────────────

export const listAdminWalletPlans = async (req: AuthRequest, res: Response) => {
  try {
    const restaurantId = req.user!.restaurantId as string;
    const [plans, settings] = await Promise.all([
      WalletTopupPlan.find({ restaurantId }).sort({ sortOrder: 1, amountPaise: 1 }).lean(),
      getOrInitWalletSettings(restaurantId),
    ]);
    return res.json({
      plans: plans.map((p: any) => ({
        ...p,
        amountINR: paiseToInr(p.amountPaise),
        bonusINR: p.bonusPaise != null ? paiseToInr(p.bonusPaise) : null,
        computedBonusINR: paiseToInr(computePlanBonusPaise({ amountPaise: p.amountPaise, plan: p })),
        summary: buildTopupPlanSummaryText(p, settings.bonusExpiryDefaultDays),
      })),
    });
  } catch (err) {
    return handleErr(res, err);
  }
};

export const createAdminWalletPlan = async (req: AuthRequest, res: Response) => {
  try {
    const parsed = walletTopupPlanBodySchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: parsed.error.issues[0]?.message || 'Invalid plan payload',
        details: parsed.error.issues,
      });
    }
    const d = parsed.data;
    const restaurantId = req.user!.restaurantId as string;
    const settings = await getOrInitWalletSettings(restaurantId);
    const plan = await WalletTopupPlan.create({
      restaurantId,
      name: d.name,
      amountPaise: inrToPaise(d.amountINR),
      bonusPaise: typeof d.bonusINR === 'number' ? inrToPaise(d.bonusINR) : null,
      bonusPercent: typeof d.bonusPercent === 'number' ? d.bonusPercent : null,
      bonusExpiryDays: d.bonusExpiryDays ?? null,
      isActive: d.isActive ?? true,
      validFrom: d.validFrom ?? null,
      validTo: d.validTo ?? null,
      minTier: d.minTier ?? null,
      perCustomerLimit: d.perCustomerLimit ?? null,
      sortOrder: d.sortOrder ?? 0,
      badgeText: d.badgeText,
    });
    const obj = plan.toObject();
    return res.status(201).json({
      plan: {
        ...obj,
        amountINR: paiseToInr(obj.amountPaise),
        summary: buildTopupPlanSummaryText(obj, settings.bonusExpiryDefaultDays),
      },
    });
  } catch (err) {
    return handleErr(res, err);
  }
};

export const updateAdminWalletPlan = async (req: AuthRequest, res: Response) => {
  try {
    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ error: 'Invalid plan id' });
    }
    const parsed = walletTopupPlanBodySchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: parsed.error.issues[0]?.message || 'Invalid plan payload',
        details: parsed.error.issues,
      });
    }
    const d = parsed.data;
    const restaurantId = req.user!.restaurantId as string;
    const settings = await getOrInitWalletSettings(restaurantId);
    const updated = await WalletTopupPlan.findOneAndUpdate(
      { _id: id, restaurantId },
      {
        $set: {
          name: d.name,
          amountPaise: inrToPaise(d.amountINR),
          bonusPaise: typeof d.bonusINR === 'number' ? inrToPaise(d.bonusINR) : null,
          bonusPercent: typeof d.bonusPercent === 'number' ? d.bonusPercent : null,
          bonusExpiryDays: d.bonusExpiryDays ?? null,
          isActive: d.isActive ?? true,
          validFrom: d.validFrom ?? null,
          validTo: d.validTo ?? null,
          minTier: d.minTier ?? null,
          perCustomerLimit: d.perCustomerLimit ?? null,
          sortOrder: d.sortOrder ?? 0,
          badgeText: d.badgeText,
        },
      },
      { new: true }
    ).lean();
    if (!updated) return res.status(404).json({ error: 'Plan not found' });
    return res.json({
      plan: {
        ...updated,
        amountINR: paiseToInr(updated.amountPaise),
        summary: buildTopupPlanSummaryText(updated as any, settings.bonusExpiryDefaultDays),
      },
    });
  } catch (err) {
    return handleErr(res, err);
  }
};

export const deleteAdminWalletPlan = async (req: AuthRequest, res: Response) => {
  try {
    const { id } = req.params;
    const restaurantId = req.user!.restaurantId as string;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ error: 'Invalid plan id' });
    }
    const inUse = await WalletTopup.exists({ restaurantId, planId: id });
    if (inUse) {
      const soft = await WalletTopupPlan.findOneAndUpdate(
        { _id: id, restaurantId },
        { $set: { isActive: false } },
        { new: true }
      ).lean();
      if (!soft) return res.status(404).json({ error: 'Plan not found' });
      return res.json({ deleted: false, deactivated: true, plan: soft });
    }
    const deleted = await WalletTopupPlan.findOneAndDelete({ _id: id, restaurantId });
    if (!deleted) return res.status(404).json({ error: 'Plan not found' });
    return res.json({ deleted: true });
  } catch (err) {
    return handleErr(res, err);
  }
};

// ─── Counter Top-up & POS Spend OTP ───────────────────────────────────────────

export const counterWalletTopup = async (req: AuthRequest, res: Response) => {
  try {
    // DB-level unique {restaurantId, idempotencyKey} on WalletTopup enforces idempotency when Redis is unavailable
    if (
      !ensureIdempotencyOr503(res, 'wallet_topup', {
        failClosed: true,
        dbIdempotencyFallback: true,
        dbIdempotencyNote: 'WalletTopup enforces unique {restaurantId, idempotencyKey} in MongoDB',
      })
    ) {
      return;
    }
    const parsed = counterWalletTopupBodySchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: parsed.error.issues[0]?.message || 'Invalid top-up payload',
        details: parsed.error.issues,
      });
    }
    const d = parsed.data;
    const restaurantId = req.user!.restaurantId as string;

    let customer = await Customer.findByPhone(restaurantId, d.customerPhone);
    if (!customer) {
      const crypto = await import('crypto');
      let referralCode = crypto.randomBytes(4).toString('hex').toUpperCase();
      while (await Customer.findOne({ referralCode })) {
        referralCode = crypto.randomBytes(4).toString('hex').toUpperCase();
      }
      customer = await Customer.create({
        restaurantId,
        phone: d.customerPhone,
        name: d.customerName || 'Guest',
        firstVisitDate: new Date(),
        lastVisitDate: new Date(),
        referralCode,
      });
    }

    const result = await topupStart({
      restaurantId,
      branchId: req.user!.branchId,
      customerId: customer._id.toString(),
      planId: d.planId,
      amountINR: d.amountINR,
      method: d.method,
      paymentRef: d.paymentRef,
      collectedByUserId: req.user!.userId,
      shiftOrRegisterRef: d.shiftOrRegisterRef,
      idempotencyKey: d.idempotencyKey,
    });

    const wallet = await getOrCreateWallet(restaurantId, customer._id);
    const bal = computeWalletBalances(wallet);
    return res.status(result.alreadyExists ? 200 : 201).json({
      topup: {
        ...result.topup.toObject(),
        amountINR: paiseToInr(result.amountPaise),
        bonusINR: paiseToInr(result.bonusPaise),
      },
      wallet: {
        status: wallet.status,
        paidINR: paiseToInr(bal.paid),
        giftINR: paiseToInr(bal.gift),
        bonusINR: paiseToInr(bal.bonus),
        heldINR: paiseToInr(bal.held),
        availableINR: paiseToInr(bal.available),
        totalINR: paiseToInr(bal.total),
      },
    });
  } catch (err) {
    return handleErr(res, err);
  }
};

export const requestBillingWalletOtp = async (req: AuthRequest, res: Response) => {
  try {
    const parsed = walletOtpRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid OTP request' });
    }
    const r = await requestPosWalletSpendOtp({
      restaurantId: req.user!.restaurantId as string,
      customerPhone: parsed.data.customerPhone,
      amountINR: parsed.data.amountINR,
    });
    return res.json(r);
  } catch (err) {
    return handleErr(res, err);
  }
};

export const verifyBillingWalletOtp = async (req: AuthRequest, res: Response) => {
  try {
    const parsed = walletOtpVerifySchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid OTP verification payload' });
    }
    const r = await verifyPosWalletSpendOtp({
      restaurantId: req.user!.restaurantId as string,
      customerPhone: parsed.data.customerPhone,
      amountINR: parsed.data.amountINR,
      otp: parsed.data.otp,
    });
    return res.json(r);
  } catch (err) {
    return handleErr(res, err);
  }
};

// ─── Admin: Customers, Freeze, Adjust, Refunds, Approvals ────────────────────

export const listAdminWalletCustomers = async (req: AuthRequest, res: Response) => {
  try {
    const scope = await resolveScopedBranchFilter(req);
    const refs = await resolveBranchActivityRefs(scope);
    const restaurantId = scope.restaurantId;
    const search = String(req.query.q || '').trim();
    const statusFilter = String(req.query.status || '').trim();

    let customerIdsFilter: mongoose.Types.ObjectId[] | null = null;
    if (search) {
      const safe = escapeRegex(search);
      const exactPhoneCust = /^(?:\+?[1-9]\d{6,14}|[6-9]\d{9})$/.test(search)
        ? await Customer.findByPhone(restaurantId, search)
        : null;
      const byQuery = await Customer.find({
        restaurantId,
        ...(refs ? { _id: { $in: refs.customerIds } } : {}),
        $or: [
          { name: { $regex: safe, $options: 'i' } },
          { phoneLast4: search.slice(-4) },
        ],
      })
        .select('_id')
        .limit(100)
        .lean();
      customerIdsFilter = byQuery.map((c: any) => c._id);
      if (
        exactPhoneCust &&
        (!refs || refs.customerIds.some((id) => id.toString() === exactPhoneCust._id.toString())) &&
        !customerIdsFilter.some((id) => id.toString() === exactPhoneCust._id.toString())
      ) {
        customerIdsFilter.push(exactPhoneCust._id);
      }
      if (customerIdsFilter.length === 0) {
        return res.json({ wallets: [] });
      }
    } else if (refs) {
      customerIdsFilter = refs.customerIds;
      if (customerIdsFilter.length === 0) {
        return res.json({ wallets: [] });
      }
    }

    const walletQuery: Record<string, any> = { restaurantId };
    if (customerIdsFilter) walletQuery.customerId = { $in: customerIdsFilter };
    if (statusFilter === 'ACTIVE' || statusFilter === 'FROZEN') walletQuery.status = statusFilter;

    const wallets = await Wallet.find(walletQuery).sort({ updatedAt: -1 }).limit(100).lean();
    const custIds = wallets.map((w: any) => w.customerId);
    const customers = await Customer.find({ _id: { $in: custIds }, restaurantId });
    const custMap = new Map(customers.map((c) => [c._id.toString(), c]));

    const rows = wallets.map((w: any) => {
      const c = custMap.get(w.customerId.toString());
      const bal = computeWalletBalances(w);
      const scale = getMinorScale(w);
      return {
        walletId: w._id,
        customerId: w.customerId,
        customerName: c?.name || 'Customer',
        customerPhone: c?.phone || '',
        tier: c?.tier || 'BRONZE',
        status: w.status,
        frozenReason: w.frozenReason || null,
        minorScale: scale,
        paidINR: fromMinorUnits(bal.paid, scale),
        giftINR: fromMinorUnits(bal.gift, scale),
        bonusINR: fromMinorUnits(bal.bonus, scale),
        heldINR: fromMinorUnits(bal.held, scale),
        totalINR: fromMinorUnits(bal.total, scale),
        availableINR: fromMinorUnits(bal.available, scale),
        updatedAt: w.updatedAt,
      };
    });
    return res.json({ wallets: rows });
  } catch (err) {
    return handleErr(res, err);
  }
};

export const getAdminCustomerWalletDetail = async (req: AuthRequest, res: Response) => {
  try {
    const { customerId } = req.params;
    const restaurantId = req.user!.restaurantId as string;
    if (!mongoose.Types.ObjectId.isValid(customerId)) {
      return res.status(400).json({ error: 'Invalid customerId' });
    }
    const customer = await Customer.findOne({ _id: customerId, restaurantId });
    if (!customer) return res.status(404).json({ error: 'Customer not found' });

    const wallet = await getOrCreateWallet(restaurantId, customer._id);
    const bal = computeWalletBalances(wallet);

    const [bonusLots, transactions, refundRequests, adjustmentRequests] = await Promise.all([
      WalletBonusLot.find({ restaurantId, customerId, status: 'ACTIVE', remainingPaise: { $gt: 0 } })
        .sort({ expiresAt: 1 })
        .lean(),
      WalletTransaction.find({ restaurantId, customerId }).sort({ at: -1 }).limit(50).lean(),
      WalletRefundRequest.find({ restaurantId, customerId }).sort({ createdAt: -1 }).limit(20).lean(),
      WalletAdjustmentRequest.find({ restaurantId, customerId }).sort({ createdAt: -1 }).limit(20).lean(),
    ]);

    const walletScale = getMinorScale(wallet);
    return res.json({
      customer: {
        _id: customer._id,
        name: customer.name,
        phone: customer.phone,
        tier: customer.tier,
      },
      wallet: {
        _id: wallet._id,
        status: wallet.status,
        frozenReason: wallet.frozenReason || null,
        minorScale: walletScale,
        paidINR: fromMinorUnits(bal.paid, walletScale),
        giftINR: fromMinorUnits(bal.gift, walletScale),
        bonusINR: fromMinorUnits(bal.bonus, walletScale),
        heldINR: fromMinorUnits(bal.held, walletScale),
        totalINR: fromMinorUnits(bal.total, walletScale),
        availableINR: fromMinorUnits(bal.available, walletScale),
      },
      bonusLots: bonusLots.map((l: any) => ({
        ...l,
        remainingINR: fromMinorUnits(l.remainingPaise, walletScale),
        originalINR: fromMinorUnits(l.amountPaiseOriginal, walletScale),
      })),
      transactions: transactions.map((t: any) => {
        const txScale = getMinorScale(t);
        return {
          ...t,
          deltasINR: {
            paid: fromMinorUnits(t.deltas?.paid || 0, txScale),
            gift: fromMinorUnits(t.deltas?.gift || 0, txScale),
            bonus: fromMinorUnits(t.deltas?.bonus || 0, txScale),
          },
          totalAfterINR: fromMinorUnits(t.balancesAfter?.total || 0, txScale),
        };
      }),
      refundRequests: refundRequests.map((r: any) => ({ ...r, amountINR: fromMinorUnits(r.amountPaise, walletScale) })),
      adjustmentRequests: adjustmentRequests.map((a: any) => ({ ...a, amountINR: fromMinorUnits(a.amountPaise, walletScale) })),
    });
  } catch (err) {
    return handleErr(res, err);
  }
};

export const adminFreezeWallet = async (req: AuthRequest, res: Response) => {
  try {
    const parsed = walletFreezeSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Reason required' });
    const wallet = await freezeWallet({
      restaurantId: req.user!.restaurantId as string,
      customerId: req.params.customerId,
      reason: parsed.data.reason,
      actorUserId: req.user!.userId as string,
    });
    return res.json({ wallet });
  } catch (err) {
    return handleErr(res, err);
  }
};

export const adminUnfreezeWallet = async (req: AuthRequest, res: Response) => {
  try {
    const wallet = await unfreezeWallet({
      restaurantId: req.user!.restaurantId as string,
      customerId: req.params.customerId,
    });
    return res.json({ wallet });
  } catch (err) {
    return handleErr(res, err);
  }
};

export const adminAdjustWallet = async (req: AuthRequest, res: Response) => {
  try {
    const parsed = walletAdjustSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid adjustment payload' });
    }
    const { customerId } = req.params;
    if (!mongoose.Types.ObjectId.isValid(customerId)) {
      return res.status(400).json({ error: 'Invalid customerId' });
    }
    const resAdj = await adjustWallet({
      restaurantId: req.user!.restaurantId as string,
      customerId,
      bucket: parsed.data.bucket,
      amountINR: parsed.data.amountINR,
      bonusExpiryDays: parsed.data.bonusExpiryDays,
      reason: parsed.data.reason,
      actorUserId: req.user!.userId as string,
      idempotencyKey: parsed.data.idempotencyKey,
    });
    return res.status(resAdj.requiresApproval ? 202 : 200).json(resAdj);
  } catch (err) {
    return handleErr(res, err);
  }
};

export const adminRequestRefund = async (req: AuthRequest, res: Response) => {
  try {
    const parsed = walletRefundRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid refund payload' });
    }
    const { customerId } = req.params;
    if (!mongoose.Types.ObjectId.isValid(customerId)) {
      return res.status(400).json({ error: 'Invalid customerId' });
    }
    const out = await requestRefund({
      restaurantId: req.user!.restaurantId as string,
      customerId,
      amountINR: parsed.data.amountINR,
      payoutMode: parsed.data.payoutMode,
      reason: parsed.data.reason,
      actorUserId: req.user!.userId as string,
      idempotencyKey: parsed.data.idempotencyKey,
    });
    return res.status(out.requiresApproval ? 202 : 201).json({
      ...out,
      request: { ...out.request.toObject(), amountINR: paiseToInr(out.request.amountPaise) },
    });
  } catch (err) {
    return handleErr(res, err);
  }
};

export const listAdminApprovals = async (req: AuthRequest, res: Response) => {
  try {
    const scope = await resolveScopedBranchFilter(req);
    const refs = await resolveBranchActivityRefs(scope);
    const restaurantId = scope.restaurantId;
    const status = String(req.query.status || 'PENDING_APPROVAL');
    const q: Record<string, any> = { restaurantId };
    if (status !== 'ALL') q.status = status;
    if (refs) q.customerId = { $in: refs.customerIds };

    const [refunds, adjustments] = await Promise.all([
      WalletRefundRequest.find(q).sort({ createdAt: -1 }).limit(100).lean(),
      WalletAdjustmentRequest.find(q).sort({ createdAt: -1 }).limit(100).lean(),
    ]);

    const custIds = Array.from(
      new Set([...refunds, ...adjustments].map((r: any) => r.customerId.toString()))
    );
    const userIds = Array.from(
      new Set([...refunds, ...adjustments].flatMap((r: any) => [r.requestedBy, r.approvedBy].filter(Boolean).map(String)))
    );
    const [customers, users] = await Promise.all([
      Customer.find({ _id: { $in: custIds }, restaurantId }),
      User.find({ _id: { $in: userIds } }).select('name email role').lean(),
    ]);
    const cMap = new Map(customers.map((c) => [c._id.toString(), c]));
    const uMap = new Map(users.map((u: any) => [u._id.toString(), u]));

    return res.json({
      refundRequests: refunds.map((r: any) => ({
        ...r,
        kind: 'REFUND',
        amountINR: paiseToInr(r.amountPaise),
        customerName: cMap.get(r.customerId.toString())?.name || 'Customer',
        customerPhone: cMap.get(r.customerId.toString())?.phone || '',
        requestedByName: uMap.get(r.requestedBy?.toString())?.name || 'Staff',
        approvedByName: r.approvedBy ? uMap.get(r.approvedBy.toString())?.name || 'Approver' : null,
      })),
      adjustmentRequests: adjustments.map((a: any) => ({
        ...a,
        kind: 'ADJUSTMENT',
        amountINR: paiseToInr(a.amountPaise),
        customerName: cMap.get(a.customerId.toString())?.name || 'Customer',
        customerPhone: cMap.get(a.customerId.toString())?.phone || '',
        requestedByName: uMap.get(a.requestedBy?.toString())?.name || 'Staff',
        approvedByName: a.approvedBy ? uMap.get(a.approvedBy.toString())?.name || 'Approver' : null,
      })),
    });
  } catch (err) {
    return handleErr(res, err);
  }
};

export const approveWalletPendingRequest = async (req: AuthRequest, res: Response) => {
  try {
    const { kind, id } = req.params;
    const restaurantId = req.user!.restaurantId as string;
    const approverUserId = req.user!.userId as string;
    const rawExpectedPaise =
      req.body?.expectedAmountPaise !== undefined
        ? Number(req.body.expectedAmountPaise)
        : req.body?.amountPaise !== undefined
          ? Number(req.body.amountPaise)
          : req.body?.amountINR !== undefined
            ? Math.round(Number(req.body.amountINR) * 100)
            : undefined;
    const expectedBucket = req.body?.bucket !== undefined ? String(req.body.bucket) : undefined;
    if (kind === 'REFUND') {
      const updated = await approveRefundRequest({
        restaurantId,
        requestId: id,
        approverUserId,
        expectedAmountPaise: rawExpectedPaise,
      });
      return res.json({ request: updated });
    }
    if (kind === 'ADJUSTMENT') {
      const updated = await approveAdjustmentRequest({
        restaurantId,
        requestId: id,
        approverUserId,
        expectedAmountPaise: rawExpectedPaise,
        expectedBucket,
      });
      return res.json({ request: updated });
    }
    return res.status(400).json({ error: 'Invalid approval kind; expected REFUND or ADJUSTMENT' });
  } catch (err) {
    return handleErr(res, err);
  }
};

export const rejectWalletPendingRequest = async (req: AuthRequest, res: Response) => {
  try {
    const parsed = walletApprovalRejectSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Reason required' });
    const { kind, id } = req.params;
    const restaurantId = req.user!.restaurantId as string;
    const actorUserId = req.user!.userId as string;
    if (kind === 'REFUND') {
      const updated = await rejectRefundRequest({
        restaurantId,
        requestId: id,
        actorUserId,
        reason: parsed.data.reason,
      });
      return res.json({ request: updated });
    }
    if (kind === 'ADJUSTMENT') {
      const updated = await rejectAdjustmentRequest({
        restaurantId,
        requestId: id,
        actorUserId,
        reason: parsed.data.reason,
      });
      return res.json({ request: updated });
    }
    return res.status(400).json({ error: 'Invalid approval kind' });
  } catch (err) {
    return handleErr(res, err);
  }
};

export const markWalletRefundPaid = async (req: AuthRequest, res: Response) => {
  try {
    const parsed = walletMarkPaidSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message || 'payoutRef required' });
    const updated = await markRefundPaid({
      restaurantId: req.user!.restaurantId as string,
      requestId: req.params.id,
      actorUserId: req.user!.userId as string,
      payoutRef: parsed.data.payoutRef,
    });
    return res.json({ request: updated });
  } catch (err) {
    return handleErr(res, err);
  }
};

// ─── Admin: Overview, Ledger + CSV, Daily Counter Report ─────────────────────

export const getWalletOverview = async (req: AuthRequest, res: Response) => {
  try {
    const scope = await resolveScopedBranchFilter(req);
    const refs = await resolveBranchActivityRefs(scope);
    const restaurantId = scope.restaurantId;
    const restId = scope.rid;
    const rangeStr = String(req.query.range || '30d');
    const match = /^(\d+)d$/i.exec(rangeStr);
    const rangeDays = match ? Math.min(365, Math.max(1, Number(match[1]))) : 30;
    const since = new Date(Date.now() - rangeDays * 86400_000);
    const expiringHorizon = new Date(Date.now() + 7 * 86400_000);

    const topupMatch: Record<string, any> = { restaurantId: restId, status: 'SUCCEEDED', createdAt: { $gte: since } };
    const txMatch: Record<string, any> = { restaurantId: restId, at: { $gte: since } };
    const walletMatch: Record<string, any> = { restaurantId: restId };
    const gcMatch: Record<string, any> = { restaurantId: restId, status: { $in: ['ACTIVE', 'REDEEMED', 'EXPIRED'] } };
    const gcExpMatch: Record<string, any> = {
      restaurantId: restId,
      status: 'ACTIVE',
      expiresAt: { $gt: new Date(), $lte: expiringHorizon },
    };
    const refundMatch: Record<string, any> = {
      restaurantId: restId,
      status: { $in: ['APPROVED', 'PAID'] },
      createdAt: { $gte: since },
    };
    const incMatch: Record<string, any> = {
      restaurantId: restId,
      status: 'OPEN',
      kind: { $regex: /^WALLET_/ },
    };

    if (refs) {
      const [branchTopupIds, branchGcIds] = await Promise.all([
        WalletTopup.distinct('_id', { restaurantId: restId, branchId: refs.branchMatch }),
        GiftCard.distinct('_id', { restaurantId: restId, branchId: refs.branchMatch }),
      ]);
      topupMatch.branchId = refs.branchMatch;
      gcMatch.branchId = refs.branchMatch;
      gcExpMatch.branchId = refs.branchMatch;
      walletMatch.customerId = { $in: refs.customerIds };
      refundMatch.customerId = { $in: refs.customerIds };
      txMatch.$or = [
        { orderId: { $in: refs.orderIds } },
        { topupId: { $in: branchTopupIds } },
        { giftCardId: { $in: branchGcIds } },
        { orderId: null, topupId: null, giftCardId: null, customerId: { $in: refs.customerIds } },
      ];
      incMatch.$or = [
        { orderId: { $in: refs.orderIds } },
        { topupId: { $in: branchTopupIds } },
        { giftCardId: { $in: branchGcIds } },
        { customerId: { $in: refs.customerIds } },
      ];
    }

    const [
      topupByMethodAgg,
      txAgg,
      liabilityAgg,
      gcStatsAgg,
      gcExpiringCount,
      refundAgg,
      openIncidentsCount,
    ] = await Promise.all([
      WalletTopup.aggregate([
        { $match: topupMatch },
        { $group: { _id: '$method', totalPaise: { $sum: '$amountPaise' }, count: { $sum: 1 } } },
      ]),
      WalletTransaction.aggregate([
        { $match: txMatch },
        {
          $group: {
            _id: '$type',
            paid: { $sum: '$deltas.paid' },
            gift: { $sum: '$deltas.gift' },
            bonus: { $sum: '$deltas.bonus' },
          },
        },
      ]),
      Wallet.aggregate([
        { $match: walletMatch },
        {
          $group: {
            _id: null,
            paid: { $sum: '$paidPaise' },
            gift: { $sum: '$giftPaise' },
            bonus: { $sum: '$bonusPaise' },
            held: { $sum: '$heldPaise' },
            count: { $sum: 1 },
          },
        },
      ]),
      GiftCard.aggregate([
        { $match: gcMatch },
        { $group: { _id: '$status', totalPaise: { $sum: '$faceValuePaise' }, count: { $sum: 1 } } },
      ]),
      GiftCard.countDocuments(gcExpMatch),
      WalletRefundRequest.aggregate([
        { $match: refundMatch },
        { $group: { _id: '$status', totalPaise: { $sum: '$amountPaise' }, count: { $sum: 1 } } },
      ]),
      LoyaltyIncident.countDocuments(incMatch),
    ]);

    const txByType = new Map<string, any>(txAgg.map((t: any) => [t._id, t]));
    const spendRow = txByType.get('SPEND');
    const bonusRow = txByType.get('BONUS');
    const expiryRow = txByType.get('BONUS_EXPIRY');

    const spendTotalPaise = spendRow
      ? Math.abs(spendRow.paid) + Math.abs(spendRow.gift) + Math.abs(spendRow.bonus)
      : 0;

    const topupsByMethod: Record<string, { amountINR: number; count: number }> = {
      RAZORPAY: { amountINR: 0, count: 0 },
      CASH: { amountINR: 0, count: 0 },
      UPI_COUNTER: { amountINR: 0, count: 0 },
      CARD_COUNTER: { amountINR: 0, count: 0 },
    };
    let topupsTotalPaise = 0;
    for (const row of topupByMethodAgg) {
      topupsByMethod[row._id] = { amountINR: paiseToInr(row.totalPaise), count: row.count };
      topupsTotalPaise += row.totalPaise;
    }

    const liab = liabilityAgg[0] || { paid: 0, gift: 0, bonus: 0, held: 0, count: 0 };
    const gcMap = new Map<string, any>(gcStatsAgg.map((g: any) => [g._id, g]));

    return res.json({
      rangeDays,
      topupsTotalINR: paiseToInr(topupsTotalPaise),
      topupsByMethod,
      bonusGrantedINR: paiseToInr(bonusRow?.bonus || 0),
      spendTotalINR: paiseToInr(spendTotalPaise),
      bonusExpiredINR: paiseToInr(Math.abs(expiryRow?.bonus || 0)),
      liability: {
        paidINR: paiseToInr(liab.paid),
        giftINR: paiseToInr(liab.gift),
        bonusINR: paiseToInr(liab.bonus),
        heldINR: paiseToInr(liab.held),
        totalINR: paiseToInr(liab.paid + liab.gift + liab.bonus),
        walletCount: liab.count,
      },
      giftCards: {
        activeOutstandingINR: paiseToInr(gcMap.get('ACTIVE')?.totalPaise || 0),
        activeCount: gcMap.get('ACTIVE')?.count || 0,
        redeemedINR: paiseToInr(gcMap.get('REDEEMED')?.totalPaise || 0),
        redeemedCount: gcMap.get('REDEEMED')?.count || 0,
        expiredBreakageINR: paiseToInr(gcMap.get('EXPIRED')?.totalPaise || 0),
        expiringSoonCount: gcExpiringCount,
      },
      refundsINR: paiseToInr(refundAgg.reduce((s: number, r: any) => s + (r.totalPaise || 0), 0)),
      openWalletIncidents: openIncidentsCount,
    });
  } catch (err) {
    return handleErr(res, err);
  }
};

export const getWalletLedger = async (req: AuthRequest, res: Response) => {
  try {
    const scope = await resolveScopedBranchFilter(req);
    const refs = await resolveBranchActivityRefs(scope);
    const restaurantId = scope.restaurantId;
    const { customer, type, from, to, cursor } = req.query as Record<string, string>;
    const q: Record<string, any> = { restaurantId };

    if (refs) {
      q.customerId = { $in: refs.customerIds };
    }
    if (customer && mongoose.Types.ObjectId.isValid(customer)) {
      if (refs && !refs.customerIds.some((id) => id.toString() === customer)) {
        return res.json({ items: [], nextCursor: null });
      }
      q.customerId = customer;
    } else if (customer && /^(?:\+?[1-9]\d{6,14}|[6-9]\d{9})$/.test(customer.trim())) {
      const c = await Customer.findByPhone(restaurantId, customer.trim());
      if (!c) return res.json({ items: [], nextCursor: null });
      if (refs && !refs.customerIds.some((id) => id.toString() === c._id.toString())) {
        return res.json({ items: [], nextCursor: null });
      }
      q.customerId = c._id;
    }
    if (type) q.type = type;
    if (from || to) {
      q.at = {};
      if (from) q.at.$gte = new Date(from);
      if (to) q.at.$lte = new Date(to);
    }
    if (cursor && mongoose.Types.ObjectId.isValid(cursor)) {
      q._id = { $lt: new mongoose.Types.ObjectId(cursor) };
    }

    const limit = 25;
    const docs = await WalletTransaction.find(q).sort({ at: -1, _id: -1 }).limit(limit + 1).lean();
    const hasMore = docs.length > limit;
    const slice = docs.slice(0, limit);

    const custIds = Array.from(new Set(slice.map((d: any) => d.customerId.toString())));
    const customers = await Customer.find({ _id: { $in: custIds }, restaurantId });
    const cMap = new Map(customers.map((c) => [c._id.toString(), c]));

    return res.json({
      items: slice.map((t: any) => ({
        ...t,
        customerName: cMap.get(t.customerId.toString())?.name || 'Customer',
        customerPhone: cMap.get(t.customerId.toString())?.phone || '',
        deltasINR: {
          paid: paiseToInr(t.deltas?.paid || 0),
          gift: paiseToInr(t.deltas?.gift || 0),
          bonus: paiseToInr(t.deltas?.bonus || 0),
        },
        balancesAfterINR: {
          paid: paiseToInr(t.balancesAfter?.paid || 0),
          gift: paiseToInr(t.balancesAfter?.gift || 0),
          bonus: paiseToInr(t.balancesAfter?.bonus || 0),
          total: paiseToInr(t.balancesAfter?.total || 0),
        },
      })),
      nextCursor: hasMore ? slice[slice.length - 1]._id.toString() : null,
    });
  } catch (err) {
    return handleErr(res, err);
  }
};

export const exportWalletLedgerCsv = async (req: AuthRequest, res: Response) => {
  try {
    const scope = await resolveScopedBranchFilter(req);
    const refs = await resolveBranchActivityRefs(scope);
    const restaurantId = scope.restaurantId;
    const { type, from, to } = req.query as Record<string, string>;
    const q: Record<string, any> = { restaurantId };
    if (refs) q.customerId = { $in: refs.customerIds };
    if (type) q.type = type;
    if (from || to) {
      q.at = {};
      if (from) q.at.$gte = new Date(from);
      if (to) q.at.$lte = new Date(to);
    }

    const docs = await WalletTransaction.find(q).sort({ at: -1 }).limit(5000).lean();
    const custIds = Array.from(new Set(docs.map((d: any) => d.customerId.toString())));
    const customers = await Customer.find({ _id: { $in: custIds }, restaurantId });
    const cMap = new Map(customers.map((c) => [c._id.toString(), c]));

    const esc = (v: any) => `"${sanitizeSpreadsheetCell(v).replace(/"/g, '""')}"`;
    const lines = [
      ['Date (UTC)', 'Type', 'Customer', 'PhoneLast4', 'Paid Delta (INR)', 'Gift Delta (INR)', 'Bonus Delta (INR)', 'Total After (INR)', 'Channel', 'Reason'].join(','),
      ...docs.map((t: any) => {
        const c = cMap.get(t.customerId.toString());
        return [
          esc(new Date(t.at).toISOString()),
          esc(t.type),
          esc(c?.name || 'Customer'),
          esc(c?.phoneLast4 || ''),
          paiseToInr(t.deltas?.paid || 0),
          paiseToInr(t.deltas?.gift || 0),
          paiseToInr(t.deltas?.bonus || 0),
          paiseToInr(t.balancesAfter?.total || 0),
          esc(t.channel),
          esc(t.reason || ''),
        ].join(',');
      }),
    ];

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="wallet-ledger.csv"');
    return res.send(lines.join('\n'));
  } catch (err) {
    return handleErr(res, err);
  }
};

export const getWalletDailyReport = async (req: AuthRequest, res: Response) => {
  try {
    const scope = await resolveScopedBranchFilter(req);
    const refs = await resolveBranchActivityRefs(scope);
    const restaurantId = scope.restaurantId;
    const outletCtx = await resolveOutletContext(restaurantId, req.user?.branchId?.toString() || null);
    const dateStr = (req.query.date as string) || getZonedDateISO(new Date(), outletCtx.timezone);
    const { start, end } = getZonedDayRange(dateStr, outletCtx.timezone);

    const [topups, spendTxs, refundsPaid] = await Promise.all([
      WalletTopup.find({
        restaurantId,
        status: 'SUCCEEDED',
        createdAt: { $gte: start, $lte: end },
        ...(refs ? { branchId: refs.branchMatch } : {}),
      }).lean(),
      WalletTransaction.find({
        restaurantId,
        type: 'SPEND',
        at: { $gte: start, $lte: end },
        ...(refs ? { orderId: { $in: refs.orderIds } } : {}),
      }).lean(),
      WalletRefundRequest.find({
        restaurantId,
        status: 'PAID',
        paidAt: { $gte: start, $lte: end },
        ...(refs ? { customerId: { $in: refs.customerIds } } : {}),
      }).lean(),
    ]);

    const userIds = Array.from(new Set(topups.map((t: any) => t.collectedByUserId?.toString()).filter(Boolean)));
    const users = userIds.length > 0 ? await User.find({ _id: { $in: userIds } }).select('name role').lean() : [];
    const uMap = new Map(users.map((u: any) => [u._id.toString(), u]));

    const byCashierMap = new Map<
      string,
      { userId: string; name: string; cashINR: number; upiINR: number; cardINR: number; totalINR: number; count: number }
    >();
    let cashTotalPaise = 0;
    let upiTotalPaise = 0;
    let cardTotalPaise = 0;
    let razorpayTotalPaise = 0;

    for (const t of topups) {
      if (t.method === 'CASH') cashTotalPaise += t.amountPaise;
      else if (t.method === 'UPI_COUNTER') upiTotalPaise += t.amountPaise;
      else if (t.method === 'CARD_COUNTER') cardTotalPaise += t.amountPaise;
      else if (t.method === 'RAZORPAY') razorpayTotalPaise += t.amountPaise;

      if (t.method !== 'RAZORPAY') {
        const uid = t.collectedByUserId?.toString() || 'unknown';
        const cur = byCashierMap.get(uid) || {
          userId: uid,
          name: (uid !== 'unknown' && uMap.get(uid)?.name) || 'Counter Staff',
          cashINR: 0,
          upiINR: 0,
          cardINR: 0,
          totalINR: 0,
          count: 0,
        };
        const amt = paiseToInr(t.amountPaise);
        if (t.method === 'CASH') cur.cashINR = +(cur.cashINR + amt).toFixed(2);
        if (t.method === 'UPI_COUNTER') cur.upiINR = +(cur.upiINR + amt).toFixed(2);
        if (t.method === 'CARD_COUNTER') cur.cardINR = +(cur.cardINR + amt).toFixed(2);
        cur.totalINR = +(cur.totalINR + amt).toFixed(2);
        cur.count += 1;
        byCashierMap.set(uid, cur);
      }
    }

    const totalSpendPaise = spendTxs.reduce(
      (s: number, t: any) =>
        s + Math.abs(t.deltas?.paid || 0) + Math.abs(t.deltas?.gift || 0) + Math.abs(t.deltas?.bonus || 0),
      0
    );

    return res.json({
      date: dateStr,
      counterTopupsByMethod: {
        cashINR: paiseToInr(cashTotalPaise),
        upiINR: paiseToInr(upiTotalPaise),
        cardINR: paiseToInr(cardTotalPaise),
        totalCounterINR: paiseToInr(cashTotalPaise + upiTotalPaise + cardTotalPaise),
      },
      onlineTopupsRazorpayINR: paiseToInr(razorpayTotalPaise),
      walletSpendINR: paiseToInr(totalSpendPaise),
      cashRefundsPaidINR: paiseToInr(
        refundsPaid.filter((r: any) => r.payoutMode === 'CASH').reduce((s: number, r: any) => s + r.amountPaise, 0)
      ),
      byCashier: Array.from(byCashierMap.values()),
    });
  } catch (err) {
    return handleErr(res, err);
  }
};

// ─── Admin & POS: Gift Cards ──────────────────────────────────────────────────

export const listAdminGiftCards = async (req: AuthRequest, res: Response) => {
  try {
    const scope = await resolveScopedBranchFilter(req);
    const refs = await resolveBranchActivityRefs(scope);
    const restaurantId = scope.restaurantId;
    const status = String(req.query.status || '').trim();
    const q: Record<string, any> = { restaurantId };
    if (status) q.status = status;
    if (refs) q.branchId = refs.branchMatch;

    const cards = await GiftCard.find(q)
      .select('-codeHash') // NEVER expose codeHash or plaintext codes
      .sort({ createdAt: -1 })
      .limit(200)
      .lean();

    return res.json({
      giftCards: cards.map((c: any) => ({
        _id: c._id,
        codeLast4: c.codeLast4 || '----',
        faceValueINR: paiseToInr(c.faceValuePaise),
        balanceINR: paiseToInr(c.balancePaise),
        status: c.status,
        purchaseChannel: c.purchaseChannel,
        recipientName: c.recipient?.name || '',
        recipientMaskedPhone: maskPhoneLast4(c.recipient?.phone || c.recipient?.phoneLast4 || ''),
        expiresAt: c.expiresAt,
        activatedAt: c.activatedAt,
        redeemedAt: c.redeemedAt,
        revealFailed: Boolean(c.revealFailed),
        reissuedFromId: c.reissuedFromId,
        reissuedToId: c.reissuedToId,
        voidedReason: c.voidedReason,
        createdAt: c.createdAt,
      })),
    });
  } catch (err) {
    return handleErr(res, err);
  }
};

export const issueAdminOrPosGiftCard = async (req: AuthRequest, res: Response) => {
  try {
    // DB-level idempotencyKey check on GiftCard enforces idempotency when Redis is unavailable
    if (
      !ensureIdempotencyOr503(res, 'giftcard_issue', {
        failClosed: true,
        dbIdempotencyFallback: true,
        dbIdempotencyNote: 'GiftCard enforces {restaurantId, idempotencyKey} deduplication in MongoDB',
      })
    ) {
      return;
    }
    const parsed = giftCardIssuePosSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid gift card payload' });
    }
    const d = parsed.data;
    const out = await issueGiftCardAtPosOrAdmin({
      restaurantId: req.user!.restaurantId as string,
      branchId: req.user!.branchId,
      channel: req.user!.role === 'OWNER' || req.user!.role === 'SUPER_OWNER' ? 'ADMIN' : 'POS',
      amountINR: d.amountINR,
      recipient: d.recipient,
      paymentMode: d.paymentMode,
      paymentRef: d.paymentRef,
      purchaserPhone: d.purchaserPhone,
      actorUserId: req.user!.userId as string,
      idempotencyKey: d.idempotencyKey,
    });

    return res.status(out.alreadyExists ? 200 : 201).json({
      giftCard: {
        _id: out.giftCard._id,
        codeLast4: out.giftCard.codeLast4,
        faceValueINR: paiseToInr(out.giftCard.faceValuePaise),
        status: out.giftCard.status,
        expiresAt: out.giftCard.expiresAt,
      },
      // Returned ONLY once on creation (omitted on idempotent replay)
      ...(out.code ? { code: out.code } : {}),
      alreadyExists: Boolean(out.alreadyExists),
    });
  } catch (err) {
    return handleErr(res, err);
  }
};

export const adminVoidGiftCardHandler = async (req: AuthRequest, res: Response) => {
  try {
    const parsed = giftCardVoidSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Reason required' });
    const updated = await voidGiftCard({
      restaurantId: req.user!.restaurantId as string,
      giftCardId: req.params.id,
      reason: parsed.data.reason,
      actorUserId: req.user!.userId as string,
    });
    return res.json({ giftCard: { _id: updated._id, status: updated.status, voidedReason: updated.voidedReason } });
  } catch (err) {
    return handleErr(res, err);
  }
};

export const adminReissueGiftCardHandler = async (req: AuthRequest, res: Response) => {
  try {
    if (
      !ensureIdempotencyOr503(res, 'giftcard_reissue', {
        failClosed: true,
        dbIdempotencyFallback: true,
        dbIdempotencyNote: 'GiftCard reissue enforces unique idempotencyKey reissue:<oldId> & atomic ACTIVE->VOID flip',
      })
    ) {
      return;
    }
    const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim() : undefined;
    const out = await reissueGiftCard({
      restaurantId: req.user!.restaurantId as string,
      giftCardId: req.params.id,
      reason,
      actorUserId: req.user!.userId as string,
    });
    return res.status(201).json({
      oldGiftCard: { _id: out.oldCard._id, status: out.oldCard.status, reissuedToId: out.oldCard.reissuedToId },
      giftCard: {
        _id: out.newCard._id,
        codeLast4: out.newCard.codeLast4,
        faceValueINR: paiseToInr(out.newCard.faceValuePaise),
        status: out.newCard.status,
        expiresAt: out.newCard.expiresAt,
        reissuedFromId: out.newCard.reissuedFromId,
      },
      code: out.code,
    });
  } catch (err) {
    return handleErr(res, err);
  }
};

export const adminExtendGiftCardHandler = async (req: AuthRequest, res: Response) => {
  try {
    const parsed = giftCardExtendSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Invalid expiry extension payload' });
    const updated = await extendGiftCardExpiry({
      restaurantId: req.user!.restaurantId as string,
      giftCardId: req.params.id,
      extendMonths: parsed.data.extendMonths,
      expiresAt: parsed.data.expiresAt,
    });
    return res.json({ giftCard: { _id: updated._id, status: updated.status, expiresAt: updated.expiresAt } });
  } catch (err) {
    return handleErr(res, err);
  }
};

// ─── Customer Portal (customer JWT, identity strictly from token) ────────────

export const getCustomerWalletSummary = async (req: CustomerAuthRequest, res: Response) => {
  try {
    const { customerId, restaurantId } = req.customerAuth!;
    const [settings, walletKilled, giftCardKilled] = await Promise.all([
      getOrInitWalletSettings(restaurantId),
      isKillSwitchActive('WALLET_KILL_SWITCH'),
      isKillSwitchActive('GIFTCARD_KILL_SWITCH'),
    ]);
    const wallet = await getOrCreateWallet(restaurantId, customerId);
    const bal = computeWalletBalances(wallet);

    const activeLots = await WalletBonusLot.find({
      restaurantId,
      customerId,
      status: 'ACTIVE',
      remainingPaise: { $gt: 0 },
    })
      .sort({ expiresAt: 1 })
      .lean();

    const effectiveWalletEnabled = Boolean(settings.walletEnabled) && !walletKilled;
    const scale = getMinorScale(wallet);

    return res.json({
      enabled: effectiveWalletEnabled,
      giftCardsEnabled: Boolean(settings.giftCardsEnabled) && !giftCardKilled,
      killSwitchActive: walletKilled,
      minorScale: scale,
      readOnlyNote: !effectiveWalletEnabled
        ? 'Store wallet is currently disabled or paused for new transactions; your remaining balance is shown read-only.'
        : null,
      wallet: {
        status: wallet.status,
        frozenReason: wallet.frozenReason || null,
        paidINR: fromMinorUnits(bal.paid, scale),
        giftINR: fromMinorUnits(bal.gift, scale),
        bonusINR: fromMinorUnits(bal.bonus, scale),
        heldINR: fromMinorUnits(bal.held, scale),
        totalINR: fromMinorUnits(bal.total, scale),
        availableINR: fromMinorUnits(bal.available, scale),
      },
      bonusExpirySchedule: activeLots.map((l: any) => ({
        lotId: l._id,
        remainingINR: fromMinorUnits(l.remainingPaise, scale),
        expiresAt: l.expiresAt,
      })),
      termsText: settings.walletTermsText,
      limits: {
        minTopupINR: settings.minTopupINR,
        maxTopupPerTransactionINR: settings.maxTopupPerTransactionINR,
        maxTopupPerDayINR: settings.maxTopupPerDayINR,
        maxWalletBalanceINR: settings.maxWalletBalanceINR,
        allowCustomTopupAmount: settings.allowCustomTopupAmount,
        customTopupGetsBonus: settings.customTopupGetsBonus,
        giftCardMinINR: settings.giftCardMinINR,
        giftCardMaxINR: settings.giftCardMaxINR,
        giftCardValidityMonths: settings.giftCardValidityMonths,
      },
    });
  } catch (err) {
    return handleErr(res, err);
  }
};

export const getCustomerWalletHistory = async (req: CustomerAuthRequest, res: Response) => {
  try {
    const { customerId, restaurantId } = req.customerAuth!;
    const cursor = typeof req.query.cursor === 'string' ? req.query.cursor : '';
    const q: Record<string, any> = { restaurantId, customerId };
    if (cursor && mongoose.Types.ObjectId.isValid(cursor)) {
      q._id = { $lt: new mongoose.Types.ObjectId(cursor) };
    }
    const limit = 20;
    const rows = await WalletTransaction.find(q).sort({ at: -1, _id: -1 }).limit(limit + 1).lean();
    const hasMore = rows.length > limit;
    const slice = rows.slice(0, limit);

    return res.json({
      items: slice.map((t: any) => {
        const s = getMinorScale(t);
        return {
          _id: t._id,
          type: t.type,
          at: t.at,
          channel: t.channel,
          reason: t.reason,
          deltasINR: {
            paid: fromMinorUnits(t.deltas?.paid || 0, s),
            gift: fromMinorUnits(t.deltas?.gift || 0, s),
            bonus: fromMinorUnits(t.deltas?.bonus || 0, s),
          },
          totalAfterINR: fromMinorUnits(t.balancesAfter?.total || 0, s),
        };
      }),
      nextCursor: hasMore ? slice[slice.length - 1]._id.toString() : null,
    });
  } catch (err) {
    return handleErr(res, err);
  }
};

export const getCustomerWalletPlans = async (req: CustomerAuthRequest, res: Response) => {
  try {
    const { customerId, restaurantId } = req.customerAuth!;
    const now = new Date();
    const [settings, customer, plans] = await Promise.all([
      getOrInitWalletSettings(restaurantId),
      Customer.findOne({ _id: customerId, restaurantId }).select('tier').lean(),
      WalletTopupPlan.find({ restaurantId, isActive: true }).sort({ sortOrder: 1, amountPaise: 1 }).lean(),
    ]);

    const visiblePlans = plans.filter((p: any) => {
      if (p.validFrom && now < new Date(p.validFrom)) return false;
      if (p.validTo && now > new Date(p.validTo)) return false;
      if (p.minTier && !tierMeetsRequirement(customer?.tier, p.minTier)) return false;
      return true;
    });

    const formatted = await Promise.all(
      visiblePlans.map(async (p: any) => {
        const used = p.perCustomerLimit
          ? await WalletTopup.countDocuments({
              restaurantId,
              customerId,
              planId: p._id,
              status: { $in: ['SUCCEEDED', 'PENDING'] },
            })
          : 0;
        const bonusPaise = computePlanBonusPaise({ amountPaise: p.amountPaise, plan: p });
        return {
          _id: p._id,
          name: p.name,
          amountINR: paiseToInr(p.amountPaise),
          bonusINR: paiseToInr(bonusPaise),
          bonusExpiryDays: p.bonusExpiryDays ?? settings.bonusExpiryDefaultDays ?? null,
          badgeText: p.badgeText || null,
          perCustomerLimit: p.perCustomerLimit ?? null,
          remainingUses: p.perCustomerLimit ? Math.max(0, p.perCustomerLimit - used) : null,
          summary: buildTopupPlanSummaryText(p, settings.bonusExpiryDefaultDays),
        };
      })
    );

    return res.json({ plans: formatted });
  } catch (err) {
    return handleErr(res, err);
  }
};

export const customerStartWalletTopup = async (req: CustomerAuthRequest, res: Response) => {
  try {
    // DB-level unique {restaurantId, idempotencyKey} on WalletTopup enforces idempotency when Redis is unavailable
    if (
      !ensureIdempotencyOr503(res, 'wallet_topup', {
        failClosed: true,
        dbIdempotencyFallback: true,
        dbIdempotencyNote: 'WalletTopup enforces unique {restaurantId, idempotencyKey} in MongoDB',
      })
    ) {
      return;
    }
    const parsed = customerWalletTopupBodySchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid top-up payload' });
    }
    const { customerId, restaurantId } = req.customerAuth!;
    const out = await topupStart({
      restaurantId,
      customerId,
      planId: parsed.data.planId,
      amountINR: parsed.data.amountINR,
      method: 'RAZORPAY',
      returnBaseUrl: parsed.data.returnBaseUrl,
      idempotencyKey: parsed.data.idempotencyKey,
    });
    const scale = getMinorScale(out.topup);
    return res.status(out.alreadyExists ? 200 : 201).json({
      topupId: out.topup._id,
      gateway: out.gateway || 'RAZORPAY',
      razorpayOrderId: out.razorpayOrderId,
      checkoutUrl: out.checkoutUrl,
      stripeSessionId: out.stripeSessionId,
      currency: out.currency,
      amountPaise: out.amountPaise,
      amountINR: fromMinorUnits(out.topup.amountPaise, scale),
      bonusINR: fromMinorUnits(out.bonusPaise, scale),
      alreadyExists: Boolean(out.alreadyExists),
    });
  } catch (err) {
    return handleErr(res, err);
  }
};

export const customerPurchaseGiftCard = async (req: CustomerAuthRequest, res: Response) => {
  try {
    // DB-level idempotencyKey deduplication on GiftCard enforces idempotency when Redis is unavailable
    if (
      !ensureIdempotencyOr503(res, 'giftcard_purchase', {
        failClosed: true,
        dbIdempotencyFallback: true,
        dbIdempotencyNote: 'GiftCard enforces {restaurantId, idempotencyKey} deduplication in MongoDB',
      })
    ) {
      return;
    }
    const parsed = giftCardPurchaseOnlineSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid gift card payload' });
    }
    const { customerId, restaurantId, phone } = req.customerAuth!;
    const out = await purchaseGiftCardStart({
      restaurantId,
      purchaserCustomerId: customerId,
      purchaserPhone: phone,
      amountINR: parsed.data.amountINR,
      recipient: parsed.data.recipient,
      returnBaseUrl: parsed.data.returnBaseUrl,
      idempotencyKey: parsed.data.idempotencyKey,
    });
    const scale = getMinorScale(out.giftCard);
    return res.status(out.alreadyExists ? 200 : 201).json({
      giftCardId: out.giftCard._id,
      gateway: out.gateway || 'RAZORPAY',
      razorpayOrderId: out.razorpayOrderId,
      checkoutUrl: out.checkoutUrl,
      stripeSessionId: out.stripeSessionId,
      currency: out.currency,
      amountPaise: out.amountPaise,
      amountINR: fromMinorUnits(out.giftCard.faceValuePaise, scale),
      alreadyExists: Boolean(out.alreadyExists),
    });
  } catch (err) {
    return handleErr(res, err);
  }
};

export const customerRevealGiftCard = async (req: CustomerAuthRequest, res: Response) => {
  try {
    const { customerId, restaurantId } = req.customerAuth!;
    const out = await revealGiftCardCode({
      restaurantId,
      customerId,
      giftCardId: req.params.id,
    });
    return res.json(out);
  } catch (err) {
    return handleErr(res, err);
  }
};

export const customerRedeemGiftCard = async (req: CustomerAuthRequest, res: Response) => {
  try {
    // Atomic GiftCard ACTIVE->REDEEMED flip + WalletTransaction unique idempotencyKey protect against double credit
    if (
      !ensureIdempotencyOr503(res, 'giftcard_redeem', {
        failClosed: true,
        dbIdempotencyFallback: true,
        dbIdempotencyNote: 'GiftCard atomic status transition + WalletTransaction unique key prevent double credit',
      })
    ) {
      return;
    }
    const parsed = giftCardRedeemSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid code payload' });
    }
    const { customerId, restaurantId } = req.customerAuth!;
    const out = await redeemGiftCard({
      restaurantId,
      customerId,
      code: parsed.data.code,
      ip: req.ip,
      idempotencyKey: parsed.data.idempotencyKey,
    });
    return res.json({
      creditedINR: out.creditedINR,
      wallet: {
        paidINR: paiseToInr(out.wallet.paid),
        giftINR: paiseToInr(out.wallet.gift),
        bonusINR: paiseToInr(out.wallet.bonus),
        availableINR: paiseToInr(out.wallet.available),
        totalINR: paiseToInr(out.wallet.total),
      },
      codeLast4: out.giftCard.codeLast4,
    });
  } catch (err) {
    return handleErr(res, err);
  }
};
