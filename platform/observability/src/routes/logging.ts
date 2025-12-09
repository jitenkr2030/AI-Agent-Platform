import express from 'express';
import Joi from 'joi';
import { loggingService } from '../services/logging-service';
import winston from 'winston';

const router = express.Router();
const logger = winston.createLogger({
  level: 'info',
  format: winston.format.combine(
    winston.format.timestamp(),
    winston.format.json()
  ),
  defaultMeta: { service: 'observability-logging-routes' },
  transports: [
    new winston.transports.Console()
  ]
});

// Validation schemas
const logQuerySchema = Joi.object({
  service: Joi.string().optional(),
  level: Joi.string().valid('error', 'warn', 'info', 'debug').optional(),
  startTime: Joi.date().optional(),
  endTime: Joi.date().optional(),
  traceId: Joi.string().optional(),
  userId: Joi.string().optional(),
  message: Joi.string().optional(),
  limit: Joi.number().min(1).max(1000).default(100),
  offset: Joi.number().min(0).default(0),
  sort: Joi.string().valid('asc', 'desc').default('desc')
});

const createLogSchema = Joi.object({
  level: Joi.string().valid('error', 'warn', 'info', 'debug').required(),
  message: Joi.string().required(),
  service: Joi.string().required(),
  traceId: Joi.string().optional(),
  spanId: Joi.string().optional(),
  userId: Joi.string().optional(),
  sessionId: Joi.string().optional(),
  metadata: Joi.object().optional()
});

const exportLogsSchema = Joi.object({
  format: Joi.string().valid('json', 'csv').default('json'),
  query: logQuerySchema.optional()
});

// GET /api/logs - Query logs
router.get('/', async (req, res) => {
  try {
    const { error, value } = logQuerySchema.validate(req.query);
    if (error) {
      return res.status(400).json({
        error: 'Validation error',
        details: error.details
      });
    }

    const result = await loggingService.queryLogs(value);

    logger.info('Logs queried', {
      query: value,
      resultCount: result.logs.length,
      requestId: req.id
    });

    res.json(result);
  } catch (error) {
    logger.error('Error querying logs:', error);
    res.status(500).json({
      error: 'Internal server error',
      message: error instanceof Error ? error.message : 'Unknown error'
    });
  }
});

// GET /api/logs/:logId - Get specific log
router.get('/:logId', async (req, res) => {
  try {
    const { logId } = req.params;
    const log = await loggingService.getLog(logId);

    if (!log) {
      return res.status(404).json({
        error: 'Log not found',
        logId
      });
    }

    logger.info('Log retrieved', {
      logId,
      level: log.level,
      service: log.service,
      requestId: req.id
    });

    res.json(log);
  } catch (error) {
    logger.error('Error getting log:', error);
    res.status(500).json({
      error: 'Internal server error',
      message: error instanceof Error ? error.message : 'Unknown error'
    });
  }
});

// GET /api/logs/stats - Get log statistics
router.get('/stats', async (req, res) => {
  try {
    const { startTime, endTime } = req.query;
    
    const timeRange = startTime && endTime ? {
      start: new Date(startTime as string),
      end: new Date(endTime as string)
    } : undefined;

    const stats = await loggingService.getLogStats(timeRange);

    logger.info('Log stats retrieved', {
      timeRange,
      requestId: req.id
    });

    res.json(stats);
  } catch (error) {
    logger.error('Error getting log stats:', error);
    res.status(500).json({
      error: 'Internal server error',
      message: error instanceof Error ? error.message : 'Unknown error'
    });
  }
});

// POST /api/logs - Create a new log entry
router.post('/', async (req, res) => {
  try {
    const { error, value } = createLogSchema.validate(req.body);
    if (error) {
      return res.status(400).json({
        error: 'Validation error',
        details: error.details
      });
    }

    loggingService.log(value.level, value.message, {
      ...value,
      requestId: req.id,
      timestamp: new Date().toISOString()
    });

    logger.info('Log created', {
      level: value.level,
      service: value.service,
      message: value.message,
      requestId: req.id
    });

    res.status(201).json({
      message: 'Log created successfully',
      timestamp: new Date().toISOString()
    });
  } catch (error) {
    logger.error('Error creating log:', error);
    res.status(500).json({
      error: 'Internal server error',
      message: error instanceof Error ? error.message : 'Unknown error'
    });
  }
});

