import React, { useCallback, useEffect, useState } from 'react';
import {
    View,
    Text,
    ScrollView,
    StyleSheet,
    TouchableOpacity,
    RefreshControl,
    ActivityIndicator,
} from 'react-native';
import { Colors, Spacing, FontSize, Radius, Shadows } from '../../constants/theme';
import { api } from '../../services/api';
import { Endpoints } from '../../constants/api';
import { getMobileTaxConfig, inrFormat, shortInr } from '../../utils/formatters';
import { useBranchStore } from '../../store/branchStore';

interface TrendPoint {
    date: string;
    revenue: number;
    orders: number;
}

interface CategoryItem {
    _id: string;
    total: number;
}

interface GSTReport {
    month: string;
    totalInvoices: number;
    totalRevenue: number;
    totalGST: number;
    totalCGST: number;
    totalSGST: number;
    slabBreakup: Array<{ slab: number; taxable: number; cgst: number; sgst: number; count: number }>;
}

type ReportTab = 'OVERVIEW' | 'GST';

export default function ReportsScreen() {
    const selectedBranchId = useBranchStore((s) => s.selectedBranchId);
    const [tab, setTab] = useState<ReportTab>('OVERVIEW');
    const [trend, setTrend] = useState<TrendPoint[]>([]);
    const [categories, setCategories] = useState<CategoryItem[]>([]);
    const [gst, setGst] = useState<GSTReport | null>(null);
    const [loading, setLoading] = useState(true);
    const [refreshing, setRefreshing] = useState(false);
    const [error, setError] = useState<string | null>(null);

    const fetchReports = useCallback(async () => {
        try {
            setError(null);
            const [trendRes, catRes, gstRes] = await Promise.all([
                api<TrendPoint[]>(Endpoints.ANALYTICS_REVENUE_TREND),
                api<CategoryItem[]>(Endpoints.ANALYTICS_CATEGORY),
                api<GSTReport>(Endpoints.ANALYTICS_GST_REPORT),
            ]);
            setTrend(Array.isArray(trendRes) ? trendRes : []);
            setCategories(Array.isArray(catRes) ? catRes : []);
            setGst(gstRes || null);
        } catch (err: any) {
            setError(err?.message || 'Could not load reports');
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => {
        fetchReports();
    }, [selectedBranchId, fetchReports]);

    const onRefresh = async () => {
        setRefreshing(true);
        await fetchReports();
        setRefreshing(false);
    };

    const totalRevenue = trend.reduce((sum, t) => sum + (Number(t?.revenue) || 0), 0);
    const totalOrders = trend.reduce((sum, t) => sum + (Number(t?.orders) || 0), 0);
    const avgRevenue = trend.length > 0 ? totalRevenue / trend.length : 0;
    const maxRevenue = Math.max(...trend.map((t) => Number(t?.revenue) || 0), 1);
    const totalCatRevenue = categories.reduce((sum, c) => sum + (Number(c?.total) || 0), 0) || 1;

    const formatDateLabel = (iso: string) => {
        const d = new Date(iso);
        if (isNaN(d.getTime())) return iso;
        return d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
    };

    return (
        <View style={styles.container}>
            <View style={styles.header}>
                {/* Apple-style Segmented Control */}
                <View style={styles.segment}>
                    {(['OVERVIEW', 'GST'] as ReportTab[]).map((t) => (
                        <TouchableOpacity
                            key={t}
                            style={[styles.segmentBtn, tab === t && styles.segmentBtnActive]}
                            onPress={() => setTab(t)}
                        >
                            <Text style={[styles.segmentText, tab === t && styles.segmentTextActive]}>
                                {t === 'OVERVIEW' ? 'Sales Overview' : 'GSTR-1 Tax'}
                            </Text>
                        </TouchableOpacity>
                    ))}
                </View>
            </View>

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
                {loading && trend.length === 0 ? (
                    <View style={styles.loadingBox}>
                        <ActivityIndicator size="large" color={Colors.saffron} />
                    </View>
                ) : error && trend.length === 0 ? (
                    <View style={styles.errorCard}>
                        <Text style={styles.errorTitle}>Failed to load reports</Text>
                        <Text style={styles.errorDesc}>{error}</Text>
                        <TouchableOpacity style={styles.retryBtn} onPress={fetchReports}>
                            <Text style={styles.retryText}>Retry</Text>
                        </TouchableOpacity>
                    </View>
                ) : tab === 'OVERVIEW' ? (
                    <>
                        {/* Summary Row */}
                        <View style={styles.summaryRow}>
                            <View style={styles.summaryCard}>
                                <Text style={styles.summaryLabel}>7-Day Revenue</Text>
                                <Text style={styles.summaryValue}>{shortInr(totalRevenue)}</Text>
                            </View>
                            <View style={styles.summaryCard}>
                                <Text style={styles.summaryLabel}>Orders</Text>
                                <Text style={styles.summaryValue}>{totalOrders}</Text>
                            </View>
                            <View style={styles.summaryCard}>
                                <Text style={styles.summaryLabel}>Avg / Day</Text>
                                <Text style={styles.summaryValue}>{shortInr(avgRevenue)}</Text>
                            </View>
                        </View>

                        {/* 7-Day Trend Chart */}
                        <View style={styles.card}>
                            <Text style={styles.cardTitle}>7-Day Revenue Trend</Text>
                            <View style={styles.chartRow}>
                                {trend.map((t, idx) => {
                                    const rev = Number(t?.revenue) || 0;
                                    const rawPct = Math.round((rev / maxRevenue) * 100);
                                    const pct = Number.isFinite(rawPct) ? Math.max(6, Math.min(100, rawPct)) : 6;
                                    return (
                                        <View key={t.date || String(idx)} style={styles.barCol}>
                                            <View style={styles.barTrack}>
                                                <View style={[styles.barFill, { height: `${pct}%` }]} />
                                            </View>
                                            <Text style={styles.barLabel}>
                                                {formatDateLabel(t.date || '').split(' ')[0]}
                                            </Text>
                                        </View>
                                    );
                                })}
                            </View>
                        </View>

                        {/* Category Breakdown */}
                        <View style={styles.card}>
                            <Text style={styles.cardTitle}>Today's Revenue by Category</Text>
                            {categories.length === 0 ? (
                                <Text style={styles.emptyText}>No category sales recorded today.</Text>
                            ) : (
                                categories.map((c, idx) => {
                                    const catTotal = Number(c?.total) || 0;
                                    const rawShare = Math.round((catTotal / totalCatRevenue) * 100);
                                    const share = Number.isFinite(rawShare) ? Math.max(0, Math.min(100, rawShare)) : 0;
                                    return (
                                        <View key={`${c._id}-${idx}`} style={styles.catRow}>
                                            <View style={styles.catTop}>
                                                <Text style={styles.catName}>{c._id || 'Other'}</Text>
                                                <Text style={styles.catVal}>
                                                    {inrFormat(catTotal)} ({share}%)
                                                </Text>
                                            </View>
                                            <View style={styles.progressTrack}>
                                                <View style={[styles.progressFill, { width: `${share}%` }]} />
                                            </View>
                                        </View>
                                    );
                                })
                            )}
                        </View>

                        {/* Daily Breakdown */}
                        <View style={styles.card}>
                            <Text style={styles.cardTitle}>Daily Breakdown</Text>
                            {trend.map((t, i) => (
                                <View
                                    key={t.date}
                                    style={[styles.tableRow, i === trend.length - 1 && styles.lastRow]}
                                >
                                    <Text style={styles.tableDate}>{formatDateLabel(t.date)}</Text>
                                    <Text style={styles.tableOrders}>{t.orders} orders</Text>
                                    <Text style={styles.tableRevenue}>{inrFormat(t.revenue)}</Text>
                                </View>
                            ))}
                        </View>
                    </>
                ) : (
                    <>
                        {/* Tax Summary */}
                        <View style={styles.summaryRow}>
                            <View style={styles.summaryCard}>
                                <Text style={styles.summaryLabel}>Month Invoices</Text>
                                <Text style={styles.summaryValue}>{gst?.totalInvoices ?? 0}</Text>
                            </View>
                            <View style={styles.summaryCard}>
                                <Text style={styles.summaryLabel}>Total {getMobileTaxConfig().taxLabel || 'Tax'}</Text>
                                <Text style={styles.summaryValue}>{inrFormat(gst?.totalGST || 0)}</Text>
                            </View>
                            <View style={styles.summaryCard}>
                                <Text style={styles.summaryLabel}>Taxable Sales</Text>
                                <Text style={styles.summaryValue}>{shortInr(gst?.totalRevenue || 0)}</Text>
                            </View>
                        </View>

                        <View style={styles.card}>
                            <Text style={styles.cardTitle}>Tax Breakdown ({gst?.month || 'Current Month'})</Text>
                            {getMobileTaxConfig().mode === 'INDIA_GST' ? (
                                <>
                                    <View style={styles.tableRow}>
                                        <Text style={styles.tableDate}>CGST Collected</Text>
                                        <Text style={styles.tableRevenue}>{inrFormat(gst?.totalCGST || 0)}</Text>
                                    </View>
                                    <View style={[styles.tableRow, styles.lastRow]}>
                                        <Text style={styles.tableDate}>SGST Collected</Text>
                                        <Text style={styles.tableRevenue}>{inrFormat(gst?.totalSGST || 0)}</Text>
                                    </View>
                                </>
                            ) : (
                                <View style={[styles.tableRow, styles.lastRow]}>
                                    <Text style={styles.tableDate}>{getMobileTaxConfig().taxLabel || 'Tax'} Collected</Text>
                                    <Text style={styles.tableRevenue}>{inrFormat(gst?.totalGST || 0)}</Text>
                                </View>
                            )}
                        </View>

                        <View style={styles.card}>
                            <Text style={styles.cardTitle}>{getMobileTaxConfig().taxLabel || 'Tax'} Rates</Text>
                            {!gst?.slabBreakup?.length ? (
                                <Text style={styles.emptyText}>No tax billed this month.</Text>
                            ) : (
                                gst.slabBreakup.map((s, idx) => (
                                    <View
                                        key={s.slab}
                                        style={[styles.tableRow, idx === gst.slabBreakup.length - 1 && styles.lastRow]}
                                    >
                                        <Text style={styles.tableDate}>{s.slab}% {getMobileTaxConfig().taxLabel || 'Tax'}</Text>
                                        <Text style={styles.tableOrders}>Taxable {inrFormat(s.taxable)}</Text>
                                        <Text style={styles.tableRevenue}>{inrFormat(s.cgst + s.sgst)}</Text>
                                    </View>
                                ))
                            )}
                        </View>
                    </>
                )}
            </ScrollView>
        </View>
    );
}

const styles = StyleSheet.create({
    container: { flex: 1, backgroundColor: Colors.cream },
    header: { paddingHorizontal: Spacing.lg, paddingTop: Spacing.md, paddingBottom: Spacing.sm },
    eyebrow: { fontSize: 10, fontWeight: '700', color: Colors.saffronDark, letterSpacing: 1 },
    title: { fontSize: FontSize.xxl, fontWeight: '800', color: Colors.textPrimary, letterSpacing: -0.6, marginBottom: Spacing.md },
    segment: { flexDirection: 'row', backgroundColor: Colors.gray200, borderRadius: Radius.lg, padding: 3 },
    segmentBtn: { flex: 1, paddingVertical: 8, borderRadius: Radius.md, alignItems: 'center' },
    segmentBtnActive: { backgroundColor: Colors.white, ...Shadows.sm },
    segmentText: { fontSize: FontSize.sm, fontWeight: '600', color: Colors.textSecondary },
    segmentTextActive: { color: Colors.textPrimary, fontWeight: '700' },
    scroll: { padding: Spacing.lg, paddingBottom: Spacing.xxxl },
    loadingBox: { paddingVertical: 80, alignItems: 'center' },
    errorCard: { backgroundColor: Colors.white, borderRadius: Radius.xl, padding: Spacing.xxl, alignItems: 'center', ...Shadows.card },
    errorTitle: { fontSize: FontSize.md, fontWeight: '700', color: Colors.textPrimary },
    errorDesc: { fontSize: FontSize.sm, color: Colors.textSecondary, marginTop: 4 },
    retryBtn: { marginTop: Spacing.lg, backgroundColor: Colors.saffron, borderRadius: Radius.full, paddingHorizontal: Spacing.xl, paddingVertical: Spacing.sm },
    retryText: { color: Colors.white, fontWeight: '700' },
    summaryRow: { flexDirection: 'row', gap: Spacing.sm, marginBottom: Spacing.md },
    summaryCard: {
        flex: 1,
        backgroundColor: Colors.white,
        borderRadius: Radius.xl,
        padding: Spacing.md,
        borderWidth: 1,
        borderColor: Colors.borderLight,
        ...Shadows.card,
    },
    summaryLabel: { fontSize: 11, color: Colors.textSecondary, fontWeight: '600' },
    summaryValue: { fontSize: FontSize.md, fontWeight: '800', color: Colors.textPrimary, marginTop: 4, fontVariant: ['tabular-nums'] },
    card: {
        backgroundColor: Colors.white,
        borderRadius: Radius.xl,
        padding: Spacing.lg,
        marginBottom: Spacing.md,
        borderWidth: 1,
        borderColor: Colors.borderLight,
        ...Shadows.card,
    },
    cardTitle: { fontSize: FontSize.md, fontWeight: '700', color: Colors.textPrimary, marginBottom: Spacing.md },
    chartRow: { flexDirection: 'row', justifyContent: 'space-around', alignItems: 'flex-end', height: 120 },
    barCol: { alignItems: 'center', flex: 1, height: '100%', justifyContent: 'flex-end' },
    barTrack: { width: 18, height: 92, backgroundColor: Colors.cream, borderRadius: 8, justifyContent: 'flex-end', overflow: 'hidden' },
    barFill: { width: '100%', backgroundColor: Colors.saffron, borderRadius: 8 },
    barLabel: { fontSize: 10, color: Colors.textSecondary, marginTop: 6, fontWeight: '600' },
    catRow: { marginBottom: Spacing.md },
    catTop: { flexDirection: 'row', justifyContent: 'space-between', marginBottom: 4 },
    catName: { fontSize: FontSize.sm, fontWeight: '600', color: Colors.textPrimary },
    catVal: { fontSize: FontSize.xs, fontWeight: '700', color: Colors.maroon, fontVariant: ['tabular-nums'] },
    progressTrack: { height: 6, backgroundColor: Colors.cream, borderRadius: 3, overflow: 'hidden' },
    progressFill: { height: '100%', backgroundColor: Colors.saffron, borderRadius: 3 },
    tableRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingVertical: Spacing.md, borderBottomWidth: 1, borderBottomColor: Colors.borderLight },
    lastRow: { borderBottomWidth: 0, paddingBottom: 2 },
    tableDate: { fontSize: FontSize.sm, color: Colors.textPrimary, fontWeight: '600', flex: 1 },
    tableOrders: { fontSize: FontSize.xs, color: Colors.textSecondary, flex: 1, textAlign: 'center' },
    tableRevenue: { fontSize: FontSize.sm, color: Colors.maroon, fontWeight: '800', flex: 1, textAlign: 'right', fontVariant: ['tabular-nums'] },
    emptyText: { fontSize: FontSize.sm, color: Colors.textMuted, textAlign: 'center', paddingVertical: Spacing.md },
});
