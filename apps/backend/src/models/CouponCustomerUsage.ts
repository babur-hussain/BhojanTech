import mongoose, { Document, Schema } from 'mongoose';

export interface ICouponCustomerUsage extends Document {
  restaurantId: mongoose.Types.ObjectId;
  couponId: mongoose.Types.ObjectId;
  customerId: mongoose.Types.ObjectId;
  count: number;
  createdAt: Date;
  updatedAt: Date;
}

const CouponCustomerUsageSchema: Schema = new Schema(
  {
    restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true },
    couponId: { type: Schema.Types.ObjectId, ref: 'Coupon', required: true },
    customerId: { type: Schema.Types.ObjectId, ref: 'Customer', required: true },
    count: { type: Number, default: 0, min: 0 },
  },
  { timestamps: true }
);

CouponCustomerUsageSchema.index({ couponId: 1, customerId: 1 }, { unique: true });
CouponCustomerUsageSchema.index({ restaurantId: 1, couponId: 1 });

export const CouponCustomerUsage = mongoose.model<ICouponCustomerUsage>(
  'CouponCustomerUsage',
  CouponCustomerUsageSchema
);
