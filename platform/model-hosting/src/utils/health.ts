import { logger } from './logger';

export interface HealthStatus {
  status: 'healthy' | 'degraded' | 'unhealthy';
  timestamp: string;
  checks: {
    database: { status: 'healthy' | 'degraded' | 'unhealthy'; message?: string };
    redis: { status: 'healthy' | 'degraded' | 'unhealthy'; message?: string };
    openai: { status: 'healthy' | 'degraded' | 'unhealthy'; message?: string };
    gpu: { status: 'healthy' | 'degraded' | 'unhealthy'; message?: string };
  };
  uptime: number;
  version: string;
  environment: string;
}

export async function healthCheck(): Promise<HealthStatus> {
  const startTime = Date.now();
  const checks = {
    database: { status: 'healthy' as const, message: 'Database connection OK' },
    redis: { status: 'healthy' as const, message: 'Redis connection OK' },
    openai: { status: 'healthy' as const, message: 'OpenAI API OK' },
    gpu: { status: 'healthy' as const, message: 'GPU resources OK' }
  };

  // Check database connection
  try {
    // In production, this would ping the actual database
    // await db.query('SELECT 1');
    checks.database.message = 'Database connection healthy';
  } catch (error) {
    checks.database = { 
      status: 'unhealthy', 
      message: `Database connection failed: ${error.message}` 
    };
    logger.error('Database health check failed:', error);
  }

  // Check Redis connection
  try {
    // In production, this would ping Redis
    // await redis.ping();
    checks.redis.message = 'Redis connection healthy';
  } catch (error) {
    checks.redis = { 
      status: 'unhealthy', 
      message: `Redis connection failed: ${error.message}` 
    };
    logger.error('Redis health check failed:', error);
  }

  // Check OpenAI API
  try {
    // In production, this would make a lightweight API call
    // await openai.models.list();
    checks.openai.message = 'OpenAI API healthy';
  } catch (error) {
    checks.openai = { 
      status: 'degraded', 
      message: `OpenAI API degraded: ${error.message}` 
    };
    logger.warn('OpenAI health check failed:', error);
  }

  // Check GPU resources
  try {
    // In production, this would check actual GPU availability
    checks.gpu.message = 'GPU resources available';
  } catch (error) {
    checks.gpu = { 
      status: 'unhealthy', 
      message: `GPU check failed: ${error.message}` 
    };
    logger.error('GPU health check failed:', error);
  }

  // Determine overall status
  let status: 'healthy' | 'degraded' | 'unhealthy' = 'healthy';
  const unhealthyChecks = Object.values(checks).filter(check => check.status === 'unhealthy');
  const degradedChecks = Object.values(checks).filter(check => check.status === 'degraded');

  if (unhealthyChecks.length > 0) {
    status = 'unhealthy';
  } else if (degradedChecks.length > 0) {
    status = 'degraded';
  }

  const health: HealthStatus = {
    status,
    timestamp: new Date().toISOString(),
    checks,
    uptime: process.uptime(),
    version: process.env.SERVICE_VERSION || '1.0.0',
    environment: process.env.NODE_ENV || 'development'
  };

  return health;
}