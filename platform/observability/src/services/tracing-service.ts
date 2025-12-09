import { NodeSDK } from '@opentelemetry/sdk-node';
import { JaegerExporter } from '@opentelemetry/exporter-jaeger';
import { Resource } from '@opentelemetry/resources';
import { SemanticResourceAttributes } from '@opentelemetry/semantic-conventions';
import { 
  ExpressInstrumentation 
} from '@opentelemetry/instrumentation-express';
import { 
  HttpInstrumentation 
} from '@opentelemetry/instrumentation-http';
import { 
  getNodeAutoInstrumentations 
} from '@opentelemetry/auto-instrumentations-node';
import { 
  trace,
  Span,
  Tracer,
  SpanStatusCode,
  context
} from '@opentelemetry/api';
import winston from 'winston';

interface TraceData {
  traceId: string;
  spanId: string;
  parentSpanId?: string;
  operationName: string;
  serviceName: string;
  startTime: Date;
  endTime?: Date;
  duration?: number;
  status: 'SUCCESS' | 'ERROR' | 'TIMEOUT';
  tags: Record<string, any>;
  logs: Array<{
    timestamp: Date;
    level: string;
    message: string;
    fields?: Record<string, any>;
  }>;
}

interface TraceQuery {
  serviceName?: string;
  operationName?: string;
  startTime?: Date;
  endTime?: Date;
  status?: string;
  limit?: number;
  offset?: number;
}

export class TracingService {
  private sdk: NodeSDK;
  private logger: winston.Logger;
  private tracer: Tracer;
  private traces: Map<string, TraceData> = new Map();
  private traceJobs: Map<string, any> = new Map();

  constructor() {
    this.logger = winston.createLogger({
      level: 'info',
      format: winston.format.combine(
        winston.format.timestamp(),
        winston.format.json()
      ),
      defaultMeta: { service: 'tracing-service' },
      transports: [
        new winston.transports.Console(),
        new winston.transports.File({ filename: 'logs/tracing.log' })
      ]
    });

    this.tracer = trace.getTracer('ai-agent-observability');
  }

  async initialize(): Promise<void> {
    try {
      // Configure Jaeger exporter
      const jaegerExporter = new JaegerExporter({
        endpoint: process.env.JAEGER_ENDPOINT || 'http://localhost:14268/api/traces',
        username: process.env.JAEGER_USERNAME,
        password: process.env.JAEGER_PASSWORD,
      });

      // Configure OpenTelemetry SDK
      this.sdk = new NodeSDK({
        resource: new Resource({
          [SemanticResourceAttributes.SERVICE_NAME]: 'ai-agent-observability',
          [SemanticResourceAttributes.SERVICE_VERSION]: '1.0.0',
          [SemanticResourceAttributes.DEPLOYMENT_ENVIRONMENT]: 
            process.env.NODE_ENV || 'development'
        }),
        traceExporter: jaegerExporter,
        instrumentations: [
          getNodeAutoInstrumentations({
            '@opentelemetry/instrumentation-http': {
              enabled: true
            },
            '@opentelemetry/instrumentation-express': {
              enabled: true
            }
          })
        ]
      });

      await this.sdk.start();
      this.logger.info('Tracing service initialized successfully');
      
      // Start cleanup job for old traces
      this.startTraceCleanupJob();
    } catch (error) {
      this.logger.error('Failed to initialize tracing service:', error);
      throw error;
    }
  }

  async shutdown(): Promise<void> {
    try {
      if (this.sdk) {
        await this.sdk.shutdown();
      }
      this.logger.info('Tracing service shut down successfully');
    } catch (error) {
      this.logger.error('Error shutting down tracing service:', error);
      throw error;
    }
  }

  isHealthy(): boolean {
    return this.sdk !== undefined && this.sdk.isStarted();
  }

  async checkReadiness(): Promise<{ ready: boolean; message?: string }> {
    try {
      if (!this.sdk || !this.sdk.isStarted()) {
        return { ready: false, message: 'OpenTelemetry SDK not initialized' };
      }
      return { ready: true };
    } catch (error) {
      return { ready: false, message: error instanceof Error ? error.message : 'Unknown error' };
    }
  }

  /**
   * Create a new span for distributed tracing
   */
  createSpan(operationName: string, serviceName: string, tags?: Record<string, any>): Span {
    const span = this.tracer.startSpan(operationName);
    
    // Set default tags
    span.setAttributes({
      'service.name': serviceName,
      'service.version': '1.0.0',
      'service.environment': process.env.NODE_ENV || 'development'
    });

    // Set custom tags
    if (tags) {
      span.setAttributes(tags);
    }

    return span;
  }

  /**
   * Trace a function execution
   */
  async traceFunction<T>(
    operationName: string,
    serviceName: string,
    fn: (span: Span) => Promise<T>,
    tags?: Record<string, any>
  ): Promise<T> {
    const span = this.createSpan(operationName, serviceName, tags);
    
    try {
      const result = await fn(span);
      span.setStatus({ code: SpanStatusCode.OK });
      return result;
    } catch (error) {
      span.setStatus({ 
        code: SpanStatusCode.ERROR,
        message: error instanceof Error ? error.message : 'Unknown error'
      });
      span.recordException(error as Error);
      throw error;
    } finally {
      span.end();
    }
  }

