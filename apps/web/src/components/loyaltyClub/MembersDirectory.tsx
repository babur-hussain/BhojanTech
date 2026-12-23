import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ChevronRight,
  Crown,
  Filter,
  Loader2,
  MapPin,
  Search,
  ShieldCheck,
  Sparkles,
  Users,
} from 'lucide-react';
import { Permission, UserRole } from '@restaurant/types';
import { api } from '../../utils/api';
import { useAuth } from '../../context/AuthContext';
import { resolveEffectivePermissions } from '../../config/navigation';
import { useLoyaltyClubOptional } from './LoyaltyClubContext';
import { toast } from '../../utils/feedback';
import { formatMoney } from '../../utils/format';

interface MemberRow {
  _id: string;
  name: string;
  phone: string;
  tier: string;
  segment: string;
  loyaltyPoints: number;
  totalVisits: number;
  totalSpend: number;
  lastVisitDate?: string;
  consentState?: {
    WHATSAPP?: { MARKETING?: string; LOYALTY_UPDATES?: string };
    SMS?: { MARKETING?: string };
  };
  rfm?: { segment?: string; r?: number; f?: number; m?: number };
  churn?: { level?: string; score?: number };
  clv12mINR?: number;
}

const RFM_SEGMENTS = [
  'Champions',
  'Loyal',
  'Potential Loyalist',
  'New',
  'Promising',
  'Needs Attention',
  'About to Sleep',
  'At Risk',
  'Cannot Lose',
  'Hibernating',
  'Lost',
];

export interface MembersDirectoryProps {
  branchId?: string;
  onSelectCustomer: (customerId: string) => void;
}

