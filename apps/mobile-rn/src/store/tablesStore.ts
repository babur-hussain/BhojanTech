import { create } from 'zustand';
import { Order, Table } from '../types';
import { api } from '../services/api';
import { Endpoints } from '../constants/api';
import { cacheSet, cacheGet } from '../services/offline';
import { useBranchStore } from './branchStore';

interface TablesState {
    tables: Table[];
    isLoading: boolean;
    error: string | null;
    fetchTables: () => Promise<void>;
    updateTableStatus: (
        tableId: string,
        status: Table['status'],
        orderId?: string,
        seatedAt?: Date | string,
    ) => void;
    syncOrderOnTable: (order: Order) => void;
    upsertTable: (table: Table) => void;
    removeTableLocal: (tableId: string) => void;
    addTable: (number: string, capacity: number) => Promise<Table>;
    editTable: (tableId: string, updates: { number?: string; capacity?: number }) => Promise<void>;
    deleteTable: (tableId: string) => Promise<void>;
    setTableStatus: (tableId: string, status: Table['status']) => Promise<void>;
    reserveTable: (tableId: string) => Promise<void>;
    clearTable: (tableId: string) => Promise<void>;
}

export function normalizeTableRecord(raw: any): Table {
    const id = String(raw?.id || raw?._id || '');
    const rawOrder = raw?.currentOrderId;
    if (rawOrder && typeof rawOrder === 'object') {
        const orderId = String(rawOrder.id || rawOrder._id || '');
        const populatedOrder = {
            ...rawOrder,
            id: orderId,
        } as Order;
        return {
            ...raw,
            id,
            currentOrderId: orderId || undefined,
            currentOrder: raw?.currentOrder || (orderId ? populatedOrder : undefined),
        };
    }
    return {
        ...raw,
        id,
        currentOrderId: rawOrder ? String(rawOrder) : undefined,
    };
}

export const useTablesStore = create<TablesState>((set) => ({
    tables: [],
    isLoading: false,
    error: null,

    fetchTables: async () => {
        set({ isLoading: true, error: null });
        try {
            const raw = await api<Table[]>(Endpoints.TABLES);
            const data = Array.isArray(raw) ? raw.map(normalizeTableRecord) : [];
            cacheSet('tables', data);
            set({ tables: data, isLoading: false });
        } catch (err: any) {
            const cached = cacheGet<Table[]>('tables');
            set({
                tables: Array.isArray(cached) ? cached.map(normalizeTableRecord) : [],
                isLoading: false,
                error: err?.message || 'Failed to load tables',
            });
        }
    },

    updateTableStatus: (tableId, status, orderId, seatedAt) => {
        set((s) => ({
            tables: s.tables.map((t) => {
                if (t.id !== tableId) return t;
                if (status === 'AVAILABLE') {
                    return {
                        ...t,
                        status,
                        currentOrderId: undefined,
                        currentOrder: undefined,
                        seatedAt: undefined,
                    };
                }
                return {
                    ...t,
                    status,
                    currentOrderId: orderId !== undefined ? orderId : t.currentOrderId,
                    seatedAt: seatedAt || t.seatedAt || (status === 'OCCUPIED' ? new Date().toISOString() : undefined),
                };
            }),
        }));
    },

    syncOrderOnTable: (order) => {
        if (!order?.id) return;
        set((s) => ({
            tables: s.tables.map((t) => {
                const matchesTable = order.tableId && t.id === order.tableId;
                const matchesOrder = t.currentOrderId === order.id;

                if (order.status === 'PAID' || order.status === 'CANCELLED') {
                    if (matchesOrder) {
                        return {
                            ...t,
                            status: 'AVAILABLE',
                            currentOrderId: undefined,
                            currentOrder: undefined,
                            seatedAt: undefined,
                        };
                    }
                    return t;
                }

                // Order moved to a different table: clear previous table if it still points to this order
                if (matchesOrder && order.tableId && t.id !== order.tableId) {
                    return {
                        ...t,
                        status: 'AVAILABLE',
                        currentOrderId: undefined,
                        currentOrder: undefined,
                        seatedAt: undefined,
                    };
                }

                if (matchesTable) {
                    return {
                        ...t,
                        status: 'OCCUPIED',
                        currentOrderId: order.id,
                        currentOrder: order,
                        seatedAt: t.seatedAt || order.createdAt,
                    };
                }
                return t;
            }),
        }));
    },

    upsertTable: (table) => {
        const normalized = normalizeTableRecord(table);
        set((s) => {
            const exists = s.tables.some((t) => t.id === normalized.id);
            return {
                tables: exists
                    ? s.tables.map((t) => (t.id === normalized.id ? { ...t, ...normalized } : t))
                    : [...s.tables, normalized],
            };
        });
    },

    removeTableLocal: (tableId) => {
        set((s) => ({
            tables: s.tables.filter((t) => t.id !== tableId),
        }));
    },

    addTable: async (number, capacity) => {
        const branchId = useBranchStore.getState().getActiveBranchId();
        const raw = await api<Table>(Endpoints.TABLES, {
            method: 'POST',
            body: { number, capacity, ...(branchId ? { branchId } : {}) },
        });
        const table = normalizeTableRecord(raw);
        set((s) => ({ tables: [...s.tables, table] }));
        return table;
    },

    editTable: async (tableId, updates) => {
        const raw = await api<Table>(Endpoints.TABLE_BY_ID(tableId), {
            method: 'PUT',
            body: updates,
        });
        const updated = normalizeTableRecord(raw);
        set((s) => ({
            tables: s.tables.map((t) =>
                t.id === tableId ? { ...t, ...updated } : t,
            ),
        }));
    },

    deleteTable: async (tableId) => {
        await api(Endpoints.TABLE_BY_ID(tableId), { method: 'DELETE' });
        set((s) => ({ tables: s.tables.filter((t) => t.id !== tableId) }));
    },

    setTableStatus: async (tableId, status) => {
        const raw = await api<Table>(Endpoints.TABLE_STATUS(tableId), {
            method: 'PATCH',
            body: { status },
        });
        const updated = normalizeTableRecord(raw);
        set((s) => ({
            tables: s.tables.map((t) =>
                t.id === tableId
                    ? {
                        ...t,
                        ...updated,
                        status: updated.status || status,
                        currentOrderId: status === 'AVAILABLE' ? undefined : updated.currentOrderId,
                        currentOrder: status === 'AVAILABLE' ? undefined : updated.currentOrder,
                        seatedAt: status === 'AVAILABLE' ? undefined : updated.seatedAt,
                    }
                    : t,
            ),
        }));
    },

    reserveTable: async (tableId) => {
        await useTablesStore.getState().setTableStatus(tableId, 'RESERVED');
    },

    clearTable: async (tableId) => {
        await useTablesStore.getState().setTableStatus(tableId, 'AVAILABLE');
    },
}));
