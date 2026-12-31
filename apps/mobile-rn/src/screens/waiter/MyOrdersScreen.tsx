import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
    Alert,
    FlatList,
    ScrollView,
    StyleSheet,
    Text,
    TouchableOpacity,
    View,
} from 'react-native';
import { useFocusEffect, useNavigation } from '@react-navigation/native';
import ReactNativeHapticFeedback from 'react-native-haptic-feedback';
import { Spacing } from '../../constants/theme';
import { AppleColors, AppleRadius, AppleShadows } from '../../constants/appleTheme';
import { AppIcon } from '../../components/AppIcon';
import { useOrdersStore } from '../../store/ordersStore';
import { useAuthStore } from '../../store/authStore';
import { useOrders } from '../../hooks/useOrders';
import { Permission, hasPermission, useCapabilities } from '../../loyalty';
import { Order } from '../../types';
import { inrFormat, timeAgo } from '../../utils/formatters';

type OrderFilter = 'ALL' | 'OPEN' | 'BILL_REQUESTED' | 'BILLED' | 'PAID';

const FILTER_LABELS: Array<{ key: OrderFilter; label: string }> = [
    { key: 'ALL', label: 'All' },
    { key: 'OPEN', label: 'Open' },
    { key: 'BILL_REQUESTED', label: 'Bill Req.' },
    { key: 'BILLED', label: 'Billed' },
    { key: 'PAID', label: 'Paid' },
];

