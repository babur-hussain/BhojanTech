import mongoose, { Schema, Document } from 'mongoose';

export interface IAutoCloseSettings {
  autoCloseEnabled: boolean;
  /** Time of day (HH:mm in IST, 24h) when store closes / first sweep runs. Default '00:00' (12:00 AM). */
  storeCloseTime: string;
  /** Only open orders older than this many hours close during the first sweep. Default 2 hours. */
  firstSweepMinAgeHours: number;
  /** Late-night final sweep time (HH:mm in IST, 24h) when ALL remaining open orders close. Default '03:00' (3:00 AM). */
  finalSweepTime: string;
}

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
  },
  { timestamps: true }
);

export const Restaurant = mongoose.model<IRestaurant>('Restaurant', RestaurantSchema);
