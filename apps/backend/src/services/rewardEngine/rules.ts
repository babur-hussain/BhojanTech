import { getISTDateParts, getISTDayOfWeek, isWithinISTTimeWindow } from '../../utils/istDate';
import { getZonedDateParts } from '../../utils/timezoneDate';
import type { IRewardTemplate } from '../../models/rewardTemplate';
import type { CouponEvalLine, CouponLineAllocation } from '../couponEngine/rules';

export type VoucherReasonCode =
  | 'ELIGIBLE'
  | 'VOUCHER_NOT_FOUND'
  | 'VOUCHER_USED'
  | 'VOUCHER_EXPIRED'
  | 'VOUCHER_VOID'
  | 'VOUCHER_RESERVED_ELSEWHERE'
  | 'NOT_YOUR_VOUCHER'
  | 'FREE_ITEM_NOT_IN_ORDER'
  | 'NO_ELIGIBLE_ITEMS'
  | 'MIN_BILL_NOT_MET'
  | 'WRONG_CHANNEL'
  | 'WRONG_ORDER_TYPE'
  | 'OUTSIDE_TIME_WINDOW';

export interface PureVoucherLike {
  _id?: any;
  customerId?: any;
  code?: string;
  status: 'ISSUED' | 'RESERVED' | 'USED' | 'EXPIRED' | 'VOID';
  expiresAt: Date | string;
  reservedOrderId?: any;
  reservedUntil?: Date | string | null;
  templateSnapshot: IRewardTemplate & { name: string };
}

export interface VoucherOrderContext {
  channel: 'POS' | 'ONLINE' | 'QR';
  orderType: 'DINE_IN' | 'TAKEAWAY' | 'DELIVERY';
  subtotalINR: number;
  lines: CouponEvalLine[];
  currentOrderId?: string;
}

export interface VoucherCustomerContext {
  customerId?: string;
}

export interface VoucherEvaluationResult {
  eligible: boolean;
  discountINR: number;
  allocations: CouponLineAllocation[];
  reasonCode: VoucherReasonCode;
  reasonMessage: string;
  suggestedAddition?: {
    menuItemId: string;
    name?: string;
    quantity: number;
  };
}

function failVoucher(
  reasonCode: VoucherReasonCode,
  reasonMessage: string,
  suggestedAddition?: VoucherEvaluationResult['suggestedAddition']
): VoucherEvaluationResult {
  return {
    eligible: false,
    discountINR: 0,
    allocations: [],
    reasonCode,
    reasonMessage,
    ...(suggestedAddition ? { suggestedAddition } : {}),
  };
}

function round2(n: number): number {
  return +Number(n || 0).toFixed(2);
}

function allocateProportionally(lines: CouponEvalLine[], totalDiscount: number): CouponLineAllocation[] {
  const totalEligible = lines.reduce((s, l) => s + Math.max(0, l.lineTotalINR), 0);
  if (totalEligible <= 0 || totalDiscount <= 0) return [];

  let remaining = round2(Math.min(totalEligible, totalDiscount));
  const allocations: CouponLineAllocation[] = [];

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const lineVal = Math.max(0, line.lineTotalINR);
    if (lineVal <= 0 || remaining <= 0) continue;

    let disc: number;
    if (i === lines.length - 1) {
      disc = Math.min(lineVal, remaining);
    } else {
      disc = Math.min(lineVal, round2((lineVal / totalEligible) * totalDiscount));
    }
    disc = round2(disc);
    remaining = round2(remaining - disc);
    if (disc > 0) {
      allocations.push({
        menuItemId: line.menuItemId,
        categoryId: line.categoryId,
        name: line.name,
        discountINR: disc,
      });
    }
  }
  return allocations;
}

/**
 * Pure voucher evaluation (no DB, no Date.now).
 */
