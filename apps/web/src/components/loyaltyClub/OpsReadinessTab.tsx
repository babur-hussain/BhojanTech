import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Copy,
  CreditCard,
  Database,
  Play,
  RefreshCw,
  ShieldAlert,
  Sparkles,
  Wrench,
  X,
  XCircle,
} from 'lucide-react';
import { toast } from '../../utils/feedback';
import { Permission, UserRole } from '@restaurant/types';
import { api } from '../../utils/api';
import { formatMoney } from '../../utils/format';
import { useAuth } from '../../context/AuthContext';
import { resolveEffectivePermissions } from '../../config/navigation';
import { useLoyaltyClub } from './LoyaltyClubContext';

const INCIDENT_KINDS = [
  'ALL',
  'LOYALTY_SHORTFALL',
  'COUPON_OVERRUN',
  'VOUCHER_OVERRUN',
  'STAMP_REVERSAL_AFTER_USE',
  'WALLET_RECONCILIATION',
  'WALLET_TOPUP_MISMATCH',
  'WALLET_BALANCE_CAP_OVERRUN',
  'WALLET_HOLD_SHORTFALL',
  'WALLET_LATE_CAPTURE',
  'WALLET_SPEND_REVERSAL',
  'MESSAGING_FAILURE_SPIKE',
  'MESSAGING_BUDGET_AUTO_PAUSE',
  'GIFTCARD_REVEAL_FAILED',
  'WALLET_TOPUP_REFUND_DISPUTE',
  'GIFTCARD_REFUND_DISPUTE',
  'ORDER_REFUND_DISPUTE',
] as const;

function getTodayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

function getDaysAgoIso(days: number): string {
  const d = new Date();
  d.setDate(d.getDate() - days);
  return d.toISOString().slice(0, 10);
}

