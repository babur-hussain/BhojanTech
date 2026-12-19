# Load, Contention, Backlog, Soak & Scale Report (`release/loyalty-rc1`)

Generated using `apps/backend/scripts/load/load-runner.ts` (machine-readable JSON emitted via `LOAD_REPORT_JSON`) and `apps/backend/scripts/bench-insights.ts` against local `FakeRazorpayServer`, `FakeLoomiFlowServer`, `FakeMsg91Server`, local `redis:7-alpine`, and local `MongoMemoryReplSet` (real `mongod` binary in single-node replica set mode).

---

## 1. Test Hardware & Runtime Environment

| Component | Measured Value |
|---|---|
| **OS / Architecture** | `darwin arm64` (12 CPUs) |
| **System Memory** | `16 GB` RAM |
| **Node.js Runtime** | `v26.13.1` (target `.nvmrc`: `20.18.0`) |
| **MongoDB Engine** | `8.3.16` (`MongoMemoryReplSet`, `replicaSet: true`, transactions enabled) |
| **Redis** | `redis:7-alpine` on local loopback (`127.0.0.1:6379`) |
| **External Providers** | Zero external network calls — 100% routed to local fake servers (`FAKE_*` / `RAZORPAY_API_BASE_URL`, `LOOMIFLOW_API_URL`, `MSG91_API_URL`) guarded by `assertSafeLoadTarget` |

---

## 2. Online Load, Contention, Webhook, Backlog & Soak Summary

| Scenario | Scale Executed | Measured Result | Target | Status |
|---|---|---|---|---|
| **A. POS Mixed Traffic** | `2` restaurants, `30` customers each, `25 rps x 20s` (`500` preview + `500` direct bills mixing cash, coupon, voucher, points redeem, wallet split, referral + consent) | `1,000/1,000` successes; `0` unexpected `5xx`; `0%` error rate; **`preview p95 = 11.4 ms`** (`mean 7.33ms`, `max 55.77ms`); **`pay p95 = 131.7 ms`** (`mean 96.91ms`, `max 146.83ms`); `0` invariant mismatches | `preview p95 < 300ms`, `pay p95 < 800ms`, `< 0.1%` error, `0` mismatches | **PASS** |
| **B. Hot Customer Contention** | `50` concurrent requests on 1 hot customer across points redeem, wallet spend, single-use coupon, single-use voucher & reward claims | `0` `5xx`; wallet `1` win (`20000` paise remaining), single-use coupon `<= 1`, voucher `<= 1`, points settled (`12` final pts >= 0); `latency p95 = 231.39 ms`; **`0` invariant mismatches** | Zero overspend, `<= 1` single-use offer, `0` mismatches | **PASS** |
| **C. Webhook Burst & Replays** | `500` signed Razorpay webhooks (`217` unique seeded across `payment.captured`, `payment.failed`, `refund.processed` for orders, top-ups & gift cards; ~50% replays + out-of-order swaps) | `0` `5xx`; **`33` succeeded top-ups with `0` duplicate wallet credits**; `100` fake orders verified; **`0` invariant mismatches** | `0` replay duplicates, `0` `5xx`, `0` mismatches | **PASS** |
| **D. Event Backlog & Rate Limiter** | **`100,000` BullMQ `loyalty-events`** (`POINTS_EARNED` + `50` `POINTS_EXPIRING` journey triggers routed through real `LoomiFlowWhatsAppSender` + `MESSAGING_QUEUE_RATE_PER_SEC=150`) | Enqueued in `1.64s`; **100% drained in `13.24s` (`7,550.8 events/sec`)**; `30` non-holdout template sends delivered to Fake LoomiFlow (`0` duplicate correlations, `0` duplicate enrollments) | Complete drain, `0` journey/correlation duplicates | **PASS** |
| **E. Nightly Jobs (Small Run)** | CI baseline pass (`LOAD_PROFILE=ci`) across all 7 nightly cron jobs + `.explain()` index audit | Snapshot `16.9ms`, Metrics `24.8ms`, Expiry `0.4ms`, Wallet Bonus Expiry `0.8ms`, Anomaly `21.1ms`, Wallet Recon `11.9ms`, Winback `0.2ms`; `anyCollScan = false` | Complete within cron window; `0` `COLLSCAN` | **PASS** |
| **F. Soak & Leak Check** | Configured `70s` continuous load (`490` requests, `4` periodic `diagnose-invariants` sweeps, `16` resource samples) | `0` `5xx`; `0` invariant violations across all `4` sweeps; `netHeapGrowth = -218.72 MB`; `heapSlope = -6267.28 MB/hr`; `maxOldestJobAge = 0s`; `p95 = 20.31ms` | `0` invariant violations, `heapSlope <= 150 MB/hr`, `oldestJobAge <= 60s` | **PASS** |

