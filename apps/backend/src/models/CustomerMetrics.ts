import mongoose, { Schema, Document } from 'mongoose';

export type RFMSegment =
  | 'Champions'
  | 'Loyal'
  | 'Potential Loyalist'
  | 'New'
  | 'Promising'
  | 'Needs Attention'
  | 'About to Sleep'
  | 'At Risk'
  | 'Cannot Lose'
  | 'Hibernating'
  | 'Lost';

export type ChurnLevel = 'LOW' | 'MEDIUM' | 'HIGH' | 'LAPSED';
export type Daypart = 'BREAKFAST' | 'LUNCH' | 'SNACKS' | 'DINNER' | 'LATE_NIGHT';

export interface ICustomerMetrics extends Document {
  restaurantId: mongoose.Types.ObjectId;
  customerId: mongoose.Types.ObjectId;
  firstOrderAt: Date;
  lastOrderAt: Date;
  orderCount: number;
  totalSpendINR: number;
  aovINR: number;
  medianIntervalDays: number | null;
  favoriteCategories: { categoryId: mongoose.Types.ObjectId; name: string; count: number }[];
  favoriteItems: { menuItemId: mongoose.Types.ObjectId; name: string; count: number }[];
  preferredDaypart: Daypart;
  preferredOrderType: 'DINE_IN' | 'TAKEAWAY' | 'DELIVERY';
  rfm: {
    r: number;
    f: number;
    m: number;
    segment: RFMSegment;
  };
  churn: {
    score: number;
    level: ChurnLevel;
    expectedNextVisitAt: Date | null;
  };
  clv12mINR: number;
  pointsToNextReward: number | null;
  updatedAt: Date;
}

const CustomerMetricsSchema: Schema = new Schema(
  {
    restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true },
    customerId: { type: Schema.Types.ObjectId, ref: 'Customer', required: true },
    firstOrderAt: { type: Date, required: true },
    lastOrderAt: { type: Date, required: true },
    orderCount: { type: Number, required: true, min: 1 },
    totalSpendINR: { type: Number, required: true, min: 0 },
    aovINR: { type: Number, required: true, min: 0 },
    medianIntervalDays: { type: Number, default: null },
    favoriteCategories: [
      {
        _id: false,
        categoryId: { type: Schema.Types.ObjectId, ref: 'MenuCategory' },
        name: { type: String, required: true },
        count: { type: Number, required: true },
      },
    ],
    favoriteItems: [
      {
        _id: false,
        menuItemId: { type: Schema.Types.ObjectId, ref: 'MenuItem' },
        name: { type: String, required: true },
        count: { type: Number, required: true },
      },
    ],
    preferredDaypart: {
      type: String,
      enum: ['BREAKFAST', 'LUNCH', 'SNACKS', 'DINNER', 'LATE_NIGHT'],
      default: 'DINNER',
    },
    preferredOrderType: {
      type: String,
      enum: ['DINE_IN', 'TAKEAWAY', 'DELIVERY'],
      default: 'DINE_IN',
    },
    rfm: {
      r: { type: Number, min: 1, max: 5, required: true },
      f: { type: Number, min: 1, max: 5, required: true },
      m: { type: Number, min: 1, max: 5, required: true },
      segment: {
        type: String,
        enum: [
          'Champions',
          'Loyal',
          'Potential Loyalist',
          'New',
          'Promising',
          'Needs Attention',
          'About to Sleep',
          'At Risk',
          'Cannot Lose',
          'Hibernating',
          'Lost',
        ],
        required: true,
      },
    },
    churn: {
      score: { type: Number, min: 0, max: 100, required: true },
      level: { type: String, enum: ['LOW', 'MEDIUM', 'HIGH', 'LAPSED'], required: true },
      expectedNextVisitAt: { type: Date, default: null },
    },
    clv12mINR: { type: Number, default: 0, min: 0 },
    pointsToNextReward: { type: Number, default: null },
    updatedAt: { type: Date, default: Date.now },
  },
  { timestamps: false }
);

CustomerMetricsSchema.index({ restaurantId: 1, customerId: 1 }, { unique: true });
CustomerMetricsSchema.index({ restaurantId: 1, 'rfm.segment': 1 });
CustomerMetricsSchema.index({ restaurantId: 1, 'churn.level': 1 });
CustomerMetricsSchema.index({ restaurantId: 1, 'rfm.segment': 1, 'churn.level': 1, totalSpendINR: -1 });
CustomerMetricsSchema.index({ restaurantId: 1, lastOrderAt: -1 });

export const CustomerMetrics = mongoose.model<ICustomerMetrics>('CustomerMetrics', CustomerMetricsSchema);
