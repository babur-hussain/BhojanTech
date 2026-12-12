import React, { useState, useEffect } from 'react';
import { useAuth } from '../context/AuthContext';
import { useBranchStore } from '../store/branchStore';
import { ChevronDown, Building2 } from 'lucide-react';
import { UserRole } from '@restaurant/types';

interface BranchOption {
  _id: string;
  name: string;
  isActive: boolean;
  invoicePrefix: string;
}

export default function BranchSelector() {
  const { user } = useAuth();
  const { selectedBranchId, setSelectedBranchId, fetchBranches } = useBranchStore();
  const [branches, setBranches] = useState<BranchOption[]>([]);

  const isOwner = user?.role === UserRole.SUPER_OWNER || user?.role === UserRole.OWNER;
  const isMultiBranchManager =
    user?.role === UserRole.BRANCH_MANAGER &&
    Array.isArray(user.accessibleBranches) &&
    user.accessibleBranches.length > 1;

  useEffect(() => {
    if (!user?.restaurantId) return;

    fetchBranches()
      .then((data: BranchOption[]) => {
        const visibleBranches =
          !isOwner && user.accessibleBranches?.length
            ? data.filter((b) => user.accessibleBranches!.includes(b._id))
            : data;

        setBranches(visibleBranches);

        if (!selectedBranchId || (selectedBranchId === 'all' && !isOwner)) {
          if (user.branchId && visibleBranches.some((b) => b._id === user.branchId)) {
            setSelectedBranchId(user.branchId);
          } else if (isOwner && visibleBranches.length > 1) {
            setSelectedBranchId('all');
          } else if (visibleBranches.length >= 1) {
            setSelectedBranchId(visibleBranches[0]._id);
          }
        }
      })
      .catch((err) => {
        console.error('Failed to load branches', err);
      });
  }, [user?.restaurantId, user?.role, isOwner]);

  const canSwitch = Boolean(user && (isOwner || isMultiBranchManager));
  if (!canSwitch || branches.length === 0) return null;

  return (
    <div className="relative inline-block text-left">
      <div className="flex items-center gap-2">
        <div className="flex items-center justify-center w-8 h-8 rounded-full bg-orange-100 text-orange-600 shrink-0">
          <Building2 size={16} />
        </div>
        <select
          value={selectedBranchId || ''}
          onChange={(e) => setSelectedBranchId(e.target.value)}
          className="appearance-none bg-transparent font-bold text-gray-800 pr-6 py-1 cursor-pointer outline-none focus:outline-none text-sm border-0 max-w-[190px] truncate"
          aria-label="Select branch"
        >
          {isOwner && branches.length > 1 && (
            <option value="all">All Branches (Consolidated)</option>
          )}
          {branches.map((b) => (
            <option key={b._id} value={b._id}>
              {b.name} {b.isActive ? '🟢' : '🔴'}
            </option>
          ))}
        </select>
        <div className="pointer-events-none absolute inset-y-0 right-0 flex items-center text-gray-500">
          <ChevronDown size={16} />
        </div>
      </div>
    </div>
  );
}
