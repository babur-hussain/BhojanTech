/**
 * In-memory Capabilities Store (Zustand) & Session Reset Registry
 * Loaded after login and on branch switches. NEVER persisted to MMKV/AsyncStorage.
 * If `/api/me/capabilities` returns 404 (older backend), switches cleanly to `legacyMode = true`.
 */

import { create } from 'zustand';
import { Endpoints } from '../constants/api';
import { api, ApiError } from '../services/api';
import { safeLogger } from './safeLogger';
import type { CapabilitiesResponse, CapabilityFlags } from './types';

export const EMPTY_CAPABILITY_FLAGS: CapabilityFlags = {
    loyaltyEnabled: false,
    couponsEnabled: false,
    rewardsEnabled: false,
    stampsEnabled: false,
    walletEnabled: false,
    giftCardsEnabled: false,
    messagingEnabled: false,
    consentCaptureEnabled: false,
};

export const EMPTY_THRESHOLDS: CapabilitiesResponse['thresholds'] = {
    redemptionOtpRequired: { points: null, walletINR: null },
    maxRedemptionPercent: 100,
    maxPointsRedeemedPerCustomerPerDay: null,
    pointsPerRupeeRedemption: 10,
    minimumRedemptionPoints: 0,
};

type ClearListener = () => void;
const _sessionClearListeners = new Set<ClearListener>();

/**
 * Register volatile in-memory loyalty/wallet/customer stores so logout and
 * branch switch purge every trace of customer, OTP, voucher, and gift card data.
 */
export function registerLoyaltySessionClearListener(listener: ClearListener): () => void {
    _sessionClearListeners.add(listener);
    return () => {
        _sessionClearListeners.delete(listener);
    };
}

export function clearAllLoyaltySessionState(): void {
    useCapabilitiesStore.getState().clearCapabilities();
    for (const listener of _sessionClearListeners) {
        try {
            listener();
        } catch (err) {
            safeLogger.warn('Error clearing loyalty session listener', {
                message: err instanceof Error ? err.message : String(err),
            });
        }
    }
}

interface CapabilitiesState {
    loaded: boolean;
    loading: boolean;
    legacyMode: boolean;
    apiCapabilityVersion: number;
    restaurantId: string | null;
    branchId: string | null;
    permissions: string[];
    flags: CapabilityFlags;
    thresholds: CapabilitiesResponse['thresholds'];
    lastError: string | null;

    loadCapabilities: (branchId?: string | null) => Promise<CapabilitiesResponse | null>;
    clearCapabilities: () => void;
    setCapabilitiesForTest: (partial: Partial<CapabilitiesState>) => void;
}

export const useCapabilitiesStore = create<CapabilitiesState>((set) => ({
    loaded: false,
    loading: false,
    legacyMode: false,
    apiCapabilityVersion: 0,
    restaurantId: null,
    branchId: null,
    permissions: [],
    flags: { ...EMPTY_CAPABILITY_FLAGS },
    thresholds: { ...EMPTY_THRESHOLDS },
    lastError: null,

    loadCapabilities: async (branchId?: string | null) => {
        set({ loading: true, lastError: null });
        try {
            const data = await api<CapabilitiesResponse>(Endpoints.ME_CAPABILITIES);
            set({
                loaded: true,
                loading: false,
                legacyMode: false,
                apiCapabilityVersion: data.apiCapabilityVersion ?? 1,
                restaurantId: data.restaurantId || null,
                branchId: branchId ?? data.branchId ?? null,
                permissions: Array.isArray(data.permissions) ? data.permissions : [],
                flags: {
                    ...EMPTY_CAPABILITY_FLAGS,
                    ...(data.flags || {}),
                },
                thresholds: {
                    ...EMPTY_THRESHOLDS,
                    ...(data.thresholds || {}),
                    redemptionOtpRequired: {
                        points: data.thresholds?.redemptionOtpRequired?.points ?? null,
                        walletINR: data.thresholds?.redemptionOtpRequired?.walletINR ?? null,
                    },
                },
                lastError: null,
            });
            return data;
        } catch (err: any) {
            if (err instanceof ApiError && err.status === 404) {
                safeLogger.info('Backend /api/me/capabilities missing (404); entering legacy compatibility mode');
                set({
                    loaded: true,
                    loading: false,
                    legacyMode: true,
                    apiCapabilityVersion: 0,
                    permissions: [],
                    flags: { ...EMPTY_CAPABILITY_FLAGS },
                    thresholds: { ...EMPTY_THRESHOLDS },
                    lastError: null,
                });
                return null;
            }
            const message = err instanceof Error ? err.message : 'Failed to load capabilities';
            safeLogger.warn('Capabilities fetch failed', { message });
            set({
                loading: false,
                lastError: message,
            });
            return null;
        }
    },

    clearCapabilities: () => {
        set({
            loaded: false,
            loading: false,
            legacyMode: false,
            apiCapabilityVersion: 0,
            restaurantId: null,
            branchId: null,
            permissions: [],
            flags: { ...EMPTY_CAPABILITY_FLAGS },
            thresholds: { ...EMPTY_THRESHOLDS },
            lastError: null,
        });
    },

    setCapabilitiesForTest: (partial) => set(partial),
}));
