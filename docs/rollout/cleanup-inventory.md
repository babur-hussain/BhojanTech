# Repository Cleanup Inventory (`release/loyalty-rc1-final`)

Audit of tracked cleanup candidates across the monorepo prior to file deletions, dummy-data removal, and dead-code pruning. No production source files were guessed—every classification below records file size, last commit date, reference search (`git grep` / `package.json` / CI), and secret-history status.

> [!NOTE]
> **Do-Not-Delete Protected Paths Verified Present (`Task 0`):**
> `apps/backend/tests/`, `apps/mobile-rn/__tests__/`, `money-fuzz.test.mjs`, `apps/backend/scripts/load/**`, `apps/backend/scripts/smoke-loyalty.ts`, `scripts/preflight-indexes.ts`, `scripts/sync-indexes.ts`, `scripts/ops-killswitch.ts`, `scripts/diagnose-invariants.ts`, `scripts/seed-analytics-demo.ts`, `scripts/bench-insights.ts`, `docs/**`, `deploy/**`, `infra/**`, `.github/workflows/**`, `CHANGELOG.md`, `.nvmrc`, mobile native `android/` & `ios/` assets (`debug.keystore`, `google-services.json`, `GoogleService-Info.plist`), and all `package.json` / CI / Docker / nginx / Metro / Gradle / Podfile targets remain protected.

---

## 1. Root & One-Off Migration / Repair Scripts

| Path | Size (Bytes) | Last Commit | Working-Tree Creds | Reference Evidence (`git grep`, CI, `package.json`) | Classification | Rationale |
|---|---|---|---|---|---|---|
| `fix_old_orders.js` | `1223` | `2026-05-17 (ea02a2e)` | Clean (`dotenv`) | `0` runtime/script/CI refs (narrative mention in `security-review.md` only) | **DELETE** | Ad-hoc order cleanup script; unused by runtime, builds, or CI. |
| `fix_remote.js` | `409` | `2026-05-26 (276dc14)` | Clean (`MONGODB_URI` env) | `0` runtime/script/CI refs (`security-review.md` SEC-11 narrative only) | **DELETE** | Ad-hoc one-off ObjectId patch script; obsolete & unused. |
| `query_all_tables.js` | `265` | `2026-05-26 (276dc14)` | None (`collection` stub) | `0` runtime/script/CI refs (`security-review.md` SEC-11 narrative only) | **DELETE** | Unfinished Data API snippet; zero imports or callers. |
| `apps/backend/fix_old_orders.js` | `1210` | `2026-05-17 (ea02a2e)` | Clean (`dotenv`) | `0` runtime/script/CI refs | **DELETE** | Duplicate copy of root `fix_old_orders.js`. |
| `apps/backend/fix-db-data.js` | `2015` | `2026-05-26 (61bca1e)` | Clean (`dotenv`) | `0` runtime/script/CI refs | **DELETE** | Early branchId backfill script from May 2026; unused. |
| `scripts/add_branch_to_models.js` | `1805` | `2026-04-22 (37179fa)` | None | `0` refs in repo | **DELETE** | One-time model codemod from initial commit; obsolete. |
| `scripts/patch_queries.js` | `1507` | `2026-04-22 (37179fa)` | None | `0` refs in repo | **DELETE** | One-time query codemod from initial commit; obsolete. |
| `scripts/patch_sockets.js` | `2460` | `2026-04-22 (37179fa)` | None | `0` refs in repo | **DELETE** | One-time socket codemod from initial commit; obsolete. |
| `test-create-branch.js`, `test-date.js`, `test-mongoose-date.js`, `test-order.js`, `test-pdf.js`, `test-user.ts`, `test-whatsapp.ts`, `test-zudio-pdf.js`, `test.webp` | `N/A` | Already absent | `N/A` | Not tracked in `HEAD` (`release/loyalty-rc1-ops`) | **N/A (Absent)** | Already removed prior to this branch; verified nonexistent. |

### Git History Secret Warning (`History Still Contains This — Rotation Required`)

