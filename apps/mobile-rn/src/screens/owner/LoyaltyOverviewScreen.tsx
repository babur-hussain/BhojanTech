import React, { useCallback, useEffect, useState } from 'react';
import {
    ActivityIndicator,
    Alert,
    Modal,
    RefreshControl,
    ScrollView,
    StyleSheet,
    Text,
    TextInput,
    TouchableOpacity,
    View,
} from 'react-native';
import { Colors, FontSize, Radius, Shadows, Spacing } from '../../constants/theme';
import {
    AlertItem,
    fetchInsightsAlerts,
    fetchInsightsOverview,
    fetchLoyaltyIncidents,
    formatProgramTitle,
    friendlyErrorMessage,
    InsightsOverviewResponse,
    updateInsightsAlert,
    useCapabilitiesStore,
} from '../../loyalty';
import { formatRupees } from '../../loyalty/money';

type RangeKey = '7d' | '30d' | '90d';

export default function LoyaltyOverviewScreen() {
    const [range, setRange] = useState<RangeKey>('30d');
    const [overview, setOverview] = useState<InsightsOverviewResponse | null>(null);
    const [openIncidentsCount, setOpenIncidentsCount] = useState<number>(0);
    const [alerts, setAlerts] = useState<AlertItem[]>([]);
    const [alertFilter, setAlertFilter] = useState<'OPEN' | 'ALL'>('OPEN');
    const [loading, setLoading] = useState(true);
    const [refreshing, setRefreshing] = useState(false);

    const [selectedAlert, setSelectedAlert] = useState<AlertItem | null>(null);
    const [alertNote, setAlertNote] = useState('');
    const [updatingAlert, setUpdatingAlert] = useState(false);

    const loadAll = useCallback(async () => {
        try {
            const [ov, inc, al] = await Promise.all([
                fetchInsightsOverview({ range }).catch(() => null),
                fetchLoyaltyIncidents({ status: 'OPEN' }).catch(() => ({ items: [], openCount: 0 })),
                fetchInsightsAlerts({
                    status: alertFilter === 'OPEN' ? 'OPEN' : undefined,
                    limit: 30,
                }).catch(() => ({ items: [] })),
            ]);
            if (ov) setOverview(ov);
            const incCount =
                typeof inc?.openCount === 'number'
                    ? inc.openCount
                    : Array.isArray(inc?.items)
                        ? inc.items.length
                        : 0;
            setOpenIncidentsCount(incCount);
            setAlerts(Array.isArray(al?.items) ? al.items : []);
        } finally {
            setLoading(false);
            setRefreshing(false);
        }
    }, [range, alertFilter]);

    useEffect(() => {
        loadAll();
    }, [loadAll]);

    const handleAlertAction = async (status: 'ACKNOWLEDGED' | 'DISMISSED' | 'CONFIRMED') => {
        if (!selectedAlert) return;
        const alertId = selectedAlert._id || selectedAlert.id || '';
        setUpdatingAlert(true);
        try {
            await updateInsightsAlert(alertId, {
                status,
                note: alertNote.trim() || undefined,
            });
            setSelectedAlert(null);
            setAlertNote('');
            await loadAll();
        } catch (err: any) {
            Alert.alert('Update Failed', friendlyErrorMessage(err, 'Could not update alert'));
        } finally {
            setUpdatingAlert(false);
        }
    };

    const programName = useCapabilitiesStore((s) => s.programName);
    const kpis = overview?.kpis;
    const series = overview?.series || [];
    const maxSeriesRev = Math.max(1, ...series.map((s) => s.revenueINR || 0));
    const walletLiabTotal = Math.max(1, kpis?.wallet?.liabilityINR?.total || 0);

    return (
        <ScrollView
            style={styles.container}
            contentContainerStyle={styles.scroll}
            refreshControl={
                <RefreshControl
                    refreshing={refreshing || loading}
                    onRefresh={() => {
                        setRefreshing(true);
                        loadAll();
                    }}
                    tintColor={Colors.saffron}
                />
            }
        >
            <Text style={styles.sectionTitle}>{formatProgramTitle(programName)}</Text>
            {/* Period Switcher */}
            <View style={styles.rangeRow}>
                {(['7d', '30d', '90d'] as RangeKey[]).map((r) => (
                    <TouchableOpacity
                        key={r}
                        style={[styles.rangeChip, range === r && styles.rangeActive]}
                        onPress={() => setRange(r)}
                    >
                        <Text style={[styles.rangeTxt, range === r && styles.rangeTxtActive]}>
                            {r.toUpperCase()}
                        </Text>
                    </TouchableOpacity>
                ))}
            </View>

            {openIncidentsCount > 0 && (
                <View style={styles.incidentBanner}>
                    <Text style={styles.incidentTitle}>
                        Open Incidents: {openIncidentsCount}
                    </Text>
                    <Text style={styles.incidentSub}>
                        Review unresolved gift-card or loyalty incidents on the admin dashboard.
                    </Text>
                </View>
            )}

            {kpis && (
                <>
                    {/* KPI Grid */}
                    <View style={styles.kpiGrid}>
                        <View style={styles.kpiCard}>
                            <Text style={styles.kpiLabel}>Members</Text>
                            <Text style={styles.kpiVal}>{kpis.members}</Text>
                            <Text style={styles.kpiSub}>
                                Active 30d: {kpis.activeMembers30d} ({kpis.activeRatePct}%)
                            </Text>
                        </View>
                        <View style={styles.kpiCard}>
                            <Text style={styles.kpiLabel}>Member Rev Share</Text>
                            <Text style={styles.kpiVal}>{kpis.memberRevenueSharePct}%</Text>
                            <Text style={styles.kpiSub}>
                                {formatRupees(kpis.memberRevenueINR)} / {formatRupees(kpis.revenueINR)}
                            </Text>
                        </View>
                        <View style={styles.kpiCard}>
                            <Text style={styles.kpiLabel}>Points Liability</Text>
                            <Text style={styles.kpiVal}>
                                {formatRupees(kpis.pointsEconomics.liabilityINR)}
                            </Text>
                            <Text style={styles.kpiSub}>
                                +{kpis.pointsEconomics.issued} / -{kpis.pointsEconomics.redeemed} pts
                            </Text>
                        </View>
                        <View style={styles.kpiCard}>
                            <Text style={styles.kpiLabel}>Reward Cost</Text>
                            <Text style={styles.kpiVal}>
                                {kpis.rewardCost.pctOfMemberRevenue}%
                            </Text>
                            <Text style={styles.kpiSub}>
                                {formatRupees(kpis.rewardCost.totalINR)}
                            </Text>
                        </View>
                    </View>

                    {/* View-based Member vs Anonymous & Wallet Bucket Bars */}
                    <View style={styles.card}>
                        <Text style={styles.sectionTitle}>Member vs Anonymous Orders</Text>
                        <View style={styles.barTrack}>
                            <View
                                style={[
                                    styles.barFillPrimary,
                                    {
                                        flex: Math.max(1, kpis.memberOrders),
                                    },
                                ]}
                            />
                            <View
                                style={[
                                    styles.barFillMuted,
                                    {
                                        flex: Math.max(1, kpis.anonymousOrders),
                                    },
                                ]}
                            />
                        </View>
                        <View style={styles.barLegend}>
                            <Text style={styles.legendItem}>
                                Member Orders: {kpis.memberOrders} (AOV {formatRupees(kpis.aov.memberINR)})
                            </Text>
                            <Text style={styles.legendItem}>
                                Anonymous: {kpis.anonymousOrders} (AOV {formatRupees(kpis.aov.anonymousINR)})
                            </Text>
                        </View>

                        <Text style={[styles.sectionTitle, { marginTop: Spacing.md }]}>
                            Wallet Liability ({formatRupees(kpis.wallet.liabilityINR.total)})
                        </Text>
                        <View style={styles.barTrack}>
                            <View
                                style={[
                                    styles.barFillGreen,
                                    { width: `${(kpis.wallet.liabilityINR.paid / walletLiabTotal) * 100}%` },
                                ]}
                            />
                            <View
                                style={[
                                    styles.barFillInfo,
                                    { width: `${(kpis.wallet.liabilityINR.gift / walletLiabTotal) * 100}%` },
                                ]}
                            />
                            <View
                                style={[
                                    styles.barFillPrimary,
                                    { width: `${(kpis.wallet.liabilityINR.bonus / walletLiabTotal) * 100}%` },
                                ]}
                            />
                        </View>
                        <Text style={styles.legendSub}>
                            Paid {formatRupees(kpis.wallet.liabilityINR.paid)} · Gift {formatRupees(kpis.wallet.liabilityINR.gift)} · Bonus {formatRupees(kpis.wallet.liabilityINR.bonus)}
                        </Text>
                    </View>

                    {/* View-based Daily Revenue Series Bars */}
                    {series.length > 0 && (
                        <View style={styles.card}>
                            <Text style={styles.sectionTitle}>Daily Revenue Trend</Text>
                            <View style={styles.sparkRow}>
                                {series.slice(-14).map((pt) => {
                                    const pct = Math.max(8, Math.round(((pt.revenueINR || 0) / maxSeriesRev) * 100));
                                    return (
                                        <View key={pt.date} style={styles.sparkCol}>
                                            <View style={styles.sparkTrack}>
                                                <View style={[styles.sparkBar, { height: `${pct}%` }]} />
                                            </View>
                                            <Text style={styles.sparkDate}>{pt.date.slice(8, 10)}</Text>
                                        </View>
                                    );
                                })}
                            </View>
                        </View>
                    )}
                </>
            )}

            {/* Alerts List */}
            <View style={styles.card}>
                <View style={styles.alertHeader}>
                    <Text style={styles.sectionTitle}>Anomaly & Operations Alerts</Text>
                    <View style={{ flexDirection: 'row', gap: 6 }}>
                        {(['OPEN', 'ALL'] as const).map((f) => (
                            <TouchableOpacity
                                key={f}
                                style={[styles.miniPill, alertFilter === f && styles.miniPillActive]}
                                onPress={() => setAlertFilter(f)}
                            >
                                <Text
                                    style={[
                                        styles.miniPillTxt,
                                        alertFilter === f && { color: Colors.saffronDark },
                                    ]}
                                >
                                    {f}
                                </Text>
                            </TouchableOpacity>
                        ))}
                    </View>
                </View>

                {alerts.length === 0 ? (
                    <Text style={styles.emptyTxt}>No {alertFilter === 'OPEN' ? 'open ' : ''}alerts.</Text>
                ) : (
                    alerts.map((al) => (
                        <TouchableOpacity
                            key={al._id || al.id}
                            style={styles.alertRow}
                            onPress={() => {
                                setSelectedAlert(al);
                                setAlertNote(al.note || '');
                            }}
                        >
                            <View style={styles.alertTop}>
                                <Text style={styles.alertKind}>{al.kind}</Text>
                                <Text style={styles.alertStatus}>{al.status}</Text>
                            </View>
                            <Text style={styles.alertSummary}>{al.summary}</Text>
                            <Text style={styles.alertMeta}>
                                Subject: {al.subject.label || al.subject.id} ({al.subject.type}) · {al.window.days}d
                            </Text>
                        </TouchableOpacity>
                    ))
                )}
            </View>

            {/* Alert Review Modal */}
            <Modal
                visible={Boolean(selectedAlert)}
                transparent
                animationType="slide"
                onRequestClose={() => setSelectedAlert(null)}
            >
                <View style={styles.modalOverlay}>
                    <View style={styles.modalCard}>
                        {selectedAlert && (
                            <>
                                <Text style={styles.modalTitle}>{selectedAlert.kind}</Text>
                                <Text style={styles.modalSummary}>{selectedAlert.summary}</Text>
                                <View style={styles.baselineBox}>
                                    <Text style={styles.baselineText}>
                                        Observed: {selectedAlert.metrics.count} events
                                        {typeof selectedAlert.metrics.amountINR === 'number'
                                            ? ` (${formatRupees(selectedAlert.metrics.amountINR)})`
                                            : ''}
                                    </Text>
                                    <Text style={styles.baselineText}>
                                        Baseline ({selectedAlert.peerBaseline.comparisonMode}): median{' '}
                                        {selectedAlert.peerBaseline.median.toFixed(1)}, score {selectedAlert.score.toFixed(1)}
                                    </Text>
                                </View>
                                <TextInput
                                    style={styles.noteInput}
                                    value={alertNote}
                                    onChangeText={setAlertNote}
                                    placeholder="Review note (optional)"
                                    placeholderTextColor={Colors.textMuted}
                                    multiline
                                />
                                <View style={styles.alertActions}>
                                    <TouchableOpacity
                                        style={[styles.actBtn, { backgroundColor: Colors.info }]}
                                        onPress={() => handleAlertAction('ACKNOWLEDGED')}
                                        disabled={updatingAlert}
                                    >
                                        <Text style={styles.actTxt}>Acknowledge</Text>
                                    </TouchableOpacity>
                                    <TouchableOpacity
                                        style={[styles.actBtn, { backgroundColor: Colors.gray500 }]}
                                        onPress={() => handleAlertAction('DISMISSED')}
                                        disabled={updatingAlert}
                                    >
                                        <Text style={styles.actTxt}>Dismiss</Text>
                                    </TouchableOpacity>
                                    <TouchableOpacity
                                        style={[styles.actBtn, { backgroundColor: Colors.maroon }]}
                                        onPress={() => handleAlertAction('CONFIRMED')}
                                        disabled={updatingAlert}
                                    >
                                        <Text style={styles.actTxt}>Confirm</Text>
                                    </TouchableOpacity>
                                </View>
                                <TouchableOpacity
                                    style={styles.closeModalBtn}
                                    onPress={() => setSelectedAlert(null)}
                                >
                                    <Text style={styles.closeModalTxt}>Close</Text>
                                </TouchableOpacity>
                            </>
                        )}
                    </View>
                </View>
            </Modal>
        </ScrollView>
    );
}

