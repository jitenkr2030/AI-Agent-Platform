import { Request, Response, NextFunction } from 'express';
import { AuthenticatedRequest } from './auth';
import pino from 'pino';

export interface ApiError extends Error {
  statusCode?: number;
  code?: string;
  details?: any;
  isOperational?: boolean;
}

/**
 * Custom error classes for CI/CD pipeline
 */
export class ValidationError extends Error implements ApiError {
  statusCode = 400;
  code = 'VALIDATION_ERROR';
  isOperational = true;

  constructor(message: string, details?: any) {
    super(message);
    this.name = 'ValidationError';
    this.details = details;
  }
}

export class PipelineError extends Error implements ApiError {
  statusCode = 400;
  code = 'PIPELINE_ERROR';
  isOperational = true;

  constructor(message: string, pipelineId?: string, details?: any) {
    super(message);
    this.name = 'PipelineError';
    this.details = { pipelineId, ...details };
  }
}

export class JobExecutionError extends Error implements ApiError {
  statusCode = 500;
  code = 'JOB_EXECUTION_ERROR';
  isOperational = true;

  constructor(message: string, jobId?: string, stageName?: string, details?: any) {
    super(message);
    this.name = 'JobExecutionError';
    this.details = { jobId, stageName, ...details };
  }
}

export class RepositoryError extends Error implements ApiError {
  statusCode = 400;
  code = 'REPOSITORY_ERROR';
  isOperational = true;

  constructor(message: string, repositoryId?: string, details?: any) {
    super(message);
    this.name = 'RepositoryError';
    this.details = { repositoryId, ...details };
  }
}

export class DeploymentError extends Error implements ApiError {
  statusCode = 500;
  code = 'DEPLOYMENT_ERROR';
  isOperational = true;

  constructor(message: string, deploymentId?: string, environment?: string, details?: any) {
    super(message);
    this.name = 'DeploymentError';
    this.details = { deploymentId, environment, ...details };
  }
}

export class WebhookError extends Error implements ApiError {
  statusCode = 400;
  code = 'WEBHOOK_ERROR';
  isOperational = true;

  constructor(message: string, provider?: string, eventType?: string, details?: any) {
    super(message);
    this.name = 'WebhookError';
    this.details = { provider, eventType, ...details };
  }
}

export class AuthenticationError extends Error implements ApiError {
  statusCode = 401;
  code = 'AUTHENTICATION_ERROR';
  isOperational = true;

  constructor(message: string = 'Authentication required') {
    super(message);
    this.name = 'AuthenticationError';
  }
}

export class AuthorizationError extends Error implements ApiError {
  statusCode = 403;
  code = 'AUTHORIZATION_ERROR';
  isOperational = true;

  constructor(message: string = 'Insufficient permissions') {
    super(message);
    this.name = 'AuthorizationError';
  }
}

export class ResourceNotFoundError extends Error implements ApiError {
  statusCode = 404;
  code = 'RESOURCE_NOT_FOUND';
  isOperational = true;

  constructor(resource: string, id?: string) {
    super(`${resource} not found${id ? `: ${id}` : ''}`);
    this.name = 'ResourceNotFoundError';
    this.details = { resource, id };
  }
}

export class ConflictError extends Error implements ApiError {
  statusCode = 409;
  code = 'CONFLICT';
  isOperational = true;

  constructor(message: string, resource?: string, details?: any) {
    super(message);
    this.name = 'ConflictError';
    this.details = { resource, ...details };
  }
}

export class RateLimitError extends Error implements ApiError {
  statusCode = 429;
  code = 'RATE_LIMIT_EXCEEDED';
  isOperational = true;

  constructor(message: string = 'Rate limit exceeded') {
    super(message);
    this.name = 'RateLimitError';
  }
}

export class ServiceUnavailableError extends Error implements ApiError {
  statusCode = 503;
  code = 'SERVICE_UNAVAILABLE';
  isOperational = true;

  constructor(message: string = 'Service temporarily unavailable') {
    super(message);
    this.name = 'ServiceUnavailableError';
  }
}

