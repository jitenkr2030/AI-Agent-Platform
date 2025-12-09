import express, { Application } from 'express';
import { createServer } from 'http';
import { Server as SocketIOServer } from 'socket.io';
import cors from 'cors';
import helmet from 'helmet';
import compression from 'compression';
import mongoose from 'mongoose';
import Redis from 'ioredis';

// Import routes
import authRoutes from './routes/auth';
import pipelineRoutes from './routes/pipelines';
import jobRoutes from './routes/jobs';
import repositoryRoutes from './routes/repositories';
import deploymentRoutes from './routes/deployments';
import monitoringRoutes from './routes/monitoring';
import webhookRoutes from './routes/webhooks';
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
import { MonitoringService } from './services/monitoring';
import { JobSchedulerService } from './services/job-scheduler';

// Configuration
const PORT = process.env.PORT || 3012;
const NODE_ENV = process.env.NODE_ENV || 'development';
const MONGODB_URI = process.env.MONGODB_URI || 'mongodb://localhost:27017/cicd_pipeline';
const REDIS_URL = process.env.REDIS_URL || 'redis://localhost:6379';
const JWT_SECRET = process.env.JWT_SECRET || 'your-jwt-secret';

class CICDPipelineServer {
  private app: Application;
  private server: any;
  private io: SocketIOServer;
  private redis: RedisService;
  private database: DatabaseService;
  private socketService: SocketService;
  private monitoring: MonitoringService;
  private jobScheduler: JobSchedulerService;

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
    this.monitoring = new MonitoringService();
    this.jobScheduler = new JobSchedulerService(this.redis);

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

    // Body parsing
    this.app.use(express.json({ limit: '10mb' }));
    this.app.use(express.urlencoded({ extended: true, limit: '10mb' }));

    // Request logging
    this.app.use(requestLogger());

    // Rate limiting
    this.app.use(rateLimiter({
      windowMs: 15 * 60 * 1000, // 15 minutes
      max: 1000, // limit each IP to 1000 requests per windowMs
      message: 'Too many requests from this IP'
    }));

    // Health check endpoint (no auth required)
    this.app.get('/health', (req, res) => {
      res.json({ 
        status: 'healthy', 
        service: 'ci-cd-pipeline',
        timestamp: new Date().toISOString(),
        uptime: process.uptime()
      });
    });
  }

  private setupRoutes(): void {
    // Public routes
    this.app.use('/api/health', healthRoutes);
    this.app.use('/api/webhooks', webhookRoutes);

    // Protected routes
    this.app.use('/api/auth', authRoutes);
    this.app.use('/api/pipelines', authMiddleware, pipelineRoutes);
    this.app.use('/api/jobs', authMiddleware, jobRoutes);
    this.app.use('/api/repositories', authMiddleware, repositoryRoutes);
    this.app.use('/api/deployments', authMiddleware, deploymentRoutes);
    this.app.use('/api/monitoring', authMiddleware, monitoringRoutes);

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

      // Initialize monitoring
      await this.monitoring.initialize();

      // Start job scheduler
      await this.jobScheduler.start();

      // Start server
      this.server.listen(PORT, () => {
        console.log(`🚀 CI/CD Pipeline Server running on port ${PORT}`);
        console.log(`📊 Environment: ${NODE_ENV}`);
        console.log(`🔗 WebSocket server ready`);
        console.log(`📈 Monitoring enabled`);
      });

      // Start periodic tasks
      this.startPeriodicTasks();

    } catch (error) {
      console.error('Failed to start server:', error);
      process.exit(1);
    }
  }

  private startPeriodicTasks(): void {
    // Clean up old job logs every hour
    setInterval(async () => {
      try {
        await this.monitoring.cleanupOldLogs();
        console.log('🧹 Cleaned up old logs');
      } catch (error) {
        console.error('Failed to clean up logs:', error);
      }
    }, 60 * 60 * 1000);

    // Check system health every 5 minutes
    setInterval(async () => {
      try {
        await this.monitoring.checkSystemHealth();
      } catch (error) {
        console.error('System health check failed:', error);
      }
    }, 5 * 60 * 1000);

    // Update metrics every 30 seconds
    setInterval(async () => {
      try {
        await this.monitoring.updateMetrics();
      } catch (error) {
        console.error('Metrics update failed:', error);
      }
    }, 30 * 1000);
  }

  private async shutdown(signal: string): Promise<void> {
    console.log(`\n📴 Shutting down gracefully (${signal})...`);

    try {
      // Stop accepting new connections
      this.server.close(async () => {
        console.log('🔌 HTTP server closed');

        try {
          // Stop job scheduler
          await this.jobScheduler.stop();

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
const server = new CICDPipelineServer();
server.start().catch(error => {
  console.error('Failed to start CI/CD Pipeline server:', error);
  process.exit(1);
});

export default CICDPipelineServer;