import { DatabaseService } from './database';
import { RedisService } from './redis';
import { SocketService } from './socket';
import { Logger } from '../utils/logger';
import { v4 as uuidv4 } from 'uuid';
import axios from 'axios';

export interface MonitoringData {
  serviceName: string;
  timestamp: Date;
  cpu: CPUMetrics;
  memory: MemoryMetrics;
  disk: DiskMetrics;
  network: NetworkMetrics;
  application: ApplicationMetrics;
}

export interface CPUMetrics {
  usage: number; // percentage
  loadAverage: number[];
  processes: number;
  threads: number;
}

export interface MemoryMetrics {
  total: number;
  used: number;
  free: number;
  usage: number; // percentage
  swapTotal: number;
  swapUsed: number;
}

export interface DiskMetrics {
  total: number;
  used: number;
  free: number;
  usage: number; // percentage
  ioRead: number;
  ioWrite: number;
}

export interface NetworkMetrics {
  bytesIn: number;
  bytesOut: number;
  packetsIn: number;
  packetsOut: number;
  errorsIn: number;
  errorsOut: number;
  connections: number;
}

export interface ApplicationMetrics {
  uptime: number;
  requestRate: number;
  errorRate: number;
  responseTime: number;
  activeConnections: number;
  queueSize: number;
  memoryUsage: number;
}

export interface PerformanceAlert {
  id: string;
  serviceName: string;
  metricType: 'cpu' | 'memory' | 'disk' | 'network' | 'application';
  threshold: number;
  currentValue: number;
  severity: 'low' | 'medium' | 'high' | 'critical';
  message: string;
  triggeredAt: Date;
  resolvedAt?: Date;
  status: 'open' | 'resolved' | 'acknowledged';
}

export interface DashboardMetrics {
  totalServices: number;
  healthyServices: number;
  degradedServices: number;
  downServices: number;
  averageResponseTime: number;
  totalRequestsPerSecond: number;
  totalErrorsPerSecond: number;
  systemUptime: number;
  recentAlerts: PerformanceAlert[];
  serviceMetrics: Record<string, ServiceMetricsSummary>;
}

export interface ServiceMetricsSummary {
  serviceName: string;
  status: 'healthy' | 'degraded' | 'down';
  responseTime: number;
  cpuUsage: number;
  memoryUsage: number;
  requestRate: number;
  errorRate: number;
  uptime: number;
  lastCheck: Date;
}

export class MonitoringService {
  private static instance: MonitoringService;
  private database: DatabaseService;
  private redis: RedisService;
  private socketService: SocketService;
  private logger: Logger;
  private monitoringInterval: NodeJS.Timeout | null = null;
  private alertThresholds = {
    cpu: { warning: 70, critical: 90 },
    memory: { warning: 80, critical: 95 },
    disk: { warning: 85, critical: 95 },
    network: { warning: 1000000, critical: 5000000 }, // bytes/sec
    responseTime: { warning: 1000, critical: 5000 }, // ms
    errorRate: { warning: 5, critical: 15 } // percentage
  };

  private constructor() {
    this.database = DatabaseService.getInstance();
    this.redis = RedisService.getInstance();
    this.socketService = SocketService.getInstance();
    this.logger = new Logger('MonitoringService');
  }

  public static getInstance(): MonitoringService {
    if (!MonitoringService.instance) {
      MonitoringService.instance = new MonitoringService();
    }
    return MonitoringService.instance;
  }

  public async initialize(): Promise<void> {
    try {
      // Start continuous monitoring
      this.startContinuousMonitoring();
      
      this.logger.info('Monitoring service initialized');
    } catch (error) {
      this.logger.error('Failed to initialize monitoring service', error);
      throw error;
    }
  }

  private startContinuousMonitoring(): void {
    // Monitor every 10 seconds
    this.monitoringInterval = setInterval(async () => {
      try {
        await this.collectAllServicesMetrics();
        await this.checkPerformanceAlerts();
        await this.updateDashboardMetrics();
      } catch (error) {
        this.logger.error('Continuous monitoring error', error);
      }
    }, 10000);

    this.logger.info('Continuous monitoring started');
  }

