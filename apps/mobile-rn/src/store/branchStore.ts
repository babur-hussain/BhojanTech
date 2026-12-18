import { create } from 'zustand';
import { api, setBranchIdGetter } from '../services/api';
import { Endpoints } from '../constants/api';
import { updateSocketBranch } from '../services/socket';
import {
    clearAllLoyaltySessionState,
    useCapabilitiesStore,
} from '../loyalty/capabilitiesStore';

export interface Branch {
    id: string;
    name: string;
    address?: string;
    city?: string;
    phone?: string;
    gstin?: string;
    fssaiNumber?: string;
    isActive?: boolean;
}

interface BranchState {
    branches: Branch[];
    selectedBranchId: string; // 'all' or branch ObjectId
    isLoading: boolean;

    fetchBranches: () => Promise<void>;
    selectBranch: (branchId: string) => Promise<void>;
    initFromServer: (branchId?: string | null) => void;
    clearBranches: () => void;
    getActiveBranchId: () => string | null;
}

export const useBranchStore = create<BranchState>((set, get) => {
    setBranchIdGetter(() => {
        const id = get().selectedBranchId;
        return id && id !== 'all' ? id : null;
    });

    return {
        branches: [],
        selectedBranchId: 'all',
        isLoading: false,

        fetchBranches: async () => {
            set({ isLoading: true });
            try {
                const branches = await api<Branch[]>(Endpoints.BRANCHES);
                set((s) => {
                    const current = s.selectedBranchId;
                    const nextSelected =
                        current !== 'all' && branches.some((b) => b.id === current)
                            ? current
                            : branches.length === 1
                                ? branches[0].id
                                : current;
                    updateSocketBranch(nextSelected);
                    return { branches, selectedBranchId: nextSelected, isLoading: false };
                });
            } catch {
                set({ isLoading: false });
            }
        },

        selectBranch: async (branchId) => {
            clearAllLoyaltySessionState();
            set({ selectedBranchId: branchId });
            updateSocketBranch(branchId);
            try {
                await api(Endpoints.BRANCH_SELECT, {
                    method: 'PUT',
                    body: { branchId },
                });
            } catch {
                // Non-fatal if persistence call fails
            }
            useCapabilitiesStore.getState().loadCapabilities(branchId);
        },

        initFromServer: (branchId) => {
            if (branchId) {
                set({ selectedBranchId: branchId });
                updateSocketBranch(branchId);
            }
        },

        clearBranches: () => {
            updateSocketBranch(null);
            set({ branches: [], selectedBranchId: 'all', isLoading: false });
        },

        getActiveBranchId: () => {
            const { selectedBranchId, branches } = get();
            if (selectedBranchId && selectedBranchId !== 'all') return selectedBranchId;
            return branches[0]?.id || null;
        },
    };
});
