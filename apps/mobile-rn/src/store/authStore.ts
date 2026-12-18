import AsyncStorage from '@react-native-async-storage/async-storage';
import { create } from 'zustand';
import { UserRole } from '../types';
import { registerAuthHandlers, setAuthToken, setRefreshToken } from '../services/api';
import { connectSocket, disconnectSocket } from '../services/socket';
import { useBranchStore } from './branchStore';
import {
    clearAllLoyaltySessionState,
    registerCapabilitiesUnauthorizedHandler,
    useCapabilitiesStore,
} from '../loyalty/capabilitiesStore';

const AUTH_STORAGE_KEY = '@bhojantech/auth_session';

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
            await AsyncStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify(session));
        } else {
            await AsyncStorage.removeItem(AUTH_STORAGE_KEY);
        }
    } catch {
        // Non-fatal storage error
    }
}

export const useAuthStore = create<AuthState>((set, get) => {
    registerCapabilitiesUnauthorizedHandler(() => {
        get().logout();
    });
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
                const raw = await AsyncStorage.getItem(AUTH_STORAGE_KEY);
                if (!raw) return null;
                const parsed = JSON.parse(raw) as StoredSession;
                if (!parsed?.user || !parsed?.token) return null;
                setAuthToken(parsed.token);
                setRefreshToken(parsed.refreshToken || null);
                if (parsed.user.restaurantId) {
                    connectSocket(parsed.token, parsed.user.restaurantId);
                }
                set({
                    user: parsed.user,
                    token: parsed.token,
                    refreshToken: parsed.refreshToken || null,
                    isAuthenticated: true,
                });
                useCapabilitiesStore
                    .getState()
                    .loadCapabilities(parsed.user.selectedBranchId || parsed.user.branchId || null);
                return parsed;
            } catch {
                return null;
            }
        },

        logout: () => {
            setAuthToken(null);
            setRefreshToken(null);
            disconnectSocket();
            useBranchStore.getState().clearBranches();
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