  private async collectAllServicesMetrics(): Promise<void> {
    const services = [
      'api-gateway',
      'agent-engine',
      'rag-engine', 
      'vector-db',
      'model-hosting',
      'billing',
      'safety-moderation',
      'observability'
    ];

    for (const serviceName of services) {
      try {
        const metrics = await this.collectServiceMetrics(serviceName);
        await this.storeMetrics(serviceName, metrics);
        await this.broadcastMetrics(serviceName, metrics);
      } catch (error) {
        this.logger.error('Failed to collect metrics for service', {
          serviceName,
          error: error instanceof Error ? error.message : error
        });
      }
    }
  }

  private async collectServiceMetrics(serviceName: string): Promise<MonitoringData> {
    // In a real implementation, this would collect actual system metrics
    // For now, we'll generate realistic mock data

    const timestamp = new Date();
    
    // Simulate realistic metrics with some variation
    const baseLoad = this.getServiceBaseLoad(serviceName);
    
    return {
      serviceName,
      timestamp,
      cpu: {
        usage: Math.min(100, baseLoad.cpu + (Math.random() - 0.5) * 20),
        loadAverage: [
          baseLoad.loadAvg + (Math.random() - 0.5) * 2,
          baseLoad.loadAvg + (Math.random() - 0.5) * 2,
          baseLoad.loadAvg + (Math.random() - 0.5) * 2
        ],
        processes: Math.floor(baseLoad.processes + (Math.random() - 0.5) * 10),
        threads: Math.floor(baseLoad.threads + (Math.random() - 0.5) * 20)
      },
      memory: {
        total: 8 * 1024 * 1024 * 1024, // 8GB
        used: Math.floor((baseLoad.memory + (Math.random() - 0.5) * 30) * 0.01 * 8 * 1024 * 1024 * 1024),
        free: 0, // Will be calculated
        usage: Math.min(100, baseLoad.memory + (Math.random() - 0.5) * 20),
        swapTotal: 4 * 1024 * 1024 * 1024, // 4GB
        swapUsed: Math.floor((Math.random() * 10) * 0.01 * 4 * 1024 * 1024 * 1024)
      },
      disk: {
        total: 100 * 1024 * 1024 * 1024, // 100GB
        used: Math.floor((baseLoad.disk + (Math.random() - 0.5) * 10) * 0.01 * 100 * 1024 * 1024 * 1024),
        free: 0, // Will be calculated
        usage: Math.min(100, baseLoad.disk + (Math.random() - 0.5) * 10),
        ioRead: Math.floor(baseLoad.ioRead + (Math.random() - 0.5) * baseLoad.ioRead * 0.5),
        ioWrite: Math.floor(baseLoad.ioWrite + (Math.random() - 0.5) * baseLoad.ioWrite * 0.5)
      },
      network: {
        bytesIn: Math.floor(baseLoad.networkIn + (Math.random() - 0.5) * baseLoad.networkIn * 0.8),
        bytesOut: Math.floor(baseLoad.networkOut + (Math.random() - 0.5) * baseLoad.networkOut * 0.8),
        packetsIn: Math.floor(baseLoad.packetsIn + (Math.random() - 0.5) * baseLoad.packetsIn * 0.8),
        packetsOut: Math.floor(baseLoad.packetsOut + (Math.random() - 0.5) * baseLoad.packetsOut * 0.8),
        errorsIn: Math.floor(Math.random() * 10),
        errorsOut: Math.floor(Math.random() * 10),
        connections: Math.floor(baseLoad.connections + (Math.random() - 0.5) * 20)
      },
      application: {
        uptime: baseLoad.uptime + Math.floor(Math.random() * 3600), // Add some seconds
        requestRate: Math.max(0, baseLoad.requestRate + (Math.random() - 0.5) * baseLoad.requestRate * 0.6),
        errorRate: Math.max(0, Math.min(100, baseLoad.errorRate + (Math.random() - 0.5) * 5)),
        responseTime: Math.max(0, baseLoad.responseTime + (Math.random() - 0.5) * baseLoad.responseTime * 0.8),
        activeConnections: Math.floor(baseLoad.activeConnections + (Math.random() - 0.5) * 20),
        queueSize: Math.floor(baseLoad.queueSize + (Math.random() - 0.5) * 10),
        memoryUsage: Math.min(100, baseLoad.memory + (Math.random() - 0.5) * 20)
      }
    };
  }

