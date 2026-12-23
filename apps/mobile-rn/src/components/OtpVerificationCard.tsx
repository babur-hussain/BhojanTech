import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
    Clipboard,
    Pressable,
    StyleSheet,
    Text,
    TextInput,
    TouchableOpacity,
    useWindowDimensions,
    View,
} from 'react-native';
import Animated, {
    Easing,
    FadeIn,
    FadeOut,
    useAnimatedStyle,
    useSharedValue,
    withRepeat,
    withSequence,
    withSpring,
    withTiming,
} from 'react-native-reanimated';
import ReactNativeHapticFeedback from 'react-native-haptic-feedback';

export type OtpPhase = 'typing' | 'checking' | 'error' | 'verified';

export interface OtpErrorInfo {
    code: string;
    message: string;
    attemptsLeft?: number;
}

interface OtpVerificationCardProps {
    phoneDigits: string;
    otp: string;
    phase: OtpPhase;
    errorInfo: OtpErrorInfo | null;
    resendCooldown: number;
    onChangeOtp: (code: string) => void;
    onSubmitCode: (code: string) => void;
    onResend: () => void;
    onChangeNumber: () => void;
    onContinue: () => void;
}

const OBSIDIAN = '#141416';
const TRACK_BG = '#F1F2F4';
const EMERALD = '#16A34A';
const CRIMSON = '#EF4444';
const TRACK_PAD = 4;
const GAP_W = 18;

function fireHaptic(
    type: 'selection' | 'impactLight' | 'notificationSuccess' | 'notificationError',
) {
    ReactNativeHapticFeedback.trigger(type, {
        enableVibrateFallback: false,
        ignoreAndroidSystemSettings: false,
    });
}

/** Formats phone number for OTP hint (supports E.164 international or 10-digit numbers). */
function formatMaskedPhone(phoneInput: string): string {
    const trimmed = (phoneInput || '').trim();
    if (trimmed.startsWith('+')) {
        const spaceIdx = trimmed.indexOf(' ');
        if (spaceIdx > 0) {
            const dial = trimmed.slice(0, spaceIdx);
            const rest = trimmed.slice(spaceIdx + 1).replace(/\D/g, '');
            if (rest.length >= 6) {
                return `${dial} ${rest.slice(0, 2)}••• ••${rest.slice(-3)}`;
            }
        }
        const digits = trimmed.replace(/\D/g, '');
        if (digits.length >= 6) return `+${digits.slice(0, 4)}•••${digits.slice(-3)}`;
        return trimmed;
    }
    const clean = trimmed.replace(/\D/g, '').slice(-10);
    if (clean.length < 10) return clean;
    return `+91 ${clean.slice(0, 2)}••• ••${clean.slice(7)}`;
}

/** Formats seconds into `0:XX` matching the countdown aesthetic. */
function formatCountdown(seconds: number): string {
    const mins = Math.floor(seconds / 60);
    const secs = seconds % 60;
    return `${mins}:${secs.toString().padStart(2, '0')}`;
}

/** Crisp geometric clipboard icon built from hairline Views. */
function ClipboardIcon({ muted }: { muted?: boolean }) {
    const stroke = muted ? '#D1D5DB' : '#6B7280';
    return (
        <View style={styles.clipWrap}>
            <View style={[styles.clipTab, { backgroundColor: stroke }]} />
            <View style={[styles.clipBody, { borderColor: stroke }]} />
        </View>
    );
}

