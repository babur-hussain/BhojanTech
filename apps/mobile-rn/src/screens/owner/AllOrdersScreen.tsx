import React, { useCallback, useEffect, useState } from 'react';
import {
    ActivityIndicator,
    Alert,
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
import { useBranchStore } from '../../store/branchStore';
import { inrFormat, timeAgo } from '../../utils/formatters';

interface OrderItemSummary {
    name: string;
    variantName?: string;
    quantity: number;
    priceAtOrderTime: number;
}

interface OrderRecord {
    _id: string;
    tableNumber?: string;
    waiterName?: string;
    customerName?: string;
    customerPhone?: string;
    status: string;
    isOnlineOrder?: boolean;
    platform?: string;
    totalAmountINR: number;
    items: OrderItemSummary[];
    createdAt: string;
}

interface OrderDetailResponse {
    order: OrderRecord & { branchId?: { name?: string } };
    invoice?: {
        invoiceNumber?: string;
        grandTotalINR?: number;
        paymentMode?: string;
        gstAmountINR?: number;
    } | null;
}

const STATUS_FILTERS = ['all', 'OPEN', 'PAID', 'COMPLETED', 'CANCELLED'] as const;

export default function AllOrdersScreen() {
    const selectedBranchId = useBranchStore((s) => s.selectedBranchId);
    const [orders, setOrders] = useState<OrderRecord[]>([]);
    const [total, setTotal] = useState(0);
    const [statusFilter, setStatusFilter] = useState<(typeof STATUS_FILTERS)[number]>('all');
    const [search, setSearch] = useState('');
    const [loading, setLoading] = useState(true);
    const [refreshing, setRefreshing] = useState(false);

    const [detailModal, setDetailModal] = useState(false);
    const [detailLoading, setDetailLoading] = useState(false);
    const [selectedDetail, setSelectedDetail] = useState<OrderDetailResponse | null>(null);

    const fetchOrders = useCallback(async () => {
        try {
            const params: string[] = ['limit=50'];
            if (statusFilter !== 'all') params.push(`status=${statusFilter}`);
            if (search.trim()) params.push(`search=${encodeURIComponent(search.trim())}`);
            const res = await api<{ orders: OrderRecord[]; total: number }>(
                `${Endpoints.ORDERS_ALL}?${params.join('&')}`,
            );
            setOrders(Array.isArray(res?.orders) ? res.orders : []);
            setTotal(Number(res?.total) || 0);
        } catch {
            // Retain existing list
        } finally {
            setLoading(false);
        }
    }, [statusFilter, search]);

    useEffect(() => {
        const t = setTimeout(fetchOrders, 150);
        return () => clearTimeout(t);
    }, [selectedBranchId, fetchOrders]);

    const onRefresh = async () => {
        setRefreshing(true);
        await fetchOrders();
        setRefreshing(false);
    };

    const openDetails = async (orderId: string) => {
        setDetailModal(true);
        setDetailLoading(true);
        setSelectedDetail(null);
        try {
            const res = await api<OrderDetailResponse>(Endpoints.ORDER_DETAILS(orderId));
            setSelectedDetail(res);
        } catch (err: any) {
            Alert.alert('Error', err?.message || 'Could not load order details');
            setDetailModal(false);
        } finally {
            setDetailLoading(false);
        }
    };

    const handleCancelOrder = (orderId: string) => {
        Alert.alert('Cancel Order?', 'This will cancel the active order and release the table.', [
            { text: 'No', style: 'cancel' },
            {
                text: 'Cancel Order',
                style: 'destructive',
                onPress: async () => {
                    try {
                        await api(Endpoints.ORDER_CANCEL(orderId), { method: 'PUT' });
                        setDetailModal(false);
                        fetchOrders();
                    } catch (err: any) {
                        Alert.alert('Failed', err?.message || 'Could not cancel order');
                    }
                },
            },
        ]);
    };

    const statusBadgeColor = (status: string) => {
        if (status === 'PAID' || status === 'COMPLETED') return Colors.success;
        if (status === 'CANCELLED') return Colors.error;
        return Colors.saffron;
    };

    return (
        <View style={styles.container}>
            <View style={styles.topPanel}>
                <TextInput
                    style={styles.searchInput}
                    placeholder="Search table, customer, phone, staff..."
                    placeholderTextColor={Colors.textMuted}
                    value={search}
                    onChangeText={setSearch}
                />
                <ScrollView
                    horizontal
                    showsHorizontalScrollIndicator={false}
                    contentContainerStyle={styles.pillsRow}
                >
                    {STATUS_FILTERS.map((s) => (
                        <TouchableOpacity
                            key={s}
                            style={[styles.pill, statusFilter === s && styles.pillActive]}
                            onPress={() => setStatusFilter(s)}
                        >
                            <Text
                                style={[
                                    styles.pillText,
                                    statusFilter === s && styles.pillTextActive,
                                ]}
                            >
                                {s === 'all' ? `All (${total})` : s}
                            </Text>
                        </TouchableOpacity>
                    ))}
                </ScrollView>
            </View>

            <FlatList
                data={orders}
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
                            <Text style={styles.emptyEmoji}>🧾</Text>
                            <Text style={styles.emptyTitle}>No orders match your filter</Text>
                        </View>
                    ) : null
                }
                renderItem={({ item }) => {
                    const color = statusBadgeColor(item.status);
                    const label = item.isOnlineOrder
                        ? item.platform || 'Online'
                        : item.tableNumber === 'TAKEAWAY'
                            ? 'Takeaway'
                            : `Table ${item.tableNumber || '—'}`;
                    const itemCount = Array.isArray(item.items)
                        ? item.items.reduce((s, i) => s + (Number(i.quantity) || 1), 0)
                        : 0;
                    return (
                        <TouchableOpacity
                            style={styles.card}
                            activeOpacity={0.78}
                            onPress={() => openDetails(item._id)}
                        >
                            <View style={styles.cardTop}>
                                <View>
                                    <Text style={styles.cardTitle}>{label}</Text>
                                    <Text style={styles.cardSub}>
                                        {item.customerName || item.waiterName || 'Staff'} ·{' '}
                                        {timeAgo(item.createdAt)}
                                    </Text>
                                </View>
                                <View style={{ alignItems: 'flex-end' }}>
                                    <Text style={styles.amount}>
                                        {inrFormat(Number(item.totalAmountINR) || 0)}
                                    </Text>
                                    <View style={[styles.badge, { backgroundColor: color + '18' }]}>
                                        <Text style={[styles.badgeText, { color }]}>
                                            {item.status}
                                        </Text>
                                    </View>
                                </View>
                            </View>
                            <Text style={styles.itemsLine} numberOfLines={1}>
                                {itemCount} items ·{' '}
                                {(item.items || []).map((i) => `${i.quantity}× ${i.name}`).join(', ')}
                            </Text>
                        </TouchableOpacity>
                    );
                }}
            />

            {/* Order Detail Modal */}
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
                        {detailLoading || !selectedDetail ? (
                            <ActivityIndicator
                                size="large"
                                color={Colors.saffron}
                                style={{ marginVertical: 40 }}
                            />
                        ) : (
                            <ScrollView>
                                <Text style={styles.sheetTitle}>
                                    {selectedDetail.order.tableNumber === 'TAKEAWAY'
                                        ? 'Takeaway Order'
                                        : `Table ${selectedDetail.order.tableNumber || '—'}`}
                                </Text>
                                <Text style={styles.detailMeta}>
                                    Status: {selectedDetail.order.status} ·{' '}
                                    {new Date(selectedDetail.order.createdAt).toLocaleString(
                                        'en-IN',
                                    )}
                                </Text>

                                {selectedDetail.invoice && (
                                    <View style={styles.invoiceCard}>
                                        <Text style={styles.invoiceText}>
                                            Invoice #{selectedDetail.invoice.invoiceNumber || '—'} ·{' '}
                                            {selectedDetail.invoice.paymentMode || 'PAID'}
                                        </Text>
                                        <Text style={styles.invoiceAmt}>
                                            {inrFormat(
                                                Number(selectedDetail.invoice.grandTotalINR) || 0,
                                            )}
                                        </Text>
                                    </View>
                                )}

                                <Text style={styles.sectionLabel}>Items</Text>
                                {(selectedDetail.order.items || []).map((it, idx) => (
                                    <View key={idx} style={styles.itemRow}>
                                        <Text style={styles.itemRowName}>
                                            {it.quantity}× {it.name}
                                        </Text>
                                        <Text style={styles.itemRowPrice}>
                                            {inrFormat(
                                                (Number(it.priceAtOrderTime) || 0) *
                                                    (Number(it.quantity) || 1),
                                            )}
                                        </Text>
                                    </View>
                                ))}

                                <View style={styles.totalRow}>
                                    <Text style={styles.totalLabel}>Order Total</Text>
                                    <Text style={styles.totalVal}>
                                        {inrFormat(
                                            Number(selectedDetail.order.totalAmountINR) || 0,
                                        )}
                                    </Text>
                                </View>

                                {selectedDetail.order.status !== 'PAID' &&
                                    selectedDetail.order.status !== 'COMPLETED' &&
                                    selectedDetail.order.status !== 'CANCELLED' && (
                                        <TouchableOpacity
                                            style={styles.cancelOrderBtn}
                                            onPress={() =>
                                                handleCancelOrder(selectedDetail.order._id)
                                            }
                                        >
                                            <Text style={styles.cancelOrderText}>
                                                Cancel Order
                                            </Text>
                                        </TouchableOpacity>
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
        paddingHorizontal: 14,
        paddingVertical: 7,
        borderRadius: Radius.full,
        backgroundColor: Colors.gray100,
    },
    pillActive: { backgroundColor: Colors.maroon },
    pillText: { fontSize: FontSize.xs, fontWeight: '600', color: Colors.textSecondary },
    pillTextActive: { color: Colors.white },
    list: { padding: Spacing.lg, gap: Spacing.sm },
    card: {
        backgroundColor: Colors.white,
        borderRadius: Radius.xl,
        padding: Spacing.lg,
        borderWidth: 1,
        borderColor: Colors.borderLight,
        ...Shadows.sm,
    },
    cardTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start' },
    cardTitle: { fontSize: FontSize.lg, fontWeight: '800', color: Colors.textPrimary },
    cardSub: { fontSize: FontSize.xs, color: Colors.textSecondary, marginTop: 2 },
    amount: {
        fontSize: FontSize.base,
        fontWeight: '800',
        color: Colors.textPrimary,
        fontVariant: ['tabular-nums'],
    },
    badge: {
        marginTop: 4,
        paddingHorizontal: 8,
        paddingVertical: 3,
        borderRadius: Radius.full,
    },
    badgeText: { fontSize: 10, fontWeight: '800' },
    itemsLine: { fontSize: FontSize.xs, color: Colors.textMuted, marginTop: Spacing.sm },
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
    invoiceCard: {
        marginTop: Spacing.md,
        backgroundColor: Colors.success + '12',
        borderRadius: Radius.lg,
        padding: Spacing.md,
        flexDirection: 'row',
        justifyContent: 'space-between',
        alignItems: 'center',
    },
    invoiceText: { fontSize: FontSize.xs, fontWeight: '700', color: Colors.success },
    invoiceAmt: {
        fontSize: FontSize.base,
        fontWeight: '800',
        color: Colors.success,
        fontVariant: ['tabular-nums'],
    },
    sectionLabel: {
        fontSize: FontSize.xs,
        fontWeight: '700',
        color: Colors.textMuted,
        textTransform: 'uppercase',
        marginTop: Spacing.lg,
        marginBottom: Spacing.xs,
    },
    itemRow: {
        flexDirection: 'row',
        justifyContent: 'space-between',
        paddingVertical: Spacing.sm,
        borderBottomWidth: StyleSheet.hairlineWidth,
        borderBottomColor: Colors.borderLight,
    },
    itemRowName: { fontSize: FontSize.sm, fontWeight: '600', color: Colors.textPrimary, flex: 1 },
    itemRowPrice: {
        fontSize: FontSize.sm,
        fontWeight: '700',
        color: Colors.textPrimary,
        fontVariant: ['tabular-nums'],
    },
    totalRow: {
        flexDirection: 'row',
        justifyContent: 'space-between',
        paddingVertical: Spacing.md,
    },
    totalLabel: { fontSize: FontSize.base, fontWeight: '700', color: Colors.textSecondary },
    totalVal: {
        fontSize: FontSize.xl,
        fontWeight: '800',
        color: Colors.textPrimary,
        fontVariant: ['tabular-nums'],
    },
    cancelOrderBtn: {
        backgroundColor: Colors.error + '14',
        borderRadius: Radius.lg,
        paddingVertical: Spacing.md,
        alignItems: 'center',
        marginTop: Spacing.sm,
    },
    cancelOrderText: { color: Colors.error, fontWeight: '700', fontSize: FontSize.sm },
});
