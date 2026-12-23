import React, { useCallback, useEffect, useState } from 'react';
import {
    ActivityIndicator,
    Alert,
    ScrollView,
    Share,
    StyleSheet,
    Text,
    TextInput,
    TouchableOpacity,
    View,
} from 'react-native';
import { Colors, FontSize, Radius, Shadows, Spacing } from '../../constants/theme';
import {
    counterWalletTopup,
    fetchWalletPlans,
    friendlyErrorMessage,
    generateBillIdempotencyKey,
    lookupBillingCustomer,
    parsePositiveNumber,
    safeLogger,
    sanitizeAmountInput,
    WalletLookupSummary,
    WalletTopupPlan,
} from '../../loyalty';
import { formatRupees } from '../../loyalty/money';
import { getMobileCurrencySymbol } from '../../utils/formatters';
import { isValidIndianPhone } from '../../utils/validators';

type Method = 'CASH' | 'UPI_COUNTER' | 'CARD_COUNTER';

export default function WalletTopupScreen() {
    const [phone, setPhone] = useState('');
    const [customerName, setCustomerName] = useState('');
    const [walletInfo, setWalletInfo] = useState<WalletLookupSummary | null>(null);
    const [plans, setPlans] = useState<WalletTopupPlan[]>([]);
    const [selectedPlanId, setSelectedPlanId] = useState<string | null>(null);
    const [amountInput, setAmountInput] = useState('');
    const [method, setMethod] = useState<Method>('CASH');
    const [paymentRef, setPaymentRef] = useState('');
    const [loadingLookup, setLoadingLookup] = useState(false);
    const [submitting, setSubmitting] = useState(false);
    const [idempotencyKey, setIdempotencyKey] = useState(() =>
        generateBillIdempotencyKey('topup'),
    );
    const [receipt, setReceipt] = useState<{
        amountINR: number;
        bonusINR: number;
        newBalanceINR: number;
        method: Method;
        reference?: string;
        customerLabel: string;
    } | null>(null);

    useEffect(() => {
        fetchWalletPlans()
            .then((res) => setPlans(Array.isArray(res?.plans) ? res.plans : []))
            .catch(() => setPlans([]));
    }, []);

    const rotateKey = () => setIdempotencyKey(generateBillIdempotencyKey('topup'));

    const handlePhoneChange = useCallback(async (raw: string) => {
        const digits = raw.replace(/\D/g, '').slice(0, 10);
        setPhone(digits);
        setReceipt(null);
        rotateKey();
        if (!isValidIndianPhone(digits)) {
            setWalletInfo(null);
            return;
        }
        setLoadingLookup(true);
        try {
            const res = await lookupBillingCustomer(digits);
            if (res?.customer?.name) setCustomerName(res.customer.name);
            setWalletInfo(res?.wallet || null);
        } catch {
            setWalletInfo(null);
        } finally {
            setLoadingLookup(false);
        }
    }, []);

    const selectedPlan = plans.find((p) => (p._id || p.id) === selectedPlanId) || null;
    const isFrozen = walletInfo?.status === 'FROZEN';

    const handleSubmit = async () => {
        if (!isValidIndianPhone(phone)) {
            Alert.alert('Invalid Phone', 'Enter a valid 10-digit customer mobile number.');
            return;
        }
        if (isFrozen) {
            Alert.alert('Wallet Frozen', friendlyErrorMessage({ code: 'WALLET_FROZEN' }));
            return;
        }
        const customAmt = parsePositiveNumber(amountInput);
        if (!selectedPlan && !customAmt) {
            Alert.alert('Amount Required', `Select a top-up plan or enter a custom ${getMobileCurrencySymbol().trim()} amount.`);
            return;
        }
        if ((method === 'UPI_COUNTER' || method === 'CARD_COUNTER') && !paymentRef.trim()) {
            Alert.alert(
                'Reference Required',
                friendlyErrorMessage({ code: 'PAYMENT_REF_REQUIRED' }),
            );
            return;
        }

        setSubmitting(true);
        try {
            const res = await counterWalletTopup({
                customerPhone: phone,
                customerName: customerName.trim() || undefined,
                ...(selectedPlan
                    ? { planId: selectedPlan._id || selectedPlan.id }
                    : { amountINR: customAmt }),
                method,
                paymentRef: paymentRef.trim() || undefined,
                idempotencyKey,
            });
            const paid = selectedPlan ? selectedPlan.payAmountINR : customAmt || 0;
            const bonus = selectedPlan ? selectedPlan.bonusAmountINR : 0;
            setWalletInfo(res.wallet);
            setReceipt({
                amountINR: paid,
                bonusINR: bonus,
                newBalanceINR: res.wallet?.availableINR ?? paid + bonus,
                method,
                reference: paymentRef.trim() || undefined,
                customerLabel: customerName.trim() || `******${phone.slice(-4)}`,
            });
            setAmountInput('');
            setSelectedPlanId(null);
            setPaymentRef('');
            rotateKey();
        } catch (err: any) {
            safeLogger.warn('Counter top-up failed', { code: err?.code });
            Alert.alert('Top-up Failed', friendlyErrorMessage(err, 'Could not complete top-up'));
        } finally {
            setSubmitting(false);
        }
    };

    const handleShareReceipt = async () => {
        if (!receipt) return;
        const lines = [
            'Wallet Counter Top-up Receipt',
            `Guest: ${receipt.customerLabel}`,
            `Paid: ${formatRupees(receipt.amountINR)} (${receipt.method})`,
            ...(receipt.bonusINR > 0 ? [`Bonus Credited: ${formatRupees(receipt.bonusINR)}`] : []),
            ...(receipt.reference ? [`Ref: ${receipt.reference}`] : []),
            `New Available Balance: ${formatRupees(receipt.newBalanceINR)}`,
        ];
        await Share.share({ message: lines.join('\n') });
    };

    return (
        <ScrollView style={styles.container} contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled">
            <View style={styles.card}>
                <Text style={styles.title}>Counter Wallet Top-up</Text>
                <Text style={styles.sub}>
                    Online-only money operation — never queued offline.
                </Text>

                <Text style={styles.label}>Customer Mobile *</Text>
                <TextInput
                    style={styles.input}
                    value={phone}
                    onChangeText={handlePhoneChange}
                    placeholder="10-digit phone number"
                    placeholderTextColor={Colors.textMuted}
                    keyboardType="phone-pad"
                    maxLength={10}
                />
                <TextInput
                    style={[styles.input, { marginTop: Spacing.xs }]}
                    value={customerName}
                    onChangeText={(txt) => {
                        setCustomerName(txt);
                        rotateKey();
                    }}
                    placeholder="Customer Name (for new wallet)"
                    placeholderTextColor={Colors.textMuted}
                />

                {loadingLookup && <ActivityIndicator size="small" color={Colors.saffron} style={{ marginTop: 8 }} />}

                {walletInfo && (
                    <View style={[styles.walletStatusBox, isFrozen && styles.frozenBox]}>
                        <Text style={styles.walletStatusTitle}>
                            {isFrozen ? 'Wallet Frozen' : `Available: ${formatRupees(walletInfo.availableINR)}`}
                        </Text>
                        <Text style={styles.walletBuckets}>
                            Paid {formatRupees(walletInfo.paidINR)} · Gift {formatRupees(walletInfo.giftINR)} · Bonus {formatRupees(walletInfo.bonusINR)}
                        </Text>
                    </View>
                )}

                {plans.length > 0 && (
                    <View style={{ marginTop: Spacing.md }}>
                        <Text style={styles.label}>Top-up Plans</Text>
                        <View style={styles.plansWrap}>
                            {plans.map((p) => {
                                const pid = p._id || p.id || p.name;
                                const active = selectedPlanId === pid;
                                return (
                                    <TouchableOpacity
                                        key={pid}
                                        style={[styles.planCard, active && styles.planCardActive]}
                                        onPress={() => {
                                            setSelectedPlanId(active ? null : pid);
                                            setAmountInput('');
                                            rotateKey();
                                        }}
                                    >
                                        <Text style={[styles.planName, active && { color: Colors.saffronDark }]}>
                                            {p.name}
                                        </Text>
                                        <Text style={styles.planAmt}>Pay {formatRupees(p.payAmountINR)}</Text>
                                        {p.bonusAmountINR > 0 && (
                                            <Text style={styles.planBonus}>+{formatRupees(p.bonusAmountINR)} bonus</Text>
                                        )}
                                    </TouchableOpacity>
                                );
                            })}
                        </View>
                    </View>
                )}

                <Text style={[styles.label, { marginTop: Spacing.md }]}>Or Custom Amount ({getMobileCurrencySymbol().trim()})</Text>
                <TextInput
                    style={styles.input}
                    value={amountInput}
                    onChangeText={(txt) => {
                        setSelectedPlanId(null);
                        setAmountInput(sanitizeAmountInput(txt));
                        rotateKey();
                    }}
                    placeholder="e.g. 500"
                    placeholderTextColor={Colors.textMuted}
                    keyboardType="decimal-pad"
                />

                <Text style={[styles.label, { marginTop: Spacing.md }]}>Payment Method</Text>
                <View style={styles.methodRow}>
                    {(['CASH', 'UPI_COUNTER', 'CARD_COUNTER'] as Method[]).map((m) => (
                        <TouchableOpacity
                            key={m}
                            style={[styles.methodBtn, method === m && styles.methodActive]}
                            onPress={() => {
                                setMethod(m);
                                rotateKey();
                            }}
                        >
                            <Text style={[styles.methodTxt, method === m && styles.methodTxtActive]}>
                                {m === 'CASH' ? 'Cash' : m === 'UPI_COUNTER' ? 'UPI' : 'Card'}
                            </Text>
                        </TouchableOpacity>
                    ))}
                </View>

                {(method === 'UPI_COUNTER' || method === 'CARD_COUNTER') && (
                    <TextInput
                        style={[styles.input, { marginTop: Spacing.sm }]}
                        value={paymentRef}
                        onChangeText={(txt) => {
                            setPaymentRef(txt);
                            rotateKey();
                        }}
                        placeholder="UPI UTR / Card Approval Ref *"
                        placeholderTextColor={Colors.textMuted}
                    />
                )}

                <TouchableOpacity
                    style={[styles.submitBtn, (submitting || isFrozen) && { opacity: 0.5 }]}
                    onPress={handleSubmit}
                    disabled={submitting || isFrozen}
                >
                    {submitting ? (
                        <ActivityIndicator color={Colors.white} />
                    ) : (
                        <Text style={styles.submitText}>Complete Top-up</Text>
                    )}
                </TouchableOpacity>
            </View>

            {receipt && (
                <View style={styles.receiptCard}>
                    <Text style={styles.receiptTitle}>Top-up Completed</Text>
                    <Text style={styles.receiptLine}>Guest: {receipt.customerLabel}</Text>
                    <Text style={styles.receiptLine}>
                        Credited: {formatRupees(receipt.amountINR)}
                        {receipt.bonusINR > 0 ? ` (+${formatRupees(receipt.bonusINR)} bonus)` : ''}
                    </Text>
                    <Text style={styles.receiptLine}>
                        New Balance: {formatRupees(receipt.newBalanceINR)}
                    </Text>
                    <TouchableOpacity style={styles.shareBtn} onPress={handleShareReceipt}>
                        <Text style={styles.shareText}>Share Receipt</Text>
                    </TouchableOpacity>
                </View>
            )}
        </ScrollView>
    );
}

