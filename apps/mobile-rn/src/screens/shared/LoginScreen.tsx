import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
    ActivityIndicator,
    BackHandler,
    KeyboardAvoidingView,
    Modal,
    Platform,
    ScrollView,
    StatusBar,
    StyleSheet,
    Text,
    TextInput,
    TouchableOpacity,
    View,
} from 'react-native';
import { FirebaseAuthTypes } from '@react-native-firebase/auth';
import { isErrorWithCode, statusCodes } from '@react-native-google-signin/google-signin';
import ReactNativeHapticFeedback from 'react-native-haptic-feedback';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AppIcon, BrandAppLogo } from '../../components/AppIcon';
import OtpVerificationCard, {
    OtpErrorInfo,
    OtpPhase,
} from '../../components/OtpVerificationCard';
import { useAuth } from '../../hooks/useAuth';
import { COUNTRY_DIAL_OPTIONS } from '../../utils/formatters';
import { isValidEmail, isValidGlobalPhone, isValidOTP } from '../../utils/validators';

type Step = 'PHONE' | 'OTP' | 'EMAIL' | 'EMAIL_SIGNUP';
type AccountMode = 'owner' | 'staff';
type AuthAction = 'otp' | 'email' | 'google' | null;
type FocusField = 'phone' | 'email' | 'password' | null;

const OBSIDIAN = '#161618';
const SAFFRON = '#EA580C';
const CANVAS = '#F6F6F4';
const HAIRLINE = 'rgba(17, 24, 39, 0.08)';

function haptic(type: 'selection' | 'impactLight' | 'notificationSuccess' = 'selection') {
    try {
        ReactNativeHapticFeedback.trigger(type, {
            enableVibrateFallback: false,
            ignoreAndroidSystemSettings: false,
        });
    } catch {
        // Ignore haptic failures on devices without compatible vibration hardware
    }
}

/** Maps Firebase Auth & Google Sign-In error codes to concise user-friendly messages. */
function friendlyError(err: any): string {
    if (isErrorWithCode(err)) {
        switch (err.code) {
            case statusCodes.PLAY_SERVICES_NOT_AVAILABLE:
                return 'Google Play Services is unavailable or needs an update.';
            case statusCodes.IN_PROGRESS:
                return 'Sign-in is already in progress.';
            case '10':
            case 'DEVELOPER_ERROR':
                return 'Google Sign-In configuration mismatch (check SHA-1 & Web Client ID).';
        }
    }

    const code = err?.code || '';
    switch (code) {
        case 'auth/invalid-phone-number':
            return 'Enter a valid 10-digit Indian mobile number.';
        case 'auth/too-many-requests':
            return 'Too many attempts. Wait a few minutes before retrying.';
        case 'auth/invalid-verification-code':
            return 'Incorrect verification code. Please check and try again.';
        case 'auth/session-expired':
            return 'Verification code expired. Request a fresh OTP.';
        case 'auth/app-not-authorized':
            return 'Phone authentication is not authorized for this build fingerprint (check SHA-1 & SHA-256 in Firebase).';
        case 'auth/missing-client-identifier':
            return 'Device verification failed. Please update Google Play Services / Chrome and try again.';
        case 'auth/invalid-email':
            return 'Please enter a valid email address.';
        case 'auth/user-disabled':
            return 'This account has been deactivated. Contact your owner.';
        case 'auth/user-not-found':
            return 'No account found with this email. Switch to Sign Up.';
        case 'auth/wrong-password':
        case 'auth/invalid-credential':
            return 'Incorrect email or password.';
        case 'auth/email-already-in-use':
            return 'An account already exists with this email. Sign in instead.';
        case 'auth/account-exists-with-different-credential':
            return 'This email uses another sign-in method (try Google or OTP).';
        case 'auth/weak-password':
            return 'Choose a password with at least 6 characters.';
        case 'auth/network-request-failed':
            return 'No internet connection. Check your network and retry.';
        case 'auth/operation-not-allowed':
            return 'This sign-in method is currently disabled in Firebase.';
        default:
            return err?.message || 'Unable to sign in. Please try again.';
    }
}

/** Official RestaurantOS app emblem using the crisp bundled squircle icon. */
function BrandEmblem() {
    return (
        <View style={styles.emblemBox}>
            <BrandAppLogo size={52} borderRadius={15} />
        </View>
    );
}

/** Crisp vector lock mark for footer trust line. */
function MicroLockIcon() {
    return <AppIcon name="lock" size={12} color="#9CA3AF" strokeWidth={2} />;
}