export function evaluateVoucher(
  voucher: PureVoucherLike | null | undefined,
  order: VoucherOrderContext,
  customer: VoucherCustomerContext | null | undefined,
  now: Date
): VoucherEvaluationResult {
  if (!voucher) {
    return failVoucher('VOUCHER_NOT_FOUND', 'Voucher code not found');
  }

  if (
    voucher.customerId &&
    customer?.customerId &&
    String(voucher.customerId) !== String(customer.customerId)
  ) {
    return failVoucher('NOT_YOUR_VOUCHER', 'This voucher belongs to another customer');
  }
  if (voucher.customerId && !customer?.customerId) {
    return failVoucher('NOT_YOUR_VOUCHER', 'Customer phone/login is required to use this voucher');
  }

  if (voucher.status === 'USED') {
    return failVoucher('VOUCHER_USED', 'This voucher has already been used');
  }
  if (voucher.status === 'VOID') {
    return failVoucher('VOUCHER_VOID', 'This voucher has been voided');
  }
  if (voucher.status === 'EXPIRED' || now > new Date(voucher.expiresAt)) {
    return failVoucher('VOUCHER_EXPIRED', 'This voucher has expired');
  }
  if (voucher.status === 'RESERVED') {
    const sameOrder =
      order.currentOrderId &&
      voucher.reservedOrderId &&
      String(voucher.reservedOrderId) === String(order.currentOrderId);
    const activeReserve = !voucher.reservedUntil || new Date(voucher.reservedUntil) > now;
    if (!sameOrder && activeReserve) {
      return failVoucher('VOUCHER_RESERVED_ELSEWHERE', 'Voucher is reserved on another pending payment');
    }
  }

  const tpl = voucher.templateSnapshot;
  const cond = tpl.conditions || {};

  if (cond.channels && cond.channels.length > 0 && !cond.channels.includes(order.channel)) {
    return failVoucher('WRONG_CHANNEL', `Voucher is only valid on ${cond.channels.join(', ')}`);
  }

  if (cond.orderTypes && cond.orderTypes.length > 0 && !cond.orderTypes.includes(order.orderType)) {
    return failVoucher('WRONG_ORDER_TYPE', `Voucher is only valid for ${cond.orderTypes.join(', ')} orders`);
  }

  if (cond.daysOfWeek && cond.daysOfWeek.length > 0) {
    const dow = getISTDayOfWeek(now);
    if (!cond.daysOfWeek.includes(dow)) {
      return failVoucher('OUTSIDE_TIME_WINDOW', 'Voucher is not valid on this day of the week');
    }
  }

  if (cond.timeFrom && cond.timeTo && !isWithinISTTimeWindow(now, cond.timeFrom, cond.timeTo)) {
    return failVoucher('OUTSIDE_TIME_WINDOW', `Voucher is only valid between ${cond.timeFrom} and ${cond.timeTo} IST`);
  }

  if (cond.minBillINR !== null && cond.minBillINR !== undefined && order.subtotalINR < cond.minBillINR) {
    return failVoucher(
      'MIN_BILL_NOT_MET',
      `Minimum bill of ${cond.minBillINR} required (add ${Math.ceil(cond.minBillINR - order.subtotalINR)} more)`
    );
  }

  if (tpl.kind === 'FREE_ITEM') {
    const targetItemId = tpl.freeItem?.menuItemId ? String(tpl.freeItem.menuItemId) : '';
    const freeQty = Math.max(1, Math.floor(Number(tpl.freeItem?.quantity || 1)));
    const matchingLines = (order.lines || []).filter(
      (l) => l.menuItemId && targetItemId && String(l.menuItemId) === targetItemId && l.quantity > 0 && l.lineTotalINR > 0
    );

    if (matchingLines.length === 0) {
      return failVoucher(
        'FREE_ITEM_NOT_IN_ORDER',
        `Add ${freeQty}× ${tpl.freeItem?.name || tpl.name} to apply this free item voucher`,
        targetItemId
          ? { menuItemId: targetItemId, name: tpl.freeItem?.name || tpl.name, quantity: freeQty }
          : undefined
      );
    }

    // Expand units per line, cheapest unit first when multiple lines match
    const units: Array<{ lineIdx: number; unitPrice: number }> = [];
    matchingLines.forEach((line, idx) => {
      const unitPrice = round2(line.lineTotalINR / Math.max(1, line.quantity));
      for (let q = 0; q < line.quantity; q++) {
        units.push({ lineIdx: idx, unitPrice });
      }
    });
    units.sort((a, b) => a.unitPrice - b.unitPrice);

    const perLineDiscount = new Array<number>(matchingLines.length).fill(0);
    const unitsToDiscount = units.slice(0, freeQty);
    for (const u of unitsToDiscount) {
      perLineDiscount[u.lineIdx] = round2(perLineDiscount[u.lineIdx] + u.unitPrice);
    }

    const allocations: CouponLineAllocation[] = [];
    let totalDiscount = 0;
    matchingLines.forEach((line, idx) => {
      const capped = Math.min(round2(line.lineTotalINR), perLineDiscount[idx]);
      if (capped > 0) {
        totalDiscount = round2(totalDiscount + capped);
        allocations.push({
          menuItemId: line.menuItemId,
          categoryId: line.categoryId,
          name: line.name,
          discountINR: capped,
        });
      }
    });

    if (totalDiscount <= 0) {
      return failVoucher('NO_ELIGIBLE_ITEMS', 'No eligible free items found in cart');
    }

    return {
      eligible: true,
      discountINR: totalDiscount,
      allocations,
      reasonCode: 'ELIGIBLE',
      reasonMessage: 'Voucher applied',
    };
  }

  // FLAT or PERCENT template
  const appCatSet = new Set((tpl.applicability?.categoryIds || []).map(String));
  const appItemSet = new Set((tpl.applicability?.menuItemIds || []).map(String));
  const hasScopedApp = appCatSet.size > 0 || appItemSet.size > 0;

  const eligibleLines = (order.lines || []).filter((line) => {
    if (line.quantity <= 0 || line.lineTotalINR <= 0) return false;
    if (!hasScopedApp) return true;
    const itemMatch = line.menuItemId ? appItemSet.has(String(line.menuItemId)) : false;
    const catMatch = line.categoryId ? appCatSet.has(String(line.categoryId)) : false;
    return itemMatch || catMatch;
  });

  if (eligibleLines.length === 0) {
    return failVoucher('NO_ELIGIBLE_ITEMS', 'No items in the order qualify for this voucher');
  }

  const eligibleTotal = round2(eligibleLines.reduce((s, l) => s + l.lineTotalINR, 0));
  let discountINR = 0;
  if (tpl.kind === 'FLAT') {
    discountINR = round2(Math.min(eligibleTotal, Math.max(0, Number(tpl.value || 0))));
  } else if (tpl.kind === 'PERCENT') {
    const pct = Math.max(0, Math.min(100, Number(tpl.value || 0)));
    let raw = round2(eligibleTotal * (pct / 100));
    if (tpl.maxDiscountINR !== null && tpl.maxDiscountINR !== undefined && tpl.maxDiscountINR > 0) {
      raw = Math.min(raw, Number(tpl.maxDiscountINR));
    }
    discountINR = round2(Math.min(eligibleTotal, raw));
  }

  if (discountINR <= 0) {
    return failVoucher('NO_ELIGIBLE_ITEMS', 'Voucher produces zero discount on this order');
  }

  return {
    eligible: true,
    discountINR,
    allocations: allocateProportionally(eligibleLines, discountINR),
    reasonCode: 'ELIGIBLE',
    reasonMessage: 'Voucher applied',
  };
}

