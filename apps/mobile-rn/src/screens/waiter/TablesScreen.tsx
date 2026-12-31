import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
    Alert,
    FlatList,
    Modal,
    Pressable,
    ScrollView,
    StyleSheet,
    Text,
    TextInput,
    TouchableOpacity,
    View,
} from 'react-native';
import { useFocusEffect, useNavigation } from '@react-navigation/native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import ReactNativeHapticFeedback from 'react-native-haptic-feedback';
import { AppleColors, AppleRadius, AppleShadows } from '../../constants/appleTheme';
import { Spacing } from '../../constants/theme';
import { useTablesStore } from '../../store/tablesStore';
import { useOrdersStore } from '../../store/ordersStore';
import { useAuthStore } from '../../store/authStore';
import { useNotificationsStore } from '../../store/notificationsStore';
import { Permission, hasPermission, useCapabilities } from '../../loyalty';
import { Order, Table } from '../../types';
import { AppIcon } from '../../components/AppIcon';
import QRScanner from '../../components/QRScanner';
import TableCard from '../../components/TableCard';

type TableFilter = 'ALL' | 'AVAILABLE' | 'OCCUPIED' | 'RESERVED' | 'CLEANING';

export default function TablesScreen() {
    const insets = useSafeAreaInsets();
    const navigation = useNavigation<any>();
    const user = useAuthStore((s) => s.user);
    const capabilities = useCapabilities();
    const canSettleBill = hasPermission(Permission.INVOICE_CREATE, user, capabilities.permissions);

    const { tables, isLoading, fetchTables, reserveTable, clearTable } = useTablesStore();
    const { orders, fetchActiveOrders } = useOrdersStore();
    const readyOrderIds = useNotificationsStore((s) => s.readyOrderIds);
    const readyTableIds = useNotificationsStore((s) => s.readyTableIds);
    const readyTableNumbers = useNotificationsStore((s) => s.readyTableNumbers);

    const [statusFilter, setStatusFilter] = useState<TableFilter>('ALL');
    const [sectionFilter, setSectionFilter] = useState<string>('ALL');
    const [myTablesOnly, setMyTablesOnly] = useState(false);
    const [showScanner, setShowScanner] = useState(false);

    // Start Table Order quick sheet state
    const [startSheetTable, setStartSheetTable] = useState<Table | null>(null);
    const [guestCount, setGuestCount] = useState(2);
    const [customerName, setCustomerName] = useState('');
    const [customerPhone, setCustomerPhone] = useState('');

    const refreshFloor = useCallback(async () => {
        await Promise.all([fetchTables(), fetchActiveOrders()]);
    }, [fetchTables, fetchActiveOrders]);

    useEffect(() => {
        refreshFloor();
    }, [refreshFloor]);

    useFocusEffect(
        useCallback(() => {
            refreshFloor();
        }, [refreshFloor]),
    );

    const ordersById = useMemo(() => {
        const map = new Map<string, Order>();
        for (const o of orders) {
            if (o.status !== 'PAID' && o.status !== 'CANCELLED') {
                map.set(o.id, o);
            }
        }
        return map;
    }, [orders]);

    const ordersByTableId = useMemo(() => {
        const map = new Map<string, Order>();
        for (const o of orders) {
            if (o.tableId && (o.status === 'OPEN' || o.status === 'BILLED')) {
                map.set(o.tableId, o);
            }
        }
        return map;
    }, [orders]);

    const getOrderForTable = useCallback(
        (table: Table): Order | null => {
            if (table.currentOrder && table.currentOrder.status !== 'PAID' && table.currentOrder.status !== 'CANCELLED') {
                return table.currentOrder;
            }
            if (table.currentOrderId && ordersById.has(table.currentOrderId)) {
                return ordersById.get(table.currentOrderId) || null;
            }
            return ordersByTableId.get(table.id) || null;
        },
        [ordersById, ordersByTableId],
    );

    const sections = useMemo(() => {
        const unique = new Set<string>();
        for (const t of tables) {
            const sec = t.section?.trim();
            if (sec) unique.add(sec);
        }
        return Array.from(unique);
    }, [tables]);

    const hasCleaningTables = useMemo(
        () => tables.some((t) => t.status === 'CLEANING'),
        [tables],
    );

    const statusOptions = useMemo<TableFilter[]>(() => {
        const base: TableFilter[] = ['ALL', 'AVAILABLE', 'OCCUPIED', 'RESERVED'];
        if (hasCleaningTables) base.push('CLEANING');
        return base;
    }, [hasCleaningTables]);

    const filteredTables = useMemo(() => {
        return tables.filter((t) => {
            if (statusFilter !== 'ALL' && t.status !== statusFilter) return false;
            if (sectionFilter !== 'ALL' && (t.section?.trim() || '') !== sectionFilter) {
                return false;
            }
            if (myTablesOnly) {
                if (t.status !== 'OCCUPIED') return false;
                const activeOrder = getOrderForTable(t);
                if (!activeOrder || activeOrder.waiterId !== user?.id) return false;
            }
            return true;
        });
    }, [tables, statusFilter, sectionFilter, myTablesOnly, getOrderForTable, user?.id]);

    const openStartSheet = (table: Table) => {
        setStartSheetTable(table);
        setGuestCount(Math.min(Math.max(1, table.capacity || 2), 2));
        setCustomerName('');
        setCustomerPhone('');
    };

    const getLockedOwner = useCallback(
        (table: Table, activeOrder: Order | null): string | null => {
            if (user?.role !== 'WAITER' || table.status !== 'OCCUPIED') return null;
            const resolved = activeOrder || table.currentOrder || null;
            if (!resolved) return 'another waiter';
            if (resolved.isLockedByOtherWaiter) {
                return resolved.waiterName || 'another waiter';
            }
            if (resolved.waiterId && user.id && String(resolved.waiterId) !== String(user.id)) {
                return resolved.waiterName || 'another waiter';
            }
            return null;
        },
        [user?.id, user?.role],
    );

    const handleTablePress = (table: Table) => {
        ReactNativeHapticFeedback.trigger('selection');
        const activeOrder = getOrderForTable(table);
        const lockedBy = getLockedOwner(table, activeOrder);
        if (lockedBy) {
            ReactNativeHapticFeedback.trigger('notificationWarning');
            Alert.alert(
                'Table Locked',
                `Table ${table.number} is currently active with ${lockedBy}. No other waiter can view or edit this table until the order is completed.`,
            );
            return;
        }
        const resolvedOrderId = table.currentOrderId || activeOrder?.id;

        if (table.status === 'OCCUPIED' && resolvedOrderId) {
            navigation.navigate('TableOrder', {
                tableId: table.id,
                tableNumber: table.number,
                orderId: resolvedOrderId,
            });
            return;
        }
        openStartSheet(table);
    };

    const handleOpenMenuFromSheet = () => {
        if (!startSheetTable) return;
        const target = startSheetTable;
        setStartSheetTable(null);
        navigation.navigate('OrderScreen', {
            tableId: target.id,
            tableNumber: target.number,
            guestCount,
            customerName: customerName.trim() || undefined,
            customerPhone: customerPhone.trim() || undefined,
        });
    };

    const handleLongPress = (table: Table) => {
        ReactNativeHapticFeedback.trigger('impactMedium');
        const activeOrder = getOrderForTable(table);
        const lockedBy = getLockedOwner(table, activeOrder);
        if (lockedBy) {
            Alert.alert(
                'Table Locked',
                `Table ${table.number} is currently active with ${lockedBy}. Wait until their order is completed.`,
            );
            return;
        }
        const resolvedOrderId = table.currentOrderId || activeOrder?.id;
        const actions: any[] = [];

        if (table.status === 'OCCUPIED' && resolvedOrderId) {
            actions.push({
                text: 'Open Live Table',
                onPress: () =>
                    navigation.navigate('TableOrder', {
                        tableId: table.id,
                        tableNumber: table.number,
                        orderId: resolvedOrderId,
                    }),
            });
            actions.push({
                text: 'Add Items to Order',
                onPress: () =>
                    navigation.navigate('OrderScreen', {
                        tableId: table.id,
                        tableNumber: table.number,
                        orderId: resolvedOrderId,
                        guestCount: activeOrder?.guestCount,
                    }),
            });
            if (canSettleBill) {
                actions.push({
                    text: 'Settle Bill',
                    onPress: () => navigation.navigate('Billing', { orderId: resolvedOrderId }),
                });
            }
        } else {
            actions.push({
                text: 'Start Table Order',
                onPress: () => openStartSheet(table),
            });
        }

        if (table.status === 'AVAILABLE') {
            actions.push({
                text: 'Mark Reserved',
                onPress: () => reserveTable(table.id).catch((e) => Alert.alert('Error', e.message)),
            });
        } else {
            actions.push({
                text: 'Mark Available',
                onPress: () => clearTable(table.id).catch((e) => Alert.alert('Error', e.message)),
            });
        }

        actions.push({ text: 'Cancel', style: 'cancel' });
        Alert.alert(`Table ${table.number}`, `${table.capacity} seats · ${table.status}`, actions);
    };

    const handleQRResult = (data: string) => {
        setShowScanner(false);
        let tableNumber: string | null = null;
        try {
            if (data.includes('table')) {
                const url = new URL(data);
                tableNumber = url.searchParams.get('id') || url.searchParams.get('number');
            }
        } catch {
            tableNumber = data.replace(/[^a-zA-Z0-9]/g, '');
        }
        if (!tableNumber) {
            Alert.alert('Invalid QR', 'Could not read a table number from this QR code.');
            return;
        }
        const matched = tables.find(
            (t) =>
                t.number === tableNumber ||
                t.id === tableNumber ||
                `T${t.number}` === tableNumber,
        );
        if (!matched) {
            Alert.alert('Table Not Found', `No table matching "${tableNumber}" was found.`);
            return;
        }
        ReactNativeHapticFeedback.trigger('impactLight');
        handleTablePress(matched);
    };

    const openCount = tables.filter((t) => t.status === 'AVAILABLE').length;
    const occupiedCount = tables.filter((t) => t.status === 'OCCUPIED').length;

    return (
        <View style={styles.container}>
            {/* Summary + QR & My Tables row */}
            <View style={styles.topRow}>
                <View style={styles.statsPill}>
                    <View style={[styles.statDot, { backgroundColor: AppleColors.green }]} />
                    <Text style={styles.statText}>{openCount} open</Text>
                    <View style={styles.statSep} />
                    <View style={[styles.statDot, { backgroundColor: AppleColors.red }]} />
                    <Text style={styles.statText}>{occupiedCount} active</Text>
                </View>

                <View style={styles.topActions}>
                    <TouchableOpacity
                        style={[styles.myTablesBtn, myTablesOnly && styles.myTablesBtnActive]}
                        onPress={() => {
                            ReactNativeHapticFeedback.trigger('selection');
                            setMyTablesOnly((v) => !v);
                        }}
                        activeOpacity={0.76}
                    >
                        <AppIcon
                            name="profile"
                            size={13}
                            color={myTablesOnly ? '#FFFFFF' : AppleColors.labelSecondary}
                            strokeWidth={2.2}
                        />
                        <Text
                            style={[
                                styles.myTablesText,
                                myTablesOnly && styles.myTablesTextActive,
                            ]}
                        >
                            My Tables
                        </Text>
                    </TouchableOpacity>

                    <TouchableOpacity
                        style={styles.qrButton}
                        onPress={() => setShowScanner(true)}
                        activeOpacity={0.8}
                    >
                        <AppIcon name="scan" size={14} color="#FFFFFF" strokeWidth={2.3} />
                        <Text style={styles.qrButtonText}>Scan QR</Text>
                    </TouchableOpacity>
                </View>
            </View>

            {/* Section Filter Pills (shown when tables have sections) */}
            {sections.length > 0 && (
                <ScrollView
                    horizontal
                    showsHorizontalScrollIndicator={false}
                    contentContainerStyle={styles.sectionScroll}
                    style={styles.sectionWrap}
                >
                    {['ALL', ...sections].map((sec) => {
                        const active = sectionFilter === sec;
                        return (
                            <TouchableOpacity
                                key={sec}
                                style={[styles.sectionPill, active && styles.sectionPillActive]}
                                onPress={() => setSectionFilter(sec)}
                            >
                                <Text
                                    style={[
                                        styles.sectionPillText,
                                        active && styles.sectionPillTextActive,
                                    ]}
                                >
                                    {sec === 'ALL' ? 'All Sections' : sec}
                                </Text>
                            </TouchableOpacity>
                        );
                    })}
                </ScrollView>
            )}

            {/* Status Filter Pills */}
            <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={styles.filterRow}
                style={styles.filterWrap}
            >
                {statusOptions.map((f) => {
                    const active = statusFilter === f;
                    const label = f === 'ALL' ? 'All' : f.charAt(0) + f.slice(1).toLowerCase();
                    return (
                        <TouchableOpacity
                            key={f}
                            style={[styles.filterPill, active && styles.filterPillActive]}
                            onPress={() => setStatusFilter(f)}
                        >
                            <Text style={[styles.filterText, active && styles.filterTextActive]}>
                                {label}
                            </Text>
                        </TouchableOpacity>
                    );
                })}
            </ScrollView>

            <FlatList
                data={filteredTables}
                numColumns={2}
                columnWrapperStyle={styles.row}
                keyExtractor={(item) => item.id}
                contentContainerStyle={styles.listContent}
                refreshing={isLoading}
                onRefresh={refreshFloor}
                renderItem={({ item }) => {
                    const activeOrder = getOrderForTable(item);
                    const hasReadyKot = Boolean(
                        readyTableIds[item.id] ||
                            readyTableNumbers[item.number] ||
                            (item.currentOrderId && readyOrderIds[item.currentOrderId]) ||
                            (activeOrder?.id && readyOrderIds[activeOrder.id]),
                    );
                    return (
                        <View style={styles.cardWrap}>
                            <TableCard
                                table={item}
                                order={activeOrder}
                                currentUserId={user?.id}
                                currentUserRole={user?.role}
                                hasReadyKot={hasReadyKot}
                                onPress={handleTablePress}
                                onLongPress={handleLongPress}
                            />
                        </View>
                    );
                }}
                ListEmptyComponent={
                    <View style={styles.emptyBox}>
                        <View style={styles.emptyIconTile}>
                            <AppIcon
                                name="tables"
                                size={24}
                                color={AppleColors.blueVibrant}
                                strokeWidth={1.9}
                            />
                        </View>
                        <Text style={styles.emptyTitle}>No matching tables</Text>
                        <Text style={styles.emptyHint}>
                            {myTablesOnly
                                ? 'You have no active tables right now.'
                                : 'Pull down to refresh the floor plan.'}
                        </Text>
                    </View>
                }
            />

            {/* Start Table Order Quick Sheet */}
            <Modal
                visible={!!startSheetTable}
                transparent
                statusBarTranslucent
                animationType="slide"
                onRequestClose={() => setStartSheetTable(null)}
            >
                <View style={styles.modalOverlay}>
                    <Pressable
                        style={styles.modalBackdrop}
                        onPress={() => setStartSheetTable(null)}
                    />
                    {startSheetTable && (
                        <View
                            style={[
                                styles.sheet,
                                { paddingBottom: Math.max(insets.bottom, Spacing.xxl) },
                            ]}
                        >
                            <View style={styles.handle} />
                            <View style={styles.sheetHeader}>
                                <View>
                                    <View style={styles.sheetTitleRow}>
                                        <Text style={styles.sheetTitle}>
                                            Table {startSheetTable.number}
                                        </Text>
                                        {startSheetTable.section ? (
                                            <View style={styles.sheetSectionPill}>
                                                <Text style={styles.sheetSectionText}>
                                                    {startSheetTable.section}
                                                </Text>
                                            </View>
                                        ) : null}
                                    </View>
                                    <Text style={styles.sheetSub}>
                                        {startSheetTable.capacity} seats ·{' '}
                                        {startSheetTable.status === 'RESERVED'
                                            ? 'Reserved'
                                            : 'Available'}
                                    </Text>
                                </View>
                                <TouchableOpacity
                                    style={styles.closeCircle}
                                    onPress={() => setStartSheetTable(null)}
                                >
                                    <AppIcon
                                        name="close"
                                        size={16}
                                        color={AppleColors.labelSecondary}
                                        strokeWidth={2.2}
                                    />
                                </TouchableOpacity>
                            </View>

                            {/* Guest Count Stepper */}
                            <View style={styles.paxCard}>
                                <View style={styles.paxLeft}>
                                    <View style={styles.paxIconWrap}>
                                        <AppIcon
                                            name="customers"
                                            size={18}
                                            color={AppleColors.blueVibrant}
                                            strokeWidth={2}
                                        />
                                    </View>
                                    <View>
                                        <Text style={styles.paxLabel}>Guests (Pax)</Text>
                                        <Text style={styles.paxHint}>
                                            Table capacity {startSheetTable.capacity}
                                        </Text>
                                    </View>
                                </View>
                                <View style={styles.stepper}>
                                    <TouchableOpacity
                                        style={styles.stepBtn}
                                        onPress={() => {
                                            ReactNativeHapticFeedback.trigger('selection');
                                            setGuestCount((c) => Math.max(1, c - 1));
                                        }}
                                    >
                                        <AppIcon
                                            name="minus"
                                            size={15}
                                            color={AppleColors.label}
                                            strokeWidth={2.4}
                                        />
                                    </TouchableOpacity>
                                    <Text style={styles.stepValue}>{guestCount}</Text>
                                    <TouchableOpacity
                                        style={styles.stepBtn}
                                        onPress={() => {
                                            ReactNativeHapticFeedback.trigger('selection');
                                            setGuestCount((c) => Math.min(30, c + 1));
                                        }}
                                    >
                                        <AppIcon
                                            name="plus"
                                            size={15}
                                            color={AppleColors.label}
                                            strokeWidth={2.4}
                                        />
                                    </TouchableOpacity>
                                </View>
                            </View>

                            {/* Optional Guest Details */}
                            <Text style={styles.fieldLabel}>Guest Name (Optional)</Text>
                            <TextInput
                                style={styles.input}
                                value={customerName}
                                onChangeText={setCustomerName}
                                placeholder="Walk-in guest name"
                                placeholderTextColor={AppleColors.labelTertiary}
                            />

                            <Text style={styles.fieldLabel}>Phone Number (Optional)</Text>
                            <TextInput
                                style={styles.input}
                                value={customerPhone}
                                onChangeText={setCustomerPhone}
                                placeholder="+91 98765 43210"
                                placeholderTextColor={AppleColors.labelTertiary}
                                keyboardType="phone-pad"
                            />

                            <TouchableOpacity
                                style={styles.openMenuBtn}
                                onPress={handleOpenMenuFromSheet}
                                activeOpacity={0.85}
                            >
                                <AppIcon name="menu" size={18} color="#FFFFFF" strokeWidth={2.1} />
                                <Text style={styles.openMenuText}>Open Menu</Text>
                            </TouchableOpacity>
                        </View>
                    )}
                </View>
            </Modal>

            <Modal visible={showScanner} animationType="slide" presentationStyle="fullScreen">
                <QRScanner onScan={handleQRResult} onClose={() => setShowScanner(false)} />
            </Modal>
        </View>
    );
}

