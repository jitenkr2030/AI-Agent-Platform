import { Request, Response, NextFunction } from 'express';
import { RedisService } from '../services/redis';

// Rate limit configuration
interface RateLimitConfig {
  windowMs: number; // Time window in milliseconds
  max: number; // Maximum requests per window
  keyGenerator?: (req: Request) => string;
  skipSuccessfulRequests?: boolean;
  skipFailedRequests?: boolean;
  message?: string;
  statusCode?: number;
  headers?: boolean; // Send rate limit headers
  skip?: (req: Request) => boolean;
}

// Default configuration
const defaultConfig: RateLimitConfig = {
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 100, // 100 requests per window
  message: 'Too many requests from this IP, please try again later.',
  statusCode: 429,
  headers: true
};

// Redis-based rate limiter
class RedisRateLimiter {
  constructor(private redis: RedisService) {}

  async checkLimit(
    key: string,
    config: RateLimitConfig
  ): Promise<{ allowed: boolean; remaining: number; resetTime: number; totalHits: number }> {
    try {
      const now = Date.now();
      const window = Math.floor(now / config.windowMs);
      const redisKey = `rate_limit:${key}:${window}`;

      // Get current count
      const current = await this.redis.client.incr(redisKey);
      
      if (current === 1) {
        // Set expiration for new key
        await this.redis.client.expire(redisKey, Math.ceil(config.windowMs / 1000));
      }

      const resetTime = (window + 1) * config.windowMs;
      const remaining = Math.max(0, config.max - current);
      const allowed = current <= config.max;

      return {
        allowed,
        remaining,
        resetTime,
        totalHits: current
      };
    } catch (error) {
      console.error('Redis rate limit check failed:', error);
      // Fail open - allow request if Redis is down
      return {
        allowed: true,
        remaining: config.max,
        resetTime: Date.now() + config.windowMs,
        totalHits: 0
      };
    }
  }
}

// Create rate limiter instance
let rateLimiter: RedisRateLimiter | null = null;

// Initialize rate limiter with Redis
export const initializeRateLimiter = (redis: RedisService): void => {
  rateLimiter = new RedisRateLimiter(redis);
};

// Main rate limiting middleware
export const rateLimit = (customConfig: Partial<RateLimitConfig> = {}) => {
  const config: RateLimitConfig = { ...defaultConfig, ...customConfig };

  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      // Skip if condition is met
      if (config.skip && config.skip(req)) {
        next();
        return;
      }

      if (!rateLimiter) {
        console.warn('Rate limiter not initialized, skipping rate limiting');
        next();
        return;
      }

      // Generate rate limit key
      const key = config.keyGenerator ? config.keyGenerator(req) : getDefaultKey(req);
      
      // Check rate limit
      const result = await rateLimiter.checkLimit(key, config);

      // Set rate limit headers
      if (config.headers) {
        res.setHeader('X-RateLimit-Limit', config.max.toString());
        res.setHeader('X-RateLimit-Remaining', result.remaining.toString());
        res.setHeader('X-RateLimit-Reset', Math.ceil(result.resetTime / 1000).toString());
      }

      if (!result.allowed) {
        res.status(config.statusCode || 429).json({
          success: false,
          error: config.message || 'Rate limit exceeded',
          retryAfter: Math.ceil((result.resetTime - Date.now()) / 1000)
        });
        return;
      }

      next();
    } catch (error) {
      console.error('Rate limiting error:', error);
      // Fail open - allow request if rate limiting fails
      next();
    }
  };
};

// Default key generator
const getDefaultKey = (req: Request): string => {
  // Use IP address as the key
  const forwarded = req.headers['x-forwarded-for'];
  const ip = forwarded ? 
    (forwarded as string).split(',')[0].trim() : 
    req.socket.remoteAddress || 'unknown';
  
  return `ip:${ip}`;
};

// User-based rate limiting
export const userRateLimit = (config: Partial<RateLimitConfig> = {}) => {
  return rateLimit({
    ...config,
    keyGenerator: (req: Request) => {
      const user = (req as any).user;
      return user ? `user:${user.id}` : getDefaultKey(req);
    }
  });
};

// API key rate limiting
export const apiKeyRateLimit = (config: Partial<RateLimitConfig> = {}) => {
  return rateLimit({
    ...config,
    keyGenerator: (req: Request) => {
      const apiKey = req.headers['x-api-key'];
      return apiKey ? `api_key:${apiKey}` : getDefaultKey(req);
    }
  });
};

// Role-based rate limiting
export const roleRateLimit = (roleLimits: Record<string, Partial<RateLimitConfig>>) => {
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const user = (req as any).user;
      const role = user?.role || 'anonymous';
      
      const roleConfig = roleLimits[role] || roleLimits['anonymous'] || {};
      
      await rateLimit(roleConfig)(req, res, next);
    } catch (error) {
      next(error);
    }
  };
};

// Endpoint-specific rate limiting
export const endpointRateLimit = (endpoints: Record<string, Partial<RateLimitConfig>>) => {
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const endpoint = `${req.method}:${req.path}`;
      const endpointConfig = endpoints[endpoint] || endpoints['*'] || {};
      
      await rateLimit(endpointConfig)(req, res, next);
    } catch (error) {
      next(error);
    }
  };
};

