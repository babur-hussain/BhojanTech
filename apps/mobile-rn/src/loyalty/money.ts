/**
 * Money & Input Sanitization Helpers
 * Wraps the existing currency formatters (`src/utils/formatters.ts`).
 * Never calculates discounts, taxes, caps, or loyalty earn amounts on device.
 */

import { formatMoney, getMobileCurrencyMeta, inrFormat } from '../utils/formatters';

export function formatRupees(amount: number | undefined | null): string {
    return inrFormat(amount);
}

export function formatRupeesExact(amount: number | undefined | null): string {
    const num = typeof amount === 'number' && Number.isFinite(amount) ? amount : 0;
    const { decimals } = getMobileCurrencyMeta();
    const factor = Math.pow(10, decimals);
    const rounded = Math.round(num * factor) / factor;
    if (Number.isInteger(rounded) && decimals !== 3) {
        return formatMoney(rounded, { decimals: 0 });
    }
    return formatMoney(rounded, { decimals });
}

export function formatSignedRupees(amount: number | undefined | null): string {
    const num = typeof amount === 'number' && Number.isFinite(amount) ? amount : 0;
    if (num < 0) return `-${inrFormat(Math.abs(num))}`;
    return inrFormat(num);
}

/**
 * Sanitizes points entry text into a non-negative integer string for intent state.
 * Clamping against server maxRedeemablePoints happens only with the server-returned bound.
 */
export function sanitizePointsInput(raw: string): string {
    return raw.replace(/\D/g, '').slice(0, 7);
}

/**
 * Sanitizes rupee amount text (up to 2 decimal places) without performing float arithmetic.
 */
export function sanitizeAmountInput(raw: string): string {
    const cleaned = raw.replace(/[^0-9.]/g, '');
    const parts = cleaned.split('.');
    if (parts.length <= 1) return cleaned;
    return `${parts[0]}.${parts.slice(1).join('').slice(0, 2)}`;
}

/**
 * Parses a positive number cleanly for API submission, returning undefined when empty/zero.
 */
export function parsePositiveNumber(raw: string | number | undefined | null): number | undefined {
    const num = typeof raw === 'number' ? raw : Number(raw);
    if (!Number.isFinite(num) || num <= 0) return undefined;
    return num;
}