// ─── Pure Stamp Award Evaluation ──────────────────────────────────────────────

export interface PureStampProgramLike {
  _id?: any;
  name: string;
  isActive: boolean;
  branchIds?: any[];
  validFrom?: Date | string | null;
  validTo?: Date | string | null;
  stampsRequired: number;
  earnMode: 'PER_VISIT' | 'PER_ITEM' | 'MIN_BILL';
  qualifying?: {
    categoryIds?: any[];
    menuItemIds?: any[];
  };
  minBillINR?: number | null;
  orderTypes?: Array<'DINE_IN' | 'TAKEAWAY' | 'DELIVERY'>;
  channels?: Array<'POS' | 'ONLINE' | 'QR'>;
  maxStampsPerOrder: number;
  maxStampsPerDay?: number | null;
  cardExpiryDays?: number | null;
  expiryBasis?: 'FIRST_STAMP' | 'LAST_STAMP';
}

export interface StampOrderContext {
  branchId?: string;
  channel: 'POS' | 'ONLINE' | 'QR';
  orderType: 'DINE_IN' | 'TAKEAWAY' | 'DELIVERY';
  subtotalINR: number;
  grandTotalINR: number;
  lines: CouponEvalLine[];
}

export function computeStampAward(params: {
  program: PureStampProgramLike;
  order: StampOrderContext;
  card?: { expiresAt?: Date | string | null } | null;
  stampsEarnedToday: number;
  now: Date;
}): { stampsToAdd: number; cardExpired: boolean; reason?: string } {
  const { program, order, card, stampsEarnedToday, now } = params;

  if (!program.isActive) return { stampsToAdd: 0, cardExpired: false, reason: 'INACTIVE' };
  if (program.validFrom && now < new Date(program.validFrom)) {
    return { stampsToAdd: 0, cardExpired: false, reason: 'NOT_STARTED' };
  }
  if (program.validTo && now > new Date(program.validTo)) {
    return { stampsToAdd: 0, cardExpired: false, reason: 'EXPIRED' };
  }
  if (program.branchIds && program.branchIds.length > 0) {
    if (!order.branchId || !program.branchIds.map(String).includes(String(order.branchId))) {
      return { stampsToAdd: 0, cardExpired: false, reason: 'WRONG_BRANCH' };
    }
  }
  if (program.channels && program.channels.length > 0 && !program.channels.includes(order.channel)) {
    return { stampsToAdd: 0, cardExpired: false, reason: 'WRONG_CHANNEL' };
  }
  if (program.orderTypes && program.orderTypes.length > 0 && !program.orderTypes.includes(order.orderType)) {
    return { stampsToAdd: 0, cardExpired: false, reason: 'WRONG_ORDER_TYPE' };
  }

  const cardExpired = Boolean(card?.expiresAt && now > new Date(card.expiresAt));

  const qualItems = new Set((program.qualifying?.menuItemIds || []).map(String));
  const qualCats = new Set((program.qualifying?.categoryIds || []).map(String));
  const hasQualFilter = qualItems.size > 0 || qualCats.size > 0;

  const matchingLines = (order.lines || []).filter((l) => {
    if (l.quantity <= 0) return false;
    if (!hasQualFilter) return true;
    const itemOk = l.menuItemId ? qualItems.has(String(l.menuItemId)) : false;
    const catOk = l.categoryId ? qualCats.has(String(l.categoryId)) : false;
    return itemOk || catOk;
  });

  if (hasQualFilter && matchingLines.length === 0) {
    return { stampsToAdd: 0, cardExpired, reason: 'NO_QUALIFYING_ITEMS' };
  }

  const orderFloor = order.grandTotalINR;
  if (program.minBillINR !== null && program.minBillINR !== undefined && orderFloor < program.minBillINR) {
    return { stampsToAdd: 0, cardExpired, reason: 'MIN_BILL_NOT_MET' };
  }

  let raw = 0;
  if (program.earnMode === 'PER_VISIT') {
    raw = 1;
  } else if (program.earnMode === 'MIN_BILL') {
    raw = program.minBillINR && orderFloor >= program.minBillINR ? 1 : 0;
  } else if (program.earnMode === 'PER_ITEM') {
    raw = matchingLines.reduce((s, l) => s + Math.max(0, Math.floor(l.quantity)), 0);
  }

  if (raw <= 0) {
    return { stampsToAdd: 0, cardExpired };
  }

  const perOrderCap = Math.max(1, Number(program.maxStampsPerOrder || 1));
  let capped = Math.min(raw, perOrderCap);

  if (program.maxStampsPerDay !== null && program.maxStampsPerDay !== undefined) {
    const remainingDaily = Math.max(0, program.maxStampsPerDay - Math.max(0, stampsEarnedToday));
    capped = Math.min(capped, remainingDaily);
  }

  return { stampsToAdd: Math.max(0, Math.floor(capped)), cardExpired };
}