  private getServiceBaseLoad(serviceName: string): any {
    const baseLoads: Record<string, any> = {
      'api-gateway': {
        cpu: 25,
        memory: 30,
        disk: 15,
        loadAvg: 1.5,
        processes: 5,
        threads: 20,
        ioRead: 1024,
        ioWrite: 2048,
        networkIn: 1024000,
        networkOut: 1024000,
        packetsIn: 1000,
        packetsOut: 1000,
        connections: 50,
        uptime: 86400 * 7, // 7 days
        requestRate: 500,
        errorRate: 2,
        responseTime: 150,
        activeConnections: 25,
        queueSize: 5
      },
      'agent-engine': {
        cpu: 40,
        memory: 60,
        disk: 20,
        loadAvg: 2.0,
        processes: 3,
        threads: 12,
        ioRead: 512,
        ioWrite: 1024,
        networkIn: 512000,
        networkOut: 512000,
        packetsIn: 500,
        packetsOut: 500,
        connections: 15,
        uptime: 86400 * 5, // 5 days
        requestRate: 50,
        errorRate: 1,
        responseTime: 2000,
        activeConnections: 8,
        queueSize: 2
      },
      'rag-engine': {
        cpu: 35,
        memory: 50,
        disk: 25,
        loadAvg: 1.8,
        processes: 2,
        threads: 8,
        ioRead: 2048,
        ioWrite: 1024,
        networkIn: 256000,
        networkOut: 256000,
        packetsIn: 250,
        packetsOut: 250,
        connections: 10,
        uptime: 86400 * 6, // 6 days
        requestRate: 25,
        errorRate: 0.5,
        responseTime: 3000,
        activeConnections: 5,
        queueSize: 1
      },
      'vector-db': {
        cpu: 20,
        memory: 40,
        disk: 30,
        loadAvg: 1.2,
        processes: 1,
        threads: 4,
        ioRead: 4096,
        ioWrite: 2048,
        networkIn: 128000,
        networkOut: 128000,
        packetsIn: 100,
        packetsOut: 100,
        connections: 8,
        uptime: 86400 * 10, // 10 days
        requestRate: 100,
        errorRate: 0.1,
        responseTime: 50,
        activeConnections: 3,
        queueSize: 0
      },
      'model-hosting': {
        cpu: 60,
        memory: 80,
        disk: 40,
        loadAvg: 3.0,
        processes: 2,
        threads: 16,
        ioRead: 512,
        ioWrite: 256,
        networkIn: 768000,
        networkOut: 768000,
        packetsIn: 300,
        packetsOut: 300,
        connections: 12,
        uptime: 86400 * 3, // 3 days
        requestRate: 20,
        errorRate: 3,
        responseTime: 5000,
        activeConnections: 6,
        queueSize: 3
      },
      'billing': {
        cpu: 15,
        memory: 25,
        disk: 10,
        loadAvg: 1.0,
        processes: 2,
        threads: 6,
        ioRead: 256,
        ioWrite: 512,
        networkIn: 64000,
        networkOut: 64000,
        packetsIn: 50,
        packetsOut: 50,
        connections: 5,
        uptime: 86400 * 8, // 8 days
        requestRate: 10,
        errorRate: 0.5,
        responseTime: 100,
        activeConnections: 2,
        queueSize: 0
      },
      'safety-moderation': {
        cpu: 30,
        memory: 45,
        disk: 18,
        loadAvg: 1.6,
        processes: 2,
        threads: 10,
        ioRead: 384,
        ioWrite: 768,
        networkIn: 384000,
        networkOut: 384000,
        packetsIn: 200,
        packetsOut: 200,
        connections: 8,
        uptime: 86400 * 4, // 4 days
        requestRate: 75,
        errorRate: 1.5,
        responseTime: 800,
        activeConnections: 4,
        queueSize: 1
      },
      'observability': {
        cpu: 25,
        memory: 35,
        disk: 35,
        loadAvg: 1.4,
        processes: 3,
        threads: 12,
        ioRead: 8192,
        ioWrite: 4096,
        networkIn: 896000,
        networkOut: 896000,
        packetsIn: 800,
        packetsOut: 800,
        connections: 20,
        uptime: 86400 * 2, // 2 days
        requestRate: 200,
        errorRate: 0.8,
        responseTime: 300,
        activeConnections: 10,
        queueSize: 2
      }
    };

    return baseLoads[serviceName] || baseLoads['api-gateway'];
  }

