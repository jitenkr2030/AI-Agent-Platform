import { Pool } from 'pg';
import { logger } from './logger';

// Database connection pool
let pool: Pool | null = null;

export function initDatabase(): Promise<void> {
  return new Promise((resolve, reject) => {
    try {
      const dbUrl = process.env.DATABASE_URL || process.env.POSTGRES_URL;
      
      if (!dbUrl) {
        logger.warn('No database URL provided, using mock database');
        resolve();
        return;
      }

      pool = new Pool({
        connectionString: dbUrl,
        ssl: process.env.NODE_ENV === 'production' ? { rejectUnauthorized: false } : false,
        max: parseInt(process.env.DB_POOL_SIZE || '20'),
        idleTimeoutMillis: parseInt(process.env.DB_IDLE_TIMEOUT || '30000'),
        connectionTimeoutMillis: parseInt(process.env.DB_CONNECTION_TIMEOUT || '2000'),
      });

      // Test connection
      pool.query('SELECT NOW()', (err, res) => {
        if (err) {
          logger.error('Database connection failed:', err);
          reject(err);
        } else {
          logger.info('Database connected successfully');
          resolve();
        }
      });

    } catch (error) {
      logger.error('Failed to initialize database:', error);
      reject(error);
    }
  });
}

export function getDatabase(): Pool {
  if (!pool) {
    throw new Error('Database not initialized');
  }
  return pool;
}

export async function closeDatabase(): Promise<void> {
  if (pool) {
    await pool.end();
    logger.info('Database connection closed');
  }
}

// Helper function to execute queries with retry logic
export async function queryWithRetry(
  text: string, 
  params?: any[], 
  maxRetries: number = 3
): Promise<any> {
  let lastError: Error;
  
  for (let attempt = 1; attempt <= maxRetries; attempt++) {
    try {
      const client = await getDatabase().connect();
      try {
        const result = await client.query(text, params);
        return result;
      } finally {
        client.release();
      }
    } catch (error) {
      lastError = error as Error;
      logger.warn(`Database query attempt ${attempt} failed:`, error);
      
      if (attempt === maxRetries) {
        break;
      }
      
      // Wait before retry (exponential backoff)
      await new Promise(resolve => setTimeout(resolve, Math.pow(2, attempt) * 1000));
    }
  }
  
  throw lastError!;
}

// Tenant-scoped query helper
export async function executeTenantQuery(
  tenantId: string,
  text: string,
  params?: any[]
): Promise<any> {
  // In production, this would use RLS (Row Level Security) or include tenant ID in query
  const tenantParams = params ? [...params, tenantId] : [tenantId];
  return queryWithRetry(text, tenantParams);
}

// Transaction helper
export async function withTransaction<T>(
  callback: (client: any) => Promise<T>
): Promise<T> {
  const client = await getDatabase().connect();
  
  try {
    await client.query('BEGIN');
    const result = await callback(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}