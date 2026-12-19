# Environment Variables Reference

Generated from static inspection of `process.env` and `import.meta.env` usage across `apps/backend`, `apps/web`, `apps/customer-web`, `apps/mobile-rn`, and `apps/backend/scripts/`. **No actual values or secrets are included.**

## 1. Backend Core & Database (`apps/backend`)

| Variable | Req | Default | Module | Secret | Production Notes |
|---|---|---|---|---|---|
| `NODE_ENV` | Req | `development` | Core | No | Set `production` in staging/prod; enforces startup secret guards, `MONGO_AUTO_INDEX=false`, fail-closed idempotency/blacklists. |
| `PORT` | Opt | `8080` | Core | No | HTTP listen port behind reverse proxy. |
| `MONGODB_URI` / `MONGO_URI` | Req | — | Core / DB | Yes | Replica set URI (`?replicaSet=...`). Required for ACID multi-document loyalty & wallet transactions. Production guard rejects standalone MongoDB. |
| `MONGO_AUTO_INDEX` | Opt | `true` dev/test, `false` prod | Core / DB | No | Keep `false` in production; build indexes manually via `scripts/sync-indexes.ts`. |
| `REDIS_URL` | Req | `redis://localhost:6379` | Core / Cache / Queues | Yes | Required for BullMQ workers, distributed cron locks, rate limit stores, idempotency, and gift card reveal keys. |
| `API_URL` / `API_BASE_URL` | Opt | Request origin | Backend | No | Base API URL for building callback/unsubscribe links. |
| `FRONTEND_URL` | Opt | Allowed origin | Backend / CORS | No | Web admin SPA URL. |
| `CUSTOMER_WEB_URL` / `CUSTOMER_APP_URL` | Opt | Allowed origin | Customer / Messaging | No | Used for unsubscribe links and customer-web deep links in messages. |

## 2. Authentication, Encryption & Fail-Closed Security

| Variable | Req | Default | Module | Secret | Production Notes |
|---|---|---|---|---|---|
| `JWT_SECRET` | Req | Dev fallback | Auth | **Yes** | Min 32 chars. Rotating immediately invalidates all active access tokens (users must re-login). |
| `REFRESH_SECRET` | Req | Dev fallback | Auth | **Yes** | Distinct secret for refresh tokens. |
| `FIELD_ENCRYPTION_SECRET` | Req | Falls back to `ENCRYPTION_KEY` | Customer Privacy | **Yes** | AES key encrypting `Customer.phone`, emails, DOB. **CRITICAL:** rotating requires re-encrypting existing docs (see [secret-rotation.md](secret-rotation.md)). |
| `ENCRYPTION_KEY` | Opt | — | Legacy Encrypt | **Yes** | Legacy fallback alias for `FIELD_ENCRYPTION_SECRET`; migrate to `FIELD_ENCRYPTION_SECRET`. |
| `GIFTCARD_HMAC_SECRET` | Req | — | Gift Cards | **Yes** | HMAC-SHA256 secret hashing gift card codes. Changing prevents lookup of already-issued cards. |
| `GIFTCARD_REVEAL_KEY` | Req (prod) | — | Gift Cards | **Yes** | AES-256-GCM key for temporary plaintext reveal in Redis. Startup guard rejects reuse of `JWT_SECRET` or `GIFTCARD_HMAC_SECRET`. |
| `IDEMPOTENCY_FAIL_OPEN` | Opt | `false` | Payments / Money | No | Keep `false`/unset in production so payment/wallet/claim routes fail closed (`503`) if Redis is down without DB fallback. |
| `IDEMPOTENCY_FAIL_OPEN_REASON` | Cond | — | Security Guard | No | Required (>=12 chars) if `IDEMPOTENCY_FAIL_OPEN=true` is explicitly set in `NODE_ENV=production`; startup guard refuses unacknowledged fail-open. |
| `AUTH_BLACKLIST_FAIL_OPEN` | Opt | `false` | Auth | No | Keep `false`/unset in production so revoked tokens fail closed if Redis is down. |
| `AUTH_BLACKLIST_FAIL_OPEN_REASON` | Cond | — | Security Guard | No | Required (>=12 chars) if `AUTH_BLACKLIST_FAIL_OPEN=true` is explicitly set in `NODE_ENV=production`. |
| `PUBLIC_LINK_SECRET` | Opt | Falls back cleanly | Public Links | **Yes** | HMAC key signing public unsubscribe tokens (`GET/POST /api/public/unsubscribe`). |

## 3. Payment, Messaging, Printing, Push & Storage Gateways

