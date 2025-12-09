import Redis, { Redis as RedisClient } from 'ioredis';
import { EventEmitter } from 'events';

export interface RedisConfig {
  host?: string;
  port?: number;
  password?: string;
  db?: number;
  keyPrefix?: string;
  retryDelayOnFailover?: number;
  maxRetriesPerRequest?: number;
  lazyConnect?: boolean;
  keepAlive?: number;
  family?: number;
  connectTimeout?: number;
  commandTimeout?: number;
}

export interface CacheOptions {
  ttl?: number;
  nx?: boolean;
  xx?: boolean;
}

export interface RateLimitOptions {
  windowMs: number;
  maxRequests: number;
  keyGenerator?: (req: any) => string;
  skipSuccessfulRequests?: boolean;
  skipFailedRequests?: boolean;
}

export interface QueueJob {
  id: string;
  type: string;
  data: any;
  delay?: number;
  attempts?: number;
  backoff?: {
    type: 'fixed' | 'exponential';
    delay: number;
  };
  removeOnComplete?: boolean;
  removeOnFail?: boolean;
}

export interface QueueOptions {
  concurrency?: number;
  defaultJobOptions?: {
    attempts?: number;
    backoff?: any;
    removeOnComplete?: boolean;
    removeOnFail?: boolean;
  };
}

export class RedisService extends EventEmitter {
  private client: RedisClient;
  private isConnected: boolean = false;
  private reconnectAttempts: number = 0;
  private maxReconnectAttempts: number = 10;
  private reconnectDelay: number = 1000;

  constructor(config: string | RedisConfig = {}) {
    super();
    
    const redisConfig = typeof config === 'string' 
      ? { url: config } 
      : config;

    this.client = new Redis(redisConfig);
    this.setupEventHandlers();
  }

  private setupEventHandlers(): void {
    this.client.on('connect', () => {
      console.log('🔗 Redis: Connected');
      this.isConnected = true;
      this.reconnectAttempts = 0;
      this.emit('connected');
    });

    this.client.on('ready', () => {
      console.log('✅ Redis: Ready to accept commands');
      this.emit('ready');
    });

    this.client.on('error', (error) => {
      console.error('❌ Redis: Connection error:', error);
      this.emit('error', error);
    });

    this.client.on('close', () => {
      console.warn('⚠️ Redis: Connection closed');
      this.isConnected = false;
      this.emit('close');
    });

    this.client.on('reconnecting', (delay, attempt) => {
      console.log(`🔄 Redis: Reconnecting (attempt ${attempt}, delay ${delay}ms)`);
      this.emit('reconnecting', delay, attempt);
    });

    this.client.on('end', () => {
      console.log('🔚 Redis: Connection ended');
      this.isConnected = false;
      this.emit('end');
    });
  }

  async connect(): Promise<void> {
    try {
      await this.client.connect();
    } catch (error) {
      console.error('Failed to connect to Redis:', error);
      throw error;
    }
  }

  async disconnect(): Promise<void> {
    if (this.client) {
      await this.client.quit();
    }
  }

  isHealthy(): boolean {
    return this.isConnected && this.client.status === 'ready';
  }

  // Basic Redis operations
  async set(key: string, value: any, options?: CacheOptions): Promise<boolean> {
    const serializedValue = typeof value === 'string' ? value : JSON.stringify(value);
    
    if (options?.ttl) {
      return await this.client.setex(key, options.ttl, serializedValue);
    }
    
    if (options?.nx) {
      return await this.client.set(key, serializedValue, 'NX');
    }
    
    if (options?.xx) {
      return await this.client.set(key, serializedValue, 'XX');
    }
    
    return await this.client.set(key, serializedValue);
  }

  async get(key: string): Promise<string | null> {
    return await this.client.get(key);
  }

  async getJSON<T>(key: string): Promise<T | null> {
    const value = await this.client.get(key);
    return value ? JSON.parse(value) : null;
  }

  async del(key: string): Promise<number> {
    return await this.client.del(key);
  }

  async exists(key: string): Promise<number> {
    return await this.client.exists(key);
  }

  async expire(key: string, seconds: number): Promise<boolean> {
    return await this.client.expire(key, seconds);
  }

  async ttl(key: string): Promise<number> {
    return await this.client.ttl(key);
  }

  async incr(key: string): Promise<number> {
    return await this.client.incr(key);
  }

  async decr(key: string): Promise<number> {
    return await this.client.decr(key);
  }

  async hset(key: string, field: string, value: any): Promise<number> {
    const serializedValue = typeof value === 'string' ? value : JSON.stringify(value);
    return await this.client.hset(key, field, serializedValue);
  }

  async hget(key: string, field: string): Promise<string | null> {
    return await this.client.hget(key, field);
  }

  async hgetJSON<T>(key: string, field: string): Promise<T | null> {
    const value = await this.client.hget(key, field);
    return value ? JSON.parse(value) : null;
  }

  async hdel(key: string, ...fields: string[]): Promise<number> {
    return await this.client.hdel(key, ...fields);
  }

