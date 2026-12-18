import { formatISTDateIN, getISTDayOfWeek, isWithinISTTimeWindow } from '../../utils/istDate';
import type { CouponAudienceType, CouponBogoScope, CouponType } from '../../models/Coupon';

export type CouponReasonCode =
  | 'ELIGIBLE'
  | 'NOT_FOUND'
  | 'INACTIVE'
  | 'NOT_STARTED'
  | 'EXPIRED'
  | 'WRONG_BRANCH'
  | 'WRONG_CHANNEL'
  | 'WRONG_ORDER_TYPE'
  | 'OUTSIDE_TIME_WINDOW'
  | 'MIN_BILL_NOT_MET'
  | 'NO_ELIGIBLE_ITEMS'
  | 'CUSTOMER_REQUIRED'
  | 'AUDIENCE_MISMATCH'
  | 'NEW_CUSTOMERS_ONLY'
  | 'USAGE_LIMIT_REACHED'
  | 'CUSTOMER_LIMIT_REACHED'
  | 'NOT_STACKABLE'
  | 'ALREADY_APPLIED';

export interface CouponEvalLine {
  menuItemId?: string;
  categoryId?: string;
  name?: string;
  quantity: number;
  lineTotalINR: number;
}

export interface CouponLineAllocation {
  menuItemId?: string;
  categoryId?: string;
  name?: string;
  discountINR: number;
}

export interface CouponOrderContext {
  branchId?: string;
  channel: 'POS' | 'ONLINE' | 'QR';
  orderType: 'DINE_IN' | 'TAKEAWAY' | 'DELIVERY';
  subtotalINR: number;
  lines: CouponEvalLine[];
  alreadyAppliedCouponId?: string;
  hasTierDiscount?: boolean;
  hasPointsRedemption?: boolean;
}

export interface CouponCustomerContext {
  customerId?: string;
  tier?: string;
  segment?: string;
  paidVisitsCount?: number;
  customerUsageCount?: number;
  assignedCustomerId?: string | null;
}

export interface PureCouponLike {
  _id?: any;
  id?: string;
  branchIds?: any[];
  name: string;
  isActive: boolean;
  codeMode?: 'SHARED' | 'UNIQUE';
  code?: string;
  type: CouponType;
  value: number;
  maxDiscountINR?: number | null;
  bogo?: {
    buyQty: number;
    getQty: number;
    getDiscountPercent?: number;
    scope?: CouponBogoScope;
    freeUnitRule?: 'CHEAPEST';
  };
  applicability?: {
    categoryIds?: any[];
    menuItemIds?: any[];
    excludedMenuItemIds?: any[];
    excludedCategoryIds?: any[];
  };
  conditions?: {
    minBillINR?: number | null;
    orderTypes?: ('DINE_IN' | 'TAKEAWAY' | 'DELIVERY')[];
    channels?: ('POS' | 'ONLINE' | 'QR')[];
    daysOfWeek?: number[];
    timeFrom?: string;
    timeTo?: string;
  };
  validFrom: Date | string;
  validTo?: Date | string | null;
  totalUsageLimit?: number | null;
  perCustomerLimit?: number | null;
  usageCount?: number;
  audience?: {
    type: CouponAudienceType;
    tiers?: string[];
    segments?: string[];
    customerIds?: any[];
  };
  requiresCustomer?: boolean;
  stacking?: {
    withTierDiscount?: boolean;
    withPointsRedemption?: boolean;
  };
}

export interface CouponEvaluationResult {
  eligible: boolean;
  discountINR: number;
  allocations: CouponLineAllocation[];
  reasonCode: CouponReasonCode;
  reasonMessage: string;
}

function fail(reasonCode: CouponReasonCode, reasonMessage: string): CouponEvaluationResult {
  return { eligible: false, discountINR: 0, allocations: [], reasonCode, reasonMessage };
}

function idSet(arr?: any[]): Set<string> {
  if (!Array.isArray(arr) || arr.length === 0) return new Set();
  return new Set(arr.map((x) => String(x)));
}

function allocateProportionally(
  lines: CouponEvalLine[],
  totalDiscountINR: number
): CouponLineAllocation[] {
  const sumEligible = lines.reduce((s, l) => s + Math.max(0, l.lineTotalINR), 0);
  if (sumEligible <= 0 || totalDiscountINR <= 0) return [];

  const allocations: CouponLineAllocation[] = [];
  let allocated = 0;

  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    const isLast = i === lines.length - 1;
    const part = isLast
      ? +(totalDiscountINR - allocated).toFixed(2)
      : +((totalDiscountINR * Math.max(0, l.lineTotalINR)) / sumEligible).toFixed(2);
    const clamped = Math.min(Math.max(0, l.lineTotalINR), Math.max(0, part));
    allocated = +(allocated + clamped).toFixed(2);
    allocations.push({
      ...(l.menuItemId ? { menuItemId: l.menuItemId } : {}),
      ...(l.categoryId ? { categoryId: l.categoryId } : {}),
      ...(l.name ? { name: l.name } : {}),
      discountINR: clamped,
    });
  }
  return allocations;
}

