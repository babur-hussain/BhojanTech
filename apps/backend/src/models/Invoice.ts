import mongoose, { Schema, Document } from 'mongoose';
import type { TaxMode, TaxPricingMode, TaxRateBreakup } from '@restaurant/types';

export interface IInvoice extends Document {
  createdAt: Date;
  updatedAt: Date;
  invoiceNumber: string;
  restaurantId: mongoose.Types.ObjectId;
  branchId: mongoose.Types.ObjectId;
  orderId: mongoose.Types.ObjectId;
  tableNumber: string;
  waiterName: string;
  orderType: 'DINE_IN' | 'TAKEAWAY' | 'DELIVERY';
  lineItems: {
    menuItemId?: string;
    name: string;
    hindiName?: string;
    variantName?: string;
    quantity: number;
    unitPrice: number;
    gstSlab: number;
    lineTotal: number;
    discountINR?: number;
    hsnCode: string;
  }[];
  subtotalINR: number;
  gstBreakup: {
    slab: number;
    taxableAmount: number;
    cgst: number;
    sgst: number;
    total: number;
  }[];
  taxBreakup?: TaxRateBreakup[];
  totalGSTINR: number;
  currencyCode?: string;
  currencySymbol?: string;
  taxMode?: TaxMode;
  taxPricingMode?: TaxPricingMode;
  taxLabel?: string;
  taxIdLabel?: string;
  taxRegistrationNumber?: string;
  serviceChargeRate?: number;
  serviceChargeINR?: number;
  serviceChargeLabel?: string;
  discount?: {
    type: 'FLAT' | 'PERCENT';
    value: number;
    flatAmount: number;
    approvedBy?: string;
  };
  roundOff: number;
  grandTotalINR: number;
  payments: {
    mode: 'CASH' | 'CARD' | 'UPI' | 'WALLET';
    amountINR: number;
    transactionRef?: string;
  }[];
  paymentMode: 'CASH' | 'CARD' | 'UPI' | 'RAZORPAY' | 'WALLET' | 'SPLIT' | 'ADVANCE';
  amountPaidINR: number;
  walletPaidINR?: number;
  changeINR: number;
  totalInWords: string;
  totalInWordHindi: string;
  razorpayOrderId?: string;
  razorpayPaymentId?: string;
  customerPhone?: string;
  customerName?: string;
  dailySequence: number;
  loyaltySnapshot?: {
    engineVersion: string;
    tier: string;
    pointsEarned: number;
    pointsRedeemed: number;
    redemptionDiscountINR: number;
    tierDiscountINR: number;
    earnBaseINR: number;
    rulesApplied: {
      ruleId?: string;
      name: string;
      effect: string;
      points: number;
    }[];
  };
  couponSnapshot?: {
    couponId: string;
    name: string;
    code: string;
    type: 'PERCENT' | 'FLAT' | 'BOGO';
    discountINR: number;
    allocations: {
      menuItemId?: string;
      categoryId?: string;
      name?: string;
      discountINR: number;
    }[];
  };
  voucherSnapshot?: {
    kind: 'VOUCHER';
    voucherId: string;
    rewardId?: string;
    source: 'POINTS' | 'STAMP_CARD' | 'MILESTONE' | 'MANUAL';
    name: string;
    code: string;
    templateKind: 'FREE_ITEM' | 'FLAT' | 'PERCENT';
    discountINR: number;
    allocations: {
      menuItemId?: string;
      categoryId?: string;
      name?: string;
      discountINR: number;
    }[];
  };
}

