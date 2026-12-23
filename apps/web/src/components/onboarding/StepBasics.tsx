import React, { useState } from 'react';
import { Upload, X, Loader2 } from 'lucide-react';
import { api, getMediaUrl } from '../../utils/api';
import { toast } from '../../utils/feedback';
import { BasicsFormState } from './types';
import GlobalTaxCurrencyPanel from '../Settings/GlobalTaxCurrencyPanel';
import { DEFAULT_INDIA_TAX_CONFIG, getCountryPreset, normalizeTaxConfig } from '@restaurant/types';

const BUSINESS_TYPES = [
  'Restaurant',
  'Cafe',
  'Bakery',
  'QSR / Fast Food',
  'Fine Dining',
  'Cloud Kitchen',
  'Sweet Shop',
];

interface StepBasicsProps {
  value: BasicsFormState;
  onChange: (next: BasicsFormState) => void;
  hasRestaurant: boolean;
}

export default function StepBasics({ value, onChange, hasRestaurant }: StepBasicsProps) {
  const [uploading, setUploading] = useState(false);

  const update = <K extends keyof BasicsFormState>(key: K, val: BasicsFormState[K]) => {
    onChange({ ...value, [key]: val });
  };

  const handleLogoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploading(true);
    try {
      const formData = new FormData();
      formData.append('images', file);
      const res = await api.post('/menu/upload', formData, {
        headers: { 'Content-Type': 'multipart/form-data' },
      });
      const url = res.data?.urls?.[0];
      if (url) {
        update('logoUrl', url);
        toast.success('Logo uploaded');
      }
    } catch {
      toast.error('Logo upload failed. You can add it later in Settings.');
    } finally {
      setUploading(false);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-xl font-semibold text-[#1D1D1F] tracking-tight">
          Tell us about your restaurant
        </h2>
        <p className="text-sm text-gray-500 mt-1">
          Only your restaurant name is required right now. Everything else can be filled in now or updated later from Settings.
        </p>
      </div>

      {/* Identity */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="md:col-span-2">
          <label htmlFor="ob-name" className="block text-xs font-medium text-gray-700 mb-1.5">
            Restaurant / Brand Name <span className="text-maroon">*</span>
          </label>
          <input
            id="ob-name"
            type="text"
            value={value.name}
            onChange={(e) => update('name', e.target.value)}
            placeholder="e.g. Spice Garden Kitchen"
            className="w-full px-3.5 py-2.5 text-sm bg-white border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-maroon/20 focus:border-maroon"
            required
          />
        </div>

        <div>
          <label htmlFor="ob-type" className="block text-xs font-medium text-gray-700 mb-1.5">
            Business Type <span className="text-gray-400 font-normal">(optional)</span>
          </label>
          <select
            id="ob-type"
            value={value.businessType}
            onChange={(e) => update('businessType', e.target.value)}
            className="w-full px-3.5 py-2.5 text-sm bg-white border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-maroon/20 focus:border-maroon"
          >
            {BUSINESS_TYPES.map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label htmlFor="ob-phone" className="block text-xs font-medium text-gray-700 mb-1.5">
            Outlet Contact Phone <span className="text-gray-400 font-normal">(optional)</span>
          </label>
          <input
            id="ob-phone"
            type="tel"
            value={value.phone}
            onChange={(e) => update('phone', e.target.value)}
            placeholder="e.g. +1 415 555 0192 or +91 9876543210"
            className="w-full px-3.5 py-2.5 text-sm bg-white border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-maroon/20 focus:border-maroon"
          />
        </div>
      </div>

      {/* Country, Currency & Tax Mode */}
      <div className="pt-2 border-t border-gray-100">
        <GlobalTaxCurrencyPanel
          compact
          value={{
            countryCode: value.countryCode || 'IN',
            currencyCode: value.currencyCode || 'INR',
            locale: value.locale || 'en-IN',
            timezone: value.timezone || 'Asia/Kolkata',
            taxConfig: value.taxConfig || DEFAULT_INDIA_TAX_CONFIG,
          }}
          onChange={(next) =>
            onChange({
              ...value,
              countryCode: next.countryCode,
              currencyCode: next.currencyCode,
              locale: next.locale,
              timezone: next.timezone,
              taxConfig: next.taxConfig,
            })
          }
        />
        <div className="mt-3 flex flex-wrap items-center gap-3 text-xs text-gray-600">
          <span className="font-semibold">Tax Pricing Basis:</span>
          {(['INCLUSIVE', 'EXCLUSIVE'] as const).map((pm) => {
            const cfg = value.taxConfig || getCountryPreset(value.countryCode || 'IN').taxConfig;
            const active = cfg.pricingMode === pm;
            return (
              <button
                key={pm}
                type="button"
                onClick={() =>
                  onChange({
                    ...value,
                    taxConfig: normalizeTaxConfig({ ...cfg, pricingMode: pm }, value.countryCode || 'IN'),
                  })
                }
                className={`px-3 py-1 rounded-lg border font-medium transition-colors ${
                  active
                    ? 'bg-maroon/10 border-maroon text-maroon'
                    : 'bg-white border-gray-300 text-gray-600 hover:bg-gray-50'
                }`}
              >
                {pm === 'INCLUSIVE' ? 'Tax Included in Prices' : 'Tax Added at Checkout'}
              </button>
            );
          })}
        </div>
      </div>

      {/* Address */}
      <div className="pt-2 border-t border-gray-100 space-y-4">
        <div>
          <label htmlFor="ob-address" className="block text-xs font-medium text-gray-700 mb-1.5">
            Street Address <span className="text-gray-400 font-normal">(optional — printed on bills)</span>
          </label>
          <textarea
            id="ob-address"
            rows={2}
            value={value.address}
            onChange={(e) => update('address', e.target.value)}
            placeholder="Shop 12, MG Road, Indiranagar"
            className="w-full px-3.5 py-2.5 text-sm bg-white border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-maroon/20 focus:border-maroon"
          />
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label htmlFor="ob-city" className="block text-xs font-medium text-gray-700 mb-1.5">
              City <span className="text-gray-400 font-normal">(optional)</span>
            </label>
            <input
              id="ob-city"
              type="text"
              value={value.city}
              onChange={(e) => update('city', e.target.value)}
              placeholder="e.g. Bengaluru"
              className="w-full px-3.5 py-2.5 text-sm bg-white border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-maroon/20 focus:border-maroon"
            />
          </div>
          <div>
            <label htmlFor="ob-pincode" className="block text-xs font-medium text-gray-700 mb-1.5">
              Pincode <span className="text-gray-400 font-normal">(optional)</span>
            </label>
            <input
              id="ob-pincode"
              type="text"
              value={value.pincode}
              onChange={(e) => update('pincode', e.target.value)}
              placeholder="e.g. 560038"
              className="w-full px-3.5 py-2.5 text-sm bg-white border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-maroon/20 focus:border-maroon"
            />
          </div>
        </div>
      </div>

      {/* Compliance */}
      <div className="pt-2 border-t border-gray-100 grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div>
          <label htmlFor="ob-gstin" className="block text-xs font-medium text-gray-700 mb-1.5">
            {value.taxConfig?.taxIdLabel || 'Tax Registration ID'} <span className="text-gray-400 font-normal">(optional)</span>
          </label>
          <input
            id="ob-gstin"
            type="text"
            value={value.gstin}
            onChange={(e) => {
              const v = e.target.value.toUpperCase();
              onChange({
                ...value,
                gstin: v,
                taxConfig: { ...(value.taxConfig || DEFAULT_INDIA_TAX_CONFIG), registrationNumber: v },
              });
            }}
            placeholder={value.countryCode === 'IN' ? '22AAAAA0000A1Z5' : 'Enter VAT / Tax / EIN ID'}
            maxLength={64}
            className="w-full px-3.5 py-2.5 text-sm bg-white border border-gray-300 rounded-lg uppercase tracking-wide focus:outline-none focus:ring-2 focus:ring-maroon/20 focus:border-maroon"
          />
        </div>
        <div>
          <label htmlFor="ob-fssai" className="block text-xs font-medium text-gray-700 mb-1.5">
            {value.taxConfig?.secondaryRegLabel || 'Food / Trade License'} <span className="text-gray-400 font-normal">(optional)</span>
          </label>
          <input
            id="ob-fssai"
            type="text"
            value={value.fssaiNumber}
            onChange={(e) => {
              const v = e.target.value;
              onChange({
                ...value,
                fssaiNumber: v,
                taxConfig: { ...(value.taxConfig || DEFAULT_INDIA_TAX_CONFIG), secondaryRegNumber: v },
              });
            }}
            placeholder="Optional license number"
            maxLength={64}
            className="w-full px-3.5 py-2.5 text-sm bg-white border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-maroon/20 focus:border-maroon"
          />
        </div>
      </div>

      {/* Logo Upload (available once restaurant exists or uploaded directly when created) */}
      {hasRestaurant && (
        <div className="pt-2 border-t border-gray-100">
          <label className="block text-xs font-medium text-gray-700 mb-2">
            Restaurant Logo <span className="text-gray-400 font-normal">(optional — shown on invoices & digital menu)</span>
          </label>
          <div className="flex items-center gap-4">
            {value.logoUrl ? (
              <div className="relative w-14 h-14 rounded-lg border border-gray-200 overflow-hidden bg-gray-50 shrink-0">
                <img
                  src={getMediaUrl(value.logoUrl)}
                  alt="Restaurant logo"
                  className="w-full h-full object-contain"
                />
                <button
                  type="button"
                  onClick={() => update('logoUrl', '')}
                  className="absolute top-0.5 right-0.5 bg-white/90 rounded-full p-0.5 text-gray-600 hover:text-red-600 border border-gray-200"
                  aria-label="Remove logo"
                >
                  <X size={12} />
                </button>
              </div>
            ) : null}

            <label className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium text-gray-700 bg-gray-50 hover:bg-gray-100 border border-gray-300 rounded-lg cursor-pointer transition-colors">
              {uploading ? <Loader2 size={14} className="animate-spin" /> : <Upload size={14} />}
              {uploading ? 'Uploading...' : value.logoUrl ? 'Replace Logo' : 'Upload Logo'}
              <input
                type="file"
                accept="image/png,image/jpeg,image/webp"
                onChange={handleLogoUpload}
                className="hidden"
                disabled={uploading}
              />
            </label>
          </div>
        </div>
      )}
    </div>
  );
}
