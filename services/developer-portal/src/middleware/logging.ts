import { Request, Response, NextFunction } from 'express';
import winston from 'winston';
import { RedisService } from '../services/redis';

// Request logging middleware
export const requestLogger = (redis?: RedisService) => {
  return (req: Request, res: Response, next: NextFunction): void => {
    const startTime = Date.now();
    
    // Generate request ID
    const requestId = generateRequestId();
    (req as any).requestId = requestId;
    
    // Log request start
    logRequest('start', req, res, requestId, null);
    
    // Capture response
    const originalSend = res.send;
    const originalJson = res.json;
    
    res.send = function(data: any) {
      const duration = Date.now() - startTime;
      logRequest('end', req, res, requestId, duration);
      
      return originalSend.call(this, data);
    };
    
    res.json = function(data: any) {
      const duration = Date.now() - startTime;
      logRequest('end', req, res, requestId, duration);
      
      return originalJson.call(this, data);
    };
    
    next();
  };
};

// Security event logging
export const securityLogger = (req: Request, res: Response, next: NextFunction): void => {
  const securityEvents = [
    { path: '/auth/login', event: 'login_attempt' },
    { path: '/auth/register', event: 'registration_attempt' },
    { path: '/auth/reset-password', event: 'password_reset_request' },
    { path: '/api-keys', event: 'api_key_management' }
  ];
  
  const securityEvent = securityEvents.find(event => 
    req.path.startsWith(event.path) && req.method === 'POST'
  );
  
  if (securityEvent) {
    const user = (req as any).user;
    logSecurityEvent({
      event: securityEvent.event,
      userId: user?.id || 'anonymous',
      email: user?.email || 'unknown',
      ip: getClientIP(req),
      userAgent: req.headers['user-agent'] || 'unknown',
      path: req.path,
      method: req.method,
      timestamp: new Date().toISOString(),
      success: res.statusCode < 400,
      requestId: (req as any).requestId
    });
  }
  
  next();
};

// Performance monitoring middleware
export const performanceLogger = (req: Request, res: Response, next: NextFunction): void => {
  const startTime = process.hrtime.bigint();
  
  res.on('finish', () => {
    const endTime = process.hrtime.bigint();
    const duration = Number(endTime - startTime) / 1000000; // Convert to milliseconds
    
    // Log slow requests
    if (duration > 1000) { // Slower than 1 second
      logger.warn('Slow request detected', {
        requestId: (req as any).requestId,
        method: req.method,
        path: req.path,
        duration: `${duration.toFixed(2)}ms`,
        statusCode: res.statusCode,
        userAgent: req.headers['user-agent'],
        ip: getClientIP(req)
      });
    }
    
    // Log memory usage for high-traffic endpoints
    if (req.path.startsWith('/api/')) {
      const memoryUsage = process.memoryUsage();
      logPerformanceMetric({
        requestId: (req as any).requestId,
        endpoint: req.path,
        method: req.method,
        duration,
        statusCode: res.statusCode,
        memoryUsage: {
          rss: Math.round(memoryUsage.rss / 1024 / 1024), // MB
          heapUsed: Math.round(memoryUsage.heapUsed / 1024 / 1024), // MB
          heapTotal: Math.round(memoryUsage.heapTotal / 1024 / 1024) // MB
        },
        timestamp: new Date().toISOString()
      });
    }
  });
  
  next();
};

// Error logging middleware
export const errorLogger = (error: Error, req: Request, res: Response, next: NextFunction): void => {
  logger.error('Unhandled error', {
    requestId: (req as any).requestId,
    error: {
      message: error.message,
      stack: error.stack,
      name: error.name
    },
    request: {
      method: req.method,
      path: req.path,
      headers: sanitizeHeaders(req.headers),
      body: sanitizeBody(req.body),
      ip: getClientIP(req),
      userAgent: req.headers['user-agent']
    },
    timestamp: new Date().toISOString()
  });
  
  next(error);
};

// API usage logging
export const apiLogger = (req: Request, res: Response, next: NextFunction): void => {
  if (req.path.startsWith('/api/')) {
    const user = (req as any).user;
    const apiKey = req.headers['x-api-key'];
    
    logApiUsage({
      requestId: (req as any).requestId,
      userId: user?.id || 'anonymous',
      email: user?.email || 'unknown',
      apiKey: apiKey ? maskApiKey(apiKey as string) : null,
      endpoint: req.path,
      method: req.method,
      statusCode: res.statusCode,
      responseSize: res.get('content-length') ? parseInt(res.get('content-length')!) : null,
      ip: getClientIP(req),
      userAgent: req.headers['user-agent'],
      timestamp: new Date().toISOString()
    });
  }
  
  next();
};

