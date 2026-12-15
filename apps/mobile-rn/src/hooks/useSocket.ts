import { useEffect } from 'react';
import { onSocketEvent } from '../services/socket';
import { SocketEvents } from '../constants/socketEvents';
import { useOrdersStore } from '../store/ordersStore';
import { useTablesStore } from '../store/tablesStore';
import { useNotificationsStore } from '../store/notificationsStore';
import { useMenuStore } from '../store/menuStore';
import ReactNativeHapticFeedback from 'react-native-haptic-feedback';

export function useSocket() {
    const upsertOrder = useOrdersStore((s) => s.upsertOrder);
    const removeOrder = useOrdersStore((s) => s.removeOrder);
    const upsertTable = useTablesStore((s) => s.upsertTable);
    const removeTableLocal = useTablesStore((s) => s.removeTableLocal);
    const incrementUnread = useNotificationsStore((s) => s.increment);

    useEffect(() => {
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
                useMenuStore.getState().fetchMenu();
            }),
        ];

        return () => unsubs.forEach((unsub) => unsub());
    }, []);
}
