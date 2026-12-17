import React from 'react';
import { ShieldCheck } from 'lucide-react';

export interface ConsentSelection {
  whatsappMarketing: boolean;
  whatsappLoyaltyUpdates: boolean;
  smsMarketing: boolean;
  smsLoyaltyUpdates: boolean;
  preferredLanguage: 'en' | 'hi';
}

export const DEFAULT_CONSENT_SELECTION: ConsentSelection = {
  whatsappMarketing: false,
  whatsappLoyaltyUpdates: false,
  smsMarketing: false,
  smsLoyaltyUpdates: false,
  preferredLanguage: 'en',
};

interface Props {
  visible: boolean;
  value: ConsentSelection;
  onChange: (next: ConsentSelection) => void;
  compact?: boolean;
}

export const ConsentCapture: React.FC<Props> = ({ visible, value, onChange, compact }) => {
  if (!visible) return null;

  return (
    <div className="bg-amber-50/70 border border-amber-200 rounded-xl p-3 space-y-2 text-xs">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 font-semibold text-amber-900">
          <ShieldCheck className="w-4 h-4 text-amber-700 shrink-0" />
          <span>Communication Preferences (Optional)</span>
        </div>
        <select
          value={value.preferredLanguage}
          onChange={(e) =>
            onChange({ ...value, preferredLanguage: e.target.value === 'hi' ? 'hi' : 'en' })
          }
          className="text-[11px] bg-white border border-amber-200 rounded px-1.5 py-0.5 text-gray-700"
          aria-label="Preferred language"
        >
          <option value="en">EN</option>
          <option value="hi">HI</option>
        </select>
      </div>

      <div className={compact ? 'grid grid-cols-1 gap-1.5' : 'grid grid-cols-1 sm:grid-cols-2 gap-1.5'}>
        <label className="flex items-start gap-2 cursor-pointer text-gray-700">
          <input
            type="checkbox"
            checked={value.whatsappLoyaltyUpdates}
            onChange={(e) => onChange({ ...value, whatsappLoyaltyUpdates: e.target.checked })}
            className="mt-0.5 rounded border-gray-300 text-maroon focus:ring-maroon"
          />
          <span>WhatsApp: points, rewards &amp; wallet notices</span>
        </label>
        <label className="flex items-start gap-2 cursor-pointer text-gray-700">
          <input
            type="checkbox"
            checked={value.whatsappMarketing}
            onChange={(e) => onChange({ ...value, whatsappMarketing: e.target.checked })}
            className="mt-0.5 rounded border-gray-300 text-maroon focus:ring-maroon"
          />
          <span>WhatsApp: promotional offers &amp; birthday gifts</span>
        </label>
      </div>

      <p className="text-[10px] text-amber-800/80 leading-tight">
        Explicit opt-in required. Customer can reply STOP anytime to unsubscribe.
      </p>
    </div>
  );
};
