import { useState, useCallback } from 'react';
import { api } from '../services/api';
import { Endpoints } from '../constants/api';
import { KOT, Order, Table } from '../types';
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

export interface OrderMutationOptions {
    sendToKitchen?: boolean;
    guestCount?: number;
    customerName?: string;
    customerPhone?: string;
}

function buildOptionalOrderBody(opts?: OrderMutationOptions) {
    if (!opts) return {};
    const body: Record<string, any> = {};
    if (typeof opts.sendToKitchen === 'boolean') body.sendToKitchen = opts.sendToKitchen;
    if (typeof opts.guestCount === 'number' && opts.guestCount > 0) {
        body.guestCount = opts.guestCount;
    }
    if (opts.customerName?.trim()) body.customerName = opts.customerName.trim();
    if (opts.customerPhone?.trim()) body.customerPhone = opts.customerPhone.trim();
    return body;
}

function extractOrder(res: any): Order | null {
    const candidate = res?.order || res;
    if (candidate && typeof candidate === 'object' && (candidate.id || candidate._id)) {
        return { ...candidate, id: candidate.id || candidate._id };
    }
    return null;
}

export function useOrders() {
    const [isSubmitting, setIsSubmitting] = useState(false);

    const createOrder = useCallback(
        async (tableId: string, items: OrderItemPayload[], opts?: OrderMutationOptions) => {
            setIsSubmitting(true);
            try {
                const branchId = useBranchStore.getState().getActiveBranchId();
                const order = await api<Order>(Endpoints.ORDERS, {
                    method: 'POST',
                    body: {
                        tableId,
                        items,
                        ...buildOptionalOrderBody(opts),
                        ...(branchId ? { branchId } : {}),
                    },
                });
                useOrdersStore.getState().upsertOrder(order);
                useTablesStore.getState().syncOrderOnTable(order);
                return order;
            } finally {
                setIsSubmitting(false);
            }
        },
        [],
    );

    const addItemsToOrder = useCallback(
        async (orderId: string, items: OrderItemPayload[], opts?: OrderMutationOptions) => {
            setIsSubmitting(true);
            try {
                const order = await api<Order>(Endpoints.ORDER_ITEMS(orderId), {
                    method: 'POST',
                    body: {
                        items,
                        ...buildOptionalOrderBody(opts),
                    },
                });
                useOrdersStore.getState().upsertOrder(order);
                useTablesStore.getState().syncOrderOnTable(order);
                return order;
            } finally {
                setIsSubmitting(false);
            }
        },
        [],
    );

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
        const res = await api<{ order: Order; invoice: any; kots: KOT[] }>(
            Endpoints.ORDER_DETAILS(orderId),
        );
        if (res?.order) {
            useOrdersStore.getState().upsertOrder(res.order);
            useTablesStore.getState().syncOrderOnTable(res.order);
        }
        return res;
    }, []);

    const requestBill = useCallback(async (orderId: string) => {
        setIsSubmitting(true);
        try {
            const res = await api<{ success: boolean; order: Order }>(
                Endpoints.ORDER_REQUEST_BILL(orderId),
                { method: 'POST' },
            );
            const order = extractOrder(res);
            if (order) {
                useOrdersStore.getState().upsertOrder(order);
                useTablesStore.getState().syncOrderOnTable(order);
            }
            return res;
        } finally {
            setIsSubmitting(false);
        }
    }, []);

    const transferTable = useCallback(async (orderId: string, targetTableId: string) => {
        setIsSubmitting(true);
        try {
            const res = await api<{ success: boolean; order: Order; targetTable: Table }>(
                Endpoints.ORDER_TRANSFER(orderId),
                {
                    method: 'POST',
                    body: { targetTableId },
                },
            );
            const order = extractOrder(res);
            if (order) {
                useOrdersStore.getState().upsertOrder(order);
                useTablesStore.getState().syncOrderOnTable(order);
            }
            if (res?.targetTable) {
                useTablesStore.getState().upsertTable(res.targetTable);
            }
            await useTablesStore.getState().fetchTables();
            return res;
        } finally {
            setIsSubmitting(false);
        }
    }, []);

    const updateUnsentItem = useCallback(
        async (
            orderId: string,
            itemId: string,
            updates: { quantity?: number; notes?: string },
        ) => {
            setIsSubmitting(true);
            try {
                const res = await api<any>(Endpoints.ORDER_ITEM_BY_ID(orderId, itemId), {
                    method: 'PATCH',
                    body: updates,
                });
                const order = extractOrder(res);
                if (order) {
                    useOrdersStore.getState().upsertOrder(order);
                    useTablesStore.getState().syncOrderOnTable(order);
                }
                return order;
            } finally {
                setIsSubmitting(false);
            }
        },
        [],
    );

    const removeUnsentItem = useCallback(async (orderId: string, itemId: string) => {
        setIsSubmitting(true);
        try {
            const res = await api<any>(Endpoints.ORDER_ITEM_BY_ID(orderId, itemId), {
                method: 'DELETE',
            });
            const order = extractOrder(res);
            if (order) {
                useOrdersStore.getState().upsertOrder(order);
                useTablesStore.getState().syncOrderOnTable(order);
            }
            return order;
        } finally {
            setIsSubmitting(false);
        }
    }, []);

    const cancelOrder = useCallback(async (orderId: string) => {
        setIsSubmitting(true);
        try {
            const res = await api<{ success: boolean; order: Order }>(
                Endpoints.ORDER_CANCEL(orderId),
                { method: 'PUT' },
            );
            if (res.order) {
                useOrdersStore.getState().upsertOrder(res.order);
                useTablesStore.getState().syncOrderOnTable(res.order);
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
        requestBill,
        transferTable,
        updateUnsentItem,
        removeUnsentItem,
        cancelOrder,
        isSubmitting,
    };
}
