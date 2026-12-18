import * as Sentry from '@sentry/node';

/**
 * Initialize Sentry Error Monitoring.
 * Set SENTRY_DSN environment variable to enable in production.
 * When SENTRY_DSN is absent (local dev/tests), Sentry runs in no-op mode.
 */
export function initSentry() {
    if (!process.env.SENTRY_DSN) {
        console.log('[Sentry] ⚠️  SENTRY_DSN not set — error tracking disabled');
        return;
    }

    const integrations: any[] = [];
    try {
        // Load native CPU profiler lazily only when Sentry DSN is active
        // eslint-disable-next-line @typescript-eslint/no-var-requires
        const { nodeProfilingIntegration } = require('@sentry/profiling-node');
        if (typeof nodeProfilingIntegration === 'function') {
            integrations.push(nodeProfilingIntegration());
        }
    } catch (err: any) {
        console.warn('[Sentry] Profiling integration unavailable for this Node ABI; continuing without CPU profiling:', err?.message);
    }

    Sentry.init({
        dsn: process.env.SENTRY_DSN,
        environment: process.env.NODE_ENV || 'development',
        integrations,
        // Capture 100% of transactions in dev, 10% in prod
        tracesSampleRate: process.env.NODE_ENV === 'production' ? 0.1 : 1.0,
        profilesSampleRate: process.env.NODE_ENV === 'production' ? 0.1 : 1.0,
        // Don't send health check pings to Sentry
        ignoreErrors: ['/health'],
    });

    console.log(`[Sentry] ✅ Initialized (env: ${process.env.NODE_ENV || 'development'})`);
}

const EXPECTED_ERROR_CODES = new Set([
    'VALIDATION_ERROR',
    'DATABASE_VALIDATION_ERROR',
    'INSUFFICIENT_POINTS',
    'INSUFFICIENT_WALLET_BALANCE',
    'WALLET_FROZEN',
    'WALLET_DISABLED',
    'LOYALTY_DISABLED',
    'COUPONS_DISABLED',
    'REWARDS_DISABLED',
    'GIFTCARDS_DISABLED',
    'INSIGHTS_DISABLED',
    'AI_DISABLED',
    'WALLET_OTP_REQUIRED',
    'INVALID_OTP',
    'OTP_EXPIRED',
    'POINTS_REDEEM_OTP_REQUIRED',
    'POINTS_DAILY_CAP_EXCEEDED',
    'CUSTOMER_LIMIT_REACHED',
    'USAGE_LIMIT_REACHED',
    'INVALID_COUPON',
    'INVALID_CODE',
    'GIFTCARD_LOCKED',
    'ANONYMIZE_BLOCKED',
    'IDEMPOTENCY_PAYLOAD_MISMATCH',
]);

/**
 * Expected business/validation/limit/OTP failures must NEVER pollute Sentry as unhandled exceptions.
 */
export function isExpectedBusinessError(err: any): boolean {
    if (!err) return true;
    const status = Number(err.statusCode || err.status || 0);
    if (status > 0 && status < 500) return true;
    if (err.name === 'ValidationError' || err.name === 'CastError' || err.name === 'ZodError') return true;
    if (err.errorCode && EXPECTED_ERROR_CODES.has(String(err.errorCode))) return true;
    return false;
}

/**
 * Tags unexpected 5xx / internal money-operation errors with module + restaurantId (no PII)
 * and groups reliably by errorCode.
 */
export function captureMoneyError(
    err: any,
    context: {
        module: string;
        restaurantId?: string;
        errorCode?: string;
    }
): boolean {
    if (isExpectedBusinessError(err)) {
        return false;
    }
    const code = String(context.errorCode || err?.errorCode || err?.code || 'INTERNAL_ERROR');
    Sentry.withScope((scope) => {
        scope.setTag('module', context.module);
        scope.setTag('errorCode', code);
        if (context.restaurantId) {
            scope.setTag('restaurantId', String(context.restaurantId));
        }
        scope.setFingerprint([context.module, code]);
        Sentry.captureException(err);
    });
    return true;
}

export { Sentry };
