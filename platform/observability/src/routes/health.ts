import express from 'express';
import Joi from 'joi';
import { healthMonitor } from '../services/health-monitor';
import winston from 'winston';

const router = express.Router();
const logger = winston.createLogger({
  level: 'info',
  format: winston.format.combine(
    winston.format.timestamp(),
    winston.format.json()
  ),
  defaultMeta: { service: 'observability-health-routes' },
  transports: [
    new winston.transports.Console()
  ]
});

// Validation schemas
const serviceConfigSchema = Joi.object({
  name: Joi.string().required(),
  healthCheckUrl: Joi.string().uri().required(),
  dependencies: Joi.array().items(Joi.object({
    name: Joi.string().required(),
    type: Joi.string().valid('database', 'cache', 'external_api', 'message_queue', 'storage').required(),
    url: Joi.string().uri().optional(),
    port: Joi.number().optional(),
    timeout: Joi.number().optional()
  })).default([]),
  metadata: Joi.object().optional()
});

const healthCheckSchema = Joi.object({
  serviceName: Joi.string().required(),
  name: Joi.string().required(),
  type: Joi.string().valid('http', 'tcp', 'custom').required(),
  endpoint: Joi.string().optional(),
  port: Joi.number().optional(),
  timeout: Joi.number().min(1000).max(30000).default(5000),
  interval: Joi.number().min(5000).max(300000).default(30000),
  retries: Joi.number().min(1).max(10).default(3),
  enabled: Joi.boolean().default(true),
  metadata: Joi.object().optional()
});

// GET /api/health - Get all service health status
router.get('/', async (req, res) => {
  try {
    const allHealth = healthMonitor.getAllServiceHealth();

    logger.info('All service health retrieved', {
      servicesCount: allHealth.length,
      requestId: req.id
    });

    res.json({
      services: allHealth,
      count: allHealth.length,
      timestamp: new Date().toISOString()
    });
  } catch (error) {
    logger.error('Error getting all service health:', error);
    res.status(500).json({
      error: 'Internal server error',
      message: error instanceof Error ? error.message : 'Unknown error'
    });
  }
});

// GET /api/health/:serviceName - Get specific service health
router.get('/:serviceName', async (req, res) => {
  try {
    const { serviceName } = req.params;
    const health = healthMonitor.getServiceHealth(serviceName);

    if (!health) {
      return res.status(404).json({
        error: 'Service not found',
        serviceName
      });
    }

    logger.info('Service health retrieved', {
      serviceName,
      status: health.status,
      requestId: req.id
    });

    res.json(health);
  } catch (error) {
    logger.error('Error getting service health:', error);
    res.status(500).json({
      error: 'Internal server error',
      message: error instanceof Error ? error.message : 'Unknown error'
    });
  }
});

// POST /api/health/:serviceName/check - Perform health check for a service
router.post('/:serviceName/check', async (req, res) => {
  try {
    const { serviceName } = req.params;
    const health = await healthMonitor.checkServiceHealth(serviceName);

    logger.info('Service health check performed', {
      serviceName,
      status: health.status,
      requestId: req.id
    });

    res.json({
      message: 'Health check performed successfully',
      health
    });
  } catch (error) {
    logger.error('Error performing service health check:', error);
    res.status(500).json({
      error: 'Internal server error',
      message: error instanceof Error ? error.message : 'Unknown error'
    });
  }
});

// GET /api/health/:serviceName/dependencies - Get service dependencies health
router.get('/:serviceName/dependencies', async (req, res) => {
  try {
    const { serviceName } = req.params;
    const dependencies = healthMonitor.getServiceDependencies(serviceName);

    logger.info('Service dependencies retrieved', {
      serviceName,
      dependenciesCount: dependencies.length,
      requestId: req.id
    });

    res.json({
      serviceName,
      dependencies,
      count: dependencies.length
    });
  } catch (error) {
    logger.error('Error getting service dependencies:', error);
    res.status(500).json({
      error: 'Internal server error',
      message: error instanceof Error ? error.message : 'Unknown error'
    });
  }
});

// GET /api/health/:serviceName/uptime - Get service uptime
router.get('/:serviceName/uptime', async (req, res) => {
  try {
    const { serviceName } = req.params;
    const uptime = healthMonitor.getServiceUptime(serviceName);

    logger.info('Service uptime retrieved', {
      serviceName,
      uptime,
      requestId: req.id
    });

    res.json({
      serviceName,
      uptime,
      uptimeFormatted: formatUptime(uptime)
    });
  } catch (error) {
    logger.error('Error getting service uptime:', error);
    res.status(500).json({
      error: 'Internal server error',
      message: error instanceof Error ? error.message : 'Unknown error'
    });
  }
});

