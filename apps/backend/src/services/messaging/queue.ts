import { Queue, Worker } from 'bullmq';
import { markWorkerHeartbeat, messagingSendsCounter, startWorkerHeartbeatLoop } from '../../utils/metrics';
import { processJourneySend, processCampaignSendJob, JourneySendJobData, CampaignSendJobData } from './journeys';

const JOURNEY_SEND_QUEUE = 'journey-send';
const CAMPAIGN_SEND_QUEUE = 'campaign-send';

let journeyQueue: Queue<JourneySendJobData> | null = null;
let campaignQueue: Queue<CampaignSendJobData> | null = null;
let journeyWorker: Worker<JourneySendJobData> | null = null;
let campaignWorker: Worker<CampaignSendJobData> | null = null;
let stopJourneyHeartbeatLoop: (() => void) | null = null;
let stopCampaignHeartbeatLoop: (() => void) | null = null;

export function isJourneysKillSwitchEnabled(): boolean {
  return process.env.JOURNEYS_ENABLED === 'true';
}

export function getMessagingQueueRatePerSec(): number {
  const n = Number(process.env.MESSAGING_QUEUE_RATE_PER_SEC || 20);
  return Number.isFinite(n) && n > 0 ? Math.min(200, Math.floor(n)) : 20;
}

export function getMessagingQueueConcurrency(): number {
  const n = Number(process.env.MESSAGING_QUEUE_CONCURRENCY || 5);
  return Number.isFinite(n) && n > 0 ? Math.min(50, Math.floor(n)) : 5;
}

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

function isMessagingQueueDisabled(): boolean {
  return (
    process.env.DISABLE_LOYALTY_QUEUE === 'true' ||
    (process.env.NODE_ENV === 'test' && !process.env.REDIS_URL)
  );
}

export function getJourneySendQueue(): Queue<JourneySendJobData> | null {
  if (isMessagingQueueDisabled()) {
    return null;
  }
  if (!journeyQueue) {
    try {
      journeyQueue = new Queue<JourneySendJobData>(JOURNEY_SEND_QUEUE, {
        connection: getRedisConnectionOptions(),
        defaultJobOptions: {
          attempts: 3,
          backoff: { type: 'exponential', delay: 5000 },
          removeOnComplete: 500,
          removeOnFail: 200,
        },
      });
      journeyQueue.on('error', () => {});
    } catch {
      return null;
    }
  }
  return journeyQueue;
}

export function getCampaignSendQueue(): Queue<CampaignSendJobData> | null {
  if (isMessagingQueueDisabled()) {
    return null;
  }
  if (!campaignQueue) {
    try {
      campaignQueue = new Queue<CampaignSendJobData>(CAMPAIGN_SEND_QUEUE, {
        connection: getRedisConnectionOptions(),
        defaultJobOptions: {
          attempts: 3,
          backoff: { type: 'exponential', delay: 5000 },
          removeOnComplete: 500,
          removeOnFail: 200,
        },
      });
      campaignQueue.on('error', () => {});
    } catch {
      return null;
    }
  }
  return campaignQueue;
}

export async function enqueueJourneySendJob(
  enrollmentId: string,
  delayMs: number = 0,
  jobSuffix?: string
): Promise<boolean> {
  const q = getJourneySendQueue();
  if (!q) return false;
  try {
    const jobId = jobSuffix ? `${enrollmentId}-${jobSuffix}` : enrollmentId;
    await q.add(
      'send-journey',
      { enrollmentId },
      {
        jobId,
        delay: Math.max(0, delayMs),
        attempts: 3,
        backoff: { type: 'exponential', delay: 5000 },
      }
    );
    return true;
  } catch {
    return false;
  }
}

export async function enqueueCampaignSendJob(
  data: CampaignSendJobData,
  delayMs: number = 0
): Promise<boolean> {
  const q = getCampaignSendQueue();
  if (!q) return false;
  try {
    await q.add('send-campaign', data, {
      jobId: `camp-${data.campaignId}-${data.recipientId}`,
      delay: Math.max(0, delayMs),
      attempts: 3,
      backoff: { type: 'exponential', delay: 5000 },
    });
    return true;
  } catch {
    return false;
  }
}

export function startMessagingWorkers(): void {
  if (isMessagingQueueDisabled()) {
    return;
  }
  const rateMax = getMessagingQueueRatePerSec();
  const concurrency = getMessagingQueueConcurrency();

  if (!journeyWorker) {
    try {
      stopJourneyHeartbeatLoop?.();
      stopJourneyHeartbeatLoop = startWorkerHeartbeatLoop('journey-send');
      journeyWorker = new Worker<JourneySendJobData>(
        JOURNEY_SEND_QUEUE,
        async (job) => {
          void markWorkerHeartbeat('journey-send');
          const res = await processJourneySend(job.data.enrollmentId, {
            attemptNumber: job.attemptsMade + 1,
            maxAttempts: job.opts.attempts || 3,
          });
          messagingSendsCounter.labels('WHATSAPP', String(res.status || 'UNKNOWN')).inc();
          if (res.rescheduledDelayMs && res.rescheduledDelayMs > 0) {
            await enqueueJourneySendJob(
              job.data.enrollmentId,
              res.rescheduledDelayMs,
              `qh_${Date.now()}`
            );
          }
        },
        {
          connection: getRedisConnectionOptions(),
          concurrency,
          limiter: { max: rateMax, duration: 1000 },
        }
      );
      journeyWorker.on('ready', () => {
        void markWorkerHeartbeat('journey-send');
      });
      journeyWorker.on('error', () => {});
    } catch {
      // Non-fatal
    }
  }

  if (!campaignWorker) {
    try {
      stopCampaignHeartbeatLoop?.();
      stopCampaignHeartbeatLoop = startWorkerHeartbeatLoop('campaign-send');
      campaignWorker = new Worker<CampaignSendJobData>(
        CAMPAIGN_SEND_QUEUE,
        async (job) => {
          void markWorkerHeartbeat('campaign-send');
          const res = await processCampaignSendJob(job.data, {
            attemptNumber: job.attemptsMade + 1,
            maxAttempts: job.opts.attempts || 3,
          });
          messagingSendsCounter.labels('CAMPAIGN', String(res.status || 'UNKNOWN')).inc();
          if (res.rescheduledDelayMs && res.rescheduledDelayMs > 0) {
            await enqueueCampaignSendJob(job.data, res.rescheduledDelayMs);
          }
        },
        {
          connection: getRedisConnectionOptions(),
          concurrency,
          limiter: { max: rateMax, duration: 1000 },
        }
      );
      campaignWorker.on('ready', () => {
        void markWorkerHeartbeat('campaign-send');
      });
      campaignWorker.on('error', () => {});
    } catch {
      // Non-fatal
    }
  }
}

export async function stopMessagingWorkers(): Promise<void> {
  stopJourneyHeartbeatLoop?.();
  stopJourneyHeartbeatLoop = null;
  stopCampaignHeartbeatLoop?.();
  stopCampaignHeartbeatLoop = null;
  if (journeyWorker) {
    await journeyWorker.close().catch(() => {});
    journeyWorker = null;
  }
  if (campaignWorker) {
    await campaignWorker.close().catch(() => {});
    campaignWorker = null;
  }
  if (journeyQueue) {
    await journeyQueue.close().catch(() => {});
    journeyQueue = null;
  }
  if (campaignQueue) {
    await campaignQueue.close().catch(() => {});
    campaignQueue = null;
  }
}