export default function LoginScreen() {
    const insets = useSafeAreaInsets();

    const [accountMode, setAccountMode] = useState<AccountMode>('staff');
    const [step, setStep] = useState<Step>('PHONE');
    const [countryDial, setCountryDial] = useState('+91');
    const [showDialPicker, setShowDialPicker] = useState(false);
    const [phone, setPhone] = useState('');
    const [otp, setOtp] = useState('');
    const [otpPhase, setOtpPhase] = useState<OtpPhase>('typing');
    const [otpError, setOtpError] = useState<OtpErrorInfo | null>(null);
    const [attemptsLeft, setAttemptsLeft] = useState(3);
    const [email, setEmail] = useState('');
    const [password, setPassword] = useState('');
    const [showPassword, setShowPassword] = useState(false);
    const [focusedField, setFocusedField] = useState<FocusField>(null);
    const [banner, setBanner] = useState<{ kind: 'error' | 'success'; text: string } | null>(null);
    const [confirmResult, setConfirmResult] =
        useState<FirebaseAuthTypes.ConfirmationResult | null>(null);
    const [resendCooldown, setResendCooldown] = useState(0);
    const [activeAction, setActiveAction] = useState<AuthAction>(null);

    const pendingCommitRef = useRef<(() => void) | null>(null);
    const errorResetTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const continueTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

    const clearOtpTimers = useCallback(() => {
        if (errorResetTimerRef.current) {
            clearTimeout(errorResetTimerRef.current);
            errorResetTimerRef.current = null;
        }
        if (continueTimerRef.current) {
            clearTimeout(continueTimerRef.current);
            continueTimerRef.current = null;
        }
    }, []);

    useEffect(() => {
        return () => {
            clearOtpTimers();
            if (pendingCommitRef.current) {
                const commit = pendingCommitRef.current;
                pendingCommitRef.current = null;
                commit();
            }
        };
    }, [clearOtpTimers]);

    const commitVerifiedSession = useCallback(() => {
        clearOtpTimers();
        const commit = pendingCommitRef.current;
        pendingCommitRef.current = null;
        commit?.();
    }, [clearOtpTimers]);

    const {
        isLoading,
        sendOTP,
        verifyOTP,
        loginWithEmail,
        signUpWithEmail,
        resetPassword,
        loginWithGoogle,
    } = useAuth();

    useEffect(() => {
        if (resendCooldown <= 0) return;
        const timer = setTimeout(() => setResendCooldown((c) => c - 1), 1000);
        return () => clearTimeout(timer);
    }, [resendCooldown]);

    const switchStep = (next: Step) => {
        haptic('selection');
        setBanner(null);
        setFocusedField(null);
        setStep(next);
    };

    useEffect(() => {
        const sub = BackHandler.addEventListener('hardwareBackPress', () => {
            if (showDialPicker) {
                setShowDialPicker(false);
                return true;
            }
            if (step === 'OTP') {
                clearOtpTimers();
                setOtp('');
                setOtpError(null);
                setOtpPhase('typing');
                setConfirmResult(null);
                setBanner(null);
                setStep('PHONE');
                return true;
            }
            if (step === 'EMAIL_SIGNUP') {
                setBanner(null);
                setStep('EMAIL');
                return true;
            }
            return false;
        });
        return () => sub.remove();
    }, [step, showDialPicker, clearOtpTimers]);

    // ─── Phone OTP ──────────────────────────────────────────────────────────
    const handleSendOTP = async (forceResend = false) => {
        setBanner(null);
        clearOtpTimers();
        const cleaned = phone.replace(/\D/g, '');
        if (!isValidGlobalPhone(cleaned)) {
            setBanner({
                kind: 'error',
                text: 'Enter a valid mobile number (7–15 digits).',
            });
            return;
        }
        const e164Phone = `${countryDial}${cleaned}`;
        setActiveAction('otp');
        try {
            const confirmation = await sendOTP(e164Phone, forceResend);
            haptic('notificationSuccess');
            setConfirmResult(confirmation);
            setOtp('');
            setOtpPhase('typing');
            setOtpError(null);
            setAttemptsLeft(3);
            pendingCommitRef.current = null;
            setResendCooldown(30);
            setStep('OTP');
        } catch (err: any) {
            setBanner({ kind: 'error', text: friendlyError(err) });
        } finally {
            setActiveAction(null);
        }
    };

    const handleVerifyOTP = async (otpCode?: string) => {
        setBanner(null);
        clearOtpTimers();
        const code = (otpCode ?? otp).trim();
        if (!isValidOTP(code)) {
            setOtpError({
                code: '',
                message: 'Enter the 6-digit code sent to your mobile',
            });
            return;
        }
        if (!confirmResult) {
            setBanner({ kind: 'error', text: 'OTP session expired. Request a new code.' });
            setStep('PHONE');
            return;
        }
        setActiveAction('otp');
        setOtpPhase('checking');
        setOtpError(null);
        try {
            const { commit } = await verifyOTP(confirmResult, code, {
                deferCommit: true,
                accountMode,
            });
            pendingCommitRef.current = commit;
            haptic('notificationSuccess');
            setOtpPhase('verified');
            continueTimerRef.current = setTimeout(() => {
                commitVerifiedSession();
            }, 1800);
        } catch (err: any) {
            const isStaffUninvited = err?.code === 'STAFF_NOT_INVITED';
            if (isStaffUninvited) {
                clearOtpTimers();
                setOtp('');
                setOtpPhase('typing');
                setOtpError(null);
                setConfirmResult(null);
                setStep('PHONE');
                setBanner({ kind: 'error', text: err.message });
                return;
            }
            const isMismatch = err?.code === 'auth/invalid-verification-code';
            const nextAttempts = isMismatch ? Math.max(0, attemptsLeft - 1) : attemptsLeft;
            if (isMismatch) {
                setAttemptsLeft(nextAttempts);
            }
            setOtpPhase('error');
            setOtpError({
                code: isMismatch ? code : '',
                message: isMismatch ? "didn't match" : friendlyError(err),
                attemptsLeft: isMismatch ? nextAttempts : undefined,
            });
            errorResetTimerRef.current = setTimeout(() => {
                setOtp('');
                setOtpPhase('typing');
            }, 900);
        } finally {
            setActiveAction(null);
        }
    };

    // ─── Email / Password ───────────────────────────────────────────────────
    const handleEmailAuth = async () => {
        setBanner(null);
        if (!isValidEmail(email)) {
            setBanner({ kind: 'error', text: 'Please enter a valid email address.' });
            return;
        }
        if (!password || password.length < 6) {
            setBanner({ kind: 'error', text: 'Password must be at least 6 characters.' });
            return;
        }
        setActiveAction('email');
        try {
            if (step === 'EMAIL_SIGNUP' && accountMode === 'owner') {
                await signUpWithEmail(email, password);
            } else {
                await loginWithEmail(email, password, accountMode);
            }
            haptic('notificationSuccess');
        } catch (err: any) {
            setBanner({ kind: 'error', text: friendlyError(err) });
        } finally {
            setActiveAction(null);
        }
    };

    const handleForgotPassword = async () => {
        setBanner(null);
        if (!isValidEmail(email)) {
            setBanner({
                kind: 'error',
                text: 'Enter your email address first so we know where to send the reset link.',
            });
            return;
        }
        setActiveAction('email');
        try {
            await resetPassword(email);
            haptic('notificationSuccess');
            setBanner({
                kind: 'success',
                text: `Password reset instructions sent to ${email.trim()}.`,
            });
        } catch (err: any) {
            setBanner({ kind: 'error', text: friendlyError(err) });
        } finally {
            setActiveAction(null);
        }
    };

    // ─── Google ─────────────────────────────────────────────────────────────
    const handleGoogleLogin = async () => {
        setBanner(null);
        setActiveAction('google');
        try {
            await loginWithGoogle();
            haptic('notificationSuccess');
        } catch (err: any) {
            if (isErrorWithCode(err) && err.code === statusCodes.SIGN_IN_CANCELLED) {
                return;
            }
            if (err?.code === 'SIGN_IN_CANCELLED' || err?.code === '12501') return;
            setBanner({ kind: 'error', text: friendlyError(err) });
        } finally {
            setActiveAction(null);
        }
    };

    const isEmailFlow = step === 'EMAIL' || step === 'EMAIL_SIGNUP';

    const cardTitle =
        step === 'OTP'
            ? 'Verify mobile number'
            : accountMode === 'staff'
              ? 'Staff & Waiter Sign In'
              : step === 'EMAIL_SIGNUP'
                ? 'Create owner workspace'
                : 'Owner & Manager Sign In';

    const cardSubtitle =
        step === 'OTP'
            ? `Enter the 6-digit code sent to ${countryDial} ${phone}`
            : accountMode === 'staff'
              ? 'Use the mobile number or email added by your Restaurant Owner.'
              : step === 'EMAIL_SIGNUP'
                ? 'Set up an email & password for counter and dashboard access.'
                : 'Use mobile OTP, email, or Google to access POS & live orders.';

    const switchAccountMode = (nextMode: AccountMode) => {
        if (nextMode === accountMode) return;
        haptic('selection');
        setBanner(null);
        setAccountMode(nextMode);
        if (nextMode === 'staff' && step === 'EMAIL_SIGNUP') {
            setStep('EMAIL');
        }
    };

    return (
        <KeyboardAvoidingView
            style={styles.root}
            behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        >
            <StatusBar barStyle="dark-content" backgroundColor={CANVAS} />

            {/* Subtle architectural top canvas accent */}
            <View style={styles.canvasBand} pointerEvents="none" />

            <ScrollView
                style={styles.root}
                contentContainerStyle={[
                    styles.scrollContent,
                    {
                        paddingTop: Math.max(insets.top + 20, 44),
                        paddingBottom: Math.max(insets.bottom + 24, 32),
                    },
                ]}
                keyboardShouldPersistTaps="handled"
                showsVerticalScrollIndicator={false}
            >
                {/* ── Brand Header ───────────────────────────────────────── */}
                <View style={styles.brandSection}>
                    <View style={styles.statusPill}>
                        <View style={styles.statusDot} />
                        <Text style={styles.statusPillText}>RESTOOS · CLOUD POS</Text>
                    </View>

                    <View style={styles.brandRow}>
                        <BrandEmblem />
                        <View>
                            <Text style={styles.brandName}>RestaurantOS</Text>
                            <Text style={styles.brandTagline}>
                                Billing, Kitchen &amp; Outlets in Sync
                            </Text>
                        </View>
                    </View>
                </View>

                {/* ── Main Auth Card ─────────────────────────────────────── */}
                <View style={styles.card}>
                    {step !== 'OTP' && (
                        <>
                            <View style={styles.roleSwitchTrack}>
                                <TouchableOpacity
                                    style={[
                                        styles.roleSwitchPill,
                                        accountMode === 'staff' && styles.roleSwitchPillActive,
                                    ]}
                                    onPress={() => switchAccountMode('staff')}
                                    disabled={isLoading}
                                    activeOpacity={0.85}
                                >
                                    <Text
                                        style={[
                                            styles.roleSwitchText,
                                            accountMode === 'staff' && styles.roleSwitchTextActive,
                                        ]}
                                    >
                                        Staff / Waiter
                                    </Text>
                                </TouchableOpacity>
                                <TouchableOpacity
                                    style={[
                                        styles.roleSwitchPill,
                                        accountMode === 'owner' && styles.roleSwitchPillActive,
                                    ]}
                                    onPress={() => switchAccountMode('owner')}
                                    disabled={isLoading}
                                    activeOpacity={0.85}
                                >
                                    <Text
                                        style={[
                                            styles.roleSwitchText,
                                            accountMode === 'owner' && styles.roleSwitchTextActive,
                                        ]}
                                    >
                                        Owner / Manager
                                    </Text>
                                </TouchableOpacity>
                            </View>
                            <Text style={styles.cardTitle}>{cardTitle}</Text>
                            <Text style={styles.cardSubtitle}>{cardSubtitle}</Text>
                        </>
                    )}

                    {/* Segmented Mode Switcher (Phone OTP | Email) */}
                    {step !== 'OTP' && (
                        <View style={styles.segmentTrack}>
                            <TouchableOpacity
                                style={[
                                    styles.segmentPill,
                                    step === 'PHONE' && styles.segmentPillActive,
                                ]}
                                onPress={() => switchStep('PHONE')}
                                disabled={isLoading}
                                activeOpacity={0.85}
                            >
                                <Text
                                    style={[
                                        styles.segmentText,
                                        step === 'PHONE' && styles.segmentTextActive,
                                    ]}
                                >
                                    Mobile OTP
                                </Text>
                            </TouchableOpacity>
                            <TouchableOpacity
                                style={[
                                    styles.segmentPill,
                                    isEmailFlow && styles.segmentPillActive,
                                ]}
                                onPress={() => switchStep('EMAIL')}
                                disabled={isLoading}
                                activeOpacity={0.85}
                            >
                                <Text
                                    style={[
                                        styles.segmentText,
                                        isEmailFlow && styles.segmentTextActive,
                                    ]}
                                >
                                    Email &amp; Password
                                </Text>
                            </TouchableOpacity>
                        </View>
                    )}

                    {/* Inline Feedback Banner */}
                    {banner && (
                        <View
                            style={[
                                styles.banner,
                                banner.kind === 'error' ? styles.bannerError : styles.bannerSuccess,
                            ]}
                        >
                            <View
                                style={[
                                    styles.bannerDot,
                                    {
                                        backgroundColor:
                                            banner.kind === 'error' ? '#DC2626' : '#16A34A',
                                    },
                                ]}
                            />
                            <Text
                                style={[
                                    styles.bannerText,
                                    {
                                        color: banner.kind === 'error' ? '#991B1B' : '#166534',
                                    },
                                ]}
                            >
                                {banner.text}
                            </Text>
                        </View>
                    )}

                    {/* ── STEP 1: PHONE NUMBER ───────────────────────────── */}
                    {step === 'PHONE' && (
                        <View>
                            <Text style={styles.fieldLabel}>Mobile Number</Text>
                            <View
                                style={[
                                    styles.phoneWrap,
                                    focusedField === 'phone' && styles.inputFocused,
                                ]}
                            >
                                <TouchableOpacity
                                    style={styles.countryTag}
                                    onPress={() => setShowDialPicker(true)}
                                    activeOpacity={0.7}
                                >
                                    <Text style={styles.countryCode}>{countryDial} ▾</Text>
                                </TouchableOpacity>
                                <View style={styles.countryDivider} />
                                <TextInput
                                    style={styles.phoneInput}
                                    placeholder={countryDial === '+91' ? '98765 43210' : 'Phone number'}
                                    placeholderTextColor="#9CA3AF"
                                    keyboardType="phone-pad"
                                    maxLength={15}
                                    value={phone}
                                    onChangeText={(t) => {
                                        setBanner(null);
                                        setPhone(t.replace(/\D/g, ''));
                                    }}
                                    onFocus={() => setFocusedField('phone')}
                                    onBlur={() => setFocusedField(null)}
                                    editable={!isLoading}
                                    returnKeyType="done"
                                    onSubmitEditing={() => handleSendOTP(false)}
                                />
                            </View>
                            <Modal
                                visible={showDialPicker}
                                transparent
                                animationType="fade"
                                onRequestClose={() => setShowDialPicker(false)}
                            >
                                <TouchableOpacity
                                    style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.4)', justifyContent: 'center', padding: 24 }}
                                    activeOpacity={1}
                                    onPress={() => setShowDialPicker(false)}
                                >
                                    <View style={{ backgroundColor: '#FFFFFF', borderRadius: 16, maxHeight: '70%', padding: 16 }}>
                                        <Text style={{ fontSize: 16, fontWeight: '700', marginBottom: 12, color: '#111827' }}>
                                            Select Country Code
                                        </Text>
                                        <ScrollView>
                                            {COUNTRY_DIAL_OPTIONS.map((opt) => (
                                                <TouchableOpacity
                                                    key={opt.code}
                                                    style={{
                                                        paddingVertical: 12,
                                                        paddingHorizontal: 10,
                                                        borderBottomWidth: 1,
                                                        borderBottomColor: HAIRLINE,
                                                        backgroundColor: countryDial === opt.code ? '#FFF7ED' : 'transparent',
                                                        borderRadius: 8,
                                                    }}
                                                    onPress={() => {
                                                        setCountryDial(opt.code);
                                                        setShowDialPicker(false);
                                                    }}
                                                >
                                                    <Text style={{ fontSize: 15, fontWeight: '600', color: '#111827' }}>
                                                        {opt.label}
                                                    </Text>
                                                </TouchableOpacity>
                                            ))}
                                        </ScrollView>
                                    </View>
                                </TouchableOpacity>
                            </Modal>

                            <TouchableOpacity
                                style={[styles.primaryBtn, isLoading && styles.btnDisabled]}
                                onPress={() => handleSendOTP(false)}
                                disabled={isLoading}
                                activeOpacity={0.88}
                            >
                                {isLoading && activeAction === 'otp' ? (
                                    <ActivityIndicator color="#FFFFFF" />
                                ) : (
                                    <Text style={styles.primaryBtnText}>Send Verification Code</Text>
                                )}
                            </TouchableOpacity>
                        </View>
                    )}

                    {/* ── STEP 2: 6-DIGIT OTP VERIFICATION ───────────────── */}
                    {step === 'OTP' && (
                        <OtpVerificationCard
                            phoneDigits={phone}
                            otp={otp}
                            phase={otpPhase}
                            errorInfo={otpError}
                            resendCooldown={resendCooldown}
                            onChangeOtp={(nextCode) => {
                                if (otpPhase === 'error') {
                                    clearOtpTimers();
                                    setOtpPhase('typing');
                                }
                                setOtpError(null);
                                setOtp(nextCode);
                            }}
                            onSubmitCode={(code) => handleVerifyOTP(code)}
                            onResend={() => handleSendOTP(true)}
                            onChangeNumber={() => {
                                clearOtpTimers();
                                setOtp('');
                                setOtpError(null);
                                setOtpPhase('typing');
                                setConfirmResult(null);
                                switchStep('PHONE');
                            }}
                            onContinue={commitVerifiedSession}
                        />
                    )}

                    {/* ── STEP 3: EMAIL SIGN IN / SIGN UP ────────────────── */}
                    {isEmailFlow && (
                        <View>
                            {/* Clean Sign In / Sign Up inline mode switch (Owner mode only) */}
                            {accountMode === 'owner' && (
                            <View style={styles.authModeRow}>
                                <TouchableOpacity
                                    style={[
                                        styles.authModeChip,
                                        step === 'EMAIL' && styles.authModeChipActive,
                                    ]}
                                    onPress={() => switchStep('EMAIL')}
                                    disabled={isLoading}
                                >
                                    <Text
                                        style={[
                                            styles.authModeText,
                                            step === 'EMAIL' && styles.authModeTextActive,
                                        ]}
                                    >
                                        Existing Account
                                    </Text>
                                </TouchableOpacity>
                                <TouchableOpacity
                                    style={[
                                        styles.authModeChip,
                                        step === 'EMAIL_SIGNUP' && styles.authModeChipActive,
                                    ]}
                                    onPress={() => switchStep('EMAIL_SIGNUP')}
                                    disabled={isLoading}
                                >
                                    <Text
                                        style={[
                                            styles.authModeText,
                                            step === 'EMAIL_SIGNUP' && styles.authModeTextActive,
                                        ]}
                                    >
                                        Create Account
                                    </Text>
                                </TouchableOpacity>
                            </View>
                            )}

                            <Text style={styles.fieldLabel}>Work Email</Text>
                            <View
                                style={[
                                    styles.inputShell,
                                    focusedField === 'email' && styles.inputFocused,
                                ]}
                            >
                                <TextInput
                                    style={styles.textInput}
                                    placeholder="owner@restaurant.com"
                                    placeholderTextColor="#9CA3AF"
                                    keyboardType="email-address"
                                    autoCapitalize="none"
                                    autoCorrect={false}
                                    textContentType="emailAddress"
                                    value={email}
                                    onChangeText={(v) => {
                                        setBanner(null);
                                        setEmail(v);
                                    }}
                                    onFocus={() => setFocusedField('email')}
                                    onBlur={() => setFocusedField(null)}
                                    editable={!isLoading}
                                />
                            </View>

                            <View style={styles.passwordHeader}>
                                <Text style={[styles.fieldLabel, { marginBottom: 0 }]}>Password</Text>
                                {step === 'EMAIL' && (
                                    <TouchableOpacity
                                        onPress={handleForgotPassword}
                                        disabled={isLoading}
                                    >
                                        <Text style={styles.inlineLink}>Forgot password?</Text>
                                    </TouchableOpacity>
                                )}
                            </View>
                            <View
                                style={[
                                    styles.inputShell,
                                    styles.passwordRow,
                                    focusedField === 'password' && styles.inputFocused,
                                ]}
                            >
                                <TextInput
                                    style={[styles.textInput, { flex: 1 }]}
                                    placeholder={
                                        step === 'EMAIL_SIGNUP'
                                            ? 'Minimum 6 characters'
                                            : 'Enter your password'
                                    }
                                    placeholderTextColor="#9CA3AF"
                                    secureTextEntry={!showPassword}
                                    textContentType={
                                        step === 'EMAIL_SIGNUP' ? 'newPassword' : 'password'
                                    }
                                    value={password}
                                    onChangeText={(v) => {
                                        setBanner(null);
                                        setPassword(v);
                                    }}
                                    onFocus={() => setFocusedField('password')}
                                    onBlur={() => setFocusedField(null)}
                                    editable={!isLoading}
                                    returnKeyType="done"
                                    onSubmitEditing={handleEmailAuth}
                                />
                                <TouchableOpacity
                                    style={styles.eyeToggle}
                                    onPress={() => {
                                        haptic('selection');
                                        setShowPassword((s) => !s);
                                    }}
                                    hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
                                >
                                    <Text style={styles.eyeToggleText}>
                                        {showPassword ? 'Hide' : 'Show'}
                                    </Text>
                                </TouchableOpacity>
                            </View>

                            <TouchableOpacity
                                style={[
                                    styles.primaryBtn,
                                    { marginTop: 18 },
                                    isLoading && styles.btnDisabled,
                                ]}
                                onPress={handleEmailAuth}
                                disabled={isLoading}
                                activeOpacity={0.88}
                            >
                                {isLoading && activeAction === 'email' ? (
                                    <ActivityIndicator color="#FFFFFF" />
                                ) : (
                                    <Text style={styles.primaryBtnText}>
                                        {step === 'EMAIL_SIGNUP'
                                            ? 'Create Account'
                                            : 'Sign In with Email'}
                                    </Text>
                                )}
                            </TouchableOpacity>
                        </View>
                    )}

                    {/* ── Google Sign-In Section (Owner/Manager signup & sign-in) ──────── */}
                    {step !== 'OTP' && accountMode === 'owner' && (
                        <>
                            <View style={styles.dividerRow}>
                                <View style={styles.dividerLine} />
                                <Text style={styles.dividerLabel}>or continue with</Text>
                                <View style={styles.dividerLine} />
                            </View>

                            <TouchableOpacity
                                style={[styles.googleBtn, isLoading && styles.btnDisabled]}
                                onPress={handleGoogleLogin}
                                disabled={isLoading}
                                activeOpacity={0.85}
                            >
                                {isLoading && activeAction === 'google' ? (
                                    <ActivityIndicator color={OBSIDIAN} />
                                ) : (
                                    <View style={styles.googleInner}>
                                        <View style={styles.googleBadge}>
                                            <Text style={styles.googleG}>G</Text>
                                        </View>
                                        <Text style={styles.googleBtnText}>
                                            Continue with Google
                                        </Text>
                                    </View>
                                )}
                            </TouchableOpacity>
                        </>
                    )}
                </View>

                {/* ── Footer Trust Line ──────────────────────────────────── */}
                <View style={styles.footerRow}>
                    <MicroLockIcon />
                    <Text style={styles.footerText}>
                        Encrypted session · Synced live with RestoOS Web
                    </Text>
                </View>
            </ScrollView>
        </KeyboardAvoidingView>
    );
}

