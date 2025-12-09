import { Registry, Counter, Histogram, Gauge, collectDefaultMetrics } from 'prom-client';
import winston from 'winston';
import { Pool } from 'pg';

export interface MetricsConfig {
  enableDefaultMetrics: boolean;
  enableCustomMetrics: boolean;
  collectionInterval: number; // seconds
  retentionPeriod: number; // days
  alertThresholds: Record<string, number>;
}

export interface ServiceHealth {
  service: string;
  status: 'healthy' | 'degraded' | 'unhealthy';
  lastCheck: Date;
  responseTime: number;
  errorRate: number;
  uptime: number;
  dependencies: DependencyHealth[];
}

export interface DependencyHealth {
  name: string;
  status: 'healthy' | 'degraded' | 'unhealthy';
  responseTime: number;
  errorRate: number;
}

export interface SystemMetrics {
  timestamp: Date;
  cpu: {
    usage: number;
    load: {
      '1m': number;
      '5m': number;
      '15m': number;
    };
  };
  memory: {
    total: number;
    used: number;
    available: number;
    percentage: number;
  };
  disk: {
    total: number;
    used: number;
    available: number;
    percentage: number;
  };
  network: {
    bytesIn: number;
    bytesOut: number;
    packetsIn: number;
    packetsOut: number;
  };
  processes: {
    total: number;
    running: number;
    sleeping: number;
  };
}

export interface ApplicationMetrics {
  timestamp: Date;
  requests: {
    total: number;
    rate: number; // requests per second
    successRate: number;
    errorRate: number;
    averageResponseTime: number;
  };
  endpoints: Record<string, EndpointMetrics>;
  database: DatabaseMetrics;
  cache: CacheMetrics;
  queue: QueueMetrics;
  safety: SafetyMetrics;
  policy: PolicyMetrics;
  security: SecurityMetrics;
}

export interface EndpointMetrics {
  path: string;
  method: string;
  requests: number;
  responseTime: P95Metrics;
  errorRate: number;
  statusCodes: Record<number, number>;
}

export interface P95Metrics {
  p50: number;
  p90: number;
  p95: number;
  p99: number;
  max: number;
}

export interface DatabaseMetrics {
  connections: {
    active: number;
    idle: number;
    total: number;
    max: number;
  };
  queries: {
    total: number;
    slow: number;
    averageTime: number;
  };
  locks: {
    waiting: number;
    deadlocks: number;
  };
}

export interface CacheMetrics {
  hitRate: number;
  misses: number;
  keys: {
    total: number;
    expired: number;
    evicted: number;
  };
  memory: {
    used: number;
    max: number;
  };
}

export interface QueueMetrics {
  pending: number;
  processing: number;
  completed: number;
  failed: number;
  averageProcessingTime: number;
}

export interface SafetyMetrics {
  contentModerated: number;
  policyViolations: number;
  riskLevelDistribution: Record<string, number>;
  processingTime: P95Metrics;
  falsePositiveRate: number;
  falseNegativeRate: number;
}

export interface PolicyMetrics {
  policies: {
    total: number;
    active: number;
    violations: number;
  };
  ruleEvaluations: number;
  ruleExecutions: number;
  averageEvaluationTime: number;
}

export interface SecurityMetrics {
  threats: {
    detected: number;
    blocked: number;
    resolved: number;
  };
  events: {
    total: number;
    bySeverity: Record<string, number>;
    byType: Record<string, number>;
  };
  responseTime: P95Metrics;
  falsePositiveRate: number;
}

export class MetricsCollector {
  private logger: winston.Logger;
  private registry: Registry;
  private db: Pool;
  private config: MetricsConfig;
  private collectionInterval: NodeJS.Timeout | null = null;

