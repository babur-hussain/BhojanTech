import { Request, Response, NextFunction } from 'express';
import mongoose from 'mongoose';
import { verifyToken, JwtPayload } from '../utils/jwt';
import { redis } from '../config/redis';
import { Branch } from '../models/Branch';
import { hashToken } from '../utils/security';

export interface AuthRequest extends Request {
  user?: JwtPayload;
}

const BRANCH_CACHE_TTL_MS = 5 * 60 * 1000;
const branchAccessCache = new Map<string, { allowed: boolean; expiresAt: number }>();

export function invalidateBranchAccessCache(branchId?: string): void {
  if (!branchId) {
    branchAccessCache.clear();
    return;
  }
  const suffix = `:${branchId}`;
  branchAccessCache.forEach((_v, key) => {
    if (key.endsWith(suffix)) {
      branchAccessCache.delete(key);
    }
  });
}

async function checkBranchExistsCached(branchQuery: Record<string, any>): Promise<boolean> {
  const cacheKey = `${branchQuery.restaurantId || 'any'}:${branchQuery._id}`;
  const now = Date.now();
  const cached = branchAccessCache.get(cacheKey);
  if (cached && now < cached.expiresAt) {
    return cached.allowed;
  }
  const owned = Boolean(await Branch.exists(branchQuery));
  if (branchAccessCache.size > 5000) {
    branchAccessCache.clear();
  }
  branchAccessCache.set(cacheKey, { allowed: owned, expiresAt: now + BRANCH_CACHE_TTL_MS });
  return owned;
}

export const requireAuth = async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const authHeader = req.headers.authorization;
    if (!authHeader?.startsWith('Bearer ')) {
      return res.status(401).json({ error: 'Unauthorized: No token provided' });
    }

    const token = authHeader.split(' ')[1];
    // Verify JWT synchronously first so invalid/expired tokens fail fast without a Redis round-trip
    const decoded = verifyToken(token);

    // Check if token is blacklisted in Redis
    // Fail-CLOSED in production (503 + Retry-After) unless AUTH_BLACKLIST_FAIL_OPEN=true;
    // keep fail-open in development/test so local dev without Redis keeps working.
    const blacklistFailOpen =
      process.env.NODE_ENV !== 'production' || process.env.AUTH_BLACKLIST_FAIL_OPEN === 'true';

    if (redis.status !== 'ready') {
      if (!blacklistFailOpen) {
        console.error('[requireAuth] Redis unavailable in production — failing closed on token blacklist check');
        res.setHeader('Retry-After', '30');
        return res.status(503).json({ error: 'Authentication service temporarily unavailable. Please retry.' });
      }
    } else {
      try {
        const isBlacklisted = await redis.get(`bl_${hashToken(token)}`);
        if (isBlacklisted) {
          return res.status(401).json({ error: 'Unauthorized: Token is invalidated' });
        }
      } catch (redisErr) {
        if (!blacklistFailOpen) {
          console.error(
            '[requireAuth] Redis blacklist check error in production — failing closed:',
            (redisErr as Error)?.message
          );
          res.setHeader('Retry-After', '30');
          return res.status(503).json({ error: 'Authentication service temporarily unavailable. Please retry.' });
        }
        console.warn('[requireAuth] Redis blacklist check failed (proceeding with JWT verification):', (redisErr as Error)?.message);
      }
    }

    req.user = decoded;

    // Allow frontend branch selector to override branchId via header
    const headerBranchId = req.headers['x-branch-id'] as string | undefined;
    if (headerBranchId && headerBranchId !== 'all') {
      if (!mongoose.Types.ObjectId.isValid(headerBranchId)) {
        return res.status(400).json({ error: 'Invalid x-branch-id header' });
      }
      const role = decoded.role;
      // OWNER / SUPER_OWNER can access any branch belonging to their restaurant; BRANCH_MANAGER only accessible ones
      if (role === 'OWNER' || role === 'SUPER_OWNER') {
        const branchQuery: any = { _id: headerBranchId };
        if (role !== 'SUPER_OWNER' && decoded.restaurantId) {
          branchQuery.restaurantId = decoded.restaurantId;
        }
        const owned = await checkBranchExistsCached(branchQuery);
        if (!owned) {
          return res.status(403).json({ error: 'Forbidden: Branch does not belong to your restaurant' });
        }
        req.user = { ...req.user!, branchId: headerBranchId };
      } else if (role === 'BRANCH_MANAGER' && decoded.accessibleBranches?.includes(headerBranchId)) {
        req.user = { ...req.user!, branchId: headerBranchId };
      }
      // Staff/waiters stay scoped to their JWT branchId — header is ignored
    } else if (headerBranchId === 'all') {
      const role = decoded.role;
      if (role === 'OWNER' || role === 'SUPER_OWNER') {
        // Create a new object instead of mutating the decoded JWT payload
        req.user = { ...req.user!, branchId: undefined };
      }
    }

    next();
  } catch (error) {
    return res.status(401).json({ error: 'Unauthorized: Invalid token' });
  }
};

export const requireBranchAccess = (req: AuthRequest, res: Response, next: NextFunction) => {
  if (!req.user) return res.status(401).json({ error: 'Unauthorized' });

  // Super owners and owners have global access
  if (req.user.role === 'SUPER_OWNER' || req.user.role === 'OWNER') return next();

  // Route might specify branchId in params or body or query
  const targetBranchId = req.params.branchId || req.body.branchId || req.query.branchId;

  if (targetBranchId) {
    if (req.user.role === 'BRANCH_MANAGER' && req.user.accessibleBranches?.includes(targetBranchId)) {
      return next();
    }
    if (req.user.branchId === targetBranchId) {
      return next();
    }
    return res.status(403).json({ error: 'Forbidden: Access to branch denied' });
  }

  // If no branchId is specified in the request but user is scoped, we might inject it
  next();
};

export const requirePermission = (permission: string | string[]) => {
  return (req: AuthRequest, res: Response, next: NextFunction) => {
    if (!req.user) return res.status(401).json({ error: 'Unauthorized' });

    // Super owners and owners have all permissions implicitly
    if (req.user.role === 'SUPER_OWNER' || req.user.role === 'OWNER') return next();

    // Check if user has the specific permission(s); grant default Accountant CA read access when uncustomized
    const requiredPerms = Array.isArray(permission) ? permission : [permission];
    const explicitPerms = req.user.permissions || [];
    const effectivePerms =
      req.user.role === 'ACCOUNTANT' && explicitPerms.length === 0
        ? ['REPORTS_VIEW', 'ANALYTICS_VIEW', 'INVOICE_VIEW']
        : explicitPerms;

    if (effectivePerms.length > 0) {
      const hasPermission = requiredPerms.some((p) => effectivePerms.includes(p as any));
      if (hasPermission) return next();
    }

    return res.status(403).json({ error: `Forbidden: Requires one of ${requiredPerms.join(', ')} permission(s)` });
  };
};
