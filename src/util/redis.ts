import { createClient } from 'redis';

export const redis = createClient({
  url: process.env.REDIS_URL,
  disableOfflineQueue: true,
});

redis.on('error', (error) => {
  console.warn('Redis client error:', error.message);
});

void redis.connect().catch((error) => {
  console.warn('Redis connection failed:', error.message);
});
