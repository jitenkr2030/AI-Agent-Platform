import { Request, Response, NextFunction } from 'express';
import { Logger } from '../utils/logger';

export interface AppError extends Error {
  statusCode?: number;
  status?: string;
  isOperational?: boolean;
  code?: string;
  details?: any;
}

// Extend Error interface
declare global {
  namespace Express {
    interface Error {
      statusCode?: number;
      status?: string;
      isOperational?: boolean;
      code?: string;
      details?: any;
    }
  }
}

export class CustomError extends Error implements AppError {
  public statusCode: number;
  public status: string;
  public isOperational: boolean;
  public code: string;
  public details?: any;

  constructor(
    message: string,
    statusCode: number = 500,
    code: string = 'INTERNAL_ERROR',
    details?: any
  ) {
    super(message);
    
    this.statusCode = statusCode;
    this.status = statusCode >= 400 && statusCode < 500 ? 'fail' : 'error';
    this.isOperational = true;
    this.code = code;
    this.details = details;
    
    Error.captureStackTrace(this, this.constructor);
  }
}

// Error types
export const createValidationError = (message: string, details?: any): CustomError => {
  return new CustomError(message, 400, 'VALIDATION_ERROR', details);
};

export const createAuthenticationError = (message: string = 'Authentication required'): CustomError => {
  return new CustomError(message, 401, 'AUTHENTICATION_ERROR');
};

export const createAuthorizationError = (message: string = 'Insufficient permissions'): CustomError => {
  return new CustomError(message, 403, 'AUTHORIZATION_ERROR');
};

export const createNotFoundError = (message: string = 'Resource not found'): CustomError => {
  return new CustomError(message, 404, 'NOT_FOUND_ERROR');
};

export const createConflictError = (message: string, details?: any): CustomError => {
  return new CustomError(message, 409, 'CONFLICT_ERROR', details);
};

export const createRateLimitError = (message: string = 'Rate limit exceeded'): CustomError => {
  return new CustomError(message, 429, 'RATE_LIMIT_ERROR');
};

export const createExternalServiceError = (message: string, details?: any): CustomError => {
  return new CustomError(message, 502, 'EXTERNAL_SERVICE_ERROR', details);
};

export const createDatabaseError = (message: string, details?: any): CustomError => {
  return new CustomError(message, 500, 'DATABASE_ERROR', details);
};

export const createSystemError = (message: string, details?: any): CustomError => {
  return new CustomError(message, 500, 'SYSTEM_ERROR', details);
};

// Error handling middleware
export const errorHandler = (
  error: AppError,
  req: Request,
  res: Response,
  next: NextFunction
): void => {
  const logger = new Logger('ErrorHandler');
  
  // Set default values
  let statusCode = error.statusCode || 500;
  let message = error.message || 'Internal server error';
  let code = error.code || 'INTERNAL_ERROR';
  let details = error.details;

  // Handle specific error types
  if (error.name === 'ValidationError') {
    statusCode = 400;
    code = 'VALIDATION_ERROR';
    message = 'Validation failed';
    details = formatValidationError(error);
  } else if (error.name === 'CastError') {
    statusCode = 400;
    code = 'INVALID_ID';
    message = 'Invalid ID format';
  } else if (error.name === 'JsonWebTokenError') {
    statusCode = 401;
    code = 'INVALID_TOKEN';
    message = 'Invalid authentication token';
  } else if (error.name === 'TokenExpiredError') {
    statusCode = 401;
    code = 'TOKEN_EXPIRED';
    message = 'Authentication token has expired';
  } else if (error.name === 'MongoError' || error.name === 'MongoServerError') {
    statusCode = 500;
    code = 'DATABASE_ERROR';
    message = 'Database operation failed';
    details = handleMongoError(error);
  } else if (error.name === 'PostgresError') {
    statusCode = 500;
    code = 'DATABASE_ERROR';
    message = 'Database operation failed';
    details = handlePostgresError(error);
  } else if (error.name === 'RedisError') {
    statusCode = 500;
    code = 'CACHE_ERROR';
    message = 'Cache operation failed';
  }

  // Log error details
  logErrorDetails(error, req, statusCode, logger);

  // Don't leak error details in production
  if (process.env.NODE_ENV === 'production') {
    if (statusCode >= 500) {
      message = 'Internal server error';
      details = undefined;
    }
  }

  // Send error response
  res.status(statusCode).json({
    success: false,
    error: {
      message,
      code,
      ...(details && { details }),
      ...(process.env.NODE_ENV !== 'production' && {
        stack: error.stack,
        originalError: error.message
      })
    },
    ...(req.id && { requestId: req.id })
  });
};

