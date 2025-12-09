import { Request, Response, NextFunction } from 'express';
import winston from 'winston';

interface ApiError extends Error {
  statusCode?: number;
  isOperational?: boolean;
  details?: any;
}

export const errorHandler = (logger: winston.Logger) => {
  return (err: ApiError, req: Request, res: Response, next: NextFunction): void => {
    const statusCode = err.statusCode || 500;
    const message = err.isOperational ? err.message : 'Internal Server Error';

    // Log the error
    logger.error('API Error', {
      requestId: req.id,
      method: req.method,
      url: req.url,
      userAgent: req.get('User-Agent'),
      ip: req.ip,
      error: {
        message: err.message,
        stack: err.stack,
        statusCode,
        details: err.details
      }
    });

    // Don't leak error details in production
    const response: any = {
      error: err.name || 'Error',
      message: process.env.NODE_ENV === 'production' 
        ? (err.isOperational ? message : 'Something went wrong')
        : message,
      requestId: req.id,
      timestamp: new Date().toISOString()
    };

    // Include error details in development
    if (process.env.NODE_ENV !== 'production') {
      response.stack = err.stack;
      if (err.details) {
        response.details = err.details;
      }
    }

    res.status(statusCode).json(response);
  };
};

export class AppError extends Error implements ApiError {
  public statusCode: number;
  public isOperational: boolean;
  public details?: any;

  constructor(message: string, statusCode: number = 500, isOperational: boolean = true, details?: any) {
    super(message);
    this.statusCode = statusCode;
    this.isOperational = isOperational;
    this.details = details;
    this.name = this.constructor.name;

    Error.captureStackTrace(this, this.constructor);
  }
}

// Common error types
export class ValidationError extends AppError {
  constructor(message: string, details?: any) {
    super(message, 400, true, details);
  }
}

export class AuthenticationError extends AppError {
  constructor(message: string = 'Authentication failed') {
    super(message, 401, true);
  }
}

export class AuthorizationError extends AppError {
  constructor(message: string = 'Insufficient permissions') {
    super(message, 403, true);
  }
}

export class NotFoundError extends AppError {
  constructor(message: string = 'Resource not found') {
    super(message, 404, true);
  }
}

export class ConflictError extends AppError {
  constructor(message: string = 'Resource conflict') {
    super(message, 409, true);
  }
}

export class RateLimitError extends AppError {
  constructor(message: string = 'Too many requests') {
    super(message, 429, true);
  }
}

export class ExternalServiceError extends AppError {
  constructor(service: string, message: string) {
    super(`${service}: ${message}`, 502, true);
  }
}

export class DatabaseError extends AppError {
  constructor(message: string, details?: any) {
    super(message, 500, true, details);
  }
}

export const asyncHandler = (fn: Function) => {
  return (req: Request, res: Response, next: NextFunction) => {
    Promise.resolve(fn(req, res, next)).catch(next);
  };
};