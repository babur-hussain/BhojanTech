import mongoose, { Document, Schema } from 'mongoose';

export type CouponCodeStatus = 'AVAILABLE' | 'RESERVED' | 'USED' | 'VOID';

export interface ICouponCode extends Document {
  restaurantId: mongoose.Types.ObjectId;
  couponId: mongoose.Types.ObjectId;
  code: string;
  assignedCustomerId?: mongoose.Types.ObjectId | null;
  status: CouponCodeStatus;
  usedByOrderId?: mongoose.Types.ObjectId | null;
  usedAt?: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

const CouponCodeSchema: Schema = new Schema(
  {
    restaurantId: {
      type: Schema.Types.ObjectId,
      ref: 'Restaurant',
      required: true,
      index: true,
    },
    couponId: { type: Schema.Types.ObjectId, ref: 'Coupon', required: true, index: true },
    code: { type: String, required: true, uppercase: true, trim: true },
    assignedCustomerId: { type: Schema.Types.ObjectId, ref: 'Customer', default: null },
    status: {
      type: String,
      enum: ['AVAILABLE', 'RESERVED', 'USED', 'VOID'],
      default: 'AVAILABLE',
    },
    usedByOrderId: { type: Schema.Types.ObjectId, ref: 'Order', default: null },
    usedAt: { type: Date, default: null },
  },
  { timestamps: true }
);

CouponCodeSchema.index({ restaurantId: 1, code: 1 }, { unique: true });
CouponCodeSchema.index({ couponId: 1, status: 1, _id: -1 });
CouponCodeSchema.index({ restaurantId: 1, assignedCustomerId: 1, status: 1 });

export const CouponCode = mongoose.model<ICouponCode>('CouponCode', CouponCodeSchema);