export const OpsReadinessTab: React.FC = () => {
  const { user } = useAuth();
  const effectivePerms = useMemo(() => resolveEffectivePermissions(user), [user]);
  const isOwner = user?.role === UserRole.SUPER_OWNER || user?.role === UserRole.OWNER;
  const canReadReadiness = isOwner || effectivePerms.includes(Permission.SETTINGS_MANAGE);
  const canManageIncidents =
    isOwner ||
    effectivePerms.includes(Permission.LOYALTY_MANAGE) ||
    effectivePerms.includes(Permission.SETTINGS_MANAGE);
  const canManageWallet =
    isOwner ||
    effectivePerms.includes(Permission.WALLET_MANAGE) ||
    effectivePerms.includes(Permission.SETTINGS_MANAGE);

  const { selectedBranchId, moduleFlags, navigateToSection } = useLoyaltyClub();

  // Readiness & Kill-switch state
  const [readiness, setReadiness] = useState<any | null>(null);
  const [readinessDenied, setReadinessDenied] = useState(false);
  const [messagingPausedFlag, setMessagingPausedFlag] = useState<boolean>(false);
  const [loadingOps, setLoadingOps] = useState(true);

  // Incidents state
  const [incidentStatus, setIncidentStatus] = useState<'OPEN' | 'RESOLVED'>('OPEN');
  const [incidentKind, setIncidentKind] = useState<string>('ALL');
  const [incidents, setIncidents] = useState<any[]>([]);
  const [resolvingIncident, setResolvingIncident] = useState<any | null>(null);
  const [resolveAction, setResolveAction] = useState<'WRITTEN_OFF' | 'RECOVERED'>('WRITTEN_OFF');
  const [resolveNote, setResolveNote] = useState('');
  const [resolvingSubmit, setResolvingSubmit] = useState(false);

  // Reissue gift card state (one-time code wiped when closed)
  const [reissueCodeModal, setReissueCodeModal] = useState<{
    giftCard: any;
    code?: string;
  } | null>(null);
  const [reissuingId, setReissuingId] = useState<string | null>(null);

  // Owner maintenance: Diagnostics
  const [diagRunning, setDiagRunning] = useState(false);
  const [diagResult, setDiagResult] = useState<any | null>(null);

  // Owner maintenance: Insights Snapshot Rebuild
  const [rebuildFrom, setRebuildFrom] = useState(getDaysAgoIso(30));
  const [rebuildTo, setRebuildTo] = useState(getTodayIso());
  const [rebuilding, setRebuilding] = useState(false);
  const [rebuildResult, setRebuildResult] = useState<any | null>(null);

  // Owner maintenance: Milestone Backfill
  const [milestones, setMilestones] = useState<any[]>([]);
  const [selectedMilestoneId, setSelectedMilestoneId] = useState<string>('');
  const [backfillPreview, setBackfillPreview] = useState<any | null>(null);
  const [backfillLoading, setBackfillLoading] = useState(false);

  const branchQs = useMemo(
    () =>
      selectedBranchId && selectedBranchId !== 'ALL'
        ? `&branchId=${encodeURIComponent(selectedBranchId)}`
        : '&branchId=ALL',
    [selectedBranchId]
  );

  const loadData = useCallback(async () => {
    setLoadingOps(true);
    try {
      const [readyRes, incRes, msgRes, msRes] = await Promise.all([
        canReadReadiness
          ? api.get('/ops/readiness').catch((err: any) => {
              if (err?.response?.status === 403) setReadinessDenied(true);
              return null;
            })
          : Promise.resolve(null),
        canManageIncidents
          ? api
              .get(`/loyalty/incidents?status=${incidentStatus}${branchQs}`)
              .catch(() => null)
          : Promise.resolve(null),
        api.get('/messaging/settings').catch(() => null),
        isOwner ? api.get('/milestones').catch(() => null) : Promise.resolve(null),
      ]);

      if (readyRes?.data) {
        setReadiness(readyRes.data);
        setReadinessDenied(false);
      } else if (!canReadReadiness) {
        setReadinessDenied(true);
      }

      if (incRes?.data) {
        setIncidents(Array.isArray(incRes.data.incidents) ? incRes.data.incidents : []);
      }

      if (msgRes?.data?.settings) {
        setMessagingPausedFlag(Boolean(msgRes.data.settings.messagingPaused));
      }

      if (msRes?.data?.milestones) {
        const list = Array.isArray(msRes.data.milestones) ? msRes.data.milestones : [];
        setMilestones(list);
        if (list.length > 0 && !selectedMilestoneId) {
          setSelectedMilestoneId(list[0]._id);
        }
      }
    } finally {
      setLoadingOps(false);
    }
  }, [canReadReadiness, canManageIncidents, incidentStatus, branchQs, isOwner, selectedMilestoneId]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const filteredIncidents = useMemo(() => {
    if (incidentKind === 'ALL') return incidents;
    return incidents.filter((inc) => inc.kind === incidentKind);
  }, [incidents, incidentKind]);

  const getFixTargetForCheck = (
    key: string
  ): { label: string; section: any; subtab?: string } | null => {
    switch (key) {
      case 'journey_templates':
        return { label: 'Review Templates', section: 'messaging', subtab: 'templates' };
      case 'loomiflow':
      case 'webhook_secrets':
      case 'consent_capture':
        return { label: 'Open Messaging', section: 'messaging', subtab: 'settings' };
      case 'journeys_enabled_flag':
      case 'legacy_opt_in_mode':
      case 'wallet_giftcard_secrets':
        return { label: 'Configure in Setup', section: 'setup' };
      case 'reconciliation_status':
        return { label: 'Open Wallet Reconcile', section: 'wallet', subtab: 'reconcile' };
      case 'last_snapshot_date':
        return { label: 'Open Insights', section: 'insights' };
      default:
        return null;
    }
  };

  const handleResolveSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!resolvingIncident) return;
    if (resolveNote.trim().length < 5) {
      toast.error('Resolution note must be at least 5 characters.');
      return;
    }
    setResolvingSubmit(true);
    try {
      await api.post(`/loyalty/incidents/${resolvingIncident._id}/resolve`, {
        action: resolveAction,
        resolutionNote: resolveNote.trim(),
      });
      toast.success(`Incident marked ${resolveAction}`);
      setResolvingIncident(null);
      setResolveNote('');
      await loadData();
    } catch (err: any) {
      toast.error(err?.response?.data?.error || 'Failed to resolve incident');
    } finally {
      setResolvingSubmit(false);
    }
  };

  const handleReissueGiftCard = async (giftCardId: string) => {
    if (!window.confirm('Void the failed/old gift card code and generate a new one-time code?')) {
      return;
    }
    setReissuingId(giftCardId);
    try {
      const res = await api.post(`/giftcards/${giftCardId}/reissue`, {});
      setReissueCodeModal({
        giftCard: res.data?.giftCard,
        code: res.data?.code,
      });
      toast.success('Gift card reissued. Save or share the new one-time code now.');
      await loadData();
    } catch (err: any) {
      toast.error(err?.response?.data?.error || 'Gift card reissue failed');
    } finally {
      setReissuingId(null);
    }
  };

  const handleRunDiagnostics = async () => {
    if (!window.confirm('Run live Loyalty, Wallet, Coupon & Voucher invariant diagnostics?')) return;
    setDiagRunning(true);
    try {
      const res = await api.get('/loyalty/diagnostics');
      setDiagResult(res.data);
      if (res.data?.ok) {
        toast.success('All checked ledger & balance invariants passed!');
      } else {
        toast.error(`Found ${res.data?.mismatches?.length || 0} invariant mismatch(es).`);
      }
    } catch (err: any) {
      toast.error(err?.response?.data?.error || 'Failed to run diagnostics');
    } finally {
      setDiagRunning(false);
    }
  };

  const handleRebuildSnapshots = async () => {
    const start = new Date(rebuildFrom);
    const end = new Date(rebuildTo);
    const diffDays = Math.round((end.getTime() - start.getTime()) / (1000 * 60 * 60 * 24));
    if (Number.isNaN(diffDays) || diffDays < 0) {
      toast.error('End date must be on or after start date.');
      return;
    }
    if (diffDays > 180) {
      toast.error('Maximum rebuild window is 180 days per run.');
      return;
    }
    if (!window.confirm(`Rebuild Insights daily snapshots from ${rebuildFrom} to ${rebuildTo}?`)) {
      return;
    }
    setRebuilding(true);
    try {
      const res = await api.post('/insights/snapshots/rebuild', {
        from: rebuildFrom,
        to: rebuildTo,
      });
      setRebuildResult(res.data);
      toast.success('Insights snapshots rebuilt successfully');
    } catch (err: any) {
      toast.error(err?.response?.data?.error || 'Failed to rebuild insights snapshots');
    } finally {
      setRebuilding(false);
    }
  };

  const handleMilestoneBackfill = async (dryRun: boolean) => {
    if (!selectedMilestoneId) {
      toast.error('Select a milestone first.');
      return;
    }
    if (
      !dryRun &&
      !window.confirm(
        'Apply milestone backfill now? Matching customers who have not received this milestone yet will be granted rewards/points.'
      )
    ) {
      return;
    }
    setBackfillLoading(true);
    try {
      const res = await api.post(`/milestones/${selectedMilestoneId}/backfill`, { dryRun });
      setBackfillPreview(res.data);
      if (dryRun) {
        toast.success('Dry-run preview ready');
      } else {
        toast.success(`Backfill applied: ${res.data?.grantedCount ?? 0} grant(s) issued`);
      }
    } catch (err: any) {
      toast.error(err?.response?.data?.error || 'Milestone backfill failed');
    } finally {
      setBackfillLoading(false);
    }
  };

  const activeKillSwitches: string[] = [];
  if (!moduleFlags.journeysKillSwitch) {
    activeKillSwitches.push('JOURNEYS_ENABLED=false (Server env kill switch disables outbound journeys)');
  }
  if (messagingPausedFlag) {
    activeKillSwitches.push('Messaging Emergency Pause is ON (Outbound marketing paused in Setup)');
  }
  if (!moduleFlags.loyalty) activeKillSwitches.push('Loyalty Points engine is disabled in Setup');
  if (!moduleFlags.wallet) activeKillSwitches.push('Store Wallet is disabled in Setup');
  if (!moduleFlags.giftcards) activeKillSwitches.push('Gift Cards are disabled in Setup');

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-gray-100 pb-4">
        <div>
          <h2 className="text-lg font-black text-gray-900 flex items-center gap-2">
            <Activity className="text-maroon" size={20} />
            Operations, Incidents &amp; Readiness Center
          </h2>
          <p className="text-xs text-gray-500 mt-0.5">
            Monitor production readiness, emergency kill-switches, financial/messaging incidents, and owner diagnostics.
          </p>
        </div>
        <button
          type="button"
          onClick={loadData}
          disabled={loadingOps}
          className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-gray-200 bg-white text-xs font-bold text-gray-700 hover:bg-gray-50"
        >
          <RefreshCw size={13} className={loadingOps ? 'animate-spin' : ''} /> Refresh Ops
        </button>
      </div>

      {/* Emergency Kill-Switch Banner */}
      <div
        className={`rounded-2xl border p-4 space-y-2 ${
          activeKillSwitches.length > 0
            ? 'bg-amber-50 border-amber-200 text-amber-950'
            : 'bg-emerald-50 border-emerald-200 text-emerald-950'
        }`}
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs font-black">
            <ShieldAlert size={16} />
            {activeKillSwitches.length > 0
              ? 'Active Kill Switches & Paused Modules (Read-Only Indicators)'
              : 'All Runtime Kill Switches Clear'}
          </div>
          <button
            type="button"
            onClick={() => navigateToSection('setup')}
            className="text-xs font-bold underline text-maroon"
          >
            Manage in Setup →
          </button>
        </div>
        {activeKillSwitches.length > 0 ? (
          <ul className="list-disc pl-5 text-xs space-y-1">
            {activeKillSwitches.map((item, idx) => (
              <li key={idx}>{item}</li>
            ))}
          </ul>
        ) : (
          <p className="text-xs">
            JOURNEYS_ENABLED is active and primary modules are enabled.
          </p>
        )}
      </div>

      {/* Live Readiness Checklist */}
      <section className="rounded-2xl border border-gray-200 overflow-hidden">
        <div className="px-5 py-3.5 bg-gray-50 border-b border-gray-200 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-black text-gray-900">Production Readiness Checklist</h3>
            <p className="text-xs text-gray-500">
              Live system checks from database indexes, secrets, templates, cron heartbeats &amp; reconciliation.
            </p>
          </div>
          {readiness?.summary && (
            <div className="flex items-center gap-2 text-xs font-bold">
              <span className="px-2.5 py-0.5 rounded-full bg-emerald-100 text-emerald-800">
                {readiness.summary.pass} Pass
              </span>
              <span className="px-2.5 py-0.5 rounded-full bg-amber-100 text-amber-800">
                {readiness.summary.warn} Warn
              </span>
              <span className="px-2.5 py-0.5 rounded-full bg-red-100 text-red-800">
                {readiness.summary.fail} Fail
              </span>
            </div>
          )}
        </div>

        {readinessDenied ? (
          <div className="p-5 text-xs text-gray-600">
            Detailed infrastructure readiness checks require <code className="font-mono">SETTINGS_MANAGE</code> permission. Contact the restaurant owner for system-level checks.
          </div>
        ) : !readiness ? (
          <div className="p-5 text-xs text-gray-500">Loading readiness checks...</div>
        ) : (
          <div className="divide-y divide-gray-100">
            {(readiness.checks || []).map((c: any) => {
              const fixTarget = getFixTargetForCheck(c.key);
              return (
                <div
                  key={c.key}
                  className="px-5 py-3 flex flex-col md:flex-row md:items-center justify-between gap-2 text-xs"
                >
                  <div className="flex items-start gap-2.5">
                    {c.status === 'pass' && (
                      <CheckCircle2 size={16} className="text-emerald-600 shrink-0 mt-0.5" />
                    )}
                    {c.status === 'warn' && (
                      <AlertTriangle size={16} className="text-amber-600 shrink-0 mt-0.5" />
                    )}
                    {c.status === 'fail' && (
                      <XCircle size={16} className="text-red-600 shrink-0 mt-0.5" />
                    )}
                    <div>
                      <p className="font-bold text-gray-900">{c.label}</p>
                      <p className="text-gray-600 mt-0.5">{c.detail}</p>
                      {c.fixHint && (
                        <p className="text-amber-700 font-medium mt-0.5">{c.fixHint}</p>
                      )}
                    </div>
                  </div>
                  {c.status !== 'pass' && fixTarget && (
                    <button
                      type="button"
                      onClick={() =>
                        navigateToSection(fixTarget.section, { subtab: fixTarget.subtab })
                      }
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-gray-200 bg-white font-bold text-maroon hover:bg-gray-50 shrink-0 self-start md:self-center"
                    >
                      {fixTarget.label} <ArrowRight size={12} />
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Unified Incidents Queue */}
      {canManageIncidents && (
        <section className="rounded-2xl border border-gray-200 overflow-hidden">
          <div className="px-5 py-3.5 bg-gray-50 border-b border-gray-200 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-black text-gray-900">Unified Incidents Queue</h3>
              <p className="text-xs text-gray-500">
                Points shortfalls, coupon/voucher overruns, stamp reversals, wallet mismatches, gift card reveal failures &amp; messaging spikes.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <div className="flex rounded-lg border border-gray-200 bg-white p-0.5">
                {(['OPEN', 'RESOLVED'] as const).map((st) => (
                  <button
                    key={st}
                    type="button"
                    onClick={() => setIncidentStatus(st)}
                    className={`px-3 py-1 rounded-md font-bold ${
                      incidentStatus === st
                        ? 'bg-maroon text-white'
                        : 'text-gray-600 hover:text-gray-900'
                    }`}
                  >
                    {st}
                  </button>
                ))}
              </div>
              <select
                value={incidentKind}
                onChange={(e) => setIncidentKind(e.target.value)}
                className="border border-gray-200 rounded-lg px-2.5 py-1.5 text-xs font-bold bg-white"
              >
                {INCIDENT_KINDS.map((k) => (
                  <option key={k} value={k}>
                    {k === 'ALL' ? 'All Incident Kinds' : k}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {filteredIncidents.length === 0 ? (
            <div className="p-8 text-center text-xs text-gray-500">
              No {incidentStatus.toLowerCase()} incidents matching filter.
            </div>
          ) : (
            <div className="divide-y divide-gray-100">
              {filteredIncidents.map((inc) => (
                <div
                  key={inc._id}
                  className="p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3 text-xs"
                >
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="px-2 py-0.5 rounded-full bg-gray-100 text-gray-800 font-black">
                        {inc.kind || 'INCIDENT'}
                      </span>
                      <span
                        className={`px-2 py-0.5 rounded-full font-bold ${
                          inc.status === 'OPEN'
                            ? 'bg-amber-100 text-amber-800'
                            : 'bg-emerald-100 text-emerald-800'
                        }`}
                      >
                        {inc.status}
                      </span>
                      {inc.shortfallPoints > 0 && (
                        <span className="text-red-600 font-bold">
                          Shortfall: {inc.shortfallPoints} pts
                        </span>
                      )}
                      {inc.shortfallINR > 0 && (
                        <span className="text-red-600 font-bold">
                          Shortfall: {formatMoney(inc.shortfallINR)}
                        </span>
                      )}
                      <span className="text-gray-400">
                        {inc.createdAt ? new Date(inc.createdAt).toLocaleString() : ''}
                      </span>
                    </div>
                    {inc.notes && <p className="text-gray-700">{inc.notes}</p>}
                    {inc.resolutionNote && (
                      <p className="text-emerald-800 font-medium">
                        Resolution ({inc.action}): {inc.resolutionNote}
                      </p>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    {inc.giftCardId && canManageWallet && inc.status === 'OPEN' && (
                      <button
                        type="button"
                        onClick={() => handleReissueGiftCard(String(inc.giftCardId))}
                        disabled={reissuingId === String(inc.giftCardId)}
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-indigo-600 text-white font-bold hover:bg-indigo-700 disabled:opacity-50"
                      >
                        <CreditCard size={12} />
                        {reissuingId === String(inc.giftCardId)
                          ? 'Reissuing...'
                          : 'Reissue Gift Card'}
                      </button>
                    )}
                    {inc.status === 'OPEN' && (
                      <button
                        type="button"
                        onClick={() => {
                          setResolvingIncident(inc);
                          setResolveAction('WRITTEN_OFF');
                          setResolveNote('');
                        }}
                        className="px-3 py-1.5 rounded-lg bg-maroon text-white font-bold hover:bg-maroon/90"
                      >
                        Resolve
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {/* Owner Maintenance Tools (OWNER / SUPER_OWNER only) */}
      {isOwner && (
        <section className="rounded-2xl border border-gray-200 p-5 space-y-5">
          <div>
            <h3 className="text-sm font-black text-gray-900 flex items-center gap-2">
              <Wrench size={16} className="text-maroon" /> Owner Maintenance Tools
            </h3>
            <p className="text-xs text-gray-500">
              High-privilege integrity checks, insights rebuild, and milestone backfills.
            </p>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            {/* 1. Invariant Diagnostics */}
            <div className="rounded-xl border border-gray-200 p-4 space-y-3 bg-gray-50/50">
              <div className="flex items-center gap-2 font-black text-xs text-gray-900">
                <Database size={15} className="text-indigo-600" /> Ledger Invariant Diagnostics
              </div>
              <p className="text-xs text-gray-600">
                Audits Loyalty points/lots/holds, Wallet buckets/ledger, Coupon usage, and Voucher states.
              </p>
              <button
                type="button"
                onClick={handleRunDiagnostics}
                disabled={diagRunning}
                className="w-full py-2 px-3 rounded-xl bg-gray-900 text-white text-xs font-bold hover:bg-maroon disabled:opacity-50 inline-flex items-center justify-center gap-1.5"
              >
                <Play size={12} /> {diagRunning ? 'Scanning...' : 'Run Invariant Diagnostics'}
              </button>
              {diagResult && (
                <div className="text-[11px] bg-white border border-gray-200 rounded-xl p-2.5 space-y-1">
                  <p className={diagResult.ok ? 'font-bold text-emerald-700' : 'font-bold text-red-700'}>
                    Status: {diagResult.ok ? 'PASS (0 mismatches)' : `${diagResult.mismatches?.length || 0} Mismatch(es)`}
                  </p>
                  <p className="text-gray-500">
                    Duration: {diagResult.durationMs}ms {diagResult.timedOut ? '(partial)' : ''}
                  </p>
                  {Array.isArray(diagResult.mismatches) && diagResult.mismatches.length > 0 && (
                    <div className="max-h-28 overflow-y-auto divide-y divide-gray-100 pt-1">
                      {diagResult.mismatches.slice(0, 10).map((m: any, i: number) => (
                        <div key={i} className="py-1 text-red-800">
                          <strong>{m.category}:</strong> {m.detail}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* 2. Rebuild Insights Snapshots */}
            <div className="rounded-xl border border-gray-200 p-4 space-y-3 bg-gray-50/50">
              <div className="flex items-center gap-2 font-black text-xs text-gray-900">
                <Sparkles size={15} className="text-purple-600" /> Rebuild Insights Snapshots
              </div>
              <p className="text-xs text-gray-600">
                Backfills daily cohort &amp; RFM KPIs for a date window (max 180 days per run).
              </p>
              <div className="grid grid-cols-2 gap-2 text-xs">
                <div>
                  <label className="block text-[10px] font-bold text-gray-500 mb-0.5">From</label>
                  <input
                    type="date"
                    value={rebuildFrom}
                    onChange={(e) => setRebuildFrom(e.target.value)}
                    className="w-full border border-gray-200 rounded-lg px-2 py-1.5 bg-white font-bold"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-bold text-gray-500 mb-0.5">To</label>
                  <input
                    type="date"
                    value={rebuildTo}
                    onChange={(e) => setRebuildTo(e.target.value)}
                    className="w-full border border-gray-200 rounded-lg px-2 py-1.5 bg-white font-bold"
                  />
                </div>
              </div>
              <button
                type="button"
                onClick={handleRebuildSnapshots}
                disabled={rebuilding}
                className="w-full py-2 px-3 rounded-xl bg-purple-700 text-white text-xs font-bold hover:bg-purple-800 disabled:opacity-50"
              >
                {rebuilding ? 'Rebuilding...' : 'Rebuild Snapshots'}
              </button>
              {rebuildResult && (
                <p className="text-[11px] font-bold text-emerald-700 bg-white border border-gray-200 rounded-xl p-2">
                  Rebuilt {rebuildResult.daysProcessed ?? rebuildResult.count ?? 'selected'} day snapshot(s).
                </p>
              )}
            </div>

            {/* 3. Milestone Backfill (Dry-Run -> Apply) */}
            <div className="rounded-xl border border-gray-200 p-4 space-y-3 bg-gray-50/50">
              <div className="flex items-center gap-2 font-black text-xs text-gray-900">
                <CheckCircle2 size={15} className="text-emerald-600" /> Milestone Backfill
              </div>
              <p className="text-xs text-gray-600">
                Preview eligible historical customers first (dry-run), then explicitly apply grants.
              </p>
              <select
                value={selectedMilestoneId}
                onChange={(e) => {
                  setSelectedMilestoneId(e.target.value);
                  setBackfillPreview(null);
                }}
                className="w-full border border-gray-200 rounded-xl px-2.5 py-2 text-xs font-bold bg-white"
              >
                {milestones.length === 0 ? (
                  <option value="">No milestones configured</option>
                ) : (
                  milestones.map((m) => (
                    <option key={m._id} value={m._id}>
                      {m.name} ({m.summary || m.triggerType})
                    </option>
                  ))
                )}
              </select>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => handleMilestoneBackfill(true)}
                  disabled={backfillLoading || !selectedMilestoneId}
                  className="flex-1 py-2 px-2.5 rounded-xl border border-gray-300 bg-white text-xs font-bold text-gray-800 hover:bg-gray-100 disabled:opacity-50"
                >
                  Dry-Run Preview
                </button>
                <button
                  type="button"
                  onClick={() => handleMilestoneBackfill(false)}
                  disabled={backfillLoading || !selectedMilestoneId || !backfillPreview}
                  className="flex-1 py-2 px-2.5 rounded-xl bg-emerald-600 text-white text-xs font-bold hover:bg-emerald-700 disabled:opacity-50"
                >
                  Apply Backfill
                </button>
              </div>
              {backfillPreview && (
                <div className="text-[11px] bg-white border border-gray-200 rounded-xl p-2 space-y-0.5">
                  <p className="font-bold text-gray-800">
                    {backfillPreview.dryRun ? 'Dry-Run Result:' : 'Applied Result:'}
                  </p>
                  <p className="text-gray-600">
                    Matched: <strong>{backfillPreview.matchedCount}</strong> · Already Granted:{' '}
                    <strong>{backfillPreview.alreadyGrantedCount}</strong> ·{' '}
                    {backfillPreview.dryRun ? 'Eligible New:' : 'Granted:'}{' '}
                    <strong className="text-emerald-700">
                      {backfillPreview.dryRun
                        ? Math.max(
                            0,
                            Number(backfillPreview.matchedCount || 0) -
                              Number(backfillPreview.alreadyGrantedCount || 0)
                          )
                        : backfillPreview.grantedCount}
                    </strong>
                  </p>
                </div>
              )}
            </div>
          </div>
        </section>
      )}

      {/* Resolve Incident Modal */}
      {resolvingIncident && (
        <div
          className="fixed inset-0 z-50 bg-black/50 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => setResolvingIncident(null)}
        >
          <form
            onSubmit={handleResolveSubmit}
            onClick={(e) => e.stopPropagation()}
            className="bg-white rounded-2xl border border-gray-200 shadow-xl w-full max-w-md p-5 space-y-4 text-xs"
          >
            <div className="flex items-center justify-between">
              <h4 className="text-sm font-black text-gray-900">
                Resolve {resolvingIncident.kind}
              </h4>
              <button
                type="button"
                onClick={() => setResolvingIncident(null)}
                className="p-1 text-gray-400 hover:text-gray-700"
              >
                <X size={16} />
              </button>
            </div>
            <div>
              <label className="block font-bold text-gray-700 mb-1">Resolution Outcome</label>
              <select
                value={resolveAction}
                onChange={(e) => setResolveAction(e.target.value as 'WRITTEN_OFF' | 'RECOVERED')}
                className="w-full border border-gray-200 rounded-xl px-3 py-2 font-bold"
              >
                <option value="WRITTEN_OFF">WRITTEN_OFF</option>
                <option value="RECOVERED">RECOVERED</option>
              </select>
            </div>
            <div>
              <label className="block font-bold text-gray-700 mb-1">
                Resolution Note (min 5 chars)*
              </label>
              <textarea
                rows={3}
                required
                minLength={5}
                value={resolveNote}
                onChange={(e) => setResolveNote(e.target.value)}
                placeholder="Explain audit verification or recovery steps taken..."
                className="w-full border border-gray-200 rounded-xl px-3 py-2"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setResolvingIncident(null)}
                className="px-4 py-2 rounded-xl border border-gray-200 font-bold text-gray-700"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={resolvingSubmit}
                className="px-4 py-2 rounded-xl bg-maroon text-white font-bold hover:bg-maroon/90 disabled:opacity-50"
              >
                {resolvingSubmit ? 'Saving...' : 'Mark Resolved'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Gift Card Reissue One-Time Code Modal */}
      {reissueCodeModal && (
        <div
          className="fixed inset-0 z-50 bg-black/50 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => setReissueCodeModal(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-white rounded-2xl border border-gray-200 shadow-xl w-full max-w-md p-5 space-y-4 text-xs"
          >
            <h4 className="text-sm font-black text-gray-900">
              Reissued Gift Card Code (Shown Once)
            </h4>
            <div className="bg-indigo-50 border border-indigo-200 rounded-xl p-4 text-center">
              <p className="font-mono text-xl font-black tracking-widest text-indigo-800 select-all">
                {reissueCodeModal.code || `****${reissueCodeModal.giftCard?.codeLast4 || ''}`}
              </p>
              <p className="text-[11px] text-gray-600 mt-1">
                Face Value: {formatMoney(reissueCodeModal.giftCard?.faceValueINR ?? 0)} · Balance: {formatMoney(reissueCodeModal.giftCard?.balanceINR ?? 0)}
              </p>
            </div>
            <div className="flex justify-end gap-2">
              {reissueCodeModal.code && (
                <button
                  type="button"
                  onClick={() => {
                    navigator.clipboard?.writeText(reissueCodeModal.code!);
                    toast.success('Reissued code copied');
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-gray-200 font-bold text-gray-700"
                >
                  <Copy size={13} /> Copy
                </button>
              )}
              <button
                type="button"
                onClick={() => setReissueCodeModal(null)}
                className="px-4 py-2 rounded-xl bg-gray-900 text-white font-bold"
              >
                Close &amp; Wipe
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
