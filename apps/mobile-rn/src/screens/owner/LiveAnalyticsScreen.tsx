import React, { useCallback, useEffect, useState } from 'react';
import {
    ActivityIndicator,
    RefreshControl,
    ScrollView,
    StyleSheet,
    Text,
    View,
} from 'react-native';
import { Endpoints } from '../../constants/api';
import { Colors, FontSize, Radius, Shadows, Spacing } from '../../constants/theme';
import { api } from '../../services/api';
import { useBranchStore } from '../../store/branchStore';
import { inrFormat, shortInr } from '../../utils/formatters';

interface LiveActivityData {
    openOrdersCount: number;
    billedOrdersCount: number;
    totalActiveOrders: number;
    occupiedTables: number;
    availableTables: number;
    reservedTables: number;
    totalTables: number;
    todayRevenue: number;
    todayOrders: number;
    todayAvgBill: number;
    liveTabValue: number;
    hourlyData: Array<{ hour: number; label: string; orders: number; revenue: number }>;
    paymentModeSplit: Array<{ mode: string; count: number; amount: number }>;
    agingBuckets: { fresh: number; moderate: number; long: number; critical: number };
    recentInvoices: Array<{
        invoiceNumber: string;
        tableNumber?: string;
        grandTotal: number;
        paymentMode: string;
        createdAt: string;
    }>;
}

