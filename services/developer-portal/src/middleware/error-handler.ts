import { Request, Response, NextFunction } from 'express';
import { ValidationError } from 'express-validator';

// Custom error classes
export class AppError extends Error {
  public statusCode: number;
  public isOperational: boolean;
  public code?: string;
  public details?: any;

  constructor(
    message: string,
    statusCode: number = 500,
    isOperational: boolean = true,
    code?: string,
    details?: any
  ) {
    super(message);
    this.statusCode = statusCode;
    this.isOperational = isOperational;
    this.code = code;
    this.details = details;

    Error.captureStackTrace(this, this.constructor);
  }
}

export class ValidationAppError extends AppError {
  public errors: any[];

  constructor(message: string, errors: any[] = []) {
    super(message, 400, true, 'VALIDATION_ERROR');
    this.errors = errors;
  }
}

export class AuthenticationError extends AppError {
  constructor(message: string = 'Authentication required') {
    super(message, 401, true, 'AUTHENTICATION_ERROR');
  }
}

export class AuthorizationError extends AppError {
  constructor(message: string = 'Insufficient permissions') {
    super(message, 403, true, 'AUTHORIZATION_ERROR');
  }
}

export class NotFoundError extends AppError {
  constructor(message: string = 'Resource not found') {
    super(message, 404, true, 'NOT_FOUND_ERROR');
  }
}

export class ConflictError extends AppError {
  constructor(message: string = 'Resource conflict') {
    super(message, 409, true, 'CONFLICT_ERROR');
  }
}

export class RateLimitError extends AppError {
  constructor(message: string = 'Rate limit exceeded') {
    super(message, 429, true, 'RATE_LIMIT_ERROR');
  }
}

export class ExternalServiceError extends AppError {
  constructor(message: string = 'External service error') {
    super(message, 502, true, 'EXTERNAL_SERVICE_ERROR');
  }
}

export class DatabaseError extends AppError {
  constructor(message: string = 'Database operation failed') {
    super(message, 500, true, 'DATABASE_ERROR');
  }
}

// Main error handling middleware
export const errorHandler = (
  error: Error,
  req: Request,
  res: Response,
  next: NextFunction
): void => {
  let err = error;
  let statusCode = 500;
  let code = 'INTERNAL_SERVER_ERROR';
  let message = 'Internal server error';
  let details: any = undefined;

  // Set default values
  if (error instanceof AppError) {
    statusCode = error.statusCode;
    code = error.code || code;
    message = error.message;
    details = error.details;
  } else if (error.name === 'ValidationError') {
    statusCode = 400;
    code = 'VALIDATION_ERROR';
    message = 'Validation failed';
    details = error.message;
  } else if (error.name === 'CastError') {
    statusCode = 400;
    code = 'INVALID_ID';
    message = 'Invalid ID format';
  } else if (error.name === 'MongoError' || error.name === 'MongoServerError') {
    statusCode = 500;
    code = 'DATABASE_ERROR';
    message = 'Database operation failed';
  } else if (error.name === 'JsonWebTokenError') {
    statusCode = 401;
    code = 'INVALID_TOKEN';
    message = 'Invalid authentication token';
  } else if (error.name === 'TokenExpiredError') {
    statusCode = 401;
    code = 'TOKEN_EXPIRED';
    message = 'Authentication token expired';
  } else if (error.name === 'MulterError') {
    statusCode = 400;
    code = 'FILE_UPLOAD_ERROR';
    message = 'File upload failed';
  } else if (error.message.includes('ENOENT')) {
    statusCode = 404;
    code = 'FILE_NOT_FOUND';
    message = 'File not found';
  } else if (error.message.includes('EACCES')) {
    statusCode = 403;
    code = 'ACCESS_DENIED';
    message = 'Access denied';
  }

  // Log error details
  logError(error, req, statusCode);

  // Prepare error response
  const errorResponse: any = {
    success: false,
    error: {
      code,
      message,
      timestamp: new Date().toISOString(),
      requestId: (req as any).requestId
    }
  };

  // Add details for validation errors
  if (error instanceof ValidationAppError) {
    errorResponse.error.details = error.errors;
  } else if (error instanceof ValidationError) {
    errorResponse.error.details = error.array();
  }

  // Add stack trace in development
  if (process.env.NODE_ENV === 'development') {
    errorResponse.error.stack = error.stack;
  }

  // Add path and method in development
  if (process.env.NODE_ENV === 'development') {
    errorResponse.error.path = req.path;
    errorResponse.error.method = req.method;
  }

  // Send error response
  res.status(statusCode).json(errorResponse);
};

// Async error wrapper
export const asyncHandler = (fn: Function) => {
  return (req: Request, res: Response, next: NextFunction) => {
    Promise.resolve(fn(req, res, next)).catch(next);
  };
};

// 404 handler for unmatched routes
export const notFoundHandler = (req: Request, res: Response, next: NextFunction): void => {
  const error = new NotFoundError(`Route ${req.method} ${req.path} not found`);
  next(error);
};

