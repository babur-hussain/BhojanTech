import mongoose, { Schema, Document } from 'mongoose';

export type ConsentChannel = 'WHATSAPP' | 'SMS';
export type ConsentPurpose = 'MARKETING' | 'LOYALTY_UPDATES' | 'TRANSACTIONAL';
export type ConsentStatus = 'GRANTED' | 'WITHDRAWN';
export type ConsentSource =
  | 'POS'
  | 'CUSTOMER_WEB'
  | 'QR_ORDER'
  | 'WHATSAPP_REPLY'
  | 'UNSUBSCRIBE_LINK'
  | 'ADMIN'
  | 'LEGACY';

export interface ICustomerConsent extends Document {
  restaurantId: mongoose.Types.ObjectId;
  customerId: mongoose.Types.ObjectId;
  channel: ConsentChannel;
  purpose: ConsentPurpose;
  status: ConsentStatus;
  source: ConsentSource;
  noticeVersion: string;
  capturedByUserId?: mongoose.Types.ObjectId;
  at: Date;
  note?: string;
}

const CustomerConsentSchema = new Schema<ICustomerConsent>(
  {
    restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true, index: true },
    customerId: { type: Schema.Types.ObjectId, ref: 'Customer', required: true, index: true },
    channel: { type: String, enum: ['WHATSAPP', 'SMS'], required: true },
    purpose: {
      type: String,
      enum: ['MARKETING', 'LOYALTY_UPDATES', 'TRANSACTIONAL'],
      required: true,
    },
    status: { type: String, enum: ['GRANTED', 'WITHDRAWN'], required: true },
    source: {
      type: String,
      enum: [
        'POS',
        'CUSTOMER_WEB',
        'QR_ORDER',
        'WHATSAPP_REPLY',
        'UNSUBSCRIBE_LINK',
        'ADMIN',
        'LEGACY',
      ],
      required: true,
    },
    noticeVersion: { type: String, required: true, default: 'v1' },
    capturedByUserId: { type: Schema.Types.ObjectId, ref: 'User' },
    at: { type: Date, required: true, default: Date.now },
    note: { type: String },
  },
  { timestamps: false }
);

CustomerConsentSchema.index({ restaurantId: 1, customerId: 1, channel: 1, purpose: 1, at: -1 });
CustomerConsentSchema.index({ restaurantId: 1, at: -1 });

export const CustomerConsent = mongoose.model<ICustomerConsent>(
  'CustomerConsent',
  CustomerConsentSchema
);
