import mongoose from 'mongoose';
import { AuthRequest } from '../middleware/auth.middleware';
import { Branch } from '../models/Branch';
import { Customer, decryptCustomerList, withEncryptedPhoneSelect } from '../models/Customer';
import { Invoice } from '../models/Invoice';
import { Order } from '../models/Order';
import { WalletTopup } from '../models/WalletTopup';
import { AppError } from './AppError';

export interface ScopedBranchFilter {
  restaurantId: string;
  rid: mongoose.Types.ObjectId;
  /** null = all branches in the restaurant; array = restricted to these branch ObjectIds */
  branchIds: mongoose.Types.ObjectId[] | null;
  singleBranchId: mongoose.Types.ObjectId | null;
  isScoped: boolean;
  branchScopeKey: string;
}

export interface BranchActivityRefs {
  branchMatch: mongoose.Types.ObjectId | { $in: mongoose.Types.ObjectId[] };
  orderIds: mongoose.Types.ObjectId[];
  invoiceIds: mongoose.Types.ObjectId[];
  customerIds: mongoose.Types.ObjectId[];
}

/**
 * Resolves and strictly enforces branch scope from query.branchId / _b / x-branch-id
 * against the caller's role and allowed branches.
 * Throws 400 on malformed ObjectId and 403 on cross-restaurant or unauthorized branch access.
 */
export async function resolveScopedBranchFilter(req: AuthRequest): Promise<ScopedBranchFilter> {
  const restaurantId = String(req.user!.restaurantId || '');
  const rid = new mongoose.Types.ObjectId(restaurantId);
  const role = req.user!.role;

  const explicitQueryBranch =
    typeof req.query.branchId === 'string' ? req.query.branchId.trim() : '';
  const isExplicitAll =
    explicitQueryBranch.toLowerCase() === 'all';

  const rawRequested = isExplicitAll
    ? ''
    : explicitQueryBranch ||
      (typeof req.query._b === 'string' ? req.query._b.trim() : '') ||
      (typeof req.headers['x-branch-id'] === 'string' ? req.headers['x-branch-id'].trim() : '');

  const isSpecific = Boolean(
    rawRequested &&
      rawRequested.toLowerCase() !== 'all' &&
      rawRequested.toLowerCase() !== 'null'
  );

  if (isSpecific && !mongoose.Types.ObjectId.isValid(rawRequested)) {
    throw new AppError('Invalid branchId', 400, 'INVALID_BRANCH_ID');
  }

  if (role === 'SUPER_OWNER' || role === 'OWNER') {
    if (isSpecific) {
      const exists = await Branch.exists({ _id: rawRequested, restaurantId });
      if (!exists) {
        throw new AppError('Forbidden: Branch does not belong to your restaurant', 403, 'BRANCH_FORBIDDEN');
      }
      const oid = new mongoose.Types.ObjectId(rawRequested);
      return {
        restaurantId,
        rid,
        branchIds: [oid],
        singleBranchId: oid,
        isScoped: true,
        branchScopeKey: oid.toString(),
      };
    }
    return {
      restaurantId,
      rid,
      branchIds: null,
      singleBranchId: null,
      isScoped: false,
      branchScopeKey: 'all',
    };
  }

  if (role === 'BRANCH_MANAGER') {
    const allowedStrings = (req.user!.accessibleBranches || []).map(String);
    if (allowedStrings.length === 0 && req.user!.branchId) {
      allowedStrings.push(String(req.user!.branchId));
    }
    const uniqueAllowed = Array.from(new Set(allowedStrings)).filter((id) =>
      mongoose.Types.ObjectId.isValid(id)
    );

    if (isSpecific) {
      if (!uniqueAllowed.includes(rawRequested)) {
        throw new AppError('Forbidden: Access to branch denied', 403, 'BRANCH_FORBIDDEN');
      }
      const oid = new mongoose.Types.ObjectId(rawRequested);
      return {
        restaurantId,
        rid,
        branchIds: [oid],
        singleBranchId: oid,
        isScoped: true,
        branchScopeKey: oid.toString(),
      };
    }

    const oids = uniqueAllowed.map((id) => new mongoose.Types.ObjectId(id));
    return {
      restaurantId,
      rid,
      branchIds: oids,
      singleBranchId: oids.length === 1 ? oids[0] : null,
      isScoped: true,
      branchScopeKey: oids.map((b) => b.toString()).sort().join(',') || 'none',
    };
  }

  // Other roles (MANAGER, ACCOUNTANT, WAITER, KITCHEN_STAFF)
  const assignedBranch = req.user!.branchId ? String(req.user!.branchId) : '';
  if (assignedBranch) {
    if (isSpecific && rawRequested !== assignedBranch) {
      throw new AppError('Forbidden: Access to branch denied', 403, 'BRANCH_FORBIDDEN');
    }
    const oid = new mongoose.Types.ObjectId(assignedBranch);
    return {
      restaurantId,
      rid,
      branchIds: [oid],
      singleBranchId: oid,
      isScoped: true,
      branchScopeKey: oid.toString(),
    };
  }

  // Restaurant-level MANAGER / ACCOUNTANT without a single branchId assignment
  if (role === 'MANAGER' || role === 'ACCOUNTANT') {
    if (isSpecific) {
      const exists = await Branch.exists({ _id: rawRequested, restaurantId });
      if (!exists) {
        throw new AppError('Forbidden: Branch does not belong to your restaurant', 403, 'BRANCH_FORBIDDEN');
      }
      const oid = new mongoose.Types.ObjectId(rawRequested);
      return {
        restaurantId,
        rid,
        branchIds: [oid],
        singleBranchId: oid,
        isScoped: true,
        branchScopeKey: oid.toString(),
      };
    }
    return {
      restaurantId,
      rid,
      branchIds: null,
      singleBranchId: null,
      isScoped: false,
      branchScopeKey: 'all',
    };
  }

  // Unassigned operational staff sees no branch records
  if (isSpecific) {
    throw new AppError('Forbidden: Access to branch denied', 403, 'BRANCH_FORBIDDEN');
  }
  return {
    restaurantId,
    rid,
    branchIds: [],
    singleBranchId: null,
    isScoped: true,
    branchScopeKey: 'none',
  };
}

