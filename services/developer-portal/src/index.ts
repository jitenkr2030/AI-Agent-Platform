import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import compression from 'compression';
import rateLimit from 'express-rate-limit';
import session from 'express-session';
import RedisStore from 'connect-redis';
import { createServer } from 'http';
import { Server } from 'socket.io';
import path from 'path';
import dotenv from 'dotenv';
import winston from 'winston';

// Import services
import { DatabaseService } from './services/database';
import { RedisService } from './services/redis';
import { AuthService } from './services/auth';
import { DocumentationService } from './services/documentation';
import { CodeExampleService } from './services/code-example';
import { SDKService } from './services/sdk';
import { TestingService } from './services/testing';
import { SocketService } from './services/socket';
import { MonitoringService } from './services/monitoring';

// Import routes
import { authRoutes } from './routes/auth';
import { documentationRoutes } from './routes/documentation';
import { codeExampleRoutes } from './routes/code-examples';
import { sdkRoutes } from './routes/sdk';
import { testingRoutes } from './routes/testing';
import { apiRoutes } from './routes/api';
import { healthRoutes } from './routes/health';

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
  defaultMeta: { service: 'developer-portal' },
  transports: [
    new winston.transports.File({ filename: 'logs/error.log', level: 'error' }),
    new winston.transports.File({ filename: 'logs/combined.log' }),
    new winston.transports.Console({
      format: winston.format.simple()
    })
  ]
});

