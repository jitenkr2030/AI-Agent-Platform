import client, { Counter, Gauge, Histogram, Summary } from 'prom-client';
import { Request, Response } from 'express';
import winston from 'winston';
import moment from 'moment';

interface MetricData {
  name: string;
  type: 'counter' | 'gauge' | 'histogram' | 'summary';
  value: number;
  labels?: Record<string, string | number>;
  timestamp?: Date;
}

interface MetricQuery {
  name?: string;
  labels?: Record<string, string>;
  startTime?: Date;
  endTime?: Date;
  limit?: number;
}

interface ServiceMetrics {
  serviceName: string;
  uptime: number;
  memoryUsage: {
    rss: number;
    heapUsed: number;
    heapTotal: number;
    external: number;
  };
  cpuUsage: number;
  requestCount: number;
  errorCount: number;
  avgResponseTime: number;
  p95ResponseTime: number;
  p99ResponseTime: number;
  activeConnections: number;
  queueSize: number;
  customMetrics: Record<string, number>;
}

export class MetricsService {
  private logger: winston.Logger;
  private register: client.Registry;
  private metrics: Map<string, client.Metric> = new Map();
  private serviceMetrics: Map<string, ServiceMetrics> = new Map();
  private metricData: Map<string, Array<{ timestamp: Date; value: number; labels?: Record<string, string> }>> = new Map();

  // Built-in metrics
  private httpRequestDuration!: Histogram<string>;
  private httpRequestTotal!: Counter<string>;
  private httpErrorsTotal!: Counter<string>;
  private activeConnections!: Gauge<string>;
  private serviceUptime!: Gauge<string>;
  private memoryUsage!: Gauge<string>;
  private cpuUsage!: Gauge<string>;

  constructor() {
    this.logger = winston.createLogger({
      level: 'info',
      format: winston.format.combine(
        winston.format.timestamp(),
        winston.format.json()
      ),
      defaultMeta: { service: 'metrics-service' },
      transports: [
        new winston.transports.Console(),
        new winston.transports.File({ filename: 'logs/metrics.log' })
      ]
    });

    this.register = new client.Registry();
    this.initializeDefaultMetrics();
  }

  private initializeDefaultMetrics(): void {
    // HTTP request duration histogram
    this.httpRequestDuration = new Histogram({
      name: 'http_request_duration_seconds',
      help: 'Duration of HTTP requests in seconds',
      labelNames: ['method', 'route', 'status_code', 'service'],
      buckets: [0.1, 0.3, 0.5, 0.7, 1, 3, 5, 7, 10]
    });

    // HTTP request counter
    this.httpRequestTotal = new Counter({
      name: 'http_requests_total',
      help: 'Total number of HTTP requests',
      labelNames: ['method', 'route', 'status_code', 'service']
    });

    // HTTP error counter
    this.httpErrorsTotal = new Counter({
      name: 'http_errors_total',
      help: 'Total number of HTTP errors',
      labelNames: ['method', 'route', 'status_code', 'service', 'error_type']
    });

    // Active connections gauge
    this.activeConnections = new Gauge({
      name: 'active_connections',
      help: 'Number of active connections',
      labelNames: ['service']
    });

    // Service uptime gauge
    this.serviceUptime = new Gauge({
      name: 'service_uptime_seconds',
      help: 'Service uptime in seconds',
      labelNames: ['service']
    });

    // Memory usage gauge
    this.memoryUsage = new Gauge({
      name: 'memory_usage_bytes',
      help: 'Memory usage in bytes',
      labelNames: ['service', 'type']
    });

    // CPU usage gauge
    this.cpuUsage = new Gauge({
      name: 'cpu_usage_percent',
      help: 'CPU usage percentage',
      labelNames: ['service']
    });

    // Register built-in metrics
    this.register.registerMetric(this.httpRequestDuration);
    this.register.registerMetric(this.httpRequestTotal);
    this.register.registerMetric(this.httpErrorsTotal);
    this.register.registerMetric(this.activeConnections);
    this.register.registerMetric(this.serviceUptime);
    this.register.registerMetric(this.memoryUsage);
    this.register.registerMetric(this.cpuUsage);

    // Enable default metrics collection
    client.collectDefaultMetrics({ register: this.register });
  }

