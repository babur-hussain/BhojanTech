import { useState, useCallback } from 'react';
import { api } from '../services/api';
import { Endpoints } from '../constants/api';
import { KOT, Order, OrderItem } from '../types';
import { useBranchStore } from '../store/branchStore';
import { useTablesStore } from '../store/tablesStore';
import { useOrdersStore } from '../store/ordersStore';

export interface OrderItemPayload {
    menuItemId?: string;
    name: string;
    variantName?: string;
    quantity: number;
    priceAtOrderTime: number;
    notes?: string;
}

export function useOrders() {
    const [isSubmitting, setIsSubmitting] = useState(false);

    const createOrder = useCallback(async (tableId: string, items: OrderItemPayload[]) => {
        setIsSubmitting(true);
        try {
            const branchId = useBranchStore.getState().getActiveBranchId();
            const order = await api<Order>(Endpoints.ORDERS, {
                method: 'POST',
                body: { tableId, items, ...(branchId ? { branchId } : {}) },
            });
            useOrdersStore.getState().upsertOrder(order);
            useTablesStore.getState().updateTableStatus(tableId, 'OCCUPIED', order.id);
            return order;
        } finally {
            setIsSubmitting(false);
        }
    }, []);

    const addItemsToOrder = useCallback(async (orderId: string, items: OrderItemPayload[]) => {
        setIsSubmitting(true);
        try {
            const order = await api<Order>(Endpoints.ORDER_ITEMS(orderId), {
                method: 'POST',
                body: { items },
            });
            useOrdersStore.getState().upsertOrder(order);
            return order;
        } finally {
            setIsSubmitting(false);
        }
    }, []);

    const sendKOT = useCallback(async (orderId: string, itemIds: string[]) => {
        setIsSubmitting(true);
        try {
            return await api<KOT>(Endpoints.ORDER_KOT(orderId), {
                method: 'POST',
                body: { itemIds },
            });
        } finally {
            setIsSubmitting(false);
        }
    }, []);

    const fetchOrderDetails = useCallback(async (orderId: string) => {
        return api<{ order: Order; invoice: any; kots: KOT[] }>(Endpoints.ORDER_DETAILS(orderId));
    }, []);

    const cancelOrder = useCallback(async (orderId: string) => {
        setIsSubmitting(true);
        try {
            const res = await api<{ success: boolean; order: Order }>(Endpoints.ORDER_CANCEL(orderId), {
                method: 'PUT',
            });
            if (res.order) {
                useOrdersStore.getState().upsertOrder(res.order);
            }
            await useTablesStore.getState().fetchTables();
            return res;
        } finally {
            setIsSubmitting(false);
        }
    }, []);

    return {
        createOrder,
        addItemsToOrder,
        sendKOT,
        fetchOrderDetails,
        cancelOrder,
        isSubmitting,
    };
}
