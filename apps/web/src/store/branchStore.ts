import { create } from 'zustand';
import axios from 'axios';
import { getAccessToken } from '../utils/authToken';
import type { TaxConfig } from '@restaurant/types';

export interface BranchItem {
  _id: string;
  name: string;
  isActive: boolean;
  invoicePrefix: string;
  countryCode?: string;
  currencyCode?: string;
  locale?: string;
  timezone?: string;
  useRestaurantTaxConfig?: boolean;
  taxConfig?: TaxConfig;
  gstin?: string;
  fssaiNumber?: string;
}

interface BranchState {
  selectedBranchId: string | null;
  branches: BranchItem[];
  branchesFetchedAt: number;
  setSelectedBranchId: (id: string | null) => void;
  /** Hydrate from server response (login/refresh) without triggering a server save */
  initFromServer: (id: string | null) => void;
  /** Shared cached branch list fetch (deduplicates concurrent calls across Sidebar/Header/Sockets) */
  fetchBranches: (force?: boolean) => Promise<BranchItem[]>;
  clearBranches: () => void;
}

let inFlightBranchesPromise: Promise<BranchItem[]> | null = null;
const BRANCH_CACHE_TTL_MS = 30_000;

export const useBranchStore = create<BranchState>((set, get) => ({
  selectedBranchId: null,
  branches: [],
  branchesFetchedAt: 0,
  setSelectedBranchId: (id) => {
    set({ selectedBranchId: id });

    // Persist to server so it syncs across devices (fire-and-forget)
    if (id) {
      const token = getAccessToken();
      const baseURL = import.meta.env.VITE_API_URL || 'https://server.bhojantech.lfvs.in/api';
      axios.put(`${baseURL}/branches/select`, { branchId: id }, {
        withCredentials: true,
        headers: {
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
          'Content-Type': 'application/json',
        },
      }).catch((err) => {
        console.warn('[branchStore] Failed to persist branch selection to server:', err?.message);
      });
    }
  },
  initFromServer: (id) => {
    set({ selectedBranchId: id });
  },
  fetchBranches: async (force = false) => {
    const { branches, branchesFetchedAt } = get();
    if (!force && branches.length > 0 && Date.now() - branchesFetchedAt < BRANCH_CACHE_TTL_MS) {
      return branches;
    }
    if (inFlightBranchesPromise) {
      return inFlightBranchesPromise;
    }
    const token = getAccessToken();
    const baseURL = import.meta.env.VITE_API_URL || 'https://server.bhojantech.lfvs.in/api';
    inFlightBranchesPromise = axios
      .get<BranchItem[]>(`${baseURL}/branches`, {
        withCredentials: true,
        headers: token ? { Authorization: `Bearer ${token}` } : undefined,
      })
      .then((res) => {
        const list = Array.isArray(res.data) ? res.data : [];
        set({ branches: list, branchesFetchedAt: Date.now() });
        return list;
      })
      .finally(() => {
        inFlightBranchesPromise = null;
      });
    return inFlightBranchesPromise;
  },
  clearBranches: () => set({ branches: [], branchesFetchedAt: 0, selectedBranchId: null }),
}));