  async initialize(): Promise<void> {
    try {
      // Start metrics collection intervals
      this.startMetricsCollection();
      this.startServiceHealthMonitoring();

      this.logger.info('Metrics service initialized successfully');
    } catch (error) {
      this.logger.error('Failed to initialize metrics service:', error);
      throw error;
    }
  }

  async shutdown(): Promise<void> {
    try {
      this.logger.info('Metrics service shut down successfully');
    } catch (error) {
      this.logger.error('Error shutting down metrics service:', error);
      throw error;
    }
  }

  isHealthy(): boolean {
    return this.register !== undefined;
  }

  async checkReadiness(): Promise<{ ready: boolean; message?: string }> {
    try {
      // Test Prometheus registry
      await this.register.getMetricsAsJSON();
      return { ready: true };
    } catch (error) {
      return { ready: false, message: error instanceof Error ? error.message : 'Registry not available' };
    }
  }

  /**
   * Record HTTP request metrics
   */
  recordHttpRequest(method: string, route: string, statusCode: number, duration: number, service: string): void {
    this.httpRequestTotal
      .labels(method, route, statusCode.toString(), service)
      .inc();

    this.httpRequestDuration
      .labels(method, route, statusCode.toString(), service)
      .observe(duration / 1000); // Convert to seconds

    if (statusCode >= 400) {
      this.httpErrorsTotal
        .labels(method, route, statusCode.toString(), service, this.getErrorType(statusCode))
        .inc();
    }

    // Store metric data for API access
    this.storeMetricData(`http_requests_total`, Date.now(), 1, {
      method,
      route,
      status_code: statusCode.toString(),
      service
    });

    this.storeMetricData(`http_request_duration_seconds`, Date.now(), duration / 1000, {
      method,
      route,
      status_code: statusCode.toString(),
      service
    });
  }

  /**
   * Create a custom counter
   */
  createCounter(name: string, help: string, labelNames: string[] = []): Counter<string> {
    const counter = new Counter({
      name,
      help,
      labelNames
    });

    this.register.registerMetric(counter);
    this.metrics.set(name, counter);

    return counter;
  }

  /**
   * Create a custom gauge
   */
  createGauge(name: string, help: string, labelNames: string[] = []): Gauge<string> {
    const gauge = new Gauge({
      name,
      help,
      labelNames
    });

    this.register.registerMetric(gauge);
    this.metrics.set(name, gauge);

    return gauge;
  }

  /**
   * Create a custom histogram
   */
  createHistogram(name: string, help: string, labelNames: string[] = [], buckets?: number[]): Histogram<string> {
    const histogram = new Histogram({
      name,
      help,
      labelNames,
      buckets: buckets || [0.1, 0.3, 0.5, 0.7, 1, 3, 5, 7, 10]
    });

    this.register.registerMetric(histogram);
    this.metrics.set(name, histogram);

    return histogram;
  }

  /**
   * Create a custom summary
   */
  createSummary(name: string, help: string, labelNames: string[] = [], percentiles?: number[]): Summary<string> {
    const summary = new Summary({
      name,
      help,
      labelNames,
      percentiles: percentiles || [0.5, 0.9, 0.95, 0.99]
    });

    this.register.registerMetric(summary);
    this.metrics.set(name, summary);

    return summary;
  }

  /**
   * Record a metric value
   */
  recordMetric(name: string, value: number, labels: Record<string, string> = {}): void {
    const metric = this.metrics.get(name);
    if (!metric) {
      this.logger.warn(`Metric ${name} not found`);
      return;
    }

    // Cast to appropriate type based on metric
    if (metric instanceof Counter) {
      metric.labels(labels).inc(value);
    } else if (metric instanceof Gauge) {
      metric.labels(labels).set(value);
    } else if (metric instanceof Histogram) {
      metric.labels(labels).observe(value);
    } else if (metric instanceof Summary) {
      metric.labels(labels).observe(value);
    }

    // Store metric data for API access
    this.storeMetricData(name, Date.now(), value, labels);
  }

