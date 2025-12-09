import { Registry, Counter, Histogram, Gauge, collectDefaultMetrics } from 'prom-client';
import { RedisService } from './redis';
import { Job, Pipeline, JobLog } from './database';

export interface SystemMetrics {
  timestamp: Date;
  cpu: {
    usage: number;
    loadAverage: number[];
  };
  memory: {
    used: number;
    total: number;
    percentage: number;
  };
  disk: {
    used: number;
    total: number;
    percentage: number;
  };
  network: {
    bytesIn: number;
    bytesOut: number;
    connections: number;
  };
  containers: {
    running: number;
    total: number;
    cpuUsage: number;
    memoryUsage: number;
  };
}

export interface PipelineMetrics {
  pipelineId: string;
  name: string;
  totalRuns: number;
  successRate: number;
  averageDuration: number;
  failureRate: number;
  deploymentsPerDay: number;
  mttr: number; // Mean Time To Recovery
  changeFailureRate: number;
  leadTime: number;
}

export interface JobMetrics {
  jobId: string;
  pipelineId: string;
  status: string;
  duration: number;
  queueTime: number;
  executionTime: number;
  testResults?: {
    total: number;
    passed: number;
    failed: number;
    coverage: number;
  };
  artifacts: {
    count: number;
    totalSize: number;
  };
}

export interface AlertConfig {
  id: string;
  name: string;
  condition: string;
  threshold: number;
  duration: number;
  severity: 'critical' | 'info' | 'warning';
  channels: string[];
  enabled: boolean;
}

export class MonitoringService {
  private prometheus: Registry;
  private redis: RedisService;
  
  // Prometheus metrics
  private jobCounter: Counter<string>;
  private jobDuration: Histogram<string>;
  private pipelineCounter: Counter<string>;
  private pipelineDuration: Histogram<string>;
  private systemCpuGauge: Gauge<string>;
  private systemMemoryGauge: Gauge<string>;
  private systemDiskGauge: Gauge<string>;
  private activeJobsGauge: Gauge<string>;
  private queueSizeGauge: Gauge<string>;
  private deploymentGauge: Gauge<string>;
  
  private alertConfigs: Map<string, AlertConfig> = new Map();
  private activeAlerts: Map<string, { alert: AlertConfig; triggeredAt: Date; acknowledged: boolean }> = new Map();

  constructor(redis?: RedisService) {
    this.redis = redis || new RedisService();
    this.prometheus = new Registry();
    this.setupMetrics();
    this.setupDefaultMetrics();
  }

  private setupMetrics(): void {
    // Job metrics
    this.jobCounter = new Counter({
      name: 'cicd_jobs_total',
      help: 'Total number of CI/CD jobs',
      labelNames: ['status', 'pipeline', 'trigger'],
      registers: [this.prometheus]
    });

    this.jobDuration = new Histogram({
      name: 'cicd_job_duration_seconds',
      help: 'Duration of CI/CD jobs in seconds',
      labelNames: ['pipeline', 'status'],
      buckets: [10, 30, 60, 300, 600, 1800, 3600],
      registers: [this.prometheus]
    });

    // Pipeline metrics
    this.pipelineCounter = new Counter({
      name: 'cicd_pipelines_total',
      help: 'Total number of pipeline executions',
      labelNames: ['pipeline', 'status'],
      registers: [this.prometheus]
    });

    this.pipelineDuration = new Histogram({
      name: 'cicd_pipeline_duration_seconds',
      help: 'Duration of pipeline executions in seconds',
      labelNames: ['pipeline'],
      buckets: [60, 300, 600, 1800, 3600, 7200],
      registers: [this.prometheus]
    });

    // System metrics
    this.systemCpuGauge = new Gauge({
      name: 'system_cpu_usage_percent',
      help: 'System CPU usage percentage',
      registers: [this.prometheus]
    });

    this.systemMemoryGauge = new Gauge({
      name: 'system_memory_usage_percent',
      help: 'System memory usage percentage',
      registers: [this.prometheus]
    });

    this.systemDiskGauge = new Gauge({
      name: 'system_disk_usage_percent',
      help: 'System disk usage percentage',
      registers: [this.prometheus]
    });

    this.activeJobsGauge = new Gauge({
      name: 'cicd_active_jobs',
      help: 'Number of active CI/CD jobs',
      registers: [this.prometheus]
    });

    this.queueSizeGauge = new Gauge({
      name: 'cicd_queue_size',
      help: 'Size of job queues',
      labelNames: ['queue'],
      registers: [this.prometheus]
    });

    this.deploymentGauge = new Gauge({
      name: 'cicd_deployments_total',
      help: 'Total number of deployments',
      labelNames: ['environment', 'status'],
      registers: [this.prometheus]
    });
  }

