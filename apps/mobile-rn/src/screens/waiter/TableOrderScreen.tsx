import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
    ActivityIndicator,
    Alert,
    FlatList,
    Modal,
    Pressable,
    RefreshControl,
    StyleSheet,
    Text,
    TouchableOpacity,
    View,
} from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { useFocusEffect, useNavigation, useRoute } from '@react-navigation/native';
import ReactNativeHapticFeedback from 'react-native-haptic-feedback';
import { AppleColors, AppleRadius, AppleShadows } from '../../constants/appleTheme';
import { Spacing } from '../../constants/theme';
import { BackCircleButton } from '../../components/BackCircleButton';
import { AppIcon } from '../../components/AppIcon';
import { useOrders } from '../../hooks/useOrders';
import { useTablesStore } from '../../store/tablesStore';
import { useOrdersStore } from '../../store/ordersStore';
import { useAuthStore } from '../../store/authStore';
import { useNotificationsStore } from '../../store/notificationsStore';
import { Permission, hasPermission, useCapabilities } from '../../loyalty';
import { onSocketEvent } from '../../services/socket';
import { SocketEvents } from '../../constants/socketEvents';
import { KOT, KOTItem, Order, OrderItem, Table } from '../../types';
import { inrFormat, timeAgo } from '../../utils/formatters';

type PrepState = 'UNSENT' | 'PENDING' | 'PREPARING' | 'READY' | 'COMPLETED';

const PREP_BADGE: Record<
    PrepState,
    { label: string; bg: string; text: string }
> = {
    UNSENT: { label: 'Unsent', bg: AppleColors.slateBg, text: AppleColors.slateInk },
    PENDING: { label: 'Pending', bg: AppleColors.roseBg, text: AppleColors.roseInk },
    PREPARING: { label: 'Preparing', bg: AppleColors.amberSoft, text: AppleColors.peachInk },
    READY: { label: 'Ready to Serve', bg: AppleColors.greenSoft, text: AppleColors.mintInk },
    COMPLETED: { label: 'Served', bg: AppleColors.skyBg, text: AppleColors.blueVibrant },
};

