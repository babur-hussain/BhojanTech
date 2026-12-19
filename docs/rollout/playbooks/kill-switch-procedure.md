# Playbook: Emergency Kill-Switch Procedure

See [flag-behavior.md](../flag-behavior.md) for the exact behavioral contract tested against live Redis.

## Available Live Runtime Kill Switches

| Switch Name | Effect When `true` | What Continues Working |
|---|---|---|
| `LOYALTY_REDEMPTION_KILL_SWITCH` | Blocks new POS/online points redemptions & `POINTS_REDEEM` OTP tokens (`503`) | Cash/card/UPI/direct bills, points earn, webhook captures, hold expiry sweeps, order reversals |
| `COUPON_KILL_SWITCH` | Blocks new coupon validations, auto-apply, reservations & commits | Bill settlement without coupon, coupon releases & cancellation reversals |
| `WALLET_KILL_SWITCH` | Blocks new wallet top-ups, wallet spends, `WALLET_SPEND` OTP & manual adjustments | Already-started Razorpay top-up webhook capture ("payment wins"), hold releases, refunds, read-only wallet balance display |
| `GIFTCARD_KILL_SWITCH` | Blocks new gift card issues & redemptions | Paid online gift card webhook activation ("payment wins"), reveals, voids, reissues |

## Operating the Live Redis Kill Switch

Requires `REDIS_URL` pointing to the cluster Redis instance (propagates across all backend nodes within <= 30s TTL without process restarts).

```bash
# 1. Inspect current switch states (env vs live Redis override)
pnpm --filter @restaurant/backend exec tsx scripts/ops-killswitch.ts --status

# 2. Activate a kill switch immediately
pnpm --filter @restaurant/backend exec tsx scripts/ops-killswitch.ts --set WALLET_KILL_SWITCH=true

# 3. Verify health/metrics and run read-only diagnostics
pnpm --filter @restaurant/backend exec tsx scripts/diagnose-invariants.ts

# 4. Deactivate (clear Redis override so env value takes over again)
pnpm --filter @restaurant/backend exec tsx scripts/ops-killswitch.ts --clear WALLET_KILL_SWITCH
```

## Disabling Messaging Journeys Globally

- Set `JOURNEYS_ENABLED=false` in the backend process environment and roll/restart backend workers, **or** toggle per-restaurant **Messaging Paused** in Owner Web -> Messaging Settings. Inbound `STOP` webhooks remain operational while paused.
