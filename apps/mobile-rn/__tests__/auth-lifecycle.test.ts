import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Keychain from 'react-native-keychain';
import React from 'react';
import TestRenderer, { act } from 'react-test-renderer';
import { UserRole } from '../src/types';
import { useAuthStore } from '../src/store/authStore';
import { api, setAuthToken, setRefreshToken, tryRefreshAccessToken } from '../src/services/api';
import { bootstrapAuthSession, useAuth } from '../src/hooks/useAuth';

jest.mock('../src/services/socket', () => ({
    connectSocket: jest.fn(),
    disconnectSocket: jest.fn(),
    registerSocketAuthExpiredHandler: jest.fn(),
}));

jest.mock('../src/store/branchStore', () => ({
    useBranchStore: {
        getState: () => ({
            initFromServer: jest.fn(),
            fetchBranches: jest.fn(),
            clearBranches: jest.fn(),
        }),
    },
}));

jest.mock('../src/loyalty/capabilitiesStore', () => ({
    clearAllLoyaltySessionState: jest.fn(),
    registerCapabilitiesUnauthorizedHandler: jest.fn(),
    useCapabilitiesStore: {
        getState: () => ({
            loadCapabilities: jest.fn(async () => {}),
        }),
    },
}));

jest.mock('@react-native-firebase/auth', () => {
    const mockAuthInstance = {
        currentUser: null,
        signInWithEmailAndPassword: jest.fn(),
        createUserWithEmailAndPassword: jest.fn(),
        sendPasswordResetEmail: jest.fn(),
        signInWithCredential: jest.fn(),
        signInWithPhoneNumber: jest.fn(),
    };
    return {
        getAuth: jest.fn(() => mockAuthInstance),
        onAuthStateChanged: jest.fn((_auth, cb) => {
            cb(null);
            return jest.fn();
        }),
        signInWithEmailAndPassword: jest.fn(),
        createUserWithEmailAndPassword: jest.fn(),
        sendPasswordResetEmail: jest.fn(),
        signInWithCredential: jest.fn(),
        signOut: jest.fn(async () => {}),
        getIdToken: jest.fn(async () => 'fb-id-token'),
        GoogleAuthProvider: { credential: jest.fn() },
    };
});

jest.mock('@react-native-google-signin/google-signin', () => ({
    GoogleSignin: {
        configure: jest.fn(),
        hasPlayServices: jest.fn(async () => true),
        signIn: jest.fn(),
        signOut: jest.fn(async () => {}),
    },
    isCancelledResponse: jest.fn(() => false),
    isSuccessResponse: jest.fn(() => false),
}));

jest.mock('../src/services/notifications', () => ({
    getFCMToken: jest.fn(async () => 'fcm-tok-1'),
    unregisterDeviceTokenFromBackend: jest.fn(async () => {}),
    unsubscribeFromRestaurant: jest.fn(async () => {}),
}));

