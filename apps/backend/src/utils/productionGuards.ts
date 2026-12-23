import mongoose from 'mongoose';
import { DEFAULT_LOOMIFLOW_API_URL } from '../services/whatsappService';
import { assertProductionWalletSecrets } from './security';
import { getTransactionVisibilityStatus } from './transaction';

const WEAK_PLACEHOLDER_RE =
  /(changeme|example|placeholder|dummy|replace[-_]?me|your[-_]?secret|bhojantech-local-dev|^dev[-_]|^test[-_]|^password$|^secret$|123456|abcdef)/i;

const OFFICIAL_RAZORPAY_HOSTS = new Set(['api.razorpay.com']);
const OFFICIAL_STRIPE_HOSTS = new Set(['api.stripe.com']);
const OFFICIAL_MSG91_HOSTS = new Set(['control.msg91.com', 'api.msg91.com', 'world.msg91.com']);

const FORBIDDEN_TEST_FLAGS = [
  'SMOKE_TEST_OTP',
  'TEST_OTP_ECHO',
  'OTP_ECHO',
  'REQUIRE_REDIS_TESTS',
  'FUZZ_SEED',
  'FUZZ_OPS',
  'LOAD_PROFILE',
  'LOAD_SCENARIO',
  'LOAD_ALLOWED_HOSTS',
  'LOAD_BASE_URL',
  'LOAD_MONGODB_URI',
  'LOAD_REPORT_JSON',
  'LOAD_QUIET_LOGS',
  'SMOKE_ALLOW_TARGET',
  'SMOKE_BASE_URL',
  'SMOKE_REPORT_JSON',
  'SMOKE_OWNER_TOKEN',
  'SMOKE_OWNER_FIREBASE_TOKEN',
  'FAKE_RAZORPAY_PORT',
  'FAKE_LOOMIFLOW_PORT',
  'FAKE_MSG91_PORT',
];

function isWeakSecret(val: string | undefined, minLength = 16): boolean {
  if (!val || typeof val !== 'string') return true;
  const trimmed = val.trim();
  if (trimmed.length < minLength) return true;
  if (WEAK_PLACEHOLDER_RE.test(trimmed)) return true;
  if (new Set(trimmed).size < 6) return true;
  return false;
}

function validateProviderOverrideUrl(
  varName: string,
  rawUrl: string | undefined,
  allowedHosts: Set<string>
): string | null {
  if (!rawUrl || !rawUrl.trim()) return null;
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return `${varName} is not a valid URL`;
  }
  if (parsed.protocol !== 'https:') {
    return `${varName} must use https:// in production`;
  }
  if (!allowedHosts.has(parsed.hostname.toLowerCase())) {
    return `${varName} host "${parsed.hostname}" is not an official production host`;
  }
  return null;
}

/**
 * Synchronous startup environment guard executed before booting Express/workers in production.
 * Throws loudly on any test hook, unsafe provider URL override, missing/weak/reused secret, or
 * unacknowledged fail-open switch.
 */