  private async storeMetrics(serviceName: string, metrics: MonitoringData): Promise<void> {
    try {
      // Store in Redis for real-time access
      await this.redis.cacheMonitoringData(serviceName, metrics, 300); // 5 minutes

      // Store in database for historical analysis
      await this.database.query(
        `INSERT INTO service_metrics (
          id, service_name, metrics_data, timestamp, created_at
        ) VALUES ($1, $2, $3, $4, NOW())`,
        [
          uuidv4(),
          serviceName,
          JSON.stringify(metrics),
          metrics.timestamp
        ]
      );

      this.logger.debug('Metrics stored', {
        serviceName,
        timestamp: metrics.timestamp
      });
    } catch (error) {
      this.logger.error('Failed to store metrics', {
        serviceName,
        error: error instanceof Error ? error.message : error
      });
    }
  }

  private async broadcastMetrics(serviceName: string, metrics: MonitoringData): Promise<void> {
    try {
      // Broadcast to connected dashboard clients
      await this.socketService.broadcast('metrics_update', {
        serviceName,
        metrics
      });

      // Broadcast to admin room for real-time updates
      await this.socketService.broadcastToRoom('admin_room', 'service_metrics', {
        serviceName,
        metrics
      });
    } catch (error) {
      this.logger.error('Failed to broadcast metrics', {
        serviceName,
        error: error instanceof Error ? error.message : error
      });
    }
  }

  private async checkPerformanceAlerts(): Promise<void> {
    try {
      const services = [
        'api-gateway',
        'agent-engine',
        'rag-engine',
        'vector-db',
        'model-hosting',
        'billing',
        'safety-moderation',
        'observability'
      ];

      for (const serviceName of services) {
        const metrics = await this.redis.getCachedMonitoringData(serviceName);
        
        if (metrics) {
          await this.evaluateAlertConditions(serviceName, metrics);
        }
      }
    } catch (error) {
      this.logger.error('Failed to check performance alerts', error);
    }
  }

