import Redis from 'ioredis';
import winston from 'winston';

export class RedisService {
  private logger = winston.createLogger({
    level: 'info',
    format: winston.format.combine(
      winston.format.timestamp(),
      winston.format.json()
    ),
    transports: [
      new winston.transports.Console()
    ]
  });

  public client: Redis;
  private connected: boolean = false;

  constructor() {
    const redisUrl = process.env.REDIS_URL || 'redis://localhost:6379';
    
    this.client = new Redis(redisUrl, {
      maxRetriesPerRequest: 3,
      retryDelayOnFailover: 100,
      enableReadyCheck: false,
      lazyConnect: true,
      reconnectOnError: (err) => {
        const targetError = 'READONLY';
        return err.message.includes(targetError);
      }
    });

    this.setupEventListeners();
  }

  private setupEventListeners(): void {
    this.client.on('connect', () => {
      this.logger.info('Redis client connected');
    });

    this.client.on('ready', () => {
      this.logger.info('Redis client ready');
      this.connected = true;
    });

    this.client.on('error', (err) => {
      this.logger.error('Redis client error:', err);
      this.connected = false;
    });

    this.client.on('close', () => {
      this.logger.warn('Redis client connection closed');
      this.connected = false;
    });

    this.client.on('reconnecting', () => {
      this.logger.info('Redis client reconnecting');
    });

    this.client.on('end', () => {
      this.logger.info('Redis client connection ended');
      this;
    });
 .connected = false }

  async initialize(): Promise<void> {
    try {
      await this.client.connect();
      this.logger.info('Redis service initialized successfully');
    } catch (error) {
      this.logger.error('Failed to initialize Redis service:', error);
      throw error;
    }
  }

  async close(): Promise<void> {
    try {
      await this.client.quit();
      this.logger.info('Redis connection closed');
    } catch (error) {
      this.logger.error('Error closing Redis connection:', error);
      throw error;
    }
  }

  // Basic key-value operations
  async set(key: string, value: any, expireInSeconds?: number): Promise<void> {
    try {
      const serialized = JSON.stringify(value);
      if (expireInSeconds) {
        await this.client.setex(key, expireInSeconds, serialized);
      } else {
        await this.client.set(key, serialized);
      }
    } catch (error) {
      this.logger.error(`Error setting key ${key}:`, error);
      throw error;
    }
  }

  async get<T>(key: string): Promise<T | null> {
    try {
      const value = await this.client.get(key);
      if (value === null) return null;
      return JSON.parse(value) as T;
    } catch (error) {
      this.logger.error(`Error getting key ${key}:`, error);
      throw error;
    }
  }

  async delete(key: string): Promise<void> {
    try {
      await this.client.del(key);
    } catch (error) {
      this.logger.error(`Error deleting key ${key}:`, error);
      throw error;
    }
  }

  async exists(key: string): Promise<boolean> {
    try {
      const result = await this.client.exists(key);
      return result === 1;
    } catch (error) {
      this.logger.error(`Error checking existence of key ${key}:`, error);
      throw error;
    }
  }

  // Cache management for documentation
  async cacheDocumentation(service: string, data: any, expireInSeconds: number = 3600): Promise<void> {
    try {
      const key = `docs:${service}`;
      await this.set(key, data, expireInSeconds);
    } catch (error) {
      this.logger.error('Error caching documentation:', error);
      throw error;
    }
  }

  async getCachedDocumentation(service: string): Promise<any | null> {
    try {
      const key = `docs:${service}`;
      return await this.get(key);
    } catch (error) {
      this.logger.error('Error getting cached documentation:', error);
      throw error;
    }
  }

  // Code examples cache
  async cacheCodeExamples(language: string, service: string, data: any, expireInSeconds: number = 1800): Promise<void> {
    try {
      const key = `examples:${language}:${service}`;
      await this.set(key, data, expireInSeconds);
    } catch (error) {
      this.logger.error('Error caching code examples:', error);
      throw error;
    }
  }

  async getCachedCodeExamples(language: string, service: string): Promise<any | null> {
    try {
      const key = `examples:${language}:${service}`;
      return await this.get(key);
    } catch (error) {
      this.logger.error('Error getting cached code examples:', error);
      throw error;
    }
  }

