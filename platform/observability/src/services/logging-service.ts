import winston from 'winston';
import { ElasticsearchTransport } from 'winston-elasticsearch';
import { Client as ElasticsearchClient } from '@elastic/elasticsearch';
import moment from 'moment';

interface LogEntry {
  id?: string;
  timestamp: Date;
  level: 'error' | 'warn' | 'info' | 'debug';
  message: string;
  service: string;
  traceId?: string;
  spanId?: string;
  userId?: string;
  sessionId?: string;
  metadata: Record<string, any>;
  stack?: string;
  source?: string;
  host?: string;
  pid?: number;
}

interface LogQuery {
  service?: string;
  level?: string;
  startTime?: Date;
  endTime?: Date;
  traceId?: string;
  userId?: string;
  message?: string;
  limit?: number;
  offset?: number;
  sort?: 'asc' | 'desc';
}

interface LogStats {
  totalLogs: number;
  errorCount: number;
  warnCount: number;
  infoCount: number;
  debugCount: number;
  logsPerService: Record<string, number>;
  logsPerHour: Array<{ hour: string; count: number }>;
  topErrors: Array<{ message: string; count: number; service: string }>;
}

export class LoggingService {
  private logger: winston.Logger;
  private elasticsearch?: ElasticsearchClient;
  private esTransport?: ElasticsearchTransport;
  private logs: Map<string, LogEntry> = new Map();
  private logQueue: any[] = [];

  constructor() {
    this.initializeWinston();
  }

  private initializeWinston(): void {
    const transports: winston.transport[] = [
      new winston.transports.Console({
        format: winston.format.combine(
          winston.format.timestamp(),
          winston.format.colorize(),
          winston.format.printf(({ timestamp, level, message, ...meta }) => {
            return `${timestamp} [${level}]: ${message} ${Object.keys(meta).length ? JSON.stringify(meta, null, 2) : ''}`;
          })
        )
      })
    ];

    // Add file transports
    if (process.env.NODE_ENV !== 'test') {
      transports.push(
        new winston.transports.File({
          filename: 'logs/error.log',
          level: 'error',
          format: winston.format.combine(
            winston.format.timestamp(),
            winston.format.json()
          )
        }),
        new winston.transports.File({
          filename: 'logs/combined.log',
          format: winston.format.combine(
            winston.format.timestamp(),
            winston.format.json()
          )
        })
      );
    }

    this.logger = winston.createLogger({
      level: process.env.LOG_LEVEL || 'info',
      format: winston.format.combine(
        winston.format.timestamp(),
        winston.format.errors({ stack: true }),
        winston.format.json()
      ),
      defaultMeta: { 
        service: 'observability-service',
        version: '1.0.0'
      },
      transports
    });
  }

  async initialize(): Promise<void> {
    try {
      // Initialize Elasticsearch if configured
      if (process.env.ELASTICSEARCH_URL) {
        await this.initializeElasticsearch();
      }

      // Start log processing queue
      this.startLogProcessingQueue();

      this.logger.info('Logging service initialized successfully');
    } catch (error) {
      this.logger.error('Failed to initialize logging service:', error);
      throw error;
    }
  }

  private async initializeElasticsearch(): Promise<void> {
    try {
      this.elasticsearch = new ElasticsearchClient({
        node: process.env.ELASTICSEARCH_URL,
        auth: {
          username: process.env.ELASTICSEARCH_USERNAME,
          password: process.env.ELASTICSEARCH_PASSWORD
        },
        tls: {
          rejectUnauthorized: process.env.ELASTICSEARCH_TLS_REJECT_UNAUTHORIZED !== 'false'
        }
      });

      // Test connection
      await this.elasticsearch.ping();
      
      // Create Elasticsearch transport for Winston
      this.esTransport = new ElasticsearchTransport({
        level: 'info',
        client: this.elasticsearch,
        index: 'ai-agent-logs',
        format: winston.format.combine(
          winston.format.timestamp(),
          winston.format.json()
        )
      });

      // Add Elasticsearch transport to logger
      this.logger.add(this.esTransport);

      // Create index template
      await this.createIndexTemplate();

      this.logger.info('Elasticsearch integration initialized');
    } catch (error) {
      this.logger.warn('Failed to initialize Elasticsearch, continuing without it:', error);
      this.elasticsearch = undefined;
    }
  }

  private async createIndexTemplate(): Promise<void> {
    try {
      const indexTemplate = {
        index_patterns: ['ai-agent-logs*'],
        template: {
          settings: {
            number_of_shards: 1,
            number_of_replicas: 0,
            'index.lifecycle.name': 'ai-agent-policy',
            'index.lifecycle.rollover_alias': 'ai-agent-logs'
          },
          mappings: {
            properties: {
              timestamp: { type: 'date' },
              level: { type: 'keyword' },
              message: { type: 'text' },
              service: { type: 'keyword' },
              traceId: { type: 'keyword' },
              spanId: { type: 'keyword' },
              userId: { type: 'keyword' },
              sessionId: { type: 'keyword' },
              metadata: { type: 'object', enabled: true },
              stack: { type: 'text' },
              source: { type: 'keyword' },
              host: { type: 'keyword' },
              pid: { type: 'integer' }
            }
          }
        }
      };

      await this.elasticsearch!.indices.putTemplate({
        name: 'ai-agent-logs-template',
        body: indexTemplate
      });
    } catch (error) {
      this.logger.warn('Failed to create Elasticsearch index template:', error);
    }
  }

