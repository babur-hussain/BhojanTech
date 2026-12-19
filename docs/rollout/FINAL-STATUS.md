# Final Release Readiness Status (`release/loyalty-rc1-final`)

This document records the honest final state of the BhojanTech Loyalty, Wallet, Gift Cards, Messaging, Insights & Mobile Release Candidate after the repository cleanup, production guards, ops tooling, and documentation passes.

---

## 1. Summary of Repository Cleanup (`cleanup-inventory.md`)

Full file-by-file evidence lives in [cleanup-inventory.md](cleanup-inventory.md).

### What Was Removed & Why
- **19 obsolete tracked files deleted (Commit `ad99959`):**
  - **One-off root/backend repair & codemod scripts (8):** `fix_old_orders.js`, `fix_remote.js`, `query_all_tables.js`, `apps/backend/fix_old_orders.js`, `apps/backend/fix-db-data.js`, `scripts/add_branch_to_models.js`, `scripts/patch_queries.js`, `scripts/patch_sockets.js` (zero code/script/CI references).
  - **OpenSSL CSR/serial build artifacts (5):** `qz-certs/ca.srl`, `qz-certs/server.csr`, `qz-certs/cert-chain.txt`, `apps/web/public/qz-certs/override.srl`, `apps/web/public/qz-certs/site.csr`.
  - **Dead route, duplicate lockfile & unused scaffold SVGs/images (6):** `apps/backend/src/routes/public/invoice.routes.ts` (0 bytes), `apps/customer-web/package-lock.json`, `apps/customer-web/src/assets/hero.png`, `apps/customer-web/src/assets/react.svg`, `apps/customer-web/public/favicon.svg`, `apps/customer-web/public/icons.svg`.
- **Placeholder & dead code pruned (Commit `c1f6a6d`):**
  - Removed fallback `'dummy'` AWS strings (`apps/backend/src/utils/s3.ts`), production `"dummy-*"` Firebase fallbacks (`apps/web/src/config/firebase.ts`), hardcoded URL literals in messaging default sample context (`services/messaging/templates.ts`), unused per-event `console.log` (`services/loyaltyEngine/events.ts`), and example contacts (`StaffDirectory.tsx`, `LoyaltyPage.tsx`, `RestaurantSettings.tsx`).
  - Removed unused dead helpers (`upsertCustomer` in `loyaltyService.ts`, `buildCouponSummary` in `couponEngine/rules.ts`), unused imports/locals, and **3 unused web packages** (`class-variance-authority`, `clsx`, `tailwind-merge` from `apps/web/package.json`).

### What Was Intentionally Kept & Why
- **Protected Do-Not-Delete Operational & Verification Suite:** All `tests/`, `__tests__/`, `money-fuzz.test.mjs`, `scripts/load/**` (harness & fakes), `scripts/smoke-loyalty.ts`, `scripts/preflight-indexes.ts`, `scripts/sync-indexes.ts`, `scripts/ops-killswitch.ts`, `scripts/diagnose-invariants.ts`, `scripts/seed-analytics-demo.ts`, `scripts/bench-insights.ts`, `docs/**`, `deploy/**`, `infra/**`, `.github/workflows/**`, `CHANGELOG.md`, `.nvmrc`, and mobile native directories (`android/`, `ios/`, `debug.keystore`, `google-services.json`, `GoogleService-Info.plist`).
- **QZ Public Certificates (`apps/web/public/override.crt`, `qz-certs/*.crt`):** Needed by restaurant POS stations to trust silent thermal printing; rotated alongside `QZ_PRIVATE_KEY` (see [secret-rotation.md](secret-rotation.md)).
- **Product Defaults (Not Dummy Data):** Default tiers (`BRONZE`–`PLATINUM`), built-in disabled-by-default journey/template catalogs, and configurable `programName` (default `"Loyalty Club"`, max 40 chars).
- **Legitimate UI Input Hint Outside Edit Scope / Permission-Restricted:** `apps/mobile-rn/src/screens/shared/SetupRestaurantScreen.tsx` kept its existing HTML/input `placeholder="9876543210"` unchanged (file returned filesystem `permission denied` on edit; pre-existing onboarding form hint, not loyalty data).
- **Frontend API Base URL Fallbacks (`VITE_API_URL`):** Existing fallbacks remain overridden by build-time env vars and require owner-specified production domains before build (`env-vars.md`).
- **Mobile Dependencies (`@gorhom/bottom-sheet`, etc.):** Left untouched in `apps/mobile-rn/package.json` per native autolinking safety rule.

