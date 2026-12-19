import { Queue, Worker } from 'bullmq';
import { markWorkerHeartbeat, startWorkerHeartbeatLoop } from '../../utils/metrics';
import { processMilestonesForOrder } from './milestones';
import { processStampsForOrder } from './stamps';
import type { CouponEvalLine } from '../couponEngine/rules';
import type { CustomerMilestoneSnapshot } from './rules';

export interface PostCommitAwardPayload {
  restaurantId: string;
  orderId: string;
  customerId: string;
  branchId?: string;
  channel: 'POS' | 'ONLINE' | 'QR';
  orderType: 'DINE_IN' | 'TAKEAWAY' | 'DELIVERY';
  subtotalINR: number;
  grandTotalINR: number;
  lines: CouponEvalLine[];
  customerBefore: CustomerMilestoneSnapshot;
  customerAfter: CustomerMilestoneSnapshot;
  orderCreatedAt?: string;
  at?: string;
  invoiceId?: string;
  usedCouponCode?: string | null;
  usedVoucherCode?: string | null;
}

const AWARDS_QUEUE_NAME = 'loyalty-awards';
let awardsQueue: Queue<PostCommitAwardPayload> | null = null;
let awardsWorker: Worker<PostCommitAwardPayload> | null = null;
let stopAwardsHeartbeatLoop: (() => void) | null = null;

function getRedisConnectionOptions() {
  const rawUrl = process.env.REDIS_URL || 'redis://localhost:6379';
  try {
    const parsed = new URL(rawUrl);
    return {
      host: parsed.hostname || 'localhost',
      port: parsed.port ? Number(parsed.port) : 6379,
      password: parsed.password || undefined,
      maxRetriesPerRequest: null as null,
    };
  } catch {
    return {
      host: 'localhost',
      port: 6379,
      maxRetriesPerRequest: null as null,
    };
  }
}

export async function runPostCommitAwards(payload: PostCommitAwardPayload): Promise<{
  stamps: { programsAwarded: number; totalStampsAdded: number; cardsCompleted: number };
  milestones: { grantedCount: number };
}> {
  const at = payload.at ? new Date(payload.at) : new Date();
  const orderCreatedAt = payload.orderCreatedAt ? new Date(payload.orderCreatedAt) : at;

  const [stamps, milestones] = await Promise.all([
    processStampsForOrder({
      restaurantId: payload.restaurantId,
      orderId: payload.orderId,
      customerId: payload.customerId,
      branchId: payload.branchId,
      channel: payload.channel,
      orderType: payload.orderType,
      subtotalINR: payload.subtotalINR,
      grandTotalINR: payload.grandTotalINR,
      lines: payload.lines,
      at,
    }),
    processMilestonesForOrder({
      restaurantId: payload.restaurantId,
      orderId: payload.orderId,
      customerId: payload.customerId,
      customerBefore: payload.customerBefore,
      customerAfter: payload.customerAfter,
      branchId: payload.branchId,
      orderCreatedAt,
      at,
    }),
  ]);

  await (async () => {
    try {
      let invId = payload.invoiceId;
      let usedCouponCode = payload.usedCouponCode;
      let usedVoucherCode = payload.usedVoucherCode;
      if (!invId && !usedCouponCode && !usedVoucherCode) {
        const { Invoice } = await import('../../models/Invoice');
        const inv = await Invoice.findOne({
          orderId: payload.orderId,
          restaurantId: payload.restaurantId,
        })
          .select('_id couponSnapshot.code voucherSnapshot.code')
          .lean();
        if (inv) {
          invId = (inv as any)._id?.toString();
          usedCouponCode = (inv as any).couponSnapshot?.code || null;
          usedVoucherCode = (inv as any).voucherSnapshot?.code || null;
        }
      }
      const { attributeConversion } = await import('../messaging/attribution');
      await attributeConversion({
        restaurantId: payload.restaurantId,
        customerId: payload.customerId,
        orderId: payload.orderId,
        invoiceId: invId,
        amountINR: payload.grandTotalINR,
        usedCouponCode,
        usedVoucherCode,
        at,
      });
    } catch (err: any) {
      console.error('[Messaging] Conversion attribution error:', err?.message);
    }
  })();

  await (async () => {
    try {
      const { updateCustomerMetricsIncremental } = await import('../insights/metrics');
      await updateCustomerMetricsIncremental({
        restaurantId: payload.restaurantId,
        customerId: payload.customerId,
        now: at,
      });
    } catch (err: any) {
      console.error('[Insights] Incremental CustomerMetrics update error:', err?.message);
    }
  })();

  return { stamps, milestones };
}

