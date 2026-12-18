import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Keychain from 'react-native-keychain';
import { UserRole } from '../src/types';
import { useAuthStore } from '../src/store/authStore';

jest.mock('../src/services/socket', () => ({
    connectSocket: jest.fn(),
    disconnectSocket: jest.fn(),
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

describe('authStore secure token persistence via Keychain/Keystore', () => {
    beforeEach(async () => {
        jest.clearAllMocks();
        await Keychain.resetGenericPassword({ service: 'com.bhojantech.auth_tokens' });
        useAuthStore.setState({
            user: null,
            token: null,
            refreshToken: null,
            isAuthenticated: false,
            isLoading: false,
            isInitializing: false,
        });
    });

    test('setAuth stores JWT tokens in Keychain and keeps AsyncStorage free of tokens', async () => {
        const user = {
            id: 'usr-1',
            role: UserRole.OWNER,
            restaurantId: 'rest-1',
            name: 'Owner One',
        };
        useAuthStore.getState().setAuth(user, 'access-secret-123', 'refresh-secret-456');
        await new Promise((r) => setTimeout(r, 10));

        expect(Keychain.setGenericPassword).toHaveBeenCalledWith(
            'usr-1',
            JSON.stringify({ token: 'access-secret-123', refreshToken: 'refresh-secret-456' }),
            expect.objectContaining({
                service: 'com.bhojantech.auth_tokens',
                accessible: Keychain.ACCESSIBLE.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY,
            }),
        );

        const setItemCalls = (AsyncStorage.setItem as jest.Mock).mock.calls;
        expect(setItemCalls.length).toBe(1);
        const savedJson = setItemCalls[0][1] as string;
        expect(savedJson).not.toContain('access-secret-123');
        expect(savedJson).not.toContain('refresh-secret-456');
        expect(JSON.parse(savedJson)).toEqual({ user });
    });

    test('hydrateFromStorage migrates legacy AsyncStorage tokens into Keychain and strips AsyncStorage', async () => {
        const user = {
            id: 'usr-2',
            role: UserRole.WAITER,
            name: 'Waiter Two',
        };
        (AsyncStorage.getItem as jest.Mock).mockResolvedValueOnce(
            JSON.stringify({
                user,
                token: 'legacy-jwt-999',
                refreshToken: 'legacy-refresh-888',
            }),
        );

        const hydrated = await useAuthStore.getState().hydrateFromStorage();
        expect(hydrated).toEqual({
            user,
            token: 'legacy-jwt-999',
            refreshToken: 'legacy-refresh-888',
        });
        expect(useAuthStore.getState().isAuthenticated).toBe(true);
        expect(useAuthStore.getState().token).toBe('legacy-jwt-999');

        expect(Keychain.setGenericPassword).toHaveBeenCalledWith(
            'usr-2',
            JSON.stringify({ token: 'legacy-jwt-999', refreshToken: 'legacy-refresh-888' }),
            expect.objectContaining({ service: 'com.bhojantech.auth_tokens' }),
        );

        const scrubbed = (AsyncStorage.setItem as jest.Mock).mock.calls[0][1] as string;
        expect(scrubbed).not.toContain('legacy-jwt-999');
        expect(scrubbed).not.toContain('legacy-refresh-888');
        expect(JSON.parse(scrubbed)).toEqual({ user });
    });

    test('logout removes Keychain tokens and AsyncStorage user metadata', async () => {
        useAuthStore.setState({
            user: { id: 'usr-3', role: UserRole.OWNER },
            token: 'tok-3',
            refreshToken: 'ref-3',
            isAuthenticated: true,
        });

        useAuthStore.getState().logout();
        await new Promise((r) => setTimeout(r, 10));

        expect(Keychain.resetGenericPassword).toHaveBeenCalledWith({ service: 'com.bhojantech.auth_tokens' });
        expect(AsyncStorage.removeItem).toHaveBeenCalledWith('@bhojantech/auth_session');
        expect(useAuthStore.getState().isAuthenticated).toBe(false);
        expect(useAuthStore.getState().token).toBeNull();
    });
});
