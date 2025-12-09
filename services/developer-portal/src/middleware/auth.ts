import { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';

export interface AuthenticatedRequest extends Request {
  user?: {
    id: string;
    email: string;
    role: string;
  };
}

// Middleware to authenticate JWT tokens
export const authenticateToken = (req: AuthenticatedRequest, res: Response, next: NextFunction): void => {
  const authHeader = req.headers['authorization'];
  const token = authHeader && authHeader.split(' ')[1]; // Bearer TOKEN

  if (!token) {
    res.status(401).json({
      success: false,
      error: 'Access token required'
    });
    return;
  }

  try {
    const jwtSecret = process.env.JWT_SECRET || 'developer-portal-secret';
    const decoded = jwt.verify(token, jwtSecret) as any;

    req.user = {
      id: decoded.userId,
      email: decoded.email,
      role: decoded.role
    };

    next();
  } catch (error) {
    res.status(403).json({
      success: false,
      error: 'Invalid or expired token'
    });
  }
};

// Middleware to check if user has admin role
export const requireAdmin = (req: AuthenticatedRequest, res: Response, next: NextFunction): void => {
  if (!req.user) {
    res.status(401).json({
      success: false,
      error: 'Authentication required'
    });
    return;
  }

  if (req.user.role !== 'admin' && req.user.role !== 'super_admin') {
    res.status(403).json({
      success: false,
      error: 'Admin access required'
    });
    return;
  }

  next();
};

// Middleware to check if user has super admin role
export const requireSuperAdmin = (req: AuthenticatedRequest, res: Response, next: NextFunction): void => {
  if (!req.user) {
    res.status(401).json({
      success: false,
      error: 'Authentication required'
    });
    return;
  }

  if (req.user.role !== 'super_admin') {
    res.status(403).json({
      success: false,
      error: 'Super admin access required'
    });
    return;
  }

  next();
};

// Middleware to check specific role
export const requireRole = (roles: string | string[]) => {
  const allowedRoles = Array.isArray(roles) ? roles : [roles];
  
  return (req: AuthenticatedRequest, res: Response, next: NextFunction): void => {
    if (!req.user) {
      res.status(401).json({
        success: false,
        error: 'Authentication required'
      });
      return;
    }

    if (!allowedRoles.includes(req.user.role)) {
      res.status(403).json({
        success: false,
        error: `Insufficient permissions. Required role: ${allowedRoles.join(' or ')}`
      });
      return;
    }

    next();
  };
};

// Middleware to validate API key for external requests
export const validateApiKey = (req: Request, res: Response, next: NextFunction): void => {
  const apiKey = req.headers['x-api-key'] as string;

  if (!apiKey) {
    res.status(401).json({
      success: false,
      error: 'API key required'
    });
    return;
  }

  // In a real implementation, you would validate the API key against your database
  // For now, we'll accept any API key that starts with 'dp_' and has sufficient length
  if (!apiKey.startsWith('dp_') || apiKey.length < 20) {
    res.status(403).json({
      success: false,
      error: 'Invalid API key'
    });
    return;
  }

  // Add API key info to request for logging
  (req as any).apiKey = apiKey;

  next();
};

// Middleware to check rate limiting based on user role
export const roleBasedRateLimit = (req: Request, res: Response, next: NextFunction): void => {
  // This would be implemented with Redis-based rate limiting
  // For now, just pass through
  next();
};

// Middleware to log API key usage
export const logApiKeyUsage = (req: Request, res: Response, next: NextFunction): void => {
  const apiKey = req.headers['x-api-key'] as string;
  
  if (apiKey) {
    // In a real implementation, you would log this to your monitoring system
    console.log(`API Key usage: ${apiKey.substring(0, 8)}... - ${req.method} ${req.path}`);
  }
  
  next();
};

// Middleware to handle optional authentication
export const optionalAuth = (req: AuthenticatedRequest, res: Response, next: NextFunction): void => {
  const authHeader = req.headers['authorization'];
  const token = authHeader && authHeader.split(' ')[1];

  if (!token) {
    // No token provided, continue without authentication
    next();
    return;
  }

  try {
    const jwtSecret = process.env.JWT_SECRET || 'developer-portal-secret';
    const decoded = jwt.verify(token, jwtSecret) as any;

    req.user = {
      id: decoded.userId,
      email: decoded.email,
      role: decoded.role
    };

    next();
  } catch (error) {
    // Invalid token, but continue without authentication
    next();
  }
};

// Middleware to check if user owns resource
export const requireOwnership = (resourceIdParam: string = 'id', ownerField: string = 'userId') => {
  return (req: AuthenticatedRequest, res: Response, next: NextFunction): void => {
    if (!req.user) {
      res.status(401).json({
        success: false,
        error: 'Authentication required'
      });
      return;
    }

    // Admin users can access any resource
    if (req.user.role === 'admin' || req.user.role === 'super_admin') {
      next();
      return;
    }

    const resourceId = req.params[resourceIdParam];
    
    // In a real implementation, you would fetch the resource and check ownership
    // For now, we'll assume the user ID in the token matches the resource owner
    // This is a simplified check - in practice you'd fetch from database
    
    if (resourceId !== req.user.id) {
      res.status(403).json({
        success: false,
        error: 'Access denied: insufficient permissions'
      });
      return;
    }

    next();
  };
};

// Middleware to validate JWT token for WebSocket connections
export const validateWebSocketToken = (token: string): any => {
  try {
    const jwtSecret = process.env.JWT_SECRET || 'developer-portal-secret';
    const decoded = jwt.verify(token, jwtSecret) as any;
    
    return {
      id: decoded.userId,
      email: decoded.email,
      role: decoded.role
    };
  } catch (error) {
    return null;
  }
};

// Middleware to check CORS origin
export const checkCorsOrigin = (req: Request, res: Response, next: NextFunction): void => {
  const allowedOrigins = process.env.ALLOWED_ORIGINS?.split(',') || [
    'http://localhost:3000',
    'https://localhost:3000'
  ];

  const origin = req.headers.origin;

  if (!origin || allowedOrigins.includes(origin)) {
    next();
  } else {
    res.status(403).json({
      success: false,
      error: 'CORS policy violation'
    });
  }
};

// Middleware to set security headers
export const securityHeaders = (req: Request, res: Response, next: NextFunction): void => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('X-XSS-Protection', '1; mode=block');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  
  // Only set HSTS header in production
  if (process.env.NODE_ENV === 'production') {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }
  
  next();
};

// Export all middleware
export const authMiddleware = {
  authenticateToken,
  requireAdmin,
  requireSuperAdmin,
  requireRole,
  validateApiKey,
  roleBasedRateLimit,
  logApiKeyUsage,
  optionalAuth,
  requireOwnership,
  validateWebSocketToken,
  checkCorsOrigin,
  securityHeaders
};