  // SDK cache
  async cacheSDKInfo(language: string, version: string, data: any, expireInSeconds: number = 7200): Promise<void> {
    try {
      const key = `sdk:${language}:${version}`;
      await this.set(key, data, expireInSeconds);
    } catch (error) {
      this.logger.error('Error caching SDK info:', error);
      throw error;
    }
  }

  async getCachedSDKInfo(language: string, version: string): Promise<any | null> {
    try {
      const key = `sdk:${language}:${version}`;
      return await this.get(key);
    } catch (error) {
      this.logger.error('Error getting cached SDK info:', error);
      throw error;
    }
  }

  // Rate limiting
  async incrementRateLimit(key: string, windowSeconds: number, maxRequests: number): Promise<{ allowed: boolean; remaining: number; resetTime: number }> {
    try {
      const now = Math.floor(Date.now() / 1000);
      const window = Math.floor(now / windowSeconds) * windowSeconds;
      const rateLimitKey = `rate_limit:${key}:${window}`;

      const current = await this.client.incr(rateLimitKey);
      
      if (current === 1) {
        await this.client.expire(rateLimitKey, windowSeconds);
      }

      const remaining = Math.max(0, maxRequests - current);
      const resetTime = window + windowSeconds;

      return {
        allowed: current <= maxRequests,
        remaining,
        resetTime
      };
    } catch (error) {
      this.logger.error('Error checking rate limit:', error);
      throw error;
    }
  }

  // Session management
  async setSession(sessionId: string, data: any, expireInSeconds: number = 86400): Promise<void> {
    try {
      const key = `session:${sessionId}`;
      await this.set(key, data, expireInSeconds);
    } catch (error) {
      this.logger.error('Error setting session:', error);
      throw error;
    }
  }

  async getSession<T>(sessionId: string): Promise<T | null> {
    try {
      const key = `session:${sessionId}`;
      return await this.get<T>(key);
    } catch (error) {
      this.logger.error('Error getting session:', error);
      throw error;
    }
  }

  async deleteSession(sessionId: string): Promise<void> {
    try {
      const key = `session:${sessionId}`;
      await this.delete(key);
    } catch (error) {
      this.logger.error('Error deleting session:', error);
      throw error;
    }
  }

  // API key management
  async storeApiKey(keyId: string, data: any, expireInSeconds: number = 2592000): Promise<void> { // 30 days
    try {
      const redisKey = `api_key:${keyId}`;
      await this.set(redisKey, data, expireInSeconds);
    } catch (error) {
      this.logger.error('Error storing API key:', error);
      throw error;
    }
  }

  async getApiKey(keyId: string): Promise<any | null> {
    try {
      const redisKey = `api_key:${keyId}`;
      return await this.get(redisKey);
    } catch (error) {
      this.logger.error('Error getting API key:', error);
      throw error;
    }
  }

  async revokeApiKey(keyId: string): Promise<void> {
    try {
      const redisKey = `api_key:${keyId}`;
      await this.delete(redisKey);
    } catch (error) {
      this.logger.error('Error revoking API key:', error);
      throw error;
    }
  }

  // Testing sandbox management
  async createTestingEnvironment(environmentId: string, data: any, expireInSeconds: number = 3600): Promise<void> {
    try {
      const key = `test_env:${environmentId}`;
      await this.set(key, data, expireInSeconds);
    } catch (error) {
      this.logger.error('Error creating testing environment:', error);
      throw error;
    }
  }

  async getTestingEnvironment<T>(environmentId: string): Promise<T | null> {
    try {
      const key = `test_env:${environmentId}`;
      return await this.get<T>(key);
    } catch (error) {
      this.logger.error('Error getting testing environment:', error);
      throw error;
    }
  }

  async deleteTestingEnvironment(environmentId: string): Promise<void> {
    try {
      const key = `test_env:${environmentId}`;
      await this.delete(key);
    } catch (error) {
      this.logger.error('Error deleting testing environment:', error);
      throw error;
    }
  }

