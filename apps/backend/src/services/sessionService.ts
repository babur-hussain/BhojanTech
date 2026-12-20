import crypto from 'crypto';
import mongoose from 'mongoose';
import { Request } from 'express';
import { UserRole } from '@restaurant/types';
import { DeviceSession, IDeviceSession, SessionDeviceType } from '../models/DeviceSession';
import { User, IUser } from '../models/User';
import { redis } from '../config/redis';
import { firebaseAdmin } from '../config/firebase';
import {
  generateTokens,
  JwtPayload,
  REFRESH_TOKEN_TTL_SECONDS,
  verifyRefreshToken,
} from '../utils/jwt';
import { hashToken } from '../utils/security';
import { writeAdminAuditLog } from '../utils/audit';

export const SESSION_CACHE_TTL_SEC = 120;
export const REVOKED_SESSION_CACHE_TTL_SEC = 3600;
export const SESSION_REVOKE_CHANNEL = 'bhojantech:session:revoke';

export type SessionErrorCode =
  | 'SESSION_REVOKED'
  | 'SESSION_EXPIRED'
  | 'USER_INACTIVE'
  | 'INVALID_SESSION'
  | 'ACCESS_REVOKED'
  | 'AUTH_SERVICE_UNAVAILABLE';

export class SessionAuthError extends Error {
  statusCode: number;
  code: SessionErrorCode;
  constructor(statusCode: number, code: SessionErrorCode, message: string) {
    super(message);
    this.name = 'SessionAuthError';
    this.statusCode = statusCode;
    this.code = code;
  }
}

export interface CachedSessionState {
  active: boolean;
  code?: SessionErrorCode;
  userId: string;
  name?: string;
  role: UserRole;
  restaurantId: string | null;
  branchId: string | null;
  accessibleBranches: string[];
  permissions: string[];
  userActive: boolean;
  expiresAtMs: number;
}

export interface ClientDeviceMetadata {
  deviceType: SessionDeviceType;
  deviceName: string;
  deviceLabel?: string;
  browser?: string;
  operatingSystem?: string;
  userAgent?: string;
  ipAddress?: string;
}

type LocalRevokeHook = (evt: {
  sessionIds: string[];
  userId?: string;
  reason?: string;
}) => void;

let _localRevokeHook: LocalRevokeHook | null = null;

export function registerSessionRevokeHook(hook: LocalRevokeHook): void {
  _localRevokeHook = hook;
}

function sessCacheKey(sid: string): string {
  return `sess:${sid}`;
}

function userSidsKey(userId: string): string {
  return `user_sids:${userId}`;
}

function isBlacklistFailOpen(): boolean {
  return process.env.NODE_ENV !== 'production' || process.env.AUTH_BLACKLIST_FAIL_OPEN === 'true';
}

export function extractClientIp(req?: Request): string | undefined {
  if (!req) return undefined;
  const raw = req.ip || req.socket?.remoteAddress || '';
  const cleaned = String(raw).replace(/^::ffff:/, '').trim();
  return cleaned ? cleaned.slice(0, 64) : undefined;
}

export function maskIpAddress(ip?: string): string | undefined {
  if (!ip) return undefined;
  if (ip.includes('.')) {
    const parts = ip.split('.');
    if (parts.length === 4) return `${parts[0]}.${parts[1]}.${parts[2]}.x`;
  }
  if (ip.includes(':')) {
    const parts = ip.split(':').filter(Boolean);
    if (parts.length >= 2) return `${parts.slice(0, 3).join(':')}:*`;
  }
  return ip;
}

