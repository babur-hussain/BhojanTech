import { Response } from 'express';
import mongoose from 'mongoose';
import { Permission } from '@restaurant/types';
import { AuthRequest } from '../middleware/auth.middleware';
import { AuditLog } from '../models/AuditLog';
import { Customer } from '../models/Customer';
import { LoyaltySettings } from '../models/LoyaltySettings';
import { AppError } from '../utils/AppError';
import { resolveBranchActivityRefs, resolveScopedBranchFilter } from '../utils/branchScope';
import { User } from '../models/User';
import {
  acknowledgeAiConsent,
  generateTemplateCopyDrafts,
  generateWeeklyAiSummary,
  getLatestWeeklyAiSummary,
} from '../services/insights/ai';
import {
  getStaffActivity,
  listAlertsForRestaurant,
  reviewAlert,
  scanAnomaliesForRestaurant,
} from '../services/insights/anomalies';
import { getCustomerInsightsAndSuggestions } from '../services/insights/customerInsights';
import {
  exportInsightsCustomersCsv,
  getInsightsBranches,
  getInsightsCohorts,
  getInsightsCustomers,
  getInsightsOffers,
  getInsightsOverview,
  getInsightsSegments,
  getInsightsTiers,
  resolveInsightsScope,
} from '../services/insights/queries';
import { rebuildSnapshots } from '../services/insights/snapshots';

function handleInsightsError(res: Response, err: any) {
  if (err instanceof AppError || err?.isOperational) {
    return res.status(err.statusCode || 400).json({
      error: err.message,
      ...(err.errorCode ? { errorCode: err.errorCode } : {}),
    });
  }
  const msg = err?.message || 'Insights query failed';
  if (/Invalid date range|cannot exceed/i.test(msg)) {
    return res.status(400).json({ error: msg });
  }
  console.error('[Insights] Error:', err);
  return res.status(500).json({ error: 'Server error' });
}

function hasPermission(req: AuthRequest, perm: Permission): boolean {
  if (!req.user) return false;
  if (req.user.role === 'SUPER_OWNER' || req.user.role === 'OWNER') return true;
  return Boolean(req.user.permissions?.includes(perm));
}

async function assertInsightsEnabled(restaurantId: string): Promise<void> {
  const settings = await LoyaltySettings.findOne({ restaurantId }).select('insightsEnabled').lean();
  if (settings?.insightsEnabled === false) {
    throw new AppError('Insights module is currently disabled', 400, 'INSIGHTS_DISABLED');
  }
}

export const overview = async (req: AuthRequest, res: Response) => {
  try {
    await resolveScopedBranchFilter(req);
    const scope = resolveInsightsScope(req);
    await assertInsightsEnabled(scope.restaurantId);
    const data = await getInsightsOverview(scope, req.query);
    return res.json(data);
  } catch (err) {
    return handleInsightsError(res, err);
  }
};

export const cohorts = async (req: AuthRequest, res: Response) => {
  try {
    await resolveScopedBranchFilter(req);
    const scope = resolveInsightsScope(req);
    await assertInsightsEnabled(scope.restaurantId);
    const data = await getInsightsCohorts(scope, req.query);
    return res.json(data);
  } catch (err) {
    return handleInsightsError(res, err);
  }
};

export const segments = async (req: AuthRequest, res: Response) => {
  try {
    await resolveScopedBranchFilter(req);
    const scope = resolveInsightsScope(req);
    await assertInsightsEnabled(scope.restaurantId);
    const data = await getInsightsSegments(scope);
    return res.json(data);
  } catch (err) {
    return handleInsightsError(res, err);
  }
};

export const customers = async (req: AuthRequest, res: Response) => {
  try {
    await resolveScopedBranchFilter(req);
    const scope = resolveInsightsScope(req);
    await assertInsightsEnabled(scope.restaurantId);
    const includeUnmasked = hasPermission(req, Permission.ANALYTICS_EXPORT);
    const data = await getInsightsCustomers(scope, req.query, includeUnmasked);
    return res.json(data);
  } catch (err) {
    return handleInsightsError(res, err);
  }
};