export default function MyOrdersScreen() {
    const { orders, isLoading, fetchMyOrders } = useOrdersStore();
    const user = useAuthStore((s) => s.user);
    const userId = user?.id || '';
    const capabilities = useCapabilities();
    const canSettleBill = hasPermission(Permission.INVOICE_CREATE, user, capabilities.permissions);
    const navigation = useNavigation<any>();
    const { requestBill, isSubmitting } = useOrders();
    const [filter, setFilter] = useState<OrderFilter>('ALL');

    const refreshOrders = useCallback(() => {
        if (userId) fetchMyOrders(userId);
    }, [userId, fetchMyOrders]);

    useEffect(() => {
        refreshOrders();
    }, [refreshOrders]);

    useFocusEffect(
        useCallback(() => {
            refreshOrders();
        }, [refreshOrders]),
    );

    const filtered = useMemo(() => {
        if (filter === 'ALL') return orders;
        if (filter === 'BILL_REQUESTED') {
            return orders.filter((o) => o.status === 'OPEN' && !!o.billRequested);
        }
        return orders.filter((o) => o.status === filter);
    }, [orders, filter]);

    const handleCardPress = (order: Order) => {
        if (order.tableNumber === 'TAKEAWAY') {
            if (canSettleBill && (order.status === 'OPEN' || order.status === 'BILLED')) {
                navigation.navigate('Billing', { orderId: order.id });
            }
            return;
        }
        navigation.navigate('TableOrder', {
            tableId: order.tableId,
            tableNumber: order.tableNumber,
            orderId: order.id,
        });
    };

    const handleRequestBill = async (order: Order) => {
        try {
            await requestBill(order.id);
            ReactNativeHapticFeedback.trigger('notificationSuccess');
        } catch (err: any) {
            Alert.alert('Error', err?.message || 'Could not request bill');
        }
    };

    const renderOrder = ({ item }: { item: Order }) => {
        const isTakeaway = item.tableNumber === 'TAKEAWAY';
        const isBillReq = item.status === 'OPEN' && !!item.billRequested;
        const badgeStyle =
            item.status === 'PAID'
                ? { bg: AppleColors.mintBg, text: AppleColors.mintInk, label: 'Paid' }
                : item.status === 'BILLED'
                  ? { bg: AppleColors.amberSoft, text: AppleColors.peachInk, label: 'Billed' }
                  : isBillReq
                    ? { bg: AppleColors.peachBg, text: AppleColors.peachInk, label: 'Bill Req.' }
                    : item.status === 'CANCELLED'
                      ? { bg: AppleColors.slateBg, text: AppleColors.labelTertiary, label: 'Cancelled' }
                      : { bg: AppleColors.skyBg, text: AppleColors.blueVibrant, label: 'Open' };

        const isActiveDineIn = !isTakeaway && (item.status === 'OPEN' || item.status === 'BILLED');

        return (
            <TouchableOpacity
                style={styles.card}
                onPress={() => handleCardPress(item)}
                activeOpacity={0.78}
            >
                <View style={styles.row}>
                    <View style={styles.tagGroup}>
                        <View style={styles.tableTag}>
                            <Text style={styles.tableTagText}>
                                {isTakeaway ? 'Takeaway' : `Table ${item.tableNumber}`}
                            </Text>
                        </View>
                        {item.guestCount ? (
                            <View style={styles.paxPill}>
                                <AppIcon
                                    name="customers"
                                    size={11}
                                    color={AppleColors.labelSecondary}
                                    strokeWidth={2.2}
                                />
                                <Text style={styles.paxText}>{item.guestCount}</Text>
                            </View>
                        ) : null}
                    </View>
                    <View style={[styles.statusBadge, { backgroundColor: badgeStyle.bg }]}>
                        <Text style={[styles.statusText, { color: badgeStyle.text }]}>
                            {badgeStyle.label}
                        </Text>
                    </View>
                </View>

                <View style={styles.detailRow}>
                    <Text style={styles.items}>{item.items?.length || 0} items</Text>
                    <Text style={styles.time}>{timeAgo(item.createdAt)}</Text>
                </View>

                <View style={styles.totalRow}>
                    <Text style={styles.total}>{inrFormat(item.totalAmountINR)}</Text>
                </View>

                {item.status !== 'PAID' && item.status !== 'CANCELLED' && (
                    <View style={styles.actionsRow}>
                        {isActiveDineIn && (
                            <TouchableOpacity
                                style={styles.actionBtn}
                                onPress={() =>
                                    navigation.navigate('TableOrder', {
                                        tableId: item.tableId,
                                        tableNumber: item.tableNumber,
                                        orderId: item.id,
                                    })
                                }
                            >
                                <Text style={styles.actionBtnText}>View Table</Text>
                            </TouchableOpacity>
                        )}

                        {item.status === 'OPEN' && !isTakeaway && (
                            <TouchableOpacity
                                style={styles.actionBtn}
                                onPress={() =>
                                    navigation.navigate('OrderScreen', {
                                        tableId: item.tableId,
                                        tableNumber: item.tableNumber,
                                        orderId: item.id,
                                        guestCount: item.guestCount,
                                    })
                                }
                            >
                                <AppIcon
                                    name="plus"
                                    size={12}
                                    color={AppleColors.blueVibrant}
                                    strokeWidth={2.4}
                                />
                                <Text style={styles.actionBtnText}>Add Items</Text>
                            </TouchableOpacity>
                        )}

                        {item.status === 'OPEN' && !isTakeaway && !item.billRequested && (
                            <TouchableOpacity
                                style={[styles.actionBtn, styles.reqBillBtn]}
                                onPress={() => handleRequestBill(item)}
                                disabled={isSubmitting}
                            >
                                <Text style={styles.reqBillText}>Request Bill</Text>
                            </TouchableOpacity>
                        )}

                        {canSettleBill && (
                            <TouchableOpacity
                                style={[styles.actionBtn, styles.settleBtn]}
                                onPress={() =>
                                    navigation.navigate('Billing', { orderId: item.id })
                                }
                            >
                                <Text style={styles.settleText}>Settle Bill</Text>
                            </TouchableOpacity>
                        )}
                    </View>
                )}
            </TouchableOpacity>
        );
    };

    return (
        <View style={styles.container}>
            <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                style={styles.filterWrap}
                contentContainerStyle={styles.filterRow}
            >
                {FILTER_LABELS.map((f) => {
                    const active = filter === f.key;
                    return (
                        <TouchableOpacity
                            key={f.key}
                            style={[styles.filterPill, active && styles.filterPillActive]}
                            onPress={() => setFilter(f.key)}
                        >
                            <Text style={[styles.filterText, active && styles.filterTextActive]}>
                                {f.label}
                            </Text>
                        </TouchableOpacity>
                    );
                })}
            </ScrollView>

            <FlatList
                data={filtered}
                keyExtractor={(item) => item.id}
                contentContainerStyle={styles.listContent}
                refreshing={isLoading}
                onRefresh={refreshOrders}
                renderItem={renderOrder}
                ListEmptyComponent={
                    <View style={styles.emptyBox}>
                        <View style={styles.emptyIconTile}>
                            <AppIcon
                                name="all_orders"
                                size={26}
                                color={AppleColors.blueVibrant}
                                strokeWidth={1.9}
                            />
                        </View>
                        <Text style={styles.empty}>No orders found.</Text>
                        <Text style={styles.emptyHint}>Tap a table to start taking orders.</Text>
                    </View>
                }
            />
        </View>
    );
}

