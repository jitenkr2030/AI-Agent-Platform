import express from 'express';
import Joi from 'joi';
import { metricsService } from '../services/metrics-service';
import winston from 'winston';

const router = express.Router();
const logger = winston.createLogger({
  level: 'info',
  format: winston.format.combine(
    winston.format.timestamp(),
    winston.format.json()
  ),
  defaultMeta: { service: 'observability-metrics-routes' },
  transports: [
    new winston.transports.Console()
  ]
});

// Validation schemas
const metricQuerySchema = Joi.object({
  name: Joi.string().optional(),
  labels: Joi.object().optional(),
  startTime: Joi.date().optional(),
  endTime: Joi.date().optional(),
  limit: Joi.number().min(1).max(10000).default(1000)
});

const recordMetricSchema = Joi.object({
  name: Joi.string().required(),
  value: Joi.number().required(),
  labels: Joi.object().optional()
});

const serviceMetricsSchema = Joi.object({
  serviceName: Joi.string().required(),
  updates: Joi.object().required()
});

// GET /api/metrics - Query metrics
router.get('/', async (req, res) => {
  try {
    const { error, value } = metricQuerySchema.validate(req.query);
    if (error) {
      return res.status(400).json({
        error: 'Validation error',
        details: error.details
      });
    }

    const result = await metricsService.queryMetrics(value);

    logger.info('Metrics queried', {
      query: value,
      metricsCount: result.metrics.length,
      requestId: req.id
    });

    res.json(result);
  } catch (error) {
    logger.error('Error querying metrics:', error);
    res.status(500).json({
      error: 'Internal server error',
      message: error instanceof Error ? error.message : 'Unknown error'
    });
  }
});

// GET /api/metrics/prometheus - Get Prometheus metrics (exposed at /metrics)
router.get('/prometheus', async (req, res) => {
  try {
    const handler = metricsService.getPrometheusHandler();
    handler(req, res);
  } catch (error) {
    logger.error('Error generating Prometheus metrics:', error);
    res.status(500).json({
      error: 'Internal server error',
      message: error instanceof Error ? error.message : 'Unknown error'
    });
  }
});

// GET /api/metrics/services/:serviceName - Get service-specific metrics
router.get('/services/:serviceName', async (req, res) => {
  try {
    const { serviceName } = req.params;
    const metrics = await metricsService.getServiceMetrics(serviceName);

    logger.info('Service metrics retrieved', {
      serviceName,
      requestId: req.id
    });

    res.json(metrics);
  } catch (error) {
    logger.error('Error getting service metrics:', error);
    res.status(500).json({
      error: 'Internal server error',
      message: error instanceof Error ? error.message : 'Unknown error'
    });
  }
});

// GET /api/metrics/services - Get all service metrics
router.get('/services', async (req, res) => {
  try {
    const allMetrics = await metricsService.getAllServiceMetrics();

    logger.info('All service metrics retrieved', {
      servicesCount: allMetrics.length,
      requestId: req.id
    });

    res.json({
      services: allMetrics,
      count: allMetrics.length
    });
  } catch (error) {
    logger.error('Error getting all service metrics:', error);
    res.status(500).json({
      error: 'Internal server error',
      message: error instanceof Error ? error.message : 'Unknown error'
    });
  }
});

// POST /api/metrics/services/:serviceName - Update service metrics
router.post('/services/:serviceName', async (req, res) => {
  try {
    const { serviceName } = req.params;
    const { error, value } = serviceMetricsSchema.validate({
      serviceName,
      ...req.body
    });
    
    if (error) {
      return res.status(400).json({
        error: 'Validation error',
        details: error.details
      });
    }

    metricsService.updateServiceMetrics(serviceName, value.updates);

    logger.info('Service metrics updated', {
      serviceName,
      updates: value.updates,
      requestId: req.id
    });

    res.json({
      message: 'Service metrics updated successfully',
      serviceName
    });
  } catch (error) {
    logger.error('Error updating service metrics:', error);
    res.status(500).json({
      error: 'Internal server error',
      message: error instanceof Error ? error.message : 'Unknown error'
    });
  }
});

// GET /api/metrics/summary - Get metrics summary
router.get('/summary', async (req, res) => {
  try {
    const { startTime, endTime } = req.query;
    
    const timeRange = startTime && endTime ? {
      start: new Date(startTime as string),
      end: new Date(endTime as string)
    } : undefined;

    const summary = await metricsService.getMetricsSummary(timeRange);

    logger.info('Metrics summary retrieved', {
      timeRange,
      requestId: req.id
    });

    res.json(summary);
  } catch (error) {
    logger.error('Error getting metrics summary:', error);
    res.status(500).json({
      error: 'Internal server error',
      message: error instanceof Error ? error.message : 'Unknown error'
    });
  }
});

// POST /api/metrics/record - Record a metric value
router.post('/record', async (req, res) => {
  try {
    const { error, value } = recordMetricSchema.validate(req.body);
    if (error) {
      return res.status(400).json({
        error: 'Validation error',
        details: error.details
      });
    }

    metricsService.recordMetric(value.name, value.value, value.labels);

    logger.info('Metric recorded', {
      name: value.name,
      value: value.value,
      labels: value.labels,
      requestId: req.id
    });

    res.status(201).json({
      message: 'Metric recorded successfully',
      timestamp: new Date().toISOString()
    });
  } catch (error) {
    logger.error('Error recording metric:', error);
    res.status(500).json({
      error: 'Internal server error',
      message: error instanceof Error ? error.message : 'Unknown error'
    });
  }
});