  async shutdown(): Promise<void> {
    try {
      // Process remaining logs in queue
      await this.processLogQueue();

      // Close Elasticsearch connection
      if (this.elasticsearch) {
        await this.elasticsearch.close();
      }

      this.logger.info('Logging service shut down successfully');
    } catch (error) {
      this.logger.error('Error shutting down logging service:', error);
      throw error;
    }
  }

  isHealthy(): boolean {
    return this.logger !== undefined;
  }

  async checkReadiness(): Promise<{ ready: boolean; message?: string }> {
    try {
      if (this.elasticsearch) {
        await this.elasticsearch.ping();
      }
      return { ready: true };
    } catch (error) {
      return { ready: false, message: error instanceof Error ? error.message : 'Elasticsearch not available' };
    }
  }

  /**
   * Log a message with structured data
   */
  log(level: 'error' | 'warn' | 'info' | 'debug', message: string, metadata: Record<string, any> = {}): void {
    const logEntry: LogEntry = {
      id: require('uuid').v4(),
      timestamp: new Date(),
      level,
      message,
      service: metadata.service || 'unknown',
      traceId: metadata.traceId,
      spanId: metadata.spanId,
      userId: metadata.userId,
      sessionId: metadata.sessionId,
      metadata,
      stack: metadata.stack,
      source: metadata.source || 'application',
      host: metadata.host || require('os').hostname(),
      pid: metadata.pid || process.pid
    };

    // Store in memory for API access
    this.logs.set(logEntry.id!, logEntry);

    // Add to processing queue
    this.logQueue.push(logEntry);

    // Log with Winston
    this.logger.log(level, message, metadata);
  }

  /**
   * Convenience methods for different log levels
   */
  error(message: string, metadata: Record<string, any> = {}): void {
    this.log('error', message, metadata);
  }

  warn(message: string, metadata: Record<string, any> = {}): void {
    this.log('warn', message, metadata);
  }

  info(message: string, metadata: Record<string, any> = {}): void {
    this.log('info', message, metadata);
  }

  debug(message: string, metadata: Record<string, any> = {}): void {
    this.log('debug', message, metadata);
  }

  /**
   * Log an error with stack trace
   */
  logError(errorType: string, error: Error, metadata: Record<string, any> = {}): void {
    this.error(`${errorType}: ${error.message}`, {
      ...metadata,
      errorType,
      errorMessage: error.message,
      errorStack: error.stack,
      errorName: error.name
    });
  }

  /**
   * Query logs with filtering
   */
  async queryLogs(query: LogQuery): Promise<{
    logs: LogEntry[];
    total: number;
    hasMore: boolean;
  }> {
    try {
      let logs = Array.from(this.logs.values());

      // Apply filters
      if (query.service) {
        logs = logs.filter(l => l.service === query.service);
      }

      if (query.level) {
        logs = logs.filter(l => l.level === query.level);
      }

      if (query.traceId) {
        logs = logs.filter(l => l.traceId === query.traceId);
      }

      if (query.userId) {
        logs = logs.filter(l => l.userId === query.userId);
      }

      if (query.message) {
        const searchTerm = query.message.toLowerCase();
        logs = logs.filter(l => 
          l.message.toLowerCase().includes(searchTerm) ||
          JSON.stringify(l.metadata).toLowerCase().includes(searchTerm)
        );
      }

      if (query.startTime) {
        logs = logs.filter(l => l.timestamp >= query.startTime!);
      }

      if (query.endTime) {
        logs = logs.filter(l => l.timestamp <= query.endTime!);
      }

      // Sort by timestamp
      logs.sort((a, b) => {
        const sortOrder = query.sort === 'asc' ? 1 : -1;
        return sortOrder * (a.timestamp.getTime() - b.timestamp.getTime());
      });

      // Pagination
      const offset = query.offset || 0;
      const limit = query.limit || 100;
      const paginatedLogs = logs.slice(offset, offset + limit);

      return {
        logs: paginatedLogs,
        total: logs.length,
        hasMore: offset + limit < logs.length
      };
    } catch (error) {
      this.logger.error('Error querying logs:', error);
      throw error;
    }
  }

  /**
   * Get log by ID
   */
  async getLog(logId: string): Promise<LogEntry | null> {
    return this.logs.get(logId) || null;
  }