const styles = StyleSheet.create({
    container: { flex: 1, backgroundColor: Colors.cream },
    scroll: { padding: Spacing.lg, paddingBottom: Spacing.xxxl },
    card: {
        backgroundColor: Colors.white,
        borderRadius: Radius.xl,
        padding: Spacing.lg,
        borderWidth: 1,
        borderColor: Colors.borderLight,
        ...Shadows.card,
    },
    title: { fontSize: FontSize.lg, fontWeight: '800', color: Colors.textPrimary },
    sub: { fontSize: FontSize.xs, color: Colors.textMuted, marginTop: 2, marginBottom: Spacing.md },
    label: { fontSize: FontSize.xs, fontWeight: '700', color: Colors.textSecondary, marginBottom: 4 },
    input: {
        height: 44,
        borderRadius: Radius.md,
        borderWidth: 1,
        borderColor: Colors.gray300,
        paddingHorizontal: Spacing.md,
        backgroundColor: Colors.surfaceSubtle,
        color: Colors.textPrimary,
        fontSize: FontSize.sm,
    },
    walletStatusBox: {
        marginTop: Spacing.sm,
        padding: Spacing.sm,
        borderRadius: Radius.md,
        backgroundColor: '#ECFDF5',
    },
    frozenBox: { backgroundColor: '#FEE2E2' },
    walletStatusTitle: { fontSize: FontSize.sm, fontWeight: '700', color: Colors.textPrimary },
    walletBuckets: { fontSize: FontSize.xs, color: Colors.textSecondary, marginTop: 2 },
    plansWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.xs },
    planCard: {
        minWidth: '47%',
        flex: 1,
        borderWidth: 1,
        borderColor: Colors.gray300,
        borderRadius: Radius.md,
        padding: Spacing.sm,
        backgroundColor: Colors.gray50,
    },
    planCardActive: { borderColor: Colors.saffron, backgroundColor: Colors.saffronSoft },
    planName: { fontSize: FontSize.xs, fontWeight: '700', color: Colors.textPrimary },
    planAmt: { fontSize: FontSize.sm, fontWeight: '800', color: Colors.textPrimary, marginTop: 2 },
    planBonus: { fontSize: FontSize.xs, color: Colors.vegGreen, fontWeight: '700' },
    methodRow: { flexDirection: 'row', gap: Spacing.xs },
    methodBtn: {
        flex: 1,
        paddingVertical: 10,
        borderRadius: Radius.md,
        borderWidth: 1,
        borderColor: Colors.gray300,
        alignItems: 'center',
    },
    methodActive: { borderColor: Colors.saffron, backgroundColor: Colors.saffronSoft },
    methodTxt: { fontSize: FontSize.xs, fontWeight: '700', color: Colors.textSecondary },
    methodTxtActive: { color: Colors.saffronDark },
    submitBtn: {
        marginTop: Spacing.lg,
        backgroundColor: Colors.saffron,
        borderRadius: Radius.lg,
        paddingVertical: 14,
        alignItems: 'center',
    },
    submitText: { color: Colors.white, fontSize: FontSize.base, fontWeight: '800' },
    receiptCard: {
        marginTop: Spacing.md,
        backgroundColor: '#ECFDF5',
        borderRadius: Radius.xl,
        padding: Spacing.lg,
        borderWidth: 1,
        borderColor: '#A7F3D0',
    },
    receiptTitle: { fontSize: FontSize.base, fontWeight: '800', color: '#065F46', marginBottom: 4 },
    receiptLine: { fontSize: FontSize.sm, color: '#047857', marginTop: 2 },
    shareBtn: {
        marginTop: Spacing.md,
        backgroundColor: '#059669',
        borderRadius: Radius.md,
        paddingVertical: 10,
        alignItems: 'center',
    },
    shareText: { color: Colors.white, fontSize: FontSize.sm, fontWeight: '700' },
});