const styles = StyleSheet.create({
    container: { flex: 1, backgroundColor: AppleColors.canvas },
    topRow: {
        flexDirection: 'row',
        justifyContent: 'space-between',
        alignItems: 'center',
        paddingHorizontal: Spacing.lg,
        paddingTop: 10,
        gap: 8,
    },
    statsPill: {
        flexDirection: 'row',
        alignItems: 'center',
        backgroundColor: AppleColors.surface,
        borderRadius: AppleRadius.pill,
        paddingHorizontal: 11,
        paddingVertical: 6,
        borderWidth: 1,
        borderColor: AppleColors.borderSoft,
        gap: 6,
    },
    statDot: { width: 7, height: 7, borderRadius: 3.5 },
    statText: {
        fontSize: 12,
        fontWeight: '700',
        color: AppleColors.labelSecondary,
        fontVariant: ['tabular-nums'],
    },
    statSep: {
        width: 1,
        height: 11,
        backgroundColor: AppleColors.hairline,
        marginHorizontal: 2,
    },
    topActions: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 8,
    },
    myTablesBtn: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 5,
        backgroundColor: AppleColors.surface,
        borderRadius: AppleRadius.pill,
        paddingHorizontal: 11,
        paddingVertical: 7,
        borderWidth: 1,
        borderColor: AppleColors.borderSoft,
    },
    myTablesBtnActive: {
        backgroundColor: AppleColors.label,
        borderColor: AppleColors.label,
    },
    myTablesText: {
        fontSize: 12,
        fontWeight: '700',
        color: AppleColors.labelSecondary,
    },
    myTablesTextActive: {
        color: '#FFFFFF',
    },
    qrButton: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 5,
        backgroundColor: AppleColors.blueVibrant,
        borderRadius: AppleRadius.pill,
        paddingHorizontal: 12,
        paddingVertical: 7,
        ...AppleShadows.circleBtn,
    },
    qrButtonText: { color: '#FFFFFF', fontWeight: '700', fontSize: 12 },
    sectionWrap: { maxHeight: 42, marginTop: 10 },
    sectionScroll: { paddingHorizontal: Spacing.lg, gap: 6, alignItems: 'center' },
    sectionPill: {
        backgroundColor: AppleColors.surface,
        borderRadius: AppleRadius.pill,
        paddingHorizontal: 12,
        paddingVertical: 6,
        borderWidth: 1,
        borderColor: AppleColors.borderSoft,
    },
    sectionPillActive: {
        backgroundColor: AppleColors.skyBg,
        borderColor: AppleColors.blueVibrant,
    },
    sectionPillText: {
        fontSize: 12,
        fontWeight: '600',
        color: AppleColors.labelSecondary,
    },
    sectionPillTextActive: {
        color: AppleColors.blueVibrant,
        fontWeight: '700',
    },
    filterWrap: { maxHeight: 42, marginTop: 8 },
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
        paddingVertical: 6,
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
    row: { justifyContent: 'space-between' },
    cardWrap: { width: '48.5%', marginBottom: 12 },
    emptyBox: { alignItems: 'center', marginTop: 64, paddingHorizontal: 24 },
    emptyIconTile: {
        width: 56,
        height: 56,
        borderRadius: 18,
        backgroundColor: AppleColors.skyBg,
        alignItems: 'center',
        justifyContent: 'center',
        marginBottom: 12,
    },
    emptyTitle: { fontSize: 16, fontWeight: '700', color: AppleColors.label },
    emptyHint: {
        fontSize: 13,
        color: AppleColors.labelTertiary,
        textAlign: 'center',
        marginTop: 4,
    },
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
        marginBottom: 16,
    },
    sheetTitleRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
    sheetTitle: {
        fontSize: 22,
        fontWeight: '800',
        color: AppleColors.label,
        letterSpacing: -0.4,
    },
    sheetSectionPill: {
        backgroundColor: AppleColors.skyBg,
        borderRadius: AppleRadius.pill,
        paddingHorizontal: 9,
        paddingVertical: 3,
    },
    sheetSectionText: {
        fontSize: 11,
        fontWeight: '700',
        color: AppleColors.blueVibrant,
    },
    sheetSub: {
        fontSize: 13,
        fontWeight: '500',
        color: AppleColors.labelSecondary,
        marginTop: 2,
    },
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
    paxCard: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        backgroundColor: AppleColors.surface,
        borderRadius: AppleRadius.card,
        padding: 14,
        borderWidth: 1,
        borderColor: AppleColors.borderSoft,
        marginBottom: 14,
        ...AppleShadows.card,
    },
    paxLeft: { flexDirection: 'row', alignItems: 'center', gap: 10 },
    paxIconWrap: {
        width: 36,
        height: 36,
        borderRadius: 11,
        backgroundColor: AppleColors.skyBg,
        alignItems: 'center',
        justifyContent: 'center',
    },
    paxLabel: { fontSize: 15, fontWeight: '700', color: AppleColors.label },
    paxHint: { fontSize: 12, color: AppleColors.labelTertiary, marginTop: 1 },
    stepper: {
        flexDirection: 'row',
        alignItems: 'center',
        backgroundColor: AppleColors.surfaceSecondary,
        borderRadius: AppleRadius.pill,
        padding: 4,
    },
    stepBtn: {
        width: 34,
        height: 34,
        borderRadius: 17,
        backgroundColor: AppleColors.surface,
        alignItems: 'center',
        justifyContent: 'center',
        ...AppleShadows.circleBtn,
    },
    stepValue: {
        fontSize: 16,
        fontWeight: '800',
        color: AppleColors.label,
        minWidth: 32,
        textAlign: 'center',
        fontVariant: ['tabular-nums'],
    },
    fieldLabel: {
        fontSize: 11,
        fontWeight: '700',
        color: AppleColors.labelSecondary,
        textTransform: 'uppercase',
        letterSpacing: 0.6,
        marginBottom: 6,
        marginTop: 8,
    },
    input: {
        backgroundColor: AppleColors.surface,
        borderRadius: AppleRadius.squircle,
        paddingHorizontal: 14,
        paddingVertical: 12,
        fontSize: 15,
        color: AppleColors.label,
        borderWidth: 1,
        borderColor: AppleColors.borderSoft,
    },
    openMenuBtn: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 8,
        backgroundColor: AppleColors.blueVibrant,
        borderRadius: AppleRadius.squircle,
        paddingVertical: 15,
        marginTop: 18,
        ...AppleShadows.heroBlue,
    },
    openMenuText: { color: '#FFFFFF', fontSize: 16, fontWeight: '700' },
});
