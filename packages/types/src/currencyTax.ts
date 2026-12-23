export type TaxMode =
  | 'NONE'
  | 'INDIA_GST'
  | 'VAT'
  | 'SALES_TAX'
  | 'GST_PST'
  | 'HST'
  | 'CONSUMPTION_TAX'
  | 'CUSTOM';

export type TaxPricingMode = 'INCLUSIVE' | 'EXCLUSIVE';

export type RoundingMode = 'HALF_UP' | 'NEAREST_INTEGER' | 'SWISS_0_05' | 'NONE';

export interface CurrencyMeta {
  code: string;
  symbol: string;
  name: string;
  locale: string;
  decimals: 0 | 2 | 3;
  wordSingular: string;
  wordPlural: string;
  minorWord: string;
  shortScale: 'INDIAN' | 'WESTERN';
}

export interface TaxComponentConfig {
  id: string;
  name: string;
  sharePercent: number; // Percentage of total item tax (components should sum to 100)
}

export interface TaxRatePreset {
  rate: number;
  label: string;
  isDefault?: boolean;
}

export interface TaxConfig {
  enabled: boolean;
  mode: TaxMode;
  pricingMode: TaxPricingMode;
  taxLabel: string;
  taxIdLabel: string;
  registrationNumber?: string;
  secondaryRegLabel?: string;
  secondaryRegNumber?: string;
  components: TaxComponentConfig[];
  rates: TaxRatePreset[];
  defaultRate: number;
  serviceChargeEnabled?: boolean;
  serviceChargeRate?: number;
  serviceChargeLabel?: string;
  taxOnServiceCharge?: boolean;
  roundingMode: RoundingMode;
  lineLevelDiscountAllocation?: boolean;
}

export interface TaxComponentAmount {
  name: string;
  rate: number;
  amount: number;
}

export interface TaxRateBreakup {
  rate: number;
  label?: string;
  taxableAmount: number;
  taxAmount: number;
  components: TaxComponentAmount[];
  total: number;
}

export interface CountryPreset {
  countryCode: string;
  countryName: string;
  dialCode: string;
  currencyCode: string;
  locale: string;
  timezone: string;
  postalLabel: string;
  supportsUpi?: boolean;
  taxConfig: TaxConfig;
}

