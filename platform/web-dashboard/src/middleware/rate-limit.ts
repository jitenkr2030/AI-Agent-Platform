import { Request, Response, NextFunction } from 'express';
import { RateLimiterRedis } from 'rate-limiter-flexible';
import { RedisService } from '../services/redis';
import { Logger } from '../utils/logger';

export interface RateLimitConfig {
  points: number; // Number of requests
  duration: number; // Per duration seconds
  keyPrefix: string;
  blockDuration?: number; // Block duration in seconds
}

// Default rate limits
const DEFAULT_RATE_LIMITS: Record<string, RateLimitConfig> = {
  // General API rate limit
  default: {
    points: 100,
    duration: 60, // 1 minute
    keyPrefix: 'rl:default',
    blockDuration: 60
  },
  
  // Authentication endpoints
  auth: {
    points: 5,
    duration: 60, // 1 minute
    keyPrefix: 'rl:auth',
    blockDuration: 300 // 5 minutes
  },
  
  // Admin endpoints
  admin: {
    points: 1000,
    duration: 60, // 1 minute
    keyPrefix: 'rl:admin',
    blockDuration: 60
  },
  
  // Heavy operations
  heavy: {
    points: 10,
    duration: 300, // 5 minutes
    keyPrefix: 'rl:heavy',
    blockDuration: 600 // 10 minutes
  },
  
  // Monitoring endpoints
  monitoring: {
    points: 60,
    duration: 60, // 1 minute
    keyPrefix: 'rl:monitoring',
    blockDuration: 60
  },
  
  // Real-time updates
  realtime: {
    points: 1000,
    duration: 60, // 1 minute
    keyPrefix: 'rl:realtime',
    blockDuration: 60
  }
};

class RateLimitManager {
  private limiters: Map<string, RateLimiterRedis> = new Map();
  private redis: RedisService;
  private logger: Logger;

  constructor() {
    this.redis = RedisService.getInstance();
    this.logger = new Logger('RateLimitManager');
    this.initializeLimiters();
  }

  private initializeLimiters(): void {
    Object.entries(DEFAULT_RATE_LIMITS).forEach(([name, config]) => {
      const limiter = new RateLimiterRedis({
        storeClient: this.redis.client,
        keyPrefix: config.keyPrefix,
        points: config.points,
        duration: config.duration,
        blockDuration: config.blockDuration || config.duration,
        execEvenly: true
      });

      this.limiters.set(name, limiter);
      this.logger.debug('Rate limiter initialized', { name, config });
    });
  }

  public getLimiter(name: string): RateLimiterRedis {
    const limiter = this.limiters.get(name);
    if (!limiter) {
      throw new Error(`Rate limiter '${name}' not found`);
    }
    return limiter;
  }

  public async checkLimit(key: string, limiterName: string): Promise<{
    allowed: boolean;
    remaining: number;
    resetTime: number;
    total: number;
  }> {
    try {
      const limiter = this.getLimiter(limiterName);
      const result = await limiter.consume(key);
      
      return {
        allowed: true,
        remaining: result.remainingPoints,
        resetTime: Date.now() + (result.msBeforeNext || 0),
        total: result.totalHits
      };
    } catch (rateLimiterRes) {
      return {
        allowed: false,
        remaining: 0,
        resetTime: Date.now() + rateLimiterRes.msBeforeNext,
        total: rateLimiterRes.totalHits
      };
    }
  }
}

const rateLimitManager = new RateLimitManager();

// Generate unique key for rate limiting
const generateRateLimitKey = (req: Request, limiterName: string): string => {
  const userId = (req as any).user?.id;
  const ip = req.ip || req.connection.remoteAddress || 'unknown';
  
  if (userId) {
    return `${limiterName}:user:${userId}`;
  } else {
    return `${limiterName}:ip:${ip}`;
  }
};

