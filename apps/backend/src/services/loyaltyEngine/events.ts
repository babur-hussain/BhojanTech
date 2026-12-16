import { Queue, Worker } from 'bullmq';

export type LoyaltyDomainEvent =
    | {
          type: 'POINTS_EARNED';
          restaurantId: string;
          customerId: string;
          orderId?: string;
          points: number;
          newBalance: number;
      }
    | {
          type: 'POINTS_REDEEMED';
          restaurantId: string;
          customerId: string;
          orderId?: string;
          points: number;
          discountINR: number;
          newBalance: number;
      }
    | {
          type: 'POINTS_EXPIRED';
          restaurantId: string;
          customerId: string;
          lotId: string;
          points: number;
          newBalance: number;
      }
    | {
          type: 'POINTS_EXPIRING';
          restaurantId: string;
          customerId: string;
          points: number;
          soonestExpiry: string;
      }
    | {
          type: 'FIRST_VISIT';
          restaurantId: string;
          customerId: string;
          orderId?: string;
      }
    | {
          type: 'REFERRAL_REWARDED';
          restaurantId: string;
          referrerId: string;
          refereeId: string;
          referrerPoints: number;
          refereePoints: number;
      };

const LOYALTY_QUEUE_NAME = 'loyalty-events';

let queueInstance: Queue | null = null;
let workerInstance: Worker | null = null;

function getRedisConnectionOptions() {
    const rawUrl = process.env.REDIS_URL || 'redis://localhost:6379';
    try {
        const parsed = new URL(rawUrl);
        return {
            host: parsed.hostname || 'localhost',
            port: parsed.port ? Number(parsed.port) : 6379,
            password: parsed.password || undefined,
            maxRetriesPerRequest: null as null,
            enableOfflineQueue: false,
            lazyConnect: true,
        };
    } catch {
        return {
            host: 'localhost',
            port: 6379,
            maxRetriesPerRequest: null as null,
            enableOfflineQueue: false,
            lazyConnect: true,
        };
    }
}

function getLoyaltyQueue(): Queue | null {
    if (process.env.NODE_ENV === 'test' || process.env.DISABLE_LOYALTY_QUEUE === 'true') {
        return null;
    }
    if (!queueInstance) {
        try {
            queueInstance = new Queue(LOYALTY_QUEUE_NAME, {
                connection: getRedisConnectionOptions(),
            });
            queueInstance.on('error', () => {
                // Non-fatal: never throw into billing
            });
        } catch {
            return null;
        }
    }
    return queueInstance;
}

/**
 * Fire-and-forget publisher for loyalty domain events. Never blocks or throws into billing.
 */
export function publishLoyaltyEvent(event: LoyaltyDomainEvent): void {
    try {
        const q = getLoyaltyQueue();
        if (!q) return;
        q.add(event.type, event, {
            removeOnComplete: 500,
            removeOnFail: 200,
        }).catch(() => {
            // Swallow async queue errors cleanly
        });
    } catch {
        // Never throw into caller
    }
}

/**
 * Placeholder BullMQ worker for `loyalty-events`. Logs events only (messaging comes in a later phase).
 */
export function startLoyaltyEventWorker(): Worker | null {
    if (process.env.NODE_ENV === 'test' || process.env.DISABLE_LOYALTY_QUEUE === 'true') {
        return null;
    }
    if (workerInstance) return workerInstance;
    try {
        workerInstance = new Worker(
            LOYALTY_QUEUE_NAME,
            async (job) => {
                console.log(`[LoyaltyEvent:${job.name}]`, JSON.stringify(job.data));
            },
            { connection: getRedisConnectionOptions() }
        );
        workerInstance.on('error', () => {
            // Non-fatal
        });
        return workerInstance;
    } catch {
        return null;
    }
}
