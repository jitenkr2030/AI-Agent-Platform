import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import { RateLimiterRedis } from 'rate-limiter-flexible';
import Redis from 'ioredis';
import dotenv from 'dotenv';
import winston from 'winston';
import 'winston-daily-rotate-file';

// Import routes
import moderationRoutes from './routes/moderation';
import policyRoutes from './routes/policy';
import contentRoutes from './routes/content';
import securityRoutes from './routes/security';

// Import services
import { SafetyEngine } from './services/safety-engine';
import { PolicyEngine } from './services/policy-engine';
import { ContentFilter } from './services/content-filter';
import { SecurityMonitor } from './services/security-monitor';
import { AuditLogger } from './services/audit-logger';
import { MetricsCollector } from './services/metrics-collector';

// Load environment variables
dotenv.config();

const app = express();
const PORT = process.env.SAFETY_SERVICE_PORT || 3005;

// Logger configuration
const transport = new winston.transports.DailyRotateFile({
  filename: 'logs/safety-%DATE%.log',
  datePattern: 'YYYY-MM-DD',
  maxSize: '20m',
  maxFiles: '14d'
});

const logger = winston.createLogger({
  level: 'info',
  format: winston.format.combine(
    winston.format.timestamp(),
    winston.format.json()
  ),
  transports: [
    transport,
    new winston.transports.Console({
      format: winston.format.simple()
    })
  ]
});

// Redis configuration
const redis = new Redis(process.env.REDIS_URL || 'redis://localhost:6379');

// Rate limiting configuration
const rateLimiter = new RateLimiterRedis({
  storeClient: redis,
  keyPrefix: 'safety_rate_limit',
  points: 100, // Number of requests
  duration: 60, // Per 60 seconds
});

// Middleware
app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      styleSrc: ["'self'", "'unsafe-inline'"],
      scriptSrc: ["'self'"],
      imgSrc: ["'self'", "data:", "https:"],
      connectSrc: ["'self'"],
      fontSrc: ["'self'"],
      objectSrc: ["'none'"],
      mediaSrc: ["'self'"],
      frameSrc: ["'none'"],
    },
  },
}));

app.use(cors({
  origin: process.env.ALLOWED_ORIGINS?.split(',') || ['http://localhost:3000'],
  credentials: true
}));

app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true, limit: '10mb' }));

// Rate limiting middleware
app.use(async (req, res, next) => {
  try {
    await rateLimiter.consume(req.ip);
    next();
  } catch (rejRes) {
    const secs = Math.round(rejRes.msBeforeNext / 1000) || 1;
    res.set('Retry-After', String(secs));
    res.status(429).json({
      error: 'Too Many Requests',
      message: 'Rate limit exceeded',
      retryAfter: secs
    });
  }
});

// Request logging middleware
app.use((req, res, next) => {
  logger.info(`${req.method} ${req.path}`, {
    ip: req.ip,
    userAgent: req.get('User-Agent'),
    timestamp: new Date().toISOString()
  });
  next();
});

// Initialize services
const safetyEngine = new SafetyEngine(logger);
const policyEngine = new PolicyEngine(logger);
const contentFilter = new ContentFilter(logger);
const securityMonitor = new SecurityMonitor(logger, redis);
const auditLogger = new AuditLogger(logger);
const metricsCollector = new MetricsCollector();

// Health check endpoint
app.get('/health', (req, res) => {
  res.json({
    status: 'healthy',
    service: 'safety-moderation',
    timestamp: new Date().toISOString(),
    version: '1.0.0'
  });
});

// Metrics endpoint
app.get('/metrics', async (req, res) => {
  try {
    const metrics = await metricsCollector.getMetrics();
    res.set('Content-Type', 'text/plain');
    res.send(metrics);
  } catch (error) {
    logger.error('Error generating metrics', { error });
    res.status(500).json({ error: 'Failed to generate metrics' });
  }
});

// API routes
app.use('/api/moderation', moderationRoutes);
app.use('/api/policy', policyRoutes);
app.use('/api/content', contentRoutes);
app.use('/api/security', securityRoutes);

// Error handling middleware
app.use((error: any, req: express.Request, res: express.Response, next: express.NextFunction) => {
  logger.error('Unhandled error', {
    error: error.message,
    stack: error.stack,
    url: req.url,
    method: req.method,
    ip: req.ip
  });

  res.status(error.status || 500).json({
    error: error.message || 'Internal Server Error',
    service: 'safety-moderation'
  });
});

// 404 handler
app.use('*', (req, res) => {
  res.status(404).json({
    error: 'Not Found',
    message: `Route ${req.originalUrl} not found`,
    service: 'safety-moderation'
  });
});

// Graceful shutdown
const gracefulShutdown = (signal: string) => {
  logger.info(`Received ${signal}. Starting graceful shutdown...`);
  
  server.close(async () => {
    logger.info('HTTP server closed');
    
    try {
      await redis.quit();
      logger.info('Redis connection closed');
      process.exit(0);
    } catch (error) {
      logger.error('Error during shutdown', { error });
      process.exit(1);
    }
  });
};

process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
process.on('SIGINT', () => gracefulShutdown('SIGINT'));

// Start server
const server = app.listen(PORT, () => {
  logger.info(`Safety & Moderation Service started on port ${PORT}`, {
    environment: process.env.NODE_ENV || 'development',
    timestamp: new Date().toISOString()
  });
});

export default app;