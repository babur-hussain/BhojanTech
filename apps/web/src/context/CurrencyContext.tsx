import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import {
  DEFAULT_INDIA_TAX_CONFIG,
  TaxConfig,
  TaxRateBreakup,
  getCountryPreset,
  getCurrencyMeta,
  normalizeTaxConfig,
  roundMoney,
} from '@restaurant/types';
import { useAuth } from './AuthContext';
import { useBranchStore } from '../store/branchStore';
import { api } from '../utils/api';
import { formatMoney, setActiveCurrencyFormat, shortMoney } from '../utils/format';

export interface PreviewLineInput {
  unitPrice: number;
  quantity: number;
  taxRate?: number;
}

export interface ClientTaxPreviewResult {
  subtotal: number;
  taxableAmount: number;
  taxBreakup: TaxRateBreakup[];
  totalTax: number;
  serviceCharge: number;
  serviceChargeTax: number;
  discount: number;
  roundOff: number;
  grandTotal: number;
}

export interface CurrencyContextValue {
  loaded: boolean;
  countryCode: string;
  currencyCode: string;
  currencySymbol: string;
  locale: string;
  decimals: 0 | 2 | 3;
  timezone: string;
  shortScale: 'INDIAN' | 'WESTERN';
  taxConfig: TaxConfig;
  gstLineLevelDiscountAllocation: boolean;
  formatMoney: (amount: number, decimals?: number) => string;
  shortMoney: (amount: number) => string;
  roundAmount: (amount: number) => number;
  formatTaxTitle: () => string;
  computeTaxPreview: (items: PreviewLineInput[], discountAmount?: number) => ClientTaxPreviewResult;
  refreshOutletConfig: () => Promise<void>;
}

const CurrencyContext = createContext<CurrencyContextValue>({
  loaded: false,
  countryCode: 'IN',
  currencyCode: 'INR',
  currencySymbol: '₹',
  locale: 'en-IN',
  decimals: 2,
  timezone: 'Asia/Kolkata',
  shortScale: 'INDIAN',
  taxConfig: DEFAULT_INDIA_TAX_CONFIG,
  gstLineLevelDiscountAllocation: false,
  formatMoney: (a, d) => formatMoney(a, d !== undefined ? { decimals: d } : undefined),
  shortMoney: (a) => shortMoney(a),
  roundAmount: (a) => roundMoney(a, 'INR', 'HALF_UP'),
  formatTaxTitle: () => 'GST',
  computeTaxPreview: () => ({
    subtotal: 0,
    taxableAmount: 0,
    taxBreakup: [],
    totalTax: 0,
    serviceCharge: 0,
    serviceChargeTax: 0,
    discount: 0,
    roundOff: 0,
    grandTotal: 0,
  }),
  refreshOutletConfig: async () => {},
});

