import { Response } from 'express';
import { AuthRequest } from '../middleware/auth.middleware';
import { redis } from '../config/redis';

const CACHE_TTL_SECONDS = 300; // 5 minutes
const LOCK_TTL_SECONDS = 30;
const KEY_REGEX = /^[a-zA-Z0-9_-]{8,128}$/;

interface CachedIdempotentResponse {
  statusCode: number;
  body: unknown;
}

/**
 * Guards mutating POS endpoints against duplicate submissions caused by rapid
 * double-clicks or network retries. Uses an atomic Redis NX lock while in-flight
 * and caches the committed 2xx response for 5 minutes.
 */
export async function withIdempotency(
  req: AuthRequest,
  res: Response,
  scope: string,
  handler: () => Promise<CachedIdempotentResponse>
): Promise<Response> {
  const rawKey = req.body?.idempotencyKey ?? req.headers['x-idempotency-key'];
  const key = typeof rawKey === 'string' && KEY_REGEX.test(rawKey.trim()) ? rawKey.trim() : null;

  if (!key || redis.status !== 'ready') {
    const result = await handler();
    return res.status(result.statusCode).json(result.body);
  }

  const rid = req.user?.restaurantId || 'anon';
  const uid = req.user?.userId || 'anon';
  const resKey = `idem:res:${scope}:${rid}:${uid}:${key}`;
  const lockKey = `idem:lock:${scope}:${rid}:${uid}:${key}`;

  try {
    const existing = await redis.get(resKey);
    if (existing) {
      const parsed = JSON.parse(existing) as CachedIdempotentResponse;
      return res.status(parsed.statusCode).json(parsed.body);
    }
  } catch {
    // Redis unavailable — proceed cleanly
  }

  let lockAcquired = false;
  try {
    const setRes = await redis.set(lockKey, '1', 'EX', LOCK_TTL_SECONDS, 'NX');
    lockAcquired = setRes === 'OK';
    if (!lockAcquired) {
      // Wait briefly in case the original request is about to finish and populate resKey
      for (let attempt = 0; attempt < 3; attempt++) {
        await new Promise((r) => setTimeout(r, 400));
        const finished = await redis.get(resKey);
        if (finished) {
          const parsed = JSON.parse(finished) as CachedIdempotentResponse;
          return res.status(parsed.statusCode).json(parsed.body);
        }
      }
      return res.status(409).json({
        error: 'Request already in progress. Please wait a moment.',
      });
    }
  } catch {
    // Redis unavailable — fall through without blocking checkout
  }

  try {
    const result = await handler();
    if (result.statusCode >= 200 && result.statusCode < 300) {
      try {
        await redis.set(resKey, JSON.stringify(result), 'EX', CACHE_TTL_SECONDS);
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