// Validation error handler
export const validationErrorHandler = (req: Request, res: Response, next: NextFunction, errors: any[]): void => {
  const error = new ValidationAppError('Request validation failed', errors);
  next(error);
};

// Specific error handlers
export const handleCastError = (err: any): AppError => {
  const message = `Invalid ${err.path}: ${err.value}`;
  return new AppError(message, 400, true, 'INVALID_ID');
};

export const handleDuplicateFieldsError = (err: any): AppError => {
  const field = Object.keys(err.keyValue)[0];
  const message = `${field} already exists`;
  return new ConflictError(message);
};

export const handleValidationError = (err: any): ValidationAppError => {
  const errors = Object.values(err.errors).map((el: any) => ({
    field: el.path,
    message: el.message,
    value: el.value
  }));
  
  return new ValidationAppError('Validation failed', errors);
};

export const handleJWTError = (): AuthenticationError => {
  return new AuthenticationError('Invalid authentication token');
};

export const handleJWTExpiredError = (): AuthenticationError => {
  return new AuthenticationError('Authentication token expired');
};

export const handleMulterError = (err: any): AppError => {
  if (err.code === 'LIMIT_FILE_SIZE') {
    return new AppError('File too large', 400, true, 'FILE_TOO_LARGE');
  }
  if (err.code === 'LIMIT_FILE_COUNT') {
    return new AppError('Too many files', 400, true, 'TOO_MANY_FILES');
  }
  if (err.code === 'LIMIT_UNEXPECTED_FILE') {
    return new AppError('Unexpected file field', 400, true, 'UNEXPECTED_FILE');
  }
  return new AppError('File upload failed', 400, true, 'FILE_UPLOAD_ERROR');
};

// Error logging function
function logError(error: Error, req: Request, statusCode: number): void {
  const errorLog = {
    requestId: (req as any).requestId,
    error: {
      name: error.name,
      message: error.message,
      stack: error.stack,
      code: error instanceof AppError ? error.code : undefined,
      statusCode
    },
    request: {
      method: req.method,
      path: req.path,
      ip: getClientIP(req),
      userAgent: req.headers['user-agent'],
      userId: (req as any).user?.id,
      timestamp: new Date().toISOString()
    }
  };

  // Determine log level based on status code
  if (statusCode >= 500) {
    console.error('Server Error:', errorLog);
  } else if (statusCode >= 400) {
    console.warn('Client Error:', errorLog);
  } else {
    console.info('Request Error:', errorLog);
  }

  // In production, you would send this to your logging service
  // For example, using Winston logger:
  // logger.error('Request error', errorLog);
}

// Utility functions
function getClientIP(req: Request): string {
  return (req.headers['x-forwarded-for'] as string)?.split(',')[0].trim() || 
         req.socket.remoteAddress || 
         'unknown';
}

// Error response formatters
export const formatErrorResponse = (
  code: string,
  message: string,
  statusCode: number = 400,
  details?: any
) => {
  return {
    success: false,
    error: {
      code,
      message,
      statusCode,
      details,
      timestamp: new Date().toISOString()
    }
  };
};

export const formatValidationError = (errors: any[]) => {
  return {
    success: false,
    error: {
      code: 'VALIDATION_ERROR',
      message: 'Request validation failed',
      details: errors,
      timestamp: new Date().toISOString()
    }
  };
};

export const formatSuccessResponse = (data: any, message?: string) => {
  return {
    success: true,
    data,
    message,
    timestamp: new Date().toISOString()
  };
};

// Pagination error helpers
export class PaginationError extends AppError {
  constructor(message: string = 'Invalid pagination parameters') {
    super(message, 400, true, 'PAGINATION_ERROR');
  }
}

// Search error helpers
export class SearchError extends AppError {
  constructor(message: string = 'Search operation failed') {
    super(message, 500, true, 'SEARCH_ERROR');
  }
}

// File operation error helpers
export class FileError extends AppError {
  constructor(message: string = 'File operation failed') {
    super(message, 500, true, 'FILE_ERROR');
  }
}

export class FileNotFoundError extends FileError {
  constructor(message: string = 'File not found') {
    super(message);
    this.statusCode = 404;
    this.code = 'FILE_NOT_FOUND';
  }
}

export class FileSizeError extends FileError {
  constructor(message: string = 'File size exceeds limit') {
    super(message);
    this.statusCode = 400;
    this.code = 'FILE_TOO_LARGE';
  }
}

// Export all error types and utilities
export const errorTypes = {
  AppError,
  ValidationAppError,
  AuthenticationError,
  AuthorizationError,
  NotFoundError,
  ConflictError,
  RateLimitError,
  ExternalServiceError,
  DatabaseError,
  PaginationError,
  SearchError,
  FileError,
  FileNotFoundError,
  FileSizeError
};

export const errorHandlers = {
  errorHandler,
  asyncHandler,
  notFoundHandler,
  validationErrorHandler,
  handleCastError,
  handleDuplicateFieldsError,
  handleValidationError,
  handleJWTError,
  handleJWTExpiredError,
  handleMulterError
};

export const errorUtils = {
  formatErrorResponse,
  formatValidationError,
  formatSuccessResponse
};