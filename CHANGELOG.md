# Changelog

## Release Candidate: Loyalty, Wallet, Messaging & Insights (`release/loyalty-rc1`)

**Proposed Git Tag (Do Not Auto-Tag Until Go/No-Go Sign-Off):** `v1.1.0-loyalty-rc1`  
**Server API Capability Version:** `1` (`GET /api/me/capabilities`)  
**Breaking Changes:** **None.** All backend schemas, billing preview/pay fields, customer endpoints, and capabilities flags are strictly additive. Restaurants with new module flags set to `false` keep pre-existing POS/online billing behavior, and older mobile builds receive legacy compatibility while new mobile builds fall back cleanly to `LEGACY` on `404` and `UNKNOWN` on network outages.

---

### 1. Modules Included
- **Loyalty Engine Core & Tiers:** Append-only `LoyaltyTransaction`, FIFO `LoyaltyLot` expiry & reversal, `LoyaltyHold` atomic holds with delayed expiry + sweep, lifetime/rolling tiers, referrals, birthday multipliers, preventive POS daily caps, configurable `programName` (default `"Loyalty Club"`), and `POINTS_REDEEM` OTP gating.
- **Coupons Engine:** Shared & unique code pools (`CouponCode`), auto-apply & priority evaluation, `CouponCustomerUsage` limits, single coupon-or-voucher mutual exclusivity, optional `gstLineLevelDiscountAllocation`.
- **Rewards, Vouchers, Stamps & Milestones:** Points reward catalog, `RewardVoucher` lifecycle (claim/reserve/use/void/extend), `StampProgram`/`StampCard` accrual & auto-completion, `LoyaltyMilestone`, async BullMQ award retries (`loyalty-awards`).
- **Closed-Loop Wallet & Gift Cards:** Paid/Gift/Bonus wallet buckets (`Wallet`, `WalletTransaction`, `WalletBonusLot`), counter top-up (`CASH`, `UPI_COUNTER`, `CARD_COUNTER`), dual-approval refund & adjustment requests (`SELF_APPROVAL_FORBIDDEN`), gift cards (`GIFTCARD_HMAC_SECRET`, ephemeral `GIFTCARD_REVEAL_KEY` with automatic `GIFTCARD_REVEAL_FAILED` incident + audited reissue), Razorpay capture/refund/dispute webhook handlers.
- **Messaging & Automated Journeys:** DPDP purpose x channel granular `CustomerConsent` + immutable consent ledger, `MessageSuppression` (`STOP` / `STOP ALL` / anonymization), IST quiet hours (`21:30–09:00`), frequency caps, deterministic holdouts, Meta template approval sync, event-driven & win-back journeys (`BY_SEGMENT` reward attach), click/order attribution, failure-spike auto-disable & budget caps.
- **Insights, NBO, Anomalies & Optional AI:** `LoyaltyDailySnapshot` (05:00 IST), incremental + nightly 05:20 IST `CustomerMetrics` (RFM, deterministic churn, 12m revenue estimate), cohort/segment/offer/branch/staff analytics (`ANALYTICS_VIEW`, rate-limited/audited CSV `ANALYTICS_EXPORT`), deterministic next-best-offer chips + customer `nudges[]`, peer-MAD staff/customer anomaly alerts (`Alert`), optional PII-guarded (`assertNoPII`) aggregate-only AI weekly summary & template copy assistant.
- **Mobile POS Parity (`apps/mobile-rn`):** Keychain/Keystore JWT token storage (`react-native-keychain`), `src/loyalty/` server-authoritative `useBillOffers` hook, capabilities store (`LEGACY`/`LOADED`/`UNKNOWN`/`AUTH_ERROR`), offline queue block against loyalty/wallet money actions, `DirectPOS`, `BillingScreen`, `NewBillModal`, counter wallet/gift card screens, and Owner Loyalty Overview/Alerts.
- **DPDP & Operations Readiness:** `GET /customers/:id/data-export`, idempotent `POST /customers/:id/anonymize`, Prometheus `/metrics` & `/health/deep` (`METRICS_TOKEN`), `/ops/readiness`, `diagnose-invariants.ts`, `preflight-indexes.ts`, `sync-indexes.ts` (`MONGO_AUTO_INDEX=false` in prod), `ops-killswitch.ts`, production startup env/infra guards (`NODE_ENV=production`), `find-test-data.ts` & guarded `cleanup-test-data.ts`, whole-repo secret hygiene scan (`check-docs-hygiene.mjs` + optional `scripts/pre-commit-secret-check.sh`), load/soak harness (`scripts/load/`), and staging smoke script (`scripts/smoke-loyalty.ts`).