  // Analytics and metrics
  async incrementMetric(metricName: string, value: number = 1): Promise<void> {
    try {
      const key = `metric:${metricName}`;
      await this.client.incrby(key, value);
      
      // Set expiry for daily metrics
      if (metricName.includes('daily')) {
        const tomorrow = new Date();
        tomorrow.setDate(tomorrow.getDate() + 1);
        tomorrow.setHours(0, 0, 0, 0);
        const expireInSeconds = Math.floor((tomorrow.getTime() - Date.now()) / 1000);
        await this.client.expire(key, expireInSeconds);
      }
    } catch (error) {
      this.logger.error('Error incrementing metric:', error);
      throw error;
    }
  }

  async getMetric(metricName: string): Promise<number> {
    try {
      const key = `metric:${metricName}`;
      const value = await this.client.get(key);
      return value ? parseInt(value) : 0;
    } catch (error) {
      this.logger.error('Error getting metric:', error);
      throw error;
    }
  }

  // WebSocket room management
  async addUserToRoom(roomId: string, userId: string): Promise<void> {
    try {
      const key = `room:${roomId}:users`;
      await this.client.sadd(key, userId);
      await this.client.expire(key, 3600); // 1 hour expiry
    } catch (error) {
      this.logger.error('Error adding user to room:', error);
      throw error;
    }
  }

  async removeUserFromRoom(roomId: string, userId: string): Promise<void> {
    try {
      const key = `room:${roomId}:users`;
      await this.client.srem(key, userId);
    } catch (error) {
      this.logger.error('Error removing user from room:', error);
      throw error;
    }
  }

  async getRoomUsers(roomId: string): Promise<string[]> {
    try {
      const key = `room:${roomId}:users`;
      return await this.client.smembers(key);
    } catch (error) {
      this.logger.error('Error getting room users:', error);
      throw error;
    }
  }

  // Pub/Sub for real-time updates
  async publish(channel: string, message: any): Promise<void> {
    try {
      const serialized = JSON.stringify(message);
      await this.client.publish(channel, serialized);
    } catch (error) {
      this.logger.error('Error publishing message:', error);
      throw error;
    }
  }

  async subscribe(channel: string, callback: (message: any) => void): Promise<void> {
    try {
      const subscriber = this.client.duplicate();
      await subscriber.connect();
      
      subscriber.on('message', (ch, message) => {
        if (ch === channel) {
          try {
            const parsed = JSON.parse(message);
            callback(parsed);
          } catch (error) {
            this.logger.error('Error parsing pub/sub message:', error);
          }
        }
      });

      await subscriber.subscribe(channel);
    } catch (error) {
      this.logger.error('Error subscribing to channel:', error);
      throw error;
    }
  }

  // Cache invalidation
  async invalidateCache(pattern: string): Promise<void> {
    try {
      const keys = await this.client.keys(pattern);
      if (keys.length > 0) {
        await this.client.del(...keys);
      }
    } catch (error) {
      this.logger.error('Error invalidating cache:', error);
      throw error;
    }
  }

  async invalidateDocumentationCache(service?: string): Promise<void> {
    try {
      const pattern = service ? `docs:${service}` : 'docs:*';
      await this.invalidateCache(pattern);
    } catch (error) {
      this.logger.error('Error invalidating documentation cache:', error);
      throw error;
    }
  }

  async invalidateCodeExamplesCache(language?: string, service?: string): Promise<void> {
    try {
      let pattern = 'examples:*';
      if (language && service) {
        pattern = `examples:${language}:${service}`;
      } else if (language) {
        pattern = `examples:${language}:*`;
      } else if (service) {
        pattern = `examples:*:${service}`;
      }
      await this.invalidateCache(pattern);
    } catch (error) {
      this.logger.error('Error invalidating code examples cache:', error);
      throw error;
    }
  }

  // Health check
  async healthCheck(): Promise<boolean> {
    try {
      const result = await this.client.ping();
      return result === 'PONG';
    } catch (error) {
      this.logger.error('Redis health check failed:', error);
      return false;
    }
  }

  // Get connection info
  getConnectionInfo(): any {
    return {
      connected: this.connected,
      host: this.client.options.host,
      port: this.client.options.port,
      status: this.client.status
    };
  }
}