export default function LiveAnalyticsScreen() {
    const selectedBranchId = useBranchStore((s) => s.selectedBranchId);
    const [data, setData] = useState<LiveActivityData | null>(null);
    const [loading, setLoading] = useState(true);
    const [refreshing, setRefreshing] = useState(false);

    const fetchLive = useCallback(async () => {
        try {
            const res = await api<LiveActivityData>(Endpoints.ANALYTICS_LIVE_ACTIVITY);
            setData(res);
        } catch {
            // Retain existing
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => {
        fetchLive();
        const timer = setInterval(fetchLive, 20000);
        return () => clearInterval(timer);
    }, [selectedBranchId, fetchLive]);

    const onRefresh = async () => {
        setRefreshing(true);
        await fetchLive();
        setRefreshing(false);
    };

    const hourly = Array.isArray(data?.hourlyData) ? data.hourlyData.slice(-10) : [];
    const maxHourRev = Math.max(...hourly.map((h) => Number(h?.revenue) || 0), 1);

    return (
        <ScrollView
            style={styles.container}
            contentContainerStyle={styles.scroll}
            refreshControl={
                <RefreshControl
                    refreshing={refreshing}
                    onRefresh={onRefresh}
                    tintColor={Colors.saffron}
                />
            }
        >
            {loading && !data ? (
                <ActivityIndicator size="large" color={Colors.saffron} style={{ marginTop: 60 }} />
            ) : !data ? (
                <View style={styles.card}>
                    <Text style={styles.emptyText}>No live floor telemetry yet.</Text>
                </View>
            ) : (
                <>
                    {/* Live Hero Banner */}
                    <View style={styles.heroCard}>
                        <View style={styles.liveRow}>
                            <View style={styles.liveDot} />
                            <Text style={styles.liveBadge}>REAL-TIME FLOOR PULSE</Text>
                        </View>
                        <Text style={styles.heroVal}>{inrFormat(data.todayRevenue || 0)}</Text>
                        <Text style={styles.heroSub}>
                            {data.todayOrders || 0} bills settled today · Avg{' '}
                            {inrFormat(data.todayAvgBill || 0)}
                        </Text>
                    </View>

                    {/* 2x2 KPIs */}
                    <View style={styles.grid}>
                        <View style={styles.kpiCard}>
                            <Text style={styles.kpiLabel}>Live Open Tabs</Text>
                            <Text style={styles.kpiValue}>{shortInr(data.liveTabValue || 0)}</Text>
                            <Text style={styles.kpiSub}>
                                {data.totalActiveOrders || 0} active orders
                            </Text>
                        </View>
                        <View style={styles.kpiCard}>
                            <Text style={styles.kpiLabel}>Floor Occupancy</Text>
                            <Text style={styles.kpiValue}>
                                {data.occupiedTables || 0}/{data.totalTables || 0}
                            </Text>
                            <Text style={styles.kpiSub}>
                                {data.availableTables || 0} free · {data.reservedTables || 0} reserved
                            </Text>
                        </View>
                    </View>

                    {/* Hourly Pulse Chart */}
                    <View style={styles.card}>
                        <Text style={styles.sectionTitle}>Hourly Revenue Today</Text>
                        {hourly.length === 0 ? (
                            <Text style={styles.emptyText}>No hourly bills yet today.</Text>
                        ) : (
                            <View style={styles.chartRow}>
                                {hourly.map((h, idx) => {
                                    const rev = Number(h?.revenue) || 0;
                                    const rawPct = Math.round((rev / maxHourRev) * 100);
                                    const pct = Number.isFinite(rawPct)
                                        ? Math.max(6, Math.min(100, rawPct))
                                        : 6;
                                    return (
                                        <View key={String(h.hour || idx)} style={styles.barCol}>
                                            <View style={styles.barTrack}>
                                                <View style={[styles.barFill, { height: `${pct}%` }]} />
                                            </View>
                                            <Text style={styles.barLabel}>{h.label}</Text>
                                        </View>
                                    );
                                })}
                            </View>
                        )}
                    </View>

                    {/* Active Order Aging */}
                    <View style={styles.card}>
                        <Text style={styles.sectionTitle}>Order Aging Buckets</Text>
                        <View style={styles.agingGrid}>
                            <View style={[styles.agingPill, { backgroundColor: Colors.success + '14' }]}>
                                <Text style={[styles.agingCount, { color: Colors.success }]}>
                                    {data.agingBuckets?.fresh || 0}
                                </Text>
                                <Text style={styles.agingLabel}>{'< 20m'}</Text>
                            </View>
                            <View style={[styles.agingPill, { backgroundColor: Colors.warning + '14' }]}>
                                <Text style={[styles.agingCount, { color: Colors.warning }]}>
                                    {data.agingBuckets?.moderate || 0}
                                </Text>
                                <Text style={styles.agingLabel}>20–35m</Text>
                            </View>
                            <View style={[styles.agingPill, { backgroundColor: Colors.saffron + '18' }]}>
                                <Text style={[styles.agingCount, { color: Colors.saffronDark }]}>
                                    {data.agingBuckets?.long || 0}
                                </Text>
                                <Text style={styles.agingLabel}>35–50m</Text>
                            </View>
                            <View style={[styles.agingPill, { backgroundColor: Colors.error + '14' }]}>
                                <Text style={[styles.agingCount, { color: Colors.error }]}>
                                    {data.agingBuckets?.critical || 0}
                                </Text>
                                <Text style={styles.agingLabel}>{'> 50m'}</Text>
                            </View>
                        </View>
                    </View>

                    {/* Payment Split */}
                    <View style={styles.card}>
                        <Text style={styles.sectionTitle}>Today's Payment Split</Text>
                        {(data.paymentModeSplit || []).length === 0 ? (
                            <Text style={styles.emptyText}>No payments settled today yet.</Text>
                        ) : (
                            data.paymentModeSplit.map((pm) => (
                                <View key={pm.mode} style={styles.row}>
                                    <Text style={styles.rowLeft}>
                                        {pm.mode} ({pm.count} bills)
                                    </Text>
                                    <Text style={styles.rowRight}>{inrFormat(pm.amount || 0)}</Text>
                                </View>
                            ))
                        )}
                    </View>
                </>
            )}
        </ScrollView>
    );
}

const styles = StyleSheet.create({
    container: { flex: 1, backgroundColor: Colors.cream },
    scroll: { padding: Spacing.lg, gap: Spacing.md },
    heroCard: {
        backgroundColor: Colors.maroon,
        borderRadius: Radius.xl,
        padding: Spacing.xl,
        ...Shadows.card,
    },
    liveRow: { flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 6 },
    liveDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: Colors.success },
    liveBadge: { color: 'rgba(255,255,255,0.8)', fontSize: 11, fontWeight: '700', letterSpacing: 0.6 },
    heroVal: {
        color: Colors.white,
        fontSize: FontSize.hero,
        fontWeight: '800',
        fontVariant: ['tabular-nums'],
    },
    heroSub: { color: 'rgba(255,255,255,0.78)', fontSize: FontSize.xs, marginTop: 4 },
    grid: { flexDirection: 'row', gap: Spacing.sm },
    kpiCard: {
        flex: 1,
        backgroundColor: Colors.white,
        borderRadius: Radius.xl,
        padding: Spacing.lg,
        borderWidth: 1,
        borderColor: Colors.borderLight,
        ...Shadows.sm,
    },
    kpiLabel: { fontSize: FontSize.xs, fontWeight: '600', color: Colors.textSecondary },
    kpiValue: {
        fontSize: FontSize.xxl,
        fontWeight: '800',
        color: Colors.textPrimary,
        marginTop: 4,
        fontVariant: ['tabular-nums'],
    },
    kpiSub: { fontSize: FontSize.xs, color: Colors.textMuted, marginTop: 2 },
    card: {
        backgroundColor: Colors.white,
        borderRadius: Radius.xl,
        padding: Spacing.lg,
        borderWidth: 1,
        borderColor: Colors.borderLight,
        ...Shadows.card,
    },
    sectionTitle: {
        fontSize: FontSize.base,
        fontWeight: '700',
        color: Colors.textPrimary,
        marginBottom: Spacing.md,
    },
    chartRow: { flexDirection: 'row', alignItems: 'flex-end', height: 120, gap: 6 },
    barCol: { flex: 1, alignItems: 'center', height: '100%' },
    barTrack: {
        flex: 1,
        width: '100%',
        backgroundColor: Colors.gray100,
        borderRadius: Radius.sm,
        justifyContent: 'flex-end',
        overflow: 'hidden',
    },
    barFill: { width: '100%', backgroundColor: Colors.saffron, borderRadius: Radius.sm },
    barLabel: { fontSize: 9, color: Colors.textMuted, fontWeight: '600', marginTop: 4 },
    agingGrid: { flexDirection: 'row', gap: Spacing.sm },
    agingPill: {
        flex: 1,
        borderRadius: Radius.lg,
        paddingVertical: Spacing.md,
        alignItems: 'center',
    },
    agingCount: { fontSize: FontSize.xl, fontWeight: '800', fontVariant: ['tabular-nums'] },
    agingLabel: { fontSize: 11, color: Colors.textSecondary, fontWeight: '600', marginTop: 2 },
    row: {
        flexDirection: 'row',
        justifyContent: 'space-between',
        paddingVertical: Spacing.sm,
        borderBottomWidth: StyleSheet.hairlineWidth,
        borderBottomColor: Colors.borderLight,
    },
    rowLeft: { fontSize: FontSize.sm, fontWeight: '600', color: Colors.textPrimary },
    rowRight: {
        fontSize: FontSize.sm,
        fontWeight: '800',
        color: Colors.textPrimary,
        fontVariant: ['tabular-nums'],
    },
    emptyText: { fontSize: FontSize.sm, color: Colors.textMuted, textAlign: 'center', padding: 14 },
});