function computeBogo(
  coupon: PureCouponLike,
  eligibleLines: CouponEvalLine[]
): { discountINR: number; allocations: CouponLineAllocation[] } {
  const buyQty = Math.max(1, Math.floor(coupon.bogo?.buyQty ?? 1));
  const getQty = Math.max(1, Math.floor(coupon.bogo?.getQty ?? 1));
  const getDiscPct = Math.max(1, Math.min(100, coupon.bogo?.getDiscountPercent ?? 100));
  const scope: CouponBogoScope = coupon.bogo?.scope === 'SAME_CATEGORY' ? 'SAME_CATEGORY' : 'SAME_ITEM';
  const groupSize = buyQty + getQty;

  // Build individual priced units preserving reference to original line index
  type Unit = { lineIdx: number; groupKey: string; unitPrice: number };
  const byGroup = new Map<string, Unit[]>();

  eligibleLines.forEach((line, lineIdx) => {
    const qty = Math.max(0, Math.floor(line.quantity));
    if (qty <= 0 || line.lineTotalINR <= 0) return;
    const unitPrice = line.lineTotalINR / qty;
    const groupKey =
      scope === 'SAME_CATEGORY'
        ? line.categoryId || line.menuItemId || `line:${lineIdx}`
        : line.menuItemId || `line:${lineIdx}`;

    const list = byGroup.get(groupKey) || [];
    for (let u = 0; u < qty; u++) {
      list.push({ lineIdx, groupKey, unitPrice });
    }
    byGroup.set(groupKey, list);
  });

  const lineDiscount = new Array<number>(eligibleLines.length).fill(0);

  for (const units of Array.from(byGroup.values())) {
    const completeGroups = Math.floor(units.length / groupSize);
    const freeUnitsCount = completeGroups * getQty;
    if (freeUnitsCount <= 0) continue;

    // Cheapest units get discounted first (freeUnitRule: 'CHEAPEST')
    const sorted = [...units].sort((a, b) => a.unitPrice - b.unitPrice);
    for (let i = 0; i < freeUnitsCount; i++) {
      const target = sorted[i];
      const disc = target.unitPrice * (getDiscPct / 100);
      lineDiscount[target.lineIdx] += disc;
    }
  }

  let totalDiscount = 0;
  const allocations: CouponLineAllocation[] = [];
  for (let i = 0; i < eligibleLines.length; i++) {
    const line = eligibleLines[i];
    const d = Math.min(line.lineTotalINR, +lineDiscount[i].toFixed(2));
    if (d > 0) {
      totalDiscount = +(totalDiscount + d).toFixed(2);
      allocations.push({
        ...(line.menuItemId ? { menuItemId: line.menuItemId } : {}),
        ...(line.categoryId ? { categoryId: line.categoryId } : {}),
        ...(line.name ? { name: line.name } : {}),
        discountINR: d,
      });
    }
  }

  return { discountINR: totalDiscount, allocations };
}

/**
 * Pure coupon evaluator. Zero DB calls, zero Date.now() calls.
 */