export default function TableOrderScreen() {
    const route = useRoute<any>();
    const navigation = useNavigation<any>();
    const insets = useSafeAreaInsets();
    const { tableId, tableNumber, orderId } = route.params as {
        tableId: string;
        tableNumber: string;
        orderId: string;
    };

    const user = useAuthStore((s) => s.user);
    const capabilities = useCapabilities();
    const canSettleBill = hasPermission(Permission.INVOICE_CREATE, user, capabilities.permissions);

    const tables = useTablesStore((s) => s.tables);
    const fetchTables = useTablesStore((s) => s.fetchTables);
    const storeOrder = useOrdersStore((s) => s.orders.find((o) => o.id === orderId) || null);
    const clearReadyForTarget = useNotificationsStore((s) => s.clearReadyForTarget);

    const {
        fetchOrderDetails,
        sendKOT,
        requestBill,
        transferTable,
        updateUnsentItem,
        removeUnsentItem,
        cancelOrder,
        isSubmitting,
    } = useOrders();

    const [order, setOrder] = useState<Order | null>(storeOrder);
    const [kots, setKots] = useState<KOT[]>([]);
    const [loading, setLoading] = useState(!storeOrder);
    const [refreshing, setRefreshing] = useState(false);
    const [showTransferModal, setShowTransferModal] = useState(false);

    const currentTable = useMemo(
        () => tables.find((t) => t.id === (order?.tableId || tableId)),
        [tables, order?.tableId, tableId],
    );
    const activeTableNumber = order?.tableNumber || currentTable?.number || tableNumber;
    const activeTableId = order?.tableId || tableId;

    const loadDetails = useCallback(
        async (isPull = false) => {
            if (!orderId) return;
            if (isPull) setRefreshing(true);
            try {
                const res = await fetchOrderDetails(orderId);
                if (res?.order) {
                    if (
                        user?.role === 'WAITER' &&
                        res.order.waiterId &&
                        user.id &&
                        String(res.order.waiterId) !== String(user.id)
                    ) {
                        Alert.alert(
                            'Table Locked',
                            `Table ${res.order.tableNumber} is active with ${res.order.waiterName || 'another waiter'}.`,
                            [{ text: 'OK', onPress: () => navigation.goBack() }],
                        );
                        return;
                    }
                    setOrder(res.order);
                }
                setKots(Array.isArray(res?.kots) ? res.kots : []);
            } catch (err: any) {
                if (err?.status === 403 || err?.code === 'TABLE_LOCKED_BY_OTHER_WAITER') {
                    Alert.alert(
                        'Table Locked',
                        err?.message || 'This table is active with another waiter.',
                        [{ text: 'OK', onPress: () => navigation.goBack() }],
                    );
                    return;
                }
            } finally {
                setLoading(false);
                setRefreshing(false);
            }
        },
        [orderId, fetchOrderDetails],
    );

    useEffect(() => {
        loadDetails();
        clearReadyForTarget({ tableId, tableNumber, orderId });
    }, [loadDetails, clearReadyForTarget, tableId, tableNumber, orderId]);

    useFocusEffect(
        useCallback(() => {
            loadDetails();
            clearReadyForTarget({ tableId: activeTableId, tableNumber: activeTableNumber, orderId });
        }, [loadDetails, clearReadyForTarget, activeTableId, activeTableNumber, orderId]),
    );

    useEffect(() => {
        if (storeOrder) {
            setOrder(storeOrder);
        }
    }, [storeOrder]);

    useEffect(() => {
        const unsubs = [
            onSocketEvent(SocketEvents.ORDER_UPDATE, (data: any) => {
                const incomingId = data?.order?.id || data?.order?._id || data?.orderId;
                if (String(incomingId || '') === orderId) {
                    loadDetails();
                }
            }),
            onSocketEvent(SocketEvents.KOT_UPDATE, (data: any) => {
                const incomingOrderId = data?.kot?.orderId || data?.orderId;
                if (!incomingOrderId || String(incomingOrderId) === orderId) {
                    loadDetails();
                }
            }),
            onSocketEvent(SocketEvents.KOT_CREATED, (data: any) => {
                const incomingOrderId = data?.kot?.orderId || data?.orderId;
                if (!incomingOrderId || String(incomingOrderId) === orderId) {
                    loadDetails();
                }
            }),
        ];
        return () => unsubs.forEach((u) => u());
    }, [orderId, loadDetails]);

    const kotItemStatusByOrderItemId = useMemo(() => {
        const map = new Map<string, KOTItem['status']>();
        for (const kot of kots) {
            for (const ki of kot.items || []) {
                if (ki.orderItemId) {
                    map.set(String(ki.orderItemId), ki.status || kot.status || 'PENDING');
                }
            }
        }
        return map;
    }, [kots]);

    const getPrepState = useCallback(
        (item: OrderItem): PrepState => {
            if (!item.sentToKitchen) return 'UNSENT';
            const itemId = String(item.id || (item as any)._id || '');
            return kotItemStatusByOrderItemId.get(itemId) || 'PENDING';
        },
        [kotItemStatusByOrderItemId],
    );

    const unsentItems = useMemo(
        () => (order?.items || []).filter((i) => !i.sentToKitchen),
        [order?.items],
    );

    const availableTransferTables = useMemo(
        () => tables.filter((t) => t.status === 'AVAILABLE' && t.id !== activeTableId),
        [tables, activeTableId],
    );

    const handleSendUnsentKOT = async () => {
        if (!order || unsentItems.length === 0) return;
        const ids = unsentItems.map((i) => String(i.id || (i as any)._id));
        try {
            await sendKOT(order.id, ids);
            ReactNativeHapticFeedback.trigger('notificationSuccess');
            await loadDetails();
        } catch (err: any) {
            Alert.alert('Error', err?.message || 'Could not send KOT to kitchen');
        }
    };

    const handleUnsentQty = async (item: OrderItem, delta: number) => {
        if (!order) return;
        const itemId = String(item.id || (item as any)._id);
        const nextQty = item.quantity + delta;
        try {
            if (nextQty <= 0) {
                const updated = await removeUnsentItem(order.id, itemId);
                if (updated) setOrder(updated);
                else await loadDetails();
            } else {
                const updated = await updateUnsentItem(order.id, itemId, { quantity: nextQty });
                if (updated) setOrder(updated);
                else await loadDetails();
            }
            ReactNativeHapticFeedback.trigger('selection');
        } catch (err: any) {
            Alert.alert('Error', err?.message || 'Could not update item');
        }
    };

    const handleDeleteUnsent = async (item: OrderItem) => {
        if (!order) return;
        const itemId = String(item.id || (item as any)._id);
        try {
            const updated = await removeUnsentItem(order.id, itemId);
            if (updated) setOrder(updated);
            else await loadDetails();
            ReactNativeHapticFeedback.trigger('impactLight');
        } catch (err: any) {
            Alert.alert('Error', err?.message || 'Could not remove item');
        }
    };

    const handleRequestBill = async () => {
        if (!order || order.billRequested) return;
        try {
            const res = await requestBill(order.id);
            if (res?.order) setOrder(res.order);
            else await loadDetails();
            ReactNativeHapticFeedback.trigger('notificationSuccess');
        } catch (err: any) {
            Alert.alert('Error', err?.message || 'Could not request bill');
        }
    };

    const handleOpenTransfer = async () => {
        await fetchTables();
        setShowTransferModal(true);
    };

    const handleSelectTransferTable = (target: Table) => {
        if (!order) return;
        Alert.alert(
            'Transfer Table',
            `Move Table ${activeTableNumber}'s order to Table ${target.number}?`,
            [
                { text: 'Cancel', style: 'cancel' },
                {
                    text: 'Transfer',
                    onPress: async () => {
                        try {
                            const res = await transferTable(order.id, target.id);
                            setShowTransferModal(false);
                            ReactNativeHapticFeedback.trigger('notificationSuccess');
                            const nextOrder = res?.order;
                            if (nextOrder) setOrder(nextOrder);
                            navigation.setParams({
                                tableId: target.id,
                                tableNumber: target.number,
                                orderId: order.id,
                            });
                        } catch (err: any) {
                            Alert.alert('Transfer Failed', err?.message || 'Could not transfer table');
                        }
                    },
                },
            ],
        );
    };

    const handleCancelOrder = () => {
        if (!order) return;
        Alert.alert(
            'Cancel Order',
            `Cancel Table ${activeTableNumber}'s order and free the table?`,
            [
                { text: 'Keep Order', style: 'cancel' },
                {
                    text: 'Cancel Order',
                    style: 'destructive',
                    onPress: async () => {
                        try {
                            await cancelOrder(order.id);
                            ReactNativeHapticFeedback.trigger('notificationWarning');
                            navigation.goBack();
                        } catch (err: any) {
                            Alert.alert('Error', err?.message || 'Could not cancel order');
                        }
                    },
                },
            ],
        );
    };

    const handleAddItems = () => {
        navigation.navigate('OrderScreen', {
            tableId: activeTableId,
            tableNumber: activeTableNumber,
            orderId: order?.id || orderId,
            guestCount: order?.guestCount,
            customerName: order?.customerName,
            customerPhone: order?.customerPhone,
        });
    };

    const waiterLabel =
        order?.waiterName
            ? user?.id && order.waiterId === user.id
                ? 'You'
                : order.waiterName
            : 'Staff';

    const seatedText = order?.createdAt ? `Seated ${timeAgo(order.createdAt)}` : 'Active';
    const isBillRequested = Boolean(order?.billRequested || order?.status === 'BILLED');
    const isClosed = order?.status === 'PAID' || order?.status === 'CANCELLED';

    return (
        <SafeAreaView style={styles.container} edges={['top']}>
            {/* Header */}
            <View style={styles.header}>
                <BackCircleButton onPress={() => navigation.goBack()} />
                <View style={styles.headerCenter}>
                    <View style={styles.headerTitleRow}>
                        <Text style={styles.title}>Table {activeTableNumber}</Text>
                        {currentTable?.section ? (
                            <View style={styles.sectionPill}>
                                <Text style={styles.sectionPillText}>{currentTable.section}</Text>
                            </View>
                        ) : null}
                    </View>
                    <View style={styles.headerMetaRow}>
                        {order?.guestCount ? (
                            <View style={styles.metaChip}>
                                <AppIcon
                                    name="customers"
                                    size={11}
                                    color={AppleColors.labelSecondary}
                                    strokeWidth={2.2}
                                />
                                <Text style={styles.metaChipText}>{order.guestCount} pax</Text>
                            </View>
                        ) : null}
                        <Text style={styles.headerMetaText}>
                            {seatedText} · {waiterLabel}
                        </Text>
                    </View>
                </View>

                {!isClosed && (
                    <View style={styles.headerActions}>
                        <TouchableOpacity
                            style={styles.iconCircleBtn}
                            onPress={handleOpenTransfer}
                            accessibilityLabel="Transfer table"
                        >
                            <AppIcon
                                name="transfer"
                                size={17}
                                color={AppleColors.blueVibrant}
                                strokeWidth={2.2}
                            />
                        </TouchableOpacity>
                        {order?.status === 'OPEN' && (
                            <TouchableOpacity
                                style={[styles.iconCircleBtn, styles.cancelCircleBtn]}
                                onPress={handleCancelOrder}
                                accessibilityLabel="Cancel order"
                            >
                                <AppIcon
                                    name="cancel"
                                    size={17}
                                    color={AppleColors.red}
                                    strokeWidth={2.1}
                                />
                            </TouchableOpacity>
                        )}
                    </View>
                )}
            </View>

            {loading && !order ? (
                <View style={styles.loaderBox}>
                    <ActivityIndicator size="large" color={AppleColors.blueVibrant} />
                </View>
            ) : (
                <FlatList
                    data={order?.items || []}
                    keyExtractor={(item, idx) => String(item.id || (item as any)._id || idx)}
                    contentContainerStyle={[
                        styles.listContent,
                        { paddingBottom: 150 + insets.bottom },
                    ]}
                    refreshControl={
                        <RefreshControl refreshing={refreshing} onRefresh={() => loadDetails(true)} />
                    }
                    ListHeaderComponent={
                        <>
                            {/* Order Summary Card */}
                            <View style={styles.summaryCard}>
                                <View style={styles.summaryTop}>
                                    <View>
                                        <Text style={styles.summaryEyebrow}>Running Total</Text>
                                        <Text style={styles.summaryTotal}>
                                            {inrFormat(order?.totalAmountINR || 0)}
                                        </Text>
                                    </View>
                                    {isBillRequested ? (
                                        <View style={styles.billReqBadge}>
                                            <AppIcon
                                                name="check_circle"
                                                size={14}
                                                color={AppleColors.peachInk}
                                                strokeWidth={2.3}
                                            />
                                            <Text style={styles.billReqBadgeText}>
                                                {order?.status === 'BILLED'
                                                    ? 'Billed'
                                                    : 'Bill Requested'}
                                            </Text>
                                        </View>
                                    ) : (
                                        <View style={styles.openBadge}>
                                            <Text style={styles.openBadgeText}>
                                                {order?.items?.length || 0} items
                                            </Text>
                                        </View>
                                    )}
                                </View>

                                {(order?.customerName || order?.customerPhone) && (
                                    <View style={styles.customerRow}>
                                        <AppIcon
                                            name="profile"
                                            size={13}
                                            color={AppleColors.labelSecondary}
                                            strokeWidth={2}
                                        />
                                        <Text style={styles.customerText}>
                                            {[order.customerName, order.customerPhone]
                                                .filter(Boolean)
                                                .join(' · ')}
                                        </Text>
                                    </View>
                                )}
                            </View>

                            {unsentItems.length > 0 && (
                                <TouchableOpacity
                                    style={styles.sendUnsentBtn}
                                    onPress={handleSendUnsentKOT}
                                    disabled={isSubmitting}
                                    activeOpacity={0.85}
                                >
                                    <AppIcon name="send" size={16} color="#FFFFFF" strokeWidth={2.2} />
                                    <Text style={styles.sendUnsentText}>
                                        Send Unsent KOT ({unsentItems.length}{' '}
                                        {unsentItems.length === 1 ? 'item' : 'items'})
                                    </Text>
                                </TouchableOpacity>
                            )}

                            <Text style={styles.sectionHeading}>Ordered Items</Text>
                        </>
                    }
                    renderItem={({ item }) => {
                        const prep = getPrepState(item);
                        const badge = PREP_BADGE[prep];
                        const isReady = prep === 'READY';
                        const isUnsent = prep === 'UNSENT';
                        return (
                            <View style={[styles.itemCard, isReady && styles.itemCardReady]}>
                                <View style={styles.itemTop}>
                                    <View style={styles.itemInfo}>
                                        <Text style={styles.itemName}>
                                            {item.quantity}× {item.name}
                                        </Text>
                                        {item.variantName ? (
                                            <Text style={styles.itemVariant}>{item.variantName}</Text>
                                        ) : null}
                                        {item.notes ? (
                                            <View style={styles.noteRow}>
                                                <AppIcon
                                                    name="note"
                                                    size={12}
                                                    color={AppleColors.peachInk}
                                                    strokeWidth={2}
                                                />
                                                <Text style={styles.itemNote}>{item.notes}</Text>
                                            </View>
                                        ) : null}
                                    </View>

                                    <View style={styles.itemRight}>
                                        <Text style={styles.itemPrice}>
                                            {inrFormat(item.priceAtOrderTime * item.quantity)}
                                        </Text>
                                        <View style={[styles.prepPill, { backgroundColor: badge.bg }]}>
                                            {isReady && <View style={styles.readyDot} />}
                                            <Text style={[styles.prepText, { color: badge.text }]}>
                                                {badge.label}
                                            </Text>
                                        </View>
                                    </View>
                                </View>

                                {isUnsent && !isClosed && (
                                    <View style={styles.unsentControls}>
                                        <View style={styles.qtyControl}>
                                            <TouchableOpacity
                                                style={styles.qtyBtn}
                                                onPress={() => handleUnsentQty(item, -1)}
                                                disabled={isSubmitting}
                                            >
                                                <AppIcon
                                                    name="minus"
                                                    size={13}
                                                    color={AppleColors.label}
                                                    strokeWidth={2.4}
                                                />
                                            </TouchableOpacity>
                                            <Text style={styles.qtyValue}>{item.quantity}</Text>
                                            <TouchableOpacity
                                                style={styles.qtyBtn}
                                                onPress={() => handleUnsentQty(item, 1)}
                                                disabled={isSubmitting}
                                            >
                                                <AppIcon
                                                    name="plus"
                                                    size={13}
                                                    color={AppleColors.label}
                                                    strokeWidth={2.4}
                                                />
                                            </TouchableOpacity>
                                        </View>
                                        <TouchableOpacity
                                            style={styles.deleteBtn}
                                            onPress={() => handleDeleteUnsent(item)}
                                            disabled={isSubmitting}
                                        >
                                            <AppIcon
                                                name="trash"
                                                size={15}
                                                color={AppleColors.red}
                                                strokeWidth={2.1}
                                            />
                                        </TouchableOpacity>
                                    </View>
                                )}
                            </View>
                        );
                    }}
                    ListEmptyComponent={
                        <View style={styles.emptyBox}>
                            <Text style={styles.emptyText}>No items on this table yet.</Text>
                        </View>
                    }
                />
            )}

            {/* Bottom Action Bar */}
            {!isClosed && (
                <View
                    style={[
                        styles.footer,
                        { paddingBottom: Math.max(insets.bottom, 14) },
                    ]}
                >
                    <View style={styles.footerRow}>
                        <TouchableOpacity
                            style={styles.primaryCta}
                            onPress={handleAddItems}
                            activeOpacity={0.85}
                        >
                            <AppIcon name="plus" size={17} color="#FFFFFF" strokeWidth={2.5} />
                            <Text style={styles.primaryCtaText}>Add Items</Text>
                        </TouchableOpacity>

                        <TouchableOpacity
                            style={[
                                styles.secondaryCta,
                                isBillRequested && styles.secondaryCtaDone,
                            ]}
                            onPress={handleRequestBill}
                            disabled={isSubmitting || isBillRequested}
                            activeOpacity={0.8}
                        >
                            <AppIcon
                                name={isBillRequested ? 'check' : 'eod'}
                                size={16}
                                color={
                                    isBillRequested ? AppleColors.mintInk : AppleColors.peachInk
                                }
                                strokeWidth={2.3}
                            />
                            <Text
                                style={[
                                    styles.secondaryCtaText,
                                    isBillRequested && styles.secondaryCtaTextDone,
                                ]}
                            >
                                {isBillRequested ? 'Bill Requested ✓' : 'Request Bill'}
                            </Text>
                        </TouchableOpacity>
                    </View>

                    {canSettleBill && order?.id && (
                        <TouchableOpacity
                            style={styles.settleBtn}
                            onPress={() => navigation.navigate('Billing', { orderId: order.id })}
                            activeOpacity={0.85}
                        >
                            <AppIcon name="pos" size={16} color="#FFFFFF" strokeWidth={2.2} />
                            <Text style={styles.settleBtnText}>Settle Bill</Text>
                        </TouchableOpacity>
                    )}
                </View>
            )}

            {/* Transfer Table Sheet */}
            <Modal
                visible={showTransferModal}
                transparent
                statusBarTranslucent
                animationType="slide"
                onRequestClose={() => setShowTransferModal(false)}
            >
                <View style={styles.modalOverlay}>
                    <Pressable
                        style={styles.modalBackdrop}
                        onPress={() => setShowTransferModal(false)}
                    />
                    <View
                        style={[
                            styles.sheet,
                            { paddingBottom: Math.max(insets.bottom, Spacing.xxl) },
                        ]}
                    >
                        <View style={styles.handle} />
                        <View style={styles.sheetHeader}>
                            <View>
                                <Text style={styles.sheetTitle}>Transfer Table {activeTableNumber}</Text>
                                <Text style={styles.sheetSub}>
                                    Choose an available table to move this order
                                </Text>
                            </View>
                            <TouchableOpacity
                                style={styles.closeCircle}
                                onPress={() => setShowTransferModal(false)}
                            >
                                <AppIcon
                                    name="close"
                                    size={16}
                                    color={AppleColors.labelSecondary}
                                    strokeWidth={2.2}
                                />
                            </TouchableOpacity>
                        </View>

                        <FlatList
                            data={availableTransferTables}
                            keyExtractor={(t) => t.id}
                            style={{ maxHeight: 340 }}
                            renderItem={({ item }) => (
                                <TouchableOpacity
                                    style={styles.transferOption}
                                    onPress={() => handleSelectTransferTable(item)}
                                    disabled={isSubmitting}
                                >
                                    <View style={styles.transferLeft}>
                                        <View style={styles.transferIcon}>
                                            <AppIcon
                                                name="tables"
                                                size={16}
                                                color={AppleColors.mintInk}
                                                strokeWidth={2.1}
                                            />
                                        </View>
                                        <View>
                                            <Text style={styles.transferNum}>Table {item.number}</Text>
                                            <Text style={styles.transferMeta}>
                                                {item.capacity} seats
                                                {item.section ? ` · ${item.section}` : ''}
                                            </Text>
                                        </View>
                                    </View>
                                    <AppIcon
                                        name="chevron_right"
                                        size={16}
                                        color={AppleColors.labelTertiary}
                                        strokeWidth={2.2}
                                    />
                                </TouchableOpacity>
                            )}
                            ListEmptyComponent={
                                <Text style={styles.emptyTransfer}>
                                    No available tables to transfer to right now.
                                </Text>
                            }
                        />
                    </View>
                </View>
            </Modal>
        </SafeAreaView>
    );
}