// Audit logging for sensitive operations
export const auditLogger = (actions: string[]) => {
  return (req: Request, res: Response, next: NextFunction): void => {
    const isSensitiveAction = actions.some(action => 
      req.path.startsWith(action) && ['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)
    );
    
    if (isSensitiveAction) {
      const user = (req as any).user;
      
      logAuditEvent({
        action: `${req.method} ${req.path}`,
        userId: user?.id || 'unknown',
        email: user?.email || 'unknown',
        resource: extractResourceFromPath(req.path),
        changes: sanitizeBody(req.body),
        ip: getClientIP(req),
        userAgent: req.headers['user-agent'],
        timestamp: new Date().toISOString(),
        requestId: (req as any).requestId,
        success: res.statusCode < 400
      });
    }
    
    next();
  };
};

// Real-time logging for WebSocket events
export const websocketLogger = {
  connection: (socketId: string, userId?: string, ip?: string) => {
    logger.info('WebSocket connection', {
      socketId,
      userId: userId || 'anonymous',
      ip: ip || 'unknown',
      timestamp: new Date().toISOString()
    });
  },
  
  disconnection: (socketId: string, userId?: string, reason?: string) => {
    logger.info('WebSocket disconnection', {
      socketId,
      userId: userId || 'anonymous',
      reason: reason || 'unknown',
      timestamp: new Date().toISOString()
    });
  },
  
  message: (socketId: string, userId: string, event: string, size?: number) => {
    logger.debug('WebSocket message', {
      socketId,
      userId,
      event,
      size: size || 0,
      timestamp: new Date().toISOString()
    });
  },
  
  error: (socketId: string, error: string, userId?: string) => {
    logger.error('WebSocket error', {
      socketId,
      userId: userId || 'anonymous',
      error,
      timestamp: new Date().toISOString()
    });
  }
};

// Health check logging
export const healthLogger = (req: Request, res: Response, next: NextFunction): void => {
  if (req.path === '/health' || req.path === '/health/detailed') {
    logger.info('Health check request', {
      ip: getClientIP(req),
      userAgent: req.headers['user-agent'],
      timestamp: new Date().toISOString()
    });
  }
  next();
};

// Structured logging functions
function logRequest(
  phase: 'start' | 'end',
  req: Request,
  res: Response,
  requestId: string,
  duration: number | null
): void {
  const logData = {
    requestId,
    phase,
    method: req.method,
    path: req.path,
    ip: getClientIP(req),
    userAgent: req.headers['user-agent'],
    timestamp: new Date().toISOString(),
    query: req.query,
    headers: sanitizeHeaders(req.headers)
  };
  
  if (phase === 'end' && duration !== null) {
    logData.duration = `${duration.toFixed(2)}ms`;
    logData.statusCode = res.statusCode;
  }
  
  if (phase === 'start') {
    logger.info('Request started', logData);
  } else {
    const level = res.statusCode >= 400 ? 'warn' : 'info';
    logger[level]('Request completed', logData);
  }
}

function logSecurityEvent(event: any): void {
  logger.warn('Security event', event);
}

function logPerformanceMetric(metric: any): void {
  logger.info('Performance metric', metric);
}

function logApiUsage(usage: any): void {
  logger.info('API usage', usage);
}

function logAuditEvent(audit: any): void {
  logger.info('Audit event', audit);
}

// Utility functions
function generateRequestId(): string {
  return Math.random().toString(36).substring(2, 15) + 
         Math.random().toString(36).substring(2, 15);
}

function getClientIP(req: Request): string {
  return (req.headers['x-forwarded-for'] as string)?.split(',')[0].trim() || 
         req.socket.remoteAddress || 
         'unknown';
}

function sanitizeHeaders(headers: any): any {
  const sanitized = { ...headers };
  const sensitiveHeaders = ['authorization', 'cookie', 'x-api-key'];
  
  sensitiveHeaders.forEach(header => {
    if (sanitized[header]) {
      sanitized[header] = '[REDACTED]';
    }
  });
  
  return sanitized;
}

function sanitizeBody(body: any): any {
  if (!body || typeof body !== 'object') {
    return body;
  }
  
  const sanitized = { ...body };
  const sensitiveFields = ['password', 'token', 'secret', 'key', 'api_key'];
  
  sensitiveFields.forEach(field => {
    if (sanitized[field]) {
      sanitized[field] = '[REDACTED]';
    }
  });
  
  return sanitized;
}

function maskApiKey(apiKey: string): string {
  if (apiKey.length <= 8) {
    return '*'.repeat(apiKey.length);
  }
  return apiKey.substring(0, 4) + '*'.repeat(apiKey.length - 8) + apiKey.substring(apiKey.length - 4);
}

function extractResourceFromPath(path: string): string {
  const parts = path.split('/').filter(part => part);
  return parts.length > 1 ? parts[1] : parts[0] || 'unknown';
}

// Configure Winston logger
const logger = winston.createLogger({
  level: process.env.LOG_LEVEL || 'info',
  format: winston.format.combine(
    winston.format.timestamp(),
    winston.format.errors({ stack: true }),
    winston.format.json(),
    winston.format.printf(({ timestamp, level, message, ...meta }) => {
      return JSON.stringify({
        timestamp,
        level,
        message,
        ...meta
      });
    })
  ),
  transports: [
    new winston.transports.File({ 
      filename: 'logs/error.log', 
      level: 'error',
      maxsize: 5242880, // 5MB
      maxFiles: 5
    }),
    new winston.transports.File({ 
      filename: 'logs/combined.log',
      maxsize: 5242880, // 5MB
      maxFiles: 10
    })
  ]
});

// Add console transport in development
if (process.env.NODE_ENV !== 'production') {
  logger.add(new winston.transports.Console({
    format: winston.format.combine(
      winston.format.colorize(),
      winston.format.simple()
    )
  }));
}

// Export logger and middleware
export { logger };
export const loggingMiddleware = {
  requestLogger,
  securityLogger,
  performanceLogger,
  errorLogger,
  apiLogger,
  auditLogger,
  websocketLogger,
  healthLogger
};