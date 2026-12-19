# Secret Rotation & Historical Scrubbing Runbook

Derived from [security-review.md](security-review.md) Section 4. Never print, commit, or paste secret values into tickets, logs, or chat transcripts.

---

## 1. Rotation Inventory & Order of Operations

| Credential Type | Reason / Trigger | Impact on Live Users / Systems | Verification Step |
|---|---|---|---|
| **1. MongoDB Atlas Database Users & Network Allowlist** | Flagged in historical commits (`8de8b00`, `79c916c`, `166e691`, `37179fa`); periodic hygiene | Zero downtime if creating a **new DB user** first, rolling `MONGODB_URI`, then disabling the old DB user. Tighten Atlas IP allowlist to production NAT IPs only. | `GET /health/deep` returns `mongo: ok` & `transactionsSupported: true`. Old DB user fails auth cleanly. |
| **2. QZ Tray Signing Key (`QZ_PRIVATE_KEY` + Override Cert)** | Historical key material removed from frontend in commit `6678b0f` / `8de8b0f` | **Printing client impact:** Desktop/tablet terminals running QZ Tray trust the public certificate paired with `QZ_PRIVATE_KEY`. When rotating `QZ_PRIVATE_KEY`, push/install the new public certificate to every thermal printing station **simultaneously** or via dual-cert transition so QZ Tray stops showing unsigned trust popups. | Test silent thermal KOT & invoice print on a live POS station after key + cert update. |
| **3. Firebase Service Account & API Key Restrictions** | `google-services.json` / `GoogleService-Info.plist` are tracked in mobile-rn | Restrict browser/mobile Firebase API keys in Google Cloud Console by **HTTP referrers**, **Android package name + release SHA-1**, and **iOS bundle ID**. Rotate backend `FIREBASE_PRIVATE_KEY` via GCP IAM key rotation (create new key -> deploy -> delete old key). | Login via web/mobile works; unallowed origin/bundle calls rejected; FCM push succeeds. |
| **4. Razorpay Keys & Webhook Secret** (`RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`) | Environment isolation / scheduled rotation | Rotate during low-traffic window (03:00–05:00 IST). Update Razorpay Dashboard webhook secret & backend `.env` together. | Send Razorpay test/sandbox ping or run smoke webhook step (`200 OK`); invalid signature returns `401`. |
| **5. LoomiFlow & MSG91 Credentials** (`LOOMIFLOW_API_KEY`, `LOOMIFLOW_API_SECRET`, `LOOMIFLOW_WEBHOOK_SECRET`, SMS keys) | Compromised provider key or scheduled rotation | Deploy new secret on backend & provider portal in lockstep; note `whatsapp.routes.ts` reads `LOOMIFLOW_WEBHOOK_SECRET` dynamically per request. | Inbound status webhook verified (`200`); outbound sandbox template succeeds. |
| **6. Ephemeral Signing Keys** (`METRICS_TOKEN`, `PUBLIC_LINK_SECRET`, `REFRESH_SECRET`) | Routine hygiene or leak response | Rotating `REFRESH_SECRET` forces re-login on next refresh; rotating `PUBLIC_LINK_SECRET` invalidates older unsubscribe tokens (new messages immediately carry fresh tokens); rotating `METRICS_TOKEN` requires updating Prometheus scraper config first. | `/metrics` accepts new token and returns `401` on old token. |
| **7. Session Signing Key (`JWT_SECRET`)** | Emergency containment / scheduled rotation | **High user impact:** Immediately invalidates **ALL** logged-in web, customer-web, and mobile sessions — every user & cashier is logged out and must re-authenticate. Schedule maintenance window + staff heads-up unless emergency. | Old JWT returns `401`; fresh login issues working JWT. |
| **8. Gift Card Hashing / Reveal Keys** (`GIFTCARD_REVEAL_KEY`, `GIFTCARD_HMAC_SECRET`) | Key rotation | `GIFTCARD_REVEAL_KEY` only protects 10-minute Redis ephemeral reveals; rotating cleanly only affects active <10m unrevealed purchases (use `reissue` if needed). **Never rotate `GIFTCARD_HMAC_SECRET` casually:** existing issued cards are hashed with the old secret and would fail lookup unless migrated! | `/ops/readiness` confirms `GIFTCARD_REVEAL_KEY` and `GIFTCARD_HMAC_SECRET` present & distinct. |
| **9. Customer Field Encryption Key (`FIELD_ENCRYPTION_SECRET`)** | Suspected compromise (**DANGEROUS — SEE SECTION 2**) | **CRITICAL:** `Customer.phone` (encrypted via `mongoose-field-encryption`) cannot be decrypted or searched by phone if `FIELD_ENCRYPTION_SECRET` changes without re-encrypting every `Customer` document first! | See offline/dry-run re-encryption procedure below. |

