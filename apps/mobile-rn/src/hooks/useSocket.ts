import { useEffect } from 'react';
import { onSocketEvent } from '../services/socket';
import { SocketEvents } from '../constants/socketEvents';
import { useOrdersStore } from '../store/ordersStore';
import { useTablesStore } from '../store/tablesStore';
import { useNotificationsStore } from '../store/notificationsStore';
import { useMenuStore } from '../store/menuStore';
import { usePrintBridgeStore } from '../store/printBridgeStore';
import ReactNativeHapticFeedback from 'react-native-haptic-feedback';

function resolveTableLabel(tableNumber?: string): string {
    if (!tableNumber) return 'Table';
    return tableNumber === 'TAKEAWAY' ? 'Takeaway' : `Table ${tableNumber}`;
}

export function useSocket() {
    const upsertOrder = useOrdersStore((s) => s.upsertOrder);
    const removeOrder = useOrdersStore((s) => s.removeOrder);
    const upsertTable = useTablesStore((s) => s.upsertTable);
    const syncOrderOnTable = useTablesStore((s) => s.syncOrderOnTable);
    const updateTableStatus = useTablesStore((s) => s.updateTableStatus);
    const removeTableLocal = useTablesStore((s) => s.removeTableLocal);
    const incrementUnread = useNotificationsStore((s) => s.increment);
    const addAlert = useNotificationsStore((s) => s.addAlert);
    const markReadyForTarget = useNotificationsStore((s) => s.markReadyForTarget);
    const clearReadyForTarget = useNotificationsStore((s) => s.clearReadyForTarget);

    useEffect(() => {
        let menuDebounceTimer: ReturnType<typeof setTimeout> | null = null;
        const unsubs = [
            onSocketEvent(SocketEvents.ORDER_UPDATE, (data: any) => {
                if (data?.order) {
                    const normalized = { ...data.order, id: data.order.id || data.order._id };
                    upsertOrder(normalized);
                    syncOrderOnTable(normalized);
                } else if (data?.type === 'ORDER_COMPLETED' && data?.orderId) {
                    removeOrder(String(data.orderId));
                    clearReadyForTarget({ orderId: String(data.orderId) });
                }

                if (data?.type === 'ORDER_TRANSFERRED') {
                    if (data?.sourceTable) {
                        const normalizedSource = {
                            ...data.sourceTable,
                            id: data.sourceTable.id || data.sourceTable._id,
                        };
                        upsertTable(normalizedSource);
                    } else if (data?.previousTableId) {
                        updateTableStatus(String(data.previousTableId), 'AVAILABLE', undefined);
                    }
                    if (data?.targetTable) {
                        const normalizedTarget = {
                            ...data.targetTable,
                            id: data.targetTable.id || data.targetTable._id,
                        };
                        upsertTable(normalizedTarget);
                    }
                    if (!data?.sourceTable && !data?.targetTable) {
                        useTablesStore.getState().fetchTables();
                    }
                    ReactNativeHapticFeedback.trigger('impactLight');
                }

                if (data?.type === 'BILL_REQUESTED') {
                    const tableNum = data?.order?.tableNumber || data?.tableNumber;
                    const orderId = data?.order?.id || data?.order?._id || data?.orderId;
                    const tableId = data?.order?.tableId || data?.tableId;
                    addAlert({
                        type: 'BILL_REQUESTED',
                        title: `Bill Requested · ${resolveTableLabel(tableNum)}`,
                        message: `${resolveTableLabel(tableNum)} is ready for billing`,
                        tableId: tableId ? String(tableId) : undefined,
                        tableNumber: tableNum ? String(tableNum) : undefined,
                        orderId: orderId ? String(orderId) : undefined,
                    });
                    ReactNativeHapticFeedback.trigger('notificationSuccess');
                } else if (data?.type === 'NEW_ORDER') {
                    incrementUnread();
                    ReactNativeHapticFeedback.trigger('notificationSuccess');
                }
            }),
            onSocketEvent(SocketEvents.TABLE_UPDATE, (data: any) => {
                if (data?.table) {
                    const normalized = { ...data.table, id: data.table.id || data.table._id };
                    upsertTable(normalized);
                } else if (data?.type === 'TABLE_DELETED' && data?.tableId) {
                    removeTableLocal(String(data.tableId));
                }
                ReactNativeHapticFeedback.trigger('impactLight');
            }),
            onSocketEvent(SocketEvents.KOT_CREATED, () => {
                incrementUnread();
                ReactNativeHapticFeedback.trigger('notificationWarning');
            }),
            onSocketEvent(SocketEvents.KOT_UPDATE, (data: any) => {
                const kot = data?.kot || data;
                const status = kot?.status || data?.status;
                const tableNum = kot?.tableNumber || data?.tableNumber;
                const orderId = kot?.orderId || data?.orderId;
                const tableId = data?.tableId;
                const kotId = kot?.id || kot?._id || data?.kotId;

                if (status === 'READY' || data?.type === 'KOT_READY') {
                    markReadyForTarget({
                        tableId: tableId ? String(tableId) : undefined,
                        tableNumber: tableNum ? String(tableNum) : undefined,
                        orderId: orderId ? String(orderId) : undefined,
                    });
                    addAlert({
                        type: 'KOT_READY',
                        title: `${resolveTableLabel(tableNum)} · Ready to Serve`,
                        message: data?.message || 'Kitchen items are ready for pickup',
                        tableId: tableId ? String(tableId) : undefined,
                        tableNumber: tableNum ? String(tableNum) : undefined,
                        orderId: orderId ? String(orderId) : undefined,
                        kotId: kotId ? String(kotId) : undefined,
                    });
                    ReactNativeHapticFeedback.trigger('notificationSuccess');
                } else {
                    incrementUnread();
                }
            }),
            onSocketEvent(SocketEvents.WAITER_NOTIFICATION, (data: any) => {
                const tableNum = data?.tableNumber || data?.kot?.tableNumber || data?.order?.tableNumber;
                const orderId = data?.orderId || data?.kot?.orderId || data?.order?.id || data?.order?._id;
                const tableId = data?.tableId || data?.order?.tableId;
                const kotId = data?.kotId || data?.kot?.id || data?.kot?._id;
                const isBillRequested = data?.type === 'BILL_REQUESTED';

                if (isBillRequested) {
                    addAlert({
                        type: 'BILL_REQUESTED',
                        title: `Bill Requested · ${resolveTableLabel(tableNum)}`,
                        message: data?.message || `${resolveTableLabel(tableNum)} requested the bill`,
                        tableId: tableId ? String(tableId) : undefined,
                        tableNumber: tableNum ? String(tableNum) : undefined,
                        orderId: orderId ? String(orderId) : undefined,
                    });
                } else {
                    markReadyForTarget({
                        tableId: tableId ? String(tableId) : undefined,
                        tableNumber: tableNum ? String(tableNum) : undefined,
                        orderId: orderId ? String(orderId) : undefined,
                    });
                    addAlert({
                        type: 'KOT_READY',
                        title: `${resolveTableLabel(tableNum)} · Ready to Serve`,
                        message:
                            data?.message ||
                            (data?.itemName
                                ? `${data.itemName} is ready from kitchen`
                                : 'Order is ready to serve'),
                        tableId: tableId ? String(tableId) : undefined,
                        tableNumber: tableNum ? String(tableNum) : undefined,
                        orderId: orderId ? String(orderId) : undefined,
                        kotId: kotId ? String(kotId) : undefined,
                    });
                }
                ReactNativeHapticFeedback.trigger('notificationSuccess');
            }),
            onSocketEvent(SocketEvents.MENU_UPDATE, () => {
                if (menuDebounceTimer) clearTimeout(menuDebounceTimer);
                menuDebounceTimer = setTimeout(() => {
                    useMenuStore.getState().fetchMenu();
                }, 300);
            }),
            onSocketEvent('connect', () => {
                usePrintBridgeStore.getState().subscribeSocketRoom();
            }),
            onSocketEvent(SocketEvents.PRINT_BRIDGE_STATUS, (payload: any) => {
                if (payload) {
                    usePrintBridgeStore.getState().applyStatus(payload);
                }
            }),
            onSocketEvent(SocketEvents.PRINT_BRIDGE_UNPAIRED, (payload: any) => {
                usePrintBridgeStore.getState().handleUnpaired(payload?.reason);
                ReactNativeHapticFeedback.trigger('notificationWarning');
            }),
            onSocketEvent(SocketEvents.PRINT_BRIDGE_JOB_RESULT, (payload: any) => {
                usePrintBridgeStore.getState().handleJobResult(payload);
            }),
        ];

        return () => {
            if (menuDebounceTimer) clearTimeout(menuDebounceTimer);
            unsubs.forEach((unsub) => unsub());
        };
    }, [
        addAlert,
        clearReadyForTarget,
        incrementUnread,
        markReadyForTarget,
        removeOrder,
        removeTableLocal,
        syncOrderOnTable,
        updateTableStatus,
        upsertOrder,
        upsertTable,
    ]);
}
