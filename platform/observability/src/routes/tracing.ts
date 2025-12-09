import express from 'express';
import Joi from 'joi';
import { tracingService } from '../services/tracing-service';
import winston from 'winston';

const router = express.Router();
const logger = winston.createLogger({
  level: 'info',
  format: winston.format.combine(
    winston.format.timestamp(),
    winston.format.json()
  ),
  defaultMeta: { service: 'observability-tracing-routes' },
  transports: [
    new winston.transports.Console()
  ]
});

// Validation schemas
const traceQuerySchema = Joi.object({
  serviceName: Joi.string().optional(),
  operationName: Joi.string().optional(),
  startTime: Joi.date().optional(),
  endTime: Joi.date().optional(),
  status: Joi.string().valid('SUCCESS', 'ERROR', 'TIMEOUT').optional(),
  limit: Joi.number().min(1).max(1000).default(100),
  offset: Joi.number().min(0).default(0)
});

const createSpanSchema = Joi.object({
  operationName: Joi.string().required(),
  serviceName: Joi.string().required(),
  tags: Joi.object().optional()
});

const traceFunctionSchema = Joi.object({
  operationName: Joi.string().required(),
  serviceName: Joi.string().required(),
  functionData: Joi.string().optional(),
  tags: Joi.object().optional()
});

// GET /api/tracing - Query traces
router.get('/', async (req, res) => {
  try {
    const { error, value } = traceQuerySchema.validate(req.query);
    if (error) {
      return res.status(400).json({
        error: 'Validation error',
        details: error.details
      });
    }

    const result = await tracingService.queryTraces(value);

    logger.info('Traces queried', {
      query: value,
      resultCount: result.traces.length,
      requestId: req.id
    });

    res.json(result);
  } catch (error) {
    logger.error('Error querying traces:', error);
    res.status(500).json({
      error: 'Internal server error',
      message: error instanceof Error ? error.message : 'Unknown error'
    });
  }
});

// GET /api/tracing/:traceId - Get specific trace
router.get('/:traceId', async (req, res) => {
  try {
    const { traceId } = req.params;
    const trace = await tracingService.getTrace(traceId);

    if (!trace) {
      return res.status(404).json({
        error: 'Trace not found',
        traceId
      });
    }

    logger.info('Trace retrieved', {
      traceId,
      requestId: req.id
    });

    res.json(trace);
  } catch (error) {
    logger.error('Error getting trace:', error);
    res.status(500).json({
      error: 'Internal server error',
      message: error instanceof Error ? error.message : 'Unknown error'
    });
  }
});

// GET /api/tracing/stats - Get trace statistics
router.get('/stats', async (req, res) => {
  try {
    const { startTime, endTime } = req.query;
    
    const timeRange = startTime && endTime ? {
      start: new Date(startTime as string),
      end: new Date(endTime as string)
    } : undefined;

    const stats = await tracingService.getTraceStats(timeRange);

    logger.info('Trace stats retrieved', {
      timeRange,
      requestId: req.id
    });

    res.json(stats);
  } catch (error) {
    logger.error('Error getting trace stats:', error);
    res.status(500).json({
      error: 'Internal server error',
      message: error instanceof Error ? error.message : 'Unknown error'
    });
  }
});

