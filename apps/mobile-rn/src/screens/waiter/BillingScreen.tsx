import React, { useState, useEffect, useMemo } from 'react';
import {
    View,
    Text,
    ScrollView,
    TouchableOpacity,
    StyleSheet,
    Alert,
    Linking,
    TextInput,
    ActivityIndicator,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useNavigation, useRoute } from '@react-navigation/native';
import { Colors, Spacing, FontSize, Radius } from '../../constants/theme';
import { AppleColors, AppleRadius, AppleShadows } from '../../constants/appleTheme';
import { AppIcon } from '../../components/AppIcon';
import { api } from '../../services/api';
import { Endpoints } from '../../constants/api';
import { inrFormat } from '../../utils/formatters';
import { isValidIndianPhone } from '../../utils/validators';
import { useTablesStore } from '../../store/tablesStore';
import { useOrdersStore } from '../../store/ordersStore';
import { usePrintBridgeStore } from '../../store/printBridgeStore';
import {
    PrinterStatusIconButton,
    PrintViaWebToggle,
} from '../../components/PrinterBridgeControl';
import ReactNativeHapticFeedback from 'react-native-haptic-feedback';
import {
    ConsentCapture,
    LoyaltyPanel,
    OffersPanel,
    Permission,
    StampsLine,
    WalletPanel,
    clearBillOffersTab,
    friendlyErrorMessage,
    settleOrderBill,
    useBillOffers,
    useCanAny,
    useCapabilities,
} from '../../loyalty';

interface BillPreview {
    order?: {
        id: string;
        tableNumber: string;
        customerName?: string;
        customerPhone?: string;
    };
    subtotalINR: number;
    gstBreakup: Array<{ slab: number; taxableAmount: number; cgst: number; sgst: number }>;
    totalGSTINR: number;
    grandTotalINR: number;
    roundOff?: number;
    lineItems: Array<{ name: string; variantName?: string; quantity: number; lineTotal: number }>;
}

interface RestaurantInfo {
    name?: string;
    upiId?: string;
}