function isAwardsQueueDisabled(): boolean {
  return (
    process.env.DISABLE_LOYALTY_QUEUE === 'true' ||
    (process.env.NODE_ENV === 'test' && !process.env.REDIS_URL)
  );
}

function getAwardsQueue(): Queue<PostCommitAwardPayload> | null {
  if (isAwardsQueueDisabled()) {
    return null;
  }
  if (!awardsQueue) {
    try {
      awardsQueue = new Queue<PostCommitAwardPayload>(AWARDS_QUEUE_NAME, {
        connection: getRedisConnectionOptions(),
        defaultJobOptions: {
          attempts: 5,
          backoff: { type: 'exponential', delay: 5000 },
          removeOnComplete: 500,
          removeOnFail: 200,
        },
      });
      awardsQueue.on('error', () => {});
    } catch {
      return null;
    }
  }
  return awardsQueue;
}

export async function enqueueAwardRetryJob(payload: PostCommitAwardPayload): Promise<boolean> {
  const q = getAwardsQueue();
  if (!q) return false;
  try {
    await q.add('award-order', payload, {
      jobId: `award-${payload.orderId}`,
      attempts: 5,
      backoff: { type: 'exponential', delay: 5000 },
    });
    return true;
  } catch {
    return false;
  }
}

/**
 * Attempts inline stamps + milestone evaluation; on failure enqueues retryable BullMQ job `award:<orderId>`.
 * Never throws into billing.
 */
export async function attemptPostCommitAwardsWithRetry(
  payload: PostCommitAwardPayload,
  inlineRunner: (p: PostCommitAwardPayload) => Promise<any> = runPostCommitAwards
): Promise<{ inlineOk: boolean; queued: boolean }> {
  try {
    await inlineRunner(payload);
    return { inlineOk: true, queued: false };
  } catch (err) {
    console.warn('[RewardEngine] Inline post-commit award failed, enqueuing retry:', (err as Error)?.message);
    const queued = await enqueueAwardRetryJob(payload);
    return { inlineOk: false, queued };
  }
}

export function startAwardsWorker(): Worker<PostCommitAwardPayload> | null {
  if (isAwardsQueueDisabled()) return null;
  if (awardsWorker) return awardsWorker;

  try {
    stopAwardsHeartbeatLoop?.();
    stopAwardsHeartbeatLoop = startWorkerHeartbeatLoop('loyalty-awards');
    awardsWorker = new Worker<PostCommitAwardPayload>(
      AWARDS_QUEUE_NAME,
      async (job) => {
        void markWorkerHeartbeat('loyalty-awards');
        await runPostCommitAwards(job.data);
      },
      { connection: getRedisConnectionOptions() }
    );
    awardsWorker.on('ready', () => {
      void markWorkerHeartbeat('loyalty-awards');
    });
    awardsWorker.on('error', () => {});
    return awardsWorker;
  } catch {
    return null;
  }
}

export async function stopAwardsWorker(): Promise<void> {
  stopAwardsHeartbeatLoop?.();
  stopAwardsHeartbeatLoop = null;
  if (awardsWorker) {
    await awardsWorker.close().catch(() => {});
    awardsWorker = null;
  }
  if (awardsQueue) {
    await awardsQueue.close().catch(() => {});
    awardsQueue = null;
  }
}