export const CURRENCY_CATALOG: Record<string, CurrencyMeta> = {
  INR: {
    code: 'INR',
    symbol: '₹',
    name: 'Indian Rupee',
    locale: 'en-IN',
    decimals: 2,
    wordSingular: 'Rupee',
    wordPlural: 'Rupees',
    minorWord: 'Paise',
    shortScale: 'INDIAN',
  },
  USD: {
    code: 'USD',
    symbol: '$',
    name: 'US Dollar',
    locale: 'en-US',
    decimals: 2,
    wordSingular: 'Dollar',
    wordPlural: 'Dollars',
    minorWord: 'Cents',
    shortScale: 'WESTERN',
  },
  EUR: {
    code: 'EUR',
    symbol: '€',
    name: 'Euro',
    locale: 'en-IE',
    decimals: 2,
    wordSingular: 'Euro',
    wordPlural: 'Euros',
    minorWord: 'Cents',
    shortScale: 'WESTERN',
  },
  GBP: {
    code: 'GBP',
    symbol: '£',
    name: 'British Pound',
    locale: 'en-GB',
    decimals: 2,
    wordSingular: 'Pound',
    wordPlural: 'Pounds',
    minorWord: 'Pence',
    shortScale: 'WESTERN',
  },
  AED: {
    code: 'AED',
    symbol: 'AED ',
    name: 'UAE Dirham',
    locale: 'en-AE',
    decimals: 2,
    wordSingular: 'Dirham',
    wordPlural: 'Dirhams',
    minorWord: 'Fils',
    shortScale: 'WESTERN',
  },
  SAR: {
    code: 'SAR',
    symbol: 'SAR ',
    name: 'Saudi Riyal',
    locale: 'en-SA',
    decimals: 2,
    wordSingular: 'Riyal',
    wordPlural: 'Riyals',
    minorWord: 'Halalas',
    shortScale: 'WESTERN',
  },
  QAR: {
    code: 'QAR',
    symbol: 'QAR ',
    name: 'Qatari Riyal',
    locale: 'en-QA',
    decimals: 2,
    wordSingular: 'Riyal',
    wordPlural: 'Riyals',
    minorWord: 'Dirhams',
    shortScale: 'WESTERN',
  },
  KWD: {
    code: 'KWD',
    symbol: 'KWD ',
    name: 'Kuwaiti Dinar',
    locale: 'en-KW',
    decimals: 3,
    wordSingular: 'Dinar',
    wordPlural: 'Dinars',
    minorWord: 'Fils',
    shortScale: 'WESTERN',
  },
  BHD: {
    code: 'BHD',
    symbol: 'BHD ',
    name: 'Bahraini Dinar',
    locale: 'en-BH',
    decimals: 3,
    wordSingular: 'Dinar',
    wordPlural: 'Dinars',
    minorWord: 'Fils',
    shortScale: 'WESTERN',
  },
  OMR: {
    code: 'OMR',
    symbol: 'OMR ',
    name: 'Omani Rial',
    locale: 'en-OM',
    decimals: 3,
    wordSingular: 'Rial',
    wordPlural: 'Rials',
    minorWord: 'Baisa',
    shortScale: 'WESTERN',
  },
  SGD: {
    code: 'SGD',
    symbol: 'S$',
    name: 'Singapore Dollar',
    locale: 'en-SG',
    decimals: 2,
    wordSingular: 'Dollar',
    wordPlural: 'Dollars',
    minorWord: 'Cents',
    shortScale: 'WESTERN',
  },
  AUD: {
    code: 'AUD',
    symbol: 'A$',
    name: 'Australian Dollar',
    locale: 'en-AU',
    decimals: 2,
    wordSingular: 'Dollar',
    wordPlural: 'Dollars',
    minorWord: 'Cents',
    shortScale: 'WESTERN',
  },
  CAD: {
    code: 'CAD',
    symbol: 'CA$',
    name: 'Canadian Dollar',
    locale: 'en-CA',
    decimals: 2,
    wordSingular: 'Dollar',
    wordPlural: 'Dollars',
    minorWord: 'Cents',
    shortScale: 'WESTERN',
  },
  NZD: {
    code: 'NZD',
    symbol: 'NZ$',
    name: 'New Zealand Dollar',
    locale: 'en-NZ',
    decimals: 2,
    wordSingular: 'Dollar',
    wordPlural: 'Dollars',
    minorWord: 'Cents',
    shortScale: 'WESTERN',
  },
  CHF: {
    code: 'CHF',
    symbol: 'CHF ',
    name: 'Swiss Franc',
    locale: 'de-CH',
    decimals: 2,
    wordSingular: 'Franc',
    wordPlural: 'Francs',
    minorWord: 'Rappen',
    shortScale: 'WESTERN',
  },
  JPY: {
    code: 'JPY',
    symbol: '¥',
    name: 'Japanese Yen',
    locale: 'ja-JP',
    decimals: 0,
    wordSingular: 'Yen',
    wordPlural: 'Yen',
    minorWord: 'Sen',
    shortScale: 'WESTERN',
  },
  KRW: {
    code: 'KRW',
    symbol: '₩',
    name: 'South Korean Won',
    locale: 'ko-KR',
    decimals: 0,
    wordSingular: 'Won',
    wordPlural: 'Won',
    minorWord: 'Jeon',
    shortScale: 'WESTERN',
  },
  CNY: {
    code: 'CNY',
    symbol: '¥',
    name: 'Chinese Yuan',
    locale: 'zh-CN',
    decimals: 2,
    wordSingular: 'Yuan',
    wordPlural: 'Yuan',
    minorWord: 'Fen',
    shortScale: 'WESTERN',
  },
  HKD: {
    code: 'HKD',
    symbol: 'HK$',
    name: 'Hong Kong Dollar',
    locale: 'en-HK',
    decimals: 2,
    wordSingular: 'Dollar',
    wordPlural: 'Dollars',
    minorWord: 'Cents',
    shortScale: 'WESTERN',
  },
  TWD: {
    code: 'TWD',
    symbol: 'NT$',
    name: 'New Taiwan Dollar',
    locale: 'zh-TW',
    decimals: 0,
    wordSingular: 'Dollar',
    wordPlural: 'Dollars',
    minorWord: 'Cents',
    shortScale: 'WESTERN',
  },
  MYR: {
    code: 'MYR',
    symbol: 'RM ',
    name: 'Malaysian Ringgit',
    locale: 'en-MY',
    decimals: 2,
    wordSingular: 'Ringgit',
    wordPlural: 'Ringgit',
    minorWord: 'Sen',
    shortScale: 'WESTERN',
  },
  THB: {
    code: 'THB',
    symbol: '฿',
    name: 'Thai Baht',
    locale: 'th-TH',
    decimals: 2,
    wordSingular: 'Baht',
    wordPlural: 'Baht',
    minorWord: 'Satang',
    shortScale: 'WESTERN',
  },
  IDR: {
    code: 'IDR',
    symbol: 'Rp ',
    name: 'Indonesian Rupiah',
    locale: 'id-ID',
    decimals: 0,
    wordSingular: 'Rupiah',
    wordPlural: 'Rupiah',
    minorWord: 'Sen',
    shortScale: 'WESTERN',
  },
  PHP: {
    code: 'PHP',
    symbol: '₱',
    name: 'Philippine Peso',
    locale: 'en-PH',
    decimals: 2,
    wordSingular: 'Peso',
    wordPlural: 'Pesos',
    minorWord: 'Centavos',
    shortScale: 'WESTERN',
  },
  VND: {
    code: 'VND',
    symbol: '₫',
    name: 'Vietnamese Dong',
    locale: 'vi-VN',
    decimals: 0,
    wordSingular: 'Dong',
    wordPlural: 'Dong',
    minorWord: 'Hao',
    shortScale: 'WESTERN',
  },
  BDT: {
    code: 'BDT',
    symbol: '৳',
    name: 'Bangladeshi Taka',
    locale: 'en-BD',
    decimals: 2,
    wordSingular: 'Taka',
    wordPlural: 'Taka',
    minorWord: 'Poisha',
    shortScale: 'INDIAN',
  },
  PKR: {
    code: 'PKR',
    symbol: 'Rs ',
    name: 'Pakistani Rupee',
    locale: 'en-PK',
    decimals: 2,
    wordSingular: 'Rupee',
    wordPlural: 'Rupees',
    minorWord: 'Paisa',
    shortScale: 'INDIAN',
  },
  LKR: {
    code: 'LKR',
    symbol: 'Rs ',
    name: 'Sri Lankan Rupee',
    locale: 'en-LK',
    decimals: 2,
    wordSingular: 'Rupee',
    wordPlural: 'Rupees',
    minorWord: 'Cents',
    shortScale: 'WESTERN',
  },
  NPR: {
    code: 'NPR',
    symbol: 'Rs ',
    name: 'Nepalese Rupee',
    locale: 'en-NP',
    decimals: 2,
    wordSingular: 'Rupee',
    wordPlural: 'Rupees',
    minorWord: 'Paisa',
    shortScale: 'INDIAN',
  },
  SEK: {
    code: 'SEK',
    symbol: 'kr ',
    name: 'Swedish Krona',
    locale: 'sv-SE',
    decimals: 2,
    wordSingular: 'Krona',
    wordPlural: 'Kronor',
    minorWord: 'Ore',
    shortScale: 'WESTERN',
  },
  NOK: {
    code: 'NOK',
    symbol: 'kr ',
    name: 'Norwegian Krone',
    locale: 'nb-NO',
    decimals: 2,
    wordSingular: 'Krone',
    wordPlural: 'Kroner',
    minorWord: 'Ore',
    shortScale: 'WESTERN',
  },
  DKK: {
    code: 'DKK',
    symbol: 'kr ',
    name: 'Danish Krone',
    locale: 'da-DK',
    decimals: 2,
    wordSingular: 'Krone',
    wordPlural: 'Kroner',
    minorWord: 'Ore',
    shortScale: 'WESTERN',
  },
  PLN: {
    code: 'PLN',
    symbol: 'zł ',
    name: 'Polish Zloty',
    locale: 'pl-PL',
    decimals: 2,
    wordSingular: 'Zloty',
    wordPlural: 'Zlotys',
    minorWord: 'Groszy',
    shortScale: 'WESTERN',
  },
  CZK: {
    code: 'CZK',
    symbol: 'Kč ',
    name: 'Czech Koruna',
    locale: 'cs-CZ',
    decimals: 2,
    wordSingular: 'Koruna',
    wordPlural: 'Koruny',
    minorWord: 'Haleru',
    shortScale: 'WESTERN',
  },
  HUF: {
    code: 'HUF',
    symbol: 'Ft ',
    name: 'Hungarian Forint',
    locale: 'hu-HU',
    decimals: 0,
    wordSingular: 'Forint',
    wordPlural: 'Forint',
    minorWord: 'Filler',
    shortScale: 'WESTERN',
  },
  RON: {
    code: 'RON',
    symbol: 'lei ',
    name: 'Romanian Leu',
    locale: 'ro-RO',
    decimals: 2,
    wordSingular: 'Leu',
    wordPlural: 'Lei',
    minorWord: 'Bani',
    shortScale: 'WESTERN',
  },
  TRY: {
    code: 'TRY',
    symbol: '₺',
    name: 'Turkish Lira',
    locale: 'tr-TR',
    decimals: 2,
    wordSingular: 'Lira',
    wordPlural: 'Lira',
    minorWord: 'Kurus',
    shortScale: 'WESTERN',
  },
  ILS: {
    code: 'ILS',
    symbol: '₪',
    name: 'Israeli Shekel',
    locale: 'he-IL',
    decimals: 2,
    wordSingular: 'Shekel',
    wordPlural: 'Shekels',
    minorWord: 'Agorot',
    shortScale: 'WESTERN',
  },
  EGP: {
    code: 'EGP',
    symbol: 'E£',
    name: 'Egyptian Pound',
    locale: 'en-EG',
    decimals: 2,
    wordSingular: 'Pound',
    wordPlural: 'Pounds',
    minorWord: 'Piastres',
    shortScale: 'WESTERN',
  },
  ZAR: {
    code: 'ZAR',
    symbol: 'R ',
    name: 'South African Rand',
    locale: 'en-ZA',
    decimals: 2,
    wordSingular: 'Rand',
    wordPlural: 'Rand',
    minorWord: 'Cents',
    shortScale: 'WESTERN',
  },
  NGN: {
    code: 'NGN',
    symbol: '₦',
    name: 'Nigerian Naira',
    locale: 'en-NG',
    decimals: 2,
    wordSingular: 'Naira',
    wordPlural: 'Naira',
    minorWord: 'Kobo',
    shortScale: 'WESTERN',
  },
  KES: {
    code: 'KES',
    symbol: 'KSh ',
    name: 'Kenyan Shilling',
    locale: 'en-KE',
    decimals: 2,
    wordSingular: 'Shilling',
    wordPlural: 'Shillings',
    minorWord: 'Cents',
    shortScale: 'WESTERN',
  },
  GHS: {
    code: 'GHS',
    symbol: 'GH₵',
    name: 'Ghanaian Cedi',
    locale: 'en-GH',
    decimals: 2,
    wordSingular: 'Cedi',
    wordPlural: 'Cedis',
    minorWord: 'Pesewas',
    shortScale: 'WESTERN',
  },
  MAD: {
    code: 'MAD',
    symbol: 'MAD ',
    name: 'Moroccan Dirham',
    locale: 'fr-MA',
    decimals: 2,
    wordSingular: 'Dirham',
    wordPlural: 'Dirhams',
    minorWord: 'Centimes',
    shortScale: 'WESTERN',
  },
  BRL: {
    code: 'BRL',
    symbol: 'R$',
    name: 'Brazilian Real',
    locale: 'pt-BR',
    decimals: 2,
    wordSingular: 'Real',
    wordPlural: 'Reais',
    minorWord: 'Centavos',
    shortScale: 'WESTERN',
  },
  MXN: {
    code: 'MXN',
    symbol: 'MX$',
    name: 'Mexican Peso',
    locale: 'es-MX',
    decimals: 2,
    wordSingular: 'Peso',
    wordPlural: 'Pesos',
    minorWord: 'Centavos',
    shortScale: 'WESTERN',
  },
  ARS: {
    code: 'ARS',
    symbol: 'AR$',
    name: 'Argentine Peso',
    locale: 'es-AR',
    decimals: 2,
    wordSingular: 'Peso',
    wordPlural: 'Pesos',
    minorWord: 'Centavos',
    shortScale: 'WESTERN',
  },
  CLP: {
    code: 'CLP',
    symbol: 'CLP$',
    name: 'Chilean Peso',
    locale: 'es-CL',
    decimals: 0,
    wordSingular: 'Peso',
    wordPlural: 'Pesos',
    minorWord: 'Centavos',
    shortScale: 'WESTERN',
  },
  COP: {
    code: 'COP',
    symbol: 'COL$',
    name: 'Colombian Peso',
    locale: 'es-CO',
    decimals: 0,
    wordSingular: 'Peso',
    wordPlural: 'Pesos',
    minorWord: 'Centavos',
    shortScale: 'WESTERN',
  },
  PEN: {
    code: 'PEN',
    symbol: 'S/',
    name: 'Peruvian Sol',
    locale: 'es-PE',
    decimals: 2,
    wordSingular: 'Sol',
    wordPlural: 'Soles',
    minorWord: 'Centimos',
    shortScale: 'WESTERN',
  },
};

