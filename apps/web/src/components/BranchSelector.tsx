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

  const selectedBranch = branches.find((b) => b._id === selectedBranchId);
  const statusDotClass =
    selectedBranchId === 'all'
      ? 'bg-emerald-500'
      : selectedBranch?.isActive
      ? 'bg-emerald-500'
      : 'bg-rose-500';

  return (
    <div className="relative inline-flex items-center min-w-0">
      <div className="flex items-center gap-1.5 sm:gap-2 pl-1.5 sm:pl-2 pr-2 sm:pr-2.5 py-1 sm:py-1.5 rounded-full bg-black/[0.04] hover:bg-black/[0.07] border border-black/[0.05] transition-colors">
        <span className="relative flex items-center justify-center w-6 h-6 rounded-full bg-white shadow-apple-sm text-maroon shrink-0">
          <Building2 size={13} />
          <span
            className={`absolute -bottom-0.5 -right-0.5 w-2 h-2 rounded-full ring-2 ring-white ${statusDotClass}`}
          />
        </span>
        <select
          value={selectedBranchId || ''}
          onChange={(e) => setSelectedBranchId(e.target.value)}
          className="appearance-none bg-transparent font-semibold text-[#1D1D1F] pr-4 sm:pr-5 py-0.5 cursor-pointer outline-none focus:outline-none text-xs sm:text-sm border-0 max-w-[108px] sm:max-w-[185px] truncate"
          aria-label="Select branch"
        >
          {isOwner && branches.length > 1 && (
            <option value="all">All Branches</option>
          )}
          {branches.map((b) => (
            <option key={b._id} value={b._id}>
              {b.name}{b.isActive ? '' : ' (Inactive)'}
            </option>
          ))}
        </select>
        <div className="pointer-events-none absolute inset-y-0 right-2.5 flex items-center text-gray-400">
          <ChevronDown size={14} />
        </div>
      </div>
    </div>
  );
}
