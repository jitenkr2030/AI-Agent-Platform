import { DatabaseService } from './database';
import { RedisService } from './redis';
import { SocketService } from './socket';
import { Logger } from '../utils/logger';
import { v4 as uuidv4 } from 'uuid';

export interface SystemInfo {
  platform: PlatformInfo;
  services: ServiceInfo[];
  database: DatabaseInfo;
  redis: RedisInfo;
  systemHealth: HealthStatus;
  performance: PerformanceMetrics;
  security: SecurityStatus;
}

export interface PlatformInfo {
  name: string;
  version: string;
  environment: string;
  uptime: number;
  startTime: Date;
  buildInfo: BuildInfo;
  configuration: ConfigurationInfo;
}

export interface BuildInfo {
  version: string;
  buildDate: string;
  gitCommit: string;
  nodeVersion: string;
  platform: string;
}

export interface ConfigurationInfo {
  maxServices: number;
  maxUsers: number;
  maxConcurrentRequests: number;
  defaultTimeout: number;
  enableMetrics: boolean;
  enableDebugging: boolean;
}

export interface ServiceInfo {
  name: string;
  status: 'healthy' | 'degraded' | 'down' | 'unknown';
  version: string;
  port: number;
  healthCheckUrl: string;
  uptime: number;
  lastHealthCheck: Date;
  responseTime: number;
  errorRate: number;
  resourceUsage: ResourceUsage;
  dependencies: string[];
  metadata: Record<string, any>;
}

export interface ResourceUsage {
  cpu: number;
  memory: number;
  disk: number;
  network: NetworkStats;
}

export interface NetworkStats {
  bytesIn: number;
  bytesOut: number;
  connections: number;
}

export interface DatabaseInfo {
  type: string;
  version: string;
  status: 'healthy' | 'degraded' | 'down';
  connections: {
    active: number;
    idle: number;
    total: number;
    max: number;
  };
  performance: {
    avgQueryTime: number;
    slowQueries: number;
    cacheHitRate: number;
  };
  storage: {
    used: number;
    available: number;
    total: number;
  };
}

export interface RedisInfo {
  version: string;
  status: 'healthy' | 'degraded' | 'down';
  connections: {
    connected: number;
    total: number;
  };
  memory: {
    used: number;
    peak: number;
    total: number;
  };
  performance: {
    opsPerSecond: number;
    hitRate: number;
  };
}

export interface HealthStatus {
  overall: 'healthy' | 'degraded' | 'critical';
  score: number; // 0-100
  issues: HealthIssue[];
  recommendations: string[];
}

export interface HealthIssue {
  id: string;
  severity: 'low' | 'medium' | 'high' | 'critical';
  component: string;
  message: string;
  suggestion: string;
  detectedAt: Date;
}

export interface PerformanceMetrics {
  cpu: {
    usage: number;
    loadAverage: number[];
    processes: number;
  };
  memory: {
    used: number;
    total: number;
    available: number;
    usage: number;
  };
  disk: {
    used: number;
    total: number;
    available: number;
    usage: number;
    ioStats: IOStats;
  };
  network: {
    bytesIn: number;
    bytesOut: number;
    packetsIn: number;
    packetsOut: number;
    errors: number;
  };
  requests: {
    total: number;
    success: number;
    errors: number;
    rate: number;
    avgResponseTime: number;
  };
}

export interface IOStats {
  readBytes: number;
  writeBytes: number;
  readOps: number;
  writeOps: number;
}

export interface SecurityStatus {
  overall: 'secure' | 'warning' | 'critical';
  score: number; // 0-100
  vulnerabilities: SecurityVulnerability[];
  recentActivity: SecurityEvent[];
  policies: SecurityPolicy[];
}

export interface SecurityVulnerability {
  id: string;
  severity: 'low' | 'medium' | 'high' | 'critical';
  component: string;
  description: string;
  cveId?: string;
  discoveredAt: Date;
  status: 'open' | 'in_progress' | 'resolved';
}

export interface SecurityEvent {
  id: string;
  type: 'login' | 'logout' | 'access_denied' | 'privilege_escalation' | 'data_breach' | 'suspicious_activity';
  severity: 'low' | 'medium' | 'high' | 'critical';
  userId?: string;
  ipAddress: string;
  userAgent: string;
  description: string;
  timestamp: Date;
  resolved: boolean;
}

export interface SecurityPolicy {
  id: string;
  name: string;
  type: 'authentication' | 'authorization' | 'data_protection' | 'network_security';
  enabled: boolean;
  configuration: Record<string, any>;
  lastEvaluated: Date;
  compliance: ComplianceStatus;
}

