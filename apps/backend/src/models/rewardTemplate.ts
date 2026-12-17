import mongoose, { Schema } from 'mongoose';

export type RewardTemplateKind = 'FREE_ITEM' | 'FLAT' | 'PERCENT';

export interface IRewardTemplate {
  name?: string;
  kind: RewardTemplateKind;
  freeItem?: {
    menuItemId?: mongoose.Types.ObjectId | string;
    name?: string;
    quantity: number;
  };
  value: number;
  maxDiscountINR?: number | null;
  applicability?: {
    categoryIds?: Array<mongoose.Types.ObjectId | string>;
    menuItemIds?: Array<mongoose.Types.ObjectId | string>;
  };
  conditions?: {
    minBillINR?: number | null;
    orderTypes?: Array<'DINE_IN' | 'TAKEAWAY' | 'DELIVERY'>;
    channels?: Array<'POS' | 'ONLINE' | 'QR'>;
    daysOfWeek?: number[];
    timeFrom?: string;
    timeTo?: string;
  };
}

export function buildRewardTemplateSchemaFields(includeName = false) {
  return {
    ...(includeName ? { name: { type: String } } : {}),
    kind: { type: String, enum: ['FREE_ITEM', 'FLAT', 'PERCENT'], required: true },
    freeItem: {
      menuItemId: { type: Schema.Types.ObjectId, ref: 'MenuItem' },
      name: { type: String },
      quantity: { type: Number, default: 1, min: 1 },
    },
    value: { type: Number, default: 0, min: 0 },
    maxDiscountINR: { type: Number, default: null },
    applicability: {
      categoryIds: [{ type: Schema.Types.ObjectId, ref: 'MenuCategory' }],
      menuItemIds: [{ type: Schema.Types.ObjectId, ref: 'MenuItem' }],
    },
    conditions: {
      minBillINR: { type: Number, default: null },
      orderTypes: [{ type: String, enum: ['DINE_IN', 'TAKEAWAY', 'DELIVERY'] }],
      channels: [{ type: String, enum: ['POS', 'ONLINE', 'QR'] }],
      daysOfWeek: [{ type: Number, min: 0, max: 6 }],
      timeFrom: { type: String },
      timeTo: { type: String },
    },
  };
}
