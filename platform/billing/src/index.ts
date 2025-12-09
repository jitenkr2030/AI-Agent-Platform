import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import compression from 'compression';
import { createServer } from 'http';
import dotenv from 'dotenv';
import { logger } from './utils/logger';
import { healthCheck } from './utils/health';
import { metricsMiddleware, register } from './utils/metrics';
import { errorHandler } from './middleware/error';
import { authMiddleware } from './middleware/auth';
import { rateLimiter } from './middleware/rateLimiter';
import { circuitBreakerMiddleware } from './middleware/circuitBreaker';
import { usageRouter } from './routes/usage';
import { subscriptionsRouter } from './routes/subscriptions';
import { invoicesRouter } from './routes/invoices';
import { plansRouter } from './routes/plans';
import { webhookRouter } from './routes/webhooks';
import { alertsRouter } from './routes/alerts';
import { reportsRouter } from './routes/reports';
import { BillingEngine } from './services/billing-engine';
import { UsageTracker } from './services/usage-tracker';
import { SubscriptionManager } from './services/subscription-manager';
import { InvoiceGenerator } from './services/invoice-generator';
import { AlertManager } from './services/alert-manager';
import { StripeService } from './services/stripe-service';
import { initDatabase } from './utils/database';
import { initRedis } from './utils/redis';
import { startCronJobs } from './services/cron-jobs';

// Load environment variables
dotenv.config();

const app = express();
const server = createServer(app);

const PORT = process.env.PORT || 3005;
const BILLING_SERVICE_PORT = parseInt(process.env.BILLING_SERVICE_PORT || '3005');

// Core services
const billingEngine = new BillingEngine();
const usageTracker = new UsageTracker();
const subscriptionManager = new SubscriptionManager();
const invoiceGenerator = new InvoiceGenerator();
const alertManager = new AlertManager();
const stripeService = new StripeService();

// Initialize databases
async function initializeServices(): Promise<void> {
  try {
    // Initialize database
    await initDatabase();
    logger.info('Billing database initialized');

    // Initialize Redis
    await initRedis();
    logger.info('Billing Redis initialized');

    // Initialize core services
    await billingEngine.initialize();
    logger.info('Billing Engine initialized');

    await usageTracker.initialize();
    logger.info('Usage Tracker initialized');

    await subscriptionManager.initialize();
    logger.info('Subscription Manager initialized');

    await invoiceGenerator.initialize();
    logger.info('Invoice Generator initialized');

    await alertManager.initialize();
    logger.info('Alert Manager initialized');

    await stripeService.initialize();
    logger.info('Stripe Service initialized');

    // Start cron jobs for billing operations
    startCronJobs();
    logger.info('Billing cron jobs started');

  } catch (error) {
    logger.error('Failed to initialize billing services:', error);
    throw error;
  }
}

// Security middleware
app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      styleSrc: ["'self'", "'unsafe-inline'"],
      scriptSrc: ["'self'"],
      imgSrc: ["'self'", "data:", "https:"],
      connectSrc: ["'self'", "https://api.stripe.com"]
    },
  },
  hsts: {
    maxAge: 31536000,
    includeSubDomains: true,
    preload: true
  }
}));

app.use(cors({
  origin: process.env.CORS_ORIGIN?.split(',') || ['http://localhost:3000', 'http://localhost:3001'],
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization', 'X-Tenant-ID', 'X-Request-ID', 'Stripe-Signature']
}));

app.use(compression());
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true, limit: '10mb' }));

// Request logging and correlation
app.use(morgan('combined', {
  stream: { write: (message) => logger.info(message.trim()) }
}));

// Add request ID middleware
app.use((req, res, next) => {
  const requestId = req.headers['x-request-id'] || crypto.randomUUID();
  req.requestId = requestId as string;
  res.setHeader('X-Request-ID', requestId);
  next();
});