| Variable | Req | Default | Module | Secret | Production Notes |
|---|---|---|---|---|---|
| `RAZORPAY_KEY_ID` | Cond | — | Payments / Wallet / GC | No (Public ID) | Required when online ordering, online wallet top-up, or online gift cards are active. |
| `RAZORPAY_KEY_SECRET` | Cond | — | Payments / Wallet / GC | **Yes** | Used with Razorpay SDK for order creation & payment verification. |
| `RAZORPAY_WEBHOOK_SECRET` | Req (prod w/ RZP) | — | Webhooks | **Yes** | Raw-body HMAC SHA-256 signature verification on `/api/online-orders/webhook`. |
| `RAZORPAY_API_BASE_URL` | Opt | Razorpay API default | Test / Load only | No | Leave **unset** in production. Only override against local fake servers in load/CI environments. |
| `LOOMIFLOW_API_URL` | Opt | Configured platform URL | WhatsApp | No | Override only for sandbox/fake test targets; keep default/configured URL in production. |
| `LOOMIFLOW_API_KEY` | Cond | — | WhatsApp | **Yes** | Platform API key for messaging templates. |
| `LOOMIFLOW_API_SECRET` | Cond | — | WhatsApp | **Yes** | Request signing secret for WhatsApp sends. |
| `LOOMIFLOW_WEBHOOK_SECRET` | Cond | Falls back to `WHATSAPP_WEBHOOK_SECRET` | Webhooks | **Yes** | Verifies incoming WhatsApp status/STOP webhooks with 5-minute timestamp replay window. |
| `WHATSAPP_WEBHOOK_SECRET` | Opt | — | Webhooks | **Yes** | Alias for `LOOMIFLOW_WEBHOOK_SECRET`. |
| `MSG91_API_URL` / `MSG91_API_BASE_URL` / `MSG91_LEGACY_BASE_URL` | Opt | Provider default | Test / Load only | No | Leave **unset** in production. Redirects SMS/OTP HTTP calls to local fake server in tests. |
| `FIREBASE_PROJECT_ID`, `FIREBASE_CLIENT_EMAIL`, `FIREBASE_PRIVATE_KEY`, `FIREBASE_SERVICE_ACCOUNT_KEY` | Req (prod) | — | Auth / FCM | **Yes** | Used for Firebase ID token verification and push notifications. |
| `QZ_PRIVATE_KEY` / `QZ_PRIVATE_KEY_FILE` | Opt | — | Thermal Printing | **Yes** | RSA key signing QZ Tray print challenges; rotate if historical repo copies were exposed. |
| `AWS_REGION`, `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, `S3_BUCKET_NAME`, `CLOUDFRONT_DOMAIN` | Cond | — | Media Storage | **Yes** | Menu imagery & PDF receipt storage. |

## 4. Feature Flags, Queues & Emergency Kill Switches

| Variable | Req | Default | Module | Secret | Production Notes |
|---|---|---|---|---|---|
| `JOURNEYS_ENABLED` | Opt | `false` | Messaging | No | Global gate for automated messaging journeys; keep `false` until Stage 5 of [pilot-plan.md](pilot-plan.md). |
| `DISABLE_LOYALTY_QUEUE` | Opt | `false` (`true` if test w/o Redis) | Queues | No | Leave `false`/unset in production so BullMQ event/award workers process normally. |
| `LOYALTY_REDEMPTION_KILL_SWITCH` | Opt | `false` | Loyalty Emergency | No | Blocks NEW point redemptions/OTP requests immediately (cached 30s; overridable live in Redis). |
| `COUPON_KILL_SWITCH` | Opt | `false` | Coupons Emergency | No | Blocks NEW coupon validations/reservations/commits without blocking reversals or bill settlement. |
| `WALLET_KILL_SWITCH` | Opt | `false` | Wallet Emergency | No | Blocks NEW wallet top-ups/spends/adjustments while keeping webhook captures and refunds alive. |
| `GIFTCARD_KILL_SWITCH` | Opt | `false` | Gift Card Emergency | No | Blocks NEW gift card issues/redeems while keeping reveals/voids/reversals alive. |
| `LOYALTY_EVENT_WORKER_CONCURRENCY` | Opt | `20` | Queues | No | Concurrency for `loyalty-events` worker. |
| `MESSAGING_QUEUE_RATE_PER_SEC` | Opt | `20` | Messaging Queue | No | Outbound template messages per second limiter across workers. |
| `MESSAGING_QUEUE_CONCURRENCY` | Opt | `5` | Messaging Queue | No | Worker concurrency for `journey-send` and `campaign-send`. |

## 5. Observability & Optional AI (`apps/backend`)

| Variable | Req | Default | Module | Secret | Production Notes |
|---|---|---|---|---|---|
| `METRICS_TOKEN` | Req (for ops) | Disabled when unset | Observability | **Yes** | Enables `GET /metrics` and `GET /health/deep` via `Authorization: Bearer <token>`. |
| `SENTRY_DSN` | Opt | — | Error Tracking | Yes (DSN) | Captures unhandled 5xx exceptions; expected business 4xx errors are excluded automatically. |
| `ANTHROPIC_API_KEY` | Opt | — | Insights AI | **Yes** | Optional. When unset, AI summary and copy assistant remain hidden even if toggled in DB. |
| `LLM_MODEL` | Opt (req w/ AI) | — | Insights AI | No | Explicit model identifier required by `Anthropic` client when `ANTHROPIC_API_KEY` is active (no model hardcoded). |
| `OPENROUTER_API_KEY` / `OPENROUTER_MODEL` | Opt | — | Legacy Assistant | **Yes** | Pre-existing restaurant chat assistant config (separate from Insights aggregate AI). |

## 6. Web, Customer-Web & Mobile Configuration (`apps/web`, `apps/customer-web`, `apps/mobile-rn`)

| Variable | Req | Default | App | Secret | Production Notes |
|---|---|---|---|---|---|
| `VITE_API_URL` | Req | — | web, customer-web | No | Public HTTPS backend `/api` origin. |
| `VITE_BACKEND_URL` | Req | — | web | No | Public HTTPS backend origin for sockets/uploads. |
| `VITE_SOCKET_URL` | Req | — | web, customer-web | No | Socket.IO server origin. |
| `VITE_RAZORPAY_KEY_ID` | Cond | — | customer-web | No | Razorpay public key ID (`rzp_live_...`) matching backend `RAZORPAY_KEY_ID`. |
| `VITE_FIREBASE_API_KEY`, `VITE_FIREBASE_AUTH_DOMAIN`, `VITE_FIREBASE_PROJECT_ID`, `VITE_FIREBASE_STORAGE_BUCKET`, `VITE_FIREBASE_MESSAGING_SENDER_ID`, `VITE_FIREBASE_APP_ID` | Req | — | web, customer-web | No (Public client config) | Must be restricted by allowed HTTP referrers in Google Cloud Console. |
| `apps/mobile-rn` `src/constants/api.ts` | Req | Configured env/build constant | mobile-rn | No | Mobile client embeds backend API origin at build time (verify staging vs production build flavors). |

## 7. CI, Load Testing & Smoke Script Variables (Non-Production Only)

- **CI / Tests:** `REQUIRE_REDIS_TESTS`, `FUZZ_SEED`, `FUZZ_OPS`
- **Load Harness (`scripts/load/load-runner.ts`):** `LOAD_PROFILE`, `LOAD_SCENARIO`, `LOAD_BASE_URL`, `LOAD_MONGODB_URI`, `LOAD_ALLOWED_HOSTS`, `LOAD_RESTAURANTS`, `LOAD_CUSTOMERS`, `LOAD_POS_RPS`, `LOAD_DURATION_SEC`, `LOAD_CONTENTION_CONCURRENCY`, `LOAD_WEBHOOK_COUNT`, `LOAD_EVENT_COUNT`, `LOAD_SOAK_DURATION_SEC`, `LOAD_SOAK_INVARIANT_SEC`, `LOAD_SOAK_SAMPLE_SEC`, `LOAD_SOAK_RPS`, `LOAD_TARGET_PREVIEW_P95_MS`, `LOAD_TARGET_PAY_P95_MS`, `LOAD_TARGET_ERROR_PCT`, `LOAD_MAX_HEAP_SLOPE_MB_PER_HR`, `LOAD_MAX_QUEUE_AGE_SEC`, `LOAD_QUIET_LOGS`, `LOAD_REPORT_JSON`, `FAKE_RAZORPAY_PORT`, `FAKE_RAZORPAY_LATENCY_MS`, `FAKE_LOOMIFLOW_PORT`, `FAKE_LOOMIFLOW_LATENCY_MS`, `FAKE_MSG91_PORT`, `FAKE_MSG91_LATENCY_MS`
- **Demo / Bench:** `DEMO_CUSTOMERS`, `DEMO_ORDERS`, `DEMO_DAYS`, `DEMO_RESTAURANT_ID`, `BENCH_CUSTOMERS`, `BENCH_ORDERS`, `BENCH_DAYS`
- **Staging Smoke (`scripts/smoke-loyalty.ts`):** `SMOKE_BASE_URL`, `SMOKE_ALLOW_TARGET`, `SMOKE_OWNER_TOKEN`, `SMOKE_OWNER_FIREBASE_TOKEN`, `SMOKE_MANAGER_TOKEN`, `SMOKE_WAITER_TOKEN`, `SMOKE_CUSTOMER_TOKEN`, `SMOKE_CUSTOMER_PHONE`, `SMOKE_CUSTOMER_ID`, `SMOKE_MENU_ITEM_ID`, `SMOKE_COUPON_CODE`, `SMOKE_REWARD_ID`, `SMOKE_WEBHOOK_SECRET`, `SMOKE_TEST_OTP`, `SMOKE_UNSUBSCRIBE_TOKEN`, `SMOKE_METRICS_TOKEN`, `SMOKE_REPORT_JSON`
- **Database Cleanup Tooling (`scripts/ops/find-test-data.ts`, `cleanup-test-data.ts`):** `OPS_ALLOWED_DB_NAMES` (explicit extra non-prod DB allow-list), `OPS_TEST_RESTAURANT_IDS`, `OPS_TEST_CUSTOMER_IDS` (comma-separated test entity IDs to inspect/clean)