export function parseClientDeviceMetadata(req?: Request, bodyHint?: any): ClientDeviceMetadata {
  const ua = String(req?.headers['user-agent'] || '').slice(0, 512);
  const headerPlatform = String(req?.headers['x-client-platform'] || '').toLowerCase();
  const bodyPlatform = String(bodyHint?.deviceType || bodyHint?.platform || '').toLowerCase();
  const requestedType = headerPlatform || bodyPlatform;

  let deviceType: SessionDeviceType = 'web';
  if (requestedType === 'android' || /android/i.test(ua) && !/chrome|safari|firefox|edg/i.test(ua)) {
    deviceType = 'android';
  } else if (requestedType === 'ios' || (/iphone|ipad|cfnetwork|darwin/i.test(ua) && !/mozilla/i.test(ua))) {
    deviceType = 'ios';
  } else if (requestedType === 'web') {
    deviceType = 'web';
  }

  let browser = 'Unknown';
  if (deviceType !== 'web') {
    browser = 'Mobile App';
  } else if (/edg\//i.test(ua)) {
    browser = 'Edge';
  } else if (/opr\//i.test(ua) || /opera/i.test(ua)) {
    browser = 'Opera';
  } else if (/chrome|crios/i.test(ua)) {
    browser = 'Chrome';
  } else if (/firefox|fxios/i.test(ua)) {
    browser = 'Firefox';
  } else if (/safari/i.test(ua)) {
    browser = 'Safari';
  }

  let os = 'Unknown';
  if (/windows/i.test(ua)) os = 'Windows';
  else if (/macintosh|mac os x/i.test(ua)) os = 'macOS';
  else if (/android/i.test(ua)) os = 'Android';
  else if (/iphone|ipad|ipod|ios/i.test(ua)) os = 'iOS';
  else if (/linux/i.test(ua)) os = 'Linux';
  else if (deviceType === 'android') os = 'Android';
  else if (deviceType === 'ios') os = 'iOS';

  const rawHintName = typeof bodyHint?.deviceName === 'string' ? bodyHint.deviceName.trim().slice(0, 120) : '';
  const deviceName =
    rawHintName ||
    (deviceType === 'web'
      ? `${browser} on ${os}`
      : `${deviceType === 'ios' ? 'iOS' : 'Android'} App`);

  const deviceLabel =
    typeof bodyHint?.deviceLabel === 'string' && bodyHint.deviceLabel.trim()
      ? bodyHint.deviceLabel.trim().slice(0, 120)
      : undefined;

  return {
    deviceType,
    deviceName,
    deviceLabel,
    browser,
    operatingSystem: os,
    userAgent: ua || undefined,
    ipAddress: extractClientIp(req),
  };
}

function buildCachedState(user: IUser, session: { expiresAt: Date }): CachedSessionState {
  return {
    active: true,
    userId: String(user._id),
    name: user.name,
    role: user.role,
    restaurantId: user.restaurantId ? String(user.restaurantId) : null,
    branchId: user.branchId ? String(user.branchId) : null,
    accessibleBranches: Array.isArray(user.accessibleBranches)
      ? user.accessibleBranches.map((b: any) => String(b))
      : [],
    permissions: Array.isArray(user.permissions) ? user.permissions : [],
    userActive: Boolean(user.isActive),
    expiresAtMs: session.expiresAt.getTime(),
  };
}

async function writeSessionCache(sid: string, state: CachedSessionState, ttlSec = SESSION_CACHE_TTL_SEC): Promise<void> {
  if (redis.status !== 'ready') return;
  try {
    await redis.setex(sessCacheKey(sid), ttlSec, JSON.stringify(state));
  } catch {
    // Best-effort cache write; read path fails closed in prod if Redis fails
  }
}

async function markSessionRevokedInCache(sid: string, code: SessionErrorCode = 'SESSION_REVOKED'): Promise<void> {
  if (redis.status !== 'ready') return;
  const deadState: CachedSessionState = {
    active: false,
    code,
    userId: '',
    role: UserRole.WAITER,
    restaurantId: null,
    branchId: null,
    accessibleBranches: [],
    permissions: [],
    userActive: false,
    expiresAtMs: 0,
  };
  try {
    await redis.setex(sessCacheKey(sid), REVOKED_SESSION_CACHE_TTL_SEC, JSON.stringify(deadState));
  } catch {
    // Try delete fallback
    await redis.del(sessCacheKey(sid)).catch(() => {});
  }
}

function publishRevokeSignal(sessionIds: string[], userId?: string, reason?: string): void {
  if (sessionIds.length === 0 && !userId) return;
  try {
    _localRevokeHook?.({ sessionIds, userId, reason });
  } catch {
    // Ignore local hook errors
  }
  if (redis.status === 'ready') {
    redis
      .publish(
        SESSION_REVOKE_CHANNEL,
        JSON.stringify({ type: 'REVOKE_SESSION', sessionIds, userId, reason })
      )
      .catch(() => {});
  }
}

function buildJwtPayload(user: IUser, sid: string): JwtPayload & { sid: string } {
  return {
    userId: String(user._id),
    sid,
    name: user.name,
    role: user.role,
    restaurantId: user.restaurantId ? String(user.restaurantId) : undefined,
    branchId: user.branchId ? String(user.branchId) : undefined,
    accessibleBranches: Array.isArray(user.accessibleBranches)
      ? user.accessibleBranches.map((b: any) => String(b))
      : [],
    permissions: user.permissions || [],
  };
}

