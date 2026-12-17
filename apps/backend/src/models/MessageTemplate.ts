import mongoose, { Schema, Document } from 'mongoose';

export type TemplateCategory = 'UTILITY' | 'MARKETING';
export type TemplateStatus = 'DRAFT' | 'SUBMITTED' | 'APPROVED' | 'REJECTED' | 'PAUSED';

export interface ITemplateVariable {
  index: number; // 1-based Meta {{1}}
  source: string; // e.g., firstName | restaurantName | points | expiryDate | voucherName | code | tier | amount | link
}

export interface ITemplateButton {
  type: 'URL' | 'QUICK_REPLY';
  text: string;
  urlTemplate?: string;
}

export interface IMessageTemplateLanguage {
  lang: 'en' | 'hi';
  metaTemplateName: string;
  bodyPreview: string;
  variables: ITemplateVariable[];
  buttons: ITemplateButton[];
  status: TemplateStatus;
  rejectionReason?: string;
  lastSyncedAt?: Date;
}

export interface IMessageTemplate extends Document {
  restaurantId: mongoose.Types.ObjectId;
  key: string;
  name: string;
  category: TemplateCategory;
  languages: IMessageTemplateLanguage[];
  updatedAt: Date;
}

const TemplateVariableSchema = new Schema<ITemplateVariable>(
  {
    index: { type: Number, required: true, min: 1 },
    source: { type: String, required: true },
  },
  { _id: false }
);

const TemplateButtonSchema = new Schema<ITemplateButton>(
  {
    type: { type: String, enum: ['URL', 'QUICK_REPLY'], required: true },
    text: { type: String, required: true },
    urlTemplate: { type: String },
  },
  { _id: false }
);

const TemplateLanguageSchema = new Schema<IMessageTemplateLanguage>(
  {
    lang: { type: String, enum: ['en', 'hi'], required: true },
    metaTemplateName: { type: String, required: true },
    bodyPreview: { type: String, required: true },
    variables: { type: [TemplateVariableSchema], default: [] },
    buttons: { type: [TemplateButtonSchema], default: [] },
    status: {
      type: String,
      enum: ['DRAFT', 'SUBMITTED', 'APPROVED', 'REJECTED', 'PAUSED'],
      default: 'DRAFT',
    },
    rejectionReason: { type: String },
    lastSyncedAt: { type: Date },
  },
  { _id: false }
);

const MessageTemplateSchema = new Schema<IMessageTemplate>(
  {
    restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true, index: true },
    key: { type: String, required: true },
    name: { type: String, required: true },
    category: { type: String, enum: ['UTILITY', 'MARKETING'], required: true },
    languages: { type: [TemplateLanguageSchema], default: [] },
  },
  { timestamps: true }
);

MessageTemplateSchema.index({ restaurantId: 1, key: 1 }, { unique: true });

export const MessageTemplate = mongoose.model<IMessageTemplate>(
  'MessageTemplate',
  MessageTemplateSchema
);
