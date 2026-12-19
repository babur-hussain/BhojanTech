# Staged Loyalty Rollout & Pilot Plan (Stages 0–6)

Roll out one module layer at a time for a small pilot group of branches/restaurants. Never skip a stage gate or leave an explicit rollback trigger unmonitored.

---

## Stage 0 — Staging Validation & Infrastructure Gate

- **Entry Criteria:** `release/loyalty-rc1` deployed to staging (`NODE_ENV=production`, `MONGO_AUTO_INDEX=false`), `preflight-indexes.ts` and `sync-indexes.ts` passed, backup restore drill verified.
- **Exact Settings:** All per-restaurant module flags `false`; `JOURNEYS_ENABLED=false`; staging uses sandbox Razorpay & Fake/Sandbox messaging providers only.
- **Duration:** 2–3 days before production Stage 1.
- **Daily Checks:**
  - `pnpm --filter @restaurant/backend exec tsx scripts/smoke-loyalty.ts` passes cleanly (`exit 0`).
  - `GET /health/deep` green (`transactionsSupported: true`, `redis: ok`, worker heartbeats fresh).
  - [load-test-report.md](load-test-report.md) targets met with `0` invariant mismatches.
- **Exit Criteria:** Mobile + Web POS tested on physical printer/payment hardware in staging; zero failing readiness items on pilot restaurant (`GET /ops/readiness`).
- **Rollback Trigger:** Any invariant violation (`> 0`), 5xx rate `> 0.1%`, or failed smoke check blocks promotion to Stage 1.

---

## Stage 1 — Points & Tiers Only

- **Entry Criteria:** Stage 0 signed off; old POS mobile devices updated to `release/loyalty-rc1` if OTP threshold is used.
- **Exact Suggested Starting Settings (`LoyaltySettings`):**
  - `isEnabled: true`, `pointsPerRupee: 0.1` (~1 point per Rs 10), `pointsPerRupeeRedemption: 1` (1 pt = Rs 1 -> 10% top-tier headline or tune via [program-design.md](program-design.md))
  - `minimumRedemptionPoints: 100`, `maxRedemptionPercent: 25`, `expiryMonths: 12`
  - `maxPointsRedeemedPerCustomerPerDay: 500`, `redemptionOtpThresholdPoints: 100`
  - `couponsEnabled: false`, `rewardsEnabled: false`, `stampsEnabled: false`, `walletEnabled: false`, `giftCardsEnabled: false`, `JOURNEYS_ENABLED=false`
- **Duration:** 14 days (covers 2 full weekend peaks).
- **Daily Checks:** Daily POS vs `LoyaltyTransaction` summary, `diagnose-invariants.ts` (`0` mismatches), average checkout latency p95 `< 800ms`.
- **Exit Criteria:** Zero billing errors/incidents; cashier lookup + OTP redemption works smoothly during dinner rush; point breakage/liability tracks within modeled estimate.
- **Rollback Trigger:** Any `LOYALTY_LOT_MISMATCH` / `LOYALTY_LEDGER_MISMATCH` `>= 1`, API 5xx `> 0.5%` for 5m, or checkout latency p95 `> 1200ms` -> set `LOYALTY_REDEMPTION_KILL_SWITCH=true`.

---

## Stage 2 — Coupons & Vouchers

- **Entry Criteria:** Stage 1 clean for >= 7 consecutive days; CA approved GST discount treatment & line-level allocation toggle ([legal-questions.md](legal-questions.md)).
- **Exact Suggested Settings:**
  - Enable `couponsEnabled: true`; configure `gstLineLevelDiscountAllocation` per CA guidance.
  - Launch max 2 bounded campaigns initially (e.g., `FLAT` Rs 50 above Rs 499, `perCustomerLimit: 1`, explicit `validTo` end date <= 30 days).
  - Mutual exclusivity (`one coupon OR one voucher per bill`) verified in POS UI.
- **Duration:** 7–14 days.
- **Daily Checks:** `CouponRedemption` count vs `Coupon.usageCount` (`COUPON_USAGE_MISMATCH == 0`), coupon discount % of revenue, rate-limit `429` logs on coupon validation endpoints.
- **Exit Criteria:** Zero discount-overflow (`INVOICE_DISCOUNT_OVERFLOW == 0`), zero GST invoice reconciliation errors, coupon abuse/sharing absent.
- **Rollback Trigger:** GST invoice mismatch `>= 1`, runaway coupon discount `> 15%` of daily gross revenue, or unintended stacking -> set `COUPON_KILL_SWITCH=true`.

