# Deployment Order & Compatibility Rules (`release/loyalty-rc1`)

Follow this sequence strictly. Never deploy backend code or enable pilot flags before index preflight and index synchronization succeed.

## 1. Strict Ordered Rollout Steps

1. **Take & Verify Database Backup**
   - Snapshot the production MongoDB replica set and confirm backup restore integrity in an isolated test environment.
2. **Rotate Credentials & Restrict Keys**
   - Complete all required secret rotations from [secret-rotation.md](secret-rotation.md) (especially DB users referenced in older git commits and `QZ_PRIVATE_KEY`) and configure distinct secrets (`GIFTCARD_REVEAL_KEY`, `GIFTCARD_HMAC_SECRET`, `METRICS_TOKEN`, `JWT_SECRET`, `REFRESH_SECRET`, `FIELD_ENCRYPTION_SECRET`).
3. **Run Read-Only Index Preflight**
   - Run `apps/backend/scripts/preflight-indexes.ts` against the target database:
     ```bash
     pnpm --filter @restaurant/backend exec tsx scripts/preflight-indexes.ts
     ```
   - Inspect collection counts, estimated index build durations, and duplicate key reports for all new unique/partial-unique indexes in [index-inventory.md](index-inventory.md).
4. **Fix Any Pre-Existing Duplicates**
   - If preflight reports duplicate keys (e.g., duplicate referral codes or malformed historic phone hashes), deduplicate cleanly before attempting unique index creation. Do **not** proceed to step 5 until preflight reports zero blocking duplicates.
5. **Synchronize Indexes Explicitly (`MONGO_AUTO_INDEX=false`)**
   - Preview all missing/changed indexes:
     ```bash
     pnpm --filter @restaurant/backend exec tsx scripts/sync-indexes.ts --dry-run
     ```
   - Apply index creations (never drops indexes automatically):
     ```bash
     pnpm --filter @restaurant/backend exec tsx scripts/sync-indexes.ts --apply
     ```
6. **Deploy Backend (`apps/backend`) With All New Feature Flags OFF**
   - Verify `.env` has `NODE_ENV=production`, `MONGO_AUTO_INDEX=false`, `JOURNEYS_ENABLED=false`, and zero test overrides (`RAZORPAY_API_BASE_URL`, `MSG91_API_URL`, `IDEMPOTENCY_FAIL_OPEN`).
   - Build & deploy backend (`pnpm --filter @restaurant/types build && pnpm --filter @restaurant/backend build`).
   - Confirm startup logs show:
     - `Mongo autoIndex policy: disabled`
     - Zero fallback standalone-Mongo transaction warnings (`transactionsSupported: true`)
     - Redis connected and BullMQ workers started (`loyalty-events`, `loyalty-awards`, `journey-send`, `campaign-send`)
7. **Verify Health & Run Pre-Pilot Smoke Suite**
   - Query `GET /health/deep` with `Authorization: Bearer <METRICS_TOKEN>` -> confirm `mongo: ok`, `transactionsSupported: true`, `redis: ok`, worker heartbeats updating, and required secret presence booleans `true`.
   - Run `scripts/smoke-loyalty.ts` against staging (or a designated `SMOKE-` sandbox restaurant on pre-prod with `SMOKE_ALLOW_TARGET` explicitly matching the host). Confirm exit code `0`.
   - Run `scripts/diagnose-invariants.ts` -> confirm zero invariant mismatches.
8. **Enable Pilot Restaurant Flags Per Staged Plan**
   - Follow [pilot-plan.md](pilot-plan.md) Stage 1 -> Stage 6 rather than flipping all features on at once.
9. **Deploy Web Admin (`apps/web`) & Customer Web (`apps/customer-web`)**
   - Rebuild and publish static bundles with updated `packages/types` (`pnpm --filter @restaurant/web build && pnpm --filter @restaurant/customer-web build`).
   - Verify Owner -> Loyalty -> **Readiness** tab shows green/amber as expected for each stage.
10. **Release Mobile App (`apps/mobile-rn`) Gradually (Staged Store Rollout)**
    - Publish Android/iOS builds from `release/loyalty-rc1` using production API base URLs and release keystore/provisioning (never `debug.keystore`).

---

## 2. Mobile <-> Backend Version Compatibility Matrix

| Mobile Build | Backend Version | Behaviour & Guarantees | Known Edge Cases |
|---|---|---|---|
| **New Mobile (`loyalty-rc1`)** | **Old Backend (pre-`loyalty-rc1`)** | Mobile calls `GET /api/me/capabilities`; HTTP `404` transitions capabilities store to `LEGACY` state. Hides all new loyalty/coupon/wallet/suggestion panels and preserves exact pre-release POS billing flow (including legacy client-side math). | Do not ship mobile with `capabilities` hard-required; `404` -> `LEGACY` handles mixed upgrades safely. |
| **New Mobile (`loyalty-rc1`)** | **New Backend (`loyalty-rc1`)** | Full server-authoritative preview/pay, `useBillOffers` intent state, mutual exclusivity, OTP verification, offline loyalty enqueue block, and Keychain token storage. If network drops (`5xx`/timeout), state becomes `UNKNOWN` (retries with backoff, shows non-blocking banner, allows cash/plain billing without client-side discount math). | Ensure Redis is healthy in production so preview/payment idempotency never triggers `503` on retry. |
| **Old Mobile (pre-`loyalty-rc1`)** | **New Backend (`loyalty-rc1`, all new flags OFF)** | Additive API compatibility preserves legacy `/billing/*`, `/orders/*`, and `/customers/*` contracts identically. Zero behavior change for billing when new flags remain off. | None. |
| **Old Mobile (pre-`loyalty-rc1`)** | **New Backend (`loyalty-rc1`, new flags ON)** | Legacy `/billing/direct` accepts old requests cleanly unless the restaurant enables `redemptionOtpThresholdPoints` OR manual wallet/coupon rules requiring mobile UI. | **Important:** For a restaurant with **old mobile builds in active POS use**, wait until staff tablets update to `loyalty-rc1` before enabling `redemptionOtpThresholdPoints`, `walletSpendOtpThresholdINR`, `loyalty` redemptions, or wallet payments on mobile POS—old mobile apps lack OTP prompt flows and server preview breakdown UI. |
