import { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import { AuthService, AuthUser } from '../services/auth';
import { Logger } from '../utils/logger';

export interface AuthenticatedRequest extends Request {
  user?: AuthUser;
}

export const authMiddleware = async (
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const logger = new Logger('AuthMiddleware');
    
    // Get token from header
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      res.status(401).json({
        success: false,
        error: 'Access token required',
        code: 'MISSING_TOKEN'
      });
      return;
    }

    const token = authHeader.substring(7); // Remove 'Bearer ' prefix

    // Validate token
    const authService = AuthService.getInstance();
    const user = await authService.validateToken(token);

    if (!user) {
      res.status(401).json({
        success: false,
        error: 'Invalid or expired token',
        code: 'INVALID_TOKEN'
      });
      return;
    }

    // Add user to request
    req.user = user;

    logger.debug('User authenticated', {
      userId: user.id,
      email: user.email,
      role: user.role
    });

    next();
  } catch (error) {
    const logger = new Logger('AuthMiddleware');
    logger.error('Authentication middleware error', error);
    
    res.status(500).json({
      success: false,
      error: 'Authentication error',
      code: 'AUTH_ERROR'
    });
  }
};

// Role-based authorization middleware
export const requireRole = (roles: string | string[]) => {
  const allowedRoles = Array.isArray(roles) ? roles : [roles];
  
  return (req: AuthenticatedRequest, res: Response, next: NextFunction): void => {
    if (!req.user) {
      res.status(401).json({
        success: false,
        error: 'Authentication required',
        code: 'AUTH_REQUIRED'
      });
      return;
    }

    if (!allowedRoles.includes(req.user.role)) {
      res.status(403).json({
        success: false,
        error: 'Insufficient permissions',
        code: 'INSUFFICIENT_PERMISSIONS',
        required: allowedRoles,
        current: req.user.role
      });
      return;
    }

    next();
  };
};

// Admin-only middleware
export const requireAdmin = requireRole(['admin']);

// Super admin middleware
export const requireSuperAdmin = requireRole(['super_admin']);

// Optional authentication middleware (doesn't fail if no token)
export const optionalAuth = async (
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      // No token provided, continue without user
      return next();
    }

    const token = authHeader.substring(7);
    const authService = AuthService.getInstance();
    const user = await authService.validateToken(token);

    if (user) {
      req.user = user;
    }

    next();
  } catch (error) {
    // If token validation fails, continue without user
    const logger = new Logger('OptionalAuth');
    logger.debug('Optional auth failed, continuing without user', {
      error: error instanceof Error ? error.message : error
    });
    next();
  }
};