---

## Stage 3 — Rewards Catalogue, Stamp Cards & Milestones

- **Entry Criteria:** Stage 2 clean; operational stock/kitchen readiness for any free-item reward templates.
- **Exact Suggested Settings:**
  - `rewardsEnabled: true`, `stampsEnabled: true`, `maxActiveVouchersPerCustomer: 5`, `maxManualVouchersPerDay: 10`, `voucherExtensionDaysOnOrderCancel: 7`.
  - Launch 1 stamp card (e.g., 5 visits >= Rs 299 -> Rs 100 voucher) + 2–3 catalogue rewards (priced cleanly above `minimumRedemptionPoints`).
- **Duration:** 14 days.
- **Daily Checks:** BullMQ `loyalty-awards` failure count (`0`), `RewardVoucher` state mismatches (`0`), manual voucher audit trail (`AuditLog`).
- **Exit Criteria:** Stamps accrue and complete idempotently across POS & online orders; order cancellations cleanly restore vouchers/stamps without duplicates.
- **Rollback Trigger:** Duplicate voucher issuance (`>= 1`) or `loyalty-awards` queue backlog `> 60s` for >10m -> disable `rewardsEnabled` / `stampsEnabled`.

---

## Stage 4 — Closed-Loop Wallet & Gift Cards (LEGALLY GATED)

> [!CAUTION]
> **Hard Legal Gate:** Do **not** enter Stage 4 until **all Stage-4-blocking rows** in [legal-questions.md](legal-questions.md) (RBI closed-loop PPI boundary, GST treatment of top-ups & bonus, gift card validity, cash top-up caps, and refund/breakage terms) are explicitly signed off by the Owner's CA and Legal Counsel.

- **Entry Criteria:** All Stage 4 legal/tax blockers cleared; `GIFTCARD_HMAC_SECRET`, `GIFTCARD_REVEAL_KEY`, and `RAZORPAY_WEBHOOK_SECRET` verified in `/ops/readiness`; backup & webhook resend tested.
- **Exact Suggested Caps (`WalletSettings`):**
  - `walletEnabled: true`, `giftCardsEnabled: true`
  - `maxWalletBalanceINR: 5000`, `maxTopupPerTransactionINR: 2000`, `maxTopupPerDayINR: 3000`
  - `walletSpendOtpThresholdINR: 200`, `maxWalletRedemptionPercentPerBill: 100`
  - Dual approval threshold enabled (`refundApprovalThresholdINR: 500`); `bonusExpiryDefaultDays: 30`.
- **Duration:** 14–21 days with tight INR caps before raising caps.
- **Daily Checks:** Nightly wallet reconciliation (`0` mismatches), counter top-up cash vs `GET /wallet/daily-report`, open `GIFTCARD_REVEAL_FAILED` or chargeback incidents (`0`), `WalletHold` backlog (`0` stale holds).
- **Exit Criteria:** 100% clean reconciliation across cash/UPI/card counter top-ups, Razorpay webhooks, gift card issues/redeems, and zero unresolved disputes.
- **Rollback Trigger:** Any `WALLET_LEDGER_MISMATCH >= 1`, unexplained paid-bucket variance, or webhook signature failure burst -> set `WALLET_KILL_SWITCH=true` and `GIFTCARD_KILL_SWITCH=true`.

---

## Stage 5 — Messaging & Automated Journeys (Three-Step Gate)

- **Entry Criteria:** Stage 1+ stable; DPDP consent notice wording & legacy opt-in decision signed off ([legal-questions.md](legal-questions.md)); Meta templates `APPROVED`; `consentCaptureEnabled: true`; `legacyOptInTreatment: 'STRICT_OPT_IN'`.
- **Three Mandatory Sub-Phases:**
  1. **5A — Dry-Run / Fake Sender (3 days):** `JOURNEYS_ENABLED=true` pointed at sandbox/fake sender in staging only OR logging-only mode verifying holdout determinism, quiet hours (`21:30–09:00` IST), frequency caps, and `{{n}}` rendering.
  2. **5B — Internal Staff Phone Whitelist (5 days):** Enable only 1 utility confirmation + 1 win-back journey (default lapsedDays `30 / 60 / 90`) capped tightly (`dailyCapPerRestaurant: 25`, `monthlyBudgetINR: 500`), testing with staff numbers for opt-in, `STOP`, `STOP ALL`, `START`, and unsubscribe link flows.
  3. **5C — Consented Customers (14 days):** Gradually raise `dailyCapPerRestaurant` (`250` -> `1000`) for customers with explicit `GRANTED` DPDP consent only.
