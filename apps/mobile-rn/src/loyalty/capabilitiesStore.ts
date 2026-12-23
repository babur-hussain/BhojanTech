/**
 * In-memory Capabilities Store (Zustand) & Session Reset Registry
 * Distinguishes:
 *   - IDLE: initial before login/load
 *   - LEGACY: 404 from /api/me/capabilities (older backend, legacy flow allowed)
 *   - LOADED: 200 authoritative flags & thresholds in memory
 *   - UNKNOWN: network error, timeout, or 5xx (retries with backoff, keeps last known in memory if any,
 *              otherwise hides all offer/loyalty/wallet panels while allowing plain billing without offers;
 *              NEVER falls back to client-side discount math)
 *   - AUTH_ERROR: 401 (delegates to existing auth flow, cancels retries)
 */

import { create } from 'zustand';
import { Endpoints } from '../constants/api';
import { api, ApiError } from '../services/api';
import { safeLogger } from './safeLogger';
import { DEFAULT_PROGRAM_NAME, formatProgramTitle } from './strings';
import type { CapabilitiesResponse, CapabilityFlags } from './types';
import { setMobileCurrencyFormat } from '../utils/formatters';

export type CapabilityStatus = 'IDLE' | 'LEGACY' | 'LOADED' | 'UNKNOWN' | 'AUTH_ERROR';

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

const MAX_RETRY_ATTEMPTS = 5;
const BASE_BACKOFF_MS = 1000;
const MAX_BACKOFF_MS = 30_000;

type ClearListener = () => void;
const _sessionClearListeners = new Set<ClearListener>();
let _retryTimer: ReturnType<typeof setTimeout> | null = null;
let _onUnauthorizedHandler: (() => void) | null = null;

export function registerCapabilitiesUnauthorizedHandler(handler: (() => void) | null): void {
    _onUnauthorizedHandler = handler;
}

function cancelScheduledRetry(): void {
    if (_retryTimer) {
        clearTimeout(_retryTimer);
        _retryTimer = null;
    }
}

export function registerLoyaltySessionClearListener(listener: ClearListener): () => void {
    _sessionClearListeners.add(listener);
    return () => {
        _sessionClearListeners.delete(listener);
    };
}

export function clearAllLoyaltySessionState(): void {
    cancelScheduledRetry();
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
    status: CapabilityStatus;
    loaded: boolean;
    hasLastKnown: boolean;
    loading: boolean;
    legacyMode: boolean;
    retryAttempt: number;
    apiCapabilityVersion: number;
    programName: string;
    restaurantId: string | null;
    branchId: string | null;
    permissions: string[];
    flags: CapabilityFlags;
    thresholds: CapabilitiesResponse['thresholds'];
    lastError: string | null;

    loadCapabilities: (
        branchId?: string | null,
        opts?: { retryAttempt?: number; skipScheduleRetry?: boolean },
    ) => Promise<CapabilitiesResponse | null>;
    clearCapabilities: () => void;
    setCapabilitiesForTest: (partial: Partial<CapabilitiesState>) => void;
}

