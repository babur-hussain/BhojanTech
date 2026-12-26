import mongoose, { Schema, Document } from 'mongoose';

export interface IPrintTerminal extends Document {
  restaurantId: mongoose.Types.ObjectId;
  branchId: mongoose.Types.ObjectId;
  terminalId: string;
  terminalLabel: string;
  printerName: string;
  pairCode: string;
  pairNonce: string;
  pairingEnabled: boolean;
  isActive: boolean;
  qzConnected: boolean;
  availablePrinters: string[];
  isOnline: boolean;
  lastSeenAt: Date;
  createdByUserId?: mongoose.Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

const PrintTerminalSchema = new Schema<IPrintTerminal>(
  {
    restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true, index: true },
    branchId: { type: Schema.Types.ObjectId, ref: 'Branch', required: true, index: true },
    terminalId: { type: String, required: true, maxlength: 100 },
    terminalLabel: { type: String, required: true, default: 'Counter Computer', maxlength: 60 },
    printerName: { type: String, default: '', maxlength: 180 },
    pairCode: { type: String, required: true, maxlength: 12 },
    pairNonce: { type: String, required: true, default: '' },
    pairingEnabled: { type: Boolean, default: true },
    isActive: { type: Boolean, default: true, index: true },
    qzConnected: { type: Boolean, default: false },
    availablePrinters: { type: [String], default: [] },
    isOnline: { type: Boolean, default: false, index: true },
    lastSeenAt: { type: Date, default: Date.now },
    createdByUserId: { type: Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true }
);

PrintTerminalSchema.index({ restaurantId: 1, terminalId: 1 }, { unique: true });
PrintTerminalSchema.index({ pairCode: 1 }, { unique: true });
PrintTerminalSchema.index({ restaurantId: 1, branchId: 1, isActive: 1 });

export const PrintTerminal =
  mongoose.models.PrintTerminal ||
  mongoose.model<IPrintTerminal>('PrintTerminal', PrintTerminalSchema);

export interface IPrintPairing extends Document {
  restaurantId: mongoose.Types.ObjectId;
  branchId: mongoose.Types.ObjectId;
  terminalDocId: mongoose.Types.ObjectId;
  terminalId: string;
  printerName: string;
  userId: mongoose.Types.ObjectId;
  userName: string;
  userRole: string;
  mobileDeviceId: string;
  deviceLabel: string;
  isActive: boolean;
  pairedAt: Date;
  lastPrintAt?: Date;
  revokedAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

const PrintPairingSchema = new Schema<IPrintPairing>(
  {
    restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true, index: true },
    branchId: { type: Schema.Types.ObjectId, ref: 'Branch', required: true, index: true },
    terminalDocId: { type: Schema.Types.ObjectId, ref: 'PrintTerminal', required: true, index: true },
    terminalId: { type: String, required: true, maxlength: 100 },
    printerName: { type: String, required: true, maxlength: 180 },
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    userName: { type: String, required: true, maxlength: 120 },
    userRole: { type: String, default: '', maxlength: 40 },
    mobileDeviceId: { type: String, required: true, maxlength: 100 },
    deviceLabel: { type: String, default: 'Mobile App', maxlength: 80 },
    isActive: { type: Boolean, default: true, index: true },
    pairedAt: { type: Date, default: Date.now },
    lastPrintAt: { type: Date },
    revokedAt: { type: Date },
  },
  { timestamps: true }
);

PrintPairingSchema.index({ restaurantId: 1, userId: 1, mobileDeviceId: 1, isActive: 1 });
PrintPairingSchema.index({ terminalDocId: 1, isActive: 1 });

export const PrintPairing =
  mongoose.models.PrintPairing ||
  mongoose.model<IPrintPairing>('PrintPairing', PrintPairingSchema);

export type PrintJobStatus = 'DISPATCHED' | 'PRINTING' | 'COMPLETED' | 'FAILED';

export interface IPrintJob extends Document {
  restaurantId: mongoose.Types.ObjectId;
  branchId: mongoose.Types.ObjectId;
  invoiceId: mongoose.Types.ObjectId;
  invoiceNumber: string;
  terminalDocId: mongoose.Types.ObjectId;
  terminalId: string;
  printerName: string;
  pairingId: mongoose.Types.ObjectId;
  requestedByUserId: mongoose.Types.ObjectId;
  requestedByName: string;
  mobileDeviceId: string;
  idempotencyKey: string;
  status: PrintJobStatus;
  claimedBySocketId?: string;
  claimedAt?: Date;
  completedAt?: Date;
  errorMessage?: string;
  createdAt: Date;
  updatedAt: Date;
}

const PrintJobSchema = new Schema<IPrintJob>(
  {
    restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true, index: true },
    branchId: { type: Schema.Types.ObjectId, ref: 'Branch', required: true, index: true },
    invoiceId: { type: Schema.Types.ObjectId, ref: 'Invoice', required: true, index: true },
    invoiceNumber: { type: String, required: true, maxlength: 64 },
    terminalDocId: { type: Schema.Types.ObjectId, ref: 'PrintTerminal', required: true, index: true },
    terminalId: { type: String, required: true, maxlength: 100 },
    printerName: { type: String, required: true, maxlength: 180 },
    pairingId: { type: Schema.Types.ObjectId, ref: 'PrintPairing', required: true, index: true },
    requestedByUserId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    requestedByName: { type: String, default: 'Staff', maxlength: 120 },
    mobileDeviceId: { type: String, required: true, maxlength: 100 },
    idempotencyKey: { type: String, required: true, maxlength: 120 },
    status: {
      type: String,
      enum: ['DISPATCHED', 'PRINTING', 'COMPLETED', 'FAILED'],
      default: 'DISPATCHED',
      index: true,
    },
    claimedBySocketId: { type: String, maxlength: 100 },
    claimedAt: { type: Date },
    completedAt: { type: Date },
    errorMessage: { type: String, maxlength: 300 },
  },
  { timestamps: true }
);

PrintJobSchema.index({ restaurantId: 1, idempotencyKey: 1 }, { unique: true });
PrintJobSchema.index({ terminalDocId: 1, createdAt: -1 });
PrintJobSchema.index({ createdAt: 1 }, { expireAfterSeconds: 30 * 24 * 3600 });

export const PrintJob =
  mongoose.models.PrintJob ||
  mongoose.model<IPrintJob>('PrintJob', PrintJobSchema);
