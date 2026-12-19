# Playbook: Suspected Points Overspend

## Trigger

- Alert `LOYALTY_NEGATIVE`, `LOYALTY_LOT_MISMATCH`, `LOYALTY_LEDGER_MISMATCH`, or `LOYALTY_HOLD_MISMATCH`.
- Anomaly alert shows unusually high point redemptions (`POINTS_REDEMPTION_SPIKE`) or duplicate coupon/voucher usage.

## Immediate Containment

1. Pause new points redemptions live if systemic:
   ```bash
   pnpm --filter @restaurant/backend exec tsx scripts/ops-killswitch.ts --set LOYALTY_REDEMPTION_KILL_SWITCH=true
   ```
2. Run read-only diagnostics: `pnpm --filter @restaurant/backend exec tsx scripts/diagnose-invariants.ts`.

## Investigation

1. Check `/health/deep`: confirm `transactionsSupported === true` and `redis === ok`.
2. Inspect `LoyaltyTransaction`, `LoyaltyLot`, and `LoyaltyHold` history for the customer around the timestamp of the anomaly.
3. Verify `maxPointsRedeemedPerCustomerPerDay` and `redemptionOtpThresholdPoints` in LoyaltySettings for the restaurant.
4. Check `GET /insights/staff` for correlated high-volume POS redemptions by a single cashier account.

## Recovery (Forward-Fix Only)

1. For confirmed accidental/unauthorized over-redemption on an open order, cancel/reverse via `POST /orders/:id/reverse-loyalty` or create an audited negative/positive `LOYALTY_MANAGE` manual adjustment with mandatory reason.
2. Enable `redemptionOtpThresholdPoints` (e.g., `100` pts) and `maxPointsRedeemedPerCustomerPerDay` as preventive controls at POS.
3. Re-run `diagnose-invariants.ts` -> confirm `0` mismatches before clearing `LOYALTY_REDEMPTION_KILL_SWITCH`.
