import mongoose, { Schema, Document } from 'mongoose';

export interface IWalletTopupPlan extends Document {
  restaurantId: mongoose.Types.ObjectId;
  name: string;
  amountPaise: number;
  bonusPaise?: number | null;
  bonusPercent?: number | null;
  bonusExpiryDays?: number | null; // null = use default from WalletSettings
  isActive: boolean;
  validFrom?: Date | null;
  validTo?: Date | null;
  minTier?: 'BRONZE' | 'SILVER' | 'GOLD' | 'PLATINUM' | null;
  perCustomerLimit?: number | null;
  sortOrder: number;
  badgeText?: string;
  createdAt: Date;
  updatedAt: Date;
}

const WalletTopupPlanSchema: Schema = new Schema(
  {
    restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true, index: true },
    name: { type: String, required: true, trim: true, maxlength: 120 },
    amountPaise: { type: Number, required: true, min: 100, validate: Number.isInteger },
    bonusPaise: { type: Number, default: null, min: 0 },
    bonusPercent: { type: Number, default: null, min: 0, max: 500 },
    bonusExpiryDays: { type: Number, default: null, min: 1, max: 3650 },
    isActive: { type: Boolean, default: true },
    validFrom: { type: Date, default: null },
    validTo: { type: Date, default: null },
    minTier: { type: String, enum: ['BRONZE', 'SILVER', 'GOLD', 'PLATINUM'], default: null },
    perCustomerLimit: { type: Number, default: null, min: 1 },
    sortOrder: { type: Number, default: 0 },
    badgeText: { type: String, trim: true, maxlength: 40 },
  },
  { timestamps: true }
);

WalletTopupPlanSchema.index({ restaurantId: 1, isActive: 1, sortOrder: 1 });

export const WalletTopupPlan = mongoose.model<IWalletTopupPlan>('WalletTopupPlan', WalletTopupPlanSchema);
