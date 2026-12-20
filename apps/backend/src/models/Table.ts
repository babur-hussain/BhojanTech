import mongoose, { Schema, Document } from 'mongoose';

export interface ITable extends Document {
  restaurantId: mongoose.Types.ObjectId;
  branchId: mongoose.Types.ObjectId;
  number: string;
  section?: string;
  capacity: number;
  status: 'AVAILABLE' | 'OCCUPIED' | 'RESERVED';
  currentOrderId?: mongoose.Types.ObjectId;
  seatedAt?: Date;
  qrVersion?: number;
}

const TableSchema: Schema = new Schema(
  {
    restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true, index: true },
    branchId: { type: Schema.Types.ObjectId, ref: 'Branch', required: false, index: true },
    number: { type: String, required: true },
    section: { type: String, default: 'Main Hall' },
    capacity: { type: Number, required: true, default: 4 },
    status: { type: String, enum: ['AVAILABLE', 'OCCUPIED', 'RESERVED'], default: 'AVAILABLE' },
    currentOrderId: { type: Schema.Types.ObjectId, ref: 'Order' },
    seatedAt: { type: Date },
    qrVersion: { type: Number, default: 1 },
  },
  { timestamps: true }
);

export const Table = mongoose.model<ITable>('Table', TableSchema);
