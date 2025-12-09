import { Request, Response, NextFunction } from 'express';
import { LoggingMiddleware } from './logging';
import mongoose from 'mongoose';

export interface ApiError extends Error {
  statusCode?: number;
  code?: string;
  details?: any;
  isOperational?: boolean;
}

export interface ErrorResponse {
  error: string;
  message: string;
  statusCode: number;
  correlationId: string;
  timestamp: string;
  path: string;
  method: string;
  details?: any;
}

/**
 * Custom error classes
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

export class NotFoundError extends Error implements ApiError {
  statusCode = 404;
  code = 'NOT_FOUND';
  isOperational = true;

  constructor(message: string = 'Resource not found') {
    super(message);
    this.name = 'NotFoundError';
  }
}

export class ConflictError extends Error implements ApiError {
  statusCode = 409;
  code = 'CONFLICT';
  isOperational = true;

  constructor(message: string = 'Resource conflict') {
    super(message);
    this.name = 'ConflictError';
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

export class CircuitBreakerError extends Error implements ApiError {
  statusCode = 503;
  code = 'CIRCUIT_BREAKER_OPEN';
  isOperational = true;

  constructor(message: string = 'Circuit breaker is open') {
    super(message);
    this.name = 'CircuitBreakerError';
  }
}

export class RoutingError extends Error implements ApiError {
  statusCode = 502;
  code = 'ROUTING_ERROR';
  isOperational = true;

  constructor(message: string = 'Routing failed') {
    super(message);
    this.name = 'RoutingError';
  }
}

export class ConfigurationError extends Error implements ApiError {
  statusCode = 500;
  code = 'CONFIGURATION_ERROR';
  isOperational = true;

  constructor(message: string = 'Configuration error') {
    super(message);
    this.name = 'ConfigurationError';
  }
}

/**
 * Error handler middleware
 */
export class ErrorHandlerMiddleware {
  /**
   * Global error handler
   */
  static handle() {
    return (error: ApiError, req: Request, res: Response, next: NextFunction): void => {
      const correlationId = req.headers['x-correlation-id'] as string || 'unknown';
      
      // Log error details
      LoggingMiddleware.logWithContext('error', 'Error occurred', correlationId, {
        error: error.message,
        stack: error.stack,
        method: req.method,
        url: req.originalUrl,
        body: req.body,
        query: req.query,
        params: req.params,
        statusCode: error.statusCode,
        code: error.code,
        isOperational: error.isOperational
      });

      // Prepare error response
      const errorResponse = this.prepareErrorResponse(error, req, correlationId);

      // Send error response
      res.status(errorResponse.statusCode).json(errorResponse);
    };
  }

  /**
   * Async error wrapper
   */
  static asyncWrapper(fn: Function) {
    return (req: Request, res: Response, next: NextFunction): void => {
      Promise.resolve(fn(req, res, next)).catch(next);
    };
  }

  /**
   * 404 handler
   */
  static notFound() {
    return (req: Request, res: Response, next: NextFunction): void => {
      const error = new NotFoundError(`Route ${req.method} ${req.originalUrl} not found`);
      next(error);
    };
  }

  /**
   * Prepare standardized error response
   */
  private static prepareErrorResponse(error: ApiError, req: Request, correlationId: string): ErrorResponse {
    const statusCode = error.statusCode || 500;
    const isDevelopment = process.env.NODE_ENV === 'development';

    // Base error response
    const response: ErrorResponse = {
      error: error.code || 'INTERNAL_ERROR',
      message: error.message || 'An unexpected error occurred',
      statusCode,
      correlationId,
      timestamp: new Date().toISOString(),
      path: req.originalUrl,
      method: req.method
    };

    // Add details in development or for validation errors
    if (isDevelopment || statusCode === 400) {
      response.details = error.details;
    }

    // Add stack trace in development
    if (isDevelopment && error.stack) {
      response.details = {
        ...response.details,
        stack: error.stack
      };
    }

    return response;
  }

  /**
   * Handle specific error types
   */
  static handleSpecificErrors() {
    return (error: ApiError, req: Request, res: Response, next: NextFunction): void => {
      // MongoDB validation errors
      if (error instanceof mongoose.Error.ValidationError) {
        const validationError = new ValidationError(
          'Validation failed',
          Object.keys(error.errors).reduce((acc, key) => {
            acc[key] = error.errors[key].message;
            return acc;
          }, {} as any)
        );
        return next(validationError);
      }

      // MongoDB duplicate key errors
      if (error instanceof mongoose.Error && (error as any).code === 11000) {
        const field = Object.keys((error as any).keyValue)[0];
        const duplicateError = new ConflictError(`${field} already exists`);
        return next(duplicateError);
      }

      // MongoDB cast errors
      if (error instanceof mongoose.Error.CastError) {
        const castError = new ValidationError(`Invalid ${error.path}: ${error.value}`);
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
        const refError = new ConfigurationError('Reference error occurred');
        return next(refError);
      }

      // Pass through if already handled
      next(error);
    };
  }

  /**
   * Handle unhandled promise rejections
   */
  static handleUnhandledRejections() {
    process.on('unhandledRejection', (reason: any, promise: Promise<any>) => {
      LoggingMiddleware.getLogger().error('Unhandled promise rejection', {
        reason: reason?.message || reason,
        stack: reason?.stack,
        promise: promise.toString()
      });

      // Gracefully handle the rejection
      process.exit(1);
    });
  }

  /**
   * Handle uncaught exceptions
   */
  static handleUncaughtExceptions() {
    process.on('uncaughtException', (error: Error) => {
      LoggingMiddleware.getLogger().error('Uncaught exception', {
        error: error.message,
        stack: error.stack
      });

      // Gracefully shutdown
      process.exit(1);
    });
  }

  /**
   * Create error response helper
   */
  static createErrorResponse(error: ApiError, req: Request): ErrorResponse {
    const correlationId = req.headers['x-correlation-id'] as string || 'unknown';
    return this.prepareErrorResponse(error, req, correlationId);
  }

  /**
   * Error utility functions
   */
  static isOperationalError(error: ApiError): boolean {
    return error.isOperational === true;
  }

  static getErrorCode(error: ApiError): string {
    return error.code || 'INTERNAL_ERROR';
  }

  static getStatusCode(error: ApiError): number {
    return error.statusCode || 500;
  }

  /**
   * Safe error serialization for logging
   */
  static serializeError(error: ApiError): any {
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
}

export default ErrorHandlerMiddleware;