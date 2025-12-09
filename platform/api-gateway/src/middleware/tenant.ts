import { Request, Response, NextFunction } from 'express';
import { Pool } from 'pg';
import { v4 as uuidv4 } from 'uuid';

interface AuthenticatedRequest extends Request {
  user?: {
    id: string;
    tenantId: string;
  };
}

class TenantContext {
  private static instance: TenantContext;
  private pool: Pool;

  private constructor() {
    this.pool = new Pool({
      connectionString: process.env.DATABASE_URL,
      ssl: process.env.NODE_ENV === 'production' ? { rejectUnauthorized: false } : false,
      max: 20,
      idleTimeoutMillis: 30000,
      connectionTimeoutMillis: 2000,
    });
  }

  public static getInstance(): TenantContext {
    if (!TenantContext.instance) {
      TenantContext.instance = new TenantContext();
    }
    return TenantContext.instance;
  }

  public getPool(): Pool {
    return this.pool;
  }
}

export const tenantIsolation = async (
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    if (!req.user?.tenantId) {
      res.status(401).json({
        error: 'Unauthorized',
        message: 'Tenant context required',
        requestId: req.id
      });
      return;
    }

    const tenantId = req.user.tenantId;
    
    // Set tenant context for the current request
    // This will be used by the database connection
    const tenantContext = TenantContext.getInstance();
    
    // In a production implementation, you would:
    // 1. Create a connection per tenant
    // 2. Set the tenant context in the database
    // 3. Use RLS policies to enforce isolation
    
    // For now, we'll set a header that downstream services can use
    res.setHeader('X-Tenant-ID', tenantId);
    
    // Set the tenant context in the request for downstream use
    (req as any).tenantContext = {
      tenantId,
      requestId: req.id,
      userId: req.user.id
    };

    next();
  } catch (error) {
    res.status(500).json({
      error: 'Internal Server Error',
      message: 'Failed to establish tenant context',
      requestId: req.id
    });
  }
};

export const validateTenant = async (
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const tenantContext = TenantContext.getInstance();
    const tenantId = req.headers['x-tenant-id'] as string || req.user?.tenantId;

    if (!tenantId) {
      res.status(400).json({
        error: 'Bad Request',
        message: 'Tenant ID required',
        requestId: req.id
      });
      return;
    }

    // Validate tenant exists and is active
    const client = tenantContext.getPool();
    const result = await client.query(
      'SELECT id, status FROM tenants WHERE id = $1 AND status = $2',
      [tenantId, 'ACTIVE']
    );

    if (result.rows.length === 0) {
      res.status(404).json({
        error: 'Tenant Not Found',
        message: 'Tenant does not exist or is inactive',
        requestId: req.id
      });
      return;
    }

    next();
  } catch (error) {
    res.status(500).json({
      error: 'Internal Server Error',
      message: 'Failed to validate tenant',
      requestId: req.id
    });
  }
};

export const getTenantConnection = async (tenantId: string): Promise<any> => {
  const tenantContext = TenantContext.getInstance();
  
  // In production, this would create a connection specific to the tenant
  // For now, return the general connection pool
  return tenantContext.getPool();
};

export const setTenantContext = (tenantId: string) => {
  // Set the tenant context for the current database session
  // This would be used in RLS policies
  return `SET app.current_tenant_id = '${tenantId}'`;
};