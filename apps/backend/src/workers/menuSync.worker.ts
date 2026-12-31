import { Worker, Job } from 'bullmq';
import { MenuItem } from '../models/MenuItem';
import { Integration } from '../models/Integration';
import { redisConnection, menuSyncQueue } from '../config/queue';

// Re-export queue so existing imports from integration.controller still work
export { menuSyncQueue };

let menuSyncWorkerInstance: Worker | null = null;

export function startMenuSyncWorker(): Worker | null {
  if (process.env.DISABLE_LOYALTY_QUEUE === 'true' || (process.env.NODE_ENV === 'test' && !process.env.REDIS_URL)) {
    return null;
  }
  if (menuSyncWorkerInstance) return menuSyncWorkerInstance;

  menuSyncWorkerInstance = new Worker(
    'menu-sync',
    async (job: Job) => {
      if (job.name === 'sync-item') {
        const { menuItemId, branchId } = job.data;
        const menuItem = await MenuItem.findById(menuItemId).lean();
        if (!menuItem) {
          return { skipped: true, reason: 'MenuItem not found' };
        }

        const query: any = { status: 'ACTIVE', restaurantId: menuItem.restaurantId };
        if (branchId) query.branchId = branchId;
        const activeIntegrations = await Integration.find(query).lean();

        for (const integration of activeIntegrations) {
          if (integration.platform === 'ZOMATO' && menuItem.zomatoItemId) {
            console.log(`[ZOMATO] Queued sync item ${menuItem.zomatoItemId} (${menuItem.name})`);
          } else if (integration.platform === 'SWIGGY' && menuItem.swiggyItemId) {
            console.log(`[SWIGGY] Queued sync item ${menuItem.swiggyItemId} (${menuItem.name})`);
          }
        }
        return { success: true, mode: 'single-item', integrations: activeIntegrations.length };
      }

      // Full menu sync job
      const { integrationId, restaurantId, branchId, platform } = job.data;
      if (!restaurantId) {
        return { skipped: true, reason: 'Missing restaurantId' };
      }

      const query: any = { restaurantId };
      if (branchId) query.branchId = branchId;
      const menuItems = await MenuItem.find(query).lean();

      if (integrationId) {
        await Integration.findByIdAndUpdate(integrationId, { lastSyncTimestamp: new Date() });
      }

      console.log(`[MenuSyncWorker] Synced ${menuItems.length} items for ${platform || 'integration'} (${integrationId})`);
      return { success: true, mode: 'full-menu', count: menuItems.length };
    },
    {
      connection: redisConnection,
      limiter: { max: 5, duration: 1000 },
    }
  );

  menuSyncWorkerInstance.on('failed', (job, err) => {
    console.error(`[MenuSyncWorker] Job ${job?.id} (${job?.name}) failed: ${err.message}`);
  });

  return menuSyncWorkerInstance;
}

export async function stopMenuSyncWorker(): Promise<void> {
  if (menuSyncWorkerInstance) {
    await menuSyncWorkerInstance.close().catch(() => {});
    menuSyncWorkerInstance = null;
  }
}
