import mongoose from 'mongoose';
import { Response } from 'express';
import { AuthRequest } from '../middleware/auth.middleware';
import { CustomerAuthRequest } from './customerLoyalty.controller';
import { Coupon } from '../models/Coupon';
import { CouponCode } from '../models/CouponCode';
import { CouponCustomerUsage } from '../models/CouponCustomerUsage';
import { CouponRedemption } from '../models/CouponRedemption';
import { Customer, decryptPopulatedCustomerList, withEncryptedPhoneSelect } from '../models/Customer';
import { Invoice } from '../models/Invoice';
import { MenuItem } from '../models/MenuItem';
import { Order } from '../models/Order';
import { getOrInitSettings, resolveTier } from '../services/loyaltyService';
import { sanitizeSpreadsheetCell } from '../utils/security';
import {
  findEligibleAndAutoApplyCoupons,
  generateUniqueCouponCodes,
  resolveAndEvaluateCoupon,
} from '../services/couponEngine';
import { evaluateCoupon } from '../services/couponEngine/rules';
import { computeDiscountPipeline } from '../services/discountPipeline';
import { AppError } from '../utils/AppError';
import { resolveBranchActivityRefs, resolveScopedBranchFilter } from '../utils/branchScope';
import { couponBodySchema, generateCouponCodesSchema } from '../validations/schemas';

// ─── Admin CRUD & Analytics ───────────────────────────────────────────────────

export const listCoupons = async (req: AuthRequest, res: Response) => {
  try {
    const scope = await resolveScopedBranchFilter(req);
    const filter: Record<string, any> = { restaurantId: scope.restaurantId };
    if (scope.isScoped && scope.branchIds !== null) {
      filter.$or = [
        { branchIds: { $exists: false } },
        { branchIds: { $size: 0 } },
        ...(scope.branchIds.length > 0 ? [{ branchIds: { $in: scope.branchIds } }] : []),
      ];
    }
    const coupons = await Coupon.find(filter).sort({ createdAt: -1 }).lean();
    return res.json({ coupons });
  } catch (err: any) {
    if (err instanceof AppError) return res.status(err.statusCode).json({ error: err.message });
    return res.status(500).json({ error: 'Server error' });
  }
};

export const createCoupon = async (req: AuthRequest, res: Response) => {
  try {
    const parsed = couponBodySchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: parsed.error.issues[0]?.message || 'Invalid coupon payload',
        details: parsed.error.issues,
      });
    }
    const restaurantId = req.user!.restaurantId as string;
    const data = parsed.data;
    const docData: Record<string, any> = {
      ...data,
      restaurantId,
      createdBy: req.user!.userId,
      conditions: {
        ...data.conditions,
        timeFrom: data.conditions?.timeFrom || undefined,
        timeTo: data.conditions?.timeTo || undefined,
      },
    };
    if (docData.codeMode === 'UNIQUE') {
      delete docData.code;
      docData.autoApply = false;
    }

    const coupon = await Coupon.create(docData);
    return res.status(201).json({ coupon });
  } catch (err: any) {
    if (err?.code === 11000) {
      return res.status(400).json({ error: 'A coupon with this code already exists for your restaurant' });
    }
    return res.status(500).json({ error: 'Server error' });
  }
};