export class TimeoutError extends Error implements ApiError {
  statusCode = 408;
  code = 'TIMEOUT_ERROR';
  isOperational = true;

  constructor(message: string = 'Request timeout') {
    super(message);
    this.name = 'TimeoutError';
  }
}

/**
 * Logger setup
 */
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
    paths: ['req.headers.authorization', 'req.body.password', 'req.body.token', '*.password', '*.secret'],
    censor: '[REDACTED]'
  }
});

/**
 * Error handler middleware
 */
export class ErrorHandler {
  /**
   * Global error handler
   */
  public static handle() {
    return (error: ApiError, req: Request, res: Response, next: NextFunction): void => {
      const correlationId = req.headers['x-correlation-id'] as string || generateCorrelationId();
      
      // Log error details
      this.logError(error, req, correlationId);

      // Prepare error response
      const errorResponse = this.prepareErrorResponse(error, req, correlationId);

      // Send error response
      res.status(errorResponse.statusCode).json(errorResponse);
    };
  }

  /**
   * Async error wrapper
   */
  public static asyncWrapper(fn: Function) {
    return (req: Request, res: Response, next: NextFunction): void => {
      Promise.resolve(fn(req, res, next)).catch(next);
    };
  }

  /**
   * 404 handler
   */
  public static notFound() {
    return (req: Request, res: Response, next: NextFunction): void => {
      const error = new ResourceNotFoundError('Route', `${req.method} ${req.originalUrl}`);
      next(error);
    };
  }

  /**
   * Handle specific error types
   */
  public static handleSpecificErrors() {
    return (error: ApiError, req: Request, res: Response, next: NextFunction): void => {
      // MongoDB validation errors
      if (error.name === 'ValidationError' && error.message.includes('validation failed')) {
        const validationError = new ValidationError('Validation failed', error.message);
        return next(validationError);
      }

      // MongoDB duplicate key errors
      if (error.name === 'MongoServerError' && (error as any).code === 11000) {
        const field = Object.keys((error as any).keyValue || {})[0];
        const duplicateError = new ConflictError(`${field} already exists`);
        return next(duplicateError);
      }

      // MongoDB cast errors
      if (error.name === 'CastError') {
        const castError = new ValidationError(`Invalid ID format: ${error.message}`);
        return next(castError);
      }

      // JWT errors
      if (error.name === 'JsonWebTokenError') {
        const jwtError = new AuthenticationError('Invalid token');
        return next(jwtError);
      }

      if (error.name === 'TokenExpiredError') {
        const expiredError = new AuthenticationError('Token expired');
        return next(expiredError);
      }

      // Syntax errors (JSON parsing)
      if (error instanceof SyntaxError && 'body' in error) {
        const syntaxError = new ValidationError('Invalid JSON in request body');
        return next(syntaxError);
      }

      // Type errors
      if (error instanceof TypeError) {
        const typeError = new ValidationError('Invalid data type provided');
        return next(typeError);
      }

      // Reference errors
      if (error instanceof ReferenceError) {
        const refError = new ServiceUnavailableError('Reference error occurred');
        return next(refError);
      }

      // Pass through if already handled
      next(error);
    };
  }

  /**
   * Handle unhandled promise rejections
   */
  public static handleUnhandledRejections(): void {
    process.on('unhandledRejection', (reason, promise) => {
      logger.error('Unhandled promise rejection', {
        reason: reason instanceof Error ? reason.message : reason,
        stack: reason instanceof Error ? reason.stack : undefined,
        promise: promise.toString()
      });
    });
  }

  /**
   * Handle uncaught exceptions
   */
  public static handleUncaughtExceptions(): void {
    process.on('uncaughtException', (error) => {
      logger.error('Uncaught exception', {
        error: error.message,
        stack: error.stack,
        type: 'uncaughtException'
      });
      
      // Give time for logs to be written before exiting
      setTimeout(() => {
        process.exit(1);
      }, 1000);
    });
  }

