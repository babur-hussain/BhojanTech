import type { TaxConfig } from '@restaurant/types';

export type OnboardingStepId =
  | 'basics'
  | 'tables'
  | 'menu'
  | 'loyalty'
  | 'integrations'
  | 'operations';

export interface StepMeta {
  id: OnboardingStepId;
  title: string;
  subtitle: string;
  optional?: boolean;
}

export const ONBOARDING_STEPS: StepMeta[] = [
  {
    id: 'basics',
    title: 'Restaurant Basics',
    subtitle: 'Name, outlet address & tax IDs',
    optional: false,
  },
  {
    id: 'tables',
    title: 'Tables & Floor',
    subtitle: 'Seating layout or takeaway setup',
    optional: true,
  },
  {
    id: 'menu',
    title: 'Menu & Categories',
    subtitle: 'Add dishes, pricing & tax rates',
    optional: true,
  },
  {
    id: 'loyalty',
    title: 'Loyalty Club',
    subtitle: 'Points, rewards, coupons & wallet',
    optional: true,
  },
  {
    id: 'integrations',
    title: 'WhatsApp & Channels',
    subtitle: 'WhatsApp billing & delivery apps',
    optional: true,
  },
  {
    id: 'operations',
    title: 'Billing & Operations',
    subtitle: 'QR Pay, printer, EOD & launch',
    optional: true,
  },
];

export interface BasicsFormState {
  name: string;
  businessType: string;
  countryCode: string;
  currencyCode: string;
  locale: string;
  timezone: string;
  taxConfig: TaxConfig;
  address: string;
  city: string;
  pincode: string;
  phone: string;
  gstin: string;
  fssaiNumber: string;
  logoUrl: string;
}

export interface LoyaltyFormState {
  isEnabled: boolean;
  programName: string;
  pointsPerRupee: number;
  pointsPerRupeeRedemption: number;
  tierMode: 'LIFETIME' | 'ROLLING';
  couponsEnabled: boolean;
  rewardsEnabled: boolean;
  stampsEnabled: boolean;
  milestonesEnabled: boolean;
  insightsEnabled: boolean;
  walletEnabled: boolean;
}

export interface OperationsFormState {
  upiId: string;
  printerName: string;
  gstLineLevelDiscountAllocation: boolean;
  autoCloseEnabled: boolean;
  storeCloseTime: string;
  firstSweepMinAgeHours: number;
  finalSweepTime: string;
}
