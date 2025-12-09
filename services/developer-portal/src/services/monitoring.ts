import winston from 'winston';
import { Registry, Counter, Histogram, Gauge } from 'prom-client';
import { DatabaseService } from './database';
import { RedisService } from './redis';

export interface MetricData {
  name: string;
  value: number;
  labels?: Record<string, string>;
  timestamp: Date;
}

export interface PerformanceMetric {
  service: string;
  endpoint: string;
  method: string;
  responseTime: number;
  statusCode: number;
  timestamp: Date;
  userId?: string;
}

export interface UsageMetric {
  userId: string;
  service: string;
  endpoint: string;
  method: string;
  timestamp: Date;
  dataSize?: number;
  processingTime?: number;
}

export interface AlertRule {
  id: string;
  name: string;
  condition: string;
  threshold: number;
  duration: number; // seconds
  severity: 'low' | 'medium' | 'high' | 'critical';
  enabled: boolean;
  notificationChannels: string[];
}

export class MonitoringService {
  private logger = winston.createLogger({
    level: 'info',
    format: winston.format.combine(
      winston.format.timestamp(),
      winston.format.json()
    ),
    transports: [
      new winston.transports.Console(),
      new winston.transports.File({ filename: 'logs/monitoring.log' })
    ]
  });

  private registry: Registry;
  private metrics: {
    httpRequests: Counter<string>;
    httpRequestDuration: Histogram<string>;
    activeConnections: Gauge<string>;
    errorRate: Counter<string>;
    apiUsage: Counter<string>;
    userActivity: Counter<string>;
    databaseOperations: Counter<string>;
    cacheOperations: Counter<string>;
  };

  private alertRules: Map<string, AlertRule> = new Map();
  private activeAlerts: Map<string, any> = new Map();

  constructor(
    private database: DatabaseService,
    private redis: RedisService
  ) {
    this.registry = new Registry();
    this.initializeMetrics();
    this.initializeDefaultAlertRules();
  }

  private initializeMetrics(): void {
    // HTTP Request Metrics
    this.metrics.httpRequests = new Counter({
      name: 'http_requests_total',
      help: 'Total number of HTTP requests',
      labelNames: ['method', 'endpoint', 'status_code', 'service'],
      registers: [this.registry]
    });

    this.metrics.httpRequestDuration = new Histogram({
      name: 'http_request_duration_seconds',
      help: 'HTTP request duration in seconds',
      labelNames: ['method', 'endpoint', 'service'],
      buckets: [0.1, 0.5, 1, 2, 5, 10],
      registers: [this.registry]
    });

    // Connection Metrics
    this.metrics.activeConnections = new Gauge({
      name: 'active_connections',
      help: 'Number of active connections',
      labelNames: ['service', 'type'],
      registers: [this.registry]
    });

    // Error Metrics
    this.metrics.errorRate = new Counter({
      name: 'error_rate_total',
      help: 'Total number of errors',
      labelNames: ['service', 'error_type', 'endpoint'],
      registers: [this.registry]
    });

    // API Usage Metrics
    this.metrics.apiUsage = new Counter({
      name: 'api_usage_total',
      help: 'Total API usage',
      labelNames: ['user_id', 'service', 'endpoint', 'method'],
      registers: [this.registry]
    });

    // User Activity Metrics
    this.metrics.userActivity = new Counter({
      name: 'user_activity_total',
      help: 'User activity events',
      labelNames: ['user_id', 'activity_type', 'service'],
      registers: [this.registry]
    });

    // Database Operation Metrics
    this.metrics.databaseOperations = new Counter({
      name: 'database_operations_total',
      help: 'Database operations count',
      labelNames: ['operation', 'table', 'status'],
      registers: [this.registry]
    });

    // Cache Operation Metrics
    this.metrics.cacheOperations = new Counter({
      name: 'cache_operations_total',
      help: 'Cache operations count',
      labelNames: ['operation', 'key_pattern', 'status'],
      registers: [this.registry]
    });

    this.logger.info('Metrics initialized successfully');
  }