// Async error wrapper
export const asyncHandler = (fn: Function) => {
  return (req: Request, res: Response, next: NextFunction) => {
    Promise.resolve(fn(req, res, next)).catch(next);
  };
};

// 404 handler
export const notFoundHandler = (req: Request, res: Response, next: NextFunction): void => {
  const error = new CustomError(
    `Route ${req.originalUrl} not found`,
    404,
    'ROUTE_NOT_FOUND'
  );
  next(error);
};

// Validation error formatter
const formatValidationError = (error: any): any => {
  const errors: Record<string, string> = {};
  
  if (error.errors) {
    Object.keys(error.errors).forEach(key => {
      errors[key] = error.errors[key].message;
    });
  }
  
  return errors;
};

// MongoDB error handler
const handleMongoError = (error: any): any => {
  const errorDetails: any = {};
  
  if (error.code === 11000) {
    // Duplicate key error
    const field = Object.keys(error.keyValue)[0];
    errorDetails.field = field;
    errorDetails.value = error.keyValue[field];
    errorDetails.message = `${field} already exists`;
  } else if (error.name === 'CastError') {
    errorDetails.field = error.path;
    errorDetails.value = error.value;
    errorDetails.message = 'Invalid ID format';
  }
  
  return errorDetails;
};

// PostgreSQL error handler
const handlePostgresError = (error: any): any => {
  const errorDetails: any = {};
  
  // Common PostgreSQL error codes
  switch (error.code) {
    case '23505': // Unique violation
      errorDetails.message = 'Resource already exists';
      errorDetails.constraint = error.constraint;
      break;
    case '23503': // Foreign key violation
      errorDetails.message = 'Referenced resource does not exist';
      errorDetails.constraint = error.constraint;
      break;
    case '23502': // Not null violation
      errorDetails.message = 'Required field is missing';
      errorDetails.column = error.column;
      break;
    case '42P01': // Undefined table
      errorDetails.message = 'Database table does not exist';
      errorDetails.table = error.table;
      break;
    default:
      errorDetails.message = 'Database operation failed';
      errorDetails.code = error.code;
  }
  
  return errorDetails;
};

// Error logger
const logErrorDetails = (
  error: AppError,
  req: Request,
  statusCode: number,
  logger: Logger
): void => {
  const errorContext = {
    requestId: req.id,
    method: req.method,
    url: req.originalUrl,
    statusCode,
    userId: (req as any).user?.id,
    userRole: (req as any).user?.role,
    ip: req.ip,
    userAgent: req.get('user-agent'),
    errorName: error.name,
    errorCode: error.code,
    errorMessage: error.message,
    stack: error.stack,
    details: error.details
  };

  // Log based on status code
  if (statusCode >= 500) {
    logger.error('Server error occurred', errorContext);
  } else if (statusCode >= 400) {
    logger.warn('Client error occurred', errorContext);
  } else {
    logger.info('Error handled', errorContext);
  }
};

// Development error handler with detailed information
export const developmentErrorHandler = (
  error: AppError,
  req: Request,
  res: Response,
  next: NextFunction
): void => {
  const logger = new Logger('DevErrorHandler');
  
  logger.error('Development error details', {
    error,
    request: req,
    stack: error.stack,
    details: error.details
  });

  res.status(error.statusCode || 500).json({
    success: false,
    error: {
      message: error.message,
      code: error.code,
      status: error.status,
      stack: error.stack,
      details: error.details,
      name: error.name
    },
    request: {
      id: req.id,
      method: req.method,
      url: req.originalUrl,
      headers: req.headers,
      body: req.body,
      query: req.query,
      params: req.params
    }
  });
};

// Production error handler with minimal information
export const productionErrorHandler = (
  error: AppError,
  req: Request,
  res: Response,
  next: NextFunction
): void => {
  // Only log operational errors, not programming errors
  if (error.isOperational) {
    const logger = new Logger('ProdErrorHandler');
    logger.warn('Operational error occurred', {
      requestId: req.id,
      method: req.method,
      url: req.originalUrl,
      statusCode: error.statusCode,
      code: error.code,
      message: error.message
    });
  }

  // Send minimal error information
  res.status(error.statusCode || 500).json({
    success: false,
    error: {
      message: error.isOperational ? error.message : 'Something went wrong',
      code: error.isOperational ? error.code : 'INTERNAL_ERROR'
    },
    ...(req.id && { requestId: req.id })
  });
};