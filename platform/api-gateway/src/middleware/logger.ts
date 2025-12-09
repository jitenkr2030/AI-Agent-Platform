import { Request, Response, NextFunction } from 'express';
import winston from 'winston';

interface AuthenticatedRequest extends Request {
  user?: {
    id: string;
    tenantId: string;
  };
}

interface LoggedRequest extends Request {
  startTime: number;
}

export const requestLogger = (logger: winston.Logger) => {
  return (req: LoggedRequest, res: Response, next: NextFunction): void => {
    req.startTime = Date.now();

    // Extract relevant information
    const logData = {
      requestId: req.id,
      method: req.method,
      url: req.url,
      userAgent: req.get('User-Agent'),
      ip: req.ip,
      tenantId: (req as AuthenticatedRequest).user?.tenantId,
      userId: (req as AuthenticatedRequest).user?.id,
      contentLength: req.get('Content-Length'),
      contentType: req.get('Content-Type')
    };

    // Log request start
    logger.info('Request started', logData);

    // Override res.end to log response
    const originalEnd = res.end;
    res.end = function(chunk?: any, encoding?: any) {
      const duration = Date.now() - req.startTime;
      
      const responseData = {
        ...logData,
        statusCode: res.statusCode,
        duration,
        responseSize: res.get('Content-Length'),
      };

      // Log based on status code
      if (res.statusCode >= 400) {
        logger.warn('Request completed with error', responseData);
      } else {
        logger.info('Request completed successfully', responseData);
      }

      originalEnd.call(this, chunk, encoding);
    };

    next();
  };
};