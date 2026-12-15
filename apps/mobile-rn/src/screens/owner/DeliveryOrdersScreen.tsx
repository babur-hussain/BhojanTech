import React, { useCallback, useEffect, useState } from 'react';
import {
    Alert,
    FlatList,
    RefreshControl,
    StyleSheet,
    Text,
    TouchableOpacity,
    View,
} from 'react-native';
import ReactNativeHapticFeedback from 'react-native-haptic-feedback';
import { Endpoints } from '../../constants/api';
import { Colors, FontSize, Radius, Shadows, Spacing } from '../../constants/theme';
import { api } from '../../services/api';
import { useBranchStore } from '../../store/branchStore';
import { onSocketEvent } from '../../services/socket';
import { SocketEvents } from '../../constants/socketEvents';
import { inrFormat, timeAgo } from '../../utils/formatters';

interface OnlineOrder {
    _id: string;
    platform?: string;
    externalOrderId?: string;
    customerName?: string;
    customerPhone?: string;
    status: string;
    totalAmountINR: number;
    items: Array<{ name: string; quantity: number }>;
    createdAt: string;
}

export default function DeliveryOrdersScreen() {
    const selectedBranchId = useBranchStore((s) => s.selectedBranchId);
    const [orders, setOrders] = useState<OnlineOrder[]>([]);
    const [filter, setFilter] = useState<'ALL' | 'OPEN' | 'COMPLETED'>('ALL');
    const [loading, setLoading] = useState(true);
    const [refreshing, setRefreshing] = useState(false);

    const fetchDelivery = useCallback(async () => {
        try {
            const res = await api<{ orders: OnlineOrder[] }>(
                `${Endpoints.ORDERS_ALL}?type=online&limit=50`,
            );
            setOrders(Array.isArray(res?.orders) ? res.orders : []);
        } catch {
            // Keep list on transient error
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => {
        fetchDelivery();
        const unsubs = [
            onSocketEvent(SocketEvents.ORDER_UPDATE, fetchDelivery),
            onSocketEvent(SocketEvents.KOT_CREATED, fetchDelivery),
        ];
        return () => unsubs.forEach((u) => u());
    }, [selectedBranchId, fetchDelivery]);

    const onRefresh = async () => {
        setRefreshing(true);
        await fetchDelivery();
        setRefreshing(false);
    };

    const handleComplete = async (id: string) => {
        try {
            await api(Endpoints.ORDER_COMPLETE(id), { method: 'PUT' });
            ReactNativeHapticFeedback.trigger('notificationSuccess');
            fetchDelivery();
        } catch (err: any) {
            Alert.alert('Failed', err?.message || 'Could not mark order complete');
        }
    };

    const handleCancel = (id: string) => {
        Alert.alert('Cancel Online Order?', 'Mark this delivery order as cancelled?', [
            { text: 'Keep', style: 'cancel' },
            {
                text: 'Cancel Order',
                style: 'destructive',
                onPress: async () => {
                    try {
                        await api(Endpoints.ORDER_CANCEL(id), { method: 'PUT' });
                        fetchDelivery();
                    } catch (err: any) {
                        Alert.alert('Failed', err?.message || 'Could not cancel order');
                    }
                },
            },
        ]);
    };

    const visible = orders.filter((o) => {
        if (filter === 'OPEN') return o.status === 'OPEN' || o.status === 'PENDING';
        if (filter === 'COMPLETED') return o.status === 'COMPLETED' || o.status === 'PAID';
        return true;
    });

    const platformBadgeColor = (p?: string) => {
        const up = (p || '').toUpperCase();
        if (up.includes('ZOMATO')) return '#E23744';
        if (up.includes('SWIGGY')) return '#FC8019';
        return Colors.info;
    };

    return (
        <View style={styles.container}>
            <View style={styles.topPanel}>
                <View style={styles.segment}>
                    {(['ALL', 'OPEN', 'COMPLETED'] as const).map((tab) => (
                        <TouchableOpacity
                            key={tab}
                            style={[styles.segmentBtn, filter === tab && styles.segmentBtnActive]}
                            onPress={() => setFilter(tab)}
                        >
                            <Text
                                style={[
                                    styles.segmentText,
                                    filter === tab && styles.segmentTextActive,
                                ]}
                            >
                                {tab === 'ALL' ? `All (${orders.length})` : tab}
                            </Text>
                        </TouchableOpacity>
                    ))}
                </View>
            </View>

            <FlatList
                data={visible}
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
                            <Text style={styles.emptyEmoji}>🛵</Text>
                            <Text style={styles.emptyTitle}>No online delivery orders yet</Text>
                            <Text style={styles.emptySub}>
                                Zomato, Swiggy, and ONDC orders will appear here live.
                            </Text>
                        </View>
                    ) : null
                }
                renderItem={({ item }) => {
                    const pColor = platformBadgeColor(item.platform);
                    const isOpen = item.status === 'OPEN' || item.status === 'PENDING';
                    return (
                        <View style={styles.card}>
                            <View style={styles.cardTop}>
                                <View style={styles.rowLeft}>
                                    <View
                                        style={[
                                            styles.platformBadge,
                                            { backgroundColor: pColor + '18' },
                                        ]}
                                    >
                                        <Text style={[styles.platformText, { color: pColor }]}>
                                            {(item.platform || 'ONLINE').toUpperCase()}
                                        </Text>
                                    </View>
                                    <Text style={styles.orderId}>
                                        #{item.externalOrderId || item._id.slice(-6).toUpperCase()}
                                    </Text>
                                </View>
                                <Text style={styles.amount}>
                                    {inrFormat(Number(item.totalAmountINR) || 0)}
                                </Text>
                            </View>

                            <Text style={styles.customer}>
                                {item.customerName || 'Guest'}
                                {item.customerPhone ? ` · ${item.customerPhone}` : ''} ·{' '}
                                {timeAgo(item.createdAt)}
                            </Text>

                            <Text style={styles.itemsLine}>
                                {(item.items || [])
                                    .map((i) => `${i.quantity}× ${i.name}`)
                                    .join(', ')}
                            </Text>

                            <View style={styles.footerRow}>
                                <Text style={styles.statusLabel}>Status: {item.status}</Text>
                                {isOpen && (
                                    <View style={styles.actions}>
                                        <TouchableOpacity
                                            style={styles.cancelBtn}
                                            onPress={() => handleCancel(item._id)}
                                        >
                                            <Text style={styles.cancelText}>Cancel</Text>
                                        </TouchableOpacity>
                                        <TouchableOpacity
                                            style={styles.readyBtn}
                                            onPress={() => handleComplete(item._id)}
                                        >
                                            <Text style={styles.readyText}>Mark Dispatched</Text>
                                        </TouchableOpacity>
                                    </View>
                                )}
                            </View>
                        </View>
                    );
                }}
            />
        </View>
    );
}

