import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import compression from 'compression';
import rateLimit from 'express-rate-limit';
import { createServer } from 'http';
import { Server } from 'socket.io';
import path from 'path';
import dotenv from 'dotenv';
import winston from 'winston';

// Import services
import { DatabaseService } from './services/database';
import { RedisService } from './services/redis';
import { RoutingService } from './services/routing';
import { LoadBalancerService } from './services/load-balancer';
import { CircuitBreakerService } from './services/circuit-breaker';
import { HealthCheckService } from './services/health-check';
import { ServiceDiscoveryService } from './services/service-discovery';
import { RequestOrchestrationService } from './services/request-orchestration';
import { AuthenticationService } from './services/authentication';
import { MonitoringService } from './services/monitoring';
import { SocketService } from './services/socket';

// Import routes
import { routingRoutes } from './routes/routing';
import { healthRoutes } from './routes/health';
import { adminRoutes } from './routes/admin';

// Import middleware
import { authMiddleware } from './middleware/auth';
import { rateLimitMiddleware } from './middleware/rate-limit';
import { loggingMiddleware } from './middleware/logging';
import { errorHandlerMiddleware } from './middleware/error-handler';

// Load environment variables
dotenv.config();

// Configure logger
const logger = winston.createLogger({
  level: process.env.LOG_LEVEL || 'info',
  format: winston.format.combine(
    winston.format.timestamp(),
    winston.format.errors({ stack: true }),
    winston.format.json()
  ),
  defaultMeta: { service: 'complete-api-routing' },
  transports: [
    new winston.transports.File({ filename: 'logs/error.log', level: 'error' }),
    new winston.transports.File({ filename: 'logs/combined.log' }),
    new winston.transports.Console({
      format: winston.format.simple()
    })
  ]
});

class CompleteAPIRoutingServer {
  private app: express.Application;
  private server: any;
  private io: Server;
  
  // Core services
  private database: DatabaseService;
  private redis: RedisService;
  private routing: RoutingService;
  private loadBalancer: LoadBalancerService;
  private circuitBreaker: CircuitBreakerService;
  private healthCheck: HealthCheckService;
  private serviceDiscovery: ServiceDiscoveryService;
  private requestOrchestration: RequestOrchestrationService;
  private authentication: AuthenticationService;
  private monitoring: MonitoringService;
  private socket: SocketService;

  constructor() {
    this.app = express();
    this.setupMiddleware();
    this.initializeServices();
    this.setupRoutes();
    this.setupErrorHandling();
  }

