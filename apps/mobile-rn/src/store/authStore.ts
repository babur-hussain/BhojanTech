import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Keychain from 'react-native-keychain';
import { create } from 'zustand';
import { UserRole } from '../types';
import { registerAuthHandlers, setAuthToken, setRefreshToken } from '../services/api';
import { connectSocket, disconnectSocket, registerSocketAuthExpiredHandler } from '../services/socket';
import { useBranchStore } from './branchStore';
import { usePrintBridgeStore } from './printBridgeStore';
import {
    clearAllLoyaltySessionState,
    registerCapabilitiesUnauthorizedHandler,
    useCapabilitiesStore,
} from '../loyalty/capabilitiesStore';

const AUTH_STORAGE_KEY = '@bhojantech/auth_session';
const AUTH_KEYCHAIN_SERVICE = 'com.bhojantech.auth_tokens';

export interface AuthUser {
    id: string;
    role: UserRole;
    restaurantId?: string;
    branchId?: string;
    accessibleBranches?: string[];
    name?: string;
    email?: string;
    phoneNumber?: string;
    selectedBranchId?: string | null;
    posSendToKitchen?: boolean;
    permissions?: string[];
}

interface StoredSession {
    user: AuthUser;
    token: string;
    refreshToken?: string | null;
}

interface AuthState {
    user: AuthUser | null;
    token: string | null;
    refreshToken: string | null;
    isInitializing: boolean;
    isLoading: boolean;
    isAuthenticated: boolean;

    setAuth: (user: AuthUser, token: string, refreshToken?: string) => void;
    hydrateFromStorage: () => Promise<StoredSession | null>;
    logout: () => void;
    setLoading: (loading: boolean) => void;
    setInitializing: (initializing: boolean) => void;
    updateUserPreferences: (partial: Partial<AuthUser>) => void;

    // Helpers
    isOwnerOrManager: () => boolean;
    isWaiter: () => boolean;
    isKitchen: () => boolean;
}

async function persistSession(session: StoredSession | null) {
    try {
        if (session) {
            await Keychain.setGenericPassword(
                session.user.id || 'session',
                JSON.stringify({
                    token: session.token,
                    refreshToken: session.refreshToken || null,
                }),
                {
                    service: AUTH_KEYCHAIN_SERVICE,
                    accessible: Keychain.ACCESSIBLE.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY,
                },
            );
            // Store non-secret user metadata only in AsyncStorage; never write tokens in plaintext storage.
            await AsyncStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify({ user: session.user }));
        } else {
            await Promise.all([
                Keychain.resetGenericPassword({ service: AUTH_KEYCHAIN_SERVICE }).catch(() => {}),
                AsyncStorage.removeItem(AUTH_STORAGE_KEY),
            ]);
        }
    } catch {
        // Non-fatal storage error
    }
}

async function readTokensFromKeychain(): Promise<{ token: string; refreshToken: string | null } | null> {
    try {
        const creds = await Keychain.getGenericPassword({ service: AUTH_KEYCHAIN_SERVICE });
        if (!creds || !creds.password) return null;
        const parsed = JSON.parse(creds.password) as { token?: string; refreshToken?: string | null };
        if (!parsed?.token) return null;
        return {
            token: parsed.token,
            refreshToken: parsed.refreshToken || null,
        };
    } catch {
        return null;
    }
}