const InvoiceSchema: Schema = new Schema(
  {
    invoiceNumber: { type: String, required: true },
    restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true, index: true },
    branchId: { type: Schema.Types.ObjectId, ref: 'Branch', index: true },
    orderId: { type: Schema.Types.ObjectId, ref: 'Order', required: true },
    tableNumber: { type: String, default: 'DIRECT' },
    waiterName: { type: String, required: true },
    orderType: { type: String, enum: ['DINE_IN', 'TAKEAWAY', 'DELIVERY'], default: 'DINE_IN' },
    lineItems: [{ menuItemId: String, name: String, hindiName: String, variantName: String, quantity: Number, unitPrice: Number, gstSlab: Number, lineTotal: Number, discountINR: Number, hsnCode: String }],
    subtotalINR: { type: Number, required: true },
    gstBreakup: [{ slab: Number, taxableAmount: Number, cgst: Number, sgst: Number, total: Number }],
    taxBreakup: [
      {
        rate: Number,
        label: String,
        taxableAmount: Number,
        taxAmount: Number,
        components: [{ name: String, rate: Number, amount: Number }],
        total: Number,
      },
    ],
    totalGSTINR: { type: Number, required: true },
    currencyCode: { type: String },
    currencySymbol: { type: String },
    taxMode: { type: String },
    taxPricingMode: { type: String },
    taxLabel: { type: String },
    taxIdLabel: { type: String },
    taxRegistrationNumber: { type: String },
    serviceChargeRate: { type: Number, default: 0 },
    serviceChargeINR: { type: Number, default: 0 },
    serviceChargeLabel: { type: String },
    discount: {
      type: new Schema(
        { type: { type: String }, value: Number, flatAmount: Number, approvedBy: String },
        { _id: false }
      ),
    },
    roundOff: { type: Number, default: 0 },
    grandTotalINR: { type: Number, required: true },
    payments: [{ mode: String, amountINR: Number, transactionRef: String }],
    paymentMode: { type: String, enum: ['CASH', 'CARD', 'UPI', 'RAZORPAY', 'WALLET', 'SPLIT', 'ADVANCE'], required: true },
    amountPaidINR: { type: Number, required: true },
    walletPaidINR: { type: Number, default: 0 },
    changeINR: { type: Number, default: 0 },
    totalInWords: { type: String },
    totalInWordHindi: { type: String },
    razorpayOrderId: { type: String },
    razorpayPaymentId: { type: String },
    customerPhone: { type: String },
    customerName: { type: String },
    dailySequence: { type: Number, required: true },
    loyaltySnapshot: {
      engineVersion: { type: String },
      tier: { type: String },
      pointsEarned: { type: Number },
      pointsRedeemed: { type: Number },
      redemptionDiscountINR: { type: Number },
      tierDiscountINR: { type: Number },
      earnBaseINR: { type: Number },
      rulesApplied: [
        {
          ruleId: { type: String },
          name: { type: String },
          effect: { type: String },
          points: { type: Number },
        },
      ],
    },
    couponSnapshot: {
      couponId: { type: String },
      name: { type: String },
      code: { type: String },
      type: { type: String, enum: ['PERCENT', 'FLAT', 'BOGO'] },
      discountINR: { type: Number },
      allocations: [
        {
          menuItemId: { type: String },
          categoryId: { type: String },
          name: { type: String },
          discountINR: { type: Number },
        },
      ],
    },
    voucherSnapshot: {
      kind: { type: String, enum: ['VOUCHER'] },
      voucherId: { type: String },
      rewardId: { type: String },
      source: { type: String, enum: ['POINTS', 'STAMP_CARD', 'MILESTONE', 'MANUAL'] },
      name: { type: String },
      code: { type: String },
      templateKind: { type: String, enum: ['FREE_ITEM', 'FLAT', 'PERCENT'] },
      discountINR: { type: Number },
      allocations: [
        {
          menuItemId: { type: String },
          categoryId: { type: String },
          name: { type: String },
          discountINR: { type: Number },
        },
      ],
    },
  },
  { timestamps: true }
);

InvoiceSchema.index({ restaurantId: 1, invoiceNumber: 1 }, { unique: true });
InvoiceSchema.index({ restaurantId: 1, createdAt: -1 });
InvoiceSchema.index({ restaurantId: 1, branchId: 1, createdAt: -1 });
InvoiceSchema.index({ restaurantId: 1, customerPhone: 1, createdAt: -1 });
InvoiceSchema.index({ orderId: 1 });
InvoiceSchema.index({ razorpayOrderId: 1 });

// NOTE: Daily sequence generation is now handled by the InvoiceSequence model
// which uses atomic $inc operations for collision-free numbering.

export const Invoice = mongoose.model<IInvoice>('Invoice', InvoiceSchema);