export function assertProductionEnvConfig(
  env: Record<string, string | undefined> = process.env
): { bypassed: string[] } {
  if (env.NODE_ENV !== 'production') {
    return { bypassed: [] };
  }

  // Ensure existing wallet/giftcard reveal startup checks run consistently against supplied env
  const prevEnv = process.env;
  const usingCustomEnv = env !== prevEnv;
  if (!usingCustomEnv) {
    assertProductionWalletSecrets();
  }

  const errors: string[] = [];
  const bypassed: string[] = [];

  // 1. Provider base-URL overrides must strictly stay on official production HTTPS hosts
  const defaultLoomiHost = (() => {
    try {
      return new URL(DEFAULT_LOOMIFLOW_API_URL).hostname.toLowerCase();
    } catch {
      return '';
    }
  })();

  const providerChecks = [
    validateProviderOverrideUrl('RAZORPAY_API_BASE_URL', env.RAZORPAY_API_BASE_URL, OFFICIAL_RAZORPAY_HOSTS),
    validateProviderOverrideUrl('STRIPE_API_BASE_URL', env.STRIPE_API_BASE_URL, OFFICIAL_STRIPE_HOSTS),
    validateProviderOverrideUrl(
      'LOOMIFLOW_API_URL',
      env.LOOMIFLOW_API_URL,
      new Set(defaultLoomiHost ? [defaultLoomiHost] : [])
    ),
    validateProviderOverrideUrl('MSG91_API_URL', env.MSG91_API_URL, OFFICIAL_MSG91_HOSTS),
    validateProviderOverrideUrl('MSG91_API_BASE_URL', env.MSG91_API_BASE_URL, OFFICIAL_MSG91_HOSTS),
    validateProviderOverrideUrl('MSG91_LEGACY_BASE_URL', env.MSG91_LEGACY_BASE_URL, OFFICIAL_MSG91_HOSTS),
  ];
  for (const err of providerChecks) {
    if (err) errors.push(err);
  }

  // 2. Test-only / load / fuzz / smoke variables forbidden in production
  if (env.DISABLE_LOYALTY_QUEUE === 'true') {
    errors.push('DISABLE_LOYALTY_QUEUE=true is forbidden in production.');
  }
  for (const key of FORBIDDEN_TEST_FLAGS) {
    if (env[key] && String(env[key]).trim() !== '') {
      errors.push(`Test-only env variable ${key} must not be set in production.`);
    }
  }

  // Existing fail-open escape hatches require a second explicit acknowledgment variable naming the reason
  if (env.IDEMPOTENCY_FAIL_OPEN === 'true') {
    const reason = env.IDEMPOTENCY_FAIL_OPEN_REASON?.trim() || '';
    if (reason.length < 8) {
      errors.push(
        'IDEMPOTENCY_FAIL_OPEN=true is blocked in production unless IDEMPOTENCY_FAIL_OPEN_REASON (min 8 chars) explicitly explains the bypass.'
      );
    } else {
      bypassed.push(`IDEMPOTENCY_FAIL_OPEN(reason=${reason})`);
    }
  }
  if (env.AUTH_BLACKLIST_FAIL_OPEN === 'true') {
    const reason = env.AUTH_BLACKLIST_FAIL_OPEN_REASON?.trim() || '';
    if (reason.length < 8) {
      errors.push(
        'AUTH_BLACKLIST_FAIL_OPEN=true is blocked in production unless AUTH_BLACKLIST_FAIL_OPEN_REASON (min 8 chars) explicitly explains the bypass.'
      );
    } else {
      bypassed.push(`AUTH_BLACKLIST_FAIL_OPEN(reason=${reason})`);
    }
  }

  // 3. Required secrets present & non-placeholder
  const fieldEnc = env.FIELD_ENCRYPTION_SECRET || env.ENCRYPTION_KEY;
  if (!env.MONGODB_URI?.trim() && !env.MONGO_URI?.trim()) {
    errors.push('MONGODB_URI is required in production.');
  }
  if (!env.REDIS_URL?.trim()) {
    errors.push('REDIS_URL is required in production.');
  }
  if (isWeakSecret(env.JWT_SECRET, 24)) {
    errors.push('JWT_SECRET must be at least 24 characters and not a placeholder.');
  }
  if (isWeakSecret(env.REFRESH_SECRET, 24)) {
    errors.push('REFRESH_SECRET must be at least 24 characters and not a placeholder.');
  }
  if (isWeakSecret(fieldEnc, 24)) {
    errors.push('FIELD_ENCRYPTION_SECRET (or ENCRYPTION_KEY) must be at least 24 chars and not a placeholder.');
  }
  if (isWeakSecret(env.GIFTCARD_HMAC_SECRET, 16)) {
    errors.push('GIFTCARD_HMAC_SECRET must be at least 16 characters and not a placeholder.');
  }
  if (isWeakSecret(env.GIFTCARD_REVEAL_KEY, 16)) {
    errors.push('GIFTCARD_REVEAL_KEY must be at least 16 characters and not a placeholder.');
  }
  if (env.METRICS_TOKEN?.trim() && isWeakSecret(env.METRICS_TOKEN, 24)) {
    errors.push('METRICS_TOKEN when configured must be a strong token (>= 24 chars, non-placeholder).');
  }
  if (env.RAZORPAY_KEY_ID?.trim()) {
    if (isWeakSecret(env.RAZORPAY_KEY_SECRET, 12)) {
      errors.push('RAZORPAY_KEY_SECRET must be set cleanly when RAZORPAY_KEY_ID is configured.');
    }
    if (isWeakSecret(env.RAZORPAY_WEBHOOK_SECRET, 12)) {
      errors.push('RAZORPAY_WEBHOOK_SECRET must be set cleanly when RAZORPAY_KEY_ID is configured.');
    }
  }

  // 4. Pairwise uniqueness of critical cryptographic secrets
  const namedSecrets: Array<[string, string | undefined]> = [
    ['JWT_SECRET', env.JWT_SECRET?.trim()],
    ['REFRESH_SECRET', env.REFRESH_SECRET?.trim()],
    ['FIELD_ENCRYPTION_SECRET', fieldEnc?.trim()],
    ['GIFTCARD_HMAC_SECRET', env.GIFTCARD_HMAC_SECRET?.trim()],
    ['GIFTCARD_REVEAL_KEY', env.GIFTCARD_REVEAL_KEY?.trim()],
  ];
  for (let i = 0; i < namedSecrets.length; i++) {
    for (let j = i + 1; j < namedSecrets.length; j++) {
      const [nameA, valA] = namedSecrets[i];
      const [nameB, valB] = namedSecrets[j];
      if (valA && valB && valA === valB) {
        errors.push(`${nameA} and ${nameB} must not share the same value.`);
      }
    }
  }

  if (errors.length > 0) {
    throw new Error(
      `FATAL PRODUCTION GUARD FAILURE (${errors.length} issue(s)):\n - ${errors.join('\n - ')}`
    );
  }

  if (bypassed.length > 0) {
    console.warn(`[ProdGuard] Explicit bypass active: ${bypassed.join(', ')}`);
  }

  return { bypassed };
}