export const updateCoupon = async (req: AuthRequest, res: Response) => {
  try {
    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ error: 'Invalid coupon id' });
    }
    const parsed = couponBodySchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: parsed.error.issues[0]?.message || 'Invalid coupon payload',
        details: parsed.error.issues,
      });
    }
    const restaurantId = req.user!.restaurantId as string;
    const data = parsed.data;

    const existing = await Coupon.findOne({ _id: id, restaurantId });
    if (!existing) return res.status(404).json({ error: 'Coupon not found' });

    existing.branchIds = (data.branchIds || []) as any;
    existing.name = data.name;
    existing.description = data.description;
    existing.internalNote = data.internalNote;
    existing.isActive = data.isActive;
    existing.codeMode = data.codeMode;
    existing.code = data.codeMode === 'SHARED' ? data.code : undefined;
    existing.type = data.type;
    existing.value = data.value;
    existing.maxDiscountINR = data.maxDiscountINR ?? null;
    if (data.bogo) existing.bogo = data.bogo as any;
    existing.applicability = data.applicability as any;
    existing.conditions = {
      ...data.conditions,
      timeFrom: data.conditions?.timeFrom || undefined,
      timeTo: data.conditions?.timeTo || undefined,
    } as any;
    if (data.validFrom) existing.validFrom = data.validFrom;
    existing.validTo = data.validTo ?? null;
    existing.totalUsageLimit = data.totalUsageLimit ?? null;
    existing.perCustomerLimit = data.perCustomerLimit ?? null;
    existing.audience = data.audience as any;
    existing.requiresCustomer = data.requiresCustomer;
    existing.stacking = data.stacking as any;
    existing.autoApply = data.codeMode === 'SHARED' ? data.autoApply : false;
    existing.visibility = data.visibility;

    await existing.save();
    return res.json({ coupon: existing });
  } catch (err: any) {
    if (err?.code === 11000) {
      return res.status(400).json({ error: 'A coupon with this code already exists for your restaurant' });
    }
    return res.status(500).json({ error: 'Server error' });
  }
};

export const toggleCouponActive = async (req: AuthRequest, res: Response) => {
  try {
    const { id } = req.params;
    const restaurantId = req.user!.restaurantId as string;
    const coupon = await Coupon.findOne({ _id: id, restaurantId });
    if (!coupon) return res.status(404).json({ error: 'Coupon not found' });
    coupon.isActive = typeof req.body?.isActive === 'boolean' ? req.body.isActive : !coupon.isActive;
    await coupon.save();
    return res.json({ coupon });
  } catch {
    return res.status(500).json({ error: 'Server error' });
  }
};

export const deleteCoupon = async (req: AuthRequest, res: Response) => {
  try {
    const { id } = req.params;
    const restaurantId = req.user!.restaurantId as string;
    const deleted = await Coupon.findOneAndDelete({ _id: id, restaurantId });
    if (!deleted) return res.status(404).json({ error: 'Coupon not found' });
    return res.json({ success: true });
  } catch {
    return res.status(500).json({ error: 'Server error' });
  }
};

export const generateCouponCodesHandler = async (req: AuthRequest, res: Response) => {
  try {
    const { id } = req.params;
    const parsed = generateCouponCodesSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: parsed.error.issues[0]?.message || 'Invalid code generation payload',
      });
    }
    const restaurantId = req.user!.restaurantId as string;
    const codes = await generateUniqueCouponCodes({
      restaurantId,
      couponId: id,
      count: parsed.data.count,
      assignedCustomerIds: parsed.data.assignedCustomerIds,
    });
    return res.status(201).json({ count: codes.length, codes });
  } catch (err: any) {
    if (err?.statusCode) return res.status(err.statusCode).json({ error: err.message });
    return res.status(500).json({ error: 'Server error' });
  }
};