  private initializeDefaultAlertRules(): void {
    const defaultRules: AlertRule[] = [
      {
        id: 'high_error_rate',
        name: 'High Error Rate',
        condition: 'error_rate > threshold',
        threshold: 10, // 10% error rate
        duration: 300, // 5 minutes
        severity: 'high',
        enabled: true,
        notificationChannels: ['slack', 'email']
      },
      {
        id: 'high_response_time',
        name: 'High Response Time',
        condition: 'avg_response_time > threshold',
        threshold: 5, // 5 seconds
        duration: 180, // 3 minutes
        severity: 'medium',
        enabled: true,
        notificationChannels: ['slack']
      },
      {
        id: 'low_success_rate',
        name: 'Low Success Rate',
        condition: 'success_rate < threshold',
        threshold: 95, // 95% success rate
        duration: 600, // 10 minutes
        severity: 'medium',
        enabled: true,
        notificationChannels: ['email']
      },
      {
        id: 'high_memory_usage',
        name: 'High Memory Usage',
        condition: 'memory_usage > threshold',
        threshold: 80, // 80% memory usage
        duration: 300, // 5 minutes
        severity: 'high',
        enabled: true,
        notificationChannels: ['slack', 'email']
      }
    ];

    defaultRules.forEach(rule => {
      this.alertRules.set(rule.id, rule);
    });

    this.logger.info(`Initialized ${defaultRules.length} default alert rules`);
  }

  // Metric recording methods
  public recordHttpRequest(
    method: string,
    endpoint: string,
    statusCode: number,
    duration: number,
    service: string,
    userId?: string
  ): void {
    try {
      // Record Prometheus metrics
      this.metrics.httpRequests.inc({
        method,
        endpoint,
        status_code: statusCode.toString(),
        service
      });

      this.metrics.httpRequestDuration.observe(
        { method, endpoint, service },
        duration / 1000 // Convert to seconds
      );

      // Record custom metrics
      this.recordCustomMetric({
        name: 'http_request',
        value: 1,
        labels: { method, endpoint, status_code: statusCode.toString(), service },
        timestamp: new Date()
      });

      // Update user activity
      if (userId) {
        this.metrics.userActivity.inc({
          user_id: userId,
          activity_type: 'api_request',
          service
        });
      }

      // Check for alerts
      this.checkAlerts();
    } catch (error) {
      this.logger.error('Error recording HTTP request:', error);
    }
  }

  public recordError(
    service: string,
    errorType: string,
    endpoint: string,
    errorMessage?: string
  ): void {
    try {
      this.metrics.errorRate.inc({
        service,
        error_type: errorType,
        endpoint
      });

      this.recordCustomMetric({
        name: 'error',
        value: 1,
        labels: { service, error_type: errorType, endpoint },
        timestamp: new Date()
      });

      this.logger.warn(`Error recorded: ${service}/${endpoint} - ${errorType}`, {
        service,
        errorType,
        endpoint,
        errorMessage
      });
    } catch (error) {
      this.logger.error('Error recording error metric:', error);
    }
  }

  public recordApiUsage(
    userId: string,
    service: string,
    endpoint: string,
    method: string,
    dataSize?: number,
    processingTime?: number
  ): void {
    try {
      this.metrics.apiUsage.inc({
        user_id: userId,
        service,
        endpoint,
        method
      });

      const usageMetric: UsageMetric = {
        userId,
        service,
        endpoint,
        method,
        timestamp: new Date(),
        dataSize,
        processingTime
      };

      // Store in Redis for real-time tracking
      this.redis.set(`usage:${userId}:${service}:${Date.now()}`, usageMetric, 86400); // 24 hours

      // Store in database for historical analysis
      // This would be implemented in the database service
    } catch (error) {
      this.logger.error('Error recording API usage:', error);
    }
  }

  public recordDatabaseOperation(
    operation: string,
    table: string,
    status: 'success' | 'error',
    duration?: number
  ): void {
    try {
      this.metrics.databaseOperations.inc({
        operation,
        table,
        status
      });

      this.recordCustomMetric({
        name: 'database_operation',
        value: 1,
        labels: { operation, table, status },
        timestamp: new Date()
      });
    } catch (error) {
      this.logger.error('Error recording database operation:', error);
    }
  }

  public recordCacheOperation(
    operation: 'get' | 'set' | 'delete',
    keyPattern: string,
    status: 'hit' | 'miss' | 'error'
  ): void {
    try {
      this.metrics.cacheOperations.inc({
        operation,
        key_pattern: keyPattern,
        status
      });
    } catch (error) {
      this.logger.error('Error recording cache operation:', error);
    }
  }

  public updateActiveConnections(service: string, type: string, count: number): void {
    try {
      this.metrics.activeConnections.set({ service, type }, count);
    } catch (error) {
      this.logger.error('Error updating active connections:', error);
    }
  }

