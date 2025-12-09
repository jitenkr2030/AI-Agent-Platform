import { Request, Response, NextFunction } from 'express';
import winston from 'winston';
import { v4 as uuidv4 } from 'uuid';

export interface LogContext {
  correlationId: string;
  userId?: string;
  serviceId?: string;
  requestId?: string;
  sessionId?: string;
  clientIp?: string;
  userAgent?: string;
  method?: string;
  url?: string;
  statusCode?: number;
  responseTime?: number;
  error?: Error;
}

export interface RequestLogData {
  timestamp: Date;
  correlationId: string;
  method: string;
  url: string;
  statusCode: number;
  responseTime: number;
  userId?: string;
  serviceId?: string;
  clientIp: string;
  userAgent: string;
  requestSize: number;
  responseSize: number;
  error?: string;
}

// Configure Winston logger
const logger = winston.createLogger({
  level: process.env.LOG_LEVEL || 'info',
  format: winston.format.combine(
    winston.format.timestamp(),
    winston.format.errors({ stack: true }),
    winston.format.json()
  ),
  defaultMeta: { service: 'api-routing' },
  transports: [
    new winston.transports.Console({
      format: winston.format.combine(
        winston.format.colorize(),
        winston.format.simple()
      )
    }),
    new winston.transports.File({ 
      filename: 'logs/error.log', 
      level: 'error',
      maxsize: 10485760, // 10MB
      maxFiles: 5
    }),
    new winston.transports.File({ 
      filename: 'logs/combined.log',
      maxsize: 10485760, // 10MB
      maxFiles: 5
    })
  ]
});

// Add file transport for requests
if (process.env.NODE_ENV === 'production') {
  logger.add(new winston.transports.File({
    filename: 'logs/requests.log',
    level: 'info',
    maxsize: 52428800, // 50MB
    maxFiles: 10,
    format: winston.format.json()
  }));
}

export class LoggingMiddleware {
  /**
   * Request logging middleware
   */
  static requestLogger() {
    return (req: Request, res: Response, next: NextFunction): void => {
      const startTime = Date.now();
      const correlationId = req.headers['x-correlation-id'] as string || uuidv4();
      
      // Create request context
      const context: LogContext = {
        correlationId,
        clientIp: LoggingMiddleware.getClientIp(req),
        userAgent: req.get('User-Agent') || '',
        method: req.method,
        url: req.originalUrl
      };

      // Extract user information if available
      const userId = (req as any).user?.id;
      const serviceId = (req as any).user?.serviceId;
      if (userId) context.userId = userId;
      if (serviceId) context.serviceId = serviceId;

      // Add correlation ID to response headers
      res.setHeader('X-Correlation-ID', correlationId);

      // Log request start
      logger.info('Request started', {
        correlationId,
        method: req.method,
        url: req.originalUrl,
        clientIp: context.clientIp,
        userAgent: context.userAgent,
        userId,
        serviceId
      });

      // Capture response data
      const originalSend = res.send;
      const originalJson = res.json;
      let responseBody: any = null;
      let responseSize = 0;

      res.send = function(body: any) {
        responseBody = body;
        responseSize = Buffer.byteLength(body || '', 'utf8');
        return originalSend.call(this, body);
      };

      res.json = function(body: any) {
        responseBody = body;
        responseSize = Buffer.byteLength(JSON.stringify(body || {}), 'utf8');
        return originalJson.call(this, body);
      };

      // Log response when finished
      res.on('finish', () => {
        const responseTime = Date.now() - startTime;
        const statusCode = res.statusCode;

        const logData: RequestLogData = {
          timestamp: new Date(),
          correlationId,
          method: req.method,
          url: req.originalUrl,
          statusCode,
          responseTime,
          userId,
          serviceId,
          clientIp: context.clientIp || '',
          userAgent: context.userAgent || '',
          requestSize: parseInt(req.get('Content-Length') || '0'),
          responseSize
        };

        // Log based on status code
        if (statusCode >= 500) {
          logger.error('Request completed with server error', {
            ...logData,
            error: responseBody?.message || 'Internal server error'
          });
        } else if (statusCode >= 400) {
          logger.warn('Request completed with client error', {
            ...logData,
            error: responseBody?.message || 'Client error'
          });
        } else {
          logger.info('Request completed successfully', logData);
        }

        // Log slow requests
        if (responseTime > parseInt(process.env.SLOW_REQUEST_THRESHOLD || '5000')) {
          logger.warn('Slow request detected', {
            ...logData,
            slowRequest: true
          });
        }

        // Log large responses
        if (responseSize > parseInt(process.env.LARGE_RESPONSE_THRESHOLD || '1048576')) {
          logger.warn('Large response detected', {
            ...logData,
            largeResponse: true
          });
        }
      });

      // Handle request errors
      res.on('error', (error) => {
        logger.error('Response error', {
          correlationId,
          method: req.method,
          url: req.originalUrl,
          error: error.message,
          stack: error.stack
        });
      });

      next();
    };
  }

