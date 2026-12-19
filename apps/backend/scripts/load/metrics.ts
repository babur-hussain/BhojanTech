import os from 'os';
import mongoose from 'mongoose';
import { redis } from '../../src/config/redis';
import { inspectBullMQQueuesFromRedis } from '../../src/utils/metrics';
export { computeLatencyStats, computeHeapSlopeMBPerHour, LatencyStats } from '../../src/utils/opsGuards';

export interface ResourceSample {
  atMs: number;
  rssMB: number;
  heapUsedMB: number;
  cpuUserMs: number;
  cpuSystemMs: number;
  loadAvg1m: number;
  mongoReadyState: number;
  mongoActiveSockets: number;
  redisUsedMemoryMB: number;
  maxQueueDepth: number;
  maxOldestJobAgeSec: number;
}

export async function takeResourceSample(): Promise<ResourceSample> {
  const mem = process.memoryUsage();
  const cpu = process.cpuUsage();

  let redisUsedMemoryMB = 0;
  if (redis.status === 'ready') {
    try {
      const info = await redis.info('memory');
      const match = info.match(/used_memory:(\d+)/);
      if (match) {
        redisUsedMemoryMB = +(Number(match[1]) / (1024 * 1024)).toFixed(2);
      }
    } catch {
      // non-fatal
    }
  }

  let maxQueueDepth = 0;
  let maxOldestJobAgeSec = 0;
  try {
    const queues = await inspectBullMQQueuesFromRedis();
    for (const q of queues) {
      const depth = q.waiting + q.active + q.delayed;
      if (depth > maxQueueDepth) maxQueueDepth = depth;
      if (q.oldestJobAgeSeconds > maxOldestJobAgeSec) maxOldestJobAgeSec = q.oldestJobAgeSeconds;
    }
  } catch {
    // non-fatal
  }

  const client: any = (mongoose.connection as any)?.getClient?.();
  const servers = client?.topology?.s?.servers;
  let mongoActiveSockets = 0;
  if (servers && typeof servers.values === 'function') {
    for (const s of servers.values()) {
      mongoActiveSockets += Number(s?.s?.pool?.totalConnectionCount || 0);
    }
  }

  return {
    atMs: Date.now(),
    rssMB: +(mem.rss / (1024 * 1024)).toFixed(2),
    heapUsedMB: +(mem.heapUsed / (1024 * 1024)).toFixed(2),
    cpuUserMs: +(cpu.user / 1000).toFixed(1),
    cpuSystemMs: +(cpu.system / 1000).toFixed(1),
    loadAvg1m: +os.loadavg()[0].toFixed(2),
    mongoReadyState: mongoose.connection.readyState,
    mongoActiveSockets,
    redisUsedMemoryMB,
    maxQueueDepth,
    maxOldestJobAgeSec,
  };
}
