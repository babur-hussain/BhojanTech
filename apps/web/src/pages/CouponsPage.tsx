import React, { useEffect, useMemo, useState } from 'react';
import {
  Ticket,
  Plus,
  Edit3,
  Trash2,
  Eye,
  Play,
  BarChart3,
  Download,
  X,
  AlertTriangle,
} from 'lucide-react';
import { api } from '../utils/api';
import { toast, confirmDialog } from '../utils/feedback';
import { useLoyaltyClubOptional } from '../components/loyaltyClub/LoyaltyClubContext';
import { formatMoney, getActiveCurrencySymbol } from '../utils/format';

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const CHANNELS = ['POS', 'ONLINE', 'QR'] as const;
const ORDER_TYPES = ['DINE_IN', 'TAKEAWAY', 'DELIVERY'] as const;
const TIERS = ['BRONZE', 'SILVER', 'GOLD', 'PLATINUM'] as const;
const SEGMENTS = ['NEW', 'OCCASIONAL', 'REGULAR', 'VIP', 'LAPSED'] as const;

function emptyCoupon(): any {
  return {
    name: '',
    description: '',
    internalNote: '',
    isActive: true,
    codeMode: 'SHARED',
    code: '',
    type: 'PERCENT',
    value: 20,
    maxDiscountINR: 150,
    bogo: { buyQty: 1, getQty: 1, getDiscountPercent: 100, scope: 'SAME_ITEM', freeUnitRule: 'CHEAPEST' },
    branchIds: [],
    applicability: { categoryIds: [], menuItemIds: [], excludedMenuItemIds: [], excludedCategoryIds: [] },
    conditions: { minBillINR: '', orderTypes: [], channels: [], daysOfWeek: [], timeFrom: '', timeTo: '' },
    validFrom: new Date().toISOString().slice(0, 10),
    validTo: '',
    totalUsageLimit: '',
    perCustomerLimit: 1,
    audience: { type: 'ALL', tiers: [], segments: [], customerIds: [] },
    requiresCustomer: false,
    stacking: { withTierDiscount: false, withPointsRedemption: true },
    autoApply: false,
    visibility: 'PUBLIC',
  };
}

function getStatusChip(c: any): { label: string; cls: string } {
  const now = new Date();
  if (!c.isActive) return { label: 'Inactive', cls: 'bg-gray-100 text-gray-600' };
  if (c.totalUsageLimit && c.usageCount >= c.totalUsageLimit) {
    return { label: 'Exhausted', cls: 'bg-red-100 text-red-700' };
  }
  if (c.validTo && new Date(c.validTo) < now) {
    return { label: 'Expired', cls: 'bg-amber-100 text-amber-800' };
  }
  if (c.validFrom && new Date(c.validFrom) > now) {
    return { label: 'Scheduled', cls: 'bg-blue-100 text-blue-700' };
  }
  return { label: 'Active', cls: 'bg-emerald-100 text-emerald-700' };
}