  // Prometheus metrics
  private httpRequestsTotal: Counter<string>;
  private httpRequestDuration: Histogram<string>;
  private safetyContentProcessed: Counter<string>;
  private safetyProcessingTime: Histogram<string>;
  private safetyRiskLevel: Gauge<string>;
  private policyEvaluationsTotal: Counter<string>;
  private policyViolationsTotal: Counter<string>;
  private securityEventsTotal: Counter<string>;
  private securityThreatsDetected: Counter<string>;
  private databaseConnectionsActive: Gauge<string>;
  private databaseQueryDuration: Histogram<string>;
  private cacheHitRate: Gauge<string>;
  private systemCpuUsage: Gauge<string>;
  private systemMemoryUsage: Gauge<string>;
  private systemDiskUsage: Gauge<string>;

  // Health tracking
  private serviceHealth: Map<string, ServiceHealth> = new Map();
  private lastHealthCheck: Map<string, Date> = new Map();

  constructor(logger: winston.Logger, config?: Partial<MetricsConfig>) {
    this.logger = logger;
    this.db = new Pool({
      connectionString: process.env.POSTGRES_URL
    });

    this.config = {
      enableDefaultMetrics: true,
      enableCustomMetrics: true,
      collectionInterval: 30, // 30 seconds
      retentionPeriod: 30, // 30 days
      alertThresholds: {
        cpuUsage: 80,
        memoryUsage: 85,
        diskUsage: 90,
        errorRate: 5,
        responseTime: 1000, // 1 second
        securityThreats: 10
      },
      ...config
    };

    this.initializeRegistry();
    this.initializeMetrics();
    this.startCollection();
  }

  private initializeRegistry(): void {
    this.registry = new Registry();

    // Add default metrics if enabled
    if (this.config.enableDefaultMetrics) {
      collectDefaultMetrics({
        register: this.registry,
        timeout: 10000
      });
    }
  }

  private initializeMetrics(): void {
    // HTTP metrics
    this.httpRequestsTotal = new Counter({
      name: 'http_requests_total',
      help: 'Total number of HTTP requests',
      labelNames: ['method', 'route', 'status_code'] as const,
      registers: [this.registry]
    });

    this.httpRequestDuration = new Histogram({
      name: 'http_request_duration_seconds',
      help: 'HTTP request duration in seconds',
      labelNames: ['method', 'route'] as const,
      buckets: [0.1, 0.5, 1, 2, 5, 10, 30],
      registers: [this.registry]
    });

    // Safety metrics
    this.safetyContentProcessed = new Counter({
      name: 'safety_content_processed_total',
      help: 'Total number of content items processed',
      labelNames: ['content_type', 'result'] as const,
      registers: [this.registry]
    });

    this.safetyProcessingTime = new Histogram({
      name: 'safety_processing_time_seconds',
      help: 'Content processing time in seconds',
      labelNames: ['content_type'] as const,
      buckets: [0.1, 0.5, 1, 2, 5, 10],
      registers: [this.registry]
    });

    this.safetyRiskLevel = new Gauge({
      name: 'safety_risk_level',
      help: 'Current risk level distribution',
      labelNames: ['level'] as const,
      registers: [this.registry]
    });

    // Policy metrics
    this.policyEvaluationsTotal = new Counter({
      name: 'policy_evaluations_total',
      help: 'Total number of policy evaluations',
      labelNames: ['policy_type', 'result'] as const,
      registers: [this.registry]
    });

    this.policyViolationsTotal = new Counter({
      name: 'policy_violations_total',
      help: 'Total number of policy violations',
      labelNames: ['policy_type', 'severity'] as const,
      registers: [this.registry]
    });

    // Security metrics
    this.securityEventsTotal = new Counter({
      name: 'security_events_total',
      help: 'Total number of security events',
      labelNames: ['event_type', 'severity', 'outcome'] as const,
      registers: [this.registry]
    });

    this.securityThreatsDetected = new Counter({
      name: 'security_threats_detected_total',
      help: 'Total number of security threats detected',
      labelNames: ['threat_type', 'action_taken'] as const,
      registers: [this.registry]
    });

    // Database metrics
    this.databaseConnectionsActive = new Gauge({
      name: 'database_connections_active',
      help: 'Number of active database connections',
      registers: [this.registry]
    });

    this.databaseQueryDuration = new Histogram({
      name: 'database_query_duration_seconds',
      help: 'Database query duration in seconds',
      labelNames: ['query_type'] as const,
      buckets: [0.01, 0.1, 0.5, 1, 2, 5],
      registers: [this.registry]
    });

    // Cache metrics
    this.cacheHitRate = new Gauge({
      name: 'cache_hit_rate',
      help: 'Cache hit rate percentage',
      registers: [this.registry]
    });

    // System metrics
    this.systemCpuUsage = new Gauge({
      name: 'system_cpu_usage_percent',
      help: 'System CPU usage percentage',
      registers: [this.registry]
    });

    this.systemMemoryUsage = new Gauge({
      name: 'system_memory_usage_percent',
      help: 'System memory usage percentage',
      registers: [this.registry]
    });

    this.systemDiskUsage = new Gauge({
      name: 'system_disk_usage_percent',
      help: 'System disk usage percentage',
      registers: [this.registry]
    });

    this.logger.info('Metrics initialized');
  }

