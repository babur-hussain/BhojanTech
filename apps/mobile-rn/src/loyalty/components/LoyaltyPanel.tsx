import React, { memo, useCallback, useEffect, useState } from 'react';
import {
    ActivityIndicator,
    StyleSheet,
    Switch,
    Text,
    TextInput,
    TouchableOpacity,
    View,
} from 'react-native';
import OtpVerificationCard, {
    OtpErrorInfo,
    OtpPhase,
} from '../../components/OtpVerificationCard';
import { Colors, FontSize, FontWeight, Radius, Spacing } from '../../constants/theme';
import { requestPointsOtp, verifyPointsOtp } from '../api';
import { formatRupees } from '../money';
import { friendlyErrorMessage, LoyaltyStrings } from '../strings';
import { DiscountPipelineSummary, LoyaltyCustomerSummary, ServerBillPreview } from '../types';

export interface LoyaltyPanelProps {
    preview: ServerBillPreview | null;
    redeemPointsInput: string;
    applyTierDiscount: boolean;
    referralCode: string;
    pointsOtpToken: string | null;
    pointsOtpVerifiedPoints: number | null;
    canRedeem?: boolean;
    isLoading?: boolean;
    disabled?: boolean;
    offerError?: string | null;
    onChangeRedeemPoints: (value: string) => void;
    onToggleTierDiscount: (value: boolean) => void;
    onChangeReferralCode: (code: string) => void;
    onPointsOtpVerified: (token: string | null, verifiedPoints: number | null) => void;
}

