import { create } from 'zustand';
import { Table } from '../types';
import { api } from '../services/api';
import { Endpoints } from '../constants/api';
import { cacheSet, cacheGet } from '../services/offline';
import { useBranchStore } from './branchStore';

interface TablesState {
    tables: Table[];
    isLoading: boolean;
    error: string | null;
    fetchTables: () => Promise<void>;
    updateTableStatus: (tableId: string, status: Table['status'], orderId?: string) => void;
    upsertTable: (table: Table) => void;
    removeTableLocal: (tableId: string) => void;
    addTable: (number: string, capacity: number) => Promise<Table>;
    editTable: (tableId: string, updates: { number?: string; capacity?: number }) => Promise<void>;
    deleteTable: (tableId: string) => Promise<void>;
    setTableStatus: (tableId: string, status: Table['status']) => Promise<void>;
    reserveTable: (tableId: string) => Promise<void>;
    clearTable: (tableId: string) => Promise<void>;
}

export const useTablesStore = create<TablesState>((set) => ({
    tables: [],
    isLoading: false,
    error: null,

    fetchTables: async () => {
        set({ isLoading: true, error: null });
        try {
            const data = await api<Table[]>(Endpoints.TABLES);
            cacheSet('tables', data);
            set({ tables: data, isLoading: false });
        } catch (err: any) {
            const cached = cacheGet<Table[]>('tables');
            set({
                tables: cached || [],
                isLoading: false,
                error: err?.message || 'Failed to load tables',
            });
        }
    },

    updateTableStatus: (tableId, status, orderId) => {
        set((s) => ({
            tables: s.tables.map((t) =>
                t.id === tableId ? { ...t, status, currentOrderId: orderId } : t,
            ),
        }));
    },

    upsertTable: (table) => {
        set((s) => {
            const exists = s.tables.some((t) => t.id === table.id);
            return {
                tables: exists
                    ? s.tables.map((t) => (t.id === table.id ? { ...t, ...table } : t))
                    : [...s.tables, table],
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
        const table = await api<Table>(Endpoints.TABLES, {
            method: 'POST',
            body: { number, capacity, ...(branchId ? { branchId } : {}) },
        });
        set((s) => ({ tables: [...s.tables, table] }));
        return table;
    },

    editTable: async (tableId, updates) => {
        const updated = await api<Table>(Endpoints.TABLE_BY_ID(tableId), {
            method: 'PUT',
            body: updates,
        });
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
        const updated = await api<Table>(Endpoints.TABLE_STATUS(tableId), {
            method: 'PATCH',
            body: { status },
        });
        set((s) => ({
            tables: s.tables.map((t) =>
                t.id === tableId
                    ? {
                        ...t,
                        ...updated,
                        status: updated.status || status,
                        currentOrderId: status === 'AVAILABLE' ? undefined : updated.currentOrderId,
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
