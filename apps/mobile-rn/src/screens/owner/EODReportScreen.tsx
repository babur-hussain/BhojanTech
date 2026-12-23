import React, { useCallback, useEffect, useState } from 'react';
import {
    ActivityIndicator,
    RefreshControl,
    ScrollView,
    StyleSheet,
    Text,
    TouchableOpacity,
    View,
} from 'react-native';
import { Endpoints } from '../../constants/api';
import { Colors, FontSize, Radius, Shadows, Spacing } from '../../constants/theme';
import { api } from '../../services/api';
import { useBranchStore } from '../../store/branchStore';
import { getMobileTaxConfig, inrFormat } from '../../utils/formatters';

interface EODResponse {
    date: string;
    totalOrders: number;
    totalRevenue: number;
    cashCollected: number;
    cardCollected: number;
    upiCollected: number;
    walletCollected?: number;
    walletTopupsCashINR?: number;
    walletTopupsUpiINR?: number;
    walletTopupsCardINR?: number;
    walletTopupsTotalINR?: number;
    totalGSTCollected: number;
    cgstCollected: number;
    sgstCollected: number;
    totalDiscounts: number;
    invoices: Array<{
        invoiceNumber: string;
        grandTotal: number;
        mode: string;
    }>;
}

export default function EODReportScreen() {
    const selectedBranchId = useBranchStore((s) => s.selectedBranchId);
    const [offsetDays, setOffsetDays] = useState(0);
    const [report, setReport] = useState<EODResponse | null>(null);
    const [loading, setLoading] = useState(true);
    const [refreshing, setRefreshing] = useState(false);

    const targetDate = (() => {
        const d = new Date();
        d.setDate(d.getDate() + offsetDays);
        return d.toISOString().slice(0, 10);
    })();

    const fetchEOD = useCallback(async () => {
        setLoading(true);
        try {
            const res = await api<EODResponse>(`${Endpoints.BILLING_EOD}?date=${targetDate}`);
            setReport(res);
        } catch {
            // Keep existing
        } finally {
            setLoading(false);
        }
    }, [targetDate]);

    useEffect(() => {
        fetchEOD();
    }, [selectedBranchId, fetchEOD]);

    const onRefresh = async () => {
        setRefreshing(true);
        await fetchEOD();
        setRefreshing(false);
    };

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
            {/* Date Stepper */}
            <View style={styles.dateBar}>
                <TouchableOpacity
                    style={styles.dateStep}
                    onPress={() => setOffsetDays((d) => d - 1)}
                >
                    <Text style={styles.dateStepText}>‹ Prev</Text>
                </TouchableOpacity>
                <View style={{ alignItems: 'center' }}>
                    <Text style={styles.dateTitle}>
                        {offsetDays === 0 ? 'Today' : offsetDays === -1 ? 'Yesterday' : targetDate}
                    </Text>
                    <Text style={styles.dateSub}>{targetDate}</Text>
                </View>
                <TouchableOpacity
                    style={[styles.dateStep, offsetDays >= 0 && { opacity: 0.4 }]}
                    disabled={offsetDays >= 0}
                    onPress={() => setOffsetDays((d) => Math.min(0, d + 1))}
                >
                    <Text style={styles.dateStepText}>Next ›</Text>
                </TouchableOpacity>
            </View>

            {loading && !report ? (
                <ActivityIndicator size="large" color={Colors.saffron} style={{ marginTop: 60 }} />
            ) : !report ? (
                <View style={styles.card}>
                    <Text style={styles.emptyText}>No EOD data for {targetDate}.</Text>
                </View>
            ) : (
                <>
                    {/* Net Summary Hero */}
                    <View style={styles.heroCard}>
                        <Text style={styles.heroLabel}>Total Day Collection</Text>
                        <Text style={styles.heroVal}>
                            {inrFormat(report.totalRevenue || 0)}
                        </Text>
                        <Text style={styles.heroSub}>
                            {report.totalOrders || 0} invoices settled · GST{' '}
                            {inrFormat(report.totalGSTCollected || 0)}
                        </Text>
                    </View>

                    {/* Payment Modes */}
                    <View style={styles.modeRow}>
                        <View style={styles.modeCard}>
                            <Text style={styles.modeLabel}>Cash</Text>
                            <Text style={styles.modeVal}>
                                {inrFormat(report.cashCollected || 0)}
                            </Text>
                        </View>
                        <View style={styles.modeCard}>
                            <Text style={styles.modeLabel}>UPI</Text>
                            <Text style={styles.modeVal}>
                                {inrFormat(report.upiCollected || 0)}
                            </Text>
                        </View>
                        <View style={styles.modeCard}>
                            <Text style={styles.modeLabel}>Card</Text>
                            <Text style={styles.modeVal}>
                                {inrFormat(report.cardCollected || 0)}
                            </Text>
                        </View>
                        {(report.walletCollected || 0) > 0 && (
                            <View style={styles.modeCard}>
                                <Text style={styles.modeLabel}>Wallet</Text>
                                <Text style={styles.modeVal}>
                                    {inrFormat(report.walletCollected || 0)}
                                </Text>
                            </View>
                        )}
                    </View>

                    {((report.walletTopupsTotalINR || 0) > 0 ||
                        (report.walletTopupsCashINR || 0) > 0 ||
                        (report.walletTopupsUpiINR || 0) > 0 ||
                        (report.walletTopupsCardINR || 0) > 0) && (
                        <View style={styles.card}>
                            <Text style={styles.sectionTitle}>Counter Wallet Top-ups</Text>
                            <View style={styles.row}>
                                <Text style={styles.rowLabel}>Cash Top-ups</Text>
                                <Text style={styles.rowVal}>
                                    {inrFormat(report.walletTopupsCashINR || 0)}
                                </Text>
                            </View>
                            <View style={styles.row}>
                                <Text style={styles.rowLabel}>UPI Top-ups</Text>
                                <Text style={styles.rowVal}>
                                    {inrFormat(report.walletTopupsUpiINR || 0)}
                                </Text>
                            </View>
                            <View style={styles.row}>
                                <Text style={styles.rowLabel}>Card Top-ups</Text>
                                <Text style={styles.rowVal}>
                                    {inrFormat(report.walletTopupsCardINR || 0)}
                                </Text>
                            </View>
                            <View style={[styles.row, { borderBottomWidth: 0 }]}>
                                <Text style={styles.rowLabel}>Total Counter Top-ups</Text>
                                <Text style={[styles.rowVal, { color: Colors.vegGreen }]}>
                                    {inrFormat(report.walletTopupsTotalINR || 0)}
                                </Text>
                            </View>
                        </View>
                    )}

                    {/* Tax & Discounts */}
                    <View style={styles.card}>
                        <Text style={styles.sectionTitle}>Tax & Discounts</Text>
                        {getMobileTaxConfig().mode === 'INDIA_GST' ? (
                            <>
                                <View style={styles.row}>
                                    <Text style={styles.rowLabel}>CGST Collected</Text>
                                    <Text style={styles.rowVal}>
                                        {inrFormat(report.cgstCollected || 0)}
                                    </Text>
                                </View>
                                <View style={styles.row}>
                                    <Text style={styles.rowLabel}>SGST Collected</Text>
                                    <Text style={styles.rowVal}>
                                        {inrFormat(report.sgstCollected || 0)}
                                    </Text>
                                </View>
                            </>
                        ) : (
                            <View style={styles.row}>
                                <Text style={styles.rowLabel}>
                                    Total {getMobileTaxConfig().taxLabel || 'Tax'} Collected
                                </Text>
                                <Text style={styles.rowVal}>
                                    {inrFormat(report.totalGSTCollected || 0)}
                                </Text>
                            </View>
                        )}
                        <View style={[styles.row, { borderBottomWidth: 0 }]}>
                            <Text style={styles.rowLabel}>Total Discounts Given</Text>
                            <Text style={[styles.rowVal, { color: Colors.error }]}>
                                −{inrFormat(report.totalDiscounts || 0)}
                            </Text>
                        </View>
                    </View>

                    {/* Invoice List */}
                    <View style={styles.card}>
                        <Text style={styles.sectionTitle}>
                            Day Invoices ({report.invoices?.length || 0})
                        </Text>
                        {!report.invoices?.length ? (
                            <Text style={styles.emptyText}>No settled bills on this date.</Text>
                        ) : (
                            report.invoices.map((inv, idx) => (
                                <View
                                    key={`${inv.invoiceNumber}-${idx}`}
                                    style={[
                                        styles.row,
                                        idx === report.invoices.length - 1 && {
                                            borderBottomWidth: 0,
                                        },
                                    ]}
                                >
                                    <View>
                                        <Text style={styles.invNum}>#{inv.invoiceNumber}</Text>
                                        <Text style={styles.invMode}>{inv.mode}</Text>
                                    </View>
                                    <Text style={styles.rowVal}>
                                        {inrFormat(Number(inv.grandTotal) || 0)}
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
    dateBar: {
        backgroundColor: Colors.white,
        borderRadius: Radius.xl,
        padding: Spacing.md,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        borderWidth: 1,
        borderColor: Colors.borderLight,
        ...Shadows.sm,
    },
    dateStep: {
        paddingHorizontal: Spacing.md,
        paddingVertical: Spacing.sm,
        borderRadius: Radius.lg,
        backgroundColor: Colors.gray100,
    },
    dateStepText: { fontSize: FontSize.xs, fontWeight: '700', color: Colors.textPrimary },
    dateTitle: { fontSize: FontSize.base, fontWeight: '800', color: Colors.textPrimary },
    dateSub: { fontSize: 11, color: Colors.textMuted },
    heroCard: {
        backgroundColor: Colors.maroon,
        borderRadius: Radius.xl,
        padding: Spacing.xl,
        ...Shadows.card,
    },
    heroLabel: { color: 'rgba(255,255,255,0.75)', fontSize: FontSize.xs, fontWeight: '700' },
    heroVal: {
        color: Colors.white,
        fontSize: FontSize.hero,
        fontWeight: '800',
        marginTop: 4,
        fontVariant: ['tabular-nums'],
    },
    heroSub: { color: 'rgba(255,255,255,0.8)', fontSize: FontSize.xs, marginTop: 4 },
    modeRow: { flexDirection: 'row', gap: Spacing.sm },
    modeCard: {
        flex: 1,
        backgroundColor: Colors.white,
        borderRadius: Radius.xl,
        padding: Spacing.md,
        borderWidth: 1,
        borderColor: Colors.borderLight,
        ...Shadows.sm,
    },
    modeLabel: { fontSize: FontSize.xs, color: Colors.textMuted, fontWeight: '600' },
    modeVal: {
        fontSize: FontSize.base,
        fontWeight: '800',
        color: Colors.textPrimary,
        marginTop: 4,
        fontVariant: ['tabular-nums'],
    },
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
        marginBottom: Spacing.sm,
    },
    row: {
        flexDirection: 'row',
        justifyContent: 'space-between',
        alignItems: 'center',
        paddingVertical: Spacing.sm,
        borderBottomWidth: StyleSheet.hairlineWidth,
        borderBottomColor: Colors.borderLight,
    },
    rowLabel: { fontSize: FontSize.sm, color: Colors.textSecondary },
    rowVal: {
        fontSize: FontSize.sm,
        fontWeight: '800',
        color: Colors.textPrimary,
        fontVariant: ['tabular-nums'],
    },
    invNum: { fontSize: FontSize.sm, fontWeight: '700', color: Colors.textPrimary },
    invMode: { fontSize: 11, color: Colors.textMuted },
    emptyText: { fontSize: FontSize.sm, color: Colors.textMuted, textAlign: 'center', padding: 14 },
});
