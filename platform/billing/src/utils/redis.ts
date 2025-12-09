import Redis from 'ioredis';
import { logger } from './logger';

let redisClient: Redis | null = null;

export async function initRedis(): Promise<void> {
  const redisUrl = process.env.REDIS_URL || process.env.REDIS_HOST ? 
    `redis://${process.env.REDIS_HOST || 'localhost'}:${process.env.REDIS_PORT || 6379}` : 
    null;

  if (!redisUrl) {
    logger.warn('Redis not configured, running without Redis');
    return;
  }

  try {
    redisClient = new Redis(redisUrl, {
      retryDelayOnFailover: 100,
      maxRetriesPerRequest: 3,
      lazyConnect: true,
      keepAlive: 30000,
      family: 4,
      connectTimeout: 10000,
      commandTimeout: 5000
    });

    redisClient.on('connect', () => {
      logger.info('Connected to Redis');
    });

    redisClient.on('error', (error) => {
      logger.error('Redis connection error:', error);
    });

    redisClient.on('close', () => {
      logger.warn('Redis connection closed');
    });

    // Test connection
    await redisClient.ping();
    
    logger.info('Redis initialized successfully');

  } catch (error) {
    logger.error('Failed to initialize Redis:', error);
    redisClient = null;
  }
}

export function getRedis(): Redis | null {
  return redisClient;
}

export async function closeRedis(): Promise<void> {
  if (redisClient) {
    await redisClient.quit();
    redisClient = null;
    logger.info('Redis connection closed');
  }
}

// Cache helper functions
export async function cacheSet(
  key: string, 
  value: any, 
  ttlSeconds: number = 3600
): Promise<void> {
  if (!redisClient) return;
  
  try {
    const serialized = JSON.stringify(value);
    await redisClient.setex(key, ttlSeconds, serialized);
  } catch (error) {
    logger.error(`Failed to cache data for key ${key}:`, error);
  }
}

export async function cacheGet<T>(key: string): Promise<T | null> {
  if (!redisClient) return null;
  
  try {
    const data = await redisClient.get(key);
    return data ? JSON.parse(data) : null;
  } catch (error) {
    logger.error(`Failed to retrieve cached data for key ${key}:`, error);
    return null;
  }
}

export async function cacheDelete(key: string): Promise<void> {
  if (!redisClient) return;
  
  try {
    await redisClient.del(key);
  } catch (error) {
    logger.error(`Failed to delete cached data for key ${key}:`, error);
  }
}

// Rate limiting
export async function checkRateLimit(
  key: string, 
  limit: number, 
  windowSeconds: number
): Promise<{ allowed: boolean; remaining: number; resetTime: number }> {
  if (!redisClient) {
    return { allowed: true, remaining: limit, resetTime: Date.now() + windowSeconds * 1000 };
  }

  try {
    const current = await redisClient.incr(key);
    
    if (current === 1) {
      await redisClient.expire(key, windowSeconds);
    }
    
    const resetTime = Date.now() + (windowSeconds * 1000);
    const allowed = current <= limit;
    const remaining = Math.max(0, limit - current);
    
    return { allowed, remaining, resetTime };
    
  } catch (error) {
    logger.error(`Failed to check rate limit for key ${key}:`, error);
    return { allowed: true, remaining: limit, resetTime: Date.now() + windowSeconds * 1000 };
  }
}

// Pub/Sub for real-time updates
export async function publish(channel: string, message: any): Promise<void> {
  if (!redisClient) return;
  
  try {
    const serialized = JSON.stringify(message);
    await redisClient.publish(channel, serialized);
  } catch (error) {
    logger.error(`Failed to publish message to channel ${channel}:`, error);
  }
}

export function subscribe(channel: string, callback: (message: any) => void): void {
  if (!redisClient) return;
  
  const subscriber = redisClient.duplicate();
  
  subscriber.on('message', (receivedChannel, message) => {
    if (receivedChannel === channel) {
      try {
        const parsed = JSON.parse(message);
        callback(parsed);
      } catch (error) {
        logger.error(`Failed to parse message from channel ${channel}:`, error);
      }
    }
  });
  
  subscriber.subscribe(channel).catch((error) => {
    logger.error(`Failed to subscribe to channel ${channel}:`, error);
  });
}

// Session management
export async function createSession(
  sessionId: string, 
  data: any, 
  ttlSeconds: number = 86400
): Promise<void> {
  await cacheSet(`session:${sessionId}`, data, ttlSeconds);
}

export async function getSession<T>(sessionId: string): Promise<T | null> {
  return await cacheGet<T>(`session:${sessionId}`);
}

export async function deleteSession(sessionId: string): Promise<void> {
  await cacheDelete(`session:${sessionId}`);
}

// Billing-specific cache keys
export const CACHE_KEYS = {
  USAGE_SUMMARY: (tenantId: string, period: string) => `usage:${tenantId}:${period}`,
  SUBSCRIPTION: (tenantId: string) => `subscription:${tenantId}`,
  INVOICE: (invoiceId: string) => `invoice:${invoiceId}`,
  ALERTS: (tenantId: string) => `alerts:${tenantId}`,
  BILLING_STATUS: (tenantId: string) => `billing:${tenantId}:status`,
  USAGE_TRENDS: (tenantId: string, period: string) => `trends:${tenantId}:${period}`
} as const;