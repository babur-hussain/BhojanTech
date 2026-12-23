import React, { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Copy,
  Download,
  FileCode2,
  Megaphone,
  PauseCircle,
  PlayCircle,
  RefreshCw,
  Send,
  Shield,
  Sliders,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { Permission, UserRole } from '@restaurant/types';
import { toast } from '../utils/feedback';
import { formatMoney, getActiveCurrencySymbol } from '../utils/format';
import { api } from '../utils/api';
import { useAuth } from '../context/AuthContext';
import { resolveEffectivePermissions } from '../config/navigation';
import { useLoyaltyClubOptional } from '../components/loyaltyClub/LoyaltyClubContext';
import Campaigns from './Campaigns';

type TabKey = 'overview' | 'journeys' | 'campaigns' | 'templates' | 'logs' | 'compliance';
const VALID_TABS: TabKey[] = ['overview', 'journeys', 'campaigns', 'templates', 'logs', 'compliance'];

const META_ERROR_HINTS: Record<string, string> = {
  '131026': 'Recipient phone number is not on WhatsApp or unreachable.',
  '131000': 'Temporary WhatsApp Cloud upstream error — retried automatically.',
  '132000': 'Template variable count mismatch with approved Meta template.',
  '132001': 'Template not found or not approved under Meta WABA.',
  '131047': 'Re-engagement message outside 24h window — requires approved template.',
  '130429': 'Meta WABA rate limit reached — retried automatically.',
  '470': 'Too many messages sent to recipient recently (ecosystem limit).',
};

export default function Messaging({
  embedded = false,
  branchId: propBranchId,
}: {
  embedded?: boolean;
  branchId?: string;
} = {}) {
  const { user } = useAuth();
  const clubCtx = useLoyaltyClubOptional();
  const effectivePerms = useMemo(() => resolveEffectivePermissions(user), [user]);
  const isOwner = user?.role === UserRole.SUPER_OWNER || user?.role === UserRole.OWNER;
  const canViewCampaigns =
    isOwner ||
    [Permission.MARKETING_MANAGE, Permission.CAMPAIGN_VIEW, Permission.SETTINGS_MANAGE].some((p) =>
      effectivePerms.includes(p)
    );
  const canManageMessaging =
    isOwner ||
    [Permission.MARKETING_MANAGE, Permission.SETTINGS_MANAGE].some((p) =>
      effectivePerms.includes(p)
    );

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

  const [localTab, setLocalTab] = useState<TabKey>(canManageMessaging ? 'overview' : 'campaigns');
  const tab: TabKey =
    embedded && clubCtx?.activeSubtab && VALID_TABS.includes(clubCtx.activeSubtab as TabKey)
      ? (clubCtx.activeSubtab as TabKey)
      : embedded && clubCtx?.activeSection === 'campaigns'
      ? 'campaigns'
      : localTab;
  const setTab = (next: TabKey) => {
    setLocalTab(next);
    if (embedded && clubCtx) clubCtx.setSubtab(next);
  };
  const [loading, setLoading] = useState(true);
  const [overview, setOverview] = useState<any>(null);
  const [range, setRange] = useState<'7d' | '30d' | '90d'>('30d');
  const [journeys, setJourneys] = useState<any[]>([]);
  const [templates, setTemplates] = useState<any[]>([]);
  const [logs, setLogs] = useState<any[]>([]);
  const [logFilters, setLogFilters] = useState({ status: '', channel: '', source: '' });
  const [settings, setSettings] = useState<any>(null);
  const [killSwitchEnabled, setKillSwitchEnabled] = useState(false);

  // Journey drawer
  const [editingJourney, setEditingJourney] = useState<any>(null);
  const [journeyPreview, setJourneyPreview] = useState<any>(null);
  const [testSending, setTestSending] = useState(false);

  // Meta export modal
  const [exportModal, setExportModal] = useState<any>(null);
  const [metaNameDraft, setMetaNameDraft] = useState('');

  // Consent & suppressions
  const [consentsData, setConsentsData] = useState<any>({
    recentConsents: [],
    suppressions: [],
    stats: {},
  });
  const [legacyAckChecked, setLegacyAckChecked] = useState(false);

  // Optional AI Copy Assistant (only shown when AI insights are enabled & configured)
  const [aiAvailable, setAiAvailable] = useState(false);
  const [copyModal, setCopyModal] = useState<{
    templateKey: string;
    lang: 'en' | 'hi';
    category: 'UTILITY' | 'MARKETING';
    variables: string[];
    currentBody: string;
  } | null>(null);
  const [copyObjective, setCopyObjective] = useState('Friendly reminder about reward or visit');
  const [copyTone, setCopyTone] = useState<'WARM' | 'PROFESSIONAL' | 'FESTIVE' | 'CONCISE'>('WARM');
  const [copyDrafts, setCopyDrafts] = useState<{ body: string; warnings: string[] }[]>([]);
  const [copyBusy, setCopyBusy] = useState(false);
  const [editedBodies, setEditedBodies] = useState<Record<string, string>>({});

  const loadAll = async () => {
    if (!canManageMessaging) {
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const [ovRes, jRes, tRes, sRes, cRes, aiRes] = await Promise.all([
        api.get(`/messaging/overview?range=${range}${branchQs}`),
        api.get('/messaging/journeys'),
        api.get('/messaging/templates'),
        api.get('/messaging/settings'),
        api.get(`/messaging/consents${branchParam}`),
        api.get('/insights/ai/summary').catch(() => ({ data: { available: false } })),
      ]);
      setOverview(ovRes.data);
      setJourneys(jRes.data.journeys || []);
      setTemplates(tRes.data.templates || []);
      setSettings(sRes.data.settings);
      setKillSwitchEnabled(Boolean(sRes.data.killSwitchEnabled));
      setLegacyAckChecked(Boolean(sRes.data.settings?.legacyOptInAck?.confirmed));
      setConsentsData(cRes.data);
      setAiAvailable(Boolean(aiRes.data?.available && aiRes.data?.acknowledged));
    } catch (err: any) {
      toast.error(err?.response?.data?.error || 'Failed to load messaging data');
    } finally {
      setLoading(false);
    }
  };

  const loadLogs = async () => {
    try {
      const params = new URLSearchParams();
      if (logFilters.status) params.set('status', logFilters.status);
      if (logFilters.channel) params.set('channel', logFilters.channel);
      if (logFilters.source) params.set('source', logFilters.source);
      if (effectiveBranchId) params.set('branchId', effectiveBranchId);
      const res = await api.get(`/messaging/log?${params.toString()}`);
      setLogs(res.data.logs || []);
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    loadAll();
  }, [range, branchQs, branchParam, canManageMessaging]);

  useEffect(() => {
    if (tab === 'logs' && canManageMessaging) loadLogs();
  }, [tab, logFilters, effectiveBranchId, canManageMessaging]);

  const togglePause = async (paused: boolean) => {
    try {
      await api.post('/messaging/pause', { paused });
      toast.success(paused ? 'Messaging paused immediately' : 'Messaging resumed');
      loadAll();
      clubCtx?.refreshClubContext().catch(() => {});
    } catch (err: any) {
      toast.error(err?.response?.data?.error || 'Failed to update pause state');
    }
  };

  const toggleJourney = async (j: any) => {
    try {
      await api.put(`/messaging/journeys/${j.key}`, { isEnabled: !j.isEnabled });
      toast.success(`${j.name} ${!j.isEnabled ? 'enabled' : 'disabled'}`);
      loadAll();
    } catch (err: any) {
      toast.error(err?.response?.data?.error || 'Failed to update journey');
    }
  };

  const openJourneyDrawer = async (j: any) => {
    setEditingJourney(JSON.parse(JSON.stringify(j)));
    setJourneyPreview(null);
    try {
      const res = await api.get(`/messaging/journeys/${j.key}/preview`);
      setJourneyPreview(res.data);
    } catch {
      // non-fatal
    }
  };

  const saveJourneyDrawer = async () => {
    if (!editingJourney) return;
    try {
      await api.put(`/messaging/journeys/${editingJourney.key}`, {
        isEnabled: editingJourney.isEnabled,
        ...(editingJourney.trigger?.kind === 'SCHEDULE'
          ? { lapsedDays: Number(editingJourney.trigger.lapsedDays) }
          : {}),
        delayMinutes: Number(editingJourney.delayMinutes),
        sendWindowHours: Number(editingJourney.sendWindowHours),
        priority: Number(editingJourney.priority),
        holdoutPercent: Number(editingJourney.holdoutPercent),
        attributionWindowDays: Number(editingJourney.attributionWindowDays),
        smsFallback: Boolean(editingJourney.smsFallback),
        conditions: editingJourney.conditions,
        rewardAttach: editingJourney.rewardAttach,
      });
      toast.success('Journey updated');
      setEditingJourney(null);
      loadAll();
    } catch (err: any) {
      toast.error(err?.response?.data?.error || 'Failed to save journey');
    }
  };

  const sendTestToSelf = async (templateKey: string) => {
    setTestSending(true);
    try {
      const res = await api.post('/messaging/test-send', {
        templateKey,
        lang: settings?.defaultLanguage || 'en',
      });
      toast.success(`Test message queued to ${res.data.sentTo}`);
    } catch (err: any) {
      toast.error(err?.response?.data?.error || 'Test send failed');
    } finally {
      setTestSending(false);
    }
  };

  const syncTemplates = async () => {
    try {
      const res = await api.post('/messaging/templates/sync-status');
      setTemplates(res.data.templates || []);
      toast.success(`Synced ${res.data.syncedCount} template statuses from LoomiFlow`);
    } catch (err: any) {
      toast.error(err?.response?.data?.error || 'Template sync failed');
    }
  };

  const openExportModal = async (tplKey: string, lang: 'en' | 'hi') => {
    try {
      const res = await api.get(`/messaging/templates/${tplKey}/export-for-meta?lang=${lang}`);
      setExportModal(res.data);
      setMetaNameDraft(res.data.metaTemplateName || '');
    } catch (err: any) {
      toast.error(err?.response?.data?.error || 'Failed to export template');
    }
  };

  const markTemplateSubmitted = async () => {
    if (!exportModal) return;
    try {
      await api.post(`/messaging/templates/${exportModal.key}/mark-submitted`, {
        lang: exportModal.lang,
        metaTemplateName: metaNameDraft,
      });
      toast.success('Marked as SUBMITTED');
      setExportModal(null);
      loadAll();
    } catch (err: any) {
      toast.error(err?.response?.data?.error || 'Failed to update template');
    }
  };

  const saveComplianceSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!settings) return;
    try {
      await api.put('/messaging/settings', {
        messagingEnabled: settings.messagingEnabled,
        messagingPaused: settings.messagingPaused,
        defaultLanguage: settings.defaultLanguage,
        quietHours: settings.quietHours,
        frequencyCap: settings.frequencyCap,
        dailySendCapPerRestaurant: Number(settings.dailySendCapPerRestaurant),
        monthlyBudgetINR:
          settings.monthlyBudgetINR === '' || settings.monthlyBudgetINR === null
            ? null
            : Number(settings.monthlyBudgetINR),
        costRatesINR: {
          MARKETING: Number(settings.costRatesINR?.MARKETING || 0),
          UTILITY: Number(settings.costRatesINR?.UTILITY || 0),
        },
        autoPauseOnBudget: settings.autoPauseOnBudget,
        attributionWindowDays: Number(settings.attributionWindowDays),
        defaultHoldoutPercent: Number(settings.defaultHoldoutPercent),
        legacyOptInTreatment: settings.legacyOptInTreatment,
        legacyOptInAckConfirmed: legacyAckChecked,
        consentNotice: settings.consentNotice,
        unsubscribeBaseUrl: settings.unsubscribeBaseUrl || '',
      });
      toast.success('Messaging & compliance settings saved');
      loadAll();
      clubCtx?.refreshClubContext().catch(() => {});
    } catch (err: any) {
      toast.error(err?.response?.data?.error || 'Failed to save settings');
    }
  };

  const downloadLogsCsv = async () => {
    try {
      const res = await api.get(`/messaging/log?format=csv${branchQs}`, { responseType: 'blob' });
      const url = window.URL.createObjectURL(new Blob([res.data]));
      const a = document.createElement('a');
      a.href = url;
      a.download = 'message-logs.csv';
      a.click();
      window.URL.revokeObjectURL(url);
    } catch {
      toast.error('CSV export failed');
    }
  };

  if (loading && !settings) {
    return <div className="p-6 text-sm text-gray-500">Loading messaging hub...</div>;
  }

  return (
    <div className={embedded ? 'space-y-5' : 'p-4 md:p-6 max-w-7xl mx-auto space-y-5'}>
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        {!embedded ? (
          <div>
            <h1 className="text-2xl font-black text-gray-900">Marketing &amp; Messaging</h1>
            <p className="text-xs text-gray-500">
              DPDP-compliant WhatsApp journeys, Meta templates, frequency caps &amp; holdout attribution
            </p>
          </div>
        ) : <div />}

        <div className="flex items-center gap-2">
          <span
            className={`px-2.5 py-1 rounded-full text-xs font-bold ${
              killSwitchEnabled
                ? 'bg-emerald-100 text-emerald-800'
                : 'bg-gray-200 text-gray-700'
            }`}
          >
            Server Kill Switch: {killSwitchEnabled ? 'ON' : 'OFF (JOURNEYS_ENABLED=false)'}
          </span>
          {settings && (
            <button
              onClick={() => togglePause(!settings.messagingPaused)}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold ${
                settings.messagingPaused
                  ? 'bg-emerald-600 text-white hover:bg-emerald-700'
                  : 'bg-red-600 text-white hover:bg-red-700'
              }`}
            >
              {settings.messagingPaused ? <PlayCircle size={15} /> : <PauseCircle size={15} />}
              {settings.messagingPaused ? 'Resume Sends' : 'Emergency Pause'}
            </button>
          )}
        </div>
      </div>

      {/* Tabs */}
      <div className="flex gap-1 border-b border-gray-200 overflow-x-auto">
        {(
          [
            ...(canManageMessaging ? [{ id: 'overview' as const, label: 'Overview', icon: Activity }] : []),
            ...(canManageMessaging ? [{ id: 'journeys' as const, label: 'Journeys (13)', icon: Sliders }] : []),
            ...(canViewCampaigns ? [{ id: 'campaigns' as const, label: 'Campaigns', icon: Megaphone }] : []),
            ...(canManageMessaging ? [{ id: 'templates' as const, label: 'Templates', icon: FileCode2 }] : []),
            ...(canManageMessaging ? [{ id: 'logs' as const, label: 'Message Log', icon: Send }] : []),
            ...(canManageMessaging ? [{ id: 'compliance' as const, label: 'Consent & Compliance', icon: Shield }] : []),
          ]
        ).map((t) => {
          const Icon = t.icon;
          return (
            <button
              key={t.id}
              onClick={() => setTab(t.id)}
              className={`flex items-center gap-1.5 px-4 py-2.5 text-sm font-bold border-b-2 whitespace-nowrap ${
                tab === t.id
                  ? 'border-maroon text-maroon'
                  : 'border-transparent text-gray-500 hover:text-gray-800'
              }`}
            >
              <Icon size={15} />
              {t.label}
            </button>
          );
        })}
      </div>

      {/* OVERVIEW */}
      {tab === 'overview' && overview && (
        <div className="space-y-5">
          {overview.openIncidents > 0 && (
            <div className="bg-red-50 border border-red-200 rounded-xl p-3 flex items-center gap-2 text-sm text-red-800">
              <AlertTriangle className="shrink-0" size={18} />
              <span>
                <b>{overview.openIncidents}</b> open messaging incident(s) detected (failure spike or budget auto-pause). Check Incidents or Consent &amp; Compliance before resuming.
              </span>
            </div>
          )}

          <div className="flex justify-end">
            <select
              value={range}
              onChange={(e) => setRange(e.target.value as any)}
              className="border border-gray-300 rounded-lg px-3 py-1.5 text-xs font-semibold"
            >
              <option value="7d">Last 7 days</option>
              <option value="30d">Last 30 days</option>
              <option value="90d">Last 90 days</option>
            </select>
          </div>

          <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
            <div className="bg-white border rounded-xl p-4">
              <div className="text-xs text-gray-500">Sent</div>
              <div className="text-2xl font-black text-gray-900">
                {(overview.statusCounts?.SENT || 0) +
                  (overview.statusCounts?.DELIVERED || 0) +
                  (overview.statusCounts?.READ || 0)}
              </div>
            </div>
            <div className="bg-white border rounded-xl p-4">
              <div className="text-xs text-gray-500">Delivered / Read</div>
              <div className="text-2xl font-black text-emerald-700">
                {(overview.statusCounts?.DELIVERED || 0) + (overview.statusCounts?.READ || 0)}
              </div>
            </div>
            <div className="bg-white border rounded-xl p-4">
              <div className="text-xs text-gray-500">Delivery Rate</div>
              <div className="text-2xl font-black text-gray-900">{overview.deliveryRatePercent}%</div>
            </div>
            <div className="bg-white border rounded-xl p-4">
              <div className="text-xs text-gray-500">Failed</div>
              <div className="text-2xl font-black text-red-600">{overview.statusCounts?.FAILED || 0}</div>
            </div>
            <div className="bg-white border rounded-xl p-4">
              <div className="text-xs text-gray-500">Est. Spend ({range})</div>
              <div className="text-2xl font-black text-gray-900">{formatMoney(overview.totalCostINR)}</div>
            </div>
          </div>

          <div className="bg-white border rounded-xl overflow-hidden">
            <div className="px-4 py-3 border-b font-bold text-sm text-gray-800">
              Journey Attribution &amp; Holdout Uplift
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="bg-gray-50 text-gray-600">
                  <tr>
                    <th className="text-left px-4 py-2.5">Journey</th>
                    <th className="text-right px-4 py-2.5">Sent</th>
                    <th className="text-right px-4 py-2.5">Holdout</th>
                    <th className="text-right px-4 py-2.5">Converted</th>
                    <th className="text-right px-4 py-2.5">Revenue</th>
                    <th className="text-right px-4 py-2.5">Uplift vs Holdout</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {(overview.perJourney || []).length === 0 ? (
                    <tr>
                      <td colSpan={6} className="px-4 py-6 text-center text-gray-400">
                        No journey enrollments recorded in the selected window yet.
                      </td>
                    </tr>
                  ) : (
                    overview.perJourney.map((row: any) => (
                      <tr key={row.journeyKey}>
                        <td className="px-4 py-2.5 font-semibold">{row.journeyKey}</td>
                        <td className="px-4 py-2.5 text-right">{row.sent}</td>
                        <td className="px-4 py-2.5 text-right">{row.holdout}</td>
                        <td className="px-4 py-2.5 text-right">{row.totalConversions}</td>
                        <td className="px-4 py-2.5 text-right">{formatMoney(row.revenueINR)}</td>
                        <td className="px-4 py-2.5 text-right font-semibold">
                          {row.upliftPercent === null
                            ? 'Insufficient data (<30 conversions)'
                            : `${row.upliftPercent > 0 ? '+' : ''}${row.upliftPercent}%`}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* JOURNEYS */}
      {tab === 'journeys' && (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {journeys.map((j) => (
            <div key={j.key} className="bg-white border rounded-xl p-4 flex flex-col justify-between space-y-3">
              <div className="space-y-1.5">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="font-bold text-gray-900 text-sm">{j.name}</div>
                    <div className="text-[11px] text-gray-500">
                      {j.category} · {j.trigger?.kind === 'SCHEDULE' ? `Every ${j.trigger.lapsedDays}d lapsed` : j.trigger?.event}
                    </div>
                  </div>
                  <input
                    type="checkbox"
                    checked={j.isEnabled}
                    onChange={() => toggleJourney(j)}
                    className="h-4 w-4 accent-maroon cursor-pointer"
                    aria-label={`Toggle ${j.name}`}
                  />
                </div>
                {j.disabledReason && (
                  <p className="text-[11px] text-red-600 bg-red-50 px-2 py-1 rounded">
                    {j.disabledReason}
                  </p>
                )}
                <div className="text-[11px] text-gray-600 flex gap-3 pt-1">
                  <span>30d Enrolled: <b>{j.stats?.enrolled || 0}</b></span>
                  <span>Sent: <b>{j.stats?.sent || 0}</b></span>
                  <span>Conv: <b>{j.stats?.converted || 0}</b></span>
                </div>
              </div>
              <div className="flex justify-between items-center pt-2 border-t text-xs">
                <span className="text-gray-500">Template: {j.templateKey}</span>
                <button
                  onClick={() => openJourneyDrawer(j)}
                  className="text-maroon font-bold hover:underline"
                >
                  Configure &amp; Preview
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* CAMPAIGNS */}
      {tab === 'campaigns' && canViewCampaigns && (
        <Campaigns
          embedded
          branchId={effectiveBranchId}
          prefillAudience={clubCtx?.prefillAudience}
        />
      )}

      {/* TEMPLATES */}
      {tab === 'templates' && (
        <div className="space-y-4">
          <div className="flex justify-between items-center bg-amber-50 border border-amber-200 rounded-xl p-3 text-xs text-amber-900">
            <span>
              Submit templates in Meta Business Manager using <b>Export for Meta</b>, then sync approval status from LoomiFlow.
            </span>
            <button
              onClick={syncTemplates}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-maroon text-white rounded-lg font-bold"
            >
              <RefreshCw size={14} /> Sync from LoomiFlow
            </button>
          </div>

          <div className="space-y-3">
            {templates.map((t) => (
              <div key={t.key} className="bg-white border rounded-xl p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <div>
                    <span className="font-bold text-gray-900 text-sm">{t.name}</span>
                    <span className="ml-2 text-xs font-mono text-gray-500">({t.key})</span>
                    <span
                      className={`ml-2 px-2 py-0.5 rounded-full text-[10px] font-bold ${
                        t.category === 'UTILITY'
                          ? 'bg-blue-100 text-blue-800'
                          : 'bg-purple-100 text-purple-800'
                      }`}
                    >
                      {t.category}
                    </span>
                  </div>
                  <button
                    disabled={testSending}
                    onClick={() => sendTestToSelf(t.key)}
                    className="text-xs font-bold text-maroon hover:underline disabled:opacity-50"
                  >
                    Test Send to My Phone
                  </button>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  {(t.languages || []).map((lang: any) => (
                    <div key={lang.lang} className="bg-gray-50 rounded-lg p-3 space-y-2 text-xs">
                      <div className="flex items-center justify-between">
                        <span className="font-bold uppercase">{lang.lang} · {lang.metaTemplateName}</span>
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                            lang.status === 'APPROVED'
                              ? 'bg-emerald-100 text-emerald-800'
                              : lang.status === 'REJECTED' || lang.status === 'PAUSED'
                                ? 'bg-red-100 text-red-700'
                                : lang.status === 'SUBMITTED'
                                  ? 'bg-amber-100 text-amber-800'
                                  : 'bg-gray-200 text-gray-700'
                          }`}
                        >
                          {lang.status}
                        </span>
                      </div>
                      <p className="text-gray-700 leading-relaxed">
                        {editedBodies[`${t.key}:${lang.lang}`] ?? lang.bodyPreview}
                      </p>
                      {editedBodies[`${t.key}:${lang.lang}`] && (
                        <textarea
                          rows={2}
                          value={editedBodies[`${t.key}:${lang.lang}`]}
                          onChange={(e) =>
                            setEditedBodies({ ...editedBodies, [`${t.key}:${lang.lang}`]: e.target.value })
                          }
                          className="w-full border rounded p-1.5 text-xs bg-white"
                        />
                      )}
                      <div className="flex flex-wrap items-center gap-3">
                        <button
                          onClick={() => openExportModal(t.key, lang.lang)}
                          className="text-maroon font-semibold hover:underline"
                        >
                          Export for Meta / Set Template Name
                        </button>
                        {aiAvailable && (
                          <button
                            onClick={() => {
                              setCopyDrafts([]);
                              setCopyModal({
                                templateKey: t.key,
                                lang: lang.lang,
                                category: t.category || 'MARKETING',
                                variables: (lang.variables || []).map((v: any) => v.source || `var${v.index}`),
                                currentBody: editedBodies[`${t.key}:${lang.lang}`] ?? lang.bodyPreview,
                              });
                            }}
                            className="inline-flex items-center gap-1 text-indigo-700 font-semibold hover:underline"
                          >
                            <Sparkles size={11} /> AI Copy Assistant
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* MESSAGE LOG */}
      {tab === 'logs' && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 bg-white border rounded-xl p-3">
            <div className="flex flex-wrap gap-2">
              <select
                value={logFilters.status}
                onChange={(e) => setLogFilters({ ...logFilters, status: e.target.value })}
                className="border rounded-lg px-2.5 py-1.5 text-xs"
              >
                <option value="">All Statuses</option>
                <option value="QUEUED">QUEUED</option>
                <option value="SENT">SENT</option>
                <option value="DELIVERED">DELIVERED</option>
                <option value="READ">READ</option>
                <option value="FAILED">FAILED</option>
              </select>
              <select
                value={logFilters.channel}
                onChange={(e) => setLogFilters({ ...logFilters, channel: e.target.value })}
                className="border rounded-lg px-2.5 py-1.5 text-xs"
              >
                <option value="">All Channels</option>
                <option value="WHATSAPP">WHATSAPP</option>
                <option value="SMS">SMS</option>
              </select>
              <select
                value={logFilters.source}
                onChange={(e) => setLogFilters({ ...logFilters, source: e.target.value })}
                className="border rounded-lg px-2.5 py-1.5 text-xs"
              >
                <option value="">All Sources</option>
                <option value="JOURNEY">JOURNEY</option>
                <option value="CAMPAIGN">CAMPAIGN</option>
                <option value="TEST">TEST</option>
              </select>
            </div>
            <button
              onClick={downloadLogsCsv}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 border rounded-lg text-xs font-bold text-gray-700 hover:bg-gray-50"
            >
              <Download size={14} /> Export CSV
            </button>
          </div>

          <div className="bg-white border rounded-xl overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-gray-50 text-gray-600">
                <tr>
                  <th className="text-left px-3 py-2.5">Time</th>
                  <th className="text-left px-3 py-2.5">Recipient</th>
                  <th className="text-left px-3 py-2.5">Source / Journey</th>
                  <th className="text-left px-3 py-2.5">Channel</th>
                  <th className="text-left px-3 py-2.5">Status</th>
                  <th className="text-left px-3 py-2.5">Error / Hint</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {logs.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-4 py-6 text-center text-gray-400">
                      No messages match the current filters.
                    </td>
                  </tr>
                ) : (
                  logs.map((l) => (
                    <tr key={l._id}>
                      <td className="px-3 py-2 text-gray-500">
                        {new Date(l.createdAt).toLocaleString()}
                      </td>
                      <td className="px-3 py-2 font-mono">{l.phoneMasked}</td>
                      <td className="px-3 py-2">
                        {l.source} {l.journeyKey ? `· ${l.journeyKey}` : ''}
                      </td>
                      <td className="px-3 py-2">{l.channel} ({l.language})</td>
                      <td className="px-3 py-2 font-bold">{l.status}</td>
                      <td className="px-3 py-2 text-red-600">
                        {l.errorCode ? (
                          <span title={META_ERROR_HINTS[l.errorCode] || l.errorMessage}>
                            {l.errorCode}: {l.errorMessage || META_ERROR_HINTS[l.errorCode] || 'Failed'}
                          </span>
                        ) : (
                          '—'
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* COMPLIANCE */}
      {tab === 'compliance' && settings && (
        <div className="space-y-6">
          <form onSubmit={saveComplianceSettings} className="bg-white border rounded-xl p-5 space-y-5">
            <div className="flex items-center justify-between border-b pb-3">
              <div>
                <h2 className="font-bold text-gray-900">Messaging Master Settings &amp; Guardrails</h2>
                <p className="text-xs text-gray-500">
                  Off by default. Requires server JOURNEYS_ENABLED=true plus explicit customer consent.
                </p>
              </div>
              <label className="flex items-center gap-2 text-sm font-bold">
                <input
                  type="checkbox"
                  checked={settings.messagingEnabled}
                  onChange={(e) => setSettings({ ...settings, messagingEnabled: e.target.checked })}
                  className="h-4 w-4 accent-maroon"
                />
                Enable Restaurant Messaging
              </label>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
              <div>
                <label className="block font-semibold text-gray-700 mb-1">Default Language</label>
                <select
                  value={settings.defaultLanguage}
                  onChange={(e) => setSettings({ ...settings, defaultLanguage: e.target.value })}
                  className="w-full border rounded-lg px-3 py-2"
                >
                  <option value="en">English (en)</option>
                  <option value="hi">Hindi (hi)</option>
                </select>
              </div>
              <div>
                <label className="block font-semibold text-gray-700 mb-1">Quiet Hours Start (IST)</label>
                <input
                  type="text"
                  value={settings.quietHours?.start || '21:00'}
                  onChange={(e) =>
                    setSettings({ ...settings, quietHours: { ...settings.quietHours, start: e.target.value } })
                  }
                  className="w-full border rounded-lg px-3 py-2"
                />
              </div>
              <div>
                <label className="block font-semibold text-gray-700 mb-1">Quiet Hours End (IST)</label>
                <input
                  type="text"
                  value={settings.quietHours?.end || '09:00'}
                  onChange={(e) =>
                    setSettings({ ...settings, quietHours: { ...settings.quietHours, end: e.target.value } })
                  }
                  className="w-full border rounded-lg px-3 py-2"
                />
              </div>
              <div>
                <label className="block font-semibold text-gray-700 mb-1">Max Marketing / Week</label>
                <input
                  type="number"
                  value={settings.frequencyCap?.maxMarketingPerWeek ?? 2}
                  onChange={(e) =>
                    setSettings({
                      ...settings,
                      frequencyCap: { ...settings.frequencyCap, maxMarketingPerWeek: Number(e.target.value) },
                    })
                  }
                  className="w-full border rounded-lg px-3 py-2"
                />
              </div>
              <div>
                <label className="block font-semibold text-gray-700 mb-1">Max Promo + Updates / Day</label>
                <input
                  type="number"
                  value={settings.frequencyCap?.maxPromotionalAndUpdatesPerDay ?? 3}
                  onChange={(e) =>
                    setSettings({
                      ...settings,
                      frequencyCap: {
                        ...settings.frequencyCap,
                        maxPromotionalAndUpdatesPerDay: Number(e.target.value),
                      },
                    })
                  }
                  className="w-full border rounded-lg px-3 py-2"
                />
              </div>
              <div>
                <label className="block font-semibold text-gray-700 mb-1">Min Gap Between Sends (hrs)</label>
                <input
                  type="number"
                  value={settings.frequencyCap?.minGapHours ?? 24}
                  onChange={(e) =>
                    setSettings({
                      ...settings,
                      frequencyCap: { ...settings.frequencyCap, minGapHours: Number(e.target.value) },
                    })
                  }
                  className="w-full border rounded-lg px-3 py-2"
                />
              </div>
              <div>
                <label className="block font-semibold text-gray-700 mb-1">Daily Restaurant Send Cap</label>
                <input
                  type="number"
                  value={settings.dailySendCapPerRestaurant ?? 500}
                  onChange={(e) =>
                    setSettings({ ...settings, dailySendCapPerRestaurant: Number(e.target.value) })
                  }
                  className="w-full border rounded-lg px-3 py-2"
                />
              </div>
              <div>
                <label className="block font-semibold text-gray-700 mb-1">Monthly Budget Cap (INR)</label>
                <input
                  type="number"
                  placeholder="Unlimited"
                  value={settings.monthlyBudgetINR ?? ''}
                  onChange={(e) =>
                    setSettings({
                      ...settings,
                      monthlyBudgetINR: e.target.value === '' ? null : Number(e.target.value),
                    })
                  }
                  className="w-full border rounded-lg px-3 py-2"
                />
              </div>
              <div>
                <label className="block font-semibold text-gray-700 mb-1">
                  Cost Rates (INR) — set from your current Meta pricing
                </label>
                <div className="flex gap-2">
                  <input
                    type="number"
                    step="0.01"
                    placeholder={`Mktg ${getActiveCurrencySymbol()}`}
                    value={settings.costRatesINR?.MARKETING ?? 0}
                    onChange={(e) =>
                      setSettings({
                        ...settings,
                        costRatesINR: { ...settings.costRatesINR, MARKETING: Number(e.target.value) },
                      })
                    }
                    className="w-1/2 border rounded-lg px-2 py-2"
                  />
                  <input
                    type="number"
                    step="0.01"
                    placeholder={`Util ${getActiveCurrencySymbol()}`}
                    value={settings.costRatesINR?.UTILITY ?? 0}
                    onChange={(e) =>
                      setSettings({
                        ...settings,
                        costRatesINR: { ...settings.costRatesINR, UTILITY: Number(e.target.value) },
                      })
                    }
                    className="w-1/2 border rounded-lg px-2 py-2"
                  />
                </div>
              </div>
            </div>

            {/* Legacy Opt-In & DPDP Notice */}
            <div className="border-t pt-4 space-y-3 text-xs">
              <div className="font-bold text-gray-800">Legacy Customer Flags &amp; DPDP Consent Notice</div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label className="block font-semibold mb-1">Legacy Opt-In Treatment</label>
                  <select
                    value={settings.legacyOptInTreatment}
                    onChange={(e) => setSettings({ ...settings, legacyOptInTreatment: e.target.value })}
                    className="w-full border rounded-lg px-3 py-2"
                  >
                    <option value="EXPLICIT_ONLY">EXPLICIT_ONLY (Recommended — requires ledger opt-in)</option>
                    <option value="TREAT_AS_CONSENT">TREAT_AS_CONSENT (honour legacy smsOptIn/whatsappOptIn)</option>
                  </select>
                  {settings.legacyOptInTreatment === 'TREAT_AS_CONSENT' && (
                    <label className="flex items-start gap-2 mt-2 text-amber-900 bg-amber-50 p-2 rounded">
                      <input
                        type="checkbox"
                        checked={legacyAckChecked}
                        onChange={(e) => setLegacyAckChecked(e.target.checked)}
                        className="mt-0.5"
                      />
                      <span>
                        I confirm these legacy customers previously gave explicit consent under applicable law.
                      </span>
                    </label>
                  )}
                </div>
                <div className="bg-blue-50 border border-blue-200 rounded-lg p-3 text-blue-900 space-y-1">
                  <div className="font-bold">DPDP Right to Withdrawal &amp; Retention</div>
                  <p>
                    Customers can withdraw consent anytime via WhatsApp STOP / STOP ALL, the public Unsubscribe link, or Preferences. Ledger records remain immutable for compliance audit.
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold mb-1">Consent Notice EN (for owner &amp; counsel review)</label>
                  <textarea
                    rows={2}
                    value={settings.consentNotice?.en || ''}
                    onChange={(e) =>
                      setSettings({
                        ...settings,
                        consentNotice: { ...settings.consentNotice, en: e.target.value },
                      })
                    }
                    className="w-full border rounded-lg px-3 py-2"
                  />
                </div>
                <div>
                  <label className="block font-semibold mb-1">Consent Notice HI (for owner &amp; counsel review)</label>
                  <textarea
                    rows={2}
                    value={settings.consentNotice?.hi || ''}
                    onChange={(e) =>
                      setSettings({
                        ...settings,
                        consentNotice: { ...settings.consentNotice, hi: e.target.value },
                      })
                    }
                    className="w-full border rounded-lg px-3 py-2"
                  />
                </div>
              </div>
            </div>

            <div className="flex justify-end">
              <button
                type="submit"
                className="px-5 py-2 bg-maroon text-white rounded-lg text-sm font-bold hover:bg-maroon/90"
              >
                Save Settings
              </button>
            </div>
          </form>

          {/* Suppressions list */}
          <div className="bg-white border rounded-xl p-4 space-y-2">
            <div className="font-bold text-sm text-gray-800">
              Active Suppressions ({consentsData.suppressions?.length || 0})
            </div>
            <div className="space-y-1.5 text-xs">
              {(consentsData.suppressions || []).map((s: any) => (
                <div key={s._id} className="flex items-center justify-between bg-gray-50 px-3 py-2 rounded-lg">
                  <div>
                    <span className="font-semibold">{s.channel}</span> ·{' '}
                    <span className="text-red-700 font-bold">{s.reason}</span> ·{' '}
                    <span className="text-gray-500">{s.note || '—'}</span>
                  </div>
                  <button
                    onClick={async () => {
                      await api.delete(`/messaging/suppressions/${s._id}`);
                      loadAll();
                    }}
                    className="text-gray-500 hover:text-red-600"
                    title="Remove suppression"
                  >
                    <Trash2 size={14} />
                  </button>
                </div>
              ))}
              {(consentsData.suppressions || []).length === 0 && (
                <p className="text-gray-400">No active suppressions.</p>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Journey Edit Drawer */}
      {editingJourney && (
        <div className="fixed inset-0 bg-black/40 z-50 flex justify-end">
          <div className="bg-white w-full max-w-md h-full overflow-y-auto p-5 space-y-4">
            <div className="flex items-center justify-between border-b pb-3">
              <h3 className="font-black text-gray-900">{editingJourney.name}</h3>
              <button onClick={() => setEditingJourney(null)} className="text-sm text-gray-500">
                Close
              </button>
            </div>

            {journeyPreview && (
              <div className="bg-gray-50 rounded-xl p-3 space-y-2 text-xs">
                <div className="font-bold text-gray-800">Readiness Checklist</div>
                {(journeyPreview.readiness || []).map((r: any) => (
                  <div key={r.key} className="flex items-center gap-2">
                    <CheckCircle2
                      size={14}
                      className={r.ok ? 'text-emerald-600' : 'text-gray-300'}
                    />
                    <span className={r.ok ? 'text-gray-800' : 'text-gray-500'}>{r.label}</span>
                  </div>
                ))}
                <div className="pt-1 text-gray-600">
                  Estimated eligible pool: <b>{journeyPreview.estimatedEligiblePool}</b> customers
                </div>
              </div>
            )}

            <div className="space-y-3 text-xs">
              {editingJourney.trigger?.kind === 'SCHEDULE' && (
                <div>
                  <label className="block font-semibold mb-1">
                    Lapsed Days Threshold (7–365, strictly increasing across Win-Back stages)
                  </label>
                  <input
                    type="number"
                    min={7}
                    max={365}
                    value={editingJourney.trigger?.lapsedDays ?? 30}
                    onChange={(e) =>
                      setEditingJourney({
                        ...editingJourney,
                        trigger: { ...editingJourney.trigger, lapsedDays: Number(e.target.value) },
                      })
                    }
                    className="w-full border rounded-lg px-3 py-2"
                  />
                </div>
              )}
              <div>
                <label className="block font-semibold mb-1">Delay (minutes)</label>
                <input
                  type="number"
                  value={editingJourney.delayMinutes}
                  onChange={(e) =>
                    setEditingJourney({ ...editingJourney, delayMinutes: Number(e.target.value) })
                  }
                  className="w-full border rounded-lg px-3 py-2"
                />
              </div>
              <div>
                <label className="block font-semibold mb-1">Priority (higher wins)</label>
                <input
                  type="number"
                  value={editingJourney.priority}
                  onChange={(e) =>
                    setEditingJourney({ ...editingJourney, priority: Number(e.target.value) })
                  }
                  className="w-full border rounded-lg px-3 py-2"
                />
              </div>
              {editingJourney.category === 'MARKETING' && (
                <div>
                  <label className="block font-semibold mb-1">Holdout % (0-50)</label>
                  <input
                    type="number"
                    min={0}
                    max={50}
                    value={editingJourney.holdoutPercent}
                    onChange={(e) =>
                      setEditingJourney({ ...editingJourney, holdoutPercent: Number(e.target.value) })
                    }
                    className="w-full border rounded-lg px-3 py-2"
                  />
                </div>
              )}
              <div>
                <label className="block font-semibold mb-1">Reward Attach Type</label>
                <select
                  value={editingJourney.rewardAttach?.type || 'NONE'}
                  onChange={(e) =>
                    setEditingJourney({
                      ...editingJourney,
                      rewardAttach: { type: e.target.value, config: editingJourney.rewardAttach?.config || {} },
                    })
                  }
                  className="w-full border rounded-lg px-3 py-2"
                >
                  <option value="NONE">None</option>
                  <option value="BONUS_POINTS">Bonus Points</option>
                  <option value="VOUCHER">Flat / Percent Voucher</option>
                  <option value="COUPON_UNIQUE">Unique Coupon Pool</option>
                  <option value="BY_SEGMENT">By RFM Segment</option>
                </select>
              </div>
              {editingJourney.rewardAttach?.type === 'BY_SEGMENT' && (
                <div className="p-2.5 bg-gray-50 rounded-lg border text-[11px] text-gray-600 space-y-1">
                  <div className="font-bold text-gray-800">Segment Reward Mapping (JSON)</div>
                  <textarea
                    rows={4}
                    value={JSON.stringify(editingJourney.rewardAttach?.config?.segmentMap || {}, null, 2)}
                    onChange={(e) => {
                      try {
                        const parsed = JSON.parse(e.target.value);
                        setEditingJourney({
                          ...editingJourney,
                          rewardAttach: {
                            type: 'BY_SEGMENT',
                            config: { ...(editingJourney.rewardAttach?.config || {}), segmentMap: parsed },
                          },
                        });
                      } catch {
                        // Ignore invalid intermediate JSON while typing
                      }
                    }}
                    className="w-full font-mono border rounded p-1.5 bg-white"
                  />
                </div>
              )}
              {editingJourney.rewardAttach?.type === 'BONUS_POINTS' && (
                <div>
                  <label className="block font-semibold mb-1">Bonus Points</label>
                  <input
                    type="number"
                    value={editingJourney.rewardAttach?.config?.points || 50}
                    onChange={(e) =>
                      setEditingJourney({
                        ...editingJourney,
                        rewardAttach: {
                          type: 'BONUS_POINTS',
                          config: { ...editingJourney.rewardAttach?.config, points: Number(e.target.value) },
                        },
                      })
                    }
                    className="w-full border rounded-lg px-3 py-2"
                  />
                </div>
              )}
            </div>

            <div className="flex gap-2 pt-3 border-t">
              <button
                onClick={saveJourneyDrawer}
                className="flex-1 bg-maroon text-white py-2 rounded-lg text-sm font-bold"
              >
                Save Journey
              </button>
              <button
                onClick={() => sendTestToSelf(editingJourney.templateKey)}
                disabled={testSending}
                className="px-4 py-2 border rounded-lg text-sm font-bold"
              >
                Test Send
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Meta Export Modal */}
      {exportModal && (
        <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-lg w-full p-5 space-y-4 text-xs">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-black">Export Template for Meta ({exportModal.lang.toUpperCase()})</h3>
              <button onClick={() => setExportModal(null)} className="text-gray-500">
                Close
              </button>
            </div>
            <pre className="bg-gray-900 text-gray-100 p-3 rounded-lg overflow-x-auto max-h-60">
              {JSON.stringify(exportModal.metaJson, null, 2)}
            </pre>
            <button
              onClick={() => {
                navigator.clipboard.writeText(JSON.stringify(exportModal.metaJson, null, 2));
                toast.success('Copied JSON');
              }}
              className="inline-flex items-center gap-1.5 text-maroon font-bold"
            >
              <Copy size={13} /> Copy Meta JSON
            </button>
            <div className="border-t pt-3 space-y-2">
              <label className="block font-semibold">Meta Template Name once submitted:</label>
              <input
                type="text"
                value={metaNameDraft}
                onChange={(e) => setMetaNameDraft(e.target.value)}
                className="w-full border rounded-lg px-3 py-2"
              />
              <button
                onClick={markTemplateSubmitted}
                className="w-full bg-maroon text-white py-2 rounded-lg font-bold"
              >
                Save Name &amp; Mark SUBMITTED
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Optional AI Copy Assistant Modal */}
      {copyModal && (
        <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-lg w-full p-5 space-y-3 text-xs">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-black flex items-center gap-1.5">
                <Sparkles size={16} className="text-maroon" /> AI Copy Assistant ({copyModal.templateKey} · {copyModal.lang.toUpperCase()})
              </h3>
              <button onClick={() => setCopyModal(null)} className="text-gray-500">Close</button>
            </div>
            <p className="text-gray-500">
              Generates editable drafts with exact placeholders ({copyModal.variables.map((_, i) => `{{${i + 1}}}`).join(', ') || 'none'}). Always review before Export for Meta.
            </p>
            <div className="grid grid-cols-3 gap-2">
              <input
                type="text"
                value={copyObjective}
                onChange={(e) => setCopyObjective(e.target.value)}
                placeholder="Objective"
                className="col-span-2 border rounded-lg px-2.5 py-1.5"
              />
              <select
                value={copyTone}
                onChange={(e) => setCopyTone(e.target.value as any)}
                className="border rounded-lg px-2 py-1.5"
              >
                <option value="WARM">Warm</option>
                <option value="PROFESSIONAL">Professional</option>
                <option value="FESTIVE">Festive</option>
                <option value="CONCISE">Concise</option>
              </select>
            </div>
            <button
              disabled={copyBusy}
              onClick={async () => {
                setCopyBusy(true);
                try {
                  const res = await api.post('/insights/ai/copy-assistant', {
                    objective: copyObjective,
                    tone: copyTone,
                    language: copyModal.lang,
                    category: copyModal.category,
                    variables: copyModal.variables,
                  });
                  setCopyDrafts(res.data.drafts || []);
                } catch (err: any) {
                  toast.error(err?.response?.data?.error || 'Failed to generate drafts');
                } finally {
                  setCopyBusy(false);
                }
              }}
              className="w-full bg-maroon text-white py-2 rounded-lg font-bold disabled:opacity-50"
            >
              {copyBusy ? 'Generating Drafts…' : 'Generate 2–3 Drafts'}
            </button>
            {copyDrafts.length > 0 && (
              <div className="space-y-2 max-h-64 overflow-y-auto">
                {copyDrafts.map((d, idx) => (
                  <div key={idx} className="border rounded-xl p-2.5 space-y-1.5 bg-gray-50">
                    <p className="text-gray-800">{d.body}</p>
                    {(d.warnings || []).map((w, wi) => (
                      <div key={wi} className="text-[11px] text-amber-700 font-semibold">
                        ⚠ {w}
                      </div>
                    ))}
                    <button
                      onClick={() => {
                        setEditedBodies({ ...editedBodies, [`${copyModal.templateKey}:${copyModal.lang}`]: d.body });
                        setCopyModal(null);
                        toast.success('Draft inserted for human review');
                      }}
                      className="text-maroon font-bold hover:underline"
                    >
                      Insert Editable Draft
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