// GET /api/health/:serviceName/error-rate - Get service error rate
router.get('/:serviceName/error-rate', async (req, res) => {
  try {
    const { serviceName } = req.params;
    const errorRate = healthMonitor.getServiceErrorRate(serviceName);

    logger.info('Service error rate retrieved', {
      serviceName,
      errorRate,
      requestId: req.id
    });

    res.json({
      serviceName,
      errorRate,
      errorRateFormatted: `${(errorRate * 100).toFixed(2)}%`
    });
  } catch (error) {
    logger.error('Error getting service error rate:', error);
    res.status(500).json({
      error: 'Internal server error',
      message: error instanceof Error ? error.message : 'Unknown error'
    });
  }
});

// GET /api/health/:serviceName/metrics - Get service metrics
router.get('/:serviceName/metrics', async (req, res) => {
  try {
    const { serviceName } = req.params;
    const metrics = await healthMonitor.getServiceMetrics(serviceName);

    logger.info('Service metrics retrieved', {
      serviceName,
      requestId: req.id
    });

    res.json({
      serviceName,
      metrics
    });
  } catch (error) {
    logger.error('Error getting service metrics:', error);
    res.status(500).json({
      error: 'Internal server error',
      message: error instanceof Error ? error.message : 'Unknown error'
    });
  }
});

// GET /api/health/checks - Get all health check results
router.get('/checks', async (req, res) => {
  try {
    const { serviceName } = req.query;
    const results = healthMonitor.getHealthCheckResults(serviceName as string);

    logger.info('Health check results retrieved', {
      serviceName: serviceName || 'all',
      resultsCount: results.length,
      requestId: req.id
    });

    res.json({
      results,
      count: results.length
    });
  } catch (error) {
    logger.error('Error getting health check results:', error);
    res.status(500).json({
      error: 'Internal server error',
      message: error instanceof Error ? error.message : 'Unknown error'
    });
  }
});

// POST /api/health/register-service - Register a new service
router.post('/register-service', async (req, res) => {
  try {
    const { error, value } = serviceConfigSchema.validate(req.body);
    if (error) {
      return res.status(400).json({
        error: 'Validation error',
        details: error.details
      });
    }

    healthMonitor.registerService(value);

    logger.info('Service registered', {
      serviceName: value.name,
      dependenciesCount: value.dependencies.length,
      requestId: req.id
    });

    res.status(201).json({
      message: 'Service registered successfully',
      service: value
    });
  } catch (error) {
    logger.error('Error registering service:', error);
    res.status(500).json({
      error: 'Internal server error',
      message: error instanceof Error ? error.message : 'Unknown error'
    });
  }
});

// POST /api/health/add-check - Add a health check
router.post('/add-check', async (req, res) => {
  try {
    const { error, value } = healthCheckSchema.validate(req.body);
    if (error) {
      return res.status(400).json({
        error: 'Validation error',
        details: error.details
      });
    }

    const check = healthMonitor.addHealthCheck(value);

    logger.info('Health check added', {
      checkId: check.id,
      serviceName: check.serviceName,
      type: check.type,
      requestId: req.id
    });

    res.status(201).json({
      message: 'Health check added successfully',
      check
    });
  } catch (error) {
    logger.error('Error adding health check:', error);
    res.status(500).json({
      error: 'Internal server error',
      message: error instanceof Error ? error.message : 'Unknown error'
    });
  }
});

// PUT /api/health/checks/:checkId - Update a health check
router.put('/checks/:checkId', async (req, res) => {
  try {
    const { checkId } = req.params;
    const updates = req.body;

    healthMonitor.updateHealthCheck(checkId, updates);

    logger.info('Health check updated', {
      checkId,
      updates,
      requestId: req.id
    });

    res.json({
      message: 'Health check updated successfully',
      checkId
    });
  } catch (error) {
    logger.error('Error updating health check:', error);
    
    if (error instanceof Error && error.message.includes('not found')) {
      res.status(404).json({
        error: 'Health check not found'
      });
    } else {
      res.status(500).json({
        error: 'Internal server error',
        message: error instanceof Error ? error.message : 'Unknown error'
      });
    }
  }
});

// DELETE /api/health/checks/:checkId - Remove a health check
router.delete('/checks/:checkId', async (req, res) => {
  try {
    const { checkId } = req.params;

    healthMonitor.removeHealthCheck(checkId);

    logger.info('Health check removed', {
      checkId,
      requestId: req.id
    });

    res.json({
      message: 'Health check removed successfully',
      checkId
    });
  } catch (error) {
    logger.error('Error removing health check:', error);
    
    if (error instanceof Error && error.message.includes('not found')) {
      res.status(404).json({
        error: 'Health check not found'
      });
    } else {
      res.status(500).json({
        error: 'Internal server error',
        message: error instanceof Error ? error.message : 'Unknown error'
      });
    }
  }
});