  // Custom metric recording
  public recordCustomMetric(metric: MetricData): void {
    try {
      // Store in Redis for real-time access
      this.redis.set(
        `metric:${metric.name}:${Date.now()}`,
        metric,
        3600 // 1 hour retention
      );

      // Also store in database for long-term analysis
      // This would be implemented based on the specific use case
    } catch (error) {
      this.logger.error('Error recording custom metric:', error);
    }
  }

  // Metric retrieval methods
  public async getMetrics(service?: string): Promise<string> {
    try {
      let metrics = await this.registry.metrics();
      
      if (service) {
        // Filter metrics by service if requested
        // This is a simplified version - in practice, you'd want more sophisticated filtering
      }

      return metrics;
    } catch (error) {
      this.logger.error('Error getting metrics:', error);
      return '';
    }
  }

  public async getCustomMetrics(
    metricName: string,
    timeRange: { start: Date; end: Date },
    labels?: Record<string, string>
  ): Promise<MetricData[]> {
    try {
      // This would query the database for custom metrics
      // For now, return empty array as placeholder
      return [];
    } catch (error) {
      this.logger.error('Error getting custom metrics:', error);
      return [];
    }
  }

  public async getPerformanceMetrics(
    service: string,
    timeRange: { start: Date; end: Date }
  ): Promise<PerformanceMetric[]> {
    try {
      // This would query the database for performance metrics
      // For now, return empty array as placeholder
      return [];
    } catch (error) {
      this.logger.error('Error getting performance metrics:', error);
      return [];
    }
  }

  public async getUsageStatistics(
    userId?: string,
    timeRange?: { start: Date; end: Date }
  ): Promise<any> {
    try {
      const stats = {
        totalRequests: 0,
        uniqueUsers: 0,
        requestsByService: {} as Record<string, number>,
        requestsByEndpoint: {} as Record<string, number>,
        averageResponseTime: 0,
        errorRate: 0,
        topUsers: [] as Array<{ userId: string; requestCount: number }>
      };

      // This would aggregate data from Redis and database
      // For now, return placeholder data
      return stats;
    } catch (error) {
      this.logger.error('Error getting usage statistics:', error);
      return null;
    }
  }

  // Alert management
  public createAlertRule(rule: Omit<AlertRule, 'id'>): string {
    try {
      const id = this.generateId();
      const fullRule: AlertRule = {
        ...rule,
        id
      };

      this.alertRules.set(id, fullRule);

      this.logger.info(`Alert rule created: ${rule.name} (${id})`);

      return id;
    } catch (error) {
      this.logger.error('Error creating alert rule:', error);
      throw error;
    }
  }

  public updateAlertRule(id: string, updates: Partial<AlertRule>): boolean {
    try {
      const rule = this.alertRules.get(id);
      if (!rule) {
        return false;
      }

      const updatedRule = { ...rule, ...updates };
      this.alertRules.set(id, updatedRule);

      this.logger.info(`Alert rule updated: ${rule.name} (${id})`);

      return true;
    } catch (error) {
      this.logger.error('Error updating alert rule:', error);
      return false;
    }
  }

  public deleteAlertRule(id: string): boolean {
    try {
      const rule = this.alertRules.get(id);
      if (!rule) {
        return false;
      }

      this.alertRules.delete(id);

      this.logger.info(`Alert rule deleted: ${rule.name} (${id})`);

      return true;
    } catch (error) {
      this.logger.error('Error deleting alert rule:', error);
      return false;
    }
  }

  public getAlertRules(): AlertRule[] {
    return Array.from(this.alertRules.values());
  }

  public getActiveAlerts(): any[] {
    return Array.from(this.activeAlerts.values());
  }

  private checkAlerts(): void {
    // This would implement the alert evaluation logic
    // For now, just log that alerts are being checked
    this.logger.debug('Checking alert rules...');
  }

  private async evaluateAlertRule(rule: AlertRule): Promise<boolean> {
    try {
      // This would implement the actual alert evaluation logic
      // For now, return false (no alerts triggered)
      return false;
    } catch (error) {
      this.logger.error(`Error evaluating alert rule ${rule.id}:`, error);
      return false;
    }
  }

  private async triggerAlert(rule: AlertRule, details: any): Promise<void> {
    try {
      const alert = {
        id: this.generateId(),
        ruleId: rule.id,
        ruleName: rule.name,
        severity: rule.severity,
        message: `Alert triggered: ${rule.name}`,
        details,
        timestamp: new Date(),
        acknowledged: false
      };

      this.activeAlerts.set(alert.id, alert);

      // Send notifications
      for (const channel of rule.notificationChannels) {
        await this.sendAlertNotification(channel, alert);
      }

      this.logger.warn(`Alert triggered: ${rule.name}`, alert);
    } catch (error) {
      this.logger.error('Error triggering alert:', error);
    }
  }

