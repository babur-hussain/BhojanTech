import {
  DEFAULT_INDIA_TAX_CONFIG,
  PaymentGatewayProvider,
  TaxConfig,
  getCountryPreset,
  getCurrencyMeta,
  minorScaleForDecimals,
  normalizeTaxConfig,
} from '@restaurant/types';
import { Restaurant } from '../models/Restaurant';
import { Branch } from '../models/Branch';
import { resolveOnlineGateway, ResolvedOnlineGateway } from '../services/paymentGateway';
import { sanitizeTimezone } from './timezoneDate';

export interface EffectiveOutletContext {
  restaurantId: string;
  branchId?: string;
  countryCode: string;
  currencyCode: string;
  currencySymbol: string;
  locale: string;
  decimals: 0 | 2 | 3;
  minorScale: 1 | 100 | 1000;
  timezone: string;
  taxConfig: TaxConfig;
  gstLineLevelDiscountAllocation: boolean;
  paymentGateway: PaymentGatewayProvider;
  activeOnlineGateway: ResolvedOnlineGateway;
}

/**
 * Resolves the active currency, timezone, country, and international tax config
 * for an outlet using priority: Branch Override -> Restaurant Settings -> India/INR defaults.
 * Never mutates any existing database record.
 */
export async function resolveOutletContext(
  restaurantId: string,
  branchId?: string | null
): Promise<EffectiveOutletContext> {
  const restaurant = (await Restaurant.findById(restaurantId)
    .select('countryCode currencyCode locale timezone taxConfig gstin fssaiNumber gstLineLevelDiscountAllocation paymentGateway')
    .lean()) as any;

  let branch: any = null;
  if (branchId && String(branchId) !== 'all') {
    branch = await Branch.findOne({ _id: branchId, restaurantId })
      .select('countryCode currencyCode locale timezone taxConfig useRestaurantTaxConfig gstin fssaiNumber')
      .lean();
  }

  const branchOverridesTax = Boolean(branch && branch.useRestaurantTaxConfig === false && branch.taxConfig);

  const countryCode = (
    (branchOverridesTax ? branch?.countryCode : undefined) ||
    branch?.countryCode ||
    restaurant?.countryCode ||
    'IN'
  )
    .trim()
    .toUpperCase();

  const preset = getCountryPreset(countryCode);
  const currencyCode = (branch?.currencyCode || restaurant?.currencyCode || preset.currencyCode || 'INR')
    .trim()
    .toUpperCase();
  const currencyMeta = getCurrencyMeta(currencyCode);
  const locale = (branch?.locale || restaurant?.locale || currencyMeta.locale || preset.locale || 'en-IN').trim();
  const timezone = sanitizeTimezone(branch?.timezone || restaurant?.timezone || preset.timezone || 'Asia/Kolkata');

  const rawTaxConfig = branchOverridesTax
    ? branch.taxConfig
    : restaurant?.taxConfig;

  const baseTax = rawTaxConfig
    ? normalizeTaxConfig(rawTaxConfig, countryCode)
    : restaurant?.countryCode || branch?.countryCode
      ? normalizeTaxConfig(null, countryCode)
      : {
          ...DEFAULT_INDIA_TAX_CONFIG,
          components: DEFAULT_INDIA_TAX_CONFIG.components.map((c) => ({ ...c })),
          rates: DEFAULT_INDIA_TAX_CONFIG.rates.map((r) => ({ ...r })),
        };

  const effectiveRegNumber =
    (branchOverridesTax ? branch?.taxConfig?.registrationNumber : undefined) ||
    branch?.gstin ||
    baseTax.registrationNumber ||
    restaurant?.gstin;

  const effectiveSecondaryReg =
    (branchOverridesTax ? branch?.taxConfig?.secondaryRegNumber : undefined) ||
    branch?.fssaiNumber ||
    baseTax.secondaryRegNumber ||
    restaurant?.fssaiNumber;

  const lineAlloc = Boolean(
    baseTax.lineLevelDiscountAllocation || restaurant?.gstLineLevelDiscountAllocation
  );
  const paymentGateway: PaymentGatewayProvider =
    restaurant?.paymentGateway === 'STRIPE' || restaurant?.paymentGateway === 'RAZORPAY'
      ? restaurant.paymentGateway
      : 'AUTO';
  const activeOnlineGateway = resolveOnlineGateway(paymentGateway, currencyCode);

  return {
    restaurantId: String(restaurantId),
    branchId: branch?._id ? String(branch._id) : branchId ? String(branchId) : undefined,
    countryCode,
    currencyCode,
    currencySymbol: currencyMeta.symbol,
    locale,
    decimals: currencyMeta.decimals,
    minorScale: minorScaleForDecimals(currencyMeta.decimals),
    timezone,
    gstLineLevelDiscountAllocation: lineAlloc,
    paymentGateway,
    activeOnlineGateway,
    taxConfig: {
      ...baseTax,
      registrationNumber: effectiveRegNumber,
      secondaryRegNumber: effectiveSecondaryReg,
      lineLevelDiscountAllocation: lineAlloc,
    },
  };
}