export const useCapabilitiesStore = create<CapabilitiesState>((set, get) => ({
    status: 'IDLE',
    loaded: false,
    hasLastKnown: false,
    loading: false,
    legacyMode: false,
    retryAttempt: 0,
    apiCapabilityVersion: 0,
    programName: DEFAULT_PROGRAM_NAME,
    restaurantId: null,
    branchId: null,
    permissions: [],
    flags: { ...EMPTY_CAPABILITY_FLAGS },
    thresholds: { ...EMPTY_THRESHOLDS },
    lastError: null,

    loadCapabilities: async (
        branchId?: string | null,
        opts?: { retryAttempt?: number; skipScheduleRetry?: boolean },
    ) => {
        cancelScheduledRetry();
        const attempt = opts?.retryAttempt ?? 0;
        set({ loading: true, lastError: null });

        try {
            const data = await api<CapabilitiesResponse>(Endpoints.ME_CAPABILITIES, {
                timeoutMs: 10_000,
            });
            if (data.outletContext?.currencyCode) {
                setMobileCurrencyFormat({
                    currencyCode: data.outletContext.currencyCode,
                    currencySymbol: data.outletContext.currencySymbol,
                    locale: data.outletContext.locale,
                    decimals: data.outletContext.decimals,
                    timezone: data.outletContext.timezone,
                    countryCode: data.outletContext.countryCode,
                    taxConfig: data.outletContext.taxConfig,
                });
            }
            set({
                status: 'LOADED',
                loaded: true,
                hasLastKnown: true,
                loading: false,
                legacyMode: false,
                retryAttempt: 0,
                apiCapabilityVersion: data.apiCapabilityVersion ?? 1,
                programName: formatProgramTitle(data.programName),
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
            // 404 -> LEGACY backend without /me/capabilities
            if (err instanceof ApiError && err.status === 404) {
                safeLogger.info('Backend /api/me/capabilities missing (404); entering LEGACY mode');
                set({
                    status: 'LEGACY',
                    loaded: true,
                    hasLastKnown: false,
                    loading: false,
                    legacyMode: true,
                    retryAttempt: 0,
                    apiCapabilityVersion: 0,
                    programName: DEFAULT_PROGRAM_NAME,
                    permissions: [],
                    flags: { ...EMPTY_CAPABILITY_FLAGS },
                    thresholds: { ...EMPTY_THRESHOLDS },
                    lastError: null,
                });
                return null;
            }

            // 401 -> AUTH_ERROR; delegate to existing auth flow and never enter legacyMode
            if (err instanceof ApiError && err.status === 401) {
                safeLogger.warn('Capabilities returned 401 AUTH_ERROR');
                set({
                    status: 'AUTH_ERROR',
                    loaded: false,
                    loading: false,
                    legacyMode: false,
                    retryAttempt: 0,
                    lastError: err.message || 'Unauthorized',
                });
                _onUnauthorizedHandler?.();
                return null;
            }

            // Network error, timeout, or 5xx -> UNKNOWN (never fall back to client-side discount math)
            const cur = get();
            const message = err instanceof Error ? err.message : 'Failed to load capabilities';
            safeLogger.warn('Capabilities unavailable (UNKNOWN state)', {
                message,
                attempt,
                hasLastKnown: cur.hasLastKnown,
            });

            set({
                status: 'UNKNOWN',
                loaded: cur.hasLastKnown,
                loading: false,
                legacyMode: false,
                retryAttempt: attempt + 1,
                // Keep last known flags/thresholds/permissions in memory if any; otherwise all false
                flags: cur.hasLastKnown ? cur.flags : { ...EMPTY_CAPABILITY_FLAGS },
                thresholds: cur.hasLastKnown ? cur.thresholds : { ...EMPTY_THRESHOLDS },
                permissions: cur.hasLastKnown ? cur.permissions : [],
                lastError: message,
            });

            if (!opts?.skipScheduleRetry && attempt < MAX_RETRY_ATTEMPTS) {
                const delayMs = Math.min(MAX_BACKOFF_MS, BASE_BACKOFF_MS * Math.pow(2, attempt));
                _retryTimer = setTimeout(() => {
                    const stateNow = get();
                    if (stateNow.status === 'UNKNOWN') {
                        stateNow.loadCapabilities(branchId ?? stateNow.branchId, {
                            retryAttempt: attempt + 1,
                        });
                    }
                }, delayMs);
            }
            return null;
        }
    },

    clearCapabilities: () => {
        cancelScheduledRetry();
        set({
            status: 'IDLE',
            loaded: false,
            hasLastKnown: false,
            loading: false,
            legacyMode: false,
            retryAttempt: 0,
            apiCapabilityVersion: 0,
            programName: DEFAULT_PROGRAM_NAME,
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