  async hkeys(key: string): Promise<string[]> {
    return await this.client.hkeys(key);
  }

  async hvals(key: string): Promise<string[]> {
    return await this.client.hvals(key);
  }

  async hgetall(key: string): Promise<Record<string, string>> {
    return await this.client.hgetall(key);
  }

  // Hash operations with JSON support
  async hsetJSON(key: string, field: string, value: any): Promise<number> {
    return await this.hset(key, field, value);
  }

  async hgetallJSON<T>(key: string): Promise<Record<string, T>> {
    const hash = await this.client.hgetall(key);
    const result: Record<string, T> = {};
    
    for (const [field, value] of Object.entries(hash)) {
      try {
        result[field] = JSON.parse(value);
      } catch {
        result[field] = value as any;
      }
    }
    
    return result;
  }

  // List operations
  async lpush(key: string, ...values: any[]): Promise<number> {
    const serializedValues = values.map(v => typeof v === 'string' ? v : JSON.stringify(v));
    return await this.client.lpush(key, ...serializedValues);
  }

  async rpush(key: string, ...values: any[]): Promise<number> {
    const serializedValues = values.map(v => typeof v === 'string' ? v : JSON.stringify(v));
    return await this.client.rpush(key, ...serializedValues);
  }

  async lpop(key: string): Promise<string | null> {
    return await this.client.lpop(key);
  }

  async rpop(key: string): Promise<string | null> {
    return await this.client.rpop(key);
  }

  async lrange(key: string, start: number, stop: number): Promise<string[]> {
    return await this.client.lrange(key, start, stop);
  }

  async llen(key: string): Promise<number> {
    return await this.client.llen(key);
  }

  // Set operations
  async sadd(key: string, ...members: any[]): Promise<number> {
    const serializedMembers = members.map(m => typeof m === 'string' ? m : JSON.stringify(m));
    return await this.client.sadd(key, ...serializedMembers);
  }

  async srem(key: string, ...members: any[]): Promise<number> {
    const serializedMembers = members.map(m => typeof m === 'string' ? m : JSON.stringify(m));
    return await this.client.srem(key, ...serializedMembers);
  }

  async smembers(key: string): Promise<string[]> {
    return await this.client.smembers(key);
  }

  async sismember(key: string, member: any): Promise<number> {
    const serializedMember = typeof member === 'string' ? member : JSON.stringify(member);
    return await this.client.sismember(key, serializedMember);
  }

  // Sorted Set operations
  async zadd(key: string, score: number, member: any): Promise<number> {
    const serializedMember = typeof member === 'string' ? member : JSON.stringify(member);
    return await this.client.zadd(key, score, serializedMember);
  }

  async zrange(key: string, start: number, stop: number, withscores?: 'WITHSCORES'): Promise<string[]> {
    return await this.client.zrange(key, start, stop, withscores);
  }

  async zrem(key: string, ...members: any[]): Promise<number> {
    const serializedMembers = members.map(m => typeof m === 'string' ? m : JSON.stringify(m));
    return await this.client.zrem(key, ...serializedMembers);
  }

  async zcard(key: string): Promise<number> {
    return await this.client.zcard(key);
  }

  // Pub/Sub operations
  async publish(channel: string, message: any): Promise<number> {
    const serializedMessage = typeof message === 'string' ? message : JSON.stringify(message);
    return await this.client.publish(channel, serializedMessage);
  }

  async subscribe(channel: string, callback: (message: string) => void): Promise<void> {
    const subscriber = this.client.duplicate();
    await subscriber.subscribe(channel);
    
    subscriber.on('message', (receivedChannel, message) => {
      if (receivedChannel === channel) {
        callback(message);
      }
    });
  }

  // Pipeline operations
  async pipeline(commands: Array<[string, ...any[]]>): Promise<any[]> {
    const pipeline = this.client.pipeline();
    
    commands.forEach(([command, ...args]) => {
      pipeline[command](...args);
    });
    
    return await pipeline.exec();
  }

  // Rate limiting
  async rateLimit(key: string, options: RateLimitOptions): Promise<{ allowed: boolean; remaining: number; resetTime: number }> {
    const now = Date.now();
    const windowStart = now - options.windowMs;
    
    // Remove old entries
    await this.client.zremrangebyscore(`ratelimit:${key}`, 0, windowStart);
    
    // Count current requests
    const current = await this.client.zcard(`ratelimit:${key}`);
    const remaining = Math.max(0, options.maxRequests - current);
    const resetTime = now + options.windowMs;
    
    if (current >= options.maxRequests) {
      return { allowed: false, remaining: 0, resetTime };
    }
    
    // Add current request
    await this.client.zadd(`ratelimit:${key}`, now, `${now}-${Math.random()}`);
    await this.client.expire(`ratelimit:${key}`, Math.ceil(options.windowMs / 1000));
    
    return { allowed: true, remaining, resetTime };
  }