// ─── Pure Milestone Evaluation ────────────────────────────────────────────────

export interface PureMilestoneLike {
  _id?: any;
  name: string;
  isActive: boolean;
  branchIds?: any[];
  createdAt?: Date | string;
  validFrom?: Date | string | null;
  validTo?: Date | string | null;
  trigger: {
    type: 'VISIT_COUNT' | 'LIFETIME_SPEND' | 'TIER_REACHED' | 'BIRTHDAY' | 'FIRST_ORDER';
    threshold?: number | null;
    tier?: string | null;
    repeat?: 'ONCE' | 'EVERY_N' | 'YEARLY';
    birthdayWindow?: 'DAY' | 'MONTH';
  };
  grant: {
    type: 'BONUS_POINTS' | 'VOUCHER';
    points?: number;
    rewardTemplate?: (IRewardTemplate & { name: string }) | null;
    voucherValidityDays?: number;
  };
}

export interface CustomerMilestoneSnapshot {
  totalVisits: number;
  totalSpend: number;
  tier: string;
  dob?: Date | string | null;
  birthdayMonth?: number | null;
}

export interface MilestoneGrantCandidate {
  milestone: PureMilestoneLike;
  occurrenceKey: string;
}

const TIER_ORDER: Record<string, number> = {
  BRONZE: 1,
  SILVER: 2,
  GOLD: 3,
  PLATINUM: 4,
};

