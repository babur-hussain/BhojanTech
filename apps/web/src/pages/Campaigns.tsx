import React, { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api } from '../utils/api';
import { toast } from '../utils/feedback';
import { formatMoney, getActiveCurrencySymbol } from '../utils/format';
import { useLoyaltyClubOptional, type PrefillAudienceState } from '../components/loyaltyClub/LoyaltyClubContext';
import {
  AlertCircle,
  BarChart2,
  CheckCircle,
  Gift,
  Megaphone,
  MessageSquare,
  Plus,
  Send,
  Users,
} from 'lucide-react';

interface CampaignItem {
  _id: string;
  name: string;
  targetSegment: string;
  offerType: string;
  offerValue: number;
  freeItemName?: string;
  message?: string;
  channel?: 'WHATSAPP' | 'SMS' | 'BOTH';
  templateKey?: string;
  language?: 'en' | 'hi';
  holdoutPercent?: number;
  status: 'DRAFT' | 'SENT' | 'COMPLETED';
  totalRecipients: number;
  totalResponded: number;
  revenueGenerated: number;
  sentAt?: string;
  expiresAt: string;
  createdAt: string;
}

const SEGMENTS = [
  { value: 'ALL', label: 'All Customers' },
  { value: 'VIP', label: 'VIP Champions' },
  { value: 'REGULAR', label: 'Regular Guests' },
  { value: 'OCCASIONAL', label: 'Occasional Visitors' },
  { value: 'LAPSED', label: 'Lapsed (30+ days)' },
  { value: 'NEW', label: 'New Customers' },
];

export interface CampaignsProps {
  embedded?: boolean;
  branchId?: string;
  prefillAudience?: PrefillAudienceState | null;
}

