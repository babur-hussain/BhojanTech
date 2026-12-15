import React, { useCallback, useEffect, useState } from 'react';
import {
    View,
    Text,
    ScrollView,
    RefreshControl,
    StyleSheet,
    TouchableOpacity,
    ActivityIndicator,
} from 'react-native';
import { Colors, Spacing, FontSize, Radius, Shadows } from '../../constants/theme';
import { api } from '../../services/api';
import { Endpoints } from '../../constants/api';
import { inrFormat, shortInr, timeAgo } from '../../utils/formatters';
import KPICard from '../../components/KPICard';
import { useInventory } from '../../hooks/useInventory';
import { useBranchStore } from '../../store/branchStore';

interface RecentInvoice {
    invoiceNumber: string;
    tableNumber: string;
    waiterName: string;
    grandTotal: number;
    paymentMode: string;
    createdAt: string;
    branchName?: string;
}

interface DashboardData {
    todayRevenue: number;
    todayOrders: number;
    avgOrderValue: number;
    vsYesterday: number;
    vsLastWeek?: number;
    occupancyRate: number;
    occupiedTables: number;
    totalTables: number;
    activeOrders: number;
    recentOrders?: RecentInvoice[];
}

interface TrendPoint {
    date: string;
    revenue: number;
    orders: number;
}