  private setupDefaultMetrics(): void {
    collectDefaultMetrics({
      register: this.prometheus,
      prefix: 'cicd_'
    });
  }

  public async initialize(): Promise<void> {
    console.log('📊 Monitoring service initialized');
    
    // Load alert configurations from Redis
    await this.loadAlertConfigurations();
    
    // Start monitoring loops
    this.startSystemMonitoring();
    this.startJobMonitoring();
    this.startPipelineMonitoring();
  }

  private async loadAlertConfigurations(): Promise<void> {
    try {
      const configs = await this.redis.getJSON<AlertConfig[]>('alert:configs');
      if (configs) {
        configs.forEach(config => {
          this.alertConfigs.set(config.id, config);
        });
        console.log(`🔔 Loaded ${configs.length} alert configurations`);
      }
    } catch (error) {
      console.error('Failed to load alert configurations:', error);
    }
  }

  private startSystemMonitoring(): void {
    // Monitor system metrics every 30 seconds
    setInterval(async () => {
      try {
        const metrics = await this.collectSystemMetrics();
        await this.updateSystemMetrics(metrics);
        await this.checkAlertConditions(metrics);
      } catch (error) {
        console.error('System monitoring error:', error);
      }
    }, 30000);
  }

  private startJobMonitoring(): void {
    // Monitor job metrics every minute
    setInterval(async () => {
      try {
        await this.updateJobMetrics();
      } catch (error) {
        console.error('Job monitoring error:', error);
      }
    }, 60000);
  }

  private startPipelineMonitoring(): void {
    // Monitor pipeline metrics every 5 minutes
    setInterval(async () => {
      try {
        await this.updatePipelineMetrics();
      } catch (error) {
        console.error('Pipeline monitoring error:', error);
      }
    }, 300000);
  }

  private async collectSystemMetrics(): Promise<SystemMetrics> {
    const os = require('os');
    const memUsage = process.memoryUsage();
    const cpuUsage = process.cpuUsage();
    
    // Get system load average
    const loadAverage = os.loadavg();
    
    // Calculate CPU usage percentage
    const totalCpu = cpuUsage.user + cpuUsage.system;
    const cpuPercent = (totalCpu / 1000000) * 100; // Convert to percentage

    // Get memory usage
    const totalMem = os.totalmem();
    const usedMem = totalMem - os.freemem();
    const memPercent = (usedMem / totalMem) * 100;

    // Get disk usage (simplified)
    const fs = require('fs');
    const stats = fs.statSync('/');
    const diskUsage = await this.getDiskUsage('/');

    return {
      timestamp: new Date(),
      cpu: {
        usage: cpuPercent,
        loadAverage: [loadAverage[0], loadAverage[1], loadAverage[2]]
      },
      memory: {
        used: usedMem,
        total: totalMem,
        percentage: memPercent
      },
      disk: {
        used: diskUsage.used,
        total: diskUsage.total,
        percentage: diskUsage.percentage
      },
      network: {
        bytesIn: 0, // Would need network monitoring
        bytesOut: 0,
        connections: 0 // Would need connection monitoring
      },
      containers: {
        running: 0, // Would need Docker integration
        total: 0,
        cpuUsage: 0,
        memoryUsage: 0
      }
    };
  }

  private async getDiskUsage(path: string): Promise<{ used: number; total: number; percentage: number }> {
    // Simplified disk usage - in production, use a proper disk usage library
    return {
      used: 0,
      total: 1000000000000, // 1TB
      percentage: 50
    };
  }