  /**
   * Security logging middleware
   */
  static securityLogger() {
    return (req: Request, res: Response, next: NextFunction): void => {
      const clientIp = LoggingMiddleware.getClientIp(req);
      const userAgent = req.get('User-Agent') || '';
      const referer = req.get('Referer') || '';
      const correlationId = req.headers['x-correlation-id'] as string;

      // Check for suspicious patterns
      const url = req.originalUrl.toLowerCase();
      const suspiciousPatterns = [
        '../', '..\\', 'union select', 'script>', 'javascript:',
        'onload=', 'onerror=', '<script', 'eval(', 'base64'
      ];

      const isSuspicious = suspiciousPatterns.some(pattern => url.includes(pattern));

      if (isSuspicious) {
        logger.warn('Suspicious request detected', {
          correlationId,
          clientIp,
          userAgent,
          referer,
          url: req.originalUrl,
          method: req.method,
          suspiciousPattern: suspiciousPatterns.find(pattern => url.includes(pattern))
        });
      }

      // Log authentication attempts
      if (req.path.includes('/auth') || req.path.includes('/login')) {
        logger.info('Authentication attempt', {
          correlationId,
          clientIp,
          userAgent,
          url: req.originalUrl,
          method: req.method,
          success: res.statusCode < 400
        });
      }

      // Log rate limit violations
      if (res.statusCode === 429) {
        logger.warn('Rate limit exceeded', {
          correlationId,
          clientIp,
          userAgent,
          url: req.originalUrl,
          method: req.method,
          rateLimitHit: true
        });
      }

      next();
    };
  }

  /**
   * Performance monitoring middleware
   */
  static performanceLogger() {
    return (req: Request, res: Response, next: NextFunction): void => {
      const startTime = process.hrtime.bigint();

      res.on('finish', () => {
        const endTime = process.hrtime.bigint();
        const duration = Number(endTime - startTime) / 1000000; // Convert to milliseconds

        // Log performance metrics
        logger.info('Performance metrics', {
          correlationId: req.headers['x-correlation-id'],
          method: req.method,
          url: req.originalUrl,
          statusCode: res.statusCode,
          responseTime: duration,
          memoryUsage: process.memoryUsage(),
          cpuUsage: process.cpuUsage()
        });

        // Log memory warnings
        const memoryUsage = process.memoryUsage();
        if (memoryUsage.heapUsed > 500 * 1024 * 1024) { // 500MB
          logger.warn('High memory usage detected', {
            heapUsed: Math.round(memoryUsage.heapUsed / 1024 / 1024),
            heapTotal: Math.round(memoryUsage.heapTotal / 1024 / 1024),
            external: Math.round(memoryUsage.external / 1024 / 1024),
            rss: Math.round(memoryUsage.rss / 1024 / 1024)
          });
        }
      });

      next();
    };
  }

  /**
   * Error logging middleware
   */
  static errorLogger() {
    return (error: Error, req: Request, res: Response, next: NextFunction): void => {
      const correlationId = req.headers['x-correlation-id'] as string || uuidv4();
      const clientIp = LoggingMiddleware.getClientIp(req);

      logger.error('Unhandled error', {
        correlationId,
        error: error.message,
        stack: error.stack,
        method: req.method,
        url: req.originalUrl,
        clientIp,
        userAgent: req.get('User-Agent'),
        body: req.body,
        query: req.query,
        params: req.params
      });

      next(error);
    };
  }

  /**
   * Business logic logging
   */
  static businessLogger() {
    return (req: Request, res: Response, next: NextFunction): void => {
      // Log routing decisions
      if (req.path.includes('/route') || req.method === 'POST' && req.path.includes('/proxy')) {
        logger.info('Routing decision', {
          correlationId: req.headers['x-correlation-id'],
          serviceId: (req as any).user?.serviceId,
          targetService: req.body?.targetService,
          routingRule: req.body?.routingRule,
          loadBalancer: req.body?.loadBalancer,
          success: res.statusCode < 400
        });
      }

      // Log service registrations
      if (req.path.includes('/services') && req.method === 'POST') {
        logger.info('Service registration', {
          correlationId: req.headers['x-correlation-id'],
          serviceName: req.body?.name,
          serviceUrl: req.body?.url,
          version: req.body?.version,
          registeredBy: (req as any).user?.id
        });
      }

      // Log circuit breaker events
      if (req.path.includes('/circuit-breaker')) {
        logger.info('Circuit breaker event', {
          correlationId: req.headers['x-correlation-id'],
          serviceId: req.params?.serviceId,
          action: req.method,
          state: req.body?.state,
          failureRate: req.body?.failureRate
        });
      }

      next();
    };
  }

  /**
   * Get client IP address
   */
  private static getClientIp(req: Request): string {
    return (req.headers['x-forwarded-for'] as string)?.split(',')[0] ||
           (req.headers['x-real-ip'] as string) ||
           req.connection.remoteAddress ||
           req.socket.remoteAddress ||
           'unknown';
  }

  /**
   * Create structured log entry
   */
  static createLogEntry(level: string, message: string, context: Partial<LogContext> = {}): void {
    logger.log(level, message, {
      correlationId: context.correlationId,
      userId: context.userId,
      serviceId: context.serviceId,
      requestId: context.requestId,
      clientIp: context.clientIp,
      method: context.method,
      url: context.url,
      statusCode: context.statusCode,
      responseTime: context.responseTime,
      error: context.error?.message,
      stack: context.error?.stack
    });
  }

  /**
   * Log with correlation context
   */
  static logWithContext(level: string, message: string, correlationId: string, extra: any = {}): void {
    logger.log(level, message, {
      correlationId,
      ...extra
    });
  }

  /**
   * Get logger instance
   */
  static getLogger(): winston.Logger {
    return logger;
  }
}

export default LoggingMiddleware;