export async function createDeviceSessionAndTokens(params: {
  user: IUser;
  req?: Request;
  deviceMeta?: Partial<ClientDeviceMetadata>;
  bodyHint?: any;
}): Promise<{
  session: IDeviceSession;
  accessToken: string;
  refreshToken: string;
}> {
  const { user, req, deviceMeta, bodyHint } = params;
  const sessionId = crypto.randomBytes(24).toString('hex');
  const parsedMeta = parseClientDeviceMetadata(req, bodyHint);
  const meta: ClientDeviceMetadata = { ...parsedMeta, ...deviceMeta };

  const tokens = generateTokens(buildJwtPayload(user, sessionId));
  const now = new Date();
  const expiresAt = new Date(now.getTime() + REFRESH_TOKEN_TTL_SECONDS * 1000);

  const session = await DeviceSession.create({
    userId: user._id,
    restaurantId: user.restaurantId || null,
    branchId: user.branchId || null,
    sessionId,
    deviceType: meta.deviceType,
    deviceName: meta.deviceName,
    deviceLabel: meta.deviceLabel,
    browser: meta.browser,
    operatingSystem: meta.operatingSystem,
    userAgent: meta.userAgent,
    ipAddress: meta.ipAddress,
    refreshTokenHash: hashToken(tokens.refreshToken),
    isActive: true,
    isRevoked: false,
    lastActiveAt: now,
    expiresAt,
  });

  await writeSessionCache(sessionId, buildCachedState(user, session));
  if (redis.status === 'ready') {
    redis
      .sadd(userSidsKey(String(user._id)), sessionId)
      .then(() => redis.expire(userSidsKey(String(user._id)), REFRESH_TOKEN_TTL_SECONDS))
      .catch(() => {});
  }

  return { session, accessToken: tokens.accessToken, refreshToken: tokens.refreshToken };
}

function touchSessionLastActive(sid: string): void {
  const touch = () => {
    DeviceSession.updateOne(
      { sessionId: sid, isActive: true, isRevoked: false },
      { $set: { lastActiveAt: new Date() } }
    ).catch(() => {});
  };
  if (redis.status === 'ready') {
    redis
      .set(`sess_touch:${sid}`, '1', 'EX', 300, 'NX')
      .then((res) => {
        if (res === 'OK') touch();
      })
      .catch(() => {});
  }
}

