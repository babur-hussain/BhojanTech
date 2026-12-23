import mongoose, { Schema, Document } from 'mongoose';

export type GiftCardStatus = 'PENDING_PAYMENT' | 'ACTIVE' | 'REDEEMED' | 'EXPIRED' | 'VOID';
export type GiftCardPurchaseChannel = 'ONLINE' | 'POS' | 'ADMIN';

export interface IGiftCard extends Document {
  restaurantId: mongoose.Types.ObjectId;
  branchId?: mongoose.Types.ObjectId;
  codeHash?: string | null; // HMAC-SHA256 hex (absent only while PENDING_PAYMENT)
  codeLast4?: string;
  faceValuePaise: number;
  balancePaise: number;
  minorScale?: 1 | 100 | 1000;
  status: GiftCardStatus;
  purchaserCustomerId?: mongoose.Types.ObjectId;
  purchaserPhone?: string;
  purchaseChannel: GiftCardPurchaseChannel;
  recipient: {
    name: string;
    phone: string;
    phoneLast4?: string;
    message?: string;
  };
  expiresAt: Date;
  expiringNotifiedAt?: Date | null;
  redeemedByCustomerId?: mongoose.Types.ObjectId;
  redeemedAt?: Date;
  paymentRef?: string;
  paymentMode?: string;
  razorpayOrderId?: string;
  razorpayPaymentId?: string;
  stripeSessionId?: string;
  stripePaymentIntentId?: string;
  activatedAt?: Date;
  revealedAt?: Date;
  revealFailed?: boolean;
  reissuedFromId?: mongoose.Types.ObjectId;
  reissuedToId?: mongoose.Types.ObjectId;
  reissuedBy?: mongoose.Types.ObjectId;
  reissuedAt?: Date;
  voidedReason?: string;
  voidedBy?: mongoose.Types.ObjectId;
  issuedByUserId?: mongoose.Types.ObjectId;
  idempotencyKey?: string;
  createdAt: Date;
  updatedAt: Date;
}

const GiftCardSchema: Schema = new Schema(
  {
    restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true, index: true },
    branchId: { type: Schema.Types.ObjectId, ref: 'Branch' },
    codeHash: { type: String, default: null },
    codeLast4: { type: String },
    faceValuePaise: { type: Number, required: true, min: 1, validate: Number.isInteger },
    balancePaise: { type: Number, required: true, min: 0, validate: Number.isInteger },
    minorScale: { type: Number, enum: [1, 100, 1000] },
    status: {
      type: String,
      enum: ['PENDING_PAYMENT', 'ACTIVE', 'REDEEMED', 'EXPIRED', 'VOID'],
      default: 'PENDING_PAYMENT',
    },
    purchaserCustomerId: { type: Schema.Types.ObjectId, ref: 'Customer' },
    purchaserPhone: { type: String },
    purchaseChannel: {
      type: String,
      enum: ['ONLINE', 'POS', 'ADMIN'],
      required: true,
    },
    recipient: {
      name: { type: String, required: true, trim: true, maxlength: 100 },
      phone: { type: String, required: true, trim: true },
      phoneLast4: { type: String },
      message: { type: String, trim: true, maxlength: 300 },
    },
    expiresAt: { type: Date, required: true },
    expiringNotifiedAt: { type: Date, default: null },
    redeemedByCustomerId: { type: Schema.Types.ObjectId, ref: 'Customer' },
    redeemedAt: { type: Date },
    paymentRef: { type: String },
    paymentMode: { type: String },
    razorpayOrderId: { type: String },
    razorpayPaymentId: { type: String },
    stripeSessionId: { type: String, index: true, sparse: true },
    stripePaymentIntentId: { type: String },
    activatedAt: { type: Date },
    revealedAt: { type: Date },
    revealFailed: { type: Boolean, default: false },
    reissuedFromId: { type: Schema.Types.ObjectId, ref: 'GiftCard' },
    reissuedToId: { type: Schema.Types.ObjectId, ref: 'GiftCard' },
    reissuedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    reissuedAt: { type: Date },
    voidedReason: { type: String },
    voidedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    issuedByUserId: { type: Schema.Types.ObjectId, ref: 'User' },
    idempotencyKey: { type: String },
  },
  { timestamps: true }
);

GiftCardSchema.index(
  { restaurantId: 1, codeHash: 1 },
  { unique: true, partialFilterExpression: { codeHash: { $type: 'string' } } }
);
GiftCardSchema.index({ restaurantId: 1, status: 1, expiresAt: 1 });
GiftCardSchema.index({ restaurantId: 1, idempotencyKey: 1 }, { unique: true, sparse: true });
GiftCardSchema.index({ status: 1, expiresAt: 1 });

export const GiftCard = mongoose.model<IGiftCard>('GiftCard', GiftCardSchema);