export const LoyaltyPanel = memo(function LoyaltyPanel({
    preview,
    redeemPointsInput,
    applyTierDiscount,
    referralCode,
    pointsOtpToken,
    pointsOtpVerifiedPoints,
    canRedeem = true,
    isLoading = false,
    disabled = false,
    offerError,
    onChangeRedeemPoints,
    onToggleTierDiscount,
    onChangeReferralCode,
    onPointsOtpVerified,
}: LoyaltyPanelProps) {
    const customer: LoyaltyCustomerSummary | null | undefined = preview?.customer;
    const pipeline: DiscountPipelineSummary | null | undefined = preview?.pipeline;

    const [otpOpen, setOtpOpen] = useState(false);
    const [otpValue, setOtpValue] = useState('');
    const [otpPhase, setOtpPhase] = useState<OtpPhase>('typing');
    const [otpError, setOtpError] = useState<OtpErrorInfo | null>(null);
    const [cooldown, setCooldown] = useState(0);

    useEffect(() => {
        if (cooldown <= 0) return;
        const timer = setTimeout(() => setCooldown((c) => Math.max(0, c - 1)), 1000);
        return () => clearTimeout(timer);
    }, [cooldown]);

    const enteredPoints = Number(redeemPointsInput || 0);
    const maxRedeemable = Math.max(
        0,
        pipeline?.maxRedeemablePoints ?? preview?.maxRedeemablePoints ?? 0,
    );
    const otpThreshold = preview?.redemptionOtpThresholdPoints ?? null;
    const needsPointsOtp =
        canRedeem &&
        otpThreshold !== null &&
        enteredPoints > 0 &&
        enteredPoints >= otpThreshold &&
        (!pointsOtpToken ||
            pointsOtpVerifiedPoints === null ||
            enteredPoints > pointsOtpVerifiedPoints);

    useEffect(() => {
        if (!needsPointsOtp) {
            setOtpOpen(false);
            setOtpValue('');
            setOtpPhase('typing');
            setOtpError(null);
        }
    }, [needsPointsOtp]);

    const handleSendOtp = useCallback(async () => {
        if (!customer?.phone || enteredPoints <= 0) return;
        setOtpOpen(true);
        setOtpError(null);
        setOtpPhase('typing');
        try {
            await requestPointsOtp({
                customerPhone: customer.phone,
                customerId: customer._id || customer.id,
                points: enteredPoints,
            });
            setCooldown(30);
        } catch (err: any) {
            setOtpPhase('error');
            setOtpError({
                code: err?.code || 'OTP_SEND_FAILED',
                message: friendlyErrorMessage(err, 'Could not send points OTP'),
            });
        }
    }, [customer, enteredPoints]);

    const handleSubmitOtp = useCallback(
        async (code: string) => {
            if (!customer?.phone || enteredPoints <= 0) return;
            setOtpPhase('checking');
            setOtpError(null);
            try {
                const res = await verifyPointsOtp({
                    customerPhone: customer.phone,
                    customerId: customer._id || customer.id,
                    points: enteredPoints,
                    otp: code,
                });
                onPointsOtpVerified(res.pointsOtpToken, res.points);
                setOtpPhase('verified');
            } catch (err: any) {
                setOtpPhase('error');
                setOtpError({
                    code: err?.code || 'INVALID_OTP',
                    message: friendlyErrorMessage(err, 'Invalid OTP'),
                });
            }
        },
        [customer, enteredPoints, onPointsOtpVerified],
    );

    if (!customer) return null;

    const availablePts = customer.availablePoints ?? customer.loyaltyPoints ?? 0;
    const heldPts = customer.heldPoints ?? 0;
    const tierDiscPct = preview?.tierDiscountPercent ?? 0;
    const isBrandNew = !customer.totalVisits || customer.totalVisits === 0;
    const maxClampedPoints = String(maxRedeemable);

    return (
        <View style={styles.card}>
            <View style={styles.headerRow}>
                <View style={styles.titleRow}>
                    <Text style={styles.title}>{LoyaltyStrings.panels.loyaltyTitle}</Text>
                    <View style={styles.tierBadge}>
                        <Text style={styles.tierText}>{customer.tier || 'BRONZE'}</Text>
                    </View>
                </View>
                {isLoading && <ActivityIndicator size="small" color={Colors.saffron} />}
            </View>

            <View style={styles.statsRow}>
                <View style={styles.statBox}>
                    <Text style={styles.statLabel}>{LoyaltyStrings.labels.availablePoints}</Text>
                    <Text style={styles.statValue}>{availablePts} pts</Text>
                </View>
                {heldPts > 0 && (
                    <View style={styles.statBox}>
                        <Text style={styles.statLabel}>{LoyaltyStrings.labels.heldPoints}</Text>
                        <Text style={styles.statMuted}>{heldPts} pts</Text>
                    </View>
                )}
                {preview?.earnPreview && (
                    <View style={styles.statBox}>
                        <Text style={styles.statLabel}>{LoyaltyStrings.labels.earnPreview}</Text>
                        <Text style={styles.earnText}>+{preview.earnPreview.totalPoints} pts</Text>
                    </View>
                )}
            </View>

            {preview?.expiringSoon && preview.expiringSoon.points > 0 && (
                <View style={styles.expiringBanner}>
                    <Text style={styles.expiringText}>
                        {preview.expiringSoon.points} pts expiring soon
                    </Text>
                </View>
            )}

            {tierDiscPct > 0 && canRedeem && (
                <View style={styles.switchRow}>
                    <View style={{ flex: 1 }}>
                        <Text style={styles.switchLabel}>
                            {LoyaltyStrings.labels.applyTierToggle} ({tierDiscPct}%)
                        </Text>
                        {pipeline && pipeline.tierDiscountINR > 0 && (
                            <Text style={styles.discountSub}>
                                Server tier discount: -{formatRupees(pipeline.tierDiscountINR)}
                            </Text>
                        )}
                        {pipeline?.droppedDiscount === 'TIER' && (
                            <Text style={styles.warningNote}>
                                Tier discount dropped — coupon is non-stackable.
                            </Text>
                        )}
                    </View>
                    <Switch
                        value={applyTierDiscount}
                        onValueChange={onToggleTierDiscount}
                        disabled={disabled}
                        trackColor={{ true: Colors.saffron, false: Colors.gray300 }}
                    />
                </View>
            )}

            {canRedeem && (
                <View style={styles.redeemSection}>
                    <View style={styles.inputRow}>
                        <TextInput
                            style={styles.input}
                            value={redeemPointsInput}
                            onChangeText={(txt) => {
                                const digits = txt.replace(/\D/g, '');
                                const n = Number(digits || 0);
                                if (maxRedeemable > 0 && n > maxRedeemable) {
                                    onChangeRedeemPoints(String(maxRedeemable));
                                } else {
                                    onChangeRedeemPoints(digits);
                                }
                            }}
                            keyboardType="number-pad"
                            placeholder={`${LoyaltyStrings.labels.redeemPointsPlaceholder} (max ${maxRedeemable})`}
                            placeholderTextColor={Colors.textMuted}
                            editable={!disabled}
                        />
                        <TouchableOpacity
                            style={[styles.maxBtn, (disabled || maxRedeemable <= 0) && styles.btnDisabled]}
                            onPress={() => onChangeRedeemPoints(maxClampedPoints)}
                            disabled={disabled || maxRedeemable <= 0}
                        >
                            <Text style={styles.maxBtnText}>{LoyaltyStrings.labels.maxButton}</Text>
                        </TouchableOpacity>
                    </View>

                    {pipeline && pipeline.pointsDiscountINR > 0 && (
                        <Text style={styles.discountSub}>
                            Points discount ({pipeline.redeemedPoints} pts): -{formatRupees(pipeline.pointsDiscountINR)}
                        </Text>
                    )}

                    {preview?.remainingDailyRedeemPoints !== null &&
                        preview?.remainingDailyRedeemPoints !== undefined && (
                            <Text style={styles.metaText}>
                                Daily remaining cap: {preview.remainingDailyRedeemPoints} pts
                            </Text>
                        )}

                    {needsPointsOtp && (
                        <View style={styles.otpContainer}>
                            {!otpOpen ? (
                                <TouchableOpacity
                                    style={styles.otpTriggerBtn}
                                    onPress={handleSendOtp}
                                    disabled={disabled}
                                >
                                    <Text style={styles.otpTriggerText}>
                                        Verify Customer OTP ({enteredPoints} pts)
                                    </Text>
                                </TouchableOpacity>
                            ) : (
                                <OtpVerificationCard
                                    phoneDigits={customer.phone}
                                    otp={otpValue}
                                    phase={otpPhase}
                                    errorInfo={otpError}
                                    resendCooldown={cooldown}
                                    onChangeOtp={setOtpValue}
                                    onSubmitCode={handleSubmitOtp}
                                    onResend={handleSendOtp}
                                    onChangeNumber={() => setOtpOpen(false)}
                                    onContinue={() => setOtpOpen(false)}
                                />
                            )}
                        </View>
                    )}

                    {pointsOtpToken && pointsOtpVerifiedPoints !== null && !needsPointsOtp && enteredPoints > 0 && (
                        <Text style={styles.verifiedText}>
                            OTP verified for up to {pointsOtpVerifiedPoints} pts
                        </Text>
                    )}
                </View>
            )}

            {isBrandNew && canRedeem && (
                <TextInput
                    style={[styles.input, styles.referralInput]}
                    value={referralCode}
                    onChangeText={onChangeReferralCode}
                    placeholder={LoyaltyStrings.labels.referralPlaceholder}
                    placeholderTextColor={Colors.textMuted}
                    autoCapitalize="characters"
                    editable={!disabled}
                />
            )}

            {(offerError || preview?.dailyCapError) && (
                <Text style={styles.errorText}>{preview?.dailyCapError || offerError}</Text>
            )}
        </View>
    );
});

