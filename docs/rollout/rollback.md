# Rollback & Forward-Fix Policy

Always prefer **disabling modules or activating runtime kill switches** before attempting code rollbacks or destructive database edits.

> [!CAUTION]
> **Forward-Fix Ledger Policy:** **NEVER delete, edit, or `deleteMany` committed ledger rows** (`LoyaltyTransaction`, `LoyaltyLot`, `LoyaltyHold`, `WalletTransaction`, `WalletBonusLot`, `WalletTopup`, `GiftCard`, `CouponRedemption`, `Invoice`, `AuditLog`) in production to "fix" a mismatch. Ledger balances are append-only accounting records. Always correct discrepancies via audited **compensating reversal or adjustment transactions** (`reverse-loyalty`, wallet adjust/refund request, manual loyalty adjust).

---

## 1. Emergency Instant Rollback (Seconds — No Redeploy Required)

Complete behavioral matrix in [flag-behavior.md](flag-behavior.md).

### A. Freeze a Specific Risky Flow Live Across All Restaurants

Use the live Redis override CLI (`scripts/ops-killswitch.ts`, propagates within <= 30s across all backend instances):

```bash
# Block new points redemptions & OTP tokens while keeping earn, captures, and refunds working
pnpm --filter @restaurant/backend exec tsx scripts/ops-killswitch.ts --set LOYALTY_REDEMPTION_KILL_SWITCH=true

# Block new coupon applications
pnpm --filter @restaurant/backend exec tsx scripts/ops-killswitch.ts --set COUPON_KILL_SWITCH=true

# Block new wallet top-ups, spends & adjustments
pnpm --filter @restaurant/backend exec tsx scripts/ops-killswitch.ts --set WALLET_KILL_SWITCH=true

# Block new gift card issues & redemptions
pnpm --filter @restaurant/backend exec tsx scripts/ops-killswitch.ts --set GIFTCARD_KILL_SWITCH=true
```

To inspect or clear an override:

```bash
pnpm --filter @restaurant/backend exec tsx scripts/ops-killswitch.ts --status
pnpm --filter @restaurant/backend exec tsx scripts/ops-killswitch.ts --clear WALLET_KILL_SWITCH
```

For automated outbound messaging/journeys, set `JOURNEYS_ENABLED=false` (env + restart) OR toggle **Messaging Paused** in Owner Web -> Messaging Settings (takes effect immediately per restaurant).

### B. Disable a Module for One Restaurant Without Breaking Legacy Billing

Toggle per-restaurant settings in Admin DB / Owner Settings (`loyaltyEnabled`, `couponsEnabled`, `rewardsEnabled`, `stampsEnabled`, `walletEnabled`, `giftCardsEnabled`, `insightsEnabled`, `aiInsightsEnabled` -> `false`):
- Regular billing (`DirectPOS`, `BillingScreen`, online ordering) immediately reverts to standard cash/UPI/card/GST calculation.
- Customers still see existing wallet balances in read-only mode with a clear pause notice.

---

## 2. How In-Flight Holds & Payments Behave During Rollback / Disable

When a module flag is turned `false` or a kill switch is turned `true`:
1. **New intents rejected:** No new `LoyaltyHold`, `WalletHold`, coupon/voucher reservations, top-up starts, or gift card issues are accepted (`400`/`503` with clear reasonCode).
2. **In-flight captures succeed ("payment wins"):** Any Razorpay webhook (`payment.captured`) arriving for an already-started online order, wallet top-up, or gift card purchase **still completes** so customers are never charged without receiving their credit or order.
3. **Held funds release automatically:** BullMQ delayed expiration jobs and the scheduled cron sweep **continue running**, returning held points/wallet/coupons/vouchers from abandoned checkouts back to customers cleanly.
4. **Refunds & order cancellations continue:** Admin reversals (`POST /orders/:id/reverse-loyalty`), gift card voids, and Razorpay refund/dispute webhook handlers remain active even when the module flag is off.

---

## 3. Global Code Rollback (If Backend Deployment Must Revert)

Because database schemas and API changes in `release/loyalty-rc1` are **strictly additive**:
1. Flip `JOURNEYS_ENABLED=false` and set emergency Redis kill switches if active traffic must pause new loyalty/wallet writes first.
2. Allow 2–5 minutes for in-flight Razorpay webhooks and award queue jobs to finish draining.
3. Redeploy the previous backend artifact (`main` / previous tag). Keep all **new collections and indexes intact** (do **not** drop indexes or collections on rollback).
4. Keep `web` and `customer-web` either on the compatible bundle or revert static assets to the prior build.
5. Old and new mobile builds automatically degrade cleanly when module flags are disabled.

---

## 4. Backup & Restore Verification Drill (Quarterly / Pre-Launch)

Perform on an **isolated non-production database** only:
1. Trigger an automated point-in-time snapshot of the MongoDB cluster and Redis persistence dump.
2. Restore the snapshot into an isolated scratch cluster with replica set initialized (`rs.initiate()`).
3. Run `MONGO_AUTO_INDEX=false` read-only checks against the restored copy:
   - `scripts/preflight-indexes.ts` -> verify index parity
   - `scripts/diagnose-invariants.ts` -> verify 0 ledger/wallet/lot/tax invariant mismatches
   - Sample `Customer.findByPhone` check -> confirm `FIELD_ENCRYPTION_SECRET` decrypts restored customer PII cleanly.
4. Record RTO (time to restore) and RPO (snapshot lag) in deployment logs.