  /**
   * Record a trace manually
   */
  recordTrace(traceData: Partial<TraceData>): void {
    const trace: TraceData = {
      traceId: traceData.traceId || require('uuid').v4(),
      spanId: traceData.spanId || require('uuid').v4(),
      parentSpanId: traceData.parentSpanId,
      operationName: traceData.operationName || 'unknown',
      serviceName: traceData.serviceName || 'unknown',
      startTime: traceData.startTime || new Date(),
      endTime: traceData.endTime,
      duration: traceData.duration,
      status: traceData.status || 'SUCCESS',
      tags: traceData.tags || {},
      logs: traceData.logs || []
    };

    this.traces.set(trace.traceId, trace);
    
    // Log to Winston as well
    this.logger.info('Trace recorded', {
      traceId: trace.traceId,
      operationName: trace.operationName,
      serviceName: trace.serviceName,
      status: trace.status,
      duration: trace.duration
    });
  }

  /**
   * Add log entry to a trace
   */
  addTraceLog(traceId: string, level: string, message: string, fields?: Record<string, any>): void {
    const trace = this.traces.get(traceId);
    if (trace) {
      trace.logs.push({
        timestamp: new Date(),
        level,
        message,
        fields
      });
    }
  }

  /**
   * Query traces with filtering
   */
  async queryTraces(query: TraceQuery): Promise<{
    traces: TraceData[];
    total: number;
    hasMore: boolean;
  }> {
    try {
      // Get all traces
      let traces = Array.from(this.traces.values());

      // Apply filters
      if (query.serviceName) {
        traces = traces.filter(t => t.serviceName === query.serviceName);
      }

      if (query.operationName) {
        traces = traces.filter(t => t.operationName === query.operationName);
      }

      if (query.status) {
        traces = traces.filter(t => t.status === query.status);
      }

      if (query.startTime) {
        traces = traces.filter(t => t.startTime >= query.startTime!);
      }

      if (query.endTime) {
        traces = traces.filter(t => t.startTime <= query.endTime!);
      }

      // Sort by start time descending
      traces.sort((a, b) => b.startTime.getTime() - a.startTime.getTime());

      // Pagination
      const offset = query.offset || 0;
      const limit = query.limit || 100;
      const paginatedTraces = traces.slice(offset, offset + limit);

      return {
        traces: paginatedTraces,
        total: traces.length,
        hasMore: offset + limit < traces.length
      };
    } catch (error) {
      this.logger.error('Error querying traces:', error);
      throw error;
    }
  }

  /**
   * Get trace by ID
   */
  async getTrace(traceId: string): Promise<TraceData | null> {
    return this.traces.get(traceId) || null;
  }

  /**
   * Get service performance metrics
   */
  async getServiceMetrics(serviceName?: string, timeRange?: { start: Date; end: Date }): Promise<{
    serviceName: string;
    totalTraces: number;
    errorCount: number;
    avgDuration: number;
    p95Duration: number;
    p99Duration: number;
    tracesPerSecond: number;
  }> {
    try {
      let traces = Array.from(this.traces.values());

      if (serviceName) {
        traces = traces.filter(t => t.serviceName === serviceName);
      }

      if (timeRange) {
        traces = traces.filter(t => 
          t.startTime >= timeRange.start && t.startTime <= timeRange.end
        );
      }

      const durations = traces
        .filter(t => t.duration !== undefined)
        .map(t => t.duration!);

      const errorCount = traces.filter(t => t.status === 'ERROR').length;
      const totalTraces = traces.length;

      const avgDuration = durations.length > 0 
        ? durations.reduce((a, b) => a + b, 0) / durations.length 
        : 0;

      const p95Duration = durations.length > 0 
        ? this.percentile(durations, 95) 
        : 0;

      const p99Duration = durations.length > 0 
        ? this.percentile(durations, 99) 
        : 0;

      const timeSpan = timeRange 
        ? (timeRange.end.getTime() - timeRange.start.getTime()) / 1000 
        : 3600; // Default to 1 hour

      const tracesPerSecond = totalTraces / timeSpan;

      return {
        serviceName: serviceName || 'all',
        totalTraces,
        errorCount,
        avgDuration,
        p95Duration,
        p99Duration,
        tracesPerSecond
      };
    } catch (error) {
      this.logger.error('Error getting service metrics:', error);
      throw error;
    }
  }

