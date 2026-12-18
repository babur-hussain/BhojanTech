/**
 * Safe Logger for Mobile Loyalty Module
 * Masks customer phones, OTPs, signed tokens, voucher codes, and gift card codes
 * before emitting to console/diagnostics.
 */

const SENSITIVE_KEY_RE =
    /^(phone|customerPhone|purchaserPhone|otp|code|voucherCode|couponCode|giftCardCode|walletOtpToken|pointsOtpToken|token|accessToken|refreshToken|authorization)$/i;

const INDIAN_PHONE_RE = /(?:\+?91[-\s]?)?[6-9]\d{9}/g;
const OTP_DIGITS_RE = /\b\d{6}\b/g;

export function maskPhoneSafe(phone: string): string {
    const digits = phone.replace(/\D/g, '');
    if (digits.length < 6) return '***';
    return `******${digits.slice(-4)}`;
}

function maskStringValue(str: string): string {
    let out = str.replace(INDIAN_PHONE_RE, (m) => maskPhoneSafe(m));
    out = out.replace(/eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g, '***JWT***');
    out = out.replace(OTP_DIGITS_RE, '******');
    return out;
}

export function redactSensitiveData(value: unknown, depth = 0): unknown {
    if (depth > 5) return '[MAX_DEPTH]';
    if (value === null || value === undefined) return value;
    if (typeof value === 'string') return maskStringValue(value);
    if (typeof value !== 'object') return value;
    if (Array.isArray(value)) {
        return value.map((item) => redactSensitiveData(item, depth + 1));
    }
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
        if (SENSITIVE_KEY_RE.test(k)) {
            if (typeof v === 'string' && /phone/i.test(k)) {
                out[k] = maskPhoneSafe(v);
            } else {
                out[k] = '***REDACTED***';
            }
        } else {
            out[k] = redactSensitiveData(v, depth + 1);
        }
    }
    return out;
}

export const safeLogger = {
    info(message: string, meta?: unknown) {
        if (meta !== undefined) {
            console.log(`[Loyalty] ${maskStringValue(message)}`, redactSensitiveData(meta));
        } else {
            console.log(`[Loyalty] ${maskStringValue(message)}`);
        }
    },
    warn(message: string, meta?: unknown) {
        if (meta !== undefined) {
            console.warn(`[Loyalty] ${maskStringValue(message)}`, redactSensitiveData(meta));
        } else {
            console.warn(`[Loyalty] ${maskStringValue(message)}`);
        }
    },
    error(message: string, meta?: unknown) {
        if (meta !== undefined) {
            console.error(`[Loyalty] ${maskStringValue(message)}`, redactSensitiveData(meta));
        } else {
            console.error(`[Loyalty] ${maskStringValue(message)}`);
        }
    },
};
