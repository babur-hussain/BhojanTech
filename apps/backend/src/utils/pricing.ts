import mongoose from 'mongoose';
import { MenuItem } from '../models/MenuItem';
import { RetailItem } from '../models/RetailItem';
import { AuthRequest } from '../middleware/auth.middleware';
import { Permission } from '@restaurant/types';
import { AppError } from './AppError';

const PLACEHOLDER_ID = '000000000000000000000000';

function normalizeTaxRate(val: unknown): number {
  const n = Number(val);
  if (!Number.isFinite(n) || n < 0 || n > 100) return 0;
  return +n.toFixed(3);
}

export interface ResolvedLineItem {
  _id: mongoose.Types.ObjectId;
  menuItemId?: mongoose.Types.ObjectId;
  retailItemId?: mongoose.Types.ObjectId;
  isRetailItem?: boolean;
  name: string;
  hindiName?: string;
  variantName?: string;
  quantity: number;
  priceAtOrderTime: number;
  gstSlab: number;
  notes?: string;
  sentToKitchen?: boolean;
}

/**
 * Authoritatively resolve MenuItem and RetailItem prices & GST slabs from MongoDB.
 * Never trusts client-supplied prices for catalog items.
 */
export async function resolveCatalogItems(
  restaurantId: string,
  branchId: string | undefined,
  rawItems: any[],
  options: { allowCustomItems?: boolean; defaultSentToKitchen?: boolean } = {}
): Promise<ResolvedLineItem[]> {
  const { allowCustomItems = false, defaultSentToKitchen = false } = options;

  const menuIds: string[] = [];
  const retailIds: string[] = [];

  for (const item of rawItems) {
    const rId = item.retailItemId || (item.isRetailItem ? item._id : undefined);
    if (rId && mongoose.Types.ObjectId.isValid(rId)) {
      retailIds.push(rId.toString());
      continue;
    }
    if (
      item.menuItemId &&
      item.menuItemId.toString() !== PLACEHOLDER_ID &&
      mongoose.Types.ObjectId.isValid(item.menuItemId)
    ) {
      menuIds.push(item.menuItemId.toString());
    }
  }

  const [menuDocs, retailDocs] = await Promise.all([
    menuIds.length > 0 ? MenuItem.find({ _id: { $in: menuIds }, restaurantId }).lean() : Promise.resolve([]),
    retailIds.length > 0 ? RetailItem.find({ _id: { $in: retailIds }, restaurantId }).lean() : Promise.resolve([]),
  ]);

  const menuMap = new Map(menuDocs.map((m: any) => [m._id.toString(), m]));
  const retailMap = new Map(retailDocs.map((r: any) => [r._id.toString(), r]));

  const resolved: ResolvedLineItem[] = [];

  for (const raw of rawItems) {
    const qty = Math.floor(Number(raw.quantity ?? 1));
    if (!Number.isFinite(qty) || qty < 1 || qty > 100) {
      throw new AppError(`Invalid quantity for item ${raw.name || 'item'}`, 400, 'INVALID_QUANTITY');
    }

    const rId = (raw.retailItemId || (raw.isRetailItem ? raw._id : undefined))?.toString();
    if (rId && mongoose.Types.ObjectId.isValid(rId)) {
      const rDoc: any = retailMap.get(rId);
      if (!rDoc) {
        throw new AppError(`Retail item not found: ${raw.name || rId}`, 404, 'ITEM_NOT_FOUND');
      }
      resolved.push({
        _id: new mongoose.Types.ObjectId(),
        retailItemId: rDoc._id,
        isRetailItem: true,
        name: rDoc.name,
        quantity: qty,
        priceAtOrderTime: Number(rDoc.priceINR),
        gstSlab: normalizeTaxRate(rDoc.gstSlab),
        notes: typeof raw.notes === 'string' ? raw.notes.slice(0, 500) : undefined,
        sentToKitchen: raw.sentToKitchen ?? defaultSentToKitchen,
      });
      continue;
    }

    const mId = raw.menuItemId?.toString();
    if (mId && mId !== PLACEHOLDER_ID && mongoose.Types.ObjectId.isValid(mId)) {
      const mDoc: any = menuMap.get(mId);
      if (!mDoc) {
        throw new AppError(`Menu item not found: ${raw.name || mId}`, 404, 'ITEM_NOT_FOUND');
      }

      const variants = Array.isArray(mDoc.variants) ? mDoc.variants : [];
      const variant =
        variants.find((v: any) => v.name === raw.variantName) || variants[0];
      if (!variant) {
        throw new AppError(`Menu item has no price variant: ${mDoc.name}`, 400, 'INVALID_MENU_ITEM');
      }

      let unitPrice = variant.specialPriceINR ?? variant.priceINR;
      if (branchId && Array.isArray(mDoc.branchOverrides)) {
        const override = mDoc.branchOverrides.find(
          (bo: any) => bo.branchId?.toString() === branchId.toString()
        );
        if (override && typeof override.priceOverride === 'number' && !raw.variantName) {
          unitPrice = override.priceOverride;
        }
      }

      resolved.push({
        _id: new mongoose.Types.ObjectId(),
        menuItemId: mDoc._id,
        name: mDoc.name,
        hindiName: mDoc.hindiName,
        variantName: variant.name,
        quantity: qty,
        priceAtOrderTime: Number(unitPrice),
        gstSlab: normalizeTaxRate(mDoc.gstSlab),
        notes: typeof raw.notes === 'string' ? raw.notes.slice(0, 500) : undefined,
        sentToKitchen: raw.sentToKitchen ?? defaultSentToKitchen,
      });
      continue;
    }

    // Ad-hoc custom item (no real menuItemId / retailItemId)
    if (!allowCustomItems) {
      throw new AppError(`Unknown menu item: ${raw.name || 'item'}`, 400, 'INVALID_MENU_ITEM');
    }
    const customPrice = Number(raw.priceAtOrderTime);
    if (!Number.isFinite(customPrice) || customPrice < 0 || customPrice > 1_000_000) {
      throw new AppError(`Invalid custom item price for ${raw.name || 'item'}`, 400, 'INVALID_PRICE');
    }
    const customGst = Number(raw.gstSlab ?? 0);
    if (!Number.isFinite(customGst) || customGst < 0 || customGst > 100) {
      throw new AppError(`Invalid tax rate (${customGst})`, 400, 'INVALID_GST');
    }
    resolved.push({
      _id: new mongoose.Types.ObjectId(),
      menuItemId: new mongoose.Types.ObjectId(PLACEHOLDER_ID),
      name: String(raw.name || 'Custom Item').slice(0, 200),
      variantName: raw.variantName,
      quantity: qty,
      priceAtOrderTime: +customPrice.toFixed(2),
      gstSlab: +customGst.toFixed(3),
      notes: typeof raw.notes === 'string' ? raw.notes.slice(0, 500) : undefined,
      sentToKitchen: raw.sentToKitchen ?? defaultSentToKitchen,
    });
  }

  return resolved;
}

