import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import compression from 'compression';
import morgan from 'morgan';
import rateLimit from 'express-rate-limit';
import dotenv from 'dotenv';
import { tracingService } from './services/tracing-service';
import { loggingService } from './services/logging-service';
import { metricsService } from './services/metrics-service';
import { alertingService } from './services/alerting-service';
import { healthMonitor } from './services/health-monitor';
import { tracingRoutes } from './routes/tracing';
import { loggingRoutes } from './routes/logging';
import { metricsRoutes } from './routes/metrics';
import { alertingRoutes } from './routes/alerting';
import { healthRoutes } from './routes/health';
import { dashboardRoutes } from './routes/dashboard';
import winston from 'winston';

// Load environment variables
dotenv.config();

const app = express();
const PORT = process.env.OBSERVABILITY_PORT || 3007;

// Configure Winston logger
const logger = winston.createLogger({
  level: 'info',
  format: winston.format.combine(
    winston.format.timestamp(),
    winston.format.errors({ stack: true }),
    winston.format.json()
  ),
  defaultMeta: { service: 'observability-service' },
  transports: [
    new winston.transports.Console(),
    new winston.transports.File({ filename: 'logs/error.log', level: 'error' }),
    new winston.transports.File({ filename: 'logs/combined.log' })
  ]
});

// Initialize services
async function initializeServices() {
  try {
    await tracingService.initialize();
    await loggingService.initialize();
    await metricsService.initialize();
    await alertingService.initialize();
    await healthMonitor.initialize();
    logger.info('All observability services initialized successfully');
  } catch (error) {
    logger.error('Failed to initialize observability services:', error);
    process.exit(1);
  }
}

// Security middleware
app.use(helmet({
  contentSecurityPolicy: false // Allow dashboard iframe embedding
}));
app.use(cors({
  origin: process.env.ALLOWED_ORIGINS?.split(',') || ['http://localhost:3000'],
  credentials: true
}));

// Rate limiting
const limiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 1000, // limit each IP to 1000 requests per windowMs
  message: 'Too many requests from this IP, please try again later.'
});
app.use(limiter);

// Body parsing and compression
app.use(compression());
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true, limit: '10mb' }));

// Logging middleware
app.use(morgan('combined', {
  stream: {
    write: (message: string) => logger.info(message.trim())
  }
}));

// Request ID middleware
app.use((req, res, next) => {
  req.id = require('uuid').v4();
  res.setHeader('X-Request-ID', req.id);
  next();
});

// Health check endpoint
app.get('/health', (req, res) => {
  res.json({
    status: 'healthy',
    timestamp: new Date().toISOString(),
    service: 'observability',
    version: '1.0.0',
    uptime: process.uptime(),
    memory: process.memoryUsage(),
    services: {
      tracing: tracingService.isHealthy(),
      logging: loggingService.isHealthy(),
      metrics: metricsService.isHealthy(),
      alerting: alertingService.isHealthy(),
      health: healthMonitor.isHealthy()
    }
  });
});

// Readiness check
app.get('/ready', async (req, res) => {
  try {
    const healthChecks = await Promise.all([
      tracingService.checkReadiness(),
      loggingService.checkReadiness(),
      metricsService.checkReadiness(),
      alertingService.checkReadiness()
    ]);

    const allReady = healthChecks.every(check => check.ready);

    if (allReady) {
      res.status(200).json({
        status: 'ready',
        timestamp: new Date().toISOString(),
        checks: {
          tracing: healthChecks[0],
          logging: healthChecks[1],
          metrics: healthChecks[2],
          alerting: healthChecks[3]
        }
      });
    } else {
      res.status(503).json({
        status: 'not ready',
        timestamp: new Date().toISOString(),
        checks: {
          tracing: healthChecks[0],
          logging: healthChecks[1],
          metrics: healthChecks[2],
          alerting: healthChecks[3]
        }
      });
    }
  } catch (error) {
    logger.error('Readiness check failed:', error);
    res.status(503).json({
      status: 'error',
      message: 'Readiness check failed',
      timestamp: new Date().toISOString()
    });
  }
});

// Mount API routes
app.use('/api/tracing', tracingRoutes);
app.use('/api/logs', loggingRoutes);
app.use('/api/metrics', metricsRoutes);
app.use('/api/alerts', alertingRoutes);
app.use('/api/health', healthRoutes);
app.use('/dashboard', dashboardRoutes);

// Prometheus metrics endpoint
app.get('/metrics', metricsService.getPrometheusHandler());

// Error handling middleware
app.use((error: any, req: any, res: any, next: any) => {
  logger.error('Unhandled error:', error);
  loggingService.logError('UNHANDLED_ERROR', error, {
    requestId: req.id,
    method: req.method,
    url: req.url,
    userAgent: req.get('User-Agent'),
    ip: req.ip
  });
  
  res.status(error.status || 500).json({
    error: {
      message: error.message || 'Internal Server Error',
      requestId: req.id,
      timestamp: new Date().toISOString()
    }
  });
});

// 404 handler
app.use('*', (req, res) => {
  res.status(404).json({
    error: {
      message: 'Endpoint not found',
      requestId: req.id,
      timestamp: new Date().toISOString(),
      method: req.method,
      url: req.originalUrl
    }
  });
});

// Graceful shutdown handling
process.on('SIGTERM', async () => {
  logger.info('SIGTERM received, shutting down gracefully');
  
  try {
    await Promise.all([
      tracingService.shutdown(),
      loggingService.shutdown(),
      metricsService.shutdown(),
      alertingService.shutdown(),
      healthMonitor.shutdown()
    ]);
    
    logger.info('All services shut down successfully');
    process.exit(0);
  } catch (error) {
    logger.error('Error during shutdown:', error);
    process.exit(1);
  }
});

process.on('SIGINT', async () => {
  logger.info('SIGINT received, shutting down gracefully');
  
  try {
    await Promise.all([
      tracingService.shutdown(),
      loggingService.shutdown(),
      metricsService.shutdown(),
      alertingService.shutdown(),
      healthMonitor.shutdown()
    ]);
    
    logger.info('All services shut down successfully');
    process.exit(0);
  } catch (error) {
    logger.error('Error during shutdown:', error);
    process.exit(1);
  }
});

// Start server
async function startServer() {
  try {
    await initializeServices();
    
    const server = app.listen(PORT, () => {
      logger.info(`🚀 Observability Service running on port ${PORT}`);
      logger.info(`📊 Dashboard available at http://localhost:${PORT}/dashboard`);
      logger.info(`📈 Metrics available at http://localhost:${PORT}/metrics`);
      logger.info(`🏥 Health check at http://localhost:${PORT}/health`);
    });

    // Store server reference for graceful shutdown
    (app as any).server = server;
    
    return server;
  } catch (error) {
    logger.error('Failed to start server:', error);
    process.exit(1);
  }
}

startServer().catch((error) => {
  logger.error('Failed to start observability service:', error);
  process.exit(1);
});

export { app, logger };