> [!NOTE]
> **Soak Duration Caveat:** For CI/laptop speed, Scenario F ran a representative **70-second** continuous soak (`4` invariant sweeps, `490` requests, `0` heap growth). A full **2-hour (`7200s`) staging soak** should be run overnight on the staging host via:
> ```bash
> LOAD_SCENARIO=pos,soak LOAD_SOAK_DURATION_SEC=7200 LOAD_SOAK_INVARIANT_SEC=600 REDIS_URL=<staging-redis> pnpm --filter @restaurant/backend exec tsx scripts/load/load-runner.ts
> ```

---

## 3. Full-Scale Insights & Nightly Job Benchmark (`200,000` Customers / `2,000,000` Orders)

Executed end-to-end via `BENCH_CUSTOMERS=200000 BENCH_ORDERS=2000000 BENCH_DAYS=540` on local `MongoMemoryReplSet` (`mongod 8.3.16`):
- **Synthetic dataset seed (`seed-analytics-demo.ts`):** **200,000 customers** + **2,000,000 orders & 2,000,000 invoices** over 540 days generated in **77.61 seconds**.

| Nightly Job / Cold Uncached Endpoint | 25k / 250k Dataset | Full 200k / 2M Dataset | Assessment vs Schedule Window |
|---|---|---|---|
| **Nightly `LoyaltyDailySnapshot` (1 IST day)** | `63.2 ms` | **`441.4 ms`** | Well inside 20-minute slot (`05:00 -> 05:20` IST) |
| **Snapshot Rebuild (30 IST days)** | `8,467.9 ms` (`8.47s`) | **`87,408.5 ms`** (`87.4s`, `~2.91s/day`) | Linear ~`3s/day`; bounded 180-day rebuild runs under 9 min |
| **CustomerMetrics Batch Recompute (cursor 500)** | `3,494.0 ms` (`3.49s`) | **`27,847.7 ms`** (`27.85s`) | Linear (`O(N)`); fits comfortably inside `05:20 -> 05:30` IST (multi-tenant linear sum across 20 restaurants of ~200k total customers stays under 1–2 min) |
| **Anomaly Scan (7d + 30d)** | `100.9 ms` | **`1,012.8 ms`** (`1.01s`) | Sub-2 seconds on `2M` order history |
| `GET /insights/overview?range=30d` (cold) | `57.0 ms` | **`506.0 ms`** | Uses snapshots + 5-min Redis cache (`< 5ms` warm) |
| `GET /insights/cohorts?cohorts=12` (cold) | `136.2 ms` | **`1,170.8 ms`** | **Slowest cold endpoint (`1.17s`)**; mitigated by 5-min Redis cache (`invalidated on nightly snapshot`), consider background pre-warming cron if `cohorts=12` exceeds 2s on larger single tenants |
| `GET /insights/segments` (cold) | `15.0 ms` | **`92.0 ms`** | Fast (`IXSCAN`) |
| `GET /insights/customers?limit=25` (cold) | `2.7 ms` | **`2.7 ms`** | Indexed cursor pagination (`O(1)` page latency) |
| `GET /insights/tiers?range=30d` (cold) | `5.8 ms` | **`23.7 ms`** | Fast |
| `GET /insights/branches?range=30d` (cold) | `16.2 ms` | **`140.2 ms`** | Uses branch index |
| `GET /insights/offers?range=30d` (cold) | `21.0 ms` | **`154.0 ms`** | Fast |
| `GET /insights/staff?range=30d` (cold) | `41.5 ms` | **`345.1 ms`** | Well within `maxTimeMS(10000)` |

### Index Execution Plan Audit (at 200k Customers / 2M Orders)

All 7 inspected hot-path queries used **`IXSCAN`** (**0 `COLLSCAN`s**):

