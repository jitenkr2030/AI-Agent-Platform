import { createClient, RedisClientType } from 'redis';
import { Logger } from '../utils/logger';

export interface RedisConfig {
  host: string;
  port: number;
  password?: string;
  db: number;
  keyPrefix?: string;
}

export class RedisService {
  private static instance: RedisService;
  private client: RedisClientType;
  private logger: Logger;
  private keyPrefix: string;

  private constructor() {
    this.logger = new Logger('RedisService');
    this.keyPrefix = process.env.REDIS_KEY_PREFIX || 'ai_platform:';

    const config: RedisConfig = {
      host: process.env.REDIS_HOST || 'localhost',
      port: parseInt(process.env.REDIS_PORT || '6379', 10),
      password: process.env.REDIS_PASSWORD,
      db: parseInt(process.env.REDIS_DB || '0', 10),
      keyPrefix: this.keyPrefix
    };

    this.client = createClient({
      socket: {
        host: config.host,
        port: config.port
      },
      password: config.password,
      database: config.db
    });

    this.client.on('error', (err) => {
      this.logger.error('Redis Client Error', err);
    });

    this.client.on('connect', () => {
      this.logger.info('Redis Client connected');
    });

    this.client.on('ready', () => {
      this.logger.info('Redis Client ready');
    });

    this.client.on('end', () => {
      this.logger.info('Redis Client disconnected');
    });
  }

  public static getInstance(): RedisService {
    if (!RedisService.instance) {
      RedisService.instance = new RedisService();
    }
    return RedisService.instance;
  }

  public async testConnection(): Promise<boolean> {
    try {
      await this.client.connect();
      const result = await this.client.ping();
      
      this.logger.info('Redis connection successful', {
        ping: result
      });
      
      return true;
    } catch (error) {
      this.logger.error('Redis connection failed', error);
      throw error;
    }
  }

  // Session Management
  public async setSession(sessionId: string, data: any, ttl: number = 86400): Promise<void> {
    try {
      const key = `session:${sessionId}`;
      await this.client.setEx(key, ttl, JSON.stringify(data));
      
      this.logger.debug('Session stored', {
        sessionId,
        ttl
      });
    } catch (error) {
      this.logger.error('Failed to store session', {
        sessionId,
        error
      });
      throw error;
    }
  }

  public async getSession(sessionId: string): Promise<any> {
    try {
      const key = `session:${sessionId}`;
      const data = await this.client.get(key);
      
      if (!data) {
        return null;
      }
      
      return JSON.parse(data);
    } catch (error) {
      this.logger.error('Failed to retrieve session', {
        sessionId,
        error
      });
      return null;
    }
  }

  public async deleteSession(sessionId: string): Promise<boolean> {
    try {
      const key = `session:${sessionId}`;
      const result = await this.client.del(key);
      
      this.logger.debug('Session deleted', {
        sessionId,
        deleted: result > 0
      });
      
      return result > 0;
    } catch (error) {
      this.logger.error('Failed to delete session', {
        sessionId,
        error
      });
      return false;
    }
  }

  // User Authentication Cache
  public async cacheUserAuth(userId: string, authData: any, ttl: number = 3600): Promise<void> {
    try {
      const key = `user:auth:${userId}`;
      await this.client.setEx(key, ttl, JSON.stringify(authData));
      
      this.logger.debug('User auth cached', {
        userId,
        ttl
      });
    } catch (error) {
      this.logger.error('Failed to cache user auth', {
        userId,
        error
      });
    }
  }

  public async getCachedUserAuth(userId: string): Promise<any> {
    try {
      const key = `user:auth:${userId}`;
      const data = await this.client.get(key);
      
      if (!data) {
        return null;
      }
      
      return JSON.parse(data);
    } catch (error) {
      this.logger.error('Failed to get cached user auth', {
        userId,
        error
      });
      return null;
    }
  }

