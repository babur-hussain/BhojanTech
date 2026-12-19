import crypto from 'crypto';
import type { Server } from 'socket.io';
import type { IncrementResponse, Options, Store } from 'express-rate-limit';
import { redis } from '../config/redis';

const WORKER_ID = crypto.randomUUID();
const SOCKET_CHANNEL = 'bhojantech:socket:broadcast';

/**
 * Lightweight Socket.IO Redis Pub/Sub bridge using the existing ioredis client.
 * Hooks the root namespace adapter so room/broadcast events propagate across all PM2 workers.
 */
export function attachSocketRedisPubSub(io: Server): void {
  const pubClient = redis.duplicate();
  const subClient = redis.duplicate();
  pubClient.on('error', (err) => console.warn('[SocketRedisBridge Pub]', err.message));
  subClient.on('error', (err) => console.warn('[SocketRedisBridge Sub]', err.message));

  const adapter = io.of('/').adapter;
  const origBroadcast = adapter.broadcast.bind(adapter);

  subClient.subscribe(SOCKET_CHANNEL).catch((err) => {
    console.warn('[SocketRedisBridge] Subscribe failed:', err.message);
  });

  subClient.on('message', (channel, raw) => {
    if (channel !== SOCKET_CHANNEL) return;
    try {
      const msg = JSON.parse(raw);
      if (msg.origin === WORKER_ID) return;
      origBroadcast(msg.packet, {
        rooms: new Set(msg.rooms || []),
        except: new Set(msg.except || []),
        flags: msg.flags || {},
      });
    } catch (err) {
      console.warn('[SocketRedisBridge] Message parse error:', (err as Error).message);
    }
  });

  adapter.broadcast = (packet: any, opts: any) => {
    origBroadcast(packet, opts);
    try {
      const payload = JSON.stringify({
        origin: WORKER_ID,
        packet,
        rooms: opts?.rooms ? Array.from(opts.rooms) : [],
        except: opts?.except ? Array.from(opts.except) : [],
        flags: opts?.flags || {},
      });
      pubClient.publish(SOCKET_CHANNEL, payload).catch(() => {});
    } catch {
      // Best-effort cross-worker broadcast
    }
  };
}

/**
 * Distributed Redis lock so scheduled cron jobs run on only ONE PM2 worker per tick.
 */
export async function withRedisLock(
  lockName: string,
  ttlSeconds: number,
  fn: () => Promise<void>
): Promise<boolean> {
  const key = `cron_lock:${lockName}`;
  try {
    const acquired = await redis.set(key, WORKER_ID, 'EX', ttlSeconds, 'NX');
    if (acquired !== 'OK') return false;
  } catch {
    // If Redis is unreachable, fall back to running in-process
  }
  await fn();
  return true;
}

/**
 * Redis-backed Store for express-rate-limit so limits are shared across PM2 workers.
 * Never silently disables limiting when Redis is unavailable: falls back to an
 * in-memory per-worker fixed-window counter instead of returning 1 indefinitely.
 */
const RATE_LIMIT_LUA = `
local current = redis.call('INCR', KEYS[1])
if current == 1 then
  redis.call('PEXPIRE', KEYS[1], ARGV[1])
  return { current, tonumber(ARGV[1]) }
end
local ttl = redis.call('PTTL', KEYS[1])
if ttl < 0 then
  redis.call('PEXPIRE', KEYS[1], ARGV[1])
  ttl = tonumber(ARGV[1])
end
return { current, ttl }
`;

let rateLimitCmdRegistered = false;
function ensureRateLimitCommand(): void {
  if (rateLimitCmdRegistered) return;
  try {
    if (typeof (redis as any).defineCommand === 'function') {
      (redis as any).defineCommand('rateLimitIncr', {
        numberOfKeys: 1,
        lua: RATE_LIMIT_LUA,
      });
    }
    rateLimitCmdRegistered = true;
  } catch {
    // Fallback to raw redis.eval below
  }
}

export class RedisRateLimitStore implements Store {
  private windowMs = 60_000;
  public prefix: string;
  private fallbackHits = new Map<string, { totalHits: number; resetAt: number }>();
  private lastFallbackLogAt = 0;

  constructor(prefix = 'rl') {
    this.prefix = prefix;
  }

  init(options: Options): void {
    this.windowMs = options.windowMs;
  }

  private incrementFallback(redisKey: string): IncrementResponse {
    const now = Date.now();
    if (now - this.lastFallbackLogAt > 60_000) {
      this.lastFallbackLogAt = now;
      console.warn(`[RedisRateLimitStore:${this.prefix}] Redis unavailable; using in-memory fallback limiter`);
    }
    if (this.fallbackHits.size > 10_000) {
      this.fallbackHits.forEach((v, k) => {
        if (v.resetAt <= now) this.fallbackHits.delete(k);
      });
    }
    const existing = this.fallbackHits.get(redisKey);
    if (!existing || existing.resetAt <= now) {
      const entry = { totalHits: 1, resetAt: now + this.windowMs };
      this.fallbackHits.set(redisKey, entry);
      return { totalHits: 1, resetTime: new Date(entry.resetAt) };
    }
    existing.totalHits += 1;
    return { totalHits: existing.totalHits, resetTime: new Date(existing.resetAt) };
  }

  async increment(key: string): Promise<IncrementResponse> {
    const redisKey = `${this.prefix}:${key}`;
    if (redis.status !== 'ready') {
      return this.incrementFallback(redisKey);
    }
    try {
      ensureRateLimitCommand();
      const res = (typeof (redis as any).rateLimitIncr === 'function'
        ? await (redis as any).rateLimitIncr(redisKey, String(this.windowMs))
        : await redis.eval(
            RATE_LIMIT_LUA,
            1,
            redisKey,
            String(this.windowMs)
          )) as [number, number];
      const totalHits = Number(res?.[0] ?? 1);
      const ttlMs = Math.max(Number(res?.[1] ?? this.windowMs), 0);
      return {
        totalHits,
        resetTime: new Date(Date.now() + ttlMs),
      };
    } catch {
      return this.incrementFallback(redisKey);
    }
  }

  async decrement(key: string): Promise<void> {
    const redisKey = `${this.prefix}:${key}`;
    const fb = this.fallbackHits.get(redisKey);
    if (fb && fb.totalHits > 0) fb.totalHits -= 1;
    if (redis.status !== 'ready') return;
    try {
      await redis.decr(redisKey);
    } catch { /* ignore */ }
  }

  async resetKey(key: string): Promise<void> {
    const redisKey = `${this.prefix}:${key}`;
    this.fallbackHits.delete(redisKey);
    if (redis.status !== 'ready') return;
    try {
      await redis.del(redisKey);
    } catch { /* ignore */ }
  }
}