| Query Path | Plan Stage | Keys Examined | Docs Examined |
|---|---|---|---|
| `Invoice ({ restaurantId, createdAt: range })` | `IXSCAN` | `3,702` | `3,702` |
| `Invoice ({ restaurantId, customerPhone })` | `IXSCAN` | `10` | `10` |
| `LoyaltyDailySnapshot ({ restaurantId, branchId, date })` | `IXSCAN` | `30` | `30` |
| `CustomerMetrics ({ restaurantId, 'rfm.segment' })` | `IXSCAN` | `0` | `0` |
| `CustomerMetrics ({ restaurantId, 'churn.level' })` | `IXSCAN` | `13,789` | `13,789` |
| `LoyaltyTransaction ({ restaurantId, createdAt })` | `IXSCAN` | `740` | `740` |
| `Alert ({ restaurantId, status })` | `IXSCAN` | `3` | `3` |

---

## 4. Defects Discovered During Load Testing & Fixes Applied

| # | Defect Discovered | Severity | Resolution / Status |
|---|---|---|---|
| **1** | **`createLotAndCredit` Non-Transactional Race (`loyaltyEngine/lots.ts`):** When called without a session (e.g., post-commit earn in `billing.controller.ts`), concurrent `claimReward` transactions could observe incremented `Customer.loyaltyPoints` before `LoyaltyLot.create` ran, causing `ensureLotsForCustomer` to mint a duplicate `LEGACY` lot (`LOYALTY_LOT_MISMATCH`). | **Critical** | **Fixed:** Wrapped `createLotAndCredit`'s `$inc Customer`, `LoyaltyTransaction.create`, and `LoyaltyLot.create` in `runInTransaction` whenever no caller session is passed; preserves standalone fallback cleanly on non-RS test environments. Re-tested under 50-concurrent contention -> `0` mismatches. |
| **2** | **`Customer.save()` Optimistic Lock `VersionError` (`loyaltyEngine/index.ts`):** `commit()` saved the whole hydrated `Customer` model (marking encrypted `phone`/`__enc_phone` dirty and incrementing `__v`), throwing `VersionError` and dropping post-bill point earn under concurrent bills for the same customer. | **High** | **Fixed:** Switched existing-customer post-bill profile/spend/tier updates inside `commit()` from `customer.save()` to atomic `Customer.updateOne({ _id, restaurantId }, { $set, $inc })`. |
| **3** | **`INVOICE_TAX_MISMATCH` on Tax-Inclusive POS Invoices (`loyaltyEngine/invariants.ts`):** Invariant checker verified only tax-exclusive arithmetic (`subtotal - discount + totalGST + roundOff`), falsely flagging all real POS GST-inclusive bills where `grandTotalINR = Math.round(subtotal - discount)`. | **High** | **Fixed:** Updated `invariants.ts` to validate against both tax-inclusive (`Math.max(0, subtotal - discount) + roundOff`) and tax-exclusive GST equations while continuing to reject corrupt totals & discount overflows (`observability-readiness.test.mjs` and `money-fuzz.test.mjs` both pass). |
| **4** | **`messaging_template_sync` Cron Query Mismatch (`utils/cronJobs.ts:264`):** Queried `{ provider: 'LOOMIFLOW', isActive: true }` instead of schema fields `{ platform: 'LOOMIFLOW', status: 'ACTIVE' }`, silently finding `0` integrations. | **Medium** | **Fixed:** Updated filter in `utils/cronJobs.ts` to `{ platform: 'LOOMIFLOW', status: 'ACTIVE' }`. |
| **5** | **Redis Worker Heartbeat Write Amplification (`utils/metrics.ts` & `events.ts`):** Every job completion wrote an unthrottled Redis `SET` heartbeat (`100k` extra Redis round trips under backlog burst), and `events.ts` didn't `await` journey dispatch or accept `LOYALTY_EVENT_WORKER_CONCURRENCY`. | **Medium** | **Fixed:** Added 10s Redis write throttle in `markWorkerHeartbeat`, configurable `LOYALTY_EVENT_WORKER_CONCURRENCY` (default `20`), and proper `await` inside event worker. |
| **6** | **Slowest Uncached Query (`GET /insights/cohorts?cohorts=12`):** Measured `1,170.8 ms` cold on `2M` orders (`506 ms` for `overview?range=30d`). | **Low / Deferred** | Currently mitigated by the 5-minute Redis insights cache; no collection scans detected. Consider a nightly pre-warm pass if onboarding individual single-tenant stores exceeding `2M` annual orders. |