  private async evaluateAlertConditions(serviceName: string, metrics: MonitoringData): Promise<void> {
    const alerts: PerformanceAlert[] = [];

    // CPU Usage Alert
    if (metrics.cpu.usage > this.alertThresholds.cpu.critical) {
      alerts.push({
        id: uuidv4(),
        serviceName,
        metricType: 'cpu',
        threshold: this.alertThresholds.cpu.critical,
        currentValue: metrics.cpu.usage,
        severity: 'critical',
        message: `CPU usage critical: ${metrics.cpu.usage.toFixed(1)}%`,
        triggeredAt: new Date(),
        status: 'open'
      });
    } else if (metrics.cpu.usage > this.alertThresholds.cpu.warning) {
      alerts.push({
        id: uuidv4(),
        serviceName,
        metricType: 'cpu',
        threshold: this.alertThresholds.cpu.warning,
        currentValue: metrics.cpu.usage,
        severity: 'medium',
        message: `CPU usage high: ${metrics.cpu.usage.toFixed(1)}%`,
        triggeredAt: new Date(),
        status: 'open'
      });
    }

    // Memory Usage Alert
    if (metrics.memory.usage > this.alertThresholds.memory.critical) {
      alerts.push({
        id: uuidv4(),
        serviceName,
        metricType: 'memory',
        threshold: this.alertThresholds.memory.critical,
        currentValue: metrics.memory.usage,
        severity: 'critical',
        message: `Memory usage critical: ${metrics.memory.usage.toFixed(1)}%`,
        triggeredAt: new Date(),
        status: 'open'
      });
    } else if (metrics.memory.usage > this.alertThresholds.memory.warning) {
      alerts.push({
        id: uuidv4(),
        serviceName,
        metricType: 'memory',
        threshold: this.alertThresholds.memory.warning,
        currentValue: metrics.memory.usage,
        severity: 'medium',
        message: `Memory usage high: ${metrics.memory.usage.toFixed(1)}%`,
        triggeredAt: new Date(),
        status: 'open'
      });
    }

    // Disk Usage Alert
    if (metrics.disk.usage > this.alertThresholds.disk.critical) {
      alerts.push({
        id: uuidv4(),
        serviceName,
        metricType: 'disk',
        threshold: this.alertThresholds.disk.critical,
        currentValue: metrics.disk.usage,
        severity: 'critical',
        message: `Disk usage critical: ${metrics.disk.usage.toFixed(1)}%`,
        triggeredAt: new Date(),
        status: 'open'
      });
    } else if (metrics.disk.usage > this.alertThresholds.disk.warning) {
      alerts.push({
        id: uuidv4(),
        serviceName,
        metricType: 'disk',
        threshold: this.alertThresholds.disk.warning,
        currentValue: metrics.disk.usage,
        severity: 'medium',
        message: `Disk usage high: ${metrics.disk.usage.toFixed(1)}%`,
        triggeredAt: new Date(),
        status: 'open'
      });
    }

    // Response Time Alert
    if (metrics.application.responseTime > this.alertThresholds.responseTime.critical) {
      alerts.push({
        id: uuidv4(),
        serviceName,
        metricType: 'application',
        threshold: this.alertThresholds.responseTime.critical,
        currentValue: metrics.application.responseTime,
        severity: 'critical',
        message: `Response time critical: ${metrics.application.responseTime.toFixed(0)}ms`,
        triggeredAt: new Date(),
        status: 'open'
      });
    } else if (metrics.application.responseTime > this.alertThresholds.responseTime.warning) {
      alerts.push({
        id: uuidv4(),
        serviceName,
        metricType: 'application',
        threshold: this.alertThresholds.responseTime.warning,
        currentValue: metrics.application.responseTime,
        severity: 'medium',
        message: `Response time high: ${metrics.application.responseTime.toFixed(0)}ms`,
        triggeredAt: new Date(),
        status: 'open'
      });
    }

    // Error Rate Alert
    if (metrics.application.errorRate > this.alertThresholds.errorRate.critical) {
      alerts.push({
        id: uuidv4(),
        serviceName,
        metricType: 'application',
        threshold: this.alertThresholds.errorRate.critical,
        currentValue: metrics.application.errorRate,
        severity: 'critical',
        message: `Error rate critical: ${metrics.application.errorRate.toFixed(1)}%`,
        triggeredAt: new Date(),
        status: 'open'
      });
    } else if (metrics.application.errorRate > this.alertThresholds.errorRate.warning) {
      alerts.push({
        id: uuidv4(),
        serviceName,
        metricType: 'application',
        threshold: this.alertThresholds.errorRate.warning,
        currentValue: metrics.application.errorRate,
        severity: 'medium',
        message: `Error rate high: ${metrics.application.errorRate.toFixed(1)}%`,
        triggeredAt: new Date(),
        status: 'open'
      });
    }

    // Store and broadcast alerts
    for (const alert of alerts) {
      await this.storeAlert(alert);
      await this.broadcastAlert(alert);
    }
  }

  private async storeAlert(alert: PerformanceAlert): Promise<void> {
    try {
      await this.database.createAlert({
        id: alert.id,
        serviceName: alert.serviceName,
        alertType: alert.metricType,
        severity: alert.severity,
        title: `Performance Alert: ${alert.serviceName}`,
        message: alert.message,
        status: alert.status,
        triggeredAt: alert.triggeredAt
      });
    } catch (error) {
      this.logger.error('Failed to store alert', {
        alertId: alert.id,
        error: error instanceof Error ? error.message : error
      });
    }
  }

  private async broadcastAlert(alert: PerformanceAlert): Promise<void> {
    try {
      await this.socketService.broadcast('performance_alert', alert);
      await this.socketService.broadcastToRoom('admin_room', 'alert_triggered', alert);
    } catch (error) {
      this.logger.error('Failed to broadcast alert', {
        alertId: alert.id,
        error: error instanceof Error ? error.message : error
      });
    }
  }

  private async updateDashboardMetrics(): Promise<void> {
    try {
      const dashboardMetrics = await this.getDashboardMetrics();
      
      // Cache dashboard metrics
      await this.redis.cacheMonitoringData('dashboard', dashboardMetrics, 60); // 1 minute
      
      // Broadcast to connected clients
      await this.socketService.broadcast('dashboard_update', dashboardMetrics);
    } catch (error) {
      this.logger.error('Failed to update dashboard metrics', error);
    }
  }

