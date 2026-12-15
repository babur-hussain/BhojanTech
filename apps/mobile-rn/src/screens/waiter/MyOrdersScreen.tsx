import React, { useEffect, useMemo, useState } from 'react';
import { View, Text, FlatList, TouchableOpacity, StyleSheet } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import { Colors, Spacing, FontSize, Radius, Shadows } from '../../constants/theme';
import { useOrdersStore } from '../../store/ordersStore';
import { useAuthStore } from '../../store/authStore';
import { Order } from '../../types';
import { inrFormat, timeAgo } from '../../utils/formatters';

const STATUS_COLORS: Record<string, string> = {
    OPEN: Colors.info,
    BILLED: Colors.warning,
    PAID: Colors.success,
    COMPLETED: Colors.success,
    CANCELLED: Colors.gray400,
};

type OrderFilter = 'ALL' | 'OPEN' | 'BILLED' | 'PAID';

export default function MyOrdersScreen() {
    const { orders, isLoading, fetchMyOrders } = useOrdersStore();
    const userId = useAuthStore((s) => s.user?.id || '');
    const navigation = useNavigation<any>();
    const [filter, setFilter] = useState<OrderFilter>('ALL');

    useEffect(() => {
        if (userId) fetchMyOrders(userId);
    }, [userId]);

    const filtered = useMemo(() => {
        if (filter === 'ALL') return orders;
        return orders.filter((o) => o.status === filter);
    }, [orders, filter]);

    const handlePress = (order: Order) => {
        if (order.status === 'OPEN') {
            navigation.navigate('OrderScreen', {
                tableId: order.tableId,
                tableNumber: order.tableNumber,
                orderId: order.id,
            });
        } else if (order.status === 'BILLED') {
            navigation.navigate('Billing', { orderId: order.id });
        }
    };

    const renderOrder = ({ item }: { item: Order }) => {
        const statusColor = STATUS_COLORS[item.status] || Colors.gray400;
        return (
            <TouchableOpacity style={styles.card} onPress={() => handlePress(item)} activeOpacity={0.75}>
                <View style={styles.row}>
                    <View style={styles.tableTag}>
                        <Text style={styles.tableTagText}>
                            {item.tableNumber === 'TAKEAWAY' ? 'Takeaway' : `Table ${item.tableNumber}`}
                        </Text>
                    </View>
                    <View style={[styles.statusBadge, { backgroundColor: statusColor + '18' }]}>
                        <Text style={[styles.statusText, { color: statusColor }]}>{item.status}</Text>
                    </View>
                </View>
                <View style={styles.detailRow}>
                    <Text style={styles.items}>{item.items?.length || 0} items</Text>
                    <Text style={styles.time}>{timeAgo(item.createdAt)}</Text>
                </View>
                <Text style={styles.total}>{inrFormat(item.totalAmountINR)}</Text>
            </TouchableOpacity>
        );
    };

    return (
        <View style={styles.container}>
            <View style={styles.header}>
                <View style={styles.filterRow}>
                    {(['ALL', 'OPEN', 'BILLED', 'PAID'] as OrderFilter[]).map((f) => (
                        <TouchableOpacity
                            key={f}
                            style={[styles.filterPill, filter === f && styles.filterPillActive]}
                            onPress={() => setFilter(f)}
                        >
                            <Text style={[styles.filterText, filter === f && styles.filterTextActive]}>
                                {f === 'ALL' ? 'All' : f.charAt(0) + f.slice(1).toLowerCase()}
                            </Text>
                        </TouchableOpacity>
                    ))}
                </View>
            </View>

            <FlatList
                data={filtered}
                keyExtractor={(item) => item.id}
                contentContainerStyle={{ padding: Spacing.lg, paddingBottom: Spacing.xxxl }}
                refreshing={isLoading}
                onRefresh={() => userId && fetchMyOrders(userId)}
                renderItem={renderOrder}
                ListEmptyComponent={
                    <View style={styles.emptyBox}>
                        <Text style={styles.emptyIcon}>📋</Text>
                        <Text style={styles.empty}>No orders found.</Text>
                        <Text style={styles.emptyHint}>Tap a table to start taking orders.</Text>
                    </View>
                }
            />
        </View>
    );
}

const styles = StyleSheet.create({
    container: { flex: 1, backgroundColor: Colors.cream },
    header: { paddingHorizontal: Spacing.lg, paddingTop: Spacing.md, paddingBottom: Spacing.sm },
    eyebrow: { fontSize: 10, fontWeight: '700', color: Colors.saffronDark, letterSpacing: 1 },
    title: { fontSize: FontSize.xxl, fontWeight: '800', color: Colors.textPrimary, letterSpacing: -0.6, marginBottom: Spacing.md },
    filterRow: { flexDirection: 'row', gap: Spacing.xs },
    filterPill: { backgroundColor: Colors.white, borderRadius: Radius.full, paddingHorizontal: Spacing.md, paddingVertical: 6, borderWidth: 1, borderColor: Colors.borderLight },
    filterPillActive: { backgroundColor: Colors.textPrimary, borderColor: Colors.textPrimary },
    filterText: { fontSize: FontSize.xs, fontWeight: '600', color: Colors.textSecondary },
    filterTextActive: { color: Colors.white, fontWeight: '700' },
    card: {
        backgroundColor: Colors.white,
        borderRadius: Radius.xl,
        padding: Spacing.lg,
        marginBottom: Spacing.sm,
        borderWidth: 1,
        borderColor: Colors.borderLight,
        ...Shadows.card,
    },
    row: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: Spacing.xs },
    tableTag: { backgroundColor: Colors.saffronTint, borderRadius: Radius.full, paddingHorizontal: Spacing.md, paddingVertical: 3 },
    tableTagText: { fontSize: FontSize.sm, fontWeight: '700', color: Colors.maroon },
    statusBadge: { borderRadius: Radius.full, paddingHorizontal: Spacing.md, paddingVertical: 3 },
    statusText: { fontSize: 10, fontWeight: '800' },
    detailRow: { flexDirection: 'row', justifyContent: 'space-between', marginTop: 4 },
    items: { fontSize: FontSize.xs, color: Colors.textSecondary },
    time: { fontSize: FontSize.xs, color: Colors.textMuted },
    total: { fontSize: FontSize.lg, fontWeight: '800', color: Colors.textPrimary, marginTop: Spacing.xs, fontVariant: ['tabular-nums'] },
    emptyBox: { alignItems: 'center', marginTop: 80 },
    emptyIcon: { fontSize: 44, marginBottom: Spacing.sm },
    empty: { fontSize: FontSize.base, color: Colors.textPrimary, fontWeight: '600' },
    emptyHint: { fontSize: FontSize.sm, color: Colors.textMuted, marginTop: Spacing.xs },
});