export function tierMeetsRequirement(currentTier?: string | null, minTier?: string | null): boolean {
  if (!minTier) return true;
  const curRank = TIER_ORDER[String(currentTier || 'BRONZE')] || 1;
  const reqRank = TIER_ORDER[String(minTier)] || 1;
  return curRank >= reqRank;
}

export function isCustomerBirthdayMatch(
  customer: { dob?: Date | string | null; birthdayMonth?: number | null },
  windowType: 'DAY' | 'MONTH',
  now: Date,
  timeZone = 'Asia/Kolkata'
): boolean {
  const zonedNow = getZonedDateParts(now, timeZone);
  if (customer.dob) {
    const dobDate = new Date(customer.dob);
    if (!Number.isNaN(dobDate.getTime())) {
      const zonedDob = getZonedDateParts(dobDate, timeZone);
      if (windowType === 'MONTH') return zonedDob.month === zonedNow.month;
      return zonedDob.month === zonedNow.month && zonedDob.day === zonedNow.day;
    }
  }
  if (windowType === 'MONTH' && customer.birthdayMonth) {
    return customer.birthdayMonth === zonedNow.month;
  }
  return false;
}

export function evaluateMilestones(params: {
  milestones: PureMilestoneLike[];
  customerBefore: CustomerMilestoneSnapshot;
  customerAfter: CustomerMilestoneSnapshot;
  branchId?: string;
  alreadyGranted?: Set<string>; // `${milestoneId}:${occurrenceKey}`
  now: Date;
}): MilestoneGrantCandidate[] {
  const { milestones, customerBefore, customerAfter, branchId, alreadyGranted, now } = params;
  const grants: MilestoneGrantCandidate[] = [];
  const istNow = getISTDateParts(now);

  for (const m of milestones) {
    if (!m.isActive) continue;
    if (m.validFrom && now < new Date(m.validFrom)) continue;
    if (m.validTo && now > new Date(m.validTo)) continue;
    if (m.branchIds && m.branchIds.length > 0) {
      if (!branchId || !m.branchIds.map(String).includes(String(branchId))) continue;
    }

    const mid = String(m._id || m.name);
    const addIfNew = (occurrenceKey: string) => {
      if (alreadyGranted?.has(`${mid}:${occurrenceKey}`)) return;
      grants.push({ milestone: m, occurrenceKey });
    };

    const t = m.trigger;
    if (t.type === 'FIRST_ORDER') {
      if (customerBefore.totalVisits === 0 && customerAfter.totalVisits >= 1) {
        addIfNew('first');
      }
    } else if (t.type === 'VISIT_COUNT') {
      const step = Math.max(1, Math.floor(Number(t.threshold || 0)));
      if (step <= 0) continue;
      if (t.repeat === 'EVERY_N') {
        const startMult = Math.floor(customerBefore.totalVisits / step) + 1;
        const endMult = Math.floor(customerAfter.totalVisits / step);
        for (let k = startMult; k <= endMult; k++) {
          if (k >= 1) addIfNew(`visit:${k * step}`);
        }
      } else {
        if (customerBefore.totalVisits < step && customerAfter.totalVisits >= step) {
          addIfNew(`visit:${step}`);
        }
      }
    } else if (t.type === 'LIFETIME_SPEND') {
      const thresh = Number(t.threshold || 0);
      if (thresh > 0 && customerBefore.totalSpend < thresh && customerAfter.totalSpend >= thresh) {
        addIfNew(`spend:${thresh}`);
      }
    } else if (t.type === 'TIER_REACHED') {
      const target = t.tier || 'SILVER';
      const targetRank = TIER_ORDER[target] || 2;
      const beforeRank = TIER_ORDER[customerBefore.tier || 'BRONZE'] || 1;
      const afterRank = TIER_ORDER[customerAfter.tier || 'BRONZE'] || 1;
      if (beforeRank < targetRank && afterRank >= targetRank) {
        addIfNew(`tier:${target}`);
      }
    } else if (t.type === 'BIRTHDAY') {
      if (isCustomerBirthdayMatch(customerAfter, t.birthdayWindow || 'DAY', now)) {
        addIfNew(`birthday:${istNow.year}`);
      }
    }
  }

  return grants;
}