  /**
   * Get Prometheus metrics handler
   */
  getPrometheusHandler(): (req: Request, res: Response) => void {
    return async (req: Request, res: Response) => {
      try {
        res.set('Content-Type', this.register.contentType);
        const metrics = await this.register.metrics();
        res.end(metrics);
      } catch (error) {
        this.logger.error('Error generating Prometheus metrics:', error);
        res.status(500).end('Error generating metrics');
      }
    };
  }

  /**
   * Query metrics
   */
  async queryMetrics(query: MetricQuery): Promise<{
    metrics: Array<{
      name: string;
      type: string;
      data: Array<{ timestamp: string; value: number; labels?: Record<string, string> }>;
    }>;
  }> {
    try {
      const results: Array<{
        name: string;
        type: string;
        data: Array<{ timestamp: string; value: number; labels?: Record<string, string> }>;
      }> = [];

      for (const [name, dataPoints] of this.metricData.entries()) {
        if (query.name && !name.includes(query.name)) {
          continue;
        }

        let filteredData = dataPoints;

        // Apply time range filter
        if (query.startTime || query.endTime) {
          filteredData = dataPoints.filter(point => {
            const timestamp = new Date(point.timestamp);
            if (query.startTime && timestamp < query.startTime) return false;
            if (query.endTime && timestamp > query.endTime) return false;
            return true;
          });
        }

        // Apply label filter
        if (query.labels && Object.keys(query.labels).length > 0) {
          filteredData = filteredData.filter(point => {
            if (!point.labels) return false;
            return Object.entries(query.labels!).every(([key, value]) => 
              point.labels![key] === value
            );
          });
        }

        // Apply limit
        const limit = query.limit || 1000;
        filteredData = filteredData.slice(-limit);

        if (filteredData.length > 0) {
          const metric = this.metrics.get(name);
          results.push({
            name,
            type: metric?.constructor.name || 'unknown',
            data: filteredData.map(point => ({
              timestamp: point.timestamp.toISOString(),
              value: point.value,
              labels: point.labels
            }))
          });
        }
      }

      return { metrics: results };
    } catch (error) {
      this.logger.error('Error querying metrics:', error);
      throw error;
    }
  }

  /**
   * Get service-specific metrics
   */
  async getServiceMetrics(serviceName: string): Promise<ServiceMetrics> {
    try {
      const metrics = this.serviceMetrics.get(serviceName);
      if (!metrics) {
        // Return default metrics if not found
        return {
          serviceName,
          uptime: 0,
          memoryUsage: { rss: 0, heapUsed: 0, heapTotal: 0, external: 0 },
          cpuUsage: 0,
          requestCount: 0,
          errorCount: 0,
          avgResponseTime: 0,
          p95ResponseTime: 0,
          p99ResponseTime: 0,
          activeConnections: 0,
          queueSize: 0,
          customMetrics: {}
        };
      }

      return metrics;
    } catch (error) {
      this.logger.error('Error getting service metrics:', error);
      throw error;
    }
  }

  /**
   * Update service metrics
   */
  updateServiceMetrics(serviceName: string, updates: Partial<ServiceMetrics>): void {
    const current = this.serviceMetrics.get(serviceName) || {
      serviceName,
      uptime: 0,
      memoryUsage: { rss: 0, heapUsed: 0, heapTotal: 0, external: 0 },
      cpuUsage: 0,
      requestCount: 0,
      errorCount: 0,
      avgResponseTime: 0,
      p95ResponseTime: 0,
      p99ResponseTime: 0,
      activeConnections: 0,
      queueSize: 0,
      customMetrics: {}
    };

    this.serviceMetrics.set(serviceName, { ...current, ...updates });
  }

  /**
   * Get all services metrics
   */
  async getAllServiceMetrics(): Promise<ServiceMetrics[]> {
    return Array.from(this.serviceMetrics.values());
  }