- **Rollback Trigger:** Any `STOP`/`STOP ALL` honour failure (`>= 1`), failure spike auto-pause, or complaint spike -> set `JOURNEYS_ENABLED=false` + pause in Messaging Settings.

---

## Stage 6 — Insights, Anomaly Alerts & Optional Aggregate AI

- **Entry Criteria:** 14+ days of clean `LoyaltyDailySnapshot` & `CustomerMetrics` builds; legal review completed on customer profiling disclosure (RFM/churn/CLV) and staff monitoring notice ([materials](materials/README.md)).
- **Exact Settings:**
  - `insightsEnabled: true` (verify `ANALYTICS_VIEW` and `ANALYTICS_EXPORT` role mappings; confirm mobile/waiter roles cannot export raw CSV).
  - Anomaly thresholds conservative initially: `minSampleSize: 10`, `zScoreThreshold: 3.5`, `ownerWhatsAppAlerts: false` (in-app alerts first).
  - Optional AI stays **`aiInsightsEnabled: false`** until Admin ticks the explicit AI disclosure acknowledgement and confirms `ANTHROPIC_API_KEY` + `LLM_MODEL` are configured.
- **Daily / Weekly Checks:** Snapshot runtime `< 5s/restaurant`, alert false-positive rate (Owner review of `DISMISSED` vs `CONFIRMED`), zero PII leakage into AI prompts (enforced by `assertNoPII`).
- **Exit Criteria:** Full release cadence operational; quarterly security & invariant drills scheduled.

---

## Daily Reconciliation Ritual (10 Minutes Every Morning IST)

1. Confirm night crons succeeded on Owner -> Loyalty -> **Readiness** (`GET /ops/readiness`): snapshots (05:00 IST), metrics (05:20 IST), anomaly scan (05:30 IST), wallet recon, point/bonus expiry.
2. Check open `LoyaltyIncident` list -> triage any `WALLET_RECONCILIATION_MISMATCH`, `GIFTCARD_REVEAL_FAILED`, or Razorpay dispute/refund alerts.
3. Reconcile previous IST day counter top-ups (`GET /wallet/daily-report` cash/UPI/card totals) against physical POS drawer & terminal batch settlement receipts.
4. Review high-priority open `Alert` items (`OPEN`) neutrally with branch managers.

## Weekly Business & Program Review Template

```markdown
### Weekly Loyalty & Offers Review — Week Ending <YYYY-MM-DD> (Branch/Restaurant: <Name>)
1. **Repeat & Enrolment:** Identified member orders % vs prior week; new consented members added; repeat-visit rate (members vs holdout/anonymous).
2. **Program Cost:** Total offer cost % of member revenue = (Points redeemed INR + Coupon discounts INR + Voucher discounts INR) / Member Revenue INR. Target ceiling: <e.g., <= 5%>.
3. **Liability & Breakage:** Outstanding active points liability (INR), outstanding wallet liability (Paid / Gift / Bonus INR), expired points/bonus breakage.
4. **Messaging (if live):** Delivered rate, STOP / opt-out rate, attributed revenue (note: attribution != causation), holdout uplift (or insufficient data).
5. **Incidents & Anomalies:** Open/resolved incidents, confirmed vs dismissed staff/customer alerts, manual voucher/adjustment audit count.
6. **Adjustments Decided:** Cap tweaks, journey lapse/budget edits, or kill-switch actions (logged with owner + date).
```

## Success KPI Definitions

| KPI | Definition Formula | Source Endpoint |
|---|---|---|
| **Member Repeat-Visit Rate vs Holdout / Anonymous** | `% of identified customers returning >= 2 times in window` vs `% anonymous/holdout baseline` | `GET /insights/overview`, `GET /insights/offers` |
| **Customer Enrolment Rate** | `newMembers / total unique customer bills (or memberOrders / totalOrders)` | `GET /insights/overview` |
| **Points Redemption Rate** | `pointsRedeemed / pointsIssued` (rolling 30–90d) | `GET /insights/overview` |
| **Points & Wallet Liability (INR)** | `(Active points / pointsPerRupeeRedemption)` + `(paidPaise + giftPaise + bonusPaise)/100` | `GET /insights/overview`, `GET /wallet/overview` |
| **Total Offer Cost % of Member Revenue** | `(PointsRedeemedINR + CouponDiscountINR + VoucherDiscountINR) / MemberRevenueINR * 100` | `GET /insights/overview` |