  // Job queue operations
  async addToQueue(queueName: string, job: QueueJob, options?: QueueOptions): Promise<string> {
    const queueKey = `queue:${queueName}`;
    const jobData = JSON.stringify(job);
    
    if (job.delay) {
      const delayedKey = `delayed:${queueName}`;
      await this.client.zadd(delayedKey, Date.now() + job.delay, job.id);
      await this.client.hset(`job:${job.id}`, jobData);
      return job.id;
    }
    
    await this.client.lpush(queueKey, jobData);
    return job.id;
  }

  async getNextJob(queueName: string, timeout: number = 0): Promise<QueueJob | null> {
    const result = await this.client.brpop(`queue:${queueName}`, timeout);
    
    if (!result || result.length < 2) {
      return null;
    }
    
    try {
      return JSON.parse(result[1]);
    } catch {
      return null;
    }
  }

  async completeJob(queueName: string, jobId: string): Promise<void> {
    await this.client.del(`job:${jobId}`);
    // Could also add to completed jobs list for analytics
  }

  async failJob(queueName: string, jobId: string, error?: string): Promise<void> {
    const jobData = await this.client.get(`job:${jobId}`);
    if (jobData) {
      const job = JSON.parse(jobData);
      job.error = error;
      job.failedAt = new Date();
      
      // Store failed job for retry logic
      await this.client.hset(`failed:${queueName}`, jobId, JSON.stringify(job));
      await this.client.del(`job:${jobId}`);
    }
  }

  // Cache management
  async cacheSet(key: string, data: any, ttl: number = 3600): Promise<void> {
    await this.set(key, data, { ttl });
  }

  async cacheGet<T>(key: string): Promise<T | null> {
    return await this.getJSON<T>(key);
  }

  async cacheInvalidate(pattern: string): Promise<number> {
    const keys = await this.client.keys(pattern);
    if (keys.length > 0) {
      return await this.client.del(...keys);
    }
    return 0;
  }

  // Session management
  async setSession(sessionId: string, data: any, ttl: number = 86400): Promise<void> {
    await this.set(`session:${sessionId}`, data, { ttl });
  }

  async getSession<T>(sessionId: string): Promise<T | null> {
    return await this.getJSON<T>(`session:${sessionId}`);
  }

  async deleteSession(sessionId: string): Promise<void> {
    await this.del(`session:${sessionId}`);
  }

  // Job status tracking
  async setJobStatus(jobId: string, status: string, data?: any): Promise<void> {
    const jobData = {
      status,
      updatedAt: new Date(),
      ...data
    };
    
    await this.set(`job:status:${jobId}`, jobData, { ttl: 86400 }); // 24 hours
  }

  async getJobStatus(jobId: string): Promise<any> {
    return await this.getJSON(`job:status:${jobId}`);
  }

  // Webhook delivery tracking
  async trackWebhookDelivery(webhookId: string, data: any): Promise<void> {
    await this.set(`webhook:${webhookId}`, data, { ttl: 86400 });
  }

  async getWebhookDeliveries(limit: number = 100): Promise<any[]> {
    const keys = await this.client.keys('webhook:*');
    const deliveries = [];
    
    for (const key of keys.slice(0, limit)) {
      const delivery = await this.getJSON(key);
      if (delivery) {
        deliveries.push(delivery);
      }
    }
    
    return deliveries;
  }

  // Metrics and monitoring
  async incrementCounter(key: string, amount: number = 1): Promise<number> {
    return await this.client.incrby(key, amount);
  }

  async getCounter(key: string): Promise<number> {
    const value = await this.client.get(key);
    return value ? parseInt(value, 10) : 0;
  }

  async setGauge(key: string, value: number): Promise<void> {
    await this.set(`gauge:${key}`, value, { ttl: 3600 });
  }

  async getGauge(key: string): Promise<number | null> {
    const value = await this.client.get(`gauge:${key}`);
    return value ? parseFloat(value) : null;
  }

  // Utility methods
  async ping(): Promise<string> {
    return await this.client.ping();
  }

  async info(): Promise<string> {
    return await this.client.info();
  }

  async flushdb(): Promise<string> {
    return await this.client.flushdb();
  }

  async keys(pattern: string): Promise<string[]> {
    return await this.client.keys(pattern);
  }

  // Batch operations for better performance
  async batchSet(keyValuePairs: Array<{ key: string; value: any; ttl?: number }>): Promise<void> {
    const pipeline = this.client.pipeline();
    
    for (const { key, value, ttl } of keyValuePairs) {
      const serializedValue = typeof value === 'string' ? value : JSON.stringify(value);
      
      if (ttl) {
        pipeline.setex(key, ttl, serializedValue);
      } else {
        pipeline.set(key, serializedValue);
      }
    }
    
    await pipeline.exec();
  }

  async batchGet(keys: string[]): Promise<Array<{ key: string; value: any; exists: boolean }>> {
    const pipeline = this.client.pipeline();
    
    keys.forEach(key => {
      pipeline.get(key);
    });
    
    const results = await pipeline.exec();
    
    return results.map((result, index) => {
      const [error, value] = result;
      return {
        key: keys[index],
        value: value ? JSON.parse(value) : null,
        exists: !!value
      };
    });
  }
}

export default RedisService;