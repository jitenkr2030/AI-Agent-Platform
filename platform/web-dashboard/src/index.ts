import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import session from 'express-session';
import passport from 'passport';
import { createServer } from 'http';
import { Server as SocketIOServer } from 'socket.io';
import path from 'path';
import dotenv from 'dotenv';
import { authMiddleware } from './middleware/auth';
import { rateLimitMiddleware } from './middleware/rate-limit';
import { loggingMiddleware } from './middleware/logging';
import { errorHandler } from './middleware/error-handler';
import { DatabaseService } from './services/database';
import { RedisService } from './services/redis';
import { AuthService } from './services/auth';
import { UserService } from './services/user-service';
import { ServiceConfigService } from './services/service-config';
import { MonitoringService } from './services/monitoring';
import { AlertService } from './services/alert';
import { BillingService } from './services/billing';
import { SystemService } from './services/system';
import { SocketService } from './services/socket';
import { healthRoutes } from './routes/health';
import { authRoutes } from './routes/auth';
import { dashboardRoutes } from './routes/dashboard';
import { userRoutes } from './routes/users';
import { serviceRoutes } from './routes/services';
import { monitoringRoutes } from './routes/monitoring';
import { alertRoutes } from './routes/alerts';
import { billingRoutes } from './routes/billing';
import { systemRoutes } from './routes/system';

// Load environment variables
dotenv.config();

class WebDashboardServer {
  private app: express.Application;
  private server: any;
  private io: SocketIOServer;
  private port: number;

  constructor() {
    this.app = express();
    this.port = parseInt(process.env.PORT || '3003', 10);
    
    // Create HTTP server
    this.server = createServer(this.app);
    
    // Initialize Socket.IO
    this.io = new SocketIOServer(this.server, {
      cors: {
        origin: process.env.FRONTEND_URL || "http://localhost:3000",
        methods: ["GET", "POST"],
        credentials: true
      }
    });

    this.initializeServices();
    this.initializeMiddleware();
    this.initializeRoutes();
    this.initializeSocket();
  }

  private initializeServices(): void {
    // Initialize database connection
    DatabaseService.getInstance();
    
    // Initialize Redis connection
    RedisService.getInstance();
    
    // Initialize Socket service
    new SocketService(this.io);
  }

  private initializeMiddleware(): void {
    // Security middleware
    this.app.use(helmet({
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'self'"],
          styleSrc: ["'self'", "'unsafe-inline'", "https://fonts.googleapis.com"],
          fontSrc: ["'self'", "https://fonts.gstatic.com"],
          imgSrc: ["'self'", "data:", "https:"],
          scriptSrc: ["'self'"],
          connectSrc: ["'self'", "ws:", "wss:"]
        }
      }
    }));

    // CORS configuration
    this.app.use(cors({
      origin: process.env.FRONTEND_URL || "http://localhost:3000",
      credentials: true,
      methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
      allowedHeaders: ['Content-Type', 'Authorization', 'x-request-id']
    }));

    // Session configuration
    this.app.use(session({
      secret: process.env.SESSION_SECRET || 'web-dashboard-secret',
      resave: false,
      saveUninitialized: false,
      cookie: {
        secure: process.env.NODE_ENV === 'production',
        httpOnly: true,
        maxAge: 24 * 60 * 60 * 1000 // 24 hours
      }
    }));

    // Passport middleware
    this.app.use(passport.initialize());
    this.app.use(passport.session());

    // Body parsing middleware
    this.app.use(express.json({ limit: '10mb' }));
    this.app.use(express.urlencoded({ extended: true, limit: '10mb' }));

    // Custom middleware
    this.app.use(loggingMiddleware);
    this.app.use(rateLimitMiddleware);

    // Static files
    this.app.use('/public', express.static(path.join(__dirname, '../public')));
  }

  private initializeRoutes(): void {
    // Health check route (no auth required)
    this.app.use('/api/health', healthRoutes);

    // Authentication routes (no auth required for login)
    this.app.use('/api/auth', authRoutes);

    // Protected routes (require authentication)
    this.app.use('/api/dashboard', authMiddleware, dashboardRoutes);
    this.app.use('/api/users', authMiddleware, userRoutes);
    this.app.use('/api/services', authMiddleware, serviceRoutes);
    this.app.use('/api/monitoring', authMiddleware, monitoringRoutes);
    this.app.use('/api/alerts', authMiddleware, alertRoutes);
    this.app.use('/api/billing', authMiddleware, billingRoutes);
    this.app.use('/api/system', authMiddleware, systemRoutes);

    // Serve static dashboard files
    this.app.use(express.static(path.join(__dirname, '../public/dashboard')));

    // Catch all route - serve dashboard for all non-API routes
    this.app.get('*', (req, res) => {
      if (!req.path.startsWith('/api/')) {
        res.sendFile(path.join(__dirname, '../public/dashboard/index.html'));
      }
    });

    // Error handling middleware
    this.app.use(errorHandler);
  }

  private initializeSocket(): void {
    this.io.on('connection', (socket) => {
      console.log(`Client connected: ${socket.id}`);

      // Join user to their personal room
      socket.on('join_user_room', (userId: string) => {
        socket.join(`user_${userId}`);
        console.log(`User ${userId} joined their room`);
      });

      // Join admin room for real-time updates
      socket.on('join_admin_room', () => {
        socket.join('admin_room');
        console.log('Admin joined admin room');
      });

      // Handle disconnection
      socket.on('disconnect', () => {
        console.log(`Client disconnected: ${socket.id}`);
      });
    });
  }

  public async start(): Promise<void> {
    try {
      // Test database connection
      await DatabaseService.getInstance().testConnection();
      console.log('✅ Database connection established');

      // Test Redis connection
      await RedisService.getInstance().testConnection();
      console.log('✅ Redis connection established');

      // Initialize authentication service
      await AuthService.getInstance().initialize();
      console.log('✅ Authentication service initialized');

      // Initialize user service
      await UserService.getInstance().initialize();
      console.log('✅ User service initialized');

      // Initialize services
      await ServiceConfigService.getInstance().initialize();
      await MonitoringService.getInstance().initialize();
      await AlertService.getInstance().initialize();
      await BillingService.getInstance().initialize();
      await SystemService.getInstance().initialize();

      // Start server
      this.server.listen(this.port, () => {
        console.log(`🚀 Web Dashboard Server running on port ${this.port}`);
        console.log(`📊 Dashboard URL: http://localhost:${this.port}`);
        console.log(`🔧 API Documentation: http://localhost:${this.port}/api/docs`);
        console.log(`💡 Environment: ${process.env.NODE_ENV || 'development'}`);
      });

    } catch (error) {
      console.error('❌ Failed to start Web Dashboard Server:', error);
      process.exit(1);
    }
  }

  public getApp(): express.Application {
    return this.app;
  }

  public getServer(): any {
    return this.server;
  }

  public getIO(): SocketIOServer {
    return this.io;
  }
}

// Handle graceful shutdown
process.on('SIGTERM', async () => {
  console.log('🛑 SIGTERM received, shutting down gracefully...');
  process.exit(0);
});

process.on('SIGINT', async () => {
  console.log('🛑 SIGINT received, shutting down gracefully...');
  process.exit(0);
});

// Start the server
const server = new WebDashboardServer();
server.start().catch(console.error);

export default server;