/** Precision double-stroke emerald checkmark that springs into place when verified. */
function AnimatedVerifiedCheckmark() {
    const ringScale = useSharedValue(0.6);
    const checkScale = useSharedValue(0.35);
    const checkRotate = useSharedValue(-28);

    useEffect(() => {
        ringScale.value = withSpring(1, { damping: 14, stiffness: 180 });
        checkScale.value = withSpring(1, { damping: 12, stiffness: 210 });
        checkRotate.value = withSpring(0, { damping: 14, stiffness: 180 });
    }, [ringScale, checkScale, checkRotate]);

    const ringStyle = useAnimatedStyle(() => ({
        transform: [{ scale: ringScale.value }],
    }));

    const checkStyle = useAnimatedStyle(() => ({
        transform: [
            { scale: checkScale.value },
            { rotate: `${checkRotate.value}deg` },
        ],
    }));

    return (
        <Animated.View style={[styles.verifiedRing, ringStyle]}>
            <Animated.View style={[styles.checkCanvas, checkStyle]}>
                <View style={styles.checkShortLeg} />
                <View style={styles.checkLongLeg} />
            </Animated.View>
        </Animated.View>
    );
}

/** Single digit cell inside a 3-digit cluster with pop-in numeral or blinking cursor. */
function OtpDigitCell({
    digit,
    isActiveCursor,
    slotSize,
    caretOpacity,
}: {
    digit: string;
    isActiveCursor: boolean;
    slotSize: number;
    caretOpacity: Animated.SharedValue<number>;
}) {
    const popScale = useSharedValue(digit ? 1 : 0.6);

    useEffect(() => {
        if (digit) {
            popScale.value = 0.62;
            popScale.value = withSpring(1, { damping: 14, stiffness: 280 });
        } else {
            popScale.value = 0.62;
        }
    }, [digit, popScale]);

    const digitStyle = useAnimatedStyle(() => ({
        transform: [{ scale: popScale.value }],
    }));

    const caretStyle = useAnimatedStyle(() => ({
        opacity: caretOpacity.value,
    }));

    return (
        <View style={[styles.slot, { width: slotSize, height: slotSize }]}>
            {digit !== '' ? (
                <Animated.Text style={[styles.slotDigit, digitStyle]}>
                    {digit}
                </Animated.Text>
            ) : isActiveCursor ? (
                <Animated.View style={[styles.cursorBar, caretStyle]} />
            ) : (
                <View style={styles.emptyDot} />
            )}
        </View>
    );
}

/**
 * 3+3 obsidian capsule OTP verification card inspired by tactile micro-interactions:
 * continuous black pill fill, checking convergence, spring shake on mismatch,
 * clipboard paste, tabular cooldown, and emerald verified confirmation.
 */