export async function verifyActiveSession(decoded: JwtPayload): Promise<JwtPayload & { sid: string }> {
  if (!decoded?.userId || !decoded?.sid) {
    throw new SessionAuthError(
      401,
      'INVALID_SESSION',
      'Session expired or missing session identifier. Please sign in again.'
    );
  }

  const sid = decoded.sid;
  const failOpen = isBlacklistFailOpen();

  let state: CachedSessionState | null = null;
  if (redis.status !== 'ready') {
    if (!failOpen) {
      throw new SessionAuthError(
        503,
        'AUTH_SERVICE_UNAVAILABLE',
        'Authentication service temporarily unavailable. Please retry.'
      );
    }
  } else {
    try {
      const raw = await redis.get(sessCacheKey(sid));
      if (raw) {
        state = JSON.parse(raw) as CachedSessionState;
      }
    } catch {
      if (!failOpen) {
        throw new SessionAuthError(
          503,
          'AUTH_SERVICE_UNAVAILABLE',
          'Authentication service temporarily unavailable. Please retry.'
        );
      }
    }
  }

  if (state) {
    if (!state.active) {
      throw new SessionAuthError(
        401,
        state.code || 'SESSION_REVOKED',
        'Your session has been revoked. Please sign in again.'
      );
    }
    if (!state.userActive) {
      throw new SessionAuthError(401, 'USER_INACTIVE', 'User account is deactivated.');
    }
    if (state.expiresAtMs <= Date.now()) {
      throw new SessionAuthError(401, 'SESSION_EXPIRED', 'Session expired. Please sign in again.');
    }
    if (state.userId !== decoded.userId) {
      throw new SessionAuthError(401, 'INVALID_SESSION', 'Session does not match token user.');
    }
    if (state.role !== decoded.role) {
      throw new SessionAuthError(403, 'ACCESS_REVOKED', 'User role changed. Please sign in again.');
    }
    if (decoded.restaurantId && state.restaurantId && decoded.restaurantId !== state.restaurantId) {
      throw new SessionAuthError(403, 'ACCESS_REVOKED', 'Restaurant access changed. Please sign in again.');
    }
    touchSessionLastActive(sid);
    return {
      userId: state.userId,
      sid,
      name: state.name,
      role: state.role,
      restaurantId: state.restaurantId || undefined,
      branchId: state.branchId || undefined,
      accessibleBranches: state.accessibleBranches,
      permissions: state.permissions,
    };
  }

  // Cache miss (or dev/test mode without Redis): validate directly against MongoDB
  const session = await DeviceSession.findOne({ sessionId: sid }).lean<IDeviceSession | null>();
  if (!session) {
    throw new SessionAuthError(401, 'INVALID_SESSION', 'Session not found. Please sign in again.');
  }
  if (String(session.userId) !== String(decoded.userId)) {
    throw new SessionAuthError(401, 'INVALID_SESSION', 'Invalid session ownership.');
  }
  if (session.isRevoked || !session.isActive) {
    await markSessionRevokedInCache(sid, 'SESSION_REVOKED');
    throw new SessionAuthError(
      401,
      'SESSION_REVOKED',
      'Your session has been revoked. Please sign in again.'
    );
  }
  if (session.expiresAt.getTime() <= Date.now()) {
    throw new SessionAuthError(401, 'SESSION_EXPIRED', 'Session expired. Please sign in again.');
  }

  const user = await User.findById(decoded.userId).lean<IUser | null>();
  if (!user || !user.isActive) {
    await markSessionRevokedInCache(sid, 'USER_INACTIVE');
    throw new SessionAuthError(401, 'USER_INACTIVE', 'User account not found or deactivated.');
  }

  if (user.role !== decoded.role) {
    throw new SessionAuthError(403, 'ACCESS_REVOKED', 'User role changed. Please sign in again.');
  }
  const userRestId = user.restaurantId ? String(user.restaurantId) : null;
  if (decoded.restaurantId && userRestId && decoded.restaurantId !== userRestId) {
    throw new SessionAuthError(403, 'ACCESS_REVOKED', 'Restaurant access changed. Please sign in again.');
  }

  const freshState = buildCachedState(user, session);
  await writeSessionCache(sid, freshState);
  touchSessionLastActive(sid);

  return {
    userId: freshState.userId,
    sid,
    name: freshState.name,
    role: freshState.role,
    restaurantId: freshState.restaurantId || undefined,
    branchId: freshState.branchId || undefined,
    accessibleBranches: freshState.accessibleBranches,
    permissions: freshState.permissions,
  };
}

async function acquireSessionRefreshLock(sid: string): Promise<string | null> {
  if (redis.status !== 'ready') return 'no-redis';
  const lockKey = `lock:refresh:${sid}`;
  const token = crypto.randomBytes(12).toString('hex');
  for (let attempt = 0; attempt < 15; attempt++) {
    try {
      const ok = await redis.set(lockKey, token, 'EX', 5, 'NX');
      if (ok === 'OK') return token;
    } catch {
      return null;
    }
    await new Promise((r) => setTimeout(r, 80));
  }
  return null;
}

async function releaseSessionRefreshLock(sid: string, token: string | null): Promise<void> {
  if (!token || token === 'no-redis' || redis.status !== 'ready') return;
  const lockKey = `lock:refresh:${sid}`;
  const lua = `if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('del', KEYS[1]) else return 0 end`;
  await redis.eval(lua, 1, lockKey, token).catch(() => {});
}

