import { Request, Response, NextFunction } from 'express';
import { Logger } from '../utils/logger';
import { v4 as uuidv4 } from 'uuid';

export interface RequestLogData {
  id: string;
  timestamp: Date;
  method: string;
  url: string;
  userAgent?: string;
  ip: string;
  userId?: string;
  statusCode?: number;
  responseTime?: number;
  contentLength?: number;
  referer?: string;
  contentType?: string;
  headers?: Record<string, string>;
  query?: Record<string, any>;
  params?: Record<string, any>;
  error?: string;
}

// Extend Request interface to include request ID
declare global {
  namespace Express {
    interface Request {
      id?: string;
      startTime?: number;
      logData?: RequestLogData;
    }
  }
}

export const loggingMiddleware = (req: Request, res: Response, next: NextFunction): void => {
  // Generate unique request ID
  req.id = uuidv4();
  req.startTime = Date.now();

  // Initialize log data
  req.logData = {
    id: req.id,
    timestamp: new Date(),
    method: req.method,
    url: req.originalUrl,
    userAgent: req.get('user-agent'),
    ip: req.ip || req.connection.remoteAddress || 'unknown',
    headers: sanitizeHeaders(req.headers),
    query: req.query,
    params: req.params
  };

  // Add user ID if authenticated
  const user = (req as any).user;
  if (user) {
    req.logData.userId = user.id;
  }

  // Capture response data
  const originalSend = res.send;
  const originalJson = res.json;

  let responseData: any;
  let contentLength: number;

  res.send = function(body: any): Response {
    responseData = body;
    contentLength = Buffer.byteLength(body);
    return originalSend.call(this, body);
  };

  res.json = function(obj: any): Response {
    responseData = obj;
    contentLength = Buffer.byteLength(JSON.stringify(obj));
    return originalJson.call(this, obj);
  };

  // Log request when response finishes
  res.on('finish', () => {
    if (!req.startTime) return;

    const responseTime = Date.now() - req.startTime;

    // Update log data with response information
    req.logData!.statusCode = res.statusCode;
    req.logData!.responseTime = responseTime;
    req.logData!.contentLength = contentLength;
    req.logData!.referer = req.get('referer');
    req.logData!.contentType = res.get('content-type');

    // Log the request
    logRequest(req.logData!);

    // Log errors
    if (res.statusCode >= 400) {
      logError(req.logData!, responseData);
    }
  });

  // Log uncaught errors
  res.on('error', (error) => {
    if (req.logData) {
      req.logData.error = error.message;
      logError(req.logData, error);
    }
  });

  next();
};

const logRequest = (logData: RequestLogData): void => {
  const logger = new Logger('RequestLogger');
  
  // Determine log level based on status code
  let level = 'info';
  if (logData.statusCode) {
    if (logData.statusCode >= 500) {
      level = 'error';
    } else if (logData.statusCode >= 400) {
      level = 'warn';
    } else if (logData.statusCode >= 300) {
      level = 'debug';
    }
  }

  const logMessage = `${logData.method} ${logData.url} - ${logData.statusCode} (${logData.responseTime}ms)`;
  
  const logContext = {
    requestId: logData.id,
    method: logData.method,
    url: logData.url,
    statusCode: logData.statusCode,
    responseTime: logData.responseTime,
    contentLength: logData.contentLength,
    ip: logData.ip,
    userAgent: logData.userAgent,
    userId: logData.userId,
    referer: logData.referer,
    contentType: logData.contentType,
    query: logData.query,
    params: logData.params
  };

  switch (level) {
    case 'error':
      logger.error(logMessage, logContext);
      break;
    case 'warn':
      logger.warn(logMessage, logContext);
      break;
    case 'debug':
      logger.debug(logMessage, logContext);
      break;
    default:
      logger.info(logMessage, logContext);
  }
};