  private startCollection(): void {
    this.collectionInterval = setInterval(() => {
      this.collectMetrics();
    }, this.config.collectionInterval * 1000);

    this.logger.info('Metrics collection started', {
      interval: this.config.collectionInterval
    });
  }

  private async collectMetrics(): Promise<void> {
    try {
      await Promise.all([
        this.collectSystemMetrics(),
        this.collectApplicationMetrics(),
        this.collectDatabaseMetrics(),
        this.collectSafetyMetrics(),
        this.collectPolicyMetrics(),
        this.collectSecurityMetrics()
      ]);

      this.checkAlerts();
    } catch (error) {
      this.logger.error('Failed to collect metrics', { error });
    }
  }

  private async collectSystemMetrics(): Promise<void> {
    try {
      // In a real implementation, this would use system libraries like os, fs, etc.
      // For now, we'll simulate metrics

      // CPU metrics (simulated)
      const cpuUsage = Math.random() * 100; // 0-100%
      this.systemCpuUsage.set(cpuUsage);

      // Memory metrics (simulated)
      const memoryUsage = Math.random() * 100;
      this.systemMemoryUsage.set(memoryUsage);

      // Disk metrics (simulated)
      const diskUsage = Math.random() * 100;
      this.systemDiskUsage.set(diskUsage);

    } catch (error) {
      this.logger.error('Failed to collect system metrics', { error });
    }
  }

  private async collectApplicationMetrics(): Promise<void> {
    try {
      // Collect cache metrics
      // In a real implementation, this would query Redis or similar
      const hitRate = Math.random() * 100;
      this.cacheHitRate.set(hitRate);

      // Update safety risk level distribution
      const riskLevels = ['low', 'medium', 'high', 'critical'];
      riskLevels.forEach(level => {
        const value = Math.floor(Math.random() * 100);
        this.safetyRiskLevel.set({ level }, value);
      });

    } catch (error) {
      this.logger.error('Failed to collect application metrics', { error });
    }
  }

  private async collectDatabaseMetrics(): Promise<void> {
    try {
      // Get database connection stats
      const result = await this.db.query(`
        SELECT 
          count(*) as total_connections,
          state,
          usename as username
        FROM pg_stat_activity 
        GROUP BY state, usename
      `);

      const activeConnections = result.rows.filter(row => row.state === 'active').length;
      const idleConnections = result.rows.filter(row => row.state === 'idle').length;

      this.databaseConnectionsActive.set(activeConnections);

    } catch (error) {
      this.logger.error('Failed to collect database metrics', { error });
    }
  }

