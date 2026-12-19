import crypto from 'crypto';
import { NextFunction, Request, Response } from 'express';
import { Counter, Gauge, Histogram, Registry, collectDefaultMetrics } from 'prom-client';
import { redis } from '../config/redis';
import { LoyaltyHold } from '../models/LoyaltyHold';
import { WalletHold } from '../models/WalletHold';
import { CouponRedemption } from '../models/CouponRedemption';
import { RewardVoucher } from '../models/RewardVoucher';
import { LoyaltyIncident } from '../models/LoyaltyIncident';
import { getTransactionVisibilityStatus, setTransactionFallbackHook } from './transaction';

export const metricsRegistry = new Registry();
collectDefaultMetrics({ register: metricsRegistry, prefix: 'bhojantech_' });

export const CRON_JOB_NAMES = [
  'auto_close_orders',
  'agg_stats',
  'daily_ai_insights',
  'expire_old_points',
  'loyalty_rolling_tier_downgrades',
  'loyalty_hold_expiry_sweep',
  'reward_voucher_lifecycle',
  'loyalty_birthday_milestones',
  'wallet_bonus_expiry',
  'giftcard_expiry',
  'wallet_nightly_reconciliation',
  'messaging_template_sync',
  'messaging_winback',
  'insights_daily_snapshot',
  'insights_customer_metrics',
  'insights_anomaly_scan',
  'insights_weekly_ai',
] as const;

export const WORKER_QUEUE_NAMES = [
  'loyalty-events',
  'loyalty-awards',
  'journey-send',
  'campaign-send',
] as const;

// ─── Counters ────────────────────────────────────────────────────────────────

export const loyaltyEarnCounter = new Counter({
  name: 'loyalty_earn_total',
  help: 'Count of loyalty point earn operations by outcome',
  labelNames: ['outcome'] as const,
  registers: [metricsRegistry],
});

export const loyaltyRedeemCounter = new Counter({
  name: 'loyalty_redeem_total',
  help: 'Count of loyalty point redemption operations by outcome',
  labelNames: ['outcome'] as const,
  registers: [metricsRegistry],
});

export const couponApplyCounter = new Counter({
  name: 'coupon_apply_total',
  help: 'Count of coupon reserve/commit operations by outcome',
  labelNames: ['outcome'] as const,
  registers: [metricsRegistry],
});

export const voucherUseCounter = new Counter({
  name: 'voucher_use_total',
  help: 'Count of reward voucher use operations by outcome',
  labelNames: ['outcome'] as const,
  registers: [metricsRegistry],
});

export const walletSpendCounter = new Counter({
  name: 'wallet_spend_total',
  help: 'Count of wallet spend operations by outcome',
  labelNames: ['outcome'] as const,
  registers: [metricsRegistry],
});

export const walletTopupCaptureCounter = new Counter({
  name: 'wallet_topup_capture_total',
  help: 'Count of wallet top-up captures by channel and outcome',
  labelNames: ['channel', 'outcome'] as const,
  registers: [metricsRegistry],
});

export const giftCardRedeemCounter = new Counter({
  name: 'giftcard_redeem_total',
  help: 'Count of gift card redemption attempts by outcome',
  labelNames: ['outcome'] as const,
  registers: [metricsRegistry],
});

export const webhookOutcomesCounter = new Counter({
  name: 'webhook_outcomes_total',
  help: 'Count of incoming webhook events by provider, event type, and outcome',
  labelNames: ['provider', 'event', 'outcome'] as const,
  registers: [metricsRegistry],
});

export const idempotentReplaysCounter = new Counter({
  name: 'idempotent_replays_total',
  help: 'Count of idempotent request/operation replays by scope',
  labelNames: ['scope'] as const,
  registers: [metricsRegistry],
});

export const incidentsCreatedCounter = new Counter({
  name: 'incidents_created_total',
  help: 'Count of loyalty/wallet/dispute incidents created by kind',
  labelNames: ['kind'] as const,
  registers: [metricsRegistry],
});

export const messagingSendsCounter = new Counter({
  name: 'messaging_sends_total',
  help: 'Count of outbound customer messages by channel and final status',
  labelNames: ['channel', 'status'] as const,
  registers: [metricsRegistry],
});

export const transactionFallbackCounter = new Counter({
  name: 'mongodb_transaction_fallback_total',
  help: 'Count of runInTransaction standalone non-session fallbacks',
  registers: [metricsRegistry],
});

