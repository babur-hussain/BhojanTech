import { Platform } from 'react-native';
import {
    getAuth,
    onAuthStateChanged,
    signInWithEmailAndPassword,
    createUserWithEmailAndPassword,
    sendPasswordResetEmail,
    signInWithCredential,
    signOut,
    getIdToken,
    GoogleAuthProvider,
    FirebaseAuthTypes,
} from '@react-native-firebase/auth';
import {
    GoogleSignin,
    isCancelledResponse,
    isSuccessResponse,
} from '@react-native-google-signin/google-signin';
import { AuthUser, useAuthStore } from '../store/authStore';
import { api, ApiError, tryRefreshAccessToken } from '../services/api';
import {
    getFCMToken,
    unregisterDeviceTokenFromBackend,
    unsubscribeFromRestaurant,
} from '../services/notifications';
import { Endpoints } from '../constants/api';

// Web client ID from google-services.json (client_type: 3)
export const WEB_CLIENT_ID =
    '546344163655-o5b9645chs8s0tubd087046djrspb1cf.apps.googleusercontent.com';

// Configure Google Sign-In once at module load
GoogleSignin.configure({
    webClientId: WEB_CLIENT_ID,
});

interface LoginResponse {
    user: AuthUser;
    accessToken: string;
    refreshToken: string;
}

// Prevents onAuthStateChanged from racing with an active sign-in flow
let _activeAuthFlow = false;

/**
 * Exchanges the Firebase ID token for a backend session and returns a commit callback.
 */
async function exchangeFirebaseUserForSession(
    firebaseUser: FirebaseAuthTypes.User,
    accountMode: 'owner' | 'staff' = 'owner',
): Promise<() => void> {
    const idToken = await getIdToken(firebaseUser);
    const deviceType = Platform?.OS === 'ios' ? 'ios' : 'android';
    try {
        const result = await api<LoginResponse>(Endpoints.AUTH_LOGIN, {
            method: 'POST',
            body: {
                firebaseToken: idToken,
                accountMode,
                deviceType,
                deviceName: deviceType === 'ios' ? 'iOS Device' : 'Android Device',
            },
        });
        const enrichedUser: AuthUser = {
            ...result.user,
            email: result.user.email || firebaseUser.email || undefined,
            phoneNumber: result.user.phoneNumber || firebaseUser.phoneNumber || undefined,
            name: result.user.name || firebaseUser.displayName || undefined,
        };
        return () => {
            const { setAuth } = useAuthStore.getState();
            setAuth(enrichedUser, result.accessToken, result.refreshToken);
        };
    } catch (err) {
        if (err instanceof ApiError && err.code === 'STAFF_NOT_INVITED') {
            try {
                await signOut(getAuth());
            } catch {
                // Ignore Firebase cleanup error
            }
        }
        throw err;
    }
}

/**
 * Sends the Firebase ID token to the backend and immediately stores the resulting session.
 */
async function authenticateWithBackend(
    firebaseUser: FirebaseAuthTypes.User,
    accountMode: 'owner' | 'staff' = 'owner',
) {
    const commitSession = await exchangeFirebaseUserForSession(firebaseUser, accountMode);
    commitSession();
}

/**
 * Restores any cached session and listens to Firebase Auth state changes.
 * Call once in App.tsx on mount and return its cleanup function.
 */
export function bootstrapAuthSession(): () => void {
    const store = useAuthStore.getState();
    let initialHandled = false;

    const storageReady = store.hydrateFromStorage().then(async (cached) => {
        if (cached?.refreshToken) {
            // Validate & rotate existing DeviceSession on app restart without creating a duplicate session
            await tryRefreshAccessToken();
        }
        return cached;
    });

    const unsubscribe = onAuthStateChanged(getAuth(), async (firebaseUser) => {
        const cached = await storageReady;

        if (_activeAuthFlow) {
            if (!initialHandled) {
                initialHandled = true;
                useAuthStore.getState().setInitializing(false);
            }
            return;
        }

        // Only exchange Firebase user when there is no cached Keychain backend session yet
        if (!cached && firebaseUser) {
            try {
                await authenticateWithBackend(firebaseUser);
            } catch (err) {
                if (err instanceof ApiError && (err.status === 401 || err.status === 403)) {
                    useAuthStore.getState().logout();
                }
            }
        }

        if (!initialHandled) {
            initialHandled = true;
            useAuthStore.getState().setInitializing(false);
        }
    });

    return unsubscribe;
}