export const exportCustomersCsv = async (req: AuthRequest, res: Response) => {
  try {
    await resolveScopedBranchFilter(req);
    const scope = resolveInsightsScope(req);
    const result = await exportInsightsCustomersCsv(scope, req.query);

    await AuditLog.create({
      restaurantId: scope.rid,
      actorUserId: new mongoose.Types.ObjectId(req.user!.userId),
      action: 'ANALYTICS_CSV_EXPORT',
      targetType: 'CUSTOMER_INSIGHTS',
      metadata: {
        filters: result.filters,
        branchScope: scope.branchScopeKey,
        rowCount: result.rowCount,
      },
      at: new Date(),
    });

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="customer-insights.csv"');
    return res.status(200).send(result.csv);
  } catch (err) {
    return handleInsightsError(res, err);
  }
};

export const customerDetailInsights = async (req: AuthRequest, res: Response) => {
  try {
    const { customerId } = req.params;
    const restaurantId = String(req.user!.restaurantId);
    if (!mongoose.Types.ObjectId.isValid(customerId)) {
      return res.status(400).json({ error: 'Invalid customerId' });
    }
    const exists = await Customer.exists({ _id: customerId, restaurantId });
    if (!exists) {
      return res.status(404).json({ error: 'Customer not found' });
    }
    const data = await getCustomerInsightsAndSuggestions({ restaurantId, customerId });
    return res.json(data);
  } catch (err) {
    return handleInsightsError(res, err);
  }
};

export const tiers = async (req: AuthRequest, res: Response) => {
  try {
    await resolveScopedBranchFilter(req);
    const scope = resolveInsightsScope(req);
    await assertInsightsEnabled(scope.restaurantId);
    const data = await getInsightsTiers(scope, req.query);
    return res.json(data);
  } catch (err) {
    return handleInsightsError(res, err);
  }
};

export const branches = async (req: AuthRequest, res: Response) => {
  try {
    await resolveScopedBranchFilter(req);
    const scope = resolveInsightsScope(req);
    await assertInsightsEnabled(scope.restaurantId);
    const data = await getInsightsBranches(scope, req.query);
    return res.json(data);
  } catch (err) {
    return handleInsightsError(res, err);
  }
};

export const offers = async (req: AuthRequest, res: Response) => {
  try {
    await resolveScopedBranchFilter(req);
    const scope = resolveInsightsScope(req);
    await assertInsightsEnabled(scope.restaurantId);
    const data = await getInsightsOffers(scope, req.query);
    return res.json(data);
  } catch (err) {
    return handleInsightsError(res, err);
  }
};

export const rebuildSnapshotsController = async (req: AuthRequest, res: Response) => {
  try {
    const restaurantId = String(req.user!.restaurantId);
    const { from, to } = req.body || {};
    if (!from || !to) {
      return res.status(400).json({ error: 'from and to (YYYY-MM-DD) are required' });
    }
    const result = await rebuildSnapshots({ restaurantId, from: String(from), to: String(to) });
    return res.json(result);
  } catch (err) {
    return handleInsightsError(res, err);
  }
};

// ─── Alerts & Staff Activity ─────────────────────────────────────────────────

export const listAlerts = async (req: AuthRequest, res: Response) => {
  try {
    const scope = await resolveScopedBranchFilter(req);
    const restaurantId = scope.restaurantId;
    const status = typeof req.query.status === 'string' ? (req.query.status as any) : undefined;
    const subjectType = typeof req.query.subjectType === 'string' ? (req.query.subjectType as any) : undefined;
    const cursor = typeof req.query.cursor === 'string' ? req.query.cursor : undefined;
    const limit = req.query.limit ? Number(req.query.limit) : undefined;

    let allowedSubjectIds: string[] | undefined;
    if (scope.isScoped && scope.branchIds !== null) {
      const refs = await resolveBranchActivityRefs(scope);
      const branchIdStrings = scope.branchIds.map((b) => b.toString());
      const staffDocs = await User.find({
        restaurantId,
        $or: [
          { branchId: { $in: scope.branchIds } },
          { accessibleBranches: { $in: scope.branchIds } },
        ],
      })
        .select('_id')
        .lean();
      allowedSubjectIds = [
        ...branchIdStrings,
        ...staffDocs.map((u: any) => u._id.toString()),
        ...(refs?.customerIds.map((c) => c.toString()) || []),
      ];
    }

    const data = await listAlertsForRestaurant({
      restaurantId,
      status,
      subjectType,
      cursor,
      limit,
      allowedSubjectIds,
    });
    return res.json(data);
  } catch (err) {
    return handleInsightsError(res, err);
  }
};