export async function rotateSessionRefreshToken(params: {
  refreshToken: string;
  req?: Request;
}): Promise<{
  user: IUser;
  session: IDeviceSession;
  accessToken: string;
  refreshToken: string;
}> {
  const { refreshToken, req } = params;
  const failOpen = isBlacklistFailOpen();

  if (redis.status !== 'ready' && !failOpen) {
    throw new SessionAuthError(
      503,
      'AUTH_SERVICE_UNAVAILABLE',
      'Authentication service temporarily unavailable. Please retry.'
    );
  }

  let decoded;
  try {
    decoded = verifyRefreshToken(refreshToken);
  } catch (err: any) {
    if (err?.name === 'TokenExpiredError') {
      throw new SessionAuthError(401, 'SESSION_EXPIRED', 'Refresh token expired. Please log in again.');
    }
    throw new SessionAuthError(401, 'INVALID_SESSION', 'Invalid refresh token.');
  }

  if (decoded.type !== 'refresh' || !decoded.sid || !decoded.userId) {
    throw new SessionAuthError(401, 'INVALID_SESSION', 'Invalid refresh token. Please sign in again.');
  }

  const sid = decoded.sid;
  const incomingHash = hashToken(refreshToken);
  const lockToken = await acquireSessionRefreshLock(sid);

  try {
    const now = new Date();
    const existing = await DeviceSession.findOne({ sessionId: sid });
    if (!existing) {
      throw new SessionAuthError(401, 'INVALID_SESSION', 'Session not found. Please log in again.');
    }
    if (existing.isRevoked || !existing.isActive) {
      await markSessionRevokedInCache(sid, 'SESSION_REVOKED');
      throw new SessionAuthError(401, 'SESSION_REVOKED', 'Session has been revoked. Please log in again.');
    }
    if (existing.expiresAt.getTime() <= now.getTime()) {
      await DeviceSession.updateOne(
        { sessionId: sid },
        { $set: { isActive: false, revocationReason: 'SESSION_EXPIRED' } }
      );
      await markSessionRevokedInCache(sid, 'SESSION_EXPIRED');
      throw new SessionAuthError(401, 'SESSION_EXPIRED', 'Session expired. Please log in again.');
    }
    if (String(existing.userId) !== String(decoded.userId)) {
      throw new SessionAuthError(401, 'INVALID_SESSION', 'Session ownership mismatch.');
    }

    const user = await User.findById(existing.userId);
    if (!user || !user.isActive) {
      await revokeSessionById({
        sessionId: sid,
        reason: 'USER_INACTIVE',
      });
      throw new SessionAuthError(401, 'USER_INACTIVE', 'User not found or deactivated.');
    }

    // Generate rotated pair BEFORE atomic CAS update
    const nextTokens = generateTokens(buildJwtPayload(user, sid));
    const nextHash = hashToken(nextTokens.refreshToken);
    const nextExpiresAt = new Date(now.getTime() + REFRESH_TOKEN_TTL_SECONDS * 1000);
    const ipAddress = extractClientIp(req);

    const updated = await DeviceSession.findOneAndUpdate(
      {
        sessionId: sid,
        refreshTokenHash: incomingHash,
        isActive: true,
        isRevoked: false,
        expiresAt: { $gt: now },
      },
      {
        $set: {
          refreshTokenHash: nextHash,
          lastActiveAt: now,
          expiresAt: nextExpiresAt,
          restaurantId: user.restaurantId || null,
          branchId: user.branchId || null,
          ...(ipAddress ? { ipAddress } : {}),
        },
      },
      { new: true }
    );

    if (!updated) {
      // Confirmed refresh token reuse (token did not match current session hash)!
      await revokeSessionById({
        sessionId: sid,
        reason: 'REFRESH_TOKEN_REUSE',
      });
      if (user.restaurantId) {
        writeAdminAuditLog({
          restaurantId: user.restaurantId,
          actorUserId: user._id as mongoose.Types.ObjectId,
          action: 'AUTH_REFRESH_TOKEN_REUSE_REVOKED',
          targetType: 'DeviceSession',
          metadata: { sessionId: sid, ipAddress: maskIpAddress(ipAddress) },
        }).catch(() => {});
      }
      throw new SessionAuthError(
        401,
        'SESSION_REVOKED',
        'Refresh token reuse detected; session has been revoked. Please log in again.'
      );
    }

    await writeSessionCache(sid, buildCachedState(user, updated));
    return {
      user,
      session: updated,
      accessToken: nextTokens.accessToken,
      refreshToken: nextTokens.refreshToken,
    };
  } finally {
    await releaseSessionRefreshLock(sid, lockToken);
  }
}

export async function revokeSessionById(params: {
  sessionId: string;
  actorUserId?: string;
  reason: string;
}): Promise<boolean> {
  const { sessionId, actorUserId, reason } = params;
  const now = new Date();
  const update: Record<string, any> = {
    isActive: false,
    isRevoked: true,
    revokedAt: now,
    revocationReason: reason,
  };
  if (actorUserId && mongoose.Types.ObjectId.isValid(actorUserId)) {
    update.revokedBy = new mongoose.Types.ObjectId(actorUserId);
  }

  const updated = await DeviceSession.findOneAndUpdate(
    { sessionId },
    { $set: update },
    { new: true }
  );

  await markSessionRevokedInCache(sessionId, 'SESSION_REVOKED');
  if (updated && redis.status === 'ready') {
    redis.srem(userSidsKey(String(updated.userId)), sessionId).catch(() => {});
  }
  publishRevokeSignal([sessionId], updated ? String(updated.userId) : undefined, reason);

  return Boolean(updated);
}