export default function DashboardScreen() {
    const { selectedBranchId, fetchBranches } = useBranchStore();
    const { lowStockItems, refreshInventory } = useInventory();

    const [data, setData] = useState<DashboardData | null>(null);
    const [trend, setTrend] = useState<TrendPoint[]>([]);
    const [loading, setLoading] = useState(true);
    const [refreshing, setRefreshing] = useState(false);
    const [error, setError] = useState<string | null>(null);

    const fetchDashboard = useCallback(async () => {
        try {
            setError(null);
            const [dashRes, trendRes] = await Promise.all([
                api<DashboardData>(Endpoints.ANALYTICS_DASHBOARD),
                api<TrendPoint[]>(Endpoints.ANALYTICS_REVENUE_TREND),
            ]);
            setData(dashRes);
            setTrend(Array.isArray(trendRes) ? trendRes : []);
        } catch (err: any) {
            setError(err?.message || 'Failed to load dashboard');
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => {
        fetchBranches();
    }, []);

    useEffect(() => {
        fetchDashboard();
    }, [selectedBranchId, fetchDashboard]);

    const onRefresh = async () => {
        setRefreshing(true);
        await Promise.all([fetchDashboard(), refreshInventory(), fetchBranches()]);
        setRefreshing(false);
    };

    const maxTrendRevenue = Math.max(...trend.map((t) => Number(t?.revenue) || 0), 1);

    const dayLabel = (iso: string) => {
        const d = new Date(iso);
        if (isNaN(d.getTime())) return iso.slice(-2);
        return d.toLocaleDateString('en-US', { weekday: 'short' }).slice(0, 2);
    };

    return (
        <View style={styles.container}>
            <ScrollView
                contentContainerStyle={styles.scroll}
                refreshControl={
                    <RefreshControl
                        refreshing={refreshing}
                        onRefresh={onRefresh}
                        tintColor={Colors.saffron}
                        colors={[Colors.saffron]}
                    />
                }
            >

                {loading && !data ? (
                    <View style={styles.loadingBox}>
                        <ActivityIndicator size="large" color={Colors.saffron} />
                        <Text style={styles.loadingText}>Loading live metrics...</Text>
                    </View>
                ) : error && !data ? (
                    <View style={styles.errorCard}>
                        <Text style={styles.errorTitle}>Could not load analytics</Text>
                        <Text style={styles.errorDesc}>{error}</Text>
                        <TouchableOpacity style={styles.retryBtn} onPress={fetchDashboard}>
                            <Text style={styles.retryText}>Retry</Text>
                        </TouchableOpacity>
                    </View>
                ) : (
                    <>
                        {/* KPI Cards */}
                        <View style={styles.kpiGrid}>
                            <View style={styles.kpiHalf}>
                                <KPICard
                                    title="Today's Revenue"
                                    value={data ? inrFormat(data.todayRevenue) : '—'}
                                    subtitle={data ? `${data.vsYesterday}%` : ''}
                                    icon="💰"
                                    accentColor={Colors.saffron}
                                    trend={data?.vsYesterday}
                                />
                            </View>
                            <View style={styles.kpiHalf}>
                                <KPICard
                                    title="Orders Today"
                                    value={data ? String(data.todayOrders) : '—'}
                                    subtitle={data ? `Avg ${inrFormat(data.avgOrderValue)}` : ''}
                                    icon="🧾"
                                    accentColor={Colors.info}
                                />
                            </View>
                            <View style={styles.kpiHalf}>
                                <KPICard
                                    title="Occupancy"
                                    value={data ? `${data.occupancyRate}%` : '—'}
                                    subtitle={data ? `${data.occupiedTables} of ${data.totalTables} tables` : ''}
                                    icon="🪑"
                                    accentColor="#7C3AED"
                                />
                            </View>
                            <View style={styles.kpiHalf}>
                                <KPICard
                                    title="Open Orders"
                                    value={data ? String(data.activeOrders) : '—'}
                                    subtitle="Active tables"
                                    icon="🔥"
                                    accentColor={Colors.warning}
                                />
                            </View>
                        </View>

                        {/* Live 7-Day Revenue Trend */}
                        <View style={styles.card}>
                            <View style={styles.cardHeaderRow}>
                                <Text style={styles.sectionTitle}>7-Day Revenue Trend</Text>
                                <Text style={styles.sectionMeta}>
                                    {shortInr(trend.reduce((s, t) => s + (Number(t?.revenue) || 0), 0))} total
                                </Text>
                            </View>
                            {trend.length === 0 ? (
                                <Text style={styles.emptyText}>No revenue trend data yet.</Text>
                            ) : (
                                <View style={styles.chartRow}>
                                    {trend.map((t, idx) => {
                                        const rev = Number(t?.revenue) || 0;
                                        const rawPct = Math.round((rev / maxTrendRevenue) * 100);
                                        const pct = Number.isFinite(rawPct) ? Math.max(6, Math.min(100, rawPct)) : 6;
                                        return (
                                            <View key={t.date || String(idx)} style={styles.barContainer}>
                                                <Text style={styles.barValue} numberOfLines={1}>
                                                    {rev > 0 ? shortInr(rev) : '₹0'}
                                                </Text>
                                                <View style={styles.barTrack}>
                                                    <View style={[styles.bar, { height: `${pct}%` }]} />
                                                </View>
                                                <Text style={styles.barLabel}>{dayLabel(t.date || '')}</Text>
                                            </View>
                                        );
                                    })}
                                </View>
                            )}
                        </View>

                        {/* Recent Bills / Live Invoices */}
                        <View style={styles.card}>
                            <View style={styles.cardHeaderRow}>
                                <Text style={styles.sectionTitle}>Recent Invoices</Text>
                                <Text style={styles.sectionMeta}>
                                    {data?.recentOrders?.length || 0} latest
                                </Text>
                            </View>
                            {!data?.recentOrders?.length ? (
                                <Text style={styles.emptyText}>No invoices settled today yet.</Text>
                            ) : (
                                data.recentOrders.slice(0, 6).map((inv, idx) => (
                                    <View
                                        key={`${inv.invoiceNumber}-${idx}`}
                                        style={[
                                            styles.listRow,
                                            idx === Math.min(5, data.recentOrders!.length - 1) && styles.lastRow,
                                        ]}
                                    >
                                        <View style={{ flex: 1 }}>
                                            <Text style={styles.rowTitle}>
                                                {inv.tableNumber === 'TAKEAWAY' ? 'Takeaway' : `Table ${inv.tableNumber}`} · #{inv.invoiceNumber}
                                            </Text>
                                            <Text style={styles.rowSub}>
                                                {inv.paymentMode} · {timeAgo(inv.createdAt)}
                                            </Text>
                                        </View>
                                        <Text style={styles.rowAmount}>{inrFormat(inv.grandTotal)}</Text>
                                    </View>
                                ))
                            )}
                        </View>

                        {/* Low Inventory Alerts */}
                        {lowStockItems.length > 0 && (
                            <View style={[styles.card, styles.alertCard]}>
                                <View style={styles.cardHeaderRow}>
                                    <Text style={styles.sectionTitle}>⚠️ Low Inventory Alerts</Text>
                                    <Text style={[styles.sectionMeta, { color: Colors.error }]}>
                                        {lowStockItems.length} items
                                    </Text>
                                </View>
                                {lowStockItems.slice(0, 5).map((item, idx) => (
                                    <View
                                        key={item.id}
                                        style={[
                                            styles.listRow,
                                            idx === Math.min(4, lowStockItems.length - 1) && styles.lastRow,
                                        ]}
                                    >
                                        <Text style={styles.rowTitle}>{item.name}</Text>
                                        <Text style={styles.alertQty}>
                                            {item.currentQty} {item.unit} left
                                        </Text>
                                    </View>
                                ))}
                            </View>
                        )}
                    </>
                )}
            </ScrollView>
        </View>
    );
}

const styles = StyleSheet.create({
    container: { flex: 1, backgroundColor: Colors.cream },
    scroll: { padding: Spacing.lg, paddingBottom: Spacing.xxxl },
    headerArea: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: Spacing.xl },
    eyebrow: { fontSize: 10, fontWeight: '700', color: Colors.saffronDark, letterSpacing: 1, marginBottom: 2 },
    greeting: { fontSize: FontSize.xxl, fontWeight: '800', color: Colors.textPrimary, letterSpacing: -0.6 },
    headerRight: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm },
    branchPill: {
        backgroundColor: Colors.white,
        borderWidth: 1,
        borderColor: Colors.borderLight,
        paddingHorizontal: Spacing.md,
        paddingVertical: 7,
        borderRadius: Radius.full,
        maxWidth: 150,
        ...Shadows.sm,
    },
    branchPillText: { fontSize: FontSize.xs, color: Colors.textPrimary, fontWeight: '700' },
    avatarBtn: {
        width: 34,
        height: 34,
        borderRadius: 17,
        backgroundColor: Colors.maroon,
        justifyContent: 'center',
        alignItems: 'center',
        ...Shadows.sm,
    },
    avatarText: { color: Colors.white, fontWeight: '800', fontSize: FontSize.sm },
    loadingBox: { paddingVertical: 80, alignItems: 'center' },
    loadingText: { marginTop: Spacing.md, color: Colors.textSecondary, fontSize: FontSize.sm },
    errorCard: {
        backgroundColor: Colors.white,
        borderRadius: Radius.xl,
        padding: Spacing.xxl,
        alignItems: 'center',
        borderWidth: 1,
        borderColor: Colors.borderLight,
        ...Shadows.card,
    },
    errorTitle: { fontSize: FontSize.md, fontWeight: '700', color: Colors.textPrimary },
    errorDesc: { fontSize: FontSize.sm, color: Colors.textSecondary, marginTop: Spacing.xs, textAlign: 'center' },
    retryBtn: { marginTop: Spacing.lg, backgroundColor: Colors.saffron, borderRadius: Radius.full, paddingHorizontal: Spacing.xl, paddingVertical: Spacing.sm },
    retryText: { color: Colors.white, fontWeight: '700', fontSize: FontSize.sm },
    kpiGrid: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between' },
    kpiHalf: { width: '48.5%', marginBottom: Spacing.md },
    card: {
        backgroundColor: Colors.white,
        borderRadius: Radius.xl,
        padding: Spacing.lg,
        marginTop: Spacing.md,
        borderWidth: 1,
        borderColor: Colors.borderLight,
        ...Shadows.card,
    },
    alertCard: { borderLeftWidth: 4, borderLeftColor: Colors.warning },
    cardHeaderRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: Spacing.md },
    sectionTitle: { fontSize: FontSize.md, fontWeight: '700', color: Colors.textPrimary, letterSpacing: -0.2 },
    sectionMeta: { fontSize: FontSize.xs, fontWeight: '600', color: Colors.textMuted, fontVariant: ['tabular-nums'] },
    chartRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-end', height: 148, paddingTop: Spacing.sm },
    barContainer: { flex: 1, alignItems: 'center', height: '100%', justifyContent: 'flex-end' },
    barValue: { fontSize: 9, color: Colors.textMuted, fontWeight: '600', marginBottom: 4, fontVariant: ['tabular-nums'] },
    barTrack: { width: 16, height: 96, backgroundColor: Colors.cream, borderRadius: 8, justifyContent: 'flex-end', overflow: 'hidden' },
    bar: { width: '100%', backgroundColor: Colors.saffron, borderRadius: 8 },
    barLabel: { fontSize: 10, color: Colors.textSecondary, fontWeight: '600', marginTop: 6 },
    listRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingVertical: Spacing.md, borderBottomWidth: 1, borderBottomColor: Colors.borderLight },
    lastRow: { borderBottomWidth: 0, paddingBottom: 2 },
    rowTitle: { fontSize: FontSize.sm, color: Colors.textPrimary, fontWeight: '600' },
    rowSub: { fontSize: FontSize.xs, color: Colors.textMuted, marginTop: 2 },
    rowAmount: { fontSize: FontSize.base, fontWeight: '800', color: Colors.maroon, fontVariant: ['tabular-nums'] },
    alertQty: { fontSize: FontSize.sm, color: Colors.error, fontWeight: '700', fontVariant: ['tabular-nums'] },
    emptyText: { fontSize: FontSize.sm, color: Colors.textMuted, paddingVertical: Spacing.md, textAlign: 'center' },
    modalOverlay: { flex: 1, justifyContent: 'flex-end' },
    modalBackdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.35)' },
    sheet: {
        backgroundColor: Colors.white,
        borderTopLeftRadius: Radius.xxl,
        borderTopRightRadius: Radius.xxl,
        padding: Spacing.xxl,
        paddingBottom: Spacing.xxxl,
        ...Shadows.float,
    },
    handle: { width: 38, height: 4, backgroundColor: Colors.gray300, borderRadius: 2, alignSelf: 'center', marginBottom: Spacing.lg },
    sheetTitle: { fontSize: FontSize.lg, fontWeight: '800', color: Colors.textPrimary, marginBottom: Spacing.md },
    sheetOption: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        padding: Spacing.lg,
        borderRadius: Radius.lg,
        backgroundColor: Colors.cream,
        marginBottom: Spacing.sm,
    },
    sheetOptionActive: { backgroundColor: Colors.saffronTint, borderWidth: 1, borderColor: Colors.saffron + '50' },
    sheetOptionText: { fontSize: FontSize.base, fontWeight: '600', color: Colors.textPrimary },
    sheetOptionSub: { fontSize: FontSize.xs, color: Colors.textMuted, marginTop: 2 },
    check: { fontSize: FontSize.md, fontWeight: '800', color: Colors.saffronDark },
    accountBox: { backgroundColor: Colors.cream, borderRadius: Radius.xl, padding: Spacing.lg, marginBottom: Spacing.lg },
    accountName: { fontSize: FontSize.lg, fontWeight: '800', color: Colors.textPrimary },
    accountSub: { fontSize: FontSize.sm, color: Colors.textSecondary, marginTop: 2 },
    rolePill: { alignSelf: 'flex-start', marginTop: Spacing.sm, backgroundColor: Colors.maroon + '15', borderRadius: Radius.full, paddingHorizontal: 10, paddingVertical: 3 },
    rolePillText: { fontSize: 11, fontWeight: '700', color: Colors.maroon },
    logoutBtn: { backgroundColor: Colors.error + '12', borderRadius: Radius.lg, paddingVertical: Spacing.lg, alignItems: 'center' },
    logoutText: { color: Colors.error, fontSize: FontSize.md, fontWeight: '700' },
});
