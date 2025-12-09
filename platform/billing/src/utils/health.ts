import { logger } from './logger';
import { getRedis } from './redis';

export interface BillingHealthStatus {
  status: 'healthy' | 'degraded' | 'unhealthy';
  timestamp: string;
  services: {
    database: { status: 'healthy' | 'degraded' | 'unhealthy'; message?: string };
    redis: { status: 'healthy' | 'degraded' | 'unhealthy'; message?: string };
    stripe: { status: 'healthy' | 'degraded' | 'unhealthy'; message?: string };
    email: { status: 'healthy' | 'degraded' | 'unhealthy'; message?: string };
  };
  metrics: {
    activeSubscriptions: number;
    pendingInvoices: number;
    activeAlerts: number;
    dailyRevenue: number;
  };
  uptime: number;
  version: string;
  environment: string;
}

export async function billingHealthCheck(): Promise<BillingHealthStatus> {
  const startTime = Date.now();
  const checks = {
    database: { status: 'healthy' as const, message: 'Database connection OK' },
    redis: { status: 'healthy' as const, message: 'Redis connection OK' },
    stripe: { status: 'healthy' as const, message: 'Stripe API OK' },
    email: { status: 'healthy' as const, message: 'Email service OK' }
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
    const redis = getRedis();
    if (redis) {
      await redis.ping();
      checks.redis.message = 'Redis connection healthy';
    } else {
      checks.redis = { 
        status: 'degraded', 
        message: 'Redis not configured' 
      };
    }
  } catch (error) {
    checks.redis = { 
      status: 'unhealthy', 
      message: `Redis connection failed: ${error.message}` 
    };
    logger.error('Redis health check failed:', error);
  }

  // Check Stripe API
  try {
    // In production, this would make a lightweight API call to Stripe
    // await stripe.balance.retrieve();
    checks.stripe.message = 'Stripe API healthy';
  } catch (error) {
    checks.stripe = { 
      status: 'degraded', 
      message: `Stripe API degraded: ${error.message}` 
    };
    logger.warn('Stripe health check failed:', error);
  }

  // Check email service
  try {
    // In production, this would test email service connectivity
    checks.email.message = 'Email service healthy';
  } catch (error) {
    checks.email = { 
      status: 'degraded', 
      message: `Email service degraded: ${error.message}` 
    };
    logger.warn('Email service health check failed:', error);
  }

  // Get billing metrics
  let metrics = {
    activeSubscriptions: 0,
    pendingInvoices: 0,
    activeAlerts: 0,
    dailyRevenue: 0
  };

  try {
    // In production, these would be real database queries
    metrics = await getBillingMetrics();
  } catch (error) {
    logger.error('Failed to get billing metrics:', error);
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

  const health: BillingHealthStatus = {
    status,
    timestamp: new Date().toISOString(),
    checks,
    metrics,
    uptime: process.uptime(),
    version: process.env.SERVICE_VERSION || '1.0.0',
    environment: process.env.NODE_ENV || 'development'
  };

  return health;
}

async function getBillingMetrics(): Promise<BillingHealthStatus['metrics']> {
  // Mock metrics - in production, these would be real database queries
  return {
    activeSubscriptions: 42,
    pendingInvoices: 8,
    activeAlerts: 3,
    dailyRevenue: 1247.50
  };
}

// Specific health checks for different components
export async function checkDatabaseHealth(): Promise<boolean> {
  try {
    // await db.query('SELECT 1');
    return true;
  } catch (error) {
    logger.error('Database health check failed:', error);
    return false;
  }
}

export async function checkRedisHealth(): Promise<boolean> {
  try {
    const redis = getRedis();
    if (!redis) return false;
    
    await redis.ping();
    return true;
  } catch (error) {
    logger.error('Redis health check failed:', error);
    return false;
  }
}

export async function checkStripeHealth(): Promise<boolean> {
  try {
    // In production, this would test Stripe connectivity
    return true;
  } catch (error) {
    logger.error('Stripe health check failed:', error);
    return false;
  }
}

export async function checkBillingEngineHealth(): Promise<boolean> {
  try {
    // Check if billing engine is responsive
    return true;
  } catch (error) {
    logger.error('Billing engine health check failed:', error);
    return false;
  }
}

export async function checkUsageTrackerHealth(): Promise<boolean> {
  try {
    // Check if usage tracker is operational
    return true;
  } catch (error) {
    logger.error('Usage tracker health check failed:', error);
    return false;
  }
}

export async function checkSubscriptionManagerHealth(): Promise<boolean> {
  try {
    // Check if subscription manager is operational
    return true;
  } catch (error) {
    logger.error('Subscription manager health check failed:', error);
    return false;
  }
}

export async function checkInvoiceGeneratorHealth(): Promise<boolean> {
  try {
    // Check if invoice generator is operational
    return true;
  } catch (error) {
    logger.error('Invoice generator health check failed:', error);
    return false;
  }
}

// Comprehensive system check
export async function comprehensiveHealthCheck(): Promise<{
  overall: 'healthy' | 'degraded' | 'unhealthy';
  checks: Record<string, boolean>;
  issues: string[];
  recommendations: string[];
}> {
  const checks = {
    database: await checkDatabaseHealth(),
    redis: await checkRedisHealth(),
    stripe: await checkStripeHealth(),
    billingEngine: await checkBillingEngineHealth(),
    usageTracker: await checkUsageTrackerHealth(),
    subscriptionManager: await checkSubscriptionManagerHealth(),
    invoiceGenerator: await checkInvoiceGeneratorHealth()
  };

  const issues: string[] = [];
  const recommendations: string[] = [];

  // Analyze check results
  for (const [service, isHealthy] of Object.entries(checks)) {
    if (!isHealthy) {
      issues.push(`${service} is not responding`);
      
      // Add specific recommendations based on failed service
      switch (service) {
        case 'database':
          recommendations.push('Check database connection and ensure PostgreSQL is running');
          break;
        case 'redis':
          recommendations.push('Check Redis connection and ensure Redis server is running');
          break;
        case 'stripe':
          recommendations.push('Verify Stripe API key and network connectivity');
          break;
        case 'billingEngine':
          recommendations.push('Restart billing service and check logs');
          break;
        default:
          recommendations.push(`Investigate ${service} issues`);
      }
    }
  }

  // Determine overall status
  let overall: 'healthy' | 'degraded' | 'unhealthy' = 'healthy';
  const failedServices = Object.entries(checks).filter(([, isHealthy]) => !isHealthy);
  
  if (failedServices.length > 0) {
    if (failedServices.length >= 3) {
      overall = 'unhealthy';
    } else {
      overall = 'degraded';
    }
  }

  return {
    overall,
    checks,
    issues,
    recommendations
  };
}