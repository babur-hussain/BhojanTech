/**
 * Offline Support Service
 *
 * - Detects connectivity via @react-native-community/netinfo
 * - Caches safe operational data (menus, tables, customer read-only hints) in MMKV
 * - Blocks offline queueing/replay of loyalty, offer, wallet, gift card, consent, or approval mutations
 * - Never persists sensitive wallet, voucher, insights, consent, gift card, or OTP payloads in MMKV
 */

import NetInfo from '@react-native-community/netinfo';
import { MMKV } from 'react-native-mmkv';

interface SafeKVStore {
    getString: (key: string) => string | undefined;
    set: (key: string, value: string) => void;
    delete: (key: string) => void;
}

function createSafeStorage(): SafeKVStore {
    try {
        return new MMKV();
    } catch (err) {
        console.warn('[Offline] MMKV init failed; falling back to in-memory store:', err);
        const mem = new Map<string, string>();
        return {
            getString: (k) => mem.get(k),
            set: (k, v) => {
                mem.set(k, v);
            },
            delete: (k) => {
                mem.delete(k);
            },
        };
    }
}

const storage = createSafeStorage();

const OFFLINE_QUEUE_KEY = 'offline_action_queue';

export interface OfflineAction {
    id: string;
    endpoint: string;
    method: 'POST' | 'PUT' | 'PATCH' | 'DELETE';
    body: any;
    createdAt: number;
}

export class OfflineBlockedError extends Error {
    code = 'OFFLINE_ACTION_BLOCKED';
    constructor(message = 'This action requires an active connection and cannot be queued offline.') {
        super(message);
        this.name = 'OfflineBlockedError';
    }
}

const BLOCKED_OFFLINE_PREFIXES = [
    '/api/loyalty',
    '/api/coupons',
    '/api/rewards',
    '/api/vouchers',
    '/api/wallet',
    '/api/giftcards',
    '/api/billing/coupon',
    '/api/billing/coupons',
    '/api/billing/voucher',
    '/api/billing/rewards',
    '/api/billing/wallet',
];

const BLOCKED_OFFLINE_CUSTOMER_SUBPATHS = ['/consent', '/vouchers/issue'];

const BLOCKED_CACHE_KEY_SUBSTRINGS = [
    'wallet',
    'voucher',
    'insight',
    'consent',
    'otp',
    'giftcard',
];

let _queueSeq = 0;

/**
 * Generates collision-resistant queue IDs using WebCrypto UUID when available,
 * falling back to monotonic timestamp + counter + 32-bit hex suffix.
 */
export function generateOfflineId(prefix = 'q'): string {
    try {
        const gCrypto = (globalThis as any).crypto;
        if (gCrypto && typeof gCrypto.randomUUID === 'function') {
            return `${prefix}_${gCrypto.randomUUID()}`;
        }
        if (gCrypto && typeof gCrypto.getRandomValues === 'function') {
            const bytes = new Uint8Array(6);
            gCrypto.getRandomValues(bytes);
            const hex = Array.from(bytes)
                .map((b) => b.toString(16).padStart(2, '0'))
                .join('');
            _queueSeq = (_queueSeq + 1) % 1_000_000;
            return `${prefix}_${Date.now().toString(36)}_${_queueSeq.toString(36)}_${hex}`;
        }
    } catch {
        // Fallback below
    }
    _queueSeq = (_queueSeq + 1) % 1_000_000;
    const entropy = Math.floor((Date.now() * 9301 + _queueSeq * 49297) % 0xffffffff)
        .toString(16)
        .padStart(8, '0');
    return `${prefix}_${Date.now().toString(36)}_${_queueSeq.toString(36)}_${entropy}`;
}

export function isBlockedOfflineEndpoint(endpoint: string): boolean {
    const clean = String(endpoint || '').split('?')[0].toLowerCase();
    if (BLOCKED_OFFLINE_PREFIXES.some((prefix) => clean.startsWith(prefix))) {
        return true;
    }
    if (
        clean.startsWith('/api/customers') &&
        BLOCKED_OFFLINE_CUSTOMER_SUBPATHS.some((sub) => clean.includes(sub))
    ) {
        return true;
    }
    return false;
}

/**
 * Returns true if a payment/order payload carries any loyalty redemption,
 * coupon, voucher, wallet spend, referral, tier discount, or consent field.
 */
