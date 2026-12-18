import { redis } from '../config/redis';

export type EmergencyKillSwitchName =
  | 'LOYALTY_REDEMPTION_KILL_SWITCH'
  | 'COUPON_KILL_SWITCH'
  | 'WALLET_KILL_SWITCH'
  | 'GIFTCARD_KILL_SWITCH';

export const ALL_EMERGENCY_KILL_SWITCHES: EmergencyKillSwitchName[] = [
  'LOYALTY_REDEMPTION_KILL_SWITCH',
  'COUPON_KILL_SWITCH',
  'WALLET_KILL_SWITCH',
  'GIFTCARD_KILL_SWITCH',
];

export const KILL_SWITCH_CACHE_TTL_MS = 30_000;

interface CacheEntry {
  value: boolean;
  source: 'redis' | 'env';
  expiresAt: number;
}

const _cache = new Map<EmergencyKillSwitchName, CacheEntry>();

export function killSwitchRedisKey(name: EmergencyKillSwitchName): string {
  return `ops:killswitch:${name}`;
}

export function invalidateKillSwitchCache(name?: EmergencyKillSwitchName): void {
  if (name) {
    _cache.delete(name);
  } else {
    _cache.clear();
  }
}

function parseBoolFlag(raw: string | undefined | null): boolean | null {
  if (raw === undefined || raw === null || raw === '') return null;
  const norm = String(raw).trim().toLowerCase();
  if (norm === 'true' || norm === '1' || norm === 'on') return true;
  if (norm === 'false' || norm === '0' || norm === 'off') return false;
  return null;
}

/**
 * Resolves an emergency kill switch via a 30-second in-memory cache backed by:
 *   1. Optional Redis override key (`ops:killswitch:<NAME>`)
 *   2. `process.env[NAME]`
 * Default is `false` (not active) when unset.
 */
export async function isKillSwitchActive(name: EmergencyKillSwitchName): Promise<boolean> {
  const now = Date.now();
  const cached = _cache.get(name);
  if (cached && now < cached.expiresAt) {
    return cached.value;
  }

  let resolved: boolean | null = null;
  let source: 'redis' | 'env' = 'env';

  if (redis.status === 'ready') {
    try {
      const redisVal = await redis.get(killSwitchRedisKey(name));
      const parsed = parseBoolFlag(redisVal);
      if (parsed !== null) {
        resolved = parsed;
        source = 'redis';
      }
    } catch {
      // Non-fatal: fall back to environment variable
    }
  }

  if (resolved === null) {
    resolved = parseBoolFlag(process.env[name]) ?? false;
    source = 'env';
  }

  _cache.set(name, {
    value: resolved,
    source,
    expiresAt: now + KILL_SWITCH_CACHE_TTL_MS,
  });
  return resolved;
}

/** Synchronous check using warm cache or env var directly (no Redis I/O). */
export function isKillSwitchActiveSync(name: EmergencyKillSwitchName): boolean {
  const cached = _cache.get(name);
  if (cached && Date.now() < cached.expiresAt) {
    return cached.value;
  }
  return parseBoolFlag(process.env[name]) ?? false;
}

export async function getAllKillSwitchStates(): Promise<
  Record<EmergencyKillSwitchName, { active: boolean; source: 'redis' | 'env' }>
> {
  const out = {} as Record<EmergencyKillSwitchName, { active: boolean; source: 'redis' | 'env' }>;
  for (const name of ALL_EMERGENCY_KILL_SWITCHES) {
    const active = await isKillSwitchActive(name);
    const entry = _cache.get(name);
    out[name] = { active, source: entry?.source || 'env' };
  }
  return out;
}

export async function setKillSwitchOverride(
  name: EmergencyKillSwitchName,
  active: boolean | null
): Promise<void> {
  if (redis.status !== 'ready') {
    throw new Error('Redis is not ready; cannot update Redis kill-switch override');
  }
  if (active === null) {
    await redis.del(killSwitchRedisKey(name));
  } else {
    await redis.set(killSwitchRedisKey(name), active ? 'true' : 'false');
  }
  invalidateKillSwitchCache(name);
}