  private async updateSystemMetrics(metrics: SystemMetrics): Promise<void> {
    // Update Prometheus metrics
    this.systemCpuGauge.set(metrics.cpu.usage);
    this.systemMemoryGauge.set(metrics.memory.percentage);
    this.systemDiskGauge.set(metrics.disk.percentage);

    // Store in Redis for quick access
    await this.redis.set('metrics:system:latest', metrics, { ttl: 300 });
    
    // Store historical data
    await this.redis.lpush('metrics:system:history', JSON.stringify(metrics));
    await this.redis.ltrim('metrics:system:history', 0, 288); // Keep 24 hours (30s intervals)
  }

  private async updateJobMetrics(): Promise<void> {
    try {
      // Get active const activeJobs = jobs count
      await Job.countDocuments({ status: { $in: ['pending', 'running'] } });
      this.activeJobsGauge.set(activeJobs);

      // Update queue sizes
      const queues = ['build', 'test', 'deploy'];
      for (const queue of queues) {
        const size = await this.redis.llen(`queue:${queue}`);
        this.queueSizeGauge.set({ queue }, size);
      }

      // Store job metrics
      const jobMetrics = await Job.aggregate([
        {
          $group: {
            _id: '$status',
            count: { $sum: 1 },
            avgDuration: { $avg: '$metrics.duration' }
          }
        }
      ]);

      await this.redis.set('metrics:jobs:latest', jobMetrics, { ttl: 300 });

    } catch (error) {
      console.error('Failed to update job metrics:', error);
    }
  }

  private async updatePipelineMetrics(): Promise<void> {
    try {
      // Get pipeline statistics
      const pipelineStats = await Pipeline.aggregate([
        {
          $group: {
            _id: null,
            totalPipelines: { $sum: 1 },
            avgSuccessRate: { $avg: '$successRate' },
            avgDuration: { $avg: '$averageDuration' },
            totalRuns: { $sum: '$totalRuns' }
          }
        }
      ]);

      if (pipelineStats.length > 0) {
        const stats = pipelineStats[0];
        await this.redis.set('metrics:pipelines:latest', stats, { ttl: 300 });
      }

      // Store pipeline performance metrics
      const performanceMetrics = await this.calculatePipelinePerformanceMetrics();
      await this.redis.set('metrics:pipelines:performance', performanceMetrics, { ttl: 3600 });

    } catch (error) {
      console.error('Failed to update pipeline metrics:', error);
    }
  }

  private async calculatePipelinePerformanceMetrics(): Promise<any> {
    // Calculate DORA metrics (DevOps Research and Assessment)
    const last30Days = new Date();
    last30Days.setDate(last30Days.getDate() - 30);

    const deployments = await Job.aggregate([
      {
        $match: {
          'stages.type': 'deploy',
          createdAt: { $gte: last30Days },
          status: 'success'
        }
      },
      {
        $group: {
          _id: {
            day: { $dateToString: { format: '%Y-%m-%d', date: '$createdAt' } },
            status: '$status'
          },
          count: { $sum: 1 }
        }
      }
    ]);

    // Calculate deployment frequency, lead time, etc.
    return {
      deployments,
      calculatedAt: new Date()
    };
  }

  private async checkAlertConditions(metrics: SystemMetrics): Promise<void> {
    for (const [alertId, alertConfig] of this.alertConfigs.entries()) {
      if (!alertConfig.enabled) continue;

      let triggered = false;
      let currentValue = 0;

      // Evaluate alert condition
      switch (alertConfig.condition) {
        case 'cpu_usage_high':
          currentValue = metrics.cpu.usage;
          triggered = currentValue > alertConfig.threshold;
          break;
        case 'memory_usage_high':
          currentValue = metrics.memory.percentage;
          triggered = currentValue > alertConfig.threshold;
          break;
        case 'disk_usage_high':
          currentValue = metrics.disk.percentage;
          triggered = currentValue > alertConfig.threshold;
          break;
        case 'active_jobs_high':
          currentValue = await Job.countDocuments({ status: { $in: ['pending', 'running'] } });
          triggered = currentValue > alertConfig.threshold;
          break;
      }

      if (triggered) {
        await this.triggerAlert(alertId, currentValue);
      } else {
        await this.resolveAlert(alertId);
      }
    }
  }

