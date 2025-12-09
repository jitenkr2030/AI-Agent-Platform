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
      },
      retryDelayOnClusterDown: 300,
      maxRetriesPerRequest: null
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
      this.connected = false;
    });
  }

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

  // Service discovery cache
  async cacheServiceInstance(serviceId: string, instanceId: string, data: any, expireInSeconds: number = 300): Promise<void> {
    try {
      const key = `service:${serviceId}:instance:${instanceId}`;
      await this.set(key, data, expireInSeconds);
      
      // Also update service index
      await this.client.sadd(`service:${serviceId}:instances`, instanceId);
      await this.client.expire(`service:${serviceId}:instances`, expireInSeconds);
    } catch (error) {
      this.logger.error('Error caching service instance:', error);
      throw error;
    }
  }

  async getServiceInstance(serviceId: string, instanceId: string): Promise<any | null> {
    try {
      const key = `service:${serviceId}:instance:${instanceId}`;
      return await this.get(key);
    } catch (error) {
      this.logger.error('Error getting cached service instance:', error);
      throw error;
    }
  }

  async getServiceInstances(serviceId: string): Promise<string[]> {
    try {
      const key = `service:${serviceId}:instances`;
      return await this.client.smembers(key);
    } catch (error) {
      this.logger.error('Error getting service instances:', error);
      throw error;
    }
  }

  async removeServiceInstance(serviceId: string, instanceId: string): Promise<void> {
    try {
      const instanceKey = `service:${serviceId}:instance:${instanceId}`;
      const indexKey = `service:${serviceId}:instances`;
      
      await Promise.all([
        this.client.del(instanceKey),
        this.client.srem(indexKey, instanceId)
      ]);
    } catch (error) {
      this.logger.error('Error removing service instance:', error);
      throw error;
    }
  }

  // Load balancing cache
  async cacheLoadBalancerDecision(serviceId: string, clientId: string, instanceId: string, expireInSeconds: number = 60): Promise<void> {
    try {
      const key = `lb:${serviceId}:decision:${clientId}`;
      await this.set(key, { instanceId, timestamp: Date.now() }, expireInSeconds);
    } catch (error) {
      this.logger.error('Error caching load balancer decision:', error);
      throw error;
    }
  }

  async getLoadBalancerDecision(serviceId: string, clientId: string): Promise<string | null> {
    try {
      const key = `lb:${serviceId}:decision:${clientId}`;
      const decision = await this.get<{ instanceId: string; timestamp: number }>(key);
      return decision?.instanceId || null;
    } catch (error) {
      this.logger.error('Error getting load balancer decision:', error);
      throw error;
    }
  }

  // Circuit breaker cache
  async getCircuitBreakerState(serviceId: string, instanceId?: string): Promise<any> {
    try {
      const key = `cb:${serviceId}:${instanceId || 'default'}`;
      return await this.get(key);
    } catch (error) {
      this.logger.error('Error getting circuit breaker state:', error);
      throw error;
    }
  }

  async setCircuitBreakerState(serviceId: string, instanceId: string, state: any, expireInSeconds: number = 3600): Promise<void> {
    try {
      const key = `cb:${serviceId}:${instanceId}`;
      await this.set(key, state, expireInSeconds);
    } catch (error) {
      this.logger.error('Error setting circuit breaker state:', error);
      throw error;
    }
  }

  async incrementCircuitBreakerFailures(serviceId: string, instanceId: string): Promise<number> {
    try {
      const key = `cb:${serviceId}:${instanceId}:failures`;
      return await this.client.incr(key);
    } catch (error) {
      this.logger.error('Error incrementing circuit breaker failures:', error);
      throw error;
    }
  }

  async incrementCircuitBreakerSuccesses(serviceId: string, instanceId: string): Promise<number> {
    try {
      const key = `cb:${serviceId}:${instanceId}:successes`;
      return await this.client.incr(key);
    } catch (error) {
      this.logger.error('Error incrementing circuit breaker successes:', error);
      throw error;
    }
  }

  // Rate limiting
  async checkRateLimit(key: string, window: number, maxRequests: number): Promise<{ allowed: boolean; remaining: number; resetTime: number }> {
    try {
      const now = Math.floor(Date.now() / 1000);
      const windowStart = Math.floor((now - window / 1000) / (window / 1000)) * (window / 1000);
      const rateLimitKey = `rate_limit:${key}:${windowStart}`;
      
      const current = await this.client.incr(rateLimitKey);
      
      if (current === 1) {
        await this.client.expire(rateLimitKey, Math.ceil(window / 1000));
      }
      
      const remaining = Math.max(0, maxRequests - current);
      const resetTime = windowStart + Math.ceil(window / 1000);
      
      return {
        allowed: current <= maxRequests,
        remaining,
        resetTime
      };
    } catch (error) {
      this.logger.error('Error checking rate limit:', error);
      // Fail open - allow request if rate limiting fails
      return {
        allowed: true,
        remaining: maxRequests,
        resetTime: Date.now() + window
      };
    }
  }

  // Request tracking
  async logRequest(requestId: string, data: any, expireInSeconds: number = 86400): Promise<void> {
    try {
      const key = `request:${requestId}`;
      await this.set(key, data, expireInSeconds);
    } catch (error) {
      this.logger.error('Error logging request:', error);
      throw error;
    }
  }

  async getRequest(requestId: string): Promise<any | null> {
    try {
      const key = `request:${requestId}`;
      return await this.get(key);
    } catch (error) {
      this.logger.error('Error getting request:', error);
      throw error;
    }
  }

  async updateRequestProgress(requestId: string, progress: any): Promise<void> {
    try {
      const key = `request:${requestId}`;
      const existing = await this.get(key);
      if (existing) {
        const updated = { ...existing, progress, updatedAt: new Date() };
        await this.set(key, updated);
      }
    } catch (error) {
      this.logger.error('Error updating request progress:', error);
      throw error;
    }
  }

  // Health check cache
  async cacheHealthCheck(serviceId: string, instanceId: string, healthData: any, expireInSeconds: number = 30): Promise<void> {
    try {
      const key = `health:${serviceId}:${instanceId}`;
      await this.set(key, healthData, expireInSeconds);
    } catch (error) {
      this.logger.error('Error caching health check:', error);
      throw error;
    }
  }

  async getHealthCheck(serviceId: string, instanceId: string): Promise<any | null> {
    try {
      const key = `health:${serviceId}:${instanceId}`;
      return await this.get(key);
    } catch (error) {
      this.logger.error('Error getting cached health check:', error);
      throw error;
    }
  }

  // Routing cache
  async cacheRoutingRule(ruleId: string, rule: any, expireInSeconds: number = 3600): Promise<void> {
    try {
      const key = `routing_rule:${ruleId}`;
      await this.set(key, rule, expireInSeconds);
    } catch (error) {
      this.logger.error('Error caching routing rule:', error);
      throw error;
    }
  }

  async getRoutingRule(ruleId: string): Promise<any | null> {
    try {
      const key = `routing_rule:${ruleId}`;
      return await this.get(key);
    } catch (error) {
      this.logger.error('Error getting cached routing rule:', error);
      throw error;
    }
  }

  async getRoutingRules(serviceId?: string): Promise<string[]> {
    try {
      const pattern = serviceId ? `routing_rule:${serviceId}:*` : 'routing_rule:*';
      return await this.client.keys(pattern);
    } catch (error) {
      this.logger.error('Error getting routing rules:', error);
      throw error;
    }
  }

  // Aggregated request cache
  async cacheAggregatedRequest(requestId: string, data: any, expireInSeconds: number = 300): Promise<void> {
    try {
      const key = `aggregate:${requestId}`;
      await this.set(key, data, expireInSeconds);
    } catch (error) {
      this.logger.error('Error caching aggregated request:', error);
      throw error;
    }
  }

  async getAggregatedRequest(requestId: string): Promise<any | null> {
    try {
      const key = `aggregate:${requestId}`;
      return await this.get(key);
    } catch (error) {
      this.logger.error('Error getting aggregated request:', error);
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

  // Metrics and analytics
  async incrementMetric(metricName: string, value: number = 1, expireInSeconds: number = 3600): Promise<void> {
    try {
      const key = `metric:${metricName}`;
      await this.client.incrby(key, value);
      await this.client.expire(key, expireInSeconds);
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

  async getMetrics(pattern: string = 'metric:*'): Promise<Record<string, number>> {
    try {
      const keys = await this.client.keys(pattern);
      const metrics: Record<string, number> = {};
      
      for (const key of keys) {
        const value = await this.client.get(key);
        metrics[key.replace('metric:', '')] = value ? parseInt(value) : 0;
      }
      
      return metrics;
    } catch (error) {
      this.logger.error('Error getting metrics:', error);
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
  async invalidateCache(pattern: string): Promise<number> {
    try {
      const keys = await this.client.keys(pattern);
      if (keys.length > 0) {
        return await this.client.del(...keys);
      }
      return 0;
    } catch (error) {
      this.logger.error('Error invalidating cache:', error);
      throw error;
    }
  }

  async invalidateServiceCache(serviceId: string): Promise<void> {
    try {
      const patterns = [
        `service:${serviceId}:*`,
        `health:${serviceId}:*`,
        `cb:${serviceId}:*`,
        `lb:${serviceId}:*`
      ];
      
      for (const pattern of patterns) {
        await this.invalidateCache(pattern);
      }
    } catch (error) {
      this.logger.error('Error invalidating service cache:', error);
      throw error;
    }
  }

  // WebSocket room management
  async addUserToRoom(roomId: string, userId: string, expireInSeconds: number = 3600): Promise<void> {
    try {
      const key = `room:${roomId}:users`;
      await this.client.sadd(key, userId);
      await this.client.expire(key, expireInSeconds);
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

  // Distributed locks
  async acquireLock(lockKey: string, lockValue: string, expireInSeconds: number = 30): Promise<boolean> {
    try {
      const result = await this.client.set(lockKey, lockValue, 'NX', 'EX', expireInSeconds);
      return result === 'OK';
    } catch (error) {
      this.logger.error('Error acquiring lock:', error);
      return false;
    }
  }

  async releaseLock(lockKey: string, lockValue: string): Promise<boolean> {
    try {
      const script = `
        if redis.call("get", KEYS[1]) == ARGV[1] then
          return redis.call("del", KEYS[1])
        else
          return 0
        end
      `;
      
      const result = await this.client.eval(script, 1, lockKey, lockValue);
      return result === 1;
    } catch (error) {
      this.logger.error('Error releasing lock:', error);
      return false;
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

  // Performance monitoring
  async getPerformanceStats(): Promise<any> {
    try {
      const info = await this.client.info();
      const stats = this.parseRedisInfo(info);
      
      return {
        connected_clients: stats.connected_clients,
        used_memory: stats.used_memory,
        used_memory_human: stats.used_memory_human,
        total_commands_processed: stats.total_commands_processed,
        total_connections_received: stats.total_connections_received,
        instantaneous_ops_per_sec: stats.instantaneous_ops_per_sec,
        keyspace_hits: stats.keyspace_hits,
        keyspace_misses: stats.keyspace_misses,
        hit_rate: stats.keyspace_hits / (stats.keyspace_hits + stats.keyspace_misses) * 100
      };
    } catch (error) {
      this.logger.error('Error getting performance stats:', error);
      return null;
    }
  }

  private parseRedisInfo(info: string): any {
    const stats: any = {};
    const lines = info.split('\r\n');
    
    for (const line of lines) {
      if (line.includes(':')) {
        const [key, value] = line.split(':');
        stats[key] = value;
      }
    }
    
    return stats;
  }
}