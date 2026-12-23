export interface MobileTaxConfig {
    mode?: string;
    pricingMode?: 'INCLUSIVE' | 'EXCLUSIVE';
    taxLabel?: string;
    taxIdLabel?: string;
    secondaryRegLabel?: string;
    defaultRate?: number;
    components?: Array<{ id?: string; name: string; sharePercent: number }>;
}

const CURRENCY_SYMBOLS: Record<string, string> = {
    INR: '₹',
    USD: '$',
    EUR: '€',
    GBP: '£',
    AED: 'AED ',
    SAR: 'SAR ',
    QAR: 'QAR ',
    BHD: 'BHD ',
    KWD: 'KWD ',
    OMR: 'OMR ',
    SGD: 'S$',
    AUD: 'A$',
    CAD: 'C$',
    JPY: '¥',
    MYR: 'RM',
    THB: '฿',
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
];

let activeCurrencyCode = 'INR';
let activeCurrencySymbol = '₹';
let activeLocale = 'en-IN';
let activeDecimals = 2;
let activeTimezone = 'Asia/Kolkata';
let activeCountryCode = 'IN';
let activeTaxConfig: MobileTaxConfig = {
    mode: 'INDIA_GST',
    pricingMode: 'INCLUSIVE',
    taxLabel: 'GST',
    taxIdLabel: 'GSTIN',
    secondaryRegLabel: 'FSSAI',
    defaultRate: 5,
    components: [
        { id: 'cgst', name: 'CGST', sharePercent: 50 },
        { id: 'sgst', name: 'SGST', sharePercent: 50 },
    ],
};

export function setMobileCurrencyFormat(opts?: {
    currencyCode?: string;
    currencySymbol?: string;
    locale?: string;
    decimals?: number;
    timezone?: string;
    countryCode?: string;
    taxConfig?: MobileTaxConfig;
}) {
    if (!opts) return;
    if (opts.currencyCode) {
        activeCurrencyCode = opts.currencyCode.trim().toUpperCase();
        activeCurrencySymbol =
            opts.currencySymbol || CURRENCY_SYMBOLS[activeCurrencyCode] || `${activeCurrencyCode} `;
    } else if (opts.currencySymbol) {
        activeCurrencySymbol = opts.currencySymbol;
    }
    if (opts.locale) activeLocale = opts.locale.trim();
    if (typeof opts.decimals === 'number' && Number.isFinite(opts.decimals)) {
        activeDecimals = opts.decimals;
    }
    if (opts.timezone) activeTimezone = opts.timezone.trim();
    if (opts.countryCode) activeCountryCode = opts.countryCode.trim().toUpperCase();
    if (opts.taxConfig) activeTaxConfig = { ...activeTaxConfig, ...opts.taxConfig };
}

export function getMobileCurrencyMeta() {
    return {
        currencyCode: activeCurrencyCode,
        currencySymbol: activeCurrencySymbol,
        locale: activeLocale,
        decimals: activeDecimals,
        timezone: activeTimezone,
        countryCode: activeCountryCode,
    };
}

export function getMobileCurrencySymbol(): string {
    return activeCurrencySymbol;
}

export function getMobileTaxConfig(): MobileTaxConfig {
    return activeTaxConfig;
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
        const sym = CURRENCY_SYMBOLS[code] || activeCurrencySymbol || `${code} `;
        return `${sym}${num.toFixed(dec)}`;
    }
}

export function formatOutletDate(
    date: Date | string | undefined | null,
    options?: Intl.DateTimeFormatOptions
): string {
    if (!date) return '';
    try {
        return new Date(date).toLocaleDateString(activeLocale || 'en-IN', {
            timeZone: activeTimezone || 'Asia/Kolkata',
            ...options,
        });
    } catch {
        return new Date(date).toLocaleDateString();
    }
}

export function formatOutletTime(
    date: Date | string | undefined | null,
    options?: Intl.DateTimeFormatOptions
): string {
    if (!date) return '';
    try {
        return new Date(date).toLocaleTimeString(activeLocale || 'en-IN', {
            timeZone: activeTimezone || 'Asia/Kolkata',
            hour: '2-digit',
            minute: '2-digit',
            ...options,
        });
    } catch {
        return new Date(date).toLocaleTimeString();
    }
}

export function formatOutletDateTime(date: Date | string | undefined | null): string {
    if (!date) return '';
    try {
        return new Date(date).toLocaleString(activeLocale || 'en-IN', {
            timeZone: activeTimezone || 'Asia/Kolkata',
        });
    } catch {
        return new Date(date).toLocaleString();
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
