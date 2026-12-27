import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
    ActivityIndicator,
    RefreshControl,
    ScrollView,
    StyleSheet,
    Text,
    TouchableOpacity,
    View,
} from 'react-native';
import ReactNativeHapticFeedback from 'react-native-haptic-feedback';
import { Endpoints } from '../../constants/api';
import { SocketEvents } from '../../constants/socketEvents';
import { Colors, FontSize, Radius, Spacing } from '../../constants/theme';
import { AppleColors, AppleRadius, AppleShadows } from '../../constants/appleTheme';
import { useSidebar } from '../../context/SidebarContext';
import { useInventory } from '../../hooks/useInventory';
import { api } from '../../services/api';
import { onSocketEvent } from '../../services/socket';
import { useBranchStore } from '../../store/branchStore';
import { useStaffStore } from '../../store/staffStore';
import { KOT } from '../../types';
import { inrFormat, shortInr, timeAgo } from '../../utils/formatters';
import NewBillModal from '../../components/NewBillModal';

interface RecentInvoice {
    invoiceNumber: string;
    tableNumber: string;
    waiterName?: string;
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
    hourlyData?: Array<{ hour: number; label: string; orders: number; revenue: number }>;
    paymentModeSplit?: Array<{ mode: string; count: number; amount: number }>;
    agingBuckets?: { fresh: number; moderate: number; long: number; critical: number };
    recentInvoices?: RecentInvoice[];
}

interface BookingItem {
    _id: string;
    customerName: string;
    date: string;
    time: string;
    guests?: number;
    status: string;
}

interface EodSummary {
    date: string;
    totalOrders: number;
    totalRevenue: number;
    cashCollected: number;
    cardCollected: number;
    upiCollected: number;
    invoices?: Array<{ invoiceNumber: string; grandTotal: number; mode: string }>;
}

interface ActiveOrderSummary {
    _id: string;
    status: string;
    totalAmountINR?: number;
}

type ChartRange = '7D' | 'HOURLY';

function getISTTodayISO(): string {
    return new Date(Date.now() + 5.5 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

function getServicePeriod(): string {
    const h = new Date().getHours();
    if (h < 11) return 'MORNING PREP';
    if (h < 15) return 'LUNCH SERVICE';
    if (h < 18) return 'AFTERNOON';
    if (h < 23) return 'DINNER SERVICE';
    return 'LATE SERVICE';
}

function formatHeaderDate(): string {
    return new Date()
        .toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' })
        .toUpperCase();
}

function formatSyncTime(date: Date | null): string {
    if (!date) return 'Syncing';
    return date.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: false });
}

function shortDayLabel(iso: string): string {
    const d = new Date(iso);
    if (isNaN(d.getTime())) return iso.slice(-2);
    return d.toLocaleDateString('en-US', { weekday: 'short' }).slice(0, 2);
}

function normalizeModeLabel(mode: string): { label: string; color: string } {
    const upper = (mode || '').toUpperCase();
    if (upper.includes('UPI')) return { label: 'UPI', color: '#7C3AED' };
    if (upper.includes('CARD')) return { label: 'Card', color: '#2563EB' };
    if (upper.includes('CASH')) return { label: 'Cash', color: '#16A34A' };
    return { label: upper || 'Other', color: '#64748B' };
}

function hapticTap() {
    ReactNativeHapticFeedback.trigger('impactLight', {
        enableVibrateFallback: false,
        ignoreAndroidSystemSettings: false,
    });
}

// ─── Crisp Geometric Micro-Icons (Zero Emojis) ───────────────────────────────

function QuickGlyph({ kind }: { kind: 'pos' | 'tables' | 'kds' | 'bookings' | 'eod' | 'ai' }) {
    if (kind === 'pos') {
        return (
            <View style={styles.plusWrap}>
                <View style={styles.plusH} />
                <View style={styles.plusV} />
            </View>
        );
    }
    if (kind === 'tables') {
        return (
            <View style={[styles.glyphBox, { backgroundColor: AppleColors.skyBg }]}>
                <View style={styles.gridRow}>
                    <View style={styles.gridCell} />
                    <View style={styles.gridCell} />
                </View>
                <View style={styles.gridRow}>
                    <View style={styles.gridCell} />
                    <View style={[styles.gridCell, { backgroundColor: AppleColors.blueVibrant }]} />
                </View>
            </View>
        );
    }
    if (kind === 'kds') {
        return (
            <View style={[styles.glyphBox, { backgroundColor: AppleColors.peachBg }]}>
                <View style={styles.kdsBarTop} />
                <View style={styles.kdsBarBot} />
            </View>
        );
    }
    if (kind === 'bookings') {
        return (
            <View style={[styles.glyphBox, { backgroundColor: AppleColors.violetBg }]}>
                <View style={styles.calTop} />
                <View style={styles.calBody} />
            </View>
        );
    }
    if (kind === 'eod') {
        return (
            <View style={[styles.glyphBox, { backgroundColor: AppleColors.mintBg }]}>
                <View style={[styles.ledgerLine, { width: 14 }]} />
                <View style={[styles.ledgerLine, { width: 9 }]} />
                <View style={[styles.ledgerLine, { width: 14 }]} />
            </View>
        );
    }
    return (
        <View style={[styles.glyphBox, { backgroundColor: AppleColors.roseBg }]}>
            <View style={styles.diamond} />
        </View>
    );
}

// ─── Main Screen ─────────────────────────────────────────────────────────────