export function buildRewardSummaryText(reward: {
  costPoints: number;
  template: IRewardTemplate;
  voucherValidityDays?: number;
}): string {
  const t = reward.template;
  let perk = '';
  if (t.kind === 'FREE_ITEM') {
    const qty = t.freeItem?.quantity || 1;
    perk = `Free ${qty}× ${t.freeItem?.name || 'item'}`;
  } else if (t.kind === 'FLAT') {
    perk = `${t.value} off`;
  } else {
    perk = `${t.value}% off${t.maxDiscountINR ? ` (up to ${t.maxDiscountINR})` : ''}`;
  }
  const minBill = t.conditions?.minBillINR ? `, min bill ${t.conditions.minBillINR}` : '';
  return `${reward.costPoints} pts → ${perk}${minBill}, valid ${reward.voucherValidityDays || 30}d`;
}

export function buildStampSummaryText(program: {
  stampsRequired: number;
  earnMode: string;
  minBillINR?: number | null;
  rewardTemplate?: { name?: string };
}): string {
  const modeLabel =
    program.earnMode === 'PER_ITEM'
      ? 'per qualifying item'
      : program.earnMode === 'MIN_BILL'
        ? `per ${program.minBillINR || 0}+ bill`
        : 'per visit';
  return `Collect ${program.stampsRequired} stamps (${modeLabel}) → ${program.rewardTemplate?.name || 'Reward Voucher'}`;
}

export function buildMilestoneSummaryText(m: PureMilestoneLike): string {
  const t = m.trigger;
  let when = '';
  if (t.type === 'FIRST_ORDER') when = 'On 1st paid order';
  else if (t.type === 'VISIT_COUNT') when = t.repeat === 'EVERY_N' ? `Every ${t.threshold} visits` : `At ${t.threshold} visits`;
  else if (t.type === 'LIFETIME_SPEND') when = `At ${t.threshold} lifetime spend`;
  else if (t.type === 'TIER_REACHED') when = `On reaching ${t.tier} tier`;
  else if (t.type === 'BIRTHDAY') when = `Birthday (${t.birthdayWindow === 'MONTH' ? 'month' : 'day'})`;

  const what =
    m.grant.type === 'BONUS_POINTS'
      ? `+${m.grant.points || 0} pts`
      : `Voucher: ${m.grant.rewardTemplate?.name || 'Reward'}`;
  return `${when} → ${what}`;
}
