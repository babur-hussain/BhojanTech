import { Queue, Worker } from 'bullmq';
import {
    couponApplyCounter,
    giftCardRedeemCounter,
    loyaltyEarnCounter,
    loyaltyRedeemCounter,
    markWorkerHeartbeat,
    startWorkerHeartbeatLoop,
    voucherUseCounter,
    walletSpendCounter,
    walletTopupCaptureCounter,
} from '../../utils/metrics';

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
      }
    | {
          type: 'TIER_UPGRADED';
          restaurantId: string;
          customerId: string;
          from: string;
          to: string;
          reason: string;
      }
    | {
          type: 'TIER_DOWNGRADED';
          restaurantId: string;
          customerId: string;
          from: string;
          to: string;
          reason: string;
      }
    | {
          type: 'COUPON_APPLIED';
          restaurantId: string;
          couponId: string;
          code: string;
          orderId: string;
          customerId?: string;
          discountINR: number;
      }
    | {
          type: 'COUPON_REVERSED';
          restaurantId: string;
          couponId: string;
          code: string;
          orderId: string;
          customerId?: string;
          discountINR: number;
      }
    | {
          type: 'REWARD_CLAIMED';
          restaurantId: string;
          customerId: string;
          rewardId: string;
          voucherId: string;
          costPoints: number;
      }
    | {
          type: 'VOUCHER_ISSUED';
          restaurantId: string;
          customerId: string;
          voucherId: string;
          code: string;
          source: 'POINTS' | 'STAMP_CARD' | 'MILESTONE' | 'MANUAL' | 'JOURNEY';
          expiresAt: string;
      }
    | {
          type: 'VOUCHER_USED';
          restaurantId: string;
          customerId: string;
          voucherId: string;
          code: string;
          orderId: string;
          discountINR: number;
      }
    | {
          type: 'VOUCHER_EXPIRING';
          restaurantId: string;
          customerId: string;
          voucherId: string;
          code: string;
          expiresAt: string;
      }
    | {
          type: 'VOUCHER_EXPIRED';
          restaurantId: string;
          customerId: string;
          voucherId: string;
          code: string;
          refundedPoints?: number;
      }
    | {
          type: 'STAMP_ADDED';
          restaurantId: string;
          customerId: string;
          programId: string;
          cardId: string;
          orderId: string;
          stampsAdded: number;
          stampCount: number;
          stampsRequired: number;
      }
    | {
          type: 'STAMP_CARD_COMPLETED';
          restaurantId: string;
          customerId: string;
          programId: string;
          cardId: string;
          voucherId?: string;
      }
    | {
          type: 'MILESTONE_GRANTED';
          restaurantId: string;
          customerId: string;
          milestoneId: string;
          occurrenceKey: string;
          grantType: 'BONUS_POINTS' | 'VOUCHER';
          points?: number;
          voucherId?: string;
      }
    | {
          type: 'WALLET_TOPUP_SUCCEEDED';
          restaurantId: string;
          customerId: string;
          walletId: string;
          topupId: string;
          amountPaise: number;
          bonusPaise: number;
          method: string;
      }
    | {
          type: 'WALLET_SPENT';
          restaurantId: string;
          customerId: string;
          walletId: string;
          orderId: string;
          amountPaise: number;
          channel: string;
      }
    | {
          type: 'WALLET_REFUNDED';
          restaurantId: string;
          customerId: string;
          walletId: string;
          refundRequestId: string;
          amountPaise: number;
          payoutMode: string;
      }
    | {
          type: 'GIFTCARD_ISSUED';
          restaurantId: string;
          giftCardId: string;
          faceValuePaise: number;
          channel: string;
          recipientPhoneLast4?: string;
      }
    | {
          type: 'GIFTCARD_REDEEMED';
          restaurantId: string;
          customerId: string;
          giftCardId: string;
          walletId: string;
          faceValuePaise: number;
      }
    | {
          type: 'GIFTCARD_EXPIRING';
          restaurantId: string;
          giftCardId: string;
          faceValuePaise: number;
          expiresAt: string;
      }
    | {
          type: 'WALLET_BONUS_EXPIRING';
          restaurantId: string;
          customerId: string;
          walletId: string;
          lotId: string;
          remainingPaise: number;
          expiresAt: string;
      };

const LOYALTY_QUEUE_NAME = 'loyalty-events';

let queueInstance: Queue | null = null;
let workerInstance: Worker | null = null;
let stopHeartbeatLoop: (() => void) | null = null;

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

function isQueueDisabled(): boolean {
    return (
        process.env.DISABLE_LOYALTY_QUEUE === 'true' ||
        (process.env.NODE_ENV === 'test' && !process.env.REDIS_URL)
    );
}

