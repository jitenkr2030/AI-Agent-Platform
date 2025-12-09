import { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import { User, Workspace } from '@ai-agent-platform/shared';

interface AuthenticatedRequest extends Request {
  user?: User;
  workspace?: Workspace;
}

interface JWTPayload {
  userId: string;
  tenantId: string;
  workspaceId: string;
  role: string;
  exp: number;
}

const JWT_SECRET = process.env.JWT_SECRET || 'your-super-secret-jwt-key-change-in-production';

export const authenticateToken = async (
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const authHeader = req.headers.authorization;
    const token = authHeader && authHeader.split(' ')[1]; // Bearer TOKEN

    if (!token) {
      res.status(401).json({
        error: 'Unauthorized',
        message: 'Access token required',
        requestId: req.id
      });
      return;
    }

    const decoded = jwt.verify(token, JWT_SECRET) as JWTPayload;
    
    // Check token expiration
    if (decoded.exp < Date.now() / 1000) {
      res.status(401).json({
        error: 'Unauthorized',
        message: 'Token expired',
        requestId: req.id
      });
      return;
    }

    // In a real implementation, fetch user and workspace from database
    // For now, we'll use the decoded payload
    req.user = {
      id: decoded.userId,
      tenantId: decoded.tenantId,
      email: decoded.email || '',
      name: decoded.name || '',
      role: decoded.role as any,
      status: 'ACTIVE',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    };

    next();
  } catch (error) {
    res.status(403).json({
      error: 'Forbidden',
      message: 'Invalid token',
      requestId: req.id
    });
  }
};

export const requireRole = (roles: string[]) => {
  return (req: AuthenticatedRequest, res: Response, next: NextFunction): void => {
    if (!req.user) {
      res.status(401).json({
        error: 'Unauthorized',
        message: 'Authentication required',
        requestId: req.id
      });
      return;
    }

    if (!roles.includes(req.user.role)) {
      res.status(403).json({
        error: 'Forbidden',
        message: 'Insufficient permissions',
        requestId: req.id
      });
      return;
    }

    next();
  };
};

export const requireWorkspaceAccess = async (
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const workspaceId = req.params.workspaceId || req.body.workspaceId || req.query.workspaceId;
    
    if (!workspaceId) {
      res.status(400).json({
        error: 'Bad Request',
        message: 'Workspace ID required',
        requestId: req.id
      });
      return;
    }

    // In a real implementation, check if user has access to workspace
    // For now, we'll set a mock workspace
    req.workspace = {
      id: workspaceId,
      tenantId: req.user?.tenantId || '',
      name: 'Workspace',
      type: 'TEAM',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    };

    next();
  } catch (error) {
    res.status(500).json({
      error: 'Internal Server Error',
      message: 'Failed to verify workspace access',
      requestId: req.id
    });
  }
};

export const generateToken = (payload: Omit<JWTPayload, 'exp'>): string => {
  return jwt.sign(payload, JWT_SECRET, { expiresIn: '24h' });
};