export const SUPPORTED_CURRENCIES: CurrencyMeta[] = Object.values(CURRENCY_CATALOG);

export const DEFAULT_INDIA_TAX_CONFIG: TaxConfig = {
  enabled: true,
  mode: 'INDIA_GST',
  pricingMode: 'INCLUSIVE',
  taxLabel: 'GST',
  taxIdLabel: 'GSTIN',
  secondaryRegLabel: 'FSSAI Number',
  components: [
    { id: 'cgst', name: 'CGST', sharePercent: 50 },
    { id: 'sgst', name: 'SGST', sharePercent: 50 },
  ],
  rates: [
    { rate: 0, label: '0% Exempt' },
    { rate: 5, label: '5% Restaurant GST', isDefault: true },
    { rate: 12, label: '12% Standard' },
    { rate: 18, label: '18% Packaged / AC Hotel' },
  ],
  defaultRate: 5,
  serviceChargeEnabled: false,
  serviceChargeRate: 0,
  serviceChargeLabel: 'Service Charge',
  taxOnServiceCharge: false,
  roundingMode: 'NEAREST_INTEGER',
  lineLevelDiscountAllocation: false,
};

export const COUNTRY_PRESETS: Record<string, CountryPreset> = {
  IN: {
    countryCode: 'IN',
    countryName: 'India',
    dialCode: '+91',
    currencyCode: 'INR',
    locale: 'en-IN',
    timezone: 'Asia/Kolkata',
    postalLabel: 'PIN Code',
    supportsUpi: true,
    taxConfig: DEFAULT_INDIA_TAX_CONFIG,
  },
  US: {
    countryCode: 'US',
    countryName: 'United States',
    dialCode: '+1',
    currencyCode: 'USD',
    locale: 'en-US',
    timezone: 'America/New_York',
    postalLabel: 'ZIP Code',
    taxConfig: {
      enabled: true,
      mode: 'SALES_TAX',
      pricingMode: 'EXCLUSIVE',
      taxLabel: 'Sales Tax',
      taxIdLabel: 'EIN / Sales Tax ID',
      secondaryRegLabel: 'Health Permit No.',
      components: [
        { id: 'state', name: 'State Tax', sharePercent: 70 },
        { id: 'local', name: 'City / Local Tax', sharePercent: 30 },
      ],
      rates: [
        { rate: 0, label: '0% Tax Exempt' },
        { rate: 6, label: '6% Prepared Food' },
        { rate: 8.25, label: '8.25% Standard', isDefault: true },
        { rate: 10, label: '10% Hospitality' },
      ],
      defaultRate: 8.25,
      serviceChargeEnabled: false,
      serviceChargeRate: 0,
      serviceChargeLabel: 'Service Fee',
      taxOnServiceCharge: true,
      roundingMode: 'HALF_UP',
    },
  },
  GB: {
    countryCode: 'GB',
    countryName: 'United Kingdom',
    dialCode: '+44',
    currencyCode: 'GBP',
    locale: 'en-GB',
    timezone: 'Europe/London',
    postalLabel: 'Postcode',
    taxConfig: {
      enabled: true,
      mode: 'VAT',
      pricingMode: 'INCLUSIVE',
      taxLabel: 'VAT',
      taxIdLabel: 'VAT Registration No.',
      secondaryRegLabel: 'Food Hygiene Ref',
      components: [{ id: 'vat', name: 'VAT', sharePercent: 100 }],
      rates: [
        { rate: 0, label: '0% Zero-Rated' },
        { rate: 5, label: '5% Reduced' },
        { rate: 20, label: '20% Standard VAT', isDefault: true },
      ],
      defaultRate: 20,
      serviceChargeEnabled: false,
      serviceChargeRate: 12.5,
      serviceChargeLabel: 'Service Charge',
      taxOnServiceCharge: false,
      roundingMode: 'HALF_UP',
    },
  },
  AE: {
    countryCode: 'AE',
    countryName: 'United Arab Emirates',
    dialCode: '+971',
    currencyCode: 'AED',
    locale: 'en-AE',
    timezone: 'Asia/Dubai',
    postalLabel: 'PO Box',
    taxConfig: {
      enabled: true,
      mode: 'VAT',
      pricingMode: 'INCLUSIVE',
      taxLabel: 'VAT',
      taxIdLabel: 'TRN (Tax Registration No.)',
      secondaryRegLabel: 'Municipality License',
      components: [{ id: 'vat', name: 'VAT', sharePercent: 100 }],
      rates: [
        { rate: 0, label: '0% Zero-Rated' },
        { rate: 5, label: '5% UAE VAT', isDefault: true },
      ],
      defaultRate: 5,
      serviceChargeEnabled: false,
      serviceChargeRate: 10,
      serviceChargeLabel: 'Service Charge',
      taxOnServiceCharge: true,
      roundingMode: 'HALF_UP',
    },
  },
  SA: {
    countryCode: 'SA',
    countryName: 'Saudi Arabia',
    dialCode: '+966',
    currencyCode: 'SAR',
    locale: 'en-SA',
    timezone: 'Asia/Riyadh',
    postalLabel: 'Postal Code',
    taxConfig: {
      enabled: true,
      mode: 'VAT',
      pricingMode: 'INCLUSIVE',
      taxLabel: 'VAT',
      taxIdLabel: 'ZATCA VAT Number',
      secondaryRegLabel: 'CR Number',
      components: [{ id: 'vat', name: 'VAT', sharePercent: 100 }],
      rates: [
        { rate: 0, label: '0% Exempt' },
        { rate: 15, label: '15% Standard VAT', isDefault: true },
      ],
      defaultRate: 15,
      serviceChargeEnabled: false,
      serviceChargeRate: 0,
      serviceChargeLabel: 'Service Charge',
      taxOnServiceCharge: true,
      roundingMode: 'HALF_UP',
    },
  },
  SG: {
    countryCode: 'SG',
    countryName: 'Singapore',
    dialCode: '+65',
    currencyCode: 'SGD',
    locale: 'en-SG',
    timezone: 'Asia/Singapore',
    postalLabel: 'Postal Code',
    supportsUpi: true,
    taxConfig: {
      enabled: true,
      mode: 'VAT',
      pricingMode: 'EXCLUSIVE',
      taxLabel: 'GST',
      taxIdLabel: 'GST / UEN Number',
      secondaryRegLabel: 'SFA License',
      components: [{ id: 'gst', name: 'GST', sharePercent: 100 }],
      rates: [
        { rate: 0, label: '0% Exempt' },
        { rate: 9, label: '9% Singapore GST', isDefault: true },
      ],
      defaultRate: 9,
      serviceChargeEnabled: true,
      serviceChargeRate: 10,
      serviceChargeLabel: 'Service Charge',
      taxOnServiceCharge: true,
      roundingMode: 'SWISS_0_05',
    },
  },
  CA: {
    countryCode: 'CA',
    countryName: 'Canada',
    dialCode: '+1',
    currencyCode: 'CAD',
    locale: 'en-CA',
    timezone: 'America/Toronto',
    postalLabel: 'Postal Code',
    taxConfig: {
      enabled: true,
      mode: 'GST_PST',
      pricingMode: 'EXCLUSIVE',
      taxLabel: 'GST / HST',
      taxIdLabel: 'CRA Business / GST#',
      secondaryRegLabel: 'Health Permit',
      components: [
        { id: 'gst', name: 'GST', sharePercent: 38.46 },
        { id: 'pst', name: 'PST', sharePercent: 61.54 },
      ],
      rates: [
        { rate: 0, label: '0% Zero-Rated' },
        { rate: 5, label: '5% Federal GST' },
        { rate: 13, label: '13% Ontario HST', isDefault: true },
        { rate: 15, label: '15% Atlantic HST' },
      ],
      defaultRate: 13,
      serviceChargeEnabled: false,
      serviceChargeRate: 0,
      serviceChargeLabel: 'Service Charge',
      taxOnServiceCharge: true,
      roundingMode: 'HALF_UP',
    },
  },
  AU: {
    countryCode: 'AU',
    countryName: 'Australia',
    dialCode: '+61',
    currencyCode: 'AUD',
    locale: 'en-AU',
    timezone: 'Australia/Sydney',
    postalLabel: 'Postcode',
    taxConfig: {
      enabled: true,
      mode: 'VAT',
      pricingMode: 'INCLUSIVE',
      taxLabel: 'GST',
      taxIdLabel: 'ABN (Australian Business No.)',
      secondaryRegLabel: 'Food Business ID',
      components: [{ id: 'gst', name: 'GST', sharePercent: 100 }],
      rates: [
        { rate: 0, label: '0% GST-Free' },
        { rate: 10, label: '10% Australia GST', isDefault: true },
      ],
      defaultRate: 10,
      serviceChargeEnabled: false,
      serviceChargeRate: 0,
      serviceChargeLabel: 'Weekend / Surcharge',
      taxOnServiceCharge: true,
      roundingMode: 'HALF_UP',
    },
  },
  DE: {
    countryCode: 'DE',
    countryName: 'Germany',
    dialCode: '+49',
    currencyCode: 'EUR',
    locale: 'de-DE',
    timezone: 'Europe/Berlin',
    postalLabel: 'PLZ',
    taxConfig: {
      enabled: true,
      mode: 'VAT',
      pricingMode: 'INCLUSIVE',
      taxLabel: 'MwSt',
      taxIdLabel: 'USt-IdNr.',
      components: [{ id: 'mwst', name: 'MwSt', sharePercent: 100 }],
      rates: [
        { rate: 0, label: '0% Exempt' },
        { rate: 7, label: '7% Takeaway Food' },
        { rate: 19, label: '19% Standard Dine-In', isDefault: true },
      ],
      defaultRate: 19,
      serviceChargeEnabled: false,
      serviceChargeRate: 0,
      serviceChargeLabel: 'Service',
      taxOnServiceCharge: false,
      roundingMode: 'HALF_UP',
    },
  },
  FR: {
    countryCode: 'FR',
    countryName: 'France',
    dialCode: '+33',
    currencyCode: 'EUR',
    locale: 'fr-FR',
    timezone: 'Europe/Paris',
    postalLabel: 'Code Postal',
    taxConfig: {
      enabled: true,
      mode: 'VAT',
      pricingMode: 'INCLUSIVE',
      taxLabel: 'TVA',
      taxIdLabel: 'Numéro TVA / SIRET',
      components: [{ id: 'tva', name: 'TVA', sharePercent: 100 }],
      rates: [
        { rate: 5.5, label: '5.5% Packaged Food' },
        { rate: 10, label: '10% Restaurant Food', isDefault: true },
        { rate: 20, label: '20% Alcohol / Standard' },
      ],
      defaultRate: 10,
      serviceChargeEnabled: false,
      serviceChargeRate: 0,
      serviceChargeLabel: 'Service',
      taxOnServiceCharge: false,
      roundingMode: 'HALF_UP',
    },
  },
  IT: {
    countryCode: 'IT',
    countryName: 'Italy',
    dialCode: '+39',
    currencyCode: 'EUR',
    locale: 'it-IT',
    timezone: 'Europe/Rome',
    postalLabel: 'CAP',
    taxConfig: {
      enabled: true,
      mode: 'VAT',
      pricingMode: 'INCLUSIVE',
      taxLabel: 'IVA',
      taxIdLabel: 'Partita IVA',
      components: [{ id: 'iva', name: 'IVA', sharePercent: 100 }],
      rates: [
        { rate: 4, label: '4% Essential Food' },
        { rate: 10, label: '10% Restaurant VAT', isDefault: true },
        { rate: 22, label: '22% Standard VAT' },
      ],
      defaultRate: 10,
      serviceChargeEnabled: false,
      serviceChargeRate: 0,
      serviceChargeLabel: 'Coperto',
      taxOnServiceCharge: false,
      roundingMode: 'HALF_UP',
    },
  },
  ES: {
    countryCode: 'ES',
    countryName: 'Spain',
    dialCode: '+34',
    currencyCode: 'EUR',
    locale: 'es-ES',
    timezone: 'Europe/Madrid',
    postalLabel: 'Código Postal',
    taxConfig: {
      enabled: true,
      mode: 'VAT',
      pricingMode: 'INCLUSIVE',
      taxLabel: 'IVA',
      taxIdLabel: 'NIF / CIF',
      components: [{ id: 'iva', name: 'IVA', sharePercent: 100 }],
      rates: [
        { rate: 4, label: '4% Super-reduced' },
        { rate: 10, label: '10% Hospitality VAT', isDefault: true },
        { rate: 21, label: '21% Standard VAT' },
      ],
      defaultRate: 10,
      serviceChargeEnabled: false,
      serviceChargeRate: 0,
      serviceChargeLabel: 'Service',
      taxOnServiceCharge: false,
      roundingMode: 'HALF_UP',
    },
  },
  NL: {
    countryCode: 'NL',
    countryName: 'Netherlands',
    dialCode: '+31',
    currencyCode: 'EUR',
    locale: 'nl-NL',
    timezone: 'Europe/Amsterdam',
    postalLabel: 'Postcode',
    taxConfig: {
      enabled: true,
      mode: 'VAT',
      pricingMode: 'INCLUSIVE',
      taxLabel: 'BTW',
      taxIdLabel: 'BTW-identificatienummer',
      components: [{ id: 'btw', name: 'BTW', sharePercent: 100 }],
      rates: [
        { rate: 0, label: '0% Exempt' },
        { rate: 9, label: '9% Food & Non-Alc', isDefault: true },
        { rate: 21, label: '21% Alcohol / Standard' },
      ],
      defaultRate: 9,
      serviceChargeEnabled: false,
      serviceChargeRate: 0,
      serviceChargeLabel: 'Service',
      taxOnServiceCharge: false,
      roundingMode: 'HALF_UP',
    },
  },
  IE: {
    countryCode: 'IE',
    countryName: 'Ireland',
    dialCode: '+353',
    currencyCode: 'EUR',
    locale: 'en-IE',
    timezone: 'Europe/Dublin',
    postalLabel: 'Eircode',
    taxConfig: {
      enabled: true,
      mode: 'VAT',
      pricingMode: 'INCLUSIVE',
      taxLabel: 'VAT',
      taxIdLabel: 'VAT Number',
      components: [{ id: 'vat', name: 'VAT', sharePercent: 100 }],
      rates: [
        { rate: 0, label: '0% Zero-Rated' },
        { rate: 9, label: '9% Reduced Hospitality' },
        { rate: 13.5, label: '13.5% Food / Catering', isDefault: true },
        { rate: 23, label: '23% Standard' },
      ],
      defaultRate: 13.5,
      serviceChargeEnabled: false,
      serviceChargeRate: 0,
      serviceChargeLabel: 'Service Charge',
      taxOnServiceCharge: false,
      roundingMode: 'HALF_UP',
    },
  },
  CH: {
    countryCode: 'CH',
    countryName: 'Switzerland',
    dialCode: '+41',
    currencyCode: 'CHF',
    locale: 'de-CH',
    timezone: 'Europe/Zurich',
    postalLabel: 'PLZ',
    taxConfig: {
      enabled: true,
      mode: 'VAT',
      pricingMode: 'INCLUSIVE',
      taxLabel: 'MWST',
      taxIdLabel: 'UID / MWST-Nr.',
      components: [{ id: 'mwst', name: 'MWST', sharePercent: 100 }],
      rates: [
        { rate: 2.6, label: '2.6% Takeaway Food' },
        { rate: 8.1, label: '8.1% Standard Dining', isDefault: true },
      ],
      defaultRate: 8.1,
      serviceChargeEnabled: false,
      serviceChargeRate: 0,
      serviceChargeLabel: 'Service',
      taxOnServiceCharge: false,
      roundingMode: 'SWISS_0_05',
    },
  },
  JP: {
    countryCode: 'JP',
    countryName: 'Japan',
    dialCode: '+81',
    currencyCode: 'JPY',
    locale: 'ja-JP',
    timezone: 'Asia/Tokyo',
    postalLabel: 'Postal Code',
    taxConfig: {
      enabled: true,
      mode: 'CONSUMPTION_TAX',
      pricingMode: 'INCLUSIVE',
      taxLabel: 'Consumption Tax',
      taxIdLabel: 'Invoice Reg. No. (T-No.)',
      components: [{ id: 'ct', name: 'Consumption Tax', sharePercent: 100 }],
      rates: [
        { rate: 8, label: '8% Takeaway Food' },
        { rate: 10, label: '10% Dine-In Standard', isDefault: true },
      ],
      defaultRate: 10,
      serviceChargeEnabled: false,
      serviceChargeRate: 0,
      serviceChargeLabel: 'Table Charge',
      taxOnServiceCharge: true,
      roundingMode: 'NEAREST_INTEGER',
    },
  },
  KR: {
    countryCode: 'KR',
    countryName: 'South Korea',
    dialCode: '+82',
    currencyCode: 'KRW',
    locale: 'ko-KR',
    timezone: 'Asia/Seoul',
    postalLabel: 'Postal Code',
    taxConfig: {
      enabled: true,
      mode: 'VAT',
      pricingMode: 'INCLUSIVE',
      taxLabel: 'VAT',
      taxIdLabel: 'Business Reg. No.',
      components: [{ id: 'vat', name: 'VAT', sharePercent: 100 }],
      rates: [
        { rate: 0, label: '0% Exempt' },
        { rate: 10, label: '10% Korea VAT', isDefault: true },
      ],
      defaultRate: 10,
      serviceChargeEnabled: false,
      serviceChargeRate: 0,
      serviceChargeLabel: 'Service Charge',
      taxOnServiceCharge: false,
      roundingMode: 'NEAREST_INTEGER',
    },
  },
  MY: {
    countryCode: 'MY',
    countryName: 'Malaysia',
    dialCode: '+60',
    currencyCode: 'MYR',
    locale: 'en-MY',
    timezone: 'Asia/Kuala_Lumpur',
    postalLabel: 'Postcode',
    taxConfig: {
      enabled: true,
      mode: 'VAT',
      pricingMode: 'EXCLUSIVE',
      taxLabel: 'SST',
      taxIdLabel: 'SST Registration No.',
      components: [{ id: 'sst', name: 'Service Tax (SST)', sharePercent: 100 }],
      rates: [
        { rate: 0, label: '0% Exempt' },
        { rate: 6, label: '6% F&B SST', isDefault: true },
        { rate: 8, label: '8% Service SST' },
      ],
      defaultRate: 6,
      serviceChargeEnabled: true,
      serviceChargeRate: 10,
      serviceChargeLabel: 'Service Charge',
      taxOnServiceCharge: false,
      roundingMode: 'SWISS_0_05',
    },
  },
  TH: {
    countryCode: 'TH',
    countryName: 'Thailand',
    dialCode: '+66',
    currencyCode: 'THB',
    locale: 'th-TH',
    timezone: 'Asia/Bangkok',
    postalLabel: 'Postal Code',
    taxConfig: {
      enabled: true,
      mode: 'VAT',
      pricingMode: 'INCLUSIVE',
      taxLabel: 'VAT',
      taxIdLabel: 'Tax ID',
      components: [{ id: 'vat', name: 'VAT', sharePercent: 100 }],
      rates: [
        { rate: 0, label: '0% Exempt' },
        { rate: 7, label: '7% Thailand VAT', isDefault: true },
      ],
      defaultRate: 7,
      serviceChargeEnabled: false,
      serviceChargeRate: 10,
      serviceChargeLabel: 'Service Charge',
      taxOnServiceCharge: true,
      roundingMode: 'HALF_UP',
    },
  },
  ID: {
    countryCode: 'ID',
    countryName: 'Indonesia',
    dialCode: '+62',
    currencyCode: 'IDR',
    locale: 'id-ID',
    timezone: 'Asia/Jakarta',
    postalLabel: 'Kode Pos',
    taxConfig: {
      enabled: true,
      mode: 'VAT',
      pricingMode: 'EXCLUSIVE',
      taxLabel: 'PB1 / Tax',
      taxIdLabel: 'NPWP',
      components: [{ id: 'pb1', name: 'PB1 Restaurant Tax', sharePercent: 100 }],
      rates: [
        { rate: 0, label: '0% Exempt' },
        { rate: 10, label: '10% Restaurant Tax (PB1)', isDefault: true },
        { rate: 11, label: '11% PPN' },
      ],
      defaultRate: 10,
      serviceChargeEnabled: false,
      serviceChargeRate: 5,
      serviceChargeLabel: 'Service Charge',
      taxOnServiceCharge: true,
      roundingMode: 'NEAREST_INTEGER',
    },
  },
  PH: {
    countryCode: 'PH',
    countryName: 'Philippines',
    dialCode: '+63',
    currencyCode: 'PHP',
    locale: 'en-PH',
    timezone: 'Asia/Manila',
    postalLabel: 'ZIP Code',
    taxConfig: {
      enabled: true,
      mode: 'VAT',
      pricingMode: 'INCLUSIVE',
      taxLabel: 'VAT',
      taxIdLabel: 'TIN',
      components: [{ id: 'vat', name: 'VAT', sharePercent: 100 }],
      rates: [
        { rate: 0, label: '0% Exempt' },
        { rate: 12, label: '12% Philippines VAT', isDefault: true },
      ],
      defaultRate: 12,
      serviceChargeEnabled: false,
      serviceChargeRate: 10,
      serviceChargeLabel: 'Service Charge',
      taxOnServiceCharge: false,
      roundingMode: 'HALF_UP',
    },
  },
  NZ: {
    countryCode: 'NZ',
    countryName: 'New Zealand',
    dialCode: '+64',
    currencyCode: 'NZD',
    locale: 'en-NZ',
    timezone: 'Pacific/Auckland',
    postalLabel: 'Postcode',
    taxConfig: {
      enabled: true,
      mode: 'VAT',
      pricingMode: 'INCLUSIVE',
      taxLabel: 'GST',
      taxIdLabel: 'GST / IRD Number',
      components: [{ id: 'gst', name: 'GST', sharePercent: 100 }],
      rates: [
        { rate: 0, label: '0% Zero-Rated' },
        { rate: 15, label: '15% NZ GST', isDefault: true },
      ],
      defaultRate: 15,
      serviceChargeEnabled: false,
      serviceChargeRate: 0,
      serviceChargeLabel: 'Surcharge',
      taxOnServiceCharge: true,
      roundingMode: 'HALF_UP',
    },
  },
  QA: {
    countryCode: 'QA',
    countryName: 'Qatar',
    dialCode: '+974',
    currencyCode: 'QAR',
    locale: 'en-QA',
    timezone: 'Asia/Qatar',
    postalLabel: 'Zone',
    taxConfig: {
      enabled: false,
      mode: 'NONE',
      pricingMode: 'INCLUSIVE',
      taxLabel: 'Tax',
      taxIdLabel: 'Tax Card No.',
      components: [{ id: 'tax', name: 'Tax', sharePercent: 100 }],
      rates: [{ rate: 0, label: '0% No VAT', isDefault: true }],
      defaultRate: 0,
      serviceChargeEnabled: false,
      serviceChargeRate: 0,
      serviceChargeLabel: 'Service Charge',
      taxOnServiceCharge: false,
      roundingMode: 'HALF_UP',
    },
  },
  KW: {
    countryCode: 'KW',
    countryName: 'Kuwait',
    dialCode: '+965',
    currencyCode: 'KWD',
    locale: 'en-KW',
    timezone: 'Asia/Kuwait',
    postalLabel: 'Postal Code',
    taxConfig: {
      enabled: false,
      mode: 'NONE',
      pricingMode: 'INCLUSIVE',
      taxLabel: 'Tax',
      taxIdLabel: 'Commercial License No.',
      components: [{ id: 'tax', name: 'Tax', sharePercent: 100 }],
      rates: [{ rate: 0, label: '0% No VAT', isDefault: true }],
      defaultRate: 0,
      serviceChargeEnabled: false,
      serviceChargeRate: 0,
      serviceChargeLabel: 'Service Charge',
      taxOnServiceCharge: false,
      roundingMode: 'HALF_UP',
    },
  },
  BH: {
    countryCode: 'BH',
    countryName: 'Bahrain',
    dialCode: '+973',
    currencyCode: 'BHD',
    locale: 'en-BH',
    timezone: 'Asia/Bahrain',
    postalLabel: 'Block',
    taxConfig: {
      enabled: true,
      mode: 'VAT',
      pricingMode: 'INCLUSIVE',
      taxLabel: 'VAT',
      taxIdLabel: 'TRN (VAT Account No.)',
      components: [{ id: 'vat', name: 'VAT', sharePercent: 100 }],
      rates: [
        { rate: 0, label: '0% Zero-Rated' },
        { rate: 10, label: '10% Bahrain VAT', isDefault: true },
      ],
      defaultRate: 10,
      serviceChargeEnabled: false,
      serviceChargeRate: 0,
      serviceChargeLabel: 'Service Charge',
      taxOnServiceCharge: true,
      roundingMode: 'HALF_UP',
    },
  },
  OM: {
    countryCode: 'OM',
    countryName: 'Oman',
    dialCode: '+968',
    currencyCode: 'OMR',
    locale: 'en-OM',
    timezone: 'Asia/Muscat',
    postalLabel: 'Postal Code',
    taxConfig: {
      enabled: true,
      mode: 'VAT',
      pricingMode: 'INCLUSIVE',
      taxLabel: 'VAT',
      taxIdLabel: 'VATIN',
      components: [{ id: 'vat', name: 'VAT', sharePercent: 100 }],
      rates: [
        { rate: 0, label: '0% Zero-Rated' },
        { rate: 5, label: '5% Oman VAT', isDefault: true },
      ],
      defaultRate: 5,
      serviceChargeEnabled: false,
      serviceChargeRate: 0,
      serviceChargeLabel: 'Service Charge',
      taxOnServiceCharge: true,
      roundingMode: 'HALF_UP',
    },
  },
  ZA: {
    countryCode: 'ZA',
    countryName: 'South Africa',
    dialCode: '+27',
    currencyCode: 'ZAR',
    locale: 'en-ZA',
    timezone: 'Africa/Johannesburg',
    postalLabel: 'Postal Code',
    taxConfig: {
      enabled: true,
      mode: 'VAT',
      pricingMode: 'INCLUSIVE',
      taxLabel: 'VAT',
      taxIdLabel: 'VAT Reg. Number',
      components: [{ id: 'vat', name: 'VAT', sharePercent: 100 }],
      rates: [
        { rate: 0, label: '0% Zero-Rated' },
        { rate: 15, label: '15% South Africa VAT', isDefault: true },
      ],
      defaultRate: 15,
      serviceChargeEnabled: false,
      serviceChargeRate: 10,
      serviceChargeLabel: 'Service Charge',
      taxOnServiceCharge: false,
      roundingMode: 'HALF_UP',
    },
  },
  NG: {
    countryCode: 'NG',
    countryName: 'Nigeria',
    dialCode: '+234',
    currencyCode: 'NGN',
    locale: 'en-NG',
    timezone: 'Africa/Lagos',
    postalLabel: 'Postal Code',
    taxConfig: {
      enabled: true,
      mode: 'VAT',
      pricingMode: 'EXCLUSIVE',
      taxLabel: 'VAT',
      taxIdLabel: 'FIRS TIN',
      components: [{ id: 'vat', name: 'VAT', sharePercent: 100 }],
      rates: [
        { rate: 0, label: '0% Exempt' },
        { rate: 7.5, label: '7.5% Nigeria VAT', isDefault: true },
      ],
      defaultRate: 7.5,
      serviceChargeEnabled: false,
      serviceChargeRate: 5,
      serviceChargeLabel: 'Consumption / Service',
      taxOnServiceCharge: false,
      roundingMode: 'HALF_UP',
    },
  },
  KE: {
    countryCode: 'KE',
    countryName: 'Kenya',
    dialCode: '+254',
    currencyCode: 'KES',
    locale: 'en-KE',
    timezone: 'Africa/Nairobi',
    postalLabel: 'Postal Code',
    taxConfig: {
      enabled: true,
      mode: 'VAT',
      pricingMode: 'INCLUSIVE',
      taxLabel: 'VAT',
      taxIdLabel: 'KRA PIN',
      components: [{ id: 'vat', name: 'VAT', sharePercent: 100 }],
      rates: [
        { rate: 0, label: '0% Exempt' },
        { rate: 16, label: '16% Kenya VAT', isDefault: true },
      ],
      defaultRate: 16,
      serviceChargeEnabled: false,
      serviceChargeRate: 2,
      serviceChargeLabel: 'Catering Levy',
      taxOnServiceCharge: false,
      roundingMode: 'HALF_UP',
    },
  },
  BR: {
    countryCode: 'BR',
    countryName: 'Brazil',
    dialCode: '+55',
    currencyCode: 'BRL',
    locale: 'pt-BR',
    timezone: 'America/Sao_Paulo',
    postalLabel: 'CEP',
    taxConfig: {
      enabled: true,
      mode: 'CUSTOM',
      pricingMode: 'INCLUSIVE',
      taxLabel: 'ICMS / ISS',
      taxIdLabel: 'CNPJ',
      components: [{ id: 'icms', name: 'Tax', sharePercent: 100 }],
      rates: [
        { rate: 0, label: '0% Exempt' },
        { rate: 12, label: '12% Food Service', isDefault: true },
        { rate: 18, label: '18% Standard' },
      ],
      defaultRate: 12,
      serviceChargeEnabled: false,
      serviceChargeRate: 10,
      serviceChargeLabel: 'Taxa de Serviço',
      taxOnServiceCharge: false,
      roundingMode: 'HALF_UP',
    },
  },
  MX: {
    countryCode: 'MX',
    countryName: 'Mexico',
    dialCode: '+52',
    currencyCode: 'MXN',
    locale: 'es-MX',
    timezone: 'America/Mexico_City',
    postalLabel: 'Código Postal',
    taxConfig: {
      enabled: true,
      mode: 'VAT',
      pricingMode: 'INCLUSIVE',
      taxLabel: 'IVA',
      taxIdLabel: 'RFC',
      components: [{ id: 'iva', name: 'IVA', sharePercent: 100 }],
      rates: [
        { rate: 0, label: '0% Exempt' },
        { rate: 16, label: '16% Mexico IVA', isDefault: true },
      ],
      defaultRate: 16,
      serviceChargeEnabled: false,
      serviceChargeRate: 0,
      serviceChargeLabel: 'Service',
      taxOnServiceCharge: false,
      roundingMode: 'HALF_UP',
    },
  },
  BD: {
    countryCode: 'BD',
    countryName: 'Bangladesh',
    dialCode: '+880',
    currencyCode: 'BDT',
    locale: 'en-BD',
    timezone: 'Asia/Dhaka',
    postalLabel: 'Post Code',
    taxConfig: {
      enabled: true,
      mode: 'VAT',
      pricingMode: 'EXCLUSIVE',
      taxLabel: 'VAT',
      taxIdLabel: 'BIN (VAT Registration)',
      components: [{ id: 'vat', name: 'VAT', sharePercent: 100 }],
      rates: [
        { rate: 0, label: '0% Exempt' },
        { rate: 5, label: '5% Restaurant VAT', isDefault: true },
        { rate: 15, label: '15% Standard VAT' },
      ],
      defaultRate: 5,
      serviceChargeEnabled: false,
      serviceChargeRate: 0,
      serviceChargeLabel: 'Service Charge',
      taxOnServiceCharge: false,
      roundingMode: 'NEAREST_INTEGER',
    },
  },
  PK: {
    countryCode: 'PK',
    countryName: 'Pakistan',
    dialCode: '+92',
    currencyCode: 'PKR',
    locale: 'en-PK',
    timezone: 'Asia/Karachi',
    postalLabel: 'Postal Code',
    taxConfig: {
      enabled: true,
      mode: 'SALES_TAX',
      pricingMode: 'EXCLUSIVE',
      taxLabel: 'GST',
      taxIdLabel: 'NTN / STRN',
      components: [{ id: 'gst', name: 'GST', sharePercent: 100 }],
      rates: [
        { rate: 0, label: '0% Exempt' },
        { rate: 5, label: '5% Digital Payment GST' },
        { rate: 16, label: '16% Restaurant Sales Tax', isDefault: true },
      ],
      defaultRate: 16,
      serviceChargeEnabled: false,
      serviceChargeRate: 0,
      serviceChargeLabel: 'Service Charge',
      taxOnServiceCharge: false,
      roundingMode: 'NEAREST_INTEGER',
    },
  },
  LK: {
    countryCode: 'LK',
    countryName: 'Sri Lanka',
    dialCode: '+94',
    currencyCode: 'LKR',
    locale: 'en-LK',
    timezone: 'Asia/Colombo',
    postalLabel: 'Postal Code',
    taxConfig: {
      enabled: true,
      mode: 'VAT',
      pricingMode: 'INCLUSIVE',
      taxLabel: 'VAT',
      taxIdLabel: 'TIN / VAT No.',
      components: [{ id: 'vat', name: 'VAT', sharePercent: 100 }],
      rates: [
        { rate: 0, label: '0% Exempt' },
        { rate: 18, label: '18% Sri Lanka VAT', isDefault: true },
      ],
      defaultRate: 18,
      serviceChargeEnabled: false,
      serviceChargeRate: 10,
      serviceChargeLabel: 'Service Charge',
      taxOnServiceCharge: false,
      roundingMode: 'HALF_UP',
    },
  },
  NP: {
    countryCode: 'NP',
    countryName: 'Nepal',
    dialCode: '+977',
    currencyCode: 'NPR',
    locale: 'en-NP',
    timezone: 'Asia/Kathmandu',
    postalLabel: 'Postal Code',
    taxConfig: {
      enabled: true,
      mode: 'VAT',
      pricingMode: 'EXCLUSIVE',
      taxLabel: 'VAT',
      taxIdLabel: 'PAN / VAT No.',
      components: [{ id: 'vat', name: 'VAT', sharePercent: 100 }],
      rates: [
        { rate: 0, label: '0% Exempt' },
        { rate: 13, label: '13% Nepal VAT', isDefault: true },
      ],
      defaultRate: 13,
      serviceChargeEnabled: false,
      serviceChargeRate: 0,
      serviceChargeLabel: 'Service Charge',
      taxOnServiceCharge: false,
      roundingMode: 'HALF_UP',
    },
  },
  TR: {
    countryCode: 'TR',
    countryName: 'Turkey',
    dialCode: '+90',
    currencyCode: 'TRY',
    locale: 'tr-TR',
    timezone: 'Europe/Istanbul',
    postalLabel: 'Posta Kodu',
    taxConfig: {
      enabled: true,
      mode: 'VAT',
      pricingMode: 'INCLUSIVE',
      taxLabel: 'KDV',
      taxIdLabel: 'VKN (Tax ID)',
      components: [{ id: 'kdv', name: 'KDV', sharePercent: 100 }],
      rates: [
        { rate: 10, label: '10% Restaurant Food KDV', isDefault: true },
        { rate: 20, label: '20% Beverages / Standard' },
      ],
      defaultRate: 10,
      serviceChargeEnabled: false,
      serviceChargeRate: 0,
      serviceChargeLabel: 'Kuver / Service',
      taxOnServiceCharge: false,
      roundingMode: 'HALF_UP',
    },
  },
};

