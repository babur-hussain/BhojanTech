import React from 'react';
import {
    View,
    Text,
    TextInput,
    TouchableOpacity,
    StyleSheet,
    Alert,
    ActivityIndicator,
    ScrollView,
    KeyboardAvoidingView,
    Platform,
} from 'react-native';
import { FirebaseAuthTypes } from '@react-native-firebase/auth';
import { isErrorWithCode, statusCodes } from '@react-native-google-signin/google-signin';
import { Colors, Spacing, FontSize, Radius, Shadows } from '../../constants/theme';
import { isValidIndianPhone, isValidOTP, isValidEmail } from '../../utils/validators';
import { useAuth } from '../../hooks/useAuth';

type Step = 'PHONE' | 'OTP' | 'EMAIL' | 'EMAIL_SIGNUP';
type AuthAction = 'otp' | 'email' | 'google' | null;

/**
 * Maps Firebase Auth & Google Sign-In error codes to user-friendly messages.
 */
function friendlyError(err: any): string {
    if (isErrorWithCode(err)) {
        switch (err.code) {
            case statusCodes.PLAY_SERVICES_NOT_AVAILABLE:
                return 'Google Play Services is not available or outdated on this device.';
            case statusCodes.IN_PROGRESS:
                return 'Sign-In is already in progress.';
            case '10':
            case 'DEVELOPER_ERROR':
                return 'Google Sign-In configuration error (SHA-1 fingerprint or Web Client ID mismatch in Firebase).';
        }
    }

    const code = err?.code || '';
    switch (code) {
        case 'auth/invalid-phone-number':
            return 'Invalid phone number format. Please check and try again.';
        case 'auth/too-many-requests':
            return 'Too many attempts. Please wait a few minutes and try again.';
        case 'auth/invalid-verification-code':
            return 'The OTP you entered is incorrect. Please try again.';
        case 'auth/session-expired':
            return 'OTP has expired. Please request a new one.';
        case 'auth/app-not-authorized':
        case 'auth/missing-client-identifier':
            return 'This app is not authorized for Firebase Phone Auth. Ensure SHA-1/SHA-256 fingerprints are added in Firebase Console.';
        case 'auth/invalid-email':
            return 'Please enter a valid email address.';
        case 'auth/user-disabled':
            return 'This account has been disabled. Contact support.';
        case 'auth/user-not-found':
            return 'No account found with this email. Try signing up.';
        case 'auth/wrong-password':
        case 'auth/invalid-credential':
            return 'Incorrect email or password.';
        case 'auth/email-already-in-use':
            return 'This email is already registered. Try logging in instead.';
        case 'auth/account-exists-with-different-credential':
            return 'An account already exists with this email using a different sign-in method.';
        case 'auth/weak-password':
            return 'Password is too weak. Use at least 6 characters.';
        case 'auth/network-request-failed':
            return 'Network error. Please check your internet connection.';
        case 'auth/operation-not-allowed':
            return 'This sign-in method is not enabled in Firebase Console.';
        default:
            return err?.message || 'Something went wrong. Please try again.';
    }
}