export default function OtpVerificationCard({
    phoneDigits,
    otp,
    phase,
    errorInfo,
    resendCooldown,
    onChangeOtp,
    onSubmitCode,
    onResend,
    onChangeNumber,
    onContinue,
}: OtpVerificationCardProps) {
    const { width } = useWindowDimensions();
    const inputRef = useRef<TextInput>(null);
    const [pasteHint, setPasteHint] = useState<string | null>(null);

    // Compute exact slot width so the 3+3 capsule never clips even on 360dp devices
    const slotSize = useMemo(() => {
        const innerCardWidth = Math.max(240, width - 40 - 44);
        const computed = Math.floor((innerCardWidth - GAP_W - TRACK_PAD * 4) / 6);
        return Math.min(41, Math.max(34, computed));
    }, [width]);

    const clusterW = slotSize * 3 + TRACK_PAD * 2;
    const clusterH = slotSize + TRACK_PAD * 2;

    const displayedCode =
        phase === 'error' && errorInfo?.code ? errorInfo.code : otp;
    const leftCount = Math.min(displayedCode.length, 3);
    const rightCount = Math.max(0, Math.min(displayedCode.length - 3, 3));

    const leftFillW = useSharedValue(0);
    const rightFillW = useSharedValue(0);
    const convergeOffset = useSharedValue(0);
    const dividerOpacity = useSharedValue(1);
    const shakeX = useSharedValue(0);
    const trackScale = useSharedValue(1);
    const caretOpacity = useSharedValue(1);

    // Subtle blinking caret animation on the next unfilled slot
    useEffect(() => {
        caretOpacity.value = withRepeat(
            withSequence(
                withTiming(0.18, { duration: 480, easing: Easing.inOut(Easing.quad) }),
                withTiming(1, { duration: 480, easing: Easing.inOut(Easing.quad) }),
            ),
            -1,
            false,
        );
    }, [caretOpacity]);

    // Animate continuous obsidian capsule fill per cluster
    useEffect(() => {
        const targetLeft = leftCount === 0 ? 0 : leftCount * slotSize;
        const targetRight = rightCount === 0 ? 0 : rightCount * slotSize;
        const springCfg = { damping: 18, stiffness: 260, mass: 0.65 };
        leftFillW.value = withSpring(targetLeft, springCfg);
        rightFillW.value = withSpring(targetRight, springCfg);
    }, [leftCount, rightCount, slotSize, leftFillW, rightFillW]);

    // Phase choreography: typing / checking / error shake / verified
    useEffect(() => {
        if (phase === 'checking') {
            convergeOffset.value = withSpring(5, { damping: 16, stiffness: 200 });
            dividerOpacity.value = withTiming(0.25, { duration: 180 });
            trackScale.value = withRepeat(
                withSequence(
                    withTiming(0.985, { duration: 520 }),
                    withTiming(1, { duration: 520 }),
                ),
                -1,
                false,
            );
        } else if (phase === 'error') {
            convergeOffset.value = withSpring(0, { damping: 16, stiffness: 220 });
            dividerOpacity.value = withTiming(1, { duration: 150 });
            trackScale.value = withTiming(1, { duration: 150 });
            fireHaptic('notificationError');
            shakeX.value = withSequence(
                withTiming(-10, { duration: 50 }),
                withTiming(10, { duration: 55 }),
                withTiming(-8, { duration: 55 }),
                withTiming(8, { duration: 55 }),
                withTiming(-4, { duration: 50 }),
                withTiming(0, { duration: 60 }),
            );
        } else {
            convergeOffset.value = withSpring(0, { damping: 16, stiffness: 220 });
            dividerOpacity.value = withTiming(1, { duration: 180 });
            trackScale.value = withTiming(1, { duration: 160 });
        }
    }, [phase, convergeOffset, dividerOpacity, shakeX, trackScale]);

    // Focus keyboard cleanly when returning to typing after error/clear
    useEffect(() => {
        if (phase === 'typing' && otp.length === 0) {
            const timer = setTimeout(() => inputRef.current?.focus(), 80);
            return () => clearTimeout(timer);
        }
    }, [phase, otp.length]);

    const trackRowStyle = useAnimatedStyle(() => ({
        transform: [
            { translateX: shakeX.value },
            { scale: trackScale.value },
        ],
    }));

    const leftClusterStyle = useAnimatedStyle(() => ({
        transform: [{ translateX: convergeOffset.value }],
    }));

    const rightClusterStyle = useAnimatedStyle(() => ({
        transform: [{ translateX: -convergeOffset.value }],
    }));

    const leftCapsuleStyle = useAnimatedStyle(() => ({
        width: leftFillW.value,
        opacity: leftFillW.value > 2 ? 1 : 0,
    }));

    const rightCapsuleStyle = useAnimatedStyle(() => ({
        width: rightFillW.value,
        opacity: rightFillW.value > 2 ? 1 : 0,
    }));

    const dividerStyle = useAnimatedStyle(() => ({
        opacity: dividerOpacity.value,
    }));

    const handlePasteCode = async () => {
        if (phase === 'checking' || phase === 'verified') return;
        setPasteHint(null);
        fireHaptic('selection');
        try {
            const raw = await Clipboard.getString();
            const match = raw?.match(/\d{6}/);
            const extracted = match
                ? match[0]
                : (raw || '').replace(/\D/g, '').slice(0, 6);

            if (extracted.length < 6) {
                setPasteHint('No 6-digit code in clipboard');
                return;
            }
            onChangeOtp(extracted);
            fireHaptic('impactLight');
            onSubmitCode(extracted);
        } catch {
            setPasteHint('Unable to read clipboard');
        }
    };

    const isEditable = phase === 'typing' || phase === 'error';
    const isMutedControls = phase === 'checking' || phase === 'verified';
    const activeSlotIndex = isEditable ? Math.min(displayedCode.length, 5) : -1;

    return (
        <View style={styles.container}>
            {/* Top Centered Brand Mark */}
            <View style={styles.topMarkWrap}>
                <View style={styles.topMark}>
                    <View style={styles.markKnob} />
                    <View style={styles.markDome} />
                    <View style={styles.markTray} />
                </View>
            </View>

            {/* Title & Subtitle */}
            <Text style={styles.title}>
                {phase === 'verified' ? 'Verified' : 'Enter verification code'}
            </Text>

            {phase === 'verified' ? (
                <Animated.Text
                    entering={FadeIn.duration(240)}
                    style={styles.subtitle}
                >
                    You&apos;re signed in to RestaurantOS.{'\n'}This device is now trusted.
                </Animated.Text>
            ) : (
                <View style={styles.subtitleWrap}>
                    <Text style={styles.subtitle}>
                        Enter the 6-digit code we sent to
                    </Text>
                    <View style={styles.phoneChipRow}>
                        <Text style={styles.phoneMasked}>
                            {formatMaskedPhone(phoneDigits)}
                        </Text>
                        <TouchableOpacity
                            onPress={onChangeNumber}
                            disabled={phase === 'checking'}
                            hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                        >
                            <Text style={styles.editNumberText}>Edit</Text>
                        </TouchableOpacity>
                    </View>
                </View>
            )}

            {/* Center Stage: 3+3 Kinetic Track OR Verified Ring */}
            <View style={styles.stageArea}>
                {phase === 'verified' ? (
                    <View style={styles.verifiedStage}>
                        <AnimatedVerifiedCheckmark />
                    </View>
                ) : (
                    <Pressable
                        onPress={() => inputRef.current?.focus()}
                        style={styles.trackPressable}
                    >
                        <TextInput
                            ref={inputRef}
                            style={styles.hiddenInput}
                            caretHidden
                            selectionColor="transparent"
                            keyboardType="number-pad"
                            textContentType="oneTimeCode"
                            autoComplete="sms-otp"
                            maxLength={6}
                            value={otp}
                            onChangeText={(text) => {
                                setPasteHint(null);
                                const cleaned = text.replace(/\D/g, '').slice(0, 6);
                                if (cleaned.length > otp.length) {
                                    fireHaptic('selection');
                                }
                                onChangeOtp(cleaned);
                                if (cleaned.length === 6 && phase !== 'checking') {
                                    onSubmitCode(cleaned);
                                }
                            }}
                            editable={isEditable}
                            autoFocus
                        />

                        <Animated.View style={[styles.trackRow, trackRowStyle]}>
                            {/* Left 3-digit cluster */}
                            <Animated.View
                                style={[
                                    styles.clusterTrack,
                                    {
                                        width: clusterW,
                                        height: clusterH,
                                        borderRadius: clusterH / 2,
                                    },
                                    leftClusterStyle,
                                ]}
                            >
                                <Animated.View
                                    style={[
                                        styles.obsidianCapsule,
                                        {
                                            height: slotSize,
                                            borderRadius: slotSize / 2,
                                            top: TRACK_PAD,
                                            left: TRACK_PAD,
                                        },
                                        leftCapsuleStyle,
                                    ]}
                                />
                                {[0, 1, 2].map((idx) => (
                                    <OtpDigitCell
                                        key={idx}
                                        digit={displayedCode[idx] || ''}
                                        isActiveCursor={
                                            phase === 'typing' && activeSlotIndex === idx
                                        }
                                        slotSize={slotSize}
                                        caretOpacity={caretOpacity}
                                    />
                                ))}
                            </Animated.View>

                            {/* Center Divider (- or red !) */}
                            <Animated.View
                                style={[
                                    styles.centerDivider,
                                    { width: GAP_W },
                                    dividerStyle,
                                ]}
                            >
                                {phase === 'error' ? (
                                    <Text style={styles.errorBang}>!</Text>
                                ) : (
                                    <View style={styles.dashMark} />
                                )}
                            </Animated.View>

                            {/* Right 3-digit cluster */}
                            <Animated.View
                                style={[
                                    styles.clusterTrack,
                                    {
                                        width: clusterW,
                                        height: clusterH,
                                        borderRadius: clusterH / 2,
                                    },
                                    rightClusterStyle,
                                ]}
                            >
                                <Animated.View
                                    style={[
                                        styles.obsidianCapsule,
                                        {
                                            height: slotSize,
                                            borderRadius: slotSize / 2,
                                            top: TRACK_PAD,
                                            left: TRACK_PAD,
                                        },
                                        rightCapsuleStyle,
                                    ]}
                                />
                                {[3, 4, 5].map((idx) => (
                                    <OtpDigitCell
                                        key={idx}
                                        digit={displayedCode[idx] || ''}
                                        isActiveCursor={
                                            phase === 'typing' && activeSlotIndex === idx
                                        }
                                        slotSize={slotSize}
                                        caretOpacity={caretOpacity}
                                    />
                                ))}
                            </Animated.View>
                        </Animated.View>
                    </Pressable>
                )}

                {/* Dynamic Status / Error Line */}
                <View style={styles.statusSlot}>
                    {phase === 'checking' && (
                        <Animated.Text
                            entering={FadeIn.duration(160)}
                            exiting={FadeOut.duration(120)}
                            style={styles.checkingText}
                        >
                            Checking...
                        </Animated.Text>
                    )}

                    {phase !== 'checking' && phase !== 'verified' && errorInfo && (
                        <Animated.Text
                            entering={FadeIn.duration(180)}
                            style={styles.errorFeedbackText}
                            numberOfLines={2}
                        >
                            {errorInfo.code.length === 6 && (
                                <Text style={styles.failedCodeStrike}>
                                    {`${errorInfo.code.slice(0, 3)}-${errorInfo.code.slice(3)}`}{' '}
                                </Text>
                            )}
                            {errorInfo.message}
                            {typeof errorInfo.attemptsLeft === 'number'
                                ? ` · ${errorInfo.attemptsLeft} ${
                                      errorInfo.attemptsLeft === 1 ? 'attempt' : 'attempts'
                                  } left`
                                : ''}
                        </Animated.Text>
                    )}

                    {phase === 'typing' && !errorInfo && pasteHint && (
                        <Text style={styles.pasteHintText}>{pasteHint}</Text>
                    )}
                </View>
            </View>

            {/* Continue CTA on Verified State OR Paste + Resend Footer */}
            {phase === 'verified' ? (
                <Animated.View entering={FadeIn.delay(140).duration(220)}>
                    <TouchableOpacity
                        style={styles.continueBtn}
                        onPress={onContinue}
                        activeOpacity={0.88}
                    >
                        <Text style={styles.continueBtnText}>Continue  →</Text>
                    </TouchableOpacity>
                </Animated.View>
            ) : (
                <View style={styles.footerBar}>
                    <TouchableOpacity
                        style={styles.pasteBtn}
                        onPress={handlePasteCode}
                        disabled={isMutedControls}
                        activeOpacity={0.7}
                        hitSlop={{ top: 8, bottom: 8, left: 6, right: 6 }}
                    >
                        <ClipboardIcon muted={isMutedControls} />
                        <Text
                            style={[
                                styles.pasteBtnText,
                                isMutedControls && styles.textMuted,
                            ]}
                        >
                            Paste code
                        </Text>
                    </TouchableOpacity>

                    <TouchableOpacity
                        onPress={onResend}
                        disabled={isMutedControls || resendCooldown > 0}
                        activeOpacity={0.7}
                        hitSlop={{ top: 8, bottom: 8, left: 6, right: 6 }}
                    >
                        {resendCooldown > 0 ? (
                            <Text
                                style={[
                                    styles.resendCountdownText,
                                    isMutedControls && styles.textMuted,
                                ]}
                            >
                                Resend in {formatCountdown(resendCooldown)}
                            </Text>
                        ) : (
                            <Text
                                style={[
                                    styles.resendActiveText,
                                    isMutedControls && styles.textMuted,
                                ]}
                            >
                                Resend code
                            </Text>
                        )}
                    </TouchableOpacity>
                </View>
            )}
        </View>
    );
}

