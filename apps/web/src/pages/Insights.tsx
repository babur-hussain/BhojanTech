import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  AreaChart,
  Area,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  Legend,
} from 'recharts';
import {
  Sparkles,
  RefreshCw,
  Download,
  AlertTriangle,
  CheckCircle2,
  Users,
  TrendingUp,
  TrendingDown,
  ShieldAlert,
  Building2,
  Tag,
  Activity,
  X,
  Megaphone,
  Info,
} from 'lucide-react';
import { Permission, UserRole } from '@restaurant/types';
import { api } from '../utils/api';
import { useAuth } from '../context/AuthContext';
import { useBranchStore } from '../store/branchStore';
import { inrFormat } from '../utils/format';
import { useLoyaltyClubOptional } from '../components/loyaltyClub/LoyaltyClubContext';

type TabKey = 'overview' | 'cohorts' | 'segments' | 'offers' | 'branches' | 'alerts' | 'staff' | 'ai';
const VALID_TABS: TabKey[] = ['overview', 'cohorts', 'segments', 'offers', 'branches', 'alerts', 'staff', 'ai'];

const RANGES = [
  { key: '7d', label: '7D' },
  { key: '30d', label: '30D' },
  { key: '90d', label: '90D' },
  { key: '180d', label: '180D' },
];

function DeltaBadge({ value, suffix = '%' }: { value?: number | null; suffix?: string }) {
  if (value === null || value === undefined) return <span className="text-xs text-gray-400">—</span>;
  const pos = value > 0;
  const zero = value === 0;
  return (
    <span
      className={`inline-flex items-center gap-0.5 text-xs font-bold px-1.5 py-0.5 rounded-full ${
        zero ? 'bg-gray-100 text-gray-600' : pos ? 'bg-emerald-50 text-emerald-700' : 'bg-red-50 text-red-700'
      }`}
    >
      {!zero && (pos ? <TrendingUp size={11} /> : <TrendingDown size={11} />)}
      {pos ? '+' : ''}
      {value}
      {suffix}
    </span>
  );
}

