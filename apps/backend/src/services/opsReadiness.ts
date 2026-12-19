import mongoose from 'mongoose';
import { redis } from '../config/redis';
import { Integration } from '../models/Integration';
import { Journey } from '../models/Journey';
import { LoyaltyDailySnapshot } from '../models/LoyaltyDailySnapshot';
import { LoyaltyIncident } from '../models/LoyaltyIncident';
import { MessageTemplate } from '../models/MessageTemplate';
import { MessagingSettings } from '../models/MessagingSettings';
import { getISTDateISO, shiftISTDateISO } from '../utils/istDate';
import { UNIQUE_INDEX_SPECS } from '../utils/indexSafety';
import { getCronHeartbeats, getWorkerHeartbeats } from '../utils/metrics';
import { getTransactionVisibilityStatus, probeTransactionSupport } from '../utils/transaction';
import { getLoomiFlowCircuitState } from './whatsappService';

export type ReadinessStatus = 'pass' | 'warn' | 'fail';

export interface ReadinessCheckItem {
  key: string;
  label: string;
  status: ReadinessStatus;
  detail: string;
  fixHint?: string;
}

export interface OpsReadinessReport {
  restaurantId: string;
  checkedAt: string;
  overallStatus: ReadinessStatus;
  summary: {
    pass: number;
    warn: number;
    fail: number;
  };
  openIncidentsByKind: Record<string, number>;
  checks: ReadinessCheckItem[];
}

const CRON_STALE_MS = 26 * 60 * 60 * 1000;
const WORKER_STALE_MS = 10 * 60 * 1000;