const styles = StyleSheet.create({
    container: { flex: 1, backgroundColor: Colors.cream },
    topPanel: {
        backgroundColor: Colors.white,
        padding: Spacing.lg,
        borderBottomWidth: StyleSheet.hairlineWidth,
        borderBottomColor: Colors.borderLight,
    },
    segment: {
        flexDirection: 'row',
        backgroundColor: Colors.gray100,
        borderRadius: Radius.lg,
        padding: 3,
    },
    segmentBtn: {
        flex: 1,
        paddingVertical: Spacing.sm,
        alignItems: 'center',
        borderRadius: Radius.md,
    },
    segmentBtnActive: { backgroundColor: Colors.white, ...Shadows.sm },
    segmentText: { fontSize: FontSize.xs, fontWeight: '600', color: Colors.textSecondary },
    segmentTextActive: { color: Colors.textPrimary, fontWeight: '700' },
    list: { padding: Spacing.lg, gap: Spacing.md },
    card: {
        backgroundColor: Colors.white,
        borderRadius: Radius.xl,
        padding: Spacing.lg,
        borderWidth: 1,
        borderColor: Colors.borderLight,
        ...Shadows.sm,
    },
    cardTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
    rowLeft: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm },
    platformBadge: { paddingHorizontal: 10, paddingVertical: 4, borderRadius: Radius.full },
    platformText: { fontSize: 10, fontWeight: '800' },
    orderId: { fontSize: FontSize.sm, fontWeight: '800', color: Colors.textPrimary },
    amount: {
        fontSize: FontSize.lg,
        fontWeight: '800',
        color: Colors.textPrimary,
        fontVariant: ['tabular-nums'],
    },
    customer: { fontSize: FontSize.xs, color: Colors.textSecondary, marginTop: Spacing.sm },
    itemsLine: { fontSize: FontSize.sm, color: Colors.textPrimary, marginTop: 6, fontWeight: '500' },
    footerRow: {
        flexDirection: 'row',
        justifyContent: 'space-between',
        alignItems: 'center',
        marginTop: Spacing.md,
        paddingTop: Spacing.sm,
        borderTopWidth: StyleSheet.hairlineWidth,
        borderTopColor: Colors.borderLight,
    },
    statusLabel: { fontSize: FontSize.xs, fontWeight: '700', color: Colors.textMuted },
    actions: { flexDirection: 'row', gap: Spacing.xs },
    cancelBtn: {
        backgroundColor: Colors.error + '14',
        paddingHorizontal: 12,
        paddingVertical: 7,
        borderRadius: Radius.lg,
    },
    cancelText: { color: Colors.error, fontSize: FontSize.xs, fontWeight: '700' },
    readyBtn: {
        backgroundColor: Colors.saffron,
        paddingHorizontal: 14,
        paddingVertical: 7,
        borderRadius: Radius.lg,
    },
    readyText: { color: Colors.white, fontSize: FontSize.xs, fontWeight: '700' },
    emptyBox: { alignItems: 'center', paddingVertical: 80, paddingHorizontal: Spacing.xxl },
    emptyEmoji: { fontSize: 44, marginBottom: Spacing.sm },
    emptyTitle: { fontSize: FontSize.base, fontWeight: '700', color: Colors.textPrimary },
    emptySub: {
        fontSize: FontSize.xs,
        color: Colors.textSecondary,
        textAlign: 'center',
        marginTop: 4,
    },
});
