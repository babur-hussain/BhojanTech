import React, { memo, useCallback, useEffect, useState } from 'react';
import {
    StyleSheet,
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
import { requestWalletOtp, verifyWalletOtp } from '../api';
import { formatRupees, parsePositiveNumber } from '../money';
import { friendlyErrorMessage, LoyaltyStrings } from '../strings';
import { WalletLookupSummary } from '../types';

export interface WalletPanelProps {
    wallet?: WalletLookupSummary | null;
    customerPhone: string;
    walletAmountInput: string;
    walletOtpToken: string | null;
    walletOtpVerifiedAmountINR: number | null;
    grandTotalINR?: number;
    disabled?: boolean;
    onChangeWalletAmount: (value: string) => void;
    onWalletOtpVerified: (token: string | null, verifiedAmountINR: number | null) => void;
}

export const WalletPanel = memo(function WalletPanel({
    wallet,
    customerPhone,
    walletAmountInput,
    walletOtpToken,
    walletOtpVerifiedAmountINR,
    grandTotalINR,
    disabled = false,
    onChangeWalletAmount,
    onWalletOtpVerified,
}: WalletPanelProps) {
    const [otpOpen, setOtpOpen] = useState(false);
    const [otpValue, setOtpValue] = useState('');
    const [otpPhase, setOtpPhase] = useState<OtpPhase>('typing');
    const [otpError, setOtpError] = useState<OtpErrorInfo | null>(null);
    const [cooldown, setCooldown] = useState(0);

    useEffect(() => {
        if (cooldown <= 0) return;
        const t = setTimeout(() => setCooldown((c) => Math.max(0, c - 1)), 1000);
        return () => clearTimeout(t);
    }, [cooldown]);

    const enteredINR = parsePositiveNumber(walletAmountInput) ?? 0;
    const isFrozen = wallet?.status === 'FROZEN';
    const branchBlocked = wallet ? wallet.branchAllowed === false : false;
    const maxUsable = Math.max(0, wallet?.maxUsableINR ?? 0);

    const needsOtp =
        Boolean(wallet) &&
        !isFrozen &&
        !branchBlocked &&
        enteredINR > 0 &&
        Boolean(
            wallet?.otpRequired ||
                (wallet?.otpThresholdINR !== null &&
                    wallet?.otpThresholdINR !== undefined &&
                    enteredINR >= wallet.otpThresholdINR),
        ) &&
        (!walletOtpToken ||
            walletOtpVerifiedAmountINR === null ||
            enteredINR > walletOtpVerifiedAmountINR);

    useEffect(() => {
        if (!needsOtp) {
            setOtpOpen(false);
            setOtpValue('');
            setOtpPhase('typing');
            setOtpError(null);
        }
    }, [needsOtp]);

    const handleSendOtp = useCallback(async () => {
        if (!customerPhone || enteredINR <= 0) return;
        setOtpOpen(true);
        setOtpPhase('typing');
        setOtpError(null);
        try {
            await requestWalletOtp({ customerPhone, amountINR: enteredINR });
            setCooldown(30);
        } catch (err: any) {
            setOtpPhase('error');
            setOtpError({
                code: err?.code || 'WALLET_OTP_FAILED',
                message: friendlyErrorMessage(err, 'Could not send wallet OTP'),
            });
        }
    }, [customerPhone, enteredINR]);

    const handleSubmitOtp = useCallback(
        async (code: string) => {
            if (!customerPhone || enteredINR <= 0) return;
            setOtpPhase('checking');
            setOtpError(null);
            try {
                const res = await verifyWalletOtp({
                    customerPhone,
                    amountINR: enteredINR,
                    otp: code,
                });
                onWalletOtpVerified(res.walletOtpToken, res.amountINR);
                setOtpPhase('verified');
            } catch (err: any) {
                setOtpPhase('error');
                setOtpError({
                    code: err?.code || 'WALLET_OTP_INVALID',
                    message: friendlyErrorMessage(err, 'Wallet OTP invalid'),
                });
            }
        },
        [customerPhone, enteredINR, onWalletOtpVerified],
    );

    if (!wallet || !wallet.enabled) return null;

    const insufficient = enteredINR > maxUsable;
    const spendDisabled = disabled || isFrozen || branchBlocked || maxUsable <= 0;

    return (
        <View style={styles.card}>
            <View style={styles.headerRow}>
                <Text style={styles.title}>{LoyaltyStrings.panels.walletTitle}</Text>
                <Text style={styles.balanceMain}>
                    Available: {formatRupees(wallet.availableINR)}
                </Text>
            </View>

            <View style={styles.bucketsRow}>
                <Text style={styles.bucketText}>
                    {LoyaltyStrings.labels.walletPaid}: {formatRupees(wallet.paidINR)}
                </Text>
                <Text style={styles.bucketText}>
                    {LoyaltyStrings.labels.walletGift}: {formatRupees(wallet.giftINR)}
                </Text>
                <Text style={styles.bucketText}>
                    {LoyaltyStrings.labels.walletBonus}: {formatRupees(wallet.bonusINR)}
                </Text>
                {wallet.heldINR > 0 && (
                    <Text style={styles.heldText}>
                        {LoyaltyStrings.labels.walletHeld}: {formatRupees(wallet.heldINR)}
                    </Text>
                )}
            </View>

            {isFrozen && (
                <View style={styles.errorBanner}>
                    <Text style={styles.errorBannerText}>
                        {wallet.frozenReason || LoyaltyStrings.labels.walletFrozenBanner}
                    </Text>
                </View>
            )}

            {!isFrozen && branchBlocked && (
                <View style={styles.warnBanner}>
                    <Text style={styles.warnBannerText}>
                        {LoyaltyStrings.labels.walletBranchBlocked}
                    </Text>
                </View>
            )}

            {!isFrozen && !branchBlocked && (
                <View style={styles.inputSection}>
                    <View style={styles.inputRow}>
                        <TextInput
                            style={styles.input}
                            value={walletAmountInput}
                            onChangeText={(txt) => {
                                const cleaned = txt.replace(/[^0-9.]/g, '');
                                const n = parseFloat(cleaned || '0');
                                if (maxUsable > 0 && Number.isFinite(n) && n > maxUsable) {
                                    onChangeWalletAmount(String(maxUsable));
                                } else {
                                    onChangeWalletAmount(cleaned);
                                }
                            }}
                            keyboardType="decimal-pad"
                            placeholder={`Pay with wallet (max ${formatRupees(maxUsable)})`}
                            placeholderTextColor={Colors.textMuted}
                            editable={!spendDisabled}
                        />
                        <TouchableOpacity
                            style={[styles.maxBtn, spendDisabled && styles.btnDisabled]}
                            onPress={() => onChangeWalletAmount(String(maxUsable))}
                            disabled={spendDisabled}
                        >
                            <Text style={styles.maxText}>{LoyaltyStrings.labels.maxButton}</Text>
                        </TouchableOpacity>
                    </View>

                    {insufficient && (
                        <Text style={styles.errorText}>
                            {friendlyErrorMessage({ code: 'INSUFFICIENT_WALLET_BALANCE' })}
                        </Text>
                    )}

                    {enteredINR > 0 && !insufficient && typeof grandTotalINR === 'number' && grandTotalINR > enteredINR && (
                        <Text style={styles.splitText}>
                            Split payment: remaining balance collected via selected tender.
                        </Text>
                    )}

                    {needsOtp && (
                        <View style={styles.otpWrap}>
                            {!otpOpen ? (
                                <TouchableOpacity
                                    style={styles.otpBtn}
                                    onPress={handleSendOtp}
                                    disabled={disabled}
                                >
                                    <Text style={styles.otpBtnText}>
                                        Verify Wallet OTP ({formatRupees(enteredINR)})
                                    </Text>
                                </TouchableOpacity>
                            ) : (
                                <OtpVerificationCard
                                    phoneDigits={customerPhone}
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

                    {walletOtpToken &&
                        walletOtpVerifiedAmountINR !== null &&
                        !needsOtp &&
                        enteredINR > 0 && (
                            <Text style={styles.verifiedText}>
                                Wallet OTP verified up to {formatRupees(walletOtpVerifiedAmountINR)}
                            </Text>
                        )}
                </View>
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
    headerRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
    title: { fontSize: FontSize.sm, fontWeight: FontWeight.bold, color: Colors.textPrimary },
    balanceMain: { fontSize: FontSize.sm, fontWeight: FontWeight.bold, color: Colors.vegGreen },
    bucketsRow: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.sm, marginTop: 4 },
    bucketText: { fontSize: FontSize.xs, color: Colors.textSecondary },
    heldText: { fontSize: FontSize.xs, color: Colors.warning, fontWeight: FontWeight.semibold },
    errorBanner: {
        backgroundColor: '#FEE2E2',
        borderRadius: Radius.sm,
        padding: Spacing.xs,
        marginTop: Spacing.xs,
    },
    errorBannerText: { fontSize: FontSize.xs, color: Colors.error, fontWeight: FontWeight.medium },
    warnBanner: {
        backgroundColor: '#FEF3C7',
        borderRadius: Radius.sm,
        padding: Spacing.xs,
        marginTop: Spacing.xs,
    },
    warnBannerText: { fontSize: FontSize.xs, color: '#92400E', fontWeight: FontWeight.medium },
    inputSection: { marginTop: Spacing.sm },
    inputRow: { flexDirection: 'row', gap: Spacing.xs, alignItems: 'center' },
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
        backgroundColor: Colors.info,
        borderRadius: Radius.md,
        paddingHorizontal: Spacing.md,
        height: 40,
        justifyContent: 'center',
    },
    btnDisabled: { opacity: 0.45 },
    maxText: { color: Colors.white, fontSize: FontSize.xs, fontWeight: FontWeight.bold },
    splitText: { fontSize: FontSize.xs, color: Colors.textSecondary, marginTop: 4 },
    otpWrap: { marginTop: Spacing.sm },
    otpBtn: {
        backgroundColor: '#EFF6FF',
        borderWidth: 1,
        borderColor: '#BFDBFE',
        borderRadius: Radius.md,
        paddingVertical: Spacing.sm,
        alignItems: 'center',
    },
    otpBtnText: { fontSize: FontSize.sm, fontWeight: FontWeight.semibold, color: Colors.info },
    verifiedText: { fontSize: FontSize.xs, color: Colors.vegGreen, fontWeight: FontWeight.semibold, marginTop: 4 },
    errorText: { fontSize: FontSize.xs, color: Colors.error, marginTop: 4 },
});