export default function Insights({
  embedded = false,
  branchId: propBranchId,
}: {
  embedded?: boolean;
  branchId?: string;
} = {}) {
  const navigate = useNavigate();
  const { user } = useAuth();
  const { selectedBranchId: storeBranchId } = useBranchStore();
  const clubCtx = useLoyaltyClubOptional();
  const effectiveBranchId = propBranchId ?? (embedded && clubCtx ? clubCtx.selectedBranchId : storeBranchId);

  const [localTab, setLocalTab] = useState<TabKey>('overview');
  const tab: TabKey =
    embedded && clubCtx?.activeSubtab && VALID_TABS.includes(clubCtx.activeSubtab as TabKey)
      ? (clubCtx.activeSubtab as TabKey)
      : localTab;
  const setTab = (next: TabKey) => {
    setLocalTab(next);
    if (embedded && clubCtx) clubCtx.setSubtab(next);
  };
  const [range, setRange] = useState('30d');
  const [loading, setLoading] = useState(false);

  // Overview
  const [overview, setOverview] = useState<any>(null);
  const [tiersData, setTiersData] = useState<any>(null);
  const [rebuilding, setRebuilding] = useState(false);

  // Cohorts
  const [cohortsData, setCohortsData] = useState<any>(null);
  const [splitCohorts, setSplitCohorts] = useState(false);

  // Segments & Customers
  const [segmentsData, setSegmentsData] = useState<any[]>([]);
  const [selectedSegment, setSelectedSegment] = useState<string>('');
  const [riskFilter, setRiskFilter] = useState<string>('');
  const [customers, setCustomers] = useState<any[]>([]);
  const [custCursor, setCustCursor] = useState<string | null>(null);
  const [custHasMore, setCustHasMore] = useState(false);
  const [custLoading, setCustLoading] = useState(false);

  // Offers & Branches
  const [offersData, setOffersData] = useState<any>(null);
  const [branchesData, setBranchesData] = useState<any[]>([]);

  // Alerts
  const [alerts, setAlerts] = useState<any[]>([]);
  const [alertStatusFilter, setAlertStatusFilter] = useState<string>('OPEN');
  const [scanningAlerts, setScanningAlerts] = useState(false);
  const [selectedAlert, setSelectedAlert] = useState<any>(null);
  const [reviewNote, setReviewNote] = useState('');

  // Staff Activity
  const [staffData, setStaffData] = useState<any>(null);

  // AI Summary
  const [aiState, setAiState] = useState<any>(null);
  const [aiGenerating, setAiGenerating] = useState(false);
  const [aiAckChecked, setAiAckChecked] = useState(false);

  const isOwner = user?.role === UserRole.SUPER_OWNER || user?.role === UserRole.OWNER;
  const perms = user?.permissions || [];
  const canExport = isOwner || perms.includes(Permission.ANALYTICS_EXPORT);
  const canStaffActivity = isOwner || perms.includes(Permission.LOYALTY_MANAGE);
  const canManageSettings = isOwner || perms.includes(Permission.SETTINGS_MANAGE) || perms.includes(Permission.LOYALTY_MANAGE);

  const branchParamValue =
    effectiveBranchId && effectiveBranchId !== 'all' && effectiveBranchId !== 'ALL'
      ? effectiveBranchId
      : effectiveBranchId === 'ALL'
      ? 'ALL'
      : undefined;
  const branchQs = branchParamValue ? `&branchId=${encodeURIComponent(branchParamValue)}` : '';

  const loadAiMeta = useCallback(async () => {
    try {
      const res = await api.get('/insights/ai/summary');
      setAiState(res.data);
    } catch {
      setAiState({ available: false });
    }
  }, []);

  useEffect(() => {
    loadAiMeta();
  }, [loadAiMeta]);

  const loadTab = useCallback(async () => {
    setLoading(true);
    try {
      if (tab === 'overview') {
        const [ovRes, trRes] = await Promise.all([
          api.get(`/insights/overview?range=${range}${branchQs}`),
          api.get(`/insights/tiers?range=${range}${branchQs}`).catch(() => ({ data: null })),
        ]);
        setOverview(ovRes.data);
        setTiersData(trRes.data);
      } else if (tab === 'cohorts') {
        const res = await api.get(`/insights/cohorts?cohorts=12&splitByLoyalty=${splitCohorts}${branchQs}`);
        setCohortsData(res.data);
      } else if (tab === 'segments') {
        const res = await api.get(`/insights/segments?range=${range}${branchQs}`);
        setSegmentsData(res.data.segments || []);
      } else if (tab === 'offers') {
        const res = await api.get(`/insights/offers?range=${range}${branchQs}`);
        setOffersData(res.data);
      } else if (tab === 'branches') {
        const res = await api.get(`/insights/branches?range=${range}${branchQs}`);
        setBranchesData(res.data.branches || []);
      } else if (tab === 'alerts') {
        const params = new URLSearchParams();
        if (alertStatusFilter) params.set('status', alertStatusFilter);
        if (branchParamValue) params.set('branchId', branchParamValue);
        const q = params.toString() ? `?${params.toString()}` : '';
        const res = await api.get(`/insights/alerts${q}`);
        setAlerts(res.data.items || []);
      } else if (tab === 'staff' && canStaffActivity) {
        const res = await api.get(`/insights/staff?range=${range}${branchQs}`);
        setStaffData(res.data);
      } else if (tab === 'ai') {
        await loadAiMeta();
      }
    } catch (err) {
      console.error('Failed to load insights tab:', err);
    } finally {
      setLoading(false);
    }
  }, [tab, range, branchQs, branchParamValue, splitCohorts, alertStatusFilter, canStaffActivity, loadAiMeta]);

  useEffect(() => {
    loadTab();
  }, [loadTab]);

  const loadSegmentCustomers = useCallback(
    async (segment: string, risk: string, cursor?: string | null) => {
      setCustLoading(true);
      try {
        const params = new URLSearchParams();
        if (segment) params.set('segment', segment);
        if (risk) params.set('risk', risk);
        if (cursor) params.set('cursor', cursor);
        if (branchParamValue) params.set('branchId', branchParamValue);
        const res = await api.get(`/insights/customers?${params.toString()}`);
        if (cursor) {
          setCustomers((prev) => [...prev, ...(res.data.items || [])]);
        } else {
          setCustomers(res.data.items || []);
        }
        setCustCursor(res.data.nextCursor || null);
        setCustHasMore(Boolean(res.data.hasMore));
      } finally {
        setCustLoading(false);
      }
    },
    [branchParamValue]
  );

  const openSegmentCustomers = (segmentName: string) => {
    setSelectedSegment(segmentName);
    loadSegmentCustomers(segmentName, riskFilter, null);
  };

  useEffect(() => {
    if (tab === 'segments' && selectedSegment) {
      loadSegmentCustomers(selectedSegment, riskFilter, null);
    }
  }, [riskFilter, tab, selectedSegment, loadSegmentCustomers]);

  const handleExportCsv = async () => {
    const params = new URLSearchParams();
    if (selectedSegment) params.set('segment', selectedSegment);
    if (riskFilter) params.set('risk', riskFilter);
    if (branchParamValue) params.set('branchId', branchParamValue);
    const res = await api.get(`/insights/customers/export?${params.toString()}`, { responseType: 'blob' });
    const url = window.URL.createObjectURL(new Blob([res.data]));
    const a = document.createElement('a');
    a.href = url;
    a.download = `insights-customers-${selectedSegment || 'all'}.csv`;
    a.click();
    window.URL.revokeObjectURL(url);
  };

  const handleRebuildSnapshots = async () => {
    if (rebuilding) return;
    setRebuilding(true);
    try {
      const to = new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);
      const from = new Date(Date.now() + 5.5 * 3600_000 - 29 * 86400_000).toISOString().slice(0, 10);
      await api.post('/insights/snapshots/rebuild', { from, to });
      await loadTab();
    } finally {
      setRebuilding(false);
    }
  };

  const handleScanAlerts = async () => {
    setScanningAlerts(true);
    try {
      await api.post('/insights/alerts/scan');
      await loadTab();
    } finally {
      setScanningAlerts(false);
    }
  };

  const handleReviewAlert = async (status: 'ACKNOWLEDGED' | 'DISMISSED' | 'CONFIRMED') => {
    if (!selectedAlert) return;
    await api.patch(`/insights/alerts/${selectedAlert._id}`, { status, note: reviewNote });
    setSelectedAlert(null);
    setReviewNote('');
    await loadTab();
  };

  const handleAcknowledgeAi = async () => {
    await api.post('/insights/ai/acknowledge', { enable: true });
    await loadAiMeta();
  };

  const handleGenerateAiSummary = async () => {
    setAiGenerating(true);
    try {
      await api.post('/insights/ai/summary/generate', {});
      await loadAiMeta();
    } finally {
      setAiGenerating(false);
    }
  };

  const mapRfmToCampaignAudience = (rfmSeg: string) => {
    if (['At Risk', 'Hibernating', 'Lost', 'Cannot Lose', 'About to Sleep'].includes(rfmSeg)) return 'LAPSED';
    if (['Champions', 'Loyal'].includes(rfmSeg)) return 'VIP';
    if (rfmSeg === 'New') return 'NEW';
    return 'ALL';
  };

  const visibleTabs: { key: TabKey; label: string; icon: any }[] = [
    { key: 'overview', label: 'Overview', icon: TrendingUp },
    { key: 'cohorts', label: 'Cohorts', icon: Users },
    { key: 'segments', label: 'Segments', icon: Sparkles },
    { key: 'offers', label: 'Offers & ROI', icon: Tag },
    { key: 'branches', label: 'Branches', icon: Building2 },
    { key: 'alerts', label: 'Alerts', icon: ShieldAlert },
    ...(canStaffActivity ? [{ key: 'staff' as TabKey, label: 'Staff Activity', icon: Activity }] : []),
    ...(aiState?.configured && aiState?.enabled ? [{ key: 'ai' as TabKey, label: 'AI Summary', icon: Sparkles }] : []),
  ];

  const kpis = overview?.kpis;
  const deltas = overview?.deltas || {};

  return (
    <div className={embedded ? 'space-y-5' : 'p-4 sm:p-6 max-w-7xl mx-auto space-y-5'}>
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        {!embedded ? (
          <div>
            <h1 className="text-2xl font-black text-gray-900">Loyalty &amp; Revenue Insights</h1>
            <p className="text-xs text-gray-500 mt-0.5">
              {overview?.metadata?.memberDefinition ||
                'Member = an order linked to an identified customer record.'}
            </p>
          </div>
        ) : <div />}

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex bg-gray-100 rounded-xl p-1">
            {RANGES.map((r) => (
              <button
                key={r.key}
                onClick={() => setRange(r.key)}
                className={`px-3 py-1 rounded-lg text-xs font-bold transition ${
                  range === r.key ? 'bg-white text-maroon shadow-sm' : 'text-gray-600'
                }`}
              >
                {r.label}
              </button>
            ))}
          </div>
          {canManageSettings && tab === 'overview' && (
            <button
              onClick={handleRebuildSnapshots}
              disabled={rebuilding}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 border rounded-xl text-xs font-bold text-gray-700 hover:bg-gray-50 disabled:opacity-50"
            >
              <RefreshCw size={13} className={rebuilding ? 'animate-spin' : ''} />
              Rebuild 30d Snapshots
            </button>
          )}
        </div>
      </div>

      {/* Tabs */}
      <div className="flex gap-1.5 overflow-x-auto pb-1 border-b border-gray-200">
        {visibleTabs.map((t) => {
          const Icon = t.icon;
          const active = tab === t.key;
          return (
            <button
              key={t.key}
              onClick={() => setTab(t.key)}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold rounded-t-xl border-b-2 whitespace-nowrap transition ${
                active ? 'border-maroon text-maroon bg-red-50/40' : 'border-transparent text-gray-500 hover:text-gray-800'
              }`}
            >
              <Icon size={14} /> {t.label}
            </button>
          );
        })}
      </div>

      {loading && <div className="text-xs text-gray-400 py-8 text-center">Loading insights…</div>}

      {/* 1. OVERVIEW */}
      {!loading && tab === 'overview' && kpis && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="bg-white rounded-2xl border p-4 space-y-1">
              <div className="flex items-center justify-between text-xs text-gray-500">
                <span>Members &amp; Active Rate</span>
                <DeltaBadge value={deltas.activeRatePct} suffix="pp" />
              </div>
              <div className="text-2xl font-black text-gray-900">{kpis.members.toLocaleString()}</div>
              <div className="text-xs text-gray-600">
                {kpis.activeMembers30d.toLocaleString()} active 30d ({kpis.activeRatePct}%) · +{kpis.newMembers} new
              </div>
            </div>

            <div className="bg-white rounded-2xl border p-4 space-y-1">
              <div className="flex items-center justify-between text-xs text-gray-500">
                <span>Member Revenue Share</span>
                <DeltaBadge value={deltas.memberRevenueSharePct} suffix="pp" />
              </div>
              <div className="text-2xl font-black text-gray-900">{kpis.memberRevenueSharePct}%</div>
              <div className="text-xs text-gray-600">
                {inrFormat(kpis.memberRevenueINR)} of {inrFormat(kpis.revenueINR)} ({kpis.orders} orders)
              </div>
            </div>

            <div className="bg-white rounded-2xl border p-4 space-y-1">
              <div className="flex items-center justify-between text-xs text-gray-500">
                <span>AOV: Member vs Anonymous</span>
                <DeltaBadge value={deltas.aovMemberINR} />
              </div>
              <div className="text-2xl font-black text-gray-900">{inrFormat(kpis.aov.memberINR)}</div>
              <div className="text-xs text-gray-600">
                Anonymous AOV: {inrFormat(kpis.aov.anonymousINR)} · Member repeat: {kpis.repeatVisitRate.memberPct}%
              </div>
            </div>

            <div className="bg-white rounded-2xl border p-4 space-y-1">
              <div className="flex items-center justify-between text-xs text-gray-500">
                <span>Reward Cost % Member Rev</span>
                <DeltaBadge value={deltas.rewardCostPctOfMemberRevenue} suffix="pp" />
              </div>
              <div className="text-2xl font-black text-gray-900">{kpis.rewardCost.pctOfMemberRevenue}%</div>
              <div className="text-xs text-gray-600">
                Total cost {inrFormat(kpis.rewardCost.totalRewardCostINR)} · Liability {inrFormat(kpis.pointsEconomics.liabilityINR)}
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="bg-white rounded-2xl border p-4 space-y-1">
              <p className="text-xs font-bold text-gray-500 uppercase">Points Economics</p>
              <div className="text-sm text-gray-800">
                Issued: <b>{kpis.pointsEconomics.issued.toLocaleString()}</b> · Redeemed:{' '}
                <b>{kpis.pointsEconomics.redeemed.toLocaleString()}</b> ({kpis.pointsEconomics.redemptionRatePct}%)
              </div>
              <div className="text-xs text-gray-500">
                Expired (breakage): {kpis.pointsEconomics.expired.toLocaleString()} ({kpis.pointsEconomics.breakagePct}%)
              </div>
            </div>

            <div className="bg-white rounded-2xl border p-4 space-y-1">
              <p className="text-xs font-bold text-gray-500 uppercase">Wallet Liability &amp; Flow</p>
              <div className="text-sm text-gray-800">
                Liability: <b>{inrFormat(kpis.wallet.liabilityINR.total)}</b>
              </div>
              <div className="text-xs text-gray-500">
                Top-ups {inrFormat(kpis.wallet.topupsINR)} · Spend {inrFormat(kpis.wallet.spendINR)}
              </div>
            </div>

            <div className="bg-white rounded-2xl border p-4 space-y-1">
              <p className="text-xs font-bold text-gray-500 uppercase">Messaging Attribution</p>
              <div className="text-sm text-gray-800">
                Attributed Revenue: <b>{inrFormat(kpis.messaging.attributedRevenueINR)}</b>
              </div>
              <div className="text-xs text-gray-500">
                Sent: {kpis.messaging.sent} · Spend: {inrFormat(kpis.messaging.costINR)}
              </div>
            </div>
          </div>

          {/* Charts */}
          {(overview.series || []).length > 0 && (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
              <div className="bg-white rounded-2xl border p-4">
                <h3 className="text-sm font-bold text-gray-800 mb-3">Active Members (30d) &amp; Member Orders</h3>
                <div className="h-60">
                  <ResponsiveContainer width="100%" height="100%">
                    <AreaChart data={overview.series}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#f0f0f0" />
                      <XAxis dataKey="date" tick={{ fontSize: 10 }} />
                      <YAxis tick={{ fontSize: 10 }} />
                      <Tooltip />
                      <Legend />
                      <Area type="monotone" dataKey="activeMembers30d" name="Active 30d" stroke="#7C1D1D" fill="#7C1D1D22" isAnimationActive={false} />
                      <Area type="monotone" dataKey="memberOrders" name="Member Orders" stroke="#2563eb" fill="#2563eb22" isAnimationActive={false} />
                    </AreaChart>
                  </ResponsiveContainer>
                </div>
              </div>

              <div className="bg-white rounded-2xl border p-4">
                <h3 className="text-sm font-bold text-gray-800 mb-3">Points Issued / Redeemed / Expired</h3>
                <div className="h-60">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={overview.series}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#f0f0f0" />
                      <XAxis dataKey="date" tick={{ fontSize: 10 }} />
                      <YAxis tick={{ fontSize: 10 }} />
                      <Tooltip />
                      <Legend />
                      <Bar dataKey="pointsIssued" name="Issued" fill="#16a34a" isAnimationActive={false} />
                      <Bar dataKey="pointsRedeemed" name="Redeemed" fill="#7C1D1D" isAnimationActive={false} />
                      <Bar dataKey="pointsExpired" name="Expired" fill="#9ca3af" isAnimationActive={false} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </div>

              <div className="bg-white rounded-2xl border p-4 lg:col-span-2">
                <h3 className="text-sm font-bold text-gray-800 mb-3">Wallet Liability by Bucket</h3>
                <div className="h-56">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={overview.series}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#f0f0f0" />
                      <XAxis dataKey="date" tick={{ fontSize: 10 }} />
                      <YAxis tick={{ fontSize: 10 }} />
                      <Tooltip />
                      <Legend />
                      <Bar dataKey="walletLiabilityPaidINR" stackId="w" name="Paid" fill="#2563eb" isAnimationActive={false} />
                      <Bar dataKey="walletLiabilityGiftINR" stackId="w" name="Gift" fill="#f59e0b" isAnimationActive={false} />
                      <Bar dataKey="walletLiabilityBonusINR" stackId="w" name="Bonus" fill="#10b981" isAnimationActive={false} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </div>
            </div>
          )}

          {tiersData && (
            <div className="bg-white rounded-2xl border p-4 flex flex-wrap items-center justify-between gap-4 text-xs">
              <div>
                <span className="font-bold text-gray-700">Tier Distribution:</span>{' '}
                {Object.entries(tiersData.currentDistribution || {}).map(([t, c]: any) => (
                  <span key={t} className="inline-block ml-2 px-2 py-0.5 rounded bg-gray-100 font-semibold">
                    {t}: {c}
                  </span>
                ))}
              </div>
              <div className="text-gray-600">
                Upgrades: <b className="text-emerald-700">{tiersData.upgrades}</b> · Downgrades:{' '}
                <b className="text-amber-700">{tiersData.downgrades}</b>
              </div>
            </div>
          )}
        </div>
      )}

      {/* 2. COHORTS */}
      {!loading && tab === 'cohorts' && cohortsData && (
        <div className="bg-white rounded-2xl border p-4 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="font-bold text-gray-900">Monthly Retention Cohorts (IST)</h2>
              <p className="text-xs text-gray-500">Percentage of customers returning in month N after first order</p>
            </div>
            <label className="flex items-center gap-2 text-xs font-semibold">
              <input
                type="checkbox"
                checked={splitCohorts}
                onChange={(e) => setSplitCohorts(e.target.checked)}
              />
              Split by Loyalty Joined vs Non-Loyalty
            </label>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs border-collapse">
              <thead>
                <tr className="bg-gray-50 text-gray-600">
                  <th className="text-left px-3 py-2 border">Cohort</th>
                  <th className="text-right px-3 py-2 border">Size</th>
                  {Array.from({ length: cohortsData.months?.length || 12 }, (_, idx) => (
                    <th key={idx} className="text-center px-2 py-2 border">
                      M{idx}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {(cohortsData.cohorts || []).map((row: any) => (
                  <tr key={row.cohortMonth}>
                    <td className="px-3 py-2 border font-bold whitespace-nowrap">{row.cohortMonth}</td>
                    <td className="px-3 py-2 border text-right">{row.cohortSize}</td>
                    {Array.from({ length: cohortsData.months?.length || 12 }, (_, idx) => {
                      const cell = (row.retention || [])[idx];
                      if (!cell) return <td key={idx} className="px-2 py-2 border bg-gray-50" />;
                      const alpha = Math.min(0.85, Math.max(0.08, cell.pct / 100));
                      return (
                        <td
                          key={idx}
                          className="px-2 py-2 border text-center font-semibold"
                          style={{
                            backgroundColor: `rgba(124, 29, 29, ${cell.pct > 0 ? alpha * 0.35 : 0.02})`,
                          }}
                        >
                          {cell.pct}%
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* 3. SEGMENTS */}
      {!loading && tab === 'segments' && (
        <div className="space-y-4">
          <div className="bg-white rounded-2xl border overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-gray-50 text-gray-600">
                <tr>
                  <th className="text-left px-4 py-3">RFM Segment</th>
                  <th className="text-right px-4 py-3">Customers</th>
                  <th className="text-right px-4 py-3">Total Revenue</th>
                  <th className="text-right px-4 py-3">Avg Order Value</th>
                  <th className="text-right px-4 py-3">Avg Churn Score</th>
                  <th className="text-right px-4 py-3">Avg Est. 12m Revenue</th>
                  <th className="text-right px-4 py-3">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {segmentsData.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="px-4 py-8 text-center text-gray-400">
                      No CustomerMetrics computed yet.
                    </td>
                  </tr>
                ) : (
                  segmentsData.map((seg) => (
                    <tr
                      key={seg.segment}
                      onClick={() => openSegmentCustomers(seg.segment)}
                      className={`cursor-pointer hover:bg-red-50/40 ${
                        selectedSegment === seg.segment ? 'bg-red-50/60' : ''
                      }`}
                    >
                      <td className="px-4 py-3 font-bold text-gray-900">{seg.segment}</td>
                      <td className="px-4 py-3 text-right">{seg.count}</td>
                      <td className="px-4 py-3 text-right font-semibold">{inrFormat(seg.totalRevenueINR)}</td>
                      <td className="px-4 py-3 text-right">{inrFormat(seg.avgOrderValueINR)}</td>
                      <td className="px-4 py-3 text-right">{seg.avgChurnScore}</td>
                      <td className="px-4 py-3 text-right">{inrFormat(seg.avgClv12mINR)}</td>
                      <td className="px-4 py-3 text-right">
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            const audienceSeg = mapRfmToCampaignAudience(seg.segment);
                            if (embedded && clubCtx) {
                              clubCtx.navigateToSection('campaigns', {
                                prefillSegment: audienceSeg,
                                prefillFilter: { rfm: seg.segment, winback: '1' },
                              });
                            } else {
                              navigate(
                                `/campaigns?segment=${encodeURIComponent(audienceSeg)}&rfm=${encodeURIComponent(seg.segment)}&winback=1`
                              );
                            }
                          }}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-maroon text-white font-bold hover:opacity-90"
                        >
                          <Megaphone size={11} /> Create win-back campaign
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          {selectedSegment && (
            <div className="bg-white rounded-2xl border p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="font-bold text-gray-900 text-sm">
                  Segment: {selectedSegment}
                </h3>
                <div className="flex flex-wrap items-center gap-2">
                  <select
                    value={riskFilter}
                    onChange={(e) => setRiskFilter(e.target.value)}
                    className="border rounded-lg px-2.5 py-1.5 text-xs"
                  >
                    <option value="">All Churn Levels</option>
                    <option value="LOW">LOW</option>
                    <option value="MEDIUM">MEDIUM</option>
                    <option value="HIGH">HIGH</option>
                    <option value="LAPSED">LAPSED</option>
                  </select>
                  {canExport && (
                    <button
                      onClick={handleExportCsv}
                      className="inline-flex items-center gap-1 px-3 py-1.5 border rounded-lg text-xs font-bold text-gray-700 hover:bg-gray-50"
                    >
                      <Download size={13} /> Export CSV
                    </button>
                  )}
                  <button
                    onClick={() => setSelectedSegment('')}
                    className="p-1 text-gray-400 hover:text-gray-700"
                  >
                    <X size={16} />
                  </button>
                </div>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead className="bg-gray-50 text-gray-600">
                    <tr>
                      <th className="text-left px-3 py-2">Customer</th>
                      <th className="text-left px-3 py-2">Phone</th>
                      <th className="text-left px-3 py-2">Tier</th>
                      <th className="text-right px-3 py-2">Orders</th>
                      <th className="text-right px-3 py-2">Spend</th>
                      <th className="text-left px-3 py-2">Churn</th>
                      <th className="text-right px-3 py-2">Est. 12m Rev</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {customers.map((c) => (
                      <tr
                        key={c.customerId}
                        onClick={() => {
                          if (embedded && clubCtx) {
                            clubCtx.openCustomerDrawer(c.customerId);
                          }
                        }}
                        className={embedded ? 'hover:bg-maroon/[0.04] cursor-pointer' : ''}
                      >
                        <td className="px-3 py-2 font-semibold">{c.name}</td>
                        <td className="px-3 py-2 font-mono text-gray-600">{c.phone}</td>
                        <td className="px-3 py-2">{c.tier}</td>
                        <td className="px-3 py-2 text-right">{c.orderCount}</td>
                        <td className="px-3 py-2 text-right">{inrFormat(c.totalSpendINR)}</td>
                        <td className="px-3 py-2">
                          <span className="px-2 py-0.5 rounded-full bg-gray-100 font-bold">
                            {c.churn?.level} ({c.churn?.score})
                          </span>
                        </td>
                        <td className="px-3 py-2 text-right">{inrFormat(c.clv12mINR)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {custHasMore && (
                <button
                  disabled={custLoading}
                  onClick={() => loadSegmentCustomers(selectedSegment, riskFilter, custCursor)}
                  className="text-xs font-bold text-maroon hover:underline"
                >
                  Load more customers
                </button>
              )}
            </div>
          )}
        </div>
      )}

      {/* 4. OFFERS */}
      {!loading && tab === 'offers' && offersData && (
        <div className="space-y-3">
          <div className="bg-amber-50 border border-amber-200 text-amber-900 rounded-xl p-3 text-xs flex items-start gap-2">
            <Info size={15} className="shrink-0 mt-0.5" />
            <span>{offersData.attributionNote}</span>
          </div>
          <div className="bg-white rounded-2xl border overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-gray-50 text-gray-600">
                <tr>
                  <th className="text-left px-4 py-3">Type</th>
                  <th className="text-left px-4 py-3">Offer</th>
                  <th className="text-right px-4 py-3">Uses / Sent</th>
                  <th className="text-right px-4 py-3">Cost</th>
                  <th className="text-right px-4 py-3">Attributed Revenue</th>
                  <th className="text-right px-4 py-3">Redemption / Conv Rate</th>
                  <th className="text-right px-4 py-3">ROI</th>
                  <th className="text-left px-4 py-3">Holdout Uplift (95% CI)</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {(offersData.offers || []).map((o: any) => (
                  <tr key={`${o.kind}-${o.id}`}>
                    <td className="px-4 py-2.5 font-bold text-gray-600">{o.kind}</td>
                    <td className="px-4 py-2.5 font-semibold text-gray-900">{o.name}</td>
                    <td className="px-4 py-2.5 text-right">{o.uses}</td>
                    <td className="px-4 py-2.5 text-right">{inrFormat(o.costINR || 0)}</td>
                    <td className="px-4 py-2.5 text-right">{inrFormat(o.attributedRevenueINR || 0)}</td>
                    <td className="px-4 py-2.5 text-right">
                      {o.redemptionRatePct != null ? `${o.redemptionRatePct}%` : '—'}
                    </td>
                    <td className="px-4 py-2.5 text-right">
                      {o.roiMultiple != null ? `${o.roiMultiple}x` : '—'}
                    </td>
                    <td className="px-4 py-2.5">
                      {!o.uplift ? (
                        <span className="text-gray-400">No holdout</span>
                      ) : o.uplift.insufficientData ? (
                        <span className="text-amber-700 font-semibold">Not enough data</span>
                      ) : (
                        <span className="font-bold text-emerald-700">
                          {o.uplift.upliftPct > 0 ? '+' : ''}
                          {o.uplift.upliftPct}pp ({o.uplift.ci95LowPct}..{o.uplift.ci95HighPct}pp)
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* 5. BRANCHES */}
      {!loading && tab === 'branches' && (
        <div className="bg-white rounded-2xl border overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="bg-gray-50 text-gray-600">
              <tr>
                <th className="text-left px-4 py-3">Branch</th>
                <th className="text-right px-4 py-3">Orders</th>
                <th className="text-right px-4 py-3">Revenue</th>
                <th className="text-right px-4 py-3">Member Share</th>
                <th className="text-right px-4 py-3">AOV</th>
                <th className="text-right px-4 py-3">Coupon + Voucher Disc</th>
                <th className="text-right px-4 py-3">Pts Issued / Redeemed</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {branchesData.map((b) => (
                <tr key={b.branchId}>
                  <td className="px-4 py-3 font-bold text-gray-900">
                    {b.branchName} {b.city ? <span className="text-gray-400 font-normal">({b.city})</span> : null}
                  </td>
                  <td className="px-4 py-3 text-right">{b.orders}</td>
                  <td className="px-4 py-3 text-right font-semibold">{inrFormat(b.revenueINR)}</td>
                  <td className="px-4 py-3 text-right">{b.memberSharePct}%</td>
                  <td className="px-4 py-3 text-right">{inrFormat(b.aovINR)}</td>
                  <td className="px-4 py-3 text-right">{inrFormat((b.couponDiscountINR || 0) + (b.voucherDiscountINR || 0))}</td>
                  <td className="px-4 py-3 text-right">
                    {b.pointsIssued} / {b.pointsRedeemed}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* 6. ALERTS */}
      {!loading && tab === 'alerts' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex gap-2">
              {['OPEN', 'ACKNOWLEDGED', 'CONFIRMED', 'DISMISSED'].map((st) => (
                <button
                  key={st}
                  onClick={() => setAlertStatusFilter(st)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-bold border ${
                    alertStatusFilter === st ? 'bg-maroon text-white border-maroon' : 'bg-white text-gray-600'
                  }`}
                >
                  {st}
                </button>
              ))}
            </div>
            <button
              onClick={handleScanAlerts}
              disabled={scanningAlerts}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-maroon text-white rounded-xl text-xs font-bold disabled:opacity-50"
            >
              <RefreshCw size={13} className={scanningAlerts ? 'animate-spin' : ''} /> Run Anomaly Scan
            </button>
          </div>

          <div className="bg-white rounded-2xl border divide-y">
            {alerts.length === 0 ? (
              <div className="p-8 text-center text-xs text-gray-400">No alerts in {alertStatusFilter} state.</div>
            ) : (
              alerts.map((a) => (
                <div
                  key={a._id}
                  onClick={() => {
                    setSelectedAlert(a);
                    setReviewNote(a.note || '');
                  }}
                  className="p-4 flex flex-wrap items-center justify-between gap-3 hover:bg-gray-50 cursor-pointer"
                >
                  <div className="space-y-1">
                    <div className="flex items-center gap-2">
                      <AlertTriangle size={14} className="text-amber-600" />
                      <span className="font-bold text-xs text-gray-900">{a.kind}</span>
                      <span className="text-xs px-2 py-0.5 rounded bg-gray-100 text-gray-700 font-semibold">
                        {a.subject?.type}: {a.subject?.label || a.subject?.id}
                      </span>
                      <span className="text-[11px] text-gray-500">{a.window?.days}d window</span>
                    </div>
                    <p className="text-xs text-gray-600">{a.summary}</p>
                  </div>
                  <div className="text-right text-xs">
                    <span className="font-bold text-maroon">z={a.score}</span>
                    <div className="text-[11px] text-gray-400">{a.status}</div>
                  </div>
                </div>
              ))
            )}
          </div>

          {selectedAlert && (
            <div className="fixed inset-0 bg-black/40 z-50 flex justify-end">
              <div className="bg-white w-full max-w-md h-full overflow-y-auto p-5 space-y-4 text-xs">
                <div className="flex items-center justify-between border-b pb-3">
                  <h3 className="font-black text-base text-gray-900">Activity Review</h3>
                  <button onClick={() => setSelectedAlert(null)}><X size={18} /></button>
                </div>
                <p className="text-sm text-gray-800 font-medium">{selectedAlert.summary}</p>
                <div className="bg-gray-50 rounded-xl p-3 space-y-1.5">
                  <div><b>Subject:</b> {selectedAlert.subject?.type} · {selectedAlert.subject?.label || selectedAlert.subject?.id}</div>
                  <div><b>Observed Count:</b> {selectedAlert.metrics?.count} {selectedAlert.metrics?.rate != null ? `(Rate ${(selectedAlert.metrics.rate * 100).toFixed(1)}%)` : ''}</div>
                  <div><b>Peer Baseline ({selectedAlert.peerBaseline?.comparisonMode}):</b> median {selectedAlert.peerBaseline?.median}, MAD {selectedAlert.peerBaseline?.mad} (n={selectedAlert.peerBaseline?.peerCount})</div>
                  <div><b>Robust Score:</b> {selectedAlert.score}</div>
                </div>
                <div>
                  <label className="block font-bold mb-1">Review Note</label>
                  <textarea
                    rows={3}
                    value={reviewNote}
                    onChange={(e) => setReviewNote(e.target.value)}
                    placeholder="Add context or verification outcome..."
                    className="w-full border rounded-lg p-2"
                  />
                </div>
                <div className="flex flex-wrap gap-2">
                  <button
                    onClick={() => handleReviewAlert('ACKNOWLEDGED')}
                    className="flex-1 py-2 rounded-lg bg-blue-600 text-white font-bold"
                  >
                    Acknowledge
                  </button>
                  <button
                    onClick={() => handleReviewAlert('CONFIRMED')}
                    className="flex-1 py-2 rounded-lg bg-amber-600 text-white font-bold"
                  >
                    Confirm
                  </button>
                  <button
                    onClick={() => handleReviewAlert('DISMISSED')}
                    className="flex-1 py-2 rounded-lg border font-bold text-gray-700"
                  >
                    Dismiss
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* 7. STAFF ACTIVITY */}
      {!loading && tab === 'staff' && staffData && (
        <div className="bg-white rounded-2xl border overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="bg-gray-50 text-gray-600">
              <tr>
                <th className="text-left px-4 py-3">Staff Member</th>
                <th className="text-right px-4 py-3">Invoices (med {staffData.peerMedian?.invoicesCount})</th>
                <th className="text-right px-4 py-3">Manual Disc Rate (med {((staffData.peerMedian?.manualDiscountRate || 0) * 100).toFixed(1)}%)</th>
                <th className="text-right px-4 py-3">Loyalty Adj</th>
                <th className="text-right px-4 py-3">Wallet Adj</th>
                <th className="text-right px-4 py-3">Manual Vouchers</th>
                <th className="text-right px-4 py-3">Points Redemptions</th>
                <th className="text-right px-4 py-3">Cancellations / Edits</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {(staffData.staff || []).map((s: any) => (
                <tr key={s.userId}>
                  <td className="px-4 py-3 font-bold text-gray-900">{s.name}</td>
                  <td className="px-4 py-3 text-right">{s.invoicesCount}</td>
                  <td className="px-4 py-3 text-right">{(s.manualDiscountRate * 100).toFixed(1)}% ({s.manualDiscountsCount})</td>
                  <td className="px-4 py-3 text-right">{s.loyaltyAdjustmentsCount}</td>
                  <td className="px-4 py-3 text-right">{s.walletAdjustmentsCount}</td>
                  <td className="px-4 py-3 text-right">{s.manualVouchersCount}</td>
                  <td className="px-4 py-3 text-right">{s.pointsRedemptionsCount}</td>
                  <td className="px-4 py-3 text-right">{s.paidOrderCancellationsCount} / {s.settledInvoiceEditsCount}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* 8. AI SUMMARY */}
      {!loading && tab === 'ai' && aiState?.configured && aiState?.enabled && (
        <div className="bg-white rounded-2xl border p-5 space-y-4">
          {!aiState.acknowledged ? (
            <div className="space-y-3 text-xs">
              <div className="p-3 bg-blue-50 border border-blue-200 rounded-xl text-blue-900">
                <b>Data Disclosure:</b> {aiState.disclosureText}.
              </div>
              <label className="flex items-center gap-2 font-semibold">
                <input
                  type="checkbox"
                  checked={aiAckChecked}
                  onChange={(e) => setAiAckChecked(e.target.checked)}
                />
                I acknowledge that only {aiState.disclosureText}
              </label>
              <button
                disabled={!aiAckChecked}
                onClick={handleAcknowledgeAi}
                className="px-4 py-2 bg-maroon text-white rounded-xl font-bold disabled:opacity-40"
              >
                Confirm &amp; Enable AI Summary
              </button>
            </div>
          ) : (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="font-bold text-gray-900 flex items-center gap-2">
                    <Sparkles size={16} className="text-maroon" /> Weekly Aggregate Narrative
                    <span className="text-[10px] px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 font-bold">
                      AI-generated, please verify
                    </span>
                  </h2>
                  <p className="text-xs text-gray-500">
                    Only {aiState.disclosureText}.
                  </p>
                </div>
                <button
                  onClick={handleGenerateAiSummary}
                  disabled={aiGenerating}
                  className="px-4 py-2 bg-maroon text-white rounded-xl text-xs font-bold disabled:opacity-50"
                >
                  {aiGenerating ? 'Generating…' : 'Generate Summary'}
                </button>
              </div>

              {aiState.latest ? (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
                  <div className="space-y-2">
                    <h3 className="font-bold text-gray-700 uppercase">Observations</h3>
                    {(aiState.latest.observations || []).map((obs: any, idx: number) => (
                      <div key={idx} className="p-3 bg-gray-50 rounded-xl space-y-1">
                        <p className="text-gray-800 font-medium">{obs.text}</p>
                        <div className="flex flex-wrap gap-1.5">
                          {(obs.metricKeys || []).map((mk: string) => (
                            <span key={mk} className="px-2 py-0.5 rounded bg-white border font-mono text-[11px]">
                              {mk}: {aiState.metricValues?.[mk] ?? '—'}
                            </span>
                          ))}
                        </div>
                      </div>
                    ))}
                  </div>
                  <div className="space-y-2">
                    <h3 className="font-bold text-gray-700 uppercase">Suggested Actions</h3>
                    {(aiState.latest.suggestedActions || []).map((act: any, idx: number) => (
                      <div key={idx} className="p-3 bg-red-50/40 border border-red-100 rounded-xl space-y-1">
                        <div className="flex items-start gap-1.5">
                          <CheckCircle2 size={14} className="text-maroon shrink-0 mt-0.5" />
                          <p className="text-gray-800 font-medium">{act.text}</p>
                        </div>
                        <div className="flex flex-wrap gap-1.5">
                          {(act.relatedMetricKeys || []).map((mk: string) => (
                            <span key={mk} className="px-2 py-0.5 rounded bg-white border font-mono text-[11px]">
                              {mk}: {aiState.metricValues?.[mk] ?? '—'}
                            </span>
                          ))}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              ) : (
                <p className="text-xs text-gray-500">No AI summary generated yet. Click "Generate Summary" above.</p>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}