export default function DashboardScreen() {
    const { navigateTo } = useSidebar();
    const { selectedBranchId, branches, fetchBranches } = useBranchStore();
    const { lowStockItems, refreshInventory } = useInventory();
    const attendanceSummary = useStaffStore((s) => s.attendanceSummary);
    const staffList = useStaffStore((s) => s.staff);
    const fetchTodayAttendance = useStaffStore((s) => s.fetchTodayAttendance);
    const fetchStaff = useStaffStore((s) => s.fetchStaff);

    const [data, setData] = useState<DashboardData | null>(null);
    const [live, setLive] = useState<LiveActivityData | null>(null);
    const [eod, setEod] = useState<EodSummary | null>(null);
    const [trend, setTrend] = useState<TrendPoint[]>([]);
    const [activeOrdersList, setActiveOrdersList] = useState<ActiveOrderSummary[]>([]);
    const [kots, setKots] = useState<KOT[]>([]);
    const [bookings, setBookings] = useState<BookingItem[]>([]);
    const [chartRange, setChartRange] = useState<ChartRange>('7D');
    const [selectedBarIdx, setSelectedBarIdx] = useState<number | null>(null);
    const [newBillVisible, setNewBillVisible] = useState(false);
    const [lastSyncedAt, setLastSyncedAt] = useState<Date | null>(null);
    const [loading, setLoading] = useState(true);
    const [refreshing, setRefreshing] = useState(false);
    const [error, setError] = useState<string | null>(null);

    const socketTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

    const fetchDashboard = useCallback(async () => {
        try {
            setError(null);
            const istToday = getISTTodayISO();
            const [dashRes, trendRes, liveRes, eodRes, ordersRes, kotRes, bookingRes] = await Promise.allSettled([
                api<DashboardData>(Endpoints.ANALYTICS_DASHBOARD),
                api<TrendPoint[]>(Endpoints.ANALYTICS_REVENUE_TREND),
                api<LiveActivityData>(Endpoints.ANALYTICS_LIVE_ACTIVITY),
                api<EodSummary>(`${Endpoints.BILLING_EOD}?date=${istToday}`),
                api<ActiveOrderSummary[]>(Endpoints.ORDERS_ACTIVE),
                api<KOT[]>(Endpoints.KOT_ACTIVE),
                api<BookingItem[]>(Endpoints.BOOKINGS),
            ]);

            if (dashRes.status === 'fulfilled') {
                setData(dashRes.value);
            } else if (liveRes.status !== 'fulfilled' && eodRes.status !== 'fulfilled') {
                setError(dashRes.reason?.message || 'Failed to load dashboard');
            }

            if (trendRes.status === 'fulfilled') {
                setTrend(Array.isArray(trendRes.value) ? trendRes.value : []);
            }
            if (liveRes.status === 'fulfilled') {
                setLive(liveRes.value);
            }
            if (eodRes.status === 'fulfilled') {
                setEod(eodRes.value);
            }
            if (ordersRes.status === 'fulfilled') {
                setActiveOrdersList(Array.isArray(ordersRes.value) ? ordersRes.value : []);
            }
            if (kotRes.status === 'fulfilled') {
                setKots(Array.isArray(kotRes.value) ? kotRes.value : []);
            }
            if (bookingRes.status === 'fulfilled') {
                setBookings(Array.isArray(bookingRes.value) ? bookingRes.value : []);
            }

            setLastSyncedAt(new Date());
        } catch (err: any) {
            setError(err?.message || 'Failed to load dashboard');
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => {
        fetchBranches();
        fetchTodayAttendance();
        if (staffList.length === 0) {
            fetchStaff();
        }
    }, []);

    useEffect(() => {
        setSelectedBarIdx(null);
        fetchDashboard();
        fetchTodayAttendance();
    }, [selectedBranchId, fetchDashboard, fetchTodayAttendance]);

    // Real-time socket updates with clean 600ms debounce
    useEffect(() => {
        const scheduleRefresh = () => {
            if (socketTimerRef.current) clearTimeout(socketTimerRef.current);
            socketTimerRef.current = setTimeout(() => {
                fetchDashboard();
            }, 600);
        };

        const unsubs = [
            onSocketEvent(SocketEvents.ORDER_UPDATE, scheduleRefresh),
            onSocketEvent(SocketEvents.BILL_REQUESTED, scheduleRefresh),
            onSocketEvent(SocketEvents.KOT_CREATED, scheduleRefresh),
            onSocketEvent(SocketEvents.KOT_UPDATE, scheduleRefresh),
            onSocketEvent(SocketEvents.TABLE_UPDATE, scheduleRefresh),
            onSocketEvent(SocketEvents.DELIVERY_ORDER_PLACED, scheduleRefresh),
        ];

        return () => {
            if (socketTimerRef.current) clearTimeout(socketTimerRef.current);
            unsubs.forEach((u) => u());
        };
    }, [fetchDashboard]);

    const onRefresh = async () => {
        hapticTap();
        setRefreshing(true);
        await Promise.allSettled([
            fetchDashboard(),
            refreshInventory(),
            fetchBranches(),
            fetchTodayAttendance(),
        ]);
        setRefreshing(false);
    };

    // ─── Derived Metrics ─────────────────────────────────────────────────────
    // Prefer uncached live-activity / EOD endpoints over Redis-cached dashboard KPIs
    const todayRevenue = Math.max(live?.todayRevenue ?? 0, eod?.totalRevenue ?? 0, data?.todayRevenue ?? 0);
    const todayOrders = Math.max(live?.todayOrders ?? 0, eod?.totalOrders ?? 0, data?.todayOrders ?? 0);
    const avgOrderValue =
        todayOrders > 0
            ? Math.round(todayRevenue / todayOrders)
            : data?.avgOrderValue ?? live?.todayAvgBill ?? 0;
    const vsYesterday = data?.vsYesterday ?? 0;
    const isPositiveDelta = vsYesterday >= 0;

    const totalTables = live?.totalTables ?? data?.totalTables ?? 0;
    const occupiedTables = live?.occupiedTables ?? data?.occupiedTables ?? 0;
    const reservedTables = live?.reservedTables ?? 0;
    const availableTables =
        live?.availableTables ?? Math.max(0, totalTables - occupiedTables - reservedTables);
    const occupancyRate =
        totalTables > 0
            ? Math.round((occupiedTables / totalTables) * 100)
            : data?.occupancyRate ?? 0;

    const openTabOrders = useMemo(
        () => activeOrdersList.filter((o) => o.status === 'OPEN' || o.status === 'BILLED'),
        [activeOrdersList],
    );
    const activeOrdersCount = Math.max(
        live?.totalActiveOrders ?? 0,
        openTabOrders.length,
        data?.activeOrders ?? 0,
    );
    const liveTabValue = Math.max(
        live?.liveTabValue ?? 0,
        openTabOrders.reduce((s, o) => s + (Number(o.totalAmountINR) || 0), 0),
    );

    // Kitchen metrics from KOT_ACTIVE + aging buckets
    const activeKotStats = useMemo(() => {
        let pendingItems = 0;
        let preparingItems = 0;
        let readyItems = 0;
        for (const k of kots) {
            for (const item of k.items || []) {
                if (item.status === 'PENDING') pendingItems += item.quantity || 1;
                else if (item.status === 'PREPARING') preparingItems += item.quantity || 1;
                else if (item.status === 'READY') readyItems += item.quantity || 1;
            }
        }
        return {
            kotCount: kots.length,
            pendingItems,
            preparingItems,
            readyItems,
            inFlightItems: pendingItems + preparingItems,
        };
    }, [kots]);

    // Chart data (7-Day or Hourly)
    const chartPoints = useMemo(() => {
        if (chartRange === 'HOURLY') {
            const hourly = Array.isArray(live?.hourlyData) ? live!.hourlyData.slice(-8) : [];
            return hourly.map((h) => ({
                key: String(h.hour),
                label: h.label || `${h.hour}h`,
                revenue: Number(h.revenue) || 0,
                orders: Number(h.orders) || 0,
                fullLabel: h.label || `${h.hour}:00`,
            }));
        }
        return trend.map((t, idx) => {
            const isToday = idx === trend.length - 1;
            return {
                key: t.date || String(idx),
                label: shortDayLabel(t.date || ''),
                revenue: isToday ? Math.max(Number(t.revenue) || 0, todayRevenue) : Number(t.revenue) || 0,
                orders: isToday ? Math.max(Number(t.orders) || 0, todayOrders) : Number(t.orders) || 0,
                fullLabel: t.date
                    ? new Date(t.date).toLocaleDateString('en-IN', {
                          weekday: 'short',
                          day: 'numeric',
                          month: 'short',
                      })
                    : `Day ${idx + 1}`,
            };
        });
    }, [chartRange, trend, live?.hourlyData, todayRevenue, todayOrders]);

    const chartTotal = useMemo(
        () => chartPoints.reduce((sum, p) => sum + p.revenue, 0),
        [chartPoints],
    );
    const maxChartRevenue = useMemo(
        () => Math.max(...chartPoints.map((p) => p.revenue), 1),
        [chartPoints],
    );
    const peakPoint = useMemo(() => {
        if (chartPoints.length === 0) return null;
        return chartPoints.reduce((best, cur) => (cur.revenue > best.revenue ? cur : best), chartPoints[0]);
    }, [chartPoints]);

    const activeBarIdx =
        selectedBarIdx !== null && selectedBarIdx < chartPoints.length
            ? selectedBarIdx
            : chartPoints.length > 0
              ? chartPoints.length - 1
              : null;
    const focusedPoint = activeBarIdx !== null ? chartPoints[activeBarIdx] : null;

    // Payment Mode Split
    const paymentModes = useMemo(() => {
        const raw = live?.paymentModeSplit || [];
        const map: Record<string, { mode: string; label: string; color: string; amount: number; count: number }> = {
            UPI: { mode: 'UPI', label: 'UPI', color: '#7C3AED', amount: 0, count: 0 },
            CARD: { mode: 'CARD', label: 'Card', color: '#2563EB', amount: 0, count: 0 },
            CASH: { mode: 'CASH', label: 'Cash', color: '#16A34A', amount: 0, count: 0 },
        };
        for (const item of raw) {
            const norm = normalizeModeLabel(item.mode);
            const key = norm.label.toUpperCase();
            if (!map[key]) {
                map[key] = {
                    mode: item.mode,
                    label: norm.label,
                    color: norm.color,
                    amount: 0,
                    count: 0,
                };
            }
            map[key].amount += Number(item.amount) || 0;
            map[key].count += Number(item.count) || 0;
        }
        // Fallback to uncached EOD breakdown if live paymentModeSplit is empty
        if (raw.length === 0 && eod) {
            map.UPI.amount = Number(eod.upiCollected) || 0;
            map.CARD.amount = Number(eod.cardCollected) || 0;
            map.CASH.amount = Number(eod.cashCollected) || 0;
        }
        const list = Object.values(map);
        const total = list.reduce((s, m) => s + m.amount, 0);
        return { list, total };
    }, [live?.paymentModeSplit, eod]);

    // Today's Bookings
    const todayBookingsInfo = useMemo(() => {
        const todayStr = new Date().toISOString().slice(0, 10);
        const active = bookings.filter((b) => {
            const st = (b.status || '').toLowerCase();
            const isToday = !b.date || b.date.slice(0, 10) === todayStr;
            return isToday && st !== 'cancelled' && st !== 'completed';
        });
        active.sort((a, b) => (a.time || '').localeCompare(b.time || ''));
        return {
            count: active.length,
            next: active[0] || null,
        };
    }, [bookings]);

    // Staff Attendance
    const staffPresent =
        (attendanceSummary?.present || 0) +
        (attendanceSummary?.late || 0) +
        (attendanceSummary?.halfDay || 0);
    const staffTotal = attendanceSummary?.totalStaff ?? staffList.length;
    const staffPct = staffTotal > 0 ? Math.round((staffPresent / staffTotal) * 100) : 0;

    // Recent Invoices (prefer fresher liveInvoices over cached dashboard recentOrders)
    const recentInvoices: RecentInvoice[] = useMemo(() => {
        const liveList = (live?.recentInvoices || []).map((inv) => ({
            ...inv,
            tableNumber: inv.tableNumber || 'TAKEAWAY',
        }));
        const dashList = data?.recentOrders || [];
        if (liveList.length > 0 && liveList.length >= dashList.length) {
            return liveList;
        }
        if (dashList.length > 0) return dashList;
        if (eod?.invoices && eod.invoices.length > 0) {
            return [...eod.invoices].reverse().slice(0, 10).map((inv) => ({
                invoiceNumber: inv.invoiceNumber,
                tableNumber: 'DIRECT',
                grandTotal: inv.grandTotal,
                paymentMode: inv.mode,
                createdAt: new Date().toISOString(),
            }));
        }
        return [];
    }, [data?.recentOrders, live?.recentInvoices, eod?.invoices]);

    const activeBranchName =
        selectedBranchId === 'all'
            ? `${branches.length || 1} Outlets`
            : branches.find((b) => b.id === selectedBranchId)?.name || 'Outlet';

    return (
        <View style={styles.container}>
            <ScrollView
                contentContainerStyle={styles.scroll}
                showsVerticalScrollIndicator={false}
                refreshControl={
                    <RefreshControl
                        refreshing={refreshing}
                        onRefresh={onRefresh}
                        tintColor={AppleColors.blueVibrant}
                        colors={[AppleColors.blueVibrant]}
                    />
                }
            >
                {/* Apple Editorial Service Header & Live Sync Pill */}
                <View style={styles.contextStrip}>
                    <View style={{ flex: 1, paddingRight: 10 }}>
                        <Text style={styles.contextGreeting} numberOfLines={1}>
                            {getServicePeriod()}
                        </Text>
                        <Text style={styles.contextText} numberOfLines={1}>
                            {formatHeaderDate()} · {activeBranchName}
                        </Text>
                    </View>
                    <TouchableOpacity
                        style={styles.syncPill}
                        onPress={onRefresh}
                        activeOpacity={0.72}
                    >
                        <View
                            style={[
                                styles.liveHalo,
                                {
                                    backgroundColor: refreshing
                                        ? 'rgba(255, 149, 0, 0.24)'
                                        : AppleColors.greenRing,
                                },
                            ]}
                        >
                            <View
                                style={[
                                    styles.liveDot,
                                    {
                                        backgroundColor: refreshing
                                            ? AppleColors.amber
                                            : AppleColors.green,
                                    },
                                ]}
                            />
                        </View>
                        <Text style={styles.syncText}>
                            {refreshing ? 'Syncing…' : `Live · ${formatSyncTime(lastSyncedAt)}`}
                        </Text>
                    </TouchableOpacity>
                </View>

                {loading && !data && !live && !eod ? (
                    <View style={styles.loadingBox}>
                        <ActivityIndicator size="large" color={AppleColors.blueVibrant} />
                        <Text style={styles.loadingText}>Loading floor telemetry…</Text>
                    </View>
                ) : error && !data && !live ? (
                    <View style={styles.errorCard}>
                        <Text style={styles.errorTitle}>Unable to load dashboard</Text>
                        <Text style={styles.errorDesc}>{error}</Text>
                        <TouchableOpacity style={styles.retryBtn} onPress={onRefresh}>
                            <Text style={styles.retryText}>Try Again</Text>
                        </TouchableOpacity>
                    </View>
                ) : (
                    <>
                        {/* ── 1. Apple Blue Live Revenue Hero Card ───────────────── */}
                        <View style={styles.heroCard}>
                            <View style={styles.heroGlowArcOuter} />
                            <View style={styles.heroGlowArcInner} />

                            <View style={styles.heroTopRow}>
                                <View style={styles.heroGlassPill}>
                                    <View style={styles.heroLiveHalo}>
                                        <View style={styles.heroLiveDot} />
                                    </View>
                                    <Text style={styles.heroGlassText}>Live Today</Text>
                                </View>

                                <TouchableOpacity
                                    style={styles.heroPulseLink}
                                    onPress={() => {
                                        hapticTap();
                                        navigateTo('LiveAnalytics');
                                    }}
                                    activeOpacity={0.75}
                                >
                                    <Text style={styles.heroPulseLinkText}>Analytics →</Text>
                                </TouchableOpacity>
                            </View>

                            <View style={styles.heroFigureRow}>
                                <Text
                                    style={styles.heroAmount}
                                    numberOfLines={1}
                                    adjustsFontSizeToFit
                                >
                                    {inrFormat(todayRevenue)}
                                </Text>
                                <View
                                    style={[
                                        styles.deltaPill,
                                        {
                                            backgroundColor: isPositiveDelta
                                                ? 'rgba(52, 245, 122, 0.22)'
                                                : 'rgba(255, 69, 58, 0.26)',
                                        },
                                    ]}
                                >
                                    <Text
                                        style={[
                                            styles.deltaText,
                                            {
                                                color: isPositiveDelta ? '#D1FAE5' : '#FFE4E6',
                                            },
                                        ]}
                                    >
                                        {isPositiveDelta ? '↑' : '↓'} {Math.abs(vsYesterday)}% vs yday
                                    </Text>
                                </View>
                            </View>

                            <View style={styles.heroDivider} />

                            <View style={styles.heroSubGrid}>
                                <TouchableOpacity
                                    style={styles.heroSubCell}
                                    onPress={() => {
                                        hapticTap();
                                        navigateTo('AllOrders');
                                    }}
                                    activeOpacity={0.75}
                                >
                                    <Text style={styles.heroSubLabel}>Settled Bills</Text>
                                    <Text style={styles.heroSubValue}>{todayOrders}</Text>
                                </TouchableOpacity>

                                <View style={styles.heroSubSep} />

                                <View style={styles.heroSubCell}>
                                    <Text style={styles.heroSubLabel}>Avg Ticket</Text>
                                    <Text style={styles.heroSubValue}>
                                        {inrFormat(avgOrderValue)}
                                    </Text>
                                </View>

                                <View style={styles.heroSubSep} />

                                <TouchableOpacity
                                    style={styles.heroSubCell}
                                    onPress={() => {
                                        hapticTap();
                                        navigateTo('Orders');
                                    }}
                                    activeOpacity={0.75}
                                >
                                    <Text style={styles.heroSubLabel}>
                                        Open Tabs ({activeOrdersCount})
                                    </Text>
                                    <Text style={styles.heroSubValue}>
                                        {shortInr(liveTabValue)}
                                    </Text>
                                </TouchableOpacity>
                            </View>
                        </View>

                        {/* ── 2. Quick Operations Rail (Dashed Circle CTA + Pastel Squircles) ─ */}
                        <ScrollView
                            horizontal
                            showsHorizontalScrollIndicator={false}
                            contentContainerStyle={styles.quickRail}
                        >
                            {[
                                {
                                    key: 'DirectPOS',
                                    label: 'New Bill',
                                    glyph: 'pos' as const,
                                    badge: 0,
                                    isPrimaryDashed: true,
                                },
                                {
                                    key: 'Tables',
                                    label: 'Tables',
                                    glyph: 'tables' as const,
                                    badge: occupiedTables,
                                    isPrimaryDashed: false,
                                },
                                {
                                    key: 'KDS',
                                    label: 'Kitchen',
                                    glyph: 'kds' as const,
                                    badge: activeKotStats.kotCount,
                                    isPrimaryDashed: false,
                                },
                                {
                                    key: 'Bookings',
                                    label: 'Bookings',
                                    glyph: 'bookings' as const,
                                    badge: todayBookingsInfo.count,
                                    isPrimaryDashed: false,
                                },
                                {
                                    key: 'EODReport',
                                    label: 'EOD Close',
                                    glyph: 'eod' as const,
                                    badge: 0,
                                    isPrimaryDashed: false,
                                },
                                {
                                    key: 'AIChat',
                                    label: 'Ask AI',
                                    glyph: 'ai' as const,
                                    badge: 0,
                                    isPrimaryDashed: false,
                                },
                            ].map((action) => (
                                <TouchableOpacity
                                    key={action.key}
                                    style={styles.quickTileItem}
                                    onPress={() => {
                                        hapticTap();
                                        if (action.key === 'DirectPOS') {
                                            setNewBillVisible(true);
                                        } else {
                                            navigateTo(action.key);
                                        }
                                    }}
                                    activeOpacity={0.75}
                                >
                                    <View
                                        style={[
                                            styles.quickTileCircle,
                                            action.isPrimaryDashed && styles.quickTileDashed,
                                        ]}
                                    >
                                        <QuickGlyph kind={action.glyph} />
                                        {action.badge > 0 && (
                                            <View style={styles.quickBadge}>
                                                <Text style={styles.quickBadgeText}>
                                                    {action.badge}
                                                </Text>
                                            </View>
                                        )}
                                    </View>
                                    <Text
                                        style={[
                                            styles.quickLabel,
                                            action.isPrimaryDashed && styles.quickLabelMuted,
                                        ]}
                                        numberOfLines={1}
                                    >
                                        {action.label}
                                    </Text>
                                </TouchableOpacity>
                            ))}
                        </ScrollView>

                        {/* ── 3. Floor Occupancy & Kitchen Queue Pair ────────────── */}
                        <View style={styles.pairRow}>
                            {/* Floor Occupancy */}
                            <TouchableOpacity
                                style={styles.halfCard}
                                onPress={() => {
                                    hapticTap();
                                    navigateTo('Tables');
                                }}
                                activeOpacity={0.8}
                            >
                                <View style={styles.cardTopRow}>
                                    <Text style={styles.cardEyebrow}>FLOOR</Text>
                                    <Text style={styles.cardChevron}>→</Text>
                                </View>
                                <View style={styles.metricLine}>
                                    <Text style={styles.halfMetric}>{occupancyRate}%</Text>
                                    <Text style={styles.halfMetricSub}>
                                        {occupiedTables}/{totalTables}
                                    </Text>
                                </View>

                                {/* 3-segment capacity bar */}
                                <View style={styles.capacityTrack}>
                                    {totalTables > 0 ? (
                                        <>
                                            {occupiedTables > 0 && (
                                                <View
                                                    style={[
                                                        styles.capacitySeg,
                                                        {
                                                            flex: occupiedTables,
                                                            backgroundColor: AppleColors.blueVibrant,
                                                        },
                                                    ]}
                                                />
                                            )}
                                            {reservedTables > 0 && (
                                                <View
                                                    style={[
                                                        styles.capacitySeg,
                                                        {
                                                            flex: reservedTables,
                                                            backgroundColor: AppleColors.violetInk,
                                                        },
                                                    ]}
                                                />
                                            )}
                                            {availableTables > 0 && (
                                                <View
                                                    style={[
                                                        styles.capacitySeg,
                                                        {
                                                            flex: availableTables,
                                                            backgroundColor: '#E5E7EB',
                                                        },
                                                    ]}
                                                />
                                            )}
                                        </>
                                    ) : (
                                        <View
                                            style={[
                                                styles.capacitySeg,
                                                { flex: 1, backgroundColor: '#E5E7EB' },
                                            ]}
                                        />
                                    )}
                                </View>

                                <Text style={styles.halfFoot} numberOfLines={1}>
                                    {totalTables > 0
                                        ? `${availableTables} open · ${reservedTables} reserved`
                                        : 'No tables configured'}
                                </Text>
                            </TouchableOpacity>

                            {/* Kitchen Queue */}
                            <TouchableOpacity
                                style={styles.halfCard}
                                onPress={() => {
                                    hapticTap();
                                    navigateTo('KDS');
                                }}
                                activeOpacity={0.8}
                            >
                                <View style={styles.cardTopRow}>
                                    <Text style={styles.cardEyebrow}>KITCHEN</Text>
                                    <Text style={styles.cardChevron}>→</Text>
                                </View>
                                <View style={styles.metricLine}>
                                    <Text style={styles.halfMetric}>{activeKotStats.kotCount}</Text>
                                    <Text style={styles.halfMetricSub}>
                                        {activeKotStats.kotCount === 1 ? 'KOT' : 'KOTs'}
                                    </Text>
                                </View>

                                {/* Aging / Prep breakdown dots */}
                                <View style={styles.agingRow}>
                                    <View style={styles.agingChip}>
                                        <View
                                            style={[
                                                styles.agingDot,
                                                {
                                                    backgroundColor:
                                                        activeKotStats.inFlightItems > 0
                                                            ? Colors.saffron
                                                            : Colors.success,
                                                },
                                            ]}
                                        />
                                        <Text style={styles.agingText}>
                                            {activeKotStats.inFlightItems} cooking
                                        </Text>
                                    </View>
                                    {activeKotStats.readyItems > 0 && (
                                        <View style={styles.agingChip}>
                                            <View
                                                style={[
                                                    styles.agingDot,
                                                    { backgroundColor: Colors.success },
                                                ]}
                                            />
                                            <Text style={styles.agingText}>
                                                {activeKotStats.readyItems} ready
                                            </Text>
                                        </View>
                                    )}
                                </View>

                                <Text style={styles.halfFoot} numberOfLines={1}>
                                    {(live?.agingBuckets?.long || 0) +
                                        (live?.agingBuckets?.critical || 0) >
                                    0
                                        ? `${(live?.agingBuckets?.long || 0) + (live?.agingBuckets?.critical || 0)} delayed >30m`
                                        : activeKotStats.kotCount > 0
                                          ? 'On pace · <15m'
                                          : 'All clear · Ready'}
                                </Text>
                            </TouchableOpacity>
                        </View>

                        {/* ── 4. Interactive Revenue Trend Card ──────────────────── */}
                        <View style={styles.card}>
                            <View style={styles.chartHeader}>
                                <View>
                                    <Text style={styles.sectionTitle}>Revenue Trend</Text>
                                    <Text style={styles.sectionSub}>
                                        {chartRange === '7D' ? 'Last 7 days' : "Today's hourly flow"} ·{' '}
                                        <Text style={styles.sectionSubBold}>
                                            {inrFormat(chartTotal)}
                                        </Text>
                                    </Text>
                                </View>

                                <View style={styles.segmented}>
                                    {(['7D', 'HOURLY'] as ChartRange[]).map((mode) => {
                                        const active = chartRange === mode;
                                        return (
                                            <TouchableOpacity
                                                key={mode}
                                                style={[
                                                    styles.segmentBtn,
                                                    active && styles.segmentBtnActive,
                                                ]}
                                                onPress={() => {
                                                    hapticTap();
                                                    setSelectedBarIdx(null);
                                                    setChartRange(mode);
                                                }}
                                            >
                                                <Text
                                                    style={[
                                                        styles.segmentText,
                                                        active && styles.segmentTextActive,
                                                    ]}
                                                >
                                                    {mode === '7D' ? '7D' : 'Hourly'}
                                                </Text>
                                            </TouchableOpacity>
                                        );
                                    })}
                                </View>
                            </View>

                            {/* Interactive selected bar readout */}
                            {focusedPoint && (
                                <View style={styles.calloutBar}>
                                    <Text style={styles.calloutLeft}>{focusedPoint.fullLabel}</Text>
                                    <Text style={styles.calloutRight}>
                                        {inrFormat(focusedPoint.revenue)} · {focusedPoint.orders}{' '}
                                        {focusedPoint.orders === 1 ? 'order' : 'orders'}
                                    </Text>
                                </View>
                            )}

                            {chartPoints.length === 0 ? (
                                <View style={styles.emptyChartBox}>
                                    <Text style={styles.emptyText}>
                                        {chartRange === 'HOURLY'
                                            ? 'Hourly revenue appears after the first settled order today.'
                                            : 'No 7-day trend data available yet.'}
                                    </Text>
                                </View>
                            ) : (
                                <View style={styles.chartArea}>
                                    {/* Subtle horizontal guide lines */}
                                    <View style={styles.guideTop} pointerEvents="none">
                                        <Text style={styles.guideLabel}>
                                            {chartTotal > 0 ? shortInr(maxChartRevenue) : ''}
                                        </Text>
                                    </View>
                                    <View style={styles.guideMid} pointerEvents="none" />

                                    <View style={styles.barsRow}>
                                        {chartPoints.map((pt, idx) => {
                                            const isSelected = activeBarIdx === idx;
                                            const pct =
                                                pt.revenue > 0
                                                    ? Math.max(8, Math.round((pt.revenue / maxChartRevenue) * 100))
                                                    : 0;
                                            return (
                                                <TouchableOpacity
                                                    key={pt.key}
                                                    style={styles.barCol}
                                                    activeOpacity={0.75}
                                                    onPress={() => {
                                                        hapticTap();
                                                        setSelectedBarIdx(idx);
                                                    }}
                                                >
                                                    <View style={styles.barSlot}>
                                                        {pct > 0 ? (
                                                            <View
                                                                style={[
                                                                    styles.barFill,
                                                                    {
                                                                        height: `${pct}%`,
                                                                        backgroundColor: isSelected
                                                                            ? AppleColors.blueVibrant
                                                                            : '#CFE2FF',
                                                                    },
                                                                ]}
                                                            />
                                                        ) : (
                                                            <View
                                                                style={[
                                                                    styles.barZeroTick,
                                                                    isSelected && {
                                                                        backgroundColor:
                                                                            Colors.saffron,
                                                                    },
                                                                ]}
                                                            />
                                                        )}
                                                    </View>
                                                    <Text
                                                        style={[
                                                            styles.barAxisLabel,
                                                            isSelected && styles.barAxisLabelActive,
                                                        ]}
                                                    >
                                                        {pt.label}
                                                    </Text>
                                                </TouchableOpacity>
                                            );
                                        })}
                                    </View>
                                </View>
                            )}

                            {peakPoint && peakPoint.revenue > 0 && (
                                <Text style={styles.chartFoot}>
                                    Peak: {peakPoint.fullLabel} ({inrFormat(peakPoint.revenue)})
                                </Text>
                            )}
                        </View>

                        {/* ── 5. Collections by Payment Mode ─────────────────────── */}
                        <TouchableOpacity
                            style={styles.card}
                            onPress={() => {
                                hapticTap();
                                navigateTo('EODReport');
                            }}
                            activeOpacity={0.85}
                        >
                            <View style={styles.cardHeaderRow}>
                                <View>
                                    <Text style={styles.sectionTitle}>Collections by Mode</Text>
                                    <Text style={styles.sectionSub}>
                                        Settlement mix · EOD breakdown
                                    </Text>
                                </View>
                                <Text style={styles.linkText}>EOD →</Text>
                            </View>

                            {/* Stacked progress bar */}
                            <View style={styles.splitBarTrack}>
                                {paymentModes.total > 0 ? (
                                    paymentModes.list
                                        .filter((m) => m.amount > 0)
                                        .map((m) => (
                                            <View
                                                key={m.label}
                                                style={{
                                                    flex: m.amount,
                                                    height: '100%',
                                                    backgroundColor: m.color,
                                                }}
                                            />
                                        ))
                                ) : (
                                    <View
                                        style={{
                                            flex: 1,
                                            height: '100%',
                                            backgroundColor: '#E5E7EB',
                                        }}
                                    />
                                )}
                            </View>

                            <View style={styles.modeGrid}>
                                {paymentModes.list.slice(0, 3).map((m) => {
                                    const share =
                                        paymentModes.total > 0
                                            ? Math.round((m.amount / paymentModes.total) * 100)
                                            : 0;
                                    return (
                                        <View key={m.label} style={styles.modeCell}>
                                            <View style={styles.modeHeader}>
                                                <View
                                                    style={[
                                                        styles.modeDot,
                                                        { backgroundColor: m.color },
                                                    ]}
                                                />
                                                <Text style={styles.modeName}>{m.label}</Text>
                                                <Text style={styles.modePct}>{share}%</Text>
                                            </View>
                                            <Text style={styles.modeAmount}>
                                                {shortInr(m.amount)}
                                            </Text>
                                            <Text style={styles.modeCount}>
                                                {m.count} {m.count === 1 ? 'bill' : 'bills'}
                                            </Text>
                                        </View>
                                    );
                                })}
                            </View>
                        </TouchableOpacity>

                        {/* ── 6. Reservations & Team On Duty Pair ────────────────── */}
                        <View style={styles.pairRow}>
                            <TouchableOpacity
                                style={styles.halfCard}
                                onPress={() => {
                                    hapticTap();
                                    navigateTo('Bookings');
                                }}
                                activeOpacity={0.8}
                            >
                                <View style={styles.cardTopRow}>
                                    <Text style={styles.cardEyebrow}>RESERVATIONS</Text>
                                    <Text style={styles.cardChevron}>→</Text>
                                </View>
                                <View style={styles.metricLine}>
                                    <Text style={styles.halfMetric}>{todayBookingsInfo.count}</Text>
                                    <Text style={styles.halfMetricSub}>today</Text>
                                </View>
                                <Text style={styles.halfFootStrong} numberOfLines={1}>
                                    {todayBookingsInfo.next
                                        ? `${todayBookingsInfo.next.time || ''} · ${todayBookingsInfo.next.customerName}`
                                        : 'No upcoming guests'}
                                </Text>
                                <Text style={styles.halfFoot} numberOfLines={1}>
                                    {todayBookingsInfo.next?.guests
                                        ? `Party of ${todayBookingsInfo.next.guests}`
                                        : 'Tap to add booking'}
                                </Text>
                            </TouchableOpacity>

                            <TouchableOpacity
                                style={styles.halfCard}
                                onPress={() => {
                                    hapticTap();
                                    navigateTo('Attendance');
                                }}
                                activeOpacity={0.8}
                            >
                                <View style={styles.cardTopRow}>
                                    <Text style={styles.cardEyebrow}>TEAM ON DUTY</Text>
                                    <Text style={styles.cardChevron}>→</Text>
                                </View>
                                <View style={styles.metricLine}>
                                    <Text style={styles.halfMetric}>{staffPresent}</Text>
                                    <Text style={styles.halfMetricSub}>of {staffTotal}</Text>
                                </View>
                                <View style={styles.staffBarTrack}>
                                    <View
                                        style={[
                                            styles.staffBarFill,
                                            { width: `${Math.min(100, staffPct)}%` },
                                        ]}
                                    />
                                </View>
                                <Text style={styles.halfFoot} numberOfLines={1}>
                                    {staffTotal > 0
                                        ? `${staffPct}% clocked in${attendanceSummary?.late ? ` · ${attendanceSummary.late} late` : ''}`
                                        : 'Manage shifts'}
                                </Text>
                            </TouchableOpacity>
                        </View>

                        {/* ── 7. Recent Invoices Ledger ──────────────────────────── */}
                        <View style={styles.card}>
                            <View style={styles.cardHeaderRow}>
                                <View>
                                    <Text style={styles.sectionTitle}>Recent Invoices</Text>
                                    <Text style={styles.sectionSub}>
                                        {recentInvoices.length} settled today
                                    </Text>
                                </View>
                                <TouchableOpacity
                                    onPress={() => {
                                        hapticTap();
                                        navigateTo('AllOrders');
                                    }}
                                >
                                    <Text style={styles.linkText}>All Orders →</Text>
                                </TouchableOpacity>
                            </View>

                            {recentInvoices.length === 0 ? (
                                <View style={styles.emptyInvoiceBox}>
                                    <Text style={styles.emptyText}>
                                        No invoices settled today yet.
                                    </Text>
                                    <TouchableOpacity
                                        style={styles.emptyCta}
                                        onPress={() => {
                                            hapticTap();
                                            setNewBillVisible(true);
                                        }}
                                    >
                                        <Text style={styles.emptyCtaText}>Create New Bill</Text>
                                    </TouchableOpacity>
                                </View>
                            ) : (
                                recentInvoices.slice(0, 6).map((inv, idx) => {
                                    const mode = normalizeModeLabel(inv.paymentMode);
                                    const isLast =
                                        idx === Math.min(5, recentInvoices.length - 1);
                                    return (
                                        <View
                                            key={`${inv.invoiceNumber}-${idx}`}
                                            style={[styles.invoiceRow, isLast && styles.lastRow]}
                                        >
                                            <View
                                                style={[
                                                    styles.modePill,
                                                    { backgroundColor: mode.color + '14' },
                                                ]}
                                            >
                                                <Text
                                                    style={[
                                                        styles.modePillText,
                                                        { color: mode.color },
                                                    ]}
                                                >
                                                    {mode.label}
                                                </Text>
                                            </View>
                                            <View style={{ flex: 1 }}>
                                                <Text style={styles.rowTitle} numberOfLines={1}>
                                                    {inv.tableNumber === 'TAKEAWAY'
                                                        ? 'Takeaway'
                                                        : `Table ${inv.tableNumber}`}{' '}
                                                    · #{inv.invoiceNumber}
                                                </Text>
                                                <Text style={styles.rowSub} numberOfLines={1}>
                                                    {inv.waiterName ? `${inv.waiterName} · ` : ''}
                                                    {timeAgo(inv.createdAt)}
                                                </Text>
                                            </View>
                                            <Text style={styles.rowAmount}>
                                                {inrFormat(inv.grandTotal)}
                                            </Text>
                                        </View>
                                    );
                                })
                            )}
                        </View>

                        {/* ── 8. Inventory & Low Stock Watch ─────────────────────── */}
                        <TouchableOpacity
                            style={[
                                styles.card,
                                lowStockItems.length > 0 && styles.alertCard,
                            ]}
                            onPress={() => {
                                hapticTap();
                                navigateTo('Inventory');
                            }}
                            activeOpacity={0.85}
                        >
                            {lowStockItems.length === 0 ? (
                                <View style={styles.healthyStockRow}>
                                    <View style={styles.healthyLeft}>
                                        <View
                                            style={[
                                                styles.liveDot,
                                                { backgroundColor: Colors.success },
                                            ]}
                                        />
                                        <View>
                                            <Text style={styles.rowTitle}>Inventory Healthy</Text>
                                            <Text style={styles.rowSub}>
                                                All tracked ingredients above par level
                                            </Text>
                                        </View>
                                    </View>
                                    <Text style={styles.linkText}>Stock →</Text>
                                </View>
                            ) : (
                                <>
                                    <View style={styles.cardHeaderRow}>
                                        <View>
                                            <Text style={styles.sectionTitle}>Low Stock Watch</Text>
                                            <Text style={[styles.sectionSub, { color: Colors.error }]}>
                                                {lowStockItems.length}{' '}
                                                {lowStockItems.length === 1 ? 'item' : 'items'} need
                                                restocking
                                            </Text>
                                        </View>
                                        <Text style={styles.linkText}>Restock →</Text>
                                    </View>
                                    {lowStockItems.slice(0, 4).map((item, idx) => {
                                        const isLast =
                                            idx === Math.min(3, lowStockItems.length - 1);
                                        return (
                                            <View
                                                key={item.id}
                                                style={[
                                                    styles.invoiceRow,
                                                    isLast && styles.lastRow,
                                                ]}
                                            >
                                                <Text
                                                    style={[styles.rowTitle, { flex: 1 }]}
                                                    numberOfLines={1}
                                                >
                                                    {item.name}
                                                </Text>
                                                <View style={styles.stockBadge}>
                                                    <Text style={styles.alertQty}>
                                                        {item.currentQty} {item.unit} left
                                                    </Text>
                                                </View>
                                            </View>
                                        );
                                    })}
                                </>
                            )}
                        </TouchableOpacity>
                    </>
                )}
            </ScrollView>

            <NewBillModal
                visible={newBillVisible}
                onClose={() => setNewBillVisible(false)}
                onInvoiceCompleted={fetchDashboard}
            />
        </View>
    );
}

const HAIRLINE = AppleColors.hairline;

const styles = StyleSheet.create({
    container: {
        flex: 1,
        backgroundColor: AppleColors.canvas,
    },
    scroll: {
        paddingHorizontal: Spacing.lg,
        paddingTop: Spacing.md,
        paddingBottom: 44,
    },

    // Editorial context header
    contextStrip: {
        flexDirection: 'row',
        justifyContent: 'space-between',
        alignItems: 'center',
        marginBottom: 14,
        paddingHorizontal: 2,
    },
    contextGreeting: {
        fontSize: 22,
        fontWeight: '800',
        color: AppleColors.label,
        letterSpacing: -0.6,
        textTransform: 'capitalize',
    },
    contextText: {
        fontSize: 12,
        fontWeight: '600',
        color: AppleColors.labelTertiary,
        marginTop: 2,
    },
    syncPill: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 7,
        backgroundColor: AppleColors.surface,
        paddingHorizontal: 11,
        paddingVertical: 6,
        borderRadius: AppleRadius.pill,
        borderWidth: 1,
        borderColor: AppleColors.borderSoft,
        ...AppleShadows.circleBtn,
    },
    liveHalo: {
        width: 14,
        height: 14,
        borderRadius: 7,
        alignItems: 'center',
        justifyContent: 'center',
    },
    liveDot: {
        width: 7,
        height: 7,
        borderRadius: 3.5,
    },
    syncText: {
        fontSize: 11,
        fontWeight: '700',
        color: AppleColors.label,
        fontVariant: ['tabular-nums'],
    },

    // Loading & error
    loadingBox: {
        paddingVertical: 90,
        alignItems: 'center',
    },
    loadingText: {
        marginTop: Spacing.md,
        color: AppleColors.labelTertiary,
        fontSize: FontSize.sm,
        fontWeight: '500',
    },
    errorCard: {
        backgroundColor: AppleColors.surface,
        borderRadius: AppleRadius.card,
        padding: Spacing.xxl,
        alignItems: 'center',
        borderWidth: 1,
        borderColor: AppleColors.borderSoft,
        ...AppleShadows.card,
    },
    errorTitle: {
        fontSize: FontSize.md,
        fontWeight: '700',
        color: AppleColors.label,
    },
    errorDesc: {
        fontSize: FontSize.sm,
        color: AppleColors.labelSecondary,
        marginTop: Spacing.xs,
        textAlign: 'center',
    },
    retryBtn: {
        marginTop: Spacing.lg,
        backgroundColor: AppleColors.blueVibrant,
        borderRadius: AppleRadius.pill,
        paddingHorizontal: Spacing.xl,
        paddingVertical: Spacing.sm,
    },
    retryText: {
        color: '#FFFFFF',
        fontWeight: '700',
        fontSize: FontSize.sm,
    },

    // Vibrant Apple Blue Hero Revenue Card
    heroCard: {
        backgroundColor: AppleColors.blueVibrant,
        borderRadius: 24,
        padding: 20,
        overflow: 'hidden',
        position: 'relative',
        ...AppleShadows.heroBlue,
    },
    heroGlowArcOuter: {
        position: 'absolute',
        width: 240,
        height: 240,
        borderRadius: 120,
        borderWidth: 32,
        borderColor: 'rgba(255, 255, 255, 0.08)',
        top: -90,
        right: -65,
    },
    heroGlowArcInner: {
        position: 'absolute',
        width: 150,
        height: 150,
        borderRadius: 75,
        borderWidth: 22,
        borderColor: 'rgba(255, 255, 255, 0.08)',
        top: -35,
        right: -25,
    },
    heroTopRow: {
        flexDirection: 'row',
        justifyContent: 'space-between',
        alignItems: 'center',
        marginBottom: 12,
    },
    heroGlassPill: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 7,
        backgroundColor: AppleColors.blueGlass,
        borderWidth: 1,
        borderColor: AppleColors.blueGlassBorder,
        paddingHorizontal: 11,
        paddingVertical: 5,
        borderRadius: AppleRadius.pill,
    },
    heroLiveHalo: {
        width: 14,
        height: 14,
        borderRadius: 7,
        backgroundColor: AppleColors.greenRing,
        alignItems: 'center',
        justifyContent: 'center',
    },
    heroLiveDot: {
        width: 7,
        height: 7,
        borderRadius: 3.5,
        backgroundColor: '#34F57A',
    },
    heroGlassText: {
        fontSize: 12,
        fontWeight: '700',
        color: '#FFFFFF',
    },
    heroPulseLink: {
        backgroundColor: 'rgba(255,255,255,0.16)',
        paddingHorizontal: 11,
        paddingVertical: 5,
        borderRadius: AppleRadius.pill,
    },
    heroPulseLinkText: {
        fontSize: 12,
        fontWeight: '700',
        color: '#FFFFFF',
    },
    heroFigureRow: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 10,
    },
    heroAmount: {
        fontSize: 36,
        fontWeight: '800',
        color: '#FFFFFF',
        letterSpacing: -1.2,
        fontVariant: ['tabular-nums'],
        flexShrink: 1,
    },
    deltaPill: {
        borderRadius: AppleRadius.pill,
        paddingHorizontal: 10,
        paddingVertical: 5,
    },
    deltaText: {
        fontSize: 11,
        fontWeight: '800',
        fontVariant: ['tabular-nums'],
    },
    heroDivider: {
        height: 1,
        backgroundColor: 'rgba(255,255,255,0.18)',
        marginVertical: 16,
    },
    heroSubGrid: {
        flexDirection: 'row',
        alignItems: 'center',
    },
    heroSubCell: {
        flex: 1,
    },
    heroSubSep: {
        width: 1,
        height: 28,
        backgroundColor: 'rgba(255,255,255,0.18)',
        marginHorizontal: Spacing.sm,
    },
    heroSubLabel: {
        fontSize: 11,
        fontWeight: '600',
        color: AppleColors.blueSubText,
        marginBottom: 3,
    },
    heroSubValue: {
        fontSize: 16,
        fontWeight: '800',
        color: '#FFFFFF',
        fontVariant: ['tabular-nums'],
    },

    // Quick operations rail (Ref 4 dashed CTA + circular white tiles)
    quickRail: {
        paddingTop: 18,
        paddingBottom: 14,
        gap: 14,
    },
    quickTileItem: {
        alignItems: 'center',
        width: 64,
    },
    quickTileCircle: {
        width: 56,
        height: 56,
        borderRadius: 28,
        backgroundColor: AppleColors.surface,
        borderWidth: 1,
        borderColor: AppleColors.borderSoft,
        alignItems: 'center',
        justifyContent: 'center',
        position: 'relative',
        ...AppleShadows.circleBtn,
    },
    quickTileDashed: {
        backgroundColor: '#FFFFFF',
        borderWidth: 1.5,
        borderStyle: 'dashed',
        borderColor: AppleColors.dashedBorder,
        shadowOpacity: 0.03,
    },
    quickLabel: {
        fontSize: 12,
        fontWeight: '600',
        color: AppleColors.label,
        marginTop: 7,
        textAlign: 'center',
    },
    quickLabelMuted: {
        color: AppleColors.labelSecondary,
    },
    quickBadge: {
        position: 'absolute',
        top: -2,
        right: -2,
        backgroundColor: AppleColors.blueVibrant,
        borderRadius: AppleRadius.pill,
        borderWidth: 2,
        borderColor: AppleColors.canvas,
        minWidth: 20,
        height: 20,
        paddingHorizontal: 5,
        justifyContent: 'center',
        alignItems: 'center',
    },
    quickBadgeText: {
        color: '#FFFFFF',
        fontSize: 10,
        fontWeight: '800',
        fontVariant: ['tabular-nums'],
    },

    // Geometric micro-icons inside pastel squircles
    plusWrap: {
        width: 24,
        height: 24,
        alignItems: 'center',
        justifyContent: 'center',
    },
    glyphBox: {
        width: 38,
        height: 38,
        borderRadius: 19,
        justifyContent: 'center',
        alignItems: 'center',
    },
    plusH: {
        width: 14,
        height: 2,
        borderRadius: 1,
        backgroundColor: AppleColors.labelSecondary,
        position: 'absolute',
    },
    plusV: {
        width: 2,
        height: 14,
        borderRadius: 1,
        backgroundColor: AppleColors.labelSecondary,
        position: 'absolute',
    },
    gridRow: {
        flexDirection: 'row',
        gap: 3,
        marginVertical: 1.5,
    },
    gridCell: {
        width: 5.5,
        height: 5.5,
        borderRadius: 1.5,
        backgroundColor: AppleColors.skyInk,
    },
    kdsBarTop: {
        width: 13,
        height: 3.5,
        borderRadius: 1.8,
        backgroundColor: AppleColors.peachInk,
        marginBottom: 3,
    },
    kdsBarBot: {
        width: 9,
        height: 3.5,
        borderRadius: 1.8,
        backgroundColor: '#FB923C',
    },
    calTop: {
        width: 12,
        height: 3,
        borderTopLeftRadius: 2,
        borderTopRightRadius: 2,
        backgroundColor: AppleColors.violetInk,
        marginBottom: 1.5,
    },
    calBody: {
        width: 12,
        height: 8,
        borderBottomLeftRadius: 2.5,
        borderBottomRightRadius: 2.5,
        borderWidth: 1.6,
        borderColor: AppleColors.violetInk,
    },
    ledgerLine: {
        height: 2,
        borderRadius: 1,
        backgroundColor: AppleColors.mintInk,
        marginVertical: 1.5,
    },
    diamond: {
        width: 10,
        height: 10,
        borderRadius: 2.5,
        backgroundColor: AppleColors.roseInk,
        transform: [{ rotate: '45deg' }],
    },

    // 2-column operational pairs
    pairRow: {
        flexDirection: 'row',
        gap: 12,
        marginBottom: 12,
    },
    halfCard: {
        flex: 1,
        backgroundColor: AppleColors.surface,
        borderRadius: AppleRadius.card,
        padding: 16,
        borderWidth: 1,
        borderColor: AppleColors.borderSoft,
        ...AppleShadows.card,
    },
    cardTopRow: {
        flexDirection: 'row',
        justifyContent: 'space-between',
        alignItems: 'center',
        marginBottom: 6,
    },
    cardEyebrow: {
        fontSize: 10,
        fontWeight: '700',
        color: AppleColors.labelTertiary,
        letterSpacing: 0.7,
    },
    cardChevron: {
        fontSize: 13,
        fontWeight: '700',
        color: AppleColors.blueVibrant,
    },
    metricLine: {
        flexDirection: 'row',
        alignItems: 'baseline',
        gap: 6,
        marginBottom: 10,
    },
    halfMetric: {
        fontSize: 27,
        fontWeight: '800',
        color: AppleColors.label,
        letterSpacing: -0.8,
        fontVariant: ['tabular-nums'],
    },
    halfMetricSub: {
        fontSize: 12,
        fontWeight: '600',
        color: AppleColors.labelTertiary,
        fontVariant: ['tabular-nums'],
    },
    capacityTrack: {
        height: 6,
        borderRadius: 3,
        overflow: 'hidden',
        flexDirection: 'row',
        gap: 2,
        marginBottom: 8,
    },
    capacitySeg: {
        height: '100%',
        borderRadius: 3,
    },
    agingRow: {
        flexDirection: 'row',
        flexWrap: 'wrap',
        gap: 8,
        marginBottom: 8,
        minHeight: 16,
    },
    agingChip: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 5,
    },
    agingDot: {
        width: 6,
        height: 6,
        borderRadius: 3,
    },
    agingText: {
        fontSize: 11,
        fontWeight: '600',
        color: AppleColors.labelSecondary,
        fontVariant: ['tabular-nums'],
    },
    halfFootStrong: {
        fontSize: 12,
        fontWeight: '700',
        color: AppleColors.label,
        marginBottom: 2,
    },
    halfFoot: {
        fontSize: 11,
        fontWeight: '500',
        color: AppleColors.labelTertiary,
    },
    staffBarTrack: {
        height: 6,
        borderRadius: 3,
        backgroundColor: AppleColors.surfaceSecondary,
        overflow: 'hidden',
        marginBottom: 8,
    },
    staffBarFill: {
        height: '100%',
        borderRadius: 3,
        backgroundColor: AppleColors.green,
    },

    // Standard full-width Apple grouped card
    card: {
        backgroundColor: AppleColors.surface,
        borderRadius: AppleRadius.card,
        padding: 18,
        marginBottom: 12,
        borderWidth: 1,
        borderColor: AppleColors.borderSoft,
        ...AppleShadows.card,
    },
    alertCard: {
        borderLeftWidth: 3.5,
        borderLeftColor: AppleColors.amber,
    },
    cardHeaderRow: {
        flexDirection: 'row',
        justifyContent: 'space-between',
        alignItems: 'center',
        marginBottom: Spacing.md,
    },
    sectionTitle: {
        fontSize: 16,
        fontWeight: '800',
        color: AppleColors.label,
        letterSpacing: -0.3,
    },
    sectionSub: {
        fontSize: 12,
        fontWeight: '500',
        color: AppleColors.labelTertiary,
        marginTop: 1,
    },
    sectionSubBold: {
        color: AppleColors.label,
        fontWeight: '700',
        fontVariant: ['tabular-nums'],
    },
    linkText: {
        fontSize: 12,
        fontWeight: '700',
        color: AppleColors.blueVibrant,
    },

    // Chart widget
    chartHeader: {
        flexDirection: 'row',
        justifyContent: 'space-between',
        alignItems: 'flex-start',
        marginBottom: Spacing.md,
    },
    segmented: {
        flexDirection: 'row',
        backgroundColor: AppleColors.surfaceSecondary,
        borderRadius: AppleRadius.pill,
        padding: 3,
    },
    segmentBtn: {
        paddingHorizontal: 12,
        paddingVertical: 5,
        borderRadius: AppleRadius.pill,
    },
    segmentBtnActive: {
        backgroundColor: AppleColors.surface,
        ...AppleShadows.circleBtn,
    },
    segmentText: {
        fontSize: 11,
        fontWeight: '600',
        color: AppleColors.labelSecondary,
    },
    segmentTextActive: {
        color: AppleColors.label,
        fontWeight: '700',
    },
    calloutBar: {
        flexDirection: 'row',
        justifyContent: 'space-between',
        alignItems: 'center',
        backgroundColor: AppleColors.canvas,
        borderRadius: 12,
        paddingHorizontal: 12,
        paddingVertical: 8,
        marginBottom: Spacing.md,
    },
    calloutLeft: {
        fontSize: 12,
        fontWeight: '600',
        color: AppleColors.labelSecondary,
    },
    calloutRight: {
        fontSize: 12,
        fontWeight: '700',
        color: AppleColors.label,
        fontVariant: ['tabular-nums'],
    },
    chartArea: {
        height: 138,
        justifyContent: 'flex-end',
        position: 'relative',
    },
    guideTop: {
        position: 'absolute',
        top: 6,
        left: 0,
        right: 0,
        borderTopWidth: 1,
        borderStyle: 'dashed',
        borderColor: 'rgba(0,0,0,0.06)',
    },
    guideMid: {
        position: 'absolute',
        top: 56,
        left: 0,
        right: 0,
        borderTopWidth: 1,
        borderStyle: 'dashed',
        borderColor: 'rgba(0,0,0,0.05)',
    },
    guideLabel: {
        fontSize: 9,
        fontWeight: '600',
        color: '#A8A29E',
        marginTop: 2,
        fontVariant: ['tabular-nums'],
    },
    barsRow: {
        flexDirection: 'row',
        alignItems: 'flex-end',
        justifyContent: 'space-between',
        height: 128,
        paddingTop: 12,
    },
    barCol: {
        flex: 1,
        alignItems: 'center',
        height: '100%',
        justifyContent: 'flex-end',
    },
    barSlot: {
        width: 22,
        height: 94,
        justifyContent: 'flex-end',
        alignItems: 'center',
    },
    barFill: {
        width: '100%',
        borderTopLeftRadius: 6,
        borderTopRightRadius: 6,
        borderBottomLeftRadius: 2,
        borderBottomRightRadius: 2,
    },
    barZeroTick: {
        width: '100%',
        height: 3,
        borderRadius: 1.5,
        backgroundColor: '#E7E5E4',
    },
    barAxisLabel: {
        fontSize: 11,
        fontWeight: '500',
        color: AppleColors.labelTertiary,
        marginTop: 7,
    },
    barAxisLabelActive: {
        color: AppleColors.blueVibrant,
        fontWeight: '800',
    },
    chartFoot: {
        marginTop: Spacing.sm,
        fontSize: 11,
        fontWeight: '600',
        color: Colors.textSecondary,
        textAlign: 'right',
        fontVariant: ['tabular-nums'],
    },
    emptyChartBox: {
        paddingVertical: Spacing.xl,
        alignItems: 'center',
    },

    // Payment Mode Split
    splitBarTrack: {
        height: 8,
        borderRadius: 4,
        overflow: 'hidden',
        flexDirection: 'row',
        gap: 2,
        marginBottom: Spacing.md,
    },
    modeGrid: {
        flexDirection: 'row',
        gap: Spacing.sm,
    },
    modeCell: {
        flex: 1,
        backgroundColor: '#FAFAF9',
        borderRadius: Radius.md,
        padding: Spacing.sm,
        borderWidth: 1,
        borderColor: HAIRLINE,
    },
    modeHeader: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 5,
        marginBottom: 4,
    },
    modeDot: {
        width: 7,
        height: 7,
        borderRadius: 3.5,
    },
    modeName: {
        fontSize: 11,
        fontWeight: '600',
        color: Colors.textSecondary,
        flex: 1,
    },
    modePct: {
        fontSize: 10,
        fontWeight: '700',
        color: Colors.textMuted,
        fontVariant: ['tabular-nums'],
    },
    modeAmount: {
        fontSize: 15,
        fontWeight: '800',
        color: Colors.textPrimary,
        fontVariant: ['tabular-nums'],
    },
    modeCount: {
        fontSize: 10,
        fontWeight: '500',
        color: Colors.textMuted,
        marginTop: 1,
    },

    // Recent invoices & stock list
    invoiceRow: {
        flexDirection: 'row',
        alignItems: 'center',
        paddingVertical: 11,
        borderBottomWidth: 1,
        borderBottomColor: HAIRLINE,
        gap: 10,
    },
    lastRow: {
        borderBottomWidth: 0,
        paddingBottom: 2,
    },
    modePill: {
        paddingHorizontal: 8,
        paddingVertical: 4,
        borderRadius: 6,
        minWidth: 46,
        alignItems: 'center',
    },
    modePillText: {
        fontSize: 10,
        fontWeight: '800',
        letterSpacing: 0.3,
    },
    rowTitle: {
        fontSize: 13,
        fontWeight: '600',
        color: Colors.textPrimary,
    },
    rowSub: {
        fontSize: 11,
        fontWeight: '500',
        color: Colors.textMuted,
        marginTop: 1,
    },
    rowAmount: {
        fontSize: 14,
        fontWeight: '800',
        color: Colors.textPrimary,
        fontVariant: ['tabular-nums'],
    },
    emptyInvoiceBox: {
        alignItems: 'center',
        paddingVertical: Spacing.md,
    },
    emptyText: {
        fontSize: 13,
        color: Colors.textMuted,
        textAlign: 'center',
    },
    emptyCta: {
        marginTop: Spacing.md,
        backgroundColor: AppleColors.skyBg,
        paddingHorizontal: 16,
        paddingVertical: 8,
        borderRadius: AppleRadius.pill,
    },
    emptyCtaText: {
        fontSize: 12,
        fontWeight: '700',
        color: AppleColors.blueVibrant,
    },
    healthyStockRow: {
        flexDirection: 'row',
        justifyContent: 'space-between',
        alignItems: 'center',
    },
    healthyLeft: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 10,
        flex: 1,
    },
    stockBadge: {
        backgroundColor: '#FEF2F2',
        paddingHorizontal: 8,
        paddingVertical: 4,
        borderRadius: 6,
    },
    alertQty: {
        fontSize: 12,
        fontWeight: '700',
        color: Colors.error,
        fontVariant: ['tabular-nums'],
    },
});