export function useAuth() {
    const {
        user,
        token,
        isAuthenticated,
        isLoading,
        logout: storeLogout,
        setLoading,
    } = useAuthStore();

    // ─── Phone OTP ──────────────────────────────────────────────────────────
    const sendOTP = async (
        phoneNumber: string,
        forceResend = false,
    ): Promise<FirebaseAuthTypes.ConfirmationResult> => {
        setLoading(true);
        try {
            const digits = phoneNumber.replace(/\D/g, '');
            const formattedPhone = phoneNumber.trim().startsWith('+')
                ? phoneNumber.trim()
                : `+91${digits}`;
            const confirmation = await getAuth().signInWithPhoneNumber(
                formattedPhone,
                forceResend,
            );
            return confirmation;
        } finally {
            setLoading(false);
        }
    };

    const verifyOTP = async (
        confirmation: FirebaseAuthTypes.ConfirmationResult,
        otp: string,
        options?: { deferCommit?: boolean; accountMode?: 'owner' | 'staff' },
    ): Promise<{ commit: () => void }> => {
        setLoading(true);
        _activeAuthFlow = true;
        let deferred = false;
        try {
            const credential = await confirmation.confirm(otp.trim());
            if (!credential?.user) throw new Error('OTP verification failed');
            const commitSession = await exchangeFirebaseUserForSession(
                credential.user,
                options?.accountMode || 'owner',
            );
            if (options?.deferCommit) {
                deferred = true;
                setLoading(false);
                return {
                    commit: () => {
                        try {
                            commitSession();
                        } finally {
                            _activeAuthFlow = false;
                        }
                    },
                };
            }
            commitSession();
            return { commit: () => {} };
        } finally {
            if (!deferred) {
                _activeAuthFlow = false;
                setLoading(false);
            }
        }
    };

    // ─── Email / Password ───────────────────────────────────────────────────
    const loginWithEmail = async (
        email: string,
        password: string,
        accountMode: 'owner' | 'staff' = 'owner',
    ) => {
        setLoading(true);
        _activeAuthFlow = true;
        try {
            const credential = await signInWithEmailAndPassword(getAuth(), email.trim(), password);
            await authenticateWithBackend(credential.user, accountMode);
        } finally {
            _activeAuthFlow = false;
            setLoading(false);
        }
    };

    const signUpWithEmail = async (email: string, password: string) => {
        setLoading(true);
        _activeAuthFlow = true;
        try {
            const credential = await createUserWithEmailAndPassword(getAuth(), email.trim(), password);
            await authenticateWithBackend(credential.user);
        } finally {
            _activeAuthFlow = false;
            setLoading(false);
        }
    };

    const resetPassword = async (email: string) => {
        setLoading(true);
        try {
            await sendPasswordResetEmail(getAuth(), email.trim());
        } finally {
            setLoading(false);
        }
    };

    // ─── Google Sign-In ─────────────────────────────────────────────────────
    const loginWithGoogle = async (): Promise<boolean> => {
        setLoading(true);
        _activeAuthFlow = true;
        try {
            await GoogleSignin.hasPlayServices({ showPlayServicesUpdateDialog: true });
            const signInResult = await GoogleSignin.signIn();

            if (isCancelledResponse(signInResult)) {
                return false;
            }
            if (!isSuccessResponse(signInResult)) {
                throw new Error('Google Sign-In did not complete');
            }

            const idToken = signInResult.data.idToken;
            if (!idToken) {
                throw new Error('Google Sign-In failed: no ID token returned');
            }

            const googleCredential = GoogleAuthProvider.credential(idToken);
            const credential = await signInWithCredential(getAuth(), googleCredential);
            await authenticateWithBackend(credential.user);
            return true;
        } finally {
            _activeAuthFlow = false;
            setLoading(false);
        }
    };

    // ─── Logout / Logout-All ────────────────────────────────────────────────
    const performLogout = async (endpoint: string) => {
        const { user: currentUser } = useAuthStore.getState();
        try {
            const fcmToken = await getFCMToken();
            if (fcmToken) {
                await unregisterDeviceTokenFromBackend(fcmToken);
            }
            if (currentUser?.restaurantId) {
                await unsubscribeFromRestaurant(currentUser.restaurantId, currentUser.role);
            }
        } catch {
            // Non-fatal push cleanup
        }
        try {
            await api(endpoint, { method: 'POST' });
        } catch {
            // Still clear local session if backend logout fails
        }
        try {
            await signOut(getAuth());
        } catch { }
        try {
            await GoogleSignin.signOut();
        } catch { }
        storeLogout();
    };

    const handleLogout = () => performLogout(Endpoints.AUTH_LOGOUT);
    const handleLogoutAll = () => performLogout(Endpoints.AUTH_LOGOUT_ALL);

    const releaseUnlinkedAccount = async () => {
        setLoading(true);
        try {
            await api(Endpoints.AUTH_RELEASE_UNLINKED, { method: 'POST' });
            try {
                await signOut(getAuth());
            } catch {
                // Non-fatal
            }
            try {
                await GoogleSignin.signOut();
            } catch {
                // Non-fatal
            }
            storeLogout();
        } finally {
            setLoading(false);
        }
    };

    return {
        user,
        token,
        isAuthenticated,
        isLoading,
        sendOTP,
        verifyOTP,
        loginWithEmail,
        signUpWithEmail,
        resetPassword,
        loginWithGoogle,
        logout: handleLogout,
        logoutAll: handleLogoutAll,
        releaseUnlinkedAccount,
    };
}
