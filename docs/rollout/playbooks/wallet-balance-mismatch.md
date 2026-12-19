# Playbook: Wallet Balance Mismatch

## Trigger

- Nightly `wallet_reconciliation` cron opens a `LoyaltyIncident` of kind `WALLET_RECONCILIATION_MISMATCH`.
- `diagnose-invariants.ts` / `GET /loyalty/diagnostics` reports `WALLET_LEDGER_MISMATCH`, `WALLET_BONUS_LOT_MISMATCH`, `WALLET_HOLD_MISMATCH`, or `TOPUP_TX_MISMATCH`.

## Immediate Containment

1. Assess blast radius: run `pnpm --filter @restaurant/backend exec tsx scripts/diagnose-invariants.ts --restaurant <id>` (read-only).
2. If multiple customers or active ongoing drift are detected, freeze new wallet debits/credits immediately:
   ```bash
   pnpm --filter @restaurant/backend exec tsx scripts/ops-killswitch.ts --set WALLET_KILL_SWITCH=true
   ```
   (Webhook captures for already-started Razorpay payments, hold expirations, and refunds still proceed.)

## Diagnosis

1. Query `GET /wallet/ledger?customerId=<id>` or inspect `WalletTransaction`, `WalletBonusLot`, `WalletHold`, and `WalletTopup` for the affected customer.
2. Check common causes:
   - Stale `WalletHold` not yet expired by Redis/cron sweep (verify cron heartbeat on `/health/deep`).
   - Standalone/non-transactional DB environment warning (`transactionsSupported === false` on `/health/deep`).
   - Razorpay refund/dispute webhook creating a frozen wallet or shortfall incident.

## Forward-Fix Resolution (No Direct DB Edits)

- **NEVER edit or delete rows in `WalletTransaction`, `Wallet`, or `WalletBonusLot`.**
- If a bonus lot expired or held lock is stuck: trigger hold sweep / verify expiry cron (`WALLET_HOLD_MISMATCH`).
- If an external payment captured without crediting the ledger: trigger verified webhook replay or open an audited owner adjustment (`WALLET_MANAGE` + dual-approval via `WALLET_APPROVE`).
- Record root cause & adjustment reference inside the `LoyaltyIncident` resolution note, mark incident resolved, re-run `diagnose-invariants.ts`, then clear `WALLET_KILL_SWITCH`.