export const SUPPORTED_COUNTRIES: CountryPreset[] = Object.values(COUNTRY_PRESETS);

export function getCurrencyMeta(currencyCode?: string | null): CurrencyMeta {
  const code = (currencyCode || 'INR').trim().toUpperCase();
  if (CURRENCY_CATALOG[code]) return CURRENCY_CATALOG[code];
  return {
    code,
    symbol: `${code} `,
    name: code,
    locale: 'en-US',
    decimals: 2,
    wordSingular: code,
    wordPlural: code,
    minorWord: 'Cents',
    shortScale: 'WESTERN',
  };
}

export function getCountryPreset(countryCode?: string | null): CountryPreset {
  const code = (countryCode || 'IN').trim().toUpperCase();
  return COUNTRY_PRESETS[code] || COUNTRY_PRESETS.IN;
}

export function roundMoney(
  amount: number,
  currencyCode = 'INR',
  roundingMode: RoundingMode = 'HALF_UP'
): number {
  const safe = Number.isFinite(amount) ? amount : 0;
  const meta = getCurrencyMeta(currencyCode);
  if (roundingMode === 'NONE') {
    const factor = 10 ** meta.decimals;
    return Math.round((safe + Number.EPSILON) * factor) / factor;
  }
  if (roundingMode === 'NEAREST_INTEGER') {
    return Math.round(safe + (safe >= 0 ? Number.EPSILON : -Number.EPSILON));
  }
  if (roundingMode === 'SWISS_0_05') {
    return Math.round(safe * 20) / 20;
  }
  const factor = 10 ** meta.decimals;
  return Math.round((safe + (safe >= 0 ? Number.EPSILON : -Number.EPSILON)) * factor) / factor;
}