export default function BillingScreen() {
    const route = useRoute<any>();
    const navigation = useNavigation<any>();
    const { orderId } = route.params || {};
    const [preview, setPreview] = useState<BillPreview | null>(null);
    const [restaurantInfo, setRestaurantInfo] = useState<RestaurantInfo | null>(null);
    const [loadingPreview, setLoadingPreview] = useState(true);
    const [paymentMode, setPaymentMode] = useState<'CASH' | 'CARD' | 'UPI'>('CASH');
    const [customerPhone, setCustomerPhone] = useState('');
    const [customerName, setCustomerName] = useState('');
    const [loyaltyInfo, setLoyaltyInfo] = useState<string | null>(null);
    const [loading, setLoading] = useState(false);

    const capabilities = useCapabilities();
    // Waiter sees tier, balance, and earn preview; redemption/coupons/vouchers/wallet require billing/discount permission (matching web).
    const canRedeemAndOffers = useCanAny([
        Permission.INVOICE_CREATE,
        Permission.APPLY_DISCOUNT,
        Permission.LOYALTY_MANAGE,
        Permission.SETTINGS_MANAGE,
    ]);
    const tabKey = `waiter_${orderId || 'bill'}`;
    const billContext = useMemo(
        () => ({
            mode: 'ORDER' as const,
            orderId,
            paymentMode,
            enabled: Boolean(orderId && !capabilities.legacyMode),
        }),
        [orderId, paymentMode, capabilities.legacyMode],
    );
    const billOffers = useBillOffers(tabKey, billContext);
    const activePreview =
        !capabilities.legacyMode && billOffers.preview
            ? billOffers.preview
            : preview;

    useEffect(() => {
        if (!orderId) return;
        Promise.all([
            api<BillPreview>(Endpoints.BILLING_PREVIEW(orderId)),
            api<RestaurantInfo>(Endpoints.RESTAURANT_PRINT_INFO).catch(() => null),
        ])
            .then(([bill, info]) => {
                setPreview(bill);
                if (info) setRestaurantInfo(info);
                if (bill?.order?.customerPhone) {
                    setCustomerPhone(bill.order.customerPhone);
                    billOffers.setCustomer(bill.order.customerPhone, bill.order.customerName);
                }
                if (bill?.order?.customerName) setCustomerName(bill.order.customerName);
            })
            .catch((err: any) => Alert.alert('Error', err?.message || 'Could not load bill preview'))
            .finally(() => setLoadingPreview(false));
    }, [orderId]);

    const handlePhoneChange = async (text: string) => {
        const digits = text.replace(/\D/g, '').slice(0, 10);
        setCustomerPhone(digits);
        setLoyaltyInfo(null);
        billOffers.setCustomer(digits, customerName);
        if (isValidIndianPhone(digits)) {
            try {
                const res = await api<{
                    found: boolean;
                    customer?: { name: string; tier: string; loyaltyPoints: number };
                }>(Endpoints.BILLING_CUSTOMER(digits));
                if (res.found && res.customer) {
                    if (!customerName.trim()) {
                        setCustomerName(res.customer.name);
                    }
                    setLoyaltyInfo(`${res.customer.tier} · ${res.customer.loyaltyPoints} pts`);
                }
            } catch {
                // New customer — ignore 404
            }
        }
    };

    const handlePay = async () => {
        const cleanPhone = customerPhone.replace(/\D/g, '');
        if (!isValidIndianPhone(cleanPhone)) {
            Alert.alert('Customer Phone Required', 'Please enter a valid 10-digit customer mobile number.');
            return;
        }
        if (!customerName.trim()) {
            Alert.alert('Customer Name Required', 'Please enter the customer name for the invoice.');
            return;
        }

        setLoading(true);
        try {
            if (billOffers.isPreviewEnabled) {
                await billOffers.ensureFreshPreview();
            }
            const totalPayable = activePreview?.grandTotalINR ?? preview?.grandTotalINR;
            const offersIntent =
                !capabilities.legacyMode && canRedeemAndOffers
                    ? billOffers.buildSettlementIntent()
                    : { customerPhone: cleanPhone, customerName: customerName.trim() };

            const settleRes = await billOffers.runPaymentWithIdempotency((idempotencyKey) =>
                settleOrderBill(
                    {
                        ...offersIntent,
                        orderId,
                        paymentMode,
                        amountPaidINR: totalPayable,
                        customerPhone: cleanPhone,
                        customerName: customerName.trim(),
                    },
                    idempotencyKey,
                ),
            );
            clearBillOffersTab(tabKey);
            ReactNativeHapticFeedback.trigger('notificationSuccess');
            await Promise.all([
                useTablesStore.getState().fetchTables(),
                useOrdersStore.getState().fetchActiveOrders(),
            ]);

            const createdInvoiceId = settleRes?.invoice?._id || settleRes?.invoice?.id;
            const createdInvoiceNum = settleRes?.invoice?.invoiceNumber;
            const pb = usePrintBridgeStore.getState();

            if (createdInvoiceId && pb.printViaWebEnabled && pb.paired) {
                const printRes = await pb.printInvoiceViaWeb(createdInvoiceId);
                if (printRes.success) {
                    Alert.alert(
                        'Settled & Printed',
                        `Invoice ${createdInvoiceNum || ''} generated and printed on ${printRes.printerName || 'Counter Printer'}.`.trim(),
                        [{ text: 'Done', onPress: () => navigation.popToTop() }],
                    );
                } else {
                    Alert.alert(
                        'Payment Settled (Print Failed)',
                        printRes.errorMessage || 'Could not print on paired web printer.',
                        [
                            {
                                text: 'Retry Print',
                                onPress: async () => {
                                    await pb.printInvoiceViaWeb(createdInvoiceId);
                                    navigation.popToTop();
                                },
                            },
                            { text: 'Done', onPress: () => navigation.popToTop() },
                        ],
                    );
                }
            } else if (createdInvoiceId) {
                Alert.alert('Payment Settled', 'Invoice generated and table cleared.', [
                    pb.paired
                        ? {
                              text: 'Print via Web',
                              onPress: async () => {
                                  await pb.printInvoiceViaWeb(createdInvoiceId);
                                  navigation.popToTop();
                              },
                          }
                        : {
                              text: 'Pair Printer',
                              onPress: () => pb.openPairModal(),
                          },
                    { text: 'Done', onPress: () => navigation.popToTop() },
                ]);
            } else {
                Alert.alert('Payment Settled', 'Invoice generated and table cleared.', [
                    { text: 'Done', onPress: () => navigation.popToTop() },
                ]);
            }
        } catch (err: any) {
            Alert.alert('Payment Failed', friendlyErrorMessage(err, 'Could not settle payment'));
        } finally {
            setLoading(false);
        }
    };

    const handleUPIPay = async () => {
        const cleanPhone = customerPhone.replace(/\D/g, '');
        if (!isValidIndianPhone(cleanPhone) || !customerName.trim()) {
            Alert.alert('Customer Details Required', 'Enter customer mobile and name before opening UPI.');
            return;
        }
        if (!restaurantInfo?.upiId) {
            handlePay();
            return;
        }
        const upiLink = `upi://pay?pa=${encodeURIComponent(restaurantInfo.upiId)}&pn=${encodeURIComponent(restaurantInfo.name || 'BhojanTech')}&am=${activePreview?.grandTotalINR || 0}&cu=INR`;
        try {
            await Linking.openURL(upiLink);
            Alert.alert('Confirm UPI Payment', 'Did the UPI payment succeed?', [
                { text: 'Cancel', style: 'cancel' },
                { text: 'Confirm Paid', onPress: handlePay },
            ]);
        } catch {
            Alert.alert('No UPI App Found', 'Settle manually once payment is received.', [
                { text: 'Confirm Paid', onPress: handlePay },
                { text: 'Cancel', style: 'cancel' },
            ]);
        }
    };

    const MODES: Array<{ key: 'CASH' | 'CARD' | 'UPI'; label: string; icon: 'banknote' | 'card' | 'smartphone' }> = [
        { key: 'CASH', label: 'Cash', icon: 'banknote' },
        { key: 'CARD', label: 'Card', icon: 'card' },
        { key: 'UPI', label: 'UPI', icon: 'smartphone' },
    ];

    return (
        <SafeAreaView style={styles.container} edges={['top']}>
            <View style={styles.header}>
                <TouchableOpacity
                    style={styles.backCircleBtn}
                    onPress={() => navigation.goBack()}
                    activeOpacity={0.72}
                    hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                >
                    <AppIcon name="chevron_left" size={20} color={AppleColors.label} strokeWidth={2.2} />
                </TouchableOpacity>
                <Text style={[styles.title, { flex: 1 }]} numberOfLines={1}>
                    Bill{preview?.order?.tableNumber ? ` · Table ${preview.order.tableNumber}` : ''}
                </Text>
                <PrinterStatusIconButton />
            </View>

            {loadingPreview ? (
                <View style={styles.loadingBox}>
                    <ActivityIndicator size="large" color={Colors.saffron} />
                </View>
            ) : (
                <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled">
                    {/* Customer Details */}
                    <View style={styles.card}>
                        <View style={styles.cardHeaderRow}>
                            <Text style={styles.sectionTitle}>Customer Details</Text>
                            {loyaltyInfo ? <Text style={styles.loyaltyBadge}>★ {loyaltyInfo}</Text> : null}
                        </View>
                        <TextInput
                            style={styles.input}
                            value={customerPhone}
                            onChangeText={handlePhoneChange}
                            placeholder="10-digit mobile number *"
                            placeholderTextColor={Colors.textMuted}
                            keyboardType="phone-pad"
                            maxLength={10}
                        />
                        <TextInput
                            style={[styles.input, { marginTop: Spacing.sm }]}
                            value={customerName}
                            onChangeText={setCustomerName}
                            placeholder="Customer name *"
                            placeholderTextColor={Colors.textMuted}
                        />
                    </View>

                    {/* Line Items & GST */}
                    <View style={styles.card}>
                        <Text style={styles.sectionTitle}>Itemized Summary</Text>
                        {preview?.lineItems.map((item, idx) => (
                            <View key={idx} style={styles.lineItem}>
                                <Text style={styles.liName}>
                                    {item.quantity}× {item.name}
                                    {item.variantName ? ` (${item.variantName})` : ''}
                                </Text>
                                <Text style={styles.liPrice}>{inrFormat(item.lineTotal)}</Text>
                            </View>
                        ))}

                        <View style={styles.divider} />
                        <View style={styles.summaryRow}>
                            <Text style={styles.summLabel}>Subtotal (incl. GST)</Text>
                            <Text style={styles.summValue}>{inrFormat(activePreview?.subtotalINR || 0)}</Text>
                        </View>
                        {!capabilities.legacyMode &&
                            billOffers.preview?.pipeline &&
                            billOffers.preview.pipeline.totalDiscountINR > 0 && (
                                <View style={styles.summaryRow}>
                                    <Text style={[styles.summLabel, { color: Colors.vegGreen }]}>Discounts & Offers</Text>
                                    <Text style={[styles.summValue, { color: Colors.vegGreen }]}>
                                        -{inrFormat(billOffers.preview.pipeline.totalDiscountINR)}
                                    </Text>
                                </View>
                            )}
                        <View style={styles.summaryRow}>
                            <Text style={styles.summLabel}>Included GST</Text>
                            <Text style={styles.summValue}>{inrFormat(activePreview?.totalGSTINR || 0)}</Text>
                        </View>
                        <View style={[styles.summaryRow, styles.grandRow]}>
                            <Text style={styles.grandLabel}>Grand Total</Text>
                            <Text style={styles.grandValue}>{inrFormat(activePreview?.grandTotalINR || 0)}</Text>
                        </View>
                    </View>

                    {capabilities.status === 'UNKNOWN' && (
                        <Text style={{ color: Colors.warning, fontSize: FontSize.xs, marginBottom: Spacing.sm }}>
                            Offers unavailable, retrying
                        </Text>
                    )}
                    {!capabilities.legacyMode && billOffers.preview && (
                        <View style={{ marginBottom: Spacing.md }}>
                            {billOffers.state.paymentStatusMessage && (
                                <Text style={{ color: Colors.info, fontSize: FontSize.xs, marginBottom: 4 }}>
                                    {billOffers.state.paymentStatusMessage}
                                </Text>
                            )}
                            {capabilities.flags.loyaltyEnabled && billOffers.preview.customer && (
                                <LoyaltyPanel
                                    preview={billOffers.preview}
                                    redeemPointsInput={billOffers.state.redeemPointsInput}
                                    applyTierDiscount={billOffers.state.applyTierDiscount}
                                    referralCode={billOffers.state.referralCode}
                                    pointsOtpToken={billOffers.state.pointsOtpToken}
                                    pointsOtpVerifiedPoints={billOffers.state.pointsOtpVerifiedPoints}
                                    canRedeem={canRedeemAndOffers}
                                    isLoading={billOffers.state.previewLoading}
                                    disabled={loading}
                                    offerError={billOffers.state.offerError}
                                    onChangeRedeemPoints={billOffers.setRedeemPoints}
                                    onToggleTierDiscount={billOffers.setApplyTierDiscount}
                                    onChangeReferralCode={billOffers.setReferralCode}
                                    onPointsOtpVerified={billOffers.setPointsOtp}
                                />
                            )}
                            {canRedeemAndOffers &&
                                (capabilities.flags.couponsEnabled || capabilities.flags.rewardsEnabled) && (
                                    <OffersPanel
                                        preview={billOffers.preview}
                                        couponsEnabled={capabilities.flags.couponsEnabled}
                                        rewardsEnabled={capabilities.flags.rewardsEnabled}
                                        appliedCouponCodeInput={billOffers.state.couponCode}
                                        appliedVoucherCodeInput={billOffers.state.voucherCode}
                                        exclusivityMessage={billOffers.state.exclusivityMessage}
                                        offerError={billOffers.state.offerError}
                                        customerPhone={billOffers.state.customerPhone || customerPhone}
                                        disabled={loading}
                                        onApplyCoupon={billOffers.applyCouponCode}
                                        onApplyVoucher={billOffers.applyVoucherCode}
                                        onRemoveAutoCoupon={billOffers.removeAutoCoupon}
                                        onRefreshPreview={billOffers.refreshNow}
                                    />
                                )}
                            {capabilities.flags.stampsEnabled && (
                                <StampsLine stamps={billOffers.preview.stampsPreview} />
                            )}
                            {canRedeemAndOffers && capabilities.flags.walletEnabled && (
                                <WalletPanel
                                    wallet={billOffers.preview.wallet}
                                    customerPhone={billOffers.state.customerPhone || customerPhone}
                                    walletAmountInput={billOffers.state.walletAmountInput}
                                    walletOtpToken={billOffers.state.walletOtpToken}
                                    walletOtpVerifiedAmountINR={billOffers.state.walletOtpVerifiedAmountINR}
                                    grandTotalINR={activePreview?.grandTotalINR}
                                    disabled={loading}
                                    onChangeWalletAmount={billOffers.setWalletAmount}
                                    onWalletOtpVerified={billOffers.setWalletOtp}
                                />
                            )}
                            {canRedeemAndOffers && (
                                <ConsentCapture
                                    enabled={capabilities.flags.consentCaptureEnabled}
                                    isNewCustomer={!billOffers.preview.customer || (billOffers.preview.customer.totalVisits ?? 0) === 0}
                                    value={billOffers.state.consent}
                                    disabled={loading}
                                    onChange={billOffers.setConsent}
                                />
                            )}
                        </View>
                    )}

                    {/* Payment Mode */}
                    <Text style={styles.modeHeading}>Payment Mode</Text>
                    <View style={styles.modeRow}>
                        {MODES.map((m) => {
                            const isActive = paymentMode === m.key;
                            return (
                                <TouchableOpacity
                                    key={m.key}
                                    style={[styles.modeBtn, isActive && styles.modeBtnActive]}
                                    onPress={() => setPaymentMode(m.key)}
                                >
                                    <View style={styles.modeIconWrap}>
                                        <AppIcon
                                            name={m.icon}
                                            size={22}
                                            color={isActive ? AppleColors.blueVibrant : AppleColors.labelSecondary}
                                            strokeWidth={2}
                                        />
                                    </View>
                                    <Text style={[styles.modeLabel, isActive && styles.modeLabelActive]}>
                                        {m.label}
                                    </Text>
                                </TouchableOpacity>
                            );
                        })}
                    </View>

                    <PrintViaWebToggle disabled={loading} />
                </ScrollView>
            )}

            <View style={styles.footer}>
                <TouchableOpacity
                    style={[
                        styles.payBtn,
                        paymentMode === 'UPI' && { backgroundColor: Colors.upi },
                        (loading || !preview) && styles.payBtnDisabled,
                    ]}
                    onPress={paymentMode === 'UPI' ? handleUPIPay : handlePay}
                    disabled={loading || !preview}
                >
                    <Text style={styles.payBtnText}>
                        {loading
                            ? 'Settling Bill...'
                            : paymentMode === 'UPI' && restaurantInfo?.upiId
                                ? `Pay via UPI · ${inrFormat(activePreview?.grandTotalINR || 0)}`
                                : `Settle ${inrFormat(activePreview?.grandTotalINR || 0)}`}
                    </Text>
                </TouchableOpacity>
            </View>
        </SafeAreaView>
    );
}

