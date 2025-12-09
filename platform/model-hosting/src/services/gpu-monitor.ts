import { EventEmitter } from 'events';
import { GPUManager } from './gpu-manager';
import { updateGPUMetrics } from '../utils/metrics';
import { logger } from '../utils/logger';

export interface GPUMonitorStats {
  timestamp: Date;
  totalGPUs: number;
  availableGPUs: number;
  busyGPUs: number;
  errorGPUs: number;
  averageUtilization: number;
  averageTemperature: number;
  totalMemoryUsed: number;
  totalMemoryAvailable: number;
  totalPowerDraw: number;
  alerts: GPUAlert[];
}

export interface GPUAlert {
  id: string;
  type: 'temperature' | 'utilization' | 'memory' | 'error';
  severity: 'warning' | 'critical';
  message: string;
  gpuId: string;
  timestamp: Date;
  acknowledged: boolean;
}

export class GPUMonitor extends EventEmitter {
  private gpuManager: GPUManager;
  private monitoringInterval: NodeJS.Timeout | null = null;
  private alerts: Map<string, GPUAlert> = new Map();
  private alertThresholds = {
    temperature: { warning: 80, critical: 90 },
    utilization: { warning: 90, critical: 95 },
    memory: { warning: 90, critical: 95 }
  };
  private isMonitoring = false;

  constructor(gpuManager: GPUManager) {
    super();
    this.gpuManager = gpuManager;
  }

  start(): void {
    if (this.isMonitoring) {
      logger.warn('GPU monitor is already running');
      return;
    }

    this.isMonitoring = true;
    this.monitoringInterval = setInterval(() => {
      this.performMonitoring();
    }, 10000); // Monitor every 10 seconds

    logger.info('GPU monitoring started');
    this.emit('monitor_started');
  }

  stop(): void {
    if (!this.isMonitoring) {
      return;
    }

    this.isMonitoring = false;
    
    if (this.monitoringInterval) {
      clearInterval(this.monitoringInterval);
      this.monitoringInterval = null;
    }

    logger.info('GPU monitoring stopped');
    this.emit('monitor_stopped');
  }

  private async performMonitoring(): Promise<void> {
    try {
      const gpus = await this.gpuManager.getAllGPUs();
      const stats = await this.generateStats(gpus);
      
      // Update Prometheus metrics
      for (const gpu of gpus) {
        updateGPUMetrics.utilization(gpu.id, gpu.name, gpu.compute.utilization);
        updateGPUMetrics.memoryUsage(gpu.id, gpu.name, gpu.memory.used * 1024 * 1024 * 1024); // Convert GB to bytes
      }

      // Check for alerts
      await this.checkAlerts(gpus);

      // Emit monitoring data
      this.emit('monitoring_data', stats);
      
    } catch (error) {
      logger.error('GPU monitoring error:', error);
      this.emit('monitoring_error', error);
    }
  }

  private async generateStats(gpus: any[]): Promise<GPUMonitorStats> {
    const totalGPUs = gpus.length;
    const availableGPUs = gpus.filter(g => g.status === 'available').length;
    const busyGPUs = gpus.filter(g => g.status === 'busy').length;
    const errorGPUs = gpus.filter(g => g.status === 'error').length;

    const averageUtilization = totalGPUs > 0 
      ? gpus.reduce((sum, g) => sum + g.compute.utilization, 0) / totalGPUs 
      : 0;

    const averageTemperature = totalGPUs > 0 
      ? gpus.reduce((sum, g) => sum + g.compute.temperature, 0) / totalGPUs 
      : 0;

    const totalMemoryUsed = gpus.reduce((sum, g) => sum + g.memory.used, 0);
    const totalMemoryAvailable = gpus.reduce((sum, g) => sum + g.memory.total, 0);
    const totalPowerDraw = gpus.reduce((sum, g) => sum + g.compute.powerDraw, 0);

    return {
      timestamp: new Date(),
      totalGPUs,
      availableGPUs,
      busyGPUs,
      errorGPUs,
      averageUtilization,
      averageTemperature,
      totalMemoryUsed,
      totalMemoryAvailable,
      totalPowerDraw,
      alerts: Array.from(this.alerts.values()).filter(a => !a.acknowledged)
    };
  }

  private async checkAlerts(gpus: any[]): Promise<void> {
    const currentAlerts = new Set<string>();

    for (const gpu of gpus) {
      // Temperature alerts
      if (gpu.compute.temperature >= this.alertThresholds.temperature.critical) {
        this.createAlert('temperature', 'critical', gpu.id, `Critical temperature: ${gpu.compute.temperature}°C`);
        currentAlerts.add(`temperature-${gpu.id}`);
      } else if (gpu.compute.temperature >= this.alertThresholds.temperature.warning) {
        this.createAlert('temperature', 'warning', gpu.id, `High temperature: ${gpu.compute.temperature}°C`);
        currentAlerts.add(`temperature-${gpu.id}`);
      }

      // Utilization alerts
      if (gpu.compute.utilization >= this.alertThresholds.utilization.critical) {
        this.createAlert('utilization', 'critical', gpu.id, `Critical GPU utilization: ${gpu.compute.utilization}%`);
        currentAlerts.add(`utilization-${gpu.id}`);
      } else if (gpu.compute.utilization >= this.alertThresholds.utilization.warning) {
        this.createAlert('utilization', 'warning', gpu.id, `High GPU utilization: ${gpu.compute.utilization}%`);
        currentAlerts.add(`utilization-${gpu.id}`);
      }

      // Memory alerts
      const memoryUtilization = (gpu.memory.used / gpu.memory.total) * 100;
      if (memoryUtilization >= this.alertThresholds.memory.critical) {
        this.createAlert('memory', 'critical', gpu.id, `Critical memory usage: ${memoryUtilization.toFixed(1)}%`);
        currentAlerts.add(`memory-${gpu.id}`);
      } else if (memoryUtilization >= this.alertThresholds.memory.warning) {
        this.createAlert('memory', 'warning', gpu.id, `High memory usage: ${memoryUtilization.toFixed(1)}%`);
        currentAlerts.add(`memory-${gpu.id}`);
      }

      // Error status alerts
      if (gpu.status === 'error') {
        this.createAlert('error', 'critical', gpu.id, `GPU ${gpu.id} is in error state`);
        currentAlerts.add(`error-${gpu.id}`);
      }
    }

    // Clean up resolved alerts
    for (const [alertId, alert] of this.alerts.entries()) {
      if (!currentAlerts.has(alertId)) {
        alert.acknowledged = true; // Mark as resolved
        this.emit('alert_resolved', alert);
      }
    }
  }