// Rate limiting
app.use(rateLimiter({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 1000, // Higher limit for billing operations
  message: 'Too many requests from this IP'
}));

// Metrics collection
app.use(metricsMiddleware);

// Health check endpoint (no auth required)
app.get('/health', async (req, res) => {
  try {
    const health = await healthCheck();
    res.status(health.status === 'healthy' ? 200 : 503).json(health);
  } catch (error) {
    logger.error('Health check failed:', error);
    res.status(503).json({ status: 'unhealthy', error: 'Health check failed' });
  }
});

// Readiness probe
app.get('/ready', (req, res) => {
  res.json({ 
    status: 'ready',
    timestamp: new Date().toISOString(),
    services: {
      billingEngine: billingEngine.isReady(),
      usageTracker: usageTracker.isReady(),
      subscriptionManager: subscriptionManager.isReady(),
      stripeService: stripeService.isReady(),
      database: true,
      redis: true
    }
  });
});

// Metrics endpoint
app.get('/metrics', (req, res) => {
  res.set('Content-Type', register.contentType);
  res.end(register.metrics());
});

// Webhook endpoints (require special handling)
app.use('/webhooks/stripe', webhookRouter);

// Public API routes (require authentication)
app.use('/api/v1/usage', authMiddleware, circuitBreakerMiddleware('stripe'), usageRouter);
app.use('/api/v1/subscriptions', authMiddleware, circuitBreakerMiddleware('stripe'), subscriptionsRouter);
app.use('/api/v1/invoices', authMiddleware, invoicesRouter);
app.use('/api/v1/plans', authMiddleware, plansRouter);
app.use('/api/v1/alerts', authMiddleware, alertsRouter);
app.use('/api/v1/reports', authMiddleware, reportsRouter);

// Error handling
app.use(errorHandler);

// Graceful shutdown
process.on('SIGTERM', async () => {
  logger.info('SIGTERM received, shutting down gracefully');
  
  server.close(() => {
    logger.info('HTTP server closed');
  });

  try {
    await billingEngine.shutdown();
    await usageTracker.shutdown();
    await subscriptionManager.shutdown();
    await invoiceGenerator.shutdown();
    await alertManager.shutdown();
    await stripeService.shutdown();
    
    logger.info('All billing services shutdown complete');
  } catch (error) {
    logger.error('Error during billing services shutdown:', error);
  }
  
  process.exit(0);
});

process.on('SIGINT', async () => {
  logger.info('SIGINT received, shutting down gracefully');
  
  server.close(() => {
    logger.info('HTTP server closed');
  });

  try {
    await billingEngine.shutdown();
    await usageTracker.shutdown();
    await subscriptionManager.shutdown();
    await invoiceGenerator.shutdown();
    await alertManager.shutdown();
    await stripeService.shutdown();
    
    logger.info('All billing services shutdown complete');
  } catch (error) {
    logger.error('Error during billing services shutdown:', error);
  }
  
  process.exit(0);
});

// Start server
async function startServer() {
  try {
    await initializeServices();

    server.listen(BILLING_SERVICE_PORT, () => {
      logger.info(`Billing Service listening on port ${BILLING_SERVICE_PORT}`);
      logger.info(`Health check available at http://localhost:${BILLING_SERVICE_PORT}/health`);
      logger.info(`Metrics available at http://localhost:${BILLING_SERVICE_PORT}/metrics`);
      logger.info(`Stripe webhooks at http://localhost:${BILLING_SERVICE_PORT}/webhooks/stripe`);
    });

  } catch (error) {
    logger.error('Failed to start billing server:', error);
    process.exit(1);
  }
}

// Handle unhandled promise rejections
process.on('unhandledRejection', (reason, promise) => {
  logger.error('Unhandled Rejection at:', promise, 'reason:', reason);
  process.exit(1);
});

process.on('uncaughtException', (error) => {
  logger.error('Uncaught Exception:', error);
  process.exit(1);
});

startServer();

export { app, server };