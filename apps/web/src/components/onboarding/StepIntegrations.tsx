import React, { useState } from 'react';
import { CheckCircle2, Trash2, Loader2 } from 'lucide-react';
import { api } from '../../utils/api';
import { toast } from '../../utils/feedback';

export interface OnboardingIntegration {
  _id: string;
  platform: 'LOOMIFLOW' | 'ZOMATO' | 'SWIGGY' | 'ONDC';
  restaurantIdOnPlatform?: string;
  status?: string;
}

interface StepIntegrationsProps {
  integrations: OnboardingIntegration[];
  onIntegrationsChange: (next: OnboardingIntegration[]) => void;
}

export default function StepIntegrations({
  integrations,
  onIntegrationsChange,
}: StepIntegrationsProps) {
  const [waApiKey, setWaApiKey] = useState('');
  const [waApiSecret, setWaApiSecret] = useState('');

  const [aggPlatform, setAggPlatform] = useState<'ZOMATO' | 'SWIGGY' | 'ONDC'>('ZOMATO');
  const [aggRestId, setAggRestId] = useState('');
  const [aggSecret, setAggSecret] = useState('');
  const [saving, setSaving] = useState(false);

  const whatsappConnected = integrations.find((i) => i.platform === 'LOOMIFLOW');

  const handleConnectWhatsApp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!waApiKey.trim() || !waApiSecret.trim()) {
      toast.warning('Please enter both your LoomiFlow API Key and API Secret.');
      return;
    }

    setSaving(true);
    try {
      const res = await api.post('/integrations', {
        platform: 'LOOMIFLOW',
        scope: 'all',
        apiKey: waApiKey.trim(),
        apiSecret: waApiSecret.trim(),
        restaurantIdOnPlatform: waApiKey.trim(),
        webhookSecret: waApiSecret.trim(),
        autoAccept: true,
      });
      const updatedList = integrations.filter((i) => i.platform !== 'LOOMIFLOW');
      onIntegrationsChange([...updatedList, res.data]);
      setWaApiKey('');
      setWaApiSecret('');
      toast.success('WhatsApp (LoomiFlow) connected');
    } catch (err: any) {
      toast.error(err?.response?.data?.error || 'Could not connect WhatsApp');
    } finally {
      setSaving(false);
    }
  };

  const handleConnectAggregator = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!aggRestId.trim()) {
      toast.warning('Enter the Restaurant ID from the aggregator portal.');
      return;
    }

    setSaving(true);
    try {
      const res = await api.post('/integrations', {
        platform: aggPlatform,
        scope: 'all',
        restaurantIdOnPlatform: aggRestId.trim(),
        webhookSecret: aggSecret.trim(),
        autoAccept: true,
        prepTimeMinutes: 30,
      });
      const updatedList = integrations.filter((i) => i.platform !== aggPlatform);
      onIntegrationsChange([...updatedList, res.data]);
      setAggRestId('');
      setAggSecret('');
      toast.success(`${aggPlatform} connected`);
    } catch (err: any) {
      toast.error(err?.response?.data?.error || `Could not connect ${aggPlatform}`);
    } finally {
      setSaving(false);
    }
  };

  const handleRemove = async (id: string) => {
    setSaving(true);
    try {
      await api.delete(`/integrations/${id}`);
      onIntegrationsChange(integrations.filter((i) => i._id !== id));
    } catch {
      toast.error('Could not remove integration');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-xl font-semibold text-[#1D1D1F] tracking-tight">
          WhatsApp & Ordering Channels
        </h2>
        <p className="text-sm text-gray-500 mt-1">
          Connect WhatsApp (LoomiFlow) for digital bills & customer messages, plus Zomato/Swiggy/ONDC if needed. Everything here is optional.
        </p>
      </div>

      {/* WhatsApp Card */}
      <form onSubmit={handleConnectWhatsApp} className="p-4 rounded-xl border border-gray-200 bg-white space-y-4">
        <div className="flex items-center justify-between">
          <div>
            <h3 className="text-sm font-semibold text-gray-900">WhatsApp Business (LoomiFlow)</h3>
            <p className="text-xs text-gray-500 mt-0.5">
              Used for invoice links, order updates, OTPs, and WhatsApp campaigns.
            </p>
          </div>
          {whatsappConnected && (
            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-medium bg-emerald-50 text-emerald-700 border border-emerald-200">
              <CheckCircle2 size={13} /> Connected
            </span>
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="block text-xs text-gray-600 mb-1">LoomiFlow API Key</label>
            <input
              type="text"
              value={waApiKey}
              onChange={(e) => setWaApiKey(e.target.value)}
              placeholder="Paste API Key"
              className="w-full px-3 py-2 text-sm bg-white border border-gray-300 rounded-lg focus:outline-none focus:border-maroon"
            />
          </div>
          <div>
            <label className="block text-xs text-gray-600 mb-1">LoomiFlow API Secret</label>
            <input
              type="password"
              value={waApiSecret}
              onChange={(e) => setWaApiSecret(e.target.value)}
              placeholder="Paste API Secret"
              className="w-full px-3 py-2 text-sm bg-white border border-gray-300 rounded-lg focus:outline-none focus:border-maroon"
            />
          </div>
        </div>

        <div className="flex justify-end">
          <button
            type="submit"
            disabled={saving || !waApiKey.trim() || !waApiSecret.trim()}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium text-white bg-maroon hover:bg-maroon/90 rounded-lg transition-colors disabled:opacity-50"
          >
            {saving && <Loader2 size={14} className="animate-spin" />}
            {whatsappConnected ? 'Update WhatsApp Credentials' : 'Connect WhatsApp'}
          </button>
        </div>
      </form>

      {/* Delivery Aggregators */}
      <form onSubmit={handleConnectAggregator} className="p-4 rounded-xl border border-gray-200 bg-white space-y-4">
        <div>
          <h3 className="text-sm font-semibold text-gray-900">Online Ordering Aggregators</h3>
          <p className="text-xs text-gray-500 mt-0.5">
            Optional: link Zomato, Swiggy, or ONDC to route delivery orders directly to POS & KDS.
          </p>
        </div>

        <div className="flex gap-2">
          {(['ZOMATO', 'SWIGGY', 'ONDC'] as const).map((plat) => (
            <button
              key={plat}
              type="button"
              onClick={() => setAggPlatform(plat)}
              className={`px-3.5 py-1.5 text-xs font-medium rounded-lg border transition-colors ${
                aggPlatform === plat
                  ? 'bg-gray-900 text-white border-gray-900'
                  : 'bg-white text-gray-700 border-gray-300 hover:bg-gray-50'
              }`}
            >
              {plat}
            </button>
          ))}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="block text-xs text-gray-600 mb-1">
              {aggPlatform} Restaurant ID
            </label>
            <input
              type="text"
              value={aggRestId}
              onChange={(e) => setAggRestId(e.target.value)}
              placeholder="e.g. 19283746"
              className="w-full px-3 py-2 text-sm bg-white border border-gray-300 rounded-lg focus:outline-none focus:border-maroon"
            />
          </div>
          <div>
            <label className="block text-xs text-gray-600 mb-1">
              Webhook Secret <span className="text-gray-400">(optional)</span>
            </label>
            <input
              type="password"
              value={aggSecret}
              onChange={(e) => setAggSecret(e.target.value)}
              placeholder="Optional secret"
              className="w-full px-3 py-2 text-sm bg-white border border-gray-300 rounded-lg focus:outline-none focus:border-maroon"
            />
          </div>
        </div>

        <div className="flex justify-end">
          <button
            type="submit"
            disabled={saving || !aggRestId.trim()}
            className="px-4 py-2 text-sm font-medium text-gray-800 bg-gray-100 hover:bg-gray-200 border border-gray-300 rounded-lg transition-colors disabled:opacity-50"
          >
            Connect {aggPlatform}
          </button>
        </div>
      </form>

      {/* Connected Summary */}
      {integrations.length > 0 && (
        <div className="space-y-2">
          <h4 className="text-xs font-semibold text-gray-600 uppercase tracking-wider">
            Connected Channels ({integrations.length})
          </h4>
          <div className="divide-y divide-gray-100 border border-gray-200 rounded-xl bg-white">
            {integrations.map((intg) => (
              <div key={intg._id} className="flex items-center justify-between px-4 py-2.5 text-sm">
                <div>
                  <span className="font-medium text-gray-900">
                    {intg.platform === 'LOOMIFLOW' ? 'WhatsApp (LoomiFlow)' : intg.platform}
                  </span>
                  {intg.restaurantIdOnPlatform && (
                    <span className="text-xs text-gray-400 ml-2">ID: {intg.restaurantIdOnPlatform}</span>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => handleRemove(intg._id)}
                  disabled={saving}
                  className="p-1 text-gray-400 hover:text-red-600 rounded"
                  aria-label={`Disconnect ${intg.platform}`}
                >
                  <Trash2 size={14} />
                </button>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
