import React, { useEffect, useMemo, useState } from 'react';
import {
  Award,
  BarChart3,
  Sliders,
  Play,
  Settings as SettingsIcon,
  Plus,
  Trash2,
  Edit3,
  AlertTriangle,
  CheckCircle2,
  ArrowUp,
  ArrowDown,
  X,
  ShieldCheck,
  RefreshCw,
} from 'lucide-react';
import {
  ResponsiveContainer,
  AreaChart,
  Area,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid,
  BarChart,
  Bar,
} from 'recharts';
import { api } from '../utils/api';
import { toast, confirmDialog } from '../utils/feedback';
import { useAuth } from '../context/AuthContext';
import { Permission } from '@restaurant/types';
import { resolveEffectivePermissions } from '../config/navigation';
import { useLoyaltyClubOptional } from '../components/loyaltyClub/LoyaltyClubContext';
import { useGlobalSettingsStore } from '../store/globalSettingsStore';
import { formatMoney, getActiveCurrencySymbol } from '../utils/format';

type TabId = 'overview' | 'rules' | 'simulator' | 'settings' | 'readiness';

interface LoyaltyRule {
  _id: string;
  name: string;
  isActive: boolean;
  priority: number;
  branchIds: string[];
  effect: {
    type: 'MULTIPLIER' | 'FLAT_BONUS' | 'RATE_OVERRIDE';
    value: number;
  };
  stacking: 'EXCLUSIVE' | 'STACKABLE';
  maxPointsPerOrder?: number;
  conditions: {
    orderTypes?: ('DINE_IN' | 'TAKEAWAY' | 'DELIVERY')[];
    channels?: ('POS' | 'ONLINE' | 'QR')[];
    categoryIds?: string[];
    menuItemIds?: string[];
    tiers?: string[];
    segments?: string[];
    daysOfWeek?: number[];
    timeFrom?: string;
    timeTo?: string;
    minBillINR?: number;
    dateFrom?: string;
    dateTo?: string;
    firstVisitOnly?: boolean;
    birthdayMonthOnly?: boolean;
  };
}

interface TierConfig {
  name: 'BRONZE' | 'SILVER' | 'GOLD' | 'PLATINUM';
  minSpend: number;
  discountPercent: number;
  earnMultiplier?: number;
  perks: string[];
}

const DAYS_LABELS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const CHANNELS = ['POS', 'ONLINE', 'QR'] as const;
const ORDER_TYPES = ['DINE_IN', 'TAKEAWAY', 'DELIVERY'] as const;
const TIERS = ['BRONZE', 'SILVER', 'GOLD', 'PLATINUM'] as const;
const SEGMENTS = ['NEW', 'OCCASIONAL', 'REGULAR', 'VIP', 'LAPSED'] as const;

const emptyRuleForm = (): Partial<LoyaltyRule> => ({
  name: '',
  isActive: true,
  priority: 100,
  branchIds: [],
  effect: { type: 'MULTIPLIER', value: 2 },
  stacking: 'STACKABLE',
  maxPointsPerOrder: undefined,
  conditions: {
    orderTypes: [],
    channels: [],
    categoryIds: [],
    menuItemIds: [],
    tiers: [],
    segments: [],
    daysOfWeek: [],
    timeFrom: '',
    timeTo: '',
    minBillINR: undefined,
    dateFrom: '',
    dateTo: '',
    firstVisitOnly: false,
    birthdayMonthOnly: false,
  },
});

const VALID_TABS: TabId[] = ['overview', 'rules', 'simulator', 'settings', 'readiness'];

