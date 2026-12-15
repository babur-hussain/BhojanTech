import React, { useCallback, useEffect, useState } from 'react';
import {
    ActivityIndicator,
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
import { api } from '../../services/api';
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
}

const SEGMENTS = ['ALL', 'VIP', 'REGULAR', 'OCCASIONAL', 'LAPSED', 'NEW'] as const;

export default function CustomersScreen() {
    const [customers, setCustomers] = useState<CustomerRecord[]>([]);
    const [total, setTotal] = useState(0);
    const [search, setSearch] = useState('');
    const [segment, setSegment] = useState<(typeof SEGMENTS)[number]>('ALL');
    const [loading, setLoading] = useState(true);
    const [refreshing, setRefreshing] = useState(false);

    const [detailModal, setDetailModal] = useState(false);
    const [detailLoading, setDetailLoading] = useState(false);
    const [detail, setDetail] = useState<CustomerDetailResponse | null>(null);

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
        try {
            const res = await api<CustomerDetailResponse>(Endpoints.CUSTOMER_BY_ID(id));
            setDetail(res);
        } catch {
            setDetailModal(false);
        } finally {
            setDetailLoading(false);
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
                    const name = item.name || item.phone || 'Guest';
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
                                    📞 {item.phone} · {item.totalVisits || 0} visits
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
                                    {detail.customer.name || detail.customer.phone}
                                </Text>
                                <Text style={styles.detailMeta}>
                                    {detail.customer.phone} · {detail.customer.tier || 'BRONZE'} ·{' '}
                                    {detail.customer.loyaltyPoints || 0} pts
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
});