  public async invalidateUserAuth(userId: string): Promise<void> {
    try {
      const key = `user:auth:${userId}`;
      await this.client.del(key);
      
      this.logger.debug('User auth invalidated', {
        userId
      });
    } catch (error) {
      this.logger.error('Failed to invalidate user auth', {
        userId,
        error
      });
    }
  }

  // Service Configuration Cache
  public async cacheServiceConfig(serviceName: string, config: any, ttl: number = 1800): Promise<void> {
    try {
      const key = `service:config:${serviceName}`;
      await this.client.setEx(key, ttl, JSON.stringify(config));
      
      this.logger.debug('Service config cached', {
        serviceName,
        ttl
      });
    } catch (error) {
      this.logger.error('Failed to cache service config', {
        serviceName,
        error
      });
    }
  }

  public async getCachedServiceConfig(serviceName: string): Promise<any> {
    try {
      const key = `service:config:${serviceName}`;
      const data = await this.client.get(key);
      
      if (!data) {
        return null;
      }
      
      return JSON.parse(data);
    } catch (error) {
      this.logger.error('Failed to get cached service config', {
        serviceName,
        error
      });
      return null;
    }
  }

  public async invalidateServiceConfig(serviceName: string): Promise<void> {
    try {
      const key = `service:config:${serviceName}`;
      await this.client.del(key);
      
      this.logger.debug('Service config invalidated', {
        serviceName
      });
    } catch (error) {
      this.logger.error('Failed to invalidate service config', {
        serviceName,
        error
      });
    }
  }

  // Monitoring Data Cache
  public async cacheMonitoringData(serviceName: string, data: any, ttl: number = 300): Promise<void> {
    try {
      const key = `monitoring:${serviceName}`;
      await this.client.setEx(key, ttl, JSON.stringify(data));
      
      this.logger.debug('Monitoring data cached', {
        serviceName,
        ttl
      });
    } catch (error) {
      this.logger.error('Failed to cache monitoring data', {
        serviceName,
        error
      });
    }
  }

  public async getCachedMonitoringData(serviceName: string): Promise<any> {
    try {
      const key = `monitoring:${serviceName}`;
      const data = await this.client.get(key);
      
      if (!data) {
        return null;
      }
      
      return JSON.parse(data);
    } catch (error) {
      this.logger.error('Failed to get cached monitoring data', {
        serviceName,
        error
      });
      return null;
    }
  }

  // Alert Cache
  public async cacheAlerts(alerts: any[], ttl: number = 60): Promise<void> {
    try {
      const key = 'alerts:active';
      await this.client.setEx(key, ttl, JSON.stringify(alerts));
      
      this.logger.debug('Alerts cached', {
        count: alerts.length,
        ttl
      });
    } catch (error) {
      this.logger.error('Failed to cache alerts', {
        error
      });
    }
  }

  public async getCachedAlerts(): Promise<any[]> {
    try {
      const key = 'alerts:active';
      const data = await this.client.get(key);
      
      if (!data) {
        return [];
      }
      
      return JSON.parse(data);
    } catch (error) {
      this.logger.error('Failed to get cached alerts', {
        error
      });
      return [];
    }
  }

  // Rate Limiting
  public async incrementRateLimit(identifier: string, windowMs: number = 60000, maxRequests: number = 100): Promise<{ allowed: boolean; remaining: number; resetTime: number }> {
    try {
      const now = Date.now();
      const window = Math.floor(now / windowMs);
      const key = `rate_limit:${identifier}:${window}`;
      
      const current = await this.client.incr(key);
      
      if (current === 1) {
        await this.client.expire(key, Math.ceil(windowMs / 1000));
      }
      
      const resetTime = (window + 1) * windowMs;
      const remaining = Math.max(0, maxRequests - current);
      const allowed = current <= maxRequests;
      
      this.logger.debug('Rate limit check', {
        identifier,
        current,
        maxRequests,
        allowed,
        remaining,
        resetTime
      });
      
      return {
        allowed,
        remaining,
        resetTime
      };
    } catch (error) {
      this.logger.error('Rate limit check failed', {
        identifier,
        error
      });
      // Fail open - allow request if rate limiting fails
      return {
        allowed: true,
        remaining: maxRequests,
        resetTime: Date.now() + windowMs
      };
    }
  }