export const scanAlerts = async (req: AuthRequest, res: Response) => {
  try {
    const restaurantId = String(req.user!.restaurantId);
    const result = await scanAnomaliesForRestaurant({ restaurantId });
    return res.json(result);
  } catch (err) {
    return handleInsightsError(res, err);
  }
};

export const updateAlertStatus = async (req: AuthRequest, res: Response) => {
  try {
    const { id } = req.params;
    const restaurantId = String(req.user!.restaurantId);
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ error: 'Invalid alert id' });
    }
    const { status, note } = req.body || {};
    if (!['ACKNOWLEDGED', 'DISMISSED', 'CONFIRMED'].includes(status)) {
      return res.status(400).json({ error: 'status must be ACKNOWLEDGED, DISMISSED, or CONFIRMED' });
    }
    const alert = await reviewAlert({
      restaurantId,
      alertId: id,
      status,
      actorUserId: req.user!.userId,
      note: typeof note === 'string' ? note.trim().slice(0, 500) : undefined,
    });
    if (!alert) {
      return res.status(404).json({ error: 'Alert not found' });
    }
    return res.json({ alert });
  } catch (err) {
    return handleInsightsError(res, err);
  }
};

export const staffActivity = async (req: AuthRequest, res: Response) => {
  try {
    await resolveScopedBranchFilter(req);
    const scope = resolveInsightsScope(req);
    const data = await getStaffActivity(scope, req.query);
    return res.json(data);
  } catch (err) {
    return handleInsightsError(res, err);
  }
};

// ─── Optional AI Endpoints ───────────────────────────────────────────────────

export const getAiSummary = async (req: AuthRequest, res: Response) => {
  try {
    const scope = resolveInsightsScope(req);
    const data = await getLatestWeeklyAiSummary(scope);
    return res.json(data);
  } catch (err) {
    // Non-fatal on page load
    return res.json({ available: false, error: 'AI summary unavailable', latest: null, metricValues: {} });
  }
};

export const generateAiSummary = async (req: AuthRequest, res: Response) => {
  try {
    const scope = resolveInsightsScope(req);
    const { from, to } = req.body || {};
    const result = await generateWeeklyAiSummary({
      scope,
      actorUserId: req.user!.userId,
      source: 'ON_DEMAND',
      ...(typeof from === 'string' ? { from } : {}),
      ...(typeof to === 'string' ? { to } : {}),
    });
    return res.json(result);
  } catch (err) {
    return handleInsightsError(res, err);
  }
};

export const acknowledgeAiConsentController = async (req: AuthRequest, res: Response) => {
  try {
    const restaurantId = String(req.user!.restaurantId);
    const { enable } = req.body || {};
    const settings = await acknowledgeAiConsent({
      restaurantId,
      actorUserId: req.user!.userId,
      enable: enable !== undefined ? Boolean(enable) : true,
    });
    return res.json({ settings });
  } catch (err) {
    return handleInsightsError(res, err);
  }
};

export const copyAssistant = async (req: AuthRequest, res: Response) => {
  try {
    const restaurantId = String(req.user!.restaurantId);
    const result = await generateTemplateCopyDrafts({ restaurantId, input: req.body });
    return res.json(result);
  } catch (err) {
    return handleInsightsError(res, err);
  }
};