const styles = StyleSheet.create({
    card: {
        backgroundColor: Colors.white,
        borderRadius: Radius.lg,
        borderWidth: 1,
        borderColor: Colors.borderMedium,
        padding: Spacing.md,
        marginTop: Spacing.sm,
    },
    headerRow: {
        flexDirection: 'row',
        justifyContent: 'space-between',
        alignItems: 'center',
        marginBottom: Spacing.sm,
    },
    titleRow: { flexDirection: 'row', alignItems: 'center', gap: Spacing.xs },
    title: { fontSize: FontSize.sm, fontWeight: FontWeight.bold, color: Colors.textPrimary },
    tierBadge: {
        backgroundColor: Colors.saffronSoft,
        borderRadius: Radius.full,
        paddingHorizontal: Spacing.sm,
        paddingVertical: 2,
    },
    tierText: { fontSize: FontSize.xs, fontWeight: FontWeight.bold, color: Colors.saffronDark },
    statsRow: { flexDirection: 'row', gap: Spacing.md, marginBottom: Spacing.xs },
    statBox: { flex: 1 },
    statLabel: { fontSize: FontSize.xs, color: Colors.textMuted },
    statValue: { fontSize: FontSize.base, fontWeight: FontWeight.bold, color: Colors.textPrimary },
    statMuted: { fontSize: FontSize.base, fontWeight: FontWeight.semibold, color: Colors.textSecondary },
    earnText: { fontSize: FontSize.base, fontWeight: FontWeight.bold, color: Colors.vegGreen },
    expiringBanner: {
        backgroundColor: '#FEF3C7',
        borderRadius: Radius.sm,
        paddingHorizontal: Spacing.sm,
        paddingVertical: Spacing.xs,
        marginTop: Spacing.xs,
    },
    expiringText: { fontSize: FontSize.xs, color: '#92400E', fontWeight: FontWeight.semibold },
    switchRow: {
        flexDirection: 'row',
        alignItems: 'center',
        marginTop: Spacing.sm,
        paddingTop: Spacing.xs,
        borderTopWidth: 1,
        borderTopColor: Colors.borderLight,
    },
    switchLabel: { fontSize: FontSize.sm, fontWeight: FontWeight.medium, color: Colors.textPrimary },
    redeemSection: { marginTop: Spacing.sm },
    inputRow: { flexDirection: 'row', alignItems: 'center', gap: Spacing.xs },
    input: {
        flex: 1,
        height: 40,
        borderWidth: 1,
        borderColor: Colors.gray300,
        borderRadius: Radius.md,
        paddingHorizontal: Spacing.sm,
        fontSize: FontSize.sm,
        color: Colors.textPrimary,
        backgroundColor: Colors.surfaceSubtle,
    },
    maxBtn: {
        backgroundColor: Colors.saffron,
        borderRadius: Radius.md,
        paddingHorizontal: Spacing.md,
        height: 40,
        justifyContent: 'center',
        alignItems: 'center',
    },
    btnDisabled: { opacity: 0.45 },
    maxBtnText: { color: Colors.white, fontSize: FontSize.xs, fontWeight: FontWeight.bold },
    discountSub: { fontSize: FontSize.xs, color: Colors.vegGreen, fontWeight: FontWeight.semibold, marginTop: 4 },
    warningNote: { fontSize: FontSize.xs, color: Colors.warning, marginTop: 2 },
    metaText: { fontSize: FontSize.xs, color: Colors.textMuted, marginTop: 4 },
    otpContainer: { marginTop: Spacing.sm },
    otpTriggerBtn: {
        backgroundColor: '#EFF6FF',
        borderWidth: 1,
        borderColor: '#BFDBFE',
        borderRadius: Radius.md,
        paddingVertical: Spacing.sm,
        alignItems: 'center',
    },
    otpTriggerText: { color: Colors.info, fontSize: FontSize.sm, fontWeight: FontWeight.semibold },
    verifiedText: { color: Colors.vegGreen, fontSize: FontSize.xs, fontWeight: FontWeight.semibold, marginTop: 4 },
    referralInput: { marginTop: Spacing.sm },
    errorText: { color: Colors.error, fontSize: FontSize.xs, marginTop: Spacing.xs },
});
