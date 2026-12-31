import cron from 'node-cron';
import { Restaurant } from '../models/Restaurant';
import { AIInsight } from '../models/AIModels';
import { buildRestaurantContext, generateDailyInsights } from '../services/claude.service';
import { computeAndCacheAggregatedStats } from '../services/aggregationService';
import { runAutoCloseSweepAllRestaurants } from '../services/autoCloseOrders.service';
import { expireOldPoints } from '../services/loyaltyService';
import { backfillMissingLots, processRollingTierDowngrades } from '../services/loyaltyEngine';
import { sweepExpiredHolds } from '../services/loyaltyEngine/holds';
import {
  expireVouchersAndNotifyExpiring,
  processBirthdayMilestonesCron,
} from '../services/rewardEngine';
import {
  expireBonusLotsCron,
  expireGiftCardsCron,
  reconcileWalletsCron,
  sweepExpiredPendingTopups,
  sweepExpiredWalletHolds,
} from '../services/walletService';
import { withRedisLock as acquireRedisLock } from './redisCluster';
import { markCronSuccess } from './metrics';
import { getZonedDateISO, isLocalHourMatch, sanitizeTimezone } from './timezoneDate';
import { Integration } from '../models/Integration';
import { runWinbackCron, syncTemplatesFromLoomiFlow } from '../services/messaging';
import { computeSnapshotsForAllRestaurants } from '../services/insights/snapshots';
import { recomputeAllCustomerMetrics } from '../services/insights/metrics';
import { scanAnomaliesAllRestaurants } from '../services/insights/anomalies';
import { runWeeklyAiSummariesCron } from '../services/insights/ai';

async function withRedisLock(lockName: string, ttlSeconds: number, fn: () => Promise<void>) {
  return acquireRedisLock(lockName, ttlSeconds, async () => {
    await fn();
    await markCronSuccess(lockName);
  });
}

const scheduledTasks: Array<{ stop: () => void }> = [];

function registerCron(
  expression: string,
  task: () => void | Promise<void>,
  options?: Parameters<typeof cron.schedule>[2]
) {
  const handle = cron.schedule(expression, task, options);
  scheduledTasks.push(handle);
  return handle;
}

export function stopCronJobs(): void {
  while (scheduledTasks.length > 0) {
    const t = scheduledTasks.pop();
    try {
      t?.stop();
    } catch {
      // ignore stop errors
    }
  }
}

