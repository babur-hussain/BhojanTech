import React, { useEffect, useState } from 'react';
import {
  Gift,
  Award,
  Stamp,
  Ticket,
  BarChart3,
  Plus,
  Edit3,
  Trash2,
  X,
  Ban,
  Play,
  CheckCircle2,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { api } from '../utils/api';
import { useLoyaltyClubOptional } from '../components/loyaltyClub/LoyaltyClubContext';
import { formatMoney, getActiveCurrencySymbol } from '../utils/format';

type TabKey = 'overview' | 'catalogue' | 'stamps' | 'milestones' | 'vouchers';
const VALID_TABS: TabKey[] = ['overview', 'catalogue', 'stamps', 'milestones', 'vouchers'];

export default function RewardsPage({
  embedded = false,
  branchId: propBranchId,
}: {
  embedded?: boolean;
  branchId?: string;
} = {}) {
  const clubCtx = useLoyaltyClubOptional();
  const effectiveBranchId = propBranchId ?? (embedded && clubCtx ? clubCtx.selectedBranchId : undefined);
  const branchQs =
    effectiveBranchId && effectiveBranchId !== 'ALL'
      ? `&branchId=${encodeURIComponent(effectiveBranchId)}`
      : effectiveBranchId === 'ALL'
      ? '&branchId=ALL'
      : '';

  const [localTab, setLocalTab] = useState<TabKey>('overview');
  const activeTab: TabKey =
    embedded && clubCtx?.activeSubtab && VALID_TABS.includes(clubCtx.activeSubtab as TabKey)
      ? (clubCtx.activeSubtab as TabKey)
      : localTab;
  const setActiveTab = (next: TabKey) => {
    setLocalTab(next);
    if (embedded && clubCtx) clubCtx.setSubtab(next);
  };
  const [toast, setToast] = useState<{ type: 'success' | 'error'; msg: string } | null>(null);
  const [range, setRange] = useState<'7d' | '30d' | '90d'>('30d');
  const [overview, setOverview] = useState<any>(null);
  const [rewards, setRewards] = useState<any[]>([]);
  const [stampPrograms, setStampPrograms] = useState<any[]>([]);
  const [milestones, setMilestones] = useState<any[]>([]);
  const [vouchers, setVouchers] = useState<any[]>([]);
  const [vouchersNextCursor, setVouchersNextCursor] = useState<string | null>(null);
  const [voucherStatusFilter, setVoucherStatusFilter] = useState('');
  const [voucherSearch, setVoucherSearch] = useState('');
  const [menuItems, setMenuItems] = useState<any[]>([]);
  const [categories, setCategories] = useState<any[]>([]);

  // Catalogue modal
  const [showRewardModal, setShowRewardModal] = useState(false);
  const [editingRewardId, setEditingRewardId] = useState<string | null>(null);
  const [rewardForm, setRewardForm] = useState<any>({
    name: '',
    description: '',
    costPoints: 250,
    minTier: '',
    sortOrder: 0,
    isActive: true,
    stockTotal: '',
    perCustomerLimit: '',
    perCustomerCooldownDays: 0,
    voucherValidityDays: 30,
    termsText: '',
    template: {
      kind: 'FREE_ITEM',
      freeItem: { menuItemId: '', quantity: 1 },
      value: 100,
      maxDiscountINR: '',
      applicability: { categoryIds: [], menuItemIds: [] },
      conditions: { minBillINR: '' },
    },
  });

  // Stamp modal
  const [showStampModal, setShowStampModal] = useState(false);
  const [editingStampId, setEditingStampId] = useState<string | null>(null);
  const [stampForm, setStampForm] = useState<any>({
    name: '',
    isActive: true,
    stampsRequired: 5,
    earnMode: 'PER_VISIT',
    minBillINR: '',
    maxStampsPerOrder: 1,
    maxStampsPerDay: 1,
    cardExpiryDays: '',
    expiryBasis: 'LAST_STAMP',
    carryOverExtraStamps: true,
    voucherValidityDays: 30,
    artwork: { emoji: '☕' },
    qualifying: { categoryIds: [], menuItemIds: [] },
    rewardTemplate: {
      name: 'Free Coffee',
      kind: 'FLAT',
      freeItem: { menuItemId: '', quantity: 1 },
      value: 150,
      maxDiscountINR: '',
    },
  });

  // Milestone modal
  const [showMilestoneModal, setShowMilestoneModal] = useState(false);
  const [editingMilestoneId, setEditingMilestoneId] = useState<string | null>(null);
  const [milestoneForm, setMilestoneForm] = useState<any>({
    name: '',
    isActive: true,
    trigger: {
      type: 'VISIT_COUNT',
      threshold: 5,
      tier: 'GOLD',
      repeat: 'ONCE',
      birthdayWindow: 'DAY',
    },
    grant: {
      type: 'BONUS_POINTS',
      points: 200,
      voucherValidityDays: 30,
      rewardTemplate: {
        name: 'Milestone Gift',
        kind: 'FLAT',
        value: 100,
        freeItem: { menuItemId: '', quantity: 1 },
      },
    },
  });
  const [backfillPreview, setBackfillPreview] = useState<{
    milestone: any;
    result: { matchedCount: number; alreadyGrantedCount: number; grantedCount: number };
  } | null>(null);

  // Void voucher modal
  const [voidTarget, setVoidTarget] = useState<any>(null);
  const [voidReason, setVoidReason] = useState('');
  const [voidRefund, setVoidRefund] = useState(true);

  const showToast = (msg: string, type: 'success' | 'error' = 'success') => {
    setToast({ msg, type });
    setTimeout(() => setToast(null), 3500);
  };

  const loadCatalogs = async () => {
    try {
      const [miRes, catRes] = await Promise.all([
        api.get('/menu/items').catch(() => ({ data: [] })),
        api.get('/menu/categories').catch(() => ({ data: [] })),
      ]);
      setMenuItems(Array.isArray(miRes.data) ? miRes.data : miRes.data?.items || []);
      setCategories(Array.isArray(catRes.data) ? catRes.data : catRes.data?.categories || []);
    } catch {
      // ignore
    }
  };

  const loadOverview = async () => {
    try {
      const res = await api.get(`/rewards/overview?range=${range}${branchQs}`);
      setOverview(res.data);
    } catch {
      // ignore
    }
  };

  const loadRewards = async () => {
    try {
      const res = await api.get('/rewards');
      setRewards(res.data.rewards || []);
    } catch {
      // ignore
    }
  };

  const loadStamps = async () => {
    try {
      const res = await api.get('/stamp-programs');
      setStampPrograms(res.data.programs || []);
    } catch {
      // ignore
    }
  };

  const loadMilestones = async () => {
    try {
      const res = await api.get('/milestones');
      setMilestones(res.data.milestones || []);
    } catch {
      // ignore
    }
  };

  const loadVouchers = async (cursor?: string) => {
    try {
      const qs = new URLSearchParams();
      if (voucherStatusFilter) qs.set('status', voucherStatusFilter);
      if (voucherSearch.trim()) qs.set('customer', voucherSearch.trim());
      if (effectiveBranchId) qs.set('branchId', effectiveBranchId);
      if (cursor) qs.set('cursor', cursor);
      const res = await api.get(`/vouchers?${qs.toString()}`);
      if (cursor) {
        setVouchers((prev) => [...prev, ...(res.data.vouchers || [])]);
      } else {
        setVouchers(res.data.vouchers || []);
      }
      setVouchersNextCursor(res.data.nextCursor || null);
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    loadCatalogs();
    loadOverview();
    loadRewards();
    loadStamps();
    loadMilestones();
  }, []);

  useEffect(() => {
    loadOverview();
  }, [range, branchQs]);

  useEffect(() => {
    if (activeTab === 'vouchers') {
      loadVouchers();
    }
  }, [activeTab, voucherStatusFilter, effectiveBranchId]);

  const handleSaveReward = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!rewardForm.name.trim()) return showToast('Reward name is required', 'error');
    if (Number(rewardForm.costPoints) < 1) return showToast('Cost points must be > 0', 'error');
    if (rewardForm.template.kind === 'FREE_ITEM' && !rewardForm.template.freeItem?.menuItemId) {
      return showToast('Please choose a menu item for Free Item reward', 'error');
    }

    const payload: any = {
      name: rewardForm.name.trim(),
      description: rewardForm.description || undefined,
      costPoints: Number(rewardForm.costPoints),
      minTier: rewardForm.minTier || null,
      sortOrder: Number(rewardForm.sortOrder || 0),
      isActive: Boolean(rewardForm.isActive),
      stockTotal: rewardForm.stockTotal ? Number(rewardForm.stockTotal) : null,
      perCustomerLimit: rewardForm.perCustomerLimit ? Number(rewardForm.perCustomerLimit) : null,
      perCustomerCooldownDays: Number(rewardForm.perCustomerCooldownDays || 0),
      voucherValidityDays: Number(rewardForm.voucherValidityDays || 30),
      termsText: rewardForm.termsText || undefined,
      template: {
        kind: rewardForm.template.kind,
        ...(rewardForm.template.kind === 'FREE_ITEM'
          ? {
              freeItem: {
                menuItemId: rewardForm.template.freeItem.menuItemId,
                quantity: Number(rewardForm.template.freeItem.quantity || 1),
              },
              value: 0,
            }
          : {
              value: Number(rewardForm.template.value || 0),
              ...(rewardForm.template.maxDiscountINR
                ? { maxDiscountINR: Number(rewardForm.template.maxDiscountINR) }
                : {}),
            }),
        applicability: rewardForm.template.applicability || { categoryIds: [], menuItemIds: [] },
        conditions: {
          minBillINR: rewardForm.template.conditions?.minBillINR
            ? Number(rewardForm.template.conditions.minBillINR)
            : null,
        },
      },
    };

    try {
      if (editingRewardId) {
        await api.put(`/rewards/${editingRewardId}`, payload);
        showToast('Reward updated');
      } else {
        await api.post('/rewards', payload);
        showToast('Reward created');
      }
      setShowRewardModal(false);
      setEditingRewardId(null);
      loadRewards();
    } catch (err: any) {
      showToast(err?.response?.data?.error || 'Failed to save reward', 'error');
    }
  };

  const handleSaveStamp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!stampForm.name.trim()) return showToast('Program name required', 'error');
    if (!stampForm.rewardTemplate?.name?.trim()) return showToast('Reward title required', 'error');

    const payload: any = {
      name: stampForm.name.trim(),
      isActive: Boolean(stampForm.isActive),
      stampsRequired: Number(stampForm.stampsRequired),
      earnMode: stampForm.earnMode,
      minBillINR: stampForm.minBillINR ? Number(stampForm.minBillINR) : null,
      maxStampsPerOrder: Number(stampForm.maxStampsPerOrder || 1),
      maxStampsPerDay: stampForm.maxStampsPerDay ? Number(stampForm.maxStampsPerDay) : null,
      cardExpiryDays: stampForm.cardExpiryDays ? Number(stampForm.cardExpiryDays) : null,
      expiryBasis: stampForm.expiryBasis,
      carryOverExtraStamps: Boolean(stampForm.carryOverExtraStamps),
      voucherValidityDays: Number(stampForm.voucherValidityDays || 30),
      artwork: { emoji: stampForm.artwork?.emoji || '☕' },
      qualifying: stampForm.qualifying || { categoryIds: [], menuItemIds: [] },
      rewardTemplate: {
        name: stampForm.rewardTemplate.name.trim(),
        kind: stampForm.rewardTemplate.kind,
        ...(stampForm.rewardTemplate.kind === 'FREE_ITEM'
          ? {
              freeItem: {
                menuItemId: stampForm.rewardTemplate.freeItem?.menuItemId,
                quantity: Number(stampForm.rewardTemplate.freeItem?.quantity || 1),
              },
              value: 0,
            }
          : { value: Number(stampForm.rewardTemplate.value || 0) }),
      },
    };

    try {
      if (editingStampId) {
        await api.put(`/stamp-programs/${editingStampId}`, payload);
        showToast('Stamp program updated');
      } else {
        await api.post('/stamp-programs', payload);
        showToast('Stamp program created');
      }
      setShowStampModal(false);
      setEditingStampId(null);
      loadStamps();
    } catch (err: any) {
      showToast(err?.response?.data?.error || 'Failed to save stamp program', 'error');
    }
  };

  const handleSaveMilestone = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!milestoneForm.name.trim()) return showToast('Milestone name required', 'error');
    const payload: any = {
      name: milestoneForm.name.trim(),
      isActive: Boolean(milestoneForm.isActive),
      trigger: {
        type: milestoneForm.trigger.type,
        threshold:
          milestoneForm.trigger.type === 'VISIT_COUNT' || milestoneForm.trigger.type === 'LIFETIME_SPEND'
            ? Number(milestoneForm.trigger.threshold)
            : null,
        tier: milestoneForm.trigger.type === 'TIER_REACHED' ? milestoneForm.trigger.tier : null,
        repeat: milestoneForm.trigger.repeat,
        birthdayWindow: milestoneForm.trigger.birthdayWindow,
      },
      grant: {
        type: milestoneForm.grant.type,
        ...(milestoneForm.grant.type === 'BONUS_POINTS'
          ? { points: Number(milestoneForm.grant.points) }
          : {
              voucherValidityDays: Number(milestoneForm.grant.voucherValidityDays || 30),
              rewardTemplate: {
                name: milestoneForm.grant.rewardTemplate.name.trim(),
                kind: milestoneForm.grant.rewardTemplate.kind,
                ...(milestoneForm.grant.rewardTemplate.kind === 'FREE_ITEM'
                  ? {
                      freeItem: {
                        menuItemId: milestoneForm.grant.rewardTemplate.freeItem?.menuItemId,
                        quantity: Number(milestoneForm.grant.rewardTemplate.freeItem?.quantity || 1),
                      },
                      value: 0,
                    }
                  : { value: Number(milestoneForm.grant.rewardTemplate.value || 0) }),
              },
            }),
      },
    };
    try {
      if (editingMilestoneId) {
        await api.put(`/milestones/${editingMilestoneId}`, payload);
        showToast('Milestone updated');
      } else {
        await api.post('/milestones', payload);
        showToast('Milestone created');
      }
      setShowMilestoneModal(false);
      setEditingMilestoneId(null);
      loadMilestones();
    } catch (err: any) {
      showToast(err?.response?.data?.error || 'Failed to save milestone', 'error');
    }
  };

  const handleBackfillDryRun = async (m: any) => {
    try {
      const res = await api.post(`/milestones/${m._id}/backfill`, { dryRun: true });
      setBackfillPreview({ milestone: m, result: res.data });
    } catch (err: any) {
      showToast(err?.response?.data?.error || 'Backfill dry run failed', 'error');
    }
  };

  const handleBackfillApply = async () => {
    if (!backfillPreview) return;
    try {
      const res = await api.post(`/milestones/${backfillPreview.milestone._id}/backfill`, { dryRun: false });
      showToast(`Granted ${res.data.grantedCount} historical milestone(s)`);
      setBackfillPreview(null);
    } catch (err: any) {
      showToast(err?.response?.data?.error || 'Backfill apply failed', 'error');
    }
  };

  const handleVoidVoucher = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!voidTarget) return;
    if (voidReason.trim().length < 5) {
      return showToast('Reason must be at least 5 characters', 'error');
    }
    try {
      await api.post(`/vouchers/${voidTarget._id}/void`, {
        reason: voidReason.trim(),
        refundPoints: voidRefund,
      });
      showToast('Voucher voided');
      setVoidTarget(null);
      setVoidReason('');
      loadVouchers();
    } catch (err: any) {
      showToast(err?.response?.data?.error || 'Void failed', 'error');
    }
  };

  return (
    <div className={embedded ? 'space-y-6' : 'p-6 max-w-7xl mx-auto space-y-6'}>
      {toast && (
        <div
          className={`fixed top-5 right-5 z-50 px-4 py-3 rounded-xl text-sm font-bold text-white shadow-xl ${
            toast.type === 'success' ? 'bg-green-600' : 'bg-red-600'
          }`}
        >
          {toast.msg}
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-4">
        {!embedded && (
          <div>
            <h1 className="text-2xl font-black text-gray-900">Rewards, Stamp Cards &amp; Milestones</h1>
            <p className="text-sm text-gray-500">
              Configure redeemable rewards, stamp punch cards, automated milestones, and inspect vouchers.
            </p>
          </div>
        )}

        <div className="flex flex-wrap gap-1.5 bg-gray-100 p-1 rounded-xl">
          {(
            [
              { id: 'overview', label: 'Overview', icon: BarChart3 },
              { id: 'catalogue', label: 'Catalogue', icon: Gift },
              { id: 'stamps', label: 'Stamp Programs', icon: Stamp },
              { id: 'milestones', label: 'Milestones', icon: Award },
              { id: 'vouchers', label: 'Vouchers', icon: Ticket },
            ] as const
          ).map((t) => {
            const Icon = t.icon;
            return (
              <button
                key={t.id}
                onClick={() => setActiveTab(t.id)}
                className={`flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-bold transition ${
                  activeTab === t.id ? 'bg-white text-maroon shadow-sm' : 'text-gray-600 hover:text-gray-900'
                }`}
              >
                <Icon size={15} />
                {t.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* OVERVIEW */}
      {activeTab === 'overview' && (
        <div className="space-y-6">
          <div className="flex justify-end gap-2">
            {(['7d', '30d', '90d'] as const).map((r) => (
              <button
                key={r}
                onClick={() => setRange(r)}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold border ${
                  range === r ? 'bg-maroon text-white border-maroon' : 'bg-white text-gray-600'
                }`}
              >
                Last {r.replace('d', 'd')}
              </button>
            ))}
          </div>

          {overview && (
            <>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
                <div className="bg-white border rounded-xl p-4">
                  <p className="text-xs text-gray-500 font-semibold">Reward Claims</p>
                  <p className="text-2xl font-black text-maroon mt-1">{overview.claimsCount}</p>
                  <p className="text-xs text-gray-400 mt-1">{overview.pointsSpentOnRewards?.toLocaleString()} pts spent</p>
                </div>
                <div className="bg-white border rounded-xl p-4">
                  <p className="text-xs text-gray-500 font-semibold">Vouchers Issued</p>
                  <p className="text-2xl font-black text-gray-900 mt-1">{overview.vouchersIssued}</p>
                  <p className="text-xs text-gray-400 mt-1">
                    Used {overview.vouchersByStatus?.USED || 0} · Exp {overview.vouchersByStatus?.EXPIRED || 0} · Void {overview.vouchersByStatus?.VOID || 0}
                  </p>
                </div>
                <div className="bg-white border rounded-xl p-4">
                  <p className="text-xs text-gray-500 font-semibold">Unused Liability (Est.)</p>
                  <p className="text-2xl font-black text-amber-600 mt-1">
                    {formatMoney(overview.estimatedUnusedLiabilityINR || 0)}
                  </p>
                  <p className="text-xs text-gray-400 mt-1">{overview.activeUnusedVoucherCount} active vouchers</p>
                </div>
                <div className="bg-white border rounded-xl p-4">
                  <p className="text-xs text-gray-500 font-semibold">Stamp Cards</p>
                  <p className="text-2xl font-black text-emerald-700 mt-1">
                    {overview.stampCardsCompleted} / {overview.stampCardsStarted}
                  </p>
                  <p className="text-xs text-gray-400 mt-1">Completion Rate: {overview.stampCompletionRate}%</p>
                </div>
                <div className="bg-white border rounded-xl p-4">
                  <p className="text-xs text-gray-500 font-semibold">Top Reward</p>
                  <p className="text-base font-black text-gray-900 mt-1 truncate">
                    {overview.topRewards?.[0]?.name || '—'}
                  </p>
                  <p className="text-xs text-gray-400 mt-1">
                    {overview.topRewards?.[0] ? `${overview.topRewards[0].claims} claims` : 'No claims yet'}
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                <div className="bg-white border rounded-xl p-5">
                  <h3 className="text-sm font-bold text-gray-900 mb-3">Milestone Grants by Type</h3>
                  <div className="h-56">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={overview.milestoneGrantsByType || []}>
                        <CartesianGrid strokeDasharray="3 3" stroke="#f0f0f0" />
                        <XAxis dataKey="type" tick={{ fontSize: 11 }} />
                        <YAxis tick={{ fontSize: 11 }} />
                        <Tooltip />
                        <Bar dataKey="count" fill="#800000" radius={[6, 6, 0, 0]} isAnimationActive={false} />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                </div>
                <div className="bg-white border rounded-xl p-5">
                  <h3 className="text-sm font-bold text-gray-900 mb-3">Top Redeemed Rewards</h3>
                  {overview.topRewards?.length === 0 ? (
                    <p className="text-sm text-gray-400">No reward claims in this period.</p>
                  ) : (
                    <div className="space-y-2">
                      {overview.topRewards.map((tr: any, i: number) => (
                        <div key={i} className="flex justify-between items-center text-sm bg-gray-50 px-3 py-2 rounded-lg">
                          <span className="font-semibold text-gray-800">{tr.name}</span>
                          <span className="font-bold text-maroon">
                            {tr.claims} claims ({tr.pointsSpent} pts)
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </>
          )}
        </div>
      )}

      {/* CATALOGUE */}
      {activeTab === 'catalogue' && (
        <div className="space-y-4">
          <div className="flex justify-between items-center">
            <h2 className="text-base font-bold text-gray-900">Rewards Catalogue ({rewards.length})</h2>
            <button
              onClick={() => {
                setEditingRewardId(null);
                setShowRewardModal(true);
              }}
              className="flex items-center gap-1.5 px-4 py-2 bg-maroon text-white rounded-xl text-xs font-bold"
            >
              <Plus size={15} /> New Reward
            </button>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {rewards.map((rw) => (
              <div key={rw._id} className="bg-white border rounded-xl p-4 space-y-3 flex flex-col justify-between">
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-black text-amber-700 bg-amber-50 px-2.5 py-0.5 rounded-full">
                      {rw.costPoints} pts
                    </span>
                    <span className={`text-[11px] font-bold px-2 py-0.5 rounded-full ${rw.isActive ? 'bg-green-100 text-green-700' : 'bg-gray-100 text-gray-500'}`}>
                      {rw.isActive ? 'Active' : 'Inactive'}
                    </span>
                  </div>
                  <h3 className="font-bold text-gray-900">{rw.name}</h3>
                  <p className="text-xs text-gray-500">{rw.summary}</p>
                  {rw.stockTotal !== null && rw.stockTotal !== undefined && (
                    <div className="space-y-1 pt-1">
                      <div className="flex justify-between text-[11px] text-gray-500">
                        <span>Stock remaining</span>
                        <span>{rw.stockRemaining} / {rw.stockTotal}</span>
                      </div>
                      <div className="w-full h-1.5 bg-gray-100 rounded-full overflow-hidden">
                        <div
                          className="h-full bg-maroon"
                          style={{ width: `${Math.min(100, Math.round(((rw.stockRemaining || 0) / Math.max(1, rw.stockTotal)) * 100))}%` }}
                        />
                      </div>
                    </div>
                  )}
                </div>
                <div className="flex justify-end gap-2 pt-2 border-t">
                  <button
                    onClick={() => {
                      setEditingRewardId(rw._id);
                      setRewardForm({
                        name: rw.name,
                        description: rw.description || '',
                        costPoints: rw.costPoints,
                        minTier: rw.minTier || '',
                        sortOrder: rw.sortOrder || 0,
                        isActive: rw.isActive,
                        stockTotal: rw.stockTotal ?? '',
                        perCustomerLimit: rw.perCustomerLimit ?? '',
                        perCustomerCooldownDays: rw.perCustomerCooldownDays || 0,
                        voucherValidityDays: rw.voucherValidityDays || 30,
                        termsText: rw.termsText || '',
                        template: {
                          kind: rw.template?.kind || 'FREE_ITEM',
                          freeItem: rw.template?.freeItem || { menuItemId: '', quantity: 1 },
                          value: rw.template?.value || 0,
                          maxDiscountINR: rw.template?.maxDiscountINR || '',
                          applicability: rw.template?.applicability || { categoryIds: [], menuItemIds: [] },
                          conditions: { minBillINR: rw.template?.conditions?.minBillINR || '' },
                        },
                      });
                      setShowRewardModal(true);
                    }}
                    className="p-1.5 text-gray-500 hover:text-maroon"
                  >
                    <Edit3 size={15} />
                  </button>
                  <button
                    onClick={async () => {
                      await api.delete(`/rewards/${rw._id}`);
                      showToast('Reward updated/removed');
                      loadRewards();
                    }}
                    className="p-1.5 text-gray-500 hover:text-red-600"
                  >
                    <Trash2 size={15} />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* STAMP PROGRAMS */}
      {activeTab === 'stamps' && (
        <div className="space-y-4">
          <div className="flex justify-between items-center">
            <h2 className="text-base font-bold text-gray-900">Stamp Card Programs ({stampPrograms.length})</h2>
            <button
              onClick={() => {
                setEditingStampId(null);
                setShowStampModal(true);
              }}
              className="flex items-center gap-1.5 px-4 py-2 bg-maroon text-white rounded-xl text-xs font-bold"
            >
              <Plus size={15} /> New Stamp Program
            </button>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {stampPrograms.map((sp) => (
              <div key={sp._id} className="bg-white border rounded-xl p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <span className="text-xl">{sp.artwork?.emoji || '☕'}</span>
                    <div>
                      <h3 className="font-bold text-gray-900">{sp.name}</h3>
                      <p className="text-xs text-gray-500">{sp.summary}</p>
                    </div>
                  </div>
                  <span className={`text-xs font-bold px-2 py-0.5 rounded-full ${sp.isActive ? 'bg-green-100 text-green-700' : 'bg-gray-100 text-gray-500'}`}>
                    {sp.isActive ? 'Active' : 'Inactive'}
                  </span>
                </div>
                <div className="flex justify-end gap-2 pt-2 border-t">
                  <button
                    onClick={() => {
                      setEditingStampId(sp._id);
                      setStampForm({
                        ...sp,
                        minBillINR: sp.minBillINR ?? '',
                        maxStampsPerDay: sp.maxStampsPerDay ?? '',
                        cardExpiryDays: sp.cardExpiryDays ?? '',
                        rewardTemplate: sp.rewardTemplate || { name: '', kind: 'FLAT', value: 100 },
                      });
                      setShowStampModal(true);
                    }}
                    className="p-1.5 text-gray-500 hover:text-maroon"
                  >
                    <Edit3 size={15} />
                  </button>
                  <button
                    onClick={async () => {
                      await api.delete(`/stamp-programs/${sp._id}`);
                      showToast('Stamp program removed');
                      loadStamps();
                    }}
                    className="p-1.5 text-gray-500 hover:text-red-600"
                  >
                    <Trash2 size={15} />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* MILESTONES */}
      {activeTab === 'milestones' && (
        <div className="space-y-4">
          <div className="flex justify-between items-center">
            <h2 className="text-base font-bold text-gray-900">Automated Milestones ({milestones.length})</h2>
            <button
              onClick={() => {
                setEditingMilestoneId(null);
                setShowMilestoneModal(true);
              }}
              className="flex items-center gap-1.5 px-4 py-2 bg-maroon text-white rounded-xl text-xs font-bold"
            >
              <Plus size={15} /> New Milestone
            </button>
          </div>
          <div className="bg-white border rounded-xl overflow-hidden">
            <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-gray-50 text-xs text-gray-500 uppercase">
                <tr>
                  <th className="px-4 py-2.5 text-left">Milestone</th>
                  <th className="px-4 py-2.5 text-left">Rule</th>
                  <th className="px-4 py-2.5 text-left">Status</th>
                  <th className="px-4 py-2.5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {milestones.map((m) => (
                  <tr key={m._id}>
                    <td className="px-4 py-3 font-bold text-gray-900">{m.name}</td>
                    <td className="px-4 py-3 text-xs text-gray-600">{m.summary}</td>
                    <td className="px-4 py-3">
                      <span className={`text-xs font-bold px-2 py-0.5 rounded-full ${m.isActive ? 'bg-green-100 text-green-700' : 'bg-gray-100 text-gray-500'}`}>
                        {m.isActive ? 'Active' : 'Inactive'}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-right space-x-2">
                      <button
                        onClick={() => handleBackfillDryRun(m)}
                        className="inline-flex items-center gap-1 text-xs font-bold text-indigo-700 bg-indigo-50 px-2.5 py-1 rounded-lg hover:bg-indigo-100"
                      >
                        <Play size={12} /> Backfill
                      </button>
                      <button
                        onClick={() => {
                          setEditingMilestoneId(m._id);
                          setMilestoneForm(m);
                          setShowMilestoneModal(true);
                        }}
                        className="p-1 text-gray-500 hover:text-maroon"
                      >
                        <Edit3 size={14} />
                      </button>
                      <button
                        onClick={async () => {
                          await api.delete(`/milestones/${m._id}`);
                          showToast('Milestone deleted');
                          loadMilestones();
                        }}
                        className="p-1 text-gray-500 hover:text-red-600"
                      >
                        <Trash2 size={14} />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            </div>
          </div>
        </div>
      )}

      {/* VOUCHERS */}
      {activeTab === 'vouchers' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap gap-1.5">
              {['', 'ISSUED', 'RESERVED', 'USED', 'EXPIRED', 'VOID'].map((st) => (
                <button
                  key={st || 'ALL'}
                  onClick={() => setVoucherStatusFilter(st)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-bold border ${
                    voucherStatusFilter === st ? 'bg-maroon text-white border-maroon' : 'bg-white text-gray-600'
                  }`}
                >
                  {st || 'All'}
                </button>
              ))}
            </div>
            <div className="flex gap-2">
              <input
                type="text"
                value={voucherSearch}
                onChange={(e) => setVoucherSearch(e.target.value)}
                placeholder="Search code / phone last 4 / name"
                className="border rounded-lg px-3 py-1.5 text-xs"
              />
              <button
                onClick={() => loadVouchers()}
                className="px-3 py-1.5 bg-gray-900 text-white rounded-lg text-xs font-bold"
              >
                Search
              </button>
            </div>
          </div>

          <div className="bg-white border rounded-xl overflow-hidden">
            <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-gray-50 text-xs text-gray-500 uppercase">
                <tr>
                  <th className="px-4 py-2.5 text-left">Code</th>
                  <th className="px-4 py-2.5 text-left">Offer</th>
                  <th className="px-4 py-2.5 text-left">Customer</th>
                  <th className="px-4 py-2.5 text-left">Source</th>
                  <th className="px-4 py-2.5 text-left">Status</th>
                  <th className="px-4 py-2.5 text-left">Expires</th>
                  <th className="px-4 py-2.5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {vouchers.map((v) => (
                  <tr key={v._id}>
                    <td className="px-4 py-2.5 font-mono font-bold">{v.code}</td>
                    <td className="px-4 py-2.5 text-xs">{v.templateSnapshot?.name}</td>
                    <td className="px-4 py-2.5 text-xs">
                      {v.customerId?.name || '—'} ({v.customerId?.phone || ''})
                    </td>
                    <td className="px-4 py-2.5 text-xs">{v.source}</td>
                    <td className="px-4 py-2.5">
                      <span className="text-xs font-bold px-2 py-0.5 rounded-full bg-gray-100">{v.status}</span>
                    </td>
                    <td className="px-4 py-2.5 text-xs">{new Date(v.expiresAt).toLocaleDateString()}</td>
                    <td className="px-4 py-2.5 text-right">
                      {(v.status === 'ISSUED' || v.status === 'RESERVED' || v.status === 'EXPIRED') && (
                        <button
                          onClick={() => {
                            setVoidTarget(v);
                            setVoidReason('');
                            setVoidRefund(v.source === 'POINTS' && v.costPoints > 0);
                          }}
                          className="inline-flex items-center gap-1 text-xs font-bold text-red-600 hover:underline"
                        >
                          <Ban size={12} /> Void
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            </div>
          </div>
          {vouchersNextCursor && (
            <div className="flex justify-center">
              <button
                onClick={() => loadVouchers(vouchersNextCursor)}
                className="px-4 py-2 bg-white border rounded-xl text-xs font-bold"
              >
                Load More
              </button>
            </div>
          )}
        </div>
      )}

      {/* REWARD MODAL */}
      {showRewardModal && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <form onSubmit={handleSaveReward} className="bg-white rounded-2xl max-w-xl w-full max-h-[90vh] overflow-y-auto p-6 space-y-4">
            <div className="flex justify-between items-center border-b pb-3">
              <h3 className="font-black text-gray-900">{editingRewardId ? 'Edit Reward' : 'Create Reward'}</h3>
              <button type="button" onClick={() => setShowRewardModal(false)}><X size={18} /></button>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="col-span-2">
                <label className="block text-xs font-semibold mb-1">Reward Name *</label>
                <input value={rewardForm.name} onChange={(e) => setRewardForm({ ...rewardForm, name: e.target.value })} className="w-full border rounded-lg px-3 py-2 text-sm" />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">Points Cost *</label>
                <input type="number" min={1} value={rewardForm.costPoints} onChange={(e) => setRewardForm({ ...rewardForm, costPoints: e.target.value })} className="w-full border rounded-lg px-3 py-2 text-sm" />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">Voucher Validity (Days)</label>
                <input type="number" min={1} max={365} value={rewardForm.voucherValidityDays} onChange={(e) => setRewardForm({ ...rewardForm, voucherValidityDays: e.target.value })} className="w-full border rounded-lg px-3 py-2 text-sm" />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">Offer Type</label>
                <select value={rewardForm.template.kind} onChange={(e) => setRewardForm({ ...rewardForm, template: { ...rewardForm.template, kind: e.target.value } })} className="w-full border rounded-lg px-3 py-2 text-sm">
                  <option value="FREE_ITEM">Free Menu Item</option>
                  <option value="FLAT">Flat Discount ({getActiveCurrencySymbol()})</option>
                  <option value="PERCENT">Percent Discount (%)</option>
                </select>
              </div>
              {rewardForm.template.kind === 'FREE_ITEM' ? (
                <div>
                  <label className="block text-xs font-semibold mb-1">Menu Item *</label>
                  <select
                    value={rewardForm.template.freeItem?.menuItemId || ''}
                    onChange={(e) => setRewardForm({ ...rewardForm, template: { ...rewardForm.template, freeItem: { ...rewardForm.template.freeItem, menuItemId: e.target.value } } })}
                    className="w-full border rounded-lg px-3 py-2 text-sm"
                  >
                    <option value="">Select menu item</option>
                    {menuItems.map((m) => <option key={m._id} value={m._id}>{m.name}</option>)}
                  </select>
                </div>
              ) : (
                <div>
                  <label className="block text-xs font-semibold mb-1">Discount Value</label>
                  <input type="number" min={1} value={rewardForm.template.value} onChange={(e) => setRewardForm({ ...rewardForm, template: { ...rewardForm.template, value: e.target.value } })} className="w-full border rounded-lg px-3 py-2 text-sm" />
                </div>
              )}
              <div>
                <label className="block text-xs font-semibold mb-1">Min Tier (opt)</label>
                <select value={rewardForm.minTier} onChange={(e) => setRewardForm({ ...rewardForm, minTier: e.target.value })} className="w-full border rounded-lg px-3 py-2 text-sm">
                  <option value="">Any Tier</option>
                  <option value="BRONZE">BRONZE</option>
                  <option value="SILVER">SILVER</option>
                  <option value="GOLD">GOLD</option>
                  <option value="PLATINUM">PLATINUM</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">Total Stock (blank = unlimited)</label>
                <input type="number" min={1} value={rewardForm.stockTotal} onChange={(e) => setRewardForm({ ...rewardForm, stockTotal: e.target.value })} className="w-full border rounded-lg px-3 py-2 text-sm" />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">Per-Customer Limit</label>
                <input type="number" min={1} value={rewardForm.perCustomerLimit} onChange={(e) => setRewardForm({ ...rewardForm, perCustomerLimit: e.target.value })} className="w-full border rounded-lg px-3 py-2 text-sm" />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">Cooldown (Days)</label>
                <input type="number" min={0} value={rewardForm.perCustomerCooldownDays} onChange={(e) => setRewardForm({ ...rewardForm, perCustomerCooldownDays: e.target.value })} className="w-full border rounded-lg px-3 py-2 text-sm" />
              </div>
            </div>
            <label className="flex items-center gap-2 text-sm font-semibold">
              <input type="checkbox" checked={rewardForm.isActive} onChange={(e) => setRewardForm({ ...rewardForm, isActive: e.target.checked })} />
              Active in Catalogue
            </label>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setShowRewardModal(false)} className="px-4 py-2 border rounded-xl text-sm">Cancel</button>
              <button type="submit" className="px-5 py-2 bg-maroon text-white rounded-xl text-sm font-bold">Save Reward</button>
            </div>
          </form>
        </div>
      )}

      {/* STAMP MODAL WITH LIVE PREVIEW */}
      {showStampModal && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <form onSubmit={handleSaveStamp} className="bg-white rounded-2xl max-w-2xl w-full max-h-[90vh] overflow-y-auto p-6 space-y-4">
            <div className="flex justify-between items-center border-b pb-3">
              <h3 className="font-black text-gray-900">{editingStampId ? 'Edit Stamp Program' : 'Create Stamp Program'}</h3>
              <button type="button" onClick={() => setShowStampModal(false)}><X size={18} /></button>
            </div>

            {/* Live Card Preview */}
            <div className="bg-gray-900 text-white rounded-xl p-4 space-y-2">
              <div className="flex justify-between items-center text-xs">
                <span className="font-bold">{stampForm.artwork?.emoji || '☕'} {stampForm.name || 'Coffee Club'}</span>
                <span className="text-amber-300 font-bold">Reward: {stampForm.rewardTemplate?.name}</span>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {Array.from({ length: Math.min(20, Math.max(2, Number(stampForm.stampsRequired || 5))) }).map((_, i) => (
                  <div key={i} className={`w-7 h-7 rounded-full flex items-center justify-center text-xs border ${i < 2 ? 'bg-amber-400 text-gray-900 border-amber-300' : 'border-gray-600 text-gray-500'}`}>
                    {i < 2 ? (stampForm.artwork?.emoji || '★') : i + 1}
                  </div>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold mb-1">Program Name *</label>
                <input value={stampForm.name} onChange={(e) => setStampForm({ ...stampForm, name: e.target.value })} className="w-full border rounded-lg px-3 py-2 text-sm" />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">Artwork Emoji</label>
                <input value={stampForm.artwork?.emoji || ''} onChange={(e) => setStampForm({ ...stampForm, artwork: { emoji: e.target.value } })} className="w-full border rounded-lg px-3 py-2 text-sm" />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">Stamps Required (2-50)</label>
                <input type="number" min={2} max={50} value={stampForm.stampsRequired} onChange={(e) => setStampForm({ ...stampForm, stampsRequired: e.target.value })} className="w-full border rounded-lg px-3 py-2 text-sm" />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">Earn Mode</label>
                <select value={stampForm.earnMode} onChange={(e) => setStampForm({ ...stampForm, earnMode: e.target.value })} className="w-full border rounded-lg px-3 py-2 text-sm">
                  <option value="PER_VISIT">Per Visit</option>
                  <option value="PER_ITEM">Per Qualifying Item</option>
                  <option value="MIN_BILL">Min Bill Amount</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">Min Bill ({getActiveCurrencySymbol()})</label>
                <input type="number" min={0} value={stampForm.minBillINR} onChange={(e) => setStampForm({ ...stampForm, minBillINR: e.target.value })} className="w-full border rounded-lg px-3 py-2 text-sm" />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">Max Stamps / Order</label>
                <input type="number" min={1} max={50} value={stampForm.maxStampsPerOrder} onChange={(e) => setStampForm({ ...stampForm, maxStampsPerOrder: e.target.value })} className="w-full border rounded-lg px-3 py-2 text-sm" />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">Completion Voucher Name *</label>
                <input value={stampForm.rewardTemplate?.name || ''} onChange={(e) => setStampForm({ ...stampForm, rewardTemplate: { ...stampForm.rewardTemplate, name: e.target.value } })} className="w-full border rounded-lg px-3 py-2 text-sm" />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">Voucher Value ({getActiveCurrencySymbol()} / %)</label>
                <input type="number" min={1} value={stampForm.rewardTemplate?.value || 100} onChange={(e) => setStampForm({ ...stampForm, rewardTemplate: { ...stampForm.rewardTemplate, value: e.target.value } })} className="w-full border rounded-lg px-3 py-2 text-sm" />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">Qualifying Categories</label>
                <select
                  multiple
                  value={stampForm.qualifying?.categoryIds || []}
                  onChange={(e) => setStampForm({ ...stampForm, qualifying: { ...stampForm.qualifying, categoryIds: Array.from(e.target.selectedOptions).map((o) => o.value) } })}
                  className="w-full border rounded-lg px-2 py-1 text-xs h-20"
                >
                  {categories.map((c) => <option key={c._id} value={c._id}>{c.name}</option>)}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">Card Expiry (Days, opt)</label>
                <input type="number" min={1} value={stampForm.cardExpiryDays} onChange={(e) => setStampForm({ ...stampForm, cardExpiryDays: e.target.value })} className="w-full border rounded-lg px-3 py-2 text-sm" />
              </div>
            </div>
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={stampForm.carryOverExtraStamps} onChange={(e) => setStampForm({ ...stampForm, carryOverExtraStamps: e.target.checked })} />
              Carry over extra stamps to next card
            </label>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setShowStampModal(false)} className="px-4 py-2 border rounded-xl text-sm">Cancel</button>
              <button type="submit" className="px-5 py-2 bg-maroon text-white rounded-xl text-sm font-bold">Save Program</button>
            </div>
          </form>
        </div>
      )}

      {/* MILESTONE MODAL */}
      {showMilestoneModal && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <form onSubmit={handleSaveMilestone} className="bg-white rounded-2xl max-w-lg w-full p-6 space-y-4">
            <div className="flex justify-between items-center border-b pb-3">
              <h3 className="font-black text-gray-900">{editingMilestoneId ? 'Edit Milestone' : 'Create Milestone'}</h3>
              <button type="button" onClick={() => setShowMilestoneModal(false)}><X size={18} /></button>
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">Milestone Name *</label>
              <input value={milestoneForm.name} onChange={(e) => setMilestoneForm({ ...milestoneForm, name: e.target.value })} className="w-full border rounded-lg px-3 py-2 text-sm" />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold mb-1">Trigger</label>
                <select value={milestoneForm.trigger.type} onChange={(e) => setMilestoneForm({ ...milestoneForm, trigger: { ...milestoneForm.trigger, type: e.target.value } })} className="w-full border rounded-lg px-3 py-2 text-sm">
                  <option value="VISIT_COUNT">Visit Count</option>
                  <option value="LIFETIME_SPEND">Lifetime Spend</option>
                  <option value="TIER_REACHED">Tier Reached</option>
                  <option value="BIRTHDAY">Birthday</option>
                  <option value="FIRST_ORDER">First Order</option>
                </select>
              </div>
              {(milestoneForm.trigger.type === 'VISIT_COUNT' || milestoneForm.trigger.type === 'LIFETIME_SPEND') && (
                <div>
                  <label className="block text-xs font-semibold mb-1">Threshold</label>
                  <input type="number" min={1} value={milestoneForm.trigger.threshold || 1} onChange={(e) => setMilestoneForm({ ...milestoneForm, trigger: { ...milestoneForm.trigger, threshold: e.target.value } })} className="w-full border rounded-lg px-3 py-2 text-sm" />
                </div>
              )}
              {milestoneForm.trigger.type === 'TIER_REACHED' && (
                <div>
                  <label className="block text-xs font-semibold mb-1">Tier</label>
                  <select value={milestoneForm.trigger.tier || 'GOLD'} onChange={(e) => setMilestoneForm({ ...milestoneForm, trigger: { ...milestoneForm.trigger, tier: e.target.value } })} className="w-full border rounded-lg px-3 py-2 text-sm">
                    <option value="SILVER">SILVER</option>
                    <option value="GOLD">GOLD</option>
                    <option value="PLATINUM">PLATINUM</option>
                  </select>
                </div>
              )}
              <div>
                <label className="block text-xs font-semibold mb-1">Grant Type</label>
                <select value={milestoneForm.grant.type} onChange={(e) => setMilestoneForm({ ...milestoneForm, grant: { ...milestoneForm.grant, type: e.target.value } })} className="w-full border rounded-lg px-3 py-2 text-sm">
                  <option value="BONUS_POINTS">Bonus Points</option>
                  <option value="VOUCHER">Reward Voucher</option>
                </select>
              </div>
              {milestoneForm.grant.type === 'BONUS_POINTS' ? (
                <div>
                  <label className="block text-xs font-semibold mb-1">Points</label>
                  <input type="number" min={1} value={milestoneForm.grant.points || 100} onChange={(e) => setMilestoneForm({ ...milestoneForm, grant: { ...milestoneForm.grant, points: e.target.value } })} className="w-full border rounded-lg px-3 py-2 text-sm" />
                </div>
              ) : (
                <div>
                  <label className="block text-xs font-semibold mb-1">Voucher Flat Value ({getActiveCurrencySymbol()})</label>
                  <input type="number" min={1} value={milestoneForm.grant.rewardTemplate?.value || 100} onChange={(e) => setMilestoneForm({ ...milestoneForm, grant: { ...milestoneForm.grant, rewardTemplate: { ...milestoneForm.grant.rewardTemplate, kind: 'FLAT', value: e.target.value } } })} className="w-full border rounded-lg px-3 py-2 text-sm" />
                </div>
              )}
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setShowMilestoneModal(false)} className="px-4 py-2 border rounded-xl text-sm">Cancel</button>
              <button type="submit" className="px-5 py-2 bg-maroon text-white rounded-xl text-sm font-bold">Save Milestone</button>
            </div>
          </form>
        </div>
      )}

      {/* BACKFILL CONFIRM DIALOG */}
      {backfillPreview && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-md w-full p-6 space-y-4">
            <h3 className="font-black text-gray-900">Backfill Dry Run: {backfillPreview.milestone.name}</h3>
            <div className="bg-gray-50 rounded-xl p-4 text-sm space-y-1">
              <p>Eligible customers matched: <b>{backfillPreview.result.matchedCount}</b></p>
              <p>Already granted previously: <b>{backfillPreview.result.alreadyGrantedCount}</b></p>
              <p className="text-maroon font-bold">New grants to apply: {backfillPreview.result.grantedCount}</p>
            </div>
            <div className="flex justify-end gap-2">
              <button onClick={() => setBackfillPreview(null)} className="px-4 py-2 border rounded-xl text-sm">Cancel</button>
              <button
                onClick={handleBackfillApply}
                disabled={backfillPreview.result.grantedCount === 0}
                className="inline-flex items-center gap-1.5 px-4 py-2 bg-maroon text-white rounded-xl text-sm font-bold disabled:opacity-50"
              >
                <CheckCircle2 size={15} /> Confirm &amp; Grant
              </button>
            </div>
          </div>
        </div>
      )}

      {/* VOID VOUCHER DIALOG */}
      {voidTarget && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <form onSubmit={handleVoidVoucher} className="bg-white rounded-2xl max-w-md w-full p-6 space-y-4">
            <h3 className="font-black text-gray-900">Void Voucher {voidTarget.code}</h3>
            <div>
              <label className="block text-xs font-semibold mb-1">Reason (min 5 chars) *</label>
              <textarea rows={2} value={voidReason} onChange={(e) => setVoidReason(e.target.value)} className="w-full border rounded-lg px-3 py-2 text-sm" />
            </div>
            {voidTarget.source === 'POINTS' && voidTarget.costPoints > 0 && (
              <label className="flex items-center gap-2 text-sm font-semibold">
                <input type="checkbox" checked={voidRefund} onChange={(e) => setVoidRefund(e.target.checked)} />
                Refund {voidTarget.costPoints} points back to customer (RESTORED lot)
              </label>
            )}
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setVoidTarget(null)} className="px-4 py-2 border rounded-xl text-sm">Cancel</button>
              <button type="submit" className="px-4 py-2 bg-red-600 text-white rounded-xl text-sm font-bold">Confirm Void</button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