export async function evaluateRestaurantReadiness(
  restaurantId: string,
  now = new Date()
): Promise<OpsReadinessReport> {
  const rid = new mongoose.Types.ObjectId(restaurantId);
  const nowMs = now.getTime();
  const isProd = process.env.NODE_ENV === 'production';

  let redisOk = false;
  try {
    redisOk = redis.status === 'ready' && (await redis.ping()) === 'PONG';
  } catch {
    redisOk = false;
  }

  let txStatus = getTransactionVisibilityStatus();
  if (txStatus.transactionsSupported === null && mongoose.connection.readyState === 1) {
    await probeTransactionSupport().catch(() => {});
    txStatus = getTransactionVisibilityStatus();
  }
  const [
    workerMap,
    cronMap,
    integration,
    enabledJourneys,
    templates,
    msgSettings,
    latestSnapshot,
    openReconCount,
    openIncidentsAgg,
  ] = await Promise.all([
    getWorkerHeartbeats(),
    getCronHeartbeats(),
    Integration.findOne({ restaurantId: rid, platform: 'LOOMIFLOW' }).select('status').lean(),
    Journey.find({ restaurantId: rid, isEnabled: true }).select('key name templateKey').lean(),
    MessageTemplate.find({ restaurantId: rid }).select('key status').lean(),
    MessagingSettings.findOne({ restaurantId: rid }).lean(),
    LoyaltyDailySnapshot.findOne({ restaurantId: rid, branchId: null })
      .sort({ date: -1 })
      .select('date')
      .lean(),
    LoyaltyIncident.countDocuments({
      restaurantId: rid,
      kind: 'WALLET_RECONCILIATION',
      status: 'OPEN',
    }),
    LoyaltyIncident.aggregate([
      { $match: { restaurantId: rid, status: 'OPEN' } },
      { $group: { _id: '$kind', count: { $sum: 1 } } },
    ]),
  ]);

  const checks: ReadinessCheckItem[] = [];

  // 1. Transactions supported
  const txOk = txStatus.transactionsSupported === true;
  checks.push({
    key: 'transactions_supported',
    label: 'MongoDB Transactions Support',
    status: txOk ? 'pass' : isProd ? 'fail' : 'warn',
    detail: txOk
      ? `Replica set active (checked=${txStatus.checkedAt || 'startup'})`
      : `Fallback non-session mode (supported=${String(txStatus.transactionsSupported)}, fallbacks=${txStatus.fallbackCount})`,
    fixHint: txOk
      ? undefined
      : 'Connect MONGO_URI to a multi-node / replica-set MongoDB deployment before production rollout.',
  });

  // 2. Redis
  checks.push({
    key: 'redis',
    label: 'Redis Connectivity',
    status: redisOk ? 'pass' : 'fail',
    detail: redisOk ? 'Redis PING PONG ok' : `Redis status: ${redis.status}`,
    fixHint: redisOk ? undefined : 'Verify REDIS_URL and ensure Redis 7 is reachable.',
  });

  // 3. Workers alive
  const workerEntries = Object.entries(workerMap);
  const aliveWorkers = workerEntries.filter(([, ts]) => ts && nowMs - ts <= WORKER_STALE_MS);
  const missingWorkers = workerEntries.filter(([, ts]) => !ts || nowMs - ts > WORKER_STALE_MS).map(([k]) => k);
  const queuesDisabled =
    process.env.DISABLE_LOYALTY_QUEUE === 'true' ||
    (process.env.NODE_ENV === 'test' && !process.env.REDIS_URL);

  checks.push({
    key: 'workers_alive',
    label: 'BullMQ Background Workers',
    status: queuesDisabled
      ? 'warn'
      : missingWorkers.length === 0
        ? 'pass'
        : aliveWorkers.length > 0
          ? 'warn'
          : 'fail',
    detail: queuesDisabled
      ? 'Queues disabled via DISABLE_LOYALTY_QUEUE or test mode without Redis'
      : missingWorkers.length === 0
        ? `All ${workerEntries.length} workers reporting live heartbeats`
        : `Missing/stale worker heartbeats: ${missingWorkers.join(', ')}`,
    fixHint:
      missingWorkers.length > 0 && !queuesDisabled
        ? 'Restart worker processes or check BullMQ Redis connection.'
        : undefined,
  });

  // 4. Cron heartbeats within 26 hours
  const cronEntries = Object.entries(cronMap);
  const staleCrons = cronEntries.filter(([, ts]) => !ts || nowMs - ts > CRON_STALE_MS).map(([k]) => k);
  checks.push({
    key: 'crons_26h',
    label: 'Scheduled Cron Jobs (26h Window)',
    status: staleCrons.length === 0 ? 'pass' : 'warn',
    detail:
      staleCrons.length === 0
        ? `All ${cronEntries.length} cron jobs succeeded within 26h`
        : `${staleCrons.length}/${cronEntries.length} cron jobs have no recorded run in the last 26h: ${staleCrons.slice(0, 5).join(', ')}${staleCrons.length > 5 ? '…' : ''}`,
    fixHint:
      staleCrons.length > 0
        ? 'Verify backend process stayed running in Asia/Kolkata and check Redis lock keys.'
        : undefined,
  });

  // 5. LoomiFlow integration & circuit closed
  const lf = getLoomiFlowCircuitState();
  const lfActive = Boolean(integration?.status === 'ACTIVE' && lf.configured);
  checks.push({
    key: 'loomiflow',
    label: 'LoomiFlow Integration & Circuit Breaker',
    status: lf.isOpen ? 'fail' : lfActive ? 'pass' : 'warn',
    detail: lf.isOpen
      ? `Circuit OPEN (${lf.consecutiveFailures} failures)`
      : lfActive
        ? 'Integration active, credentials set, circuit closed'
        : 'LoomiFlow inactive or env credentials not configured (dry-run logging only)',
    fixHint: lf.isOpen
      ? 'Inspect LoomiFlow API connectivity/credentials; circuit auto-resets after cooldown.'
      : !lfActive
        ? 'Activate LOOMIFLOW integration and configure LOOMIFLOW_API_URL/KEY/SECRET to send real WhatsApp messages.'
        : undefined,
  });

  // 6. Journey templates approved vs enabled journeys
  const tplStatusMap = new Map<string, string>(templates.map((t: any) => [t.key, t.status]));
  const badJourneys = enabledJourneys.filter((j: any) => tplStatusMap.get(j.templateKey) !== 'APPROVED');
  checks.push({
    key: 'journey_templates',
    label: 'Journey Templates vs Enabled Journeys',
    status: badJourneys.length > 0 ? 'fail' : 'pass',
    detail:
      badJourneys.length > 0
        ? `Enabled journey(s) using unapproved/missing templates: ${badJourneys.map((j: any) => j.key).join(', ')}`
        : enabledJourneys.length > 0
          ? `All ${enabledJourneys.length} enabled journey(s) reference APPROVED templates`
          : 'No active journeys enabled (safe default)',
    fixHint:
      badJourneys.length > 0
        ? 'Submit & approve all referenced Meta templates or disable the affected journey(s).'
        : undefined,
  });

  // 7. Webhook secrets present (strict 'fail' when an enabled gateway lacks its secret; 'warn' while both are inactive)
  const jKillOn = process.env.JOURNEYS_ENABLED === 'true';
  const rzpEnabled = Boolean(process.env.RAZORPAY_KEY_ID?.trim());
  const waEnabled = Boolean(lfActive || jKillOn || enabledJourneys.length > 0);
  const hasRzpSec = Boolean(process.env.RAZORPAY_WEBHOOK_SECRET?.trim());
  const hasWaSec = Boolean(process.env.LOOMIFLOW_WEBHOOK_SECRET?.trim() || process.env.WHATSAPP_WEBHOOK_SECRET?.trim());
  const missingEnabledSecret = (rzpEnabled && !hasRzpSec) || (waEnabled && !hasWaSec);
  const whStatus: ReadinessStatus = missingEnabledSecret
    ? 'fail'
    : hasRzpSec && hasWaSec
      ? 'pass'
      : 'warn';
  checks.push({
    key: 'webhook_secrets',
    label: 'Webhook Verification Secrets',
    status: whStatus,
    detail: `RAZORPAY_WEBHOOK_SECRET=${hasRzpSec} (enabled=${rzpEnabled}), LOOMIFLOW_WEBHOOK_SECRET=${hasWaSec} (enabled=${waEnabled})`,
    fixHint:
      whStatus === 'pass'
        ? undefined
        : 'Configure RAZORPAY_WEBHOOK_SECRET / LOOMIFLOW_WEBHOOK_SECRET before enabling online payments or WhatsApp.',
  });

  // 8. Wallet & gift card secrets present and distinct
  const hasEnc = Boolean(process.env.FIELD_ENCRYPTION_SECRET || process.env.ENCRYPTION_KEY);
  const hasGcHmac = Boolean(process.env.GIFTCARD_HMAC_SECRET);
  const hasGcReveal = Boolean(process.env.GIFTCARD_REVEAL_KEY);
  const distinctReveal =
    hasGcReveal &&
    process.env.GIFTCARD_REVEAL_KEY !== process.env.JWT_SECRET &&
    process.env.GIFTCARD_REVEAL_KEY !== process.env.GIFTCARD_HMAC_SECRET;
  checks.push({
    key: 'wallet_giftcard_secrets',
    label: 'Wallet & Gift Card Cryptographic Secrets',
    status: hasEnc && hasGcHmac && distinctReveal ? 'pass' : 'fail',
    detail: `FIELD_ENCRYPTION_SECRET=${hasEnc}, GIFTCARD_HMAC_SECRET=${hasGcHmac}, GIFTCARD_REVEAL_KEY=${hasGcReveal} (isolated=${distinctReveal})`,
    fixHint:
      hasEnc && hasGcHmac && distinctReveal
        ? undefined
        : 'Set unique secrets for FIELD_ENCRYPTION_SECRET, GIFTCARD_HMAC_SECRET, and GIFTCARD_REVEAL_KEY (must not reuse JWT_SECRET).',
  });

  // 9. JOURNEYS_ENABLED state
  checks.push({
    key: 'journeys_enabled_flag',
    label: 'JOURNEYS_ENABLED Server Kill Switch',
    status: enabledJourneys.length > 0 && !jKillOn ? 'warn' : 'pass',
    detail: jKillOn
      ? 'JOURNEYS_ENABLED=true (outbound journeys allowed)'
      : enabledJourneys.length > 0
        ? 'JOURNEYS_ENABLED=false while journeys are enabled (outbound sends paused)'
        : 'JOURNEYS_ENABLED=false (default safe rollout state)',
    fixHint:
      enabledJourneys.length > 0 && !jKillOn
        ? 'Set JOURNEYS_ENABLED=true when ready to launch scheduled/event journeys.'
        : undefined,
  });

  // 10. Last reconciliation status
  checks.push({
    key: 'reconciliation_status',
    label: 'Wallet Nightly Reconciliation',
    status: openReconCount > 0 ? 'fail' : 'pass',
    detail:
      openReconCount > 0
        ? `${openReconCount} open WALLET_RECONCILIATION mismatch incident(s)`
        : 'Zero open wallet reconciliation mismatches',
    fixHint:
      openReconCount > 0
        ? 'Run scripts/diagnose-invariants.ts --restaurant <id> and review open incidents before resolving.'
        : undefined,
  });

  // 11. Last snapshot date
  const yesterdayIST = shiftISTDateISO(getISTDateISO(now), -1);
  const snapDate = latestSnapshot?.date || null;
  const snapFresh = Boolean(snapDate && snapDate >= yesterdayIST);
  checks.push({
    key: 'last_snapshot_date',
    label: 'Insights Daily Snapshot Date',
    status: snapFresh ? 'pass' : 'warn',
    detail: snapDate ? `Latest snapshot date: ${snapDate} (expected >= ${yesterdayIST})` : 'No snapshots built yet',
    fixHint: snapFresh ? undefined : 'Run POST /api/insights/snapshots/rebuild or wait for 05:00 IST cron.',
  });

  // 12. Open incident counts by kind
  const openIncidentsByKind: Record<string, number> = {};
  let totalOpenInc = 0;
  for (const row of openIncidentsAgg as any[]) {
    const k = String(row._id || 'UNKNOWN');
    const cnt = Number(row.count || 0);
    openIncidentsByKind[k] = cnt;
    totalOpenInc += cnt;
  }
  checks.push({
    key: 'open_incidents',
    label: 'Open Financial / Messaging Incidents',
    status: totalOpenInc === 0 ? 'pass' : 'warn',
    detail:
      totalOpenInc === 0
        ? '0 open incidents'
        : `${totalOpenInc} open incident(s): ${Object.entries(openIncidentsByKind)
            .map(([k, v]) => `${k}=${v}`)
            .join(', ')}`,
    fixHint: totalOpenInc > 0 ? 'Review and resolve open incidents on the Loyalty / Insights Incidents tab.' : undefined,
  });

  // 13. Expected unique indexes present in DB
  let missingIndexes: string[] = [];
  try {
    if (mongoose.connection.readyState === 1 && mongoose.connection.db) {
      const db = mongoose.connection.db;
      const existingCols = new Set((await db.listCollections().toArray()).map((c) => c.name));
      const specCols = Array.from(new Set(UNIQUE_INDEX_SPECS.map((s) => s.collection)));
      for (const colName of specCols) {
        if (!existingCols.has(colName)) {
          const specsForCol = UNIQUE_INDEX_SPECS.filter((s) => s.collection === colName);
          missingIndexes.push(...specsForCol.map((s) => `${s.collection}.${s.name}`));
          continue;
        }
        const idxList = await db.collection(colName).indexes();
        for (const spec of UNIQUE_INDEX_SPECS.filter((s) => s.collection === colName)) {
          const specKeyJson = JSON.stringify(spec.keys);
          const found = idxList.some(
            (idx: any) =>
              idx.unique &&
              (idx.name === spec.name || JSON.stringify(idx.key || {}) === specKeyJson)
          );
          if (!found) missingIndexes.push(`${spec.collection}.${spec.name}`);
        }
      }
    }
  } catch {
    missingIndexes = ['(inspection_error)'];
  }
  checks.push({
    key: 'expected_indexes',
    label: 'Production Unique Indexes Present',
    status: missingIndexes.length === 0 ? 'pass' : 'fail',
    detail:
      missingIndexes.length === 0
        ? `All ${UNIQUE_INDEX_SPECS.length} expected unique indexes verified`
        : `${missingIndexes.length} missing unique index(es): ${missingIndexes.slice(0, 6).join(', ')}${missingIndexes.length > 6 ? '…' : ''}`,
    fixHint:
      missingIndexes.length > 0
        ? 'Run preflight-indexes.ts then sync-indexes.ts --apply before enabling production traffic.'
        : undefined,
  });

  // 14. Consent capture enabled
  const consentConfigured = Boolean(msgSettings?.consentNotice?.en);
  checks.push({
    key: 'consent_capture',
    label: 'DPDP Consent Capture & Notice',
    status: consentConfigured ? 'pass' : 'warn',
    detail: consentConfigured
      ? `Consent notice configured (version=${msgSettings?.consentNotice?.version || 'v1'})`
      : 'MessagingSettings using default notice (never customized by admin)',
  });

  // 15. Legacy opt-in mode
  const legacyMode = msgSettings?.legacyOptInTreatment || 'EXPLICIT_ONLY';
  checks.push({
    key: 'legacy_opt_in_mode',
    label: 'Legacy Opt-In Treatment Mode',
    status: legacyMode === 'EXPLICIT_ONLY' ? 'pass' : 'warn',
    detail: `legacyOptInTreatment=${legacyMode}`,
    fixHint:
      legacyMode === 'EXPLICIT_ONLY'
        ? undefined
        : 'Confirm legal counsel sign-off before sending promotional campaigns to legacy pre-DPDP opt-ins.',
  });

  const summary = {
    pass: checks.filter((c) => c.status === 'pass').length,
    warn: checks.filter((c) => c.status === 'warn').length,
    fail: checks.filter((c) => c.status === 'fail').length,
  };
  const overallStatus: ReadinessStatus =
    summary.fail > 0 ? 'fail' : summary.warn > 0 ? 'warn' : 'pass';

  return {
    restaurantId,
    checkedAt: now.toISOString(),
    overallStatus,
    summary,
    openIncidentsByKind,
    checks,
  };
}
