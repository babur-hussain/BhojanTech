import React, { useCallback, useEffect, useState } from 'react';
import {
    ActivityIndicator,
    Alert,
    KeyboardAvoidingView,
    Modal,
    Platform,
    RefreshControl,
    ScrollView,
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
import { getMobileCurrencySymbol, inrFormat, shortInr } from '../../utils/formatters';

type CATab = 'OVERVIEW' | 'PNL' | 'GST' | 'INVOICES' | 'EXPENSES';

interface CADashboard {
    metrics: {
        totalRevenueThisMonth: number;
        totalGstLiability: number;
        pendingItems: number;
        vsLastMonth: number;
    };
    deadlines: {
        gstr1: { date: string; daysLeft: number };
        gstr3b: { date: string; daysLeft: number };
    };
}

interface PnLData {
    revenue: { dineIn: number; online: number; total: number };
    cogs: { rawMaterials: number; grossProfit: number; grossMargin: number; isEstimated: boolean };
    opex: {
        salaries: number;
        commissions: number;
        rent: number;
        utilities: number;
        marketing: number;
        miscellaneous: number;
        total: number;
    };
    ebitda: number;
}

interface GSTR1Data {
    b2c: Record<string, { taxable: number; cgst: number; sgst: number }>;
    docs: { fromCount: string; toCount: string; totalCount: number };
    totals: { totalTaxable: number; totalCgst: number; totalSgst: number };
}

interface GSTR3BData {
    table3_1: { outwardTaxable: number };
    table4_ITC: { eligibleITC: number; isApproximated: boolean };
    netLiability: number;
}

interface ExpenseRow {
    _id: string;
    category: string;
    amount: number;
    date: string;
    description?: string;
    isGstEligible?: boolean;
}

interface TdsRow {
    _id: string;
    vendorName: string;
    section: string;
    tdsAmount: number;
    tdsRate: number;
    paymentDate: string;
}

interface InvoiceRow {
    _id: string;
    invoiceNumber: string;
    grandTotalINR: number;
    totalGSTINR: number;
    paymentMode: string;
    customerName?: string;
    createdAt: string;
}

export default function AccountingScreen() {
    const selectedBranchId = useBranchStore((s) => s.selectedBranchId);
    const now = new Date();
    const [tab, setTab] = useState<CATab>('OVERVIEW');
    const [month, setMonth] = useState(now.getMonth() + 1);
    const [year, setYear] = useState(now.getFullYear());

    const [dashboard, setDashboard] = useState<CADashboard | null>(null);
    const [pnl, setPnl] = useState<PnLData | null>(null);
    const [gstr1, setGstr1] = useState<GSTR1Data | null>(null);
    const [gstr3b, setGstr3b] = useState<GSTR3BData | null>(null);
    const [invoices, setInvoices] = useState<InvoiceRow[]>([]);
    const [expenses, setExpenses] = useState<ExpenseRow[]>([]);
    const [tdsLogs, setTdsLogs] = useState<TdsRow[]>([]);
    const [loading, setLoading] = useState(true);
    const [refreshing, setRefreshing] = useState(false);

    // Add Expense modal
    const [showExpModal, setShowExpModal] = useState(false);
    const [expCategory, setExpCategory] = useState('Rent');
    const [expAmount, setExpAmount] = useState('');
    const [expDesc, setExpDesc] = useState('');
    const [expGst, setExpGst] = useState(true);

    // Add TDS modal
    const [showTdsModal, setShowTdsModal] = useState(false);
    const [tdsVendor, setTdsVendor] = useState('');
    const [tdsSection, setTdsSection] = useState('194C');
    const [tdsAmount, setTdsAmount] = useState('');
    const [tdsRate, setTdsRate] = useState('2');
    const [saving, setSaving] = useState(false);

    const fetchAll = useCallback(async () => {
        try {
            const q = `month=${month}&year=${year}`;
            const [dashRes, pnlRes, g1Res, g3Res, invRes, expRes, tdsRes] =
                await Promise.all([
                    api<CADashboard>(Endpoints.ACCOUNTING_DASHBOARD).catch(() => null),
                    api<PnLData>(`${Endpoints.ACCOUNTING_PNL}?${q}`).catch(() => null),
                    api<GSTR1Data>(`${Endpoints.ACCOUNTING_GSTR1}?${q}`).catch(() => null),
                    api<GSTR3BData>(`${Endpoints.ACCOUNTING_GSTR3B}?${q}`).catch(() => null),
                    api<{ invoices: InvoiceRow[] }>(`${Endpoints.ACCOUNTING_INVOICES}?limit=40`).catch(
                        () => ({ invoices: [] }),
                    ),
                    api<ExpenseRow[]>(`${Endpoints.EXPENSES}?${q}`).catch(() => []),
                    api<TdsRow[]>(Endpoints.TDS).catch(() => []),
                ]);
            if (dashRes) setDashboard(dashRes);
            if (pnlRes) setPnl(pnlRes);
            if (g1Res) setGstr1(g1Res);
            if (g3Res) setGstr3b(g3Res);
            setInvoices(Array.isArray(invRes?.invoices) ? invRes.invoices : []);
            setExpenses(Array.isArray(expRes) ? expRes : []);
            setTdsLogs(Array.isArray(tdsRes) ? tdsRes : []);
        } finally {
            setLoading(false);
        }
    }, [month, year]);

    useEffect(() => {
        fetchAll();
    }, [selectedBranchId, fetchAll]);

    const onRefresh = async () => {
        setRefreshing(true);
        await fetchAll();
        setRefreshing(false);
    };

    const shiftMonth = (delta: number) => {
        let nextM = month + delta;
        let nextY = year;
        if (nextM < 1) {
            nextM = 12;
            nextY -= 1;
        } else if (nextM > 12) {
            nextM = 1;
            nextY += 1;
        }
        setMonth(nextM);
        setYear(nextY);
    };

    const monthName = new Date(year, month - 1, 1).toLocaleDateString('en-IN', {
        month: 'short',
        year: 'numeric',
    });

    const handleAddExpense = async () => {
        const amt = Number(expAmount);
        if (!expCategory.trim() || !Number.isFinite(amt) || amt <= 0) {
            Alert.alert('Invalid Input', 'Category and positive amount are required.');
            return;
        }
        setSaving(true);
        try {
            await api(Endpoints.EXPENSES, {
                method: 'POST',
                body: {
                    category: expCategory.trim(),
                    amount: amt,
                    isGstEligible: expGst,
                    description: expDesc.trim() || undefined,
                },
            });
            ReactNativeHapticFeedback.trigger('notificationSuccess');
            setShowExpModal(false);
            setExpAmount('');
            setExpDesc('');
            fetchAll();
        } catch (err: any) {
            Alert.alert('Failed', err?.message || 'Could not save expense');
        } finally {
            setSaving(false);
        }
    };

    const handleAddTds = async () => {
        const amt = Number(tdsAmount);
        if (!tdsVendor.trim() || !Number.isFinite(amt) || amt <= 0) {
            Alert.alert('Invalid Input', 'Vendor name and positive TDS amount are required.');
            return;
        }
        setSaving(true);
        try {
            await api(Endpoints.TDS, {
                method: 'POST',
                body: {
                    vendorName: tdsVendor.trim(),
                    section: tdsSection.trim() || '194C',
                    tdsAmount: amt,
                    tdsRate: Number(tdsRate) || 2,
                },
            });
            ReactNativeHapticFeedback.trigger('notificationSuccess');
            setShowTdsModal(false);
            setTdsVendor('');
            setTdsAmount('');
            fetchAll();
        } catch (err: any) {
            Alert.alert('Failed', err?.message || 'Could not record TDS');
        } finally {
            setSaving(false);
        }
    };

    return (
        <View style={styles.container}>
            {/* Top Tabs + Period Picker */}
            <View style={styles.topPanel}>
                <ScrollView
                    horizontal
                    showsHorizontalScrollIndicator={false}
                    contentContainerStyle={styles.tabRow}
                >
                    {(
                        [
                            { k: 'OVERVIEW', label: 'CA Home' },
                            { k: 'PNL', label: 'P&L Statement' },
                            { k: 'GST', label: 'GSTR-1 & 3B' },
                            { k: 'INVOICES', label: 'Invoices' },
                            { k: 'EXPENSES', label: 'Expenses & TDS' },
                        ] as { k: CATab; label: string }[]
                    ).map((t) => (
                        <TouchableOpacity
                            key={t.k}
                            style={[styles.tabPill, tab === t.k && styles.tabPillActive]}
                            onPress={() => setTab(t.k)}
                        >
                            <Text
                                style={[
                                    styles.tabText,
                                    tab === t.k && styles.tabTextActive,
                                ]}
                            >
                                {t.label}
                            </Text>
                        </TouchableOpacity>
                    ))}
                </ScrollView>

                <View style={styles.monthBar}>
                    <TouchableOpacity onPress={() => shiftMonth(-1)} style={styles.monthStep}>
                        <Text style={styles.monthStepText}>‹ Prev</Text>
                    </TouchableOpacity>
                    <Text style={styles.monthTitle}>{monthName}</Text>
                    <TouchableOpacity onPress={() => shiftMonth(1)} style={styles.monthStep}>
                        <Text style={styles.monthStepText}>Next ›</Text>
                    </TouchableOpacity>
                </View>
            </View>

            <ScrollView
                contentContainerStyle={styles.scroll}
                refreshControl={
                    <RefreshControl
                        refreshing={refreshing || loading}
                        onRefresh={onRefresh}
                        tintColor={Colors.saffron}
                    />
                }
            >
                {tab === 'OVERVIEW' && (
                    <>
                        <View style={styles.heroCard}>
                            <Text style={styles.heroLabel}>Month-to-Date Revenue</Text>
                            <Text style={styles.heroVal}>
                                {inrFormat(dashboard?.metrics?.totalRevenueThisMonth || 0)}
                            </Text>
                            <Text style={styles.heroSub}>
                                GST Liability: {inrFormat(dashboard?.metrics?.totalGstLiability || 0)} ·{' '}
                                {(dashboard?.metrics?.vsLastMonth ?? 0) >= 0 ? '+' : ''}
                                {dashboard?.metrics?.vsLastMonth ?? 0}% vs last month
                            </Text>
                        </View>

                        <View style={styles.card}>
                            <Text style={styles.sectionTitle}>Filing Deadlines</Text>
                            <View style={styles.row}>
                                <Text style={styles.rowLabel}>GSTR-1 Filing</Text>
                                <Text style={styles.rowVal}>
                                    {dashboard?.deadlines?.gstr1?.daysLeft ?? 0} days left
                                </Text>
                            </View>
                            <View style={[styles.row, { borderBottomWidth: 0 }]}>
                                <Text style={styles.rowLabel}>GSTR-3B Payment</Text>
                                <Text style={styles.rowVal}>
                                    {dashboard?.deadlines?.gstr3b?.daysLeft ?? 0} days left
                                </Text>
                            </View>
                        </View>
                    </>
                )}

                {tab === 'PNL' && (
                    <View style={styles.card}>
                        <Text style={styles.sectionTitle}>Profit & Loss ({monthName})</Text>
                        {!pnl ? (
                            <Text style={styles.emptyText}>No P&L entries for this period.</Text>
                        ) : (
                            <>
                                <View style={styles.row}>
                                    <Text style={styles.rowLabel}>Dine-In & Takeaway</Text>
                                    <Text style={styles.rowVal}>
                                        {inrFormat(pnl.revenue?.dineIn || 0)}
                                    </Text>
                                </View>
                                <View style={styles.row}>
                                    <Text style={styles.rowLabel}>Online Delivery</Text>
                                    <Text style={styles.rowVal}>
                                        {inrFormat(pnl.revenue?.online || 0)}
                                    </Text>
                                </View>
                                <View style={styles.row}>
                                    <Text style={styles.rowLabel}>
                                        COGS {pnl.cogs?.isEstimated ? '(Est. 30%)' : ''}
                                    </Text>
                                    <Text style={[styles.rowVal, { color: Colors.error }]}>
                                        −{inrFormat(pnl.cogs?.rawMaterials || 0)}
                                    </Text>
                                </View>
                                <View style={styles.row}>
                                    <Text style={styles.rowLabel}>
                                        Gross Profit ({(pnl.cogs?.grossMargin || 0).toFixed(1)}%)
                                    </Text>
                                    <Text style={styles.rowVal}>
                                        {inrFormat(pnl.cogs?.grossProfit || 0)}
                                    </Text>
                                </View>
                                <View style={styles.row}>
                                    <Text style={styles.rowLabel}>Total Operating Expenses</Text>
                                    <Text style={[styles.rowVal, { color: Colors.error }]}>
                                        −{inrFormat(pnl.opex?.total || 0)}
                                    </Text>
                                </View>
                                <View style={[styles.row, { borderBottomWidth: 0 }]}>
                                    <Text style={styles.ebitdaLabel}>Net EBITDA</Text>
                                    <Text
                                        style={[
                                            styles.ebitdaVal,
                                            {
                                                color:
                                                    (pnl.ebitda || 0) >= 0
                                                        ? Colors.success
                                                        : Colors.error,
                                            },
                                        ]}
                                    >
                                        {inrFormat(pnl.ebitda || 0)}
                                    </Text>
                                </View>
                            </>
                        )}
                    </View>
                )}

                {tab === 'GST' && (
                    <>
                        <View style={styles.card}>
                            <Text style={styles.sectionTitle}>GSTR-3B Summary ({monthName})</Text>
                            <View style={styles.row}>
                                <Text style={styles.rowLabel}>Output GST (Sales)</Text>
                                <Text style={styles.rowVal}>
                                    {inrFormat(gstr3b?.table3_1?.outwardTaxable || 0)}
                                </Text>
                            </View>
                            <View style={styles.row}>
                                <Text style={styles.rowLabel}>Eligible Input Tax Credit (ITC)</Text>
                                <Text style={[styles.rowVal, { color: Colors.success }]}>
                                    −{inrFormat(gstr3b?.table4_ITC?.eligibleITC || 0)}
                                </Text>
                            </View>
                            <View style={[styles.row, { borderBottomWidth: 0 }]}>
                                <Text style={styles.ebitdaLabel}>Net GST Payable</Text>
                                <Text style={styles.ebitdaVal}>
                                    {inrFormat(gstr3b?.netLiability || 0)}
                                </Text>
                            </View>
                        </View>

                        <View style={styles.card}>
                            <Text style={styles.sectionTitle}>GSTR-1 B2C Slab Summary</Text>
                            <Text style={styles.metaLine}>
                                Invoices: {gstr1?.docs?.totalCount || 0} ({gstr1?.docs?.fromCount || '-'} to{' '}
                                {gstr1?.docs?.toCount || '-'})
                            </Text>
                            {Object.entries(gstr1?.b2c || {}).map(([slab, val]) => (
                                <View key={slab} style={styles.row}>
                                    <Text style={styles.rowLabel}>
                                        {slab} · Taxable {shortInr(val.taxable)}
                                    </Text>
                                    <Text style={styles.rowVal}>
                                        {inrFormat((val.cgst || 0) + (val.sgst || 0))}
                                    </Text>
                                </View>
                            ))}
                        </View>
                    </>
                )}

                {tab === 'INVOICES' && (
                    <View style={styles.card}>
                        <Text style={styles.sectionTitle}>Invoice Register ({invoices.length})</Text>
                        {invoices.length === 0 ? (
                            <Text style={styles.emptyText}>No invoices found for this month.</Text>
                        ) : (
                            invoices.map((inv, idx) => (
                                <View
                                    key={inv._id}
                                    style={[
                                        styles.row,
                                        idx === invoices.length - 1 && { borderBottomWidth: 0 },
                                    ]}
                                >
                                    <View>
                                        <Text style={styles.invTitle}>#{inv.invoiceNumber}</Text>
                                        <Text style={styles.metaLine}>
                                            {inv.customerName || 'Guest'} · {inv.paymentMode} ·{' '}
                                            {new Date(inv.createdAt).toLocaleDateString('en-IN')}
                                        </Text>
                                    </View>
                                    <Text style={styles.rowVal}>
                                        {inrFormat(Number(inv.grandTotalINR) || 0)}
                                    </Text>
                                </View>
                            ))
                        )}
                    </View>
                )}

                {tab === 'EXPENSES' && (
                    <>
                        <View style={styles.card}>
                            <View style={styles.cardHeaderRow}>
                                <Text style={styles.sectionTitle}>Expenses ({monthName})</Text>
                                <TouchableOpacity
                                    style={styles.smallAddBtn}
                                    onPress={() => setShowExpModal(true)}
                                >
                                    <Text style={styles.smallAddText}>+ Expense</Text>
                                </TouchableOpacity>
                            </View>
                            {expenses.length === 0 ? (
                                <Text style={styles.emptyText}>No expenses recorded.</Text>
                            ) : (
                                expenses.map((ex, idx) => (
                                    <View
                                        key={ex._id}
                                        style={[
                                            styles.row,
                                            idx === expenses.length - 1 && {
                                                borderBottomWidth: 0,
                                            },
                                        ]}
                                    >
                                        <View style={{ flex: 1 }}>
                                            <Text style={styles.invTitle}>{ex.category}</Text>
                                            <Text style={styles.metaLine}>
                                                {ex.description ||
                                                    new Date(ex.date).toLocaleDateString('en-IN')}
                                            </Text>
                                        </View>
                                        <Text style={styles.rowVal}>
                                            {inrFormat(Number(ex.amount) || 0)}
                                        </Text>
                                    </View>
                                ))
                            )}
                        </View>

                        <View style={styles.card}>
                            <View style={styles.cardHeaderRow}>
                                <Text style={styles.sectionTitle}>TDS Compliance Register</Text>
                                <TouchableOpacity
                                    style={styles.smallAddBtn}
                                    onPress={() => setShowTdsModal(true)}
                                >
                                    <Text style={styles.smallAddText}>+ TDS</Text>
                                </TouchableOpacity>
                            </View>
                            {tdsLogs.length === 0 ? (
                                <Text style={styles.emptyText}>No TDS deductions logged.</Text>
                            ) : (
                                tdsLogs.map((t, idx) => (
                                    <View
                                        key={t._id}
                                        style={[
                                            styles.row,
                                            idx === tdsLogs.length - 1 && { borderBottomWidth: 0 },
                                        ]}
                                    >
                                        <View>
                                            <Text style={styles.invTitle}>{t.vendorName}</Text>
                                            <Text style={styles.metaLine}>
                                                Sec {t.section} · {t.tdsRate}%
                                            </Text>
                                        </View>
                                        <Text style={styles.rowVal}>
                                            {inrFormat(Number(t.tdsAmount) || 0)}
                                        </Text>
                                    </View>
                                ))
                            )}
                        </View>
                    </>
                )}
            </ScrollView>

            {/* Add Expense Modal */}
            <Modal
                visible={showExpModal}
                transparent
                animationType="slide"
                onRequestClose={() => setShowExpModal(false)}
            >
                <KeyboardAvoidingView
                    style={styles.modalOverlay}
                    behavior={Platform.OS === 'ios' ? 'padding' : undefined}
                >
                    <TouchableOpacity
                        style={styles.modalBackdrop}
                        activeOpacity={1}
                        onPress={() => setShowExpModal(false)}
                    />
                    <View style={styles.sheet}>
                        <View style={styles.handle} />
                        <Text style={styles.sheetTitle}>Record Operating Expense</Text>
                        <TextInput
                            style={styles.input}
                            placeholder="Category (Rent, Utilities, Staff Salaries...)"
                            placeholderTextColor={Colors.textMuted}
                            value={expCategory}
                            onChangeText={setExpCategory}
                        />
                        <TextInput
                            style={styles.input}
                            placeholder={`Amount (${getMobileCurrencySymbol().trim()}) *`}
                            placeholderTextColor={Colors.textMuted}
                            keyboardType="decimal-pad"
                            value={expAmount}
                            onChangeText={setExpAmount}
                        />
                        <TextInput
                            style={styles.input}
                            placeholder="Description / Bill Reference"
                            placeholderTextColor={Colors.textMuted}
                            value={expDesc}
                            onChangeText={setExpDesc}
                        />
                        <TouchableOpacity
                            style={styles.toggleRow}
                            onPress={() => setExpGst((v) => !v)}
                        >
                            <Text style={styles.toggleText}>
                                {expGst ? '☑' : '☐'} GST Input Credit Eligible
                            </Text>
                        </TouchableOpacity>
                        <TouchableOpacity
                            style={styles.saveBtn}
                            onPress={handleAddExpense}
                            disabled={saving}
                        >
                            {saving ? (
                                <ActivityIndicator color={Colors.white} />
                            ) : (
                                <Text style={styles.saveBtnText}>Save Expense</Text>
                            )}
                        </TouchableOpacity>
                    </View>
                </KeyboardAvoidingView>
            </Modal>

            {/* Add TDS Modal */}
            <Modal
                visible={showTdsModal}
                transparent
                animationType="slide"
                onRequestClose={() => setShowTdsModal(false)}
            >
                <KeyboardAvoidingView
                    style={styles.modalOverlay}
                    behavior={Platform.OS === 'ios' ? 'padding' : undefined}
                >
                    <TouchableOpacity
                        style={styles.modalBackdrop}
                        activeOpacity={1}
                        onPress={() => setShowTdsModal(false)}
                    />
                    <View style={styles.sheet}>
                        <View style={styles.handle} />
                        <Text style={styles.sheetTitle}>Log TDS Deduction</Text>
                        <TextInput
                            style={styles.input}
                            placeholder="Vendor Name *"
                            placeholderTextColor={Colors.textMuted}
                            value={tdsVendor}
                            onChangeText={setTdsVendor}
                        />
                        <View style={{ flexDirection: 'row', gap: Spacing.sm }}>
                            <TextInput
                                style={[styles.input, { flex: 1 }]}
                                placeholder="Section (194C, 194J)"
                                placeholderTextColor={Colors.textMuted}
                                value={tdsSection}
                                onChangeText={setTdsSection}
                            />
                            <TextInput
                                style={[styles.input, { width: 90 }]}
                                placeholder="Rate %"
                                placeholderTextColor={Colors.textMuted}
                                keyboardType="decimal-pad"
                                value={tdsRate}
                                onChangeText={setTdsRate}
                            />
                        </View>
                        <TextInput
                            style={styles.input}
                            placeholder={`Withholding / TDS Amount (${getMobileCurrencySymbol().trim()}) *`}
                            placeholderTextColor={Colors.textMuted}
                            keyboardType="decimal-pad"
                            value={tdsAmount}
                            onChangeText={setTdsAmount}
                        />
                        <TouchableOpacity
                            style={styles.saveBtn}
                            onPress={handleAddTds}
                            disabled={saving}
                        >
                            {saving ? (
                                <ActivityIndicator color={Colors.white} />
                            ) : (
                                <Text style={styles.saveBtnText}>Record TDS</Text>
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
    topPanel: {
        backgroundColor: Colors.white,
        padding: Spacing.md,
        borderBottomWidth: StyleSheet.hairlineWidth,
        borderBottomColor: Colors.borderLight,
        gap: Spacing.sm,
    },
    tabRow: { gap: Spacing.xs },
    tabPill: {
        paddingHorizontal: 14,
        paddingVertical: 8,
        borderRadius: Radius.full,
        backgroundColor: Colors.gray100,
    },
    tabPillActive: { backgroundColor: Colors.maroon },
    tabText: { fontSize: FontSize.xs, fontWeight: '700', color: Colors.textSecondary },
    tabTextActive: { color: Colors.white },
    monthBar: {
        flexDirection: 'row',
        justifyContent: 'space-between',
        alignItems: 'center',
        backgroundColor: Colors.gray50,
        borderRadius: Radius.lg,
        paddingHorizontal: Spacing.sm,
        paddingVertical: 6,
    },
    monthStep: { paddingHorizontal: 10, paddingVertical: 4 },
    monthStepText: { fontSize: FontSize.xs, fontWeight: '700', color: Colors.saffronDark },
    monthTitle: { fontSize: FontSize.sm, fontWeight: '800', color: Colors.textPrimary },
    scroll: { padding: Spacing.lg, gap: Spacing.md },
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
    card: {
        backgroundColor: Colors.white,
        borderRadius: Radius.xl,
        padding: Spacing.lg,
        borderWidth: 1,
        borderColor: Colors.borderLight,
        ...Shadows.card,
    },
    cardHeaderRow: {
        flexDirection: 'row',
        justifyContent: 'space-between',
        alignItems: 'center',
        marginBottom: Spacing.sm,
    },
    sectionTitle: {
        fontSize: FontSize.base,
        fontWeight: '700',
        color: Colors.textPrimary,
        marginBottom: Spacing.xs,
    },
    smallAddBtn: {
        backgroundColor: Colors.saffron,
        paddingHorizontal: 12,
        paddingVertical: 6,
        borderRadius: Radius.full,
    },
    smallAddText: { color: Colors.white, fontSize: FontSize.xs, fontWeight: '700' },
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
    ebitdaLabel: { fontSize: FontSize.base, fontWeight: '800', color: Colors.textPrimary },
    ebitdaVal: {
        fontSize: FontSize.lg,
        fontWeight: '800',
        color: Colors.textPrimary,
        fontVariant: ['tabular-nums'],
    },
    invTitle: { fontSize: FontSize.sm, fontWeight: '700', color: Colors.textPrimary },
    metaLine: { fontSize: FontSize.xs, color: Colors.textMuted, marginBottom: 4 },
    emptyText: { fontSize: FontSize.sm, color: Colors.textMuted, textAlign: 'center', padding: 14 },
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
    input: {
        backgroundColor: Colors.gray100,
        borderRadius: Radius.lg,
        paddingHorizontal: Spacing.md,
        paddingVertical: 12,
        fontSize: FontSize.sm,
        color: Colors.textPrimary,
    },
    toggleRow: { paddingVertical: 6 },
    toggleText: { fontSize: FontSize.sm, fontWeight: '600', color: Colors.textPrimary },
    saveBtn: {
        backgroundColor: Colors.saffron,
        borderRadius: Radius.lg,
        paddingVertical: Spacing.lg,
        alignItems: 'center',
        marginTop: Spacing.sm,
    },
    saveBtnText: { color: Colors.white, fontWeight: '800', fontSize: FontSize.base },
});