export interface ComplianceStatus {
  level: 'compliant' | 'partial' | 'non_compliant';
  score: number;
  issues: string[];
  lastAssessment: Date;
}

export interface SystemMaintenance {
  id: string;
  type: 'planned' | 'emergency' | 'security' | 'performance';
  status: 'scheduled' | 'in_progress' | 'completed' | 'cancelled';
  title: string;
  description: string;
  scheduledStart: Date;
  scheduledEnd: Date;
  actualStart?: Date;
  actualEnd?: Date;
  affectedServices: string[];
  impact: 'low' | 'medium' | 'high' | 'critical';
  communications: MaintenanceCommunication[];
  createdBy: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface MaintenanceCommunication {
  id: string;
  type: 'email' | 'slack' | 'dashboard' | 'status_page';
  recipients: string[];
  subject: string;
  message: string;
  sentAt: Date;
  status: 'pending' | 'sent' | 'failed';
}

export interface SystemBackup {
  id: string;
  type: 'full' | 'incremental' | 'differential';
  status: 'pending' | 'in_progress' | 'completed' | 'failed';
  size: number;
  location: string;
  checksum: string;
  createdAt: Date;
  expiresAt: Date;
  services: string[];
  metadata: Record<string, any>;
}

export class SystemService {
  private static instance: SystemService;
  private database: DatabaseService;
  private redis: RedisService;
  private socketService: SocketService;
  private logger: Logger;
  private startTime: Date;

  private constructor() {
    this.database = DatabaseService.getInstance();
    this.redis = RedisService.getInstance();
    this.socketService = SocketService.getInstance();
    this.logger = new Logger('SystemService');
    this.startTime = new Date();
  }

  public static getInstance(): SystemService {
    if (!SystemService.instance) {
      SystemService.instance = new SystemService();
    }
    return SystemService.instance;
  }

  public async initialize(): Promise<void> {
    try {
      // Perform initial system health check
      await this.performInitialHealthCheck();
      
      // Start periodic health monitoring
      this.startPeriodicHealthMonitoring();
      
      this.logger.info('System service initialized');
    } catch (error) {
      this.logger.error('Failed to initialize system service', error);
      throw error;
    }
  }

  private async performInitialHealthCheck(): Promise<void> {
    try {
      // Check all system components
      const systemInfo = await this.getSystemInfo();
      
      this.logger.info('Initial health check completed', {
        overallStatus: systemInfo.systemHealth.overall,
        score: systemInfo.systemHealth.score,
        issues: systemInfo.systemHealth.issues.length
      });
    } catch (error) {
      this.logger.error('Initial health check failed', error);
    }
  }

  private startPeriodicHealthMonitoring(): void {
    // Perform health check every 5 minutes
    setInterval(async () => {
      try {
        await this.performHealthCheck();
      } catch (error) {
        this.logger.error('Periodic health check failed', error);
      }
    }, 5 * 60 * 1000);

    this.logger.info('Periodic health monitoring started');
  }

  public async getSystemInfo(): Promise<SystemInfo> {
    try {
      const [platform, services, database, redis, health, performance, security] = await Promise.all([
        this.getPlatformInfo(),
        this.getServicesInfo(),
        this.getDatabaseInfo(),
        this.getRedisInfo(),
        this.getHealthStatus(),
        this.getPerformanceMetrics(),
        this.getSecurityStatus()
      ]);

      return {
        platform,
        services,
        database,
        redis,
        systemHealth: health,
        performance,
        security
      };
    } catch (error) {
      this.logger.error('Failed to get system info', error);
      throw error;
    }
  }

  private async getPlatformInfo(): Promise<PlatformInfo> {
    const uptime = Date.now() - this.startTime.getTime();
    
    return {
      name: 'AI Agent Platform',
      version: '1.0.0',
      environment: process.env.NODE_ENV || 'development',
      uptime,
      startTime: this.startTime,
      buildInfo: {
        version: process.env.npm_package_version || '1.0.0',
        buildDate: new Date().toISOString(),
        gitCommit: process.env.GIT_COMMIT || 'unknown',
        nodeVersion: process.version,
        platform: process.platform
      },
      configuration: {
        maxServices: 50,
        maxUsers: 10000,
        maxConcurrentRequests: 1000,
        defaultTimeout: 30000,
        enableMetrics: true,
        enableDebugging: process.env.NODE_ENV === 'development'
      }
    };
  }