// GET /api/tracing/metrics/:serviceName - Get service-specific metrics
router.get('/metrics/:serviceName', async (req, res) => {
  try {
    const { serviceName } = req.params;
    const { startTime, endTime } = req.query;
    
    const timeRange = startTime && endTime ? {
      start: new Date(startTime as string),
      end: new Date(endTime as string)
    } : undefined;

    const metrics = await tracingService.getServiceMetrics(serviceName, timeRange);

    logger.info('Service metrics retrieved', {
      serviceName,
      timeRange,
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

// POST /api/tracing/span - Create a new span
router.post('/span', async (req, res) => {
  try {
    const { error, value } = createSpanSchema.validate(req.body);
    if (error) {
      return res.status(400).json({
        error: 'Validation error',
        details: error.details
      });
    }

    const span = tracingService.createSpan(value.operationName, value.serviceName, value.tags);

    logger.info('Span created', {
      operationName: value.operationName,
      serviceName: value.serviceName,
      requestId: req.id
    });

    res.status(201).json({
      message: 'Span created successfully',
      spanId: span.spanContext().spanId,
      traceId: span.spanContext().traceId
    });
  } catch (error) {
    logger.error('Error creating span:', error);
    res.status(500).json({
      error: 'Internal server error',
      message: error instanceof Error ? error.message : 'Unknown error'
    });
  }
});

// POST /api/tracing/trace-function - Trace function execution
router.post('/trace-function', async (req, res) => {
  try {
    const { error, value } = traceFunctionSchema.validate(req.body);
    if (error) {
      return res.status(400).json({
        error: 'Validation error',
        details: error.details
      });
    }

    // Create a mock function to trace
    const mockFunction = async (span: any) => {
      // Simulate some work
      await new Promise(resolve => setTimeout(resolve, Math.random() * 1000));
      
      // Simulate random success/failure
      if (Math.random() > 0.9) {
        throw new Error('Simulated function error');
      }
      
      return { result: 'success', data: value.functionData || 'mock data' };
    };

    const result = await tracingService.traceFunction(
      value.operationName,
      value.serviceName,
      mockFunction,
      value.tags
    );

    logger.info('Function traced', {
      operationName: value.operationName,
      serviceName: value.serviceName,
      requestId: req.id
    });

    res.json({
      message: 'Function executed and traced successfully',
      result
    });
  } catch (error) {
    logger.error('Error tracing function:', error);
    res.status(500).json({
      error: 'Function execution failed',
      message: error instanceof Error ? error.message : 'Unknown error'
    });
  }
});

// POST /api/tracing/:traceId/log - Add log to trace
router.post('/:traceId/log', async (req, res) => {
  try {
    const { traceId } = req.params;
    const { level, message, fields } = req.body;

    if (!level || !message) {
      return res.status(400).json({
        error: 'Missing required fields',
        required: ['level', 'message']
      });
    }

    tracingService.addTraceLog(traceId, level, message, fields);

    logger.info('Trace log added', {
      traceId,
      level,
      message,
      requestId: req.id
    });

    res.json({
      message: 'Log added to trace successfully'
    });
  } catch (error) {
    logger.error('Error adding trace log:', error);
    res.status(500).json({
      error: 'Internal server error',
      message: error instanceof Error ? error.message : 'Unknown error'
    });
  }
});

// POST /api/tracing/export - Export traces
router.post('/export', async (req, res) => {
  try {
    const { format = 'json', query } = req.body;

    if (!['json', 'jaeger'].includes(format)) {
      return res.status(400).json({
        error: 'Invalid format',
        supportedFormats: ['json', 'jaeger']
      });
    }

    const exportedData = await tracingService.exportTraces(format);

    logger.info('Traces exported', {
      format,
      query,
      requestId: req.id
    });

    if (format === 'json') {
      res.json(exportedData);
    } else {
      // For Jaeger format, return as JSON but with appropriate headers
      res.setHeader('Content-Type', 'application/json');
      res.json(exportedData);
    }
  } catch (error) {
    logger.error('Error exporting traces:', error);
    res.status(500).json({
      error: 'Internal server error',
      message: error instanceof Error ? error.message : 'Unknown error'
    });
  }
});

// GET /api/tracing/health - Get tracing service health
router.get('/health', async (req, res) => {
  try {
    const isHealthy = tracingService.isHealthy();
    const readiness = await tracingService.checkReadiness();

    const health = {
      status: isHealthy && readiness.ready ? 'healthy' : 'unhealthy',
      service: 'tracing',
      timestamp: new Date().toISOString(),
      checks: {
        service: isHealthy,
        readiness: readiness
      }
    };

    res.status(isHealthy && readiness.ready ? 200 : 503).json(health);
  } catch (error) {
    logger.error('Error checking tracing health:', error);
    res.status(503).json({
      status: 'unhealthy',
      service: 'tracing',
      error: error instanceof Error ? error.message : 'Unknown error'
    });
  }
});

export { router as tracingRoutes };