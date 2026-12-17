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
- `GIFTCARD_HMAC_SECRET`: Required in `NODE_ENV=production` (min 16 chars, recommended 32+ chars random hex). Used as the server HMAC-SHA256 secret for gift card code lookup hashes and transient AES-256-GCM reveal cache. Server startup fails immediately in production if missing.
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
