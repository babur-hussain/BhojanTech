import {
  formatCurrencyAmount,
  formatShortCurrency,
  getCurrencyMeta,
  roundMoney,
  type RoundingMode,
} from '@restaurant/types';

export interface ActiveCurrencyConfig {
  currencyCode: string;
  currencySymbol: string;
  locale: string;
  decimals: 0 | 2 | 3;
  timezone: string;
  shortScale: 'INDIAN' | 'WESTERN';
  roundingMode: RoundingMode;
}

let activeFormat: ActiveCurrencyConfig = {
  currencyCode: 'INR',
  currencySymbol: '₹',
  locale: 'en-IN',
  decimals: 2,
  timezone: 'Asia/Kolkata',
  shortScale: 'INDIAN',
  roundingMode: 'HALF_UP',
};

export function setActiveCurrencyFormat(next: Partial<ActiveCurrencyConfig>): void {
  const code = (next.currencyCode || activeFormat.currencyCode || 'INR').trim().toUpperCase();
  const meta = getCurrencyMeta(code);
  activeFormat = {
    currencyCode: meta.code,
    currencySymbol: next.currencyCode ? meta.symbol : (next.currencySymbol || meta.symbol),
    locale: next.locale || meta.locale || 'en-IN',
    decimals: next.decimals ?? meta.decimals,
    timezone: next.timezone || activeFormat.timezone || 'Asia/Kolkata',
    shortScale: next.shortScale || meta.shortScale,
    roundingMode: next.roundingMode || activeFormat.roundingMode || 'HALF_UP',
  };
}

export function getActiveCurrencyFormat(): ActiveCurrencyConfig {
  return activeFormat;
}

export function getActiveCurrencySymbol(): string {
  return activeFormat.currencySymbol;
}

export function getActiveCurrencyCode(): string {
  return activeFormat.currencyCode;
}

export function formatMoney(
  n: number,
  opts?: { decimals?: number; currencyCode?: string; locale?: string; showCode?: boolean }
): string {
  const code = opts?.currencyCode || activeFormat.currencyCode;
  const meta = getCurrencyMeta(code);
  const dec =
    opts?.decimals !== undefined
      ? (meta.decimals === 0 ? 0 : opts.decimals)
      : meta.decimals;
  return formatCurrencyAmount(Number(n) || 0, code, {
    decimals: dec,
    locale: opts?.locale || (code === activeFormat.currencyCode ? activeFormat.locale : meta.locale),
    showCode: opts?.showCode,
  });
}

export function shortMoney(n: number, currencyCode?: string): string {
  return formatShortCurrency(Number(n) || 0, currencyCode || activeFormat.currencyCode);
}

export function roundOutletMoney(n: number): number {
  return roundMoney(Number(n) || 0, activeFormat.currencyCode, activeFormat.roundingMode);
}

export function formatOutletDate(
  date: Date | string | number,
  options?: Intl.DateTimeFormatOptions
): string {
  try {
    const d = date instanceof Date ? date : new Date(date);
    if (Number.isNaN(d.getTime())) return '—';
    return new Intl.DateTimeFormat(activeFormat.locale, {
      timeZone: activeFormat.timezone,
      dateStyle: 'medium',
      ...options,
    }).format(d);
  } catch {
    return new Date(date).toLocaleDateString();
  }
}

export function formatOutletDateTime(
  date: Date | string | number,
  options?: Intl.DateTimeFormatOptions
): string {
  try {
    const d = date instanceof Date ? date : new Date(date);
    if (Number.isNaN(d.getTime())) return '—';
    return new Intl.DateTimeFormat(activeFormat.locale, {
      timeZone: activeFormat.timezone,
      dateStyle: 'short',
      timeStyle: 'short',
      ...options,
    }).format(d);
  } catch {
    return new Date(date).toLocaleString();
  }
}

/** Outlet-aware currency formatter (backward-compatible signature) */
export const inrFormat = (n: number, decimals = 0) =>
  formatMoney(n, { decimals: activeFormat.decimals === 0 ? 0 : decimals });

export const pctFormat = (n: number) => (n > 0 ? '+' : '') + n.toFixed(1) + '%';

/** Outlet-aware compact currency formatter (backward-compatible signature) */
export const shortInr = (n: number) => shortMoney(n);