  /**
   * Get metrics summary
   */
  async getMetricsSummary(timeRange?: { start: Date; end: Date }): Promise<{
    totalMetrics: number;
    servicesCount: number;
    topServices: Array<{ serviceName: string; requestCount: number; errorCount: number }>;
    systemMetrics: {
      totalRequests: number;
      totalErrors: number;
      avgResponseTime: number;
      cpuUsage: number;
      memoryUsage: number;
    };
  }> {
    try {
      const services = Array.from(this.serviceMetrics.values());
      const totalMetrics = this.metrics.size;
      const servicesCount = services.length;

      // Calculate totals
      const totalRequests = services.reduce((sum, s) => sum + s.requestCount, 0);
      const totalErrors = services.reduce((sum, s) => sum + s.errorCount, 0);
      const avgResponseTime = services.length > 0 
        ? services.reduce((sum, s) => sum + s.avgResponseTime, 0) / services.length 
        : 0;
      const cpuUsage = services.length > 0 
        ? services.reduce((sum, s) => sum + s.cpuUsage, 0) / services.length 
        : 0;
      const memoryUsage = services.length > 0 
        ? services.reduce((sum, s) => sum + s.memoryUsage.heapUsed, 0) / services.length 
        : 0;

      // Top services by request count
      const topServices = services
        .sort((a, b) => b.requestCount - a.requestCount)
        .slice(0, 10)
        .map(s => ({
          serviceName: s.serviceName,
          requestCount: s.requestCount,
          errorCount: s.errorCount
        }));

      return {
        totalMetrics,
        servicesCount,
        topServices,
        systemMetrics: {
          totalRequests,
          totalErrors,
          avgResponseTime,
          cpuUsage,
          memoryUsage
        }
      };
    } catch (error) {
      this.logger.error('Error getting metrics summary:', error);
      throw error;
    }
  }

  private storeMetricData(name: string, timestamp: number, value: number, labels?: Record<string, string>): void {
    const key = `${name}_${JSON.stringify(labels || {})}`;
    if (!this.metricData.has(key)) {
      this.metricData.set(key, []);
    }

    const data = this.metricData.get(key)!;
    data.push({
      timestamp: new Date(timestamp),
      value,
      labels
    });

    // Keep only last 1000 data points per metric
    if (data.length > 1000) {
      data.splice(0, data.length - 1000);
    }
  }

  private startMetricsCollection(): void {
    // Collect system metrics every 30 seconds
    setInterval(() => {
      this.collectSystemMetrics();
    }, 30000);

    // Clean up old metric data every hour
    setInterval(() => {
      this.cleanupOldMetricData();
    }, 3600000);
  }

  private startServiceHealthMonitoring(): void {
    // Update service uptime every minute
    setInterval(() => {
      const now = Date.now();
      for (const [serviceName, metrics] of this.serviceMetrics.entries()) {
        this.serviceUptime.labels(serviceName).set((now - metrics.uptime) / 1000);
        this.activeConnections.labels(serviceName).set(metrics.activeConnections);
        this.memoryUsage.labels(serviceName, 'heap_used').set(metrics.memoryUsage.heapUsed);
        this.memoryUsage.labels(serviceName, 'heap_total').set(metrics.memoryUsage.heapTotal);
        this.cpuUsage.labels(serviceName).set(metrics.cpuUsage);
      }
    }, 60000);
  }

  private collectSystemMetrics(): void {
    const memUsage = process.memoryUsage();
    const cpuUsage = process.cpuUsage();

    this.memoryUsage.labels('system', 'rss').set(memUsage.rss);
    this.memoryUsage.labels('system', 'heap_used').set(memUsage.heapUsed);
    this.memoryUsage.labels('system', 'heap_total').set(memUsage.heapTotal);
    this.memoryUsage.labels('system', 'external').set(memUsage.external);

    // CPU usage calculation (simplified)
    const totalCpuUsage = (cpuUsage.user + cpuUsage.system) / 1000000; // Convert to seconds
    this.cpuUsage.labels('system').set(totalCpuUsage);
  }

  private cleanupOldMetricData(): void {
    const cutoff = Date.now() - (24 * 60 * 60 * 1000); // 24 hours ago

    for (const [key, data] of this.metricData.entries()) {
      const filtered = data.filter(point => point.timestamp.getTime() > cutoff);
      if (filtered.length === 0) {
        this.metricData.delete(key);
      } else {
        this.metricData.set(key, filtered);
      }
    }

    this.logger.info('Cleaned up old metric data');
  }

  private getErrorType(statusCode: number): string {
    if (statusCode >= 400 && statusCode < 500) return 'client_error';
    if (statusCode >= 500) return 'server_error';
    return 'unknown';
  }
}

export const metricsService = new MetricsService();