const logError = (logData: RequestLogData, error: any): void => {
  const logger = new Logger('ErrorLogger');
  
  const errorContext = {
    requestId: logData.id,
    method: logData.method,
    url: logData.url,
    statusCode: logData.statusCode,
    responseTime: logData.responseTime,
    ip: logData.ip,
    userId: logData.userId,
    userAgent: logData.userAgent,
    errorMessage: error?.message || error,
    errorStack: error?.stack,
    query: logData.query,
    params: logData.params,
    headers: logData.headers
  };

  if (logData.statusCode && logData.statusCode >= 500) {
    logger.error('Server error occurred', errorContext);
  } else {
    logger.warn('Client error occurred', errorContext);
  }
};

const sanitizeHeaders = (headers: Record<string, any>): Record<string, string> => {
  const sanitized: Record<string, string> = {};
  const sensitiveHeaders = ['authorization', 'cookie', 'x-api-key', 'x-auth-token'];
  
  Object.entries(headers).forEach(([key, value]) => {
    if (sensitiveHeaders.includes(key.toLowerCase())) {
      sanitized[key] = '[REDACTED]';
    } else {
      sanitized[key] = Array.isArray(value) ? value.join(', ') : String(value);
    }
  });
  
  return sanitized;
};

// Security logging middleware
export const securityLoggingMiddleware = (req: Request, res: Response, next: NextFunction): void => {
  const logger = new Logger('SecurityLogger');
  
  // Log suspicious requests
  const suspiciousPatterns = [
    /(\<|\%3C)script(\>|\%3E)/i, // XSS attempts
    /(union|select|insert|update|delete|drop|exec|execute)/i, // SQL injection
    /(\.\.\/|\.\.\\)/, // Path traversal
    /(<iframe|<object|<embed|<applet)/i, // Malicious HTML tags
    /javascript:|vbscript:|onload=|onerror=/i, // Script injection
  ];

  const url = req.originalUrl.toLowerCase();
  const userAgent = req.get('user-agent')?.toLowerCase() || '';
  const referer = req.get('referer')?.toLowerCase() || '';

  const isSuspicious = suspiciousPatterns.some(pattern => 
    pattern.test(url) || pattern.test(userAgent) || pattern.test(referer)
  );

  if (isSuspicious) {
    logger.warn('Suspicious request detected', {
      requestId: req.id,
      ip: req.ip,
      method: req.method,
      url: req.originalUrl,
      userAgent: req.get('user-agent'),
      referer: req.get('referer'),
      headers: sanitizeHeaders(req.headers)
    });

    // Could add additional security measures here
    // like blocking the IP or adding to a blacklist
  }

  // Log authentication attempts
  if (req.path.startsWith('/api/auth/')) {
    logger.info('Authentication attempt', {
      requestId: req.id,
      ip: req.ip,
      method: req.method,
      url: req.originalUrl,
      userAgent: req.get('user-agent'),
      endpoint: req.path
    });
  }

  // Log admin actions
  if (req.path.startsWith('/api/admin/') || req.path.startsWith('/api/system/')) {
    const user = (req as any).user;
    logger.info('Admin action', {
      requestId: req.id,
      ip: req.ip,
      userId: user?.id,
      userRole: user?.role,
      method: req.method,
      url: req.originalUrl,
      userAgent: req.get('user-agent')
    });
  }

  next();
};

// Performance logging middleware
export const performanceLoggingMiddleware = (req: Request, res: Response, next: NextFunction): void => {
  if (!req.startTime) {
    req.startTime = Date.now();
  }

  const logger = new Logger('PerformanceLogger');

  res.on('finish', () => {
    if (!req.startTime) return;

    const responseTime = Date.now() - req.startTime;
    
    // Log slow requests
    if (responseTime > 5000) { // 5 seconds
      logger.warn('Slow request detected', {
        requestId: req.id,
        responseTime,
        method: req.method,
        url: req.originalUrl,
        statusCode: res.statusCode,
        userId: (req as any).user?.id,
        contentLength: res.get('content-length')
      });
    }

    // Log performance metrics for monitoring
    if (responseTime > 1000 || res.statusCode >= 400) { // 1 second or error
      logger.info('Performance metrics', {
        requestId: req.id,
        responseTime,
        method: req.method,
        url: req.originalUrl,
        statusCode: res.statusCode,
        userId: (req as any).user?.id,
        contentLength: res.get('content-length'),
        contentType: res.get('content-type')
      });
    }
  });

  next();
};