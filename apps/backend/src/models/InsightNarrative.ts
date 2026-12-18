import mongoose, { Schema, Document } from 'mongoose';

export interface IInsightNarrative extends Document {
  restaurantId: mongoose.Types.ObjectId;
  period: {
    from: string;
    to: string;
  };
  inputHash: string;
  observations: { text: string; metricKeys: string[] }[];
  suggestedActions: { text: string; relatedMetricKeys: string[] }[];
  modelName: string;
  tokenUsage: {
    inputTokens: number;
    outputTokens: number;
  };
  generatedBy?: mongoose.Types.ObjectId | null;
  source: 'ON_DEMAND' | 'WEEKLY_CRON';
  createdAt: Date;
  updatedAt: Date;
}

const InsightNarrativeSchema: Schema = new Schema(
  {
    restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true },
    period: {
      from: { type: String, required: true },
      to: { type: String, required: true },
    },
    inputHash: { type: String, required: true },
    observations: [
      {
        _id: false,
        text: { type: String, required: true },
        metricKeys: [{ type: String }],
      },
    ],
    suggestedActions: [
      {
        _id: false,
        text: { type: String, required: true },
        relatedMetricKeys: [{ type: String }],
      },
    ],
    modelName: { type: String, required: true },
    tokenUsage: {
      inputTokens: { type: Number, default: 0 },
      outputTokens: { type: Number, default: 0 },
    },
    generatedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    source: { type: String, enum: ['ON_DEMAND', 'WEEKLY_CRON'], default: 'ON_DEMAND' },
  },
  { timestamps: true }
);

InsightNarrativeSchema.index({ restaurantId: 1, inputHash: 1 }, { unique: true });
InsightNarrativeSchema.index({ restaurantId: 1, createdAt: -1 });

export const InsightNarrative = mongoose.model<IInsightNarrative>('InsightNarrative', InsightNarrativeSchema);