// Wire replica-set fallback hook directly
setTransactionFallbackHook(() => {
  transactionFallbackCounter.inc();
});

// ─── Histograms ──────────────────────────────────────────────────────────────

const DURATION_BUCKETS = [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5];

export const loyaltyEarnDuration = new Histogram({
  name: 'loyalty_earn_duration_seconds',
  help: 'Latency of loyalty earn step in seconds',
  buckets: DURATION_BUCKETS,
  registers: [metricsRegistry],
});

export const loyaltyRedeemDuration = new Histogram({
  name: 'loyalty_redeem_duration_seconds',
  help: 'Latency of loyalty redemption step in seconds',
  buckets: DURATION_BUCKETS,
  registers: [metricsRegistry],
});

export const couponApplyDuration = new Histogram({
  name: 'coupon_apply_duration_seconds',
  help: 'Latency of coupon reserve/commit in seconds',
  buckets: DURATION_BUCKETS,
  registers: [metricsRegistry],
});

export const voucherUseDuration = new Histogram({
  name: 'voucher_use_duration_seconds',
  help: 'Latency of voucher reserve/commit in seconds',
  buckets: DURATION_BUCKETS,
  registers: [metricsRegistry],
});

export const walletSpendDuration = new Histogram({
  name: 'wallet_spend_duration_seconds',
  help: 'Latency of wallet spend in seconds',
  buckets: DURATION_BUCKETS,
  registers: [metricsRegistry],
});

export const walletTopupCaptureDuration = new Histogram({
  name: 'wallet_topup_capture_duration_seconds',
  help: 'Latency of wallet top-up capture in seconds',
  buckets: DURATION_BUCKETS,
  registers: [metricsRegistry],
});

export const giftCardRedeemDuration = new Histogram({
  name: 'giftcard_redeem_duration_seconds',
  help: 'Latency of gift card redemption in seconds',
  buckets: DURATION_BUCKETS,
  registers: [metricsRegistry],
});

export const webhookDuration = new Histogram({
  name: 'webhook_duration_seconds',
  help: 'Latency of webhook handling by provider and event',
  labelNames: ['provider', 'event'] as const,
  buckets: DURATION_BUCKETS,
  registers: [metricsRegistry],
});

// ─── Gauges ──────────────────────────────────────────────────────────────────

export const queueDepthGauge = new Gauge({
  name: 'bullmq_queue_depth',
  help: 'Current job count per BullMQ queue and state',
  labelNames: ['queue', 'state'] as const,
  registers: [metricsRegistry],
});

export const queueOldestJobAgeGauge = new Gauge({
  name: 'bullmq_oldest_job_age_seconds',
  help: 'Age in seconds of the oldest waiting/delayed job in each BullMQ queue',
  labelNames: ['queue'] as const,
  registers: [metricsRegistry],
});

export const cronLastSuccessGauge = new Gauge({
  name: 'cron_last_success_timestamp_seconds',
  help: 'Unix epoch seconds of the most recent successful run of each cron job',
  labelNames: ['job'] as const,
  registers: [metricsRegistry],
});

export const holdBacklogGauge = new Gauge({
  name: 'backlog_holds_and_reservations',
  help: 'Current open holds and reservations waiting capture or expiry sweep',
  labelNames: ['kind'] as const,
  registers: [metricsRegistry],
});

export const reconciliationMismatchesGauge = new Gauge({
  name: 'reconciliation_mismatches_open',
  help: 'Current number of open WALLET_RECONCILIATION incidents across all tenants',
  registers: [metricsRegistry],
});

export const openIncidentsGauge = new Gauge({
  name: 'open_incidents_total',
  help: 'Open incidents grouped by incident kind',
  labelNames: ['kind'] as const,
  registers: [metricsRegistry],
});

export const transactionsSupportedGauge = new Gauge({
  name: 'mongodb_transactions_supported',
  help: 'Whether MongoDB multi-document transactions are supported (1=yes, 0=no)',
  registers: [metricsRegistry],
});

// ─── Recording & Heartbeat API ───────────────────────────────────────────────

const cronHeartbeats = new Map<string, number>();
const workerHeartbeats = new Map<string, number>();
const lastWorkerRedisWrite = new Map<string, number>();
const WORKER_HEARTBEAT_REDIS_MIN_INTERVAL_MS = 10_000;

