import React, { useMemo, useState } from 'react';
import {
  DEFAULT_INDIA_TAX_CONFIG,
  PaymentGatewayProvider,
  RoundingMode,
  SUPPORTED_COUNTRIES,
  SUPPORTED_CURRENCIES,
  TaxComponentConfig,
  TaxConfig,
  TaxMode,
  TaxPricingMode,
  formatCurrencyAmount,
  getCountryPreset,
  getCurrencyMeta,
  normalizeTaxConfig,
} from '@restaurant/types';
import { Globe, Plus, Trash2, CheckCircle2, Percent, Clock, ShieldCheck, CreditCard } from 'lucide-react';

export interface GlobalRegionTaxValue {
  countryCode: string;
  currencyCode: string;
  locale: string;
  timezone: string;
  taxConfig: TaxConfig;
  paymentGateway?: PaymentGatewayProvider;
}

interface GlobalTaxCurrencyPanelProps {
  value: GlobalRegionTaxValue;
  onChange: (next: GlobalRegionTaxValue) => void;
  compact?: boolean;
  stripeConfigured?: boolean;
}

const TAX_MODES: Array<{ value: TaxMode; label: string; hint: string }> = [
  { value: 'INDIA_GST', label: 'India GST (CGST + SGST)', hint: 'Dual 50/50 split with HSN & GSTIN' },
  { value: 'VAT', label: 'VAT (UK / EU / GCC / SG / AU GST)', hint: 'Single or split Value Added Tax' },
  { value: 'SALES_TAX', label: 'Sales Tax (US State + Local)', hint: 'Multi-jurisdiction sales tax on checkout' },
  { value: 'GST_PST', label: 'GST + PST / QST (Canada)', hint: 'Federal + Provincial tax split' },
  { value: 'HST', label: 'HST (Canada Harmonized)', hint: 'Single harmonized sales tax' },
  { value: 'CONSUMPTION_TAX', label: 'Consumption Tax (Japan JCT)', hint: 'Standard & reduced food tax rates' },
  { value: 'CUSTOM', label: 'Custom Tax Engine', hint: 'Configure arbitrary components & rates' },
  { value: 'NONE', label: 'No Tax / Tax Exempt', hint: 'Zero tax charged on invoices' },
];

const ROUNDING_MODES: Array<{ value: RoundingMode; label: string }> = [
  { value: 'HALF_UP', label: 'Standard Rounding (Currency Decimals)' },
  { value: 'NEAREST_INTEGER', label: 'Round to Nearest Whole Unit' },
  { value: 'SWISS_0_05', label: '0.05 Coin Rounding (CHF / Cash)' },
  { value: 'NONE', label: 'Exact (No Rounding Adjustment)' },
];

const COMMON_TIMEZONES = [
  'Asia/Kolkata',
  'America/New_York',
  'America/Chicago',
  'America/Denver',
  'America/Los_Angeles',
  'America/Toronto',
  'America/Vancouver',
  'Europe/London',
  'Europe/Paris',
  'Europe/Berlin',
  'Europe/Madrid',
  'Europe/Rome',
  'Europe/Amsterdam',
  'Europe/Zurich',
  'Asia/Dubai',
  'Asia/Riyadh',
  'Asia/Qatar',
  'Asia/Kuwait',
  'Asia/Bahrain',
  'Asia/Muscat',
  'Asia/Singapore',
  'Asia/Kuala_Lumpur',
  'Asia/Bangkok',
  'Asia/Jakarta',
  'Asia/Manila',
  'Asia/Tokyo',
  'Asia/Seoul',
  'Australia/Sydney',
  'Australia/Melbourne',
  'Pacific/Auckland',
  'Africa/Johannesburg',
  'Africa/Lagos',
  'Africa/Nairobi',
  'America/Sao_Paulo',
  'America/Mexico_City',
];

