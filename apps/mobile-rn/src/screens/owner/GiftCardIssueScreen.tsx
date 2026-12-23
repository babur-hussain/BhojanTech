import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
    ActivityIndicator,
    Alert,
    AppState,
    AppStateStatus,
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
    friendlyErrorMessage,
    generateBillIdempotencyKey,
    issueCounterGiftCard,
    LoyaltyStrings,
    parsePositiveNumber,
    registerLoyaltySessionClearListener,
    safeLogger,
    sanitizeAmountInput,
} from '../../loyalty';
import { formatRupees } from '../../loyalty/money';
import { formatOutletDate, getMobileCurrencySymbol } from '../../utils/formatters';
import { isValidIndianPhone } from '../../utils/validators';

type PayMode = 'CASH' | 'UPI_COUNTER' | 'CARD_COUNTER';

export const GIFT_CARD_BACKGROUND_CLEAR_MS = 30_000;

export default function GiftCardIssueScreen() {
    const [amountInput, setAmountInput] = useState('');
    const [recipientName, setRecipientName] = useState('');
    const [recipientPhone, setRecipientPhone] = useState('');
    const [message, setMessage] = useState('');
    const [purchaserPhone, setPurchaserPhone] = useState('');
    const [paymentMode, setPaymentMode] = useState<PayMode>('CASH');
    const [paymentRef, setPaymentRef] = useState('');
    const [submitting, setSubmitting] = useState(false);
    const [idempotencyKey, setIdempotencyKey] = useState(() =>
        generateBillIdempotencyKey('gc'),
    );

    // Plaintext code stored strictly in memory — NEVER persisted, NEVER logged, cleared on unmount or background timeout.
    const [issuedResult, setIssuedResult] = useState<{
        code: string | null;
        codeLast4: string;
        faceValueINR: number;
        expiresAt: string;
        recipientName: string;
    } | null>(null);

    const backgroundedAtRef = useRef<number | null>(null);

    const clearSensitiveCode = useCallback(() => {
        setIssuedResult(null);
    }, []);

    useEffect(() => {
        const unreg = registerLoyaltySessionClearListener(clearSensitiveCode);
        return () => {
            unreg();
            clearSensitiveCode();
        };
    }, [clearSensitiveCode]);

    useEffect(() => {
        const sub = AppState.addEventListener('change', (nextState: AppStateStatus) => {
            if (nextState === 'background' || nextState === 'inactive') {
                backgroundedAtRef.current = Date.now();
            } else if (nextState === 'active') {
                if (
                    backgroundedAtRef.current &&
                    Date.now() - backgroundedAtRef.current > GIFT_CARD_BACKGROUND_CLEAR_MS
                ) {
                    clearSensitiveCode();
                }
                backgroundedAtRef.current = null;
            }
        });
        return () => sub.remove();
    }, [clearSensitiveCode]);

    const rotateKey = () => setIdempotencyKey(generateBillIdempotencyKey('gc'));

    const handleSubmit = async () => {
        const amountINR = parsePositiveNumber(amountInput);
        if (!amountINR) {
            Alert.alert('Invalid Amount', `Enter a valid gift card amount (${getMobileCurrencySymbol().trim()}).`);
            return;
        }
        if (!recipientName.trim() || !isValidIndianPhone(recipientPhone)) {
            Alert.alert('Recipient Required', 'Enter recipient name and valid phone number.');
            return;
        }
        if ((paymentMode === 'UPI_COUNTER' || paymentMode === 'CARD_COUNTER') && !paymentRef.trim()) {
            Alert.alert('Reference Required', friendlyErrorMessage({ code: 'PAYMENT_REF_REQUIRED' }));
            return;
        }

        setSubmitting(true);
        try {
            const res = await issueCounterGiftCard({
                amountINR,
                recipient: {
                    name: recipientName.trim(),
                    phone: recipientPhone,
                    message: message.trim() || undefined,
                },
                paymentMode,
                paymentRef: paymentRef.trim() || undefined,
                purchaserPhone: isValidIndianPhone(purchaserPhone) ? purchaserPhone : undefined,
                idempotencyKey,
            });
            setIssuedResult({
                code: res.code || null,
                codeLast4: res.giftCard.codeLast4,
                faceValueINR: res.giftCard.faceValueINR,
                expiresAt: res.giftCard.expiresAt,
                recipientName: recipientName.trim(),
            });
            setAmountInput('');
            setRecipientName('');
            setRecipientPhone('');
            setMessage('');
            setPaymentRef('');
            rotateKey();
        } catch (err: any) {
            safeLogger.warn('Gift card issue failed', { code: err?.code });
            Alert.alert('Issue Failed', friendlyErrorMessage(err, 'Could not issue gift card'));
        } finally {
            setSubmitting(false);
        }
    };

    const handleShareCode = async () => {
        if (!issuedResult?.code) return;
        const msg = [
            `BhojanTech Gift Card for ${issuedResult.recipientName}`,
            `Value: ${formatRupees(issuedResult.faceValueINR)}`,
            `Code: ${issuedResult.code}`,
            `Valid Until: ${formatOutletDate(issuedResult.expiresAt)}`,
        ].join('\n');
        await Share.share({ message: msg });
    };

    return (
        <ScrollView style={styles.container} contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled">
            {issuedResult && (
                <View style={styles.revealCard}>
                    <Text style={styles.revealWarn}>{LoyaltyStrings.giftCard.oneTimeBanner}</Text>
                    <Text style={styles.revealAmount}>{formatRupees(issuedResult.faceValueINR)}</Text>
                    {issuedResult.code ? (
                        <Text style={styles.revealCode} selectable>
                            {issuedResult.code}
                        </Text>
                    ) : (
                        <Text style={styles.revealMasked}>
                            Card ending ****{issuedResult.codeLast4} (already revealed earlier)
                        </Text>
                    )}
                    <View style={styles.revealActions}>
                        {issuedResult.code && (
                            <TouchableOpacity style={styles.shareBtn} onPress={handleShareCode}>
                                <Text style={styles.shareText}>{LoyaltyStrings.giftCard.shareAction}</Text>
                            </TouchableOpacity>
                        )}
                        <TouchableOpacity style={styles.clearBtn} onPress={clearSensitiveCode}>
                            <Text style={styles.clearText}>{LoyaltyStrings.giftCard.clearAndClose}</Text>
                        </TouchableOpacity>
                    </View>
                </View>
            )}

            <View style={styles.card}>
                <Text style={styles.title}>Issue Counter Gift Card</Text>
                <Text style={styles.sub}>
                    Code is returned once on creation and never stored on this device.
                </Text>

                <Text style={styles.label}>Gift Card Value ({getMobileCurrencySymbol().trim()}) *</Text>
                <TextInput
                    style={styles.input}
                    value={amountInput}
                    onChangeText={(txt) => {
                        setAmountInput(sanitizeAmountInput(txt));
                        rotateKey();
                    }}
                    placeholder="e.g. 1000"
                    placeholderTextColor={Colors.textMuted}
                    keyboardType="decimal-pad"
                />

                <Text style={[styles.label, { marginTop: Spacing.md }]}>Recipient Details *</Text>
                <TextInput
                    style={styles.input}
                    value={recipientName}
                    onChangeText={(txt) => {
                        setRecipientName(txt);
                        rotateKey();
                    }}
                    placeholder="Recipient Name"
                    placeholderTextColor={Colors.textMuted}
                />
                <TextInput
                    style={[styles.input, { marginTop: Spacing.xs }]}
                    value={recipientPhone}
                    onChangeText={(txt) => {
                        setRecipientPhone(txt.replace(/\D/g, '').slice(0, 10));
                        rotateKey();
                    }}
                    placeholder="Recipient 10-digit Mobile"
                    placeholderTextColor={Colors.textMuted}
                    keyboardType="phone-pad"
                    maxLength={10}
                />
                <TextInput
                    style={[styles.input, { marginTop: Spacing.xs }]}
                    value={message}
                    onChangeText={setMessage}
                    placeholder="Personal message (optional)"
                    placeholderTextColor={Colors.textMuted}
                />

                <Text style={[styles.label, { marginTop: Spacing.md }]}>Purchaser Phone (Optional)</Text>
                <TextInput
                    style={styles.input}
                    value={purchaserPhone}
                    onChangeText={(txt) => setPurchaserPhone(txt.replace(/\D/g, '').slice(0, 10))}
                    placeholder="10-digit mobile"
                    placeholderTextColor={Colors.textMuted}
                    keyboardType="phone-pad"
                    maxLength={10}
                />

                <Text style={[styles.label, { marginTop: Spacing.md }]}>Payment Mode</Text>
                <View style={styles.methodRow}>
                    {(['CASH', 'UPI_COUNTER', 'CARD_COUNTER'] as PayMode[]).map((m) => (
                        <TouchableOpacity
                            key={m}
                            style={[styles.methodBtn, paymentMode === m && styles.methodActive]}
                            onPress={() => {
                                setPaymentMode(m);
                                rotateKey();
                            }}
                        >
                            <Text style={[styles.methodTxt, paymentMode === m && styles.methodTxtActive]}>
                                {m === 'CASH' ? 'Cash' : m === 'UPI_COUNTER' ? 'UPI' : 'Card'}
                            </Text>
                        </TouchableOpacity>
                    ))}
                </View>

                {(paymentMode === 'UPI_COUNTER' || paymentMode === 'CARD_COUNTER') && (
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
                    style={[styles.submitBtn, submitting && { opacity: 0.5 }]}
                    onPress={handleSubmit}
                    disabled={submitting}
                >
                    {submitting ? (
                        <ActivityIndicator color={Colors.white} />
                    ) : (
                        <Text style={styles.submitText}>Issue Gift Card</Text>
                    )}
                </TouchableOpacity>
            </View>
        </ScrollView>
    );
}

const styles = StyleSheet.create({
    container: { flex: 1, backgroundColor: Colors.cream },
    scroll: { padding: Spacing.lg, paddingBottom: Spacing.xxxl },
    revealCard: {
        backgroundColor: '#FFFBEB',
        borderWidth: 1.5,
        borderColor: Colors.turmeric,
        borderRadius: Radius.xl,
        padding: Spacing.lg,
        marginBottom: Spacing.md,
    },
    revealWarn: { fontSize: FontSize.xs, fontWeight: '700', color: '#92400E', marginBottom: 6 },
    revealAmount: { fontSize: FontSize.lg, fontWeight: '800', color: Colors.textPrimary },
    revealCode: {
        marginTop: 6,
        fontSize: FontSize.xl,
        fontWeight: '800',
        letterSpacing: 2,
        color: Colors.maroon,
        textAlign: 'center',
        paddingVertical: Spacing.sm,
        backgroundColor: Colors.white,
        borderRadius: Radius.md,
    },
    revealMasked: { fontSize: FontSize.sm, color: Colors.textSecondary, marginTop: 6 },
    revealActions: { flexDirection: 'row', gap: Spacing.sm, marginTop: Spacing.md },
    shareBtn: {
        flex: 1,
        backgroundColor: Colors.saffron,
        borderRadius: Radius.md,
        paddingVertical: 10,
        alignItems: 'center',
    },
    shareText: { color: Colors.white, fontWeight: '700', fontSize: FontSize.sm },
    clearBtn: {
        flex: 1,
        backgroundColor: Colors.maroon,
        borderRadius: Radius.md,
        paddingVertical: 10,
        alignItems: 'center',
    },
    clearText: { color: Colors.white, fontWeight: '700', fontSize: FontSize.sm },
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
        backgroundColor: Colors.maroon,
        borderRadius: Radius.lg,
        paddingVertical: 14,
        alignItems: 'center',
    },
    submitText: { color: Colors.white, fontSize: FontSize.base, fontWeight: '800' },
});
