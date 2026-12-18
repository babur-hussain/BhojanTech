import mongoose, { Schema, Document } from 'mongoose';

export type AlertStatus = 'OPEN' | 'ACKNOWLEDGED' | 'DISMISSED' | 'CONFIRMED';
export type AlertSubjectType = 'STAFF' | 'CUSTOMER' | 'BRANCH';

export interface IAlert extends Document {
  restaurantId: mongoose.Types.ObjectId;
  kind: string;
  subject: {
    type: AlertSubjectType;
    id: string;
    label?: string;
  };
  window: {
    days: 7 | 30;
    endDate: string; // YYYY-MM-DD IST
  };
  metrics: {
    count: number;
    amountINR?: number;
    rate?: number;
    denominator?: number;
    extra?: Record<string, any>;
  };
  peerBaseline: {
    median: number;
    mad: number;
    peerCount: number;
    comparisonMode: 'PEERS' | 'SELF_HISTORY';
  };
  score: number;
  summary: string;
  status: AlertStatus;
  reviewedBy?: mongoose.Types.ObjectId | null;
  reviewedAt?: Date | null;
  note?: string | null;
  createdAt: Date;
  updatedAt: Date;
}

const AlertSchema: Schema = new Schema(
  {
    restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true },
    kind: { type: String, required: true },
    subject: {
      type: { type: String, enum: ['STAFF', 'CUSTOMER', 'BRANCH'], required: true },
      id: { type: String, required: true },
      label: { type: String },
    },
    window: {
      days: { type: Number, enum: [7, 30], required: true },
      endDate: { type: String, required: true },
    },
    metrics: {
      count: { type: Number, required: true },
      amountINR: { type: Number },
      rate: { type: Number },
      denominator: { type: Number },
      extra: { type: Schema.Types.Mixed },
    },
    peerBaseline: {
      median: { type: Number, required: true },
      mad: { type: Number, required: true },
      peerCount: { type: Number, required: true },
      comparisonMode: { type: String, enum: ['PEERS', 'SELF_HISTORY'], required: true },
    },
    score: { type: Number, required: true },
    summary: { type: String, required: true },
    status: {
      type: String,
      enum: ['OPEN', 'ACKNOWLEDGED', 'DISMISSED', 'CONFIRMED'],
      default: 'OPEN',
    },
    reviewedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    reviewedAt: { type: Date, default: null },
    note: { type: String, default: null },
  },
  { timestamps: true }
);

AlertSchema.index(
  { restaurantId: 1, kind: 1, 'subject.type': 1, 'subject.id': 1, 'window.days': 1, 'window.endDate': 1 },
  { unique: true }
);
AlertSchema.index({ restaurantId: 1, status: 1, createdAt: -1 });
AlertSchema.index({ restaurantId: 1, 'subject.type': 1, 'subject.id': 1, status: 1 });

export const Alert = mongoose.model<IAlert>('Alert', AlertSchema);