const styles = StyleSheet.create({
    container: { flex: 1, backgroundColor: Colors.cream },
    scroll: { padding: Spacing.lg, paddingBottom: Spacing.xxxl, gap: Spacing.md },
    rangeRow: { flexDirection: 'row', gap: Spacing.xs },
    rangeChip: {
        paddingHorizontal: Spacing.md,
        paddingVertical: 6,
        borderRadius: Radius.full,
        backgroundColor: Colors.white,
        borderWidth: 1,
        borderColor: Colors.borderLight,
    },
    rangeActive: { backgroundColor: Colors.maroon, borderColor: Colors.maroon },
    rangeTxt: { fontSize: FontSize.xs, fontWeight: '700', color: Colors.textSecondary },
    rangeTxtActive: { color: Colors.white },
    incidentBanner: {
        backgroundColor: '#FEF3C7',
        borderRadius: Radius.lg,
        padding: Spacing.md,
        borderWidth: 1,
        borderColor: '#FDE68A',
    },
    incidentTitle: { fontSize: FontSize.sm, fontWeight: '800', color: '#92400E' },
    incidentSub: { fontSize: FontSize.xs, color: '#B45309', marginTop: 2 },
    kpiGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.sm },
    kpiCard: {
        width: '48.5%',
        backgroundColor: Colors.white,
        borderRadius: Radius.lg,
        padding: Spacing.md,
        borderWidth: 1,
        borderColor: Colors.borderLight,
        ...Shadows.sm,
    },
    kpiLabel: { fontSize: FontSize.xs, color: Colors.textMuted, fontWeight: '600' },
    kpiVal: { fontSize: FontSize.lg, fontWeight: '800', color: Colors.textPrimary, marginTop: 2 },
    kpiSub: { fontSize: 11, color: Colors.textSecondary, marginTop: 2 },
    card: {
        backgroundColor: Colors.white,
        borderRadius: Radius.xl,
        padding: Spacing.lg,
        borderWidth: 1,
        borderColor: Colors.borderLight,
        ...Shadows.card,
    },
    sectionTitle: { fontSize: FontSize.sm, fontWeight: '800', color: Colors.textPrimary, marginBottom: Spacing.sm },
    barTrack: {
        height: 12,
        borderRadius: 6,
        backgroundColor: Colors.gray200,
        overflow: 'hidden',
        flexDirection: 'row',
    },
    barFillPrimary: { backgroundColor: Colors.saffron, height: '100%' },
    barFillMuted: { backgroundColor: Colors.gray400, height: '100%' },
    barFillGreen: { backgroundColor: Colors.vegGreen, height: '100%' },
    barFillInfo: { backgroundColor: Colors.info, height: '100%' },
    barLegend: { marginTop: 6, gap: 2 },
    legendItem: { fontSize: FontSize.xs, color: Colors.textSecondary },
    legendSub: { fontSize: FontSize.xs, color: Colors.textSecondary, marginTop: 6 },
    sparkRow: {
        flexDirection: 'row',
        alignItems: 'flex-end',
        height: 84,
        gap: 4,
    },
    sparkCol: { flex: 1, alignItems: 'center', height: '100%' },
    sparkTrack: { flex: 1, width: '100%', justifyContent: 'flex-end', backgroundColor: Colors.gray100, borderRadius: 3 },
    sparkBar: { width: '100%', backgroundColor: Colors.saffron, borderRadius: 3 },
    sparkDate: { fontSize: 9, color: Colors.textMuted, marginTop: 2 },
    alertHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: Spacing.xs },
    miniPill: {
        paddingHorizontal: 8,
        paddingVertical: 3,
        borderRadius: Radius.full,
        backgroundColor: Colors.gray100,
    },
    miniPillActive: { backgroundColor: Colors.saffronSoft },
    miniPillTxt: { fontSize: 11, fontWeight: '700', color: Colors.textSecondary },
    emptyTxt: { fontSize: FontSize.xs, color: Colors.textMuted, paddingVertical: Spacing.sm },
    alertRow: {
        paddingVertical: Spacing.sm,
        borderTopWidth: 1,
        borderTopColor: Colors.borderLight,
    },
    alertTop: { flexDirection: 'row', justifyContent: 'space-between' },
    alertKind: { fontSize: FontSize.xs, fontWeight: '800', color: Colors.maroon },
    alertStatus: { fontSize: 11, fontWeight: '700', color: Colors.textMuted },
    alertSummary: { fontSize: FontSize.xs, color: Colors.textPrimary, marginTop: 2 },
    alertMeta: { fontSize: 11, color: Colors.textMuted, marginTop: 2 },
    modalOverlay: { flex: 1, backgroundColor: Colors.overlay, justifyContent: 'flex-end' },
    modalCard: {
        backgroundColor: Colors.white,
        borderTopLeftRadius: Radius.xxl,
        borderTopRightRadius: Radius.xxl,
        padding: Spacing.xl,
    },
    modalTitle: { fontSize: FontSize.md, fontWeight: '800', color: Colors.maroon },
    modalSummary: { fontSize: FontSize.sm, color: Colors.textPrimary, marginTop: 6 },
    baselineBox: {
        backgroundColor: Colors.gray50,
        borderRadius: Radius.md,
        padding: Spacing.sm,
        marginTop: Spacing.sm,
    },
    baselineText: { fontSize: FontSize.xs, color: Colors.textSecondary },
    noteInput: {
        marginTop: Spacing.md,
        borderWidth: 1,
        borderColor: Colors.gray300,
        borderRadius: Radius.md,
        padding: Spacing.sm,
        minHeight: 60,
        color: Colors.textPrimary,
    },
    alertActions: { flexDirection: 'row', gap: Spacing.xs, marginTop: Spacing.md },
    actBtn: { flex: 1, borderRadius: Radius.md, paddingVertical: 10, alignItems: 'center' },
    actTxt: { color: Colors.white, fontSize: FontSize.xs, fontWeight: '800' },
    closeModalBtn: { marginTop: Spacing.sm, alignItems: 'center', paddingVertical: 8 },
    closeModalTxt: { color: Colors.textSecondary, fontWeight: '700', fontSize: FontSize.sm },
});