export function formatCurrencyAmount(
  amount: number,
  currencyCode = 'INR',
  opts?: { decimals?: number; locale?: string; showCode?: boolean }
): string {
  const meta = getCurrencyMeta(currencyCode);
  const value = Number.isFinite(amount) ? amount : 0;
  const dec = opts?.decimals ?? meta.decimals;
  const loc = opts?.locale || meta.locale;
  try {
    return new Intl.NumberFormat(loc, {
      style: 'currency',
      currency: meta.code,
      currencyDisplay: opts?.showCode ? 'code' : 'narrowSymbol',
      minimumFractionDigits: dec,
      maximumFractionDigits: dec,
    }).format(value);
  } catch {
    return `${meta.symbol}${value.toLocaleString('en-US', {
      minimumFractionDigits: dec,
      maximumFractionDigits: dec,
    })}`;
  }
}

export function formatShortCurrency(
  amount: number,
  currencyCode = 'INR',
  locale?: string
): string {
  const meta = getCurrencyMeta(currencyCode);
  const value = Number.isFinite(amount) ? amount : 0;
  const abs = Math.abs(value);
  const sign = value < 0 ? '-' : '';
  const sym = meta.symbol.trimEnd();
  const sep = meta.symbol.endsWith(' ') ? ' ' : '';

  if (meta.shortScale === 'INDIAN') {
    if (abs >= 1_00_00_000) return `${sign}${sym}${sep}${(abs / 1_00_00_000).toFixed(2)}Cr`;
    if (abs >= 1_00_000) return `${sign}${sym}${sep}${(abs / 1_00_000).toFixed(2)}L`;
    if (abs >= 1_000) return `${sign}${sym}${sep}${(abs / 1_000).toFixed(1)}K`;
    return formatCurrencyAmount(value, meta.code, { decimals: 0, locale });
  }

  if (abs >= 1_000_000_000) return `${sign}${sym}${sep}${(abs / 1_000_000_000).toFixed(2)}B`;
  if (abs >= 1_000_000) return `${sign}${sym}${sep}${(abs / 1_000_000).toFixed(2)}M`;
  if (abs >= 1_000) return `${sign}${sym}${sep}${(abs / 1_000).toFixed(1)}K`;
  return formatCurrencyAmount(value, meta.code, { decimals: 0, locale });
}