export default function LoginScreen() {
    const [step, setStep] = React.useState<Step>('PHONE');
    const [phone, setPhone] = React.useState('');
    const [otp, setOtp] = React.useState('');
    const [email, setEmail] = React.useState('');
    const [password, setPassword] = React.useState('');
    const [confirmResult, setConfirmResult] = React.useState<FirebaseAuthTypes.ConfirmationResult | null>(null);
    const [resendCooldown, setResendCooldown] = React.useState(0);
    const [activeAction, setActiveAction] = React.useState<AuthAction>(null);

    const {
        isLoading,
        sendOTP,
        verifyOTP,
        loginWithEmail,
        signUpWithEmail,
        resetPassword,
        loginWithGoogle,
    } = useAuth();

    React.useEffect(() => {
        if (resendCooldown <= 0) return;
        const timer = setTimeout(() => setResendCooldown((c) => c - 1), 1000);
        return () => clearTimeout(timer);
    }, [resendCooldown]);

    // ─── Phone OTP ──────────────────────────────────────────────────────────
    const handleSendOTP = async () => {
        if (!isValidIndianPhone(phone)) {
            Alert.alert('Invalid Number', 'Please enter a valid 10-digit Indian mobile number.');
            return;
        }
        setActiveAction('otp');
        try {
            const confirmation = await sendOTP(phone);
            setConfirmResult(confirmation);
            setOtp('');
            setResendCooldown(30);
            setStep('OTP');
        } catch (err: any) {
            Alert.alert('Error', friendlyError(err));
        } finally {
            setActiveAction(null);
        }
    };

    const handleVerifyOTP = async (otpCode?: string) => {
        const code = (otpCode ?? otp).trim();
        if (!isValidOTP(code)) {
            Alert.alert('Invalid OTP', 'Please enter the 6-digit OTP.');
            return;
        }
        if (!confirmResult) {
            Alert.alert('Error', 'No OTP session found. Please request a new OTP.');
            setStep('PHONE');
            return;
        }
        setActiveAction('otp');
        try {
            await verifyOTP(confirmResult, code);
            // On success, auth store updates and RootNavigator switches automatically
        } catch (err: any) {
            Alert.alert('Verification Failed', friendlyError(err));
        } finally {
            setActiveAction(null);
        }
    };

    // ─── Email / Password ───────────────────────────────────────────────────
    const handleEmailLogin = async () => {
        if (!isValidEmail(email)) {
            Alert.alert('Invalid Email', 'Please enter a valid email address.');
            return;
        }
        if (!password || password.length < 6) {
            Alert.alert('Weak Password', 'Password must be at least 6 characters.');
            return;
        }
        setActiveAction('email');
        try {
            await loginWithEmail(email, password);
        } catch (err: any) {
            Alert.alert('Login Failed', friendlyError(err));
        } finally {
            setActiveAction(null);
        }
    };

    const handleEmailSignup = async () => {
        if (!isValidEmail(email)) {
            Alert.alert('Invalid Email', 'Please enter a valid email address.');
            return;
        }
        if (!password || password.length < 6) {
            Alert.alert('Weak Password', 'Password must be at least 6 characters.');
            return;
        }
        setActiveAction('email');
        try {
            await signUpWithEmail(email, password);
        } catch (err: any) {
            Alert.alert('Sign Up Failed', friendlyError(err));
        } finally {
            setActiveAction(null);
        }
    };

    const handleForgotPassword = async () => {
        if (!isValidEmail(email)) {
            Alert.alert('Enter Email', 'Please enter your email address above to receive a password reset link.');
            return;
        }
        setActiveAction('email');
        try {
            await resetPassword(email);
            Alert.alert('Reset Link Sent', `Check ${email.trim()} for instructions to reset your password.`);
        } catch (err: any) {
            Alert.alert('Reset Failed', friendlyError(err));
        } finally {
            setActiveAction(null);
        }
    };

    // ─── Google ─────────────────────────────────────────────────────────────
    const handleGoogleLogin = async () => {
        setActiveAction('google');
        try {
            await loginWithGoogle();
        } catch (err: any) {
            if (
                isErrorWithCode(err) &&
                err.code === statusCodes.SIGN_IN_CANCELLED
            ) {
                return;
            }
            if (err?.code === 'SIGN_IN_CANCELLED' || err?.code === '12501') return;
            Alert.alert('Google Sign-In Failed', friendlyError(err));
        } finally {
            setActiveAction(null);
        }
    };

    // ─── Render ─────────────────────────────────────────────────────────────
    return (
        <KeyboardAvoidingView
            style={styles.flex}
            behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        >
            <ScrollView
                style={styles.flex}
                contentContainerStyle={styles.container}
                keyboardShouldPersistTaps="handled"
            >
                <View style={styles.header}>
                    <Text style={styles.title}>🍛</Text>
                    <Text style={styles.appName}>BhojanTech</Text>
                    <Text style={styles.subtitle}>Indian Restaurant Management</Text>
                </View>

                <View style={styles.card}>
                    {/* ── PHONE STEP ────────────────────────────────────────── */}
                    {step === 'PHONE' && (
                        <>
                            <Text style={styles.label}>Mobile Number</Text>
                            <View style={styles.phoneRow}>
                                <View style={styles.prefix}>
                                    <Text style={styles.prefixText}>+91</Text>
                                </View>
                                <TextInput
                                    style={styles.phoneInput}
                                    placeholder="98765 43210"
                                    placeholderTextColor={Colors.gray400}
                                    keyboardType="phone-pad"
                                    maxLength={10}
                                    value={phone}
                                    onChangeText={setPhone}
                                    editable={!isLoading}
                                />
                            </View>
                            <TouchableOpacity
                                style={[styles.button, isLoading && styles.buttonDisabled]}
                                onPress={handleSendOTP}
                                disabled={isLoading}
                            >
                                {isLoading && activeAction === 'otp' ? (
                                    <ActivityIndicator color={Colors.white} />
                                ) : (
                                    <Text style={styles.buttonText}>Send OTP</Text>
                                )}
                            </TouchableOpacity>

                            <View style={styles.dividerContainer}>
                                <View style={styles.dividerLine} />
                                <Text style={styles.dividerText}>OR</Text>
                                <View style={styles.dividerLine} />
                            </View>

                            <TouchableOpacity
                                style={[styles.outlineButton, isLoading && styles.buttonDisabled]}
                                onPress={() => setStep('EMAIL')}
                                disabled={isLoading}
                            >
                                <Text style={styles.outlineButtonIcon}>✉️</Text>
                                <Text style={styles.outlineButtonText}>Continue with Email</Text>
                            </TouchableOpacity>

                            <TouchableOpacity
                                style={[styles.googleButton, isLoading && styles.buttonDisabled]}
                                onPress={handleGoogleLogin}
                                disabled={isLoading}
                            >
                                {isLoading && activeAction === 'google' ? (
                                    <ActivityIndicator color={Colors.white} />
                                ) : (
                                    <>
                                        <Text style={styles.googleButtonIcon}>G</Text>
                                        <Text style={styles.googleButtonText}>Continue with Google</Text>
                                    </>
                                )}
                            </TouchableOpacity>
                        </>
                    )}

                    {/* ── OTP STEP ─────────────────────────────────────────── */}
                    {step === 'OTP' && (
                        <>
                            <Text style={styles.label}>Enter OTP</Text>
                            <Text style={styles.sentTo}>Sent to +91 {phone}</Text>
                            <TextInput
                                style={styles.otpInput}
                                placeholder="• • • • • •"
                                placeholderTextColor={Colors.gray400}
                                keyboardType="number-pad"
                                maxLength={6}
                                value={otp}
                                onChangeText={(text) => {
                                    const cleaned = text.replace(/\D/g, '');
                                    setOtp(cleaned);
                                    if (cleaned.length === 6 && !isLoading) {
                                        handleVerifyOTP(cleaned);
                                    }
                                }}
                                autoFocus
                                editable={!isLoading}
                            />
                            <TouchableOpacity
                                style={[styles.button, isLoading && styles.buttonDisabled]}
                                onPress={() => handleVerifyOTP()}
                                disabled={isLoading}
                            >
                                {isLoading && activeAction === 'otp' ? (
                                    <ActivityIndicator color={Colors.white} />
                                ) : (
                                    <Text style={styles.buttonText}>Verify & Login</Text>
                                )}
                            </TouchableOpacity>
                            <TouchableOpacity
                                onPress={handleSendOTP}
                                disabled={isLoading || resendCooldown > 0}
                            >
                                <Text style={[styles.switchAuth, resendCooldown > 0 && styles.disabledLink]}>
                                    {resendCooldown > 0
                                        ? `Resend OTP in ${resendCooldown}s`
                                        : 'Resend OTP'}
                                </Text>
                            </TouchableOpacity>
                            <TouchableOpacity
                                onPress={() => { setStep('PHONE'); setOtp(''); setConfirmResult(null); }}
                                disabled={isLoading}
                            >
                                <Text style={styles.changeNumber}>Change Number</Text>
                            </TouchableOpacity>
                        </>
                    )}

                    {/* ── EMAIL LOGIN STEP ─────────────────────────────────── */}
                    {step === 'EMAIL' && (
                        <>
                            <Text style={styles.label}>Email Address</Text>
                            <TextInput
                                style={styles.input}
                                placeholder="hello@example.com"
                                placeholderTextColor={Colors.gray400}
                                keyboardType="email-address"
                                autoCapitalize="none"
                                autoCorrect={false}
                                value={email}
                                onChangeText={setEmail}
                                editable={!isLoading}
                            />
                            <Text style={[styles.label, { marginTop: Spacing.md }]}>Password</Text>
                            <TextInput
                                style={styles.input}
                                placeholder="••••••••"
                                placeholderTextColor={Colors.gray400}
                                secureTextEntry
                                value={password}
                                onChangeText={setPassword}
                                editable={!isLoading}
                            />
                            <TouchableOpacity
                                onPress={handleForgotPassword}
                                disabled={isLoading}
                            >
                                <Text style={styles.forgotLink}>Forgot Password?</Text>
                            </TouchableOpacity>
                            <TouchableOpacity
                                style={[styles.button, { marginTop: Spacing.lg }, isLoading && styles.buttonDisabled]}
                                onPress={handleEmailLogin}
                                disabled={isLoading}
                            >
                                {isLoading && activeAction === 'email' ? (
                                    <ActivityIndicator color={Colors.white} />
                                ) : (
                                    <Text style={styles.buttonText}>Login</Text>
                                )}
                            </TouchableOpacity>
                            <TouchableOpacity
                                onPress={() => setStep('EMAIL_SIGNUP')}
                                disabled={isLoading}
                            >
                                <Text style={styles.switchAuth}>Don't have an account? Sign Up</Text>
                            </TouchableOpacity>
                            <TouchableOpacity
                                onPress={() => setStep('PHONE')}
                                disabled={isLoading}
                            >
                                <Text style={styles.changeNumber}>Back to Other Options</Text>
                            </TouchableOpacity>
                        </>
                    )}

                    {/* ── EMAIL SIGNUP STEP ────────────────────────────────── */}
                    {step === 'EMAIL_SIGNUP' && (
                        <>
                            <Text style={styles.label}>Create Account</Text>
                            <Text style={styles.sentTo}>Enter your email and choose a password</Text>
                            <TextInput
                                style={styles.input}
                                placeholder="hello@example.com"
                                placeholderTextColor={Colors.gray400}
                                keyboardType="email-address"
                                autoCapitalize="none"
                                autoCorrect={false}
                                value={email}
                                onChangeText={setEmail}
                                editable={!isLoading}
                            />
                            <Text style={[styles.label, { marginTop: Spacing.md }]}>Password</Text>
                            <TextInput
                                style={styles.input}
                                placeholder="Min 6 characters"
                                placeholderTextColor={Colors.gray400}
                                secureTextEntry
                                value={password}
                                onChangeText={setPassword}
                                editable={!isLoading}
                            />
                            <TouchableOpacity
                                style={[styles.button, { marginTop: Spacing.lg }, isLoading && styles.buttonDisabled]}
                                onPress={handleEmailSignup}
                                disabled={isLoading}
                            >
                                {isLoading && activeAction === 'email' ? (
                                    <ActivityIndicator color={Colors.white} />
                                ) : (
                                    <Text style={styles.buttonText}>Create Account</Text>
                                )}
                            </TouchableOpacity>
                            <TouchableOpacity
                                onPress={() => setStep('EMAIL')}
                                disabled={isLoading}
                            >
                                <Text style={styles.switchAuth}>Already have an account? Login</Text>
                            </TouchableOpacity>
                            <TouchableOpacity
                                onPress={() => setStep('PHONE')}
                                disabled={isLoading}
                            >
                                <Text style={styles.changeNumber}>Back to Other Options</Text>
                            </TouchableOpacity>
                        </>
                    )}
                </View>
            </ScrollView>
        </KeyboardAvoidingView>
    );
}

