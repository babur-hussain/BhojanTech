import { useEffect } from 'react';
import { onSocketEvent } from '../services/socket';
import { SocketEvents } from '../constants/socketEvents';
import { useOrdersStore } from '../store/ordersStore';
import { useTablesStore } from '../store/tablesStore';
import { useNotificationsStore } from '../store/notificationsStore';
import { useMenuStore } from '../store/menuStore';
import { usePrintBridgeStore } from '../store/printBridgeStore';
import ReactNativeHapticFeedback from 'react-native-haptic-feedback';

export function useSocket() {
    const upsertOrder = useOrdersStore((s) => s.upsertOrder);
    const removeOrder = useOrdersStore((s) => s.removeOrder);
    const upsertTable = useTablesStore((s) => s.upsertTable);
    const removeTableLocal = useTablesStore((s) => s.removeTableLocal);
    const incrementUnread = useNotificationsStore((s) => s.increment);

    useEffect(() => {
        let menuDebounceTimer: ReturnType<typeof setTimeout> | null = null;
        const unsubs = [
            onSocketEvent(SocketEvents.ORDER_UPDATE, (data: any) => {
                if (data?.order) {
                    const normalized = { ...data.order, id: data.order.id || data.order._id };
                    upsertOrder(normalized);
                } else if (data?.type === 'ORDER_COMPLETED' && data?.orderId) {
                    removeOrder(String(data.orderId));
                }
                if (data?.type === 'NEW_ORDER' || data?.type === 'BILL_REQUESTED') {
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
            onSocketEvent(SocketEvents.KOT_UPDATE, () => {
                incrementUnread();
            }),
            onSocketEvent(SocketEvents.WAITER_NOTIFICATION, () => {
                incrementUnread();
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
    }, []);
}