export function evaluateCoupon(
  coupon: PureCouponLike | null | undefined,
  orderContext: CouponOrderContext,
  customerContext: CouponCustomerContext | null | undefined,
  now: Date
): CouponEvaluationResult {
  if (!coupon) {
    return fail('NOT_FOUND', 'Coupon code not found');
  }

  const couponIdStr = coupon._id ? String(coupon._id) : coupon.id;
  if (
    orderContext.alreadyAppliedCouponId &&
    couponIdStr &&
    orderContext.alreadyAppliedCouponId !== couponIdStr
  ) {
    return fail('ALREADY_APPLIED', 'Only one coupon can be applied per order');
  }

  // Unique code assigned to another customer -> generic NOT_FOUND (never leak ownership)
  if (
    customerContext?.assignedCustomerId &&
    (!customerContext.customerId ||
      String(customerContext.assignedCustomerId) !== String(customerContext.customerId))
  ) {
    return fail('NOT_FOUND', 'Coupon code not found');
  }

  if (!coupon.isActive) {
    return fail('INACTIVE', 'This coupon is currently inactive');
  }

  const validFrom = new Date(coupon.validFrom);
  if (now < validFrom) {
    return fail('NOT_STARTED', `This coupon starts on ${formatISTDateIN(validFrom)}`);
  }

  if (coupon.validTo) {
    const validTo = new Date(coupon.validTo);
    if (now > validTo) {
      return fail('EXPIRED', 'This coupon has expired');
    }
  }

  const branchIds = idSet(coupon.branchIds);
  if (branchIds.size > 0 && (!orderContext.branchId || !branchIds.has(orderContext.branchId))) {
    return fail('WRONG_BRANCH', 'This coupon is not valid at this branch');
  }

  const channels = coupon.conditions?.channels || [];
  if (channels.length > 0 && !channels.includes(orderContext.channel)) {
    return fail('WRONG_CHANNEL', `This coupon is not valid for ${orderContext.channel} orders`);
  }

  const orderTypes = coupon.conditions?.orderTypes || [];
  if (orderTypes.length > 0 && !orderTypes.includes(orderContext.orderType)) {
    return fail('WRONG_ORDER_TYPE', `Not valid for ${orderContext.orderType} orders`);
  }

  const days = coupon.conditions?.daysOfWeek || [];
  if (days.length > 0 && !days.includes(getISTDayOfWeek(now))) {
    return fail('OUTSIDE_TIME_WINDOW', 'This coupon is not valid today');
  }

  if (!isWithinISTTimeWindow(now, coupon.conditions?.timeFrom, coupon.conditions?.timeTo)) {
    return fail(
      'OUTSIDE_TIME_WINDOW',
      `Valid only between ${coupon.conditions?.timeFrom || '00:00'} and ${coupon.conditions?.timeTo || '23:59'} IST`
    );
  }

  if (
    typeof coupon.conditions?.minBillINR === 'number' &&
    coupon.conditions.minBillINR > 0 &&
    orderContext.subtotalINR < coupon.conditions.minBillINR
  ) {
    return fail(
      'MIN_BILL_NOT_MET',
      `Minimum bill of ₹${coupon.conditions.minBillINR} required`
    );
  }

  // Audience & customer requirements
  const audienceType = coupon.audience?.type || 'ALL';
  const needsCustomer =
    Boolean(coupon.requiresCustomer) ||
    audienceType !== 'ALL' ||
    (coupon.perCustomerLimit !== null && coupon.perCustomerLimit !== undefined);

  if (audienceType === 'NEW_CUSTOMERS') {
    const visits = customerContext?.paidVisitsCount ?? 0;
    if (customerContext?.customerId && visits > 0) {
      return fail('NEW_CUSTOMERS_ONLY', 'Valid for first-time customers only');
    }
  } else if (needsCustomer && !customerContext?.customerId) {
    return fail('CUSTOMER_REQUIRED', 'Customer mobile number required for this coupon');
  }

  if (audienceType === 'TIERS') {
    const allowedTiers = coupon.audience?.tiers || [];
    if (!customerContext?.tier || !allowedTiers.includes(customerContext.tier)) {
      return fail('AUDIENCE_MISMATCH', 'This coupon is exclusive to selected loyalty tiers');
    }
  } else if (audienceType === 'SEGMENTS') {
    const allowedSegs = coupon.audience?.segments || [];
    if (!customerContext?.segment || !allowedSegs.includes(customerContext.segment)) {
      return fail('AUDIENCE_MISMATCH', 'This coupon is not available for your customer segment');
    }
  } else if (audienceType === 'SPECIFIC_CUSTOMERS') {
    const allowedCusts = idSet(coupon.audience?.customerIds);
    if (!customerContext?.customerId || !allowedCusts.has(customerContext.customerId)) {
      return fail('AUDIENCE_MISMATCH', 'This coupon is not assigned to this customer');
    }
  }

  if (
    coupon.totalUsageLimit !== null &&
    coupon.totalUsageLimit !== undefined &&
    (coupon.usageCount ?? 0) >= coupon.totalUsageLimit
  ) {
    return fail('USAGE_LIMIT_REACHED', 'Coupon usage limit has been reached');
  }

  if (
    coupon.perCustomerLimit !== null &&
    coupon.perCustomerLimit !== undefined &&
    customerContext?.customerId &&
    (customerContext.customerUsageCount ?? 0) >= coupon.perCustomerLimit
  ) {
    return fail('CUSTOMER_LIMIT_REACHED', 'You have already used this coupon the maximum number of times');
  }

  // Filter eligible lines
  const inclCats = idSet(coupon.applicability?.categoryIds);
  const inclItems = idSet(coupon.applicability?.menuItemIds);
  const exclItems = idSet(coupon.applicability?.excludedMenuItemIds);
  const exclCats = idSet(coupon.applicability?.excludedCategoryIds);
  const hasInclusions = inclCats.size > 0 || inclItems.size > 0;

  const eligibleLines = orderContext.lines.filter((line) => {
    if (line.quantity <= 0 || line.lineTotalINR <= 0) return false;
    if (line.menuItemId && exclItems.has(line.menuItemId)) return false;
    if (line.categoryId && exclCats.has(line.categoryId)) return false;
    if (!hasInclusions) return true;
    const matchItem = line.menuItemId ? inclItems.has(line.menuItemId) : false;
    const matchCat = line.categoryId ? inclCats.has(line.categoryId) : false;
    return matchItem || matchCat;
  });

  const eligibleTotalINR = +eligibleLines.reduce((s, l) => s + l.lineTotalINR, 0).toFixed(2);
  if (eligibleTotalINR <= 0) {
    return fail('NO_ELIGIBLE_ITEMS', 'No items in this order qualify for this coupon');
  }

  if (orderContext.hasTierDiscount && coupon.stacking?.withTierDiscount === false) {
    return fail('NOT_STACKABLE', 'Coupon cannot be combined with loyalty tier discount');
  }
  if (orderContext.hasPointsRedemption && coupon.stacking?.withPointsRedemption === false) {
    return fail('NOT_STACKABLE', 'Coupon cannot be combined with loyalty points redemption');
  }

  let discountINR = 0;
  let allocations: CouponLineAllocation[] = [];

  if (coupon.type === 'FLAT') {
    discountINR = +Math.min(eligibleTotalINR, Math.max(0, coupon.value || 0)).toFixed(2);
    allocations = allocateProportionally(eligibleLines, discountINR);
  } else if (coupon.type === 'PERCENT') {
    let pctDisc = +(eligibleTotalINR * (Math.max(0, Math.min(100, coupon.value || 0)) / 100)).toFixed(2);
    if (typeof coupon.maxDiscountINR === 'number' && coupon.maxDiscountINR > 0) {
      pctDisc = Math.min(pctDisc, coupon.maxDiscountINR);
    }
    discountINR = +Math.min(eligibleTotalINR, pctDisc).toFixed(2);
    allocations = allocateProportionally(eligibleLines, discountINR);
  } else if (coupon.type === 'BOGO') {
    const bogoRes = computeBogo(coupon, eligibleLines);
    discountINR = +Math.min(eligibleTotalINR, bogoRes.discountINR).toFixed(2);
    allocations = bogoRes.allocations;
    if (discountINR <= 0) {
      const need = (coupon.bogo?.buyQty ?? 1) + (coupon.bogo?.getQty ?? 1);
      return fail('NO_ELIGIBLE_ITEMS', `Add ${need} qualifying items to unlock this BOGO offer`);
    }
  }

  return {
    eligible: true,
    discountINR,
    allocations,
    reasonCode: 'ELIGIBLE',
    reasonMessage: `Saves ₹${discountINR.toFixed(2)}`,
  };
}

