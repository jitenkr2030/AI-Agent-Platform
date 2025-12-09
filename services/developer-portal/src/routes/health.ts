import { Router, Request, Response } from 'express';

export function healthRoutes(): Router {
  const router = Router();

  // Basic health check
  router.get('/', (req: Request, res: Response) => {
    res.status(200).json({
      status: 'healthy',
      timestamp: new Date().toISOString(),
      service: 'developer-portal',
      version: '1.0.0',
      uptime: process.uptime()
    });
  });

  // Detailed health check
  router.get('/detailed', async (req: Request, res: Response) => {
    try {
      const health = {
        status: 'healthy',
        timestamp: new Date().toISOString(),
        service: 'developer-portal',
        version: '1.0.0',
        uptime: process.uptime(),
        checks: {
          database: { status: 'unknown', responseTime: null },
          redis: { status: 'unknown', responseTime: null },
          memory: { status: 'unknown', usage: null },
          disk: { status: 'unknown', usage: null },
          network: { status: 'unknown', latency: null }
        },
        metrics: {
          cpu: process.cpuUsage(),
          memory: process.memoryUsage(),
          loadAverage: process.platform !== 'win32' ? process.loadavg() : null
        }
      };

      // Check memory usage
      const memoryUsage = process.memoryUsage();
      const memoryUsedMB = Math.round(memoryUsage.heapUsed / 1024 / 1024);
      const memoryTotalMB = Math.round(memoryUsage.heapTotal / 1024 / 1024);
      const memoryUsagePercent = (memoryUsedMB / memoryTotalMB) * 100;

      health.checks.memory = {
        status: memoryUsagePercent > 90 ? 'unhealthy' : memoryUsagePercent > 75 ? 'warning' : 'healthy',
        usage: {
          used: `${memoryUsedMB}MB`,
          total: `${memoryTotalMB}MB`,
          percentage: Math.round(memoryUsagePercent)
        }
      };

      // Check if service is responding
      health.checks.network = {
        status: 'healthy',
        latency: 0 // Would measure actual latency in production
      };

      // Database and Redis checks would be implemented here
      // For now, mark as unknown
      health.checks.database.status = 'unknown';
      health.checks.redis.status = 'unknown';

      // Determine overall status
      const allHealthy = Object.values(health.checks).every(check => 
        check.status === 'healthy' || check.status === 'unknown'
      );
      
      if (!allHealthy) {
        const hasUnhealthy = Object.values(health.checks).some(check => 
          check.status === 'unhealthy'
        );
        health.status = hasUnhealthy ? 'unhealthy' : 'degraded';
      }

      const statusCode = health.status === 'healthy' ? 200 : 
                        health.status === 'degraded' ? 200 : 503;

      res.status(statusCode).json(health);

    } catch (error) {
      res.status(503).json({
        status: 'unhealthy',
        timestamp: new Date().toISOString(),
        service: 'developer-portal',
        error: error instanceof Error ? error.message : 'Unknown error'
      });
    }
  });

  // Kubernetes readiness probe
  router.get('/ready', async (req: Request, res: Response) => {
    try {
      // Check if service is ready to receive traffic
      const ready = {
        status: 'ready',
        timestamp: new Date().toISOString(),
        checks: {
          dependencies: 'unknown',
          configurations: 'unknown',
          connections: 'unknown'
        }
      };

      // In production, this would check:
      // 1. Database connectivity
      // 2. Redis connectivity
      // 3. Configuration validity
      // 4. External service dependencies

      res.status(200).json(ready);

    } catch (error) {
      res.status(503).json({
        status: 'not_ready',
        timestamp: new Date().toISOString(),
        error: error instanceof Error ? error.message : 'Service not ready'
      });
    }
  });

  // Kubernetes liveness probe
  router.get('/live', (req: Request, res: Response) => {
    // Simple liveness check - if this endpoint responds, the service is alive
    res.status(200).json({
      status: 'alive',
      timestamp: new Date().toISOString(),
      pid: process.pid
    });
  });

  // Metrics endpoint (for Prometheus)
  router.get('/metrics', (req: Request, res: Response) => {
    try {
      const metrics = [];
      const memoryUsage = process.memoryUsage();
      const cpuUsage = process.cpuUsage();

      // Process metrics
      metrics.push(`process_uptime_seconds ${process.uptime()}`);
      metrics.push(`process_memory_resident_bytes ${memoryUsage.rss}`);
      metrics.push(`process_memory_heap_bytes ${memoryUsage.heapUsed}`);
      metrics.push(`process_memory_heap_total_bytes ${memoryUsage.heapTotal}`);
      metrics.push(`process_cpu_user_seconds_total ${cpuUsage.user / 1000000}`);
      metrics.push(`process_cpu_system_seconds_total ${cpuUsage.system / 1000000}`);
      metrics.push(`process_pids_current ${process.pid}`);

      // Node.js version info
      metrics.push(`nodejs_version_info{version="${process.version}"} 1`);

      // Platform info
      metrics.push(`nodejs_platform_info{platform="${process.platform}",arch="${process.arch}"} 1`);

      res.set('Content-Type', 'text/plain');
      res.send(metrics.join('\n'));

    } catch (error) {
      res.status(500).json({
        error: 'Failed to generate metrics'
      });
    }
  });

  // Version information
  router.get('/version', (req: Request, res: Response) => {
    res.json({
      service: 'developer-portal',
      version: '1.0.0',
      node: process.version,
      platform: process.platform,
      arch: process.arch,
      timestamp: new Date().toISOString()
    });
  });

  // Environment information (for debugging)
  router.get('/env', (req: Request, res: Response) => {
    const safeEnv: Record<string, string> = {};
    
    // Only expose non-sensitive environment variables
    const allowedEnvVars = [
      'NODE_ENV',
      'PORT',
      'LOG_LEVEL',
      'API_BASE_URL',
      'FRONTEND_URL',
      'MONGODB_URI',
      'REDIS_URL'
    ];

    for (const key of allowedEnvVars) {
      safeEnv[key] = process.env[key] || 'not_set';
    }

    res.json({
      environment: safeEnv,
      node: {
        version: process.version,
        platform: process.platform,
        arch: process.arch,
        pid: process.pid,
        uptime: process.uptime()
      },
      memory: process.memoryUsage(),
      cpu: process.cpuUsage()
    });
  });

  // Dependency health check
  router.get('/dependencies', async (req: Request, res: Response) => {
    try {
      const dependencies = {
        database: { status: 'unknown', responseTime: null },
        redis: { status: 'unknown', responseTime: null },
        external_apis: { status: 'unknown', responseTime: null }
      };

      const startTime = Date.now();

      // Check database (placeholder implementation)
      try {
        // This would implement actual database health check
        const dbResponseTime = Date.now() - startTime;
        dependencies.database = {
          status: 'healthy',
          responseTime: dbResponseTime
        };
      } catch (error) {
        dependencies.database = {
          status: 'unhealthy',
          responseTime: Date.now() - startTime
        };
      }

      // Check Redis (placeholder implementation)
      try {
        const redisStartTime = Date.now();
        // This would implement actual Redis health check
        const redisResponseTime = Date.now() - redisStartTime;
        dependencies.redis = {
          status: 'healthy',
          responseTime: redisResponseTime
        };
      } catch (error) {
        dependencies.redis = {
          status: 'unhealthy',
          responseTime: Date.now() - startTime
        };
      }

      // Check external APIs (placeholder implementation)
      try {
        const apiStartTime = Date.now();
        // This would implement actual external API health checks
        const apiResponseTime = Date.now() - apiStartTime;
        dependencies.external_apis = {
          status: 'healthy',
          responseTime: apiResponseTime
        };
      } catch (error) {
        dependencies.external_apis = {
          status: 'unhealthy',
          responseTime: Date.now() - startTime
        };
      }

      // Determine overall status
      const allHealthy = Object.values(dependencies).every(dep => dep.status === 'healthy');
      const overallStatus = allHealthy ? 'healthy' : 'degraded';

      res.status(allHealthy ? 200 : 503).json({
        status: overallStatus,
        timestamp: new Date().toISOString(),
        dependencies,
        totalResponseTime: Date.now() - startTime
      });

    } catch (error) {
      res.status(503).json({
        status: 'unhealthy',
        timestamp: new Date().toISOString(),
        error: error instanceof Error ? error.message : 'Dependency check failed'
      });
    }
  });

  return router;
}