export const CurrencyProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { user, accessToken } = useAuth();
  const branches = useBranchStore((s) => s.branches);
  const selectedBranchId = useBranchStore((s) => s.selectedBranchId);
  const fetchBranches = useBranchStore((s) => s.fetchBranches);

  const [restaurantMeta, setRestaurantMeta] = useState<any>(null);
  const [loaded, setLoaded] = useState(false);

  const hasToken = Boolean(accessToken);
  const restaurantId = user?.restaurantId;

  const loadConfig = useCallback(async () => {
    if (!hasToken || !restaurantId) {
      setRestaurantMeta(null);
      setLoaded(false);
      return;
    }
    try {
      const [infoRes] = await Promise.all([
        api.get('/restaurant/info'),
        fetchBranches().catch(() => []),
      ]);
      setRestaurantMeta(infoRes.data || null);
      setLoaded(true);
    } catch {
      setLoaded(true);
    }
  }, [hasToken, restaurantId, fetchBranches]);

  useEffect(() => {
    void loadConfig();
  }, [loadConfig]);

  const activeBranch = useMemo(() => {
    const targetId = selectedBranchId || user?.branchId;
    if (!targetId || targetId === 'all') return null;
    return branches.find((b) => b._id === targetId) || null;
  }, [branches, selectedBranchId, user?.branchId]);

  const resolved = useMemo(() => {
    const branchOverridesTax = Boolean(
      activeBranch && activeBranch.useRestaurantTaxConfig === false && activeBranch.taxConfig
    );

    const countryCode = (
      (branchOverridesTax ? activeBranch?.countryCode : undefined) ||
      activeBranch?.countryCode ||
      restaurantMeta?.countryCode ||
      'IN'
    )
      .trim()
      .toUpperCase();

    const preset = getCountryPreset(countryCode);

    const currencyCode = (
      activeBranch?.currencyCode ||
      restaurantMeta?.currencyCode ||
      preset.currencyCode ||
      'INR'
    )
      .trim()
      .toUpperCase();

    const currencyMeta = getCurrencyMeta(currencyCode);

    const locale = (
      activeBranch?.locale ||
      restaurantMeta?.locale ||
      currencyMeta.locale ||
      preset.locale ||
      'en-IN'
    ).trim();

    const timezone = (
      activeBranch?.timezone ||
      restaurantMeta?.timezone ||
      preset.timezone ||
      'Asia/Kolkata'
    ).trim();

    const rawTax = branchOverridesTax ? activeBranch?.taxConfig : restaurantMeta?.taxConfig;
    const taxConfig = rawTax
      ? normalizeTaxConfig(rawTax, countryCode)
      : restaurantMeta?.countryCode || activeBranch?.countryCode
        ? normalizeTaxConfig(null, countryCode)
        : DEFAULT_INDIA_TAX_CONFIG;

    return {
      countryCode,
      currencyCode: currencyMeta.code,
      currencySymbol: currencyMeta.symbol,
      locale,
      decimals: currencyMeta.decimals,
      timezone,
      shortScale: currencyMeta.shortScale,
      taxConfig,
      gstLineLevelDiscountAllocation: Boolean(restaurantMeta?.gstLineLevelDiscountAllocation),
    };
  }, [activeBranch, restaurantMeta]);

  useEffect(() => {
    setActiveCurrencyFormat({
      currencyCode: resolved.currencyCode,
      currencySymbol: resolved.currencySymbol,
      locale: resolved.locale,
      decimals: resolved.decimals,
      timezone: resolved.timezone,
      shortScale: resolved.shortScale,
      roundingMode: resolved.taxConfig.roundingMode,
    });
  }, [resolved]);

  const computeTaxPreview = useCallback(
    (items: PreviewLineInput[], discountAmount = 0): ClientTaxPreviewResult => {
      const cfg = resolved.taxConfig;
      const cur = resolved.currencyCode;
      const dec = resolved.decimals;
      const factor = 10 ** dec;
      const toMinor = (v: number) => Math.round((Number.isFinite(v) ? v : 0) * factor);
      const fromMinor = (m: number) => m / factor;

      let subtotal = 0;
      const computedLines = items.map((it) => {
        const lineTotal = roundMoney(it.unitPrice * it.quantity, cur, 'HALF_UP');
        subtotal += lineTotal;
        const rate = it.taxRate !== undefined ? Math.max(0, Math.min(100, Number(it.taxRate))) : cfg.defaultRate;
        return { lineTotal, rate };
      });
      subtotal = roundMoney(subtotal, cur, 'HALF_UP');

      const discount = Math.min(subtotal, Math.max(0, roundMoney(discountAmount, cur, 'HALF_UP')));
      const netBaseTotal = roundMoney(Math.max(0, subtotal - discount), cur, 'HALF_UP');

      if (subtotal <= 0 || netBaseTotal <= 0) {
        return {
          subtotal,
          taxableAmount: 0,
          taxBreakup: [],
          totalTax: 0,
          serviceCharge: 0,
          serviceChargeTax: 0,
          discount,
          roundOff: 0,
          grandTotal: 0,
        };
      }

      const discountRatio = subtotal > 0 ? netBaseTotal / subtotal : 1;
      const byRate = new Map<number, { taxableMinor: number; taxMinor: number }>();

      for (const line of computedLines) {
        const effectiveRate = !cfg.enabled || cfg.mode === 'NONE' ? 0 : line.rate;
        const netLine = roundMoney(line.lineTotal * discountRatio, cur, 'HALF_UP');
        let taxable = netLine;
        let lineTax = 0;

        if (effectiveRate > 0) {
          if (cfg.pricingMode === 'INCLUSIVE') {
            taxable = netLine / (1 + effectiveRate / 100);
            lineTax = netLine - taxable;
          } else {
            taxable = netLine;
            lineTax = (taxable * effectiveRate) / 100;
          }
        }

        const bucket = byRate.get(effectiveRate) || { taxableMinor: 0, taxMinor: 0 };
        bucket.taxableMinor += toMinor(taxable);
        bucket.taxMinor += toMinor(lineTax);
        byRate.set(effectiveRate, bucket);
      }

      const serviceChargeRate = cfg.serviceChargeEnabled ? Math.max(0, Math.min(50, cfg.serviceChargeRate || 0)) : 0;
      const preTaxSub = cfg.pricingMode === 'INCLUSIVE'
        ? fromMinor(Array.from(byRate.values()).reduce((s, b) => s + b.taxableMinor, 0))
        : netBaseTotal;

      const serviceCharge = serviceChargeRate > 0
        ? roundMoney((preTaxSub * serviceChargeRate) / 100, cur, 'HALF_UP')
        : 0;

      let serviceChargeTax = 0;
      if (serviceCharge > 0 && cfg.enabled && cfg.mode !== 'NONE' && cfg.taxOnServiceCharge && cfg.defaultRate > 0) {
        const scTax = roundMoney((serviceCharge * cfg.defaultRate) / 100, cur, 'HALF_UP');
        serviceChargeTax = scTax;
        const bucket = byRate.get(cfg.defaultRate) || { taxableMinor: 0, taxMinor: 0 };
        bucket.taxableMinor += toMinor(serviceCharge);
        bucket.taxMinor += toMinor(scTax);
        byRate.set(cfg.defaultRate, bucket);
      }

      const comps = cfg.components && cfg.components.length > 0
        ? cfg.components
        : [{ id: 'tax', name: cfg.taxLabel || 'Tax', sharePercent: 100 }];

      let totalTaxMinor = 0;
      let totalTaxableMinor = 0;
      const taxBreakup: TaxRateBreakup[] = Array.from(byRate.entries())
        .sort(([a], [b]) => a - b)
        .map(([rate, b]) => {
          totalTaxableMinor += b.taxableMinor;
          totalTaxMinor += b.taxMinor;

          const exactComps = comps.map((c) => {
            const raw = (b.taxMinor * (c.sharePercent || 0)) / 100;
            return {
              id: c.id,
              name: c.name,
              sharePercent: c.sharePercent || 0,
              floor: Math.floor(raw),
              rem: raw - Math.floor(raw),
            };
          });
          let diff = b.taxMinor - exactComps.reduce((s, c) => s + c.floor, 0);
          const sortedIdx = exactComps.map((_, idx) => idx).sort((a, z) => exactComps[z].rem - exactComps[a].rem);
          const amounts = exactComps.map((c) => c.floor);
          let cursor = 0;
          while (diff > 0 && sortedIdx.length > 0) {
            amounts[sortedIdx[cursor % sortedIdx.length]] += 1;
            diff -= 1;
            cursor += 1;
          }

          const taxableAmount = fromMinor(b.taxableMinor);
          const taxAmount = fromMinor(b.taxMinor);
          return {
            rate,
            label: `${rate}%`,
            taxableAmount,
            taxAmount,
            total: roundMoney(taxableAmount + taxAmount, cur, 'NONE'),
            components: exactComps.map((c, idx) => ({
              name: c.name,
              rate: +((rate * c.sharePercent) / 100).toFixed(2),
              amount: fromMinor(amounts[idx]),
            })),
          };
        });

      const totalTax = fromMinor(totalTaxMinor);
      const preRoundGrand =
        cfg.pricingMode === 'INCLUSIVE'
          ? netBaseTotal + serviceCharge + serviceChargeTax
          : netBaseTotal + totalTax + serviceCharge;

      const grandTotal = roundMoney(preRoundGrand, cur, cfg.roundingMode);
      const roundOff = roundMoney(grandTotal - preRoundGrand, cur, 'NONE');

      return {
        subtotal,
        taxableAmount: fromMinor(totalTaxableMinor),
        taxBreakup,
        totalTax,
        serviceCharge,
        serviceChargeTax,
        discount,
        roundOff,
        grandTotal,
      };
    },
    [resolved]
  );

  const value = useMemo<CurrencyContextValue>(
    () => ({
      loaded,
      ...resolved,
      formatMoney: (amount, d) =>
        formatMoney(amount, {
          currencyCode: resolved.currencyCode,
          locale: resolved.locale,
          decimals: d !== undefined ? (resolved.decimals === 0 ? 0 : d) : resolved.decimals,
        }),
      shortMoney: (amount) => shortMoney(amount, resolved.currencyCode),
      roundAmount: (amount) => roundMoney(amount, resolved.currencyCode, resolved.taxConfig.roundingMode),
      formatTaxTitle: () => resolved.taxConfig.taxLabel || 'Tax',
      computeTaxPreview,
      refreshOutletConfig: loadConfig,
    }),
    [loaded, resolved, computeTaxPreview, loadConfig]
  );

  return <CurrencyContext.Provider value={value}>{children}</CurrencyContext.Provider>;
};

export function useCurrency(): CurrencyContextValue {
  return useContext(CurrencyContext);
}