Inspecting working-tree copies and prior git-history audit (`docs/rollout/security-review.md` SEC-11):
- **Ad-hoc historical scripts (`8de8b00`, `79c916c`, `166e691`, `37179fa`):** Git history still contains embedded `[REDACTED_MONGODB_SRV_URI]` connection strings in earlier revisions of root/backend scratch scripts (`apps/backend/fix_table.ts`, `query-menu.js`, `query_db*.js`, `test-*.js`, `get-restaurant-id.js`, etc.). Deleting working-tree scripts does **not** scrub history. **Action:** Rotate MongoDB Atlas database user passwords and restrict IP allowlists before go-live (see [secret-rotation.md](secret-rotation.md)).
- **Thermal Print Private Key History (`6678b0f`, `8de8b00` in `apps/web/src/utils/thermalPrint.ts`):** Earlier commits contained an embedded RSA private key block (`[REDACTED_PRIVATE_KEY_BLOCK]`). **Action:** Rotate `QZ_PRIVATE_KEY` and distribute updated `override.crt` trust certificates before go-live.

---

## 2. QZ Tray Certificates, CSRs & Serial Files

| Path | Size (Bytes) | Last Commit | Reference Evidence | Classification | Rationale |
|---|---|---|---|---|---|
| `apps/web/public/override.crt` | `1375` | `2026-06-01 (f30b12b)` | Referenced by `apps/web/src/pages/RestaurantSettings.tsx:552` (`href="/override.crt"`) and `apps/backend/src/routes/qz.routes.ts:24` | **KEEP** | Actively downloaded by restaurant cashiers from Web Settings to configure silent QZ Tray thermal printing. |
| `qz-certs/ca.srl` | `41` | `2026-06-01 (f30b12b)` | `0` runtime/code refs | **DELETE** | OpenSSL CA serial state file (build artifact). |
| `qz-certs/server.csr` | `1029` | `2026-06-01 (f30b12b)` | Referenced only by `qz-certs/generate.sh` | **DELETE** | OpenSSL certificate signing request (contains legacy hostname metadata; unused at runtime). |
| `qz-certs/cert-chain.txt` | `2859` | `2026-06-01 (f30b12b)` | Referenced only by `qz-certs/generate.sh` | **DELETE** | Intermediate/full cert chain artifact unused by app/QZ UI. |
| `apps/web/public/qz-certs/override.srl` | `41` | `2026-05-15 (6678b0f)` | `0` runtime/code refs | **DELETE** | OpenSSL CA serial file unnecessarily exposed in `public/`. |
| `apps/web/public/qz-certs/site.csr` | `1029` | `2026-06-01 (f30b12b)` | `0` runtime/code refs | **DELETE** | Certificate signing request exposed in `public/`; unused at runtime. |
| `override.crt` (root) | `1375` | `2026-06-01 (f30b12b)` | Byte-identical SHA-256 (`713a2a00...`) to `apps/web/public/override.crt` | **REVIEW** | Kept for now per Task 1 conservative rule; confirm whether deployment scripts expect root copy before deleting. |
| `qz-certs/ca.crt`, `qz-certs/server.crt`, `qz-certs/ext.cnf`, `qz-certs/generate.sh` | `229`–`1456` | `2026-06-01 (f30b12b)` | Offline OpenSSL provisioning scripts/public certs (`ca.crt` matches `override.crt`) | **REVIEW** | Keep during QZ cert rotation prep (`ext.cnf`/`generate.sh` hold legacy SAN metadata to update when rotating `QZ_PRIVATE_KEY`). |
| `apps/web/public/qz-certs/override.crt`, `apps/web/public/qz-certs/digital-certificate.txt`, `apps/web/public/qz-certs/full-chain.txt` | `1375`–`2859` | `2026-06-01 (f30b12b)` | Identical copies of `ca.crt`/`server.crt`/`cert-chain.txt` (`0` direct TSX refs) | **REVIEW** | Keep cautiously in case external POS onboarding docs point to `/qz-certs/*`; review after `QZ_PRIVATE_KEY` rotation. |

---

## 3. Empty Files, Lockfile Duplicates, Scaffold Assets & Oversized Binaries