const styles = StyleSheet.create({
    flex: { flex: 1 },
    container: {
        flexGrow: 1,
        backgroundColor: Colors.cream,
        justifyContent: 'center',
        paddingHorizontal: Spacing.xxl,
        paddingVertical: Spacing.xxxl,
    },
    header: { alignItems: 'center', marginBottom: Spacing.xxl },
    title: { fontSize: 52 },
    appName: { fontSize: FontSize.xxl, fontWeight: '800', color: Colors.maroon, marginTop: Spacing.xs, letterSpacing: -0.6 },
    subtitle: { fontSize: FontSize.sm, color: Colors.textSecondary, marginTop: Spacing.xxs, fontWeight: '500' },
    card: {
        backgroundColor: Colors.white,
        borderRadius: Radius.xxl,
        padding: Spacing.xxl,
        borderWidth: 1,
        borderColor: Colors.borderLight,
        ...Shadows.card,
    },
    label: { fontSize: FontSize.sm, fontWeight: '700', color: Colors.textSecondary, marginBottom: Spacing.sm, textTransform: 'uppercase', letterSpacing: 0.4 },
    phoneRow: { flexDirection: 'row', marginBottom: Spacing.lg },
    prefix: {
        backgroundColor: Colors.cream,
        borderRadius: Radius.lg,
        justifyContent: 'center',
        paddingHorizontal: Spacing.lg,
        marginRight: Spacing.sm,
        borderWidth: 1,
        borderColor: Colors.borderLight,
    },
    prefixText: { fontSize: FontSize.md, fontWeight: '700', color: Colors.textPrimary },
    phoneInput: {
        flex: 1,
        backgroundColor: Colors.cream,
        borderRadius: Radius.lg,
        paddingHorizontal: Spacing.lg,
        paddingVertical: Spacing.md,
        fontSize: FontSize.lg,
        color: Colors.textPrimary,
        letterSpacing: 1.5,
        borderWidth: 1,
        borderColor: Colors.borderLight,
        fontVariant: ['tabular-nums'],
    },
    otpInput: {
        backgroundColor: Colors.cream,
        borderRadius: Radius.lg,
        paddingHorizontal: Spacing.lg,
        paddingVertical: Spacing.lg,
        fontSize: FontSize.xxl,
        color: Colors.textPrimary,
        letterSpacing: 8,
        textAlign: 'center',
        marginBottom: Spacing.lg,
        borderWidth: 1,
        borderColor: Colors.borderLight,
        fontVariant: ['tabular-nums'],
    },
    sentTo: { fontSize: FontSize.sm, color: Colors.textSecondary, marginBottom: Spacing.lg },
    button: {
        backgroundColor: Colors.saffron,
        borderRadius: Radius.lg,
        paddingVertical: Spacing.lg,
        alignItems: 'center',
        justifyContent: 'center',
        minHeight: 50,
        ...Shadows.sm,
    },
    buttonDisabled: { opacity: 0.6 },
    buttonText: { color: Colors.white, fontSize: FontSize.md, fontWeight: '700' },
    changeNumber: { color: Colors.textSecondary, textAlign: 'center', marginTop: Spacing.md, fontWeight: '600', fontSize: FontSize.sm },
    switchAuth: { color: Colors.maroon, textAlign: 'center', marginTop: Spacing.lg, fontWeight: '600' },
    forgotLink: { color: Colors.saffronDark, textAlign: 'right', marginTop: Spacing.sm, fontSize: FontSize.sm, fontWeight: '600' },
    disabledLink: { color: Colors.gray400 },
    dividerContainer: { flexDirection: 'row', alignItems: 'center', marginVertical: Spacing.xl },
    dividerLine: { flex: 1, height: 1, backgroundColor: Colors.borderLight },
    dividerText: { marginHorizontal: Spacing.md, color: Colors.textMuted, fontWeight: '600', fontSize: FontSize.xs },
    outlineButton: {
        flexDirection: 'row',
        borderWidth: 1,
        borderColor: Colors.borderMedium,
        borderRadius: Radius.lg,
        paddingVertical: Spacing.md,
        minHeight: 50,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: Colors.surfaceSubtle,
        marginBottom: Spacing.md,
    },
    outlineButtonIcon: { fontSize: FontSize.lg, marginRight: Spacing.sm },
    outlineButtonText: { color: Colors.textPrimary, fontSize: FontSize.md, fontWeight: '600' },
    googleButton: {
        flexDirection: 'row',
        borderWidth: 1,
        borderColor: Colors.textPrimary,
        borderRadius: Radius.lg,
        paddingVertical: Spacing.md,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: Colors.textPrimary,
        minHeight: 50,
        ...Shadows.sm,
    },
    googleButtonIcon: { fontSize: FontSize.lg, fontWeight: '800', color: Colors.white, marginRight: Spacing.sm },
    googleButtonText: { color: Colors.white, fontSize: FontSize.md, fontWeight: '600' },
    input: {
        backgroundColor: Colors.cream,
        borderRadius: Radius.lg,
        paddingHorizontal: Spacing.lg,
        paddingVertical: Spacing.md,
        fontSize: FontSize.md,
        color: Colors.textPrimary,
        borderWidth: 1,
        borderColor: Colors.borderLight,
    },
});