  private async getServicesInfo(): Promise<ServiceInfo[]> {
    const services = [
      {
        name: 'api-gateway',
        version: '1.0.0',
        port: 3000,
        healthCheckUrl: 'http://localhost:3000/health'
      },
      {
        name: 'agent-engine',
        version: '1.0.0',
        port: 3001,
        healthCheckUrl: 'http://localhost:3001/health'
      },
      {
        name: 'rag-engine',
        version: '1.0.0',
        port: 3002,
        healthCheckUrl: 'http://localhost:3002/health'
      },
      {
        name: 'vector-db',
        version: '1.0.0',
        port: 6333,
        healthCheckUrl: 'http://localhost:6333/health'
      },
      {
        name: 'model-hosting',
        version: '1.0.0',
        port: 3004,
        healthCheckUrl: 'http://localhost:3004/health'
      },
      {
        name: 'billing',
        version: '1.0.0',
        port: 3005,
        healthCheckUrl: 'http://localhost:3005/health'
      },
      {
        name: 'safety-moderation',
        version: '1.0.0',
        port: 3006,
        healthCheckUrl: 'http://localhost:3006/health'
      },
      {
        name: 'observability',
        version: '1.0.0',
        port: 3007,
        healthCheckUrl: 'http://localhost:3007/health'
      },
      {
        name: 'web-dashboard',
        version: '1.0.0',
        port: 3003,
        healthCheckUrl: 'http://localhost:3003/health'
      }
    ];

    const serviceInfos: ServiceInfo[] = [];

    for (const service of services) {
      try {
        const healthData = await this.redis.getCachedMonitoringData(service.name);
        
        if (healthData) {
          serviceInfos.push({
            name: service.name,
            status: this.determineServiceStatus(healthData),
            version: service.version,
            port: service.port,
            healthCheckUrl: service.healthCheckUrl,
            uptime: healthData.application?.uptime || 0,
            lastHealthCheck: healthData.timestamp,
            responseTime: healthData.application?.responseTime || 0,
            errorRate: healthData.application?.errorRate || 0,
            resourceUsage: {
              cpu: healthData.cpu?.usage || 0,
              memory: healthData.memory?.usage || 0,
              disk: healthData.disk?.usage || 0,
              network: {
                bytesIn: healthData.network?.bytesIn || 0,
                bytesOut: healthData.network?.bytesOut || 0,
                connections: healthData.network?.connections || 0
              }
            },
            dependencies: this.getServiceDependencies(service.name),
            metadata: {}
          });
        } else {
          serviceInfos.push({
            name: service.name,
            status: 'unknown',
            version: service.version,
            port: service.port,
            healthCheckUrl: service.healthCheckUrl,
            uptime: 0,
            lastHealthCheck: new Date(),
            responseTime: 0,
            errorRate: 0,
            resourceUsage: {
              cpu: 0,
              memory: 0,
              disk: 0,
              network: {
                bytesIn: 0,
                bytesOut: 0,
                connections: 0
              }
            },
            dependencies: this.getServiceDependencies(service.name),
            metadata: {}
          });
        }
      } catch (error) {
        this.logger.warn('Failed to get service info', {
          serviceName: service.name,
          error: error instanceof Error ? error.message : error
        });
        
        serviceInfos.push({
          name: service.name,
          status: 'down',
          version: service.version,
          port: service.port,
          healthCheckUrl: service.healthCheckUrl,
          uptime: 0,
          lastHealthCheck: new Date(),
          responseTime: 0,
          errorRate: 0,
          resourceUsage: {
            cpu: 0,
            memory: 0,
            disk: 0,
            network: {
              bytesIn: 0,
              bytesOut: 0,
              connections: 0
            }
          },
          dependencies: this.getServiceDependencies(service.name),
          metadata: {}
        });
      }
    }

    return serviceInfos;
  }

  private determineServiceStatus(healthData: any): 'healthy' | 'degraded' | 'down' | 'unknown' {
    if (!healthData) return 'unknown';
    
    const cpu = healthData.cpu?.usage || 0;
    const memory = healthData.memory?.usage || 0;
    const responseTime = healthData.application?.responseTime || 0;
    const errorRate = healthData.application?.errorRate || 0;

    if (cpu > 90 || memory > 95 || responseTime > 5000 || errorRate > 15) {
      return 'down';
    } else if (cpu > 70 || memory > 80 || responseTime > 1000 || errorRate > 5) {
      return 'degraded';
    } else {
      return 'healthy';
    }
  }

  private getServiceDependencies(serviceName: string): string[] {
    const dependencies: Record<string, string[]> = {
      'api-gateway': ['database', 'redis'],
      'agent-engine': ['model-hosting', 'vector-db'],
      'rag-engine': ['vector-db', 'database'],
      'vector-db': [],
      'model-hosting': [],
      'billing': ['database'],
      'safety-moderation': [],
      'observability': ['database', 'redis', 'jaeger', 'elasticsearch'],
      'web-dashboard': ['database', 'redis']
    };

    return dependencies[serviceName] || [];
  }