export async function markCronSuccess(jobName: string, nowMs = Date.now()): Promise<void> {
  cronHeartbeats.set(jobName, nowMs);
  cronLastSuccessGauge.labels(jobName).set(Math.floor(nowMs / 1000));
  if (redis.status === 'ready') {
    try {
      await redis.set(`ops:heartbeat:cron:${jobName}`, String(nowMs), 'EX', 72 * 3600);
    } catch {
      // non-fatal
    }
  }
}

export async function markWorkerHeartbeat(workerName: string, nowMs = Date.now()): Promise<void> {
  workerHeartbeats.set(workerName, nowMs);
  const lastWrite = lastWorkerRedisWrite.get(workerName) || 0;
  if (nowMs - lastWrite < WORKER_HEARTBEAT_REDIS_MIN_INTERVAL_MS) {
    return;
  }
  if (redis.status === 'ready') {
    lastWorkerRedisWrite.set(workerName, nowMs);
    try {
      await redis.set(`ops:heartbeat:worker:${workerName}`, String(nowMs), 'EX', 3600);
    } catch {
      // non-fatal
    }
  }
}

/**
 * Periodically refreshes worker heartbeat in memory and Redis while a worker process is idle.
 */
export function startWorkerHeartbeatLoop(workerName: string, intervalMs = 120_000): () => void {
  void markWorkerHeartbeat(workerName);
  const timer = setInterval(() => {
    void markWorkerHeartbeat(workerName);
  }, intervalMs);
  if (typeof (timer as any).unref === 'function') {
    (timer as any).unref();
  }
  return () => {
    clearInterval(timer);
  };
}

export async function getCronHeartbeats(): Promise<Record<string, number | null>> {
  const out: Record<string, number | null> = {};
  for (const name of CRON_JOB_NAMES) {
    let ts: number | null = cronHeartbeats.get(name) ?? null;
    if (redis.status === 'ready') {
      try {
        const raw = await redis.get(`ops:heartbeat:cron:${name}`);
        if (raw && Number.isFinite(Number(raw))) {
          ts = Math.max(ts ?? 0, Number(raw));
        }
      } catch {
        // fallback to in-memory
      }
    }
    out[name] = ts;
  }
  return out;
}

export async function getWorkerHeartbeats(): Promise<Record<string, number | null>> {
  const out: Record<string, number | null> = {};
  for (const name of WORKER_QUEUE_NAMES) {
    let ts: number | null = workerHeartbeats.get(name) ?? null;
    if (redis.status === 'ready') {
      try {
        const raw = await redis.get(`ops:heartbeat:worker:${name}`);
        if (raw && Number.isFinite(Number(raw))) {
          ts = Math.max(ts ?? 0, Number(raw));
        }
      } catch {
        // fallback to in-memory
      }
    }
    out[name] = ts;
  }
  return out;
}

export interface LiveQueueStats {
  name: string;
  waiting: number;
  active: number;
  delayed: number;
  failed: number;
  oldestJobAgeSeconds: number;
}

type QueueStatProvider = () => Promise<LiveQueueStats[]>;
let queueStatProvider: QueueStatProvider | null = null;

export function setQueueStatProvider(fn: QueueStatProvider): void {
  queueStatProvider = fn;
}

export async function inspectBullMQQueuesFromRedis(): Promise<LiveQueueStats[]> {
  if (queueStatProvider) {
    try {
      return await queueStatProvider();
    } catch {
      // fall through
    }
  }
  const results: LiveQueueStats[] = [];
  if (redis.status !== 'ready') {
    for (const name of WORKER_QUEUE_NAMES) {
      results.push({ name, waiting: 0, active: 0, delayed: 0, failed: 0, oldestJobAgeSeconds: 0 });
    }
    return results;
  }
  const now = Date.now();
  for (const name of WORKER_QUEUE_NAMES) {
    try {
      const [waiting, active, delayed, failed, firstWaitId] = await Promise.all([
        redis.llen(`bull:${name}:wait`),
        redis.llen(`bull:${name}:active`),
        redis.zcard(`bull:${name}:delayed`),
        redis.zcard(`bull:${name}:failed`),
        redis.lindex(`bull:${name}:wait`, -1),
      ]);
      let oldestAge = 0;
      if (firstWaitId) {
        const tsRaw = await redis.hget(`bull:${name}:${firstWaitId}`, 'timestamp');
        const ts = Number(tsRaw || 0);
        if (ts > 0 && now > ts) {
          oldestAge = Math.round((now - ts) / 1000);
        }
      }
      results.push({ name, waiting, active, delayed, failed, oldestJobAgeSeconds: oldestAge });
    } catch {
      results.push({ name, waiting: 0, active: 0, delayed: 0, failed: 0, oldestJobAgeSeconds: 0 });
    }
  }
  return results;
}

