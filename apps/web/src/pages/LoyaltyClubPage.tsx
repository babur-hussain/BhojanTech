import React, { Suspense, lazy, useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  Award,
  BarChart2,
  Building2,
  CheckCircle2,
  Crown,
  Gift,
  LayoutGrid,
  Lock,
  MessageSquare,
  RefreshCw,
  Save,
  Settings,
  ShieldCheck,
  Sparkles,
  Ticket,
  Users,
  Wallet,
} from 'lucide-react';
import { Permission, UserRole } from '@restaurant/types';
import { api } from '../utils/api';
import { useAuth } from '../context/AuthContext';
import { toast } from '../utils/feedback';
import { resolveEffectivePermissions } from '../config/navigation';
import { useBranchStore, type BranchItem } from '../store/branchStore';
import { useGlobalSettingsStore } from '../store/globalSettingsStore';
import PageLoader from '../components/PageLoader';
import CustomerDetailPanel from '../components/CustomerDetailPanel';
import MembersDirectory from '../components/loyaltyClub/MembersDirectory';
import { HubQuickActionsBar } from '../components/loyaltyClub/HubQuickActionsBar';
import { UnifiedSetupTab } from '../components/loyaltyClub/UnifiedSetupTab';
import { OpsReadinessTab } from '../components/loyaltyClub/OpsReadinessTab';
import {
  LoyaltyClubProvider,
  type LoyaltyClubContextValue,
  type LoyaltyClubModuleFlags,
  type LoyaltyClubSection,
  type NavigateSectionOptions,
  type PrefillAudienceState,
} from '../components/loyaltyClub/LoyaltyClubContext';

const LoyaltyPage = lazy(() => import('./LoyaltyPage'));
const RewardsPage = lazy(() => import('./RewardsPage'));
const CouponsPage = lazy(() => import('./CouponsPage'));
const WalletPage = lazy(() => import('./WalletPage'));
const Messaging = lazy(() => import('./Messaging'));
const Insights = lazy(() => import('./Insights'));

type CanonicalSection =
  | 'hub'
  | 'loyalty'
  | 'rewards'
  | 'coupons'
  | 'wallet'
  | 'messaging'
  | 'members'
  | 'insights'
  | 'setup'
  | 'ops';

const VALID_SECTIONS: LoyaltyClubSection[] = [
  'hub',
  'loyalty',
  'rewards',
  'coupons',
  'wallet',
  'messaging',
  'campaigns',
  'members',
  'insights',
  'setup',
  'ops',
];

function formatInrCompact(value: number | undefined | null): string {
  const num = Number(value || 0);
  if (!Number.isFinite(num)) return '₹0';
  return `₹${Math.round(num).toLocaleString('en-IN')}`;
}

