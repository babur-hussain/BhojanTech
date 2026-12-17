import mongoose, { Schema, Document } from 'mongoose';
import type { TemplateCategory } from './MessageTemplate';
import type { ConsentChannel } from './CustomerConsent';

export type MessageSource = 'JOURNEY' | 'CAMPAIGN' | 'TRANSACTIONAL' | 'TEST';
export type MessageDeliveryStatus = 'QUEUED' | 'SENT' | 'DELIVERED' | 'READ' | 'FAILED';

export interface IMessageLog extends Document {
  restaurantId: mongoose.Types.ObjectId;
  customerId?: mongoose.Types.ObjectId;
  phoneMasked: string;
  phoneHash?: string;
  source: MessageSource;
  refId?: string;
  enrollmentId?: mongoose.Types.ObjectId;
  campaignId?: mongoose.Types.ObjectId;
  journeyKey?: string;
  templateKey?: string;
  metaTemplateName?: string;
  language: 'en' | 'hi';
  category: TemplateCategory;
  channel: ConsentChannel;
  status: MessageDeliveryStatus;
  errorCode?: string;
  errorMessage?: string;
  metaMessageId?: string;
  estimatedCostINR: number;
  queuedAt: Date;
  sentAt?: Date;
  deliveredAt?: Date;
  readAt?: Date;
  failedAt?: Date;
  createdAt: Date;
}

const MessageLogSchema = new Schema<IMessageLog>(
  {
    restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true, index: true },
    customerId: { type: Schema.Types.ObjectId, ref: 'Customer', index: true },
    phoneMasked: { type: String, required: true },
    phoneHash: { type: String, index: true },
    source: {
      type: String,
      enum: ['JOURNEY', 'CAMPAIGN', 'TRANSACTIONAL', 'TEST'],
      required: true,
    },
    refId: { type: String },
    enrollmentId: { type: Schema.Types.ObjectId, ref: 'JourneyEnrollment' },
    campaignId: { type: Schema.Types.ObjectId, ref: 'Campaign' },
    journeyKey: { type: String },
    templateKey: { type: String },
    metaTemplateName: { type: String },
    language: { type: String, enum: ['en', 'hi'], default: 'en' },
    category: { type: String, enum: ['UTILITY', 'MARKETING'], required: true },
    channel: { type: String, enum: ['WHATSAPP', 'SMS'], default: 'WHATSAPP' },
    status: {
      type: String,
      enum: ['QUEUED', 'SENT', 'DELIVERED', 'READ', 'FAILED'],
      default: 'QUEUED',
    },
    errorCode: { type: String },
    errorMessage: { type: String },
    metaMessageId: { type: String, sparse: true, index: true },
    estimatedCostINR: { type: Number, default: 0 },
    queuedAt: { type: Date, default: Date.now },
    sentAt: { type: Date },
    deliveredAt: { type: Date },
    readAt: { type: Date },
    failedAt: { type: Date },
  },
  { timestamps: true }
);

MessageLogSchema.index({ restaurantId: 1, createdAt: -1 });
MessageLogSchema.index({ restaurantId: 1, status: 1, createdAt: -1 });
MessageLogSchema.index({ restaurantId: 1, customerId: 1, createdAt: -1 });
MessageLogSchema.index({ restaurantId: 1, journeyKey: 1, createdAt: -1 });

export const MessageLog = mongoose.model<IMessageLog>('MessageLog', MessageLogSchema);
