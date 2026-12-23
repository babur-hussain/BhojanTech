import React, { useCallback, useEffect, useState } from 'react';
import {
    ActivityIndicator,
    Alert,
    FlatList,
    KeyboardAvoidingView,
    Modal,
    Platform,
    RefreshControl,
    StyleSheet,
    Text,
    TextInput,
    TouchableOpacity,
    View,
} from 'react-native';
import ReactNativeHapticFeedback from 'react-native-haptic-feedback';
import { Endpoints } from '../../constants/api';
import { Colors, FontSize, Radius, Shadows, Spacing } from '../../constants/theme';
import { api } from '../../services/api';
import { useBranchStore } from '../../store/branchStore';
import { getMobileCurrencySymbol, inrFormat } from '../../utils/formatters';

interface OutstandingRow {
    customerId: string;
    customerName: string;
    customerPhone: string;
    tier?: string;
    segment?: string;
    outstanding: number;
    totalDebits: number;
    totalCredits: number;
    lastTransaction?: string;
    transactionCount: number;
}

interface OutstandingResponse {
    report: OutstandingRow[];
    totalOutstanding: number;
    totalCustomers: number;
}

export default function OutstandingScreen() {
    const selectedBranchId = useBranchStore((s) => s.selectedBranchId);
    const [report, setReport] = useState<OutstandingRow[]>([]);
    const [totalOutstanding, setTotalOutstanding] = useState(0);
    const [loading, setLoading] = useState(true);
    const [refreshing, setRefreshing] = useState(false);

    const [payTarget, setPayTarget] = useState<OutstandingRow | null>(null);
    const [payAmount, setPayAmount] = useState('');
    const [payMode, setPayMode] = useState<'CASH' | 'UPI' | 'CARD'>('UPI');
    const [notes, setNotes] = useState('');
    const [saving, setSaving] = useState(false);

    const fetchOutstanding = useCallback(async () => {
        try {
            const res = await api<OutstandingResponse>(Endpoints.CUSTOMER_LEDGER_OUTSTANDING);
            setReport(Array.isArray(res?.report) ? res.report : []);
            setTotalOutstanding(Number(res?.totalOutstanding) || 0);
        } catch {
            // Keep existing list
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => {
        fetchOutstanding();
    }, [selectedBranchId, fetchOutstanding]);

    const onRefresh = async () => {
        setRefreshing(true);
        await fetchOutstanding();
        setRefreshing(false);
    };

    const handleRecordPayment = async () => {
        if (!payTarget) return;
        const amt = Number(payAmount);
        if (!Number.isFinite(amt) || amt <= 0) {
            Alert.alert('Invalid Amount', 'Enter a positive payment amount.');
            return;
        }
        setSaving(true);
        try {
            await api(Endpoints.CUSTOMER_LEDGER_PAYMENT, {
                method: 'POST',
                body: {
                    customerId: payTarget.customerId,
                    amountINR: amt,
                    paymentMode: payMode,
                    notes: notes.trim() || 'Due settled via mobile',
                },
            });
            ReactNativeHapticFeedback.trigger('notificationSuccess');
            setPayTarget(null);
            setPayAmount('');
            setNotes('');
            fetchOutstanding();
        } catch (err: any) {
            Alert.alert('Failed', err?.message || 'Could not record payment');
        } finally {
            setSaving(false);
        }
    };

    return (
        <View style={styles.container}>
            {/* Summary Banner */}
            <View style={styles.summaryBanner}>
                <View>
                    <Text style={styles.summaryLabel}>Total Receivables</Text>
                    <Text style={styles.summaryTotal}>{inrFormat(totalOutstanding)}</Text>
                </View>
                <View style={styles.countBadge}>
                    <Text style={styles.countText}>{report.length} accounts</Text>
                </View>
            </View>

            <FlatList
                data={report}
                keyExtractor={(item) => item.customerId}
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
                            <Text style={styles.emptyEmoji}>✅</Text>
                            <Text style={styles.emptyTitle}>No outstanding dues</Text>
                            <Text style={styles.emptySub}>All customer credit ledgers are settled.</Text>
                        </View>
                    ) : null
                }
                renderItem={({ item }) => (
                    <View style={styles.card}>
                        <View style={styles.cardTop}>
                            <View style={{ flex: 1 }}>
                                <Text style={styles.name}>{item.customerName}</Text>
                                <Text style={styles.meta}>
                                    📞 {item.customerPhone || '—'} · {item.transactionCount} txns
                                </Text>
                            </View>
                            <View style={{ alignItems: 'flex-end' }}>
                                <Text style={styles.dueAmt}>{inrFormat(item.outstanding)}</Text>
                                <Text style={styles.dueLabel}>Outstanding</Text>
                            </View>
                        </View>

                        <View style={styles.footerRow}>
                            <Text style={styles.statsText}>
                                Billed {inrFormat(item.totalDebits)} · Paid{' '}
                                {inrFormat(item.totalCredits)}
                            </Text>
                            <TouchableOpacity
                                style={styles.settleBtn}
                                onPress={() => {
                                    setPayTarget(item);
                                    setPayAmount(String(item.outstanding));
                                    setNotes('');
                                }}
                            >
                                <Text style={styles.settleBtnText}>Record Payment</Text>
                            </TouchableOpacity>
                        </View>
                    </View>
                )}
            />

            <Modal
                visible={!!payTarget}
                transparent
                animationType="slide"
                onRequestClose={() => setPayTarget(null)}
            >
                <KeyboardAvoidingView
                    style={styles.modalOverlay}
                    behavior={Platform.OS === 'ios' ? 'padding' : undefined}
                >
                    <TouchableOpacity
                        style={styles.modalBackdrop}
                        activeOpacity={1}
                        onPress={() => setPayTarget(null)}
                    />
                    <View style={styles.sheet}>
                        <View style={styles.handle} />
                        <Text style={styles.sheetTitle}>
                            Settle Due · {payTarget?.customerName}
                        </Text>
                        <Text style={styles.sheetSub}>
                            Current balance: {inrFormat(payTarget?.outstanding || 0)}
                        </Text>

                        <TextInput
                            style={styles.input}
                            placeholder={`Amount Received (${getMobileCurrencySymbol().trim()}) *`}
                            placeholderTextColor={Colors.textMuted}
                            keyboardType="decimal-pad"
                            value={payAmount}
                            onChangeText={setPayAmount}
                        />

                        <View style={styles.modeRow}>
                            {(['UPI', 'CASH', 'CARD'] as const).map((m) => (
                                <TouchableOpacity
                                    key={m}
                                    style={[
                                        styles.modeChip,
                                        payMode === m && styles.modeChipActive,
                                    ]}
                                    onPress={() => setPayMode(m)}
                                >
                                    <Text
                                        style={[
                                            styles.modeText,
                                            payMode === m && styles.modeTextActive,
                                        ]}
                                    >
                                        {m}
                                    </Text>
                                </TouchableOpacity>
                            ))}
                        </View>

                        <TextInput
                            style={styles.input}
                            placeholder="Notes (optional)"
                            placeholderTextColor={Colors.textMuted}
                            value={notes}
                            onChangeText={setNotes}
                        />

                        <TouchableOpacity
                            style={styles.saveBtn}
                            onPress={handleRecordPayment}
                            disabled={saving}
                        >
                            {saving ? (
                                <ActivityIndicator color={Colors.white} />
                            ) : (
                                <Text style={styles.saveBtnText}>Confirm Payment</Text>
                            )}
                        </TouchableOpacity>
                    </View>
                </KeyboardAvoidingView>
            </Modal>
        </View>
    );
}