export default function Campaigns({
  embedded = false,
  branchId: propBranchId,
  prefillAudience: propPrefill,
}: CampaignsProps = {}) {
  const [searchParams] = useSearchParams();
  const clubCtx = useLoyaltyClubOptional();
  const activeBranchId = propBranchId ?? (embedded && clubCtx ? clubCtx.selectedBranchId : undefined);
  const prefillAudience = propPrefill ?? clubCtx?.prefillAudience ?? null;
  const [campaigns, setCampaigns] = useState<CampaignItem[]>([]);
  const [templates, setTemplates] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [showCreate, setShowCreate] = useState(false);

  const [name, setName] = useState('');
  const [channel, setChannel] = useState<'WHATSAPP' | 'SMS'>('WHATSAPP');
  const [templateKey, setTemplateKey] = useState('CAMPAIGN_GENERIC');
  const [language, setLanguage] = useState<'en' | 'hi'>('en');
  const [targetSegment, setTargetSegment] = useState('LAPSED');
  const [offerType, setOfferType] = useState('FLAT_DISCOUNT');
  const [offerValue, setOfferValue] = useState(100);
  const [freeItemName, setFreeItemName] = useState('');
  const [offerText, setOfferText] = useState(`${getActiveCurrencySymbol()}100 OFF on your next order above ${getActiveCurrencySymbol()}499!`);
  const [couponCode, setCouponCode] = useState('COMEBACK100');
  const [holdoutPercent, setHoldoutPercent] = useState(10);
  const [smsBody, setSmsBody] = useState('');
  const [previewData, setPreviewData] = useState<any>(null);
  const [submitting, setSubmitting] = useState(false);
  const [sendingId, setSendingId] = useState<string | null>(null);
  const [selectedStats, setSelectedStats] = useState<any>(null);

  const fetchCampaigns = async () => {
    setLoading(true);
    try {
      const [cRes, tRes] = await Promise.all([
        api.get('/campaigns'),
        api.get('/messaging/templates').catch(() => ({ data: { templates: [] } })),
      ]);
      setCampaigns(cRes.data.campaigns || []);
      setTemplates(tRes.data.templates || []);
    } catch {
      toast.error('Failed to load campaigns');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchCampaigns();
  }, []);

  useEffect(() => {
    const seg = prefillAudience?.segment || searchParams.get('segment');
    const rfm = prefillAudience?.rfm || searchParams.get('rfm');
    const winback = prefillAudience?.winback || Boolean(searchParams.get('winback'));
    if (seg || rfm || winback) {
      if (seg && ['ALL', 'VIP', 'REGULAR', 'OCCASIONAL', 'LAPSED', 'NEW'].includes(seg)) {
        setTargetSegment(seg);
      }
      if (rfm) {
        setName(`Win-Back: ${rfm}`);
      } else if (winback) {
        setName('Win-Back Offer');
      }
      setShowCreate(true);
      if (prefillAudience && clubCtx?.clearPrefillAudience) {
        clubCtx.clearPrefillAudience();
      }
    }
  }, [searchParams, prefillAudience, clubCtx]);

  useEffect(() => {
    if (!showCreate) return;
    const qs = new URLSearchParams({
      segment: targetSegment,
      channel,
      templateKey,
      language,
    });
    if (activeBranchId) qs.set('branchId', activeBranchId);
    api
      .get(`/campaigns/preview-audience?${qs.toString()}`)
      .then((res: any) => setPreviewData(res.data))
      .catch(() => setPreviewData(null));
  }, [targetSegment, channel, templateKey, language, showCreate, activeBranchId]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return toast.error('Campaign name is required');
    if (channel === 'SMS' && !smsBody.trim()) {
      return toast.error('SMS message text (registered DLT template) is required');
    }
    setSubmitting(true);
    try {
      await api.post('/campaigns', {
        name,
        channel,
        templateKey: channel === 'WHATSAPP' ? templateKey : undefined,
        language,
        variableMapping: { offerText, couponCode },
        targetSegment,
        offerType,
        offerValue: Number(offerValue),
        freeItemName,
        holdoutPercent: Number(holdoutPercent),
        message: channel === 'SMS' ? smsBody : offerText,
        expiresAt: new Date(Date.now() + 14 * 86400_000).toISOString(),
      });
      toast.success('Campaign created!');
      setShowCreate(false);
      setName('');
      fetchCampaigns();
    } catch (err: any) {
      toast.error(err.response?.data?.error || 'Failed to create campaign');
    } finally {
      setSubmitting(false);
    }
  };

  const handleSend = async (id: string) => {
    if (!confirm('Queue this campaign for delivery through compliant messaging workers?')) return;
    setSendingId(id);
    try {
      const res = await api.post(`/campaigns/${id}/send`);
      toast.success(`Campaign queued for ${res.data.totalTargeted} eligible customers!`);
      fetchCampaigns();
    } catch (err: any) {
      toast.error(err.response?.data?.error || 'Failed to send campaign');
    } finally {
      setSendingId(null);
    }
  };

  const viewStats = async (id: string) => {
    try {
      const res = await api.get(`/campaigns/${id}/stats`);
      setSelectedStats(res.data);
    } catch {
      toast.error('Failed to load campaign stats');
    }
  };

  return (
    <div className={embedded ? 'space-y-5' : 'p-6 max-w-6xl mx-auto space-y-6'}>
      <div className="flex flex-wrap justify-between items-center gap-3">
        <div>
          {!embedded ? (
            <h1 className="text-2xl font-bold text-gray-900 flex items-center gap-2">
              <Megaphone className="w-6 h-6 text-maroon" /> Marketing Campaigns
            </h1>
          ) : (
            <h2 className="text-base font-black text-gray-900 flex items-center gap-2">
              <Megaphone className="w-5 h-5 text-maroon" /> Broadcast Campaigns
            </h2>
          )}
          <p className="text-sm text-gray-500 mt-1">
            Template-governed WhatsApp &amp; DLT SMS broadcasts respecting consent, quiet hours &amp; caps.{' '}
            {embedded && clubCtx ? (
              <button
                type="button"
                onClick={() => clubCtx.navigateToSection('messaging', { subtab: 'journeys' })}
                className="text-maroon font-semibold underline"
              >
                Open Journeys &amp; Templates Hub
              </button>
            ) : (
              <Link to="/marketing" className="text-maroon font-semibold underline">
                Open Journeys &amp; Templates Hub
              </Link>
            )}
          </p>
        </div>
        <button
          onClick={() => setShowCreate(true)}
          className="flex items-center gap-2 px-4 py-2.5 bg-maroon text-white rounded-xl font-bold text-sm hover:bg-maroon/90"
        >
          <Plus className="w-4 h-4" /> New Campaign
        </button>
      </div>

      {loading ? (
        <div className="text-center py-12 text-gray-400">Loading campaigns...</div>
      ) : campaigns.length === 0 ? (
        <div className="bg-white rounded-2xl border p-12 text-center">
          <Megaphone className="w-12 h-12 mx-auto text-gray-300 mb-3" />
          <h3 className="font-bold text-gray-700 text-lg">No campaigns yet</h3>
          <p className="text-gray-400 text-sm mt-1">
            Create an approved-template WhatsApp or DLT SMS campaign with built-in holdout measurement.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {campaigns.map((c) => (
            <div key={c._id} className="bg-white rounded-2xl border border-gray-200 p-5 flex flex-col justify-between space-y-4">
              <div>
                <div className="flex items-start justify-between mb-2">
                  <span className="px-2.5 py-0.5 rounded-full text-xs font-bold bg-gray-100 text-gray-700">
                    {c.channel || 'WHATSAPP'} · {c.targetSegment}
                  </span>
                  <span
                    className={`px-2 py-0.5 rounded-full text-xs font-bold ${
                      c.status === 'SENT'
                        ? 'bg-green-100 text-green-700'
                        : c.status === 'COMPLETED'
                          ? 'bg-blue-100 text-blue-700'
                          : 'bg-yellow-100 text-yellow-700'
                    }`}
                  >
                    {c.status}
                  </span>
                </div>
                <h3 className="font-bold text-gray-900 text-lg">{c.name}</h3>
                <div className="text-xs text-maroon font-semibold mt-1 flex items-center gap-1">
                  <Gift className="w-3.5 h-3.5" />
                  {c.templateKey ? `Template: ${c.templateKey} (${c.language || 'en'})` : c.offerType}
                </div>
                {c.message && (
                  <p className="text-xs text-gray-500 mt-2 bg-gray-50 rounded-lg p-2.5 line-clamp-3">
                    {c.message}
                  </p>
                )}
              </div>

              <div className="grid grid-cols-3 gap-2 pt-3 border-t text-center">
                <div>
                  <p className="text-xs text-gray-400">Eligible</p>
                  <p className="font-bold text-sm">{c.totalRecipients}</p>
                </div>
                <div>
                  <p className="text-xs text-gray-400">Converted</p>
                  <p className="font-bold text-sm text-green-600">{c.totalResponded}</p>
                </div>
                <div>
                  <p className="text-xs text-gray-400">Revenue</p>
                  <p className="font-bold text-sm">{formatMoney(c.revenueGenerated || 0)}</p>
                </div>
              </div>

              <div className="flex gap-2">
                {c.status === 'DRAFT' ? (
                  <button
                    onClick={() => handleSend(c._id)}
                    disabled={sendingId === c._id}
                    className="flex-1 flex items-center justify-center gap-1.5 py-2 bg-maroon text-white rounded-xl text-xs font-bold hover:bg-maroon/90 disabled:opacity-50"
                  >
                    <Send className="w-3.5 h-3.5" />
                    {sendingId === c._id ? 'Queuing...' : 'Queue & Send'}
                  </button>
                ) : (
                  <button
                    onClick={() => viewStats(c._id)}
                    className="flex-1 flex items-center justify-center gap-1.5 py-2 border border-gray-300 rounded-xl text-xs font-bold text-gray-700 hover:bg-gray-50"
                  >
                    <BarChart2 className="w-3.5 h-3.5" /> Stats &amp; Holdout
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      {showCreate && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4 overflow-y-auto">
          <div className="bg-white rounded-2xl w-full max-w-lg p-6 space-y-4 my-8">
            <h2 className="text-lg font-bold flex items-center gap-2">
              <MessageSquare className="w-5 h-5 text-maroon" /> Create Compliant Campaign
            </h2>
            <form onSubmit={handleCreate} className="space-y-4 text-sm">
              <div>
                <label className="block text-xs font-semibold text-gray-700 mb-1">Campaign Name</label>
                <input
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="e.g. Weekend Comeback Offer"
                  className="w-full border rounded-lg px-3 py-2"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-gray-700 mb-1">Channel</label>
                  <select
                    value={channel}
                    onChange={(e) => setChannel(e.target.value as any)}
                    className="w-full border rounded-lg px-3 py-2"
                  >
                    <option value="WHATSAPP">WhatsApp (Approved Meta Template)</option>
                    <option value="SMS">SMS (Approved DLT Text)</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-gray-700 mb-1">Target Segment</label>
                  <select
                    value={targetSegment}
                    onChange={(e) => setTargetSegment(e.target.value)}
                    className="w-full border rounded-lg px-3 py-2"
                  >
                    {SEGMENTS.map((s) => (
                      <option key={s.value} value={s.value}>
                        {s.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {channel === 'WHATSAPP' ? (
                <div className="space-y-3 bg-gray-50 p-3 rounded-xl">
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-semibold text-gray-700 mb-1">Template Key</label>
                      <select
                        value={templateKey}
                        onChange={(e) => setTemplateKey(e.target.value)}
                        className="w-full border rounded-lg px-3 py-2 bg-white"
                      >
                        {templates.length > 0 ? (
                          templates.map((t) => (
                            <option key={t.key} value={t.key}>
                              {t.name} ({t.key})
                            </option>
                          ))
                        ) : (
                          <option value="CAMPAIGN_GENERIC">CAMPAIGN_GENERIC</option>
                        )}
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-gray-700 mb-1">Language</label>
                      <select
                        value={language}
                        onChange={(e) => setLanguage(e.target.value as any)}
                        className="w-full border rounded-lg px-3 py-2 bg-white"
                      >
                        <option value="en">English</option>
                        <option value="hi">Hindi</option>
                      </select>
                    </div>
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-semibold text-gray-700 mb-1">Offer Variable</label>
                      <input
                        value={offerText}
                        onChange={(e) => setOfferText(e.target.value)}
                        className="w-full border rounded-lg px-3 py-2 bg-white"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-gray-700 mb-1">Coupon Variable</label>
                      <input
                        value={couponCode}
                        onChange={(e) => setCouponCode(e.target.value)}
                        className="w-full border rounded-lg px-3 py-2 bg-white"
                      />
                    </div>
                  </div>
                </div>
              ) : (
                <div>
                  <label className="block text-xs font-semibold text-gray-700 mb-1">
                    SMS Text (must match registered DLT template)
                  </label>
                  <textarea
                    value={smsBody}
                    onChange={(e) => setSmsBody(e.target.value)}
                    rows={3}
                    className="w-full border rounded-lg px-3 py-2"
                  />
                </div>
              )}

              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-gray-700 mb-1">Offer Type</label>
                  <select
                    value={offerType}
                    onChange={(e) => setOfferType(e.target.value)}
                    className="w-full border rounded-lg px-2 py-2 text-xs"
                  >
                    <option value="FLAT_DISCOUNT">Flat Discount</option>
                    <option value="POINTS_BONUS">Points Bonus</option>
                    <option value="FREE_ITEM">Free Item</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-gray-700 mb-1">Value</label>
                  <input
                    type="number"
                    value={offerValue}
                    onChange={(e) => setOfferValue(Number(e.target.value))}
                    className="w-full border rounded-lg px-3 py-2"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-gray-700 mb-1">Holdout %</label>
                  <input
                    type="number"
                    min={0}
                    max={50}
                    value={holdoutPercent}
                    onChange={(e) => setHoldoutPercent(Number(e.target.value))}
                    className="w-full border rounded-lg px-3 py-2"
                  />
                </div>
              </div>

              {offerType === 'FREE_ITEM' && (
                <input
                  value={freeItemName}
                  onChange={(e) => setFreeItemName(e.target.value)}
                  placeholder="Free item name"
                  className="w-full border rounded-lg px-3 py-2"
                />
              )}

              {previewData && (
                <div className="rounded-xl border p-3 text-xs space-y-1 bg-blue-50/70 border-blue-200">
                  <div className="flex items-center justify-between font-bold text-blue-900">
                    <span className="flex items-center gap-1">
                      <Users size={14} /> Eligible Reach: {previewData.eligible} / {previewData.totalMatching}
                    </span>
                    {previewData.templateApproved ? (
                      <span className="flex items-center gap-1 text-emerald-700">
                        <CheckCircle size={13} /> Template Approved
                      </span>
                    ) : (
                      <span className="flex items-center gap-1 text-red-600">
                        <AlertCircle size={13} /> Template Not Approved
                      </span>
                    )}
                  </div>
                  {previewData.ineligible > 0 && (
                    <div className="text-blue-800/80">
                      Excluded: {Object.entries(previewData.ineligibleReasons || {})
                        .map(([k, v]) => `${k}: ${v}`)
                        .join(', ')}
                    </div>
                  )}
                </div>
              )}

              <div className="flex gap-2 justify-end pt-2">
                <button type="button" onClick={() => setShowCreate(false)} className="px-4 py-2 border rounded-lg">
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="px-5 py-2 bg-maroon text-white rounded-lg font-bold disabled:opacity-50"
                >
                  {submitting ? 'Creating...' : 'Save Draft'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {selectedStats && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-2xl w-full max-w-lg p-6 space-y-4 text-xs">
            <div className="flex justify-between items-center">
              <h3 className="text-base font-bold">{selectedStats.campaign?.name} — Stats &amp; Holdout</h3>
              <button onClick={() => setSelectedStats(null)} className="text-gray-500">Close</button>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="bg-gray-50 p-3 rounded-lg">
                <div className="text-gray-500">Sent Group Conversions</div>
                <div className="text-lg font-bold">
                  {selectedStats.holdoutComparison?.sentConverted || 0} / {selectedStats.holdoutComparison?.sentGroupCount || 0}
                </div>
              </div>
              <div className="bg-gray-50 p-3 rounded-lg">
                <div className="text-gray-500">Holdout Group Conversions</div>
                <div className="text-lg font-bold">
                  {selectedStats.holdoutComparison?.holdoutConverted || 0} / {selectedStats.holdoutComparison?.holdoutGroupCount || 0}
                </div>
              </div>
            </div>
            <div className="p-3 bg-emerald-50 rounded-lg font-semibold text-emerald-900">
              Uplift:{' '}
              {selectedStats.holdoutComparison?.upliftPercent === null
                ? 'Insufficient data (<30 conversions)'
                : `${selectedStats.holdoutComparison.upliftPercent}%`}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