  /**
   * Get trace statistics
   */
  async getTraceStats(timeRange?: { start: Date; end: Date }): Promise<{
    totalTraces: number;
    activeTraces: number;
    errorRate: number;
    avgDuration: number;
    topOperations: Array<{
      operationName: string;
      count: number;
      avgDuration: number;
    }>;
    topServices: Array<{
      serviceName: string;
      count: number;
      avgDuration: number;
    }>;
  }> {
    try {
      let traces = Array.from(this.traces.values());

      if (timeRange) {
        traces = traces.filter(t => 
          t.startTime >= timeRange.start && t.startTime <= timeRange.end
        );
      }

      const totalTraces = traces.length;
      const errorCount = traces.filter(t => t.status === 'ERROR').length;
      const errorRate = totalTraces > 0 ? (errorCount / totalTraces) * 100 : 0;

      const durations = traces
        .filter(t => t.duration !== undefined)
        .map(t => t.duration!);

      const avgDuration = durations.length > 0 
        ? durations.reduce((a, b) => a + b, 0) / durations.length 
        : 0;

      // Count active traces (started but not ended)
      const activeTraces = traces.filter(t => !t.endTime).length;

      // Top operations
      const operationCounts = new Map<string, { count: number; totalDuration: number }>();
      traces.forEach(trace => {
        const current = operationCounts.get(trace.operationName) || { count: 0, totalDuration: 0 };
        operationCounts.set(trace.operationName, {
          count: current.count + 1,
          totalDuration: current.totalDuration + (trace.duration || 0)
        });
      });

      const topOperations = Array.from(operationCounts.entries())
        .map(([operationName, data]) => ({
          operationName,
          count: data.count,
          avgDuration: data.totalDuration / data.count
        }))
        .sort((a, b) => b.count - a.count)
        .slice(0, 10);

      // Top services
      const serviceCounts = new Map<string, { count: number; totalDuration: number }>();
      traces.forEach(trace => {
        const current = serviceCounts.get(trace.serviceName) || { count: 0, totalDuration: 0 };
        serviceCounts.set(trace.serviceName, {
          count: current.count + 1,
          totalDuration: current.totalDuration + (trace.duration || 0)
        });
      });

      const topServices = Array.from(serviceCounts.entries())
        .map(([serviceName, data]) => ({
          serviceName,
          count: data.count,
          avgDuration: data.totalDuration / data.count
        }))
        .sort((a, b) => b.count - a.count)
        .slice(0, 10);

      return {
        totalTraces,
        activeTraces,
        errorRate,
        avgDuration,
        topOperations,
        topServices
      };
    } catch (error) {
      this.logger.error('Error getting trace stats:', error);
      throw error;
    }
  }

  /**
   * Export traces to Jaeger format
   */
  async exportTraces(format: 'json' | 'jaeger' = 'json'): Promise<any> {
    try {
      const traces = Array.from(this.traces.values());

      if (format === 'jaeger') {
        // Convert to Jaeger format
        return {
          data: traces.map(trace => ({
            traceID: trace.traceId,
            spans: [{
              traceID: trace.traceId,
              spanID: trace.spanId,
              operationName: trace.operationName,
              startTime: Math.floor(trace.startTime.getTime() * 1000),
              duration: trace.duration ? trace.duration * 1000 : 0,
              tags: Object.entries(trace.tags).map(([key, value]) => ({
                key,
                type: typeof value,
                value: value.toString()
              })),
              logs: trace.logs.map(log => ({
                timestamp: Math.floor(log.timestamp.getTime() * 1000),
                fields: [
                  { key: 'level', value: log.level },
                  { key: 'message', value: log.message },
                  ...(log.fields ? Object.entries(log.fields).map(([key, value]) => ({
                    key,
                    type: typeof value,
                    value: value.toString()
                  })) : [])
                ]
              }))
            }]
          }))
        };
      }

      return {
        traces,
        exportedAt: new Date().toISOString(),
        total: traces.length
      };
    } catch (error) {
      this.logger.error('Error exporting traces:', error);
      throw error;
    }
  }

  private percentile(values: number[], percentile: number): number {
    if (values.length === 0) return 0;
    
    const sorted = [...values].sort((a, b) => a - b);
    const index = Math.ceil((percentile / 100) * sorted.length) - 1;
    return sorted[index];
  }

  private startTraceCleanupJob(): void {
    const Bull = require('bull');
    const Redis = require('ioredis');

    const redis = new Redis(process.env.REDIS_URL || 'redis://localhost:6379');
    const queue = new Bull('trace-cleanup', { redis });

    // Process cleanup job every hour
    queue.process(1, async (job: any) => {
      try {
        const cutoffTime = new Date(Date.now() - 24 * 60 * 60 * 1000); // 24 hours ago
        let deletedCount = 0;

        for (const [traceId, trace] of this.traces.entries()) {
          if (trace.startTime < cutoffTime) {
            this.traces.delete(traceId);
            deletedCount++;
          }
        }

        this.logger.info(`Cleaned up ${deletedCount} old traces`);
        return { deletedCount };
      } catch (error) {
        this.logger.error('Error during trace cleanup:', error);
        throw error;
      }
    });

    // Add recurring job
    queue.add({}, {
      repeat: { cron: '0 * * * *' }, // Every hour
      removeOnComplete: true,
      removeOnFail: true
    });

    this.traceJobs.set('cleanup', queue);
  }
}

export const tracingService = new TracingService();