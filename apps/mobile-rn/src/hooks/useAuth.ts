import {
    getAuth,
    onAuthStateChanged,
    signInWithPhoneNumber,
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
import { api, ApiError } from '../services/api';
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
 * Sends the Firebase ID token to the backend and stores the resulting session.
 */
async function authenticateWithBackend(firebaseUser: FirebaseAuthTypes.User) {
    const idToken = await getIdToken(firebaseUser);
    const result = await api<LoginResponse>(Endpoints.AUTH_LOGIN, {
        method: 'POST',
        body: { firebaseToken: idToken },
    });
    const enrichedUser: AuthUser = {
        ...result.user,
        email: result.user.email || firebaseUser.email || undefined,
        phoneNumber: result.user.phoneNumber || firebaseUser.phoneNumber || undefined,
        name: result.user.name || firebaseUser.displayName || undefined,
    };
    const { setAuth } = useAuthStore.getState();
    setAuth(enrichedUser, result.accessToken, result.refreshToken);
}

/**
 * Restores any cached session and listens to Firebase Auth state changes.
 * Call once in App.tsx on mount and return its cleanup function.
 */
export function bootstrapAuthSession(): () => void {
    const store = useAuthStore.getState();
    let initialHandled = false;

    const storageReady = store.hydrateFromStorage();

    const unsubscribe = onAuthStateChanged(getAuth(), async (firebaseUser) => {
        const cached = await storageReady;

        if (_activeAuthFlow) {
            if (!initialHandled) {
                initialHandled = true;
                useAuthStore.getState().setInitializing(false);
            }
            return;
        }

        if (firebaseUser) {
            try {
                await authenticateWithBackend(firebaseUser);
            } catch (err) {
                if (err instanceof ApiError && (err.status === 401 || err.status === 403)) {
                    useAuthStore.getState().logout();
                } else if (!cached) {
                    useAuthStore.getState().logout();
                }
            }
        } else if (cached) {
            useAuthStore.getState().logout();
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
    const sendOTP = async (phoneNumber: string): Promise<FirebaseAuthTypes.ConfirmationResult> => {
        setLoading(true);
        try {
            const digits = phoneNumber.replace(/\D/g, '');
            const formattedPhone = phoneNumber.trim().startsWith('+')
                ? phoneNumber.trim()
                : `+91${digits}`;
            const confirmation = await signInWithPhoneNumber(getAuth(), formattedPhone);
            return confirmation;
        } finally {
            setLoading(false);
        }
    };

    const verifyOTP = async (
        confirmation: FirebaseAuthTypes.ConfirmationResult,
        otp: string,
    ) => {
        setLoading(true);
        _activeAuthFlow = true;
        try {
            const credential = await confirmation.confirm(otp.trim());
            if (!credential?.user) throw new Error('OTP verification failed');
            await authenticateWithBackend(credential.user);
        } finally {
            _activeAuthFlow = false;
            setLoading(false);
        }
    };

    // ─── Email / Password ───────────────────────────────────────────────────
    const loginWithEmail = async (email: string, password: string) => {
        setLoading(true);
        _activeAuthFlow = true;
        try {
            const credential = await signInWithEmailAndPassword(getAuth(), email.trim(), password);
            await authenticateWithBackend(credential.user);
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

    // ─── Logout ─────────────────────────────────────────────────────────────
    const handleLogout = async () => {
        const refreshToken = useAuthStore.getState().refreshToken;
        try {
            await api(Endpoints.AUTH_LOGOUT, {
                method: 'POST',
                body: refreshToken ? { refreshToken } : undefined,
            });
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
    };
}
