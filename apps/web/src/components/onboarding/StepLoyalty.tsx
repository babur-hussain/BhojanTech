import React from 'react';
import { LoyaltyFormState } from './types';
import { useCurrency } from '../../context/CurrencyContext';

interface StepLoyaltyProps {
  value: LoyaltyFormState;
  onChange: (next: LoyaltyFormState) => void;
}

interface ToggleRowProps {
  label: string;
  description: string;
  checked: boolean;
  onChange: (next: boolean) => void;
}

function ToggleRow({ label, description, checked, onChange }: ToggleRowProps) {
  return (
    <div className="flex items-center justify-between gap-4 py-3 border-b border-gray-100 last:border-0">
      <div>
        <div className="text-sm font-medium text-gray-900">{label}</div>
        <div className="text-xs text-gray-500 mt-0.5">{description}</div>
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        onClick={() => onChange(!checked)}
        className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors ${
          checked ? 'bg-maroon' : 'bg-gray-200'
        }`}
      >
        <span
          className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow transition-transform ${
            checked ? 'translate-x-5' : 'translate-x-0'
          }`}
        />
      </button>
    </div>
  );
}

export default function StepLoyalty({ value, onChange }: StepLoyaltyProps) {
  const { currencySymbol } = useCurrency();
  const update = <K extends keyof LoyaltyFormState>(key: K, val: LoyaltyFormState[K]) => {
    onChange({ ...value, [key]: val });
  };

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-xl font-semibold text-[#1D1D1F] tracking-tight">
          Loyalty Club & Wallet
        </h2>
        <p className="text-sm text-gray-500 mt-1">
          All Loyalty Club features remain disabled by default. Turn on only the modules you want to offer right away, or skip and configure later in Loyalty Club.
        </p>
      </div>

      {/* Main Opt-in Card */}
      <div className="p-4 rounded-xl border border-gray-200 bg-white space-y-4">
        <ToggleRow
          label="Enable Points & Tiers Program"
          description="Reward repeat guests with points on dine-in, takeaway, and online orders."
          checked={value.isEnabled}
          onChange={(checked) => update('isEnabled', checked)}
        />

        {value.isEnabled && (
          <div className="pt-2 grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-gray-700 mb-1">
                Program Display Name
              </label>
              <input
                type="text"
                value={value.programName}
                onChange={(e) => update('programName', e.target.value)}
                placeholder="e.g. Spice Club Rewards"
                className="w-full px-3.5 py-2 text-sm bg-white border border-gray-300 rounded-lg focus:outline-none focus:border-maroon"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-gray-700 mb-1">
                Points Earned per {currencySymbol}100 Spent
              </label>
              <input
                type="number"
                min={1}
                max={100}
                value={Math.round(value.pointsPerRupee * 100)}
                onChange={(e) => {
                  const ptsPer100 = Math.max(1, Number(e.target.value) || 1);
                  update('pointsPerRupee', +(ptsPer100 / 100).toFixed(2));
                }}
                className="w-full px-3.5 py-2 text-sm bg-white border border-gray-300 rounded-lg focus:outline-none focus:border-maroon"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-gray-700 mb-1">
                Points Needed for {currencySymbol}1 Discount
              </label>
              <input
                type="number"
                min={1}
                max={100}
                value={value.pointsPerRupeeRedemption}
                onChange={(e) =>
                  update('pointsPerRupeeRedemption', Math.max(1, Number(e.target.value) || 1))
                }
                className="w-full px-3.5 py-2 text-sm bg-white border border-gray-300 rounded-lg focus:outline-none focus:border-maroon"
              />
            </div>

            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-gray-700 mb-1.5">
                Tier Qualification Mode
              </label>
              <div className="grid grid-cols-2 gap-2.5">
                {(['LIFETIME', 'ROLLING'] as const).map((mode) => (
                  <button
                    key={mode}
                    type="button"
                    onClick={() => update('tierMode', mode)}
                    className={`px-3 py-2 text-left rounded-lg border text-xs transition-colors ${
                      value.tierMode === mode
                        ? 'border-maroon bg-maroon/5 text-maroon font-semibold'
                        : 'border-gray-300 bg-white text-gray-700 hover:bg-gray-50'
                    }`}
                  >
                    <div>{mode === 'LIFETIME' ? 'Lifetime Cumulative' : 'Rolling Window'}</div>
                    <div className="text-[11px] font-normal text-gray-500 mt-0.5">
                      {mode === 'LIFETIME'
                        ? 'Guests keep earned tiers permanently'
                        : 'Evaluates spend over recent months'}
                    </div>
                  </button>
                ))}
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Individual Loyalty Modules */}
      <div className="p-4 rounded-xl border border-gray-200 bg-white">
        <div className="text-xs font-semibold text-gray-600 uppercase tracking-wider mb-1">
          Optional Loyalty Modules
        </div>
        <ToggleRow
          label="Coupons & BOGO Offers"
          description="Promo codes, flat/percentage discounts, and buy-one-get-one rules."
          checked={value.couponsEnabled}
          onChange={(checked) => update('couponsEnabled', checked)}
        />
        <ToggleRow
          label="Rewards Catalogue & Vouchers"
          description="Let customers redeem points for free items or fixed discount vouchers."
          checked={value.rewardsEnabled}
          onChange={(checked) => update('rewardsEnabled', checked)}
        />
        <ToggleRow
          label="Digital Stamp Cards"
          description="Punch-card programs like Buy 5 Coffees, Get 6th Free."
          checked={value.stampsEnabled}
          onChange={(checked) => update('stampsEnabled', checked)}
        />
        <ToggleRow
          label="Spend Milestones"
          description="Automatic birthday or cumulative spend bonus rewards."
          checked={value.milestonesEnabled}
          onChange={(checked) => update('milestonesEnabled', checked)}
        />
        <ToggleRow
          label="Customer CRM Insights"
          description="RFM segmentation, churn alerts, and cohort analytics."
          checked={value.insightsEnabled}
          onChange={(checked) => update('insightsEnabled', checked)}
        />
        <ToggleRow
          label="Store Wallet & Gift Cards"
          description="Prepaid counter top-ups, bonus slabs, and redeemable digital gift cards."
          checked={value.walletEnabled}
          onChange={(checked) => update('walletEnabled', checked)}
        />
      </div>
    </div>
  );
}