  /**
   * Log error details
   */
  private static logError(error: ApiError, req: Request, correlationId: string): void {
    const logData = {
      error: {
        name: error.name,
        message: error.message,
        code: error.code,
        statusCode: error.statusCode,
        isOperational: error.isOperational,
        stack: error.stack,
        details: error.details
      },
      request: {
        method: req.method,
        url: req.originalUrl,
        headers: {
          ...req.headers,
          authorization: req.headers.authorization ? '[REDACTED]' : undefined
        },
        body: req.body,
        query: req.query,
        params: req.params,
        ip: req.ip || req.connection.remoteAddress,
        userAgent: req.get('User-Agent')
      },
      correlationId,
      timestamp: new Date().toISOString()
    };

    if (error.statusCode && error.statusCode >= 500) {
      logger.error('Server error occurred', logData);
    } else if (error.statusCode && error.statusCode >= 400) {
      logger.warn('Client error occurred', logData);
    } else {
      logger.info('Error occurred', logData);
    }
  }

  /**
   * Prepare standardized error response
   */
  private static prepareErrorResponse(error: ApiError, req: Request, correlationId: string): any {
    const statusCode = error.statusCode || 500;
    const isDevelopment = process.env.NODE_ENV === 'development';

    // Base error response
    const response: any = {
      error: {
        code: error.code || 'INTERNAL_ERROR',
        message: error.message || 'An unexpected error occurred',
        statusCode,
        correlationId,
        timestamp: new Date().toISOString(),
        path: req.originalUrl,
        method: req.method
      }
    };

    // Add details in development or for validation errors
    if (isDevelopment || statusCode === 400) {
      response.error.details = error.details;
    }

    // Add stack trace in development
    if (isDevelopment && error.stack) {
      response.error.stack = error.stack;
    }

    // Add helpful information for specific error types
    if (error instanceof ValidationError) {
      response.error.validation = error.details;
    } else if (error instanceof PipelineError) {
      response.error.pipelineId = error.details?.pipelineId;
    } else if (error instanceof JobExecutionError) {
      response.error.jobId = error.details?.jobId;
      response.error.stageName = error.details?.stageName;
    } else if (error instanceof RepositoryError) {
      response.error.repositoryId = error.details?.repositoryId;
    } else if (error instanceof DeploymentError) {
      response.error.deploymentId = error.details?.deploymentId;
      response.error.environment = error.details?.environment;
    } else if (error instanceof WebhookError) {
      response.error.provider = error.details?.provider;
      response.error.eventType = error.details?.eventType;
    }

    return response;
  }

  /**
   * Create error response helper
   */
  public static createErrorResponse(error: ApiError, req: Request): any {
    const correlationId = req.headers['x-correlation-id'] as string || generateCorrelationId();
    return this.prepareErrorResponse(error, req, correlationId);
  }

  /**
   * Error utility functions
   */
  public static isOperationalError(error: ApiError): boolean {
    return error.isOperational === true;
  }

  public static getErrorCode(error: ApiError): string {
    return error.code || 'INTERNAL_ERROR';
  }

  public static getStatusCode(error: ApiError): number {
    return error.statusCode || 500;
  }

  /**
   * Safe error serialization for logging
   */
  public static serializeError(error: ApiError): any {
    return {
      name: error.name,
      message: error.message,
      code: error.code,
      statusCode: error.statusCode,
      isOperational: error.isOperational,
      stack: error.stack,
      details: error.details
    };
  }

  /**
   * Get logger instance
   */
  public static getLogger(): pino.Logger {
    return logger;
  }
}

/**
 * Generate correlation ID for request tracking
 */
function generateCorrelationId(): string {
  return `cicd_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
}

/**
 * Add correlation ID to request headers
 */
export function addCorrelationId(req: Request, res: Response, next: NextFunction): void {
  const correlationId = req.headers['x-correlation-id'] as string || generateCorrelationId();
  res.setHeader('X-Correlation-ID', correlationId);
  (req as any).correlationId = correlationId;
  next();
}

export default ErrorHandler;