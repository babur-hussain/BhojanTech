import { Response } from 'express';
import crypto from 'crypto';
import { AuthRequest } from '../middleware/auth.middleware';
import { redis } from '../config/redis';
import { idempotentReplaysCounter } from './metrics';

const CACHE_TTL_SECONDS = 300; // 5 minutes
const LOCK_TTL_SECONDS = 30;
const KEY_REGEX = /^[a-zA-Z0-9_-]{8,128}$/;

export const FAIL_CLOSED_IDEMPOTENCY_SCOPES = new Set([
  'direct_bill',
  'billing_pay',
  'wallet_topup',
  'wallet_adjust',
  'giftcard_issue',
  'giftcard_purchase',
  'giftcard_redeem',
  'giftcard_reissue',
  'reward_claim',
  'loyalty_redeem',
  'online_order',
]);

export interface IdempotencyOptions {
  /** Whether unavailable Redis in production must fail closed (default: true for payment/wallet/giftcard/claim/redeem scopes). */
  failClosed?: boolean;
  /** True ONLY when the route enforces a unique MongoDB idempotencyKey constraint (document reason in dbIdempotencyNote). */
  dbIdempotencyFallback?: boolean;
  dbIdempotencyNote?: string;
}

export interface IdempotencyAvailability {
  proceedWithRedis: boolean;
  block503?: boolean;
  bypassReason?: 'non_prod' | 'env_fail_open' | 'db_idempotency_fallback' | 'non_critical_scope';
}

export function evaluateIdempotencyAvailability(
  scope: string,
  opts?: IdempotencyOptions
): IdempotencyAvailability {
  if (redis.status === 'ready') {
    return { proceedWithRedis: true };
  }

  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    return { proceedWithRedis: false, bypassReason: 'non_prod' };
  }

  const mustFailClosed = opts?.failClosed ?? FAIL_CLOSED_IDEMPOTENCY_SCOPES.has(scope);
  if (!mustFailClosed) {
    return { proceedWithRedis: false, bypassReason: 'non_critical_scope' };
  }

  if (process.env.IDEMPOTENCY_FAIL_OPEN === 'true') {
    console.warn(`[Idempotency] IDEMPOTENCY_FAIL_OPEN=true in production with Redis unavailable (scope=${scope})`);
    return { proceedWithRedis: false, bypassReason: 'env_fail_open' };
  }

  if (opts?.dbIdempotencyFallback) {
    return { proceedWithRedis: false, bypassReason: 'db_idempotency_fallback' };
  }

  console.error(`[Idempotency] Failing CLOSED (503): Redis not ready in production (scope=${scope})`);
  return { proceedWithRedis: false, block503: true };
}

/**
 * Explicit check for routes with native DB-level idempotency (e.g. unique Mongo index)
 * or routes without full response caching that still must fail-closed in production when Redis is down.
 */
export function ensureIdempotencyOr503(
  res: Response,
  scope: string,
  opts?: IdempotencyOptions
): boolean {
  const decision = evaluateIdempotencyAvailability(scope, opts);
  if (decision.block503) {
    res.setHeader('Retry-After', '5');
    res.status(503).json({
      error: 'Idempotency service temporarily unavailable. Please retry shortly.',
      code: 'IDEMPOTENCY_UNAVAILABLE',
    });
    return false;
  }
  return true;
}

interface CachedIdempotentResponse {
  statusCode: number;
  body: unknown;
  payloadHash?: string;
}

function stableSortValue(val: unknown): unknown {
  if (Array.isArray(val)) return val.map(stableSortValue);
  if (val && typeof val === 'object' && !(val instanceof Date)) {
    const out: Record<string, unknown> = {};
    for (const k of Object.keys(val as Record<string, unknown>).sort()) {
      out[k] = stableSortValue((val as Record<string, unknown>)[k]);
    }
    return out;
  }
  return val;
}

export function computeIdempotencyPayloadHash(req: AuthRequest): string {
  const rawBody = req.body && typeof req.body === 'object' ? { ...req.body } : {};
  delete rawBody.idempotencyKey;
  const canonical = JSON.stringify({
    method: req.method,
    path: `${req.baseUrl || ''}${req.path || ''}`,
    body: stableSortValue(rawBody),
  });
  return crypto.createHash('sha256').update(canonical).digest('hex');
}

/**
 * Guards mutating POS & financial endpoints against duplicate submissions caused by rapid
 * double-clicks or network retries. Uses an atomic Redis NX lock while in-flight
 * and caches the committed 2xx response for 5 minutes.
 * In production, critical scopes fail CLOSED (503 + Retry-After) when Redis is unavailable
 * unless IDEMPOTENCY_FAIL_OPEN=true or explicit dbIdempotencyFallback is declared.
 */
