import { GSTSlabBreakup, InvoiceLineItem, OrderItem } from '@restaurant/types';
import { getISTDateCompact } from './istDate';
import { getZonedDateCompact } from './timezoneDate';

const HSN_RESTAURANT = '9963';

export interface LineOfferAllocation {
  menuItemId?: string;
  categoryId?: string;
  name?: string;
  discountINR: number;
}

export interface GSTAllocationOptions {
  totalDiscountINR: number;
  offerDiscountINR?: number;
  offerAllocations?: LineOfferAllocation[];
  gstLineLevelDiscountAllocation?: boolean;
}

/**
 * Line-level GST breakup supporting optional per-line offer allocation (coupon or voucher).
 * - When `gstLineLevelDiscountAllocation` is false (default) or no allocations exist,
 *   delegates to `computeGSTBreakup(lineItems, opts.totalDiscountINR)` unchanged.
 * - When true, applies `offerAllocations` to matching lines first, then apportions any
 *   remaining discount (tier, points, manual) proportionally across remaining line net amounts.
 */
export function computeGSTBreakupWithLineAllocation(
  lineItems: InvoiceLineItem[],
  opts: GSTAllocationOptions
): { gstBreakup: GSTSlabBreakup[]; lineDiscounts: number[] } {
  const totalDiscountINR = Math.max(0, Number(opts.totalDiscountINR || 0));
  const totalBeforeDiscount = lineItems.reduce((s, i) => s + i.lineTotal, 0);
  const clampedTotalDiscount = Math.min(totalBeforeDiscount, totalDiscountINR);

  const hasAllocations =
    opts.gstLineLevelDiscountAllocation === true &&
    Array.isArray(opts.offerAllocations) &&
    opts.offerAllocations.length > 0 &&
    Number(opts.offerDiscountINR || 0) > 0;

  if (!hasAllocations) {
    const discountRatio = totalBeforeDiscount > 0 ? clampedTotalDiscount / totalBeforeDiscount : 0;
    const lineDiscounts = lineItems.map((item) => +(item.lineTotal * discountRatio).toFixed(2));
    return {
      gstBreakup: computeGSTBreakup(lineItems, clampedTotalDiscount),
      lineDiscounts,
    };
  }

  const lineOfferAlloc = new Array<number>(lineItems.length).fill(0);
  const targetOfferTotal = Math.min(
    clampedTotalDiscount,
    Math.max(0, Number(opts.offerDiscountINR || 0))
  );
  let remainingOfferBudget = targetOfferTotal;

  // Assign each allocation to matching lines without exceeding line capacity or targetOfferTotal
  for (const alloc of opts.offerAllocations || []) {
    if (remainingOfferBudget <= 0) break;
    let toAssign = Math.min(remainingOfferBudget, Math.max(0, Number(alloc.discountINR || 0)));
    if (toAssign <= 0) continue;

    // 1. Match by menuItemId if present
    for (let i = 0; i < lineItems.length && toAssign > 0; i++) {
      const item = lineItems[i];
      const matchesId = alloc.menuItemId && item.menuItemId && String(item.menuItemId) === String(alloc.menuItemId);
      const matchesName = !alloc.menuItemId && alloc.name && item.name === alloc.name;
      if (!matchesId && !matchesName) continue;

      const cap = Math.max(0, +(item.lineTotal - lineOfferAlloc[i]).toFixed(2));
      if (cap <= 0) continue;
      const take = Math.min(cap, toAssign);
      lineOfferAlloc[i] = +(lineOfferAlloc[i] + take).toFixed(2);
      toAssign = +(toAssign - take).toFixed(2);
      remainingOfferBudget = +(remainingOfferBudget - take).toFixed(2);
    }

    // 2. Fallback match by name if menuItemId wasn't stored on the line
    if (toAssign > 0 && alloc.name) {
      for (let i = 0; i < lineItems.length && toAssign > 0; i++) {
        const item = lineItems[i];
        if (item.name !== alloc.name) continue;
        const cap = Math.max(0, +(item.lineTotal - lineOfferAlloc[i]).toFixed(2));
        if (cap <= 0) continue;
        const take = Math.min(cap, toAssign);
        lineOfferAlloc[i] = +(lineOfferAlloc[i] + take).toFixed(2);
        toAssign = +(toAssign - take).toFixed(2);
        remainingOfferBudget = +(remainingOfferBudget - take).toFixed(2);
      }
    }
  }

  const assignedOfferTotal = +lineOfferAlloc.reduce((s, d) => s + d, 0).toFixed(2);
  const remainingPropDiscount = Math.max(0, +(clampedTotalDiscount - assignedOfferTotal).toFixed(2));
  const remainingSubtotal = lineItems.reduce(
    (s, item, idx) => s + Math.max(0, item.lineTotal - lineOfferAlloc[idx]),
    0
  );
  const propRatio = remainingSubtotal > 0 ? Math.min(1, remainingPropDiscount / remainingSubtotal) : 0;

  const slabMap = new Map<number, { taxable: number; cgst: number; sgst: number }>();
  const lineDiscounts: number[] = [];

  for (let i = 0; i < lineItems.length; i++) {
    const item = lineItems[i];
    const netBeforeProp = Math.max(0, item.lineTotal - lineOfferAlloc[i]);
    const propDisc = netBeforeProp * propRatio;
    const totalLineDisc = Math.min(item.lineTotal, +(lineOfferAlloc[i] + propDisc).toFixed(2));
    lineDiscounts.push(totalLineDisc);

    const effectiveLine = Math.max(0, item.lineTotal - (lineOfferAlloc[i] + propDisc));
    const rate = (item.gstSlab ?? 0) / 100;
    const taxable = +(effectiveLine / (1 + rate)).toFixed(2);
    const half = +((taxable * rate) / 2).toFixed(2);

    const existing = slabMap.get(item.gstSlab) ?? { taxable: 0, cgst: 0, sgst: 0 };
    slabMap.set(item.gstSlab, {
      taxable: +(existing.taxable + taxable).toFixed(2),
      cgst: +(existing.cgst + half).toFixed(2),
      sgst: +(existing.sgst + half).toFixed(2),
    });
  }

  const gstBreakup = Array.from(slabMap.entries()).map(([slab, v]) => ({
    slab: slab as 0 | 5 | 12 | 18,
    taxableAmount: v.taxable,
    cgst: v.cgst,
    sgst: v.sgst,
    total: +(v.taxable + v.cgst + v.sgst).toFixed(2),
  }));

  return { gstBreakup, lineDiscounts };
}

