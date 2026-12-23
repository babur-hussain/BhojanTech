import React, { useCallback, useEffect, useState } from 'react';
import {
    ActivityIndicator,
    Alert,
    FlatList,
    Modal,
    RefreshControl,
    ScrollView,
    StyleSheet,
    Text,
    TextInput,
    TouchableOpacity,
    View,
} from 'react-native';
import { Endpoints } from '../../constants/api';
import { Colors, FontSize, Radius, Shadows, Spacing } from '../../constants/theme';
import { getMobileCurrencySymbol } from '../../utils/formatters';
import {
    adjustCustomerPoints,
    ConsentSelection,
    DEFAULT_CONSENT_SELECTION,
    fetchCustomerConsent,
    fetchCustomerLoyaltyTransactions,
    friendlyErrorMessage,
    generateBillIdempotencyKey,
    issueCustomerManualVoucher,
    maskPhoneSafe,
    Permission,
    registerLoyaltySessionClearListener,
    updateCustomerConsent,
    useCan,
    useCanAny,
    useCanSeeUnmaskedPhone,
    useCapabilities,
} from '../../loyalty';
import { formatRupees } from '../../loyalty/money';
import { api } from '../../services/api';
import { useAuthStore } from '../../store/authStore';
import { inrFormat } from '../../utils/formatters';

interface CustomerRecord {
    _id: string;
    name?: string;
    phone: string;
    tier?: string;
    segment?: string;
    loyaltyPoints?: number;
    totalVisits?: number;
    totalSpend?: number;
    lastVisitDate?: string;
    notes?: string;
}

interface CustomerDetailResponse {
    customer: CustomerRecord;
    orders: Array<{
        _id: string;
        tableNumber?: string;
        totalAmountINR: number;
        createdAt: string;
        items: Array<{ name: string; quantity: number }>;
    }>;
    transactions: Array<{
        _id: string;
        type: string;
        points: number;
        description?: string;
        createdAt: string;
    }>;
    insights?: any;
    suggestions?: any[];
    wallet?: any;
}

const SEGMENTS = ['ALL', 'VIP', 'REGULAR', 'OCCASIONAL', 'LAPSED', 'NEW'] as const;

