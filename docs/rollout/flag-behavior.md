# Rollout & Emergency Flag Behavior Matrix

Generated from verified integration test cases in `apps/backend/tests/module-disable-killswitch.test.mjs`.

## Module Flags (Per-Restaurant Settings & Process Kill Switch)

| Flag / Module | New Holds / Intents / Issues | In-Flight Webhook Capture (Payment Wins) | Sweeps & Expiry | Reversals / Voids / Opt-Out | Admin & Customer Reads | Verified Test Case |
|---|---|---|---|---|---|---|
| `loyalty` | Blocked / Legacy no-op | Honoured | Runs | Runs | Preserved (customer wallet read-only note when off) | `Module Flag [loyalty]: disabled blocks new holds and earn while preserving capture, sweep, expiry, reversal, and admin reads` |
| `coupons` | Blocked / Legacy no-op | Honoured | Runs | Runs | Preserved (customer wallet read-only note when off) | `Module Flag [coupons]: disabled blocks evaluation/auto-apply/new reserve while capture, release/reversal and sweep still run` |
| `rewards` | Blocked / Legacy no-op | Honoured | Runs | Runs | Preserved (customer wallet read-only note when off) | `Module Flag [rewards]: disabled blocks claim/evaluate/reserve while in-flight capture, void/reversal and expiry sweep still run` |
| `stamps & milestones` | Blocked / Legacy no-op | Honoured | Runs | Runs | Preserved (customer wallet read-only note when off) | `Module Flag [stamps & milestones]: disabled stops new grants while stamp reversals and stale card expiry still run` |
| `wallet & giftcards` | Blocked / Legacy no-op | Honoured | Runs | Runs | Preserved (customer wallet read-only note when off) | `Module Flag [wallet & giftcards]: disabled blocks new holds/topups/issues, shows customer read-only note, keeps admin reads, webhook captures & reversals working` |
| `messaging & JOURNEYS_ENABLED` | Blocked / Legacy no-op | Honoured | Runs | Runs | Preserved (customer wallet read-only note when off) | `Module Flag [messaging & JOURNEYS_ENABLED]: kill switch blocks campaign launch and journey dispatch while opt-out webhook still processes` |
| `insights & ai` | Blocked / Legacy no-op | Honoured | Runs | Runs | Preserved (customer wallet read-only note when off) | `Module Flag [insights & ai]: insightsEnabled=false hides NBO/nudges and blocks analytics without blocking legacy billing; aiInsightsEnabled=false blocks AI calls` |

## Runtime Emergency Kill Switches (Env + Redis Override `ops:killswitch:<NAME>`, 30s Cache)

CLI tool: `pnpm --filter @restaurant/backend exec tsx scripts/ops-killswitch.ts --status|--set <NAME>=true|false|--clear <NAME>`

| Switch Name | Blocks New Actions | Allows Captures / Sweeps / Expiry / Reversals | Verified Test Case |
|---|---|---|---|
| `LOYALTY_REDEMPTION_KILL_SWITCH` | Yes (503 / block) | Yes | `Emergency Kill Switch [LOYALTY_REDEMPTION_KILL_SWITCH]: env and Redis override + 30s cache block new holds/OTP while capture, release, sweep and reversals succeed` |
| `COUPON_KILL_SWITCH, WALLET_KILL_SWITCH, GIFTCARD_KILL_SWITCH` | Yes (503 / block) | Yes | `Emergency Kill Switches [COUPON_KILL_SWITCH, WALLET_KILL_SWITCH, GIFTCARD_KILL_SWITCH]: block new mutations while capture, reversal, read-only and sweeps continue` |
