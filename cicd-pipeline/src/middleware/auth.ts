import { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import bcrypt from 'bcryptjs';

export interface AuthenticatedRequest extends Request {
  user?: {
    id: string;
    email: string;
    role: 'admin' | 'user' | 'viewer';
    permissions: string[];
    pipelines?: string[];
    teamId?: string;
  };
}

export interface JWTPayload {
  id: string;
  email: string;
  role: 'admin' | 'user' | 'viewer';
  permissions: string[];
  pipelines?: string[];
  teamId?: string;
  iat?: number;
  exp?: number;
}

export class AuthMiddleware {
  constructor(private jwtSecret: string) {}

  /**
   * Validate JWT token
   */
  public validateJWT(req: AuthenticatedRequest, res: Response, next: NextFunction): void {
    try {
      const token = this.extractToken(req);
      if (!token) {
        res.status(401).json({ 
          error: 'Authentication required',
          code: 'NO_TOKEN'
        });
        return;
      }

      const decoded = jwt.verify(token, this.jwtSecret) as JWTPayload;
      req.user = {
        id: decoded.id,
        email: decoded.email,
        role: decoded.role,
        permissions: decoded.permissions || [],
        pipelines: decoded.pipelines,
        teamId: decoded.teamId
      };

      next();
    } catch (error) {
      if (error instanceof jwt.JsonWebTokenError) {
        res.status(401).json({ 
          error: 'Invalid token',
          code: 'INVALID_TOKEN'
        });
      } else if (error instanceof jwt.TokenExpiredError) {
        res.status(401).json({ 
          error: 'Token expired',
          code: 'TOKEN_EXPIRED'
        });
      } else {
        res.status(500).json({ 
          error: 'Authentication failed',
          code: 'AUTH_ERROR'
        });
      }
    }
  }

  /**
   * Optional authentication - doesn't fail if no token
   */
  public optionalAuth(req: AuthenticatedRequest, res: Response, next: NextFunction): void {
    try {
      const token = this.extractToken(req);
      if (!token) {
        next();
        return;
      }

      const decoded = jwt.verify(token, this.jwtSecret) as JWTPayload;
      req.user = {
        id: decoded.id,
        email: decoded.email,
        role: decoded.role,
        permissions: decoded.permissions || [],
        pipelines: decoded.pipelines,
        teamId: decoded.teamId
      };

      next();
    } catch (error) {
      // Continue without authentication
      next();
    }
  }

  /**
   * Check if user has required role
   */
  public requireRole(roles: string[]) {
    return (req: AuthenticatedRequest, res: Response, next: NextFunction): void => {
      if (!req.user) {
        res.status(401).json({ 
          error: 'Authentication required',
          code: 'NO_AUTH'
        });
        return;
      }

      if (!roles.includes(req.user.role)) {
        res.status(403).json({ 
          error: 'Insufficient permissions',
          code: 'INSUFFICIENT_ROLE',
          required: roles,
          current: req.user.role
        });
        return;
      }

      next();
    };
  }

  /**
   * Check if user has required permission
   */
  public requirePermission(permission: string) {
    return (req: AuthenticatedRequest, res: Response, next: NextFunction): void => {
      if (!req.user) {
        res.status(401).json({ 
          error: 'Authentication required',
          code: 'NO_AUTH'
        });
        return;
      }

      if (!req.user.permissions.includes(permission) && req.user.role !== 'admin') {
        res.status(403).json({ 
          error: 'Insufficient permissions',
          code: 'INSUFFICIENT_PERMISSION',
          required: permission
        });
        return;
      }

      next();
    };
  }

  /**
   * Check if user can access specific pipeline
   */
  public requirePipelineAccess() {
    return (req: AuthenticatedRequest, res: Response, next: NextFunction): void => {
      if (!req.user) {
        res.status(401).json({ 
          error: 'Authentication required',
          code: 'NO_AUTH'
        });
        return;
      }

      const pipelineId = req.params.pipelineId || req.params.id || req.body.pipelineId;
      if (!pipelineId) {
        res.status(400).json({ 
          error: 'Pipeline ID required',
          code: 'NO_PIPELINE_ID'
        });
        return;
      }

      // Admin can access all pipelines
      if (req.user.role === 'admin') {
        next();
        return;
      }

      // Check if user has access to this pipeline
      if (req.user.pipelines && req.user.pipelines.includes(pipelineId)) {
        next();
        return;
      }

      res.status(403).json({ 
        error: 'Access denied to this pipeline',
        code: 'PIPELINE_ACCESS_DENIED'
      });
    };
  }

  /**
   * Check if user can access specific job
   */
  public requireJobAccess() {
    return async (req: AuthenticatedRequest, res: Response, next: NextFunction): Promise<void> => {
      if (!req.user) {
        res.status(401).json({ 
          error: 'Authentication required',
          code: 'NO_AUTH'
        });
        return;
      }

      const jobId = req.params.jobId || req.params.id;
      if (!jobId) {
        res.status(400).json({ 
          error: 'Job ID required',
          code: 'NO_JOB_ID'
        });
        return;
      }

      try {
        // Import here to avoid circular dependency
        const { Job } = await import('../services/database');
        const job = await Job.findById(jobId);
        
        if (!job) {
          res.status(404).json({ 
            error: 'Job not found',
            code: 'JOB_NOT_FOUND'
          });
          return;
        }

        // Admin can access all jobs
        if (req.user.role === 'admin') {
          next();
          return;
        }

        // Check pipeline access
        if (req.user.pipelines && req.user.pipelines.includes(job.pipelineId.toString())) {
          next();
          return;
        }

        res.status(403).json({ 
          error: 'Access denied to this job',
          code: 'JOB_ACCESS_DENIED'
        });
      } catch (error) {
        res.status(500).json({ 
          error: 'Failed to verify job access',
          code: 'ACCESS_VERIFICATION_ERROR'
        });
      }
    };
  }

  /**
   * Generate JWT token
   */
  public generateToken(payload: Omit<JWTPayload, 'iat' | 'exp'>): string {
    return jwt.sign(payload, this.jwtSecret, { 
      expiresIn: process.env.JWT_EXPIRES_IN || '24h',
      issuer: 'ai-agent-cicd',
      audience: 'ai-agent-users'
    });
  }

  /**
   * Generate refresh token
   */
  public generateRefreshToken(payload: Omit<JWTPayload, 'iat' | 'exp'>): string {
    return jwt.sign(payload, this.jwtSecret, { 
      expiresIn: '7d',
      issuer: 'ai-agent-cicd',
      audience: 'ai-agent-users'
    });
  }

  /**
   * Verify refresh token
   */
  public verifyRefreshToken(token: string): JWTPayload | null {
    try {
      return jwt.verify(token, this.jwtSecret) as JWTPayload;
    } catch {
      return null;
    }
  }

  /**
   * Hash password
   */
  public async hashPassword(password: string): Promise<string> {
    const saltRounds = parseInt(process.env.BCRYPT_ROUNDS || '12');
    return await bcrypt.hash(password, saltRounds);
  }

  /**
   * Verify password
   */
  public async verifyPassword(password: string, hash: string): Promise<boolean> {
    return await bcrypt.compare(password, hash);
  }

  /**
   * Extract token from request headers
   */
  private extractToken(req: Request): string | null {
    const authHeader = req.headers.authorization;
    if (authHeader && authHeader.startsWith('Bearer ')) {
      return authHeader.substring(7);
    }
    
    // Also check for token in query params (for WebSocket connections)
    const queryToken = (req.query.token as string);
    if (queryToken) {
      return queryToken;
    }
    
    return null;
  }

  /**
   * Create user session data
   */
  public createSessionData(user: any): JWTPayload {
    return {
      id: user._id.toString(),
      email: user.email,
      role: user.role || 'user',
      permissions: user.permissions || [],
      pipelines: user.pipelines || [],
      teamId: user.teamId
    };
  }

  /**
   * Get default permissions for role
   */
  public getDefaultPermissions(role: 'admin' | 'user' | 'viewer'): string[] {
    switch (role) {
      case 'admin':
        return [
          'pipeline:read',
          'pipeline:create',
          'pipeline:update',
          'pipeline:delete',
          'pipeline:trigger',
          'job:read',
          'job:create',
          'job:cancel',
          'job:retry',
          'repository:read',
          'repository:create',
          'repository:update',
          'repository:delete',
          'deployment:read',
          'deployment:create',
          'deployment:rollback',
          'user:read',
          'user:create',
          'user:update',
          'user:delete',
          'system:admin'
        ];
      case 'user':
        return [
          'pipeline:read',
          'pipeline:trigger',
          'job:read',
          'job:create',
          'job:cancel',
          'job:retry',
          'repository:read',
          'deployment:read'
        ];
      case 'viewer':
        return [
          'pipeline:read',
          'job:read',
          'repository:read',
          'deployment:read'
        ];
      default:
        return [];
    }
  }

  /**
   * Validate API key (for service-to-service auth)
   */
  public validateApiKey(req: Request): boolean {
    const apiKey = req.headers['x-api-key'] as string;
    if (!apiKey) {
      return false;
    }

    // In production, validate against database or secure storage
    const validApiKeys = (process.env.VALID_API_KEYS || '').split(',');
    return validApiKeys.includes(apiKey);
  }

  /**
   * Rate limiting for authentication endpoints
   */
  public getAuthRateLimitConfig() {
    return {
      windowMs: 15 * 60 * 1000, // 15 minutes
      max: 5, // 5 attempts per window
      message: 'Too many authentication attempts',
      standardHeaders: true,
      legacyHeaders: false,
      keyGenerator: (req: Request) => {
        return req.ip || req.connection.remoteAddress || 'unknown';
      }
    };
  }
}

export const authMiddleware = new AuthMiddleware(
  process.env.JWT_SECRET || 'your-super-secret-jwt-key'
);

export default authMiddleware;