// POST /api/logs/error - Create error log
router.post('/error', async (req, res) => {
  try {
    const { message, service, error, traceId, metadata } = req.body;

    if (!message || !service) {
      return res.status(400).json({
        error: 'Missing required fields',
        required: ['message', 'service']
      });
    }

    loggingService.logError('API_ERROR', error ? new Error(error) : new Error(message), {
      service,
      traceId,
      requestId: req.id,
      ...metadata
    });

    logger.error('Error log created', {
      service,
      message,
      error,
      requestId: req.id
    });

    res.status(201).json({
      message: 'Error log created successfully',
      timestamp: new Date().toISOString()
    });
  } catch (error) {
    logger.error('Error creating error log:', error);
    res.status(500).json({
      error: 'Internal server error',
      message: error instanceof Error ? error.message : 'Unknown error'
    });
  }
});

// POST /api/logs/export - Export logs
router.post('/export', async (req, res) => {
  try {
    const { error, value } = exportLogsSchema.validate(req.body);
    if (error) {
      return res.status(400).json({
        error: 'Validation error',
        details: error.details
      });
    }

    const exportedData = await loggingService.exportLogs(value.format, value.query);

    logger.info('Logs exported', {
      format: value.format,
      query: value.query,
      requestId: req.id
    });

    if (value.format === 'csv') {
      res.setHeader('Content-Type', 'text/csv');
      res.setHeader('Content-Disposition', `attachment; filename="logs-${Date.now()}.csv"`);
      res.send(exportedData);
    } else {
      res.setHeader('Content-Type', 'application/json');
      res.setHeader('Content-Disposition', `attachment; filename="logs-${Date.now()}.json"`);
      res.send(exportedData);
    }
  } catch (error) {
    logger.error('Error exporting logs:', error);
    res.status(500).json({
      error: 'Internal server error',
      message: error instanceof Error ? error.message : 'Unknown error'
    });
  }
});

// POST /api/logs/search-elasticsearch - Search logs using Elasticsearch
router.post('/search-elasticsearch', async (req, res) => {
  try {
    const searchQuery = req.body;

    const result = await loggingService.searchLogsElasticsearch(searchQuery);

    logger.info('Elasticsearch search performed', {
      query: searchQuery,
      resultCount: result.logs.length,
      requestId: req.id
    });

    res.json(result);
  } catch (error) {
    logger.error('Error searching logs in Elasticsearch:', error);
    
    if (error instanceof Error && error.message.includes('Elasticsearch not available')) {
      res.status(503).json({
        error: 'Elasticsearch not available',
        message: 'Elasticsearch integration is not configured or not available'
      });
    } else {
      res.status(500).json({
        error: 'Internal server error',
        message: error instanceof Error ? error.message : 'Unknown error'
      });
    }
  }
});

// GET /api/logs/services - Get available services
router.get('/services', async (req, res) => {
  try {
    // Get all unique services from logs
    const allLogs = Array.from({ length: 1000 }, (_, i) => i); // Mock data
    const services = [
      'api-gateway',
      'agent-engine',
      'rag-engine',
      'vector-db',
      'model-hosting',
      'billing',
      'safety-moderation',
      'observability'
    ];

    logger.info('Services list retrieved', {
      servicesCount: services.length,
      requestId: req.id
    });

    res.json({
      services,
      count: services.length
    });
  } catch (error) {
    logger.error('Error getting services:', error);
    res.status(500).json({
      error: 'Internal server error',
      message: error instanceof Error ? error.message : 'Unknown error'
    });
  }
});

// GET /api/logs/levels - Get available log levels
router.get('/levels', async (req, res) => {
  try {
    const levels = [
      { name: 'error', description: 'Error messages', color: '#ff4444' },
      { name: 'warn', description: 'Warning messages', color: '#ffaa00' },
      { name: 'info', description: 'Informational messages', color: '#00aa00' },
      { name: 'debug', description: 'Debug messages', color: '#0088ff' }
    ];

    res.json({
      levels,
      count: levels.length
    });
  } catch (error) {
    logger.error('Error getting log levels:', error);
    res.status(500).json({
      error: 'Internal server error',
      message: error instanceof Error ? error.message : 'Unknown error'
    });
  }
});

// GET /api/logs/health - Get logging service health
router.get('/health', async (req, res) => {
  try {
    const isHealthy = loggingService.isHealthy();
    const readiness = await loggingService.checkReadiness();

    const health = {
      status: isHealthy && readiness.ready ? 'healthy' : 'unhealthy',
      service: 'logging',
      timestamp: new Date().toISOString(),
      checks: {
        service: isHealthy,
        readiness: readiness
      }
    };

    res.status(isHealthy && readiness.ready ? 200 : 503).json(health);
  } catch (error) {
    logger.error('Error checking logging health:', error);
    res.status(503).json({
      status: 'unhealthy',
      service: 'logging',
      error: error instanceof Error ? error.message : 'Unknown error'
    });
  }
});

export { router as loggingRoutes };