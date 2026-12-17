import mongoose, { Document, Schema } from 'mongoose';
import type { CustomerTier } from './Customer';
import { buildRewardTemplateSchemaFields, IRewardTemplate } from './rewardTemplate';

export type MilestoneTriggerType =
  | 'VISIT_COUNT'
  | 'LIFETIME_SPEND'
  | 'TIER_REACHED'
  | 'BIRTHDAY'
  | 'FIRST_ORDER';
export type MilestoneRepeat = 'ONCE' | 'EVERY_N' | 'YEARLY';
export type BirthdayWindow = 'DAY' | 'MONTH';

export interface ILoyaltyMilestone extends Document {
  restaurantId: mongoose.Types.ObjectId;
  branchIds: mongoose.Types.ObjectId[];
  name: string;
  isActive: boolean;
  trigger: {
    type: MilestoneTriggerType;
    threshold?: number | null;
    tier?: CustomerTier | null;
    repeat?: MilestoneRepeat;
    birthdayWindow?: BirthdayWindow;
  };
  grant: {
    type: 'BONUS_POINTS' | 'VOUCHER';
    points?: number;
    rewardTemplate?: (IRewardTemplate & { name: string; termsText?: string }) | null;
    voucherValidityDays?: number;
  };
  validFrom?: Date | null;
  validTo?: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

const LoyaltyMilestoneSchema: Schema = new Schema(
  {
    restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true, index: true },
    branchIds: [{ type: Schema.Types.ObjectId, ref: 'Branch' }],
    name: { type: String, required: true, trim: true },
    isActive: { type: Boolean, default: true },
    trigger: {
      type: {
        type: String,
        enum: ['VISIT_COUNT', 'LIFETIME_SPEND', 'TIER_REACHED', 'BIRTHDAY', 'FIRST_ORDER'],
        required: true,
      },
      threshold: { type: Number, default: null },
      tier: { type: String, enum: ['BRONZE', 'SILVER', 'GOLD', 'PLATINUM'], default: null },
      repeat: { type: String, enum: ['ONCE', 'EVERY_N', 'YEARLY'], default: 'ONCE' },
      birthdayWindow: { type: String, enum: ['DAY', 'MONTH'], default: 'DAY' },
    },
    grant: {
      type: {
        type: String,
        enum: ['BONUS_POINTS', 'VOUCHER'],
        required: true,
      },
      points: { type: Number, default: 0, min: 0 },
      rewardTemplate: {
        type: {
          ...buildRewardTemplateSchemaFields(true),
          termsText: { type: String },
        },
        default: null,
      },
      voucherValidityDays: { type: Number, default: 30, min: 1, max: 365 },
    },
    validFrom: { type: Date, default: null },
    validTo: { type: Date, default: null },
  },
  { timestamps: true }
);

LoyaltyMilestoneSchema.index({ restaurantId: 1, isActive: 1 });

export const LoyaltyMilestone = mongoose.model<ILoyaltyMilestone>(
  'LoyaltyMilestone',
  LoyaltyMilestoneSchema
);