export async function refreshLiveMetricsGauges(): Promise<void> {
  const txVis = getTransactionVisibilityStatus();
  transactionsSupportedGauge.set(txVis.transactionsSupported ? 1 : 0);

  const [queueStats, cronMap, lHolds, wHolds, cRes, vRes, incidentAgg] = await Promise.all([
    inspectBullMQQueuesFromRedis(),
    getCronHeartbeats(),
    LoyaltyHold.countDocuments({ status: 'HELD' }).catch(() => 0),
    WalletHold.countDocuments({ status: 'HELD' }).catch(() => 0),
    CouponRedemption.countDocuments({ status: 'RESERVED' }).catch(() => 0),
    RewardVoucher.countDocuments({ status: 'RESERVED' }).catch(() => 0),
    LoyaltyIncident.aggregate([
      { $match: { status: 'OPEN' } },
      { $group: { _id: '$kind', count: { $sum: 1 } } },
    ]).catch(() => []),
  ]);

  for (const qs of queueStats) {
    queueDepthGauge.labels(qs.name, 'waiting').set(qs.waiting);
    queueDepthGauge.labels(qs.name, 'active').set(qs.active);
    queueDepthGauge.labels(qs.name, 'delayed').set(qs.delayed);
    queueDepthGauge.labels(qs.name, 'failed').set(qs.failed);
    queueOldestJobAgeGauge.labels(qs.name).set(qs.oldestJobAgeSeconds);
  }

  for (const [job, ts] of Object.entries(cronMap)) {
    cronLastSuccessGauge.labels(job).set(ts ? Math.floor(ts / 1000) : 0);
  }

  holdBacklogGauge.labels('loyalty_hold').set(lHolds);
  holdBacklogGauge.labels('wallet_hold').set(wHolds);
  holdBacklogGauge.labels('coupon_reservation').set(cRes);
  holdBacklogGauge.labels('voucher_reservation').set(vRes);

  openIncidentsGauge.reset();
  let reconOpen = 0;
  for (const row of incidentAgg as any[]) {
    const kind = String(row._id || 'UNKNOWN');
    const cnt = Number(row.count || 0);
    openIncidentsGauge.labels(kind).set(cnt);
    if (kind === 'WALLET_RECONCILIATION') reconOpen += cnt;
  }
  reconciliationMismatchesGauge.set(reconOpen);
}

// ─── Auth Guard & HTTP Endpoint for METRICS_TOKEN ────────────────────────────

function safeTokenEquals(provided: string, expected: string): boolean {
  const a = crypto.createHash('sha256').update(provided).digest();
  const b = crypto.createHash('sha256').update(expected).digest();
  return crypto.timingSafeEqual(a, b);
}

export function requireMetricsToken(req: Request, res: Response, next: NextFunction) {
  const configured = process.env.METRICS_TOKEN;
  if (!configured || !configured.trim()) {
    return res.status(404).json({ error: 'Observability endpoint is disabled' });
  }
  const header = String(req.headers.authorization || '');
  const match = header.match(/^Bearer\s+(.+)$/i);
  const provided = match ? match[1].trim() : '';
  if (!provided || !safeTokenEquals(provided, configured.trim())) {
    return res.status(401).json({ error: 'Unauthorized metrics token' });
  }
  return next();
}

export async function getMetricsHandler(req: Request, res: Response) {
  const configured = process.env.METRICS_TOKEN;
  if (!configured || !configured.trim()) {
    return res.status(404).json({ error: 'Metrics endpoint disabled' });
  }
  const header = String(req.headers.authorization || '');
  const match = header.match(/^Bearer\s+(.+)$/i);
  const provided = match ? match[1].trim() : '';
  if (!provided || !safeTokenEquals(provided, configured.trim())) {
    return res.status(401).json({ error: 'Unauthorized metrics token' });
  }
  await refreshLiveMetricsGauges();
  res.setHeader('Content-Type', metricsRegistry.contentType);
  return res.status(200).send(await metricsRegistry.metrics());
}
