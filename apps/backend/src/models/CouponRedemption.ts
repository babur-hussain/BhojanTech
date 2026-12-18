import mongoose, { Document, Schema } from 'mongoose';

export type CouponRedemptionStatus = 'RESERVED' | 'APPLIED' | 'REVERSED' | 'RELEASED';

export interface ICouponRedemption extends Document {
  restaurantId: mongoose.Types.ObjectId;
  couponId: mongoose.Types.ObjectId;
  codeId?: mongoose.Types.ObjectId | null;
  code?: string;
  customerId?: mongoose.Types.ObjectId | null;
  orderId: mongoose.Types.ObjectId;
  invoiceId?: mongoose.Types.ObjectId | null;
  channel: 'POS' | 'ONLINE' | 'QR';
  discountINR: number;
  status: CouponRedemptionStatus;
  expiresAt?: Date | null;
  idempotencyKey: string;
  createdAt: Date;
  updatedAt: Date;
}

const CouponRedemptionSchema: Schema = new Schema(
  {
    restaurantId: {
      type: Schema.Types.ObjectId,
      ref: 'Restaurant',
      required: true,
      index: true,
    },
    couponId: { type: Schema.Types.ObjectId, ref: 'Coupon', required: true },
    codeId: { type: Schema.Types.ObjectId, ref: 'CouponCode', default: null },
    code: { type: String },
    customerId: { type: Schema.Types.ObjectId, ref: 'Customer', default: null },
    orderId: { type: Schema.Types.ObjectId, ref: 'Order', required: true },
    invoiceId: { type: Schema.Types.ObjectId, ref: 'Invoice', default: null },
    channel: { type: String, enum: ['POS', 'ONLINE', 'QR'], required: true },
    discountINR: { type: Number, required: true, min: 0 },
    status: {
      type: String,
      enum: ['RESERVED', 'APPLIED', 'REVERSED', 'RELEASED'],
      required: true,
    },
    expiresAt: { type: Date, default: null },
    idempotencyKey: { type: String, required: true, unique: true },
  },
  { timestamps: true }
);

CouponRedemptionSchema.index({ restaurantId: 1, couponId: 1, createdAt: -1 });
CouponRedemptionSchema.index({ restaurantId: 1, status: 1, createdAt: -1 });
CouponRedemptionSchema.index({ status: 1, expiresAt: 1 });
CouponRedemptionSchema.index({ orderId: 1 });

export const CouponRedemption = mongoose.model<ICouponRedemption>(
  'CouponRedemption',
  CouponRedemptionSchema
);
