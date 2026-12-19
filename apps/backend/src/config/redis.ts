import Redis from 'ioredis';

const REDIS_URL = process.env.REDIS_URL || 'redis://localhost:6379';
const isTestWithoutRedis = process.env.NODE_ENV === 'test' && !process.env.REDIS_URL;

export const redis = new Redis(REDIS_URL, {
  enableOfflineQueue: !isTestWithoutRedis, // Queue requests during brief disconnections except local Redis-less test mode
  lazyConnect: isTestWithoutRedis,
  enableAutoPipelining: true,
  keepAlive: 30000,
  connectTimeout: 10000,
  retryStrategy(times) {
    if (isTestWithoutRedis) return null;
    const delay = Math.min(times * 50, 2000);
    return delay;
  },
});

redis.on('error', (err) => {
  if (!isTestWithoutRedis) {
    console.error('Redis connection error:', err);
  }
});

redis.on('connect', () => {
  console.log('Redis connected successfully.');
});
