import { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import { ApiService } from '../services/database';
import { RedisService } from '../services/redis';

export interface AuthenticatedRequest extends Request {
  user?: {
    id: string;
    email: string;
    role: 'admin' | 'service';
    serviceId?: string;
  };
  apiKey?: string;
}

export class AuthMiddleware {
  constructor(
    private redis: RedisService,
    private jwtSecret: string
  ) {}

  /**
   * Validate JWT token
   */
  async validateJWT(req: AuthenticatedRequest, res: Response, next: NextFunction): Promise<void> {
    try {
      const token = this.extractToken(req);
      if (!token) {
        res.status(401).json({ error: 'No token provided' });
        return;
      }

      const decoded = jwt.verify(token, this.jwtSecret) as any;
      req.user = {
        id: decoded.id,
        email: decoded.email,
        role: decoded.role,
        serviceId: decoded.serviceId
      };

      next();
    } catch (error) {
      res.status(401).json({ error: 'Invalid token' });
    }
  }

  /**
   * Validate API key
   */
  async validateApiKey(req: AuthenticatedRequest, res: Response, next: NextFunction): Promise<void> {
    try {
      const apiKey = req.headers['x-api-key'] as string;
      if (!apiKey) {
        res.status(401).json({ error: 'API key required' });
        return;
      }

      // Check if API key is cached
      const cachedUser = await this.redis.get(`api_key:${apiKey}`);
      if (cachedUser) {
        req.user = JSON.parse(cachedUser);
        next();
        return;
      }

      // Validate API key against database
      const serviceInstance = await ApiService.findOne({ apiKey, isActive: true });
      if (!serviceInstance) {
        res.status(401).json({ error: 'Invalid API key' });
        return;
      }

      req.user = {
        id: serviceInstance._id.toString(),
        email: serviceInstance.name,
        role: 'service',
        serviceId: serviceInstance._id.toString()
      };

      req.apiKey = apiKey;

      // Cache the validation result
      await this.redis.set(`api_key:${apiKey}`, JSON.stringify(req.user), 'EX', 3600);

      next();
    } catch (error) {
      res.status(401).json({ error: 'Invalid API key' });
    }
  }

  /**
   * Check if user has required role
   */
  requireRole(roles: string[]) {
    return (req: AuthenticatedRequest, res: Response, next: NextFunction): void => {
      if (!req.user) {
        res.status(401).json({ error: 'Authentication required' });
        return;
      }

      if (!roles.includes(req.user.role)) {
        res.status(403).json({ error: 'Insufficient permissions' });
        return;
      }

      next();
    };
  }

  /**
   * Check if user can access specific service
   */
  requireServiceAccess() {
    return async (req: AuthenticatedRequest, res: Response, next: NextFunction): Promise<void> => {
      try {
        if (!req.user) {
          res.status(401).json({ error: 'Authentication required' });
          return;
        }

        const serviceId = req.params.serviceId || req.body.serviceId || req.query.serviceId;
        if (!serviceId) {
          res.status(400).json({ error: 'Service ID required' });
          return;
        }

        // Service can access itself, admin can access all
        if (req.user.role === 'admin' || req.user.serviceId === serviceId) {
          next();
          return;
        }

        res.status(403).json({ error: 'Access denied to this service' });
      } catch (error) {
        res.status(500).json({ error: 'Authorization check failed' });
      }
    };
  }

  /**
   * Optional authentication - doesn't fail if no token
   */
  async optionalAuth(req: AuthenticatedRequest, res: Response, next: NextFunction): Promise<void> {
    try {
      const token = this.extractToken(req);
      if (!token) {
        next();
        return;
      }

      const decoded = jwt.verify(token, this.jwtSecret) as any;
      req.user = {
        id: decoded.id,
        email: decoded.email,
        role: decoded.role,
        serviceId: decoded.serviceId
      };

      next();
    } catch (error) {
      // Continue without authentication
      next();
    }
  }

  /**
   * Extract token from request headers
   */
  private extractToken(req: Request): string | null {
    const authHeader = req.headers.authorization;
    if (authHeader && authHeader.startsWith('Bearer ')) {
      return authHeader.substring(7);
    }
    return null;
  }

  /**
   * Generate JWT token
   */
  generateToken(payload: any): string {
    return jwt.sign(payload, this.jwtSecret, { expiresIn: '24h' });
  }

  /**
   * Generate API key
   */
  generateApiKey(): string {
    const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
    let result = '';
    for (let i = 0; i < 32; i++) {
      result += chars.charAt(Math.floor(Math.random() * chars.length));
    }
    return result;
  }
}