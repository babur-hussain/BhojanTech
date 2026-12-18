import mongoose, { Document, Schema } from 'mongoose';

export interface IStampEntry extends Document {
  restaurantId: mongoose.Types.ObjectId;
  cardId: mongoose.Types.ObjectId;
  programId: mongoose.Types.ObjectId;
  customerId: mongoose.Types.ObjectId;
  orderId: mongoose.Types.ObjectId;
  count: number;
  at: Date;
  reversedAt?: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

const StampEntrySchema: Schema = new Schema(
  {
    restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true },
    cardId: { type: Schema.Types.ObjectId, ref: 'StampCard', required: true },
    programId: { type: Schema.Types.ObjectId, ref: 'StampProgram', required: true },
    customerId: { type: Schema.Types.ObjectId, ref: 'Customer', required: true },
    orderId: { type: Schema.Types.ObjectId, ref: 'Order', required: true },
    count: { type: Number, required: true, min: 1 },
    at: { type: Date, required: true, default: Date.now },
    reversedAt: { type: Date, default: null },
  },
  { timestamps: true }
);

StampEntrySchema.index({ programId: 1, orderId: 1 }, { unique: true });
StampEntrySchema.index({ cardId: 1, at: -1 });
StampEntrySchema.index({ restaurantId: 1, customerId: 1, programId: 1, at: -1 });
StampEntrySchema.index({ restaurantId: 1, at: -1 });
StampEntrySchema.index({ restaurantId: 1, orderId: 1 });

export const StampEntry = mongoose.model<IStampEntry>('StampEntry', StampEntrySchema);