// Rate limiting middleware factory
export const createRateLimitMiddleware = (limiterName: string) => {
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const key = generateRateLimitKey(req, limiterName);
      const result = await rateLimitManager.checkLimit(key, limiterName);

      // Add rate limit headers
      res.set({
        'X-RateLimit-Limit': result.total.toString(),
        'X-RateLimit-Remaining': result.remaining.toString(),
        'X-RateLimit-Reset': Math.ceil(result.resetTime / 1000).toString()
      });

      if (!result.allowed) {
        const retryAfter = Math.ceil(result.resetTime / 1000);
        
        res.status(429).json({
          success: false,
          error: 'Rate limit exceeded',
          code: 'RATE_LIMIT_EXCEEDED',
          retryAfter,
          limit: result.total,
          remaining: result.remaining
        });
        return;
      }

      next();
    } catch (error) {
      const logger = new Logger('RateLimitMiddleware');
      logger.error('Rate limiting error', {
        limiterName,
        error: error instanceof Error ? error.message : error
      });
      
      // Fail open - allow request if rate limiting fails
      next();
    }
  };
};

// Specific middleware instances
export const defaultRateLimit = createRateLimitMiddleware('default');
export const authRateLimit = createRateLimitMiddleware('auth');
export const adminRateLimit = createRateLimitMiddleware('admin');
export const heavyOperationRateLimit = createRateLimitMiddleware('heavy');
export const monitoringRateLimit = createRateLimitMiddleware('monitoring');
export const realtimeRateLimit = createRateLimitMiddleware('realtime');

// Dynamic rate limiting based on user role
export const dynamicRateLimit = (req: Request, res: Response, next: NextFunction): void => {
  const user = (req as any).user;
  
  let limiterName = 'default';
  
  if (user) {
    // Higher limits for admins
    if (user.role === 'admin' || user.role === 'super_admin') {
      limiterName = 'admin';
    }
    // Lower limits for users with high activity
    else if (user.role === 'user') {
      limiterName = 'default';
    }
  } else {
    // Unauthenticated users get stricter limits
    limiterName = 'default';
  }

  createRateLimitMiddleware(limiterName)(req, res, next);
};

// Burst protection middleware
export const burstProtection = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const redis = RedisService.getInstance();
    const key = `burst:${req.ip || 'unknown'}`;
    
    // Allow 3 requests burst, then apply rate limiting
    const result = await redis.incrementRateLimit(key, 1000, 3);
    
    if (!result.allowed) {
      res.status(429).json({
        success: false,
        error: 'Too many requests in a short time',
        code: 'BURST_PROTECTION',
        retryAfter: Math.ceil((result.resetTime - Date.now()) / 1000)
      });
      return;
    }

    next();
  } catch (error) {
    const logger = new Logger('BurstProtection');
    logger.error('Burst protection error', error);
    
    // Fail open
    next();
  }
};

// Endpoint-specific rate limiting
export const endpointRateLimit = (config: Partial<RateLimitConfig>) => {
  const limiter = new RateLimiterRedis({
    storeClient: rateLimitManager['redis'].client,
    keyPrefix: config.keyPrefix || 'rl:custom',
    points: config.points || 100,
    duration: config.duration || 60,
    blockDuration: config.blockDuration || config.duration || 60,
    execEvenly: true
  });

  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const key = generateRateLimitKey(req, 'custom');
      await limiter.consume(key);
      next();
    } catch (rateLimiterRes) {
      res.status(429).json({
        success: false,
        error: 'Rate limit exceeded for this endpoint',
        code: 'ENDPOINT_RATE_LIMIT',
        retryAfter: Math.ceil(rateLimiterRes.msBeforeNext / 1000)
      });
    }
  };
};

// Rate limit bypass for health checks
export const healthCheckRateLimit = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  // Health checks bypass rate limiting
  if (req.path === '/health' || req.path.startsWith('/api/health')) {
    return next();
  }
  
  defaultRateLimit(req, res, next);
};