const styles = StyleSheet.create({
    container: { flex: 1, backgroundColor: AppleColors.canvas },
    header: {
        flexDirection: 'row',
        alignItems: 'center',
        paddingHorizontal: Spacing.lg,
        paddingVertical: Spacing.md,
        gap: 12,
    },
    backCircleBtn: {
        width: 40,
        height: 40,
        borderRadius: 20,
        backgroundColor: AppleColors.surface,
        borderWidth: 1,
        borderColor: AppleColors.borderSoft,
        justifyContent: 'center',
        alignItems: 'center',
        ...AppleShadows.circleBtn,
    },
    back: {
        fontSize: 22,
        lineHeight: 24,
        color: AppleColors.label,
        fontWeight: '600',
        marginTop: -2,
    },
    title: {
        fontSize: 19,
        fontWeight: '800',
        color: AppleColors.label,
        letterSpacing: -0.4,
    },
    loadingBox: { flex: 1, justifyContent: 'center', alignItems: 'center' },
    scroll: { padding: Spacing.lg, paddingBottom: Spacing.xxxl },
    card: {
        backgroundColor: AppleColors.surface,
        borderRadius: AppleRadius.card,
        padding: 18,
        marginBottom: 12,
        borderWidth: 1,
        borderColor: AppleColors.borderSoft,
        ...AppleShadows.card,
    },
    cardHeaderRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: Spacing.sm },
    sectionTitle: { fontSize: 16, fontWeight: '800', color: AppleColors.label, letterSpacing: -0.3 },
    loyaltyBadge: {
        fontSize: 11,
        fontWeight: '700',
        color: AppleColors.violetInk,
        backgroundColor: AppleColors.violetBg,
        paddingHorizontal: 9,
        paddingVertical: 4,
        borderRadius: AppleRadius.pill,
    },
    input: {
        backgroundColor: AppleColors.surfaceSecondary,
        borderRadius: 14,
        paddingHorizontal: 14,
        paddingVertical: 11,
        fontSize: FontSize.base,
        color: AppleColors.label,
    },
    lineItem: { flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 6 },
    liName: { fontSize: FontSize.sm, color: AppleColors.label, flex: 1, paddingRight: Spacing.sm },
    liPrice: { fontSize: FontSize.sm, color: AppleColors.label, fontWeight: '700', fontVariant: ['tabular-nums'] },
    divider: { height: StyleSheet.hairlineWidth, backgroundColor: AppleColors.hairline, marginVertical: Spacing.md },
    summaryRow: { flexDirection: 'row', justifyContent: 'space-between', marginBottom: 6 },
    summLabel: { fontSize: FontSize.sm, color: AppleColors.labelSecondary },
    summValue: { fontSize: FontSize.sm, color: AppleColors.label, fontWeight: '600', fontVariant: ['tabular-nums'] },
    grandRow: { marginTop: Spacing.sm, paddingTop: Spacing.sm, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: AppleColors.hairline },
    grandLabel: { fontSize: 16, fontWeight: '800', color: AppleColors.label },
    grandValue: { fontSize: 20, fontWeight: '800', color: AppleColors.blueVibrant, fontVariant: ['tabular-nums'] },
    modeHeading: {
        fontSize: 11,
        fontWeight: '700',
        color: AppleColors.labelTertiary,
        textTransform: 'uppercase',
        letterSpacing: 0.6,
        marginTop: Spacing.sm,
        marginBottom: Spacing.sm,
    },
    modeRow: { flexDirection: 'row', gap: 10 },
    modeBtn: {
        flex: 1,
        alignItems: 'center',
        paddingVertical: 15,
        borderRadius: 18,
        backgroundColor: AppleColors.surface,
        borderWidth: 1.5,
        borderColor: AppleColors.borderSoft,
        ...AppleShadows.card,
    },
    modeBtnActive: { borderColor: AppleColors.blueVibrant, backgroundColor: AppleColors.skyBg },
    modeIconWrap: { marginBottom: 6 },
    modeEmoji: { fontSize: 24, marginBottom: 4 },
    modeLabel: { fontSize: FontSize.sm, fontWeight: '600', color: AppleColors.labelSecondary },
    modeLabelActive: { color: AppleColors.blueVibrant, fontWeight: '700' },
    footer: {
        padding: Spacing.lg,
        backgroundColor: AppleColors.surface,
        borderTopWidth: StyleSheet.hairlineWidth,
        borderTopColor: AppleColors.hairline,
    },
    payBtn: {
        backgroundColor: AppleColors.blueVibrant,
        borderRadius: 18,
        paddingVertical: 16,
        alignItems: 'center',
        ...AppleShadows.heroBlue,
    },
    payBtnDisabled: { opacity: 0.55 },
    payBtnText: { color: '#FFFFFF', fontSize: 16, fontWeight: '800', fontVariant: ['tabular-nums'] },
});
