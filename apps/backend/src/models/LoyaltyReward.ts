import mongoose, { Document, Schema } from 'mongoose';
import type { CustomerTier } from './Customer';
import { buildRewardTemplateSchemaFields, IRewardTemplate } from './rewardTemplate';

export interface ILoyaltyReward extends Document {
  restaurantId: mongoose.Types.ObjectId;
  branchIds: mongoose.Types.ObjectId[];
  name: string;
  description?: string;
  imageUrl?: string;
  sortOrder: number;
  isActive: boolean;
  costPoints: number;
  minTier?: CustomerTier | null;
  validFrom?: Date | null;
  validTo?: Date | null;
  stockTotal?: number | null;
  stockRemaining?: number | null;
  perCustomerLimit?: number | null;
  perCustomerCooldownDays: number;
  voucherValidityDays: number;
  termsText?: string;
  template: IRewardTemplate;
  createdAt: Date;
  updatedAt: Date;
}

const LoyaltyRewardSchema: Schema = new Schema(
  {
    restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true, index: true },
    branchIds: [{ type: Schema.Types.ObjectId, ref: 'Branch' }],
    name: { type: String, required: true, trim: true },
    description: { type: String, trim: true },
    imageUrl: { type: String },
    sortOrder: { type: Number, default: 0 },
    isActive: { type: Boolean, default: true },
    costPoints: { type: Number, required: true, min: 1 },
    minTier: { type: String, enum: ['BRONZE', 'SILVER', 'GOLD', 'PLATINUM'], default: null },
    validFrom: { type: Date, default: null },
    validTo: { type: Date, default: null },
    stockTotal: { type: Number, default: null, min: 0 },
    stockRemaining: { type: Number, default: null, min: 0 },
    perCustomerLimit: { type: Number, default: null, min: 1 },
    perCustomerCooldownDays: { type: Number, default: 0, min: 0 },
    voucherValidityDays: { type: Number, default: 30, min: 1, max: 365 },
    termsText: { type: String },
    template: {
      type: buildRewardTemplateSchemaFields(false),
      required: true,
    },
  },
  { timestamps: true }
);

LoyaltyRewardSchema.index({ restaurantId: 1, isActive: 1, sortOrder: 1 });

export const LoyaltyReward = mongoose.model<ILoyaltyReward>('LoyaltyReward', LoyaltyRewardSchema);
