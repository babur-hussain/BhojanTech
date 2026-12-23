import mongoose, { Schema, Document } from 'mongoose';
import type { TaxConfig, PaymentGatewayProvider } from '@restaurant/types';

export interface IAutoCloseSettings {
  autoCloseEnabled: boolean;
  /** Time of day (HH:mm in outlet timezone, 24h) when store closes / first sweep runs. Default '00:00' (12:00 AM). */
  storeCloseTime: string;
  /** Only open orders older than this many hours close during the first sweep. Default 2 hours. */
  firstSweepMinAgeHours: number;
  /** Late-night final sweep time (HH:mm in outlet timezone, 24h) when ALL remaining open orders close. Default '03:00' (3:00 AM). */
  finalSweepTime: string;
}

export const TaxComponentSubSchema = new Schema(
  {
    id: { type: String, required: true },
    name: { type: String, required: true },
    sharePercent: { type: Number, required: true, min: 0, max: 100 },
  },
  { _id: false }
);

export const TaxRateSubSchema = new Schema(
  {
    rate: { type: Number, required: true, min: 0, max: 100 },
    label: { type: String, required: true },
    isDefault: { type: Boolean, default: false },
  },
  { _id: false }
);

export const TaxConfigSchemaDefinition = {
  enabled: { type: Boolean, default: true },
  mode: {
    type: String,
    enum: ['NONE', 'INDIA_GST', 'VAT', 'SALES_TAX', 'GST_PST', 'HST', 'CONSUMPTION_TAX', 'CUSTOM'],
    default: 'INDIA_GST',
  },
  pricingMode: { type: String, enum: ['INCLUSIVE', 'EXCLUSIVE'], default: 'INCLUSIVE' },
  taxLabel: { type: String, default: 'GST' },
  taxIdLabel: { type: String, default: 'GSTIN' },
  registrationNumber: { type: String },
  secondaryRegLabel: { type: String, default: 'FSSAI Number' },
  secondaryRegNumber: { type: String },
  components: { type: [TaxComponentSubSchema], default: undefined },
  rates: { type: [TaxRateSubSchema], default: undefined },
  defaultRate: { type: Number, default: 5, min: 0, max: 100 },
  serviceChargeEnabled: { type: Boolean, default: false },
  serviceChargeRate: { type: Number, default: 0, min: 0, max: 50 },
  serviceChargeLabel: { type: String, default: 'Service Charge' },
  taxOnServiceCharge: { type: Boolean, default: false },
  roundingMode: {
    type: String,
    enum: ['HALF_UP', 'NEAREST_INTEGER', 'SWISS_0_05', 'NONE'],
    default: 'NEAREST_INTEGER',
  },
  lineLevelDiscountAllocation: { type: Boolean, default: false },
};

export interface IRestaurant extends Document {
  ownerId: mongoose.Types.ObjectId;
  name: string;
  address?: string;
  contactNumber?: string;
  gstin?: string;
  fssaiNumber?: string;
  logoUrl?: string;
  upiId?: string;
  printerName?: string;
  businessType?: string;
  bookingCategories?: string[];
  defaultBookingCategory?: string;
  autoCloseSettings?: IAutoCloseSettings;
  gstLineLevelDiscountAllocation?: boolean;
  countryCode?: string;
  currencyCode?: string;
  locale?: string;
  timezone?: string;
  taxConfig?: TaxConfig;
  paymentGateway?: PaymentGatewayProvider;
}

const RestaurantSchema: Schema = new Schema(
  {
    ownerId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    name: { type: String, required: true },
    address: { type: String },
    contactNumber: { type: String },
    gstin: { type: String },
    fssaiNumber: { type: String },
    logoUrl: { type: String },
    upiId: { type: String },
    printerName: { type: String },
    businessType: { type: String, enum: ['Restaurant', 'Bakery', 'Sweets Shop', 'Cafe', 'Retail'], default: 'Restaurant' },
    bookingCategories: [{ type: String }],
    defaultBookingCategory: { type: String },
    autoCloseSettings: {
      autoCloseEnabled: { type: Boolean, default: true },
      storeCloseTime: { type: String, default: '00:00' },
      firstSweepMinAgeHours: { type: Number, default: 2, min: 0, max: 24 },
      finalSweepTime: { type: String, default: '03:00' },
    },
    gstLineLevelDiscountAllocation: { type: Boolean, default: false },
    countryCode: { type: String, uppercase: true, trim: true },
    currencyCode: { type: String, uppercase: true, trim: true },
    locale: { type: String, trim: true },
    timezone: { type: String, trim: true },
    taxConfig: { type: new Schema(TaxConfigSchemaDefinition, { _id: false }), default: undefined },
    paymentGateway: { type: String, enum: ['AUTO', 'RAZORPAY', 'STRIPE'], default: undefined },
  },
  { timestamps: true }
);

export const Restaurant = mongoose.model<IRestaurant>('Restaurant', RestaurantSchema);
