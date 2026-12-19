import { menuSyncQueue } from '../config/queue';

export async function scheduleMenuSync(menuItemId: string, branchId?: string) {
  await menuSyncQueue.add(
    'sync-item',
    { menuItemId, branchId },
    {
      jobId: `sync-${menuItemId}-${Date.now()}`,
      removeOnComplete: { count: 200, age: 86400 },
      removeOnFail: { count: 500, age: 7 * 86400 },
    }
  );
}