---

## 2. Production Readiness Scorecard

| Area / Readiness Gate | Verification Method | Current Status | Owner Action Required |
|---|---|---|---|
| **Money Invariants & Atomicity** | `money-fuzz.test.mjs` (`100` CI ops + replica set) & `diagnose-invariants.ts` | **Verified locally** (Live Redis + `MongoMemoryReplSet`) | Run `diagnose-invariants.ts` before/after each rollout stage |
| **Queue & Cron Behavior (`BullMQ` + `IST`)** | `tests/hardening-task0.test.mjs`, `tests/clock-timezone.test.mjs` under `UTC` / `Asia/Kolkata` / `America/Los_Angeles` | **Verified locally** (Live `redis:7-alpine`) | Ensure managed Redis persistence (`AOF`) in prod |
| **Production Env & Boot Guards** | `apps/backend/src/utils/productionGuards.ts`, `tests/production-guards-routes.test.mjs` | **Verified by unit & infra tests** | Populate real secrets & leave test/fake overrides unset |
| **Route Inventory & AuthZ Audit** | `extractExpressRoutes` (`329` routes audited in `route-inventory.md`), `tests/security-audit.test.mjs` | **Verified (`0` unintended test/demo routes)** | Review `POST /api/messaging/test-send` allow-list acceptance |
| **DB Cleanup & Ops Tooling Guards** | `scripts/ops/find-test-data.ts`, `cleanup-test-data.ts`, `tests/ops-cleanup-tooling.test.mjs` | **Verified on `MongoMemoryReplSet`** | Never run cleanup against prod DB; use reversal/anonymize |
| **Non-Prod Script Guards** | `assertNotProductionEnv` / `assertNonProdDatabaseUri` in `seed-analytics-demo`, `bench-insights`, `load-runner`, `smoke-loyalty` | **Verified by unit test** | None (enforced automatically) |
| **Mobile Server-Authoritative Loyalty & Offline Block** | `apps/mobile-rn` `tsc --noEmit` + Jest suites (`__tests__/*`) | **Verified (`24+` Jest tests & typecheck)** | Configure prod `API_BASE_URL`; execute real device checklist |
| **Docs Links & Whole-Repo Secret Scan** | `scripts/check-docs-hygiene.mjs` (integrated into `ci.yml` + `nightly.yml` + optional pre-commit hook) | **Verified (`0` broken links, `0` tracked secret hits)** | Install optional pre-commit hook on developer laptops |
| **Historical Git Credentials** | `git` history scan documented in `security-review.md` SEC-11 & `cleanup-inventory.md` | **Open External Gate** | **MANDATORY:** Rotate MongoDB users & `QZ_PRIVATE_KEY` before deploy |
| **Legal & Tax Sign-Off (`legal-questions.md`)** | `docs/rollout/legal-questions.md` (consolidated by pilot stage) | **Open External Gate** | Obtain CA & legal counsel sign-off (especially Stage 4 wallet) |
| **Node 20.18.0 CI Run** | `.nvmrc` = `20.18.0`; local host ran `v26.13.1` | **Not verifiable locally (`v26.13.1` host)** | Confirm clean green run on GitHub Actions (`Node 20.18.0`) |
| **Real External Providers (Razorpay / LoomiFlow / MSG91 / Firebase)** | Tested only with local fakes & signed mocks; Meta template approval & LoomiFlow inbound webhook external | **Not verifiable in local sandbox** | Configure staging keys, get Meta templates approved, verify inbound webhook forwarding |
| **Full 2-Hour Staging Soak & Mobile Release Builds** | Local micro-soak (`70s`) & `LOAD_PROFILE=ci` passed; Android APK/AAB & iOS IPA builds not compiled here | **Not verifiable in local sandbox** | Execute `7200s` staging soak, run `smoke-loyalty.ts` on staging, test Android & iOS physical builds |