export default function MembersDirectory({
  branchId: propBranchId,
  onSelectCustomer,
}: MembersDirectoryProps) {
  const { user } = useAuth();
  const clubCtx = useLoyaltyClubOptional();
  const effectivePerms = useMemo(() => resolveEffectivePermissions(user), [user]);
  const isOwner = user?.role === UserRole.SUPER_OWNER || user?.role === UserRole.OWNER;
  const canUnmaskPhone = isOwner || effectivePerms.includes(Permission.ANALYTICS_EXPORT);

  const allowedBranches = clubCtx?.allowedBranches || [];
  const parentBranchId = propBranchId ?? clubCtx?.selectedBranchId ?? 'ALL';

  const [localBranchFilter, setLocalBranchFilter] = useState<string>(parentBranchId);
  useEffect(() => {
    setLocalBranchFilter(parentBranchId);
  }, [parentBranchId]);

  const effectiveBranchParam =
    parentBranchId !== 'ALL'
      ? parentBranchId
      : localBranchFilter !== 'ALL'
      ? localBranchFilter
      : undefined;

  const [search, setSearch] = useState('');
  const [tierFilter, setTierFilter] = useState('');
  const [rfmFilter, setRfmFilter] = useState('');
  const [riskFilter, setRiskFilter] = useState('');
  const [consentFilter, setConsentFilter] = useState('');

  const [members, setMembers] = useState<MemberRow[]>([]);
  const [total, setTotal] = useState(0);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);

  const fetchMembers = useCallback(
    async (cursor?: string | null) => {
      if (cursor) setLoadingMore(true);
      else setLoading(true);

      try {
        const params = new URLSearchParams();
        params.set('mode', 'directory');
        params.set('maskPhones', '1');
        params.set('includeInsights', '1');
        params.set('limit', '30');
        if (search.trim()) params.set('q', search.trim());
        if (tierFilter) params.set('tier', tierFilter);
        if (rfmFilter) params.set('rfmSegment', rfmFilter);
        if (riskFilter) params.set('risk', riskFilter);
        if (consentFilter) params.set('consent', consentFilter);
        if (effectiveBranchParam) params.set('branchId', effectiveBranchParam);
        else if (parentBranchId === 'ALL') params.set('branchId', 'ALL');
        if (cursor) params.set('cursor', cursor);

        const res = await api.get(`/customers?${params.toString()}`);
        const rows: MemberRow[] = res.data?.customers || [];
        if (cursor) {
          setMembers((prev) => [...prev, ...rows]);
        } else {
          setMembers(rows);
        }
        setTotal(res.data?.total ?? rows.length);
        setNextCursor(res.data?.nextCursor || null);
        setHasMore(Boolean(res.data?.hasMore));
      } catch (err: any) {
        toast.error(err?.response?.data?.error || 'Failed to load members');
      } finally {
        setLoading(false);
        setLoadingMore(false);
      }
    },
    [
      search,
      tierFilter,
      rfmFilter,
      riskFilter,
      consentFilter,
      effectiveBranchParam,
      parentBranchId,
    ]
  );

  useEffect(() => {
    const timer = setTimeout(() => {
      fetchMembers(null);
    }, 200);
    return () => clearTimeout(timer);
  }, [fetchMembers]);

  const activeBranchName = useMemo(() => {
    if (!effectiveBranchParam) return 'All Allowed Branches';
    return (
      allowedBranches.find((b) => b._id === effectiveBranchParam)?.name || 'Selected Branch'
    );
  }, [effectiveBranchParam, allowedBranches]);

  return (
    <div className="space-y-4">
      {/* Header summary */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-black text-gray-900 flex items-center gap-2">
            <Users size={19} className="text-maroon" />
            Members Directory &amp; Customer 360°
          </h2>
          <p className="text-xs text-gray-500">
            Click any member to open their full 360° profile (points, vouchers, stamps, wallet, DPDP
            consent &amp; AI/NBO insights).{' '}
            {!canUnmaskPhone && (
              <span className="font-semibold text-amber-700">
                Phone numbers masked (requires Analytics Export permission to unmask).
              </span>
            )}
          </p>
        </div>
        <div className="flex items-center gap-2 text-xs font-bold text-gray-600 bg-gray-100 px-3 py-1.5 rounded-xl shrink-0">
          <MapPin size={13} className="text-maroon" />
          <span>{activeBranchName}</span>
          <span className="text-gray-400">·</span>
          <span>{total.toLocaleString()} members</span>
        </div>
      </div>

      {/* Filters bar */}
      <div className="bg-gray-50 border border-gray-200 rounded-xl p-3 space-y-2.5">
        <div className="flex flex-col md:flex-row gap-2.5">
          <div className="relative flex-1">
            <Search size={15} className="absolute left-3 top-2.5 text-gray-400" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search member by name or phone (10 digits or last 4)..."
              className="w-full pl-9 pr-3 py-2 bg-white border border-gray-200 rounded-lg text-xs font-medium focus:outline-none focus:ring-2 focus:ring-maroon/20"
            />
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Filter size={14} className="text-gray-400 hidden sm:block" />
            <select
              value={tierFilter}
              onChange={(e) => setTierFilter(e.target.value)}
              aria-label="Filter by tier"
              className="border border-gray-200 rounded-lg px-2.5 py-2 text-xs font-semibold bg-white"
            >
              <option value="">All Tiers</option>
              <option value="PLATINUM">Platinum</option>
              <option value="GOLD">Gold</option>
              <option value="SILVER">Silver</option>
              <option value="BRONZE">Bronze</option>
            </select>

            <select
              value={rfmFilter}
              onChange={(e) => setRfmFilter(e.target.value)}
              aria-label="Filter by RFM segment"
              className="border border-gray-200 rounded-lg px-2.5 py-2 text-xs font-semibold bg-white"
            >
              <option value="">All RFM Segments</option>
              {RFM_SEGMENTS.map((seg) => (
                <option key={seg} value={seg}>
                  {seg}
                </option>
              ))}
            </select>

            <select
              value={riskFilter}
              onChange={(e) => setRiskFilter(e.target.value)}
              aria-label="Filter by churn risk"
              className="border border-gray-200 rounded-lg px-2.5 py-2 text-xs font-semibold bg-white"
            >
              <option value="">All Churn Risks</option>
              <option value="LOW">Low Risk</option>
              <option value="MEDIUM">Medium Risk</option>
              <option value="HIGH">High Risk</option>
              <option value="LAPSED">Lapsed</option>
            </select>

            <select
              value={consentFilter}
              onChange={(e) => setConsentFilter(e.target.value)}
              aria-label="Filter by consent status"
              className="border border-gray-200 rounded-lg px-2.5 py-2 text-xs font-semibold bg-white"
            >
              <option value="">All Consent Statuses</option>
              <option value="WA_MARKETING_GRANTED">WhatsApp Marketing: Granted</option>
              <option value="WA_MARKETING_WITHDRAWN">WhatsApp Marketing: Withdrawn</option>
              <option value="WA_LOYALTY_GRANTED">WhatsApp Loyalty: Granted</option>
              <option value="SMS_MARKETING_GRANTED">SMS Marketing: Granted</option>
              <option value="NOT_RECORDED">Consent Not Recorded</option>
            </select>

            {parentBranchId === 'ALL' && allowedBranches.length > 1 && (
              <select
                value={localBranchFilter}
                onChange={(e) => setLocalBranchFilter(e.target.value)}
                aria-label="Filter members by branch"
                className="border border-gray-200 rounded-lg px-2.5 py-2 text-xs font-semibold bg-white"
              >
                <option value="ALL">All Branches</option>
                {allowedBranches.map((b) => (
                  <option key={b._id} value={b._id}>
                    {b.name}
                  </option>
                ))}
              </select>
            )}
          </div>
        </div>
      </div>

      {/* Members Table */}
      <div className="bg-white border border-gray-200 rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs whitespace-nowrap">
            <thead className="bg-gray-50 text-gray-500 border-b border-gray-200 uppercase">
              <tr>
                <th className="px-4 py-3 font-bold">Member</th>
                <th className="px-4 py-3 font-bold">Tier</th>
                <th className="px-4 py-3 font-bold">RFM / Churn</th>
                <th className="px-4 py-3 font-bold">Consent</th>
                <th className="px-4 py-3 font-bold text-right">Points</th>
                <th className="px-4 py-3 font-bold text-right">Visits / Spend</th>
                <th className="px-4 py-3 font-bold">Last Visit</th>
                <th className="px-4 py-3 font-bold text-right">360°</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {loading ? (
                <tr>
                  <td colSpan={8} className="py-10 text-center text-gray-400">
                    <Loader2 size={18} className="animate-spin inline mr-2" />
                    Loading members...
                  </td>
                </tr>
              ) : members.length === 0 ? (
                <tr>
                  <td colSpan={8} className="py-10 text-center text-gray-500">
                    No members match the active branch &amp; filter criteria.
                  </td>
                </tr>
              ) : (
                members.map((m) => {
                  const waMkt = m.consentState?.WHATSAPP?.MARKETING;
                  return (
                    <tr
                      key={m._id}
                      onClick={() => onSelectCustomer(m._id)}
                      className="hover:bg-maroon/[0.03] cursor-pointer transition-colors"
                    >
                      <td className="px-4 py-3">
                        <div className="font-bold text-gray-900">{m.name}</div>
                        <div className="font-mono text-[11px] text-gray-500">{m.phone || '—'}</div>
                      </td>
                      <td className="px-4 py-3">
                        <span
                          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-bold tracking-wide ${
                            m.tier === 'PLATINUM'
                              ? 'bg-gray-800 text-gray-100'
                              : m.tier === 'GOLD'
                              ? 'bg-amber-100 text-amber-800'
                              : m.tier === 'SILVER'
                              ? 'bg-gray-200 text-gray-700'
                              : 'bg-orange-100 text-orange-800'
                          }`}
                        >
                          <Crown size={10} /> {m.tier || 'BRONZE'}
                        </span>
                      </td>
                      <td className="px-4 py-3">
                        {m.rfm?.segment ? (
                          <div className="space-y-0.5">
                            <span className="inline-flex items-center gap-1 font-semibold text-gray-800">
                              <Sparkles size={11} className="text-maroon" /> {m.rfm.segment}
                            </span>
                            {m.churn?.level && (
                              <div className="text-[11px] text-gray-500">
                                Churn: <b>{m.churn.level}</b> ({m.churn.score ?? 0})
                              </div>
                            )}
                          </div>
                        ) : (
                          <span className="text-gray-400">{m.segment || 'NEW'}</span>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        <span
                          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold ${
                            waMkt === 'GRANTED'
                              ? 'bg-emerald-100 text-emerald-700'
                              : waMkt === 'WITHDRAWN'
                              ? 'bg-red-100 text-red-700'
                              : 'bg-gray-100 text-gray-600'
                          }`}
                        >
                          <ShieldCheck size={10} />
                          {waMkt === 'GRANTED'
                            ? 'WA Opt-In'
                            : waMkt === 'WITHDRAWN'
                            ? 'WA Opt-Out'
                            : 'Unrecorded'}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-right font-black text-maroon">
                        {(m.loyaltyPoints ?? 0).toLocaleString()}
                      </td>
                      <td className="px-4 py-3 text-right">
                        <div className="font-semibold text-gray-900">
                          {formatMoney(m.totalSpend ?? 0)}
                        </div>
                        <div className="text-[11px] text-gray-400">{m.totalVisits ?? 0} visits</div>
                      </td>
                      <td className="px-4 py-3 text-gray-500">
                        {m.lastVisitDate ? new Date(m.lastVisitDate).toLocaleDateString() : '—'}
                      </td>
                      <td className="px-4 py-3 text-right">
                        <span className="inline-flex items-center gap-1 text-maroon font-bold">
                          Open <ChevronRight size={14} />
                        </span>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {hasMore && nextCursor && (
        <div className="flex justify-center">
          <button
            type="button"
            disabled={loadingMore}
            onClick={() => fetchMembers(nextCursor)}
            className="px-4 py-2 rounded-xl border border-gray-200 bg-white hover:bg-gray-50 text-xs font-bold text-gray-700 disabled:opacity-50"
          >
            {loadingMore ? 'Loading more...' : 'Load More Members'}
          </button>
        </div>
      )}
    </div>
  );
}
