import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import compression from 'compression';
import { createServer } from 'http';
import { Server as SocketIOServer } from 'socket.io';
import dotenv from 'dotenv';
import { logger } from './utils/logger';
import { healthCheck } from './utils/health';
import { metricsMiddleware, register } from './utils/metrics';
import { errorHandler } from './middleware/error';
import { authMiddleware } from './middleware/auth';
import { rateLimiter } from './middleware/rateLimiter';
import { circuitBreakerMiddleware } from './middleware/circuitBreaker';
import { inferenceRouter } from './routes/inference';
import { modelsRouter } from './routes/models';
import { scalingRouter } from './routes/scaling';
import { billingRouter } from './routes/billing';
import { ModelHostingEngine } from './services/model-hosting-engine';
import { GPUManager } from './services/gpu-manager';
import { LoadBalancer } from './services/load-balancer';
import { StreamingService } from './services/streaming';
import { initDatabase } from './utils/database';
import { startGPUMonitor } from './services/gpu-monitor';
import { setupWebSocket } from './services/websocket';

// Load environment variables
dotenv.config();

const app = express();
const server = createServer(app);
const io = new SocketIOServer(server, {
  cors: {
    origin: process.env.CORS_ORIGIN || "*",
    methods: ["GET", "POST"]
  }
});

const PORT = process.env.PORT || 3004;
const MODEL_HOSTING_SERVICE_PORT = parseInt(process.env.MODEL_HOSTING_SERVICE_PORT || '3004');

// Core services
const modelHostingEngine = new ModelHostingEngine();
const gpuManager = new GPUManager();
const loadBalancer = new LoadBalancer();
const streamingService = new StreamingService(io);

// Initialize database
initDatabase().then(() => {
  logger.info('Model Hosting database initialized');
}).catch((error) => {
  logger.error('Failed to initialize database:', error);
});

// Security middleware
app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      styleSrc: ["'self'", "'unsafe-inline'"],
      scriptSrc: ["'self'"],
      imgSrc: ["'self'", "data:", "https:"],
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
  allowedHeaders: ['Content-Type', 'Authorization', 'X-Tenant-ID', 'X-Request-ID']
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
  max: 100, // limit each IP to 100 requests per windowMs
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
      gpuManager: gpuManager.isReady(),
      loadBalancer: loadBalancer.isReady(),
      database: true
    }
  });
});

// Metrics endpoint
app.get('/metrics', (req, res) => {
  res.set('Content-Type', register.contentType);
  res.end(register.metrics());
});

// API routes (require authentication)
app.use('/api/v1/inference', authMiddleware, circuitBreakerMiddleware, inferenceRouter);
app.use('/api/v1/models', authMiddleware, modelsRouter);
app.use('/api/v1/scaling', authMiddleware, scalingRouter);
app.use('/api/v1/billing', authMiddleware, billingRouter);

// WebSocket for streaming
setupWebSocket(io, streamingService);

// Error handling
app.use(errorHandler);

// Graceful shutdown
process.on('SIGTERM', async () => {
  logger.info('SIGTERM received, shutting down gracefully');
  
  server.close(() => {
    logger.info('HTTP server closed');
  });

  await modelHostingEngine.shutdown();
  await gpuManager.shutdown();
  await loadBalancer.shutdown();
  await streamingService.shutdown();
  
  process.exit(0);
});

process.on('SIGINT', async () => {
  logger.info('SIGINT received, shutting down gracefully');
  
  server.close(() => {
    logger.info('HTTP server closed');
  });

  await modelHostingEngine.shutdown();
  await gpuManager.shutdown();
  await loadBalancer.shutdown();
  await streamingService.shutdown();
  
  process.exit(0);
});

// Start server
async function startServer() {
  try {
    // Initialize GPU manager
    await gpuManager.initialize();
    logger.info('GPU Manager initialized');

    // Initialize load balancer
    await loadBalancer.initialize();
    logger.info('Load Balancer initialized');

    // Initialize model hosting engine
    await modelHostingEngine.initialize();
    logger.info('Model Hosting Engine initialized');

    // Start GPU monitoring
    startGPUMonitor();
    logger.info('GPU Monitor started');

    // Start the server
    server.listen(MODEL_HOSTING_SERVICE_PORT, () => {
      logger.info(`Model Hosting Service listening on port ${MODEL_HOSTING_SERVICE_PORT}`);
      logger.info(`Health check available at http://localhost:${MODEL_HOSTING_SERVICE_PORT}/health`);
      logger.info(`Metrics available at http://localhost:${MODEL_HOSTING_SERVICE_PORT}/metrics`);
    });

  } catch (error) {
    logger.error('Failed to start server:', error);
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

export { app, server, io };