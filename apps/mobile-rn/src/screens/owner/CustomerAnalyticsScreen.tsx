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
import { inrFormat, shortInr } from '../../utils/formatters';

interface CustomerAnalyticsData {
    totalCustomers: number;
    newThisMonth: number;
    totalSpend: number;
    avgSpend: number;
    avgVisits: number;
    totalLoyaltyPoints: number;
    retentionRate: number;
    birthdayCount: number;
    segments: Record<string, number>;
    top10BySpend: Array<{
        _id: string;
        name?: string;
        phone: string;
        totalSpend: number;
        totalVisits: number;
        segment?: string;
    }>;
    spendBuckets: Array<{ label: string; count: number }>;
}

export default function CustomerAnalyticsScreen() {
    const [data, setData] = useState<CustomerAnalyticsData | null>(null);
    const [loading, setLoading] = useState(true);
    const [refreshing, setRefreshing] = useState(false);

    const fetchAnalytics = useCallback(async () => {
        try {
            const res = await api<CustomerAnalyticsData>(Endpoints.CUSTOMERS_ANALYTICS);
            setData(res);
        } catch {
            // Retain existing
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => {
        fetchAnalytics();
    }, [fetchAnalytics]);

    const onRefresh = async () => {
        setRefreshing(true);
        await fetchAnalytics();
        setRefreshing(false);
    };

    const segments = data?.segments || {};
    const totalCust = Math.max(Number(data?.totalCustomers) || 0, 1);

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
                    <Text style={styles.emptyText}>No customer analytics available yet.</Text>
                </View>
            ) : (
                <>
                    <View style={styles.grid}>
                        <View style={styles.kpiCard}>
                            <Text style={styles.kpiLabel}>Total Customers</Text>
                            <Text style={styles.kpiValue}>{data.totalCustomers || 0}</Text>
                            <Text style={styles.kpiSub}>+{data.newThisMonth || 0} this month</Text>
                        </View>
                        <View style={styles.kpiCard}>
                            <Text style={styles.kpiLabel}>Retention Rate</Text>
                            <Text style={[styles.kpiValue, { color: Colors.success }]}>
                                {data.retentionRate || 0}%
                            </Text>
                            <Text style={styles.kpiSub}>Avg {data.avgVisits || 0} visits</Text>
                        </View>
                        <View style={styles.kpiCard}>
                            <Text style={styles.kpiLabel}>Lifetime Value</Text>
                            <Text style={styles.kpiValue}>{shortInr(data.totalSpend || 0)}</Text>
                            <Text style={styles.kpiSub}>Avg {inrFormat(data.avgSpend || 0)}</Text>
                        </View>
                        <View style={styles.kpiCard}>
                            <Text style={styles.kpiLabel}>Birthdays</Text>
                            <Text style={[styles.kpiValue, { color: Colors.saffron }]}>
                                {data.birthdayCount || 0}
                            </Text>
                            <Text style={styles.kpiSub}>This month</Text>
                        </View>
                    </View>

                    {/* Segment Distribution */}
                    <View style={styles.card}>
                        <Text style={styles.sectionTitle}>Customer Segments</Text>
                        {(['VIP', 'REGULAR', 'OCCASIONAL', 'NEW', 'LAPSED'] as const).map(
                            (seg) => {
                                const count = Number(segments[seg]) || 0;
                                const rawPct = Math.round((count / totalCust) * 100);
                                const pct = Number.isFinite(rawPct)
                                    ? Math.max(0, Math.min(100, rawPct))
                                    : 0;
                                return (
                                    <View key={seg} style={styles.segRow}>
                                        <View style={styles.segTop}>
                                            <Text style={styles.segName}>{seg}</Text>
                                            <Text style={styles.segVal}>
                                                {count} ({pct}%)
                                            </Text>
                                        </View>
                                        <View style={styles.track}>
                                            <View
                                                style={[
                                                    styles.fill,
                                                    {
                                                        width: `${pct}%`,
                                                        backgroundColor:
                                                            seg === 'VIP'
                                                                ? Colors.maroon
                                                                : seg === 'LAPSED'
                                                                    ? Colors.error
                                                                    : Colors.saffron,
                                                    },
                                                ]}
                                            />
                                        </View>
                                    </View>
                                );
                            },
                        )}
                    </View>

                    {/* Top Spenders */}
                    <View style={styles.card}>
                        <Text style={styles.sectionTitle}>Top Guests by Spend</Text>
                        {(data.top10BySpend || []).length === 0 ? (
                            <Text style={styles.emptyText}>No top spenders yet.</Text>
                        ) : (
                            data.top10BySpend.map((c, idx) => (
                                <View
                                    key={c._id}
                                    style={[
                                        styles.topRow,
                                        idx === data.top10BySpend.length - 1 && {
                                            borderBottomWidth: 0,
                                        },
                                    ]}
                                >
                                    <Text style={styles.rank}>#{idx + 1}</Text>
                                    <View style={{ flex: 1 }}>
                                        <Text style={styles.guestName}>{c.name || c.phone}</Text>
                                        <Text style={styles.guestMeta}>
                                            {c.totalVisits} visits · {c.segment || 'REGULAR'}
                                        </Text>
                                    </View>
                                    <Text style={styles.guestSpend}>
                                        {inrFormat(Number(c.totalSpend) || 0)}
                                    </Text>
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
    grid: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.sm },
    kpiCard: {
        width: '48%',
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
    segRow: { marginBottom: Spacing.md },
    segTop: { flexDirection: 'row', justifyContent: 'space-between', marginBottom: 5 },
    segName: { fontSize: FontSize.xs, fontWeight: '700', color: Colors.textPrimary },
    segVal: {
        fontSize: FontSize.xs,
        fontWeight: '700',
        color: Colors.textSecondary,
        fontVariant: ['tabular-nums'],
    },
    track: {
        height: 8,
        backgroundColor: Colors.gray100,
        borderRadius: Radius.full,
        overflow: 'hidden',
    },
    fill: { height: '100%', borderRadius: Radius.full },
    topRow: {
        flexDirection: 'row',
        alignItems: 'center',
        paddingVertical: Spacing.sm,
        borderBottomWidth: StyleSheet.hairlineWidth,
        borderBottomColor: Colors.borderLight,
        gap: Spacing.sm,
    },
    rank: { width: 28, fontSize: FontSize.xs, fontWeight: '800', color: Colors.saffron },
    guestName: { fontSize: FontSize.sm, fontWeight: '700', color: Colors.textPrimary },
    guestMeta: { fontSize: FontSize.xs, color: Colors.textMuted },
    guestSpend: {
        fontSize: FontSize.sm,
        fontWeight: '800',
        color: Colors.textPrimary,
        fontVariant: ['tabular-nums'],
    },
    emptyText: { fontSize: FontSize.sm, color: Colors.textMuted, textAlign: 'center', padding: 16 },
});
