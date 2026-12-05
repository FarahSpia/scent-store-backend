import { createClient } from 'redis';

export const redis = createClient({
  url: process.env.REDIS_URL ?? 'redis://127.0.0.1:6379',
  disableOfflineQueue: true, // Don't queue cache commands while disconnected
});

redis.on('error', (error) => {
  console.warn('Redis client error:', error.message);
});

// Caching is optional, so don't block Express startup on Redis.
void redis.connect().catch((error) => {
  console.warn('Redis connection failed:', error.message);
});
