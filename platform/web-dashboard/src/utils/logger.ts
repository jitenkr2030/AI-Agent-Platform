import winston from 'winston';

// Define log levels
const levels = {
  error: 0,
  warn: 1,
  info: 2,
  http: 3,
  debug: 4,
};

// Define colors for each level
const colors = {
  error: 'red',
  warn: 'yellow',
  info: 'green',
  http: 'magenta',
  debug: 'blue',
};

// Add colors to winston
winston.addColors(colors);

// Define log format
const logFormat = winston.format.combine(
  winston.format.timestamp({ format: 'YYYY-MM-DD HH:mm:ss:ms' }),
  winston.format.errors({ stack: true }),
  winston.format.colorize({ all: true }),
  winston.format.printf((info) => {
    if (info.stack) {
      return `${info.timestamp} ${info.level}: ${info.message}\n${info.stack}`;
    }
    return `${info.timestamp} ${info.level}: ${info.message}`;
  })
);

// Define which transports the logger must use
const transports = [
  // Console transport
  new winston.transports.Console({
    format: logFormat,
    level: process.env.NODE_ENV === 'production' ? 'warn' : 'debug'
  }),
  
  // File transport for errors
  new winston.transports.File({
    filename: 'logs/error.log',
    level: 'error',
    format: winston.format.combine(
      winston.format.timestamp(),
      winston.format.json()
    )
  }),
  
  // File transport for all logs
  new winston.transports.File({
    filename: 'logs/combined.log',
    format: winston.format.combine(
      winston.format.timestamp(),
      winston.format.json()
    )
  })
];

// Create the logger instance
const logger = winston.createLogger({
  level: process.env.LOG_LEVEL || 'info',
  levels,
  format: winston.format.combine(
    winston.format.timestamp(),
    winston.format.errors({ stack: true }),
    winston.format.json()
  ),
  transports,
  exitOnError: false,
});

// Create a stream object for morgan (HTTP request logging)
logger.stream = {
  write: (message: string) => {
    logger.http(message.trim());
  },
} as any;

export { logger };

// Logger class for structured logging
export class Logger {
  private context: string;

  constructor(context: string = 'Application') {
    this.context = context;
  }

  private formatMessage(message: string, context?: string): string {
    const ctx = context || this.context;
    return `[${ctx}] ${message}`;
  }

  private log(level: string, message: string, meta?: any): void {
    const formattedMessage = this.formatMessage(message);
    
    if (meta) {
      logger[level](formattedMessage, meta);
    } else {
      logger[level](formattedMessage);
    }
  }

  public error(message: string, meta?: any): void {
    this.log('error', message, meta);
  }

  public warn(message: string, meta?: any): void {
    this.log('warn', message, meta);
  }

  public info(message: string, meta?: any): void {
    this.log('info', message, meta);
  }

  public http(message: string, meta?: any): void {
    this.log('http', message, meta);
  }

  public debug(message: string, meta?: any): void {
    this.log('debug', message, meta);
  }

  // Performance logging
  public performance(operation: string, duration: number, meta?: any): void {
    this.info(`Performance: ${operation} completed in ${duration}ms`, {
      operation,
      duration,
      ...meta
    });
  }

  // Security logging
  public security(event: string, meta?: any): void {
    this.warn(`Security Event: ${event}`, {
      event,
      timestamp: new Date().toISOString(),
      ...meta
    });
  }

  // Audit logging
  public audit(action: string, userId?: string, resource?: string, meta?: any): void {
    this.info(`Audit: ${action}`, {
      action,
      userId,
      resource,
      timestamp: new Date().toISOString(),
      ...meta
    });
  }

  // Request logging
  public request(req: any, res: any, responseTime?: number): void {
    const meta = {
      method: req.method,
      url: req.originalUrl,
      statusCode: res.statusCode,
      responseTime: responseTime || 'N/A',
      userAgent: req.get('user-agent'),
      ip: req.ip,
      userId: req.user?.id,
    };

    const level = res.statusCode >= 400 ? 'warn' : 'info';
    this.log(level, `HTTP ${req.method} ${req.originalUrl}`, meta);
  }

  // Database logging
  public database(operation: string, duration: number, meta?: any): void {
    const level = duration > 1000 ? 'warn' : 'debug';
    this.log(level, `Database ${operation} took ${duration}ms`, {
      operation,
      duration,
      ...meta
    });
  }

  // API logging
  public api(endpoint: string, method: string, statusCode: number, duration?: number, meta?: any): void {
    const level = statusCode >= 400 ? 'warn' : 'info';
    this.log(level, `API ${method} ${endpoint}`, {
      endpoint,
      method,
      statusCode,
      duration,
      ...meta
    });
  }

  // Service logging
  public service(serviceName: string, event: string, meta?: any): void {
    this.info(`Service ${serviceName}: ${event}`, {
      service: serviceName,
      event,
      ...meta
    });
  }

  // Alert logging
  public alert(severity: string, message: string, meta?: any): void {
    const level = severity === 'critical' ? 'error' : 'warn';
    this.log(level, `Alert: ${message}`, {
      severity,
      message,
      timestamp: new Date().toISOString(),
      ...meta
    });
  }

  // Metrics logging
  public metrics(metricName: string, value: number, meta?: any): void {
    this.info(`Metrics: ${metricName} = ${value}`, {
      metric: metricName,
      value,
      timestamp: new Date().toISOString(),
      ...meta
    });
  }

  // Create child logger with additional context
  public child(additionalContext: string): Logger {
    return new Logger(`${this.context}:${additionalContext}`);
  }

  // Log with timing
  public async timed<T>(operation: string, fn: () => Promise<T>, meta?: any): Promise<T> {
    const start = Date.now();
    try {
      const result = await fn();
      const duration = Date.now() - start;
      this.performance(operation, duration, meta);
      return result;
    } catch (error) {
      const duration = Date.now() - start;
      this.error(`Operation ${operation} failed after ${duration}ms`, {
        operation,
        duration,
        error: error instanceof Error ? error.message : error,
        ...meta
      });
      throw error;
    }
  }

  // Log async operation
  public async operation(operation: string, fn: () => Promise<any>, meta?: any): Promise<any> {
    this.info(`Starting ${operation}`, meta);
    
    try {
      const result = await fn();
      this.info(`Completed ${operation}`, meta);
      return result;
    } catch (error) {
      this.error(`Failed ${operation}`, {
        error: error instanceof Error ? error.message : error,
        stack: error instanceof Error ? error.stack : undefined,
        ...meta
      });
      throw error;
    }
  }
}

// Default logger instance
export const defaultLogger = new Logger('WebDashboard');

// Export winston logger for direct access if needed
export { logger as winstonLogger };