### 2. New Environment Variables (Values Never Committed)
- **Secrets & Security:** `FIELD_ENCRYPTION_SECRET`, `GIFTCARD_HMAC_SECRET`, `GIFTCARD_REVEAL_KEY`, `PUBLIC_LINK_SECRET`, `METRICS_TOKEN`, `IDEMPOTENCY_FAIL_OPEN`, `AUTH_BLACKLIST_FAIL_OPEN`, `MONGO_AUTO_INDEX`
- **Webhooks & Gateways:** `LOOMIFLOW_WEBHOOK_SECRET` (`WHATSAPP_WEBHOOK_SECRET`), `LOOMIFLOW_API_URL`, `LOOMIFLOW_API_KEY`, `LOOMIFLOW_API_SECRET`
- **Feature & Emergency Kill Switches:** `JOURNEYS_ENABLED`, `LOYALTY_REDEMPTION_KILL_SWITCH`, `COUPON_KILL_SWITCH`, `WALLET_KILL_SWITCH`, `GIFTCARD_KILL_SWITCH`
- **Queues & Concurrency:** `LOYALTY_EVENT_WORKER_CONCURRENCY`, `MESSAGING_QUEUE_RATE_PER_SEC`, `MESSAGING_QUEUE_CONCURRENCY`, `DISABLE_LOYALTY_QUEUE`
- **Optional Aggregate AI:** `ANTHROPIC_API_KEY`, `LLM_MODEL`
- **Test / Load / Smoke Overrides (Non-Prod Only):** `RAZORPAY_API_BASE_URL`, `MSG91_API_URL`, `MSG91_API_BASE_URL`, `MSG91_LEGACY_BASE_URL`, `REQUIRE_REDIS_TESTS`, `FUZZ_SEED`, `FUZZ_OPS`, `LOAD_*`, `SMOKE_*`

*(See [env-vars.md](docs/rollout/env-vars.md) for defaults and requirements.)*

### 3. BullMQ Queues & Scheduled Crons Added (Asia/Kolkata IST, `withRedisLock`)
- **BullMQ Queues:** `loyalty-events`, `loyalty-awards`, `journey-send`, `campaign-send`
- **Recurring Schedules:**
  - `*/5 * * * *` — `loyalty_hold_expiry_sweep` (expired loyalty/wallet holds, coupon/voucher reservations & pending top-ups)
  - `02:00 IST` — `expire_old_points` (lot backfill + FIFO points expiry)
  - `02:30 IST` — `loyalty_rolling_tier_downgrades`
  - `03:00 IST` — `reward_voucher_lifecycle` (voucher expiry + expiry notices)
  - `03:15 IST` — `wallet_bonus_expiry`
  - `03:30 IST` — `giftcard_expiry`
  - `04:00 IST` — `wallet_nightly_reconciliation`
  - `04:30 IST` — `messaging_template_sync` (LoomiFlow Meta template approval sync)
  - `05:00 IST` — `insights_daily_snapshot` (previous IST day `LoyaltyDailySnapshot`)
  - `05:20 IST` — `insights_customer_metrics` (`CustomerMetrics` batched cursor recompute)
  - `05:30 IST` — `insights_anomaly_scan` (7d/30d peer-MAD staff, branch & customer scan)
  - `06:00 IST` — `loyalty_birthday_milestones`
  - `10:30 IST` — `messaging_winback` (configurable `lapsedDays`, default `30 / 60 / 90`)
  - `Mondays 07:00 IST` — `insights_weekly_ai` (only if enabled & acknowledged)

### 4. Deployment & Verification Order
Follow [Deploy Order](docs/rollout/deploy-order.md) and [Release Checklist](docs/rollout/release-checklist.md): backup -> rotate credentials -> `preflight-indexes.ts` -> deduplicate -> `sync-indexes.ts --apply` -> deploy backend (flags off) -> run `smoke-loyalty.ts` -> enable [Staged Pilot Plan](docs/rollout/pilot-plan.md).
