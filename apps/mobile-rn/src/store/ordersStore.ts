import { create } from 'zustand';
import { Order } from '../types';
import { api } from '../services/api';
import { Endpoints } from '../constants/api';

interface AllOrdersResponse {
    orders: Order[];
    total: number;
    page: number;
    limit: number;
}

interface OrdersState {
    orders: Order[];
    isLoading: boolean;
    error: string | null;
    fetchOrders: () => Promise<void>;
    fetchActiveOrders: () => Promise<void>;
    fetchMyOrders: (waiterId: string) => Promise<void>;
    upsertOrder: (order: Order) => void;
    removeOrder: (orderId: string) => void;
}

export const useOrdersStore = create<OrdersState>((set) => ({
    orders: [],
    isLoading: false,
    error: null,

    fetchOrders: async () => {
        set({ isLoading: true, error: null });
        try {
            const data = await api<AllOrdersResponse>(`${Endpoints.ORDERS_ALL}?limit=100`);
            set({ orders: data.orders || [], isLoading: false });
        } catch (err: any) {
            set({ isLoading: false, error: err?.message || 'Failed to load orders' });
        }
    },

    fetchActiveOrders: async () => {
        set({ isLoading: true, error: null });
        try {
            const data = await api<Order[]>(Endpoints.ORDERS_ACTIVE);
            set({ orders: data || [], isLoading: false });
        } catch (err: any) {
            set({ isLoading: false, error: err?.message || 'Failed to load active orders' });
        }
    },

    fetchMyOrders: async (waiterId: string) => {
        set({ isLoading: true, error: null });
        try {
            const data = await api<AllOrdersResponse>(`${Endpoints.ORDERS_ALL}?limit=100`);
            const all = data.orders || [];
            const mine = waiterId ? all.filter((o) => o.waiterId === waiterId) : all;
            set({ orders: mine.length > 0 ? mine : all, isLoading: false });
        } catch (err: any) {
            set({ isLoading: false, error: err?.message || 'Failed to load orders' });
        }
    },

    upsertOrder: (order) => {
        if (!order?.id) return;
        set((s) => {
            const exists = s.orders.some((o) => o.id === order.id);
            return {
                orders: exists
                    ? s.orders.map((o) => (o.id === order.id ? order : o))
                    : [order, ...s.orders],
            };
        });
    },

    removeOrder: (orderId) => {
        set((s) => ({
            orders: s.orders.filter((o) => o.id !== orderId),
        }));
    },
}));