  private async collectSafetyMetrics(): Promise<void> {
    try {
      // In a real implementation, this would query safety service metrics
      const contentProcessed = Math.floor(Math.random() * 1000);
      const processingTime = Math.random() * 5;

      this.safetyContentProcessed.inc({ 
        content_type: 'text', 
        result: 'processed' 
      }, contentProcessed);

      this.safetyProcessingTime.observe(
        { content_type: 'text' }, 
        processingTime
      );

    } catch (error) {
      this.logger.error('Failed to collect safety metrics', { error });
    }
  }

  private async collectPolicyMetrics(): Promise<void> {
    try {
      // In a real implementation, this would query policy engine metrics
      const evaluations = Math.floor(Math.random() * 500);
      const violations = Math.floor(Math.random() * 50);

      this.policyEvaluationsTotal.inc({ 
        policy_type: 'content', 
        result: 'evaluated' 
      }, evaluations);

      this.policyViolationsTotal.inc({ 
        policy_type: 'content', 
        severity: 'medium' 
      }, violations);

    } catch (error) {
      this.logger.error('Failed to collect policy metrics', { error });
    }
  }

  private async collectSecurityMetrics(): Promise<void> {
    try {
      // In a real implementation, this would query security monitor metrics
      const events = Math.floor(Math.random() * 100);
      const threats = Math.floor(Math.random() * 10);

      this.securityEventsTotal.inc({ 
        event_type: 'authentication_failure', 
        severity: 'medium', 
        outcome: 'blocked' 
      }, Math.floor(events * 0.3));

      this.securityThreatsDetected.inc({ 
        threat_type: 'malicious_request', 
        action_taken: 'blocked' 
      }, threats);

    } catch (error) {
      this.logger.error('Failed to collect security metrics', { error });
    }
  }

  private checkAlerts(): void {
    try {
      // Check CPU usage
      // In a real implementation, this would check actual metrics and send alerts

    } catch (error) {
      this.logger.error('Failed to check alerts', { error });
    }
  }

  /**
   * Record HTTP request metrics
   */
  recordHttpRequest(method: string, route: string, statusCode: number, duration: number): void {
    this.httpRequestsTotal.inc({ method, route, status_code: statusCode.toString() });
    this.httpRequestDuration.observe({ method, route }, duration / 1000); // Convert to seconds
  }

  /**
   * Record safety processing metrics
   */
  recordSafetyProcessing(contentType: string, processingTime: number, result: string): void {
    this.safetyContentProcessed.inc({ content_type: contentType, result });
    this.safetyProcessingTime.observe({ content_type: contentType }, processingTime);
  }

  /**
   * Record policy evaluation metrics
   */
  recordPolicyEvaluation(policyType: string, result: string): void {
    this.policyEvaluationsTotal.inc({ policy_type: policyType, result });
  }

  /**
   * Record security event metrics
   */
  recordSecurityEvent(eventType: string, severity: string, outcome: string): void {
    this.securityEventsTotal.inc({ event_type: eventType, severity, outcome });
  }

  /**
   * Record database query metrics
   */
  recordDatabaseQuery(queryType: string, duration: number): void {
    this.databaseQueryDuration.observe({ query_type: queryType }, duration / 1000);
  }

  /**
   * Get current metrics in Prometheus format
   */
  async getMetrics(): Promise<string> {
    try {
      return await this.registry.metrics();
    } catch (error) {
      this.logger.error('Failed to generate metrics', { error });
      throw error;
    }
  }

