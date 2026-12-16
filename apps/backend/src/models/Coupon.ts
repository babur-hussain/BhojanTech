import mongoose, { Document, Schema } from 'mongoose';

export type CouponCodeMode = 'SHARED' | 'UNIQUE';
export type CouponType = 'PERCENT' | 'FLAT' | 'BOGO';
export type CouponBogoScope = 'SAME_ITEM' | 'SAME_CATEGORY';
export type CouponAudienceType =
  | 'ALL'
  | 'NEW_CUSTOMERS'
  | 'TIERS'
  | 'SEGMENTS'
  | 'SPECIFIC_CUSTOMERS';
export type CouponVisibility = 'PUBLIC' | 'PRIVATE';

export interface ICoupon extends Document {
  restaurantId: mongoose.Types.ObjectId;
  branchIds: mongoose.Types.ObjectId[];
  name: string;
  description?: string;
  internalNote?: string;
  isActive: boolean;
  codeMode: CouponCodeMode;
  code?: string;
  type: CouponType;
  value: number;
  maxDiscountINR?: number | null;
  bogo?: {
    buyQty: number;
    getQty: number;
    getDiscountPercent: number;
    scope: CouponBogoScope;
    freeUnitRule: 'CHEAPEST';
  };
  applicability: {
    categoryIds: mongoose.Types.ObjectId[];
    menuItemIds: mongoose.Types.ObjectId[];
    excludedMenuItemIds: mongoose.Types.ObjectId[];
    excludedCategoryIds: mongoose.Types.ObjectId[];
  };
  conditions: {
    minBillINR?: number | null;
    orderTypes: ('DINE_IN' | 'TAKEAWAY' | 'DELIVERY')[];
    channels: ('POS' | 'ONLINE' | 'QR')[];
    daysOfWeek: number[];
    timeFrom?: string;
    timeTo?: string;
  };
  validFrom: Date;
  validTo?: Date | null;
  totalUsageLimit: number | null;
  perCustomerLimit: number | null;
  usageCount: number;
  audience: {
    type: CouponAudienceType;
    tiers: string[];
    segments: string[];
    customerIds: mongoose.Types.ObjectId[];
  };
  requiresCustomer: boolean;
  stacking: {
    withTierDiscount: boolean;
    withPointsRedemption: boolean;
  };
  autoApply: boolean;
  visibility: CouponVisibility;
  createdBy?: mongoose.Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

const CouponSchema: Schema = new Schema(
  {
    restaurantId: {
      type: Schema.Types.ObjectId,
      ref: 'Restaurant',
      required: true,
      index: true,
    },
    branchIds: [{ type: Schema.Types.ObjectId, ref: 'Branch' }],
    name: { type: String, required: true, trim: true },
    description: { type: String, trim: true },
    internalNote: { type: String, trim: true },
    isActive: { type: Boolean, default: true },
    codeMode: { type: String, enum: ['SHARED', 'UNIQUE'], default: 'SHARED' },
    code: {
      type: String,
      uppercase: true,
      trim: true,
      match: /^[A-Z0-9]{4,20}$/,
    },
    type: { type: String, enum: ['PERCENT', 'FLAT', 'BOGO'], required: true },
    value: { type: Number, default: 0, min: 0 },
    maxDiscountINR: { type: Number, default: null },
    bogo: {
      buyQty: { type: Number, min: 1, default: 1 },
      getQty: { type: Number, min: 1, default: 1 },
      getDiscountPercent: { type: Number, min: 1, max: 100, default: 100 },
      scope: { type: String, enum: ['SAME_ITEM', 'SAME_CATEGORY'], default: 'SAME_ITEM' },
      freeUnitRule: { type: String, enum: ['CHEAPEST'], default: 'CHEAPEST' },
    },
    applicability: {
      categoryIds: [{ type: Schema.Types.ObjectId, ref: 'MenuCategory' }],
      menuItemIds: [{ type: Schema.Types.ObjectId, ref: 'MenuItem' }],
      excludedMenuItemIds: [{ type: Schema.Types.ObjectId, ref: 'MenuItem' }],
      excludedCategoryIds: [{ type: Schema.Types.ObjectId, ref: 'MenuCategory' }],
    },
    conditions: {
      minBillINR: { type: Number, default: null },
      orderTypes: [{ type: String, enum: ['DINE_IN', 'TAKEAWAY', 'DELIVERY'] }],
      channels: [{ type: String, enum: ['POS', 'ONLINE', 'QR'] }],
      daysOfWeek: [{ type: Number, min: 0, max: 6 }],
      timeFrom: { type: String },
      timeTo: { type: String },
    },
    validFrom: { type: Date, default: () => new Date() },
    validTo: { type: Date, default: null },
    totalUsageLimit: { type: Number, default: null },
    perCustomerLimit: { type: Number, default: 1 },
    usageCount: { type: Number, default: 0, min: 0 },
    audience: {
      type: {
        type: String,
        enum: ['ALL', 'NEW_CUSTOMERS', 'TIERS', 'SEGMENTS', 'SPECIFIC_CUSTOMERS'],
        default: 'ALL',
      },
      tiers: [{ type: String }],
      segments: [{ type: String }],
      customerIds: [{ type: Schema.Types.ObjectId, ref: 'Customer' }],
    },
    requiresCustomer: { type: Boolean, default: false },
    stacking: {
      withTierDiscount: { type: Boolean, default: false },
      withPointsRedemption: { type: Boolean, default: true },
    },
    autoApply: { type: Boolean, default: false },
    visibility: { type: String, enum: ['PUBLIC', 'PRIVATE'], default: 'PUBLIC' },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true }
);

CouponSchema.pre('validate', function (this: ICoupon, next) {
  if (this.codeMode === 'UNIQUE') {
    this.code = undefined;
    this.autoApply = false;
  } else if (typeof this.code === 'string') {
    this.code = this.code.trim().toUpperCase();
  }
  const audType = this.audience?.type || 'ALL';
  if (audType !== 'ALL' || this.perCustomerLimit !== null) {
    this.requiresCustomer = true;
  }
  next();
});

CouponSchema.index(
  { restaurantId: 1, code: 1 },
  { unique: true, partialFilterExpression: { code: { $type: 'string' } } }
);
CouponSchema.index({ restaurantId: 1, isActive: 1, autoApply: 1, visibility: 1 });
CouponSchema.index({ restaurantId: 1, validFrom: 1, validTo: 1 });

export const Coupon = mongoose.model<ICoupon>('Coupon', CouponSchema);
