import { menuSyncQueue } from '../config/queue';

export async function scheduleMenuSync(menuItemId: string, branchId?: string) {
  await menuSyncQueue.add(
    'sync-item',
    { menuItemId, branchId },
    {
      jobId: `sync-${menuItemId}-${Date.now()}`,
      removeOnComplete: true,
      removeOnFail: false,
    }
  );
}
