import mongoose, { Document, Schema } from 'mongoose';
import { buildRewardTemplateSchemaFields, IRewardTemplate } from './rewardTemplate';

export type VoucherSource = 'POINTS' | 'STAMP_CARD' | 'MILESTONE' | 'MANUAL' | 'JOURNEY';
export type VoucherStatus = 'ISSUED' | 'RESERVED' | 'USED' | 'EXPIRED' | 'VOID';

export interface IRewardVoucher extends Document {
  restaurantId: mongoose.Types.ObjectId;
  customerId: mongoose.Types.ObjectId;
  rewardId?: mongoose.Types.ObjectId | null;
  source: VoucherSource;
  code: string;
  status: VoucherStatus;
  templateSnapshot: IRewardTemplate & { name: string; termsText?: string };
  costPoints: number;
  issuedAt: Date;
  expiresAt: Date;
  reservedOrderId?: mongoose.Types.ObjectId | null;
  reservedUntil?: Date | null;
  reservedDiscountINR?: number | null;
  usedOrderId?: mongoose.Types.ObjectId | null;
  usedAt?: Date | null;
  claimTxId?: mongoose.Types.ObjectId | null;
  issuedBy?: mongoose.Types.ObjectId | null;
  idempotencyKey?: string;
  voidedReason?: string;
  expiringNotifiedAt?: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

const RewardVoucherSchema: Schema = new Schema(
  {
    restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true },
    customerId: { type: Schema.Types.ObjectId, ref: 'Customer', required: true },
    rewardId: { type: Schema.Types.ObjectId, ref: 'LoyaltyReward', default: null },
    source: { type: String, enum: ['POINTS', 'STAMP_CARD', 'MILESTONE', 'MANUAL', 'JOURNEY'], required: true },
    code: { type: String, required: true, uppercase: true, trim: true },
    status: {
      type: String,
      enum: ['ISSUED', 'RESERVED', 'USED', 'EXPIRED', 'VOID'],
      default: 'ISSUED',
    },
    templateSnapshot: {
      type: {
        ...buildRewardTemplateSchemaFields(true),
        name: { type: String, required: true },
        termsText: { type: String },
      },
      required: true,
    },
    costPoints: { type: Number, default: 0, min: 0 },
    issuedAt: { type: Date, required: true, default: Date.now },
    expiresAt: { type: Date, required: true },
    reservedOrderId: { type: Schema.Types.ObjectId, ref: 'Order', default: null },
    reservedUntil: { type: Date, default: null },
    reservedDiscountINR: { type: Number, default: null },
    usedOrderId: { type: Schema.Types.ObjectId, ref: 'Order', default: null },
    usedAt: { type: Date, default: null },
    claimTxId: { type: Schema.Types.ObjectId, ref: 'LoyaltyTransaction', default: null },
    issuedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    idempotencyKey: { type: String },
    voidedReason: { type: String },
    expiringNotifiedAt: { type: Date, default: null },
  },
  { timestamps: true }
);

RewardVoucherSchema.index({ restaurantId: 1, code: 1 }, { unique: true });
RewardVoucherSchema.index({ restaurantId: 1, customerId: 1, status: 1, expiresAt: 1 });
RewardVoucherSchema.index({ status: 1, expiresAt: 1 });
RewardVoucherSchema.index({ status: 1, reservedUntil: 1 });
RewardVoucherSchema.index({ idempotencyKey: 1 }, { unique: true, sparse: true });
RewardVoucherSchema.index({ restaurantId: 1, issuedBy: 1, issuedAt: -1 });
RewardVoucherSchema.index({ restaurantId: 1, status: 1, usedAt: -1 });
RewardVoucherSchema.index({ restaurantId: 1, rewardId: 1, customerId: 1, issuedAt: -1 });

export const RewardVoucher = mongoose.model<IRewardVoucher>('RewardVoucher', RewardVoucherSchema);
