import mongoose, { Schema, Document } from 'mongoose';
import type { ConsentChannel } from './CustomerConsent';

export type SuppressionReason = 'OPT_OUT' | 'BOUNCED' | 'INVALID_NUMBER' | 'COMPLAINT' | 'MANUAL';

export interface IMessageSuppression extends Document {
  restaurantId: mongoose.Types.ObjectId;
  phoneHash: string;
  channel: ConsentChannel;
  reason: SuppressionReason;
  note?: string;
  at: Date;
}

const MessageSuppressionSchema = new Schema<IMessageSuppression>(
  {
    restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true, index: true },
    phoneHash: { type: String, required: true },
    channel: { type: String, enum: ['WHATSAPP', 'SMS'], required: true },
    reason: {
      type: String,
      enum: ['OPT_OUT', 'BOUNCED', 'INVALID_NUMBER', 'COMPLAINT', 'MANUAL'],
      required: true,
    },
    note: { type: String },
    at: { type: Date, required: true, default: Date.now },
  },
  { timestamps: false }
);

MessageSuppressionSchema.index({ restaurantId: 1, phoneHash: 1, channel: 1 }, { unique: true });
MessageSuppressionSchema.index({ restaurantId: 1, at: -1 });

export const MessageSuppression = mongoose.model<IMessageSuppression>(
  'MessageSuppression',
  MessageSuppressionSchema
);
