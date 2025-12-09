import { Router, Request, Response } from 'express';
import { DatabaseService } from '../services/database';
import { RedisService } from '../services/redis';
import { asyncHandler } from '../middleware/error-handler';
import { Logger } from '../utils/logger';

const router = Router();
const logger = new Logger('HealthRoutes');

/**
 * @swagger
 * /api/health:
 *   get:
 *     summary: Get system health status
 *     description: Returns the current health status of all system components
 *     tags: [Health]
 *     responses:
 *       200:
 *         description: System health status
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 status:
 *                   type: string
 *                   example: healthy
 *                 timestamp:
 *                   type: string
 *                   format: date-time
 *                 uptime:
 *                   type: number
 *                 components:
 *                   type: object
 *                   properties:
 *                     database:
 *                       type: object
 *                       properties:
 *                         status:
 *                           type: string
 *                         responseTime:
 *                           type: number
 *                     redis:
 *                       type: object
 *                       properties:
 *                         status:
 *                           type: string
 *                         responseTime:
 *                           type: number
 *       503:
 *         description: System is unhealthy
 */
router.get('/', asyncHandler(async (req: Request, res: Response) => {
  const startTime = Date.now();
  
  try {
    // Check database connection
    const dbStartTime = Date.now();
    let dbStatus = 'unhealthy';
    let dbResponseTime = 0;
    
    try {
      await DatabaseService.getInstance().testConnection();
      dbStatus = 'healthy';
      dbResponseTime = Date.now() - dbStartTime;
    } catch (error) {
      dbResponseTime = Date.now() - dbStartTime;
      logger.error('Database health check failed', { error });
    }

    // Check Redis connection
    const redisStartTime = Date.now();
    let redisStatus = 'unhealthy';
    let redisResponseTime = 0;
    
    try {
      const health = await RedisService.getInstance().healthCheck();
      redisStatus = health.status;
      redisResponseTime = Date.now() - redisStartTime;
    } catch (error) {
      redisResponseTime = Date.now() - redisStartTime;
      logger.error('Redis health check failed', { error });
    }

    const overallStatus = (dbStatus === 'healthy' && redisStatus === 'healthy') ? 'healthy' : 'unhealthy';
    
    const healthData = {
      status: overallStatus,
      timestamp: new Date().toISOString(),
      uptime: process.uptime(),
      version: process.env.npm_package_version || '1.0.0',
      environment: process.env.NODE_ENV || 'development',
      components: {
        database: {
          status: dbStatus,
          responseTime: dbResponseTime
        },
        redis: {
          status: redisStatus,
          responseTime: redisResponseTime
        },
        api: {
          status: 'healthy',
          responseTime: Date.now() - startTime
        }
      }
    };

    const statusCode = overallStatus === 'healthy' ? 200 : 503;
    
    logger.debug('Health check completed', {
      overallStatus,
      responseTime: Date.now() - startTime,
      dbStatus,
      redisStatus
    });

    res.status(statusCode).json({
      success: true,
      data: healthData
    });

  } catch (error) {
    logger.error('Health check failed', { error });
    
    res.status(503).json({
      success: false,
      error: {
        code: 'HEALTH_CHECK_FAILED',
        message: 'Unable to perform health check'
      },
      data: {
        status: 'unhealthy',
        timestamp: new Date().toISOString(),
        uptime: process.uptime(),
        error: error instanceof Error ? error.message : 'Unknown error'
      }
    });
  }
}));

/**
 * @swagger
 * /api/health/detailed:
 *   get:
 *     summary: Get detailed system health information
 *     description: Returns comprehensive health information including performance metrics
 *     tags: [Health]
 *     responses:
 *       200:
 *         description: Detailed system health information
 */
