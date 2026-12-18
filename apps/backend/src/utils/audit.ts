import mongoose from 'mongoose';
import { NextFunction, Request, Response } from 'express';
import { AuditLog } from '../models/AuditLog';
import { AuthRequest } from '../middleware/auth.middleware';

const PII_KEYS = new Set([
  'phone',
  'customerPhone',
  'phoneNumber',
  'purchaserPhone',
  'email',
  'otp',
  'dob',
  'code',
  'plaintextCode',
  'token',
  'password',
  'passwordHash',
  'pin',
]);

function scrubPiiMetadata(input: any, depth = 0): any {
  if (depth > 3 || input === null || input === undefined) return input;
  if (Array.isArray(input)) return input.slice(0, 20).map((x) => scrubPiiMetadata(x, depth + 1));
  if (typeof input === 'object' && !(input instanceof Date) && !(input instanceof mongoose.Types.ObjectId)) {
    const out: Record<string, any> = {};
    for (const [k, v] of Object.entries(input)) {
      if (PII_KEYS.has(k) || PII_KEYS.has(k.toLowerCase())) {
        out[k] = '[REDACTED]';
      } else {
        out[k] = scrubPiiMetadata(v, depth + 1);
      }
    }
    return out;
  }
  if (typeof input === 'string' && input.length > 300) {
    return input.slice(0, 300);
  }
  return input;
}

export async function writeAdminAuditLog(params: {
  restaurantId: string | mongoose.Types.ObjectId;
  actorUserId: string | mongoose.Types.ObjectId;
  action: string;
  targetType: string;
  targetId?: string | mongoose.Types.ObjectId;
  changedFields?: string[];
  metadata?: Record<string, any>;
  at?: Date;
}): Promise<void> {
  if (!mongoose.Types.ObjectId.isValid(String(params.restaurantId))) return;
  if (!mongoose.Types.ObjectId.isValid(String(params.actorUserId))) return;

  const rid = new mongoose.Types.ObjectId(String(params.restaurantId));
  const actor = new mongoose.Types.ObjectId(String(params.actorUserId));
  const targetObjId =
    params.targetId && mongoose.Types.ObjectId.isValid(String(params.targetId))
      ? new mongoose.Types.ObjectId(String(params.targetId))
      : undefined;

  const safeMeta = scrubPiiMetadata({
    ...(params.changedFields ? { changedFields: params.changedFields.slice(0, 50) } : {}),
    ...(params.metadata || {}),
  });

  await AuditLog.create({
    restaurantId: rid,
    actorUserId: actor,
    action: params.action,
    targetType: params.targetType,
    ...(targetObjId ? { targetId: targetObjId } : {}),
    metadata: safeMeta,
    at: params.at || new Date(),
  });
}

function extractTargetId(req: Request, body: any): string | undefined {
  const paramCand =
    req.params?.id || req.params?.customerId || req.params?.orderId || req.params?.key;
  if (paramCand && mongoose.Types.ObjectId.isValid(String(paramCand))) {
    return String(paramCand);
  }
  if (!body || typeof body !== 'object') return undefined;
  for (const k of [
    '_id',
    'id',
    'coupon',
    'rule',
    'reward',
    'program',
    'milestone',
    'voucher',
    'giftCard',
    'campaign',
    'plan',
    'request',
    'incident',
    'alert',
    'topup',
  ]) {
    const val = body[k];
    const idStr = typeof val === 'object' && val ? val._id || val.id : val;
    if (idStr && mongoose.Types.ObjectId.isValid(String(idStr))) {
      return String(idStr);
    }
  }
  return undefined;
}

export function auditAdminMutation(opts: {
  targetType: string;
  actionPrefix?: string;
  skipPaths?: RegExp;
  onlyPaths?: RegExp;
}) {
  return (req: AuthRequest, res: Response, next: NextFunction) => {
    if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') {
      return next();
    }
    if (opts.skipPaths && opts.skipPaths.test(req.path)) {
      return next();
    }
    if (opts.onlyPaths && !opts.onlyPaths.test(req.path)) {
      return next();
    }
    if ((res as any).__auditWrapped) {
      return next();
    }
    (res as any).__auditWrapped = true;

    const origJson = res.json.bind(res);
    res.json = ((body: any) => {
      const status = res.statusCode || 200;
      if (status >= 200 && status < 300 && req.user?.userId && req.user?.restaurantId) {
        const routeSeg = String(req.route?.path || req.path || '/')
          .replace(/^\/+|\/+$/g, '')
          .replace(/[^a-zA-Z0-9]+/g, '_')
          .toUpperCase();
        const action = `${opts.actionPrefix || opts.targetType}_${req.method}${routeSeg ? `_${routeSeg}` : ''}`.slice(
          0,
          80
        );
        const changedFields =
          req.body && typeof req.body === 'object' ? Object.keys(req.body).slice(0, 50) : [];
        const targetId = extractTargetId(req, body);

        writeAdminAuditLog({
          restaurantId: String(req.user.restaurantId),
          actorUserId: String(req.user.userId),
          action,
          targetType: opts.targetType,
          targetId,
          changedFields,
          metadata: { method: req.method, path: req.baseUrl + req.path },
        })
          .catch(() => {})
          .finally(() => origJson(body));
        return res;
      }
      return origJson(body);
    }) as any;

    return next();
  };
}