export default function CustomersScreen() {
    const user = useAuthStore((s) => s.user);
    const capabilities = useCapabilities();
    const canSeePhone = useCanSeeUnmaskedPhone();
    const canViewInsights = useCan(Permission.ANALYTICS_VIEW);
    const canManageLoyalty = useCanAny([Permission.LOYALTY_MANAGE, Permission.SETTINGS_MANAGE]);
    const canViewWallet = useCanAny([
        Permission.WALLET_TOPUP,
        Permission.WALLET_MANAGE,
        Permission.WALLET_APPROVE,
        Permission.SETTINGS_MANAGE,
    ]);
    const canUpdateConsent = useCanAny([
        Permission.MARKETING_MANAGE,
        Permission.SETTINGS_MANAGE,
        Permission.INVOICE_CREATE,
        Permission.POS_ACCESS,
    ]);

    const [customers, setCustomers] = useState<CustomerRecord[]>([]);
    const [total, setTotal] = useState(0);
    const [search, setSearch] = useState('');
    const [segment, setSegment] = useState<(typeof SEGMENTS)[number]>('ALL');
    const [loading, setLoading] = useState(true);
    const [refreshing, setRefreshing] = useState(false);

    const [detailModal, setDetailModal] = useState(false);
    const [detailLoading, setDetailLoading] = useState(false);
    const [detail, setDetail] = useState<CustomerDetailResponse | null>(null);
    const [loyaltyDetails, setLoyaltyDetails] = useState<{
        lots: any[];
        vouchers: any[];
        stampCards: any[];
        heldPoints: number;
        tierValidUntil?: string | null;
        transactions: any[];
        nextCursor?: string | null;
    } | null>(null);
    const [loadingMoreTx, setLoadingMoreTx] = useState(false);
    const [consentState, setConsentState] = useState<ConsentSelection>({ ...DEFAULT_CONSENT_SELECTION });
    const [savingConsent, setSavingConsent] = useState(false);

    // Adjust Points & Gift Voucher staff modals
    const [showAdjust, setShowAdjust] = useState(false);
    const [adjustDelta, setAdjustDelta] = useState('');
    const [adjustReason, setAdjustReason] = useState('');
    const [adjustBusy, setAdjustBusy] = useState(false);

    const [showGiftVoucher, setShowGiftVoucher] = useState(false);
    const [gvName, setGvName] = useState('Staff Complimentary');
    const [gvKind, setGvKind] = useState<'FLAT' | 'PERCENT'>('FLAT');
    const [gvValue, setGvValue] = useState('');
    const [gvDays, setGvDays] = useState('14');
    const [gvReason, setGvReason] = useState('');
    const [gvBusy, setGvBusy] = useState(false);

    useEffect(() => {
        return registerLoyaltySessionClearListener(() => {
            setDetailModal(false);
            setDetail(null);
            setLoyaltyDetails(null);
            setConsentState({ ...DEFAULT_CONSENT_SELECTION });
        });
    }, []);

    const fetchCustomers = useCallback(async () => {
        try {
            const params: string[] = ['limit=50'];
            if (search.trim()) params.push(`q=${encodeURIComponent(search.trim())}`);
            if (segment !== 'ALL') params.push(`segment=${segment}`);
            const res = await api<{ customers: CustomerRecord[]; total: number }>(
                `${Endpoints.CUSTOMERS}?${params.join('&')}`,
            );
            setCustomers(Array.isArray(res?.customers) ? res.customers : []);
            setTotal(Number(res?.total) || 0);
        } catch {
            // Keep existing list
        } finally {
            setLoading(false);
        }
    }, [search, segment]);

    useEffect(() => {
        const t = setTimeout(fetchCustomers, 180);
        return () => clearTimeout(t);
    }, [fetchCustomers]);

    const onRefresh = async () => {
        setRefreshing(true);
        await fetchCustomers();
        setRefreshing(false);
    };

    const openCustomer = async (id: string) => {
        setDetailModal(true);
        setDetailLoading(true);
        setDetail(null);
        setLoyaltyDetails(null);
        setShowAdjust(false);
        setShowGiftVoucher(false);
        try {
            const [res, loy, cons] = await Promise.all([
                api<CustomerDetailResponse>(Endpoints.CUSTOMER_BY_ID(id)),
                fetchCustomerLoyaltyTransactions(id, { limit: 15 }).catch(() => null),
                capabilities.flags.consentCaptureEnabled
                    ? fetchCustomerConsent(id).catch(() => null)
                    : Promise.resolve(null),
            ]);
            setDetail(res);
            if (loy) {
                setLoyaltyDetails({
                    lots: Array.isArray(loy.lots) ? loy.lots : [],
                    vouchers: Array.isArray(loy.vouchers) ? loy.vouchers : [],
                    stampCards: Array.isArray(loy.stampCards) ? loy.stampCards : [],
                    heldPoints: Number(loy.heldPoints) || 0,
                    tierValidUntil: loy.tierValidUntil || null,
                    transactions: Array.isArray(loy.transactions) ? loy.transactions : [],
                    nextCursor: loy.nextCursor || null,
                });
            }
            if (cons) {
                setConsentState({
                    whatsappMarketing: cons.consentState?.WHATSAPP?.MARKETING === 'OPTED_IN' || Boolean(cons.legacyFlags?.whatsappOptIn),
                    whatsappLoyaltyUpdates: cons.consentState?.WHATSAPP?.LOYALTY_TRANSACTIONAL === 'OPTED_IN',
                    preferredLanguage: cons.preferredLanguage === 'hi' ? 'hi' : 'en',
                });
            }
        } catch {
            setDetailModal(false);
        } finally {
            setDetailLoading(false);
        }
    };

    const handleLoadMoreTx = async () => {
        if (!detail?.customer?._id || !loyaltyDetails?.nextCursor || loadingMoreTx) return;
        setLoadingMoreTx(true);
        try {
            const next = await fetchCustomerLoyaltyTransactions(detail.customer._id, {
                cursor: loyaltyDetails.nextCursor,
                limit: 15,
            });
            setLoyaltyDetails((prev) =>
                prev
                    ? {
                          ...prev,
                          transactions: [
                              ...prev.transactions,
                              ...(Array.isArray(next?.transactions) ? next.transactions : []),
                          ],
                          nextCursor: next?.nextCursor || null,
                      }
                    : prev,
            );
        } finally {
            setLoadingMoreTx(false);
        }
    };

    const handleSaveConsent = async () => {
        if (!detail?.customer?._id) return;
        setSavingConsent(true);
        try {
            const source =
                user?.role === 'OWNER' || user?.role === 'SUPER_OWNER' || user?.role === 'BRANCH_MANAGER'
                    ? 'ADMIN'
                    : 'POS';
            await updateCustomerConsent(detail.customer._id, {
                whatsappMarketing: consentState.whatsappMarketing,
                whatsappLoyaltyUpdates: consentState.whatsappLoyaltyUpdates,
                preferredLanguage: consentState.preferredLanguage,
                source,
            });
            Alert.alert('Saved', 'Customer messaging consent updated.');
        } catch (err: any) {
            Alert.alert('Update Failed', friendlyErrorMessage(err, 'Could not save consent'));
        } finally {
            setSavingConsent(false);
        }
    };

    const handleSubmitAdjust = async () => {
        if (!detail?.customer?._id) return;
        const delta = Number(adjustDelta);
        if (!Number.isFinite(delta) || delta === 0 || !Number.isInteger(delta)) {
            Alert.alert('Invalid Points', 'Enter a non-zero integer delta (positive or negative).');
            return;
        }
        if (!adjustReason.trim()) {
            Alert.alert('Reason Required', 'Provide a mandatory audit reason.');
            return;
        }
        setAdjustBusy(true);
        try {
            await adjustCustomerPoints(detail.customer._id, {
                deltaPoints: delta,
                reason: adjustReason.trim(),
                idempotencyKey: generateBillIdempotencyKey('adj'),
            });
            setShowAdjust(false);
            setAdjustDelta('');
            setAdjustReason('');
            await openCustomer(detail.customer._id);
        } catch (err: any) {
            Alert.alert('Adjustment Failed', friendlyErrorMessage(err, 'Could not adjust points'));
        } finally {
            setAdjustBusy(false);
        }
    };

    const handleSubmitGiftVoucher = async () => {
        if (!detail?.customer?._id) return;
        const val = Number(gvValue);
        const days = Math.max(1, Math.min(365, Math.floor(Number(gvDays) || 14)));
        if (!gvName.trim() || !Number.isFinite(val) || val <= 0) {
            Alert.alert('Invalid Voucher', 'Enter voucher name and positive value.');
            return;
        }
        if (!gvReason.trim()) {
            Alert.alert('Reason Required', 'Provide a mandatory audit reason.');
            return;
        }
        setGvBusy(true);
        try {
            const res = await issueCustomerManualVoucher(detail.customer._id, {
                name: gvName.trim(),
                kind: gvKind,
                value: val,
                validityDays: days,
                reason: gvReason.trim(),
                idempotencyKey: generateBillIdempotencyKey('giftv'),
            });
            setShowGiftVoucher(false);
            setGvValue('');
            setGvReason('');
            Alert.alert('Voucher Issued', `Voucher code ${res.voucher?.code || ''} assigned.`);
            await openCustomer(detail.customer._id);
        } catch (err: any) {
            Alert.alert('Issue Failed', friendlyErrorMessage(err, 'Could not issue voucher'));
        } finally {
            setGvBusy(false);
        }
    };

    const tierColor = (tier?: string) => {
        const t = (tier || '').toUpperCase();
        if (t === 'PLATINUM') return '#7C3AED';
        if (t === 'GOLD') return Colors.turmeric;
        if (t === 'SILVER') return Colors.gray600;
        return Colors.saffron;
    };

    return (
        <View style={styles.container}>
            <View style={styles.topPanel}>
                <TextInput
                    style={styles.searchInput}
                    placeholder="Search customer name or phone..."
                    placeholderTextColor={Colors.textMuted}
                    value={search}
                    onChangeText={setSearch}
                />
                <ScrollView
                    horizontal
                    showsHorizontalScrollIndicator={false}
                    contentContainerStyle={styles.pillsRow}
                >
                    {SEGMENTS.map((seg) => (
                        <TouchableOpacity
                            key={seg}
                            style={[styles.pill, segment === seg && styles.pillActive]}
                            onPress={() => setSegment(seg)}
                        >
                            <Text
                                style={[
                                    styles.pillText,
                                    segment === seg && styles.pillTextActive,
                                ]}
                            >
                                {seg === 'ALL' ? `All (${total})` : seg}
                            </Text>
                        </TouchableOpacity>
                    ))}
                </ScrollView>
            </View>

            <FlatList
                data={customers}
                keyExtractor={(item) => item._id}
                removeClippedSubviews
                initialNumToRender={12}
                maxToRenderPerBatch={10}
                windowSize={7}
                contentContainerStyle={styles.list}
                refreshControl={
                    <RefreshControl
                        refreshing={refreshing || loading}
                        onRefresh={onRefresh}
                        tintColor={Colors.saffron}
                    />
                }
                ListEmptyComponent={
                    !loading ? (
                        <View style={styles.emptyBox}>
                            <Text style={styles.emptyEmoji}>👥</Text>
                            <Text style={styles.emptyTitle}>No customers found</Text>
                        </View>
                    ) : null
                }
                renderItem={({ item }) => {
                    const color = tierColor(item.tier);
                    const phoneDisplay = canSeePhone ? item.phone : maskPhoneSafe(item.phone || '');
                    const name = item.name || phoneDisplay || 'Guest';
                    return (
                        <TouchableOpacity
                            style={styles.card}
                            activeOpacity={0.78}
                            onPress={() => openCustomer(item._id)}
                        >
                            <View style={[styles.avatar, { backgroundColor: color + '18' }]}>
                                <Text style={[styles.avatarText, { color }]}>
                                    {name.charAt(0).toUpperCase()}
                                </Text>
                            </View>
                            <View style={{ flex: 1 }}>
                                <Text style={styles.name}>{item.name || 'Guest'}</Text>
                                <Text style={styles.meta}>
                                    📞 {phoneDisplay} · {item.totalVisits || 0} visits
                                </Text>
                            </View>
                            <View style={{ alignItems: 'flex-end' }}>
                                <Text style={styles.spend}>
                                    {inrFormat(Number(item.totalSpend) || 0)}
                                </Text>
                                <View style={[styles.tierBadge, { backgroundColor: color + '18' }]}>
                                    <Text style={[styles.tierText, { color }]}>
                                        {item.loyaltyPoints || 0} pts · {item.segment || 'NEW'}
                                    </Text>
                                </View>
                            </View>
                        </TouchableOpacity>
                    );
                }}
            />

            <Modal
                visible={detailModal}
                transparent
                animationType="slide"
                onRequestClose={() => setDetailModal(false)}
            >
                <View style={styles.modalOverlay}>
                    <TouchableOpacity
                        style={styles.modalBackdrop}
                        activeOpacity={1}
                        onPress={() => setDetailModal(false)}
                    />
                    <View style={styles.sheet}>
                        <View style={styles.handle} />
                        {detailLoading || !detail ? (
                            <ActivityIndicator
                                size="large"
                                color={Colors.saffron}
                                style={{ marginVertical: 40 }}
                            />
                        ) : (
                            <ScrollView>
                                <Text style={styles.sheetTitle}>
                                    {detail.customer.name || (canSeePhone ? detail.customer.phone : maskPhoneSafe(detail.customer.phone || ''))}
                                </Text>
                                <Text style={styles.detailMeta}>
                                    {canSeePhone ? detail.customer.phone : maskPhoneSafe(detail.customer.phone || '')} ·{' '}
                                    {detail.customer.tier || 'BRONZE'} ·{' '}
                                    {detail.customer.loyaltyPoints || 0} pts
                                    {loyaltyDetails && loyaltyDetails.heldPoints > 0
                                        ? ` (${loyaltyDetails.heldPoints} held)`
                                        : ''}
                                </Text>

                                <View style={styles.kpiRow}>
                                    <View style={styles.kpiBox}>
                                        <Text style={styles.kpiVal}>
                                            {inrFormat(Number(detail.customer.totalSpend) || 0)}
                                        </Text>
                                        <Text style={styles.kpiLabel}>Total Spend</Text>
                                    </View>
                                    <View style={styles.kpiBox}>
                                        <Text style={styles.kpiVal}>
                                            {detail.customer.totalVisits || 0}
                                        </Text>
                                        <Text style={styles.kpiLabel}>Visits</Text>
                                    </View>
                                </View>

                                {!capabilities.legacyMode && canManageLoyalty && (
                                    <View style={{ flexDirection: 'row', gap: Spacing.xs, marginTop: Spacing.sm }}>
                                        <TouchableOpacity
                                            style={styles.actionChip}
                                            onPress={() => setShowAdjust((v) => !v)}
                                        >
                                            <Text style={styles.actionChipTxt}>± Adjust Points</Text>
                                        </TouchableOpacity>
                                        <TouchableOpacity
                                            style={styles.actionChip}
                                            onPress={() => setShowGiftVoucher((v) => !v)}
                                        >
                                            <Text style={styles.actionChipTxt}>🎁 Gift Voucher</Text>
                                        </TouchableOpacity>
                                    </View>
                                )}

                                {showAdjust && (
                                    <View style={styles.staffFormCard}>
                                        <Text style={styles.staffFormTitle}>Adjust Loyalty Points</Text>
                                        <TextInput
                                            style={styles.formInput}
                                            value={adjustDelta}
                                            onChangeText={setAdjustDelta}
                                            placeholder="Delta points (e.g. 200 or -100)"
                                            placeholderTextColor={Colors.textMuted}
                                            keyboardType="numbers-and-punctuation"
                                        />
                                        <TextInput
                                            style={[styles.formInput, { marginTop: 6 }]}
                                            value={adjustReason}
                                            onChangeText={setAdjustReason}
                                            placeholder="Mandatory reason *"
                                            placeholderTextColor={Colors.textMuted}
                                        />
                                        <TouchableOpacity
                                            style={[styles.formSubmitBtn, adjustBusy && { opacity: 0.5 }]}
                                            onPress={handleSubmitAdjust}
                                            disabled={adjustBusy}
                                        >
                                            <Text style={styles.formSubmitTxt}>
                                                {adjustBusy ? 'Saving...' : 'Submit Adjustment'}
                                            </Text>
                                        </TouchableOpacity>
                                    </View>
                                )}

                                {showGiftVoucher && (
                                    <View style={styles.staffFormCard}>
                                        <Text style={styles.staffFormTitle}>Gift a Voucher</Text>
                                        <TextInput
                                            style={styles.formInput}
                                            value={gvName}
                                            onChangeText={setGvName}
                                            placeholder="Voucher title *"
                                            placeholderTextColor={Colors.textMuted}
                                        />
                                        <View style={{ flexDirection: 'row', gap: 6, marginTop: 6 }}>
                                            {(['FLAT', 'PERCENT'] as const).map((k) => (
                                                <TouchableOpacity
                                                    key={k}
                                                    style={[styles.pill, gvKind === k && styles.pillActive]}
                                                    onPress={() => setGvKind(k)}
                                                >
                                                    <Text style={[styles.pillText, gvKind === k && styles.pillTextActive]}>
                                                        {k}
                                                    </Text>
                                                </TouchableOpacity>
                                            ))}
                                            <TextInput
                                                style={[styles.formInput, { flex: 1 }]}
                                                value={gvValue}
                                                onChangeText={setGvValue}
                                                placeholder={gvKind === 'FLAT' ? `${getMobileCurrencySymbol().trim()} Value *` : '% Value *'}
                                                placeholderTextColor={Colors.textMuted}
                                                keyboardType="decimal-pad"
                                            />
                                            <TextInput
                                                style={[styles.formInput, { width: 64 }]}
                                                value={gvDays}
                                                onChangeText={setGvDays}
                                                placeholder="Days"
                                                keyboardType="number-pad"
                                            />
                                        </View>
                                        <TextInput
                                            style={[styles.formInput, { marginTop: 6 }]}
                                            value={gvReason}
                                            onChangeText={setGvReason}
                                            placeholder="Mandatory reason *"
                                            placeholderTextColor={Colors.textMuted}
                                        />
                                        <TouchableOpacity
                                            style={[styles.formSubmitBtn, gvBusy && { opacity: 0.5 }]}
                                            onPress={handleSubmitGiftVoucher}
                                            disabled={gvBusy}
                                        >
                                            <Text style={styles.formSubmitTxt}>
                                                {gvBusy ? 'Issuing...' : 'Issue Voucher'}
                                            </Text>
                                        </TouchableOpacity>
                                    </View>
                                )}

                                {!capabilities.legacyMode && canViewInsights && detail.insights && (
                                    <View style={styles.subCard}>
                                        <Text style={styles.sectionLabel}>Customer Insights</Text>
                                        <Text style={styles.subInfo}>
                                            RFM: {detail.insights.rfm?.segment || '—'} · Churn:{' '}
                                            {detail.insights.churn?.level || 'LOW'} · 12m CLV Est:{' '}
                                            {formatRupees(detail.insights.clv12mINR)}
                                        </Text>
                                        {detail.insights.churn?.expectedNextVisitAt && (
                                            <Text style={styles.subMuted}>
                                                Expected next visit:{' '}
                                                {new Date(detail.insights.churn.expectedNextVisitAt).toLocaleDateString('en-IN')}
                                            </Text>
                                        )}
                                        {(detail.suggestions || []).length > 0 && (
                                            <Text style={styles.subMuted}>
                                                Next Offer: {detail.suggestions?.[0]?.title} — {detail.suggestions?.[0]?.reason}
                                            </Text>
                                        )}
                                    </View>
                                )}

                                {!capabilities.legacyMode &&
                                    capabilities.flags.walletEnabled &&
                                    canViewWallet &&
                                    detail.wallet && (
                                        <View style={styles.subCard}>
                                            <Text style={styles.sectionLabel}>Wallet Summary</Text>
                                            <Text style={styles.subInfo}>
                                                Status: {detail.wallet.status} · Available:{' '}
                                                {formatRupees(detail.wallet.availableINR)}
                                            </Text>
                                            <Text style={styles.subMuted}>
                                                Paid {formatRupees(detail.wallet.paidINR)} · Gift{' '}
                                                {formatRupees(detail.wallet.giftINR)} · Bonus{' '}
                                                {formatRupees(detail.wallet.bonusINR)}
                                            </Text>
                                        </View>
                                    )}

                                {!capabilities.legacyMode &&
                                    capabilities.flags.consentCaptureEnabled &&
                                    canUpdateConsent && (
                                        <View style={styles.subCard}>
                                            <Text style={styles.sectionLabel}>Messaging Consent</Text>
                                            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginBottom: 6 }}>
                                                <TouchableOpacity
                                                    style={[
                                                        styles.pill,
                                                        consentState.whatsappMarketing && styles.pillActive,
                                                    ]}
                                                    onPress={() =>
                                                        setConsentState((s) => ({
                                                            ...s,
                                                            whatsappMarketing: !s.whatsappMarketing,
                                                        }))
                                                    }
                                                >
                                                    <Text
                                                        style={[
                                                            styles.pillText,
                                                            consentState.whatsappMarketing && styles.pillTextActive,
                                                        ]}
                                                    >
                                                        {consentState.whatsappMarketing ? '✓ ' : ''}Promo WhatsApp
                                                    </Text>
                                                </TouchableOpacity>
                                                <TouchableOpacity
                                                    style={[
                                                        styles.pill,
                                                        consentState.whatsappLoyaltyUpdates && styles.pillActive,
                                                    ]}
                                                    onPress={() =>
                                                        setConsentState((s) => ({
                                                            ...s,
                                                            whatsappLoyaltyUpdates: !s.whatsappLoyaltyUpdates,
                                                        }))
                                                    }
                                                >
                                                    <Text
                                                        style={[
                                                            styles.pillText,
                                                            consentState.whatsappLoyaltyUpdates && styles.pillTextActive,
                                                        ]}
                                                    >
                                                        {consentState.whatsappLoyaltyUpdates ? '✓ ' : ''}Loyalty Updates
                                                    </Text>
                                                </TouchableOpacity>
                                            </View>
                                            <TouchableOpacity
                                                style={[styles.formSubmitBtn, savingConsent && { opacity: 0.5 }]}
                                                onPress={handleSaveConsent}
                                                disabled={savingConsent}
                                            >
                                                <Text style={styles.formSubmitTxt}>
                                                    {savingConsent ? 'Updating...' : 'Update Consent'}
                                                </Text>
                                            </TouchableOpacity>
                                        </View>
                                    )}

                                {loyaltyDetails && loyaltyDetails.lots.length > 0 && (
                                    <View style={styles.subCard}>
                                        <Text style={styles.sectionLabel}>
                                            Points Lots & Expiry ({loyaltyDetails.lots.length})
                                        </Text>
                                        {loyaltyDetails.lots.slice(0, 5).map((lot: any, idx: number) => (
                                            <Text key={lot._id || idx} style={styles.subInfo}>
                                                {lot.remainingPoints ?? lot.points} pts · expires{' '}
                                                {lot.expiresAt
                                                    ? new Date(lot.expiresAt).toLocaleDateString('en-IN')
                                                    : '—'}
                                            </Text>
                                        ))}
                                    </View>
                                )}

                                {loyaltyDetails && loyaltyDetails.vouchers.length > 0 && (
                                    <View style={styles.subCard}>
                                        <Text style={styles.sectionLabel}>
                                            Active Vouchers ({loyaltyDetails.vouchers.length})
                                        </Text>
                                        {loyaltyDetails.vouchers.slice(0, 5).map((v: any) => (
                                            <Text key={v._id || v.code} style={styles.subInfo}>
                                                {v.code} — {v.templateSnapshot?.name || 'Voucher'} ({v.status})
                                            </Text>
                                        ))}
                                    </View>
                                )}

                                {loyaltyDetails && loyaltyDetails.stampCards.length > 0 && (
                                    <View style={styles.subCard}>
                                        <Text style={styles.sectionLabel}>Stamp Cards</Text>
                                        {loyaltyDetails.stampCards.map((sc: any) => (
                                            <Text key={sc._id || sc.programId} style={styles.subInfo}>
                                                {sc.programName || 'Card'}: {sc.currentStamps} / {sc.stampsRequired}
                                            </Text>
                                        ))}
                                    </View>
                                )}

                                <Text style={styles.sectionLabel}>Recent Orders</Text>
                                {(detail.orders || []).length === 0 ? (
                                    <Text style={styles.emptySmall}>No completed orders yet.</Text>
                                ) : (
                                    detail.orders.slice(0, 8).map((o) => (
                                        <View key={o._id} style={styles.orderRow}>
                                            <View style={{ flex: 1 }}>
                                                <Text style={styles.orderDate}>
                                                    {new Date(o.createdAt).toLocaleDateString(
                                                        'en-IN',
                                                        { day: 'numeric', month: 'short' },
                                                    )}{' '}
                                                    ·{' '}
                                                    {o.tableNumber === 'TAKEAWAY'
                                                        ? 'Takeaway'
                                                        : `Table ${o.tableNumber || '—'}`}
                                                </Text>
                                                <Text style={styles.orderItems} numberOfLines={1}>
                                                    {(o.items || [])
                                                        .map((i) => `${i.quantity}× ${i.name}`)
                                                        .join(', ')}
                                                </Text>
                                            </View>
                                            <Text style={styles.orderAmt}>
                                                {inrFormat(Number(o.totalAmountINR) || 0)}
                                            </Text>
                                        </View>
                                    ))
                                )}

                                {loyaltyDetails && (
                                    <View style={{ marginTop: Spacing.sm }}>
                                        <Text style={styles.sectionLabel}>
                                            Points History ({loyaltyDetails.transactions.length})
                                        </Text>
                                        <FlatList
                                            data={loyaltyDetails.transactions}
                                            scrollEnabled={false}
                                            keyExtractor={(tx, idx) => tx._id || `${idx}`}
                                            renderItem={({ item: tx }) => (
                                                <View style={styles.orderRow}>
                                                    <View style={{ flex: 1 }}>
                                                        <Text style={styles.orderDate}>{tx.type}</Text>
                                                        <Text style={styles.orderItems} numberOfLines={1}>
                                                            {tx.description || new Date(tx.createdAt).toLocaleDateString('en-IN')}
                                                        </Text>
                                                    </View>
                                                    <Text
                                                        style={[
                                                            styles.orderAmt,
                                                            { color: tx.points >= 0 ? Colors.vegGreen : Colors.error },
                                                        ]}
                                                    >
                                                        {tx.points >= 0 ? `+${tx.points}` : tx.points} pts
                                                    </Text>
                                                </View>
                                            )}
                                            ListFooterComponent={
                                                loyaltyDetails.nextCursor ? (
                                                    <TouchableOpacity
                                                        style={styles.loadMoreBtn}
                                                        onPress={handleLoadMoreTx}
                                                        disabled={loadingMoreTx}
                                                    >
                                                        <Text style={styles.loadMoreTxt}>
                                                            {loadingMoreTx ? 'Loading...' : 'Load More History'}
                                                        </Text>
                                                    </TouchableOpacity>
                                                ) : null
                                            }
                                        />
                                    </View>
                                )}
                            </ScrollView>
                        )}
                    </View>
                </View>
            </Modal>
        </View>
    );
}