export async function revokeAllUserSessions(params: {
  userId: string;
  actorUserId?: string;
  reason: string;
  exceptSessionId?: string;
  revokeFirebase?: boolean;
}): Promise<number> {
  const { userId, actorUserId, reason, exceptSessionId, revokeFirebase = false } = params;
  if (!mongoose.Types.ObjectId.isValid(userId)) return 0;

  const userObjId = new mongoose.Types.ObjectId(userId);
  const filter: Record<string, any> = {
    userId: userObjId,
    isActive: true,
    isRevoked: false,
  };
  if (exceptSessionId) {
    filter.sessionId = { $ne: exceptSessionId };
  }

  const activeSessions = await DeviceSession.find(filter).select('sessionId').lean();
  const sids = activeSessions.map((s: any) => s.sessionId as string);

  if (sids.length > 0) {
    const now = new Date();
    const update: Record<string, any> = {
      isActive: false,
      isRevoked: true,
      revokedAt: now,
      revocationReason: reason,
    };
    if (actorUserId && mongoose.Types.ObjectId.isValid(actorUserId)) {
      update.revokedBy = new mongoose.Types.ObjectId(actorUserId);
    }

    await DeviceSession.updateMany({ sessionId: { $in: sids } }, { $set: update });
    await Promise.all(sids.map((sid) => markSessionRevokedInCache(sid, 'SESSION_REVOKED')));
    if (redis.status === 'ready') {
      if (exceptSessionId) {
        redis.srem(userSidsKey(userId), ...sids).catch(() => {});
      } else {
        redis.del(userSidsKey(userId)).catch(() => {});
      }
    }
    publishRevokeSignal(sids, userId, reason);
  }

  if (revokeFirebase) {
    const userDoc = await User.findById(userObjId).select('firebaseUid').lean();
    const fUid = (userDoc as any)?.firebaseUid;
    if (fUid && !String(fUid).startsWith('pending_')) {
      firebaseAdmin.auth().revokeRefreshTokens(String(fUid)).catch(() => {});
    }
  }

  return sids.length;
}

export async function revokeBranchScopedSessions(params: {
  restaurantId: string;
  branchId: string;
  actorUserId?: string;
  reason: string;
}): Promise<number> {
  const { restaurantId, branchId, actorUserId, reason } = params;
  const users = await User.find({
    restaurantId: new mongoose.Types.ObjectId(restaurantId),
    branchId: new mongoose.Types.ObjectId(branchId),
    role: { $nin: [UserRole.OWNER, UserRole.SUPER_OWNER] },
  })
    .select('_id')
    .lean();

  let total = 0;
  for (const u of users) {
    total += await revokeAllUserSessions({
      userId: String(u._id),
      actorUserId,
      reason,
    });
  }
  return total;
}

export async function listUserSessions(userId: string, currentSid?: string) {
  const sessions = await DeviceSession.find({
    userId: new mongoose.Types.ObjectId(userId),
  })
    .sort({ isActive: -1, lastActiveAt: -1 })
    .limit(50)
    .select(
      'sessionId deviceType deviceName deviceLabel browser operatingSystem ipAddress isActive isRevoked revokedAt revocationReason lastActiveAt createdAt expiresAt'
    )
    .lean();

  const nowMs = Date.now();
  return sessions.map((s: any) => ({
    sessionId: s.sessionId,
    deviceType: s.deviceType,
    deviceName: s.deviceName,
    deviceLabel: s.deviceLabel || null,
    browser: s.browser || null,
    operatingSystem: s.operatingSystem || null,
    ipAddress: maskIpAddress(s.ipAddress) || null,
    loginAt: s.createdAt,
    lastActiveAt: s.lastActiveAt,
    expiresAt: s.expiresAt,
    isCurrent: Boolean(currentSid && s.sessionId === currentSid),
    isActive: Boolean(s.isActive && !s.isRevoked && new Date(s.expiresAt).getTime() > nowMs),
    isRevoked: Boolean(s.isRevoked),
    revokedAt: s.revokedAt || null,
    revocationReason: s.revocationReason || null,
  }));
}
