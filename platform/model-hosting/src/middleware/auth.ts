import { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import { logger } from '../utils/logger';

interface AuthUser {
  id: string;
  email: string;
  role: 'user' | 'admin' | 'service';
  tenantId: string;
  permissions: string[];
}

declare global {
  namespace Express {
    interface Request {
      user?: AuthUser;
      tenantId?: string;
    }
  }
}

export function authMiddleware(req: Request, res: Response, next: NextFunction) {
  try {
    // Skip auth for public endpoints
    const publicEndpoints = ['/health', '/ready', '/metrics'];
    if (publicEndpoints.includes(req.path)) {
      return next();
    }

    // Check for API key in header
    const apiKey = req.headers['x-api-key'] as string;
    if (apiKey) {
      // Validate API key (in production, this would query a database)
      const validApiKeys = process.env.VALID_API_KEYS?.split(',') || [];
      if (validApiKeys.includes(apiKey)) {
        // Extract tenant ID from API key or use default
        const tenantId = process.env.DEFAULT_TENANT_ID || 'default';
        
        req.user = {
          id: `api-key-${apiKey}`,
          email: 'api@service.com',
          role: 'service',
          tenantId,
          permissions: ['read', 'write']
        };
        req.tenantId = tenantId;
        
        return next();
      }
    }

    // Check for JWT token
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      return res.status(401).json({
        success: false,
        error: {
          code: 'UNAUTHORIZED',
          message: 'Missing or invalid authorization header'
        }
      });
    }

    const token = authHeader.substring(7); // Remove 'Bearer ' prefix
    const jwtSecret = process.env.JWT_SECRET;
    
    if (!jwtSecret) {
      logger.error('JWT_SECRET not configured');
      return res.status(500).json({
        success: false,
        error: {
          code: 'CONFIGURATION_ERROR',
          message: 'Server configuration error'
        }
      });
    }

    try {
      const decoded = jwt.verify(token, jwtSecret) as any;
      
      req.user = {
        id: decoded.userId,
        email: decoded.email,
        role: decoded.role,
        tenantId: decoded.tenantId,
        permissions: decoded.permissions || []
      };
      
      req.tenantId = decoded.tenantId;

      // Check if token is expired
      if (decoded.exp && Date.now() >= decoded.exp * 1000) {
        return res.status(401).json({
          success: false,
          error: {
            code: 'TOKEN_EXPIRED',
            message: 'Token has expired'
          }
        });
      }

      next();

    } catch (jwtError) {
      logger.error('JWT verification failed:', jwtError);
      
      return res.status(401).json({
        success: false,
        error: {
          code: 'INVALID_TOKEN',
          message: 'Invalid or expired token'
        }
      });
    }

  } catch (error) {
    logger.error('Authentication middleware error:', error);
    
    return res.status(500).json({
      success: false,
      error: {
        code: 'AUTH_ERROR',
        message: 'Authentication failed'
      }
    });
  }
}

// Middleware to check permissions
export function requirePermission(permission: string) {
  return (req: Request, res: Response, next: NextFunction) => {
    if (!req.user) {
      return res.status(401).json({
        success: false,
        error: {
          code: 'UNAUTHORIZED',
          message: 'Authentication required'
        }
      });
    }

    if (!req.user.permissions.includes(permission) && req.user.role !== 'admin') {
      return res.status(403).json({
        success: false,
        error: {
          code: 'FORBIDDEN',
          message: `Permission '${permission}' required`
        }
      });
    }

    next();
  };
}

// Middleware to check role
export function requireRole(role: 'user' | 'admin' | 'service') {
  return (req: Request, res: Response, next: NextFunction) => {
    if (!req.user) {
      return res.status(401).json({
        success: false,
        error: {
          code: 'UNAUTHORIZED',
          message: 'Authentication required'
        }
      });
    }

    const roleHierarchy = { user: 0, service: 1, admin: 2 };
    const userRoleLevel = roleHierarchy[req.user.role];
    const requiredRoleLevel = roleHierarchy[role];

    if (userRoleLevel < requiredRoleLevel) {
      return res.status(403).json({
        success: false,
        error: {
          code: 'FORBIDDEN',
          message: `Role '${role}' or higher required`
        }
      });
    }

    next();
  };
}

// Middleware to validate tenant access
export function requireTenantAccess(req: Request, res: Response, next: NextFunction) {
  if (!req.user || !req.tenantId) {
    return res.status(401).json({
      success: false,
      error: {
        code: 'UNAUTHORIZED',
        message: 'Authentication required'
      }
    });
  }

  // Admin users can access any tenant
  if (req.user.role === 'admin') {
    return next();
  }

  // Check if user belongs to the requested tenant
  if (req.user.tenantId !== req.tenantId) {
    return res.status(403).json({
      success: false,
      error: {
        code: 'TENANT_ACCESS_DENIED',
        message: 'Access denied to tenant resources'
      }
    });
  }

  next();
}