const styles = StyleSheet.create({
    container: { flex: 1, backgroundColor: Colors.cream },
    summaryBanner: {
        backgroundColor: Colors.maroon,
        margin: Spacing.lg,
        marginBottom: Spacing.sm,
        borderRadius: Radius.xl,
        padding: Spacing.xl,
        flexDirection: 'row',
        justifyContent: 'space-between',
        alignItems: 'center',
        ...Shadows.card,
    },
    summaryLabel: { color: 'rgba(255,255,255,0.75)', fontSize: FontSize.xs, fontWeight: '700' },
    summaryTotal: {
        color: Colors.white,
        fontSize: FontSize.xxl,
        fontWeight: '800',
        marginTop: 2,
        fontVariant: ['tabular-nums'],
    },
    countBadge: {
        backgroundColor: 'rgba(255,255,255,0.16)',
        paddingHorizontal: 12,
        paddingVertical: 6,
        borderRadius: Radius.full,
    },
    countText: { color: Colors.white, fontSize: FontSize.xs, fontWeight: '700' },
    list: { paddingHorizontal: Spacing.lg, paddingBottom: Spacing.xxl, gap: Spacing.sm },
    card: {
        backgroundColor: Colors.white,
        borderRadius: Radius.xl,
        padding: Spacing.lg,
        borderWidth: 1,
        borderColor: Colors.borderLight,
        ...Shadows.sm,
    },
    cardTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start' },
    name: { fontSize: FontSize.base, fontWeight: '800', color: Colors.textPrimary },
    meta: { fontSize: FontSize.xs, color: Colors.textSecondary, marginTop: 3 },
    dueAmt: {
        fontSize: FontSize.lg,
        fontWeight: '800',
        color: Colors.error,
        fontVariant: ['tabular-nums'],
    },
    dueLabel: { fontSize: 10, color: Colors.textMuted, fontWeight: '600' },
    footerRow: {
        flexDirection: 'row',
        justifyContent: 'space-between',
        alignItems: 'center',
        marginTop: Spacing.md,
        paddingTop: Spacing.sm,
        borderTopWidth: StyleSheet.hairlineWidth,
        borderTopColor: Colors.borderLight,
    },
    statsText: { fontSize: FontSize.xs, color: Colors.textSecondary },
    settleBtn: {
        backgroundColor: Colors.saffron,
        paddingHorizontal: 12,
        paddingVertical: 7,
        borderRadius: Radius.lg,
    },
    settleBtnText: { color: Colors.white, fontSize: FontSize.xs, fontWeight: '700' },
    emptyBox: { alignItems: 'center', paddingVertical: 70 },
    emptyEmoji: { fontSize: 42, marginBottom: Spacing.sm },
    emptyTitle: { fontSize: FontSize.base, fontWeight: '700', color: Colors.textPrimary },
    emptySub: { fontSize: FontSize.xs, color: Colors.textSecondary, marginTop: 4 },
    modalOverlay: { flex: 1, justifyContent: 'flex-end' },
    modalBackdrop: { ...StyleSheet.absoluteFillObject, backgroundColor: Colors.overlay },
    sheet: {
        backgroundColor: Colors.white,
        borderTopLeftRadius: Radius.xxl,
        borderTopRightRadius: Radius.xxl,
        padding: Spacing.xl,
        paddingTop: Spacing.sm,
        paddingBottom: Spacing.xxxl,
        gap: Spacing.sm,
        ...Shadows.float,
    },
    handle: {
        width: 38,
        height: 4,
        borderRadius: 2,
        backgroundColor: Colors.gray300,
        alignSelf: 'center',
        marginBottom: Spacing.sm,
    },
    sheetTitle: { fontSize: FontSize.lg, fontWeight: '800', color: Colors.textPrimary },
    sheetSub: { fontSize: FontSize.xs, color: Colors.textSecondary, marginBottom: 4 },
    input: {
        backgroundColor: Colors.gray100,
        borderRadius: Radius.lg,
        paddingHorizontal: Spacing.md,
        paddingVertical: 12,
        fontSize: FontSize.sm,
        color: Colors.textPrimary,
    },
    modeRow: { flexDirection: 'row', gap: Spacing.sm },
    modeChip: {
        flex: 1,
        paddingVertical: Spacing.sm,
        borderRadius: Radius.lg,
        backgroundColor: Colors.gray100,
        alignItems: 'center',
    },
    modeChipActive: { backgroundColor: Colors.maroon },
    modeText: { fontSize: FontSize.xs, fontWeight: '700', color: Colors.textSecondary },
    modeTextActive: { color: Colors.white },
    saveBtn: {
        backgroundColor: Colors.saffron,
        borderRadius: Radius.lg,
        paddingVertical: Spacing.lg,
        alignItems: 'center',
        marginTop: Spacing.sm,
    },
    saveBtnText: { color: Colors.white, fontWeight: '800', fontSize: FontSize.base },
});