// Stricter rate limiting for sensitive endpoints
export const strictRateLimit = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 10, // Only 10 requests per 15 minutes
  message: 'Rate limit exceeded for sensitive endpoint'
});

// Moderate rate limiting for regular endpoints
export const moderateRateLimit = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 100, // 100 requests per 15 minutes
  message: 'Rate limit exceeded'
});

// Permissive rate limiting for public endpoints
export const permissiveRateLimit = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 1000, // 1000 requests per 15 minutes
  message: 'Rate limit exceeded'
});

// Burst protection - allows short bursts but limits sustained high traffic
export const burstProtection = rateLimit({
  windowMs: 60 * 1000, // 1 minute
  max: 20, // 20 requests per minute
  skipSuccessfulRequests: true,
  message: 'Burst rate limit exceeded'
});

// Sliding window rate limiting for more accurate limiting
export const slidingWindowRateLimit = async (
  key: string,
  config: RateLimitConfig
): Promise<{ allowed: boolean; remaining: number; resetTime: number }> => {
  if (!rateLimiter) {
    return {
      allowed: true,
      remaining: config.max,
      resetTime: Date.now() + config.windowMs
    };
  }

  try {
    const now = Date.now();
    const window = Math.floor(now / config.windowMs);
    const redisKey = `sliding_rate_limit:${key}:${window}`;
    
    // Use Redis sorted set for sliding window
    const pipeline = rateLimiter.redis.client.pipeline();
    
    // Remove old entries
    pipeline.zremrangebyscore(redisKey, 0, now - config.windowMs);
    
    // Count current requests
    pipeline.zcard(redisKey);
    
    // Add current request
    pipeline.zadd(redisKey, now, now);
    
    // Set expiration
    pipeline.expire(redisKey, Math.ceil(config.windowMs / 1000));
    
    const results = await pipeline.exec();
    const currentCount = results?.[1]?.[1] || 0;
    
    const resetTime = (window + 1) * config.windowMs;
    const remaining = Math.max(0, config.max - currentCount - 1);
    const allowed = currentCount < config.max;
    
    return {
      allowed,
      remaining,
      resetTime
    };
  } catch (error) {
    console.error('Sliding window rate limit error:', error);
    // Fail open
    return {
      allowed: true,
      remaining: config.max,
      resetTime: Date.now() + config.windowMs
    };
  }
};

// Rate limiting for WebSocket connections
export const websocketRateLimit = (config: Partial<RateLimitConfig> = {}) => {
  return async (connectionKey: string): Promise<boolean> => {
    if (!rateLimiter) {
      return true;
    }

    try {
      const result = await rateLimiter.checkLimit(`ws:${connectionKey}`, {
        ...defaultConfig,
        ...config,
        max: config.max || 50 // Default 50 WebSocket messages per window
      });

      return result.allowed;
    } catch (error) {
      console.error('WebSocket rate limit error:', error);
      return true; // Fail open
    }
  };
};

// Rate limit bypass for health checks
export const healthCheckBypass = rateLimit({
  skip: (req: Request) => {
    return req.path === '/health' || req.path === '/health/detailed';
  }
});

// Rate limit bypass for metrics
export const metricsBypass = rateLimit({
  skip: (req: Request) => {
    return req.path === '/metrics';
  }
});

// Utility function to get current rate limit status
export const getRateLimitStatus = async (key: string): Promise<{
  current: number;
  limit: number;
  remaining: number;
  resetTime: number;
} | null> => {
  if (!rateLimiter) {
    return null;
  }

  try {
    const now = Date.now();
    const window = Math.floor(now / 60000); // 1 minute windows
    const redisKey = `rate_limit:${key}:${window}`;
    
    const current = await rateLimiter.redis.client.get(redisKey);
    const count = current ? parseInt(current) : 0;
    
    return {
      current: count,
      limit: defaultConfig.max,
      remaining: Math.max(0, defaultConfig.max - count),
      resetTime: (window + 1) * 60000
    };
  } catch (error) {
    console.error('Error getting rate limit status:', error);
    return null;
  }
};

// Middleware to log rate limit hits
export const logRateLimitHits = (req: Request, res: Response, next: NextFunction): void => {
  const originalSend = res.send;
  
  res.send = function(data: any) {
    if (res.statusCode === 429) {
      const key = getDefaultKey(req);
      console.warn(`Rate limit exceeded for key: ${key} - ${req.method} ${req.path}`);
    }
    
    return originalSend.call(this, data);
  };
  
  next();
};

// Export all rate limiting utilities
export const rateLimitMiddleware = {
  rateLimit,
  userRateLimit,
  apiKeyRateLimit,
  roleRateLimit,
  endpointRateLimit,
  strictRateLimit,
  moderateRateLimit,
  permissiveRateLimit,
  burstProtection,
  slidingWindowRateLimit,
  websocketRateLimit,
  healthCheckBypass,
  metricsBypass,
  getRateLimitStatus,
  logRateLimitHits
};