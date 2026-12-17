import React, { useEffect, useState } from 'react';
import { ArrowLeft, Bell, Check, Globe, ShieldCheck } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { api } from '../services/api';
import { LOYALTY_STRINGS as S } from '../i18n/loyalty';

export const NotificationPreferences: React.FC = () => {
  const navigate = useNavigate();
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [savedBanner, setSavedBanner] = useState(false);
  const [language, setLanguage] = useState<'en' | 'hi'>('en');
  const [whatsappMarketing, setWhatsappMarketing] = useState(false);
  const [whatsappLoyaltyUpdates, setWhatsappLoyaltyUpdates] = useState(false);
  const [smsMarketing, setSmsMarketing] = useState(false);
  const [smsLoyaltyUpdates, setSmsLoyaltyUpdates] = useState(false);
  const [notice, setNotice] = useState<{ version?: string; en?: string; hi?: string }>({});
  const [history, setHistory] = useState<any[]>([]);
  const [error, setError] = useState('');

  useEffect(() => {
    api
      .get('/customer/preferences')
      .then((res) => {
        const d = res.data || {};
        setLanguage(d.preferredLanguage === 'hi' ? 'hi' : 'en');
        setWhatsappMarketing(Boolean(d.preferences?.whatsappMarketing));
        setWhatsappLoyaltyUpdates(Boolean(d.preferences?.whatsappLoyaltyUpdates));
        setSmsMarketing(Boolean(d.preferences?.smsMarketing));
        setSmsLoyaltyUpdates(Boolean(d.preferences?.smsLoyaltyUpdates));
        setNotice(d.notice || {});
        setHistory(d.history || []);
      })
      .catch((err) => {
        setError(err?.response?.data?.error || 'Could not load preferences');
      })
      .finally(() => setLoading(false));
  }, []);

  const handleSave = async () => {
    setSaving(true);
    setError('');
    setSavedBanner(false);
    try {
      await api.put('/customer/preferences', {
        preferredLanguage: language,
        whatsappMarketing,
        whatsappLoyaltyUpdates,
        smsMarketing,
        smsLoyaltyUpdates,
      });
      setSavedBanner(true);
      const res = await api.get('/customer/preferences');
      setHistory(res.data?.history || []);
    } catch (err: any) {
      setError(err?.response?.data?.error || 'Could not save preferences');
    } finally {
      setSaving(false);
    }
  };

  const strings = language === 'hi' ? S.messaging.hi : S.messaging.en;
  const noticeBody = language === 'hi' ? notice.hi || strings.defaultNotice : notice.en || strings.defaultNotice;

  return (
    <div className="min-h-screen bg-gray-50 pb-24">
      <div className="bg-white p-4 shadow-sm flex items-center gap-3 sticky top-0 z-10">
        <button onClick={() => navigate('/my-account')} className="p-1.5 rounded-full hover:bg-gray-100">
          <ArrowLeft size={20} className="text-gray-700" />
        </button>
        <h1 className="text-lg font-bold text-gray-900">{strings.preferencesTitle}</h1>
      </div>

      <div className="p-4 space-y-4">
        {loading ? (
          <div className="text-center py-8 text-sm text-gray-500">Loading...</div>
        ) : (
          <>
            <div className="bg-white rounded-2xl p-4 border border-gray-100 space-y-3">
              <div className="flex items-center gap-2 text-sm font-bold text-gray-900">
                <Globe size={16} className="text-orange-500" />
                <span>{strings.languageLabel}</span>
              </div>
              <div className="grid grid-cols-2 gap-2">
                {(['en', 'hi'] as const).map((code) => (
                  <button
                    key={code}
                    type="button"
                    onClick={() => setLanguage(code)}
                    className={`py-2 rounded-xl text-sm font-bold border ${
                      language === code
                        ? 'border-orange-500 bg-orange-50 text-orange-700'
                        : 'border-gray-200 text-gray-600'
                    }`}
                  >
                    {code === 'en' ? 'English' : 'हिन्दी (Hindi)'}
                  </button>
                ))}
              </div>
            </div>

            <div className="bg-white rounded-2xl p-4 border border-gray-100 space-y-3">
              <div className="flex items-center gap-2 text-sm font-bold text-gray-900">
                <Bell size={16} className="text-orange-500" />
                <span>{strings.channelsTitle}</span>
              </div>

              <label className="flex items-start justify-between gap-3 py-2 border-b border-gray-50 cursor-pointer">
                <span className="text-sm text-gray-700">{strings.whatsappLoyaltyLabel}</span>
                <input
                  type="checkbox"
                  checked={whatsappLoyaltyUpdates}
                  onChange={(e) => setWhatsappLoyaltyUpdates(e.target.checked)}
                  className="h-5 w-5 accent-orange-500 mt-0.5"
                />
              </label>

              <label className="flex items-start justify-between gap-3 py-2 border-b border-gray-50 cursor-pointer">
                <span className="text-sm text-gray-700">{strings.whatsappMarketingLabel}</span>
                <input
                  type="checkbox"
                  checked={whatsappMarketing}
                  onChange={(e) => setWhatsappMarketing(e.target.checked)}
                  className="h-5 w-5 accent-orange-500 mt-0.5"
                />
              </label>

              <label className="flex items-start justify-between gap-3 py-2 border-b border-gray-50 cursor-pointer">
                <span className="text-sm text-gray-700">{strings.smsLoyaltyLabel}</span>
                <input
                  type="checkbox"
                  checked={smsLoyaltyUpdates}
                  onChange={(e) => setSmsLoyaltyUpdates(e.target.checked)}
                  className="h-5 w-5 accent-orange-500 mt-0.5"
                />
              </label>

              <label className="flex items-start justify-between gap-3 py-2 cursor-pointer">
                <span className="text-sm text-gray-700">{strings.smsMarketingLabel}</span>
                <input
                  type="checkbox"
                  checked={smsMarketing}
                  onChange={(e) => setSmsMarketing(e.target.checked)}
                  className="h-5 w-5 accent-orange-500 mt-0.5"
                />
              </label>

              <div className="bg-amber-50 border border-amber-100 rounded-xl p-3 text-xs text-amber-900 flex gap-2">
                <ShieldCheck size={16} className="shrink-0 text-amber-700 mt-0.5" />
                <span>{noticeBody}</span>
              </div>
            </div>

            {error && (
              <div className="bg-red-50 text-red-600 p-3 rounded-xl text-xs font-semibold">{error}</div>
            )}
            {savedBanner && (
              <div className="bg-emerald-50 text-emerald-700 p-3 rounded-xl text-xs font-semibold flex items-center gap-1.5">
                <Check size={15} /> {strings.savedSuccess}
              </div>
            )}

            <button
              onClick={handleSave}
              disabled={saving}
              className="w-full bg-orange-500 text-white font-bold py-3.5 rounded-2xl shadow hover:bg-orange-600 disabled:opacity-50"
            >
              {saving ? 'Saving...' : strings.saveBtn}
            </button>

            {history.length > 0 && (
              <div className="bg-white rounded-2xl p-4 border border-gray-100 space-y-2">
                <div className="text-xs font-bold uppercase text-gray-400">{strings.historyTitle}</div>
                {history.slice(0, 8).map((h, i) => (
                  <div key={i} className="flex justify-between text-xs py-1 border-b border-gray-50 last:border-0">
                    <span className="text-gray-700">
                      {h.channel} · {h.purpose} ({h.source})
                    </span>
                    <span className={h.status === 'GRANTED' ? 'text-emerald-600 font-bold' : 'text-red-500 font-bold'}>
                      {h.status}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
};
