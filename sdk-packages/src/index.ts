import express, { Application } from 'express';
import { createServer } from 'http';
import { Server as SocketIOServer } from 'socket.io';
import cors from 'cors';
import helmet from 'helmet';
import compression from 'compression';
import mongoose from 'mongoose';
import multer from 'multer';

// Import routes
import authRoutes from './routes/auth';
import sdkRoutes from './routes/sdks';
import packageRoutes from './routes/packages';
import generatorRoutes from './routes/generator';
import documentationRoutes from './routes/documentation';
import downloadRoutes from './routes/downloads';
import analyticsRoutes from './routes/analytics';
import healthRoutes from './routes/health';

// Import middleware
import { errorHandler } from './middleware/error-handler';
import { requestLogger } from './middleware/logging';
import { authMiddleware } from './middleware/auth';
import { rateLimiter } from './middleware/rate-limit';

// Import services
import { DatabaseService } from './services/database';
import { RedisService } from './services/redis';
import { SocketService } from './services/socket';
import { SDKGeneratorService } from './services/sdk-generator';
import { PackageManagerService } from './services/package-manager';
import { DocumentationService } from './services/documentation';
import { AnalyticsService } from './services/analytics';
import { StorageService } from './services/storage';
import { TemplateService } from './services/template';

// Configuration
const PORT = process.env.PORT || 3013;
const NODE_ENV = process.env.NODE_ENV || 'development';
const MONGODB_URI = process.env.MONGODB_URI || 'mongodb://localhost:27017/sdk_packages';
const REDIS_URL = process.env.REDIS_URL || 'redis://localhost:6379';
const JWT_SECRET = process.env.JWT_SECRET || 'your-jwt-secret';

class SDKPackagesServer {
  private app: Application;
  private server: any;
  private io: SocketIOServer;
  private redis: RedisService;
  private database: DatabaseService;
  private socketService: SocketService;
  private sdkGenerator: SDKGeneratorService;
  private packageManager: PackageManagerService;
  private documentation: DocumentationService;
  private analytics: AnalyticsService;
  private storage: StorageService;
  private template: TemplateService;

  constructor() {
    this.app = express();
    this.server = createServer(this.app);
    this.io = new SocketIOServer(this.server, {
      cors: {
        origin: process.env.CORS_ORIGIN || "*",
        methods: ["GET", "POST", "PUT", "DELETE"],
        credentials: true
      },
      transports: ['websocket', 'polling']
    });

    // Initialize services
    this.database = new DatabaseService(MONGODB_URI);
    this.redis = new RedisService(REDIS_URL);
    this.socketService = new SocketService(this.io);
    this.sdkGenerator = new SDKGeneratorService();
    this.packageManager = new PackageManagerService(this.redis);
    this.documentation = new DocumentationService();
    this.analytics = new AnalyticsService();
    this.storage = new StorageService();
    this.template = new TemplateService();

    this.setupMiddleware();
    this.setupRoutes();
    this.setupErrorHandling();
    this.setupSocketHandlers();
  }

  private setupMiddleware(): void {
    // Security and performance middleware
    this.app.use(helmet({
      contentSecurityPolicy: NODE_ENV === 'production' ? undefined : false,
      crossOriginEmbedderPolicy: false
    }));
    
    this.app.use(compression());
    this.app.use(cors({
      origin: process.env.CORS_ORIGIN || "*",
      credentials: true,
      methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
      allowedHeaders: ['Content-Type', 'Authorization', 'X-Requested-With']
    }));

    // File upload configuration
    const upload = multer({
      storage: multer.memoryStorage(),
      limits: {
        fileSize: 50 * 1024 * 1024, // 50MB limit
        files: 10 // Max 10 files
      },
      fileFilter: (req, file, cb) => {
        // Allow specific file types
        const allowedTypes = [
          'application/json',
          'text/plain',
          'application/zip',
          'application/x-zip-compressed'
        ];
        if (allowedTypes.includes(file.mimetype)) {
          cb(null, true);
        } else {
          cb(new Error('Invalid file type'));
        }
      }
    });

    // Make upload available to routes
    this.app.use((req, res, next) => {
      (req as any).upload = upload;
      next();
    });

    // Body parsing
    this.app.use(express.json({ limit: '10mb' }));
    this.app.use(express.urlencoded({ extended: true, limit: '10mb' }));

    // Request logging
    this.app.use(requestLogger());

    // Rate limiting
    this.app.use(rateLimiter({
      windowMs: 15 * 60 * 1000, // 15 minutes
      max: 2000, // limit each IP to 2000 requests per windowMs
      message: 'Too many requests from this IP'
    }));

    // Health check endpoint (no auth required)
    this.app.get('/health', (req, res) => {
      res.json({ 
        status: 'healthy', 
        service: 'sdk-packages',
        timestamp: new Date().toISOString(),
        uptime: process.uptime()
      });
    });
  }

  private setupRoutes(): void {
    // Public routes
    this.app.use('/api/health', healthRoutes);
    this.app.use('/api/downloads', downloadRoutes);
    this.app.use('/api/docs', documentationRoutes);

    // Authentication routes
    this.app.use('/api/auth', authRoutes);

    // Protected routes
    this.app.use('/api/sdks', authMiddleware, sdkRoutes);
    this.app.use('/api/packages', authMiddleware, packageRoutes);
    this.app.use('/api/generator', authMiddleware, generatorRoutes);
    this.app.use('/api/analytics', authMiddleware, analyticsRoutes);

    // Static file serving for SDK downloads
    this.app.use('/static', express.static('public'));

    // 404 handler
    this.app.use('*', (req, res) => {
      res.status(404).json({
        error: 'Route not found',
        method: req.method,
        path: req.originalUrl,
        timestamp: new Date().toISOString()
      });
    });
  }