export const useAuthStore = create<AuthState>((set, get) => {
    registerCapabilitiesUnauthorizedHandler(() => {
        get().logout();
    });
    if (typeof registerSocketAuthExpiredHandler === 'function') {
        registerSocketAuthExpiredHandler(() => {
            get().logout();
        });
    }
    registerAuthHandlers({
        onTokensRefreshed: (nextToken, nextRefreshToken, updatedUser) => {
            const currentUser = get().user;
            const mergedUser = updatedUser ? { ...currentUser, ...updatedUser } : currentUser;
            setAuthToken(nextToken);
            setRefreshToken(nextRefreshToken || null);
            if (mergedUser) {
                persistSession({
                    user: mergedUser,
                    token: nextToken,
                    refreshToken: nextRefreshToken || null,
                });
                if (mergedUser.restaurantId) {
                    connectSocket(nextToken, mergedUser.restaurantId);
                }
            }
            set({
                user: mergedUser,
                token: nextToken,
                refreshToken: nextRefreshToken || null,
            });
        },
        onAuthExpired: () => {
            get().logout();
        },
    });

    return {
        user: null,
        token: null,
        refreshToken: null,
        isInitializing: true,
        isLoading: false,
        isAuthenticated: false,

        setAuth: (user, token, refreshToken) => {
            setAuthToken(token);
            setRefreshToken(refreshToken || null);
            const branchStore = useBranchStore.getState();
            const initialBranch = user.selectedBranchId || user.branchId || null;
            if (initialBranch) {
                branchStore.initFromServer(initialBranch);
            }
            if (user.restaurantId) {
                connectSocket(token, user.restaurantId, initialBranch);
                branchStore.fetchBranches();
                useCapabilitiesStore.getState().loadCapabilities(initialBranch);
                usePrintBridgeStore.getState().initialize();
            }
            persistSession({ user, token, refreshToken: refreshToken || null });
            set({
                user,
                token,
                refreshToken: refreshToken || null,
                isAuthenticated: true,
                isLoading: false,
                isInitializing: false,
            });
        },

        hydrateFromStorage: async () => {
            try {
                const [raw, keychainTokens] = await Promise.all([
                    AsyncStorage.getItem(AUTH_STORAGE_KEY),
                    readTokensFromKeychain(),
                ]);
                if (!raw) return null;
                const parsed = JSON.parse(raw) as Partial<StoredSession>;
                if (!parsed?.user) return null;

                let token = keychainTokens?.token || null;
                let refreshToken = keychainTokens?.refreshToken || null;

                // One-time transparent migration from legacy AsyncStorage token payload into OS Keychain/Keystore
                if (parsed.token) {
                    token = token || parsed.token;
                    refreshToken = refreshToken ?? parsed.refreshToken ?? null;
                    await persistSession({
                        user: parsed.user,
                        token,
                        refreshToken,
                    });
                }

                if (!token) return null;

                const session: StoredSession = {
                    user: parsed.user,
                    token,
                    refreshToken,
                };
                setAuthToken(session.token);
                setRefreshToken(session.refreshToken || null);
                if (session.user.restaurantId) {
                    connectSocket(session.token, session.user.restaurantId);
                }
                set({
                    user: session.user,
                    token: session.token,
                    refreshToken: session.refreshToken || null,
                    isAuthenticated: true,
                });
                useCapabilitiesStore
                    .getState()
                    .loadCapabilities(session.user.selectedBranchId || session.user.branchId || null);
                usePrintBridgeStore.getState().initialize();
                return session;
            } catch {
                return null;
            }
        },

        logout: () => {
            setAuthToken(null);
            setRefreshToken(null);
            disconnectSocket();
            useBranchStore.getState().clearBranches();
            usePrintBridgeStore.getState().clearSession();
            clearAllLoyaltySessionState();
            persistSession(null);
            set({
                user: null,
                token: null,
                refreshToken: null,
                isAuthenticated: false,
                isLoading: false,
                isInitializing: false,
            });
        },

        setLoading: (loading) => set({ isLoading: loading }),
        setInitializing: (initializing) => set({ isInitializing: initializing }),
        updateUserPreferences: (partial) => {
            const current = get().user;
            if (!current) return;
            const merged = { ...current, ...partial };
            const token = get().token;
            const refreshToken = get().refreshToken;
            if (token) {
                persistSession({ user: merged, token, refreshToken });
            }
            set({ user: merged });
        },

        isOwnerOrManager: () => {
            const role = get().user?.role;
            return (
                role === UserRole.SUPER_OWNER ||
                role === UserRole.OWNER ||
                role === UserRole.BRANCH_MANAGER ||
                role === UserRole.MANAGER
            );
        },
        isWaiter: () => get().user?.role === UserRole.WAITER,
        isKitchen: () => get().user?.role === UserRole.KITCHEN_STAFF,
    };
});