/**
 * Build line items from order items (prices already stored at order time).
 * The GST slab per item is fetched from the MenuItem model (passed in).
 */
export function buildLineItems(
  orderItems: Array<OrderItem & { gstSlab: number; hindiName?: string }>
): InvoiceLineItem[] {
  return orderItems.map(i => ({
    ...(i.menuItemId ? { menuItemId: i.menuItemId.toString() } : {}),
    name: i.name,
    hindiName: i.hindiName,
    variantName: i.variantName,
    quantity: i.quantity,
    unitPrice: i.priceAtOrderTime,
    gstSlab: Number.isFinite(Number(i.gstSlab)) ? Number(i.gstSlab) : 0,
    lineTotal: +(i.priceAtOrderTime * i.quantity).toFixed(2),
    hsnCode: HSN_RESTAURANT,
  }));
}

/**
 * Indian GST for dine-in: prices are GST-inclusive (5% = CGST 2.5% + SGST 2.5%).
 * Extract taxable amount and split.
 *
 * Formula (reverse calculation from inclusive price):
 *   taxable = lineTotal / (1 + slab/100)
 *   cgst = sgst = taxable × (slab/2) / 100
 */
export function computeGSTBreakup(
  lineItems: InvoiceLineItem[],
  discountFlat = 0
): GSTSlabBreakup[] {
  const slabMap = new Map<number, { taxable: number; cgst: number; sgst: number }>();

  const totalBeforeDiscount = lineItems.reduce((s, i) => s + i.lineTotal, 0);
  const discountRatio = totalBeforeDiscount > 0
    ? discountFlat / totalBeforeDiscount
    : 0;

  for (const item of lineItems) {
    const effectiveLine = item.lineTotal * (1 - discountRatio);
    const rate = (item.gstSlab ?? 0) / 100;
    const taxable = +(effectiveLine / (1 + rate)).toFixed(2);
    const half = +(taxable * rate / 2).toFixed(2);

    const existing = slabMap.get(item.gstSlab) ?? { taxable: 0, cgst: 0, sgst: 0 };
    slabMap.set(item.gstSlab, {
      taxable: +(existing.taxable + taxable).toFixed(2),
      cgst:    +(existing.cgst + half).toFixed(2),
      sgst:    +(existing.sgst + half).toFixed(2),
    });
  }

  return Array.from(slabMap.entries()).map(([slab, v]) => ({
    slab: slab as 0 | 5 | 12 | 18,
    taxableAmount: v.taxable,
    cgst: v.cgst,
    sgst: v.sgst,
    total: +(v.taxable + v.cgst + v.sgst).toFixed(2),
  }));
}

/**
 * Generate invoice number: {PREFIX}-YYYYMMDD-XXXX
 * PREFIX defaults to 'INV' if no branch prefix is provided.
 * XXXX is the daily sequence, padded to 4 digits.
 */
export function generateInvoiceNumber(
  sequence: number,
  branchPrefix?: string,
  timeZone?: string
): string {
  const prefix = branchPrefix || 'INV';
  const datePart = timeZone ? getZonedDateCompact(new Date(), timeZone) : getISTDateCompact();
  return `${prefix}-${datePart}-${String(sequence).padStart(4, '0')}`;
}