export function normalizeTaxConfig(
  raw?: Partial<TaxConfig> | null,
  fallbackCountryCode?: string | null
): TaxConfig {
  const base = getCountryPreset(fallbackCountryCode).taxConfig;
  if (!raw || typeof raw !== 'object') {
    return {
      ...base,
      components: base.components.map((c) => ({ ...c })),
      rates: base.rates.map((r) => ({ ...r })),
    };
  }

  const components =
    Array.isArray(raw.components) && raw.components.length > 0
      ? raw.components
          .filter((c) => c && typeof c.name === 'string' && c.name.trim())
          .map((c, idx) => ({
            id: String(c.id || `comp_${idx + 1}`),
            name: c.name.trim().slice(0, 40),
            sharePercent: Math.max(0, Math.min(100, Number(c.sharePercent ?? 100))),
          }))
      : base.components.map((c) => ({ ...c }));

  const rates =
    Array.isArray(raw.rates) && raw.rates.length > 0
      ? raw.rates
          .filter((r) => r && Number.isFinite(Number(r.rate)) && Number(r.rate) >= 0 && Number(r.rate) <= 100)
          .map((r) => ({
            rate: +Number(r.rate).toFixed(3),
            label: String(r.label || `${r.rate}%`).trim().slice(0, 60),
            isDefault: Boolean(r.isDefault),
          }))
      : base.rates.map((r) => ({ ...r }));

  const defaultRate =
    raw.defaultRate !== undefined && Number.isFinite(Number(raw.defaultRate))
      ? Math.max(0, Math.min(100, Number(raw.defaultRate)))
      : rates.find((r) => r.isDefault)?.rate ?? base.defaultRate;

  return {
    enabled: raw.enabled ?? base.enabled,
    mode: raw.mode ?? base.mode,
    pricingMode: raw.pricingMode ?? base.pricingMode,
    taxLabel: (raw.taxLabel || base.taxLabel).trim().slice(0, 32),
    taxIdLabel: (raw.taxIdLabel || base.taxIdLabel).trim().slice(0, 48),
    registrationNumber: raw.registrationNumber?.trim().slice(0, 64),
    secondaryRegLabel: raw.secondaryRegLabel?.trim().slice(0, 48) ?? base.secondaryRegLabel,
    secondaryRegNumber: raw.secondaryRegNumber?.trim().slice(0, 64),
    components: components.length > 0 ? components : [{ id: 'tax', name: 'Tax', sharePercent: 100 }],
    rates: rates.length > 0 ? rates : [{ rate: 0, label: '0% Exempt', isDefault: true }],
    defaultRate,
    serviceChargeEnabled: Boolean(raw.serviceChargeEnabled ?? base.serviceChargeEnabled),
    serviceChargeRate: Math.max(0, Math.min(50, Number(raw.serviceChargeRate ?? base.serviceChargeRate ?? 0))),
    serviceChargeLabel: (raw.serviceChargeLabel || base.serviceChargeLabel || 'Service Charge').trim().slice(0, 40),
    taxOnServiceCharge: Boolean(raw.taxOnServiceCharge ?? base.taxOnServiceCharge),
    roundingMode: raw.roundingMode ?? base.roundingMode,
    lineLevelDiscountAllocation: Boolean(
      raw.lineLevelDiscountAllocation ?? base.lineLevelDiscountAllocation
    ),
  };
}

export type PaymentGatewayProvider = 'AUTO' | 'RAZORPAY' | 'STRIPE';

export function minorScaleForDecimals(decimals: 0 | 2 | 3 = 2): 1 | 100 | 1000 {
  if (decimals === 0) return 1;
  if (decimals === 3) return 1000;
  return 100;
}

export function minorScaleForCurrency(currencyCode?: string | null): 1 | 100 | 1000 {
  return minorScaleForDecimals(getCurrencyMeta(currencyCode).decimals);
}

export function toCurrencyMinorUnits(amount: number, decimals: 0 | 2 | 3 = 2): number {
  if (!Number.isFinite(amount)) {
    throw new Error('Amount must be a finite number');
  }
  const scale = minorScaleForDecimals(decimals);
  return Math.round(amount * scale);
}

export function fromCurrencyMinorUnits(units: number, decimals: 0 | 2 | 3 = 2): number {
  if (!Number.isFinite(units)) return 0;
  const scale = minorScaleForDecimals(decimals);
  return +(Math.round(units) / scale).toFixed(decimals);
}
