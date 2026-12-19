# Playbook: Compromised Staff Account

## Trigger

- Anomaly alert (`GET /insights/staff` or `LoyaltyAlert`) shows extreme outlier manual discounts, voucher issuances, invoice edits, or counter top-up reversals outside shift hours.
- Staff member reports lost unlocked POS tablet/phone or leaked credentials.

## Immediate Containment (< 2 minutes)

1. Deactivate the compromised `User` record (`isActive = false`) and revoke active tokens (Redis token blacklist revokes sessions fail-closed in production).
2. If mobile POS devices are shared, force logout across affected terminals (`apps/mobile-rn` clears Keychain tokens & all in-memory loyalty/OTP caches on logout).
3. If unauthorized money-moving actions are actively occurring while investigating scope, enable appropriate runtime kill switches:
   ```bash
   pnpm --filter @restaurant/backend exec tsx scripts/ops-killswitch.ts --set WALLET_KILL_SWITCH=true
   pnpm --filter @restaurant/backend exec tsx scripts/ops-killswitch.ts --set LOYALTY_REDEMPTION_KILL_SWITCH=true
   ```

## Investigation & Audit

1. Review `AuditLog` entries filtered by `actorUserId` and `GET /insights/staff?range=30d` (requires `LOYALTY_MANAGE`).
2. List affected orders, manual vouchers, manual point adjustments, wallet top-ups/reversals, and settled invoice edits.
3. Check whether a second account approved dual-approval requests (note `SELF_APPROVAL_FORBIDDEN` blocks same-user self-approval, so review any secondary approver IDs).

## Remediation & Recovery

1. Void unredeemed fraudulent vouchers (`POST /rewards/vouchers/:id/void`) and reverse compromised orders (`POST /orders/:id/reverse-loyalty`) with incident reference reasons.
2. Correct any fraudulent wallet/points credits using audited forward-fix adjustments (never delete ledger documents).
3. Reset credentials / re-onboard staff member with a new account and confirm `redemptionOtpThresholdPoints` & `walletSpendOtpThresholdINR` are configured appropriately before clearing kill switches.
