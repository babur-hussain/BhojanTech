import React, { Suspense, lazy, useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowRight,
  Award,
  BarChart2,
  CheckCircle2,
  Crown,
  Gift,
  LayoutGrid,
  MessageSquare,
  RefreshCw,
  Save,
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
import PageLoader from '../components/PageLoader';

const LoyaltyPage = lazy(() => import('./LoyaltyPage'));
const RewardsPage = lazy(() => import('./RewardsPage'));
const CouponsPage = lazy(() => import('./CouponsPage'));
const WalletPage = lazy(() => import('./WalletPage'));
const Messaging = lazy(() => import('./Messaging'));
const Insights = lazy(() => import('./Insights'));

type SectionId = 'hub' | 'loyalty' | 'rewards' | 'coupons' | 'wallet' | 'messaging' | 'insights';

const VALID_SECTIONS: SectionId[] = [
  'hub',
  'loyalty',
  'rewards',
  'coupons',
  'wallet',
  'messaging',
  'insights',
];

function formatInrCompact(value: number | undefined | null): string {
  const num = Number(value || 0);
  if (!Number.isFinite(num)) return '₹0';
  return `₹${Math.round(num).toLocaleString('en-IN')}`;
}

export default function LoyaltyClubPage() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();

  const effectivePerms = useMemo(() => resolveEffectivePermissions(user), [user]);
  const isOwner = user?.role === UserRole.SUPER_OWNER || user?.role === UserRole.OWNER;
  const hasAnyPerm = useCallback(
    (perms: Permission[]) => isOwner || perms.some((p) => effectivePerms.includes(p)),
    [isOwner, effectivePerms]
  );

  const canManageLoyalty = hasAnyPerm([Permission.LOYALTY_MANAGE, Permission.SETTINGS_MANAGE]);
  const canManageCoupons = hasAnyPerm([Permission.COUPON_MANAGE, Permission.SETTINGS_MANAGE]);
  const canManageWallet = hasAnyPerm([Permission.WALLET_MANAGE, Permission.SETTINGS_MANAGE]);
  const canManageMessaging = hasAnyPerm([Permission.MARKETING_MANAGE, Permission.SETTINGS_MANAGE]);
  const canViewInsights = hasAnyPerm([Permission.ANALYTICS_VIEW]);
  const canManageSettings = hasAnyPerm([Permission.SETTINGS_MANAGE]);

  const rawSection = searchParams.get('section') as SectionId | null;
  const activeSection: SectionId =
    rawSection && VALID_SECTIONS.includes(rawSection) ? rawSection : 'hub';

  const setSection = (sec: SectionId) => {
    const next = new URLSearchParams(searchParams);
    if (sec === 'hub') {
      next.delete('section');
    } else {
      next.set('section', sec);
    }
    setSearchParams(next, { replace: true });
  };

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

  const [programNameDraft, setProgramNameDraft] = useState('Loyalty Club');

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
      ] = await Promise.all([
        canManageLoyalty ? api.get('/loyalty/settings').catch(() => null) : Promise.resolve(null),
        canManageWallet ? api.get('/wallet/settings').catch(() => null) : Promise.resolve(null),
        canManageMessaging ? api.get('/messaging/settings').catch(() => null) : Promise.resolve(null),
        canManageLoyalty ? api.get('/loyalty/overview?range=30d').catch(() => null) : Promise.resolve(null),
        canManageWallet ? api.get('/wallet/overview').catch(() => null) : Promise.resolve(null),
        canManageLoyalty
          ? api.get('/loyalty/incidents?status=OPEN').catch(() => null)
          : Promise.resolve(null),
        canManageSettings ? api.get('/ops/readiness').catch(() => null) : Promise.resolve(null),
      ]);

      const ls = lsRes?.data?.settings || lsRes?.data || null;
      if (ls) {
        setLoyaltySettings(ls);
        setProgramNameDraft(String(ls.programName || 'Loyalty Club'));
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
    } finally {
      setLoading(false);
    }
  }, [canManageLoyalty, canManageWallet, canManageMessaging, canManageSettings]);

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
            insightsEnabled: Boolean(loyaltySettings.insightsEnabled),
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
      toast.success('Loyalty Club configuration saved');
      await loadHub();
    } catch (err: any) {
      toast.error(err?.response?.data?.error || 'Failed to save configuration');
    } finally {
      setSavingFlags(false);
    }
  };

  const navTabs = useMemo(
    () => [
      { id: 'hub' as SectionId, label: 'Club Hub & Setup', icon: LayoutGrid, allowed: true },
      {
        id: 'loyalty' as SectionId,
        label: 'Points, Tiers & Rules',
        icon: Award,
        allowed: canManageLoyalty,
      },
      {
        id: 'rewards' as SectionId,
        label: 'Rewards & Stamps',
        icon: Gift,
        allowed: canManageLoyalty,
      },
      {
        id: 'coupons' as SectionId,
        label: 'Coupons & Promos',
        icon: Ticket,
        allowed: canManageCoupons,
      },
      {
        id: 'wallet' as SectionId,
        label: 'Wallet & Gift Cards',
        icon: Wallet,
        allowed: canManageWallet,
      },
      {
        id: 'messaging' as SectionId,
        label: 'Journeys & Consent',
        icon: MessageSquare,
        allowed: canManageMessaging,
      },
      {
        id: 'insights' as SectionId,
        label: 'Insights & Alerts',
        icon: BarChart2,
        allowed: canViewInsights,
      },
    ].filter((t) => t.allowed),
    [canManageLoyalty, canManageCoupons, canManageWallet, canManageMessaging, canViewInsights]
  );

  const clubTitle = loyaltySettings?.programName?.trim() || 'Loyalty Club';

  const moduleCards = [
    {
      section: 'loyalty' as SectionId,
      title: 'Points Engine & Tiers',
      desc: 'Earn multipliers, rolling/lifetime tiers, redemption caps, OTP threshold & POS simulator.',
      enabled: loyaltySettings?.isEnabled !== false,
      icon: Award,
      allowed: canManageLoyalty,
      accent: 'text-amber-700 bg-amber-50 border-amber-200',
    },
    {
      section: 'rewards' as SectionId,
      title: 'Rewards, Stamps & Milestones',
      desc: 'Points reward catalogue, punch-card stamp programs, birthday/spend milestones & voucher lookup.',
      enabled: Boolean(
        loyaltySettings?.rewardsEnabled ||
          loyaltySettings?.stampsEnabled ||
          loyaltySettings?.milestonesEnabled
      ),
      icon: Gift,
      allowed: canManageLoyalty,
      accent: 'text-rose-700 bg-rose-50 border-rose-200',
    },
    {
      section: 'coupons' as SectionId,
      title: 'Coupons & BOGO Offers',
      desc: 'Shared promo codes, unique single-use pools, time/channel rules & auto-applied cart offers.',
      enabled: Boolean(loyaltySettings?.couponsEnabled),
      icon: Ticket,
      allowed: canManageCoupons,
      accent: 'text-indigo-700 bg-indigo-50 border-indigo-200',
    },
    {
      section: 'wallet' as SectionId,
      title: 'Store Wallet & Gift Cards',
      desc: 'Prepaid counter top-ups, bonus plans, dual-approval refunds, gift card reissue & reconciliation.',
      enabled: Boolean(walletSettings?.walletEnabled || walletSettings?.giftCardsEnabled),
      icon: Wallet,
      allowed: canManageWallet,
      accent: 'text-emerald-700 bg-emerald-50 border-emerald-200',
    },
    {
      section: 'messaging' as SectionId,
      title: 'Journeys, Templates & Consent',
      desc: 'DPDP opt-in ledger, WhatsApp templates, win-back (30/60/90d), quiet hours & frequency caps.',
      enabled: Boolean(
        messagingSettings?.messagingEnabled && !messagingSettings?.messagingPaused && journeysKillSwitch
      ),
      icon: MessageSquare,
      allowed: canManageMessaging,
      accent: 'text-sky-700 bg-sky-50 border-sky-200',
    },
    {
      section: 'insights' as SectionId,
      title: 'Insights, RFM & Anomalies',
      desc: 'Cohorts, RFM customer segments, offer ROI vs attribution, staff anomaly alerts & optional AI.',
      enabled: loyaltySettings?.insightsEnabled !== false,
      icon: Sparkles,
      allowed: canViewInsights,
      accent: 'text-purple-700 bg-purple-50 border-purple-200',
    },
  ].filter((c) => c.allowed);

  return (
    <div className="p-4 md:p-6 max-w-7xl mx-auto space-y-6">
      {/* Unified Command Center Header */}
      <div className="bg-white rounded-2xl border border-gray-200/80 shadow-sm p-5 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
          <div className="flex items-start gap-3.5">
            <div className="p-3 rounded-2xl bg-gradient-to-br from-maroon to-rose-700 text-white shadow-sm shrink-0">
              <Crown size={24} />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="text-2xl font-black text-gray-900 tracking-tight">{clubTitle}</h1>
                <span
                  className={`px-2.5 py-0.5 rounded-full text-xs font-bold ${
                    loyaltySettings?.isEnabled !== false
                      ? 'bg-emerald-100 text-emerald-800'
                      : 'bg-gray-100 text-gray-600'
                  }`}
                >
                  {loyaltySettings?.isEnabled !== false ? 'Program Active' : 'Program Paused'}
                </span>
                {openIncidentsCount > 0 && (
                  <button
                    type="button"
                    onClick={() => setSection('loyalty')}
                    className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-bold bg-amber-100 text-amber-800 hover:bg-amber-200"
                  >
                    <AlertTriangle size={12} /> {openIncidentsCount} Open Incident
                    {openIncidentsCount > 1 ? 's' : ''}
                  </button>
                )}
              </div>
              <p className="text-sm text-gray-500 mt-0.5">
                Unified control center for loyalty rules, rewards, stamp cards, coupons, store wallet,
                gift cards, journeys, and insights.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => navigate('/customers')}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-gray-200 bg-white hover:bg-gray-50 text-xs font-bold text-gray-700"
            >
              <Users size={14} /> Member Directory
            </button>
            {canManageLoyalty && (
              <button
                type="button"
                onClick={loadHub}
                disabled={loading}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-gray-200 bg-white hover:bg-gray-50 text-xs font-bold text-gray-700 disabled:opacity-50"
              >
                <RefreshCw size={14} className={loading ? 'animate-spin' : ''} /> Refresh
              </button>
            )}
          </div>
        </div>

        {/* Section Tabs */}
        <div className="flex gap-1.5 bg-gray-100 p-1 rounded-xl overflow-x-auto">
          {navTabs.map((tab) => {
            const Icon = tab.icon;
            const active = activeSection === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setSection(tab.id)}
                className={`px-3.5 py-2 rounded-lg text-xs font-bold whitespace-nowrap flex items-center gap-1.5 transition ${
                  active
                    ? 'bg-white text-maroon shadow-sm'
                    : 'text-gray-600 hover:text-gray-900 hover:bg-white/50'
                }`}
              >
                <Icon size={14} />
                {tab.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Hub Content */}
      {activeSection === 'hub' && (
        <div className="space-y-6">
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
                Redemption rate: {loyaltyOverview?.redemptionRate ?? 0}% ({loyaltyOverview?.totalMembers ?? 0} members)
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
              {canManageLoyalty && (
                <button
                  type="button"
                  onClick={() => setSection('loyalty')}
                  className="text-[11px] font-bold text-maroon hover:underline mt-1.5 inline-flex items-center gap-1"
                >
                  Open Readiness Checklist <ArrowRight size={11} />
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
                <button
                  type="submit"
                  disabled={savingFlags}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-maroon text-white text-xs font-bold hover:bg-maroon/90 disabled:opacity-50"
                >
                  <Save size={14} /> {savingFlags ? 'Saving...' : 'Save Configuration'}
                </button>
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
                <div className="md:col-span-2 grid grid-cols-2 sm:grid-cols-4 gap-2.5">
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
                          className="flex items-center gap-2 px-3 py-2 rounded-xl border border-gray-200 bg-gray-50/70 text-xs font-bold text-gray-700 cursor-pointer hover:bg-gray-100/70"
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
                    onClick={() => setSection(card.section)}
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
        <div className="bg-white rounded-2xl border border-gray-200/80 shadow-sm p-4 md:p-6">
          <Suspense fallback={<PageLoader />}>
            {activeSection === 'loyalty' && canManageLoyalty && <LoyaltyPage embedded />}
            {activeSection === 'rewards' && canManageLoyalty && <RewardsPage embedded />}
            {activeSection === 'coupons' && canManageCoupons && <CouponsPage embedded />}
            {activeSection === 'wallet' && canManageWallet && <WalletPage embedded />}
            {activeSection === 'messaging' && canManageMessaging && <Messaging embedded />}
            {activeSection === 'insights' && canViewInsights && <Insights embedded />}
          </Suspense>
        </div>
      )}
    </div>
  );
}