  public async getDashboardMetrics(): Promise<DashboardMetrics> {
    try {
      const services = [
        'api-gateway', 'agent-engine', 'rag-engine', 'vector-db',
        'model-hosting', 'billing', 'safety-moderation', 'observability'
      ];

      const serviceMetrics: Record<string, ServiceMetricsSummary> = {};
      let totalResponseTime = 0;
      let totalRequestRate = 0;
      let totalErrorRate = 0;

      for (const serviceName of services) {
        const metrics = await this.redis.getCachedMonitoringData(serviceName);
        
        if (metrics) {
          const responseTime = metrics.application.responseTime;
          const requestRate = metrics.application.requestRate;
          const errorRate = metrics.application.errorRate;

          totalResponseTime += responseTime;
          totalRequestRate += requestRate;
          totalErrorRate += errorRate;

          // Determine service status
          let status: 'healthy' | 'degraded' | 'down' = 'healthy';
          
          if (metrics.cpu.usage > 90 || metrics.memory.usage > 95 || 
              metrics.application.responseTime > 5000 || metrics.application.errorRate > 15) {
            status = 'down';
          } else if (metrics.cpu.usage > 70 || metrics.memory.usage > 80 || 
                     metrics.application.responseTime > 1000 || metrics.application.errorRate > 5) {
            status = 'degraded';
          }

          serviceMetrics[serviceName] = {
            serviceName,
            status,
            responseTime,
            cpuUsage: metrics.cpu.usage,
            memoryUsage: metrics.memory.usage,
            requestRate,
            errorRate,
            uptime: metrics.application.uptime,
            lastCheck: metrics.timestamp
          };
        }
      }

      // Calculate summary metrics
      const healthyServices = Object.values(serviceMetrics).filter(m => m.status === 'healthy').length;
      const degradedServices = Object.values(serviceMetrics).filter(m => m.status === 'degraded').length;
      const downServices = Object.values(serviceMetrics).filter(m => m.status === 'down').length;

      // Get recent alerts
      const recentAlerts = await this.database.getAlerts({
        status: 'open',
        dateFrom: new Date(Date.now() - 24 * 60 * 60 * 1000) // Last 24 hours
      });

      return {
        totalServices: services.length,
        healthyServices,
        degradedServices,
        downServices,
        averageResponseTime: services.length > 0 ? totalResponseTime / services.length : 0,
        totalRequestsPerSecond: totalRequestRate,
        totalErrorsPerSecond: totalErrorRate,
        systemUptime: Math.min(...Object.values(serviceMetrics).map(m => m.uptime)) || 0,
        recentAlerts: recentAlerts.map(alert => ({
          id: alert.id,
          serviceName: alert.service_name,
          metricType: alert.alert_type,
          threshold: 0,
          currentValue: 0,
          severity: alert.severity,
          message: alert.message,
          triggeredAt: alert.triggered_at,
          resolvedAt: alert.resolved_at,
          status: alert.status
        })),
        serviceMetrics
      };
    } catch (error) {
      this.logger.error('Failed to get dashboard metrics', error);
      throw error;
    }
  }

  public async getServiceMetricsHistory(serviceName: string, hours: number = 24): Promise<MonitoringData[]> {
    try {
      const query = `
        SELECT metrics_data, timestamp 
        FROM service_metrics 
        WHERE service_name = $1 
          AND timestamp >= NOW() - INTERVAL '${hours} hours'
        ORDER BY timestamp DESC
      `;

      const result = await this.database.query(query, [serviceName]);
      
      return result.rows.map(row => ({
        ...JSON.parse(row.metrics_data),
        timestamp: row.timestamp
      }));
    } catch (error) {
      this.logger.error('Failed to get service metrics history', {
        serviceName,
        hours,
        error: error instanceof Error ? error.message : error
      });
      throw error;
    }
  }

  public stop(): void {
    if (this.monitoringInterval) {
      clearInterval(this.monitoringInterval);
      this.monitoringInterval = null;
      this.logger.info('Monitoring service stopped');
    }
  }
}