export function containsLoyaltyOrOfferIntent(body: any): boolean {
    if (!body || typeof body !== 'object') return false;
    if (Number(body.redeemPoints || 0) > 0) return true;
    if (typeof body.pointsOtpToken === 'string' && body.pointsOtpToken.trim().length > 0) {
        return true;
    }
    if (typeof body.couponCode === 'string' && body.couponCode.trim().length > 0) return true;
    if (typeof body.voucherCode === 'string' && body.voucherCode.trim().length > 0) return true;
    if (Number(body.walletAmountINR || 0) > 0) return true;
    if (typeof body.walletOtpToken === 'string' && body.walletOtpToken.trim().length > 0) {
        return true;
    }
    if (body.applyTierDiscount === true) return true;
    if (body.removeAutoCoupon === true) return true;
    if (typeof body.referralCode === 'string' && body.referralCode.trim().length > 0) return true;
    if (body.consent && typeof body.consent === 'object') return true;
    return false;
}

export function canEnqueueOfflineAction(endpoint: string, body: any): {
    allowed: boolean;
    reason?: string;
} {
    if (isBlockedOfflineEndpoint(endpoint)) {
        return {
            allowed: false,
            reason: 'Loyalty, offer, wallet, gift card, and consent actions require an online connection.',
        };
    }
    if (containsLoyaltyOrOfferIntent(body)) {
        return {
            allowed: false,
            reason: 'Bills with loyalty points, coupons, vouchers, or wallet payments cannot be queued offline.',
        };
    }
    return { allowed: true };
}

// ─── MMKV Cache Helpers ─────────────────────────────────────────────────────

export function cacheSet(key: string, value: any) {
    const lowerKey = String(key || '').toLowerCase();
    if (
        lowerKey !== OFFLINE_QUEUE_KEY &&
        BLOCKED_CACHE_KEY_SUBSTRINGS.some((sub) => lowerKey.includes(sub))
    ) {
        throw new OfflineBlockedError(`Refusing to persist sensitive key "${key}" to MMKV.`);
    }
    try {
        storage.set(key, JSON.stringify(value));
    } catch { }
}

export function cacheGet<T = any>(key: string): T | null {
    try {
        const raw = storage.getString(key);
        return raw ? JSON.parse(raw) : null;
    } catch {
        return null;
    }
}

export interface CachedCustomerHint {
    name?: string;
    tier?: string;
    loyaltyPoints?: number;
    cachedAt: number;
    isCachedHint: true;
    staleLabel: string;
}

export function cacheCustomerHint(
    phoneLast4OrKey: string,
    hint: { name?: string; tier?: string; loyaltyPoints?: number },
) {
    const payload: CachedCustomerHint = {
        name: hint.name,
        tier: hint.tier,
        loyaltyPoints: hint.loyaltyPoints,
        cachedAt: Date.now(),
        isCachedHint: true,
        staleLabel: 'Cached hint — balances may be outdated while offline',
    };
    cacheSet(`customer_hint_${phoneLast4OrKey}`, payload);
}

export function getCachedCustomerHint(phoneLast4OrKey: string): CachedCustomerHint | null {
    return cacheGet<CachedCustomerHint>(`customer_hint_${phoneLast4OrKey}`);
}

// ─── Offline Action Queue ───────────────────────────────────────────────────

export function enqueueAction(action: Omit<OfflineAction, 'id' | 'createdAt'>) {
    const check = canEnqueueOfflineAction(action.endpoint, action.body);
    if (!check.allowed) {
        throw new OfflineBlockedError(check.reason);
    }
    const queue = getQueue();
    queue.push({
        ...action,
        id: generateOfflineId('offline'),
        createdAt: Date.now(),
    });
    cacheSet(OFFLINE_QUEUE_KEY, queue);
}

export function getQueue(): OfflineAction[] {
    return cacheGet<OfflineAction[]>(OFFLINE_QUEUE_KEY) || [];
}

export function clearQueue() {
    cacheSet(OFFLINE_QUEUE_KEY, []);
}

export async function syncQueue(apiFn: (endpoint: string, options: any) => Promise<any>) {
    const queue = getQueue();
    if (queue.length === 0) return { synced: 0, dropped: 0, remaining: 0 };

    const failed: OfflineAction[] = [];
    let synced = 0;
    let dropped = 0;
    for (const action of queue) {
        // Hard guard: never replay money-moving/loyalty/offer payloads even if injected into storage
        const check = canEnqueueOfflineAction(action.endpoint, action.body);
        if (!check.allowed) {
            dropped += 1;
            continue;
        }
        try {
            await apiFn(action.endpoint, { method: action.method, body: action.body });
            synced += 1;
        } catch {
            failed.push(action);
        }
    }
    cacheSet(OFFLINE_QUEUE_KEY, failed);
    return { synced, dropped, remaining: failed.length };
}

// ─── Connectivity Listener ──────────────────────────────────────────────────

let isConnected = true;

export function getIsConnected() {
    return isConnected;
}

export function setupConnectivityListener(onChange: (connected: boolean) => void) {
    return NetInfo.addEventListener((state) => {
        const connected = state.isConnected ?? true;
        isConnected = connected;
        onChange(connected);
    });
}
