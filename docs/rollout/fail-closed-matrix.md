# Rate-Limit, Idempotency & Security Fail-Closed Matrix

This matrix documents every public, OTP, money, and admin-sensitive route and its exact runtime behavior in **production** when Redis is unavailable or degraded.

## 1. Rate Limiters (Public, Customer & OTP-Like Routes)

All limiters below use `RedisRateLimitStore` (`apps/backend/src/utils/redisCluster.ts`), which stores sliding counters in Redis when `redis.status === 'ready'` and **automatically falls back to a bounded in-memory `Map` (`fallbackHits`, capped at 10k keys with periodic expiry purge)** if Redis is unreachable or throws. **No sensitive route silently disables rate limiting when Redis goes down.**

| Route | Limiter | Window & Cap | Rate-Limit Key | Behavior When Redis Down (Production) |
|---|---|---|---|---|
| `POST /api/customer-auth/send-otp` | `otpSendLimiter` | 15m / 5 | IP | Enforces per-process 5 req / 15m via `RedisRateLimitStore` local fallback |
| `POST /api/customer-auth/verify-otp` | `otpVerifyLimiter` | 15m / 10 | IP | Enforces per-process 10 req / 15m via `RedisRateLimitStore` local fallback |
| `POST /api/billing/wallet/otp/request` | `walletOtpRequestLimiter` | 10m / 3 | `restaurantId:customerPhone` (fallback IP) | Enforces local fallback limit; OTP hash falls back to bounded in-memory store in non-cluster single-node setups |
| `POST /api/billing/wallet/otp/verify` | `walletOtpVerifyLimiter` | 10m / 10 | `restaurantId:customerPhone` (fallback IP) | Enforces local fallback limit; consumed JWT `jti` checked in memory if Redis unavailable |
| `POST /api/loyalty/otp/request` | `pointsOtpLimiter` | 5m / 15 | `restaurantId:customerId\|phone` | Enforces local fallback limit + SMS OTP cooldown |
| `POST /api/loyalty/otp/verify` | `pointsOtpLimiter` | 5m / 15 | `restaurantId:customerId\|phone` | Enforces local fallback limit + single-use token verification |
| `GET/POST /api/public/unsubscribe` | `publicUnsubLimiter` | 1m / 20 | IP | Enforces local fallback limit; token validated cryptographically via HMAC-SHA256 |
| `POST /api/customer/giftcards/redeem` | `giftCardRedeemLimiter` | 1h / 10 | `customerId:IP` | Enforces BOTH HTTP rate limit (local fallback) AND persistent 5-failure 1h lockout |
| `GET /api/customer/giftcards/:id/reveal` | `giftCardRevealLimiter` | 1m / 15 | `customerId:IP` | Enforces local fallback limit; if reveal Redis key lost in prod -> marks `revealFailed` & opens incident (admin reissue path) |
| `POST /api/customer/wallet/topup` & `giftcards/purchase` | `topupCreateLimiter` | 1h / 10 | `customerId` (fallback IP) | Enforces local fallback limit + DB `idempotencyKey` unique index |
| `POST /api/customer/coupons/validate` | `validateLimiter` | 1m / 30 | `customerId` (fallback IP) | Enforces local fallback limit; neutral `INVALID_COUPON` response |
| `POST /api/billing/coupon/validate` | `staffCouponValidateLimiter` | 1m / 120 | `userId` (fallback IP) | Enforces local fallback limit |
| `POST /api/billing/voucher/validate` | `staffVoucherValidateLimiter` | 1m / 120 | `userId` (fallback IP) | Enforces local fallback limit |
| `POST /api/customer/loyalty/quote` | `quoteLimiter` | 1m / 30 | `customerId` (fallback IP) | Enforces local fallback limit |
| `POST /api/customer/rewards/:id/claim` | `claimLimiter` | 1m / 10 | `customerId` (fallback IP) | Enforces local fallback limit |
| `GET/PUT /api/customer/preferences` | `prefsLimiter` | 1m / 30 | `customerId` (fallback IP) | Enforces local fallback limit |
| `GET /api/online-orders/:restaurantId/customer/:phone` | `lookupLimiter` | 1m / 20 | IP | Enforces per-IP cap |
| `POST /api/online-orders/create` | `orderCreationLimiter` | 1m / 10 | IP | Enforces per-IP cap |
| `POST /api/whatsapp/status-webhook` | `whatsappWebhookLimiter` | 1m / 300 | IP | Enforces local fallback limit + dynamic HMAC-SHA256 verification + optional replay timestamp window |
| `GET /api/insights/customers/export` | `exportLimiter` | 1m / 5 | IP / actor | Enforces local fallback limit + `ANALYTICS_EXPORT` + `AuditLog` |
| `GET /api/customers/:id/data-export` & `anonymize` | `dsrRateLimiter` | 1m / 15 | IP | Enforces cap + `LOYALTY_MANAGE`/`OWNER` + `AuditLog` |
| `GET /api/loyalty/diagnostics` | `diagnosticsLimiter` | 1m / 6 | IP | Enforces local fallback limit + `OWNER` role + bounded 6s runtime |

## 2. Fail-Closed Security Gates (`NODE_ENV=production` When Redis Is Unavailable)

| Mechanism | Scopes | Behavior When Redis Down (`NODE_ENV=production`) | Override / Fallback |
|---|---|---|---|
| **JWT Blacklist (`requireAuth` & `refreshAccessToken`)** | All authenticated staff endpoints | **FAIL CLOSED (`503`)** (`AUTH_REVOCATION_UNAVAILABLE`) so logged-out/revoked tokens cannot be reused | None (must restore Redis) |
| **HTTP Idempotency (`withIdempotency` / `ensureIdempotencyOr503`)** | `direct_bill`, `billing_pay`, `wallet_topup`, `wallet_adjust`, `giftcard_issue`, `giftcard_purchase`, `giftcard_redeem`, `giftcard_reissue`, `reward_claim`, `points_redeem` | **FAIL CLOSED (`503` + `Retry-After: 5`)** (`IDEMPOTENCY_UNAVAILABLE`) unless the route declares `dbIdempotencyFallback: true` (backed by MongoDB unique `idempotencyKey` index) | `IDEMPOTENCY_FAIL_OPEN=true` env flag (emergency only) or `dbIdempotencyFallback: true` on DB-unique routes |
| **Idempotency Payload Mismatch (`withIdempotency`)** | All `withIdempotency` money routes | Canonical SHA-256 hash stored alongside response in `idem:res:<scope>:<restaurantId>:<userId>:<key>`; reuse with different body returns **`409 IDEMPOTENCY_PAYLOAD_MISMATCH`** | None |
| **Gift Card Reveal (`GIFTCARD_REVEAL_KEY`)** | `purchaseGiftCardStart` / `activateGiftCardFromWebhook` / `revealGiftCardCode` | **FAIL CLOSED** for storing transient plaintext in memory in prod -> marks `revealFailed: true`, opens `GIFTCARD_REVEAL_FAILED` incident, admin uses `POST /giftcards/:id/reissue` | Dedicated env secret required at startup in production (`validateStartupSecrets`) |
| **Metrics & Deep Health (`GET /metrics`, `GET /health/deep`)** | Internal observability | Disabled (`404`) when `METRICS_TOKEN` unset; constant-time bearer comparison (`401`) when set | `METRICS_TOKEN` env var |