  /**
   * Get detailed system metrics
   */
  async getSystemMetrics(): Promise<SystemMetrics> {
    try {
      // In a real implementation, this would collect actual system metrics
      return {
        timestamp: new Date(),
        cpu: {
          usage: Math.random() * 100,
          load: {
            '1m': Math.random() * 2,
            '5m': Math.random() * 2,
            '15m': Math.random() * 2
          }
        },
        memory: {
          total: 8 * 1024 * 1024 * 1024, // 8GB
          used: Math.random() * 8 * 1024 * 1024 * 1024,
          available: Math.random() * 8 * 1024 * 1024 * 1024,
          percentage: Math.random() * 100
        },
        disk: {
          total: 100 * 1024 * 1024 * 1024, // 100GB
          used: Math.random() * 100 * 1024 * 1024 * 1024,
          available: Math.random() * 100 * 1024 * 1024 * 1024,
          percentage: Math.random() * 100
        },
        network: {
          bytesIn: Math.random() * 1024 * 1024,
          bytesOut: Math.random() * 1024 * 1024,
          packetsIn: Math.random() * 1000,
          packetsOut: Math.random() * 1000
        },
        processes: {
          total: Math.floor(Math.random() * 200) + 50,
          running: Math.floor(Math.random() * 20) + 5,
          sleeping: Math.floor(Math.random() * 180) + 40
        }
      };
    } catch (error) {
      this.logger.error('Failed to get system metrics', { error });
      throw error;
    }
  }

  /**
   * Get detailed application metrics
   */
  async getApplicationMetrics(): Promise<ApplicationMetrics> {
    try {
      return {
        timestamp: new Date(),
        requests: {
          total: Math.floor(Math.random() * 10000) + 1000,
          rate: Math.random() * 100,
          successRate: 95 + Math.random() * 5,
          errorRate: Math.random() * 5,
          averageResponseTime: Math.random() * 200
        },
        endpoints: {
          '/api/moderate': {
            path: '/api/moderate',
            method: 'POST',
            requests: Math.floor(Math.random() * 1000),
            responseTime: {
              p50: Math.random() * 100,
              p90: Math.random() * 200,
              p95: Math.random() * 300,
              p99: Math.random() * 500,
              max: Math.random() * 1000
            },
            errorRate: Math.random() * 2,
            statusCodes: {
              200: Math.floor(Math.random() * 900),
              400: Math.floor(Math.random() * 50),
              500: Math.floor(Math.random() * 20)
            }
          }
        },
        database: {
          connections: {
            active: Math.floor(Math.random() * 20),
            idle: Math.floor(Math.random() * 10),
            total: Math.floor(Math.random() * 50),
            max: 100
          },
          queries: {
            total: Math.floor(Math.random() * 10000),
            slow: Math.floor(Math.random() * 100),
            averageTime: Math.random() * 50
          },
          locks: {
            waiting: Math.floor(Math.random() * 5),
            deadlocks: Math.floor(Math.random() * 2)
          }
        },
        cache: {
          hitRate: 80 + Math.random() * 20,
          misses: Math.floor(Math.random() * 100),
          keys: {
            total: Math.floor(Math.random() * 10000) + 1000,
            expired: Math.floor(Math.random() * 100),
            evicted: Math.floor(Math.random() * 50)
          },
          memory: {
            used: Math.random() * 512 * 1024 * 1024, // 512MB
            max: 1024 * 1024 * 1024 // 1GB
          }
        },
        queue: {
          pending: Math.floor(Math.random() * 100),
          processing: Math.floor(Math.random() * 20),
          completed: Math.floor(Math.random() * 1000),
          failed: Math.floor(Math.random() * 10),
          averageProcessingTime: Math.random() * 5
        },
        safety: {
          contentModerated: Math.floor(Math.random() * 5000),
          policyViolations: Math.floor(Math.random() * 100),
          riskLevelDistribution: {
            low: Math.floor(Math.random() * 80) + 10,
            medium: Math.floor(Math.random() * 15) + 2,
            high: Math.floor(Math.random() * 4) + 1,
            critical: Math.floor(Math.random() * 2)
          },
          processingTime: {
            p50: Math.random() * 200,
            p90: Math.random() * 500,
            p95: Math.random() * 800,
            p99: Math.random() * 1200,
            max: Math.random() * 2000
          },
          falsePositiveRate: Math.random() * 5,
          falseNegativeRate: Math.random() * 3
        },
        policy: {
          policies: {
            total: Math.floor(Math.random() * 50) + 10,
            active: Math.floor(Math.random() * 40) + 8,
            violations: Math.floor(Math.random() * 20)
          },
          ruleEvaluations: Math.floor(Math.random() * 10000),
          ruleExecutions: Math.floor(Math.random() * 1000),
          averageEvaluationTime: Math.random() * 10
        },
        security: {
          threats: {
            detected: Math.floor(Math.random() * 50),
            blocked: Math.floor(Math.random() * 45),
            resolved: Math.floor(Math.random() * 40)
          },
          events: {
            total: Math.floor(Math.random() * 500),
            bySeverity: {
              low: Math.floor(Math.random() * 300) + 100,
              medium: Math.floor(Math.random() * 150) + 50,
              high: Math.floor(Math.random() * 40) + 10,
              critical: Math.floor(Math.random() * 10) + 1
            },
            byType: {
              authentication_failure: Math.floor(Math.random() * 100) + 20,
              rate_limit_exceeded: Math.floor(Math.random() * 80) + 15,
              suspicious_activity: Math.floor(Math.random() * 60) + 10,
              sql_injection_attempt: Math.floor(Math.random() * 30) + 5
            }
          },
          responseTime: {
            p50: Math.random() * 100,
            p90: Math.random() * 200,
            p95: Math.random() * 300,
            p99: Math.random() * 500,
            max: Math.random() * 1000
          },
          falsePositiveRate: Math.random() * 10
        }
      };
    } catch (error) {
      this.logger.error('Failed to get application metrics', { error });
      throw error;
    }
  }

