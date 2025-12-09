import { Request, Response, NextFunction } from 'express';
import { RedisService } from '../services/redis';

export interface RateLimitConfig {
  windowMs: number;
  maxRequests: number;
  skipSuccessfulRequests?: boolean;
  skipFailedRequests?: boolean;
  keyGenerator?: (req: Request) => string;
  message?: string;
  standardHeaders?: boolean;
  legacyHeaders?: boolean;
}

export interface RateLimitInfo {
  limit: number;
  remaining: number;
  resetTime: Date;
  totalHits: number;
}

export class RateLimitMiddleware {
  constructor(private redis: RedisService) {}

  /**
   * Create rate limiter middleware
   */
  createLimiter(config: RateLimitConfig) {
    return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
      try {
        const key = this.getKey(req, config.keyGenerator);
        const now = Date.now();
        const windowStart = now - config.windowMs;

        // Get current count for this key
        const currentCount = await this.getCurrentCount(key, windowStart);
        const limit = config.maxRequests;
        const remaining = Math.max(0, limit - currentCount);

        // Set rate limit headers
        this.setRateLimitHeaders(res, limit, remaining, new Date(now + config.windowMs));

        // Check if limit exceeded
        if (currentCount >= limit) {
          await this.recordRequest(key, now, false, config);
          
          const message = config.message || `Rate limit exceeded. Max ${limit} requests per ${config.windowMs / 1000} seconds.`;
          res.status(429).json({
            error: message,
            limit,
            remaining: 0,
            resetTime: new Date(now + config.windowMs)
          });
          return;
        }

        // Record successful request
        await this.recordRequest(key, now, true, config);

        // Continue to next middleware
        next();
      } catch (error) {
        // On Redis error, allow request to continue
        console.error('Rate limit error:', error);
        next();
      }
    };
  }

  /**
   * Sliding window rate limiter
   */
  createSlidingWindowLimiter(config: RateLimitConfig) {
    return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
      try {
        const key = this.getKey(req, config.keyGenerator);
        const now = Date.now();
        const windowStart = now - config.windowMs;

        // Remove old entries and count current ones
        const currentCount = await this.getSlidingWindowCount(key, windowStart, now);
        const limit = config.maxRequests;
        const remaining = Math.max(0, limit - currentCount);

        // Set rate limit headers
        this.setRateLimitHeaders(res, limit, remaining, new Date(now + config.windowMs));

        // Check if limit exceeded
        if (currentCount >= limit) {
          await this.recordSlidingWindowRequest(key, now, false, config);
          
          const message = config.message || `Rate limit exceeded. Max ${limit} requests per ${config.windowMs / 1000} seconds.`;
          res.status(429).json({
            error: message,
            limit,
            remaining: 0,
            resetTime: new Date(now + config.windowMs)
          });
          return;
        }

        // Record successful request
        await this.recordSlidingWindowRequest(key, now, true, config);

        next();
      } catch (error) {
        console.error('Sliding window rate limit error:', error);
        next();
      }
    };
  }

  /**
   * Token bucket rate limiter
   */
  createTokenBucketLimiter(config: RateLimitConfig) {
    const tokensPerSecond = config.maxRequests / (config.windowMs / 1000);
    
    return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
      try {
        const key = this.getKey(req, config.keyGenerator);
        const now = Date.now();

        // Get current token count and last refill time
        const bucketKey = `bucket:${key}`;
        const bucketData = await this.redis.get(bucketKey);
        
        let tokens = config.maxRequests;
        let lastRefill = now;

        if (bucketData) {
          const parsed = JSON.parse(bucketData);
          tokens = parsed.tokens;
          lastRefill = parsed.lastRefill;
        }

        // Calculate tokens to add based on time passed
        const timePassed = now - lastRefill;
        const tokensToAdd = Math.floor(timePassed / 1000 * tokensPerSecond);
        tokens = Math.min(config.maxRequests, tokens + tokensToAdd);

        // Check if we have enough tokens
        if (tokens < 1) {
          const resetTime = new Date(lastRefill + 1000 / tokensPerSecond);
          this.setRateLimitHeaders(res, config.maxRequests, 0, resetTime);
          
          const message = config.message || 'Rate limit exceeded. Token bucket empty.';
          res.status(429).json({
            error: message,
            limit: config.maxRequests,
            remaining: 0,
            resetTime
          });
          return;
        }

        // Consume a token
        tokens -= 1;

        // Store updated bucket data
        await this.redis.set(
          bucketKey,
          JSON.stringify({ tokens, lastRefill: now }),
          'EX',
          Math.ceil(config.windowMs / 1000) + 60
        );

        const remaining = tokens;
        this.setRateLimitHeaders(res, config.maxRequests, remaining, new Date(now + 1000 / tokensPerSecond));

        next();
      } catch (error) {
        console.error('Token bucket rate limit error:', error);
        next();
      }
    };
  }

  /**
   * Distributed rate limiter using Redis sorted sets
   */
  createDistributedLimiter(config: RateLimitConfig) {
    return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
      try {
        const key = this.getKey(req, config.keyGenerator);
        const now = Date.now();
        const windowStart = now - config.windowMs;

        // Remove old entries
        await this.redis.zremrangebyscore(key, 0, windowStart);

        // Get current count
        const currentCount = await this.redis.zcard(key);
        const limit = config.maxRequests;
        const remaining = Math.max(0, limit - currentCount);

        // Set rate limit headers
        this.setRateLimitHeaders(res, limit, remaining, new Date(now + config.windowMs));

        // Check if limit exceeded
        if (currentCount >= limit) {
          const message = config.message || `Rate limit exceeded. Max ${limit} requests per ${config.windowMs / 1000} seconds.`;
          res.status(429).json({
            error: message,
            limit,
            remaining: 0,
            resetTime: new Date(now + config.windowMs)
          });
          return;
        }

        // Add current request
        await this.redis.zadd(key, now, `${now}-${Math.random()}`);
        await this.redis.expire(key, Math.ceil(config.windowMs / 1000) + 60);

        next();
      } catch (error) {
        console.error('Distributed rate limit error:', error);
        next();
      }
    };
  }

  /**
   * Get current count using fixed window
   */
  private async getCurrentCount(key: string, windowStart: number): Promise<number> {
    // Remove old entries
    await this.redis.zremrangebyscore(key, 0, windowStart);
    
    // Count current entries
    return await this.redis.zcard(key);
  }

  /**
   * Record request in fixed window
   */
  private async recordRequest(key: string, timestamp: number, success: boolean, config: RateLimitConfig): Promise<void> {
    const now = Date.now();
    
    // Add request to sorted set
    await this.redis.zadd(key, now, `${now}-${Math.random()}`);
    
    // Set expiration
    await this.redis.expire(key, Math.ceil(config.windowMs / 1000) + 60);

    // Track successful/failed requests if configured
    if (config.skipSuccessfulRequests && success) return;
    if (config.skipFailedRequests && !success) return;
  }

  /**
   * Get sliding window count
   */
  private async getSlidingWindowCount(key: string, windowStart: number, now: number): Promise<number> {
    // Remove old entries
    await this.redis.zremrangebyscore(key, 0, windowStart);
    
    // Count entries in current window
    return await this.redis.zcard(key);
  }

  /**
   * Record sliding window request
   */
  private async recordSlidingWindowRequest(key: string, timestamp: number, success: boolean, config: RateLimitConfig): Promise<void> {
    // Add request to sorted set
    await this.redis.zadd(key, timestamp, `${timestamp}-${Math.random()}`);
    
    // Set expiration
    await this.redis.expire(key, Math.ceil(config.windowMs / 1000) + 60);
  }

  /**
   * Generate rate limit key
   */
  private getKey(req: Request, customGenerator?: (req: Request) => string): string {
    if (customGenerator) {
      return customGenerator(req);
    }

    // Default key generation based on IP and user agent
    const ip = req.ip || req.connection.remoteAddress || 'unknown';
    const userAgent = req.get('User-Agent') || 'unknown';
    
    return `rate_limit:${ip}:${Buffer.from(userAgent).toString('base64').slice(0, 20)}`;
  }

  /**
   * Set rate limit headers
   */
  private setRateLimitHeaders(res: Response, limit: number, remaining: number, resetTime: Date): void {
    const resetTimeUnix = Math.floor(resetTime.getTime() / 1000);

    // Standard rate limit headers
    res.set({
      'X-RateLimit-Limit': limit.toString(),
      'X-RateLimit-Remaining': remaining.toString(),
      'X-RateLimit-Reset': resetTimeUnix.toString()
    });

    // Legacy headers for older clients
    res.set({
      'X-Rate-Limit-Limit': limit.toString(),
      'X-Rate-Limit-Remaining': remaining.toString(),
      'X-Rate-Limit-Reset': resetTimeUnix.toString()
    });
  }

  /**
   * Get rate limit status for monitoring
   */
  async getRateLimitStatus(key: string): Promise<RateLimitInfo | null> {
    try {
      const count = await this.redis.zcard(key);
      const oldest = await this.redis.zrange(key, 0, 0, 'WITHSCORES');
      
      if (oldest.length === 0) {
        return {
          limit: 0,
          remaining: 0,
          resetTime: new Date(),
          totalHits: 0
        };
      }

      const oldestTimestamp = parseInt(oldest[1]);
      const windowSize = 60000; // Default 1 minute
      const resetTime = new Date(oldestTimestamp + windowSize);

      return {
        limit: 0, // Will be set by caller
        remaining: 0, // Will be calculated by caller
        resetTime,
        totalHits: count
      };
    } catch (error) {
      console.error('Error getting rate limit status:', error);
      return null;
    }
  }
}