  // Real-time Data Publishing
  public async publishToChannel(channel: string, data: any): Promise<void> {
    try {
      await this.client.publish(channel, JSON.stringify(data));
      
      this.logger.debug('Published to channel', {
        channel,
        data
      });
    } catch (error) {
      this.logger.error('Failed to publish to channel', {
        channel,
        error
      });
    }
  }

  public async subscribeToChannel(channel: string, callback: (message: string) => void): Promise<void> {
    try {
      const subscriber = this.client.duplicate();
      await subscriber.connect();
      
      await subscriber.subscribe(channel, (message) => {
        callback(message);
      });
      
      this.logger.debug('Subscribed to channel', {
        channel
      });
    } catch (error) {
      this.logger.error('Failed to subscribe to channel', {
        channel,
        error
      });
    }
  }

  // Metrics Collection
  public async incrementMetric(metricName: string, value: number = 1, tags?: Record<string, string>): Promise<void> {
    try {
      const key = `metric:${metricName}`;
      const score = Date.now();
      const member = JSON.stringify({
        value,
        tags: tags || {},
        timestamp: score
      });
      
      await this.client.zAdd(key, {
        score,
        value: member
      });
      
      // Keep only last 1000 entries
      await this.client.zRemRangeByRank(key, 0, -1001);
      
      // Set expiry for 1 hour
      await this.client.expire(key, 3600);
      
      this.logger.debug('Metric incremented', {
        metricName,
        value,
        tags
      });
    } catch (error) {
      this.logger.error('Failed to increment metric', {
        metricName,
        value,
        error
      });
    }
  }

  public async getMetric(metricName: string, startTime?: number, endTime?: number): Promise<any[]> {
    try {
      const key = `metric:${metricName}`;
      const now = Date.now();
      
      const start = startTime || (now - 3600000); // Default: last hour
      const end = endTime || now;
      
      const results = await this.client.zRangeByScore(key, start, end);
      
      return results.map(result => JSON.parse(result));
    } catch (error) {
      this.logger.error('Failed to get metric', {
        metricName,
        error
      });
      return [];
    }
  }

  // Cache Invalidation Patterns
  public async invalidatePattern(pattern: string): Promise<void> {
    try {
      const keys = await this.client.keys(`${this.keyPrefix}${pattern}`);
      
      if (keys.length > 0) {
        await this.client.del(keys);
        
        this.logger.debug('Cache invalidated by pattern', {
          pattern,
          keysDeleted: keys.length
        });
      }
    } catch (error) {
      this.logger.error('Failed to invalidate cache pattern', {
        pattern,
        error
      });
    }
  }

  // Health Check
  public async healthCheck(): Promise<{ status: string; latency: number; info: any }> {
    const start = Date.now();
    
    try {
      await this.client.ping();
      const latency = Date.now() - start;
      
      const info = await this.client.info();
      
      return {
        status: 'healthy',
        latency,
        info: this.parseRedisInfo(info)
      };
    } catch (error) {
      return {
        status: 'unhealthy',
        latency: Date.now() - start,
        info: { error: error instanceof Error ? error.message : 'Unknown error' }
      };
    }
  }

  private parseRedisInfo(info: string): any {
    const lines = info.split('\r\n');
    const result: any = {};
    
    for (const line of lines) {
      if (line.includes(':')) {
        const [key, value] = line.split(':');
        result[key] = value;
      }
    }
    
    return result;
  }

  public async close(): Promise<void> {
    await this.client.quit();
    this.logger.info('Redis connection closed');
  }
}