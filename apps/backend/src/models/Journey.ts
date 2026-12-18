import mongoose, { Schema, Document } from 'mongoose';
import type { TemplateCategory } from './MessageTemplate';

export type JourneyRewardAttachType = 'NONE' | 'COUPON_UNIQUE' | 'VOUCHER' | 'BONUS_POINTS' | 'BY_SEGMENT';

export interface IJourney extends Document {
  restaurantId: mongoose.Types.ObjectId;
  key: string;
  name: string;
  isEnabled: boolean;
  category: TemplateCategory;
  trigger: {
    kind: 'EVENT' | 'SCHEDULE';
    event?: string;
    lapsedDays?: number;
  };
  delayMinutes: number;
  sendWindowHours: number;
  conditions: {
    tiers: string[];
    segments: string[];
    minBillINR?: number;
    branchIds: mongoose.Types.ObjectId[];
  };
  templateKey: string;
  rewardAttach: {
    type: JourneyRewardAttachType;
    config?: Record<string, any>;
  };
  priority: number; // Higher wins priority arbitration
  holdoutPercent: number;
  attributionWindowDays: number;
  smsFallback: boolean;
  disabledReason?: string;
  updatedAt: Date;
}

const JourneySchema = new Schema<IJourney>(
  {
    restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true, index: true },
    key: { type: String, required: true },
    name: { type: String, required: true },
    isEnabled: { type: Boolean, default: false },
    category: { type: String, enum: ['UTILITY', 'MARKETING'], required: true },
    trigger: {
      kind: { type: String, enum: ['EVENT', 'SCHEDULE'], required: true },
      event: { type: String },
      lapsedDays: { type: Number },
    },
    delayMinutes: { type: Number, default: 0, min: 0 },
    sendWindowHours: { type: Number, default: 24, min: 1 },
    conditions: {
      tiers: { type: [String], default: [] },
      segments: { type: [String], default: [] },
      minBillINR: { type: Number },
      branchIds: { type: [Schema.Types.ObjectId], default: [] },
    },
    templateKey: { type: String, required: true },
    rewardAttach: {
      type: {
        type: String,
        enum: ['NONE', 'COUPON_UNIQUE', 'VOUCHER', 'BONUS_POINTS', 'BY_SEGMENT'],
        default: 'NONE',
      },
      config: { type: Schema.Types.Mixed, default: {} },
    },
    priority: { type: Number, default: 50 },
    holdoutPercent: { type: Number, default: 10, min: 0, max: 50 },
    attributionWindowDays: { type: Number, default: 7, min: 1, max: 90 },
    smsFallback: { type: Boolean, default: false },
    disabledReason: { type: String },
  },
  { timestamps: true }
);

JourneySchema.index({ restaurantId: 1, key: 1 }, { unique: true });
JourneySchema.index({ restaurantId: 1, isEnabled: 1 });

export const Journey = mongoose.model<IJourney>('Journey', JourneySchema);