export default function CouponsPage({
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
  const branchParam =
    effectiveBranchId && effectiveBranchId !== 'ALL'
      ? `?branchId=${encodeURIComponent(effectiveBranchId)}`
      : effectiveBranchId === 'ALL'
      ? '?branchId=ALL'
      : '';

  const [localTab, setLocalTab] = useState<'list' | 'simulator'>('list');
  const tab: 'list' | 'simulator' =
    embedded && clubCtx?.activeSubtab && (clubCtx.activeSubtab === 'list' || clubCtx.activeSubtab === 'simulator')
      ? clubCtx.activeSubtab
      : localTab;
  const setTab = (next: 'list' | 'simulator') => {
    setLocalTab(next);
    if (embedded && clubCtx) clubCtx.setSubtab(next);
  };
  const [coupons, setCoupons] = useState<any[]>([]);
  const [overview, setOverview] = useState<any>(null);
  const [branches, setBranches] = useState<any[]>([]);
  const [categories, setCategories] = useState<any[]>([]);
  const [menuItems, setMenuItems] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);

  // Create / edit modal
  const [showModal, setShowModal] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState<any>(emptyCoupon());
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);

  // Detail modal (redemptions + unique codes)
  const [detailCoupon, setDetailCoupon] = useState<any>(null);
  const [redemptions, setRedemptions] = useState<any[]>([]);
  const [codes, setCodes] = useState<any[]>([]);
  const [genCount, setGenCount] = useState('50');
  const [generating, setGenerating] = useState(false);

  // Simulator
  const [simCode, setSimCode] = useState('');
  const [simChannel, setSimChannel] = useState<'POS' | 'ONLINE' | 'QR'>('POS');
  const [simOrderType, setSimOrderType] = useState<'DINE_IN' | 'TAKEAWAY' | 'DELIVERY'>('DINE_IN');
  const [simPhone, setSimPhone] = useState('');
  const [simLines, setSimLines] = useState([{ menuItemId: '', categoryId: '', quantity: 2, lineTotalINR: 600 }]);
  const [simResult, setSimResult] = useState<any>(null);

  const loadAll = async () => {
    setLoading(true);
    try {
      const [cRes, ovRes] = await Promise.all([
        api.get(`/coupons${branchParam}`),
        api.get(`/coupons/overview?range=30d${branchQs}`).catch(() => ({ data: null })),
      ]);
      setCoupons(cRes.data.coupons || []);
      setOverview(ovRes.data);
    } catch {
      toast.error('Failed to load coupons');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadAll();
  }, [branchParam, branchQs]);

  useEffect(() => {
    if (embedded && clubCtx?.allowedBranches?.length) {
      setBranches(clubCtx.allowedBranches);
    } else {
      api.get('/branches').then((r: any) => setBranches(r.data.branches || r.data || [])).catch(() => {});
    }
    api.get('/menu/categories').then((r: any) => setCategories(r.data.categories || r.data || [])).catch(() => {});
    api.get('/menu').then((r: any) => setMenuItems(r.data.items || r.data.menuItems || [])).catch(() => {});
  }, [embedded, clubCtx?.allowedBranches]);

  const liveSummary = useMemo(() => {
    const parts: string[] = [];
    if (form.type === 'PERCENT') {
      parts.push(`${form.value || 0}% off`);
      if (form.maxDiscountINR) parts.push(`up to ${formatMoney(Number(form.maxDiscountINR))}`);
    } else if (form.type === 'FLAT') {
      parts.push(`${formatMoney(Number(form.value || 0))} flat off`);
    } else {
      const pct = form.bogo?.getDiscountPercent ?? 100;
      parts.push(`Buy ${form.bogo?.buyQty || 1} Get ${form.bogo?.getQty || 1} (${pct === 100 ? 'Free' : `${pct}% off`})`);
    }
    if (form.applicability?.categoryIds?.length) {
      const names = form.applicability.categoryIds
        .map((id: string) => categories.find((c) => c._id === id)?.name)
        .filter(Boolean);
      if (names.length) parts.push(`on ${names.join(', ')}`);
    }
    if (form.conditions?.daysOfWeek?.length) {
      parts.push(form.conditions.daysOfWeek.map((d: number) => DAYS[d]).join('-'));
    }
    if (form.conditions?.timeFrom && form.conditions?.timeTo) {
      parts.push(`${form.conditions.timeFrom}–${form.conditions.timeTo} IST`);
    }
    if (form.conditions?.minBillINR) {
      parts.push(`min bill ${formatMoney(Number(form.conditions.minBillINR))}`);
    }
    return parts.join(', ');
  }, [form, categories]);

  const validateForm = (): boolean => {
    const e: Record<string, string> = {};
    if (!form.name || form.name.trim().length < 2) e.name = 'Name must be at least 2 characters';
    if (form.codeMode === 'SHARED' && !/^[A-Z0-9]{4,20}$/.test((form.code || '').trim().toUpperCase())) {
      e.code = 'Shared code must be 4-20 alphanumeric characters';
    }
    if (form.type === 'PERCENT' && (Number(form.value) <= 0 || Number(form.value) > 100)) {
      e.value = 'Percent must be > 0 and <= 100';
    }
    if (form.type === 'FLAT' && Number(form.value) <= 0) {
      e.value = 'Flat discount must be > 0';
    }
    const timeRe = /^([01]\d|2[0-3]):[0-5]\d$/;
    if (form.conditions?.timeFrom && !timeRe.test(form.conditions.timeFrom)) e.timeFrom = 'Must be HH:mm';
    if (form.conditions?.timeTo && !timeRe.test(form.conditions.timeTo)) e.timeTo = 'Must be HH:mm';
    if (form.validFrom && form.validTo && new Date(form.validFrom) > new Date(form.validTo)) {
      e.validTo = 'End date must be on or after start date';
    }
    setErrors(e);
    return Object.keys(e).length === 0;
  };

  const handleSave = async (ev: React.FormEvent) => {
    ev.preventDefault();
    if (!validateForm()) return;
    setSaving(true);
    try {
      const payload: any = {
        name: form.name.trim(),
        description: form.description || undefined,
        internalNote: form.internalNote || undefined,
        isActive: Boolean(form.isActive),
        codeMode: form.codeMode,
        ...(form.codeMode === 'SHARED' ? { code: form.code.trim().toUpperCase() } : {}),
        type: form.type,
        value: form.type === 'BOGO' ? 0 : Number(form.value),
        maxDiscountINR: form.type === 'PERCENT' && form.maxDiscountINR ? Number(form.maxDiscountINR) : null,
        bogo: form.type === 'BOGO'
          ? {
              buyQty: Number(form.bogo.buyQty || 1),
              getQty: Number(form.bogo.getQty || 1),
              getDiscountPercent: Number(form.bogo.getDiscountPercent ?? 100),
              scope: form.bogo.scope || 'SAME_ITEM',
              freeUnitRule: 'CHEAPEST',
            }
          : undefined,
        branchIds: form.branchIds || [],
        applicability: form.applicability,
        conditions: {
          minBillINR: form.conditions.minBillINR ? Number(form.conditions.minBillINR) : null,
          orderTypes: form.conditions.orderTypes || [],
          channels: form.conditions.channels || [],
          daysOfWeek: form.conditions.daysOfWeek || [],
          timeFrom: form.conditions.timeFrom || '',
          timeTo: form.conditions.timeTo || '',
        },
        validFrom: form.validFrom ? new Date(form.validFrom).toISOString() : undefined,
        validTo: form.validTo ? new Date(form.validTo).toISOString() : null,
        totalUsageLimit: form.totalUsageLimit ? Number(form.totalUsageLimit) : null,
        perCustomerLimit: form.perCustomerLimit ? Number(form.perCustomerLimit) : null,
        audience: form.audience,
        requiresCustomer: Boolean(form.requiresCustomer),
        stacking: form.stacking,
        autoApply: form.codeMode === 'SHARED' ? Boolean(form.autoApply) : false,
        visibility: form.visibility,
      };
      if (editingId) {
        await api.put(`/coupons/${editingId}`, payload);
        toast.success('Coupon updated');
      } else {
        await api.post('/coupons', payload);
        toast.success('Coupon created');
      }
      setShowModal(false);
      setEditingId(null);
      loadAll();
    } catch (err: any) {
      toast.error(err?.response?.data?.error || 'Failed to save coupon');
    } finally {
      setSaving(false);
    }
  };

  const openDetail = async (c: any) => {
    setDetailCoupon(c);
    try {
      const [rRes, codeRes] = await Promise.all([
        api.get(`/coupons/${c._id}/redemptions`),
        c.codeMode === 'UNIQUE' ? api.get(`/coupons/${c._id}/codes`) : Promise.resolve({ data: { items: [] } }),
      ]);
      setRedemptions(rRes.data.items || []);
      setCodes(codeRes.data.items || []);
    } catch {
      toast.error('Failed to load coupon details');
    }
  };

  const handleGenerateCodes = async () => {
    if (!detailCoupon) return;
    const count = Math.floor(Number(genCount));
    if (!Number.isFinite(count) || count < 1 || count > 10000) {
      toast.error('Enter count between 1 and 10,000');
      return;
    }
    setGenerating(true);
    try {
      await api.post(`/coupons/${detailCoupon._id}/generate-codes`, { count });
      toast.success(`Generated ${count} unique codes`);
      openDetail(detailCoupon);
    } catch (err: any) {
      toast.error(err?.response?.data?.error || 'Failed to generate codes');
    } finally {
      setGenerating(false);
    }
  };

  const handleDownloadCsv = async () => {
    if (!detailCoupon) return;
    const res = await api.get(`/coupons/${detailCoupon._id}/codes?format=csv`, { responseType: 'blob' });
    const url = URL.createObjectURL(res.data);
    const a = document.createElement('a');
    a.href = url;
    a.download = `coupon-${detailCoupon.name.replace(/\s+/g, '-')}-codes.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleToggle = async (c: any) => {
    try {
      await api.patch(`/coupons/${c._id}/toggle`);
      setCoupons((prev) => prev.map((x) => (x._id === c._id ? { ...x, isActive: !x.isActive } : x)));
    } catch {
      toast.error('Failed to toggle coupon');
    }
  };

  const handleDelete = async (c: any) => {
    const ok = await confirmDialog(`Delete coupon "${c.name}"?`, {
      title: 'Delete Coupon',
      confirmText: 'Delete',
      destructive: true,
    });
    if (!ok) return;
    try {
      await api.delete(`/coupons/${c._id}`);
      toast.success('Coupon deleted');
      loadAll();
    } catch {
      toast.error('Failed to delete coupon');
    }
  };

  const handleSimulate = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const res = await api.post('/coupons/simulate', {
        code: simCode.trim().toUpperCase(),
        channel: simChannel,
        orderType: simOrderType,
        customerPhone: simPhone.trim() || undefined,
        lines: simLines.map((l) => ({
          ...(l.menuItemId ? { menuItemId: l.menuItemId } : {}),
          ...(l.categoryId ? { categoryId: l.categoryId } : {}),
          quantity: Number(l.quantity || 1),
          lineTotalINR: Number(l.lineTotalINR || 0),
        })),
      });
      setSimResult(res.data);
    } catch (err: any) {
      toast.error(err?.response?.data?.error || 'Simulation failed');
    }
  };

  return (
    <div className={embedded ? 'space-y-6' : 'p-6 max-w-7xl mx-auto space-y-6'}>
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        {!embedded ? (
          <div>
            <h1 className="text-2xl font-black text-gray-900 flex items-center gap-2.5">
              <Ticket className="text-maroon" size={26} />
              Coupons & Offers
            </h1>
            <p className="text-sm text-gray-500 mt-1">
              Create promo codes, BOGO rules, unique single-use batches, and auto-applied offers.
            </p>
          </div>
        ) : <div />}

        <div className="flex items-center gap-2">
          <div className="flex bg-gray-100 p-1 rounded-xl gap-1">
            <button
              onClick={() => setTab('list')}
              className={`px-3.5 py-2 rounded-lg text-sm font-semibold flex items-center gap-1.5 ${
                tab === 'list' ? 'bg-white text-maroon shadow-sm' : 'text-gray-600'
              }`}
            >
              <BarChart3 size={15} /> Coupons
            </button>
            <button
              onClick={() => setTab('simulator')}
              className={`px-3.5 py-2 rounded-lg text-sm font-semibold flex items-center gap-1.5 ${
                tab === 'simulator' ? 'bg-white text-maroon shadow-sm' : 'text-gray-600'
              }`}
            >
              <Play size={15} /> Simulator
            </button>
          </div>

          <button
            onClick={() => {
              setEditingId(null);
              setForm(emptyCoupon());
              setErrors({});
              setShowModal(true);
            }}
            className="px-4 py-2.5 bg-maroon text-white rounded-xl text-sm font-bold flex items-center gap-2 hover:bg-maroon/90"
          >
            <Plus size={16} /> New Coupon
          </button>
        </div>
      </div>

      {overview && (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
          <div className="bg-white border rounded-xl p-4">
            <p className="text-xs font-semibold text-gray-500">Redemptions (30d)</p>
            <p className="text-2xl font-black text-gray-900 mt-1">{overview.redemptionsCount}</p>
          </div>
          <div className="bg-white border rounded-xl p-4">
            <p className="text-xs font-semibold text-gray-500">Total Discount</p>
            <p className="text-2xl font-black text-maroon mt-1">{formatMoney(overview.totalDiscountINR || 0)}</p>
          </div>
          <div className="bg-white border rounded-xl p-4">
            <p className="text-xs font-semibold text-gray-500">Coupon Invoice Revenue</p>
            <p className="text-2xl font-black text-emerald-600 mt-1">{formatMoney(overview.couponRevenueINR || 0)}</p>
          </div>
          <div className="bg-white border rounded-xl p-4">
            <p className="text-xs font-semibold text-gray-500">Avg Bill (Coupon vs Non)</p>
            <p className="text-lg font-black text-gray-900 mt-1">
              {formatMoney(overview.avgBillWithCouponINR || 0, { decimals: 0 })} vs {formatMoney(overview.avgBillWithoutCouponINR || 0, { decimals: 0 })}
            </p>
          </div>
          <div className="bg-white border rounded-xl p-4">
            <p className="text-xs font-semibold text-gray-500 flex items-center gap-1">
              <AlertTriangle size={13} className="text-amber-600" /> Near-Limit Coupons
            </p>
            <p className="text-2xl font-black text-amber-600 mt-1">{overview.nearLimitCoupons?.length || 0}</p>
          </div>
        </div>
      )}

      {tab === 'list' && (
        <div className="bg-white border border-gray-200 rounded-xl overflow-hidden">
          {loading ? (
            <div className="p-10 text-center text-gray-400">Loading coupons...</div>
          ) : coupons.length === 0 ? (
            <div className="p-12 text-center text-gray-500">No coupons created yet.</div>
          ) : (
            <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-gray-50 text-xs text-gray-500 uppercase">
                <tr>
                  <th className="px-4 py-3 text-left">Coupon / Code</th>
                  <th className="px-4 py-3 text-left">Offer</th>
                  <th className="px-4 py-3 text-left">Status</th>
                  <th className="px-4 py-3 text-left">Usage</th>
                  <th className="px-4 py-3 text-left">Active</th>
                  <th className="px-4 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {coupons.map((c) => {
                  const chip = getStatusChip(c);
                  const pct = c.totalUsageLimit ? Math.min(100, Math.round((c.usageCount / c.totalUsageLimit) * 100)) : 0;
                  return (
                    <tr key={c._id} className="hover:bg-gray-50">
                      <td className="px-4 py-3">
                        <div className="font-bold text-gray-900">{c.name}</div>
                        <div className="text-xs text-gray-500 font-mono mt-0.5">
                          {c.codeMode === 'UNIQUE' ? 'UNIQUE CODE POOL' : c.code}
                          {c.autoApply && (
                            <span className="ml-2 px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 font-sans font-semibold">
                              Auto
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="px-4 py-3 text-xs font-semibold text-gray-700">
                        {c.type === 'PERCENT'
                          ? `${c.value}%${c.maxDiscountINR ? ` (cap ${formatMoney(c.maxDiscountINR)})` : ''}`
                          : c.type === 'FLAT'
                          ? `${formatMoney(c.value)} Flat`
                          : `BOGO ${c.bogo?.buyQty}+${c.bogo?.getQty}`}
                      </td>
                      <td className="px-4 py-3">
                        <span className={`px-2 py-0.5 rounded-full text-xs font-bold ${chip.cls}`}>{chip.label}</span>
                      </td>
                      <td className="px-4 py-3 w-40">
                        <div className="text-xs font-semibold text-gray-700">
                          {c.usageCount || 0} {c.totalUsageLimit ? `/ ${c.totalUsageLimit}` : '(unlimited)'}
                        </div>
                        {c.totalUsageLimit && (
                          <div className="w-full h-1.5 bg-gray-100 rounded-full mt-1 overflow-hidden">
                            <div className="h-full bg-maroon" style={{ width: `${pct}%` }} />
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        <button
                          onClick={() => handleToggle(c)}
                          className={`w-10 h-5 rounded-full p-0.5 transition ${c.isActive ? 'bg-green-500' : 'bg-gray-300'}`}
                        >
                          <div className={`w-4 h-4 bg-white rounded-full transition-transform ${c.isActive ? 'translate-x-5' : ''}`} />
                        </button>
                      </td>
                      <td className="px-4 py-3 text-right space-x-2">
                        <button onClick={() => openDetail(c)} className="p-1.5 text-gray-500 hover:text-gray-900" title="Details & Codes">
                          <Eye size={15} />
                        </button>
                        <button
                          onClick={() => {
                            setEditingId(c._id);
                            setForm({
                              ...emptyCoupon(),
                              ...c,
                              validFrom: c.validFrom ? String(c.validFrom).slice(0, 10) : '',
                              validTo: c.validTo ? String(c.validTo).slice(0, 10) : '',
                              totalUsageLimit: c.totalUsageLimit ?? '',
                              maxDiscountINR: c.maxDiscountINR ?? '',
                              conditions: { ...emptyCoupon().conditions, ...c.conditions, minBillINR: c.conditions?.minBillINR ?? '' },
                            });
                            setErrors({});
                            setShowModal(true);
                          }}
                          className="p-1.5 text-gray-500 hover:text-maroon"
                          title="Edit"
                        >
                          <Edit3 size={15} />
                        </button>
                        <button onClick={() => handleDelete(c)} className="p-1.5 text-gray-500 hover:text-red-600" title="Delete">
                          <Trash2 size={15} />
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            </div>
          )}
        </div>
      )}

      {tab === 'simulator' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <form onSubmit={handleSimulate} className="bg-white border rounded-xl p-5 space-y-4">
            <h3 className="font-bold text-gray-900">Simulate Coupon Validation</h3>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-gray-600 mb-1">Coupon Code</label>
                <input
                  type="text"
                  value={simCode}
                  onChange={(e) => setSimCode(e.target.value.toUpperCase())}
                  placeholder="SAVE20"
                  className="w-full border rounded-lg px-3 py-2 text-sm font-mono uppercase"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-gray-600 mb-1">Customer Phone (opt)</label>
                <input
                  type="text"
                  value={simPhone}
                  onChange={(e) => setSimPhone(e.target.value)}
                  className="w-full border rounded-lg px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-gray-600 mb-1">Channel</label>
                <select value={simChannel} onChange={(e) => setSimChannel(e.target.value as any)} className="w-full border rounded-lg px-3 py-2 text-sm">
                  {CHANNELS.map((c) => <option key={c} value={c}>{c}</option>)}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-gray-600 mb-1">Order Type</label>
                <select value={simOrderType} onChange={(e) => setSimOrderType(e.target.value as any)} className="w-full border rounded-lg px-3 py-2 text-sm">
                  {ORDER_TYPES.map((t) => <option key={t} value={t}>{t}</option>)}
                </select>
              </div>
            </div>

            <div className="space-y-2">
              <div className="flex justify-between items-center">
                <span className="text-xs font-bold text-gray-700">Sample Lines</span>
                <button
                  type="button"
                  onClick={() => setSimLines((p) => [...p, { menuItemId: '', categoryId: '', quantity: 1, lineTotalINR: 300 }])}
                  className="text-xs font-bold text-maroon"
                >
                  + Add Line
                </button>
              </div>
              {simLines.map((l, idx) => (
                <div key={idx} className="grid grid-cols-12 gap-2">
                  <select
                    value={l.categoryId}
                    onChange={(e) => setSimLines((p) => p.map((x, i) => (i === idx ? { ...x, categoryId: e.target.value } : x)))}
                    className="col-span-5 border rounded-lg px-2 py-1.5 text-sm"
                  >
                    <option value="">Any Category</option>
                    {categories.map((c) => <option key={c._id} value={c._id}>{c.name}</option>)}
                  </select>
                  <input
                    type="number"
                    min={1}
                    value={l.quantity}
                    onChange={(e) => setSimLines((p) => p.map((x, i) => (i === idx ? { ...x, quantity: Number(e.target.value) } : x)))}
                    className="col-span-3 border rounded-lg px-2 py-1.5 text-sm"
                  />
                  <input
                    type="number"
                    min={0}
                    value={l.lineTotalINR}
                    onChange={(e) => setSimLines((p) => p.map((x, i) => (i === idx ? { ...x, lineTotalINR: Number(e.target.value) } : x)))}
                    className="col-span-4 border rounded-lg px-2 py-1.5 text-sm"
                  />
                </div>
              ))}
            </div>

            <button type="submit" className="w-full py-2.5 bg-maroon text-white rounded-xl font-bold text-sm">
              Evaluate
            </button>
          </form>

          <div className="bg-white border rounded-xl p-5 space-y-3">
            <h3 className="font-bold text-gray-900">Result</h3>
            {!simResult ? (
              <p className="text-sm text-gray-500">Enter a code and click Evaluate.</p>
            ) : (
              <div className="space-y-3">
                <div className={`p-3 rounded-xl text-sm font-bold ${simResult.evaluation?.eligible ? 'bg-emerald-50 text-emerald-800' : 'bg-red-50 text-red-700'}`}>
                  {simResult.evaluation?.eligible
                    ? `Eligible! Discount: ${formatMoney(simResult.evaluation.discountINR)}`
                    : `${simResult.evaluation?.reasonCode}: ${simResult.evaluation?.reasonMessage}`}
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* CREATE / EDIT MODAL */}
      {showModal && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-3xl w-full max-h-[92vh] overflow-y-auto p-6 space-y-4">
            <div className="flex justify-between items-center border-b pb-3">
              <h3 className="text-lg font-black text-gray-900">{editingId ? 'Edit Coupon' : 'Create Coupon'}</h3>
              <button onClick={() => setShowModal(false)}><X size={20} /></button>
            </div>

            <div className="bg-amber-50 border border-amber-200 rounded-xl px-3.5 py-2.5 text-xs font-semibold text-amber-900">
              Live Summary: {liveSummary}
            </div>

            <form onSubmit={handleSave} className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-gray-600 mb-1">Name *</label>
                  <input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} className="w-full border rounded-lg px-3 py-2 text-sm" />
                  {errors.name && <p className="text-xs text-red-600">{errors.name}</p>}
                </div>
                <div>
                  <label className="block text-xs font-semibold text-gray-600 mb-1">Code Mode</label>
                  <select value={form.codeMode} onChange={(e) => setForm({ ...form, codeMode: e.target.value })} className="w-full border rounded-lg px-3 py-2 text-sm">
                    <option value="SHARED">SHARED</option>
                    <option value="UNIQUE">UNIQUE POOL</option>
                  </select>
                </div>
                {form.codeMode === 'SHARED' && (
                  <div>
                    <label className="block text-xs font-semibold text-gray-600 mb-1">Code *</label>
                    <input value={form.code} onChange={(e) => setForm({ ...form, code: e.target.value.toUpperCase() })} className="w-full border rounded-lg px-3 py-2 text-sm font-mono uppercase" />
                    {errors.code && <p className="text-xs text-red-600">{errors.code}</p>}
                  </div>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-gray-600 mb-1">Type</label>
                  <select value={form.type} onChange={(e) => setForm({ ...form, type: e.target.value })} className="w-full border rounded-lg px-3 py-2 text-sm">
                    <option value="PERCENT">PERCENT</option>
                    <option value="FLAT">FLAT</option>
                    <option value="BOGO">BOGO</option>
                  </select>
                </div>
                {form.type !== 'BOGO' && (
                  <div>
                    <label className="block text-xs font-semibold text-gray-600 mb-1">Value *</label>
                    <input type="number" step="0.01" value={form.value} onChange={(e) => setForm({ ...form, value: e.target.value })} className="w-full border rounded-lg px-3 py-2 text-sm" />
                    {errors.value && <p className="text-xs text-red-600">{errors.value}</p>}
                  </div>
                )}
                {form.type === 'PERCENT' && (
                  <div>
                    <label className="block text-xs font-semibold text-gray-600 mb-1">Max Discount Cap ({getActiveCurrencySymbol()})</label>
                    <input type="number" value={form.maxDiscountINR} onChange={(e) => setForm({ ...form, maxDiscountINR: e.target.value })} className="w-full border rounded-lg px-3 py-2 text-sm" />
                  </div>
                )}
              </div>

              {form.type === 'BOGO' && (
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 bg-gray-50 p-3 rounded-xl">
                  <div>
                    <label className="block text-xs font-semibold mb-1">Buy Qty</label>
                    <input type="number" min={1} value={form.bogo.buyQty} onChange={(e) => setForm({ ...form, bogo: { ...form.bogo, buyQty: Number(e.target.value) } })} className="w-full border rounded px-2 py-1 text-sm" />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold mb-1">Get Qty</label>
                    <input type="number" min={1} value={form.bogo.getQty} onChange={(e) => setForm({ ...form, bogo: { ...form.bogo, getQty: Number(e.target.value) } })} className="w-full border rounded px-2 py-1 text-sm" />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold mb-1">Get Discount %</label>
                    <input type="number" min={1} max={100} value={form.bogo.getDiscountPercent} onChange={(e) => setForm({ ...form, bogo: { ...form.bogo, getDiscountPercent: Number(e.target.value) } })} className="w-full border rounded px-2 py-1 text-sm" />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold mb-1">Scope</label>
                    <select value={form.bogo.scope} onChange={(e) => setForm({ ...form, bogo: { ...form.bogo, scope: e.target.value } })} className="w-full border rounded px-2 py-1 text-sm">
                      <option value="SAME_ITEM">SAME_ITEM</option>
                      <option value="SAME_CATEGORY">SAME_CATEGORY</option>
                    </select>
                  </div>
                </div>
              )}

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-gray-600 mb-1">Min Bill ({getActiveCurrencySymbol()})</label>
                  <input type="number" value={form.conditions.minBillINR} onChange={(e) => setForm({ ...form, conditions: { ...form.conditions, minBillINR: e.target.value } })} className="w-full border rounded-lg px-2 py-1.5 text-sm" />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-gray-600 mb-1">Time From (IST)</label>
                  <input placeholder="12:00" value={form.conditions.timeFrom} onChange={(e) => setForm({ ...form, conditions: { ...form.conditions, timeFrom: e.target.value } })} className="w-full border rounded-lg px-2 py-1.5 text-sm" />
                  {errors.timeFrom && <p className="text-xs text-red-600">{errors.timeFrom}</p>}
                </div>
                <div>
                  <label className="block text-xs font-semibold text-gray-600 mb-1">Time To (IST)</label>
                  <input placeholder="16:00" value={form.conditions.timeTo} onChange={(e) => setForm({ ...form, conditions: { ...form.conditions, timeTo: e.target.value } })} className="w-full border rounded-lg px-2 py-1.5 text-sm" />
                  {errors.timeTo && <p className="text-xs text-red-600">{errors.timeTo}</p>}
                </div>
                <div>
                  <label className="block text-xs font-semibold text-gray-600 mb-1">Total Limit (opt)</label>
                  <input type="number" value={form.totalUsageLimit} onChange={(e) => setForm({ ...form, totalUsageLimit: e.target.value })} className="w-full border rounded-lg px-2 py-1.5 text-sm" />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-gray-600 mb-1">Per-Customer Limit</label>
                  <input type="number" value={form.perCustomerLimit ?? ''} onChange={(e) => setForm({ ...form, perCustomerLimit: e.target.value ? Number(e.target.value) : null })} className="w-full border rounded-lg px-2 py-1.5 text-sm" />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-gray-600 mb-1">Valid From</label>
                  <input type="date" value={form.validFrom} onChange={(e) => setForm({ ...form, validFrom: e.target.value })} className="w-full border rounded-lg px-2 py-1.5 text-sm" />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-gray-600 mb-1">Valid To</label>
                  <input type="date" value={form.validTo} onChange={(e) => setForm({ ...form, validTo: e.target.value })} className="w-full border rounded-lg px-2 py-1.5 text-sm" />
                  {errors.validTo && <p className="text-xs text-red-600">{errors.validTo}</p>}
                </div>
                <div>
                  <label className="block text-xs font-semibold text-gray-600 mb-1">Audience</label>
                  <select value={form.audience.type} onChange={(e) => setForm({ ...form, audience: { ...form.audience, type: e.target.value } })} className="w-full border rounded-lg px-2 py-1.5 text-sm">
                    <option value="ALL">ALL</option>
                    <option value="NEW_CUSTOMERS">NEW_CUSTOMERS</option>
                    <option value="TIERS">TIERS</option>
                    <option value="SEGMENTS">SEGMENTS</option>
                    <option value="SPECIFIC_CUSTOMERS">SPECIFIC_CUSTOMERS</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                <div>
                  <span className="font-bold text-gray-700 block mb-1">Categories (opt)</span>
                  <div className="max-h-28 overflow-y-auto border rounded-lg p-2 space-y-1">
                    {categories.map((c) => (
                      <label key={c._id} className="flex items-center gap-2">
                        <input
                          type="checkbox"
                          checked={form.applicability.categoryIds.includes(c._id)}
                          onChange={() => {
                            const cur = form.applicability.categoryIds;
                            setForm({
                              ...form,
                              applicability: {
                                ...form.applicability,
                                categoryIds: cur.includes(c._id) ? cur.filter((x: string) => x !== c._id) : [...cur, c._id],
                              },
                            });
                          }}
                        />
                        {c.name}
                      </label>
                    ))}
                  </div>
                </div>
                <div>
                  <span className="font-bold text-gray-700 block mb-1">Branches (empty = all)</span>
                  <div className="max-h-28 overflow-y-auto border rounded-lg p-2 space-y-1">
                    {branches.map((b) => (
                      <label key={b._id} className="flex items-center gap-2">
                        <input
                          type="checkbox"
                          checked={form.branchIds.includes(b._id)}
                          onChange={() => {
                            const cur = form.branchIds;
                            setForm({
                              ...form,
                              branchIds: cur.includes(b._id) ? cur.filter((x: string) => x !== b._id) : [...cur, b._id],
                            });
                          }}
                        />
                        {b.name}
                      </label>
                    ))}
                    {menuItems.length > 0 && <span className="sr-only">{menuItems.length}</span>}
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap gap-4 text-xs">
                {DAYS.map((d, idx) => (
                  <button
                    type="button"
                    key={d}
                    onClick={() => {
                      const cur = form.conditions.daysOfWeek || [];
                      setForm({
                        ...form,
                        conditions: {
                          ...form.conditions,
                          daysOfWeek: cur.includes(idx) ? cur.filter((x: number) => x !== idx) : [...cur, idx],
                        },
                      });
                    }}
                    className={`px-2 py-1 rounded border font-semibold ${
                      form.conditions.daysOfWeek?.includes(idx) ? 'bg-maroon text-white border-maroon' : 'bg-gray-50'
                    }`}
                  >
                    {d}
                  </button>
                ))}
              </div>

              {form.audience.type === 'TIERS' && (
                <div className="flex gap-2 text-xs">
                  {TIERS.map((t) => (
                    <label key={t} className="flex items-center gap-1">
                      <input
                        type="checkbox"
                        checked={form.audience.tiers?.includes(t)}
                        onChange={() => {
                          const cur = form.audience.tiers || [];
                          setForm({ ...form, audience: { ...form.audience, tiers: cur.includes(t) ? cur.filter((x: string) => x !== t) : [...cur, t] } });
                        }}
                      />
                      {t}
                    </label>
                  ))}
                </div>
              )}

              {form.audience.type === 'SEGMENTS' && (
                <div className="flex gap-2 text-xs">
                  {SEGMENTS.map((s) => (
                    <label key={s} className="flex items-center gap-1">
                      <input
                        type="checkbox"
                        checked={form.audience.segments?.includes(s)}
                        onChange={() => {
                          const cur = form.audience.segments || [];
                          setForm({ ...form, audience: { ...form.audience, segments: cur.includes(s) ? cur.filter((x: string) => x !== s) : [...cur, s] } });
                        }}
                      />
                      {s}
                    </label>
                  ))}
                </div>
              )}

              <div className="flex flex-wrap gap-5 text-sm">
                <label className="flex items-center gap-2">
                  <input type="checkbox" checked={form.stacking.withTierDiscount} onChange={(e) => setForm({ ...form, stacking: { ...form.stacking, withTierDiscount: e.target.checked } })} />
                  Stacks with Tier Discount
                </label>
                <label className="flex items-center gap-2">
                  <input type="checkbox" checked={form.stacking.withPointsRedemption} onChange={(e) => setForm({ ...form, stacking: { ...form.stacking, withPointsRedemption: e.target.checked } })} />
                  Stacks with Points Redemption
                </label>
                {form.codeMode === 'SHARED' && (
                  <label className="flex items-center gap-2">
                    <input type="checkbox" checked={form.autoApply} onChange={(e) => setForm({ ...form, autoApply: e.target.checked })} />
                    Auto-Apply in POS
                  </label>
                )}
                <select value={form.visibility} onChange={(e) => setForm({ ...form, visibility: e.target.value })} className="border rounded-lg px-2 py-1 text-xs">
                  <option value="PUBLIC">PUBLIC</option>
                  <option value="PRIVATE">PRIVATE</option>
                </select>
              </div>

              <div className="flex justify-end gap-3 pt-2 border-t">
                <button type="button" onClick={() => setShowModal(false)} className="px-4 py-2 border rounded-xl text-sm font-semibold">
                  Cancel
                </button>
                <button type="submit" disabled={saving} className="px-5 py-2 bg-maroon text-white rounded-xl text-sm font-bold disabled:opacity-50">
                  {saving ? 'Saving...' : 'Save Coupon'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* DETAIL MODAL */}
      {detailCoupon && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-2xl w-full max-h-[90vh] overflow-y-auto p-6 space-y-5">
            <div className="flex justify-between items-center border-b pb-3">
              <h3 className="text-lg font-black text-gray-900">{detailCoupon.name} — Details</h3>
              <button onClick={() => setDetailCoupon(null)}><X size={20} /></button>
            </div>

            {detailCoupon.codeMode === 'UNIQUE' && (
              <div className="bg-gray-50 border rounded-xl p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <input type="number" min={1} max={10000} value={genCount} onChange={(e) => setGenCount(e.target.value)} className="w-24 border rounded-lg px-2.5 py-1.5 text-sm" />
                    <button onClick={handleGenerateCodes} disabled={generating} className="px-3.5 py-1.5 bg-maroon text-white rounded-lg text-xs font-bold">
                      {generating ? 'Generating...' : 'Generate Codes'}
                    </button>
                  </div>
                  <button onClick={handleDownloadCsv} className="px-3 py-1.5 border rounded-lg text-xs font-bold flex items-center gap-1.5 bg-white">
                    <Download size={14} /> Export Available CSV
                  </button>
                </div>
                <div className="max-h-40 overflow-y-auto space-y-1 text-xs font-mono">
                  {codes.map((c) => (
                    <div key={c._id} className="flex justify-between bg-white px-3 py-1.5 rounded border">
                      <span>{c.code}</span>
                      <span className="font-sans font-semibold text-gray-600">{c.status}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            <div>
              <h4 className="text-xs font-bold uppercase text-gray-500 mb-2">Recent Redemptions ({redemptions.length})</h4>
              {redemptions.length === 0 ? (
                <p className="text-sm text-gray-500">No redemptions yet.</p>
              ) : (
                <div className="space-y-1.5 text-xs">
                  {redemptions.map((r) => (
                    <div key={r._id} className="flex justify-between items-center bg-gray-50 px-3 py-2 rounded-lg">
                      <div>
                        <span className="font-bold">{r.customerId?.name || 'Guest'}</span>
                        <span className="text-gray-500 ml-2">{r.channel} • {r.status}</span>
                      </div>
                      <span className="font-bold text-maroon">−{formatMoney(r.discountINR)}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