const styles = StyleSheet.create({
    container: { flex: 1, backgroundColor: AppleColors.canvas },
    filterWrap: { maxHeight: 48, marginTop: 10 },
    filterRow: {
        flexDirection: 'row',
        gap: 6,
        paddingHorizontal: Spacing.lg,
        alignItems: 'center',
    },
    filterPill: {
        backgroundColor: AppleColors.surface,
        borderRadius: AppleRadius.pill,
        paddingHorizontal: 13,
        paddingVertical: 7,
        borderWidth: 1,
        borderColor: AppleColors.borderSoft,
    },
    filterPillActive: {
        backgroundColor: AppleColors.label,
        borderColor: AppleColors.label,
    },
    filterText: { fontSize: 12, fontWeight: '600', color: AppleColors.labelSecondary },
    filterTextActive: { color: '#FFFFFF', fontWeight: '700' },
    listContent: { padding: Spacing.lg, paddingBottom: 36 },
    card: {
        backgroundColor: AppleColors.surface,
        borderRadius: AppleRadius.card,
        padding: 15,
        marginBottom: 11,
        borderWidth: 1,
        borderColor: AppleColors.borderSoft,
        ...AppleShadows.card,
    },
    row: {
        flexDirection: 'row',
        justifyContent: 'space-between',
        alignItems: 'center',
        marginBottom: 6,
    },
    tagGroup: { flexDirection: 'row', alignItems: 'center', gap: 6 },
    tableTag: {
        backgroundColor: AppleColors.skyBg,
        borderRadius: AppleRadius.pill,
        paddingHorizontal: 10,
        paddingVertical: 4,
    },
    tableTagText: { fontSize: 13, fontWeight: '800', color: AppleColors.blueVibrant },
    paxPill: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 3,
        backgroundColor: AppleColors.surfaceSecondary,
        borderRadius: AppleRadius.pill,
        paddingHorizontal: 7,
        paddingVertical: 3,
    },
    paxText: { fontSize: 11, fontWeight: '700', color: AppleColors.labelSecondary },
    statusBadge: { borderRadius: AppleRadius.pill, paddingHorizontal: 10, paddingVertical: 4 },
    statusText: { fontSize: 11, fontWeight: '800' },
    detailRow: { flexDirection: 'row', justifyContent: 'space-between', marginTop: 2 },
    items: { fontSize: 13, color: AppleColors.labelSecondary, fontWeight: '500' },
    time: { fontSize: 12, color: AppleColors.labelTertiary },
    totalRow: { marginTop: 6 },
    total: {
        fontSize: 19,
        fontWeight: '800',
        color: AppleColors.label,
        fontVariant: ['tabular-nums'],
    },
    actionsRow: {
        flexDirection: 'row',
        flexWrap: 'wrap',
        gap: 8,
        marginTop: 12,
        paddingTop: 10,
        borderTopWidth: StyleSheet.hairlineWidth,
        borderTopColor: AppleColors.hairline,
    },
    actionBtn: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 4,
        backgroundColor: AppleColors.skyBg,
        borderRadius: AppleRadius.pill,
        paddingHorizontal: 11,
        paddingVertical: 6,
    },
    actionBtnText: { fontSize: 12, fontWeight: '700', color: AppleColors.blueVibrant },
    reqBillBtn: { backgroundColor: AppleColors.peachBg },
    reqBillText: { fontSize: 12, fontWeight: '700', color: AppleColors.peachInk },
    settleBtn: { backgroundColor: AppleColors.label },
    settleText: { fontSize: 12, fontWeight: '700', color: '#FFFFFF' },
    emptyBox: { alignItems: 'center', marginTop: 72 },
    emptyIconTile: {
        width: 58,
        height: 58,
        borderRadius: 18,
        backgroundColor: AppleColors.skyBg,
        alignItems: 'center',
        justifyContent: 'center',
        marginBottom: 12,
    },
    empty: { fontSize: 16, color: AppleColors.label, fontWeight: '700' },
    emptyHint: { fontSize: 13, color: AppleColors.labelTertiary, marginTop: 4 },
});