class DeveloperPortalServer {
  private app: express.Application;
  private server: any;
  private io: Server;
  private database: DatabaseService;
  private redis: RedisService;
  private auth: AuthService;
  private documentation: DocumentationService;
  private codeExample: CodeExampleService;
  private sdk: SDKService;
  private testing: TestingService;
  private socket: SocketService;
  private monitoring: MonitoringService;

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
          scriptSrc: ["'self'", "'unsafe-inline'", "https://cdn.jsdelivr.net"],
          styleSrc: ["'self'", "'unsafe-inline'", "https://fonts.googleapis.com"],
          fontSrc: ["'self'", "https://fonts.gstatic.com"],
          imgSrc: ["'self'", "data:", "https:"],
          connectSrc: ["'self'", "ws:", "wss:"],
          frameSrc: ["'none'"],
          objectSrc: ["'none'"]
        }
      }
    }));

    // CORS configuration
    this.app.use(cors({
      origin: process.env.FRONTEND_URL || 'http://localhost:3000',
      credentials: true,
      methods: ['GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'OPTIONS'],
      allowedHeaders: ['Content-Type', 'Authorization', 'X-API-Key']
    }));

    // Compression
    this.app.use(compression());

    // Rate limiting
    const limiter = rateLimit({
      windowMs: 15 * 60 * 1000, // 15 minutes
      max: 1000, // limit each IP to 1000 requests per windowMs
      message: {
        error: 'Too many requests from this IP, please try again later.'
      },
      standardHeaders: true,
      legacyHeaders: false
    });
    this.app.use('/api/', limiter);

    // Body parsing
    this.app.use(express.json({ limit: '10mb' }));
    this.app.use(express.urlencoded({ extended: true, limit: '10mb' }));

    // Static files
    this.app.use('/static', express.static(path.join(__dirname, '../static')));
    this.app.use('/docs', express.static(path.join(__dirname, '../public/docs')));

    // Logging middleware
    this.app.use(loggingMiddleware);

    // Session configuration
    this.app.use(session({
      secret: process.env.SESSION_SECRET || 'developer-portal-secret',
      resave: false,
      saveUninitialized: false,
      store: undefined, // Will be set after Redis initialization
      cookie: {
        secure: process.env.NODE_ENV === 'production',
        httpOnly: true,
        maxAge: 24 * 60 * 60 * 1000 // 24 hours
      }
    }));
  }

  private async initializeServices(): Promise<void> {
    try {
      // Initialize database services
      this.database = new DatabaseService();
      await this.database.initialize();

      this.redis = new RedisService();
      await this.redis.initialize();

      // Update session store with Redis
      (this.app as any).session({
        store: new RedisStore({ client: this.redis.client })
      });

      // Initialize core services
      this.auth = new AuthService(this.database, this.redis);
      this.documentation = new DocumentationService();
      this.codeExample = new CodeExampleService();
      this.sdk = new SDKService();
      this.testing = new TestingService();
      this.monitoring = new MonitoringService();

      // Initialize WebSocket
      this.server = createServer(this.app);
      this.io = new Server(this.server, {
        cors: {
          origin: process.env.FRONTEND_URL || 'http://localhost:3000',
          methods: ['GET', 'POST']
        }
      });

      this.socket = new SocketService(this.io, this.redis);
      
      logger.info('All services initialized successfully');
    } catch (error) {
      logger.error('Failed to initialize services:', error);
      process.exit(1);
    }
  }

  private setupRoutes(): void {
    // Health check (no auth required)
    this.app.use('/health', healthRoutes());

    // Public routes (no auth required)
    this.app.use('/api/auth', authRoutes(this.auth));
    this.app.use('/api/docs', documentationRoutes(this.documentation));
    this.app.use('/api/examples', codeExampleRoutes(this.codeExample));
    this.app.use('/api/sdk', sdkRoutes(this.sdk));

    // Protected routes (auth required)
    this.app.use('/api/testing', authMiddleware, testingRoutes(this.testing));
    this.app.use('/api/admin', authMiddleware, apiRoutes(this.documentation, this.codeExample, this.sdk));

    // Swagger UI for API documentation
    this.app.use('/api-docs', (req, res) => {
      res.sendFile(path.join(__dirname, '../public/swagger.html'));
    });

    // Serve main developer portal
    this.app.get('/', (req, res) => {
      res.sendFile(path.join(__dirname, '../public/index.html'));
    });

    // API documentation endpoints
    this.app.get('/docs/:service', async (req, res) => {
      try {
        const { service } = req.params;
        const docs = await this.documentation.getServiceDocumentation(service);
        res.json(docs);
      } catch (error) {
        res.status(500).json({ error: 'Failed to fetch documentation' });
      }
    });

    // Code examples
    this.app.get('/examples/:language/:service', async (req, res) => {
      try {
        const { language, service } = req.params;
        const examples = await this.codeExample.getExamples(language, service);
        res.json(examples);
      } catch (error) {
        res.status(500).json({ error: 'Failed to fetch code examples' });
      }
    });

    // SDK downloads
    this.app.get('/sdk/:language/:version', async (req, res) => {
      try {
        const { language, version } = req.params;
        const sdkInfo = await this.sdk.getSDKInfo(language, version);
        res.json(sdkInfo);
      } catch (error) {
        res.status(500).json({ error: 'Failed to fetch SDK information' });
      }
    });

    // API testing playground
    this.app.get('/playground', authMiddleware, (req, res) => {
      res.sendFile(path.join(__dirname, '../public/playground.html'));
    });

    // Dashboard for developers
    this.app.get('/dashboard', authMiddleware, (req, res) => {
      res.sendFile(path.join(__dirname, '../public/dashboard.html'));
    });
  }

  private setupErrorHandling(): void {
    this.app.use(errorHandlerMiddleware);

    // 404 handler
    this.app.use('*', (req, res) => {
      res.status(404).json({
        error: 'Endpoint not found',
        path: req.originalUrl,
        method: req.method
      });
    });

    // Graceful shutdown
    process.on('SIGTERM', this.gracefulShutdown.bind(this));
    process.on('SIGINT', this.gracefulShutdown.bind(this));
  }

  private async gracefulShutdown(): Promise<void> {
    logger.info('Starting graceful shutdown...');

    try {
      // Close HTTP server
      if (this.server) {
        this.server.close();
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
    const port = process.env.PORT || 3010;
    
    try {
      // Start monitoring
      if (this.monitoring) {
        await this.monitoring.start();
      }

      // Start server
      this.server.listen(port, () => {
        logger.info(`Developer Portal server running on port ${port}`);
        logger.info(`API Documentation: http://localhost:${port}/api-docs`);
        logger.info(`Developer Portal: http://localhost:${port}/`);
        logger.info(`Testing Playground: http://localhost:${port}/playground`);
      });
    } catch (error) {
      logger.error('Failed to start server:', error);
      process.exit(1);
    }
  }
}

// Start the server
const server = new DeveloperPortalServer();
server.start().catch(error => {
  logger.error('Fatal error:', error);
  process.exit(1);
});

export default DeveloperPortalServer;