const styles = StyleSheet.create({
    root: {
        flex: 1,
        backgroundColor: CANVAS,
    },
    canvasBand: {
        position: 'absolute',
        top: 0,
        left: 0,
        right: 0,
        height: 220,
        backgroundColor: '#EFECE6',
        borderBottomWidth: 1,
        borderBottomColor: 'rgba(17, 24, 39, 0.05)',
    },
    scrollContent: {
        flexGrow: 1,
        justifyContent: 'center',
        paddingHorizontal: 20,
    },

    // Brand Header
    brandSection: {
        marginBottom: 22,
        paddingHorizontal: 2,
    },
    statusPill: {
        alignSelf: 'flex-start',
        flexDirection: 'row',
        alignItems: 'center',
        backgroundColor: '#FFFFFF',
        borderWidth: 1,
        borderColor: HAIRLINE,
        borderRadius: 999,
        paddingHorizontal: 10,
        paddingVertical: 5,
        marginBottom: 14,
        gap: 6,
    },
    statusDot: {
        width: 7,
        height: 7,
        borderRadius: 4,
        backgroundColor: '#16A34A',
    },
    statusPillText: {
        fontSize: 10,
        fontWeight: '700',
        letterSpacing: 1.1,
        color: '#4B5563',
    },
    brandRow: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 14,
    },
    emblemBox: {
        width: 52,
        height: 52,
        borderRadius: 15,
        backgroundColor: OBSIDIAN,
        alignItems: 'center',
        justifyContent: 'center',
        shadowColor: '#000',
        shadowOffset: { width: 0, height: 6 },
        shadowOpacity: 0.14,
        shadowRadius: 12,
        elevation: 5,
    },
    clocheKnob: {
        width: 6,
        height: 4,
        borderRadius: 3,
        backgroundColor: SAFFRON,
        marginBottom: 1,
    },
    clocheDome: {
        width: 24,
        height: 12,
        borderTopLeftRadius: 12,
        borderTopRightRadius: 12,
        backgroundColor: '#FFFFFF',
    },
    clocheTray: {
        width: 28,
        height: 2.5,
        borderRadius: 2,
        backgroundColor: SAFFRON,
        marginTop: 2.5,
    },
    brandName: {
        fontSize: 25,
        fontWeight: '800',
        color: '#111827',
        letterSpacing: -0.7,
    },
    brandTagline: {
        fontSize: 13,
        fontWeight: '500',
        color: '#6B7280',
        marginTop: 1,
    },

    // Card
    card: {
        backgroundColor: '#FFFFFF',
        borderRadius: 24,
        padding: 22,
        borderWidth: 1,
        borderColor: HAIRLINE,
        shadowColor: '#111827',
        shadowOffset: { width: 0, height: 10 },
        shadowOpacity: 0.06,
        shadowRadius: 24,
        elevation: 4,
    },
    cardTitle: {
        fontSize: 20,
        fontWeight: '800',
        color: '#111827',
        letterSpacing: -0.4,
    },
    cardSubtitle: {
        fontSize: 13,
        lineHeight: 19,
        color: '#6B7280',
        marginTop: 4,
        marginBottom: 18,
    },

    // Segmented Switcher
    roleSwitchTrack: {
        flexDirection: 'row',
        backgroundColor: '#161618',
        borderRadius: 14,
        padding: 4,
        marginBottom: 16,
    },
    roleSwitchPill: {
        flex: 1,
        paddingVertical: 8,
        borderRadius: 11,
        alignItems: 'center',
        justifyContent: 'center',
    },
    roleSwitchPillActive: {
        backgroundColor: '#EA580C',
    },
    roleSwitchText: {
        fontSize: 12.5,
        fontWeight: '700',
        color: '#9CA3AF',
    },
    roleSwitchTextActive: {
        color: '#FFFFFF',
    },
    segmentTrack: {
        flexDirection: 'row',
        backgroundColor: '#F3F4F6',
        borderRadius: 14,
        padding: 4,
        marginBottom: 18,
    },
    segmentPill: {
        flex: 1,
        paddingVertical: 9,
        borderRadius: 11,
        alignItems: 'center',
        justifyContent: 'center',
    },
    segmentPillActive: {
        backgroundColor: '#FFFFFF',
        shadowColor: '#000',
        shadowOffset: { width: 0, height: 2 },
        shadowOpacity: 0.07,
        shadowRadius: 4,
        elevation: 2,
    },
    segmentText: {
        fontSize: 13,
        fontWeight: '600',
        color: '#6B7280',
    },
    segmentTextActive: {
        color: '#111827',
        fontWeight: '700',
    },

    // Inline Feedback Banner
    banner: {
        flexDirection: 'row',
        alignItems: 'flex-start',
        gap: 9,
        paddingHorizontal: 12,
        paddingVertical: 10,
        borderRadius: 12,
        borderWidth: 1,
        marginBottom: 16,
    },
    bannerError: {
        backgroundColor: '#FEF2F2',
        borderColor: '#FECACA',
    },
    bannerSuccess: {
        backgroundColor: '#F0FDF4',
        borderColor: '#BBF7D0',
    },
    bannerDot: {
        width: 7,
        height: 7,
        borderRadius: 4,
        marginTop: 5,
    },
    bannerText: {
        flex: 1,
        fontSize: 12.5,
        lineHeight: 18,
        fontWeight: '600',
    },

    // Inputs
    fieldLabel: {
        fontSize: 12,
        fontWeight: '700',
        color: '#374151',
        letterSpacing: 0.3,
        marginBottom: 7,
    },
    phoneWrap: {
        flexDirection: 'row',
        alignItems: 'center',
        backgroundColor: '#F9FAFB',
        borderRadius: 14,
        borderWidth: 1.5,
        borderColor: '#E5E7EB',
        height: 54,
        marginBottom: 16,
        overflow: 'hidden',
    },
    countryTag: {
        flexDirection: 'row',
        alignItems: 'center',
        paddingHorizontal: 14,
        gap: 7,
        height: '100%',
    },
    flagMini: {
        width: 16,
        height: 11,
        borderRadius: 2,
        overflow: 'hidden',
        borderWidth: 0.5,
        borderColor: 'rgba(0,0,0,0.12)',
    },
    flagBar: {
        flex: 1,
    },
    countryCode: {
        fontSize: 15,
        fontWeight: '700',
        color: '#111827',
    },
    countryDivider: {
        width: 1,
        height: 24,
        backgroundColor: '#E5E7EB',
    },
    phoneInput: {
        flex: 1,
        paddingHorizontal: 14,
        fontSize: 17,
        fontWeight: '600',
        color: '#111827',
        letterSpacing: 1.2,
        fontVariant: ['tabular-nums'],
    },
    inputShell: {
        backgroundColor: '#F9FAFB',
        borderRadius: 14,
        borderWidth: 1.5,
        borderColor: '#E5E7EB',
        minHeight: 52,
        justifyContent: 'center',
    },
    inputFocused: {
        backgroundColor: '#FFFFFF',
        borderColor: OBSIDIAN,
    },
    textInput: {
        paddingHorizontal: 14,
        paddingVertical: 13,
        fontSize: 15,
        fontWeight: '500',
        color: '#111827',
    },
    passwordHeader: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        marginTop: 14,
        marginBottom: 7,
    },
    passwordRow: {
        flexDirection: 'row',
        alignItems: 'center',
        paddingRight: 10,
    },
    eyeToggle: {
        paddingHorizontal: 10,
        paddingVertical: 6,
        borderRadius: 8,
        backgroundColor: '#EFEFEF',
    },
    eyeToggleText: {
        fontSize: 11.5,
        fontWeight: '700',
        color: '#374151',
    },
    inlineLink: {
        fontSize: 12.5,
        fontWeight: '700',
        color: SAFFRON,
    },

    // Email sub-tabs
    authModeRow: {
        flexDirection: 'row',
        gap: 8,
        marginBottom: 16,
    },
    authModeChip: {
        paddingHorizontal: 12,
        paddingVertical: 6,
        borderRadius: 999,
        borderWidth: 1,
        borderColor: '#E5E7EB',
        backgroundColor: '#FFFFFF',
    },
    authModeChipActive: {
        backgroundColor: '#FFF7ED',
        borderColor: '#FDBA74',
    },
    authModeText: {
        fontSize: 12,
        fontWeight: '600',
        color: '#6B7280',
    },
    authModeTextActive: {
        color: '#C2410C',
        fontWeight: '700',
    },

    // Primary CTA
    primaryBtn: {
        backgroundColor: OBSIDIAN,
        borderRadius: 14,
        height: 52,
        alignItems: 'center',
        justifyContent: 'center',
        shadowColor: OBSIDIAN,
        shadowOffset: { width: 0, height: 6 },
        shadowOpacity: 0.16,
        shadowRadius: 12,
        elevation: 3,
    },
    btnDisabled: {
        opacity: 0.55,
    },
    primaryBtnText: {
        color: '#FFFFFF',
        fontSize: 15,
        fontWeight: '700',
        letterSpacing: 0.1,
    },

    // Divider & Google
    dividerRow: {
        flexDirection: 'row',
        alignItems: 'center',
        marginVertical: 18,
    },
    dividerLine: {
        flex: 1,
        height: 1,
        backgroundColor: '#E5E7EB',
    },
    dividerLabel: {
        paddingHorizontal: 12,
        fontSize: 12,
        fontWeight: '600',
        color: '#9CA3AF',
    },
    googleBtn: {
        height: 52,
        borderRadius: 14,
        borderWidth: 1.5,
        borderColor: '#E5E7EB',
        backgroundColor: '#FFFFFF',
        alignItems: 'center',
        justifyContent: 'center',
    },
    googleInner: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 10,
    },
    googleBadge: {
        width: 24,
        height: 24,
        borderRadius: 12,
        backgroundColor: '#F3F4F6',
        alignItems: 'center',
        justifyContent: 'center',
    },
    googleG: {
        fontSize: 14,
        fontWeight: '800',
        color: '#111827',
    },
    googleBtnText: {
        fontSize: 15,
        fontWeight: '700',
        color: '#111827',
    },

    // Footer
    footerRow: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 6,
        marginTop: 22,
    },
    lockWrap: {
        alignItems: 'center',
        width: 11,
        height: 12,
        justifyContent: 'flex-end',
    },
    lockShackle: {
        width: 7,
        height: 5,
        borderTopLeftRadius: 4,
        borderTopRightRadius: 4,
        borderWidth: 1.5,
        borderBottomWidth: 0,
        borderColor: '#9CA3AF',
        marginBottom: -0.5,
    },
    lockBody: {
        width: 10,
        height: 7,
        borderRadius: 2,
        backgroundColor: '#9CA3AF',
    },
    footerText: {
        fontSize: 12,
        fontWeight: '500',
        color: '#9CA3AF',
    },
});