export const listCouponCodesHandler = async (req: AuthRequest, res: Response) => {
  try {
    const { id } = req.params;
    const restaurantId = req.user!.restaurantId as string;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ error: 'Invalid coupon id' });
    }

    const format = String(req.query.format || '').toLowerCase();
    const statusParam = typeof req.query.status === 'string' ? req.query.status.toUpperCase() : '';

    if (format === 'csv') {
      const codes = await CouponCode.find({
        restaurantId,
        couponId: id,
        status: 'AVAILABLE',
      })
        .sort({ _id: -1 })
        .select('code assignedCustomerId createdAt')
        .lean();

      const header = 'code,assignedCustomerId,createdAt\n';
      const rows = codes
        .map((c) => `${sanitizeSpreadsheetCell(c.code)},${sanitizeSpreadsheetCell(c.assignedCustomerId || '')},${new Date(c.createdAt).toISOString()}`)
        .join('\n');
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="coupon-${id}-codes.csv"`);
      return res.send(header + rows);
    }

    const filter: Record<string, any> = { restaurantId, couponId: id };
    if (['AVAILABLE', 'RESERVED', 'USED', 'VOID'].includes(statusParam)) {
      filter.status = statusParam;
    }
    const cursor = typeof req.query.cursor === 'string' ? req.query.cursor.trim() : '';
    if (cursor) {
      if (!mongoose.Types.ObjectId.isValid(cursor)) {
        return res.status(400).json({ error: 'Invalid cursor' });
      }
      filter._id = { $lt: new mongoose.Types.ObjectId(cursor) };
    }

    const limit = 50;
    const docs = await CouponCode.find(filter).sort({ _id: -1 }).limit(limit + 1).lean();
    const hasMore = docs.length > limit;
    const items = hasMore ? docs.slice(0, limit) : docs;
    const nextCursor = hasMore ? items[items.length - 1]._id.toString() : null;

    return res.json({ items, nextCursor, hasMore });
  } catch {
    return res.status(500).json({ error: 'Server error' });
  }
};

export const listCouponRedemptionsHandler = async (req: AuthRequest, res: Response) => {
  try {
    const { id } = req.params;
    const restaurantId = req.user!.restaurantId as string;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ error: 'Invalid coupon id' });
    }
    const filter: Record<string, any> = { restaurantId, couponId: id };
    const cursor = typeof req.query.cursor === 'string' ? req.query.cursor.trim() : '';
    if (cursor) {
      if (!mongoose.Types.ObjectId.isValid(cursor)) {
        return res.status(400).json({ error: 'Invalid cursor' });
      }
      filter._id = { $lt: new mongoose.Types.ObjectId(cursor) };
    }
    const limit = 50;
    const docs = decryptPopulatedCustomerList(
      await CouponRedemption.find(filter)
        .sort({ _id: -1 })
        .limit(limit + 1)
        .populate('customerId', withEncryptedPhoneSelect('name phone'))
        .lean()
    );
    const hasMore = docs.length > limit;
    const items = hasMore ? docs.slice(0, limit) : docs;
    const nextCursor = hasMore ? items[items.length - 1]._id.toString() : null;
    return res.json({ items, nextCursor, hasMore });
  } catch {
    return res.status(500).json({ error: 'Server error' });
  }
};

export const simulateCouponHandler = async (req: AuthRequest, res: Response) => {
  try {
    const restaurantId = req.user!.restaurantId as string;
    const {
      couponId,
      code,
      couponDraft,
      channel = 'POS',
      orderType = 'DINE_IN',
      branchId,
      customerPhone,
      lines = [],
      subtotalINR,
      at,
    } = req.body || {};

    const evalAt = at ? new Date(at) : new Date();
    const sub =
      typeof subtotalINR === 'number'
        ? subtotalINR
        : +lines.reduce((s: number, l: any) => s + Number(l.lineTotalINR || 0), 0).toFixed(2);

    let couponObj: any = couponDraft || null;
    if (!couponObj && couponId && mongoose.Types.ObjectId.isValid(couponId)) {
      couponObj = await Coupon.findOne({ _id: couponId, restaurantId }).lean();
    } else if (!couponObj && code) {
      const resolved = await resolveAndEvaluateCoupon({
        restaurantId,
        code,
        orderContext: { branchId, channel, orderType, subtotalINR: sub, lines },
        customerPhone,
        now: evalAt,
        logFailures: false,
      });
      return res.json({
        coupon: resolved.coupon,
        evaluation: resolved.evaluation,
      });
    }

    let cust: any = null;
    if (customerPhone) {
      cust = await Customer.findByPhone(restaurantId, customerPhone);
    }
    let custUsage = 0;
    if (cust && couponObj?._id) {
      const u = await CouponCustomerUsage.findOne({
        couponId: couponObj._id,
        customerId: cust._id,
      }).lean();
      custUsage = u?.count || 0;
    }

    const evaluation = evaluateCoupon(
      couponObj,
      { branchId, channel, orderType, subtotalINR: sub, lines },
      cust
        ? {
            customerId: cust._id.toString(),
            tier: cust.tier,
            segment: cust.segment,
            paidVisitsCount: cust.totalVisits || 0,
            customerUsageCount: custUsage,
          }
        : null,
      evalAt
    );

    return res.json({ coupon: couponObj, evaluation });
  } catch {
    return res.status(500).json({ error: 'Server error' });
  }
};

export const getCouponOverview = async (req: AuthRequest, res: Response) => {
  try {
    const scope = await resolveScopedBranchFilter(req);
    const refs = await resolveBranchActivityRefs(scope);
    const restaurantId = scope.restaurantId;
    const restObjectId = scope.rid;
    const rangeStr = String(req.query.range || '30d');
    const m = /^(\d+)d$/i.exec(rangeStr);
    const rangeDays = m ? Math.min(365, Math.max(1, Number(m[1]))) : 30;
    const since = new Date(Date.now() - rangeDays * 24 * 60 * 60 * 1000);

    const redemptionMatch: Record<string, any> = {
      restaurantId: restObjectId,
      status: 'APPLIED',
      createdAt: { $gte: since },
    };
    const invoiceMatch: Record<string, any> = {
      restaurantId: restObjectId,
      createdAt: { $gte: since },
    };
    const couponFilter: Record<string, any> = { restaurantId };

    if (refs) {
      redemptionMatch.$or = [
        { orderId: { $in: refs.orderIds } },
        { invoiceId: { $in: refs.invoiceIds } },
      ];
      invoiceMatch.branchId = refs.branchMatch;
      couponFilter.$or = [
        { branchIds: { $exists: false } },
        { branchIds: { $size: 0 } },
        ...(scope.branchIds && scope.branchIds.length > 0 ? [{ branchIds: { $in: scope.branchIds } }] : []),
      ];
    }

    const [redemptionAgg, topCouponsRaw, invoiceAgg, allCoupons] = await Promise.all([
      CouponRedemption.aggregate([
        { $match: redemptionMatch },
        {
          $group: {
            _id: null,
            redemptionsCount: { $sum: 1 },
            totalDiscountINR: { $sum: '$discountINR' },
          },
        },
      ]),
      CouponRedemption.aggregate([
        { $match: redemptionMatch },
        {
          $group: {
            _id: '$couponId',
            redemptions: { $sum: 1 },
            totalDiscountINR: { $sum: '$discountINR' },
          },
        },
        { $sort: { redemptions: -1 } },
        { $limit: 10 },
      ]),
      Invoice.aggregate([
        { $match: invoiceMatch },
        {
          $group: {
            _id: { $cond: [{ $ifNull: ['$couponSnapshot.couponId', false] }, 'WITH', 'WITHOUT'] },
            count: { $sum: 1 },
            revenue: { $sum: '$grandTotalINR' },
            avgBill: { $avg: '$grandTotalINR' },
          },
        },
      ]),
      Coupon.find(couponFilter).select('name code usageCount totalUsageLimit isActive').lean(),
    ]);

    const couponNameMap = new Map(allCoupons.map((c: any) => [c._id.toString(), c]));
    const withInv = invoiceAgg.find((r) => r._id === 'WITH');
    const withoutInv = invoiceAgg.find((r) => r._id === 'WITHOUT');

    const nearLimitCoupons = allCoupons
      .filter((c: any) => c.totalUsageLimit && c.usageCount / c.totalUsageLimit >= 0.8)
      .map((c: any) => ({
        couponId: c._id.toString(),
        name: c.name,
        code: c.code || null,
        usageCount: c.usageCount,
        totalUsageLimit: c.totalUsageLimit,
      }));

    return res.json({
      rangeDays,
      redemptionsCount: redemptionAgg[0]?.redemptionsCount || 0,
      totalDiscountINR: +(redemptionAgg[0]?.totalDiscountINR || 0).toFixed(2),
      couponRevenueINR: +(withInv?.revenue || 0).toFixed(2),
      avgBillWithCouponINR: +(withInv?.avgBill || 0).toFixed(2),
      avgBillWithoutCouponINR: +(withoutInv?.avgBill || 0).toFixed(2),
      topCoupons: topCouponsRaw.map((t) => {
        const c: any = couponNameMap.get(String(t._id));
        return {
          couponId: String(t._id),
          name: c?.name || 'Deleted Coupon',
          code: c?.code || null,
          redemptions: t.redemptions,
          totalDiscountINR: +Number(t.totalDiscountINR || 0).toFixed(2),
        };
      }),
      nearLimitCoupons,
    });
  } catch (err: any) {
    if (err instanceof AppError) return res.status(err.statusCode).json({ error: err.message });
    return res.status(500).json({ error: 'Server error' });
  }
};

// ─── POS Endpoints (/api/billing) ─────────────────────────────────────────────

export const validatePosCoupon = async (req: AuthRequest, res: Response) => {
  try {
    const restaurantId = req.user!.restaurantId as string;
    const {
      orderId,
      lines: draftLines = [],
      subtotalINR: draftSubtotal,
      code,
      customerPhone,
      orderType = 'DINE_IN',
      applyTierDiscount = false,
      manualDiscountINR = 0,
      redeemPoints = 0,
    } = req.body || {};

    let branchId = req.user!.branchId;
    let channel: 'POS' | 'ONLINE' | 'QR' = 'POS';
    let lines: any[] = draftLines;
    let subtotalINR = Number(draftSubtotal || 0);
    let resolvedOrderType: 'DINE_IN' | 'TAKEAWAY' | 'DELIVERY' = orderType;

    if (orderId && mongoose.Types.ObjectId.isValid(orderId)) {
      const order = await Order.findOne({ _id: orderId, restaurantId }).lean();
      if (!order) return res.status(404).json({ error: 'Order not found' });
      branchId = order.branchId?.toString() || branchId;
      channel = order.isOnlineOrder ? 'ONLINE' : 'POS';
      resolvedOrderType = order.tableNumber === 'TAKEAWAY' ? 'TAKEAWAY' : 'DINE_IN';

      const menuIds = (order.items || [])
        .map((i: any) => i.menuItemId)
        .filter((id: any) => id && mongoose.Types.ObjectId.isValid(id));
      const menuDocs =
        menuIds.length > 0 ? await MenuItem.find({ _id: { $in: menuIds } }).select('categoryId').lean() : [];
      const catMap = new Map(menuDocs.map((m: any) => [m._id.toString(), m.categoryId?.toString()]));

      const orderLines = (order.items || []).map((i: any) => ({
        menuItemId: i.menuItemId?.toString(),
        categoryId: i.menuItemId ? catMap.get(i.menuItemId.toString()) : undefined,
        name: i.name,
        quantity: i.quantity,
        lineTotalINR: +(i.priceAtOrderTime * i.quantity).toFixed(2),
      }));
      lines = [...orderLines, ...draftLines];
      subtotalINR = +lines.reduce((s, l) => s + Number(l.lineTotalINR || 0), 0).toFixed(2);
    } else if (!draftSubtotal && lines.length > 0) {
      subtotalINR = +lines.reduce((s, l) => s + Number(l.lineTotalINR || 0), 0).toFixed(2);
    }

    const now = new Date();
    const resolved = await resolveAndEvaluateCoupon({
      restaurantId,
      code: String(code || ''),
      orderContext: {
        branchId,
        channel,
        orderType: resolvedOrderType,
        subtotalINR,
        lines,
      },
      customerPhone,
      now,
    });

    const settings = await getOrInitSettings(restaurantId);
    const cust = customerPhone ? await Customer.findByPhone(restaurantId, customerPhone) : null;
    const tierCfg = cust && settings.isEnabled ? resolveTier(cust.totalSpend, settings.tiers) : undefined;
    const availableBalance = cust ? Math.max(0, (cust.loyaltyPoints || 0) - (cust.heldPoints || 0)) : 0;

    const pipeline = computeDiscountPipeline({
      subtotalINR,
      coupon: resolved.coupon
        ? {
            couponId: resolved.coupon._id.toString(),
            code: resolved.resolvedCode,
            name: resolved.coupon.name,
            type: resolved.coupon.type,
            evaluation: resolved.evaluation,
            stacking: resolved.coupon.stacking,
          }
        : null,
      tierDiscountPercent: tierCfg?.discountPercent || 0,
      applyTierDiscount: Boolean(applyTierDiscount),
      requestedRedeemPoints: Number(redeemPoints || 0),
      customerAvailableBalance: availableBalance,
      customerExists: Boolean(cust),
      loyaltySettings: settings,
      manualDiscountINR: Number(manualDiscountINR || 0),
    });

    return res.json({
      coupon: resolved.coupon
        ? {
            couponId: resolved.coupon._id.toString(),
            name: resolved.coupon.name,
            code: resolved.resolvedCode,
            type: resolved.coupon.type,
            stacking: resolved.coupon.stacking,
          }
        : null,
      evaluation: resolved.evaluation,
      pipeline,
    });
  } catch {
    return res.status(500).json({ error: 'Server error' });
  }
};

export const getEligiblePosCoupons = async (req: AuthRequest, res: Response) => {
  try {
    const restaurantId = req.user!.restaurantId as string;
    const orderId = typeof req.query.orderId === 'string' ? req.query.orderId : '';
    const customerPhone = typeof req.query.customerPhone === 'string' ? req.query.customerPhone : '';
    const subtotalQuery = Number(req.query.subtotalINR || 0);
    const orderTypeQuery = (typeof req.query.orderType === 'string' ? req.query.orderType : 'DINE_IN') as any;

    let branchId = req.user!.branchId;
    let channel: 'POS' | 'ONLINE' | 'QR' = 'POS';
    let orderType: 'DINE_IN' | 'TAKEAWAY' | 'DELIVERY' = orderTypeQuery;
    let lines: any[] = [];
    let subtotalINR = Number.isFinite(subtotalQuery) ? subtotalQuery : 0;

    if (orderId && mongoose.Types.ObjectId.isValid(orderId)) {
      const order = await Order.findOne({ _id: orderId, restaurantId }).lean();
      if (order) {
        branchId = order.branchId?.toString() || branchId;
        channel = order.isOnlineOrder ? 'ONLINE' : 'POS';
        orderType = order.tableNumber === 'TAKEAWAY' ? 'TAKEAWAY' : 'DINE_IN';
        const menuIds = (order.items || [])
          .map((i: any) => i.menuItemId)
          .filter((id: any) => id && mongoose.Types.ObjectId.isValid(id));
        const menuDocs =
          menuIds.length > 0 ? await MenuItem.find({ _id: { $in: menuIds } }).select('categoryId').lean() : [];
        const catMap = new Map(menuDocs.map((m: any) => [m._id.toString(), m.categoryId?.toString()]));
        lines = (order.items || []).map((i: any) => ({
          menuItemId: i.menuItemId?.toString(),
          categoryId: i.menuItemId ? catMap.get(i.menuItemId.toString()) : undefined,
          name: i.name,
          quantity: i.quantity,
          lineTotalINR: +(i.priceAtOrderTime * i.quantity).toFixed(2),
        }));
        subtotalINR = +lines.reduce((s, l) => s + l.lineTotalINR, 0).toFixed(2);
      }
    }

    const resData = await findEligibleAndAutoApplyCoupons({
      restaurantId,
      orderContext: {
        branchId,
        channel,
        orderType,
        subtotalINR,
        lines,
      },
      customerPhone: customerPhone || undefined,
    });

    return res.json({
      autoApply: resData.autoApply
        ? {
            couponId: resData.autoApply.coupon._id.toString(),
            name: resData.autoApply.coupon.name,
            code: resData.autoApply.coupon.code || resData.autoApply.coupon.name,
            type: resData.autoApply.coupon.type,
            discountINR: resData.autoApply.evaluation.discountINR,
          }
        : null,
      suggestions: resData.suggestions.map((s) => ({
        couponId: s.coupon._id.toString(),
        name: s.coupon.name,
        code: s.coupon.code,
        description: s.coupon.description,
        type: s.coupon.type,
        discountINR: s.evaluation.discountINR,
      })),
    });
  } catch {
    return res.status(500).json({ error: 'Server error' });
  }
};

// ─── Customer Portal Endpoints (/api/customer/coupons) ────────────────────────

export const listCustomerCoupons = async (req: CustomerAuthRequest, res: Response) => {
  try {
    const { customerId, restaurantId } = req.customerAuth!;
    const subtotalINR = Number(req.query.subtotalINR || 0);
    const orderType = ((req.query.orderType as string) || 'DELIVERY') as 'DINE_IN' | 'TAKEAWAY' | 'DELIVERY';
    const now = new Date();

    const [customer, coupons, assignedUniqueCodes] = await Promise.all([
      Customer.findOne({ _id: customerId, restaurantId }).select('tier segment totalVisits').lean(),
      Coupon.find({
        restaurantId,
        isActive: true,
        validFrom: { $lte: now },
        $or: [{ validTo: null }, { validTo: { $exists: false } }, { validTo: { $gte: now } }],
      }).lean(),
      CouponCode.find({
        restaurantId,
        assignedCustomerId: customerId,
        status: 'AVAILABLE',
      }).lean(),
    ]);

    if (!customer) return res.status(404).json({ error: 'Customer not found' });

    const usages = await CouponCustomerUsage.find({ customerId, restaurantId }).lean();
    const usageMap = new Map(usages.map((u) => [u.couponId.toString(), u.count || 0]));
    const assignedCodeByCoupon = new Map(assignedUniqueCodes.map((uc) => [uc.couponId.toString(), uc.code]));

    const visibleCoupons: any[] = [];
    for (const c of coupons) {
      const assignedCode = assignedCodeByCoupon.get(c._id.toString());
      const isPublicShared = c.codeMode === 'SHARED' && c.visibility === 'PUBLIC';
      const isSpecificToMe =
        c.audience?.type === 'SPECIFIC_CUSTOMERS' &&
        (c.audience.customerIds || []).some((id: any) => String(id) === customerId);
      if (!isPublicShared && !assignedCode && !isSpecificToMe) continue;

      const evalRes = evaluateCoupon(
        c as any,
        {
          channel: 'ONLINE',
          orderType,
          subtotalINR: Number.isFinite(subtotalINR) ? subtotalINR : 0,
          lines: Number.isFinite(subtotalINR) && subtotalINR > 0 ? [{ quantity: 1, lineTotalINR: subtotalINR }] : [],
        },
        {
          customerId,
          tier: customer.tier,
          segment: customer.segment,
          paidVisitsCount: customer.totalVisits || 0,
          customerUsageCount: usageMap.get(c._id.toString()) || 0,
        },
        now
      );

      visibleCoupons.push({
        couponId: c._id.toString(),
        name: c.name,
        description: c.description,
        code: c.codeMode === 'SHARED' ? c.code : assignedCode,
        type: c.type,
        value: c.value,
        maxDiscountINR: c.maxDiscountINR,
        minBillINR: c.conditions?.minBillINR || null,
        validTo: c.validTo || null,
        visibility: c.visibility,
        eligible: subtotalINR > 0 ? evalRes.eligible : true,
        discountINR: evalRes.discountINR,
        reasonCode: evalRes.reasonCode,
        reasonMessage: evalRes.reasonMessage,
      });
    }

    return res.json({ coupons: visibleCoupons });
  } catch {
    return res.status(500).json({ error: 'Server error' });
  }
};

export const validateCustomerCoupon = async (req: CustomerAuthRequest, res: Response) => {
  try {
    const { customerId, restaurantId } = req.customerAuth!;
    const { code, orderType = 'DELIVERY', branchId, lines = [], subtotalINR = 0 } = req.body || {};
    const resolved = await resolveAndEvaluateCoupon({
      restaurantId,
      code: String(code || ''),
      orderContext: {
        branchId,
        channel: 'ONLINE',
        orderType,
        subtotalINR: Number(subtotalINR || 0),
        lines,
      },
      customerId,
      now: new Date(),
    });
    return res.json({
      coupon: resolved.coupon
        ? {
            couponId: resolved.coupon._id.toString(),
            name: resolved.coupon.name,
            code: resolved.resolvedCode,
            type: resolved.coupon.type,
          }
        : null,
      evaluation: resolved.evaluation,
    });
  } catch {
    return res.status(500).json({ error: 'Server error' });
  }
};
