import mongoose, { Schema, Document } from 'mongoose';

export interface IOrderItem {
  _id: string;
  menuItemId?: mongoose.Types.ObjectId;
  retailItemId?: mongoose.Types.ObjectId;
  isRetailItem?: boolean;
  name: string;
  variantName?: string;
  quantity: number;
  priceAtOrderTime: number;
  gstSlab?: number;   // stored at order time so invoice doesn't need MenuItem lookup
  notes?: string;
  sentToKitchen: boolean;
}

export interface IOrder extends Document {
  restaurantId: mongoose.Types.ObjectId;
  branchId: mongoose.Types.ObjectId;
  tableId: mongoose.Types.ObjectId;
  tableNumber: string;
  waiterId: mongoose.Types.ObjectId;
  waiterName: string;
  isOnlineOrder: boolean;
  pickupTime?: Date;
  customerName?: string;
  customerPhone?: string;
  guestCount?: number;
  billRequested?: boolean;
  billRequestedAt?: Date;
  billRequestedBy?: string;
  paymentMode?: string;
  paymentStatus?: 'PENDING' | 'PAID' | 'FAILED';
  items: IOrderItem[];
  status: 'OPEN' | 'BILLED' | 'PAID' | 'COMPLETED' | 'CANCELLED';
  totalAmountINR: number;
  deliveryPlatform?: 'ZOMATO' | 'SWIGGY' | 'ONDC' | 'MANUAL';
  externalOrderId?: string;
  deliveryPartner?: { name?: string; phone?: string };
  estimatedDeliveryTime?: Date;
  commissionEstimated?: number;
  requestedCouponCode?: string;
  requestedVoucherCode?: string;
  walletPaidINR?: number;
  walletHoldAmountINR?: number;
  paymentGateway?: 'RAZORPAY' | 'STRIPE';
  razorpayOrderId?: string;
  razorpayPaymentId?: string;
  stripeSessionId?: string;
  stripePaymentIntentId?: string;
}

const OrderSchema: Schema = new Schema(
  {
    restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true, index: true },
    branchId: { type: Schema.Types.ObjectId, ref: 'Branch', required: false, index: true },
    tableId: { type: Schema.Types.ObjectId, ref: 'Table', required: function () { return !this.isOnlineOrder && this.tableNumber !== 'TAKEAWAY'; } },
    tableNumber: { type: String, required: function () { return !this.isOnlineOrder; } },
    waiterId: { type: Schema.Types.ObjectId, ref: 'User', required: function () { return !this.isOnlineOrder; } },
    waiterName: { type: String, required: function () { return !this.isOnlineOrder; } },
    isOnlineOrder: { type: Boolean, default: false },
    pickupTime: { type: Date },
    customerName: { type: String },
    customerPhone: { type: String },
    guestCount: { type: Number, min: 1 },
    billRequested: { type: Boolean, default: false },
    billRequestedAt: { type: Date },
    billRequestedBy: { type: String },
    paymentMode: { type: String },
    paymentStatus: { type: String, enum: ['PENDING', 'PAID', 'FAILED'] },
    items: [
      {
        menuItemId: { type: Schema.Types.ObjectId, ref: 'MenuItem' },
        retailItemId: { type: Schema.Types.ObjectId, ref: 'RetailItem' },
        isRetailItem: { type: Boolean, default: false },
        name: { type: String, required: true },
        variantName: { type: String },
        quantity: { type: Number, required: true, min: 1 },
        priceAtOrderTime: { type: Number, required: true },
        gstSlab: { type: Number, default: 0 },  // persisted GST % per item
        notes: { type: String },
        sentToKitchen: { type: Boolean, default: false },
      },
    ],
    status: { type: String, enum: ['OPEN', 'BILLED', 'PAID', 'COMPLETED', 'CANCELLED'], default: 'OPEN' },
    totalAmountINR: { type: Number, required: true, default: 0 },
    deliveryPlatform: { type: String, enum: ['ZOMATO', 'SWIGGY', 'ONDC', 'MANUAL'] },
    externalOrderId: { type: String, index: true },
    deliveryPartner: {
      name: { type: String },
      phone: { type: String },
    },
    estimatedDeliveryTime: { type: Date },
    commissionEstimated: { type: Number, default: 0 },
    requestedCouponCode: { type: String },
    requestedVoucherCode: { type: String },
    walletPaidINR: { type: Number, default: 0 },
    walletHoldAmountINR: { type: Number, default: 0 },
    paymentGateway: { type: String, enum: ['RAZORPAY', 'STRIPE'] },
    razorpayOrderId: { type: String, index: true, sparse: true },
    razorpayPaymentId: { type: String, index: true, sparse: true },
    stripeSessionId: { type: String, index: true, sparse: true },
    stripePaymentIntentId: { type: String, index: true, sparse: true },
  },
  { timestamps: true }
);

OrderSchema.index({ restaurantId: 1, createdAt: -1 });
OrderSchema.index({ restaurantId: 1, status: 1, createdAt: -1 });
OrderSchema.index({ restaurantId: 1, branchId: 1, status: 1, createdAt: -1 });
OrderSchema.index({ restaurantId: 1, customerPhone: 1, status: 1 });
OrderSchema.index({ restaurantId: 1, customerPhone: 1, createdAt: -1 });

export const Order = mongoose.model<IOrder>('Order', OrderSchema);
