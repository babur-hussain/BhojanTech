# Release Go / No-Go Checklist (`release/loyalty-rc1`)

Complete **every** applicable gate below before moving traffic or enabling module flags. Any **FAIL** item blocks production release.

## 1. Credentials, Secrets & Access Controls

- [ ] **All flagged credentials rotated** per [secret-rotation.md](secret-rotation.md) (DB users referenced in historical scripts, printing signing key `QZ_PRIVATE_KEY`, Firebase key restrictions, Razorpay/LoomiFlow/MSG91 keys if reused across environments).
- [ ] **Dedicated distinct secrets set** in backend environment (`NODE_ENV=production`):
  - `JWT_SECRET` and `REFRESH_SECRET` (distinct, high entropy)
  - `FIELD_ENCRYPTION_SECRET` (backed up securely offline; never changed impulsively)
  - `GIFTCARD_HMAC_SECRET` and `GIFTCARD_REVEAL_KEY` (must be distinct from `JWT_SECRET` and `GIFTCARD_HMAC_SECRET`; startup guard enforces this)
  - `RAZORPAY_WEBHOOK_SECRET` and `LOOMIFLOW_WEBHOOK_SECRET`
  - `METRICS_TOKEN` (protects `/metrics` and `/health/deep`)
- [ ] **Fail-closed switches verified**: `IDEMPOTENCY_FAIL_OPEN` is unset/`false`; `AUTH_BLACKLIST_FAIL_OPEN` is unset/`false`.
- [ ] **Firebase API key restrictions** applied (Android package + release SHA-1, iOS bundle ID, web HTTP referrer) in cloud console.

## 2. Database Backup & Index Preparation

- [ ] **Full MongoDB replica-set snapshot/backup taken and restore-verified** onto an isolated test target before running any index creation or deployment.
- [ ] **Index preflight passed cleanly** (`apps/backend/scripts/preflight-indexes.ts` — strictly read-only):
  ```bash
  NODE_ENV=production pnpm --filter @restaurant/backend exec tsx scripts/preflight-indexes.ts
  ```
  Zero unexpected duplicate violations across unique/partial-unique indexes.
- [ ] **Duplicates remediated** (if preflight found any legacy duplicates, resolved in maintenance window before index build).
- [ ] **Production autoIndex disabled**: confirm `MONGO_AUTO_INDEX` is unset or `false` (`NODE_ENV=production` defaults to `false`).
- [ ] **Indexes built explicitly** via dry-run review then `--apply`:
  ```bash
  pnpm --filter @restaurant/backend exec tsx scripts/sync-indexes.ts --dry-run
  pnpm --filter @restaurant/backend exec tsx scripts/sync-indexes.ts --apply
  ```
- [ ] **MongoDB replica set active**: `transactionsSupported === true` verified on `/health/deep`.

## 3. Infrastructure, Queues & Safe Defaults

- [ ] **Redis 7.x reachable** and `REDIS_URL` configured (persistent AOF/snapshot recommended so BullMQ delayed hold/expiry jobs and idempotency keys survive restarts).
- [ ] **Default-off module posture confirmed**:
  - `JOURNEYS_ENABLED=false` initially
  - Per-restaurant loyalty/coupons/rewards/stamps/wallet/giftcards/aiInsights flags remain `false` until pilot stage entry
  - `LOAD_ALLOWED_HOSTS` and staging test env vars (`SMOKE_TEST_OTP`, fake URLs) are **unset** in production.
- [ ] **Cron & BullMQ workers live**: loyalty-events, loyalty-awards, journey-send, campaign-send workers healthy.

## 4. Verification & Drills

- [ ] **CI & Nightly suites green**: TZ matrix (`UTC`, `Asia/Kolkata`, `America/Los_Angeles`) with `REQUIRE_REDIS_TESTS=true`, money fuzz test, security audit test, docs hygiene check, mobile Jest, and all 4 package typechecks passing.
- [ ] **Load test report reviewed**: [load-test-report.md](load-test-report.md) passes latency, contention, webhook idempotency, backlog drain, and invariant gates.
- [ ] **Staging smoke script passed**: `SMOKE_ALLOW_TARGET=<staging-host> pnpm --filter @restaurant/backend exec tsx scripts/smoke-loyalty.ts` returned exit code `0`.
- [ ] **`GET /health/deep` returns 200 OK** (using `Authorization: Bearer <METRICS_TOKEN>`).
- [ ] **`GET /ops/readiness` (Owner Web -> Loyalty -> Readiness tab) reviewed**: zero red `FAIL` items on the pilot restaurant before enabling features.
- [ ] **Invariant diagnostic baseline clean**: `pnpm --filter @restaurant/backend exec tsx scripts/diagnose-invariants.ts` returns zero mismatches.
- [ ] **Kill-switch drill completed on staging**: verified `--set` and `--clear` via `scripts/ops-killswitch.ts` blocks new redemptions/wallet spends while keeping reversals, captures, and legacy cash billing functional.

## 5. Sign-Offs & Stage Gate

| Role | Verification Item | Status | Signed By / Date |
|---|---|---|---|
| Tech Lead | Preflight, sync-indexes, backup, smoke & load green | [ ] | |
| Operations / Support | Playbooks & kill-switch drill completed | [ ] | |
| Owner / Finance (CA) | Tax & GST treatment reviewed ([legal-questions.md](legal-questions.md)) | [ ] | |
| Legal Counsel | Wallet RBI closed-loop & DPDP items cleared for Stage 4+ | [ ] | |