export const initCronJobs = () => {
  stopCronJobs();
  // Run every minute to enforce per-restaurant Store Close / Midnight (>2h) & Final 3AM sweeps cleanly in IST
  registerCron(
    '* * * * *',
    async () => {
      await withRedisLock('auto_close_orders', 50, async () => {
        await runAutoCloseSweepAllRestaurants();
      });
    },
    { timezone: 'Asia/Kolkata' }
  );

  // Run every 5 minutes for caching real-time dashboards (single worker via Redis lock)
  registerCron(
    '*/5 * * * *',
    async () => {
      await withRedisLock('agg_stats', 240, async () => {
        await computeAndCacheAggregatedStats();
      });
    },
    { timezone: 'Asia/Kolkata' }
  );

  // Hourly UTC dispatcher (minute :05): runs daily AI insights for restaurants whose local hour is 9:00 AM
  registerCron(
    '5 * * * *',
    async () => {
      await withRedisLock('daily_ai_insights', 3000, async () => {
        console.log('[Cron] Checking per-timezone daily AI insights job...');
        try {
          const now = new Date();
          const restaurants = await Restaurant.find({}).select('_id name timezone').lean();

          for (const restaurant of restaurants) {
            try {
              const tz = sanitizeTimezone((restaurant as any).timezone);
              if (!isLocalHourMatch(now, 9, tz)) continue;

              const today = getZonedDateISO(now, tz);
              const already = await AIInsight.exists({ restaurantId: restaurant._id, date: today });
              if (already) continue;

              const context = await buildRestaurantContext(restaurant._id.toString());
              const jsonText = await generateDailyInsights(restaurant._id.toString(), context);
              const parsed = JSON.parse(jsonText);
              const insights = Array.isArray(parsed) ? parsed : parsed?.insights || [];

              await AIInsight.findOneAndUpdate(
                { restaurantId: restaurant._id, date: today },
                { $set: { insights, generatedAt: new Date() } },
                { upsert: true }
              );
              await new Promise((resolve) => setTimeout(resolve, 1500));
            } catch (rErr) {
              console.error(`[Cron] AI insights failed for restaurant ${restaurant._id}:`, rErr);
            }
          }
        } catch (err) {
          console.error('[Cron] Error in daily AI insights cron job:', err);
        }
      });
    },
    { timezone: 'UTC' }
  );

  // Run daily at 02:00 AM IST for lot backfill + lot-based loyalty points expiry
  registerCron(
    '0 2 * * *',
    async () => {
      await withRedisLock('expire_old_points', 3600, async () => {
        try {
          const { backfilledCustomers } = await backfillMissingLots();
          if (backfilledCustomers > 0) {
            console.log(`[Cron] Backfilled LEGACY lots for ${backfilledCustomers} customer(s)`);
          }
          const { expiredLots, expiredPoints } = await expireOldPoints();
          if (expiredLots > 0) {
            console.log(`[Cron] Expired ${expiredLots} loyalty lot(s) (${expiredPoints} pts)`);
          }
        } catch (err) {
          console.error('[Cron] Error expiring loyalty points:', err);
        }
      });
    },
    { timezone: 'Asia/Kolkata' }
  );

  // Rolling tier downgrades: daily at 02:30 AM IST (at most 1 tier step per run after grace period)
  registerCron(
    '30 2 * * *',
    async () => {
      await withRedisLock('loyalty_rolling_tier_downgrades', 3600, async () => {
        try {
          const { downgraded } = await processRollingTierDowngrades();
          if (downgraded > 0) {
            console.log(`[Cron] Downgraded ${downgraded} rolling-tier customer(s)`);
          }
        } catch (err) {
          console.error('[Cron] Error processing rolling tier downgrades:', err);
        }
      });
    },
    { timezone: 'Asia/Kolkata' }
  );

  // Backstop sweep for expired loyalty holds, coupons, voucher reservations, wallet holds & pending top-ups every 5 minutes
  registerCron(
    '*/5 * * * *',
    async () => {
      await withRedisLock('loyalty_hold_expiry_sweep', 240, async () => {
        try {
          const [{ expiredHolds }, walletHolds, pendingTopups] = await Promise.all([
            sweepExpiredHolds(),
            sweepExpiredWalletHolds(),
            sweepExpiredPendingTopups(),
          ]);
          if (expiredHolds + walletHolds.expiredCount + pendingTopups.expiredCount > 0) {
            console.log(
              `[Cron] Swept ${expiredHolds} loyalty hold(s), ${walletHolds.expiredCount} wallet hold(s), ${pendingTopups.expiredCount} pending top-up(s)`
            );
          }
        } catch (err) {
          console.error('[Cron] Error sweeping expired loyalty/wallet holds:', err);
        }
      });
    },
    { timezone: 'Asia/Kolkata' }
  );

  // Daily at 03:00 AM IST: expire due reward vouchers & notify expiring 3 days prior
  registerCron(
    '0 3 * * *',
    async () => {
      await withRedisLock('reward_voucher_lifecycle', 3600, async () => {
        try {
          const { notifiedCount, expiredCount, refundedCount } = await expireVouchersAndNotifyExpiring();
          if (notifiedCount + expiredCount > 0) {
            console.log(`[Cron] Vouchers: ${notifiedCount} expiring notified, ${expiredCount} expired (${refundedCount} refunded)`);
          }
        } catch (err) {
          console.error('[Cron] Error in voucher lifecycle job:', err);
        }
      });
    },
    { timezone: 'Asia/Kolkata' }
  );

  // Hourly UTC dispatcher (minute :05): evaluate birthday milestones for restaurants at local 06:00 AM
  registerCron(
    '5 * * * *',
    async () => {
      await withRedisLock('loyalty_birthday_milestones', 3000, async () => {
        try {
          const { grantedCount } = await processBirthdayMilestonesCron(new Date(), {
            onlyMatchingHour: 6,
          });
          if (grantedCount > 0) {
            console.log(`[Cron] Granted ${grantedCount} birthday milestone(s)`);
          }
        } catch (err) {
          console.error('[Cron] Error in birthday milestone cron:', err);
        }
      });
    },
    { timezone: 'UTC' }
  );

  // Daily at 03:15 AM IST: expire wallet bonus lots & notify 3 days prior
  registerCron(
    '15 3 * * *',
    async () => {
      await withRedisLock('wallet_bonus_expiry', 3600, async () => {
        try {
          const { expiredLots, expiredPaise, notifiedCount } = await expireBonusLotsCron();
          if (expiredLots + notifiedCount > 0) {
            console.log(
              `[Cron] Wallet bonus lots: ${expiredLots} expired (${expiredPaise}p), ${notifiedCount} expiring notified`
            );
          }
        } catch (err) {
          console.error('[Cron] Error in wallet bonus expiry job:', err);
        }
      });
    },
    { timezone: 'Asia/Kolkata' }
  );

  // Daily at 03:30 AM IST: expire due gift cards & notify 3 days prior
  registerCron(
    '30 3 * * *',
    async () => {
      await withRedisLock('giftcard_expiry', 3600, async () => {
        try {
          const { expiredCount, notifiedCount } = await expireGiftCardsCron();
          if (expiredCount + notifiedCount > 0) {
            console.log(`[Cron] Gift cards: ${expiredCount} expired, ${notifiedCount} expiring notified`);
          }
        } catch (err) {
          console.error('[Cron] Error in gift card expiry job:', err);
        }
      });
    },
    { timezone: 'Asia/Kolkata' }
  );

  // Nightly at 04:00 AM IST: reconcile wallet balances, bonus lots, top-ups, and gift cards (never auto-fixes)
  registerCron(
    '0 4 * * *',
    async () => {
      await withRedisLock('wallet_nightly_reconciliation', 3600, async () => {
        try {
          const { checkedWallets, incidentsCreated } = await reconcileWalletsCron();
          if (incidentsCreated > 0 || checkedWallets > 0) {
            console.log(
              `[Cron] Wallet reconciliation checked ${checkedWallets} wallet(s), created ${incidentsCreated} incident(s)`
            );
          }
        } catch (err) {
          console.error('[Cron] Error in wallet reconciliation job:', err);
        }
      });
    },
    { timezone: 'Asia/Kolkata' }
  );

  // Daily at 04:30 AM IST: sync Meta template approval statuses from LoomiFlow
  registerCron(
    '30 4 * * *',
    async () => {
      await withRedisLock('messaging_template_sync', 3600, async () => {
        try {
          const restaurantIds: any[] = await Integration.distinct('restaurantId', {
            platform: 'LOOMIFLOW',
            status: 'ACTIVE',
          });
          let totalSynced = 0;
          for (const rid of restaurantIds) {
            try {
              const res = await syncTemplatesFromLoomiFlow(rid.toString());
              totalSynced += res.syncedCount;
            } catch {
              // Non-fatal per restaurant
            }
          }
          if (totalSynced > 0) {
            console.log(`[Cron] Synced ${totalSynced} WhatsApp template status(es)`);
          }
        } catch (err) {
          console.error('[Cron] Error in messaging template sync:', err);
        }
      });
    },
    { timezone: 'Asia/Kolkata' }
  );

  // Daily at 10:30 AM IST: enroll lapsed customers into enabled win-back journeys
  registerCron(
    '30 10 * * *',
    async () => {
      await withRedisLock('messaging_winback', 3600, async () => {
        try {
          const { enrolled } = await runWinbackCron();
          if (enrolled > 0) {
            console.log(`[Cron] Enrolled ${enrolled} customer(s) in win-back journeys`);
          }
        } catch (err) {
          console.error('[Cron] Error in messaging win-back cron:', err);
        }
      });
    },
    { timezone: 'Asia/Kolkata' }
  );

  // Hourly UTC dispatcher (minute :05): compute yesterday's LoyaltyDailySnapshot for restaurants at local 05:00 AM
  registerCron(
    '5 * * * *',
    async () => {
      await withRedisLock('insights_daily_snapshot', 3000, async () => {
        try {
          const res = await computeSnapshotsForAllRestaurants(undefined, {
            onlyMatchingHour: 5,
            now: new Date(),
          });
          if (res.restaurantsProcessed > 0) {
            console.log(
              `[Cron] Insights snapshots: ${res.restaurantsProcessed} restaurant(s), ${res.snapshotsWritten} snapshot(s)`
            );
          }
        } catch (err) {
          console.error('[Cron] Error in insights daily snapshot job:', err);
        }
      });
    },
    { timezone: 'UTC' }
  );

  // Nightly at 05:20 AM IST: recompute time-decayed CustomerMetrics (recency, churn, RFM) in cursor batches of 500
  registerCron(
    '20 5 * * *',
    async () => {
      await withRedisLock('insights_customer_metrics', 3600, async () => {
        try {
          const res = await recomputeAllCustomerMetrics();
          console.log(
            `[Cron] CustomerMetrics batch recompute: ${res.restaurantsProcessed} restaurant(s), ${res.metricsWritten} customer(s)`
          );
        } catch (err) {
          console.error('[Cron] Error in insights CustomerMetrics recompute job:', err);
        }
      });
    },
    { timezone: 'Asia/Kolkata' }
  );

  // Nightly at 05:30 AM IST: robust anomaly scan across staff, branches, and customers
  registerCron(
    '30 5 * * *',
    async () => {
      await withRedisLock('insights_anomaly_scan', 3600, async () => {
        try {
          const res = await scanAnomaliesAllRestaurants();
          if (res.alertsCreated > 0) {
            console.log(
              `[Cron] Anomaly scan: ${res.restaurantsScanned} restaurant(s), ${res.alertsCreated} new alert(s)`
            );
          }
        } catch (err) {
          console.error('[Cron] Error in insights anomaly scan job:', err);
        }
      });
    },
    { timezone: 'Asia/Kolkata' }
  );

  // Weekly on Mondays at 07:00 AM IST: optional AI summary (only for restaurants that enabled + consented)
  registerCron(
    '0 7 * * 1',
    async () => {
      await withRedisLock('insights_weekly_ai', 3600, async () => {
        try {
          const res = await runWeeklyAiSummariesCron();
          if (res.generated > 0) {
            console.log(`[Cron] Weekly AI summaries generated: ${res.generated}`);
          }
        } catch (err) {
          console.error('[Cron] Error in weekly AI insights cron:', err);
        }
      });
    },
    { timezone: 'Asia/Kolkata' }
  );

  console.log('Cron jobs initialized (IST + distributed Redis locks)');
};