export default function LoyaltyPage({
  embedded = false,
  branchId: propBranchId,
}: {
  embedded?: boolean;
  branchId?: string;
} = {}) {
  const { user } = useAuth();
  const clubCtx = useLoyaltyClubOptional();
  const effectiveBranchId = propBranchId ?? (embedded && clubCtx ? clubCtx.selectedBranchId : undefined);
  const branchQs =
    effectiveBranchId && effectiveBranchId !== 'ALL'
      ? `&branchId=${encodeURIComponent(effectiveBranchId)}`
      : effectiveBranchId === 'ALL'
      ? '&branchId=ALL'
      : '';
  const branchParam =
    effectiveBranchId && effectiveBranchId !== 'ALL'
      ? `?branchId=${encodeURIComponent(effectiveBranchId)}`
      : effectiveBranchId === 'ALL'
      ? '?branchId=ALL'
      : '';

  const effectivePerms = useMemo(() => resolveEffectivePermissions(user), [user]);
  const canViewReadiness =
    user?.role === 'OWNER' ||
    user?.role === 'SUPER_OWNER' ||
    effectivePerms.includes(Permission.SETTINGS_MANAGE);
  const showToast = (msg: string, type: 'success' | 'error' = 'success') => toast[type](msg);
  const [localTab, setLocalTab] = useState<TabId>('overview');
  const activeTab: TabId =
    embedded && clubCtx?.activeSubtab && VALID_TABS.includes(clubCtx.activeSubtab as TabId)
      ? (clubCtx.activeSubtab as TabId)
      : localTab;
  const setActiveTab = (next: TabId) => {
    setLocalTab(next);
    if (embedded && clubCtx) {
      clubCtx.setSubtab(next);
    }
  };

  // Overview state
  const [range, setRange] = useState<'7d' | '30d' | '90d'>('30d');
  const [overview, setOverview] = useState<any>(null);
  const [loadingOverview, setLoadingOverview] = useState(false);
  const [incidents, setIncidents] = useState<any[]>([]);
  const [resolvingIncident, setResolvingIncident] = useState<any>(null);
  const [resolveAction, setResolveAction] = useState<'WRITTEN_OFF' | 'RECOVERED'>('WRITTEN_OFF');
  const [resolveNote, setResolveNote] = useState('');
  const [resolvingSubmitting, setResolvingSubmitting] = useState(false);

  // Readiness state
  const [readiness, setReadiness] = useState<any>(null);
  const [loadingReadiness, setLoadingReadiness] = useState(false);

  // Shared metadata
  const [branches, setBranches] = useState<any[]>([]);
  const [categories, setCategories] = useState<any[]>([]);

  // Rules state
  const [rules, setRules] = useState<LoyaltyRule[]>([]);
  const [loadingRules, setLoadingRules] = useState(false);
  const [showRuleModal, setShowRuleModal] = useState(false);
  const [editingRuleId, setEditingRuleId] = useState<string | null>(null);
  const [ruleForm, setRuleForm] = useState<Partial<LoyaltyRule>>(emptyRuleForm());
  const [ruleErrors, setRuleErrors] = useState<Record<string, string>>({});
  const [savingRule, setSavingRule] = useState(false);

  // Simulator state
  const [simChannel, setSimChannel] = useState<'POS' | 'ONLINE' | 'QR'>('POS');
  const [simOrderType, setSimOrderType] = useState<'DINE_IN' | 'TAKEAWAY' | 'DELIVERY'>('DINE_IN');
  const [simBranchId, setSimBranchId] = useState('');
  const [simDateTime, setSimDateTime] = useState(() => {
    const d = new Date();
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
  });
  const [simPhone, setSimPhone] = useState('');
  const [simFirstVisit, setSimFirstVisit] = useState(false);
  const [simBirthdayMonth, setSimBirthdayMonth] = useState(false);
  const [simDiscounts, setSimDiscounts] = useState('0');
  const [simTax] = useState('0');
  const [simRedeemPts, setSimRedeemPts] = useState('0');
  const [simLines, setSimLines] = useState<{ categoryId: string; quantity: number; lineTotalINR: number }[]>([
    { categoryId: '', quantity: 1, lineTotalINR: 500 },
  ]);
  const [simResult, setSimResult] = useState<any>(null);
  const [simLoading, setSimLoading] = useState(false);

  // Settings state
  const [settings, setSettings] = useState<any>(null);
  const [savingSettings, setSavingSettings] = useState(false);

  useEffect(() => {
    if (embedded && clubCtx?.allowedBranches?.length) {
      setBranches(clubCtx.allowedBranches);
    } else {
      api.get('/branches').then((r: any) => setBranches(r.data.branches || r.data || [])).catch(() => {});
    }
    api.get('/menu/categories').then((r: any) => setCategories(r.data.categories || r.data || [])).catch(() => {});
  }, [embedded, clubCtx?.allowedBranches]);

  useEffect(() => {
    if (effectiveBranchId && effectiveBranchId !== 'ALL') {
      setSimBranchId(effectiveBranchId);
    } else if (effectiveBranchId === 'ALL') {
      setSimBranchId('');
    }
  }, [effectiveBranchId]);

  const fetchOverview = async (r = range) => {
    setLoadingOverview(true);
    try {
      const [res, incRes] = await Promise.all([
        api.get(`/loyalty/overview?range=${r}${branchQs}`),
        api.get(`/loyalty/incidents?status=OPEN${branchQs}`).catch(() => ({ data: { incidents: [] } })),
      ]);
      setOverview(res.data);
      setIncidents(incRes.data?.incidents || []);
    } catch {
      showToast('Failed to load loyalty overview', 'error');
    } finally {
      setLoadingOverview(false);
    }
  };

  const handleResolveIncident = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!resolvingIncident) return;
    if (resolveNote.trim().length < 5) {
      showToast('Resolution note must be at least 5 characters', 'error');
      return;
    }
    setResolvingSubmitting(true);
    try {
      await api.post(`/loyalty/incidents/${resolvingIncident._id}/resolve`, {
        action: resolveAction,
        resolutionNote: resolveNote.trim(),
      });
      showToast('Incident resolved', 'success');
      setResolvingIncident(null);
      setResolveNote('');
      fetchOverview(range);
    } catch (err: any) {
      showToast(err?.response?.data?.error || 'Failed to resolve incident', 'error');
    } finally {
      setResolvingSubmitting(false);
    }
  };

  const fetchRules = async () => {
    setLoadingRules(true);
    try {
      const res = await api.get(`/loyalty/rules${branchParam}`);
      setRules(res.data.rules || []);
    } catch {
      showToast('Failed to load loyalty rules', 'error');
    } finally {
      setLoadingRules(false);
    }
  };

  const fetchSettings = async () => {
    try {
      const res = await api.get('/loyalty/settings');
      setSettings(res.data.settings);
    } catch {
      showToast('Failed to load loyalty settings', 'error');
    }
  };

  const fetchReadiness = async () => {
    setLoadingReadiness(true);
    try {
      const res = await api.get('/ops/readiness');
      setReadiness(res.data);
    } catch {
      showToast('Failed to load operational readiness checks', 'error');
    } finally {
      setLoadingReadiness(false);
    }
  };

  useEffect(() => {
    if (activeTab === 'overview') fetchOverview(range);
    else if (activeTab === 'rules') fetchRules();
    else if (activeTab === 'settings') fetchSettings();
    else if (activeTab === 'readiness' && canViewReadiness) fetchReadiness();
  }, [activeTab, canViewReadiness, branchQs]);

  useEffect(() => {
    if (activeTab === 'overview') fetchOverview(range);
  }, [range, branchQs]);

  const validateRuleForm = (): boolean => {
    const errs: Record<string, string> = {};
    if (!ruleForm.name || ruleForm.name.trim().length < 2) {
      errs.name = 'Rule name must be at least 2 characters';
    }
    const val = Number(ruleForm.effect?.value);
    if (!Number.isFinite(val) || val <= 0) {
      errs.effectValue = 'Effect value must be greater than 0';
    }
    const prio = Number(ruleForm.priority);
    if (!Number.isInteger(prio) || prio < 0 || prio > 10000) {
      errs.priority = 'Priority must be an integer between 0 and 10000';
    }
    const timeRe = /^([01]\d|2[0-3]):[0-5]\d$/;
    if (ruleForm.conditions?.timeFrom && !timeRe.test(ruleForm.conditions.timeFrom)) {
      errs.timeFrom = 'Must be HH:mm (24h)';
    }
    if (ruleForm.conditions?.timeTo && !timeRe.test(ruleForm.conditions.timeTo)) {
      errs.timeTo = 'Must be HH:mm (24h)';
    }
    if (
      ruleForm.conditions?.dateFrom &&
      ruleForm.conditions?.dateTo &&
      new Date(ruleForm.conditions.dateFrom) > new Date(ruleForm.conditions.dateTo)
    ) {
      errs.dateTo = 'End date must be on or after start date';
    }
    setRuleErrors(errs);
    return Object.keys(errs).length === 0;
  };

  const handleSaveRule = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!validateRuleForm()) return;
    setSavingRule(true);
    try {
      const c = ruleForm.conditions || {};
      const payload: any = {
        name: ruleForm.name!.trim(),
        isActive: ruleForm.isActive ?? true,
        priority: Number(ruleForm.priority ?? 100),
        branchIds: ruleForm.branchIds || [],
        effect: {
          type: ruleForm.effect!.type,
          value: Number(ruleForm.effect!.value),
        },
        stacking: ruleForm.stacking || 'STACKABLE',
        ...(ruleForm.maxPointsPerOrder ? { maxPointsPerOrder: Number(ruleForm.maxPointsPerOrder) } : {}),
        conditions: {
          ...(c.orderTypes?.length ? { orderTypes: c.orderTypes } : {}),
          ...(c.channels?.length ? { channels: c.channels } : {}),
          ...(c.categoryIds?.length ? { categoryIds: c.categoryIds } : {}),
          ...(c.tiers?.length ? { tiers: c.tiers } : {}),
          ...(c.segments?.length ? { segments: c.segments } : {}),
          ...(c.daysOfWeek?.length ? { daysOfWeek: c.daysOfWeek } : {}),
          ...(c.timeFrom ? { timeFrom: c.timeFrom } : {}),
          ...(c.timeTo ? { timeTo: c.timeTo } : {}),
          ...(c.minBillINR !== undefined && Number(c.minBillINR) > 0 ? { minBillINR: Number(c.minBillINR) } : {}),
          ...(c.dateFrom ? { dateFrom: new Date(c.dateFrom).toISOString() } : {}),
          ...(c.dateTo ? { dateTo: new Date(c.dateTo).toISOString() } : {}),
          firstVisitOnly: Boolean(c.firstVisitOnly),
          birthdayMonthOnly: Boolean(c.birthdayMonthOnly),
        },
      };

      if (editingRuleId) {
        await api.put(`/loyalty/rules/${editingRuleId}`, payload);
        showToast('Rule updated', 'success');
      } else {
        await api.post('/loyalty/rules', payload);
        showToast('Rule created', 'success');
      }
      setShowRuleModal(false);
      setEditingRuleId(null);
      fetchRules();
    } catch (err: any) {
      showToast(err?.response?.data?.error || 'Failed to save rule', 'error');
    } finally {
      setSavingRule(false);
    }
  };

  const handleToggleRule = async (rule: LoyaltyRule) => {
    try {
      await api.put(`/loyalty/rules/${rule._id}`, { isActive: !rule.isActive });
      setRules((prev) => prev.map((r) => (r._id === rule._id ? { ...r, isActive: !r.isActive } : r)));
    } catch {
      showToast('Failed to toggle rule', 'error');
    }
  };

  const handleShiftPriority = async (rule: LoyaltyRule, delta: number) => {
    const nextPriority = Math.max(0, Math.min(10000, rule.priority + delta));
    try {
      await api.put(`/loyalty/rules/${rule._id}`, { priority: nextPriority });
      fetchRules();
    } catch {
      showToast('Failed to reorder priority', 'error');
    }
  };

  const handleDeleteRule = async (rule: LoyaltyRule) => {
    const ok = await confirmDialog(
      `Delete "${rule.name}"? This will immediately stop applying this rule.`,
      {
        title: 'Delete Loyalty Rule',
        confirmText: 'Delete',
        destructive: true,
      }
    );
    if (!ok) return;
    try {
      await api.delete(`/loyalty/rules/${rule._id}`);
      showToast('Rule deleted', 'success');
      fetchRules();
    } catch {
      showToast('Failed to delete rule', 'error');
    }
  };

  const simSubtotal = useMemo(
    () => +simLines.reduce((s, l) => s + Number(l.lineTotalINR || 0), 0).toFixed(2),
    [simLines]
  );

  const handleSimulate = async (e: React.FormEvent) => {
    e.preventDefault();
    setSimLoading(true);
    try {
      const discountsINR = Math.max(0, Number(simDiscounts || 0));
      const taxINR = Math.max(0, Number(simTax || 0));
      const grandTotalINR = Math.max(0, +(simSubtotal - discountsINR + taxINR).toFixed(2));
      const res = await api.post('/loyalty/simulate', {
        channel: simChannel,
        orderType: simOrderType,
        ...(simBranchId ? { branchId: simBranchId } : {}),
        ...(simPhone.trim() ? { phone: simPhone.trim() } : {}),
        at: simDateTime ? new Date(simDateTime).toISOString() : new Date().toISOString(),
        isFirstVisit: simFirstVisit,
        isBirthdayMonth: simBirthdayMonth,
        lines: simLines.map((l) => ({
          ...(l.categoryId ? { categoryId: l.categoryId } : {}),
          quantity: Number(l.quantity || 1),
          lineTotalINR: Number(l.lineTotalINR || 0),
        })),
        subtotalINR: simSubtotal,
        discountsINR,
        taxINR,
        grandTotalINR,
        requestedRedeemPoints: Math.max(0, Number(simRedeemPts || 0)),
      });
      setSimResult(res.data);
    } catch (err: any) {
      showToast(err?.response?.data?.error || 'Simulation failed', 'error');
    } finally {
      setSimLoading(false);
    }
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!settings) return;
    setSavingSettings(true);
    try {
      const res = await api.put('/loyalty/settings', {
        isEnabled: settings.isEnabled,
        programName: String(settings.programName || '').trim() || 'Loyalty Club',
        tierMode: settings.tierMode,
        tierWindowMonths: Number(settings.tierWindowMonths),
        tierGraceDays: Number(settings.tierGraceDays),
        tierQualifiesOn: settings.tierQualifiesOn,
        earnOn: settings.earnOn,
        earnExcludesTax: Boolean(settings.earnExcludesTax),
        earnExcludesRedeemedAmount: Boolean(settings.earnExcludesRedeemedAmount),
        maxMultiplier: Number(settings.maxMultiplier),
        tierDiscountStacksWithPoints: Boolean(settings.tierDiscountStacksWithPoints),
        pointsPerRupee: Number(settings.pointsPerRupee),
        pointsPerRupeeRedemption: Number(settings.pointsPerRupeeRedemption),
        minimumRedemptionPoints: Number(settings.minimumRedemptionPoints),
        maxRedemptionPercent: Number(settings.maxRedemptionPercent),
        expiryMonths: Number(settings.expiryMonths),
        maxManualAdjustmentPoints: Number(settings.maxManualAdjustmentPoints),
        rewardsEnabled: Boolean(settings.rewardsEnabled),
        stampsEnabled: Boolean(settings.stampsEnabled),
        refundPointsOnVoucherExpiry: Boolean(settings.refundPointsOnVoucherExpiry),
        voucherExtensionDaysOnOrderCancel: Number(settings.voucherExtensionDaysOnOrderCancel ?? 7),
        maxActiveVouchersPerCustomer: Number(settings.maxActiveVouchersPerCustomer ?? 10),
        maxManualVouchersPerDay: Number(settings.maxManualVouchersPerDay ?? 20),
        offerBudgetPerCustomerQuarterINR: Number(settings.offerBudgetPerCustomerQuarterINR ?? 500),
        maxOffersPerCustomerPerMonth: Number(settings.maxOffersPerCustomerPerMonth ?? 2),
        maxPointsRedeemedPerCustomerPerDay: settings.maxPointsRedeemedPerCustomerPerDay
          ? Number(settings.maxPointsRedeemedPerCustomerPerDay)
          : null,
        redemptionOtpThresholdPoints: settings.redemptionOtpThresholdPoints
          ? Number(settings.redemptionOtpThresholdPoints)
          : null,
        anomalySettings: {
          minSampleSize: Number(settings.anomalySettings?.minSampleSize ?? 5),
          zScoreThreshold: Number(settings.anomalySettings?.zScoreThreshold ?? 3.5),
          ownerWhatsAppAlerts: Boolean(settings.anomalySettings?.ownerWhatsAppAlerts),
        },
        aiInsightsEnabled: Boolean(settings.aiInsightsEnabled),
        aiDailyLimit: Number(settings.aiDailyLimit ?? 5),
        tiers: (settings.tiers || []).map((t: any) => ({
          name: t.name,
          minSpend: Number(t.minSpend),
          maxSpend: Number(t.maxSpend ?? -1),
          discountPercent: Number(t.discountPercent),
          earnMultiplier: Number(t.earnMultiplier ?? 1),
          perks: Array.isArray(t.perks) ? t.perks : [],
        })),
      });
      setSettings(res.data.settings);
      useGlobalSettingsStore
        .getState()
        .setProgramName(res.data.settings?.programName || 'Loyalty Club');
      if (clubCtx) {
        clubCtx.refreshClubContext().catch(() => {});
      }
      showToast('Loyalty settings saved', 'success');
    } catch (err: any) {
      showToast(err?.response?.data?.error || 'Failed to save settings', 'error');
    } finally {
      setSavingSettings(false);
    }
  };

  const toggleConditionArray = <K extends keyof LoyaltyRule['conditions']>(
    key: K,
    val: any
  ) => {
    setRuleForm((prev) => {
      const cur = (prev.conditions?.[key] as any[]) || [];
      const next = cur.includes(val) ? cur.filter((x) => x !== val) : [...cur, val];
      return { ...prev, conditions: { ...prev.conditions, [key]: next } };
    });
  };

  return (
    <div className={embedded ? 'space-y-6' : 'p-6 max-w-7xl mx-auto space-y-6'}>
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        {!embedded && (
          <div>
            <h1 className="text-2xl font-black text-gray-900 flex items-center gap-2.5">
              <Award className="text-maroon" size={26} />
              {settings?.programName || 'Loyalty Club'} — Loyalty Engine
            </h1>
            <p className="text-sm text-gray-500 mt-1">
              Monitor liability, configure dynamic earn rules, simulate bills, and manage rolling tiers.
            </p>
          </div>
        )}

        <div className="flex bg-gray-100 p-1 rounded-xl gap-1">
          {[
            { id: 'overview', label: 'Overview', icon: BarChart3 },
            { id: 'rules', label: 'Rules', icon: Sliders },
            { id: 'simulator', label: 'Simulator', icon: Play },
            { id: 'settings', label: 'Tiers & Settings', icon: SettingsIcon },
            ...(canViewReadiness ? [{ id: 'readiness', label: 'Readiness', icon: ShieldCheck }] : []),
          ].map((t) => {
            const Icon = t.icon;
            return (
              <button
                key={t.id}
                onClick={() => setActiveTab(t.id as TabId)}
                className={`px-3.5 py-2 rounded-lg text-sm font-semibold flex items-center gap-2 transition ${
                  activeTab === t.id
                    ? 'bg-white text-maroon shadow-sm'
                    : 'text-gray-600 hover:text-gray-900'
                }`}
              >
                <Icon size={16} />
                {t.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* OVERVIEW TAB */}
      {activeTab === 'overview' && (
        <div className="space-y-6">
          <div className="flex justify-end gap-2">
            {(['7d', '30d', '90d'] as const).map((r) => (
              <button
                key={r}
                onClick={() => setRange(r)}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold border ${
                  range === r
                    ? 'bg-maroon text-white border-maroon'
                    : 'bg-white text-gray-600 border-gray-200 hover:bg-gray-50'
                }`}
              >
                Last {r.replace('d', ' days')}
              </button>
            ))}
          </div>

          {loadingOverview && !overview ? (
            <div className="p-12 text-center text-gray-400">Loading loyalty overview...</div>
          ) : overview ? (
            <>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
                <div className="bg-white border border-gray-200 rounded-xl p-4">
                  <p className="text-xs font-semibold text-gray-500">Points Issued</p>
                  <p className="text-2xl font-black text-green-600 mt-1">
                    {overview.pointsIssued?.toLocaleString()}
                  </p>
                  <p className="text-xs text-gray-400 mt-1">Reversed: {overview.pointsReversed}</p>
                </div>
                <div className="bg-white border border-gray-200 rounded-xl p-4">
                  <p className="text-xs font-semibold text-gray-500">Points Redeemed</p>
                  <p className="text-2xl font-black text-maroon mt-1">
                    {overview.pointsRedeemed?.toLocaleString()}
                  </p>
                  <p className="text-xs text-gray-500 mt-1">
                    Redemption Rate: <b>{overview.redemptionRate}%</b>
                  </p>
                </div>
                <div className="bg-white border border-gray-200 rounded-xl p-4">
                  <p className="text-xs font-semibold text-gray-500">Outstanding Liability</p>
                  <p className="text-2xl font-black text-gray-900 mt-1">
                    {formatMoney(overview.outstandingLiabilityINR || 0)}
                  </p>
                  <p className="text-xs text-gray-400 mt-1">
                    {overview.outstandingPoints?.toLocaleString()} pts ({overview.totalMembers} members)
                  </p>
                </div>
                <div className="bg-white border border-gray-200 rounded-xl p-4">
                  <p className="text-xs font-semibold text-gray-500">Expiring (30d)</p>
                  <p className="text-2xl font-black text-amber-600 mt-1">
                    {overview.expiringSoon?.totalPoints?.toLocaleString() || 0}
                  </p>
                  <p className="text-xs text-gray-400 mt-1">
                    {overview.expiringSoon?.customerCount || 0} customers • Expired: {overview.pointsExpired}
                  </p>
                </div>
                <div
                  className={`border rounded-xl p-4 ${
                    overview.openIncidents > 0
                      ? 'bg-red-50 border-red-200'
                      : 'bg-white border-gray-200'
                  }`}
                >
                  <p className="text-xs font-semibold text-gray-500 flex items-center gap-1">
                    {overview.openIncidents > 0 ? (
                      <AlertTriangle size={14} className="text-red-600" />
                    ) : (
                      <CheckCircle2 size={14} className="text-green-600" />
                    )}
                    Open Incidents
                  </p>
                  <p
                    className={`text-2xl font-black mt-1 ${
                      overview.openIncidents > 0 ? 'text-red-600' : 'text-gray-900'
                    }`}
                  >
                    {overview.openIncidents || 0}
                  </p>
                  <p className="text-xs text-gray-500 mt-1">Late-webhook shortfalls</p>
                </div>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
                <div className="lg:col-span-2 bg-white border border-gray-200 rounded-xl p-5">
                  <h3 className="text-sm font-bold text-gray-900 mb-4">Daily Points Flow</h3>
                  <div className="h-64">
                    <ResponsiveContainer width="100%" height="100%">
                      <AreaChart data={overview.dailySeries || []}>
                        <CartesianGrid strokeDasharray="3 3" stroke="#f0f0f0" />
                        <XAxis dataKey="date" tick={{ fontSize: 11 }} />
                        <YAxis tick={{ fontSize: 11 }} />
                        <Tooltip />
                        <Area type="monotone" dataKey="issued" stroke="#16a34a" fill="#dcfce7" name="Issued" isAnimationActive={false} />
                        <Area type="monotone" dataKey="pointsDiscountRedeemed" stroke="#800000" fill="#fee2e2" name="Bill Redemption" isAnimationActive={false} />
                        <Area type="monotone" dataKey="rewardClaimed" stroke="#9333ea" fill="#f3e8ff" name="Reward Claims" isAnimationActive={false} />
                        <Area type="monotone" dataKey="expired" stroke="#d97706" fill="#fef3c7" name="Expired" isAnimationActive={false} />
                      </AreaChart>
                    </ResponsiveContainer>
                  </div>
                </div>

                <div className="bg-white border border-gray-200 rounded-xl p-5">
                  <h3 className="text-sm font-bold text-gray-900 mb-4">Members by Tier</h3>
                  <div className="h-64">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={overview.membersByTier || []}>
                        <CartesianGrid strokeDasharray="3 3" stroke="#f0f0f0" />
                        <XAxis dataKey="tier" tick={{ fontSize: 11 }} />
                        <YAxis tick={{ fontSize: 11 }} />
                        <Tooltip />
                        <Bar dataKey="count" fill="#800000" radius={[6, 6, 0, 0]} name="Members" isAnimationActive={false} />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                </div>
              </div>

              <div className="bg-white border border-gray-200 rounded-xl p-5">
                <h3 className="text-sm font-bold text-gray-900 mb-3">Top Rules by Points Granted</h3>
                {overview.topRules?.length === 0 ? (
                  <p className="text-sm text-gray-500">No rule-attributed points in this period.</p>
                ) : (
                  <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="text-left text-xs text-gray-500 border-b">
                        <th className="pb-2">Rule / Source</th>
                        <th className="pb-2">Times Applied</th>
                        <th className="pb-2 text-right">Points Granted</th>
                      </tr>
                    </thead>
                    <tbody>
                      {overview.topRules.map((r: any, i: number) => (
                        <tr key={i} className="border-b last:border-b-0">
                          <td className="py-2.5 font-semibold text-gray-900">{r.name}</td>
                          <td className="py-2.5 text-gray-600">{r.uses}</td>
                          <td className="py-2.5 text-right font-bold text-green-600">
                            {r.points?.toLocaleString()} pts
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  </div>
                )}
              </div>

              <div className="bg-white border border-gray-200 rounded-xl p-5">
                <h3 className="text-sm font-bold text-gray-900 mb-3 flex items-center gap-2">
                  <AlertTriangle size={16} className={incidents.length > 0 ? 'text-red-600' : 'text-gray-400'} />
                  Open Incidents ({incidents.length})
                </h3>
                {incidents.length === 0 ? (
                  <p className="text-sm text-gray-500">No open loyalty or coupon incidents.</p>
                ) : (
                  <div className="divide-y">
                    {incidents.map((inc: any) => (
                      <div key={inc._id} className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                        <div className="text-sm">
                          <div className="font-semibold text-gray-900">
                            {inc.kind === 'COUPON_OVERRUN'
                              ? 'Coupon Overrun'
                              : inc.kind?.startsWith('WALLET_')
                                ? inc.kind.replace('WALLET_', 'Wallet ').replace(/_/g, ' ')
                                : 'Points Shortfall'}{' '}
                            — {inc.customerId?.name || 'Customer'} ({inc.customerId?.phone || inc.orderId?.slice(-6) || 'Wallet'})
                          </div>
                          <div className="text-xs text-gray-500 mt-0.5">
                            {inc.shortfallPoints > 0 ? `${inc.shortfallPoints} pts · ` : ''}{formatMoney(inc.shortfallINR || 0)} •{' '}
                            {inc.notes || 'Recorded on late webhook capture'}
                          </div>
                        </div>
                        <button
                          onClick={() => {
                            setResolvingIncident(inc);
                            setResolveAction('WRITTEN_OFF');
                            setResolveNote('');
                          }}
                          className="px-3 py-1.5 bg-maroon text-white rounded-lg text-xs font-bold shrink-0 hover:bg-maroon/90"
                        >
                          Resolve
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </>
          ) : null}
        </div>
      )}

      {/* RULES TAB */}
      {activeTab === 'rules' && (
        <div className="space-y-4">
          <div className="flex justify-between items-center">
            <p className="text-sm text-gray-600">
              Lower priority numbers run first. Exclusive rules short-circuit lower-priority rules.
            </p>
            <button
              onClick={() => {
                setEditingRuleId(null);
                setRuleForm(emptyRuleForm());
                setRuleErrors({});
                setShowRuleModal(true);
              }}
              className="px-4 py-2 bg-maroon text-white rounded-xl text-sm font-bold flex items-center gap-2 hover:bg-maroon/90"
            >
              <Plus size={16} /> New Rule
            </button>
          </div>

          <div className="bg-white border border-gray-200 rounded-xl overflow-hidden">
            {loadingRules ? (
              <div className="p-8 text-center text-gray-400">Loading rules...</div>
            ) : rules.length === 0 ? (
              <div className="p-10 text-center text-gray-500">
                No custom rules yet. Built-in tier, birthday, and festival settings still apply.
              </div>
            ) : (
              <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-gray-50 text-xs text-gray-500 uppercase">
                  <tr>
                    <th className="px-4 py-3 text-left">Priority</th>
                    <th className="px-4 py-3 text-left">Name</th>
                    <th className="px-4 py-3 text-left">Effect</th>
                    <th className="px-4 py-3 text-left">Stacking</th>
                    <th className="px-4 py-3 text-left">Branches</th>
                    <th className="px-4 py-3 text-left">Active</th>
                    <th className="px-4 py-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {rules.map((rule) => (
                    <tr key={rule._id} className="hover:bg-gray-50">
                      <td className="px-4 py-3 font-mono font-bold text-gray-700">
                        <div className="flex items-center gap-1.5">
                          <span>{rule.priority}</span>
                          <button
                            onClick={() => handleShiftPriority(rule, -10)}
                            title="Higher priority (-10)"
                            className="p-0.5 text-gray-400 hover:text-gray-700"
                          >
                            <ArrowUp size={13} />
                          </button>
                          <button
                            onClick={() => handleShiftPriority(rule, 10)}
                            title="Lower priority (+10)"
                            className="p-0.5 text-gray-400 hover:text-gray-700"
                          >
                            <ArrowDown size={13} />
                          </button>
                        </div>
                      </td>
                      <td className="px-4 py-3 font-semibold text-gray-900">{rule.name}</td>
                      <td className="px-4 py-3">
                        <span className="px-2 py-0.5 rounded-full text-xs font-bold bg-amber-50 text-amber-800 border border-amber-200">
                          {rule.effect.type === 'MULTIPLIER'
                            ? `${rule.effect.value}x Multiplier`
                            : rule.effect.type === 'FLAT_BONUS'
                            ? `+${rule.effect.value} pts`
                            : `${rule.effect.value} pts/${getActiveCurrencySymbol()}`}
                        </span>
                      </td>
                      <td className="px-4 py-3">
                        <span
                          className={`px-2 py-0.5 rounded-full text-xs font-semibold ${
                            rule.stacking === 'EXCLUSIVE'
                              ? 'bg-purple-100 text-purple-800'
                              : 'bg-blue-50 text-blue-700'
                          }`}
                        >
                          {rule.stacking}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-xs text-gray-500">
                        {rule.branchIds?.length ? `${rule.branchIds.length} branch(es)` : 'All branches'}
                      </td>
                      <td className="px-4 py-3">
                        <button
                          onClick={() => handleToggleRule(rule)}
                          className={`w-10 h-5 rounded-full transition-colors p-0.5 ${
                            rule.isActive ? 'bg-green-500' : 'bg-gray-300'
                          }`}
                        >
                          <div
                            className={`w-4 h-4 bg-white rounded-full transition-transform ${
                              rule.isActive ? 'translate-x-5' : 'translate-x-0'
                            }`}
                          />
                        </button>
                      </td>
                      <td className="px-4 py-3 text-right space-x-2">
                        <button
                          onClick={() => {
                            setEditingRuleId(rule._id);
                            setRuleForm({
                              ...rule,
                              conditions: {
                                ...emptyRuleForm().conditions,
                                ...rule.conditions,
                                dateFrom: rule.conditions?.dateFrom
                                  ? String(rule.conditions.dateFrom).slice(0, 10)
                                  : '',
                                dateTo: rule.conditions?.dateTo
                                  ? String(rule.conditions.dateTo).slice(0, 10)
                                  : '',
                              },
                            });
                            setRuleErrors({});
                            setShowRuleModal(true);
                          }}
                          className="p-1.5 text-gray-500 hover:text-maroon"
                        >
                          <Edit3 size={15} />
                        </button>
                        <button
                          onClick={() => handleDeleteRule(rule)}
                          className="p-1.5 text-gray-500 hover:text-red-600"
                        >
                          <Trash2 size={15} />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* SIMULATOR TAB */}
      {activeTab === 'simulator' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <form onSubmit={handleSimulate} className="bg-white border border-gray-200 rounded-xl p-5 space-y-4">
            <h3 className="text-base font-bold text-gray-900">Sample Order Parameters</h3>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-gray-600 mb-1">Channel</label>
                <select
                  value={simChannel}
                  onChange={(e) => setSimChannel(e.target.value as any)}
                  className="w-full border rounded-lg px-3 py-2 text-sm"
                >
                  {CHANNELS.map((c) => (
                    <option key={c} value={c}>{c}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-gray-600 mb-1">Order Type</label>
                <select
                  value={simOrderType}
                  onChange={(e) => setSimOrderType(e.target.value as any)}
                  className="w-full border rounded-lg px-3 py-2 text-sm"
                >
                  {ORDER_TYPES.map((t) => (
                    <option key={t} value={t}>{t}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-gray-600 mb-1">Branch</label>
                <select
                  value={simBranchId}
                  disabled={Boolean(embedded && effectiveBranchId && effectiveBranchId !== 'ALL')}
                  onChange={(e) => setSimBranchId(e.target.value)}
                  className="w-full border rounded-lg px-3 py-2 text-sm disabled:bg-gray-100"
                >
                  {(!embedded || !effectiveBranchId || effectiveBranchId === 'ALL') && (
                    <option value="">Any / Default</option>
                  )}
                  {branches.map((b) => (
                    <option key={b._id} value={b._id}>{b.name}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-gray-600 mb-1">Date & Time (Local)</label>
                <input
                  type="datetime-local"
                  value={simDateTime}
                  onChange={(e) => setSimDateTime(e.target.value)}
                  className="w-full border rounded-lg px-3 py-2 text-sm"
                />
              </div>
            </div>

            <div className="grid grid-cols-3 gap-3">
              <div>
                <label className="block text-xs font-semibold text-gray-600 mb-1">Customer Phone (opt)</label>
                <input
                  type="text"
                  placeholder="9XXXXXXXXX"
                  value={simPhone}
                  onChange={(e) => setSimPhone(e.target.value)}
                  className="w-full border rounded-lg px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-gray-600 mb-1">Discounts ({getActiveCurrencySymbol()})</label>
                <input
                  type="number"
                  value={simDiscounts}
                  onChange={(e) => setSimDiscounts(e.target.value)}
                  className="w-full border rounded-lg px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-gray-600 mb-1">Redeem Pts</label>
                <input
                  type="number"
                  value={simRedeemPts}
                  onChange={(e) => setSimRedeemPts(e.target.value)}
                  className="w-full border rounded-lg px-3 py-2 text-sm"
                />
              </div>
            </div>

            <div className="flex gap-6 text-sm">
              <label className="flex items-center gap-2">
                <input type="checkbox" checked={simFirstVisit} onChange={(e) => setSimFirstVisit(e.target.checked)} />
                First Visit
              </label>
              <label className="flex items-center gap-2">
                <input type="checkbox" checked={simBirthdayMonth} onChange={(e) => setSimBirthdayMonth(e.target.checked)} />
                Birthday Month
              </label>
            </div>

            <div className="space-y-2">
              <div className="flex justify-between items-center">
                <label className="text-xs font-bold text-gray-700">Order Lines (Subtotal: {formatMoney(simSubtotal)})</label>
                <button
                  type="button"
                  onClick={() => setSimLines((p) => [...p, { categoryId: '', quantity: 1, lineTotalINR: 250 }])}
                  className="text-xs font-bold text-maroon"
                >
                  + Add Line
                </button>
              </div>
              {simLines.map((line, idx) => (
                <div key={idx} className="grid grid-cols-12 gap-2 items-center">
                  <select
                    value={line.categoryId}
                    onChange={(e) =>
                      setSimLines((p) => p.map((l, i) => (i === idx ? { ...l, categoryId: e.target.value } : l)))
                    }
                    className="col-span-6 border rounded-lg px-2 py-1.5 text-sm"
                  >
                    <option value="">Any Category</option>
                    {categories.map((c) => (
                      <option key={c._id} value={c._id}>{c.name}</option>
                    ))}
                  </select>
                  <input
                    type="number"
                    min={1}
                    value={line.quantity}
                    onChange={(e) =>
                      setSimLines((p) => p.map((l, i) => (i === idx ? { ...l, quantity: Number(e.target.value) } : l)))
                    }
                    className="col-span-2 border rounded-lg px-2 py-1.5 text-sm"
                    placeholder="Qty"
                  />
                  <input
                    type="number"
                    min={0}
                    value={line.lineTotalINR}
                    onChange={(e) =>
                      setSimLines((p) =>
                        p.map((l, i) => (i === idx ? { ...l, lineTotalINR: Number(e.target.value) } : l))
                      )
                    }
                    className="col-span-3 border rounded-lg px-2 py-1.5 text-sm"
                    placeholder="INR"
                  />
                  {simLines.length > 1 && (
                    <button
                      type="button"
                      onClick={() => setSimLines((p) => p.filter((_, i) => i !== idx))}
                      className="col-span-1 text-red-500 flex justify-center"
                    >
                      <X size={15} />
                    </button>
                  )}
                </div>
              ))}
            </div>

            <button
              type="submit"
              disabled={simLoading}
              className="w-full py-2.5 bg-maroon text-white rounded-xl font-bold text-sm hover:bg-maroon/90 disabled:opacity-50"
            >
              {simLoading ? 'Simulating...' : 'Run Simulation'}
            </button>
          </form>

          <div className="bg-white border border-gray-200 rounded-xl p-5 space-y-4">
            <h3 className="text-base font-bold text-gray-900">Evaluation Breakdown</h3>
            {!simResult ? (
              <p className="text-sm text-gray-500">Run a simulation to inspect rule matching and point breakdown.</p>
            ) : (
              <div className="space-y-4">
                <div className="grid grid-cols-3 gap-3">
                  <div className="bg-green-50 border border-green-200 rounded-xl p-3">
                    <p className="text-xs text-green-700 font-semibold">Total Earn</p>
                    <p className="text-2xl font-black text-green-700">{simResult.earnPreview?.totalPoints || 0} pts</p>
                  </div>
                  <div className="bg-gray-50 border border-gray-200 rounded-xl p-3">
                    <p className="text-xs text-gray-600 font-semibold">Earn Base</p>
                    <p className="text-2xl font-black text-gray-900">{formatMoney(simResult.earnBaseINR || 0)}</p>
                  </div>
                  <div className="bg-amber-50 border border-amber-200 rounded-xl p-3">
                    <p className="text-xs text-amber-800 font-semibold">Max Redeem</p>
                    <p className="text-2xl font-black text-amber-800">{simResult.maxRedeemablePoints || 0} pts</p>
                  </div>
                </div>

                {simResult.redemption?.error && (
                  <div className="p-3 rounded-lg bg-red-50 text-red-700 text-xs font-semibold">
                    Redemption Error: {simResult.redemption.error}
                  </div>
                )}

                <div>
                  <h4 className="text-xs font-bold uppercase text-gray-500 mb-2">Rules Applied</h4>
                  {simResult.earnPreview?.breakdown?.length === 0 ? (
                    <p className="text-sm text-gray-500">No rules matched.</p>
                  ) : (
                    <div className="space-y-2">
                      {simResult.earnPreview.breakdown.map((b: any, i: number) => (
                        <div key={i} className="flex justify-between items-center bg-gray-50 px-3 py-2 rounded-lg text-sm">
                          <div>
                            <span className="font-semibold text-gray-900">{b.name}</span>
                            <span className="ml-2 text-xs text-gray-500">({b.source} • {b.effect})</span>
                          </div>
                          <span className="font-bold text-green-600">+{b.points} pts</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* TIERS & SETTINGS TAB */}
      {activeTab === 'settings' && settings && (
        <form onSubmit={handleSaveSettings} className="bg-white border border-gray-200 rounded-xl p-6 space-y-6">
          <div className="flex items-center justify-between border-b pb-4">
            <div>
              <h3 className="text-base font-bold text-gray-900">Program & Rolling Tier Configuration</h3>
              <p className="text-xs text-gray-500">
                Changes here sync immediately with POS, Online Orders, and Customer Portal.
              </p>
            </div>
            <label className="flex items-center gap-2 text-sm font-bold">
              <input
                type="checkbox"
                checked={Boolean(settings.isEnabled)}
                onChange={(e) => setSettings({ ...settings, isEnabled: e.target.checked })}
              />
              Loyalty Program Enabled
            </label>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div>
              <label className="block text-xs font-semibold text-gray-600 mb-1">Program Name</label>
              <input
                type="text"
                maxLength={40}
                placeholder="Loyalty Club"
                value={settings.programName ?? 'Loyalty Club'}
                onChange={(e) => setSettings({ ...settings, programName: e.target.value })}
                className="w-full border rounded-lg px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-gray-600 mb-1">Tier Mode</label>
              <select
                value={settings.tierMode || 'LIFETIME'}
                onChange={(e) => setSettings({ ...settings, tierMode: e.target.value })}
                className="w-full border rounded-lg px-3 py-2 text-sm"
              >
                <option value="LIFETIME">LIFETIME (Never downgrades)</option>
                <option value="ROLLING">ROLLING (Window + Grace)</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-gray-600 mb-1">Rolling Window (Months)</label>
              <input
                type="number"
                min={1}
                max={60}
                value={settings.tierWindowMonths ?? 12}
                onChange={(e) => setSettings({ ...settings, tierWindowMonths: e.target.value })}
                className="w-full border rounded-lg px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-gray-600 mb-1">Grace Period (Days)</label>
              <input
                type="number"
                min={0}
                max={180}
                value={settings.tierGraceDays ?? 30}
                onChange={(e) => setSettings({ ...settings, tierGraceDays: e.target.value })}
                className="w-full border rounded-lg px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-gray-600 mb-1">Tier Qualifies On</label>
              <select
                value={settings.tierQualifiesOn || 'GRAND_TOTAL'}
                onChange={(e) => setSettings({ ...settings, tierQualifiesOn: e.target.value })}
                className="w-full border rounded-lg px-3 py-2 text-sm"
              >
                <option value="GRAND_TOTAL">Grand Total</option>
                <option value="EARN_BASE">Earn Base</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div>
              <label className="block text-xs font-semibold text-gray-600 mb-1">Earn Base</label>
              <select
                value={settings.earnOn || 'GRAND_TOTAL'}
                onChange={(e) => setSettings({ ...settings, earnOn: e.target.value })}
                className="w-full border rounded-lg px-3 py-2 text-sm"
              >
                <option value="GRAND_TOTAL">Grand Total</option>
                <option value="SUBTOTAL_AFTER_DISCOUNT">Subtotal After Discount</option>
                <option value="SUBTOTAL_BEFORE_DISCOUNT">Subtotal Before Discount</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-gray-600 mb-1">Points per {getActiveCurrencySymbol()}100 / {getActiveCurrencySymbol()}1 (pointsPerRupee)</label>
              <input
                type="number"
                step="0.01"
                min={0.01}
                value={settings.pointsPerRupee ?? 1}
                onChange={(e) => setSettings({ ...settings, pointsPerRupee: e.target.value })}
                className="w-full border rounded-lg px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-gray-600 mb-1">Points per {getActiveCurrencySymbol()}1 Redemption</label>
              <input
                type="number"
                step="0.1"
                min={0.1}
                value={settings.pointsPerRupeeRedemption ?? 10}
                onChange={(e) => setSettings({ ...settings, pointsPerRupeeRedemption: e.target.value })}
                className="w-full border rounded-lg px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-gray-600 mb-1">Max Redemption %</label>
              <input
                type="number"
                min={0}
                max={100}
                value={settings.maxRedemptionPercent ?? 100}
                onChange={(e) => setSettings({ ...settings, maxRedemptionPercent: e.target.value })}
                className="w-full border rounded-lg px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-gray-600 mb-1">Min Redemption Points</label>
              <input
                type="number"
                min={0}
                value={settings.minimumRedemptionPoints ?? 100}
                onChange={(e) => setSettings({ ...settings, minimumRedemptionPoints: e.target.value })}
                className="w-full border rounded-lg px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-gray-600 mb-1">Expiry (Months, 0=never)</label>
              <input
                type="number"
                min={0}
                value={settings.expiryMonths ?? 12}
                onChange={(e) => setSettings({ ...settings, expiryMonths: e.target.value })}
                className="w-full border rounded-lg px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-gray-600 mb-1">Max Multiplier Cap</label>
              <input
                type="number"
                step="0.1"
                min={1}
                value={settings.maxMultiplier ?? 5}
                onChange={(e) => setSettings({ ...settings, maxMultiplier: e.target.value })}
                className="w-full border rounded-lg px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-gray-600 mb-1">Max Manual Adjust Cap</label>
              <input
                type="number"
                min={1}
                value={settings.maxManualAdjustmentPoints ?? 5000}
                onChange={(e) => setSettings({ ...settings, maxManualAdjustmentPoints: e.target.value })}
                className="w-full border rounded-lg px-3 py-2 text-sm"
              />
            </div>
          </div>

          <div className="flex flex-wrap gap-6 text-sm">
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={Boolean(settings.earnExcludesTax)}
                onChange={(e) => setSettings({ ...settings, earnExcludesTax: e.target.checked })}
              />
              Exclude Tax from Earn Base
            </label>
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={Boolean(settings.earnExcludesRedeemedAmount)}
                onChange={(e) => setSettings({ ...settings, earnExcludesRedeemedAmount: e.target.checked })}
              />
              Exclude Redeemed Amount from Earn Base
            </label>
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={settings.tierDiscountStacksWithPoints !== false}
                onChange={(e) => setSettings({ ...settings, tierDiscountStacksWithPoints: e.target.checked })}
              />
              Tier Discount Stacks with Points
            </label>
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={Boolean(settings.rewardsEnabled)}
                onChange={(e) => setSettings({ ...settings, rewardsEnabled: e.target.checked })}
              />
              Rewards Catalogue Enabled
            </label>
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={Boolean(settings.stampsEnabled)}
                onChange={(e) => setSettings({ ...settings, stampsEnabled: e.target.checked })}
              />
              Stamp Cards Enabled
            </label>
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={Boolean(settings.refundPointsOnVoucherExpiry)}
                onChange={(e) => setSettings({ ...settings, refundPointsOnVoucherExpiry: e.target.checked })}
              />
              Refund Points When Claimed Voucher Expires
            </label>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-4 gap-4 pt-2 border-t">
            <div>
              <label className="block text-xs font-semibold text-gray-600 mb-1">Voucher Cancel Extend (Days, 0-30)</label>
              <input
                type="number"
                min={0}
                max={30}
                value={settings.voucherExtensionDaysOnOrderCancel ?? 7}
                onChange={(e) => setSettings({ ...settings, voucherExtensionDaysOnOrderCancel: e.target.value })}
                className="w-full border rounded-lg px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-gray-600 mb-1">Max Active Vouchers / Customer (1-50)</label>
              <input
                type="number"
                min={1}
                max={50}
                value={settings.maxActiveVouchersPerCustomer ?? 10}
                onChange={(e) => setSettings({ ...settings, maxActiveVouchersPerCustomer: e.target.value })}
                className="w-full border rounded-lg px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-gray-600 mb-1">Max Manual Vouchers / Staff / Day</label>
              <input
                type="number"
                min={1}
                max={500}
                value={settings.maxManualVouchersPerDay ?? 20}
                onChange={(e) => setSettings({ ...settings, maxManualVouchersPerDay: e.target.value })}
                className="w-full border rounded-lg px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-gray-600 mb-1">Max Vouchers / Order</label>
              <input
                type="text"
                readOnly
                value="1 (fixed)"
                className="w-full border rounded-lg px-3 py-2 text-sm bg-gray-100 text-gray-500"
              />
            </div>
          </div>

          {/* Insights, NBO, Preventive Controls & Optional AI */}
          <div className="pt-4 border-t space-y-4">
            <h4 className="text-sm font-bold text-gray-900">Insights, Preventive Controls &amp; Optional AI</h4>
            <div className="grid grid-cols-1 sm:grid-cols-4 gap-4">
              <div>
                <label className="block text-xs font-semibold text-gray-600 mb-1">Offer Budget / Customer / Qtr ({getActiveCurrencySymbol()})</label>
                <input
                  type="number"
                  min={0}
                  max={100000}
                  value={settings.offerBudgetPerCustomerQuarterINR ?? 500}
                  onChange={(e) => setSettings({ ...settings, offerBudgetPerCustomerQuarterINR: e.target.value })}
                  className="w-full border rounded-lg px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-gray-600 mb-1">Max Offers / Customer / Month</label>
                <input
                  type="number"
                  min={0}
                  max={50}
                  value={settings.maxOffersPerCustomerPerMonth ?? 2}
                  onChange={(e) => setSettings({ ...settings, maxOffersPerCustomerPerMonth: e.target.value })}
                  className="w-full border rounded-lg px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-gray-600 mb-1">Max Pts Redeemed / Cust / Day (blank = off)</label>
                <input
                  type="number"
                  min={1}
                  placeholder="Unlimited"
                  value={settings.maxPointsRedeemedPerCustomerPerDay ?? ''}
                  onChange={(e) => setSettings({ ...settings, maxPointsRedeemedPerCustomerPerDay: e.target.value || null })}
                  className="w-full border rounded-lg px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-gray-600 mb-1">Redemption OTP Threshold (pts, blank = off)</label>
                <input
                  type="number"
                  min={1}
                  placeholder="No OTP"
                  value={settings.redemptionOtpThresholdPoints ?? ''}
                  onChange={(e) => setSettings({ ...settings, redemptionOtpThresholdPoints: e.target.value || null })}
                  className="w-full border rounded-lg px-3 py-2 text-sm"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-4 gap-4 items-end">
              <div>
                <label className="block text-xs font-semibold text-gray-600 mb-1">Anomaly Min Sample (3-100)</label>
                <input
                  type="number"
                  min={3}
                  max={100}
                  value={settings.anomalySettings?.minSampleSize ?? 5}
                  onChange={(e) =>
                    setSettings({
                      ...settings,
                      anomalySettings: { ...(settings.anomalySettings || {}), minSampleSize: e.target.value },
                    })
                  }
                  className="w-full border rounded-lg px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-gray-600 mb-1">Anomaly Z-Score Threshold</label>
                <input
                  type="number"
                  step="0.5"
                  min={1.5}
                  max={10}
                  value={settings.anomalySettings?.zScoreThreshold ?? 3.5}
                  onChange={(e) =>
                    setSettings({
                      ...settings,
                      anomalySettings: { ...(settings.anomalySettings || {}), zScoreThreshold: e.target.value },
                    })
                  }
                  className="w-full border rounded-lg px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-gray-600 mb-1">AI Daily Limit (1-50)</label>
                <input
                  type="number"
                  min={1}
                  max={50}
                  value={settings.aiDailyLimit ?? 5}
                  onChange={(e) => setSettings({ ...settings, aiDailyLimit: e.target.value })}
                  className="w-full border rounded-lg px-3 py-2 text-sm"
                />
              </div>
              <label className="flex items-center gap-2 text-sm pb-2">
                <input
                  type="checkbox"
                  checked={Boolean(settings.anomalySettings?.ownerWhatsAppAlerts)}
                  onChange={(e) =>
                    setSettings({
                      ...settings,
                      anomalySettings: { ...(settings.anomalySettings || {}), ownerWhatsAppAlerts: e.target.checked },
                    })
                  }
                />
                WhatsApp Owner on Alerts
              </label>
            </div>

            <div className="bg-gray-50 rounded-xl p-3 space-y-2 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="flex items-center gap-2 font-bold text-gray-800">
                  <input
                    type="checkbox"
                    checked={Boolean(settings.aiInsightsEnabled)}
                    onChange={async (e) => {
                      const nextVal = e.target.checked;
                      if (nextVal && !settings.aiConsentAcknowledged?.acknowledged) {
                        try {
                          const ackRes = await api.post('/insights/ai/acknowledge', { enable: true });
                          setSettings(ackRes.data.settings);
                          showToast('AI disclosure acknowledged & enabled', 'success');
                        } catch {
                          showToast('Could not acknowledge AI disclosure', 'error');
                        }
                      } else {
                        setSettings({ ...settings, aiInsightsEnabled: nextVal });
                      }
                    }}
                  />
                  Enable Optional AI Insights &amp; Template Copy Assistant (aggregates only, never PII)
                </label>
                {settings.aiConsentAcknowledged?.acknowledged && (
                  <span className="text-emerald-700 font-semibold">
                    Disclosure acknowledged {settings.aiConsentAcknowledged.acknowledgedAt ? new Date(settings.aiConsentAcknowledged.acknowledgedAt).toLocaleDateString() : ''}
                  </span>
                )}
              </div>
              <p className="text-gray-500">
                Disclosure: aggregated business metrics, never customer personal data, are sent to the configured AI provider.
              </p>
            </div>
          </div>

          <div>
            <h4 className="text-sm font-bold text-gray-900 mb-3">Tiers</h4>
            <div className="overflow-x-auto">
              <table className="w-full text-sm border rounded-xl overflow-hidden">
                <thead className="bg-gray-50 text-xs text-gray-500">
                  <tr>
                    <th className="px-3 py-2 text-left">Tier</th>
                    <th className="px-3 py-2 text-left">Min Spend ({getActiveCurrencySymbol()})</th>
                    <th className="px-3 py-2 text-left">Discount %</th>
                    <th className="px-3 py-2 text-left">Earn Multiplier</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {(settings.tiers || []).map((t: TierConfig, idx: number) => (
                    <tr key={t.name}>
                      <td className="px-3 py-2 font-bold">{t.name}</td>
                      <td className="px-3 py-2">
                        <input
                          type="number"
                          min={0}
                          value={t.minSpend}
                          onChange={(e) => {
                            const next = [...settings.tiers];
                            next[idx] = { ...next[idx], minSpend: Number(e.target.value) };
                            setSettings({ ...settings, tiers: next });
                          }}
                          className="border rounded-lg px-2 py-1 w-28"
                        />
                      </td>
                      <td className="px-3 py-2">
                        <input
                          type="number"
                          min={0}
                          max={100}
                          value={t.discountPercent}
                          onChange={(e) => {
                            const next = [...settings.tiers];
                            next[idx] = { ...next[idx], discountPercent: Number(e.target.value) };
                            setSettings({ ...settings, tiers: next });
                          }}
                          className="border rounded-lg px-2 py-1 w-24"
                        />
                      </td>
                      <td className="px-3 py-2">
                        <input
                          type="number"
                          step="0.1"
                          min={0.1}
                          value={t.earnMultiplier ?? 1}
                          onChange={(e) => {
                            const next = [...settings.tiers];
                            next[idx] = { ...next[idx], earnMultiplier: Number(e.target.value) };
                            setSettings({ ...settings, tiers: next });
                          }}
                          className="border rounded-lg px-2 py-1 w-24"
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={savingSettings}
              className="px-6 py-2.5 bg-maroon text-white rounded-xl font-bold text-sm hover:bg-maroon/90 disabled:opacity-50"
            >
              {savingSettings ? 'Saving...' : 'Save Settings'}
            </button>
          </div>
        </form>
      )}

      {/* READINESS TAB */}
      {activeTab === 'readiness' && canViewReadiness && (
        <div className="space-y-4">
          <div className="bg-white border border-gray-200 rounded-2xl p-5 flex flex-wrap items-center justify-between gap-4">
            <div>
              <h2 className="text-lg font-black text-gray-900">Production Readiness Checklist</h2>
              <p className="text-xs text-gray-500 mt-0.5">
                Live health, index safety, cron freshness, webhook secrets, and DPDP consent posture for this restaurant.
              </p>
            </div>
            <div className="flex items-center gap-3">
              {readiness && (
                <div className="flex items-center gap-2 text-xs font-bold">
                  <span className="px-2.5 py-1 rounded-full bg-green-100 text-green-800">
                    Pass: {readiness.summary?.pass ?? 0}
                  </span>
                  <span className="px-2.5 py-1 rounded-full bg-amber-100 text-amber-800">
                    Warn: {readiness.summary?.warn ?? 0}
                  </span>
                  <span className="px-2.5 py-1 rounded-full bg-red-100 text-red-800">
                    Fail: {readiness.summary?.fail ?? 0}
                  </span>
                </div>
              )}
              <button
                type="button"
                onClick={fetchReadiness}
                disabled={loadingReadiness}
                className="px-3.5 py-2 rounded-xl border border-gray-300 text-xs font-bold text-gray-700 hover:bg-gray-50 flex items-center gap-1.5 disabled:opacity-50"
              >
                <RefreshCw size={14} className={loadingReadiness ? 'animate-spin' : ''} />
                {loadingReadiness ? 'Checking...' : 'Re-run Checks'}
              </button>
            </div>
          </div>

          {loadingReadiness && !readiness ? (
            <div className="p-10 text-center text-gray-400 text-sm">Running readiness checks...</div>
          ) : readiness?.checks ? (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {readiness.checks.map((chk: any) => {
                const badgeCls =
                  chk.status === 'pass'
                    ? 'bg-green-100 text-green-800 border-green-200'
                    : chk.status === 'warn'
                      ? 'bg-amber-100 text-amber-800 border-amber-200'
                      : 'bg-red-100 text-red-800 border-red-200';
                const borderCls =
                  chk.status === 'pass'
                    ? 'border-green-200'
                    : chk.status === 'warn'
                      ? 'border-amber-200'
                      : 'border-red-300';
                return (
                  <div key={chk.key} className={`bg-white border ${borderCls} rounded-xl p-4 space-y-1.5`}>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-bold text-gray-900">{chk.label}</span>
                      <span className={`px-2 py-0.5 rounded-full text-[11px] font-black uppercase border ${badgeCls}`}>
                        {chk.status}
                      </span>
                    </div>
                    <p className="text-xs text-gray-600">{chk.detail}</p>
                    {chk.fixHint && (
                      <p className="text-xs font-medium text-amber-900 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-1.5">
                        Fix: {chk.fixHint}
                      </p>
                    )}
                  </div>
                );
              })}
            </div>
          ) : null}
        </div>
      )}

      {/* RULE CREATE/EDIT MODAL */}
      {showRuleModal && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-2xl w-full max-h-[90vh] overflow-y-auto p-6 space-y-4">
            <div className="flex justify-between items-center border-b pb-3">
              <h3 className="text-lg font-black text-gray-900">
                {editingRuleId ? 'Edit Loyalty Rule' : 'Create Loyalty Rule'}
              </h3>
              <button onClick={() => setShowRuleModal(false)} className="text-gray-400 hover:text-gray-700">
                <X size={20} />
              </button>
            </div>

            <form onSubmit={handleSaveRule} className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-gray-600 mb-1">Rule Name *</label>
                  <input
                    type="text"
                    value={ruleForm.name || ''}
                    onChange={(e) => setRuleForm({ ...ruleForm, name: e.target.value })}
                    className="w-full border rounded-lg px-3 py-2 text-sm"
                  />
                  {ruleErrors.name && <p className="text-xs text-red-600 mt-0.5">{ruleErrors.name}</p>}
                </div>
                <div>
                  <label className="block text-xs font-semibold text-gray-600 mb-1">Priority (0-10000)</label>
                  <input
                    type="number"
                    value={ruleForm.priority ?? 100}
                    onChange={(e) => setRuleForm({ ...ruleForm, priority: Number(e.target.value) })}
                    className="w-full border rounded-lg px-3 py-2 text-sm"
                  />
                  {ruleErrors.priority && <p className="text-xs text-red-600 mt-0.5">{ruleErrors.priority}</p>}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-gray-600 mb-1">Effect Type</label>
                  <select
                    value={ruleForm.effect?.type || 'MULTIPLIER'}
                    onChange={(e) =>
                      setRuleForm({
                        ...ruleForm,
                        effect: { type: e.target.value as any, value: ruleForm.effect?.value || 2 },
                      })
                    }
                    className="w-full border rounded-lg px-3 py-2 text-sm"
                  >
                    <option value="MULTIPLIER">Multiplier (e.g. 2x)</option>
                    <option value="FLAT_BONUS">Flat Bonus (pts)</option>
                    <option value="RATE_OVERRIDE">Rate Override (pts/{getActiveCurrencySymbol()})</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-gray-600 mb-1">Effect Value *</label>
                  <input
                    type="number"
                    step="0.01"
                    value={ruleForm.effect?.value ?? 2}
                    onChange={(e) =>
                      setRuleForm({
                        ...ruleForm,
                        effect: { type: ruleForm.effect?.type || 'MULTIPLIER', value: Number(e.target.value) },
                      })
                    }
                    className="w-full border rounded-lg px-3 py-2 text-sm"
                  />
                  {ruleErrors.effectValue && <p className="text-xs text-red-600 mt-0.5">{ruleErrors.effectValue}</p>}
                </div>
                <div>
                  <label className="block text-xs font-semibold text-gray-600 mb-1">Stacking</label>
                  <select
                    value={ruleForm.stacking || 'STACKABLE'}
                    onChange={(e) => setRuleForm({ ...ruleForm, stacking: e.target.value as any })}
                    className="w-full border rounded-lg px-3 py-2 text-sm"
                  >
                    <option value="STACKABLE">STACKABLE</option>
                    <option value="EXCLUSIVE">EXCLUSIVE</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-gray-600 mb-1">Max Points / Order (opt)</label>
                  <input
                    type="number"
                    min={1}
                    value={ruleForm.maxPointsPerOrder ?? ''}
                    onChange={(e) =>
                      setRuleForm({
                        ...ruleForm,
                        maxPointsPerOrder: e.target.value ? Number(e.target.value) : undefined,
                      })
                    }
                    className="w-full border rounded-lg px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-gray-600 mb-1">Min Bill INR (opt)</label>
                  <input
                    type="number"
                    min={0}
                    value={ruleForm.conditions?.minBillINR ?? ''}
                    onChange={(e) =>
                      setRuleForm({
                        ...ruleForm,
                        conditions: {
                          ...ruleForm.conditions,
                          minBillINR: e.target.value ? Number(e.target.value) : undefined,
                        },
                      })
                    }
                    className="w-full border rounded-lg px-3 py-2 text-sm"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-gray-600 mb-1">Time From (HH:mm)</label>
                  <input
                    type="text"
                    placeholder="18:00"
                    value={ruleForm.conditions?.timeFrom || ''}
                    onChange={(e) =>
                      setRuleForm({
                        ...ruleForm,
                        conditions: { ...ruleForm.conditions, timeFrom: e.target.value },
                      })
                    }
                    className="w-full border rounded-lg px-2 py-1.5 text-sm"
                  />
                  {ruleErrors.timeFrom && <p className="text-xs text-red-600 mt-0.5">{ruleErrors.timeFrom}</p>}
                </div>
                <div>
                  <label className="block text-xs font-semibold text-gray-600 mb-1">Time To (HH:mm)</label>
                  <input
                    type="text"
                    placeholder="22:00"
                    value={ruleForm.conditions?.timeTo || ''}
                    onChange={(e) =>
                      setRuleForm({
                        ...ruleForm,
                        conditions: { ...ruleForm.conditions, timeTo: e.target.value },
                      })
                    }
                    className="w-full border rounded-lg px-2 py-1.5 text-sm"
                  />
                  {ruleErrors.timeTo && <p className="text-xs text-red-600 mt-0.5">{ruleErrors.timeTo}</p>}
                </div>
                <div>
                  <label className="block text-xs font-semibold text-gray-600 mb-1">Date From</label>
                  <input
                    type="date"
                    value={ruleForm.conditions?.dateFrom || ''}
                    onChange={(e) =>
                      setRuleForm({
                        ...ruleForm,
                        conditions: { ...ruleForm.conditions, dateFrom: e.target.value },
                      })
                    }
                    className="w-full border rounded-lg px-2 py-1.5 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-gray-600 mb-1">Date To</label>
                  <input
                    type="date"
                    value={ruleForm.conditions?.dateTo || ''}
                    onChange={(e) =>
                      setRuleForm({
                        ...ruleForm,
                        conditions: { ...ruleForm.conditions, dateTo: e.target.value },
                      })
                    }
                    className="w-full border rounded-lg px-2 py-1.5 text-sm"
                  />
                  {ruleErrors.dateTo && <p className="text-xs text-red-600 mt-0.5">{ruleErrors.dateTo}</p>}
                </div>
              </div>

              <div className="space-y-2 text-xs">
                <div>
                  <span className="font-bold text-gray-700 block mb-1">Channels (empty = all)</span>
                  <div className="flex flex-wrap gap-2">
                    {CHANNELS.map((c) => (
                      <button
                        type="button"
                        key={c}
                        onClick={() => toggleConditionArray('channels', c)}
                        className={`px-2.5 py-1 rounded-lg border font-semibold ${
                          ruleForm.conditions?.channels?.includes(c)
                            ? 'bg-maroon text-white border-maroon'
                            : 'bg-gray-50 text-gray-700'
                        }`}
                      >
                        {c}
                      </button>
                    ))}
                  </div>
                </div>
                <div>
                  <span className="font-bold text-gray-700 block mb-1">Order Types (empty = all)</span>
                  <div className="flex flex-wrap gap-2">
                    {ORDER_TYPES.map((t) => (
                      <button
                        type="button"
                        key={t}
                        onClick={() => toggleConditionArray('orderTypes', t)}
                        className={`px-2.5 py-1 rounded-lg border font-semibold ${
                          ruleForm.conditions?.orderTypes?.includes(t)
                            ? 'bg-maroon text-white border-maroon'
                            : 'bg-gray-50 text-gray-700'
                        }`}
                      >
                        {t}
                      </button>
                    ))}
                  </div>
                </div>
                <div>
                  <span className="font-bold text-gray-700 block mb-1">Days of Week (IST)</span>
                  <div className="flex flex-wrap gap-1.5">
                    {DAYS_LABELS.map((lbl, idx) => (
                      <button
                        type="button"
                        key={lbl}
                        onClick={() => toggleConditionArray('daysOfWeek', idx)}
                        className={`px-2 py-1 rounded-lg border font-semibold ${
                          ruleForm.conditions?.daysOfWeek?.includes(idx)
                            ? 'bg-maroon text-white border-maroon'
                            : 'bg-gray-50 text-gray-700'
                        }`}
                      >
                        {lbl}
                      </button>
                    ))}
                  </div>
                </div>
                <div>
                  <span className="font-bold text-gray-700 block mb-1">Tiers</span>
                  <div className="flex flex-wrap gap-2">
                    {TIERS.map((t) => (
                      <button
                        type="button"
                        key={t}
                        onClick={() => toggleConditionArray('tiers', t)}
                        className={`px-2.5 py-1 rounded-lg border font-semibold ${
                          ruleForm.conditions?.tiers?.includes(t)
                            ? 'bg-maroon text-white border-maroon'
                            : 'bg-gray-50 text-gray-700'
                        }`}
                      >
                        {t}
                      </button>
                    ))}
                  </div>
                </div>
                <div>
                  <span className="font-bold text-gray-700 block mb-1">Segments</span>
                  <div className="flex flex-wrap gap-2">
                    {SEGMENTS.map((s) => (
                      <button
                        type="button"
                        key={s}
                        onClick={() => toggleConditionArray('segments', s)}
                        className={`px-2.5 py-1 rounded-lg border font-semibold ${
                          ruleForm.conditions?.segments?.includes(s)
                            ? 'bg-maroon text-white border-maroon'
                            : 'bg-gray-50 text-gray-700'
                        }`}
                      >
                        {s}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              <div className="flex gap-6 text-sm">
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={Boolean(ruleForm.conditions?.firstVisitOnly)}
                    onChange={(e) =>
                      setRuleForm({
                        ...ruleForm,
                        conditions: { ...ruleForm.conditions, firstVisitOnly: e.target.checked },
                      })
                    }
                  />
                  First Visit Only
                </label>
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={Boolean(ruleForm.conditions?.birthdayMonthOnly)}
                    onChange={(e) =>
                      setRuleForm({
                        ...ruleForm,
                        conditions: { ...ruleForm.conditions, birthdayMonthOnly: e.target.checked },
                      })
                    }
                  />
                  Birthday Month Only
                </label>
              </div>

              <div className="flex justify-end gap-3 pt-2 border-t">
                <button
                  type="button"
                  onClick={() => setShowRuleModal(false)}
                  className="px-4 py-2 border rounded-xl text-sm font-semibold"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingRule}
                  className="px-5 py-2 bg-maroon text-white rounded-xl text-sm font-bold disabled:opacity-50"
                >
                  {savingRule ? 'Saving...' : 'Save Rule'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {resolvingIncident && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <form onSubmit={handleResolveIncident} className="bg-white rounded-2xl max-w-md w-full p-5 space-y-4">
            <div className="flex justify-between items-center border-b pb-3">
              <h3 className="text-base font-black text-gray-900">Resolve Incident</h3>
              <button type="button" onClick={() => setResolvingIncident(null)} className="text-gray-400 hover:text-gray-700">
                <X size={18} />
              </button>
            </div>
            <div>
              <label className="block text-xs font-semibold text-gray-600 mb-1">Action</label>
              <select
                value={resolveAction}
                onChange={(e) => setResolveAction(e.target.value as 'WRITTEN_OFF' | 'RECOVERED')}
                className="w-full border rounded-lg px-3 py-2 text-sm"
              >
                <option value="WRITTEN_OFF">WRITTEN_OFF (Accept Cost)</option>
                <option value="RECOVERED">RECOVERED (Manually Recovered)</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-gray-600 mb-1">Resolution Note (min 5 chars) *</label>
              <textarea
                rows={3}
                value={resolveNote}
                onChange={(e) => setResolveNote(e.target.value)}
                placeholder="Explain how this incident was resolved..."
                className="w-full border rounded-lg px-3 py-2 text-sm"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setResolvingIncident(null)}
                className="px-4 py-2 border rounded-xl text-sm font-semibold"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={resolvingSubmitting}
                className="px-4 py-2 bg-maroon text-white rounded-xl text-sm font-bold disabled:opacity-50"
              >
                {resolvingSubmitting ? 'Saving...' : 'Mark Resolved'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