export default function GlobalTaxCurrencyPanel({
  value,
  onChange,
  compact = false,
  stripeConfigured = false,
}: GlobalTaxCurrencyPanelProps) {
  const [newRate, setNewRate] = useState('');
  const [newRateLabel, setNewRateLabel] = useState('');

  const taxCfg = value.taxConfig || DEFAULT_INDIA_TAX_CONFIG;
  const currencyMeta = getCurrencyMeta(value.currencyCode);

  const timezoneOptions = useMemo(() => {
    const set = new Set(COMMON_TIMEZONES);
    if (value.timezone) set.add(value.timezone);
    return Array.from(set);
  }, [value.timezone]);

  const componentSum = useMemo(
    () => (taxCfg.components || []).reduce((s, c) => s + (Number(c.sharePercent) || 0), 0),
    [taxCfg.components]
  );

  const handleCountrySelect = (countryCode: string) => {
    const preset = getCountryPreset(countryCode);
    const freshTax = normalizeTaxConfig(
      {
        ...preset.taxConfig,
        registrationNumber: taxCfg.registrationNumber || '',
        secondaryRegNumber: taxCfg.secondaryRegNumber || '',
      },
      preset.countryCode
    );
    onChange({
      countryCode: preset.countryCode,
      currencyCode: preset.currencyCode,
      locale: preset.locale,
      timezone: preset.timezone,
      taxConfig: freshTax,
    });
  };

  const handleCurrencySelect = (currencyCode: string) => {
    const meta = getCurrencyMeta(currencyCode);
    onChange({
      ...value,
      currencyCode: meta.code,
      locale: meta.locale,
    });
  };

  const updateTax = (patch: Partial<TaxConfig>) => {
    onChange({
      ...value,
      taxConfig: {
        ...taxCfg,
        ...patch,
      },
    });
  };

  const handleModeChange = (mode: TaxMode) => {
    if (mode === 'NONE') {
      updateTax({ enabled: false, mode: 'NONE', components: [], defaultRate: 0 });
      return;
    }
    if (mode === 'INDIA_GST') {
      updateTax({
        enabled: true,
        mode,
        taxLabel: 'GST',
        taxIdLabel: 'GSTIN',
        secondaryRegLabel: 'FSSAI',
        components: [
          { id: 'cgst', name: 'CGST', sharePercent: 50 },
          { id: 'sgst', name: 'SGST', sharePercent: 50 },
        ],
      });
      return;
    }
    if (mode === 'VAT') {
      updateTax({
        enabled: true,
        mode,
        taxLabel: 'VAT',
        taxIdLabel: 'VAT Reg No.',
        components: [{ id: 'vat', name: 'VAT', sharePercent: 100 }],
      });
      return;
    }
    if (mode === 'SALES_TAX') {
      updateTax({
        enabled: true,
        mode,
        pricingMode: 'EXCLUSIVE',
        taxLabel: 'Sales Tax',
        taxIdLabel: 'EIN / Tax ID',
        components: [
          { id: 'state_tax', name: 'State Tax', sharePercent: 75 },
          { id: 'local_tax', name: 'Local Tax', sharePercent: 25 },
        ],
      });
      return;
    }
    if (mode === 'GST_PST') {
      updateTax({
        enabled: true,
        mode,
        pricingMode: 'EXCLUSIVE',
        taxLabel: 'GST + PST',
        taxIdLabel: 'BN / Tax ID',
        components: [
          { id: 'gst', name: 'GST', sharePercent: 42 },
          { id: 'pst', name: 'PST', sharePercent: 58 },
        ],
      });
      return;
    }
    if (mode === 'HST') {
      updateTax({
        enabled: true,
        mode,
        pricingMode: 'EXCLUSIVE',
        taxLabel: 'HST',
        taxIdLabel: 'BN / HST No.',
        components: [{ id: 'hst', name: 'HST', sharePercent: 100 }],
      });
      return;
    }
    if (mode === 'CONSUMPTION_TAX') {
      updateTax({
        enabled: true,
        mode,
        pricingMode: 'INCLUSIVE',
        taxLabel: 'Consumption Tax',
        taxIdLabel: 'Invoice Reg No.',
        components: [{ id: 'jct', name: 'Consumption Tax', sharePercent: 100 }],
      });
      return;
    }
    updateTax({
      enabled: true,
      mode: 'CUSTOM',
      components:
        taxCfg.components.length > 0
          ? taxCfg.components
          : [{ id: 'tax', name: taxCfg.taxLabel || 'Tax', sharePercent: 100 }],
    });
  };

  const handleAddRate = () => {
    const r = Number(newRate);
    if (!Number.isFinite(r) || r < 0 || r > 100) return;
    if (taxCfg.rates.some((item) => item.rate === r)) {
      setNewRate('');
      setNewRateLabel('');
      return;
    }
    const label = newRateLabel.trim() || `${r}% ${taxCfg.taxLabel || 'Tax'}`;
    const nextRates = [...taxCfg.rates, { rate: r, label }].sort((a, b) => a.rate - b.rate);
    updateTax({ rates: nextRates });
    setNewRate('');
    setNewRateLabel('');
  };

  const handleRemoveRate = (rateToDelete: number) => {
    if (taxCfg.rates.length <= 1) return;
    const nextRates = taxCfg.rates.filter((r) => r.rate !== rateToDelete);
    const nextDefault =
      taxCfg.defaultRate === rateToDelete ? (nextRates[0]?.rate ?? 0) : taxCfg.defaultRate;
    updateTax({ rates: nextRates, defaultRate: nextDefault });
  };

  const handleComponentChange = (idx: number, patch: Partial<TaxComponentConfig>) => {
    const next = [...(taxCfg.components || [])];
    next[idx] = { ...next[idx], ...patch };
    updateTax({ components: next });
  };

  const handleAddComponent = () => {
    const next = [
      ...(taxCfg.components || []),
      { id: `tax_${Date.now().toString(36)}`, name: 'Surcharge', sharePercent: 0 },
    ];
    updateTax({ components: next });
  };

  const handleRemoveComponent = (idx: number) => {
    const next = (taxCfg.components || []).filter((_, i) => i !== idx);
    updateTax({ components: next });
  };

  return (
    <div className="space-y-6">
      {/* Country & Currency Preset */}
      <div className="bg-white rounded-2xl border border-gray-100 shadow-sm overflow-hidden">
        <div className="px-6 py-4 border-b bg-gray-50 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="font-bold text-gray-800 text-base flex items-center gap-2">
              <Globe size={17} className="text-maroon" /> Country, Currency & Timezone
            </h2>
            <p className="text-xs text-gray-500">
              Choose a country preset to configure ISO currency, decimals, timezone, and local tax laws automatically.
            </p>
          </div>
          <div className="px-3 py-1.5 rounded-xl bg-white border border-gray-200 text-xs font-bold text-gray-700">
            Preview: {formatCurrencyAmount(1250.5, currencyMeta.code, { locale: value.locale })}
          </div>
        </div>

        <div className="p-6 grid grid-cols-1 md:grid-cols-3 gap-5">
          <div>
            <label className="block text-xs font-semibold text-gray-700 uppercase tracking-wider mb-1.5">
              Country / Region Preset
            </label>
            <select
              value={value.countryCode}
              onChange={(e) => handleCountrySelect(e.target.value)}
              className="w-full border border-gray-200 rounded-xl px-3.5 py-2.5 text-sm bg-white focus:ring-2 focus:ring-maroon outline-none font-medium"
            >
              {SUPPORTED_COUNTRIES.map((c) => (
                <option key={c.countryCode} value={c.countryCode}>
                  {c.countryName} ({c.currencyCode})
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs font-semibold text-gray-700 uppercase tracking-wider mb-1.5">
              Currency (ISO 4217)
            </label>
            <select
              value={value.currencyCode}
              onChange={(e) => handleCurrencySelect(e.target.value)}
              className="w-full border border-gray-200 rounded-xl px-3.5 py-2.5 text-sm bg-white focus:ring-2 focus:ring-maroon outline-none font-medium"
            >
              {SUPPORTED_CURRENCIES.map((cur) => (
                <option key={cur.code} value={cur.code}>
                  {cur.code} ({cur.symbol.trim()}) — {cur.name}
                </option>
              ))}
            </select>
            <p className="text-[11px] text-gray-400 mt-1">
              {currencyMeta.decimals} decimal places • {currencyMeta.shortScale} compact units
            </p>
          </div>

          <div>
            <label className="block text-xs font-semibold text-gray-700 uppercase tracking-wider mb-1.5 flex items-center gap-1">
              <Clock size={12} /> Outlet Timezone
            </label>
            <select
              value={value.timezone}
              onChange={(e) => onChange({ ...value, timezone: e.target.value })}
              className="w-full border border-gray-200 rounded-xl px-3.5 py-2.5 text-sm bg-white focus:ring-2 focus:ring-maroon outline-none font-mono"
            >
              {timezoneOptions.map((tz) => (
                <option key={tz} value={tz}>
                  {tz}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs font-semibold text-gray-700 uppercase tracking-wider mb-1.5 flex items-center gap-1">
              <CreditCard size={12} /> Online Payment Gateway
            </label>
            <select
              value={value.paymentGateway || 'AUTO'}
              onChange={(e) =>
                onChange({ ...value, paymentGateway: e.target.value as PaymentGatewayProvider })
              }
              className="w-full border border-gray-200 rounded-xl px-3.5 py-2.5 text-sm bg-white focus:ring-2 focus:ring-maroon outline-none font-medium"
            >
              <option value="AUTO">
                Auto (Razorpay for INR, Stripe for global)
              </option>
              <option value="RAZORPAY">Razorpay Only</option>
              <option value="STRIPE" disabled={!stripeConfigured}>
                Stripe Checkout {stripeConfigured ? '' : '(Configure STRIPE_SECRET_KEY on server)'}
              </option>
            </select>
            <p className="text-[11px] text-gray-400 mt-1">
              Used for online menu orders, QR bill payments, wallet top-ups &amp; gift cards.
            </p>
          </div>
        </div>
      </div>

      {/* International Tax Engine */}
      {!compact && (
        <div className="bg-white rounded-2xl border border-gray-100 shadow-sm overflow-hidden">
          <div className="px-6 py-4 border-b bg-gray-50 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="font-bold text-gray-800 text-base flex items-center gap-2">
                <ShieldCheck size={17} className="text-maroon" /> International Tax Engine
              </h2>
              <p className="text-xs text-gray-500">
                Supports GST, VAT, US Sales Tax, Canadian GST+PST/HST, Consumption Tax, inclusive vs exclusive pricing & service charge.
              </p>
            </div>
            <label className="inline-flex items-center gap-2 text-xs font-bold cursor-pointer">
              <input
                type="checkbox"
                checked={taxCfg.enabled && taxCfg.mode !== 'NONE'}
                onChange={(e) =>
                  handleModeChange(
                    e.target.checked
                      ? taxCfg.mode === 'NONE'
                        ? getCountryPreset(value.countryCode).taxConfig.mode === 'NONE'
                          ? 'CUSTOM'
                          : getCountryPreset(value.countryCode).taxConfig.mode
                        : taxCfg.mode
                      : 'NONE'
                  )
                }
                className="h-4 w-4 rounded border-gray-300 text-maroon focus:ring-maroon"
              />
              <span className="text-gray-700">Enable Tax Calculation</span>
            </label>
          </div>

          <div className="p-6 space-y-6">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
              <div>
                <label className="block text-xs font-semibold text-gray-700 uppercase tracking-wider mb-1.5">
                  Tax Regime
                </label>
                <select
                  value={taxCfg.mode}
                  onChange={(e) => handleModeChange(e.target.value as TaxMode)}
                  className="w-full border border-gray-200 rounded-xl px-3.5 py-2.5 text-sm bg-white focus:ring-2 focus:ring-maroon outline-none font-medium"
                >
                  {TAX_MODES.map((m) => (
                    <option key={m.value} value={m.value}>
                      {m.label}
                    </option>
                  ))}
                </select>
                <p className="text-[11px] text-gray-400 mt-1">
                  {TAX_MODES.find((m) => m.value === taxCfg.mode)?.hint}
                </p>
              </div>

              <div>
                <label className="block text-xs font-semibold text-gray-700 uppercase tracking-wider mb-1.5">
                  Menu Pricing Mode
                </label>
                <div className="grid grid-cols-2 gap-2.5">
                  {(['INCLUSIVE', 'EXCLUSIVE'] as TaxPricingMode[]).map((pm) => (
                    <button
                      key={pm}
                      type="button"
                      disabled={taxCfg.mode === 'NONE'}
                      onClick={() => updateTax({ pricingMode: pm })}
                      className={`px-3 py-2 rounded-xl border text-left transition-all ${
                        taxCfg.pricingMode === pm
                          ? 'border-maroon bg-maroon/5 text-maroon font-bold'
                          : 'border-gray-200 bg-white text-gray-700 hover:bg-gray-50'
                      } disabled:opacity-50`}
                    >
                      <div className="text-xs flex items-center justify-between">
                        <span>{pm === 'INCLUSIVE' ? 'Tax Inclusive' : 'Tax Exclusive'}</span>
                        {taxCfg.pricingMode === pm && <CheckCircle2 size={14} />}
                      </div>
                      <div className="text-[10px] font-normal text-gray-500 mt-0.5">
                        {pm === 'INCLUSIVE' ? 'Included in menu price' : 'Added on top at bill'}
                      </div>
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {/* Labels & Registration IDs */}
            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-4 pt-4 border-t border-gray-100">
              <div>
                <label className="block text-xs font-semibold text-gray-700 mb-1">Tax Display Name</label>
                <input
                  type="text"
                  value={taxCfg.taxLabel}
                  onChange={(e) => updateTax({ taxLabel: e.target.value })}
                  placeholder="GST / VAT / Sales Tax"
                  className="w-full border border-gray-200 rounded-xl px-3.5 py-2 text-sm focus:ring-2 focus:ring-maroon outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-gray-700 mb-1">Tax ID Label</label>
                <input
                  type="text"
                  value={taxCfg.taxIdLabel}
                  onChange={(e) => updateTax({ taxIdLabel: e.target.value })}
                  placeholder="GSTIN / TRN / VAT Reg / EIN"
                  className="w-full border border-gray-200 rounded-xl px-3.5 py-2 text-sm focus:ring-2 focus:ring-maroon outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-gray-700 mb-1">
                  {taxCfg.taxIdLabel || 'Tax Reg No.'}
                </label>
                <input
                  type="text"
                  value={taxCfg.registrationNumber || ''}
                  onChange={(e) => updateTax({ registrationNumber: e.target.value.toUpperCase() })}
                  placeholder="Enter registration ID"
                  className="w-full border border-gray-200 rounded-xl px-3.5 py-2 text-sm font-mono focus:ring-2 focus:ring-maroon outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-gray-700 mb-1">
                  {taxCfg.secondaryRegLabel || 'Food / Trade License'}
                </label>
                <input
                  type="text"
                  value={taxCfg.secondaryRegNumber || ''}
                  onChange={(e) => updateTax({ secondaryRegNumber: e.target.value })}
                  placeholder="Optional license number"
                  className="w-full border border-gray-200 rounded-xl px-3.5 py-2 text-sm font-mono focus:ring-2 focus:ring-maroon outline-none"
                />
              </div>
            </div>

            {/* Tax Rates */}
            {taxCfg.enabled && taxCfg.mode !== 'NONE' && (
              <div className="pt-4 border-t border-gray-100 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-bold text-gray-800 flex items-center gap-1.5">
                      <Percent size={14} className="text-maroon" /> Active Tax Slabs & Default Rate
                    </h3>
                    <p className="text-xs text-gray-500">
                      Available rates in Menu items. Pick which rate new items default to.
                    </p>
                  </div>
                </div>

                <div className="flex flex-wrap gap-2">
                  {taxCfg.rates.map((r) => {
                    const isDef = taxCfg.defaultRate === r.rate;
                    return (
                      <div
                        key={r.rate}
                        className={`inline-flex items-center gap-2 px-3 py-1.5 rounded-xl border text-xs font-semibold ${
                          isDef
                            ? 'bg-maroon/10 border-maroon text-maroon'
                            : 'bg-gray-50 border-gray-200 text-gray-700'
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => updateTax({ defaultRate: r.rate })}
                          title="Set as default tax rate"
                          className="text-left"
                        >
                          {r.label} ({r.rate}%) {isDef ? '★' : ''}
                        </button>
                        {taxCfg.rates.length > 1 && (
                          <button
                            type="button"
                            onClick={() => handleRemoveRate(r.rate)}
                            className="text-gray-400 hover:text-red-600"
                            aria-label={`Remove ${r.rate}%`}
                          >
                            <Trash2 size={12} />
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>

                <div className="flex flex-wrap gap-2 items-center pt-1">
                  <input
                    type="number"
                    min={0}
                    max={100}
                    step="0.01"
                    value={newRate}
                    onChange={(e) => setNewRate(e.target.value)}
                    placeholder="Rate % (e.g. 8.875)"
                    className="w-40 border border-gray-200 rounded-xl px-3 py-2 text-xs focus:ring-2 focus:ring-maroon outline-none"
                  />
                  <input
                    type="text"
                    value={newRateLabel}
                    onChange={(e) => setNewRateLabel(e.target.value)}
                    placeholder="Label (e.g. NYC 8.875%)"
                    className="w-48 border border-gray-200 rounded-xl px-3 py-2 text-xs focus:ring-2 focus:ring-maroon outline-none"
                  />
                  <button
                    type="button"
                    onClick={handleAddRate}
                    className="inline-flex items-center gap-1 px-3.5 py-2 bg-gray-900 text-white text-xs font-bold rounded-xl hover:bg-black"
                  >
                    <Plus size={13} /> Add Rate
                  </button>
                </div>
              </div>
            )}

            {/* Component Splitter */}
            {taxCfg.enabled && taxCfg.mode !== 'NONE' && (
              <div className="pt-4 border-t border-gray-100 space-y-3">
                <div className="flex items-center justify-between">
                  <div>
                    <h3 className="text-sm font-bold text-gray-800">Tax Breakdown Components</h3>
                    <p className="text-xs text-gray-500">
                      How each item&apos;s tax is split on receipts & returns (shares should sum to 100%).
                    </p>
                  </div>
                  <span
                    className={`text-xs font-bold px-2.5 py-1 rounded-full ${
                      Math.abs(componentSum - 100) <= 0.1
                        ? 'bg-emerald-50 text-emerald-700'
                        : 'bg-amber-50 text-amber-800'
                    }`}
                  >
                    Total: {componentSum.toFixed(1)}%
                  </span>
                </div>

                <div className="space-y-2">
                  {(taxCfg.components || []).map((comp, idx) => (
                    <div key={`${comp.id}-${idx}`} className="flex flex-wrap sm:flex-nowrap items-center gap-2">
                      <input
                        type="text"
                        value={comp.name}
                        onChange={(e) => handleComponentChange(idx, { name: e.target.value })}
                        placeholder="Component Name (e.g. State Tax)"
                        className="flex-1 border border-gray-200 rounded-xl px-3 py-2 text-xs focus:ring-2 focus:ring-maroon outline-none"
                      />
                      <div className="flex items-center gap-1">
                        <input
                          type="number"
                          min={0}
                          max={100}
                          step="0.1"
                          value={comp.sharePercent}
                          onChange={(e) =>
                            handleComponentChange(idx, {
                              sharePercent: Math.max(0, Math.min(100, Number(e.target.value) || 0)),
                            })
                          }
                          className="w-24 border border-gray-200 rounded-xl px-3 py-2 text-xs text-right focus:ring-2 focus:ring-maroon outline-none"
                        />
                        <span className="text-xs font-bold text-gray-500">%</span>
                      </div>
                      {(taxCfg.components || []).length > 1 && (
                        <button
                          type="button"
                          onClick={() => handleRemoveComponent(idx)}
                          className="p-2 text-gray-400 hover:text-red-600"
                          aria-label="Remove component"
                        >
                          <Trash2 size={14} />
                        </button>
                      )}
                    </div>
                  ))}
                  <button
                    type="button"
                    onClick={handleAddComponent}
                    className="inline-flex items-center gap-1 text-xs font-bold text-maroon hover:underline"
                  >
                    <Plus size={13} /> Add Split Component
                  </button>
                </div>
              </div>
            )}

            {/* Service Charge, Rounding & Digital QR */}
            <div className="pt-4 border-t border-gray-100 grid grid-cols-1 md:grid-cols-2 gap-5">
              <div className="p-4 rounded-xl bg-gray-50 border border-gray-200/80 space-y-3">
                <label className="flex items-center justify-between cursor-pointer">
                  <span className="text-sm font-bold text-gray-800">Automatic Service Charge</span>
                  <input
                    type="checkbox"
                    checked={Boolean(taxCfg.serviceChargeEnabled)}
                    onChange={(e) => updateTax({ serviceChargeEnabled: e.target.checked })}
                    className="h-4 w-4 rounded border-gray-300 text-maroon focus:ring-maroon"
                  />
                </label>
                {taxCfg.serviceChargeEnabled && (
                  <div className="grid grid-cols-2 gap-2.5 pt-1">
                    <div>
                      <label className="block text-[11px] font-semibold text-gray-600 mb-1">Label</label>
                      <input
                        type="text"
                        value={taxCfg.serviceChargeLabel || 'Service Charge'}
                        onChange={(e) => updateTax({ serviceChargeLabel: e.target.value })}
                        className="w-full border border-gray-200 rounded-lg px-2.5 py-1.5 text-xs bg-white"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-gray-600 mb-1">Rate (%)</label>
                      <input
                        type="number"
                        min={0}
                        max={50}
                        step="0.5"
                        value={taxCfg.serviceChargeRate ?? 0}
                        onChange={(e) =>
                          updateTax({
                            serviceChargeRate: Math.max(0, Math.min(50, Number(e.target.value) || 0)),
                          })
                        }
                        className="w-full border border-gray-200 rounded-lg px-2.5 py-1.5 text-xs bg-white"
                      />
                    </div>
                    <label className="col-span-2 flex items-center gap-2 text-xs text-gray-600 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={Boolean(taxCfg.taxOnServiceCharge)}
                        onChange={(e) => updateTax({ taxOnServiceCharge: e.target.checked })}
                        className="rounded border-gray-300 text-maroon focus:ring-maroon"
                      />
                      Apply {taxCfg.taxLabel || 'Tax'} on Service Charge
                    </label>
                  </div>
                )}
              </div>

              <div className="space-y-3">
                <div>
                  <label className="block text-xs font-semibold text-gray-700 mb-1">
                    Invoice Rounding Rule
                  </label>
                  <select
                    value={taxCfg.roundingMode || 'HALF_UP'}
                    onChange={(e) => updateTax({ roundingMode: e.target.value as RoundingMode })}
                    className="w-full border border-gray-200 rounded-xl px-3.5 py-2 text-sm bg-white focus:ring-2 focus:ring-maroon outline-none"
                  >
                    {ROUNDING_MODES.map((rm) => (
                      <option key={rm.value} value={rm.value}>
                        {rm.label}
                      </option>
                    ))}
                  </select>
                </div>

                <p className="text-xs text-gray-500 pt-1">
                  {getCountryPreset(value.countryCode).supportsUpi
                    ? 'UPI QR payment prompt is enabled on bills when a Merchant UPI ID is configured.'
                    : 'Card, Cash & Wallet checkout options are tailored for this region.'}
                </p>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