export function userHasPermission(req: AuthRequest, permission: Permission): boolean {
  const user = req.user;
  if (!user) return false;
  if (user.role === 'SUPER_OWNER' || user.role === 'OWNER') return true;
  return Array.isArray(user.permissions) && user.permissions.includes(permission);
}

export function validateManualDiscount(
  req: AuthRequest,
  discount: { type?: 'FLAT' | 'PERCENT'; value?: number } | undefined,
  subtotal: number
): number {
  if (!discount || !discount.value || Number(discount.value) === 0) return 0;

  if (!userHasPermission(req, Permission.APPLY_DISCOUNT)) {
    throw new AppError('Forbidden: APPLY_DISCOUNT permission required to apply discounts', 403, 'FORBIDDEN');
  }

  const val = Number(discount.value);
  if (!Number.isFinite(val) || val < 0) {
    throw new AppError('Discount value must be non-negative', 400, 'INVALID_DISCOUNT');
  }

  if (discount.type === 'PERCENT') {
    if (val > 100) {
      throw new AppError('Percentage discount cannot exceed 100%', 400, 'INVALID_DISCOUNT');
    }
    return +(subtotal * (val / 100)).toFixed(2);
  }

  if (val > subtotal) {
    throw new AppError('Flat discount cannot exceed order subtotal', 400, 'INVALID_DISCOUNT');
  }
  return +val.toFixed(2);
}