| Path | Size (Bytes) | Last Commit | Reference Evidence | Classification | Rationale |
|---|---|---|---|---|---|
| `apps/backend/src/routes/public/invoice.routes.ts` | `0` | `2026-07-04 (960828e)` | Empty file (`0` bytes), `0` imports (public invoice PDF uses `public.routes.ts`) | **DELETE** | Empty dead route file. |
| `apps/customer-web/package-lock.json` | `70737` | `2026-05-15 (e41f643)` | Monorepo uses `pnpm` (`pnpm-lock.yaml`); `0` scripts reference `npm` lockfile | **DELETE** | Stray npm lockfile creating confusing stale dependency tree metadata. |
| `apps/customer-web/src/assets/hero.png` | `13057` | `2026-04-22 (37179fa)` | `0` refs in codebase | **DELETE** | Unused Vite starter template asset. |
| `apps/customer-web/src/assets/react.svg` | `4126` | `2026-04-22 (37179fa)` | `0` code imports in `apps/customer-web` | **DELETE** | Unused Vite starter template logo. |
| `apps/customer-web/public/favicon.svg` | `9522` | `2026-04-22 (37179fa)` | `0` refs (`customer-web/index.html` links `/vite.svg`) | **DELETE** | Unused starter favicon asset. |
| `apps/customer-web/public/icons.svg` | `5031` | `2026-04-22 (37179fa)` | `0` refs (`vite.config.ts` uses PNG PWA icons) | **DELETE** | Unused Vite starter sprite SVG. |
| `apps/customer-web/src/assets/vite.svg` | `8709` | `2026-04-22 (37179fa)` | Referenced by `apps/customer-web/index.html:5` (`href="/vite.svg"`) and `apps/web/index.html:6` | **KEEP** | Linked in HTML heads (note: owner should replace with branded restaurant favicon later). |
| `apps/web/public/food-carousel.lottie` | `8443` | `2026-04-22 (37179fa)` | Referenced by `apps/web/src/components/PageLoader.tsx:15` | **KEEP** | Active UI loading animation. |
| `apps/mobile-rn/ios/RestaurantApp/Images.xcassets/AppIcon.appiconset/icon-1024.png` | `811645` | `2026-12-16 (4ee0eb2)` | Referenced by `Contents.json:52` | **KEEP** | Protected iOS App Store 1024x1024 icon asset (only non-lockfile tracked file `> 500 KB`). |
| `pnpm-lock.yaml` | `854616` | `2026-12-19 (050c1cb)` | Monorepo lockfile (`CI` + `Dockerfile`) | **KEEP** | Core monorepo lockfile. |
| `apps/backend/scripts/optimize-s3-images.ts` | `6214` | `2026-04-22 (37179fa)` | Standalone manual maintenance script for S3 assets | **KEEP** | Useful operational image optimization tool; no creds embedded. |
| `apps/backend/fix*`, `dist/`, `coverage/`, `*.orig`, `>20`-line comment blocks | `—` | `—` | Repository scan found `0` tracked `dist/`, `build/`, `coverage/`, `.orig`, or `>20`-line comment blocks | **Clean** | Verified absent from git index (`.gitignore` hardening added in Task 2). |

---

## 4. Runtime Dummy Data & Code-Sweep Classifications (Pre-Task 3 Preview)

Legitimate product defaults (retained cleanly and editable in Admin UI, verified not leaked to customers when module is disabled):
- Default tier definitions (`BRONZE`, `SILVER`, `GOLD`, `PLATINUM`) & default earn/expiry rules (`getOrInitSettings`).
- Built-in Meta template definitions & journey schedules (`BUILT_IN_JOURNEYS`, `MessageTemplate` defaults — disabled by default via `isEnabled: false` and `JOURNEYS_ENABLED=false`).
- Synthetic test fixtures isolated under `apps/backend/tests/`, `apps/mobile-rn/__tests__/`, `scripts/load/`, `scripts/smoke-loyalty.ts`, and `scripts/seed-analytics-demo.ts` (protected by strict dev/test DB & `NODE_ENV != production` guards in Task 5).