export function buildCouponSummary(coupon: Partial<PureCouponLike>): string {
  const parts: string[] = [];
  if (coupon.type === 'PERCENT') {
    parts.push(`${coupon.value ?? 0}% off`);
    if (coupon.maxDiscountINR) parts.push(`up to ₹${coupon.maxDiscountINR}`);
  } else if (coupon.type === 'FLAT') {
    parts.push(`₹${coupon.value ?? 0} flat off`);
  } else if (coupon.type === 'BOGO') {
    const pct = coupon.bogo?.getDiscountPercent ?? 100;
    const reward = pct === 100 ? 'Free' : `${pct}% off`;
    parts.push(`Buy ${coupon.bogo?.buyQty ?? 1} Get ${coupon.bogo?.getQty ?? 1} (${reward})`);
  }

  const days = coupon.conditions?.daysOfWeek;
  if (days && days.length > 0 && days.length < 7) {
    const names = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
    parts.push(days.map((d) => names[d]).join('-'));
  }
  if (coupon.conditions?.timeFrom && coupon.conditions?.timeTo) {
    parts.push(`${coupon.conditions.timeFrom}–${coupon.conditions.timeTo} IST`);
  }
  if (coupon.conditions?.minBillINR && coupon.conditions.minBillINR > 0) {
    parts.push(`min bill ₹${coupon.conditions.minBillINR}`);
  }
  return parts.join(', ') || coupon.name || 'Promo Offer';
}