const styles = StyleSheet.create({
    container: {
        paddingTop: 4,
    },
    topMarkWrap: {
        alignItems: 'center',
        marginBottom: 14,
    },
    topMark: {
        width: 38,
        height: 38,
        borderRadius: 12,
        backgroundColor: OBSIDIAN,
        alignItems: 'center',
        justifyContent: 'center',
    },
    markKnob: {
        width: 5,
        height: 3,
        borderRadius: 2,
        backgroundColor: '#EA580C',
        marginBottom: 1,
    },
    markDome: {
        width: 18,
        height: 9,
        borderTopLeftRadius: 9,
        borderTopRightRadius: 9,
        backgroundColor: '#FFFFFF',
    },
    markTray: {
        width: 22,
        height: 2,
        borderRadius: 1.5,
        backgroundColor: '#EA580C',
        marginTop: 2,
    },
    title: {
        fontSize: 21,
        fontWeight: '800',
        color: '#111827',
        textAlign: 'center',
        letterSpacing: -0.45,
    },
    subtitleWrap: {
        alignItems: 'center',
        marginTop: 6,
    },
    subtitle: {
        fontSize: 13.5,
        lineHeight: 20,
        color: '#6B7280',
        textAlign: 'center',
    },
    phoneChipRow: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 8,
        marginTop: 3,
    },
    phoneMasked: {
        fontSize: 14,
        fontWeight: '700',
        color: '#1F2937',
        letterSpacing: 0.4,
        fontVariant: ['tabular-nums'],
    },
    editNumberText: {
        fontSize: 12.5,
        fontWeight: '700',
        color: '#EA580C',
    },

    // Center Stage
    stageArea: {
        alignItems: 'center',
        justifyContent: 'center',
        marginTop: 24,
        marginBottom: 16,
        minHeight: 112,
    },
    trackPressable: {
        position: 'relative',
        alignItems: 'center',
        justifyContent: 'center',
    },
    hiddenInput: {
        position: 'absolute',
        top: 0,
        bottom: 0,
        left: 0,
        right: 0,
        opacity: 0.015,
        zIndex: 4,
    },
    trackRow: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
    },
    clusterTrack: {
        flexDirection: 'row',
        alignItems: 'center',
        paddingHorizontal: TRACK_PAD,
        backgroundColor: TRACK_BG,
        position: 'relative',
        overflow: 'hidden',
    },
    obsidianCapsule: {
        position: 'absolute',
        backgroundColor: OBSIDIAN,
        shadowColor: '#000',
        shadowOffset: { width: 0, height: 4 },
        shadowOpacity: 0.18,
        shadowRadius: 8,
        elevation: 4,
    },
    slot: {
        alignItems: 'center',
        justifyContent: 'center',
        zIndex: 2,
    },
    slotDigit: {
        fontSize: 19,
        fontWeight: '800',
        color: '#FFFFFF',
        fontVariant: ['tabular-nums'],
    },
    emptyDot: {
        width: 6,
        height: 6,
        borderRadius: 3,
        backgroundColor: '#D1D5DB',
    },
    cursorBar: {
        width: 2,
        height: 18,
        borderRadius: 1,
        backgroundColor: OBSIDIAN,
    },
    centerDivider: {
        alignItems: 'center',
        justifyContent: 'center',
    },
    dashMark: {
        width: 8,
        height: 2,
        borderRadius: 1,
        backgroundColor: '#9CA3AF',
    },
    errorBang: {
        fontSize: 19,
        fontWeight: '900',
        color: CRIMSON,
        lineHeight: 22,
    },

    // Status Line
    statusSlot: {
        minHeight: 26,
        marginTop: 14,
        alignItems: 'center',
        justifyContent: 'center',
        paddingHorizontal: 8,
    },
    checkingText: {
        fontSize: 13,
        fontWeight: '600',
        color: '#9CA3AF',
        letterSpacing: 0.2,
    },
    errorFeedbackText: {
        fontSize: 12.5,
        fontWeight: '600',
        color: CRIMSON,
        textAlign: 'center',
        lineHeight: 18,
    },
    failedCodeStrike: {
        textDecorationLine: 'line-through',
        color: '#DC2626',
        fontWeight: '700',
        fontVariant: ['tabular-nums'],
    },
    pasteHintText: {
        fontSize: 12,
        fontWeight: '500',
        color: '#9CA3AF',
    },

    // Verified Ring + Checkmark
    verifiedStage: {
        alignItems: 'center',
        justifyContent: 'center',
        paddingVertical: 4,
    },
    verifiedRing: {
        width: 86,
        height: 86,
        borderRadius: 43,
        borderWidth: 2,
        borderColor: '#D1FAE5',
        backgroundColor: '#F0FDF4',
        alignItems: 'center',
        justifyContent: 'center',
    },
    checkCanvas: {
        width: 44,
        height: 36,
        position: 'relative',
    },
    checkShortLeg: {
        position: 'absolute',
        width: 5,
        height: 18,
        borderRadius: 2.5,
        backgroundColor: EMERALD,
        left: 9,
        top: 13,
        transform: [{ rotate: '-45deg' }],
    },
    checkLongLeg: {
        position: 'absolute',
        width: 5,
        height: 32,
        borderRadius: 2.5,
        backgroundColor: EMERALD,
        left: 22,
        top: 2,
        transform: [{ rotate: '45deg' }],
    },

    // Continue CTA
    continueBtn: {
        backgroundColor: OBSIDIAN,
        height: 52,
        borderRadius: 999,
        alignItems: 'center',
        justifyContent: 'center',
        marginTop: 6,
        shadowColor: OBSIDIAN,
        shadowOffset: { width: 0, height: 6 },
        shadowOpacity: 0.18,
        shadowRadius: 12,
        elevation: 4,
    },
    continueBtnText: {
        color: '#FFFFFF',
        fontSize: 15.5,
        fontWeight: '700',
        letterSpacing: 0.2,
    },

    // Bottom Bar (Paste + Resend)
    footerBar: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        paddingTop: 14,
        borderTopWidth: 1,
        borderTopColor: 'rgba(17, 24, 39, 0.06)',
    },
    pasteBtn: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 7,
        paddingVertical: 4,
    },
    clipWrap: {
        width: 14,
        height: 16,
        alignItems: 'center',
    },
    clipTab: {
        width: 7,
        height: 2.5,
        borderTopLeftRadius: 1.5,
        borderTopRightRadius: 1.5,
        marginBottom: -1,
        zIndex: 2,
    },
    clipBody: {
        width: 12,
        height: 13,
        borderRadius: 2.5,
        borderWidth: 1.5,
    },
    pasteBtnText: {
        fontSize: 13.5,
        fontWeight: '600',
        color: '#374151',
    },
    resendCountdownText: {
        fontSize: 13.5,
        fontWeight: '500',
        color: '#9CA3AF',
        fontVariant: ['tabular-nums'],
    },
    resendActiveText: {
        fontSize: 13.5,
        fontWeight: '700',
        color: OBSIDIAN,
    },
    textMuted: {
        opacity: 0.45,
    },
});
