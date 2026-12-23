import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Wallet,
  CreditCard,
  Gift,
  ShieldCheck,
  Users,
  FileText,
  Settings,
  AlertTriangle,
  Plus,
  Download,
  Lock,
  Unlock,
  Copy,
  Check,
  Loader2,
  X,
} from 'lucide-react';
import { api } from '../utils/api';
import { useAuth } from '../context/AuthContext';
import { toast } from '../utils/feedback';
import { useLoyaltyClubOptional } from '../components/loyaltyClub/LoyaltyClubContext';
import { formatMoney, getActiveCurrencySymbol } from '../utils/format';

type WalletTab = 'overview' | 'plans' | 'customers' | 'approvals' | 'giftcards' | 'reports' | 'settings';
const VALID_WALLET_TABS: WalletTab[] = [
  'overview',
  'plans',
  'customers',
  'approvals',
  'giftcards',
  'reports',
  'settings',
];

export default function WalletPage({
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

  const [localTab, setLocalTab] = useState<WalletTab>('overview');
  const tab: WalletTab =
    embedded && clubCtx?.activeSubtab && VALID_WALLET_TABS.includes(clubCtx.activeSubtab as WalletTab)
      ? (clubCtx.activeSubtab as WalletTab)
      : localTab;
  const setTab = (next: WalletTab) => {
    setLocalTab(next);
    if (embedded && clubCtx) clubCtx.setSubtab(next);
  };
  const [loading, setLoading] = useState(false);

  // Overview + incidents
  const [overview, setOverview] = useState<any>(null);
  const [incidents, setIncidents] = useState<any[]>([]);
  const [resolveTarget, setResolveTarget] = useState<any>(null);
  const [resolveAction, setResolveAction] = useState<'WRITTEN_OFF' | 'RECOVERED'>('WRITTEN_OFF');
  const [resolveNote, setResolveNote] = useState('');

  // Plans
  const [plans, setPlans] = useState<any[]>([]);
  const [showPlanModal, setShowPlanModal] = useState(false);
  const [editingPlan, setEditingPlan] = useState<any>(null);
  const [planForm, setPlanForm] = useState<any>({
    name: '',
    amountINR: 1000,
    bonusType: 'FLAT',
    bonusINR: 100,
    bonusPercent: 10,
    bonusExpiryDays: '',
    minTier: '',
    perCustomerLimit: '',
    badgeText: '',
    isActive: true,
    sortOrder: 0,
  });

  // Customers + Drawer
  const [custQuery, setCustQuery] = useState('');
  const [walletCustomers, setWalletCustomers] = useState<any[]>([]);
  const [selectedCustDetail, setSelectedCustDetail] = useState<any>(null);
  const [freezeReason, setFreezeReason] = useState('');
  const [showFreezeModal, setShowFreezeModal] = useState(false);
  const [showAdjustModal, setShowAdjustModal] = useState(false);
  const [adjForm, setAdjForm] = useState({ bucket: 'BONUS' as 'PAID' | 'GIFT' | 'BONUS', amountINR: '', bonusExpiryDays: '', reason: '' });
  const [showRefundModal, setShowRefundModal] = useState(false);
  const [refundForm, setRefundForm] = useState({ amountINR: '', payoutMode: 'CASH' as 'CASH' | 'UPI_MANUAL' | 'BANK_MANUAL', reason: '' });

  // Approvals
  const [approvals, setApprovals] = useState<{ refundRequests: any[]; adjustmentRequests: any[] }>({
    refundRequests: [],
    adjustmentRequests: [],
  });
  const [approvalFilter, setApprovalFilter] = useState<'PENDING_APPROVAL' | 'APPROVED' | 'PAID' | 'ALL'>('PENDING_APPROVAL');
  const [payoutModalReq, setPayoutModalReq] = useState<any>(null);
  const [payoutRef, setPayoutRef] = useState('');
  const [rejectModalItem, setRejectModalItem] = useState<{ kind: string; id: string } | null>(null);
  const [rejectReason, setRejectReason] = useState('');

  // Gift cards
  const [giftCards, setGiftCards] = useState<any[]>([]);
  const [gcStatusFilter, setGcStatusFilter] = useState('');
  const [showIssueGcModal, setShowIssueGcModal] = useState(false);
  const [gcForm, setGcForm] = useState({
    amountINR: 500,
    recipientName: '',
    recipientPhone: '',
    message: '',
    paymentMode: 'CASH' as 'CASH' | 'UPI' | 'CARD' | 'COMPLIMENTARY',
    paymentRef: '',
  });
  const [issuedCodeModal, setIssuedCodeModal] = useState<string | null>(null);
  const [copiedCode, setCopiedCode] = useState(false);

  // Reports
  const [reportDate, setReportDate] = useState(new Date().toISOString().slice(0, 10));
  const [dailyReport, setDailyReport] = useState<any>(null);
  const [ledgerItems, setLedgerItems] = useState<any[]>([]);
  const [ledgerCursor, setLedgerCursor] = useState<string | null>(null);
  const [ledgerType, setLedgerType] = useState('');

  // Settings
  const [settings, setSettings] = useState<any>(null);
  const [savingSettings, setSavingSettings] = useState(false);
  const [branches, setBranches] = useState<any[]>([]);

  const loadTab = useCallback(async (activeTab: WalletTab) => {
    setLoading(true);
    try {
      if (activeTab === 'overview') {
        const [ov, inc] = await Promise.all([
          api.get(`/wallet/overview?range=30d${branchQs}`),
          api.get(`/loyalty/incidents?status=OPEN${branchQs}`),
        ]);
        setOverview(ov.data);
        setIncidents((inc.data?.incidents || []).filter((i: any) => String(i.kind || '').startsWith('WALLET_')));
      } else if (activeTab === 'plans') {
        const res = await api.get('/wallet/plans');
        setPlans(res.data?.plans || []);
      } else if (activeTab === 'customers') {
        const qs = new URLSearchParams();
        if (custQuery) qs.set('q', custQuery);
        if (effectiveBranchId) qs.set('branchId', effectiveBranchId);
        const qStr = qs.toString();
        const res = await api.get(`/wallet/customers${qStr ? `?${qStr}` : ''}`);
        setWalletCustomers(res.data?.wallets || []);
      } else if (activeTab === 'approvals') {
        const res = await api.get(`/wallet/approvals?status=${approvalFilter}${branchQs}`);
        setApprovals({
          refundRequests: res.data?.refundRequests || [],
          adjustmentRequests: res.data?.adjustmentRequests || [],
        });
      } else if (activeTab === 'giftcards') {
        const qs = new URLSearchParams();
        if (gcStatusFilter) qs.set('status', gcStatusFilter);
        if (effectiveBranchId) qs.set('branchId', effectiveBranchId);
        const qStr = qs.toString();
        const res = await api.get(`/giftcards${qStr ? `?${qStr}` : ''}`);
        setGiftCards(res.data?.giftCards || []);
      } else if (activeTab === 'reports') {
        const ledQs = new URLSearchParams();
        if (ledgerType) ledQs.set('type', ledgerType);
        if (effectiveBranchId) ledQs.set('branchId', effectiveBranchId);
        const ledStr = ledQs.toString();
        const [dr, led] = await Promise.all([
          api.get(`/wallet/daily-report?date=${reportDate}${branchQs}`),
          api.get(`/wallet/ledger${ledStr ? `?${ledStr}` : ''}`),
        ]);
        setDailyReport(dr.data);
        setLedgerItems(led.data?.items || []);
        setLedgerCursor(led.data?.nextCursor || null);
      } else if (activeTab === 'settings') {
        const [sRes, bRes] = await Promise.all([
          api.get('/wallet/settings'),
          embedded && clubCtx?.allowedBranches?.length
            ? Promise.resolve({ data: clubCtx.allowedBranches })
            : api.get('/branches'),
        ]);
        setSettings(sRes.data?.settings);
        setBranches(bRes.data?.branches || bRes.data || []);
      }
    } catch (e: any) {
      toast.error(e?.response?.data?.error || 'Failed to load wallet data');
    } finally {
      setLoading(false);
    }
  }, [custQuery, approvalFilter, gcStatusFilter, reportDate, ledgerType, branchQs, effectiveBranchId, embedded, clubCtx?.allowedBranches]);

  useEffect(() => {
    loadTab(tab);
  }, [tab, loadTab]);

  const livePlanSummary = useMemo(() => {
    const amt = Number(planForm.amountINR || 0);
    if (!amt) return 'Enter top-up amount';
    const bonus =
      planForm.bonusType === 'FLAT'
        ? Number(planForm.bonusINR || 0)
        : Math.round((amt * Number(planForm.bonusPercent || 0)) / 100);
    const exp = planForm.bonusExpiryDays ? `valid ${planForm.bonusExpiryDays} days` : 'using default expiry';
    return bonus > 0 ? `Add ${formatMoney(amt)}, get ${formatMoney(bonus)} bonus ${exp}` : `Add ${formatMoney(amt)}`;
  }, [planForm]);

  const savePlan = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const payload: any = {
        name: planForm.name,
        amountINR: Number(planForm.amountINR),
        bonusINR: planForm.bonusType === 'FLAT' ? Number(planForm.bonusINR || 0) : null,
        bonusPercent: planForm.bonusType === 'PERCENT' ? Number(planForm.bonusPercent || 0) : null,
        bonusExpiryDays: planForm.bonusExpiryDays ? Number(planForm.bonusExpiryDays) : null,
        minTier: planForm.minTier || null,
        perCustomerLimit: planForm.perCustomerLimit ? Number(planForm.perCustomerLimit) : null,
        badgeText: planForm.badgeText || undefined,
        isActive: Boolean(planForm.isActive),
        sortOrder: Number(planForm.sortOrder || 0),
      };
      if (editingPlan) {
        await api.put(`/wallet/plans/${editingPlan._id}`, payload);
        toast.success('Plan updated');
      } else {
        await api.post('/wallet/plans', payload);
        toast.success('Plan created');
      }
      setShowPlanModal(false);
      setEditingPlan(null);
      loadTab('plans');
    } catch (err: any) {
      toast.error(err?.response?.data?.error || 'Failed to save plan');
    }
  };

  const openCustDrawer = async (customerId: string) => {
    try {
      const res = await api.get(`/wallet/${customerId}`);
      setSelectedCustDetail(res.data);
    } catch (err: any) {
      toast.error(err?.response?.data?.error || 'Failed to load wallet detail');
    }
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!settings) return;
    try {
      setSavingSettings(true);
      const res = await api.put('/wallet/settings', {
        walletEnabled: Boolean(settings.walletEnabled),
        giftCardsEnabled: Boolean(settings.giftCardsEnabled),
        maxWalletBalanceINR: Number(settings.maxWalletBalanceINR),
        maxTopupPerTransactionINR: Number(settings.maxTopupPerTransactionINR),
        maxTopupPerDayINR: Number(settings.maxTopupPerDayINR),
        minTopupINR: Number(settings.minTopupINR),
        allowCustomTopupAmount: Boolean(settings.allowCustomTopupAmount),
        customTopupGetsBonus: Boolean(settings.customTopupGetsBonus),
        walletSpendOtpThresholdINR:
          settings.walletSpendOtpThresholdINR === '' || settings.walletSpendOtpThresholdINR === null
            ? null
            : Number(settings.walletSpendOtpThresholdINR),
        earnPointsOnWalletSpend: Boolean(settings.earnPointsOnWalletSpend),
        earnPointsOnTopup: Boolean(settings.earnPointsOnTopup),
        earnPointsOnGiftCardPurchase: Boolean(settings.earnPointsOnGiftCardPurchase),
        giftCardValidityMonths: Number(settings.giftCardValidityMonths),
        giftCardMinINR: Number(settings.giftCardMinINR),
        giftCardMaxINR: Number(settings.giftCardMaxINR),
        bonusExpiryDefaultDays:
          settings.bonusExpiryDefaultDays === '' || settings.bonusExpiryDefaultDays === null
            ? null
            : Number(settings.bonusExpiryDefaultDays),
        walletBranchRestriction: Boolean(settings.walletBranchRestriction),
        walletBranchIds: settings.walletBranchIds || [],
        refundApprovalThresholdINR: Number(settings.refundApprovalThresholdINR),
        adjustmentApprovalThresholdINR: Number(settings.adjustmentApprovalThresholdINR),
        maxManualAdjustmentINR: Number(settings.maxManualAdjustmentINR),
        maxCounterTopupPerDayINR: Number(settings.maxCounterTopupPerDayINR),
        walletTermsText: settings.walletTermsText || '',
      });
      setSettings(res.data.settings);
      if (clubCtx) {
        clubCtx.refreshClubContext().catch(() => {});
      }
      toast.success('Wallet settings saved');
    } catch (err: any) {
      toast.error(err?.response?.data?.error || 'Failed to save wallet settings');
    } finally {
      setSavingSettings(false);
    }
  };

  return (
    <div className="max-w-7xl mx-auto space-y-6">
      {!embedded && (
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h1 className="text-2xl font-black text-gray-900 flex items-center gap-2">
              <Wallet className="text-maroon" /> Store Wallet &amp; Gift Cards
            </h1>
            <p className="text-sm text-gray-500">
              Stored-value buckets (Paid / Gift / Bonus), top-up plans, gift cards, approvals &amp; reconciliation
            </p>
          </div>
        </div>
      )}

      {/* Tabs */}
      <div className="flex flex-wrap gap-1.5 border-b border-gray-200 pb-2">
        {([
          { id: 'overview', label: 'Overview', Icon: Wallet },
          { id: 'plans', label: 'Top-Up Plans', Icon: CreditCard },
          { id: 'customers', label: 'Customers', Icon: Users },
          { id: 'approvals', label: 'Approvals', Icon: ShieldCheck },
          { id: 'giftcards', label: 'Gift Cards', Icon: Gift },
          { id: 'reports', label: 'Reports & Ledger', Icon: FileText },
          { id: 'settings', label: 'Settings', Icon: Settings },
        ] as const).map(({ id, label, Icon }) => (
          <button
            key={id}
            onClick={() => setTab(id)}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-bold transition-colors ${
              tab === id ? 'bg-maroon text-white' : 'bg-white text-gray-600 border border-gray-200 hover:bg-gray-50'
            }`}
          >
            <Icon size={14} /> {label}
          </button>
        ))}
      </div>

      {loading && (
        <div className="flex items-center gap-2 text-sm text-gray-500">
          <Loader2 size={16} className="animate-spin" /> Loading…
        </div>
      )}

      {/* OVERVIEW */}
      {tab === 'overview' && overview && (
        <div className="space-y-6">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <StatCard label="Total Liability" value={formatMoney(overview.liability.totalINR)} sub={`${overview.liability.walletCount} wallets`} accent="maroon" />
            <StatCard label="Paid Balance" value={formatMoney(overview.liability.paidINR)} sub="Refundable under policy" accent="emerald" />
            <StatCard label="Gift Card Balance" value={formatMoney(overview.liability.giftINR)} sub="Non-refundable" accent="blue" />
            <StatCard label="Bonus Balance" value={formatMoney(overview.liability.bonusINR)} sub={`Expired 30d: ${formatMoney(overview.bonusExpiredINR)}`} accent="amber" />
          </div>

          <div className="grid lg:grid-cols-3 gap-4">
            <div className="bg-white rounded-xl border border-gray-200 p-4 space-y-2">
              <h3 className="text-sm font-bold text-gray-800">30d Top-Ups vs Spend</h3>
              <div className="text-xs space-y-1.5">
                <div className="flex justify-between"><span>Total Top-Ups</span><b className="text-emerald-700">{formatMoney(overview.topupsTotalINR)}</b></div>
                <div className="flex justify-between text-gray-600 pl-2"><span>Razorpay Online</span><span>{formatMoney(overview.topupsByMethod.RAZORPAY.amountINR)}</span></div>
                <div className="flex justify-between text-gray-600 pl-2"><span>Counter Cash</span><span>{formatMoney(overview.topupsByMethod.CASH.amountINR)}</span></div>
                <div className="flex justify-between text-gray-600 pl-2"><span>Counter UPI</span><span>{formatMoney(overview.topupsByMethod.UPI_COUNTER.amountINR)}</span></div>
                <div className="flex justify-between text-gray-600 pl-2"><span>Counter Card</span><span>{formatMoney(overview.topupsByMethod.CARD_COUNTER.amountINR)}</span></div>
                <div className="flex justify-between pt-2 border-t"><span>Bonus Granted</span><b>{formatMoney(overview.bonusGrantedINR)}</b></div>
                <div className="flex justify-between"><span>Wallet Spend</span><b className="text-maroon">{formatMoney(overview.spendTotalINR)}</b></div>
                <div className="flex justify-between"><span>Refunds Approved/Paid</span><span>{formatMoney(overview.refundsINR)}</span></div>
              </div>
            </div>

            <div className="bg-white rounded-xl border border-gray-200 p-4 space-y-2">
              <h3 className="text-sm font-bold text-gray-800">Gift Cards Summary</h3>
              <div className="text-xs space-y-1.5">
                <div className="flex justify-between"><span>Active Unredeemed ({overview.giftCards.activeCount})</span><b>{formatMoney(overview.giftCards.activeOutstandingINR)}</b></div>
                <div className="flex justify-between"><span>Redeemed ({overview.giftCards.redeemedCount})</span><b className="text-emerald-700">{formatMoney(overview.giftCards.redeemedINR)}</b></div>
                <div className="flex justify-between"><span>Expired Breakage</span><b className="text-gray-600">{formatMoney(overview.giftCards.expiredBreakageINR)}</b></div>
                <div className="flex justify-between"><span>Expiring in 7 days</span><b className="text-amber-700">{overview.giftCards.expiringSoonCount} cards</b></div>
              </div>
            </div>

            <div className="bg-white rounded-xl border border-gray-200 p-4 space-y-2">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-bold text-gray-800 flex items-center gap-1.5">
                  <AlertTriangle size={15} className="text-amber-600" /> Open Wallet Incidents
                </h3>
                <span className="text-xs font-black bg-red-100 text-red-700 px-2 py-0.5 rounded-full">
                  {overview.openWalletIncidents}
                </span>
              </div>
              {incidents.length === 0 ? (
                <p className="text-xs text-gray-500">All reconciled cleanly — zero open wallet incidents.</p>
              ) : (
                <div className="space-y-2 max-h-48 overflow-y-auto">
                  {incidents.map((inc) => (
                    <div key={inc._id} className="bg-red-50 border border-red-200 rounded-lg p-2 text-xs flex justify-between gap-2">
                      <div>
                        <div className="font-bold text-red-900">{inc.kind}</div>
                        <div className="text-red-800">{inc.notes}</div>
                      </div>
                      <button
                        onClick={() => { setResolveTarget(inc); setResolveNote(''); }}
                        className="px-2 py-1 bg-white border border-red-300 rounded font-bold text-red-800 shrink-0 h-fit"
                      >
                        Resolve
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* PLANS */}
      {tab === 'plans' && (
        <div className="space-y-4">
          <div className="flex justify-between items-center">
            <h2 className="font-bold text-gray-800">Top-Up Bonus Plans</h2>
            <button
              onClick={() => {
                setEditingPlan(null);
                setPlanForm({
                  name: '',
                  amountINR: 1000,
                  bonusType: 'FLAT',
                  bonusINR: 100,
                  bonusPercent: 10,
                  bonusExpiryDays: '',
                  minTier: '',
                  perCustomerLimit: '',
                  badgeText: '',
                  isActive: true,
                  sortOrder: 0,
                });
                setShowPlanModal(true);
              }}
              className="px-4 py-2 bg-maroon text-white rounded-lg text-xs font-bold flex items-center gap-1.5"
            >
              <Plus size={14} /> New Plan
            </button>
          </div>
          <div className="grid md:grid-cols-2 lg:grid-cols-3 gap-4">
            {plans.map((p) => (
              <div key={p._id} className="bg-white border border-gray-200 rounded-xl p-4 space-y-2">
                <div className="flex justify-between items-start">
                  <div>
                    <div className="font-bold text-gray-900 flex items-center gap-2">
                      {p.name}
                      {p.badgeText && <span className="text-[10px] bg-amber-100 text-amber-800 px-2 py-0.5 rounded-full">{p.badgeText}</span>}
                    </div>
                    <p className="text-xs text-emerald-700 font-semibold mt-0.5">{p.summary}</p>
                  </div>
                  <span className={`text-[10px] px-2 py-0.5 rounded-full font-bold ${p.isActive ? 'bg-green-100 text-green-700' : 'bg-gray-200 text-gray-600'}`}>
                    {p.isActive ? 'ACTIVE' : 'INACTIVE'}
                  </span>
                </div>
                <div className="flex gap-2 pt-2 border-t text-xs">
                  <button
                    onClick={() => {
                      setEditingPlan(p);
                      setPlanForm({
                        name: p.name,
                        amountINR: p.amountINR,
                        bonusType: p.bonusPercent ? 'PERCENT' : 'FLAT',
                        bonusINR: p.bonusINR ?? 0,
                        bonusPercent: p.bonusPercent ?? 0,
                        bonusExpiryDays: p.bonusExpiryDays ?? '',
                        minTier: p.minTier ?? '',
                        perCustomerLimit: p.perCustomerLimit ?? '',
                        badgeText: p.badgeText ?? '',
                        isActive: p.isActive,
                        sortOrder: p.sortOrder ?? 0,
                      });
                      setShowPlanModal(true);
                    }}
                    className="text-maroon font-semibold hover:underline"
                  >
                    Edit
                  </button>
                  <button
                    onClick={async () => {
                      await api.delete(`/wallet/plans/${p._id}`);
                      loadTab('plans');
                    }}
                    className="text-red-600 font-semibold hover:underline"
                  >
                    Delete
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* CUSTOMERS */}
      {tab === 'customers' && (
        <div className="space-y-4">
          <div className="flex gap-2">
            <input
              type="text"
              value={custQuery}
              onChange={(e) => setCustQuery(e.target.value)}
              placeholder="Search by customer name or 10-digit phone…"
              className="flex-1 max-w-md border border-gray-300 rounded-lg px-3 py-2 text-sm"
            />
            <button onClick={() => loadTab('customers')} className="px-4 py-2 bg-maroon text-white rounded-lg text-xs font-bold">
              Search
            </button>
          </div>
          <div className="bg-white rounded-xl border border-gray-200 overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-gray-50 border-b text-gray-500 uppercase">
                <tr>
                  <th className="px-4 py-3 text-left">Customer</th>
                  <th className="px-4 py-3 text-right">Paid</th>
                  <th className="px-4 py-3 text-right">Gift</th>
                  <th className="px-4 py-3 text-right">Bonus</th>
                  <th className="px-4 py-3 text-right">Available</th>
                  <th className="px-4 py-3 text-center">Status</th>
                  <th className="px-4 py-3 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {walletCustomers.map((w) => (
                  <tr key={w.walletId} className="hover:bg-gray-50">
                    <td className="px-4 py-3">
                      <div className="font-bold text-gray-900">{w.customerName}</div>
                      <div className="text-gray-500">{w.customerPhone} · {w.tier}</div>
                    </td>
                    <td className="px-4 py-3 text-right font-semibold">{formatMoney(w.paidINR)}</td>
                    <td className="px-4 py-3 text-right font-semibold">{formatMoney(w.giftINR)}</td>
                    <td className="px-4 py-3 text-right font-semibold">{formatMoney(w.bonusINR)}</td>
                    <td className="px-4 py-3 text-right font-black text-maroon">{formatMoney(w.availableINR)}</td>
                    <td className="px-4 py-3 text-center">
                      <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${w.status === 'FROZEN' ? 'bg-red-100 text-red-700' : 'bg-green-100 text-green-700'}`}>
                        {w.status}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-right">
                      <button onClick={() => openCustDrawer(w.customerId)} className="text-maroon font-bold hover:underline">
                        Manage
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* APPROVALS */}
      {tab === 'approvals' && (
        <div className="space-y-4">
          <div className="flex gap-2">
            {(['PENDING_APPROVAL', 'APPROVED', 'PAID', 'ALL'] as const).map((s) => (
              <button
                key={s}
                onClick={() => setApprovalFilter(s)}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold border ${approvalFilter === s ? 'bg-maroon text-white border-maroon' : 'bg-white text-gray-600'}`}
              >
                {s.replace('_', ' ')}
              </button>
            ))}
          </div>

          <div className="space-y-3">
            {[...approvals.refundRequests, ...approvals.adjustmentRequests].map((reqItem) => {
              const isSelf = reqItem.requestedBy?.toString() === user?.id;
              return (
                <div key={reqItem._id} className="bg-white border border-gray-200 rounded-xl p-4 flex flex-wrap justify-between items-center gap-3 text-xs">
                  <div className="space-y-1">
                    <div className="flex items-center gap-2">
                      <span className="px-2 py-0.5 rounded font-bold bg-gray-100 text-gray-800">{reqItem.kind}</span>
                      <span className="font-bold text-gray-900">{reqItem.customerName}</span>
                      <span className="text-gray-500">{formatMoney(reqItem.amountINR)} {reqItem.bucket ? `(${reqItem.bucket})` : `(${reqItem.payoutMode})`}</span>
                      <span className={`px-2 py-0.5 rounded-full font-bold text-[10px] ${
                        reqItem.status === 'PENDING_APPROVAL' ? 'bg-amber-100 text-amber-800' :
                        reqItem.status === 'APPROVED' ? 'bg-blue-100 text-blue-700' :
                        reqItem.status === 'PAID' ? 'bg-green-100 text-green-700' : 'bg-red-100 text-red-700'
                      }`}>{reqItem.status}</span>
                    </div>
                    <div className="text-gray-600">Reason: {reqItem.reason} · Requested by <b>{reqItem.requestedByName}</b></div>
                  </div>
                  <div className="flex items-center gap-2">
                    {reqItem.status === 'PENDING_APPROVAL' && (
                      <>
                        <button
                          disabled={isSelf}
                          title={isSelf ? 'You cannot approve your own request' : 'Approve'}
                          onClick={async () => {
                            try {
                              await api.post(`/wallet/approvals/${reqItem.kind}/${reqItem._id}/approve`);
                              toast.success('Approved');
                              loadTab('approvals');
                            } catch (e: any) {
                              toast.error(e?.response?.data?.error || 'Approval failed');
                            }
                          }}
                          className="px-3 py-1.5 bg-emerald-600 text-white rounded-lg font-bold disabled:opacity-40 disabled:cursor-not-allowed"
                        >
                          {isSelf ? 'Self-Approval Blocked' : 'Approve'}
                        </button>
                        <button
                          onClick={() => { setRejectModalItem({ kind: reqItem.kind, id: reqItem._id }); setRejectReason(''); }}
                          className="px-3 py-1.5 bg-red-50 text-red-700 border border-red-200 rounded-lg font-bold"
                        >
                          Reject
                        </button>
                      </>
                    )}
                    {reqItem.kind === 'REFUND' && reqItem.status === 'APPROVED' && (
                      <button
                        onClick={() => { setPayoutModalReq(reqItem); setPayoutRef(''); }}
                        className="px-3 py-1.5 bg-blue-600 text-white rounded-lg font-bold"
                      >
                        Mark Paid
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
            {approvals.refundRequests.length === 0 && approvals.adjustmentRequests.length === 0 && (
              <p className="text-sm text-gray-500">No requests matching filter.</p>
            )}
          </div>
        </div>
      )}

      {/* GIFT CARDS */}
      {tab === 'giftcards' && (
        <div className="space-y-4">
          <div className="flex flex-wrap justify-between items-center gap-2">
            <div className="flex gap-1.5">
              {['', 'ACTIVE', 'REDEEMED', 'EXPIRED', 'VOID'].map((s) => (
                <button
                  key={s || 'ALL'}
                  onClick={() => setGcStatusFilter(s)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-bold border ${gcStatusFilter === s ? 'bg-maroon text-white border-maroon' : 'bg-white text-gray-600'}`}
                >
                  {s || 'ALL'}
                </button>
              ))}
            </div>
            <button onClick={() => setShowIssueGcModal(true)} className="px-4 py-2 bg-maroon text-white rounded-lg text-xs font-bold flex items-center gap-1.5">
              <Plus size={14} /> Issue Gift Card
            </button>
          </div>
          <div className="bg-white rounded-xl border border-gray-200 overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-gray-50 border-b text-gray-500 uppercase">
                <tr>
                  <th className="px-4 py-3 text-left">Last 4</th>
                  <th className="px-4 py-3 text-left">Recipient</th>
                  <th className="px-4 py-3 text-right">Value</th>
                  <th className="px-4 py-3 text-center">Channel</th>
                  <th className="px-4 py-3 text-center">Status</th>
                  <th className="px-4 py-3 text-left">Expires</th>
                  <th className="px-4 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {giftCards.map((gc) => (
                  <tr key={gc._id}>
                    <td className="px-4 py-3 font-mono font-bold">•••• {gc.codeLast4}</td>
                    <td className="px-4 py-3">
                      <div className="font-semibold">{gc.recipientName}</div>
                      <div className="text-gray-500">{gc.recipientMaskedPhone}</div>
                    </td>
                    <td className="px-4 py-3 text-right font-bold">{formatMoney(gc.faceValueINR)}</td>
                    <td className="px-4 py-3 text-center">{gc.purchaseChannel}</td>
                    <td className="px-4 py-3 text-center font-bold">{gc.status}</td>
                    <td className="px-4 py-3">{new Date(gc.expiresAt).toLocaleDateString()}</td>
                    <td className="px-4 py-3 text-right space-x-2">
                      {(gc.status === 'ACTIVE' || gc.status === 'EXPIRED') && (
                        <button
                          onClick={async () => {
                            await api.post(`/giftcards/${gc._id}/extend`, { extendMonths: 6 });
                            toast.success('Extended expiry by 6 months');
                            loadTab('giftcards');
                          }}
                          className="text-blue-600 font-semibold hover:underline"
                        >
                          +6m
                        </button>
                      )}
                      {gc.status === 'ACTIVE' && (
                        <button
                          onClick={async () => {
                            const reason = window.prompt('Reason to void this gift card (min 5 chars):');
                            if (!reason || reason.trim().length < 5) return;
                            await api.post(`/giftcards/${gc._id}/void`, { reason });
                            toast.success('Gift card voided');
                            loadTab('giftcards');
                          }}
                          className="text-red-600 font-semibold hover:underline"
                        >
                          Void
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* REPORTS */}
      {tab === 'reports' && (
        <div className="space-y-6">
          <div className="bg-white rounded-xl border border-gray-200 p-4 space-y-4">
            <div className="flex flex-wrap justify-between items-center gap-3">
              <h3 className="font-bold text-gray-800">Daily Counter Top-Ups &amp; Day-Close Summary</h3>
              <input
                type="date"
                value={reportDate}
                onChange={(e) => setReportDate(e.target.value)}
                className="border rounded-lg px-3 py-1.5 text-sm"
              />
            </div>
            {dailyReport && (
              <>
                <div className="grid grid-cols-2 md:grid-cols-5 gap-3 text-xs">
                  <div className="p-3 bg-emerald-50 rounded-lg border border-emerald-200">
                    <div className="text-emerald-700 font-semibold">Wallet top-ups (cash)</div>
                    <div className="text-lg font-black text-emerald-900">{formatMoney(dailyReport.counterTopupsByMethod.cashINR)}</div>
                  </div>
                  <div className="p-3 bg-purple-50 rounded-lg border border-purple-200">
                    <div className="text-purple-700 font-semibold">Counter UPI</div>
                    <div className="text-lg font-black text-purple-900">{formatMoney(dailyReport.counterTopupsByMethod.upiINR)}</div>
                  </div>
                  <div className="p-3 bg-blue-50 rounded-lg border border-blue-200">
                    <div className="text-blue-700 font-semibold">Counter Card</div>
                    <div className="text-lg font-black text-blue-900">{formatMoney(dailyReport.counterTopupsByMethod.cardINR)}</div>
                  </div>
                  <div className="p-3 bg-gray-50 rounded-lg border border-gray-200">
                    <div className="text-gray-600 font-semibold">Online Razorpay</div>
                    <div className="text-lg font-black">{formatMoney(dailyReport.onlineTopupsRazorpayINR)}</div>
                  </div>
                  <div className="p-3 bg-amber-50 rounded-lg border border-amber-200">
                    <div className="text-amber-700 font-semibold">Wallet Spend / Cash Refunds</div>
                    <div className="text-lg font-black">{formatMoney(dailyReport.walletSpendINR)} / {formatMoney(dailyReport.cashRefundsPaidINR)}</div>
                  </div>
                </div>
                {dailyReport.byCashier?.length > 0 && (
                  <div className="overflow-x-auto">
                  <table className="w-full text-xs border-t pt-2">
                    <thead className="text-gray-500 uppercase">
                      <tr><th className="py-2 text-left">Cashier</th><th className="text-right">Cash</th><th className="text-right">UPI</th><th className="text-right">Card</th><th className="text-right">Total</th></tr>
                    </thead>
                    <tbody className="divide-y">
                      {dailyReport.byCashier.map((c: any) => (
                        <tr key={c.userId}><td className="py-2 font-semibold">{c.name}</td><td className="text-right">{formatMoney(c.cashINR)}</td><td className="text-right">{formatMoney(c.upiINR)}</td><td className="text-right">{formatMoney(c.cardINR)}</td><td className="text-right font-bold">{formatMoney(c.totalINR)}</td></tr>
                      ))}
                    </tbody>
                  </table>
                  </div>
                )}
              </>
            )}
          </div>

          <div className="bg-white rounded-xl border border-gray-200 p-4 space-y-3">
            <div className="flex flex-wrap justify-between items-center gap-2">
              <div className="flex items-center gap-2">
                <h3 className="font-bold text-gray-800">Immutable Ledger</h3>
                <select value={ledgerType} onChange={(e) => setLedgerType(e.target.value)} className="border rounded px-2 py-1 text-xs">
                  <option value="">All Types</option>
                  {['TOPUP', 'BONUS', 'SPEND', 'SPEND_REVERSAL', 'GIFTCARD_REDEEM', 'REFUND_PAYOUT', 'BONUS_EXPIRY', 'ADJUSTMENT'].map((t) => (
                    <option key={t} value={t}>{t}</option>
                  ))}
                </select>
              </div>
              <a
                href={`${api.defaults.baseURL}/wallet/ledger/export${ledgerType ? `?type=${ledgerType}${branchQs}` : branchParam}`}
                onClick={async (e) => {
                  e.preventDefault();
                  const qs = new URLSearchParams();
                  if (ledgerType) qs.set('type', ledgerType);
                  if (effectiveBranchId) qs.set('branchId', effectiveBranchId);
                  const qStr = qs.toString();
                  const r = await api.get(`/wallet/ledger/export${qStr ? `?${qStr}` : ''}`, { responseType: 'blob' });
                  const url = URL.createObjectURL(r.data);
                  const a = document.createElement('a');
                  a.href = url;
                  a.download = 'wallet-ledger.csv';
                  a.click();
                  URL.revokeObjectURL(url);
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 border rounded-lg text-xs font-bold text-gray-700 hover:bg-gray-50"
              >
                <Download size={14} /> Export CSV
              </a>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="bg-gray-50 border-b text-gray-500 uppercase">
                  <tr><th className="px-3 py-2 text-left">Time</th><th className="px-3 py-2 text-left">Customer</th><th className="px-3 py-2 text-left">Type</th><th className="px-3 py-2 text-right">Paid</th><th className="px-3 py-2 text-right">Gift</th><th className="px-3 py-2 text-right">Bonus</th><th className="px-3 py-2 text-right">After</th></tr>
                </thead>
                <tbody className="divide-y">
                  {ledgerItems.map((it) => (
                    <tr key={it._id}>
                      <td className="px-3 py-2 text-gray-500">{new Date(it.at).toLocaleString()}</td>
                      <td className="px-3 py-2 font-semibold">{it.customerName}</td>
                      <td className="px-3 py-2 font-mono">{it.type}</td>
                      <td className="px-3 py-2 text-right">{it.deltasINR.paid !== 0 ? formatMoney(it.deltasINR.paid) : '—'}</td>
                      <td className="px-3 py-2 text-right">{it.deltasINR.gift !== 0 ? formatMoney(it.deltasINR.gift) : '—'}</td>
                      <td className="px-3 py-2 text-right">{it.deltasINR.bonus !== 0 ? formatMoney(it.deltasINR.bonus) : '—'}</td>
                      <td className="px-3 py-2 text-right font-bold">{formatMoney(it.balancesAfterINR.total)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {ledgerCursor && (
              <button
                onClick={async () => {
                  const res = await api.get(`/wallet/ledger?cursor=${ledgerCursor}${ledgerType ? `&type=${ledgerType}` : ''}${branchQs}`);
                  setLedgerItems((prev) => [...prev, ...(res.data?.items || [])]);
                  setLedgerCursor(res.data?.nextCursor || null);
                }}
                className="text-xs font-bold text-maroon hover:underline"
              >
                Load More
              </button>
            )}
          </div>
        </div>
      )}

      {/* SETTINGS */}
      {tab === 'settings' && settings && (
        <form onSubmit={handleSaveSettings} className="bg-white rounded-xl border border-gray-200 p-6 space-y-5 text-sm">
          <div className="grid md:grid-cols-2 gap-4">
            <label className="flex items-center gap-2 font-bold">
              <input type="checkbox" checked={Boolean(settings.walletEnabled)} onChange={(e) => setSettings({ ...settings, walletEnabled: e.target.checked })} />
              Enable Store Wallet
            </label>
            <label className="flex items-center gap-2 font-bold">
              <input type="checkbox" checked={Boolean(settings.giftCardsEnabled)} onChange={(e) => setSettings({ ...settings, giftCardsEnabled: e.target.checked })} />
              Enable Gift Cards
            </label>
          </div>
          <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4 text-xs">
            {([
              ['maxWalletBalanceINR', `Max Wallet Balance (${getActiveCurrencySymbol()})`],
              ['minTopupINR', `Min Top-up (${getActiveCurrencySymbol()})`],
              ['maxTopupPerTransactionINR', `Max Top-up / Tx (${getActiveCurrencySymbol()})`],
              ['maxTopupPerDayINR', `Max Customer Top-up / Day (${getActiveCurrencySymbol()})`],
              ['maxCounterTopupPerDayINR', `Max Cashier Counter / Day (${getActiveCurrencySymbol()})`],
              ['walletSpendOtpThresholdINR', `POS OTP Threshold (${getActiveCurrencySymbol()}, blank=never)`],
              ['bonusExpiryDefaultDays', 'Default Bonus Expiry (Days, blank=never)'],
              ['giftCardValidityMonths', 'Gift Card Validity (Months, min 12)'],
              ['giftCardMinINR', `Gift Card Min (${getActiveCurrencySymbol()})`],
              ['giftCardMaxINR', `Gift Card Max (${getActiveCurrencySymbol()})`],
              ['refundApprovalThresholdINR', `Refund Approval Threshold (${getActiveCurrencySymbol()})`],
              ['adjustmentApprovalThresholdINR', `Adjustment Approval Threshold (${getActiveCurrencySymbol()})`],
              ['maxManualAdjustmentINR', `Max Manual Adjustment (${getActiveCurrencySymbol()})`],
            ] as const).map(([key, label]) => (
              <div key={key}>
                <label className="font-bold text-gray-600 block mb-1">{label}</label>
                <input
                  type="number"
                  value={settings[key] ?? ''}
                  onChange={(e) => setSettings({ ...settings, [key]: e.target.value })}
                  className="w-full border rounded-lg px-2.5 py-1.5"
                />
              </div>
            ))}
          </div>
          <div className="grid sm:grid-cols-2 gap-3 text-xs">
            <label className="flex items-center gap-2"><input type="checkbox" checked={Boolean(settings.allowCustomTopupAmount)} onChange={(e) => setSettings({ ...settings, allowCustomTopupAmount: e.target.checked })} /> Allow custom top-up amount</label>
            <label className="flex items-center gap-2"><input type="checkbox" checked={Boolean(settings.customTopupGetsBonus)} onChange={(e) => setSettings({ ...settings, customTopupGetsBonus: e.target.checked })} /> Custom top-up gets matching plan bonus</label>
            <label className="flex items-center gap-2"><input type="checkbox" checked={Boolean(settings.earnPointsOnWalletSpend)} onChange={(e) => setSettings({ ...settings, earnPointsOnWalletSpend: e.target.checked })} /> Earn loyalty points on wallet spend</label>
            <label className="flex items-center gap-2"><input type="checkbox" checked={Boolean(settings.walletBranchRestriction)} onChange={(e) => setSettings({ ...settings, walletBranchRestriction: e.target.checked })} /> Restrict wallet spending to selected branches</label>
          </div>
          {settings.walletBranchRestriction && branches.length > 0 && (
            <div className="flex flex-wrap gap-3 text-xs bg-gray-50 p-3 rounded-lg">
              {branches.map((b: any) => {
                const bid = b._id || b.id;
                const checked = (settings.walletBranchIds || []).includes(bid);
                return (
                  <label key={bid} className="flex items-center gap-1.5">
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={(e) => {
                        const prev = settings.walletBranchIds || [];
                        setSettings({
                          ...settings,
                          walletBranchIds: e.target.checked ? [...prev, bid] : prev.filter((x: string) => x !== bid),
                        });
                      }}
                    />
                    {b.name}
                  </label>
                );
              })}
            </div>
          )}
          <div>
            <label className="text-xs font-bold text-gray-600 block mb-1">Customer Wallet Terms &amp; Conditions</label>
            <textarea
              rows={3}
              value={settings.walletTermsText || ''}
              onChange={(e) => setSettings({ ...settings, walletTermsText: e.target.value })}
              className="w-full border rounded-lg p-2.5 text-xs"
            />
          </div>
          <button type="submit" disabled={savingSettings} className="px-6 py-2.5 bg-maroon text-white rounded-lg font-bold text-xs">
            {savingSettings ? 'Saving…' : 'Save Wallet Settings'}
          </button>
        </form>
      )}

      {/* CUSTOMER WALLET DETAIL DRAWER */}
      {selectedCustDetail && (
        <div className="fixed inset-0 z-50 flex justify-end bg-black/40">
          <div className="bg-white w-full max-w-lg h-full overflow-y-auto p-6 space-y-4 shadow-2xl">
            <div className="flex justify-between items-center border-b pb-3">
              <div>
                <h3 className="font-black text-lg">{selectedCustDetail.customer.name}</h3>
                <p className="text-xs text-gray-500">{selectedCustDetail.customer.phone} · {selectedCustDetail.wallet.status}</p>
              </div>
              <button onClick={() => setSelectedCustDetail(null)}><X size={20} /></button>
            </div>
            <div className="grid grid-cols-2 gap-2 text-xs">
              <div className="p-3 bg-gray-50 rounded-lg">Paid: <b>{formatMoney(selectedCustDetail.wallet.paidINR)}</b></div>
              <div className="p-3 bg-gray-50 rounded-lg">Gift: <b>{formatMoney(selectedCustDetail.wallet.giftINR)}</b></div>
              <div className="p-3 bg-gray-50 rounded-lg">Bonus: <b>{formatMoney(selectedCustDetail.wallet.bonusINR)}</b></div>
              <div className="p-3 bg-red-50 rounded-lg text-maroon">Available: <b>{formatMoney(selectedCustDetail.wallet.availableINR)}</b></div>
            </div>
            <div className="flex flex-wrap gap-2 text-xs">
              <button onClick={() => setShowAdjustModal(true)} className="px-3 py-1.5 bg-maroon text-white rounded-lg font-bold">Adjust Balance</button>
              <button onClick={() => setShowRefundModal(true)} className="px-3 py-1.5 bg-blue-600 text-white rounded-lg font-bold">Request Refund</button>
              {selectedCustDetail.wallet.status === 'ACTIVE' ? (
                <button onClick={() => setShowFreezeModal(true)} className="px-3 py-1.5 bg-red-100 text-red-700 rounded-lg font-bold inline-flex items-center gap-1"><Lock size={12} /> Freeze</button>
              ) : (
                <button
                  onClick={async () => {
                    await api.post(`/wallet/${selectedCustDetail.customer._id}/unfreeze`);
                    toast.success('Wallet unfrozen');
                    openCustDrawer(selectedCustDetail.customer._id);
                  }}
                  className="px-3 py-1.5 bg-emerald-100 text-emerald-700 rounded-lg font-bold inline-flex items-center gap-1"
                >
                  <Unlock size={12} /> Unfreeze
                </button>
              )}
            </div>
            <div>
              <h4 className="text-xs font-bold uppercase text-gray-500 mb-2">Recent Wallet Ledger</h4>
              <div className="space-y-1.5">
                {selectedCustDetail.transactions.map((t: any) => (
                  <div key={t._id} className="text-xs bg-gray-50 rounded-lg p-2 flex justify-between">
                    <div>
                      <div className="font-bold">{t.type}</div>
                      <div className="text-gray-500">{t.reason}</div>
                    </div>
                    <div className="text-right font-mono">
                      <div>P:{t.deltasINR.paid} G:{t.deltasINR.gift} B:{t.deltasINR.bonus}</div>
                      <div className="text-gray-500">Bal {formatMoney(t.totalAfterINR)}</div>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* MODALS */}
      {showPlanModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <form onSubmit={savePlan} className="bg-white rounded-2xl w-full max-w-md p-5 space-y-3 text-xs">
            <h3 className="font-bold text-base">{editingPlan ? 'Edit Plan' : 'New Top-Up Plan'}</h3>
            <div className="p-2.5 bg-emerald-50 text-emerald-800 rounded-lg font-semibold">{livePlanSummary}</div>
            <input required placeholder="Plan Name" value={planForm.name} onChange={(e) => setPlanForm({ ...planForm, name: e.target.value })} className="w-full border rounded px-3 py-2" />
            <div className="grid grid-cols-2 gap-2">
              <input type="number" required min="1" placeholder={`Top-up ${getActiveCurrencySymbol()}`} value={planForm.amountINR} onChange={(e) => setPlanForm({ ...planForm, amountINR: Number(e.target.value) })} className="border rounded px-3 py-2" />
              <select value={planForm.bonusType} onChange={(e) => setPlanForm({ ...planForm, bonusType: e.target.value })} className="border rounded px-2 py-2">
                <option value="FLAT">Flat Bonus {getActiveCurrencySymbol()}</option>
                <option value="PERCENT">Bonus %</option>
              </select>
            </div>
            <div className="grid grid-cols-2 gap-2">
              {planForm.bonusType === 'FLAT' ? (
                <input type="number" min="0" placeholder={`Bonus ${getActiveCurrencySymbol()}`} value={planForm.bonusINR} onChange={(e) => setPlanForm({ ...planForm, bonusINR: Number(e.target.value) })} className="border rounded px-3 py-2" />
              ) : (
                <input type="number" min="0" max="500" placeholder="Bonus %" value={planForm.bonusPercent} onChange={(e) => setPlanForm({ ...planForm, bonusPercent: Number(e.target.value) })} className="border rounded px-3 py-2" />
              )}
              <input type="number" min="1" placeholder="Bonus Expiry Days" value={planForm.bonusExpiryDays} onChange={(e) => setPlanForm({ ...planForm, bonusExpiryDays: e.target.value })} className="border rounded px-3 py-2" />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <input placeholder="Badge (e.g. Popular)" value={planForm.badgeText} onChange={(e) => setPlanForm({ ...planForm, badgeText: e.target.value })} className="border rounded px-3 py-2" />
              <input type="number" min="1" placeholder="Per-customer limit" value={planForm.perCustomerLimit} onChange={(e) => setPlanForm({ ...planForm, perCustomerLimit: e.target.value })} className="border rounded px-3 py-2" />
            </div>
            <div className="flex gap-2 pt-2">
              <button type="button" onClick={() => setShowPlanModal(false)} className="flex-1 py-2 border rounded-lg">Cancel</button>
              <button type="submit" className="flex-1 py-2 bg-maroon text-white rounded-lg font-bold">Save Plan</button>
            </div>
          </form>
        </div>
      )}

      {showIssueGcModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              try {
                const res = await api.post('/giftcards/issue', {
                  amountINR: Number(gcForm.amountINR),
                  recipient: { name: gcForm.recipientName, phone: gcForm.recipientPhone, message: gcForm.message || undefined },
                  paymentMode: gcForm.paymentMode,
                  ...(gcForm.paymentRef ? { paymentRef: gcForm.paymentRef } : {}),
                  idempotencyKey: `gc_issue_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
                });
                setShowIssueGcModal(false);
                if (res.data?.code) setIssuedCodeModal(res.data.code);
                loadTab('giftcards');
              } catch (err: any) {
                toast.error(err?.response?.data?.error || 'Failed to issue gift card');
              }
            }}
            className="bg-white rounded-2xl w-full max-w-md p-5 space-y-3 text-xs"
          >
            <h3 className="font-bold text-base">Issue Gift Card</h3>
            <input type="number" required min="1" placeholder={`Amount ${getActiveCurrencySymbol()}`} value={gcForm.amountINR} onChange={(e) => setGcForm({ ...gcForm, amountINR: Number(e.target.value) })} className="w-full border rounded px-3 py-2" />
            <input required placeholder="Recipient Name" value={gcForm.recipientName} onChange={(e) => setGcForm({ ...gcForm, recipientName: e.target.value })} className="w-full border rounded px-3 py-2" />
            <input required pattern="^(?:\+?[1-9]\d{6,14}|[6-9]\d{9})$" placeholder="Recipient Phone (e.g. +14155550192 or 10 digits)" value={gcForm.recipientPhone} onChange={(e) => setGcForm({ ...gcForm, recipientPhone: e.target.value })} className="w-full border rounded px-3 py-2" />
            <input placeholder="Gift Message (optional)" value={gcForm.message} onChange={(e) => setGcForm({ ...gcForm, message: e.target.value })} className="w-full border rounded px-3 py-2" />
            <select value={gcForm.paymentMode} onChange={(e) => setGcForm({ ...gcForm, paymentMode: e.target.value as any })} className="w-full border rounded px-3 py-2">
              <option value="CASH">Cash</option><option value="UPI">UPI</option><option value="CARD">Card</option><option value="COMPLIMENTARY">Complimentary</option>
            </select>
            {(gcForm.paymentMode === 'UPI' || gcForm.paymentMode === 'CARD') && (
              <input required placeholder="Payment Reference *" value={gcForm.paymentRef} onChange={(e) => setGcForm({ ...gcForm, paymentRef: e.target.value })} className="w-full border rounded px-3 py-2" />
            )}
            <div className="flex gap-2 pt-2">
              <button type="button" onClick={() => setShowIssueGcModal(false)} className="flex-1 py-2 border rounded-lg">Cancel</button>
              <button type="submit" className="flex-1 py-2 bg-maroon text-white rounded-lg font-bold">Issue Card</button>
            </div>
          </form>
        </div>
      )}

      {issuedCodeModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="bg-white rounded-2xl w-full max-w-sm p-6 text-center space-y-4">
            <h3 className="font-black text-lg text-emerald-700">Gift Card Issued</h3>
            <p className="text-xs text-gray-500">Copy this code now — for security, it will never be shown again.</p>
            <div className="p-3 bg-gray-100 rounded-xl font-mono text-lg font-black tracking-wider">{issuedCodeModal}</div>
            <div className="flex gap-2">
              <button
                onClick={() => { navigator.clipboard.writeText(issuedCodeModal); setCopiedCode(true); setTimeout(() => setCopiedCode(false), 1500); }}
                className="flex-1 py-2 border rounded-lg text-xs font-bold flex items-center justify-center gap-1"
              >
                {copiedCode ? <Check size={14} /> : <Copy size={14} />} {copiedCode ? 'Copied' : 'Copy Code'}
              </button>
              <button onClick={() => setIssuedCodeModal(null)} className="flex-1 py-2 bg-maroon text-white rounded-lg text-xs font-bold">Done</button>
            </div>
          </div>
        </div>
      )}

      {showFreezeModal && selectedCustDetail && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="bg-white rounded-xl w-full max-w-sm p-5 space-y-3 text-xs">
            <h3 className="font-bold text-base">Freeze Wallet</h3>
            <textarea rows={3} placeholder="Reason (min 5 chars)" value={freezeReason} onChange={(e) => setFreezeReason(e.target.value)} className="w-full border rounded p-2" />
            <div className="flex gap-2">
              <button onClick={() => setShowFreezeModal(false)} className="flex-1 py-2 border rounded">Cancel</button>
              <button
                onClick={async () => {
                  await api.post(`/wallet/${selectedCustDetail.customer._id}/freeze`, { reason: freezeReason });
                  setShowFreezeModal(false);
                  toast.success('Wallet frozen');
                  openCustDrawer(selectedCustDetail.customer._id);
                }}
                className="flex-1 py-2 bg-red-600 text-white rounded font-bold"
              >
                Freeze
              </button>
            </div>
          </div>
        </div>
      )}

      {showAdjustModal && selectedCustDetail && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="bg-white rounded-xl w-full max-w-sm p-5 space-y-3 text-xs">
            <h3 className="font-bold text-base">Adjust Wallet Balance</h3>
            <select value={adjForm.bucket} onChange={(e) => setAdjForm({ ...adjForm, bucket: e.target.value as any })} className="w-full border rounded p-2">
              <option value="BONUS">BONUS</option><option value="GIFT">GIFT</option><option value="PAID">PAID</option>
            </select>
            <input type="number" placeholder={`Signed amount ${getActiveCurrencySymbol()} (e.g. 200 or -50)`} value={adjForm.amountINR} onChange={(e) => setAdjForm({ ...adjForm, amountINR: e.target.value })} className="w-full border rounded p-2" />
            <input placeholder="Reason (min 5 chars)" value={adjForm.reason} onChange={(e) => setAdjForm({ ...adjForm, reason: e.target.value })} className="w-full border rounded p-2" />
            <div className="flex gap-2">
              <button onClick={() => setShowAdjustModal(false)} className="flex-1 py-2 border rounded">Cancel</button>
              <button
                onClick={async () => {
                  try {
                    const r = await api.post(`/wallet/${selectedCustDetail.customer._id}/adjust`, {
                      bucket: adjForm.bucket,
                      amountINR: Number(adjForm.amountINR),
                      reason: adjForm.reason,
                      idempotencyKey: `adj_${Date.now()}`,
                    });
                    setShowAdjustModal(false);
                    toast.success(r.data.requiresApproval ? 'Submitted for second approver' : 'Adjustment applied');
                    openCustDrawer(selectedCustDetail.customer._id);
                  } catch (e: any) { toast.error(e?.response?.data?.error || 'Failed'); }
                }}
                className="flex-1 py-2 bg-maroon text-white rounded font-bold"
              >
                Submit
              </button>
            </div>
          </div>
        </div>
      )}

      {showRefundModal && selectedCustDetail && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="bg-white rounded-xl w-full max-w-sm p-5 space-y-3 text-xs">
            <h3 className="font-bold text-base">Request Refund Payout (Paid max {formatMoney(selectedCustDetail.wallet.paidINR)})</h3>
            <input type="number" min="1" max={selectedCustDetail.wallet.paidINR} placeholder={`Amount ${getActiveCurrencySymbol()}`} value={refundForm.amountINR} onChange={(e) => setRefundForm({ ...refundForm, amountINR: e.target.value })} className="w-full border rounded p-2" />
            <select value={refundForm.payoutMode} onChange={(e) => setRefundForm({ ...refundForm, payoutMode: e.target.value as any })} className="w-full border rounded p-2">
              <option value="CASH">Cash Payout</option><option value="UPI_MANUAL">UPI Manual</option><option value="BANK_MANUAL">Bank Transfer</option>
            </select>
            <input placeholder="Reason (min 5 chars)" value={refundForm.reason} onChange={(e) => setRefundForm({ ...refundForm, reason: e.target.value })} className="w-full border rounded p-2" />
            <div className="flex gap-2">
              <button onClick={() => setShowRefundModal(false)} className="flex-1 py-2 border rounded">Cancel</button>
              <button
                onClick={async () => {
                  try {
                    const r = await api.post(`/wallet/${selectedCustDetail.customer._id}/refund-requests`, {
                      amountINR: Number(refundForm.amountINR),
                      payoutMode: refundForm.payoutMode,
                      reason: refundForm.reason,
                      idempotencyKey: `ref_${Date.now()}`,
                    });
                    setShowRefundModal(false);
                    toast.success(r.data.requiresApproval ? 'Refund pending second approver' : 'Refund approved');
                    openCustDrawer(selectedCustDetail.customer._id);
                  } catch (e: any) { toast.error(e?.response?.data?.error || 'Failed'); }
                }}
                className="flex-1 py-2 bg-blue-600 text-white rounded font-bold"
              >
                Submit
              </button>
            </div>
          </div>
        </div>
      )}

      {payoutModalReq && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="bg-white rounded-xl w-full max-w-sm p-5 space-y-3 text-xs">
            <h3 className="font-bold text-base">Mark Refund Paid</h3>
            <input placeholder="Payout Ref / Voucher No *" value={payoutRef} onChange={(e) => setPayoutRef(e.target.value)} className="w-full border rounded p-2" />
            <div className="flex gap-2">
              <button onClick={() => setPayoutModalReq(null)} className="flex-1 py-2 border rounded">Cancel</button>
              <button
                onClick={async () => {
                  await api.post(`/wallet/refund-requests/${payoutModalReq._id}/mark-paid`, { payoutRef });
                  setPayoutModalReq(null);
                  loadTab('approvals');
                }}
                className="flex-1 py-2 bg-emerald-600 text-white rounded font-bold"
              >
                Confirm Paid
              </button>
            </div>
          </div>
        </div>
      )}

      {rejectModalItem && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="bg-white rounded-xl w-full max-w-sm p-5 space-y-3 text-xs">
            <h3 className="font-bold text-base">Reject Request</h3>
            <input placeholder="Rejection reason (min 5 chars)" value={rejectReason} onChange={(e) => setRejectReason(e.target.value)} className="w-full border rounded p-2" />
            <div className="flex gap-2">
              <button onClick={() => setRejectModalItem(null)} className="flex-1 py-2 border rounded">Cancel</button>
              <button
                onClick={async () => {
                  await api.post(`/wallet/approvals/${rejectModalItem.kind}/${rejectModalItem.id}/reject`, { reason: rejectReason });
                  setRejectModalItem(null);
                  loadTab('approvals');
                }}
                className="flex-1 py-2 bg-red-600 text-white rounded font-bold"
              >
                Reject
              </button>
            </div>
          </div>
        </div>
      )}

      {resolveTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="bg-white rounded-xl w-full max-w-sm p-5 space-y-3 text-xs">
            <h3 className="font-bold text-base">Resolve Incident</h3>
            <select value={resolveAction} onChange={(e) => setResolveAction(e.target.value as any)} className="w-full border rounded p-2">
              <option value="WRITTEN_OFF">WRITTEN_OFF</option>
              <option value="RECOVERED">RECOVERED</option>
            </select>
            <textarea rows={2} placeholder="Resolution note (min 5 chars)" value={resolveNote} onChange={(e) => setResolveNote(e.target.value)} className="w-full border rounded p-2" />
            <div className="flex gap-2">
              <button onClick={() => setResolveTarget(null)} className="flex-1 py-2 border rounded">Cancel</button>
              <button
                onClick={async () => {
                  await api.post(`/loyalty/incidents/${resolveTarget._id}/resolve`, { action: resolveAction, resolutionNote: resolveNote });
                  setResolveTarget(null);
                  loadTab('overview');
                }}
                className="flex-1 py-2 bg-maroon text-white rounded font-bold"
              >
                Resolve
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function StatCard({ label, value, sub, accent }: { label: string; value: string; sub: string; accent: string }) {
  return (
    <div className="bg-white rounded-xl border border-gray-200 p-4">
      <div className="text-xs font-semibold text-gray-500">{label}</div>
      <div className={`text-2xl font-black mt-1 ${accent === 'maroon' ? 'text-maroon' : accent === 'emerald' ? 'text-emerald-700' : accent === 'blue' ? 'text-blue-700' : 'text-amber-700'}`}>{value}</div>
      <div className="text-[11px] text-gray-400 mt-0.5">{sub}</div>
    </div>
  );
}
