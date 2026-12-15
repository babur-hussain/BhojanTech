/**
 * Indian currency formatter: ₹1,23,456
 */
export function inrFormat(amount: number | undefined | null): string {
    const num = typeof amount === 'number' && Number.isFinite(amount) ? amount : 0;
    return '₹' + new Intl.NumberFormat('en-IN', {
        minimumFractionDigits: 0,
        maximumFractionDigits: 0,
    }).format(num);
}

/**
 * Short INR: ₹1.2L, ₹84.5K
 */
export function shortInr(amount: number | undefined | null): string {
    const num = typeof amount === 'number' && Number.isFinite(amount) ? amount : 0;
    if (num >= 100000) return `₹${(num / 100000).toFixed(1)}L`;
    if (num >= 1000) return `₹${(num / 1000).toFixed(1)}K`;
    return `₹${Math.round(num)}`;
}

/**
 * Indian phone number formatter: +91 98765 43210
 */
export function formatPhoneIN(phone: string | undefined | null): string {
    const raw = phone || '';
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