  private async getDatabaseInfo(): Promise<DatabaseInfo> {
    try {
      const health = await this.database.testConnection();
      
      // In a real implementation, you would query actual database statistics
      return {
        type: 'PostgreSQL',
        version: '14.0',
        status: health ? 'healthy' : 'down',
        connections: {
          active: 10,
          idle: 5,
          total: 15,
          max: 20
        },
        performance: {
          avgQueryTime: 45,
          slowQueries: 2,
          cacheHitRate: 95.5
        },
        storage: {
          used: 2.5 * 1024 * 1024 * 1024, // 2.5 GB
          available: 47.5 * 1024 * 1024 * 1024, // 47.5 GB
          total: 50 * 1024 * 1024 * 1024 // 50 GB
        }
      };
    } catch (error) {
      return {
        type: 'PostgreSQL',
        version: '14.0',
        status: 'down',
        connections: {
          active: 0,
          idle: 0,
          total: 0,
          max: 20
        },
        performance: {
          avgQueryTime: 0,
          slowQueries: 0,
          cacheHitRate: 0
        },
        storage: {
          used: 0,
          available: 0,
          total: 50 * 1024 * 1024 * 1024
        }
      };
    }
  }

  private async getRedisInfo(): Promise<RedisInfo> {
    try {
      const health = await this.redis.healthCheck();
      
      return {
        version: '7.0',
        status: health.status === 'healthy' ? 'healthy' : 'down',
        connections: {
          connected: 5,
          total: 10
        },
        memory: {
          used: 128 * 1024 * 1024, // 128 MB
          peak: 256 * 1024 * 1024, // 256 MB
          total: 512 * 1024 * 1024 // 512 MB
        },
        performance: {
          opsPerSecond: 1000,
          hitRate: 98.5
        }
      };
    } catch (error) {
      return {
        version: '7.0',
        status: 'down',
        connections: {
          connected: 0,
          total: 10
        },
        memory: {
          used: 0,
          peak: 0,
          total: 512 * 1024 * 1024
        },
        performance: {
          opsPerSecond: 0,
          hitRate: 0
        }
      };
    }
  }

  private async getHealthStatus(): Promise<HealthStatus> {
    try {
      const issues: HealthIssue[] = [];
      let score = 100;

      // Check database health
      try {
        await this.database.testConnection();
      } catch (error) {
        issues.push({
          id: uuidv4(),
          severity: 'critical',
          component: 'database',
          message: 'Database connection failed',
          suggestion: 'Check database server status and connectivity',
          detectedAt: new Date()
        });
        score -= 30;
      }

      // Check Redis health
      try {
        await this.redis.healthCheck();
      } catch (error) {
        issues.push({
          id: uuidv4(),
          severity: 'high',
          component: 'redis',
          message: 'Redis connection failed',
          suggestion: 'Check Redis server status and connectivity',
          detectedAt: new Date()
        });
        score -= 20;
      }

      // Check memory usage
      const memUsage = process.memoryUsage();
      const memUsagePercent = (memUsage.heapUsed / memUsage.heapTotal) * 100;
      
      if (memUsagePercent > 90) {
        issues.push({
          id: uuidv4(),
          severity: 'high',
          component: 'memory',
          message: `High memory usage: ${memUsagePercent.toFixed(1)}%`,
          suggestion: 'Consider restarting the service or optimizing memory usage',
          detectedAt: new Date()
        });
        score -= 15;
      }

      const overall = score >= 90 ? 'healthy' : score >= 70 ? 'degraded' : 'critical';

      return {
        overall,
        score: Math.max(0, score),
        issues,
        recommendations: this.generateRecommendations(issues, score)
      };
    } catch (error) {
      this.logger.error('Failed to get health status', error);
      
      return {
        overall: 'critical',
        score: 0,
        issues: [{
          id: uuidv4(),
          severity: 'critical',
          component: 'system',
          message: 'Health check failed',
          suggestion: 'Check system logs for details',
          detectedAt: new Date()
        }],
        recommendations: ['Perform manual system inspection']
      };
    }
  }

  private generateRecommendations(issues: HealthIssue[], score: number): string[] {
    const recommendations: string[] = [];

    if (score < 100) {
      recommendations.push('Address identified health issues to improve system reliability');
    }

    if (issues.some(issue => issue.severity === 'critical')) {
      recommendations.push('Immediately address critical issues to prevent service disruption');
    }

    if (issues.some(issue => issue.component === 'database')) {
      recommendations.push('Review database performance and consider optimization');
    }

    if (issues.some(issue => issue.component === 'memory')) {
      recommendations.push('Monitor memory usage patterns and optimize memory allocation');
    }

    return recommendations;
  }