  /**
   * Get log statistics
   */
  async getLogStats(timeRange?: { start: Date; end: Date }): Promise<LogStats> {
    try {
      let logs = Array.from(this.logs.values());

      if (timeRange) {
        logs = logs.filter(l => 
          l.timestamp >= timeRange.start && l.timestamp <= timeRange.end
        );
      }

      const totalLogs = logs.length;
      const errorCount = logs.filter(l => l.level === 'error').length;
      const warnCount = logs.filter(l => l.level === 'warn').length;
      const infoCount = logs.filter(l => l.level === 'info').length;
      const debugCount = logs.filter(l => l.level === 'debug').length;

      // Logs per service
      const logsPerService: Record<string, number> = {};
      logs.forEach(log => {
        logsPerService[log.service] = (logsPerService[log.service] || 0) + 1;
      });

      // Logs per hour
      const logsPerHourMap = new Map<string, number>();
      logs.forEach(log => {
        const hour = moment(log.timestamp).startOf('hour').format('YYYY-MM-DD HH:00:00');
        logsPerHourMap.set(hour, (logsPerHourMap.get(hour) || 0) + 1);
      });

      const logsPerHour = Array.from(logsPerHourMap.entries())
        .map(([hour, count]) => ({ hour, count }))
        .sort((a, b) => a.hour.localeCompare(b.hour));

      // Top errors
      const errorMessages = new Map<string, { count: number; service: string }>();
      logs.filter(l => l.level === 'error').forEach(log => {
        const key = log.message;
        const current = errorMessages.get(key) || { count: 0, service: log.service };
        errorMessages.set(key, {
          count: current.count + 1,
          service: log.service
        });
      });

      const topErrors = Array.from(errorMessages.entries())
        .map(([message, data]) => ({
          message,
          count: data.count,
          service: data.service
        }))
        .sort((a, b) => b.count - a.count)
        .slice(0, 10);

      return {
        totalLogs,
        errorCount,
        warnCount,
        infoCount,
        debugCount,
        logsPerService,
        logsPerHour,
        topErrors
      };
    } catch (error) {
      this.logger.error('Error getting log stats:', error);
      throw error;
    }
  }

  /**
   * Export logs
   */
  async exportLogs(format: 'json' | 'csv' = 'json', query?: LogQuery): Promise<string> {
    try {
      const result = await this.queryLogs(query || {});
      const logs = result.logs;

      if (format === 'csv') {
        const headers = [
          'timestamp', 'level', 'message', 'service', 'traceId', 'spanId',
          'userId', 'sessionId', 'source', 'host', 'pid'
        ];

        const csvLines = [
          headers.join(','),
          ...logs.map(log => [
            log.timestamp.toISOString(),
            log.level,
            `"${log.message.replace(/"/g, '""')}"`,
            log.service,
            log.traceId || '',
            log.spanId || '',
            log.userId || '',
            log.sessionId || '',
            log.source || '',
            log.host || '',
            log.pid || ''
          ].join(','))
        ];

        return csvLines.join('\n');
      }

      return JSON.stringify({
        logs,
        exportedAt: new Date().toISOString(),
        total: logs.length,
        query
      }, null, 2);
    } catch (error) {
      this.logger.error('Error exporting logs:', error);
      throw error;
    }
  }

  /**
   * Search logs with Elasticsearch (if available)
   */
  async searchLogsElasticsearch(query: any): Promise<any> {
    if (!this.elasticsearch) {
      throw new Error('Elasticsearch not available');
    }

    try {
      const searchBody = {
        query: {
          bool: {
            must: [
              ...(query.service ? [{ term: { service: query.service } }] : []),
              ...(query.level ? [{ term: { level: query.level } }] : []),
              ...(query.traceId ? [{ term: { traceId: query.traceId } }] : []),
              ...(query.userId ? [{ term: { userId: query.userId } }] : []),
              ...(query.startTime ? [{ range: { timestamp: { gte: query.startTime } } }] : []),
              ...(query.endTime ? [{ range: { timestamp: { lte: query.endTime } } }] : [])
            ]
          }
        },
        sort: [{ timestamp: { order: query.sort === 'asc' ? 'asc' : 'desc' } }],
        size: query.limit || 100,
        from: query.offset || 0
      };

      const response = await this.elasticsearch.search({
        index: 'ai-agent-logs*',
        body: searchBody
      });

      return {
        logs: response.hits.hits.map((hit: any) => ({
          id: hit._id,
          ...hit._source
        })),
        total: response.hits.total.value,
        hasMore: (query.offset || 0) + (query.limit || 100) < response.hits.total.value
      };
    } catch (error) {
      this.logger.error('Error searching logs in Elasticsearch:', error);
      throw error;
    }
  }

  private startLogProcessingQueue(): void {
    setInterval(async () => {
      await this.processLogQueue();
    }, 5000); // Process every 5 seconds
  }

  private async processLogQueue(): Promise<void> {
    if (this.logQueue.length === 0) return;

    const logsToProcess = this.logQueue.splice(0, 100); // Process in batches

    // Keep only recent logs in memory (last 10,000)
    const logIds = Array.from(this.logs.keys());
    if (logIds.length > 10000) {
      const toDelete = logIds.slice(0, logIds.length - 10000);
      toDelete.forEach(id => this.logs.delete(id));
    }
  }
}

export const loggingService = new LoggingService();