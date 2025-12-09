import { Request, Response, NextFunction } from 'express';
import pino from 'pino';
import { v4 as uuidv4 } from 'uuid';

export interface RequestLogContext {
  correlationId: string;
  userId?: string;
  pipelineId?: string;
  jobId?: string;
  repositoryId?: string;
  deploymentId?: string;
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
  pipelineId?: string;
  jobId?: string;
  repositoryId?: string;
  deploymentId?: string;
  clientIp: string;
  userAgent: string;
  requestSize: number;
  responseSize: number;
  error?: string;
}

// Configure structured logger
const logger = pino({
  level: process.env.LOG_LEVEL || 'info',
  transport: {
    target: 'pino-pretty',
    options: {
      colorize: true,
      translateTime: 'yyyy-mm-dd HH:MM:ss',
      ignore: 'pid,hostname'
    }
  },
  base: {
    service: 'cicd-pipeline'
  },
  redact: {
    paths: [
      'req.headers.authorization', 
      'req.headers.cookie',
      'req.body.password', 
      'req.body.token',
      'req.body.secret',
      'req.body.apiKey',
      '*.password',
      '*.secret',
      '*.token',
      '*.apiKey'
    ],
    censor: '[REDACTED]'
  }
});

export class RequestLogger {
  /**
   * Main request logging middleware
   */
  public static logger() {
    return (req: Request, res: Response, next: NextFunction): void => {
      const startTime = Date.now();
      const correlationId = this.getCorrelationId(req);
      
      // Create request context
      const context: RequestLogContext = {
        correlationId,
        clientIp: this.getClientIp(req),
        userAgent: req.get('User-Agent') || '',
        method: req.method,
        url: req.originalUrl
      };

      // Extract user information if available
      const user = (req as any).user;
      if (user) {
        context.userId = user.id;
      }

      // Extract resource IDs from URL parameters
      const resourceIds = this.extractResourceIds(req);
      Object.assign(context, resourceIds);

      // Add correlation ID to response headers
      res.setHeader('X-Correlation-ID', correlationId);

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

      // Log request start
      logger.info('Request started', {
        correlationId,
        method: req.method,
        url: req.originalUrl,
        clientIp: context.clientIp,
        userAgent: context.userAgent,
        userId: context.userId,
        pipelineId: context.pipelineId,
        jobId: context.jobId,
        repositoryId: context.repositoryId,
        deploymentId: context.deploymentId,
        requestSize: parseInt(req.get('Content-Length') || '0')
      });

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
          userId: context.userId,
          pipelineId: context.pipelineId,
          jobId: context.jobId,
          repositoryId: context.repositoryId,
          deploymentId: context.deploymentId,
          clientIp: context.clientIp || '',
          userAgent: context.userAgent || '',
          requestSize: parseInt(req.get('Content-Length') || '0'),
          responseSize
        };

        // Log based on status code
        if (statusCode >= 500) {
          logger.error('Request completed with server error', {
            ...logData,
            error: this.extractErrorMessage(responseBody) || 'Internal server error'
          });
        } else if (statusCode >= 400) {
          logger.warn('Request completed with client error', {
            ...logData,
            error: this.extractErrorMessage(responseBody) || 'Client error'
          });
        } else {
          logger.info('Request completed successfully', logData);
        }

        // Log performance issues
        this.logPerformanceIssues(logData);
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

      // Store context for use in route handlers
      (req as any).logContext = context;

      next();
    };
  }

  /**
   * Security logging middleware
   */
  public static securityLogger() {
    return (req: Request, res: Response, next: NextFunction): void => {
      const correlationId = (req as any).correlationId || this.getCorrelationId(req);
      const clientIp = this.getClientIp(req);
      const userAgent = req.get('User-Agent') || '';
      const referer = req.get('Referer') || '';

      // Check for suspicious patterns
      const url = req.originalUrl.toLowerCase();
      const suspiciousPatterns = [
        '../', '..\\', 'union select', 'script>', 'javascript:',
        'onload=', 'onerror=', '<script', 'eval(', 'base64',
        'admin', 'wp-admin', '.env', 'config', 'backup'
      ];

      const matchedPatterns = suspiciousPatterns.filter(pattern => url.includes(pattern));

      if (matchedPatterns.length > 0) {
        logger.warn('Suspicious request detected', {
          correlationId,
          clientIp,
          userAgent,
          referer,
          url: req.originalUrl,
          method: req.method,
          matchedPatterns,
          threatLevel: 'medium'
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
          success: res.statusCode < 400,
          userAgent: userAgent.substring(0, 100) // Truncate for privacy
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
          rateLimitHit: true,
          remaining: res.getHeader('X-RateLimit-Remaining')
        });
      }

      // Log authorization failures
      if (res.statusCode === 403) {
        logger.warn('Authorization failed', {
          correlationId,
          clientIp,
          userAgent,
          url: req.originalUrl,
          method: req.method,
          userId: (req as any).user?.id,
          reason: 'Insufficient permissions'
        });
      }

      next();
    };
  }

  /**
   * Pipeline-specific logging
   */
  public static pipelineLogger() {
    return (req: Request, res: Response, next: NextFunction): void => {
      const correlationId = (req as any).correlationId || this.getCorrelationId(req);
      const user = (req as any).user;

      // Log pipeline operations
      if (req.path.includes('/pipelines')) {
        const pipelineId = req.params.pipelineId || req.params.id || req.body.pipelineId;
        
        if (req.method === 'POST' && req.path.includes('/trigger')) {
          logger.info('Pipeline trigger initiated', {
            correlationId,
            pipelineId,
            triggeredBy: user?.id,
            branch: req.body.branch,
            parameters: req.body.parameters,
            source: req.body.source || 'manual'
          });
        } else if (req.method === 'PUT') {
          logger.info('Pipeline configuration updated', {
            correlationId,
            pipelineId,
            updatedBy: user?.id,
            changes: Object.keys(req.body || {})
          });
        }
      }

      // Log job operations
      if (req.path.includes('/jobs')) {
        const jobId = req.params.jobId || req.params.id;
        
        if (req.method === 'POST' && req.path.includes('/cancel')) {
          logger.info('Job cancellation requested', {
            correlationId,
            jobId,
            cancelledBy: user?.id,
            reason: req.body.reason
          });
        } else if (req.method === 'POST' && req.path.includes('/retry')) {
          logger.info('Job retry initiated', {
            correlationId,
            jobId,
            retryBy: user?.id,
            retryCount: req.body.retryCount
          });
        }
      }

      // Log deployment operations
      if (req.path.includes('/deployments')) {
        const deploymentId = req.params.deploymentId || req.params.id;
        
        if (req.method === 'POST') {
          logger.info('Deployment initiated', {
            correlationId,
            deploymentId,
            environment: req.body.environment,
            version: req.body.version,
            initiatedBy: user?.id
          });
        } else if (req.method === 'POST' && req.path.includes('/rollback')) {
          logger.info('Deployment rollback initiated', {
            correlationId,
            deploymentId,
            rollbackTo: req.body.version,
            reason: req.body.reason,
            initiatedBy: user?.id
          });
        }
      }

      next();
    };
  }

  /**
   * Performance monitoring middleware
   */
  public static performanceLogger() {
    return (req: Request, res: Response, next: NextFunction): void => {
      const startTime = process.hrtime.bigint();

      res.on('finish', () => {
        const endTime = process.hrtime.bigint();
        const duration = Number(endTime - startTime) / 1000000; // Convert to milliseconds

        // Log performance metrics
        logger.info('Performance metrics', {
          correlationId: (req as any).correlationId,
          method: req.method,
          url: req.originalUrl,
          statusCode: res.statusCode,
          responseTime: duration,
          memoryUsage: process.memoryUsage(),
          cpuUsage: process.cpuUsage(),
          activeHandles: process._getActiveHandles().length,
          activeRequests: process._getActiveRequests().length
        });

        // Log memory warnings
        const memoryUsage = process.memoryUsage();
        const memoryUsedMB = Math.round(memoryUsage.heapUsed / 1024 / 1024);
        
        if (memoryUsedMB > 500) {
          logger.warn('High memory usage detected', {
            heapUsed: `${memoryUsedMB}MB`,
            heapTotal: `${Math.round(memoryUsage.heapTotal / 1024 / 1024)}MB`,
            external: `${Math.round(memoryUsage.external / 1024 / 1024)}MB`,
            rss: `${Math.round(memoryUsage.rss / 1024 / 1024)}MB`
          });
        }

        // Log slow requests
        const slowThreshold = parseInt(process.env.SLOW_REQUEST_THRESHOLD || '5000');
        if (duration > slowThreshold) {
          logger.warn('Slow request detected', {
            correlationId: (req as any).correlationId,
            method: req.method,
            url: req.originalUrl,
            responseTime: `${Math.round(duration)}ms`,
            threshold: `${slowThreshold}ms`,
            slowRequest: true
          });
        }
      });

      next();
    };
  }

  /**
   * Business logic logging
   */
  public static businessLogger() {
    return (req: Request, res: Response, next: NextFunction): void => {
      const correlationId = (req as any).correlationId || this.getCorrelationId(req);
      const user = (req as any).user;

      // Log webhook events
      if (req.path.includes('/webhooks')) {
        const provider = req.get('X-GitHub-Event') || req.get('X-Gitlab-Event') || 'unknown';
        
        logger.info('Webhook received', {
          correlationId,
          provider,
          event: req.get('X-GitHub-Event') || req.get('X-Gitlab-Event'),
          signature: req.get('X-Hub-Signature-256') ? 'present' : 'missing',
          delivery: req.get('X-GitHub-Delivery'),
          userId: user?.id
        });
      }

      // Log repository operations
      if (req.path.includes('/repositories') && req.method === 'POST') {
        logger.info('Repository connected', {
          correlationId,
          repositoryUrl: req.body.url,
          provider: req.body.provider,
          branch: req.body.branch,
          connectedBy: user?.id
        });
      }

      // Log system health checks
      if (req.path.includes('/health')) {
        logger.info('Health check performed', {
          correlationId,
          endpoint: req.originalUrl,
          status: res.statusCode
        });
      }

      next();
    };
  }

  /**
   * Get client IP address
   */
  private static getClientIp(req: Request): string {
    return (req.headers['x-forwarded-for'] as string)?.split(',')[0]?.trim() ||
           (req.headers['x-real-ip'] as string) ||
           req.connection.remoteAddress ||
           req.socket.remoteAddress ||
           'unknown';
  }

  /**
   * Generate or extract correlation ID
   */
  private static getCorrelationId(req: Request): string {
    return (req.headers['x-correlation-id'] as string) || 
           (req as any).correlationId || 
           `cicd_${Date.now()}_${uuidv4()}`;
  }

  /**
   * Extract resource IDs from request
   */
  private static extractResourceIds(req: Request): Partial<RequestLogContext> {
    const ids: Partial<RequestLogContext> = {};
    
    // Extract from route parameters
    if (req.params.pipelineId) ids.pipelineId = req.params.pipelineId;
    if (req.params.jobId) ids.jobId = req.params.jobId;
    if (req.params.repositoryId) ids.repositoryId = req.params.repositoryId;
    if (req.params.deploymentId) ids.deploymentId = req.params.deploymentId;
    
    // Extract from body
    if (req.body?.pipelineId) ids.pipelineId = req.body.pipelineId;
    if (req.body?.jobId) ids.jobId = req.body.jobId;
    if (req.body?.repositoryId) ids.repositoryId = req.body.repositoryId;
    if (req.body?.deploymentId) ids.deploymentId = req.body.deploymentId;
    
    return ids;
  }

  /**
   * Extract error message from response body
   */
  private static extractErrorMessage(responseBody: any): string | null {
    if (!responseBody) return null;
    
    if (typeof responseBody === 'string') {
      return responseBody;
    }
    
    if (responseBody.error?.message) {
      return responseBody.error.message;
    }
    
    if (responseBody.message) {
      return responseBody.message;
    }
    
    return null;
  }

  /**
   * Log performance issues
   */
  private static logPerformanceIssues(logData: RequestLogData): void {
    const { responseTime, responseSize, statusCode } = logData;
    
    // Log slow responses
    const slowThreshold = parseInt(process.env.SLOW_REQUEST_THRESHOLD || '5000');
    if (responseTime > slowThreshold) {
      logger.warn('Slow response detected', {
        ...logData,
        slowResponse: true,
        threshold: slowThreshold
      });
    }
    
    // Log large responses
    const largeResponseThreshold = parseInt(process.env.LARGE_RESPONSE_THRESHOLD || '1048576'); // 1MB
    if (responseSize > largeResponseThreshold) {
      logger.warn('Large response detected', {
        ...logData,
        largeResponse: true,
        responseSize,
        threshold: largeResponseThreshold
      });
    }
    
    // Log errors with high response times
    if (statusCode >= 500 && responseTime > 1000) {
      logger.error('Slow server error', {
        ...logData,
        slowServerError: true
      });
    }
  }

  /**
   * Create structured log entry
   */
  public static createLogEntry(level: string, message: string, context: Partial<RequestLogContext> = {}): void {
    logger.log(level, message, {
      correlationId: context.correlationId,
      userId: context.userId,
      pipelineId: context.pipelineId,
      jobId: context.jobId,
      repositoryId: context.repositoryId,
      deploymentId: context.deploymentId,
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
  public static logWithContext(level: string, message: string, correlationId: string, extra: any = {}): void {
    logger.log(level, message, {
      correlationId,
      ...extra
    });
  }

  /**
   * Get logger instance
   */
  public static getLogger(): pino.Logger {
    return logger;
  }

  /**
   * Add correlation ID middleware
   */
  public static correlationId() {
    return (req: Request, res: Response, next: NextFunction): void => {
      const correlationId = this.getCorrelationId(req);
      res.setHeader('X-Correlation-ID', correlationId);
      (req as any).correlationId = correlationId;
      next();
    };
  }
}

// Export individual middleware functions for convenience
export const requestLogger = RequestLogger.logger();
export const securityLogger = RequestLogger.securityLogger();
export const pipelineLogger = RequestLogger.pipelineLogger();
export const performanceLogger = RequestLogger.performanceLogger();
export const businessLogger = RequestLogger.businessLogger();
export const correlationIdMiddleware = RequestLogger.correlationId();

export default RequestLogger;