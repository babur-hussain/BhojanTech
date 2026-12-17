import mongoose, { Document, Schema } from 'mongoose';
import { buildRewardTemplateSchemaFields, IRewardTemplate } from './rewardTemplate';

export type StampEarnMode = 'PER_VISIT' | 'PER_ITEM' | 'MIN_BILL';
export type StampExpiryBasis = 'FIRST_STAMP' | 'LAST_STAMP';

export interface IStampProgram extends Document {
  restaurantId: mongoose.Types.ObjectId;
  branchIds: mongoose.Types.ObjectId[];
  name: string;
  isActive: boolean;
  validFrom?: Date | null;
  validTo?: Date | null;
  stampsRequired: number;
  earnMode: StampEarnMode;
  qualifying: {
    categoryIds: mongoose.Types.ObjectId[];
    menuItemIds: mongoose.Types.ObjectId[];
  };
  minBillINR?: number | null;
  orderTypes: Array<'DINE_IN' | 'TAKEAWAY' | 'DELIVERY'>;
  channels: Array<'POS' | 'ONLINE' | 'QR'>;
  maxStampsPerOrder: number;
  maxStampsPerDay?: number | null;
  rewardTemplate: IRewardTemplate & { name: string; termsText?: string };
  voucherValidityDays: number;
  cardExpiryDays?: number | null;
  expiryBasis: StampExpiryBasis;
  carryOverExtraStamps: boolean;
  artwork: {
    emoji?: string;
    imageUrl?: string;
  };
  createdAt: Date;
  updatedAt: Date;
}

const StampProgramSchema: Schema = new Schema(
  {
    restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true, index: true },
    branchIds: [{ type: Schema.Types.ObjectId, ref: 'Branch' }],
    name: { type: String, required: true, trim: true },
    isActive: { type: Boolean, default: true },
    validFrom: { type: Date, default: null },
    validTo: { type: Date, default: null },
    stampsRequired: { type: Number, required: true, min: 2, max: 50 },
    earnMode: { type: String, enum: ['PER_VISIT', 'PER_ITEM', 'MIN_BILL'], required: true },
    qualifying: {
      categoryIds: [{ type: Schema.Types.ObjectId, ref: 'MenuCategory' }],
      menuItemIds: [{ type: Schema.Types.ObjectId, ref: 'MenuItem' }],
    },
    minBillINR: { type: Number, default: null, min: 0 },
    orderTypes: [{ type: String, enum: ['DINE_IN', 'TAKEAWAY', 'DELIVERY'] }],
    channels: [{ type: String, enum: ['POS', 'ONLINE', 'QR'] }],
    maxStampsPerOrder: { type: Number, default: 1, min: 1 },
    maxStampsPerDay: { type: Number, default: null, min: 1 },
    rewardTemplate: {
      type: {
        ...buildRewardTemplateSchemaFields(true),
        name: { type: String, required: true },
        termsText: { type: String },
      },
      required: true,
    },
    voucherValidityDays: { type: Number, default: 30, min: 1, max: 365 },
    cardExpiryDays: { type: Number, default: null, min: 1 },
    expiryBasis: { type: String, enum: ['FIRST_STAMP', 'LAST_STAMP'], default: 'LAST_STAMP' },
    carryOverExtraStamps: { type: Boolean, default: true },
    artwork: {
      emoji: { type: String, default: '☕' },
      imageUrl: { type: String },
    },
  },
  { timestamps: true }
);

StampProgramSchema.index({ restaurantId: 1, isActive: 1 });

export const StampProgram = mongoose.model<IStampProgram>('StampProgram', StampProgramSchema);
