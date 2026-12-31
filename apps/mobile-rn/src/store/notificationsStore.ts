import { create } from 'zustand';

export type WaiterAlertType = 'KOT_READY' | 'BILL_REQUESTED' | 'ORDER_TRANSFERRED' | 'INFO';

export interface WaiterAlert {
    id: string;
    type: WaiterAlertType;
    title: string;
    message: string;
    tableId?: string;
    tableNumber?: string;
    orderId?: string;
    kotId?: string;
    createdAt: number;
    read: boolean;
}

interface NotificationsState {
    unreadCount: number;
    alerts: WaiterAlert[];
    latestBanner: WaiterAlert | null;
    readyOrderIds: Record<string, boolean>;
    readyTableIds: Record<string, boolean>;
    readyTableNumbers: Record<string, boolean>;
    increment: () => void;
    reset: () => void;
    addAlert: (
        alert: Omit<WaiterAlert, 'id' | 'createdAt' | 'read'> & { id?: string },
    ) => void;
    dismissBanner: () => void;
    markAlertRead: (id: string) => void;
    markReadyForTarget: (target: {
        tableId?: string;
        tableNumber?: string;
        orderId?: string;
    }) => void;
    clearReadyForTarget: (target: {
        tableId?: string;
        tableNumber?: string;
        orderId?: string;
    }) => void;
}

const MAX_ALERTS = 30;
const DEDUPE_WINDOW_MS = 3000;

export const useNotificationsStore = create<NotificationsState>((set, get) => ({
    unreadCount: 0,
    alerts: [],
    latestBanner: null,
    readyOrderIds: {},
    readyTableIds: {},
    readyTableNumbers: {},

    increment: () => set((s) => ({ unreadCount: s.unreadCount + 1 })),

    reset: () =>
        set({
            unreadCount: 0,
            latestBanner: null,
        }),

    addAlert: (input) => {
        const now = Date.now();
        const existing = get().alerts[0];
        if (
            existing &&
            now - existing.createdAt < DEDUPE_WINDOW_MS &&
            existing.type === input.type &&
            (existing.orderId || '') === (input.orderId || '') &&
            (existing.tableNumber || '') === (input.tableNumber || '') &&
            (existing.kotId || '') === (input.kotId || '')
        ) {
            return;
        }

        const alert: WaiterAlert = {
            id: input.id || `${now}_${Math.random().toString(36).slice(2, 8)}`,
            type: input.type,
            title: input.title,
            message: input.message,
            tableId: input.tableId,
            tableNumber: input.tableNumber,
            orderId: input.orderId,
            kotId: input.kotId,
            createdAt: now,
            read: false,
        };

        set((s) => {
            const nextReadyOrderIds = { ...s.readyOrderIds };
            const nextReadyTableIds = { ...s.readyTableIds };
            const nextReadyTableNumbers = { ...s.readyTableNumbers };
            if (alert.type === 'KOT_READY') {
                if (alert.orderId) nextReadyOrderIds[alert.orderId] = true;
                if (alert.tableId) nextReadyTableIds[alert.tableId] = true;
                if (alert.tableNumber) nextReadyTableNumbers[alert.tableNumber] = true;
            }
            return {
                unreadCount: s.unreadCount + 1,
                alerts: [alert, ...s.alerts].slice(0, MAX_ALERTS),
                latestBanner: alert,
                readyOrderIds: nextReadyOrderIds,
                readyTableIds: nextReadyTableIds,
                readyTableNumbers: nextReadyTableNumbers,
            };
        });
    },

    dismissBanner: () => set({ latestBanner: null }),

    markAlertRead: (id) =>
        set((s) => ({
            alerts: s.alerts.map((a) => (a.id === id ? { ...a, read: true } : a)),
            latestBanner: s.latestBanner?.id === id ? null : s.latestBanner,
        })),

    markReadyForTarget: ({ tableId, tableNumber, orderId }) =>
        set((s) => {
            const nextReadyOrderIds = { ...s.readyOrderIds };
            const nextReadyTableIds = { ...s.readyTableIds };
            const nextReadyTableNumbers = { ...s.readyTableNumbers };
            if (orderId) nextReadyOrderIds[orderId] = true;
            if (tableId) nextReadyTableIds[tableId] = true;
            if (tableNumber) nextReadyTableNumbers[tableNumber] = true;
            return {
                readyOrderIds: nextReadyOrderIds,
                readyTableIds: nextReadyTableIds,
                readyTableNumbers: nextReadyTableNumbers,
            };
        }),

    clearReadyForTarget: ({ tableId, tableNumber, orderId }) =>
        set((s) => {
            const nextReadyOrderIds = { ...s.readyOrderIds };
            const nextReadyTableIds = { ...s.readyTableIds };
            const nextReadyTableNumbers = { ...s.readyTableNumbers };
            if (orderId) delete nextReadyOrderIds[orderId];
            if (tableId) delete nextReadyTableIds[tableId];
            if (tableNumber) delete nextReadyTableNumbers[tableNumber];
            return {
                readyOrderIds: nextReadyOrderIds,
                readyTableIds: nextReadyTableIds,
                readyTableNumbers: nextReadyTableNumbers,
            };
        }),
}));
