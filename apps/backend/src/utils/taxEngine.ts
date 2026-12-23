import {
  CURRENCY_CATALOG,
  DEFAULT_INDIA_TAX_CONFIG,
  GSTSlabBreakup,
  InvoiceLineItem,
  TaxComponentAmount,
  TaxConfig,
  TaxRateBreakup,
  getCurrencyMeta,
  normalizeTaxConfig,
  roundMoney,
} from '@restaurant/types';
import { LineOfferAllocation } from './gst';

export interface TaxEngineOptions {
  currencyCode?: string;
  taxConfig?: Partial<TaxConfig> | null;
  countryCode?: string | null;
  totalDiscountINR?: number;
  offerDiscountINR?: number;
  offerAllocations?: LineOfferAllocation[];
  gstLineLevelDiscountAllocation?: boolean;
}

export interface TaxEngineResult {
  currencyCode: string;
  currencySymbol: string;
  taxConfig: TaxConfig;
  lineDiscounts: number[];
  taxBreakup: TaxRateBreakup[];
  gstBreakup: GSTSlabBreakup[];
  taxableSubtotal: number;
  totalTax: number;
  serviceChargeRate: number;
  serviceChargeAmount: number;
  serviceChargeTax: number;
  rawGrandTotal: number;
  grandTotal: number;
  roundOff: number;
}

function roundToDecimals(value: number, decimals: number): number {
  const safe = Number.isFinite(value) ? value : 0;
  const factor = 10 ** decimals;
  return Math.round((safe + (safe >= 0 ? Number.EPSILON : -Number.EPSILON)) * factor) / factor;
}

/**
 * Splits a tax total across tax components (e.g. CGST 50% + SGST 50%, or State 70% + City 30%)
 * using largest-remainder allocation in currency minor units so sum(components) === taxAmount.
 */
function splitTaxAcrossComponents(
  taxAmount: number,
  rate: number,
  taxConfig: TaxConfig,
  decimals: number
): TaxComponentAmount[] {
  const components =
    Array.isArray(taxConfig.components) && taxConfig.components.length > 0
      ? taxConfig.components
      : [{ id: 'tax', name: taxConfig.taxLabel || 'Tax', sharePercent: 100 }];

  const totalShare = components.reduce((s, c) => s + Math.max(0, Number(c.sharePercent || 0)), 0) || 100;
  const factor = 10 ** decimals;
  const targetMinorUnits = Math.round((taxAmount + Number.EPSILON) * factor);

  const exactUnits = components.map((c) => {
    const share = Math.max(0, Number(c.sharePercent || 0)) / totalShare;
    const rawUnits = targetMinorUnits * share;
    const floorUnits = Math.floor(rawUnits + 1e-9);
    return {
      name: c.name,
      rate: roundToDecimals(rate * share, 3),
      share,
      floorUnits,
      remainder: rawUnits - floorUnits,
    };
  });

  const allocated = exactUnits.reduce((s, x) => s + x.floorUnits, 0);
  let remaining = Math.max(0, targetMinorUnits - allocated);

  // Distribute leftover minor units deterministically by largest remainder, tie-breaking by component order
  const order = exactUnits
    .map((item, idx) => ({ idx, remainder: item.remainder, share: item.share }))
    .sort((a, b) => (b.remainder - a.remainder) || (b.share - a.share) || (a.idx - b.idx));

  for (let i = 0; i < order.length && remaining > 0; i++) {
    exactUnits[order[i].idx].floorUnits += 1;
    remaining -= 1;
  }

  return exactUnits.map((u) => ({
    name: u.name,
    rate: u.rate,
    amount: u.floorUnits / factor,
  }));
}