  private async getPerformanceMetrics(): Promise<PerformanceMetrics> {
    const memUsage = process.memoryUsage();
    const cpuUsage = process.cpuUsage();

    return {
      cpu: {
        usage: this.calculateCpuUsage(cpuUsage),
        loadAverage: [1.2, 1.5, 1.8], // Mock data
        processes: 150
      },
      memory: {
        used: memUsage.heapUsed,
        total: memUsage.heapTotal,
        available: 8 * 1024 * 1024 * 1024 - memUsage.heapUsed, // Mock 8GB total
        usage: (memUsage.heapUsed / memUsage.heapTotal) * 100
      },
      disk: {
        used: 25 * 1024 * 1024 * 1024, // Mock 25GB
        total: 100 * 1024 * 1024 * 1024, // Mock 100GB
        available: 75 * 1024 * 1024 * 1024,
        usage: 25,
        ioStats: {
          readBytes: 1024 * 1024 * 1024, // 1GB
          writeBytes: 512 * 1024 * 1024, // 512MB
          readOps: 1000,
          writeOps: 500
        }
      },
      network: {
        bytesIn: 100 * 1024 * 1024, // 100MB
        bytesOut: 150 * 1024 * 1024, // 150MB
        packetsIn: 50000,
        packetsOut: 75000,
        errors: 5
      },
      requests: {
        total: 10000,
        success: 9800,
        errors: 200,
        rate: 100, // requests per second
        avgResponseTime: 150
      }
    };
  }

  private calculateCpuUsage(cpuUsage: any): number {
    // This is a simplified calculation
    // In a real implementation, you would compare with previous readings
    return Math.random() * 50 + 10; // Mock 10-60% usage
  }

  private async getSecurityStatus(): Promise<SecurityStatus> {
    // Mock security data - in a real implementation, this would check:
    // - Security vulnerabilities
    // - Recent security events
    // - Security policy compliance
    // - Authentication/authorization logs
    
    return {
      overall: 'secure',
      score: 95,
      vulnerabilities: [],
      recentActivity: [
        {
          id: uuidv4(),
          type: 'login',
          severity: 'low',
          userId: 'user_123',
          ipAddress: '192.168.1.100',
          userAgent: 'Mozilla/5.0...',
          description: 'Successful user login',
          timestamp: new Date(Date.now() - 5 * 60 * 1000),
          resolved: true
        }
      ],
      policies: [
        {
          id: uuidv4(),
          name: 'Strong Password Policy',
          type: 'authentication',
          enabled: true,
          configuration: {
            minLength: 12,
            requireSpecialChars: true,
            requireNumbers: true
          },
          lastEvaluated: new Date(),
          compliance: {
            level: 'compliant',
            score: 100,
            issues: [],
            lastAssessment: new Date()
          }
        }
      ]
    };
  }

  private async performHealthCheck(): Promise<void> {
    try {
      const healthStatus = await this.getHealthStatus();
      
      // Broadcast health status updates
      await this.socketService.broadcast('system_health_update', healthStatus);
      await this.socketService.broadcastToRoom('admin_room', 'health_check', healthStatus);
      
      this.logger.debug('Health check completed', {
        status: healthStatus.overall,
        score: healthStatus.score,
        issues: healthStatus.issues.length
      });
    } catch (error) {
      this.logger.error('Health check failed', error);
    }
  }

  public async getAuditLogs(filters?: {
    userId?: string;
    action?: string;
    dateFrom?: Date;
    dateTo?: Date;
    limit?: number;
  }): Promise<any[]> {
    try {
      return await this.database.getAuditLog(filters);
    } catch (error) {
      this.logger.error('Failed to get audit logs', {
        filters,
        error: error instanceof Error ? error.message : error
      });
      throw error;
    }
  }

  public async createAuditLog(logData: {
    userId: string;
    action: string;
    resourceType: string;
    resourceId: string;
    details: any;
    ipAddress?: string;
    userAgent?: string;
  }): Promise<any> {
    try {
      return await this.database.createAuditLog({
        id: uuidv4(),
        ...logData
      });
    } catch (error) {
      this.logger.error('Failed to create audit log', {
        logData,
        error: error instanceof Error ? error.message : error
      });
      throw error;
    }
  }

  public stop(): void {
    this.logger.info('System service stopped');
  }
}