  private async sendAlertNotification(channel: string, alert: any): Promise<void> {
    try {
      switch (channel) {
        case 'slack':
          // Send to Slack
          this.logger.info(`Slack alert: ${alert.message}`);
          break;
        case 'email':
          // Send email
          this.logger.info(`Email alert: ${alert.message}`);
          break;
        case 'webhook':
          // Send webhook
          this.logger.info(`Webhook alert: ${alert.message}`);
          break;
        default:
          this.logger.warn(`Unknown notification channel: ${channel}`);
      }
    } catch (error) {
      this.logger.error(`Error sending ${channel} notification:`, error);
    }
  }

  // Dashboard data
  public async getDashboardData(): Promise<any> {
    try {
      const dashboard = {
        overview: {
          totalRequests: 0,
          activeUsers: 0,
          errorRate: 0,
          averageResponseTime: 0
        },
        services: [] as any[],
        alerts: this.getActiveAlerts(),
        recentActivity: [] as any[]
      };

      // This would aggregate real data from various sources
      // For now, return placeholder data
      return dashboard;
    } catch (error) {
      this.logger.error('Error getting dashboard data:', error);
      return null;
    }
  }

  // Health monitoring
  public async checkServiceHealth(service: string): Promise<any> {
    try {
      const health = {
        service,
        status: 'unknown',
        uptime: 0,
        lastCheck: new Date(),
        checks: {
          database: 'unknown',
          cache: 'unknown',
          external_apis: 'unknown'
        }
      };

      // Perform actual health checks
      health.checks.database = await this.database.healthCheck() ? 'healthy' : 'unhealthy';
      health.checks.cache = await this.redis.healthCheck() ? 'healthy' : 'unhealthy';

      // Determine overall status
      const checks = Object.values(health.checks);
      if (checks.every(check => check === 'healthy')) {
        health.status = 'healthy';
      } else if (checks.some(check => check === 'unhealthy')) {
        health.status = 'unhealthy';
      } else {
        health.status = 'degraded';
      }

      return health;
    } catch (error) {
      this.logger.error(`Error checking health for ${service}:`, error);
      return {
        service,
        status: 'error',
        error: error instanceof Error ? error.message : 'Unknown error',
        lastCheck: new Date()
      };
    }
  }

  // Utility methods
  private generateId(): string {
    return Math.random().toString(36).substr(2, 9);
  }

  // Start monitoring service
  public async start(): Promise<void> {
    try {
      // Start periodic health checks
      setInterval(async () => {
        try {
          const services = ['developer-portal', 'api-gateway', 'agent-engine', 'rag-engine'];
          for (const service of services) {
            await this.checkServiceHealth(service);
          }
        } catch (error) {
          this.logger.error('Error during periodic health check:', error);
        }
      }, 60000); // Every minute

      // Start periodic metric collection
      setInterval(async () => {
        try {
          await this.collectSystemMetrics();
        } catch (error) {
          this.logger.error('Error collecting system metrics:', error);
        }
      }, 30000); // Every 30 seconds

      this.logger.info('Monitoring service started successfully');
    } catch (error) {
      this.logger.error('Error starting monitoring service:', error);
      throw error;
    }
  }

  private async collectSystemMetrics(): Promise<void> {
    try {
      // Collect system metrics like CPU, memory, disk usage
      const usage = process.memoryUsage();
      
      this.recordCustomMetric({
        name: 'process_memory_rss',
        value: usage.rss,
        labels: { unit: 'bytes' },
        timestamp: new Date()
      });

      this.recordCustomMetric({
        name: 'process_memory_heap_used',
        value: usage.heapUsed,
        labels: { unit: 'bytes' },
        timestamp: new Date()
      });

      // Record connection counts
      this.updateActiveConnections('developer-portal', 'websocket', 0); // Would get from socket service
      this.updateActiveConnections('developer-portal', 'http', 0); // Would get from server
    } catch (error) {
      this.logger.error('Error collecting system metrics:', error);
    }
  }

  // Health check for the monitoring service itself
  public async healthCheck(): Promise<boolean> {
    try {
      const dbHealth = await this.database.healthCheck();
      const redisHealth = await this.redis.healthCheck();

      return dbHealth && redisHealth;
    } catch (error) {
      this.logger.error('Monitoring service health check failed:', error);
      return false;
    }
  }
}