export async function withIdempotency(
  req: AuthRequest,
  res: Response,
  scope: string,
  handler: () => Promise<CachedIdempotentResponse>,
  opts?: IdempotencyOptions
): Promise<Response> {
  const availability = evaluateIdempotencyAvailability(scope, opts);
  if (availability.block503) {
    res.setHeader('Retry-After', '5');
    return res.status(503).json({
      error: 'Idempotency service temporarily unavailable. Please retry shortly.',
      code: 'IDEMPOTENCY_UNAVAILABLE',
    });
  }

  const rawKey = req.body?.idempotencyKey ?? req.headers['x-idempotency-key'];
  const key = typeof rawKey === 'string' && KEY_REGEX.test(rawKey.trim()) ? rawKey.trim() : null;

  if (!key || !availability.proceedWithRedis) {
    const result = await handler();
    return res.status(result.statusCode).json(result.body);
  }

  const rid = req.user?.restaurantId || 'anon';
  const uid = req.user?.userId || 'anon';
  const payloadHash = computeIdempotencyPayloadHash(req);
  const resKey = `idem:res:${scope}:${rid}:${uid}:${key}`;
  const lockKey = `idem:lock:${scope}:${rid}:${uid}:${key}`;

  try {
    const existing = await redis.get(resKey);
    if (existing) {
      const parsed = JSON.parse(existing) as CachedIdempotentResponse;
      if (parsed.payloadHash && parsed.payloadHash !== payloadHash) {
        return res.status(409).json({
          error: 'Idempotency key has already been used with a different request payload',
          errorCode: 'IDEMPOTENCY_PAYLOAD_MISMATCH',
        });
      }
      idempotentReplaysCounter.labels(scope).inc();
      return res.status(parsed.statusCode).json(parsed.body);
    }
  } catch {
    if (
      process.env.NODE_ENV === 'production' &&
      process.env.IDEMPOTENCY_FAIL_OPEN !== 'true' &&
      !opts?.dbIdempotencyFallback &&
      (opts?.failClosed ?? FAIL_CLOSED_IDEMPOTENCY_SCOPES.has(scope))
    ) {
      res.setHeader('Retry-After', '5');
      return res.status(503).json({
        error: 'Idempotency service temporarily unavailable. Please retry shortly.',
        code: 'IDEMPOTENCY_UNAVAILABLE',
      });
    }
  }

  let lockAcquired = false;
  try {
    const setRes = await redis.set(lockKey, '1', 'EX', LOCK_TTL_SECONDS, 'NX');
    lockAcquired = setRes === 'OK';
    if (!lockAcquired) {
      for (let attempt = 0; attempt < 3; attempt++) {
        await new Promise((r) => setTimeout(r, 400));
        const finished = await redis.get(resKey);
        if (finished) {
          const parsed = JSON.parse(finished) as CachedIdempotentResponse;
          if (parsed.payloadHash && parsed.payloadHash !== payloadHash) {
            return res.status(409).json({
              error: 'Idempotency key has already been used with a different request payload',
              errorCode: 'IDEMPOTENCY_PAYLOAD_MISMATCH',
            });
          }
          idempotentReplaysCounter.labels(scope).inc();
          return res.status(parsed.statusCode).json(parsed.body);
        }
      }
      return res.status(409).json({
        error: 'Request already in progress. Please wait a moment.',
      });
    }
  } catch {
    if (
      process.env.NODE_ENV === 'production' &&
      process.env.IDEMPOTENCY_FAIL_OPEN !== 'true' &&
      !opts?.dbIdempotencyFallback &&
      (opts?.failClosed ?? FAIL_CLOSED_IDEMPOTENCY_SCOPES.has(scope))
    ) {
      res.setHeader('Retry-After', '5');
      return res.status(503).json({
        error: 'Idempotency service temporarily unavailable. Please retry shortly.',
        code: 'IDEMPOTENCY_UNAVAILABLE',
      });
    }
  }

  try {
    const result = await handler();
    if (result.statusCode >= 200 && result.statusCode < 300) {
      try {
        await redis.set(
          resKey,
          JSON.stringify({ ...result, payloadHash }),
          'EX',
          CACHE_TTL_SECONDS
        );
      } catch { /* ignore */ }
    }
    return res.status(result.statusCode).json(result.body);
  } finally {
    if (lockAcquired) {
      try {
        await redis.del(lockKey);
      } catch { /* ignore */ }
    }
  }
}
