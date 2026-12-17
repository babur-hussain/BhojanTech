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
import { withRedisLock } from './redisCluster';
import { getISTDateISO } from './istDate';

export const initCronJobs = () => {
  // Run every minute to enforce per-restaurant Store Close / Midnight (>2h) & Final 3AM sweeps cleanly in IST
  cron.schedule(
    '* * * * *',
    async () => {
      await withRedisLock('auto_close_orders', 50, async () => {
        await runAutoCloseSweepAllRestaurants();
      });
    },
    { timezone: 'Asia/Kolkata' }
  );

  // Run every 5 minutes for caching real-time dashboards (single worker via Redis lock)
  cron.schedule('*/5 * * * *', async () => {
    await withRedisLock('agg_stats', 240, async () => {
      await computeAndCacheAggregatedStats();
    });
  });

  // Run every day at 9:00 AM IST
  cron.schedule(
    '0 9 * * *',
    async () => {
      await withRedisLock('daily_ai_insights', 3600, async () => {
        console.log('[Cron] Running daily AI insights job...');
        try {
          const today = getISTDateISO();
          const restaurants = await Restaurant.find({}).select('_id name').lean();

          for (const restaurant of restaurants) {
            try {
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
    { timezone: 'Asia/Kolkata' }
  );

  // Run daily at 02:00 AM IST for lot backfill + lot-based loyalty points expiry
  cron.schedule(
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
  cron.schedule(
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

  // Backstop sweep for expired loyalty holds, coupons & voucher reservations every 5 minutes
  cron.schedule(
    '*/5 * * * *',
    async () => {
      await withRedisLock('loyalty_hold_expiry_sweep', 240, async () => {
        try {
          const { expiredHolds } = await sweepExpiredHolds();
          if (expiredHolds > 0) {
            console.log(`[Cron] Swept ${expiredHolds} expired loyalty hold(s)`);
          }
        } catch (err) {
          console.error('[Cron] Error sweeping expired loyalty holds:', err);
        }
      });
    },
    { timezone: 'Asia/Kolkata' }
  );

  // Daily at 03:00 AM IST: expire due reward vouchers & notify expiring 3 days prior
  cron.schedule(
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

  // Daily at 06:00 AM IST: evaluate birthday milestones (DAY/MONTH window in IST)
  cron.schedule(
    '0 6 * * *',
    async () => {
      await withRedisLock('loyalty_birthday_milestones', 3600, async () => {
        try {
          const { grantedCount } = await processBirthdayMilestonesCron();
          if (grantedCount > 0) {
            console.log(`[Cron] Granted ${grantedCount} birthday milestone(s)`);
          }
        } catch (err) {
          console.error('[Cron] Error in birthday milestone cron:', err);
        }
      });
    },
    { timezone: 'Asia/Kolkata' }
  );

  console.log('Cron jobs initialized (IST + distributed Redis locks)');
};