// POST /api/metrics/http-request - Record HTTP request metrics
router.post('/http-request', async (req, res) => {
  try {
    const { method, route, statusCode, duration, service } = req.body;

    if (!method || !route || statusCode === undefined || duration === undefined || !service) {
      return res.status(400).json({
        error: 'Missing required fields',
        required: ['method', 'route', 'statusCode', 'duration', 'service']
      });
    }

    metricsService.recordHttpRequest(method, route, statusCode, duration, service);

    logger.info('HTTP request metrics recorded', {
      method,
      route,
      statusCode,
      duration,
      service,
      requestId: req.id
    });

    res.status(201).json({
      message: 'HTTP request metrics recorded successfully',
      timestamp: new Date().toISOString()
    });
  } catch (error) {
    logger.error('Error recording HTTP request metrics:', error);
    res.status(500).json({
      error: 'Internal server error',
      message: error instanceof Error ? error.message : 'Unknown error'
    });
  }
});

// GET /api/metrics/dashboard - Get dashboard data
router.get('/dashboard', async (req, res) => {
  try {
    const { timeRange = '1h' } = req.query;

    // Calculate time range
    const now = new Date();
    let startTime: Date;
    
    switch (timeRange) {
      case '5m':
        startTime = new Date(now.getTime() - 5 * 60 * 1000);
        break;
      case '15m':
        startTime = new Date(now.getTime() - 15 * 60 * 1000);
        break;
      case '1h':
        startTime = new Date(now.getTime() - 60 * 60 * 1000);
        break;
      case '6h':
        startTime = new Date(now.getTime() - 6 * 60 * 60 * 1000);
        break;
      case '24h':
        startTime = new Date(now.getTime() - 24 * 60 * 60 * 1000);
        break;
      default:
        startTime = new Date(now.getTime() - 60 * 60 * 1000);
    }

    const timeRangeObj = { start: startTime, end: now };

    // Get all metrics data
    const metricsQuery = {
      startTime,
      endTime: now,
      limit: 1000
    };

    const metrics = await metricsService.queryMetrics(metricsQuery);
    const summary = await metricsService.getMetricsSummary(timeRangeObj);
    const allServices = await metricsService.getAllServiceMetrics();

    const dashboardData = {
      timeRange: timeRange as string,
      summary,
      services: allServices,
      recentMetrics: metrics.metrics.slice(0, 20), // Recent metrics for charts
      timestamp: now.toISOString()
    };

    logger.info('Dashboard data retrieved', {
      timeRange,
      requestId: req.id
    });

    res.json(dashboardData);
  } catch (error) {
    logger.error('Error getting dashboard data:', error);
    res.status(500).json({
      error: 'Internal server error',
      message: error instanceof Error ? error.message : 'Unknown error'
    });
  }
});

// GET /api/metrics/alerts - Get metrics-based alerts
router.get('/alerts', async (req, res) => {
  try {
    // This would integrate with the alerting service
    // For now, return mock alert data
    const alerts = [
      {
        id: 'alert-1',
        title: 'High CPU Usage',
        description: 'CPU usage exceeded 80%',
        severity: 'warning',
        service: 'api-gateway',
        timestamp: new Date(),
        resolved: false,
        acknowledged: false
      },
      {
        id: 'alert-2',
        title: 'High Error Rate',
        description: 'Error rate exceeded 5%',
        severity: 'critical',
        service: 'agent-engine',
        timestamp: new Date(Date.now() - 300000), // 5 minutes ago
        resolved: false,
        acknowledged: true,
        acknowledgedBy: 'system'
      }
    ];

    logger.info('Metrics alerts retrieved', {
      alertsCount: alerts.length,
      requestId: req.id
    });

    res.json({
      alerts,
      count: alerts.length
    });
  } catch (error) {
    logger.error('Error getting metrics alerts:', error);
    res.status(500).json({
      error: 'Internal server error',
      message: error instanceof Error ? error.message : 'Unknown error'
    });
  }
});

// GET /api/metrics/health - Get metrics service health
router.get('/health', async (req, res) => {
  try {
    const isHealthy = metricsService.isHealthy();
    const readiness = await metricsService.checkReadiness();

    const health = {
      status: isHealthy && readiness.ready ? 'healthy' : 'unhealthy',
      service: 'metrics',
      timestamp: new Date().toISOString(),
      checks: {
        service: isHealthy,
        readiness: readiness
      },
      prometheusEndpoint: '/metrics',
      dashboardEndpoint: '/api/metrics/dashboard'
    };

    res.status(isHealthy && readiness.ready ? 200 : 503).json(health);
  } catch (error) {
    logger.error('Error checking metrics health:', error);
    res.status(503).json({
      status: 'unhealthy',
      service: 'metrics',
      error: error instanceof Error ? error.message : 'Unknown error'
    });
  }
});

export { router as metricsRoutes };