  private setupErrorHandling(): void {
    // Global error handler
    this.app.use(errorHandler);

    // Handle unhandled promise rejections
    process.on('unhandledRejection', (reason, promise) => {
      console.error('Unhandled Rejection at:', promise, 'reason:', reason);
      this.shutdown('Unhandled Rejection');
    });

    // Handle uncaught exceptions
    process.on('uncaughtException', (error) => {
      console.error('Uncaught Exception:', error);
      this.shutdown('Uncaught Exception');
    });

    // Graceful shutdown handling
    process.on('SIGTERM', () => this.shutdown('SIGTERM'));
    process.on('SIGINT', () => this.shutdown('SIGINT'));
  }

  private setupSocketHandlers(): void {
    this.socketService.setupHandlers();

    // Socket authentication
    this.io.use(async (socket, next) => {
      try {
        const token = socket.handshake.auth.token;
        if (!token) {
          return next(new Error('Authentication required'));
        }

        // Verify JWT token (simplified)
        // In production, you'd verify against your auth service
        socket.data.user = { id: 'user-id', role: 'user' };
        next();
      } catch (error) {
        next(new Error('Authentication failed'));
      }
    });
  }

  public async start(): Promise<void> {
    try {
      // Connect to databases
      await this.database.connect();
      await this.redis.connect();

      // Initialize services
      await this.sdkGenerator.initialize();
      await this.template.initialize();
      await this.storage.initialize();
      await this.analytics.initialize();

      // Start server
      this.server.listen(PORT, () => {
        console.log(`🚀 SDK Packages Server running on port ${PORT}`);
        console.log(`📊 Environment: ${NODE_ENV}`);
        console.log(`🔗 WebSocket server ready`);
        console.log(`📦 SDK Generation service active`);
        console.log(`📚 Documentation service active`);
        console.log(`📈 Analytics service active`);
      });

      // Start periodic tasks
      this.startPeriodicTasks();

    } catch (error) {
      console.error('Failed to start server:', error);
      process.exit(1);
    }
  }

  private startPeriodicTasks(): void {
    // Clean up old generated files every hour
    setInterval(async () => {
      try {
        await this.storage.cleanupOldFiles(24); // 24 hours
        console.log('🧹 Cleaned up old generated files');
      } catch (error) {
        console.error('Failed to clean up old files:', error);
      }
    }, 60 * 60 * 1000);

    // Update analytics metrics every 10 minutes
    setInterval(async () => {
      try {
        await this.analytics.updateMetrics();
      } catch (error) {
        console.error('Analytics update failed:', error);
      }
    }, 10 * 60 * 1000);

    // Check system health every 5 minutes
    setInterval(async () => {
      try {
        await this.checkSystemHealth();
      } catch (error) {
        console.error('System health check failed:', error);
      }
    }, 5 * 60 * 1000);

    // Refresh cache every 30 minutes
    setInterval(async () => {
      try {
        await this.refreshCache();
      } catch (error) {
        console.error('Cache refresh failed:', error);
      }
    }, 30 * 60 * 1000);
  }

  private async checkSystemHealth(): Promise<void> {
    const health = {
      status: 'healthy',
      timestamp: new Date(),
      checks: {
        database: false,
        redis: false,
        storage: false,
        generation: false,
        templates: false
      }
    };

    try {
      // Check database
      health.checks.database = await this.database.isConnected();

      // Check Redis
      health.checks.redis = this.redis.isHealthy();

      // Check storage
      health.checks.storage = await this.storage.isHealthy();

      // Check SDK generator
      health.checks.generation = await this.sdkGenerator.isHealthy();

      // Check templates
      health.checks.templates = await this.template.isHealthy();

      // Determine overall health
      const failedChecks = Object.values(health.checks).filter(check => !check).length;
      if (failedChecks > 2) {
        health.status = 'unhealthy';
      } else if (failedChecks > 0) {
        health.status = 'degraded';
      }

      // Store health status
      await this.redis.set('health:system', health, { ttl: 300 });

    } catch (error) {
      health.status = 'unhealthy';
      console.error('Health check failed:', error);
    }
  }

  private async refreshCache(): Promise<void> {
    try {
      // Refresh popular SDKs cache
      const popularSDKs = await this.analytics.getPopularSDKs(10);
      await this.redis.set('cache:popular_sdks', popularSDKs, { ttl: 3600 });

      // Refresh package statistics
      const packageStats = await this.packageManager.getStatistics();
      await this.redis.set('cache:package_stats', packageStats, { ttl: 1800 });

      // Refresh documentation cache
      await this.documentation.refreshCache();

      console.log('🔄 Cache refreshed successfully');
    } catch (error) {
      console.error('Cache refresh failed:', error);
    }
  }

  private async shutdown(signal: string): Promise<void> {
    console.log(`\n📴 Shutting down gracefully (${signal})...`);

    try {
      // Stop accepting new connections
      this.server.close(async () => {
        console.log('🔌 HTTP server closed');

        try {
          // Close database connections
          await this.database.disconnect();
          await this.redis.disconnect();

          // Close Socket.IO server
          this.io.close();

          console.log('✅ All connections closed gracefully');
          process.exit(0);
        } catch (error) {
          console.error('Error during shutdown:', error);
          process.exit(1);
        }
      });

      // Force shutdown after 30 seconds
      setTimeout(() => {
        console.error('⚠️ Forced shutdown after timeout');
        process.exit(1);
      }, 30000);

    } catch (error) {
      console.error('Error during shutdown:', error);
      process.exit(1);
    }
  }
}

// Start the server
const server = new SDKPackagesServer();
server.start().catch(error => {
  console.error('Failed to start SDK Packages server:', error);
  process.exit(1);
});

export default SDKPackagesServer;