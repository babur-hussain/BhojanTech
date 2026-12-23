let activeCurrencyCode = 'INR';
let activeLocale = 'en-IN';
let activeDecimals = 2;

export function setMobileCurrencyFormat(opts?: {
    currencyCode?: string;
    locale?: string;
    decimals?: number;
}) {
    if (!opts) return;
    if (opts.currencyCode) activeCurrencyCode = opts.currencyCode.trim().toUpperCase();
    if (opts.locale) activeLocale = opts.locale.trim();
    if (typeof opts.decimals === 'number' && Number.isFinite(opts.decimals)) {
        activeDecimals = opts.decimals;
    }
}

export function getMobileCurrencyMeta() {
    return { currencyCode: activeCurrencyCode, locale: activeLocale, decimals: activeDecimals };
}

/**
 * Currency formatter (supports any ISO 4217 currency; defaults to INR / en-IN).
 */
export function formatMoney(
    amount: number | undefined | null,
    opts?: { currencyCode?: string; locale?: string; decimals?: number }
): string {
    const num = typeof amount === 'number' && Number.isFinite(amount) ? amount : 0;
    const code = (opts?.currencyCode || activeCurrencyCode || 'INR').trim().toUpperCase();
    const locale = opts?.locale || activeLocale || (code === 'INR' ? 'en-IN' : 'en-US');
    const dec = opts?.decimals ?? activeDecimals ?? (code === 'JPY' || code === 'KRW' ? 0 : 2);
    try {
        return new Intl.NumberFormat(locale, {
            style: 'currency',
            currency: code,
            minimumFractionDigits: dec,
            maximumFractionDigits: dec,
        }).format(num);
    } catch {
        return `${code} ${num.toFixed(dec)}`;
    }
}

export function inrFormat(amount: number | undefined | null): string {
    return formatMoney(amount, { decimals: activeCurrencyCode === 'INR' ? 0 : activeDecimals });
}

/**
 * Short currency: ₹1.2L / $1.2M / ₹84.5K
 */
export function shortInr(amount: number | undefined | null): string {
    const num = typeof amount === 'number' && Number.isFinite(amount) ? amount : 0;
    const isInr = activeCurrencyCode === 'INR';
    if (isInr) {
        if (num >= 100000) return `${formatMoney(num / 100000, { decimals: 1 })}L`;
        if (num >= 1000) return `${formatMoney(num / 1000, { decimals: 1 })}K`;
        return formatMoney(Math.round(num), { decimals: 0 });
    }
    if (num >= 1000000) return `${formatMoney(num / 1000000, { decimals: 1 })}M`;
    if (num >= 1000) return `${formatMoney(num / 1000, { decimals: 1 })}K`;
    return formatMoney(num);
}

/**
 * Phone formatter preserving E.164 international numbers cleanly.
 */
export function formatPhoneIN(phone: string | undefined | null): string {
    const raw = (phone || '').trim();
    if (!raw) return '';
    if (raw.startsWith('+')) return raw;
    const digits = raw.replace(/\D/g, '');
    if (digits.length === 10) {
        return `+91 ${digits.slice(0, 5)} ${digits.slice(5)}`;
    }
    return raw;
}

/**
 * Percentage formatter: +12.4% / -3.2%
 */
export function pctFormat(value: number | undefined | null): string {
    const num = typeof value === 'number' && Number.isFinite(value) ? value : 0;
    const sign = num >= 0 ? '+' : '';
    return `${sign}${num.toFixed(1)}%`;
}

/**
 * Time ago (e.g., "just now", "5m ago", "2h ago")
 */
export function timeAgo(date: Date | string | undefined | null): string {
    if (!date) return '';
    const ts = new Date(date).getTime();
    if (!Number.isFinite(ts)) return '';
    const mins = Math.max(0, Math.floor((Date.now() - ts) / 60000));
    if (mins < 1) return 'just now';
    if (mins < 60) return `${mins}m ago`;
    if (mins < 1440) return `${Math.floor(mins / 60)}h ago`;
    return `${Math.floor(mins / 1440)}d ago`;
}
