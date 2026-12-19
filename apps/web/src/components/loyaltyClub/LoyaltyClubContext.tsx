import React, { createContext, useContext } from 'react';
import type { BranchItem } from '../../store/branchStore';

export type LoyaltyClubSection =
  | 'hub'
  | 'loyalty'
  | 'rewards'
  | 'coupons'
  | 'wallet'
  | 'messaging'
  | 'campaigns'
  | 'members'
  | 'insights'
  | 'setup'
  | 'ops';

export interface LoyaltyClubModuleFlags {
  loyalty: boolean;
  coupons: boolean;
  rewards: boolean;
  stamps: boolean;
  milestones: boolean;
  wallet: boolean;
  giftcards: boolean;
  messaging: boolean;
  journeysKillSwitch: boolean;
  insights: boolean;
  ai: boolean;
}

export interface NavigateSectionOptions {
  subtab?: string;
  customerId?: string | null;
  prefillSegment?: string;
  prefillFilter?: Record<string, string>;
}

export interface PrefillAudienceState {
  segment?: string;
  tier?: string;
  risk?: string;
  rfm?: string;
  winback?: boolean;
}

export interface LoyaltyClubContextValue {
  restaurantId: string | null;
  restaurantName: string;
  allowedBranches: BranchItem[];
  selectedBranchId: 'ALL' | string;
  /** Convenience string when a single branch is active; undefined when 'ALL' */
  effectiveBranchId: string | undefined;
  isBranchLocked: boolean;
  setSelectedBranchId: (branchId: 'ALL' | string) => void;
  programName: string;
  moduleFlags: LoyaltyClubModuleFlags;
  activeSection: LoyaltyClubSection;
  activeSubtab: string | undefined;
  activeCustomerId: string | null;
  prefillAudience: PrefillAudienceState | null;
  clearPrefillAudience: () => void;
  navigateToSection: (section: LoyaltyClubSection, opts?: NavigateSectionOptions) => void;
  setSubtab: (subtab: string | undefined) => void;
  openCustomerDrawer: (customerId: string | null) => void;
  refreshClubContext: () => Promise<void>;
}

const LoyaltyClubContext = createContext<LoyaltyClubContextValue | null>(null);

export const LoyaltyClubProvider: React.FC<{
  value: LoyaltyClubContextValue;
  children: React.ReactNode;
}> = ({ value, children }) => (
  <LoyaltyClubContext.Provider value={value}>{children}</LoyaltyClubContext.Provider>
);

export function useLoyaltyClub(): LoyaltyClubContextValue {
  const ctx = useContext(LoyaltyClubContext);
  if (!ctx) {
    throw new Error('useLoyaltyClub must be used inside LoyaltyClubProvider');
  }
  return ctx;
}

export function useLoyaltyClubOptional(): LoyaltyClubContextValue | null {
  return useContext(LoyaltyClubContext);
}