describe('Mobile Auth Lifecycle & Token Rotation', () => {
    const origFetch = globalThis.fetch;

    beforeEach(async () => {
        jest.clearAllMocks();
        await Keychain.resetGenericPassword({ service: 'com.bhojantech.auth_tokens' });
        setAuthToken(null);
        setRefreshToken(null);
        useAuthStore.setState({
            user: null,
            token: null,
            refreshToken: null,
            isAuthenticated: false,
            isLoading: false,
            isInitializing: true,
        });
    });

    afterAll(() => {
        globalThis.fetch = origFetch;
    });

    test('refresh rotation atomically updates Keychain and AsyncStorage stays free of tokens', async () => {
        const user = { id: 'usr-1', role: UserRole.OWNER, restaurantId: 'rest-1', name: 'Owner' };
        useAuthStore.getState().setAuth(user, 'acc-1', 'ref-1');
        await new Promise((r) => setTimeout(r, 10));

        globalThis.fetch = jest.fn(async () => ({
            ok: true,
            status: 200,
            json: async () => ({
                accessToken: 'acc-2',
                refreshToken: 'ref-2',
                user,
            }),
        })) as any;

        const next = await tryRefreshAccessToken();
        expect(next).toBe('acc-2');
        await new Promise((r) => setTimeout(r, 10));

        expect(useAuthStore.getState().token).toBe('acc-2');
        expect(useAuthStore.getState().refreshToken).toBe('ref-2');
        expect(Keychain.setGenericPassword).toHaveBeenLastCalledWith(
            'usr-1',
            JSON.stringify({ token: 'acc-2', refreshToken: 'ref-2' }),
            expect.objectContaining({ service: 'com.bhojantech.auth_tokens' }),
        );
        const asyncCalls = (AsyncStorage.setItem as jest.Mock).mock.calls;
        for (const [, val] of asyncCalls) {
            expect(val).not.toContain('acc-2');
            expect(val).not.toContain('ref-2');
        }
    });

    test('revoked session (401 SESSION_REVOKED) immediately clears Keychain & AsyncStorage without refresh loop', async () => {
        const user = { id: 'usr-2', role: UserRole.WAITER, restaurantId: 'rest-1' };
        useAuthStore.getState().setAuth(user, 'acc-rev', 'ref-rev');
        await new Promise((r) => setTimeout(r, 10));

        const fetchMock = jest.fn(async () => ({
            ok: false,
            status: 401,
            clone() {
                return this;
            },
            json: async () => ({ error: 'Session revoked', code: 'SESSION_REVOKED' }),
        }));
        globalThis.fetch = fetchMock as any;

        await expect(api('/api/auth/preferences')).rejects.toThrow('Session revoked');
        await new Promise((r) => setTimeout(r, 10));

        // Should NOT call /api/auth/refresh when code is SESSION_REVOKED
        expect(fetchMock).toHaveBeenCalledTimes(1);
        expect(Keychain.resetGenericPassword).toHaveBeenCalledWith({ service: 'com.bhojantech.auth_tokens' });
        expect(AsyncStorage.removeItem).toHaveBeenCalledWith('@bhojantech/auth_session');
        expect(useAuthStore.getState().isAuthenticated).toBe(false);
        expect(useAuthStore.getState().token).toBeNull();
    });

    test('app restart restores Keychain session via /refresh instead of /login', async () => {
        const user = { id: 'usr-3', role: UserRole.MANAGER, restaurantId: 'rest-1' };
        await Keychain.setGenericPassword(
            'usr-3',
            JSON.stringify({ token: 'old-acc', refreshToken: 'old-ref' }),
            { service: 'com.bhojantech.auth_tokens' },
        );
        (AsyncStorage.getItem as jest.Mock).mockResolvedValueOnce(JSON.stringify({ user }));

        const fetchMock = jest.fn(async (url: string) => {
            expect(url).toContain('/api/auth/refresh');
            return {
                ok: true,
                status: 200,
                json: async () => ({ accessToken: 'new-acc', refreshToken: 'new-ref', user }),
            };
        });
        globalThis.fetch = fetchMock as any;

        const unsub = bootstrapAuthSession();
        await new Promise((r) => setTimeout(r, 30));
        unsub();

        expect(fetchMock).toHaveBeenCalledTimes(1);
        expect(useAuthStore.getState().isAuthenticated).toBe(true);
        expect(useAuthStore.getState().token).toBe('new-acc');
        expect(useAuthStore.getState().refreshToken).toBe('new-ref');
    });

    test('logoutAll calls /api/auth/logout-all and clears Keychain + AsyncStorage', async () => {
        const user = { id: 'usr-4', role: UserRole.OWNER, restaurantId: 'rest-1' };
        useAuthStore.getState().setAuth(user, 'acc-4', 'ref-4');

        const fetchMock = jest.fn(async (url: string) => ({
            ok: true,
            status: 200,
            json: async () => ({ message: 'Logged out from all devices', revokedCount: 2 }),
        }));
        globalThis.fetch = fetchMock as any;

        let hookResult: ReturnType<typeof useAuth> | null = null;
        function Probe() {
            hookResult = useAuth();
            return null;
        }
        await act(async () => {
            TestRenderer.create(React.createElement(Probe));
        });
        await hookResult!.logoutAll();
        await new Promise((r) => setTimeout(r, 10));

        expect(fetchMock.mock.calls.some(([u]) => String(u).includes('/api/auth/logout-all'))).toBe(true);
        expect(Keychain.resetGenericPassword).toHaveBeenCalledWith({ service: 'com.bhojantech.auth_tokens' });
        expect(AsyncStorage.removeItem).toHaveBeenCalledWith('@bhojantech/auth_session');
        expect(useAuthStore.getState().isAuthenticated).toBe(false);
    });
});
