# BhojanTech Backend

## Node Version

Use the Node 20 LTS version pinned in `.nvmrc` (`20.18.0`):

```bash
nvm use
```

`@sentry/profiling-node` relies on prebuilt native binaries targeting Node LTS ABIs.

## Environment Variables

- `REDIS_URL`: Redis connection URL (default `redis://localhost:6379`). Used for token blacklist checks, distributed cron locks, rate limit stores, and BullMQ queues.
- `AUTH_BLACKLIST_FAIL_OPEN`: Set to `true` only if you intentionally want `requireAuth` and token refresh to fail OPEN (proceed without blacklist lookup) when Redis is unreachable in `NODE_ENV=production`. By default, `NODE_ENV=production` fails CLOSED with HTTP `503` + `Retry-After: 30`; `development` and `test` fail open so local runs without Redis work out of the box.
- `IDEMPOTENCY_FAIL_OPEN`: Set to `true` only as an emergency override if Redis is down in `NODE_ENV=production`. By default, fail-closed idempotency guards for payment, wallet, gift card, top-up, claim, and redeem routes return HTTP `503` + `Retry-After: 5` when Redis is unavailable unless the route declares an explicit DB-level unique `idempotencyKey` fallback. `development` and `test` bypass cleanly.
- `GIFTCARD_HMAC_SECRET`: Required in `NODE_ENV=production` (min 16 chars, recommended 32+ chars random hex). Used as the server HMAC-SHA256 secret for gift card code lookup hashes. Server startup fails immediately in production if missing.
- `GIFTCARD_REVEAL_KEY`: Required in `NODE_ENV=production` (min 16 chars; recommended distinct 32+ chars random hex, never reused from `JWT_SECRET` or `GIFTCARD_HMAC_SECRET`). Used exclusively for AES-256-GCM encryption of temporary post-checkout gift card code reveals in Redis. Server startup fails immediately in production if missing.
- `REQUIRE_REDIS_TESTS`: Set to `true` (used in CI) to require a reachable `REDIS_URL` and fail if `requiresRedis` tests would otherwise skip.
- `ANTHROPIC_API_KEY` & `LLM_MODEL`: Optional; only required when an owner explicitly enables AI Insights (`aiInsightsEnabled` + consent acknowledgement). No model name is hardcoded.
- `JOURNEYS_ENABLED`: Global kill switch for automated customer journeys and campaign sends (`'true'` to enable; defaults to disabled `'false'`).
- `MESSAGING_QUEUE_RATE_PER_SEC`: BullMQ worker rate limit per second for `journey-send` / `campaign-send` (default `20`).
- `MESSAGING_QUEUE_CONCURRENCY`: BullMQ worker concurrency for messaging queues (default `5`).

## LoomiFlow WhatsApp Webhook Contract

`POST /api/whatsapp/status-webhook` (verified by HMAC `x-webhook-signature` using `LOOMIFLOW_WEBHOOK_SECRET`):
- **Delivery Status Update** (`event`: `'message.sent' | 'message.delivered' | 'message.read' | 'message.failed' | 'status'`): expects `{ metaMessageId | messageId, correlationId?, status: 'QUEUED' | 'SENT' | 'DELIVERED' | 'READ' | 'FAILED', errorCode?, errorMessage?, timestamp? }`. Updates `MessageLog` monotonically and trips `BOUNCED` suppression after 2 consecutive permanent bounce failures.
- **Inbound Message** (`event`: `'message.inbound'`): expects `{ from, text?, buttonPayload?, restaurantId?, messageId?, timestamp? }`. Matches restaurant opt-out keywords (`STOP`, `UNSUBSCRIBE`, `STOP ALL`, `BAND`, `बंद`) and opt-in keywords (`START`, `SUBSCRIBE`), updates the immutable `CustomerConsent` ledger + `MessageSuppression`, and replies with a confirmation notice.

## Commands

```bash
pnpm --filter @restaurant/backend typecheck
pnpm --filter @restaurant/backend build
pnpm --filter @restaurant/backend test
```
