export interface OutletTaxConfig {
  enabled?: boolean;
  mode?: string;
  pricingMode?: 'INCLUSIVE' | 'EXCLUSIVE';
  taxLabel?: string;
  taxIdLabel?: string;
  defaultRate?: number;
  serviceChargeEnabled?: boolean;
  serviceChargeRate?: number;
  taxOnServiceCharge?: boolean;
}

export interface OutletContextInfo {
  currencyCode: string;
  currencySymbol: string;
  locale: string;
  timezone: string;
  countryCode: string;
  decimals: number;
  taxConfig: OutletTaxConfig;
}

export const DEFAULT_OUTLET_CONTEXT: OutletContextInfo = {
  currencyCode: 'INR',
  currencySymbol: '₹',
  locale: 'en-IN',
  timezone: 'Asia/Kolkata',
  countryCode: 'IN',
  decimals: 2,
  taxConfig: {
    enabled: true,
    mode: 'INDIA_GST',
    pricingMode: 'INCLUSIVE',
    taxLabel: 'GST',
    taxIdLabel: 'GSTIN',
    defaultRate: 5,
    serviceChargeEnabled: false,
    serviceChargeRate: 0,
    taxOnServiceCharge: false,
  },
};

const CURRENCY_DECIMALS: Record<string, number> = {
  JPY: 0,
  KRW: 0,
  VND: 0,
  IDR: 0,
  BHD: 3,
  KWD: 3,
  OMR: 3,
  JOD: 3,
};

const DEFAULT_DIAL_BY_COUNTRY: Record<string, string> = {
  IN: '+91',
  US: '+1',
  CA: '+1',
  GB: '+44',
  UK: '+44',
  AE: '+971',
  SA: '+966',
  QA: '+974',
  BH: '+973',
  KW: '+965',
  OM: '+968',
  SG: '+65',
  AU: '+61',
  NZ: '+64',
  JP: '+81',
  DE: '+49',
  FR: '+33',
  IT: '+39',
  ES: '+34',
  NL: '+31',
  MY: '+60',
  TH: '+66',
  ID: '+62',
  PH: '+63',
  ZA: '+27',
  NG: '+234',
};

export const COUNTRY_DIAL_OPTIONS = [
  { code: '+91', label: '🇮🇳 +91' },
  { code: '+1', label: '🇺🇸 +1' },
  { code: '+44', label: '🇬🇧 +44' },
  { code: '+971', label: '🇦🇪 +971' },
  { code: '+966', label: '🇸🇦 +966' },
  { code: '+65', label: '🇸🇬 +65' },
  { code: '+61', label: '🇦🇺 +61' },
  { code: '+81', label: '🇯🇵 +81' },
  { code: '+49', label: '🇩🇪 +49' },
  { code: '+33', label: '🇫🇷 +33' },
  { code: '+974', label: '🇶🇦 +974' },
  { code: '+973', label: '🇧🇭 +973' },
  { code: '+965', label: '🇰🇼 +965' },
  { code: '+968', label: '🇴🇲 +968' },
  { code: '+60', label: '🇲🇾 +60' },
  { code: '+66', label: '🇹🇭 +66' },
  { code: '+62', label: '🇮🇩 +62' },
  { code: '+63', label: '🇵🇭 +63' },
  { code: '+27', label: '🇿🇦 +27' },
  { code: '+234', label: '🇳🇬 +234' },
];

export function getDefaultDialCode(countryCode?: string | null): string {
  const cc = (countryCode || 'IN').trim().toUpperCase();
  return DEFAULT_DIAL_BY_COUNTRY[cc] || '+91';
}

export function getCurrencyDecimals(currencyCode?: string, fallback?: number): number {
  if (typeof fallback === 'number' && Number.isFinite(fallback)) return fallback;
  const code = (currencyCode || 'INR').trim().toUpperCase();
  return CURRENCY_DECIMALS[code] ?? 2;
}