export default function LoyaltyClubPage() {
  const { user } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();
  const { fetchBranches, initFromServer: syncBranchStore } = useBranchStore();
  const setGlobalProgramName = useGlobalSettingsStore((s) => s.setProgramName);

  const effectivePerms = useMemo(() => resolveEffectivePermissions(user), [user]);
  const isOwner = user?.role === UserRole.SUPER_OWNER || user?.role === UserRole.OWNER;
  const hasAnyPerm = useCallback(
    (perms: Permission[]) => isOwner || perms.some((p) => effectivePerms.includes(p)),
    [isOwner, effectivePerms]
  );

  const canManageLoyalty = hasAnyPerm([Permission.LOYALTY_MANAGE, Permission.SETTINGS_MANAGE]);
  const canManageCoupons = hasAnyPerm([Permission.COUPON_MANAGE, Permission.SETTINGS_MANAGE]);
  const canManageWallet = hasAnyPerm([Permission.WALLET_MANAGE, Permission.SETTINGS_MANAGE]);
  const canWalletTopup = hasAnyPerm([
    Permission.WALLET_TOPUP,
    Permission.WALLET_MANAGE,
    Permission.SETTINGS_MANAGE,
  ]);
  const canWalletApprove = hasAnyPerm([
    Permission.WALLET_APPROVE,
    Permission.WALLET_MANAGE,
    Permission.SETTINGS_MANAGE,
  ]);
  const canIssueGiftCard = hasAnyPerm([
    Permission.WALLET_TOPUP,
    Permission.WALLET_MANAGE,
    Permission.SETTINGS_MANAGE,
  ]);
  const canManageMessaging = hasAnyPerm([Permission.MARKETING_MANAGE, Permission.SETTINGS_MANAGE]);
  const canViewCampaigns = hasAnyPerm([
    Permission.MARKETING_MANAGE,
    Permission.CAMPAIGN_VIEW,
    Permission.SETTINGS_MANAGE,
  ]);
  const canViewMembers = hasAnyPerm([
    Permission.CUSTOMER_VIEW,
    Permission.LOYALTY_MANAGE,
    Permission.WALLET_MANAGE,
    Permission.ANALYTICS_VIEW,
    Permission.SETTINGS_MANAGE,
  ]);
  const canViewInsights = hasAnyPerm([Permission.ANALYTICS_VIEW]);
  const canManageSettings = hasAnyPerm([Permission.SETTINGS_MANAGE]);
  const canViewSetup =
    canManageSettings ||
    canManageLoyalty ||
    canManageWallet ||
    canManageMessaging ||
    canViewMembers;
  const canViewOps = isOwner || canManageSettings || canManageLoyalty;
  const [isSetupDirty, setIsSetupDirty] = useState(false);

  // Branches & restaurant identity
  const [restaurantName, setRestaurantName] = useState<string>('Restaurant');
  const [allBranches, setAllBranches] = useState<BranchItem[]>([]);
  const [branchesLoaded, setBranchesLoaded] = useState(false);

  useEffect(() => {
    if (!user?.restaurantId) return;
    api
      .get('/restaurant')
      .then((res) => {
        const name = res.data?.name || res.data?.restaurant?.name;
        if (name) setRestaurantName(String(name));
      })
      .catch(() => {});

    fetchBranches()
      .then((list) => {
        setAllBranches(Array.isArray(list) ? list : []);
      })
      .catch(() => {
        setAllBranches([]);
      })
      .finally(() => setBranchesLoaded(true));
  }, [user?.restaurantId, fetchBranches]);

  const allowedBranches = useMemo<BranchItem[]>(() => {
    if (!user) return [];
    if (isOwner) return allBranches;
    if (user.role === UserRole.BRANCH_MANAGER) {
      const allowedIds = (user.accessibleBranches || []).map(String);
      if (allowedIds.length > 0) {
        return allBranches.filter((b) => allowedIds.includes(b._id));
      }
      if (user.branchId) {
        return allBranches.filter((b) => b._id === user.branchId);
      }
      return [];
    }
    if (user.branchId) {
      return allBranches.filter((b) => b._id === user.branchId);
    }
    return allBranches;
  }, [user, isOwner, allBranches]);

  const isMultiBranchAllowed = useMemo(() => {
    if (!user) return false;
    if (isOwner) return allowedBranches.length > 1;
    if (user.role === UserRole.BRANCH_MANAGER) return allowedBranches.length > 1;
    return !user.branchId && allowedBranches.length > 1;
  }, [user, isOwner, allowedBranches.length]);

  const isBranchLocked = !isMultiBranchAllowed;

  // Validate ?branch= against allowedBranches
  const rawBranchParam = searchParams.get('branch');
  const selectedBranchId: 'ALL' | string = useMemo(() => {
    if (!branchesLoaded) {
      // Before branch list loads, avoid jumping; locked single-branch users use user.branchId immediately
      if (!isOwner && user?.branchId && (!user.accessibleBranches || user.accessibleBranches.length <= 1)) {
        return user.branchId;
      }
      if (rawBranchParam && rawBranchParam !== 'ALL' && rawBranchParam !== 'all') {
        return rawBranchParam;
      }
      return 'ALL';
    }

    if (allowedBranches.length === 1) {
      return allowedBranches[0]._id;
    }
    if (allowedBranches.length === 0) {
      return user?.branchId || 'ALL';
    }
    if (
      rawBranchParam &&
      rawBranchParam !== 'ALL' &&
      rawBranchParam !== 'all' &&
      allowedBranches.some((b) => b._id === rawBranchParam)
    ) {
      return rawBranchParam;
    }
    if (isMultiBranchAllowed) {
      return 'ALL';
    }
    return allowedBranches[0]._id;
  }, [branchesLoaded, allowedBranches, rawBranchParam, isOwner, isMultiBranchAllowed, user]);

  // Keep URL ?branch= valid once branches load, and keep api.ts branchStore synced
  useEffect(() => {
    if (!branchesLoaded) return;
    const storeVal = selectedBranchId === 'ALL' ? 'all' : selectedBranchId;
    if (useBranchStore.getState().selectedBranchId !== storeVal) {
      syncBranchStore(storeVal);
    }
    if (rawBranchParam) {
      const normalized = selectedBranchId === 'ALL' ? 'ALL' : selectedBranchId;
      if (rawBranchParam !== normalized && !(rawBranchParam === 'all' && normalized === 'ALL')) {
        const next = new URLSearchParams(searchParams);
        if (normalized === 'ALL') next.delete('branch');
        else next.set('branch', normalized);
        setSearchParams(next, { replace: true });
      }
    }
  }, [branchesLoaded, selectedBranchId, rawBranchParam, searchParams, setSearchParams, syncBranchStore]);

  const setSelectedBranchId = useCallback(
    (nextBranch: 'ALL' | string) => {
      if (isBranchLocked) return;
      if (nextBranch !== 'ALL' && !allowedBranches.some((b) => b._id === nextBranch)) return;
      const next = new URLSearchParams(searchParams);
      if (nextBranch === 'ALL') {
        next.delete('branch');
      } else {
        next.set('branch', nextBranch);
      }
      syncBranchStore(nextBranch === 'ALL' ? 'all' : nextBranch);
      setSearchParams(next);
    },
    [isBranchLocked, allowedBranches, searchParams, setSearchParams, syncBranchStore]
  );

  // URL section / subtab / customer state
  const rawSection = searchParams.get('section') as LoyaltyClubSection | null;
  const resolvedSection: LoyaltyClubSection =
    rawSection && VALID_SECTIONS.includes(rawSection) ? rawSection : 'hub';

  const activeSection: CanonicalSection =
    resolvedSection === 'campaigns' ? 'messaging' : (resolvedSection as CanonicalSection);

  const activeSubtab: string | undefined = useMemo(() => {
    const sub = searchParams.get('subtab') || undefined;
    if (!sub && resolvedSection === 'campaigns') return 'campaigns';
    return sub;
  }, [searchParams, resolvedSection]);

  const activeCustomerId = searchParams.get('customer') || null;

  // Prefill audience for Campaigns (from Insights or URL deep links)
  const [prefillAudience, setPrefillAudience] = useState<PrefillAudienceState | null>(() => {
    const seg = searchParams.get('segment');
    const rfm = searchParams.get('rfm');
    const winback = searchParams.get('winback');
    if (seg || rfm || winback) {
      return {
        ...(seg ? { segment: seg } : {}),
        ...(rfm ? { rfm } : {}),
        ...(winback ? { winback: true } : {}),
      };
    }
    return null;
  });

  const clearPrefillAudience = useCallback(() => {
    setPrefillAudience(null);
  }, []);

  const navigateToSection = useCallback(
    (section: LoyaltyClubSection, opts?: NavigateSectionOptions) => {
      const targetSection = section === 'campaigns' ? 'messaging' : section;
      if (activeSection === 'setup' && targetSection !== 'setup' && isSetupDirty) {
        if (
          !window.confirm(
            'You have unsaved changes in Club Setup. Discard unsaved changes and switch tabs?'
          )
        ) {
          return;
        }
        setIsSetupDirty(false);
      }

      const next = new URLSearchParams(searchParams);
      const targetSubtab =
        opts?.subtab ?? (section === 'campaigns' ? 'campaigns' : undefined);

      if (targetSection === 'hub') {
        next.delete('section');
      } else {
        next.set('section', targetSection);
      }

      if (targetSubtab) {
        next.set('subtab', targetSubtab);
      } else if (section !== activeSection) {
        next.delete('subtab');
      }

      if (opts && 'customerId' in opts) {
        if (opts.customerId) next.set('customer', opts.customerId);
        else next.delete('customer');
      }

      // Clean transient campaign query params once consumed via context
      next.delete('segment');
      next.delete('rfm');
      next.delete('winback');

      if (opts?.prefillSegment || opts?.prefillFilter) {
        setPrefillAudience({
          ...(opts.prefillSegment ? { segment: opts.prefillSegment } : {}),
          ...(opts.prefillFilter?.rfm ? { rfm: opts.prefillFilter.rfm } : {}),
          ...(opts.prefillFilter?.tier ? { tier: opts.prefillFilter.tier } : {}),
          ...(opts.prefillFilter?.risk ? { risk: opts.prefillFilter.risk } : {}),
          ...(opts.prefillFilter?.winback ? { winback: true } : {}),
        });
      }

      setSearchParams(next);
    },
    [searchParams, activeSection, isSetupDirty, setSearchParams]
  );

  const setSubtab = useCallback(
    (subtab: string | undefined) => {
      const next = new URLSearchParams(searchParams);
      if (resolvedSection === 'campaigns') {
        next.set('section', 'messaging');
      }
      if (subtab) next.set('subtab', subtab);
      else next.delete('subtab');
      setSearchParams(next);
    },
    [searchParams, resolvedSection, setSearchParams]
  );

  const openCustomerDrawer = useCallback(
    (customerId: string | null) => {
      const next = new URLSearchParams(searchParams);
      if (customerId) next.set('customer', customerId);
      else next.delete('customer');
      setSearchParams(next);
    },
    [searchParams, setSearchParams]
  );

  // Live settings & Hub KPI state
  const [loading, setLoading] = useState(true);
  const [savingFlags, setSavingFlags] = useState(false);

  const [loyaltySettings, setLoyaltySettings] = useState<any>(null);
  const [walletSettings, setWalletSettings] = useState<any>(null);
  const [messagingSettings, setMessagingSettings] = useState<any>(null);
  const [journeysKillSwitch, setJourneysKillSwitch] = useState(false);
  const [loyaltyOverview, setLoyaltyOverview] = useState<any>(null);
  const [walletOverview, setWalletOverview] = useState<any>(null);
  const [openIncidentsCount, setOpenIncidentsCount] = useState(0);
  const [readiness, setReadiness] = useState<any>(null);
  const [aiAvailable, setAiAvailable] = useState(false);

  const [programNameDraft, setProgramNameDraft] = useState('Loyalty Club');

  const branchQs = useMemo(
    () =>
      selectedBranchId && selectedBranchId !== 'ALL'
        ? `&branchId=${encodeURIComponent(selectedBranchId)}`
        : '&branchId=ALL',
    [selectedBranchId]
  );
  const branchParam = useMemo(
    () =>
      selectedBranchId && selectedBranchId !== 'ALL'
        ? `?branchId=${encodeURIComponent(selectedBranchId)}`
        : '?branchId=ALL',
    [selectedBranchId]
  );

  const canReadLoyaltySettings = hasAnyPerm([
    Permission.LOYALTY_MANAGE,
    Permission.SETTINGS_MANAGE,
    Permission.CUSTOMER_VIEW,
    Permission.INVOICE_CREATE,
  ]);
  const canReadWalletSettings = canManageWallet || canWalletTopup || canIssueGiftCard;

  const loadHub = useCallback(async () => {
    setLoading(true);
    try {
      const [
        lsRes,
        wsRes,
        msRes,
        loRes,
        woRes,
        incRes,
        readyRes,
        aiRes,
      ] = await Promise.all([
        canReadLoyaltySettings ? api.get('/loyalty/settings').catch(() => null) : Promise.resolve(null),
        canReadWalletSettings ? api.get('/wallet/settings').catch(() => null) : Promise.resolve(null),
        canManageMessaging ? api.get('/messaging/settings').catch(() => null) : Promise.resolve(null),
        canManageLoyalty
          ? api.get(`/loyalty/overview?range=30d${branchQs}`).catch(() => null)
          : Promise.resolve(null),
        canManageWallet
          ? api.get(`/wallet/overview${branchParam}`).catch(() => null)
          : Promise.resolve(null),
        canManageLoyalty
          ? api.get(`/loyalty/incidents?status=OPEN${branchQs}`).catch(() => null)
          : Promise.resolve(null),
        canManageSettings ? api.get('/ops/readiness').catch(() => null) : Promise.resolve(null),
        canViewInsights ? api.get('/insights/ai/summary').catch(() => null) : Promise.resolve(null),
      ]);

      const ls = lsRes?.data?.settings || lsRes?.data || null;
      if (ls) {
        setLoyaltySettings(ls);
        const liveName = String(ls.programName || 'Loyalty Club').trim() || 'Loyalty Club';
        setProgramNameDraft(liveName);
        setGlobalProgramName(liveName);
      }
      const ws = wsRes?.data?.settings || wsRes?.data || null;
      if (ws) setWalletSettings(ws);
      const ms = msRes?.data?.settings || msRes?.data || null;
      if (ms) {
        setMessagingSettings(ms);
        setJourneysKillSwitch(Boolean(msRes?.data?.killSwitchEnabled));
      }
      if (loRes?.data) setLoyaltyOverview(loRes.data);
      if (woRes?.data) setWalletOverview(woRes.data);
      if (incRes?.data) {
        setOpenIncidentsCount(
          Array.isArray(incRes.data.incidents) ? incRes.data.incidents.length : 0
        );
      }
      if (readyRes?.data) setReadiness(readyRes.data);
      if (aiRes?.data) {
        setAiAvailable(Boolean(aiRes.data.configured && aiRes.data.enabled));
      }
    } finally {
      setLoading(false);
    }
  }, [
    canReadLoyaltySettings,
    canReadWalletSettings,
    canManageLoyalty,
    canManageWallet,
    canManageMessaging,
    canManageSettings,
    canViewInsights,
    branchQs,
    branchParam,
    setGlobalProgramName,
  ]);

  useEffect(() => {
    loadHub();
  }, [loadHub]);

  const handleSaveMasterModules = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanedName = programNameDraft.trim() || 'Loyalty Club';
    if (cleanedName.length > 40) {
      toast.error('Program name must be 40 characters or fewer.');
      return;
    }

    setSavingFlags(true);
    try {
      const updates: Promise<any>[] = [];
      if (canManageLoyalty && loyaltySettings) {
        updates.push(
          api.put('/loyalty/settings', {
            programName: cleanedName,
            isEnabled: loyaltySettings.isEnabled !== false,
            couponsEnabled: Boolean(loyaltySettings.couponsEnabled),
            rewardsEnabled: Boolean(loyaltySettings.rewardsEnabled),
            stampsEnabled: Boolean(loyaltySettings.stampsEnabled),
            milestonesEnabled: Boolean(loyaltySettings.milestonesEnabled),
            insightsEnabled: loyaltySettings.insightsEnabled !== false,
          })
        );
      }
      if (canManageWallet && walletSettings) {
        updates.push(
          api.put('/wallet/settings', {
            walletEnabled: Boolean(walletSettings.walletEnabled),
            giftCardsEnabled: Boolean(walletSettings.giftCardsEnabled),
          })
        );
      }
      await Promise.all(updates);
      setGlobalProgramName(cleanedName);
      toast.success('Loyalty Club configuration saved');
      await loadHub();
    } catch (err: any) {
      toast.error(err?.response?.data?.error || 'Failed to save configuration');
    } finally {
      setSavingFlags(false);
    }
  };

  const clubTitle = loyaltySettings?.programName?.trim() || 'Loyalty Club';

  const moduleFlags: LoyaltyClubModuleFlags = useMemo(
    () => ({
      loyalty: loyaltySettings?.isEnabled !== false,
      coupons: Boolean(loyaltySettings?.couponsEnabled),
      rewards: Boolean(loyaltySettings?.rewardsEnabled),
      stamps: Boolean(loyaltySettings?.stampsEnabled),
      milestones: Boolean(loyaltySettings?.milestonesEnabled),
      wallet: Boolean(walletSettings?.walletEnabled),
      giftcards: Boolean(walletSettings?.giftCardsEnabled),
      messaging: Boolean(
        messagingSettings?.messagingEnabled && !messagingSettings?.messagingPaused && journeysKillSwitch
      ),
      journeysKillSwitch,
      insights: loyaltySettings?.insightsEnabled !== false,
      ai: aiAvailable,
    }),
    [loyaltySettings, walletSettings, messagingSettings, journeysKillSwitch, aiAvailable]
  );

  const navTabs = useMemo(
    () =>
      [
        { id: 'hub' as CanonicalSection, label: 'Hub', icon: LayoutGrid, allowed: true },
        {
          id: 'loyalty' as CanonicalSection,
          label: 'Points & Tiers',
          icon: Award,
          allowed: canManageLoyalty,
        },
        {
          id: 'rewards' as CanonicalSection,
          label: 'Rewards & Stamps',
          icon: Gift,
          allowed: canManageLoyalty,
        },
        {
          id: 'coupons' as CanonicalSection,
          label: 'Coupons',
          icon: Ticket,
          allowed: canManageCoupons,
        },
        {
          id: 'wallet' as CanonicalSection,
          label: 'Wallet & Gift Cards',
          icon: Wallet,
          allowed: canManageWallet,
        },
        {
          id: 'messaging' as CanonicalSection,
          label: 'Journeys & Campaigns',
          icon: MessageSquare,
          allowed: canManageMessaging || canViewCampaigns,
        },
        {
          id: 'members' as CanonicalSection,
          label: 'Members',
          icon: Users,
          allowed: canViewMembers,
        },
        {
          id: 'insights' as CanonicalSection,
          label: 'Insights',
          icon: BarChart2,
          allowed: canViewInsights,
        },
        {
          id: 'setup' as CanonicalSection,
          label: 'Setup & Toggles',
          icon: Settings,
          allowed: canViewSetup,
        },
        {
          id: 'ops' as CanonicalSection,
          label: 'Ops & Readiness',
          icon: Activity,
          allowed: canViewOps,
        },
      ].filter((t) => t.allowed),
    [
      canManageLoyalty,
      canManageCoupons,
      canManageWallet,
      canManageMessaging,
      canViewCampaigns,
      canViewMembers,
      canViewInsights,
      canViewSetup,
      canViewOps,
    ]
  );

  const moduleCards = [
    {
      section: 'loyalty' as LoyaltyClubSection,
      title: 'Points Engine & Tiers',
      desc: 'Earn multipliers, rolling/lifetime tiers, redemption caps, OTP threshold & POS simulator.',
      enabled: moduleFlags.loyalty,
      icon: Award,
      allowed: canManageLoyalty,
      accent: 'text-amber-700 bg-amber-50 border-amber-200',
    },
    {
      section: 'rewards' as LoyaltyClubSection,
      title: 'Rewards, Stamps & Milestones',
      desc: 'Points reward catalogue, punch-card stamp programs, birthday/spend milestones & voucher lookup.',
      enabled: moduleFlags.rewards || moduleFlags.stamps || moduleFlags.milestones,
      icon: Gift,
      allowed: canManageLoyalty,
      accent: 'text-rose-700 bg-rose-50 border-rose-200',
    },
    {
      section: 'coupons' as LoyaltyClubSection,
      title: 'Coupons & BOGO Offers',
      desc: 'Shared promo codes, unique single-use pools, time/channel rules & auto-applied cart offers.',
      enabled: moduleFlags.coupons,
      icon: Ticket,
      allowed: canManageCoupons,
      accent: 'text-indigo-700 bg-indigo-50 border-indigo-200',
    },
    {
      section: 'wallet' as LoyaltyClubSection,
      title: 'Store Wallet & Gift Cards',
      desc: 'Prepaid counter top-ups, bonus plans, dual-approval refunds, gift card reissue & reconciliation.',
      enabled: moduleFlags.wallet || moduleFlags.giftcards,
      icon: Wallet,
      allowed: canManageWallet,
      accent: 'text-emerald-700 bg-emerald-50 border-emerald-200',
    },
    {
      section: 'messaging' as LoyaltyClubSection,
      title: 'Journeys, Campaigns & Consent',
      desc: 'DPDP opt-in ledger, WhatsApp templates, broadcast campaigns, win-back (30/60/90d) & caps.',
      enabled: moduleFlags.messaging,
      icon: MessageSquare,
      allowed: canManageMessaging || canViewCampaigns,
      accent: 'text-sky-700 bg-sky-50 border-sky-200',
    },
    {
      section: 'members' as LoyaltyClubSection,
      title: 'Member Directory & 360°',
      desc: 'Search guests, filter by tier/RFM/churn/consent, inspect points/wallet ledgers & manage DPDP.',
      enabled: true,
      icon: Users,
      allowed: canViewMembers,
      accent: 'text-teal-700 bg-teal-50 border-teal-200',
    },
    {
      section: 'insights' as LoyaltyClubSection,
      title: 'Insights, RFM & Anomalies',
      desc: 'Cohorts, RFM customer segments, offer ROI vs attribution, staff anomaly alerts & optional AI.',
      enabled: moduleFlags.insights,
      icon: Sparkles,
      allowed: canViewInsights,
      accent: 'text-purple-700 bg-purple-50 border-purple-200',
    },
  ].filter((c) => c.allowed);

  const lockedBranchName = useMemo(() => {
    if (selectedBranchId !== 'ALL') {
      return (
        allowedBranches.find((b) => b._id === selectedBranchId)?.name || 'Assigned Branch'
      );
    }
    if (allowedBranches.length === 1) return allowedBranches[0].name;
    return 'All Branches';
  }, [selectedBranchId, allowedBranches]);

  const contextValue: LoyaltyClubContextValue = useMemo(
    () => ({
      restaurantId: user?.restaurantId || null,
      restaurantName,
      allowedBranches,
      selectedBranchId,
      effectiveBranchId: selectedBranchId !== 'ALL' ? selectedBranchId : undefined,
      isBranchLocked,
      setSelectedBranchId,
      programName: clubTitle,
      moduleFlags,
      activeSection: resolvedSection,
      activeSubtab,
      activeCustomerId,
      prefillAudience,
      clearPrefillAudience,
      navigateToSection,
      setSubtab,
      openCustomerDrawer,
      refreshClubContext: loadHub,
    }),
    [
      user?.restaurantId,
      restaurantName,
      allowedBranches,
      selectedBranchId,
      isBranchLocked,
      setSelectedBranchId,
      clubTitle,
      moduleFlags,
      resolvedSection,
      activeSubtab,
      activeCustomerId,
      prefillAudience,
      clearPrefillAudience,
      navigateToSection,
      setSubtab,
      openCustomerDrawer,
      loadHub,
    ]
  );

  return (
    <LoyaltyClubProvider value={contextValue}>
      <div className="max-w-7xl mx-auto space-y-5">
        {/* Sticky Restaurant & Branch Scope Bar + Section Navigation */}
        <div className="sticky -top-4 md:-top-6 z-20 -mt-4 md:-mt-6 pt-4 md:pt-6 pb-2 bg-[#F5F5F7]">
          <div className="bg-white rounded-2xl border border-gray-200/80 shadow-sm p-3.5 sm:p-4 space-y-3">
          <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <div className="p-2.5 rounded-xl bg-gradient-to-br from-maroon to-rose-700 text-white shadow-sm shrink-0">
                <Crown size={20} />
              </div>
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <h1 className="text-xl font-black text-gray-900 tracking-tight truncate">
                    {clubTitle}
                  </h1>
                  <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-gray-100 text-gray-700 border border-gray-200">
                    <Building2 size={11} className="text-maroon" />
                    {restaurantName}
                  </span>
                  <span
                    className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold ${
                      moduleFlags.loyalty
                        ? 'bg-emerald-100 text-emerald-800'
                        : 'bg-gray-100 text-gray-600'
                    }`}
                  >
                    {moduleFlags.loyalty ? 'Program Active' : 'Program Paused'}
                  </span>
                  {openIncidentsCount > 0 && canManageLoyalty && (
                    <button
                      type="button"
                      onClick={() => navigateToSection('ops')}
                      className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-amber-100 text-amber-800 hover:bg-amber-200"
                    >
                      <AlertTriangle size={11} /> {openIncidentsCount} Open Incident
                      {openIncidentsCount > 1 ? 's' : ''}
                    </button>
                  )}
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {/* Branch Scope Selector or Read-Only Badge */}
              {isBranchLocked ? (
                <div
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-gray-200 bg-gray-50 text-xs font-bold text-gray-700"
                  title="Branch-locked scope"
                >
                  <Lock size={12} className="text-gray-500" />
                  <span>{lockedBranchName}</span>
                </div>
              ) : (
                <div className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl border border-gray-200 bg-gray-50 text-xs font-bold text-gray-800">
                  <Building2 size={13} className="text-maroon shrink-0" />
                  <select
                    value={selectedBranchId}
                    onChange={(e) => setSelectedBranchId(e.target.value)}
                    aria-label="Scope Loyalty Club by branch"
                    className="bg-transparent border-0 outline-none focus:outline-none text-xs font-bold text-gray-800 cursor-pointer pr-1 max-w-[180px]"
                  >
                    <option value="ALL">All Branches ({allowedBranches.length})</option>
                    {allowedBranches.map((b) => (
                      <option key={b._id} value={b._id}>
                        {b.name}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {canViewMembers && (
                <button
                  type="button"
                  onClick={() => navigateToSection('members')}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border text-xs font-bold transition ${
                    activeSection === 'members'
                      ? 'border-maroon bg-maroon text-white'
                      : 'border-gray-200 bg-white hover:bg-gray-50 text-gray-700'
                  }`}
                >
                  <Users size={13} /> Members
                </button>
              )}

              <button
                type="button"
                onClick={loadHub}
                disabled={loading}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-gray-200 bg-white hover:bg-gray-50 text-xs font-bold text-gray-700 disabled:opacity-50"
              >
                <RefreshCw size={13} className={loading ? 'animate-spin' : ''} /> Refresh
              </button>
            </div>
          </div>

          {/* Section Tabs (wraps cleanly so no tab is clipped) */}
          <div className="flex flex-wrap gap-1.5 bg-gray-100 p-1.5 rounded-xl">
            {navTabs.map((tab) => {
              const Icon = tab.icon;
              const active = activeSection === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => navigateToSection(tab.id)}
                  className={`px-2.5 py-1.5 rounded-lg text-xs font-bold whitespace-nowrap flex items-center gap-1.5 transition ${
                    active
                      ? 'bg-white text-maroon shadow-sm'
                      : 'text-gray-600 hover:text-gray-900 hover:bg-white/60'
                  }`}
                >
                  <Icon size={14} />
                  {tab.label}
                </button>
              );
            })}
          </div>
          </div>
        </div>

        {/* Hub Content */}
        {activeSection === 'hub' && (
          <div className="space-y-6">
            {/* Permission-gated Hub Quick Actions Bar */}
            <HubQuickActionsBar
              canWalletTopup={canWalletTopup}
              canIssueGiftCard={canIssueGiftCard}
              canAdjustPoints={canManageLoyalty}
              canGiftVoucher={canManageLoyalty}
              canApproveWallet={canWalletApprove}
              onActionSuccess={loadHub}
            />
            {/* KPI Strip */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              <div className="bg-white rounded-2xl border border-gray-200/80 p-4 shadow-sm">
                <p className="text-xs font-semibold text-gray-500">Points Issued / Redeemed (30d)</p>
                <p className="text-2xl font-black text-gray-900 mt-1">
                  {Number(loyaltyOverview?.pointsIssued ?? 0).toLocaleString()}
                  <span className="text-sm font-bold text-gray-400 mx-1.5">/</span>
                  <span className="text-maroon">
                    {Number(loyaltyOverview?.pointsRedeemed ?? 0).toLocaleString()}
                  </span>
                </p>
                <p className="text-[11px] text-gray-400 mt-1">
                  Redemption rate: {loyaltyOverview?.redemptionRate ?? 0}% (
                  {loyaltyOverview?.totalMembers ?? 0} members)
                </p>
              </div>

              <div className="bg-white rounded-2xl border border-gray-200/80 p-4 shadow-sm">
                <p className="text-xs font-semibold text-gray-500">Points Liability Value</p>
                <p className="text-2xl font-black text-gray-900 mt-1">
                  {formatInrCompact(loyaltyOverview?.outstandingLiabilityINR)}
                </p>
                <p className="text-[11px] text-gray-400 mt-1">
                  {Number(loyaltyOverview?.outstandingPoints ?? 0).toLocaleString()} unredeemed active pts
                </p>
              </div>

              <div className="bg-white rounded-2xl border border-gray-200/80 p-4 shadow-sm">
                <p className="text-xs font-semibold text-gray-500">Store Wallet Float</p>
                <p className="text-2xl font-black text-gray-900 mt-1">
                  {formatInrCompact(walletOverview?.liability?.totalINR)}
                </p>
                <p className="text-[11px] text-gray-400 mt-1">
                  {walletSettings?.walletEnabled
                    ? `${walletOverview?.liability?.walletCount ?? 0} wallets active`
                    : 'Wallet currently disabled'}
                </p>
              </div>

              <div className="bg-white rounded-2xl border border-gray-200/80 p-4 shadow-sm">
                <p className="text-xs font-semibold text-gray-500">Operations Readiness</p>
                {readiness ? (
                  <div className="mt-1 flex items-center gap-2">
                    {readiness.summary?.fail > 0 ? (
                      <AlertTriangle className="text-red-600" size={20} />
                    ) : (
                      <CheckCircle2 className="text-emerald-600" size={20} />
                    )}
                    <span className="text-lg font-black text-gray-900">
                      {readiness.summary?.pass ?? 0} Pass
                    </span>
                    <span className="text-xs font-bold text-amber-600">
                      · {readiness.summary?.warn ?? 0} Warn
                    </span>
                    {readiness.summary?.fail > 0 && (
                      <span className="text-xs font-bold text-red-600">
                        · {readiness.summary.fail} Fail
                      </span>
                    )}
                  </div>
                ) : (
                  <p className="text-sm font-bold text-gray-400 mt-2">
                    {canManageSettings ? 'Loading readiness...' : 'Settings access required'}
                  </p>
                )}
                {canViewOps && (
                  <button
                    type="button"
                    onClick={() => navigateToSection('ops')}
                    className="text-[11px] font-bold text-maroon hover:underline mt-1.5 inline-flex items-center gap-1"
                  >
                    Open Ops &amp; Readiness <ArrowRight size={11} />
                  </button>
                )}
              </div>
            </div>

            {/* Branding & Module Master Switchboard */}
            {(canManageLoyalty || canManageWallet) && (
              <form
                onSubmit={handleSaveMasterModules}
                className="bg-white rounded-2xl border border-gray-200/80 shadow-sm p-5 space-y-4"
              >
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-gray-100 pb-3">
                  <div>
                    <h2 className="text-base font-black text-gray-900 flex items-center gap-2">
                      <ShieldCheck className="text-maroon" size={18} />
                      Club Identity &amp; Feature Switchboard
                    </h2>
                    <p className="text-xs text-gray-500">
                      Customize your club name (shown in Web, Customer App &amp; POS) and enable each
                      feature stage when ready.
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => navigateToSection('setup')}
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-gray-200 bg-white text-xs font-bold text-gray-700 hover:bg-gray-50"
                    >
                      <Settings size={13} /> All Settings
                    </button>
                    <button
                      type="button"
                      onClick={handleSaveMasterModules}
                      disabled={savingFlags}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-maroon text-white text-xs font-bold hover:bg-maroon/90 disabled:opacity-50"
                    >
                      <Save size={14} /> {savingFlags ? 'Saving...' : 'Save Configuration'}
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-3 gap-4 items-end">
                  <div>
                    <label className="block text-xs font-bold text-gray-600 mb-1">
                      Club Display Name (max 40 chars)
                    </label>
                    <input
                      type="text"
                      maxLength={40}
                      value={programNameDraft}
                      onChange={(e) => setProgramNameDraft(e.target.value)}
                      placeholder="Loyalty Club"
                      disabled={!canManageLoyalty || !loyaltySettings}
                      className="w-full border border-gray-200 rounded-xl px-3 py-2 text-sm font-medium focus:outline-none focus:ring-2 focus:ring-maroon/20"
                    />
                  </div>
                  <div className="md:col-span-2 grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-4 gap-2.5">
                    {loyaltySettings && (
                      <>
                        {[
                          { key: 'isEnabled', label: 'Loyalty Points' },
                          { key: 'couponsEnabled', label: 'Coupons' },
                          { key: 'rewardsEnabled', label: 'Rewards Catalog' },
                          { key: 'stampsEnabled', label: 'Stamp Cards' },
                          { key: 'milestonesEnabled', label: 'Milestones' },
                          { key: 'insightsEnabled', label: 'Insights & NBO' },
                        ].map((flag) => (
                          <label
                            key={flag.key}
                            className="flex items-center gap-2 px-3 py-2 rounded-xl border border-gray-200 bg-gray-50/70 text-xs font-bold text-gray-700 cursor-pointer hover:bg-gray-100/70 whitespace-nowrap overflow-hidden"
                          >
                            <input
                              type="checkbox"
                              checked={
                                flag.key === 'isEnabled' || flag.key === 'insightsEnabled'
                                  ? loyaltySettings[flag.key] !== false
                                  : Boolean(loyaltySettings[flag.key])
                              }
                              onChange={(e) =>
                                setLoyaltySettings({
                                  ...loyaltySettings,
                                  [flag.key]: e.target.checked,
                                })
                              }
                            />
                            {flag.label}
                          </label>
                        ))}
                      </>
                    )}
                    {walletSettings && (
                      <>
                        {[
                          { key: 'walletEnabled', label: 'Store Wallet' },
                          { key: 'giftCardsEnabled', label: 'Gift Cards' },
                        ].map((flag) => (
                          <label
                            key={flag.key}
                            className="flex items-center gap-2 px-3 py-2 rounded-xl border border-gray-200 bg-gray-50/70 text-xs font-bold text-gray-700 cursor-pointer hover:bg-gray-100/70"
                          >
                            <input
                              type="checkbox"
                              checked={Boolean(walletSettings[flag.key])}
                              onChange={(e) =>
                                setWalletSettings({
                                  ...walletSettings,
                                  [flag.key]: e.target.checked,
                                })
                              }
                            />
                            {flag.label}
                          </label>
                        ))}
                      </>
                    )}
                  </div>
                </div>
              </form>
            )}

            {/* Module Launchpad Cards */}
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {moduleCards.map((card) => {
                const Icon = card.icon;
                return (
                  <div
                    key={card.section}
                    className="bg-white rounded-2xl border border-gray-200/80 shadow-sm p-5 flex flex-col justify-between gap-4 hover:border-maroon/30 transition"
                  >
                    <div className="space-y-3">
                      <div className="flex items-center justify-between gap-2">
                        <span
                          className={`inline-flex items-center justify-center p-2.5 rounded-xl border ${card.accent}`}
                        >
                          <Icon size={18} />
                        </span>
                        <span
                          className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold ${
                            card.enabled
                              ? 'bg-emerald-100 text-emerald-700'
                              : 'bg-gray-100 text-gray-600'
                          }`}
                        >
                          {card.enabled ? 'Enabled' : 'Disabled'}
                        </span>
                      </div>
                      <div>
                        <h3 className="text-base font-black text-gray-900">{card.title}</h3>
                        <p className="text-xs text-gray-500 mt-1 leading-relaxed">{card.desc}</p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => navigateToSection(card.section)}
                      className="w-full py-2 px-3 rounded-xl bg-gray-900 text-white text-xs font-bold hover:bg-maroon transition flex items-center justify-center gap-1.5"
                    >
                      Manage {card.title.split('&')[0].trim()} <ArrowRight size={13} />
                    </button>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {activeSection !== 'hub' && (
          <div className="bg-white rounded-2xl border border-gray-200/80 shadow-sm p-4 md:p-6 space-y-4">
            {/* Module-Off Banner with one-click Enable in Setup */}
            {(() => {
              const disabledReason =
                activeSection === 'loyalty' && !moduleFlags.loyalty
                  ? 'Loyalty Points & Tiers module is currently turned off.'
                  : activeSection === 'rewards' &&
                      !moduleFlags.rewards &&
                      !moduleFlags.stamps &&
                      !moduleFlags.milestones
                    ? 'Rewards Catalogue, Stamp Cards, and Milestones are currently turned off.'
                    : activeSection === 'coupons' && !moduleFlags.coupons
                      ? 'Coupons & Promos module is currently turned off.'
                      : activeSection === 'wallet' &&
                          !moduleFlags.wallet &&
                          !moduleFlags.giftcards
                        ? 'Store Wallet and Gift Cards are currently turned off.'
                        : activeSection === 'messaging' &&
                            messagingSettings &&
                            !messagingSettings.messagingEnabled
                          ? 'WhatsApp / SMS Messaging is currently turned off.'
                          : activeSection === 'insights' && !moduleFlags.insights
                            ? 'Insights & NBO module is currently turned off.'
                            : null;
              if (!disabledReason) return null;
              return (
                <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-xs text-amber-900">
                  <span className="inline-flex items-center gap-2 font-semibold">
                    <AlertTriangle size={15} className="text-amber-600 shrink-0" />
                    {disabledReason}
                  </span>
                  {canManageSettings && (
                    <button
                      type="button"
                      onClick={() => navigateToSection('setup')}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-maroon text-white font-bold hover:bg-maroon/90 shrink-0"
                    >
                      Enable in Setup <ArrowRight size={12} />
                    </button>
                  )}
                </div>
              );
            })()}

            <Suspense fallback={<PageLoader />}>
              {activeSection === 'loyalty' && canManageLoyalty && (
                <LoyaltyPage embedded branchId={selectedBranchId} />
              )}
              {activeSection === 'rewards' && canManageLoyalty && (
                <RewardsPage embedded branchId={selectedBranchId} />
              )}
              {activeSection === 'coupons' && canManageCoupons && (
                <CouponsPage embedded branchId={selectedBranchId} />
              )}
              {activeSection === 'wallet' && canManageWallet && (
                <WalletPage embedded branchId={selectedBranchId} />
              )}
              {activeSection === 'messaging' && (canManageMessaging || canViewCampaigns) && (
                <Messaging embedded branchId={selectedBranchId} />
              )}
              {activeSection === 'members' && canViewMembers && (
                <MembersDirectory
                  branchId={selectedBranchId}
                  onSelectCustomer={(cid) => openCustomerDrawer(cid)}
                />
              )}
              {activeSection === 'insights' && canViewInsights && (
                <Insights embedded branchId={selectedBranchId} />
              )}
              {activeSection === 'setup' && canViewSetup && (
                <UnifiedSetupTab onDirtyChange={setIsSetupDirty} />
              )}
              {activeSection === 'ops' && canViewOps && <OpsReadinessTab />}
            </Suspense>
          </div>
        )}

        {/* Inline Customer 360° Slide-Over Drawer (never leaves /loyalty-club) */}
        {activeCustomerId && canViewMembers && (
          <CustomerDetailPanel
            customerId={activeCustomerId}
            onClose={() => openCustomerDrawer(null)}
            embedded
            maskPhones
          />
        )}
      </div>
    </LoyaltyClubProvider>
  );
}