// GET /api/health/summary - Get health summary across all services
router.get('/summary', async (req, res) => {
  try {
    const allHealth = healthMonitor.getAllServiceHealth();

    const summary = {
      totalServices: allHealth.length,
      healthyServices: allHealth.filter(s => s.status === 'healthy').length,
      degradedServices: allHealth.filter(s => s.status === 'degraded').length,
      unhealthyServices: allHealth.filter(s => s.status === 'unhealthy').length,
      unknownServices: allHealth.filter(s => s.status === 'unknown').length,
      services: allHealth.map(service => ({
        name: service.serviceName,
        status: service.status,
        responseTime: service.responseTime,
        uptime: service.uptime,
        errorRate: service.errorRate,
        lastCheck: service.lastCheck
      })),
      timestamp: new Date().toISOString()
    };

    logger.info('Health summary retrieved', {
      totalServices: summary.totalServices,
      healthyServices: summary.healthyServices,
      requestId: req.id
    });

    res.json(summary);
  } catch (error) {
    logger.error('Error getting health summary:', error);
    res.status(500).json({
      error: 'Internal server error',
      message: error instanceof Error ? error.message : 'Unknown error'
    });
  }
});

// GET /api/health/dashboard - Get health dashboard data
router.get('/dashboard', async (req, res) => {
  try {
    const allHealth = healthMonitor.getAllServiceHealth();

    // Calculate service statistics
    const stats = {
      totalServices: allHealth.length,
      healthyServices: allHealth.filter(s => s.status === 'healthy').length,
      degradedServices: allHealth.filter(s => s.status === 'degraded').length,
      unhealthyServices: allHealth.filter(s => s.status === 'unhealthy').length,
      unknownServices: allHealth.filter(s => s.status === 'unknown').length,
      averageResponseTime: allHealth.length > 0 
        ? allHealth.reduce((sum, s) => sum + s.responseTime, 0) / allHealth.length 
        : 0,
      averageUptime: allHealth.length > 0 
        ? allHealth.reduce((sum, s) => sum + s.uptime, 0) / allHealth.length 
        : 0,
      averageErrorRate: allHealth.length > 0 
        ? allHealth.reduce((sum, s) => sum + s.errorRate, 0) / allHealth.length 
        : 0
    };

    // Get recent health check results
    const recentChecks = healthMonitor.getHealthCheckResults();

    const dashboardData = {
      stats,
      services: allHealth,
      recentChecks: recentChecks.slice(0, 20), // Last 20 checks
      alerts: allHealth.filter(s => s.alerts.length > 0),
      dependencies: allHealth.flatMap(s => s.dependencies),
      timestamp: new Date().toISOString()
    };

    logger.info('Health dashboard data retrieved', {
      totalServices: stats.totalServices,
      healthyServices: stats.healthyServices,
      requestId: req.id
    });

    res.json(dashboardData);
  } catch (error) {
    logger.error('Error getting health dashboard:', error);
    res.status(500).json({
      error: 'Internal server error',
      message: error instanceof Error ? error.message : 'Unknown error'
    });
  }
});

// GET /api/health/health - Get health monitoring service health
router.get('/health', async (req, res) => {
  try {
    const isHealthy = healthMonitor.isHealthy();
    const readiness = await healthMonitor.checkReadiness();

    const health = {
      status: isHealthy && readiness.ready ? 'healthy' : 'unhealthy',
      service: 'health-monitor',
      timestamp: new Date().toISOString(),
      checks: {
        service: isHealthy,
        readiness: readiness
      },
      services: healthMonitor.getAllServiceHealth().length,
      healthChecks: healthMonitor.getHealthCheckResults().length
    };

    res.status(isHealthy && readiness.ready ? 200 : 503).json(health);
  } catch (error) {
    logger.error('Error checking health monitor:', error);
    res.status(503).json({
      status: 'unhealthy',
      service: 'health-monitor',
      error: error instanceof Error ? error.message : 'Unknown error'
    });
  }
});

// Helper function to format uptime
function formatUptime(seconds: number): string {
  const days = Math.floor(seconds / 86400);
  const hours = Math.floor((seconds % 86400) / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const secs = Math.floor(seconds % 60);

  if (days > 0) {
    return `${days}d ${hours}h ${minutes}m ${secs}s`;
  } else if (hours > 0) {
    return `${hours}h ${minutes}m ${secs}s`;
  } else if (minutes > 0) {
    return `${minutes}m ${secs}s`;
  } else {
    return `${secs}s`;
  }
}

export { router as healthRoutes };