export function getLoyaltyQueue(): Queue | null {
    if (isQueueDisabled()) {
        return null;
    }
    if (!queueInstance) {
        try {
            queueInstance = new Queue(LOYALTY_QUEUE_NAME, {
                connection: getRedisConnectionOptions(),
                defaultJobOptions: {
                    removeOnComplete: { count: 500, age: 86400 },
                    removeOnFail: { count: 1000, age: 7 * 86400 },
                },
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
        switch (event.type) {
            case 'POINTS_EARNED':
                loyaltyEarnCounter.labels('success').inc();
                break;
            case 'POINTS_REDEEMED':
                loyaltyRedeemCounter.labels('success').inc();
                break;
            case 'COUPON_APPLIED':
                couponApplyCounter.labels('success').inc();
                break;
            case 'VOUCHER_USED':
                voucherUseCounter.labels('success').inc();
                break;
            case 'WALLET_SPENT':
                walletSpendCounter.labels('success').inc();
                break;
            case 'WALLET_TOPUP_SUCCEEDED':
                walletTopupCaptureCounter.labels(String(event.method || 'ONLINE'), 'success').inc();
                break;
            case 'GIFTCARD_REDEEMED':
                giftCardRedeemCounter.labels('success').inc();
                break;
        }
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
 * Schedules a delayed BullMQ job to expire a LoyaltyHold if it is still HELD when the TTL elapses.
 */
export function scheduleHoldExpiry(
    holdId: string,
    restaurantId: string,
    orderId: string,
    delayMs: number
): void {
    try {
        const q = getLoyaltyQueue();
        if (!q) return;
        q.add(
            'HOLD_EXPIRY',
            { holdId, restaurantId, orderId },
            {
                delay: Math.max(0, delayMs),
                jobId: `hold-expiry-${holdId}`,
                removeOnComplete: 500,
                removeOnFail: 200,
            }
        ).catch(() => {
            // Swallow async queue errors cleanly (cron backstop will still catch expired holds)
        });
    } catch {
        // Never throw into caller
    }
}

/**
 * BullMQ worker for `loyalty-events`. Handles HOLD_EXPIRY jobs and logs domain events.
 */
export function startLoyaltyEventWorker(): Worker | null {
    if (isQueueDisabled()) {
        return null;
    }
    if (workerInstance) return workerInstance;
    try {
        stopHeartbeatLoop?.();
        stopHeartbeatLoop = startWorkerHeartbeatLoop('loyalty-events');
        const workerConcurrency = Math.max(
            1,
            Math.min(100, Number(process.env.LOYALTY_EVENT_WORKER_CONCURRENCY || 20))
        );
        workerInstance = new Worker(
            LOYALTY_QUEUE_NAME,
            async (job) => {
                void markWorkerHeartbeat('loyalty-events');
                if (job.name === 'HOLD_EXPIRY') {
                    const { restaurantId, orderId } = job.data || {};
                    if (restaurantId && orderId) {
                        const { releaseHoldForOrder } = await import('./holds');
                        const { releaseOrReverseCoupon } = await import('../couponEngine');
                        const { releaseOrReverseVoucher } = await import('../rewardEngine/vouchers');
                        await releaseHoldForOrder({
                            restaurantId,
                            orderId,
                            newStatus: 'EXPIRED',
                        });
                        await releaseOrReverseCoupon({
                            restaurantId,
                            orderId,
                            reason: 'Hold/reservation expired',
                            targetStatus: 'RELEASED',
                        }).catch(() => {});
                        await releaseOrReverseVoucher({
                            restaurantId,
                            orderId,
                        }).catch(() => {});
                        const { releaseHold: releaseWalletHold } = await import('../walletService');
                        await releaseWalletHold({
                            restaurantId,
                            orderId,
                            newStatus: 'EXPIRED',
                        }).catch(() => {});
                    }
                    return;
                }
                    // Event processed quietly; failures logged below via catch/failed handler
                try {
                    const { dispatchLoyaltyEventToJourneys } = await import('../messaging/journeys');
                    await dispatchLoyaltyEventToJourneys({
                        type: job.name as any,
                        ...(job.data || {}),
                    } as LoyaltyDomainEvent);
                } catch (err: any) {
                    console.error(`[Messaging] Journey dispatch error (${job.name}):`, err?.message);
                }
            },
            { connection: getRedisConnectionOptions(), concurrency: workerConcurrency }
        );
        workerInstance.on('ready', () => {
            void markWorkerHeartbeat('loyalty-events');
        });
        workerInstance.on('error', () => {
            // Non-fatal
        });
        return workerInstance;
    } catch {
        return null;
    }
}

export async function stopLoyaltyEventWorker(): Promise<void> {
    stopHeartbeatLoop?.();
    stopHeartbeatLoop = null;
    if (workerInstance) {
        await workerInstance.close().catch(() => {});
        workerInstance = null;
    }
    if (queueInstance) {
        await queueInstance.close().catch(() => {});
        queueInstance = null;
    }
}
