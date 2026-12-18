import mongoose, { Schema, Document } from 'mongoose';

export type EnrollmentStatus =
  | 'SCHEDULED'
  | 'SENT'
  | 'SUPPRESSED'
  | 'HOLDOUT'
  | 'SKIPPED'
  | 'FAILED'
  | 'CANCELLED';

export interface IJourneyEnrollment extends Document {
  restaurantId: mongoose.Types.ObjectId;
  journeyId: mongoose.Types.ObjectId;
  journeyKey: string;
  customerId: mongoose.Types.ObjectId;
  occurrenceKey: string;
  triggerEventId?: string;
  triggerPayload?: Record<string, any>;
  status: EnrollmentStatus;
  reasonCode?: string;
  scheduledFor: Date;
  sentAt?: Date;
  messageLogId?: mongoose.Types.ObjectId;
  rewardRef?: {
    type: 'NONE' | 'COUPON_UNIQUE' | 'VOUCHER' | 'BONUS_POINTS';
    couponId?: mongoose.Types.ObjectId;
    couponCodeId?: mongoose.Types.ObjectId;
    couponCode?: string;
    voucherId?: mongoose.Types.ObjectId;
    voucherCode?: string;
    points?: number;
    txId?: mongoose.Types.ObjectId;
  };
  converted?: {
    orderId: mongoose.Types.ObjectId;
    invoiceId?: mongoose.Types.ObjectId;
    amountINR: number;
    at: Date;
    reversedAt?: Date;
    directRedemption?: boolean;
  };
  createdAt: Date;
  updatedAt: Date;
}

const JourneyEnrollmentSchema = new Schema<IJourneyEnrollment>(
  {
    restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true, index: true },
    journeyId: { type: Schema.Types.ObjectId, ref: 'Journey', required: true, index: true },
    journeyKey: { type: String, required: true },
    customerId: { type: Schema.Types.ObjectId, ref: 'Customer', required: true, index: true },
    occurrenceKey: { type: String, required: true },
    triggerEventId: { type: String },
    triggerPayload: { type: Schema.Types.Mixed },
    status: {
      type: String,
      enum: ['SCHEDULED', 'SENT', 'SUPPRESSED', 'HOLDOUT', 'SKIPPED', 'FAILED', 'CANCELLED'],
      default: 'SCHEDULED',
    },
    reasonCode: { type: String },
    scheduledFor: { type: Date, required: true },
    sentAt: { type: Date },
    messageLogId: { type: Schema.Types.ObjectId, ref: 'MessageLog' },
    rewardRef: {
      type: { type: String, enum: ['NONE', 'COUPON_UNIQUE', 'VOUCHER', 'BONUS_POINTS'] },
      couponId: { type: Schema.Types.ObjectId, ref: 'Coupon' },
      couponCodeId: { type: Schema.Types.ObjectId, ref: 'CouponCode' },
      couponCode: { type: String },
      voucherId: { type: Schema.Types.ObjectId, ref: 'RewardVoucher' },
      voucherCode: { type: String },
      points: { type: Number },
      txId: { type: Schema.Types.ObjectId },
    },
    converted: {
      orderId: { type: Schema.Types.ObjectId, ref: 'Order' },
      invoiceId: { type: Schema.Types.ObjectId, ref: 'Invoice' },
      amountINR: { type: Number },
      at: { type: Date },
      reversedAt: { type: Date },
      directRedemption: { type: Boolean, default: false },
    },
  },
  { timestamps: true }
);

JourneyEnrollmentSchema.index(
  { journeyId: 1, customerId: 1, occurrenceKey: 1 },
  { unique: true }
);
JourneyEnrollmentSchema.index({ restaurantId: 1, customerId: 1, status: 1, sentAt: -1 });
JourneyEnrollmentSchema.index({ restaurantId: 1, journeyId: 1, status: 1, createdAt: -1 });
JourneyEnrollmentSchema.index({ restaurantId: 1, 'converted.at': -1 });

export const JourneyEnrollment = mongoose.model<IJourneyEnrollment>(
  'JourneyEnrollment',
  JourneyEnrollmentSchema
);