---

## 2. Dangerous Rotation: `FIELD_ENCRYPTION_SECRET` Resumable Re-Encryption Plan

**NEVER change `FIELD_ENCRYPTION_SECRET` in `.env` directly on a live database with existing `Customer` records.** Instead, follow a planned, verified, **dry-run-first** migration:

1. **Take full MongoDB backup & freeze writes (maintenance window)** — at minimum pause new customer signups/messaging during final cutover.
2. **Verify against a restored staging clone first (`DRY_RUN=true`)**:
   - Load every `Customer` document via cursor batch (`batchSize: 500`) using the existing encrypted-field helpers (`withEncryptedPhoneSelect` / `decryptCustomerRecord` with `OLD_FIELD_ENCRYPTION_SECRET`).
   - Count total documents, verify 100% decrypt to valid 10–15 digit phone / expected strings without throwing (`__enc_phone: false` edge cases checked).
   - Re-encrypt in memory with `NEW_FIELD_ENCRYPTION_SECRET`, verify round-trip decrypt matches plaintext 1:1, and write a checkpoint cursor (`lastProcessedId`) — zero DB mutations in dry run.
3. **Execute resumable batch write on maintenance window (`DRY_RUN=false`)**:
   - Maintain both `{ _id, reencryptedKeyVersion: 2 }` checkpointing so crashes resume cleanly without double-encrypting already-v2 rows (never blindly re-encrypt!).
   - Verify `computePhoneHash(phone)` deterministic lookup indexes match identically (`HMAC`/`SHA-256` lookup fields) and run `Customer.findByPhone` spot checks across sample records.
4. **Cut over env** to `FIELD_ENCRYPTION_SECRET=<NEW>`, start backend, and run smoke `customer-lookup` check.

---

## 3. OPTIONAL & NOT EXECUTED: Git History Scrubbing (`git filter-repo`)

> [!WARNING]
> **DO NOT rely on history rewriting instead of secret rotation.** Historical DB credentials and `QZ_PRIVATE_KEY` material found in git history MUST be rotated **FIRST** (Section 1). Assume any secret once committed to git has already been copied by forks, clones, CI caches, or search indexers.

We intentionally **have NOT rewritten git history** on `release/loyalty-rc1`. If the owner later chooses to purge those historical commits from the repository history after completing all rotations:

1. **Confirm every flagged secret has already been rotated and revoked.**
2. Take an offline mirror backup of the bare git repository.
3. Coordinate a hard code-freeze across all developers (every local clone must re-clone cleanly afterward).
4. Run `git filter-repo` (never legacy `filter-branch`) on a fresh `--mirror` clone using a `paths-from-file` or `replace-text` expression file stored outside the repo, targeting only the old ad-hoc script paths / exact redacted strings identified in [security-review.md](security-review.md).
5. Force-push rewritten refs (`git push --force --all && git push --force --tags`).
6. **Hosting provider cache cleanup:** Ask GitHub/GitLab support to garbage-collect dangling commits, pull-request snapshots, and CDN cached views on the repository, because force-pushing alone does not purge cached commit URLs held by the hosting platform.
7. Instruct all contributors to delete existing local clones and clone fresh from origin (never merge old clones back into rewritten history).

---

## 4. Whole-Repo Secret Scanning & Optional Local Git Hook

- **CI Enforcement:** `.github/workflows/ci.yml` and `.github/workflows/nightly.yml` run `node scripts/check-docs-hygiene.mjs` (`pnpm check:docs`), which scans all tracked files across `apps/`, `packages/`, `scripts/`, `docs/`, `deploy/`, `infra/`, and `.github/` for private key blocks, MongoDB SRV credentials, AWS/Anthropic/Razorpay/Stripe/GitHub/Slack key patterns, and internal domain leaks, as well as broken markdown links.
- **Optional Local Pre-Commit Hook (Zero New Dependencies):** Developers can enable pre-commit blocking of secrets and `.env` files locally:
  ```bash
  cp scripts/pre-commit-secret-check.sh .git/hooks/pre-commit
  chmod +x .git/hooks/pre-commit
  ```