  /**
   * Check service health
   */
  async checkServiceHealth(serviceName: string): Promise<ServiceHealth> {
    const startTime = Date.now();
    
    try {
      // Simulate health check
      const responseTime = Date.now() - startTime;
      const errorRate = Math.random() * 5;
      const uptime = 99.5 + Math.random() * 0.5;

      const health: ServiceHealth = {
        service: serviceName,
        status: errorRate < 1 ? 'healthy' : errorRate < 3 ? 'degraded' : 'unhealthy',
        lastCheck: new Date(),
        responseTime,
        errorRate,
        uptime,
        dependencies: [
          {
            name: 'database',
            status: Math.random() > 0.1 ? 'healthy' : 'degraded',
            responseTime: Math.random() * 50,
            errorRate: Math.random() * 2
          },
          {
            name: 'redis',
            status: Math.random() > 0.05 ? 'healthy' : 'degraded',
            responseTime: Math.random() * 10,
            errorRate: Math.random() * 1
          }
        ]
      };

      this.serviceHealth.set(serviceName, health);
      this.lastHealthCheck.set(serviceName, new Date());

      return health;
    } catch (error) {
      this.logger.error('Failed to check service health', { error, serviceName });
      
      const health: ServiceHealth = {
        service: serviceName,
        status: 'unhealthy',
        lastCheck: new Date(),
        responseTime: Date.now() - startTime,
        errorRate: 100,
        uptime: 0,
        dependencies: []
      };

      this.serviceHealth.set(serviceName, health);
      return health;
    }
  }

  /**
   * Get all service health status
   */
  async getAllServiceHealth(): Promise<ServiceHealth[]> {
    const services = ['safety-moderation', 'api-gateway', 'agent-engine', 'billing'];
    const healthChecks = await Promise.all(
      services.map(service => this.checkServiceHealth(service))
    );

    return healthChecks;
  }

  /**
   * Stop metrics collection
   */
  stop(): void {
    if (this.collectionInterval) {
      clearInterval(this.collectionInterval);
      this.collectionInterval = null;
    }

    this.logger.info('Metrics collection stopped');
  }
}