  private createAlert(type: GPUAlert['type'], severity: GPUAlert['severity'], gpuId: string, message: string): void {
    const alertId = `${type}-${gpuId}`;
    
    // Don't create duplicate alerts
    if (this.alerts.has(alertId)) {
      const existing = this.alerts.get(alertId)!;
      if (existing.acknowledged) {
        existing.acknowledged = false;
        existing.timestamp = new Date();
        this.emit('alert_triggered', existing);
      }
      return;
    }

    const alert: GPUAlert = {
      id: alertId,
      type,
      severity,
      message,
      gpuId,
      timestamp: new Date(),
      acknowledged: false
    };

    this.alerts.set(alertId, alert);
    this.emit('alert_triggered', alert);
    
    logger.warn(`GPU Alert [${severity.toUpperCase()}] ${alertId}: ${message}`);
  }

  async getCurrentStats(): Promise<GPUMonitorStats> {
    const gpus = await this.gpuManager.getAllGPUs();
    return await this.generateStats(gpus);
  }

  async getAlerts(acknowledged?: boolean): Promise<GPUAlert[]> {
    const allAlerts = Array.from(this.alerts.values());
    
    if (acknowledged === undefined) {
      return allAlerts;
    }
    
    return allAlerts.filter(alert => alert.acknowledged === acknowledged);
  }

  async acknowledgeAlert(alertId: string): Promise<boolean> {
    const alert = this.alerts.get(alertId);
    if (!alert) {
      return false;
    }

    alert.acknowledged = true;
    this.emit('alert_acknowledged', alert);
    
    logger.info(`GPU Alert acknowledged: ${alertId}`);
    return true;
  }

  async getGPUSummary(): Promise<any> {
    const stats = await this.getCurrentStats();
    
    return {
      summary: {
        totalGPUs: stats.totalGPUs,
        healthyGPUs: stats.totalGPUs - stats.errorGPUs,
        utilization: {
          average: stats.averageUtilization.toFixed(1),
          status: stats.averageUtilization < 50 ? 'low' : 
                  stats.averageUtilization < 80 ? 'normal' : 'high'
        },
        temperature: {
          average: stats.averageTemperature.toFixed(1),
          status: stats.averageTemperature < 70 ? 'normal' : 
                  stats.averageTemperature < 85 ? 'warm' : 'hot'
        },
        memory: {
          used: `${stats.totalMemoryUsed.toFixed(1)}GB`,
          available: `${stats.totalMemoryAvailable.toFixed(1)}GB`,
          utilization: stats.totalMemoryAvailable > 0 
            ? `${((stats.totalMemoryUsed / stats.totalMemoryAvailable) * 100).toFixed(1)}%`
            : '0%'
        },
        power: {
          total: `${stats.totalPowerDraw.toFixed(1)}W`,
          averagePerGPU: stats.totalGPUs > 0 ? `${(stats.totalPowerDraw / stats.totalGPUs).toFixed(1)}W` : '0W'
        }
      },
      alerts: {
        active: stats.alerts.filter(a => !a.acknowledged).length,
        critical: stats.alerts.filter(a => a.severity === 'critical' && !a.acknowledged).length,
        warning: stats.alerts.filter(a => a.severity === 'warning' && !a.acknowledged).length
      },
      timestamp: stats.timestamp
    };
  }

  updateAlertThresholds(thresholds: Partial<typeof this.alertThresholds>): void {
    this.alertThresholds = { ...this.alertThresholds, ...thresholds };
    logger.info('GPU alert thresholds updated');
  }

  isRunning(): boolean {
    return this.isMonitoring;
  }
}

// Global GPU monitor instance
let globalGPUMonitor: GPUMonitor | null = null;

export function startGPUMonitor(gpuManager?: GPUManager): GPUMonitor {
  if (globalGPUMonitor) {
    logger.warn('GPU monitor is already running');
    return globalGPUMonitor;
  }

  const manager = gpuManager || new GPUManager();
  globalGPUMonitor = new GPUMonitor(manager);
  
  globalGPUMonitor.start();
  
  // Handle alerts
  globalGPUMonitor.on('alert_triggered', (alert) => {
    // In production, this would send notifications via email, Slack, etc.
    logger.error(`GPU ALERT [${alert.severity.toUpperCase()}]: ${alert.message}`);
  });

  return globalGPUMonitor;
}

export function getGPUMonitor(): GPUMonitor | null {
  return globalGPUMonitor;
}

export function stopGPUMonitor(): void {
  if (globalGPUMonitor) {
    globalGPUMonitor.stop();
    globalGPUMonitor = null;
  }
}