const styles = StyleSheet.create({
    container: { flex: 1, backgroundColor: Colors.cream },
    topPanel: {
        backgroundColor: Colors.white,
        padding: Spacing.lg,
        paddingBottom: Spacing.sm,
        borderBottomWidth: StyleSheet.hairlineWidth,
        borderBottomColor: Colors.borderLight,
        gap: Spacing.sm,
    },
    searchInput: {
        backgroundColor: Colors.gray100,
        borderRadius: Radius.lg,
        paddingHorizontal: Spacing.md,
        paddingVertical: 10,
        fontSize: FontSize.sm,
        color: Colors.textPrimary,
    },
    pillsRow: { gap: Spacing.xs, paddingBottom: 4 },
    pill: {
        paddingHorizontal: 12,
        paddingVertical: 7,
        borderRadius: Radius.full,
        backgroundColor: Colors.gray100,
    },
    pillActive: { backgroundColor: Colors.maroon },
    pillText: { fontSize: FontSize.xs, fontWeight: '600', color: Colors.textSecondary },
    pillTextActive: { color: Colors.white },
    list: { padding: Spacing.lg, gap: Spacing.sm },
    card: {
        flexDirection: 'row',
        alignItems: 'center',
        backgroundColor: Colors.white,
        borderRadius: Radius.xl,
        padding: Spacing.lg,
        borderWidth: 1,
        borderColor: Colors.borderLight,
        gap: Spacing.md,
        ...Shadows.sm,
    },
    avatar: {
        width: 44,
        height: 44,
        borderRadius: 22,
        alignItems: 'center',
        justifyContent: 'center',
    },
    avatarText: { fontSize: FontSize.lg, fontWeight: '800' },
    name: { fontSize: FontSize.base, fontWeight: '700', color: Colors.textPrimary },
    meta: { fontSize: FontSize.xs, color: Colors.textSecondary, marginTop: 2 },
    spend: {
        fontSize: FontSize.base,
        fontWeight: '800',
        color: Colors.textPrimary,
        fontVariant: ['tabular-nums'],
    },
    tierBadge: { marginTop: 4, paddingHorizontal: 8, paddingVertical: 3, borderRadius: Radius.full },
    tierText: { fontSize: 10, fontWeight: '700' },
    emptyBox: { alignItems: 'center', paddingVertical: 80 },
    emptyEmoji: { fontSize: 42, marginBottom: Spacing.sm },
    emptyTitle: { fontSize: FontSize.base, fontWeight: '700', color: Colors.textSecondary },
    modalOverlay: { flex: 1, justifyContent: 'flex-end' },
    modalBackdrop: { ...StyleSheet.absoluteFillObject, backgroundColor: Colors.overlay },
    sheet: {
        backgroundColor: Colors.white,
        borderTopLeftRadius: Radius.xxl,
        borderTopRightRadius: Radius.xxl,
        padding: Spacing.xl,
        paddingTop: Spacing.sm,
        maxHeight: '80%',
        ...Shadows.float,
    },
    handle: {
        width: 38,
        height: 4,
        borderRadius: 2,
        backgroundColor: Colors.gray300,
        alignSelf: 'center',
        marginBottom: Spacing.md,
    },
    sheetTitle: { fontSize: FontSize.xl, fontWeight: '800', color: Colors.textPrimary },
    detailMeta: { fontSize: FontSize.xs, color: Colors.textSecondary, marginTop: 4 },
    kpiRow: { flexDirection: 'row', gap: Spacing.sm, marginTop: Spacing.lg },
    kpiBox: {
        flex: 1,
        backgroundColor: Colors.gray50,
        borderRadius: Radius.lg,
        padding: Spacing.md,
        borderWidth: 1,
        borderColor: Colors.borderLight,
    },
    kpiVal: {
        fontSize: FontSize.lg,
        fontWeight: '800',
        color: Colors.textPrimary,
        fontVariant: ['tabular-nums'],
    },
    kpiLabel: { fontSize: FontSize.xs, color: Colors.textMuted, marginTop: 2 },
    sectionLabel: {
        fontSize: FontSize.xs,
        fontWeight: '700',
        color: Colors.textMuted,
        textTransform: 'uppercase',
        marginTop: Spacing.lg,
        marginBottom: Spacing.xs,
    },
    emptySmall: { fontSize: FontSize.xs, color: Colors.textMuted, paddingVertical: Spacing.md },
    orderRow: {
        flexDirection: 'row',
        alignItems: 'center',
        paddingVertical: Spacing.sm,
        borderBottomWidth: StyleSheet.hairlineWidth,
        borderBottomColor: Colors.borderLight,
        gap: Spacing.sm,
    },
    orderDate: { fontSize: FontSize.xs, fontWeight: '700', color: Colors.textPrimary },
    orderItems: { fontSize: FontSize.xs, color: Colors.textSecondary, marginTop: 2 },
    orderAmt: {
        fontSize: FontSize.sm,
        fontWeight: '800',
        color: Colors.textPrimary,
        fontVariant: ['tabular-nums'],
    },
    actionChip: {
        flex: 1,
        backgroundColor: Colors.saffronSoft,
        borderRadius: Radius.md,
        paddingVertical: 8,
        alignItems: 'center',
        borderWidth: 1,
        borderColor: Colors.saffronLight,
    },
    actionChipTxt: { fontSize: FontSize.xs, fontWeight: '700', color: Colors.saffronDark },
    staffFormCard: {
        marginTop: Spacing.sm,
        backgroundColor: Colors.gray50,
        borderRadius: Radius.lg,
        padding: Spacing.md,
        borderWidth: 1,
        borderColor: Colors.borderMedium,
    },
    staffFormTitle: { fontSize: FontSize.xs, fontWeight: '800', color: Colors.textPrimary, marginBottom: 6 },
    formInput: {
        height: 38,
        borderWidth: 1,
        borderColor: Colors.gray300,
        borderRadius: Radius.sm,
        paddingHorizontal: Spacing.sm,
        backgroundColor: Colors.white,
        color: Colors.textPrimary,
        fontSize: FontSize.xs,
    },
    formSubmitBtn: {
        marginTop: 8,
        backgroundColor: Colors.maroon,
        borderRadius: Radius.sm,
        paddingVertical: 8,
        alignItems: 'center',
    },
    formSubmitTxt: { color: Colors.white, fontSize: FontSize.xs, fontWeight: '700' },
    subCard: {
        marginTop: Spacing.xs,
        paddingTop: Spacing.xs,
        borderTopWidth: 1,
        borderTopColor: Colors.borderLight,
    },
    subInfo: { fontSize: FontSize.xs, fontWeight: '600', color: Colors.textPrimary, marginTop: 2 },
    subMuted: { fontSize: 11, color: Colors.textSecondary, marginTop: 2 },
    loadMoreBtn: {
        marginTop: Spacing.sm,
        paddingVertical: 8,
        borderRadius: Radius.md,
        backgroundColor: Colors.gray100,
        alignItems: 'center',
    },
    loadMoreTxt: { fontSize: FontSize.xs, fontWeight: '700', color: Colors.saffronDark },
});
