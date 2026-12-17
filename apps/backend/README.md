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

## Commands

```bash
pnpm --filter @restaurant/backend typecheck
pnpm --filter @restaurant/backend build
pnpm --filter @restaurant/backend test
```