/**
 * Pure check for Mongo replica-set transaction support & Redis reachability in production.
 */
export function assertProductionRuntimeInfra(opts: {
  nodeEnv?: string;
  transactionsSupported: boolean | null;
  redisOk: boolean;
  mongoConnected: boolean;
}): void {
  if (opts.nodeEnv !== 'production') return;
  const errors: string[] = [];
  if (!opts.mongoConnected) {
    errors.push('MongoDB is not connected.');
  } else if (opts.transactionsSupported !== true) {
    errors.push('MongoDB is not running as a replica set (transactionsSupported=false). Refusing production boot.');
  }
  if (!opts.redisOk) {
    errors.push('Redis is unreachable (PING failed). Refusing production boot.');
  }
  if (errors.length > 0) {
    throw new Error(`FATAL PRODUCTION INFRA GUARD FAILURE:\n - ${errors.join('\n - ')}`);
  }
}

/**
 * Asynchronous runtime check executed after connectDB() and before binding HTTP server in production.
 */
export async function verifyProductionInfraAtBoot(): Promise<void> {
  if (process.env.NODE_ENV !== 'production') return;
  const { redis } = await import('../config/redis');
  const mongoConnected = mongoose.connection.readyState === 1;
  const txStatus = getTransactionVisibilityStatus();
  let redisOk = false;
  try {
    const pong = await redis.ping();
    redisOk = pong === 'PONG';
  } catch {
    redisOk = false;
  }
  assertProductionRuntimeInfra({
    nodeEnv: process.env.NODE_ENV,
    mongoConnected,
    transactionsSupported: txStatus.transactionsSupported,
    redisOk,
  });
}