/**
 * Resolves branch-linked Order IDs, Invoice IDs, and Customer IDs for models
 * that do not carry a direct branchId column.
 */
export async function resolveBranchActivityRefs(
  scope: ScopedBranchFilter
): Promise<BranchActivityRefs | null> {
  if (!scope.isScoped || scope.branchIds === null) return null;

  if (scope.branchIds.length === 0) {
    return {
      branchMatch: { $in: [] },
      orderIds: [],
      invoiceIds: [],
      customerIds: [],
    };
  }

  const branchMatch: mongoose.Types.ObjectId | { $in: mongoose.Types.ObjectId[] } =
    scope.branchIds.length === 1 ? scope.branchIds[0] : { $in: scope.branchIds };

  const [orders, invoices, topupCustIds] = await Promise.all([
    Order.find({ restaurantId: scope.rid, branchId: branchMatch })
      .select('_id customerPhone')
      .lean(),
    Invoice.find({ restaurantId: scope.rid, branchId: branchMatch })
      .select('_id orderId customerPhone')
      .lean(),
    WalletTopup.distinct('customerId', { restaurantId: scope.rid, branchId: branchMatch }),
  ]);

  const orderIdSet = new Set<string>();
  const invoiceIds: mongoose.Types.ObjectId[] = [];
  const phoneSet = new Set<string>();

  for (const o of orders as any[]) {
    if (o._id) orderIdSet.add(o._id.toString());
    if (o.customerPhone) phoneSet.add(String(o.customerPhone));
  }
  for (const inv of invoices as any[]) {
    if (inv._id) invoiceIds.push(inv._id);
    if (inv.orderId) orderIdSet.add(inv.orderId.toString());
    if (inv.customerPhone) phoneSet.add(String(inv.customerPhone));
  }

  const customerIdSet = new Set<string>(
    (topupCustIds as any[]).filter(Boolean).map((id) => id.toString())
  );

  if (phoneSet.size > 0) {
    const custs = decryptCustomerList(
      await Customer.find({ restaurantId: scope.rid })
        .select(withEncryptedPhoneSelect('_id phone'))
        .limit(50000)
    );
    for (const c of custs) {
      if (c.phone && phoneSet.has(c.phone)) {
        customerIdSet.add(c._id.toString());
      }
    }
  }

  return {
    branchMatch,
    orderIds: Array.from(orderIdSet).map((id) => new mongoose.Types.ObjectId(id)),
    invoiceIds,
    customerIds: Array.from(customerIdSet).map((id) => new mongoose.Types.ObjectId(id)),
  };
}