const styles = StyleSheet.create({
    container: { flex: 1, backgroundColor: AppleColors.canvas },
    header: {
        flexDirection: 'row',
        alignItems: 'center',
        paddingHorizontal: Spacing.lg,
        paddingVertical: 10,
        gap: 12,
    },
    headerCenter: { flex: 1 },
    headerTitleRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
    title: {
        fontSize: 20,
        fontWeight: '800',
        color: AppleColors.label,
        letterSpacing: -0.4,
    },
    sectionPill: {
        backgroundColor: AppleColors.skyBg,
        borderRadius: AppleRadius.pill,
        paddingHorizontal: 9,
        paddingVertical: 3,
    },
    sectionPillText: { fontSize: 11, fontWeight: '700', color: AppleColors.blueVibrant },
    headerMetaRow: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 3 },
    metaChip: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 4,
        backgroundColor: AppleColors.surface,
        borderRadius: AppleRadius.pill,
        paddingHorizontal: 7,
        paddingVertical: 2,
        borderWidth: 1,
        borderColor: AppleColors.borderSoft,
    },
    metaChipText: { fontSize: 11, fontWeight: '700', color: AppleColors.labelSecondary },
    headerMetaText: { fontSize: 12, color: AppleColors.labelSecondary, fontWeight: '500' },
    headerActions: { flexDirection: 'row', alignItems: 'center', gap: 8 },
    iconCircleBtn: {
        width: 38,
        height: 38,
        borderRadius: 19,
        backgroundColor: AppleColors.surface,
        borderWidth: 1,
        borderColor: AppleColors.borderSoft,
        alignItems: 'center',
        justifyContent: 'center',
        ...AppleShadows.circleBtn,
    },
    cancelCircleBtn: {
        backgroundColor: AppleColors.roseBg,
        borderColor: 'rgba(255, 59, 48, 0.20)',
    },
    loaderBox: { flex: 1, alignItems: 'center', justifyContent: 'center' },
    listContent: { padding: Spacing.lg },
    summaryCard: {
        backgroundColor: AppleColors.surface,
        borderRadius: AppleRadius.card,
        padding: 16,
        borderWidth: 1,
        borderColor: AppleColors.borderSoft,
        marginBottom: 14,
        ...AppleShadows.card,
    },
    summaryTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
    summaryEyebrow: {
        fontSize: 11,
        fontWeight: '700',
        color: AppleColors.labelTertiary,
        textTransform: 'uppercase',
        letterSpacing: 0.6,
    },
    summaryTotal: {
        fontSize: 26,
        fontWeight: '800',
        color: AppleColors.label,
        letterSpacing: -0.6,
        marginTop: 2,
        fontVariant: ['tabular-nums'],
    },
    openBadge: {
        backgroundColor: AppleColors.skyBg,
        borderRadius: AppleRadius.pill,
        paddingHorizontal: 11,
        paddingVertical: 5,
    },
    openBadgeText: { fontSize: 12, fontWeight: '700', color: AppleColors.blueVibrant },
    billReqBadge: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 5,
        backgroundColor: AppleColors.peachBg,
        borderRadius: AppleRadius.pill,
        paddingHorizontal: 11,
        paddingVertical: 5,
    },
    billReqBadgeText: { fontSize: 12, fontWeight: '800', color: AppleColors.peachInk },
    customerRow: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
        marginTop: 12,
        paddingTop: 10,
        borderTopWidth: StyleSheet.hairlineWidth,
        borderTopColor: AppleColors.hairline,
    },
    customerText: { fontSize: 13, fontWeight: '600', color: AppleColors.labelSecondary },
    sendUnsentBtn: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 8,
        backgroundColor: AppleColors.amber,
        borderRadius: AppleRadius.squircle,
        paddingVertical: 13,
        marginBottom: 14,
        ...AppleShadows.card,
    },
    sendUnsentText: { color: '#FFFFFF', fontSize: 14, fontWeight: '800' },
    sectionHeading: {
        fontSize: 12,
        fontWeight: '700',
        color: AppleColors.labelSecondary,
        textTransform: 'uppercase',
        letterSpacing: 0.6,
        marginBottom: 10,
    },
    itemCard: {
        backgroundColor: AppleColors.surface,
        borderRadius: AppleRadius.card,
        padding: 14,
        marginBottom: 10,
        borderWidth: 1,
        borderColor: AppleColors.borderSoft,
        ...AppleShadows.card,
    },
    itemCardReady: {
        backgroundColor: '#F3FCF7',
        borderColor: 'rgba(52, 199, 89, 0.45)',
        borderWidth: 1.5,
    },
    itemTop: {
        flexDirection: 'row',
        justifyContent: 'space-between',
        alignItems: 'flex-start',
        gap: 10,
    },
    itemInfo: { flex: 1 },
    itemName: { fontSize: 15, fontWeight: '700', color: AppleColors.label },
    itemVariant: { fontSize: 12, color: AppleColors.labelTertiary, marginTop: 2 },
    noteRow: { flexDirection: 'row', alignItems: 'center', gap: 4, marginTop: 4 },
    itemNote: { fontSize: 12, color: AppleColors.peachInk, fontWeight: '500' },
    itemRight: { alignItems: 'flex-end', gap: 6 },
    itemPrice: {
        fontSize: 15,
        fontWeight: '800',
        color: AppleColors.label,
        fontVariant: ['tabular-nums'],
    },
    prepPill: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 5,
        borderRadius: AppleRadius.pill,
        paddingHorizontal: 9,
        paddingVertical: 4,
    },
    readyDot: {
        width: 7,
        height: 7,
        borderRadius: 3.5,
        backgroundColor: AppleColors.green,
    },
    prepText: { fontSize: 11, fontWeight: '800' },
    unsentControls: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        marginTop: 12,
        paddingTop: 10,
        borderTopWidth: StyleSheet.hairlineWidth,
        borderTopColor: AppleColors.hairline,
    },
    qtyControl: {
        flexDirection: 'row',
        alignItems: 'center',
        backgroundColor: AppleColors.surfaceSecondary,
        borderRadius: AppleRadius.pill,
        padding: 3,
    },
    qtyBtn: {
        width: 28,
        height: 28,
        borderRadius: 14,
        backgroundColor: AppleColors.surface,
        alignItems: 'center',
        justifyContent: 'center',
    },
    qtyValue: {
        fontSize: 14,
        fontWeight: '800',
        color: AppleColors.label,
        marginHorizontal: 10,
        fontVariant: ['tabular-nums'],
    },
    deleteBtn: {
        width: 34,
        height: 34,
        borderRadius: 17,
        backgroundColor: AppleColors.roseBg,
        alignItems: 'center',
        justifyContent: 'center',
    },
    emptyBox: { alignItems: 'center', paddingVertical: 40 },
    emptyText: { fontSize: 14, color: AppleColors.labelTertiary },
    footer: {
        position: 'absolute',
        bottom: 0,
        left: 0,
        right: 0,
        backgroundColor: AppleColors.surface,
        borderTopWidth: StyleSheet.hairlineWidth,
        borderTopColor: AppleColors.hairline,
        paddingHorizontal: Spacing.lg,
        paddingTop: 12,
        gap: 8,
        ...AppleShadows.sheet,
    },
    footerRow: { flexDirection: 'row', gap: 10 },
    primaryCta: {
        flex: 1,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 6,
        backgroundColor: AppleColors.blueVibrant,
        borderRadius: AppleRadius.squircle,
        paddingVertical: 14,
        ...AppleShadows.heroBlue,
    },
    primaryCtaText: { color: '#FFFFFF', fontSize: 15, fontWeight: '700' },
    secondaryCta: {
        flex: 1,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 6,
        backgroundColor: AppleColors.peachBg,
        borderRadius: AppleRadius.squircle,
        paddingVertical: 14,
        borderWidth: 1,
        borderColor: 'rgba(234, 88, 12, 0.25)',
    },
    secondaryCtaDone: {
        backgroundColor: AppleColors.mintBg,
        borderColor: 'rgba(22, 163, 74, 0.25)',
    },
    secondaryCtaText: { color: AppleColors.peachInk, fontSize: 14, fontWeight: '800' },
    secondaryCtaTextDone: { color: AppleColors.mintInk },
    settleBtn: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 7,
        backgroundColor: AppleColors.label,
        borderRadius: AppleRadius.squircle,
        paddingVertical: 13,
    },
    settleBtnText: { color: '#FFFFFF', fontSize: 14, fontWeight: '700' },
    modalOverlay: { flex: 1, justifyContent: 'flex-end' },
    modalBackdrop: { ...StyleSheet.absoluteFillObject, backgroundColor: 'rgba(0,0,0,0.36)' },
    sheet: {
        backgroundColor: AppleColors.canvas,
        borderTopLeftRadius: 28,
        borderTopRightRadius: 28,
        padding: Spacing.xxl,
        ...AppleShadows.sheet,
    },
    handle: {
        width: 36,
        height: 4.5,
        backgroundColor: '#D1D1D6',
        borderRadius: 2.5,
        alignSelf: 'center',
        marginBottom: Spacing.lg,
    },
    sheetHeader: {
        flexDirection: 'row',
        justifyContent: 'space-between',
        alignItems: 'flex-start',
        marginBottom: 14,
    },
    sheetTitle: { fontSize: 20, fontWeight: '800', color: AppleColors.label },
    sheetSub: { fontSize: 13, color: AppleColors.labelSecondary, marginTop: 2 },
    closeCircle: {
        width: 32,
        height: 32,
        borderRadius: 16,
        backgroundColor: AppleColors.surface,
        borderWidth: 1,
        borderColor: AppleColors.borderSoft,
        alignItems: 'center',
        justifyContent: 'center',
    },
    transferOption: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        backgroundColor: AppleColors.surface,
        borderRadius: AppleRadius.card,
        padding: 14,
        marginBottom: 8,
        borderWidth: 1,
        borderColor: AppleColors.borderSoft,
    },
    transferLeft: { flexDirection: 'row', alignItems: 'center', gap: 10 },
    transferIcon: {
        width: 34,
        height: 34,
        borderRadius: 10,
        backgroundColor: AppleColors.mintBg,
        alignItems: 'center',
        justifyContent: 'center',
    },
    transferNum: { fontSize: 15, fontWeight: '700', color: AppleColors.label },
    transferMeta: { fontSize: 12, color: AppleColors.labelTertiary, marginTop: 1 },
    emptyTransfer: {
        textAlign: 'center',
        color: AppleColors.labelTertiary,
        paddingVertical: 28,
        fontSize: 14,
    },
});