export function formatMoney(
  amount: number | undefined | null,
  ctx?: Partial<OutletContextInfo> | null,
  opts?: { decimals?: number }
): string {
  const val = Number.isFinite(Number(amount)) ? Number(amount) : 0;
  const code = (ctx?.currencyCode || 'INR').trim().toUpperCase();
  const locale = ctx?.locale || (code === 'INR' ? 'en-IN' : 'en-US');
  const decimals = opts?.decimals ?? getCurrencyDecimals(code, ctx?.decimals);

  try {
    return new Intl.NumberFormat(locale, {
      style: 'currency',
      currency: code,
      minimumFractionDigits: decimals,
      maximumFractionDigits: decimals,
    }).format(val);
  } catch {
    const sym = ctx?.currencySymbol || `${code} `;
    return `${sym}${val.toFixed(decimals)}`;
  }
}

let activeOutletCtx: OutletContextInfo = DEFAULT_OUTLET_CONTEXT;

export function setActiveOutletContext(ctx: OutletContextInfo) {
  activeOutletCtx = ctx;
}

export function getActiveOutletContext(): OutletContextInfo {
  return activeOutletCtx;
}

export function formatActiveMoney(amount: number | undefined | null, opts?: { decimals?: number }): string {
  return formatMoney(amount, activeOutletCtx, opts);
}

export function computeCartFinancials(
  items: Array<{ price: number; quantity: number; gstSlab?: number }>,
  ctx: OutletContextInfo = activeOutletCtx
) {
  const decimals = getCurrencyDecimals(ctx.currencyCode, ctx.decimals);
  const factor = Math.pow(10, decimals);
  const round = (n: number) => Math.round((n + Number.EPSILON) * factor) / factor;

  const tc = ctx.taxConfig || {};
  const enabled = tc.enabled !== false && tc.mode !== 'NONE';
  const pricingMode = tc.pricingMode || 'INCLUSIVE';
  const taxLabel = tc.taxLabel || (tc.mode === 'INDIA_GST' ? 'GST' : 'Tax');
  const defaultRate = Number(tc.defaultRate ?? 5);

  let subtotal = 0;
  let taxableBase = 0;
  let itemTax = 0;

  for (const item of items) {
    const line = Number(item.price || 0) * Number(item.quantity || 0);
    subtotal += line;
    const rate = enabled ? Math.max(0, Number(item.gstSlab ?? defaultRate)) : 0;
    if (rate <= 0) {
      taxableBase += line;
    } else if (pricingMode === 'EXCLUSIVE') {
      taxableBase += line;
      itemTax += line * (rate / 100);
    } else {
      const base = line / (1 + rate / 100);
      taxableBase += base;
      itemTax += line - base;
    }
  }

  subtotal = round(subtotal);
  taxableBase = round(taxableBase);
  itemTax = round(itemTax);

  const scRate = tc.serviceChargeEnabled && Number(tc.serviceChargeRate || 0) > 0
    ? Number(tc.serviceChargeRate)
    : 0;
  const scBase = pricingMode === 'INCLUSIVE' ? taxableBase : subtotal;
  const serviceCharge = scRate > 0 ? round(scBase * (scRate / 100)) : 0;
  const scTax =
    enabled && tc.taxOnServiceCharge && serviceCharge > 0 && defaultRate > 0
      ? round(serviceCharge * (defaultRate / 100))
      : 0;

  const totalTax = round(itemTax + scTax);
  const grandTotal =
    pricingMode === 'EXCLUSIVE'
      ? round(subtotal + totalTax + serviceCharge)
      : round(subtotal + serviceCharge + scTax);

  return {
    subtotal,
    taxAmount: totalTax,
    addedTaxAmount: pricingMode === 'EXCLUSIVE' ? totalTax : scTax,
    serviceCharge,
    grandTotal,
    taxLabel,
    isExclusive: pricingMode === 'EXCLUSIVE',
    pricingMode,
    enabled,
  };
}