/**
 * Universal International Tax & Money Computation Engine.
 * Supports:
 * - India GST (CGST + SGST split, inclusive default)
 * - UK / EU / GCC / AU / SG / NZ VAT & GST (inclusive or exclusive)
 * - US Sales Tax & Canada GST+PST / HST (exclusive multi-component)
 * - Optional Service Charge (taxable or non-taxable)
 * - Per-line coupon/voucher offer allocation OR proportional discounting
 * - Any ISO 4217 currency precision (0, 2, or 3 decimals) & configurable rounding
 *
 * Preserves exact Indian GST calculation parity when using India GST defaults.
 */
export function computeOrderAndTax(
  lineItems: InvoiceLineItem[],
  opts: TaxEngineOptions = {}
): TaxEngineResult {
  const currencyCode = (opts.currencyCode || 'INR').trim().toUpperCase();
  const meta = getCurrencyMeta(currencyCode);
  const decimals = meta.decimals;

  const baseFallbackTax = opts.taxConfig
    ? normalizeTaxConfig(opts.taxConfig, opts.countryCode || 'IN')
    : opts.countryCode
      ? normalizeTaxConfig(null, opts.countryCode)
      : DEFAULT_INDIA_TAX_CONFIG;

  const useLineAlloc = Boolean(
    (opts.gstLineLevelDiscountAllocation ?? baseFallbackTax.lineLevelDiscountAllocation) === true &&
      Array.isArray(opts.offerAllocations) &&
      opts.offerAllocations.length > 0 &&
      Number(opts.offerDiscountINR || 0) > 0
  );

  const subtotal = roundToDecimals(
    lineItems.reduce((s, i) => s + Number(i.lineTotal || 0), 0),
    decimals
  );
  const clampedTotalDiscount = Math.min(subtotal, Math.max(0, Number(opts.totalDiscountINR || 0)));

  // 1. Compute per-line discounts
  const lineOfferAlloc = new Array<number>(lineItems.length).fill(0);
  if (useLineAlloc) {
    let remainingOfferBudget = Math.min(
      clampedTotalDiscount,
      Math.max(0, Number(opts.offerDiscountINR || 0))
    );
    for (const alloc of opts.offerAllocations || []) {
      if (remainingOfferBudget <= 0) break;
      let toAssign = Math.min(remainingOfferBudget, Math.max(0, Number(alloc.discountINR || 0)));
      if (toAssign <= 0) continue;

      for (let i = 0; i < lineItems.length && toAssign > 0; i++) {
        const item = lineItems[i];
        const matchesId =
          alloc.menuItemId && item.menuItemId && String(item.menuItemId) === String(alloc.menuItemId);
        const matchesName = !alloc.menuItemId && alloc.name && item.name === alloc.name;
        if (!matchesId && !matchesName) continue;
        const cap = roundToDecimals(Math.max(0, item.lineTotal - lineOfferAlloc[i]), decimals);
        if (cap <= 0) continue;
        const take = Math.min(cap, toAssign);
        lineOfferAlloc[i] = roundToDecimals(lineOfferAlloc[i] + take, decimals);
        toAssign = roundToDecimals(toAssign - take, decimals);
        remainingOfferBudget = roundToDecimals(remainingOfferBudget - take, decimals);
      }

      if (toAssign > 0 && alloc.name) {
        for (let i = 0; i < lineItems.length && toAssign > 0; i++) {
          const item = lineItems[i];
          if (item.name !== alloc.name) continue;
          const cap = roundToDecimals(Math.max(0, item.lineTotal - lineOfferAlloc[i]), decimals);
          if (cap <= 0) continue;
          const take = Math.min(cap, toAssign);
          lineOfferAlloc[i] = roundToDecimals(lineOfferAlloc[i] + take, decimals);
          toAssign = roundToDecimals(toAssign - take, decimals);
          remainingOfferBudget = roundToDecimals(remainingOfferBudget - take, decimals);
        }
      }
    }
  }

  const assignedOfferTotal = roundToDecimals(
    lineOfferAlloc.reduce((s, d) => s + d, 0),
    decimals
  );
  const remainingPropDiscount = Math.max(
    0,
    roundToDecimals(clampedTotalDiscount - assignedOfferTotal, decimals)
  );
  const remainingSubtotal = lineItems.reduce(
    (s, item, idx) => s + Math.max(0, item.lineTotal - lineOfferAlloc[idx]),
    0
  );
  const propRatio =
    remainingSubtotal > 0 ? Math.min(1, remainingPropDiscount / remainingSubtotal) : 0;

  const lineDiscounts: number[] = [];
  const rateBuckets = new Map<
    number,
    { taxable: number; tax: number; compTotals: Map<string, { rate: number; amount: number }> }
  >();

  let netLinesTotal = 0;
  let taxableSubtotal = 0;
  let totalItemTax = 0;

  for (let i = 0; i < lineItems.length; i++) {
    const item = lineItems[i];
    const netBeforeProp = Math.max(0, Number(item.lineTotal || 0) - lineOfferAlloc[i]);
    const propDisc = netBeforeProp * propRatio;
    const totalLineDisc = Math.min(
      Number(item.lineTotal || 0),
      roundToDecimals(lineOfferAlloc[i] + propDisc, decimals)
    );
    lineDiscounts.push(totalLineDisc);

    const effectiveLine = Math.max(0, Number(item.lineTotal || 0) - (lineOfferAlloc[i] + propDisc));
    netLinesTotal += effectiveLine;

    const effectiveRate =
      baseFallbackTax.enabled && baseFallbackTax.mode !== 'NONE'
        ? Math.max(0, Math.min(100, Number(item.gstSlab ?? baseFallbackTax.defaultRate ?? 0)))
        : 0;
    const ratio = effectiveRate / 100;

    let taxable = 0;
    let lineTax = 0;

    if (effectiveRate <= 0) {
      taxable = roundToDecimals(effectiveLine, decimals);
      lineTax = 0;
    } else if (baseFallbackTax.pricingMode === 'EXCLUSIVE') {
      taxable = roundToDecimals(effectiveLine, decimals);
      lineTax = roundToDecimals(taxable * ratio, decimals);
    } else {
      taxable = roundToDecimals(effectiveLine / (1 + ratio), decimals);
      lineTax = roundToDecimals(effectiveLine - taxable, decimals);
    }

    taxableSubtotal = roundToDecimals(taxableSubtotal + taxable, decimals);
    totalItemTax = roundToDecimals(totalItemTax + lineTax, decimals);

    const splitComps = splitTaxAcrossComponents(lineTax, effectiveRate, baseFallbackTax, decimals);
    const existing = rateBuckets.get(effectiveRate) || {
      taxable: 0,
      tax: 0,
      compTotals: new Map<string, { rate: number; amount: number }>(),
    };
    existing.taxable = roundToDecimals(existing.taxable + taxable, decimals);
    existing.tax = roundToDecimals(existing.tax + lineTax, decimals);
    for (const c of splitComps) {
      const prev = existing.compTotals.get(c.name) || { rate: c.rate, amount: 0 };
      existing.compTotals.set(c.name, {
        rate: c.rate,
        amount: roundToDecimals(prev.amount + c.amount, decimals),
      });
    }
    rateBuckets.set(effectiveRate, existing);
  }

  // 2. Service Charge (if enabled)
  const netAfterDiscount = Math.max(0, roundToDecimals(subtotal - clampedTotalDiscount, decimals));
  const serviceChargeRate =
    baseFallbackTax.serviceChargeEnabled && Number(baseFallbackTax.serviceChargeRate || 0) > 0
      ? Number(baseFallbackTax.serviceChargeRate)
      : 0;

  let serviceChargeAmount = 0;
  let serviceChargeTax = 0;
  if (serviceChargeRate > 0 && netAfterDiscount > 0) {
    const baseForService =
      baseFallbackTax.pricingMode === 'INCLUSIVE' ? taxableSubtotal : netAfterDiscount;
    serviceChargeAmount = roundToDecimals(baseForService * (serviceChargeRate / 100), decimals);

    if (baseFallbackTax.enabled && baseFallbackTax.mode !== 'NONE' && baseFallbackTax.taxOnServiceCharge) {
      const scTaxRate = Math.max(0, Math.min(100, Number(baseFallbackTax.defaultRate || 0)));
      if (scTaxRate > 0) {
        serviceChargeTax = roundToDecimals(serviceChargeAmount * (scTaxRate / 100), decimals);
        const scComps = splitTaxAcrossComponents(
          serviceChargeTax,
          scTaxRate,
          baseFallbackTax,
          decimals
        );
        const existing = rateBuckets.get(scTaxRate) || {
          taxable: 0,
          tax: 0,
          compTotals: new Map<string, { rate: number; amount: number }>(),
        };
        existing.taxable = roundToDecimals(existing.taxable + serviceChargeAmount, decimals);
        existing.tax = roundToDecimals(existing.tax + serviceChargeTax, decimals);
        for (const c of scComps) {
          const prev = existing.compTotals.get(c.name) || { rate: c.rate, amount: 0 };
          existing.compTotals.set(c.name, {
            rate: c.rate,
            amount: roundToDecimals(prev.amount + c.amount, decimals),
          });
        }
        rateBuckets.set(scTaxRate, existing);
      }
    }
  }

  // 3. Build unified taxBreakup + backward-compatible gstBreakup
  const taxBreakup: TaxRateBreakup[] = [];
  const gstBreakup: GSTSlabBreakup[] = [];

  for (const [rate, bucket] of Array.from(rateBuckets.entries()).sort((a, b) => a[0] - b[0])) {
    const rateLabel =
      baseFallbackTax.rates.find((r) => Math.abs(r.rate - rate) < 0.001)?.label ||
      `${rate}% ${baseFallbackTax.taxLabel}`;
    const components: TaxComponentAmount[] = Array.from(bucket.compTotals.entries()).map(
      ([name, val]) => ({
        name,
        rate: val.rate,
        amount: val.amount,
      })
    );
    const total = roundToDecimals(bucket.taxable + bucket.tax, decimals);

    taxBreakup.push({
      rate,
      label: rateLabel,
      taxableAmount: bucket.taxable,
      taxAmount: bucket.tax,
      components,
      total,
    });

    const cgstAmt =
      components.length >= 2
        ? components[0].amount
        : roundToDecimals(bucket.tax, decimals);
    const sgstAmt =
      components.length >= 2
        ? roundToDecimals(
            components.slice(1).reduce((s, c) => s + c.amount, 0),
            decimals
          )
        : 0;

    gstBreakup.push({
      slab: rate as 0 | 5 | 12 | 18,
      taxableAmount: bucket.taxable,
      cgst: cgstAmt,
      sgst: sgstAmt,
      total,
    });
  }

  const totalTax = roundToDecimals(totalItemTax + serviceChargeTax, decimals);
  const rawGrandTotal =
    baseFallbackTax.pricingMode === 'EXCLUSIVE'
      ? roundToDecimals(netAfterDiscount + totalItemTax + serviceChargeAmount + serviceChargeTax, decimals)
      : roundToDecimals(netAfterDiscount + serviceChargeAmount + serviceChargeTax, decimals);

  const grandTotal = roundMoney(rawGrandTotal, currencyCode, baseFallbackTax.roundingMode);
  const roundOff = roundToDecimals(grandTotal - rawGrandTotal, decimals);

  return {
    currencyCode,
    currencySymbol: CURRENCY_CATALOG[currencyCode]?.symbol || `${currencyCode} `,
    taxConfig: baseFallbackTax,
    lineDiscounts,
    taxBreakup,
    gstBreakup,
    taxableSubtotal,
    totalTax,
    serviceChargeRate,
    serviceChargeAmount,
    serviceChargeTax,
    rawGrandTotal,
    grandTotal,
    roundOff,
  };
}