  private async triggerAlert(alertId: string, value: number): Promise<void> {
    const alertConfig = this.alertConfigs.get(alertId);
    if (!alertConfig) return;

    // Check if alert is already active
    if (this.activeAlerts.has(alertId)) return;

    const alert = {
      alert: alertConfig,
      triggeredAt: new Date(),
      acknowledged: false
    };

    this.activeAlerts.set(alertId, alert);

    // Send notifications
    await this.sendAlertNotifications(alertConfig, value);

    console.log(`🚨 Alert triggered: ${alertConfig.name} (${value})`);
  }

  private async resolveAlert(alertId: string): Promise<void> {
    if (!this.activeAlerts.has(alertId)) return;

    this.activeAlerts.delete(alertId);
    console.log(`✅ Alert resolved: ${alertId}`);
  }

  private async sendAlertNotifications(alertConfig: AlertConfig, value: number): Promise<void> {
    const message = `Alert: ${alertConfig.name} - Value: ${value} (Threshold: ${alertConfig.threshold})`;
    
    for (const channel of alertConfig.channels) {
      if (channel.startsWith('webhook:')) {
        // Send webhook notification
        const webhookUrl = channel.replace('webhook:', '');
        // Implementation would send HTTP request
      } else if (channel.startsWith('email:')) {
        // Send email notification
        const email = channel.replace('email:', '');
        // Implementation would send email
      } else if (channel.startsWith('slack:')) {
        // Send Slack notification
        const slackChannel = channel.replace('slack:', '');
        // Implementation would send Slack message
      }
    }
  }

  // Public methods for external use
  public async recordJobMetrics(jobMetrics: JobMetrics): Promise<void> {
    const job = await Job.findById(jobMetrics.jobId);
    if (!job) return;

    // Update Prometheus metrics
    this.jobCounter.inc({ 
      status: jobMetrics.status, 
      pipeline: job.pipelineName, 
      trigger: job.trigger 
    });

    if (jobMetrics.duration) {
      this.jobDuration.observe(
        { pipeline: job.pipelineName, status: jobMetrics.status },
        jobMetrics.duration
      );
    }

    // Store detailed metrics
    await this.redis.set(`metrics:job:${jobMetrics.jobId}`, jobMetrics, { ttl: 86400 });
  }

  public async recordPipelineMetrics(pipelineMetrics: PipelineMetrics): Promise<void> {
    // Update Prometheus metrics
    this.pipelineCounter.inc({ pipeline: pipelineMetrics.name, status: 'completed' });
    
    if (pipelineMetrics.averageDuration > 0) {
      this.pipelineDuration.observe({ pipeline: pipelineMetrics.name }, pipelineMetrics.averageDuration);
    }

    // Store metrics
    await this.redis.set(`metrics:pipeline:${pipelineMetrics.pipelineId}`, pipelineMetrics, { ttl: 86400 });
  }

  public async getSystemMetrics(timeRange?: string): Promise<any> {
    const historyKey = 'metrics:system:history';
    
    if (timeRange) {
      const hours = parseInt(timeRange.replace('h', ''));
      const limit = Math.floor((hours * 60 * 60 * 1000) / 30000); // 30-second intervals
      const data = await this.redis.lrange(historyKey, 0, limit);
      return data.map(item => JSON.parse(item));
    }

    return await this.redis.getJSON('metrics:system:latest');
  }

  public async getPipelineMetrics(pipelineId: string): Promise<PipelineMetrics | null> {
    return await this.redis.getJSON(`metrics:pipeline:${pipelineId}`);
  }

  public async getJobMetrics(jobId: string): Promise<JobMetrics | null> {
    return await this.redis.getJSON(`metrics:job:${jobId}`);
  }

  public async getPrometheusMetrics(): Promise<string> {
    return await this.prometheus.metrics();
  }

