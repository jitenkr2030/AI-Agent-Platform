import rateLimit from 'express-rate-limit';
import { Request, Response } from 'express';

// Basic rate limiter
export const rateLimiter = rateLimit({
  windowMs: parseInt(process.env.RATE_LIMIT_WINDOW_MS || '900000'), // 15 minutes
  max: parseInt(process.env.RATE_LIMIT_MAX_REQUESTS || '100'), // limit each IP to 100 requests per windowMs
  message: {
    success: false,
    error: {
      code: 'RATE_LIMIT_EXCEEDED',
      message: 'Too many requests from this IP, please try again later'
    }
  },
  standardHeaders: true, // Return rate limit info in the `RateLimit-*` headers
  legacyHeaders: false, // Disable the `X-RateLimit-*` headers
  keyGenerator: (req: Request) => {
    // Use tenant ID if available, otherwise IP
    return req.tenantId || req.ip;
  },
  handler: (req: Request, res: Response) => {
    res.status(429).json({
      success: false,
      error: {
        code: 'RATE_LIMIT_EXCEEDED',
        message: 'Too many requests, please try again later'
      }
    });
  }
});

// Stricter rate limiter for inference endpoints
export const inferenceRateLimiter = rateLimit({
  windowMs: parseInt(process.env.INFERENCE_RATE_LIMIT_WINDOW_MS || '60000'), // 1 minute
  max: parseInt(process.env.INFERENCE_RATE_LIMIT_MAX_REQUESTS || '10'), // limit each IP to 10 inference requests per minute
  message: {
    success: false,
    error: {
      code: 'INFERENCE_RATE_LIMIT_EXCEEDED',
      message: 'Too many inference requests, please try again later'
    }
  },
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req: Request) => {
    return req.user?.id || req.tenantId || req.ip;
  },
  handler: (req: Request, res: Response) => {
    res.status(429).json({
      success: false,
      error: {
        code: 'INFERENCE_RATE_LIMIT_EXCEEDED',
        message: 'Too many inference requests, please try again later'
      }
    });
  }
});

// Rate limiter for model creation/modification
export const modelManagementRateLimiter = rateLimit({
  windowMs: parseInt(process.env.MODEL_MGMT_RATE_LIMIT_WINDOW_MS || '300000'), // 5 minutes
  max: parseInt(process.env.MODEL_MGMT_RATE_LIMIT_MAX_REQUESTS || '5'), // limit each user to 5 model management requests per 5 minutes
  message: {
    success: false,
    error: {
      code: 'MODEL_MGMT_RATE_LIMIT_EXCEEDED',
      message: 'Too many model management requests, please try again later'
    }
  },
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req: Request) => {
    return req.user?.id || req.tenantId || req.ip;
  },
  handler: (req: Request, res: Response) => {
    res.status(429).json({
      success: false,
      error: {
        code: 'MODEL_MGMT_RATE_LIMIT_EXCEEDED',
        message: 'Too many model management requests, please try again later'
      }
    });
  }
});

// Burst protection for high-frequency requests
export const burstProtection = rateLimit({
  windowMs: 1000, // 1 second
  max: 20, // limit each IP to 20 requests per second
  skipFailedRequests: true,
  message: {
    success: false,
    error: {
      code: 'BURST_PROTECTION',
      message: 'Request rate too high, please slow down'
    }
  },
  keyGenerator: (req: Request) => {
    return req.ip;
  }
});