  private setupMiddleware(): void {
    // Security middleware
    this.app.use(helmet({
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'self'"],
          scriptSrc: ["'self'", "'unsafe-inline'"],
          styleSrc: ["'self'", "'unsafe-inline'"],
          imgSrc: ["'self'", "data:", "https:"],
          connectSrc: ["'self'", "ws:", "wss:"],
          frameSrc: ["'none'"],
          objectSrc: ["'none'"]
        }
      }
    }));

    // CORS configuration
    this.app.use(cors({
      origin: process.env.ALLOWED_ORIGINS?.split(',') || [
        'http://localhost:3000',
        'https://localhost:3000',
        'http://localhost:3001',
        'https://localhost:3001'
      ],
      credentials: true,
      methods: ['GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'OPTIONS', 'HEAD'],
      allowedHeaders: [
        'Content-Type', 
        'Authorization', 
        'X-API-Key', 
        'X-Request-ID', 
        'X-Service-Version',
        'X-Client-Version'
      ]
    }));

    // Compression
    this.app.use(compression({
      threshold: 1024,
      filter: (req, res) => {
        if (req.headers['x-no-compression']) {
          return false;
        }
        return compression.filter(req, res);
      }
    }));

    // Global rate limiting
    const globalLimiter = rateLimit({
      windowMs: 15 * 60 * 1000, // 15 minutes
      max: 10000, // 10,000 requests per window
      message: {
        error: 'Too many requests from this IP, please try again later.',
        retryAfter: 15 * 60
      },
      standardHeaders: true,
      legacyHeaders: false,
      keyGenerator: (req) => {
        // Use API key or IP for rate limiting
        const apiKey = req.headers['x-api-key'] as string;
        return apiKey || req.ip || 'unknown';
      }
    });
    this.app.use(globalLimiter);

    // Body parsing
    this.app.use(express.json({ limit: '10mb' }));
    this.app.use(express.urlencoded({ extended: true, limit: '10mb' }));
    this.app.use(express.raw({ type: 'application/octet-stream', limit: '50mb' }));

    // Request ID middleware
    this.app.use((req, res, next) => {
      const requestId = req.headers['x-request-id'] as string || 
                       `${Date.now()}-${Math.random().toString(36).substr(2, 9)}`;
      (req as any).requestId = requestId;
      res.setHeader('X-Request-ID', requestId);
      next();
    });

    // Static files
    this.app.use('/static', express.static(path.join(__dirname, '../static')));

    // Logging middleware
    this.app.use(loggingMiddleware);
  }

  private async initializeServices(): Promise<void> {
    try {
      // Initialize database services
      this.database = new DatabaseService();
      await this.database.initialize();

      this.redis = new RedisService();
      await this.redis.initialize();

      // Initialize core routing services
      this.serviceDiscovery = new ServiceDiscoveryService(this.redis, this.database);
      await this.serviceDiscovery.initialize();

      this.healthCheck = new HealthCheckService(this.redis, this.serviceDiscovery);
      await this.healthCheck.initialize();

      this.loadBalancer = new LoadBalancerService(this.redis, this.healthCheck);
      await this.loadBalancer.initialize();

      this.circuitBreaker = new CircuitBreakerService(this.redis, this.healthCheck);
      await this.circuitBreaker.initialize();

      this.authentication = new AuthenticationService(this.database, this.redis);
      await this.authentication.initialize();

      this.monitoring = new MonitoringService(this.database, this.redis);
      await this.monitoring.initialize();

      // Initialize routing services
      this.routing = new RoutingService(
        this.loadBalancer,
        this.circuitBreaker,
        this.healthCheck,
        this.monitoring
      );

      this.requestOrchestration = new RequestOrchestrationService(
        this.routing,
        this.circuitBreaker,
        this.monitoring
      );

      // Initialize WebSocket
      this.server = createServer(this.app);
      this.io = new Server(this.server, {
        cors: {
          origin: process.env.ALLOWED_ORIGINS?.split(',') || [
            'http://localhost:3000',
            'https://localhost:3000'
          ],
          methods: ['GET', 'POST']
        }
      });

      this.socket = new SocketService(this.io, this.redis);
      
      logger.info('All routing services initialized successfully');
    } catch (error) {
      logger.error('Failed to initialize services:', error);
      process.exit(1);
    }
  }

  private setupRoutes(): void {
    // Health check (no auth required)
    this.app.use('/health', healthRoutes());

    // Core routing endpoints (authenticated)
    this.app.use('/api/v1', authMiddleware.authenticateToken, routingRoutes(
      this.routing,
      this.requestOrchestration,
      this.loadBalancer,
      this.circuitBreaker
    ));

    // Legacy routing (for backward compatibility)
    this.app.use('/api', authMiddleware.authenticateToken, routingRoutes(
      this.routing,
      this.requestOrchestration,
      this.loadBalancer,
      this.circuitBreaker
    ));

    // Proxy endpoints (direct service access)
    this.app.use('/proxy', authMiddleware.validateApiKey, async (req, res, next) => {
      try {
        await this.routing.handleProxyRequest(req, res);
      } catch (error) {
        next(error);
      }
    });

    // Aggregate endpoints (multiple service calls)
    this.app.use('/aggregate', authMiddleware.authenticateToken, async (req, res, next) => {
      try {
        await this.requestOrchestration.handleAggregateRequest(req, res);
      } catch (error) {
        next(error);
      }
    });

    // Admin endpoints
    this.app.use('/admin', authMiddleware.requireAdmin, adminRoutes(
      this.routing,
      this.loadBalancer,
      this.circuitBreaker,
      this.healthCheck,
      this.serviceDiscovery,
      this.monitoring
    ));

    // Service registration endpoints
    this.app.use('/register', async (req, res, next) => {
      try {
        await this.serviceDiscovery.registerService(req, res);
      } catch (error) {
        next(error);
      }
    });

    // Service discovery endpoints
    this.app.use('/discover', async (req, res, next) => {
      try {
        await this.serviceDiscovery.discoverService(req, res);
      } catch (error) {
        next(error);
      }
    });

    // Route metrics endpoint
    this.app.get('/metrics', async (req, res) => {
      try {
        const metrics = await this.monitoring.getRoutingMetrics();
        res.set('Content-Type', 'text/plain');
        res.send(metrics);
      } catch (error) {
        res.status(500).json({ error: 'Failed to get metrics' });
      }
    });

    // Service status endpoint
    this.app.get('/status', async (req, res) => {
      try {
        const status = await this.getSystemStatus();
        res.json(status);
      } catch (error) {
        res.status(500).json({ error: 'Failed to get system status' });
      }
    });

    // API documentation
    this.app.get('/docs', (req, res) => {
      res.sendFile(path.join(__dirname, '../public/docs.html'));
    });

    // Root endpoint
    this.app.get('/', (req, res) => {
      res.json({
        service: 'Complete API Routing',
        version: '1.0.0',
        status: 'operational',
        endpoints: {
          health: '/health',
          docs: '/docs',
          metrics: '/metrics',
          status: '/status',
          api_v1: '/api/v1',
          proxy: '/proxy',
          aggregate: '/aggregate',
          admin: '/admin'
        },
        timestamp: new Date().toISOString()
      });
    });
  }

  private setupErrorHandling(): void {
    this.app.use(errorHandlerMiddleware.errorHandler);

    // 404 handler
    this.app.use('*', (req, res) => {
      res.status(404).json({
        error: 'Route not found',
        path: req.originalUrl,
        method: req.method,
        timestamp: new Date().toISOString(),
        requestId: (req as any).requestId
      });
    });

    // Graceful shutdown
    process.on('SIGTERM', this.gracefulShutdown.bind(this));
    process.on('SIGINT', this.gracefulShutdown.bind(this));
  }

  private async getSystemStatus(): Promise<any> {
    try {
      const [
        serviceHealth,
        routingStats,
        loadBalancerStats,
        circuitBreakerStats
      ] = await Promise.all([
        this.healthCheck.getOverallHealth(),
        this.monitoring.getRoutingStats(),
        this.loadBalancer.getStats(),
        this.circuitBreaker.getStats()
      ]);

      return {
        status: serviceHealth.overall === 'healthy' ? 'operational' : 'degraded',
        timestamp: new Date().toISOString(),
        services: serviceHealth.services,
        routing: {
          totalRequests: routingStats.totalRequests,
          successfulRequests: routingStats.successfulRequests,
          failedRequests: routingStats.failedRequests,
          averageResponseTime: routingStats.averageResponseTime
        },
        loadBalancer: loadBalancerStats,
        circuitBreaker: circuitBreakerStats,
        uptime: process.uptime(),
        memory: process.memoryUsage(),
        version: '1.0.0'
      };
    } catch (error) {
      logger.error('Error getting system status:', error);
      return {
        status: 'error',
        timestamp: new Date().toISOString(),
        error: error instanceof Error ? error.message : 'Unknown error'
      };
    }
  }

  private async gracefulShutdown(): Promise<void> {
    logger.info('Starting graceful shutdown...');

    try {
      // Stop accepting new requests
      if (this.server) {
        this.server.close();
      }

      // Stop health checks
      if (this.healthCheck) {
        await this.healthCheck.stop();
      }

      // Close database connections
      if (this.database) {
        await this.database.close();
      }

      if (this.redis) {
        await this.redis.close();
      }

      logger.info('Graceful shutdown completed');
      process.exit(0);
    } catch (error) {
      logger.error('Error during shutdown:', error);
      process.exit(1);
    }
  }

  public async start(): Promise<void> {
    const port = process.env.PORT || 3020;
    
    try {
      // Start monitoring
      if (this.monitoring) {
        await this.monitoring.start();
      }

      // Start health monitoring
      if (this.healthCheck) {
        await this.healthCheck.start();
      }

      // Start service discovery
      if (this.serviceDiscovery) {
        await this.serviceDiscovery.start();
      }

      // Start server
      this.server.listen(port, () => {
        logger.info(`Complete API Routing server running on port ${port}`);
        logger.info(`API Documentation: http://localhost:${port}/docs`);
        logger.info(`Health Check: http://localhost:${port}/health`);
        logger.info(`Metrics: http://localhost:${port}/metrics`);
        logger.info(`System Status: http://localhost:${port}/status`);
        logger.info(`API v1: http://localhost:${port}/api/v1`);
        logger.info(`Admin Panel: http://localhost:${port}/admin`);
      });
    } catch (error) {
      logger.error('Failed to start server:', error);
      process.exit(1);
    }
  }
}

// Start the server
const server = new CompleteAPIRoutingServer();
server.start().catch(error => {
  logger.error('Fatal error:', error);
  process.exit(1);
});

export default CompleteAPIRoutingServer;