  public async createAlertConfig(config: Omit<AlertConfig, 'id'>): Promise<string> {
    const id = `alert_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
    const alertConfig: AlertConfig = { ...config, id };

    this.alertConfigs.set(id, alertConfig);
    
    // Store in Redis
    await this.redis.set(`alert:config:${id}`, alertConfig);
    
    // Update configurations list
    const configs = Array.from(this.alertConfigs.values());
    await this.redis.set('alert:configs', configs);

    return id;
  }

  public async updateAlertConfig(id: string, config: Partial<AlertConfig>): Promise<boolean> {
    const existing = this.alertConfigs.get(id);
    if (!existing) return false;

    const updated = { ...existing, ...config };
    this.alertConfigs.set(id, updated);
    
    await this.redis.set(`alert:config:${id}`, updated);
    
    const configs = Array.from(this.alertConfigs.values());
    await this.redis.set('alert:configs', configs);

    return true;
  }

  public async deleteAlertConfig(id: string): Promise<boolean> {
    const deleted = this.alertConfigs.delete(id);
    if (deleted) {
      await this.redis.del(`alert:config:${id}`);
      
      const configs = Array.from(this.alertConfigs.values());
      await this.redis.set('alert:configs', configs);
    }
    return deleted;
  }

  public async acknowledgeAlert(id: string): Promise<boolean> {
    const alert = this.activeAlerts.get(id);
    if (!alert) return false;

    alert.acknowledged = true;
    this.activeAlerts.set(id, alert);
    return true;
  }

  public getActiveAlerts(): Array<{ id: string; config: AlertConfig; triggeredAt: Date; acknowledged: boolean }> {
    return Array.from(this.activeAlerts.entries()).map(([id, alert]) => ({
      id,
      config: alert.alert,
      triggeredAt: alert.triggeredAt,
      acknowledged: alert.acknowledged
    }));
  }

  public async cleanupOldLogs(): Promise<void> {
    try {
      // Clean up old job logs
      const deletedLogs = await JobLog.deleteMany({
        timestamp: { $lt: new Date(Date.now() - 30 * 24 * 60 * 60 * 1000) } // 30 days
      });

      // Clean up old metrics
      await this.redis.cacheInvalidate('metrics:*');
      
      console.log(`🧹 Cleaned up ${deletedLogs.deletedCount || 0} old logs`);
    } catch (error) {
      console.error('Cleanup failed:', error);
    }
  }

  public async checkSystemHealth(): Promise<any> {
    const health = {
      status: 'healthy',
      timestamp: new Date(),
      checks: {
        database: false,
        redis: false,
        prometheus: false,
        disk: false,
        memory: false
      }
    };

    try {
      // Check database
      const dbHealth = await this.checkDatabaseHealth();
      health.checks.database = dbHealth;

      // Check Redis
      health.checks.redis = this.redis.isHealthy();

      // Check Prometheus
      health.checks.prometheus = await this.checkPrometheusHealth();

      // Check disk space
      const diskUsage = await this.getDiskUsage('/');
      health.checks.disk = diskUsage.percentage < 90;

      // Check memory
      const memUsage = process.memoryUsage();
      health.checks.memory = (memUsage.heapUsed / memUsage.heapTotal) < 0.9;

      // Determine overall health
      const failedChecks = Object.values(health.checks).filter(check => !check).length;
      if (failedChecks > 2) {
        health.status = 'unhealthy';
      } else if (failedChecks > 0) {
        health.status = 'degraded';
      }

    } catch (error) {
      health.status = 'unhealthy';
      console.error('Health check failed:', error);
    }

    // Store health status
    await this.redis.set('health:system', health, { ttl: 300 });

    return health;
  }

  private async checkDatabaseHealth(): Promise<boolean> {
    try {
      await Job.findOne().limit(1);
      return true;
    } catch {
      return false;
    }
  }

  private async checkPrometheusHealth(): Promise<boolean> {
    try {
      await this.prometheus.metrics();
      return true;
    } catch {
      return false;
    }
  }

  public async updateMetrics(): Promise<void> {
    try {
      // Update system metrics
      const systemMetrics = await this.collectSystemMetrics();
      await this.updateSystemMetrics(systemMetrics);

      // Update job and pipeline metrics
      await this.updateJobMetrics();
      await this.updatePipelineMetrics();

    } catch (error) {
      console.error('Metrics update failed:', error);
    }
  }
}