router.get('/detailed', asyncHandler(async (req: Request, res: Response) => {
  const startTime = Date.now();
  
  try {
    const database = DatabaseService.getInstance();
    const redis = RedisService.getInstance();

    // Parallel health checks
    const [dbHealth, redisHealth, processMetrics] = await Promise.allSettled([
      database.testConnection(),
      redis.healthCheck(),
      Promise.resolve(getProcessMetrics())
    ]);

    // Database health
    let dbStatus = 'unhealthy';
    let dbResponseTime = 0;
    let dbDetails = {};

    if (dbHealth.status === 'fulfilled') {
      dbStatus = 'healthy';
      dbResponseTime = Date.now() - startTime;
    } else {
      dbResponseTime = Date.now() - startTime;
      dbDetails = { error: dbHealth.reason?.message || 'Connection failed' };
    }

    // Redis health
    let redisStatus = 'unhealthy';
    let redisResponseTime = 0;
    let redisDetails = {};

    if (redisHealth.status === 'fulfilled') {
      redisStatus = redisHealth.value.status;
      redisResponseTime = redisHealth.value.latency;
      redisDetails = redisHealth.value.info;
    } else {
      redisResponseTime = Date.now() - startTime;
      redisDetails = { error: redisHealth.reason?.message || 'Connection failed' };
    }

    const processData = processMetrics.status === 'fulfilled' ? processMetrics.value : {};

    const overallStatus = (dbStatus === 'healthy' && redisStatus === 'healthy') ? 'healthy' : 'unhealthy';
    const score = calculateHealthScore(dbStatus, redisStatus, processData);

    const detailedHealth = {
      status: overallStatus,
      score,
      timestamp: new Date().toISOString(),
      uptime: process.uptime(),
      version: process.env.npm_package_version || '1.0.0',
      environment: process.env.NODE_ENV || 'development',
      checks: {
        database: {
          status: dbStatus,
          responseTime: dbResponseTime,
          details: dbDetails
        },
        redis: {
          status: redisStatus,
          responseTime: redisResponseTime,
          details: redisDetails
        },
        process: {
          status: processData.status || 'unknown',
          metrics: processData
        }
      },
      performance: {
        responseTime: Date.now() - startTime,
        memoryUsage: process.memoryUsage(),
        cpuUsage: process.cpuUsage(),
        loadAverage: process.platform !== 'win32' ? require('os').loadavg() : [0, 0, 0]
      },
      recommendations: generateHealthRecommendations(dbStatus, redisStatus, processData)
    };

    const statusCode = overallStatus === 'healthy' ? 200 : 503;

    res.status(statusCode).json({
      success: true,
      data: detailedHealth
    });

  } catch (error) {
    logger.error('Detailed health check failed', { error });
    
    res.status(503).json({
      success: false,
      error: {
        code: 'DETAILED_HEALTH_CHECK_FAILED',
        message: 'Unable to perform detailed health check'
      }
    });
  }
}));

/**
 * @swagger
 * /api/health/ready:
 *   get:
 *     summary: Kubernetes readiness probe endpoint
 *     description: Indicates if the service is ready to receive traffic
 *     tags: [Health]
 *     responses:
 *       200:
 *         description: Service is ready
 *       503:
 *         description: Service is not ready
 */
router.get('/ready', asyncHandler(async (req: Request, res: Response) => {
  try {
    // Check if critical dependencies are available
    await DatabaseService.getInstance().testConnection();
    
    // Service is ready
    res.status(200).json({
      status: 'ready',
      timestamp: new Date().toISOString()
    });

  } catch (error) {
    logger.warn('Readiness check failed', { error });
    res.status(503).json({
      status: 'not_ready',
      timestamp: new Date().toISOString(),
      error: error instanceof Error ? error.message : 'Unknown error'
    });
  }
}));

/**
 * @swagger
 * /api/health/live:
 *   get:
 *     summary: Kubernetes liveness probe endpoint
 *     description: Indicates if the service is alive
 *     tags: [Health]
 *     responses:
 *       200:
 *         description: Service is alive
 *       503:
 *         description: Service is not alive
 */
router.get('/live', (req: Request, res: Response) => {
  // Simple liveness check - if we can respond, we're alive
  res.status(200).json({
    status: 'alive',
    timestamp: new Date().toISOString(),
    uptime: process.uptime(),
    pid: process.pid
  });
});

// Helper functions
function getProcessMetrics() {
  const memUsage = process.memoryUsage();
  const cpuUsage = process.cpuUsage();
  
  return {
    status: 'healthy',
    memory: {
      rss: memUsage.rss,
      heapTotal: memUsage.heapTotal,
      heapUsed: memUsage.heapUsed,
      external: memUsage.external,
      arrayBuffers: memUsage.arrayBuffers
    },
    cpu: {
      user: cpuUsage.user,
      system: cpuUsage.system
    },
    uptime: process.uptime(),
    platform: process.platform,
    nodeVersion: process.version
  };
}

function calculateHealthScore(dbStatus: string, redisStatus: string, processData: any): number {
  let score = 0;
  
  // Database contributes 40% to health score
  if (dbStatus === 'healthy') score += 40;
  
  // Redis contributes 30% to health score
  if (redisStatus === 'healthy') score += 30;
  
  // Process health contributes 30% to health score
  if (processData.status === 'healthy') score += 30;
  
  return score;
}

function generateHealthRecommendations(dbStatus: string, redisStatus: string, processData: any): string[] {
  const recommendations: string[] = [];
  
  if (dbStatus !== 'healthy') {
    recommendations.push('Check database connection and configuration');
    recommendations.push('Verify database server is running and accessible');
  }
  
  if (redisStatus !== 'healthy') {
    recommendations.push('Check Redis connection and configuration');
    recommendations.push('Verify Redis server is running and accessible');
  }
  
  if (processData.memory && processData.memory.heapUsed / processData.memory.heapTotal > 0.9) {
    recommendations.push('High memory usage detected - consider restarting the service');
  }
  
  if (processData.uptime && processData.uptime > 86400 * 7) { // 7 days
    recommendations.push('Service has been running for extended period - consider restart for maintenance');
  }
  
  if (recommendations.length === 0) {
    recommendations.push('System is healthy - no action required');
  }
  
  return recommendations;
}

export { router as healthRoutes };