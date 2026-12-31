import { Request, Response, NextFunction } from 'express';
import mongoose from 'mongoose';
import { DEFAULT_ROLE_PERMISSIONS, UserRole } from '@restaurant/types';
import { verifyToken, JwtPayload } from '../utils/jwt';
import { Branch } from '../models/Branch';
import { SessionAuthError, verifyActiveSession } from '../services/sessionService';

export interface AuthRequest extends Request {
  user?: JwtPayload & { sid?: string };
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
      return res.status(401).json({ error: 'Unauthorized: No token provided', code: 'NO_TOKEN' });
    }

    const token = authHeader.split(' ')[1];
    // Verify JWT signature, algorithm (HS256), issuer, audience, and expiration first
    let decoded: JwtPayload;
    try {
      decoded = verifyToken(token);
    } catch (jwtErr: any) {
      if (jwtErr?.name === 'TokenExpiredError') {
        return res.status(401).json({ error: 'Unauthorized: Token expired', code: 'TOKEN_EXPIRED' });
      }
      return res.status(401).json({ error: 'Unauthorized: Invalid token', code: 'INVALID_TOKEN' });
    }

    // Mandatory server-side session + user validation (never rely on JWT signature alone)
    let activeSessionUser: JwtPayload & { sid: string };
    try {
      activeSessionUser = await verifyActiveSession(decoded);
    } catch (err) {
      if (err instanceof SessionAuthError) {
        if (err.statusCode === 503) {
          res.setHeader('Retry-After', '30');
        }
        return res.status(err.statusCode).json({ error: err.message, code: err.code });
      }
      throw err;
    }

    req.user = activeSessionUser;

    // Allow frontend branch selector to override branchId via header
    const headerBranchId = req.headers['x-branch-id'] as string | undefined;
    if (headerBranchId && headerBranchId !== 'all') {
      if (!mongoose.Types.ObjectId.isValid(headerBranchId)) {
        return res.status(400).json({ error: 'Invalid x-branch-id header' });
      }
      const role = activeSessionUser.role;
      // OWNER / SUPER_OWNER can access any branch belonging to their restaurant; BRANCH_MANAGER only accessible ones
      if (role === 'OWNER' || role === 'SUPER_OWNER') {
        const branchQuery: any = { _id: headerBranchId };
        if (role !== 'SUPER_OWNER' && activeSessionUser.restaurantId) {
          branchQuery.restaurantId = activeSessionUser.restaurantId;
        }
        const owned = await checkBranchExistsCached(branchQuery);
        if (!owned) {
          return res.status(403).json({ error: 'Forbidden: Branch does not belong to your restaurant' });
        }
        req.user = { ...req.user!, branchId: headerBranchId };
      } else if (role === 'BRANCH_MANAGER' && activeSessionUser.accessibleBranches?.includes(headerBranchId)) {
        req.user = { ...req.user!, branchId: headerBranchId };
      }
      // Staff/waiters stay scoped to their JWT/session branchId — header is ignored
    } else if (headerBranchId === 'all') {
      const role = activeSessionUser.role;
      if (role === 'OWNER' || role === 'SUPER_OWNER') {
        // Create a new object instead of mutating the session payload
        req.user = { ...req.user!, branchId: undefined };
      }
    }

    next();
  } catch (error) {
    return res.status(401).json({ error: 'Unauthorized: Invalid session', code: 'INVALID_SESSION' });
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

    // Check if user has the specific permission(s); fall back to role defaults when uncustomized
    const requiredPerms = Array.isArray(permission) ? permission : [permission];
    const explicitPerms = req.user.permissions || [];
    const effectivePerms =
      explicitPerms.length > 0
        ? explicitPerms
        : DEFAULT_ROLE_PERMISSIONS[req.user.role as UserRole] || [];

    if (effectivePerms.length > 0) {
      const hasPermission = requiredPerms.some((p) => effectivePerms.includes(p as any));
      if (hasPermission) return next();
    }

    return res.status(403).json({ error: `Forbidden: Requires one of ${requiredPerms.join(', ')} permission(s)` });
  };
};
