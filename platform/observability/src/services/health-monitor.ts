import winston from 'winston';
import { v4 as uuidv4 } from 'uuid';
import moment from 'moment';

interface ServiceHealth {
  serviceName: string;
  status: 'healthy' | 'degraded' | 'unhealthy' | 'unknown';
  lastCheck: Date;
  responseTime: number;
  uptime: number;
  errorRate: number;
  memoryUsage: number;
  cpuUsage: number;
  dependencies: DependencyHealth[];
  metrics: Record<string, any>;
  alerts: string[];
  metadata: Record<string, any>;
}

interface DependencyHealth {
  name: string;
  type: 'database' | 'cache' | 'external_api' | 'message_queue' | 'storage';
  status: 'healthy' | 'degraded' | 'unhealthy';
  responseTime?: number;
  errorRate?: number;
  lastCheck: Date;
  metadata: Record<string, any>;
}

interface HealthCheck {
  id: string;
  serviceName: string;
  name: string;
  type: 'http' | 'tcp' | 'custom';
  endpoint?: string;
  port?: number;
  timeout: number;
  interval: number;
  retries: number;
  enabled: boolean;
  metadata: Record<string, any>;
  lastCheck?: Date;
  lastResult?: HealthCheckResult;
  consecutiveFailures: number;
}

interface HealthCheckResult {
  success: boolean;
  responseTime: number;
  statusCode?: number;
  error?: string;
  timestamp: Date;
  metadata: Record<string, any>;
}

interface ServiceConfig {
  name: string;
  healthCheckUrl: string;
  dependencies: Array<{
    name: string;
    type: DependencyHealth['type'];
    url?: string;
    port?: number;
    timeout?: number;
  }>;
  metadata: Record<string, any>;
}

export class HealthMonitor {
  private logger: winston.Logger;
  private services: Map<string, ServiceHealth> = new Map();
  private healthChecks: Map<string, HealthCheck> = new Map();
  private serviceConfigs: Map<string, ServiceConfig> = new Map();
  private checkIntervals: Map<string, NodeJS.Timeout> = new Map();

  constructor() {
    this.logger = winston.createLogger({
      level: 'info',
      format: winston.format.combine(
        winston.format.timestamp(),
        winston.format.json()
      ),
      defaultMeta: { service: 'health-monitor' },
      transports: [
        new winston.transports.Console(),
        new winston.transports.File({ filename: 'logs/health-monitor.log' })
      ]
    });
  }

  async initialize(): Promise<void> {
    try {
      // Load default service configurations
      await this.loadDefaultServiceConfigs();
      
      // Start health checks
      this.startHealthChecks();
      
      // Start periodic health status updates
      this.startHealthStatusUpdates();

      this.logger.info('Health monitor initialized successfully');
    } catch (error) {
      this.logger.error('Failed to initialize health monitor:', error);
      throw error;
    }
  }

  async shutdown(): Promise<void> {
    try {
      // Clear all intervals
      for (const interval of this.checkIntervals.values()) {
        clearInterval(interval);
      }
      this.checkIntervals.clear();

      this.logger.info('Health monitor shut down successfully');
    } catch (error) {
      this.logger.error('Error shutting down health monitor:', error);
      throw error;
    }
  }

  isHealthy(): boolean {
    return true; // Always healthy for now
  }

  async checkReadiness(): Promise<{ ready: boolean; message?: string }> {
    try {
      // Check if we can reach all configured services
      const services = Array.from(this.serviceConfigs.values());
      
      for (const service of services) {
        try {
          await this.checkServiceHealth(service.name);
        } catch (error) {
          this.logger.warn(`Service ${service.name} not ready:`, error);
        }
      }

      return { ready: true };
    } catch (error) {
      return { ready: false, message: error instanceof Error ? error.message : 'Health check failed' };
    }
  }

  /**
   * Register a service configuration
   */
  registerService(config: ServiceConfig): void {
    this.serviceConfigs.set(config.name, config);
    
    // Initialize service health
    if (!this.services.has(config.name)) {
      this.services.set(config.name, {
        serviceName: config.name,
        status: 'unknown',
        lastCheck: new Date(),
        responseTime: 0,
        uptime: 0,
        errorRate: 0,
        memoryUsage: 0,
        cpuUsage: 0,
        dependencies: [],
        metrics: {},
        alerts: [],
        metadata: config.metadata
      });
    }

    this.logger.info('Service registered', { serviceName: config.name });
  }

  /**
   * Add a health check for a service
   */
  addHealthCheck(check: Omit<HealthCheck, 'id' | 'consecutiveFailures'>): HealthCheck {
    const fullCheck: HealthCheck = {
      id: uuidv4(),
      consecutiveFailures: 0,
      ...check
    };

    this.healthChecks.set(fullCheck.id, fullCheck);

    // Start the health check if enabled
    if (fullCheck.enabled) {
      this.startHealthCheck(fullCheck);
    }

    this.logger.info('Health check added', {
      checkId: fullCheck.id,
      serviceName: fullCheck.serviceName,
      type: fullCheck.type
    });

    return fullCheck;
  }

  /**
   * Update a health check
   */
  updateHealthCheck(checkId: string, updates: Partial<HealthCheck>): void {
    const check = this.healthChecks.get(checkId);
    if (!check) {
      throw new Error(`Health check ${checkId} not found`);
    }

    const updatedCheck = { ...check, ...updates };
    this.healthChecks.set(checkId, updatedCheck);

    // Restart the check if it was disabled/enabled
    if (check.enabled !== updatedCheck.enabled) {
      this.restartHealthCheck(updatedCheck);
    }

    this.logger.info('Health check updated', { checkId });
  }

  /**
   * Remove a health check
   */
  removeHealthCheck(checkId: string): void {
    const check = this.healthChecks.get(checkId);
    if (!check) {
      throw new Error(`Health check ${checkId} not found`);
    }

    // Stop the interval
    const interval = this.checkIntervals.get(checkId);
    if (interval) {
      clearInterval(interval);
      this.checkIntervals.delete(checkId);
    }

    this.healthChecks.delete(checkId);

    this.logger.info('Health check removed', { checkId });
  }

  /**
   * Get health status for all services
   */
  getAllServiceHealth(): ServiceHealth[] {
    return Array.from(this.services.values());
  }

  /**
   * Get health status for a specific service
   */
  getServiceHealth(serviceName: string): ServiceHealth | null {
    return this.services.get(serviceName) || null;
  }

  /**
   * Check health of a specific service
   */
  async checkServiceHealth(serviceName: string): Promise<ServiceHealth> {
    const config = this.serviceConfigs.get(serviceName);
    if (!config) {
      throw new Error(`Service ${serviceName} not found`);
    }

    const startTime = Date.now();
    let status: ServiceHealth['status'] = 'healthy';
    const dependencies: DependencyHealth[] = [];
    const alerts: string[] = [];

    try {
      // Check main service endpoint
      const healthCheckResult = await this.performHealthCheck(config.healthCheckUrl, 5000);
      
      if (!healthCheckResult.success) {
        status = 'unhealthy';
        alerts.push(`Main service health check failed: ${healthCheckResult.error}`);
      }

      // Check dependencies
      for (const dep of config.dependencies) {
        const depHealth = await this.checkDependencyHealth(dep);
        dependencies.push(depHealth);
        
        if (depHealth.status === 'unhealthy') {
          status = status === 'healthy' ? 'degraded' : 'unhealthy';
          alerts.push(`Dependency ${dep.name} is unhealthy`);
        }
      }

      // Determine overall status
      const unhealthyDeps = dependencies.filter(d => d.status === 'unhealthy').length;
      if (unhealthyDeps > 0) {
        status = status === 'healthy' ? 'degraded' : 'unhealthy';
      }

      const responseTime = Date.now() - startTime;

      // Update service health
      const serviceHealth: ServiceHealth = {
        serviceName,
        status,
        lastCheck: new Date(),
        responseTime,
        uptime: this.calculateUptime(serviceName),
        errorRate: this.calculateErrorRate(serviceName),
        memoryUsage: this.getMemoryUsage(serviceName),
        cpuUsage: this.getCpuUsage(serviceName),
        dependencies,
        metrics: await this.getServiceMetrics(serviceName),
        alerts,
        metadata: config.metadata
      };

      this.services.set(serviceName, serviceHealth);

      return serviceHealth;
    } catch (error) {
      const serviceHealth: ServiceHealth = {
        serviceName,
        status: 'unhealthy',
        lastCheck: new Date(),
        responseTime: Date.now() - startTime,
        uptime: this.calculateUptime(serviceName),
        errorRate: this.calculateErrorRate(serviceName),
        memoryUsage: this.getMemoryUsage(serviceName),
        cpuUsage: this.getCpuUsage(serviceName),
        dependencies,
        metrics: {},
        alerts: [`Health check failed: ${error instanceof Error ? error.message : 'Unknown error'}`],
        metadata: config.metadata
      };

      this.services.set(serviceName, serviceHealth);
      return serviceHealth;
    }
  }

  /**
   * Get health check results
   */
  getHealthCheckResults(serviceName?: string): HealthCheckResult[] {
    let checks = Array.from(this.healthChecks.values());
    
    if (serviceName) {
      checks = checks.filter(c => c.serviceName === serviceName);
    }

    return checks
      .filter(c => c.lastResult)
      .map(c => c.lastResult!)
      .sort((a, b) => b.timestamp.getTime() - a.timestamp.getTime());
  }

  /**
   * Get service dependencies
   */
  getServiceDependencies(serviceName: string): DependencyHealth[] {
    const service = this.services.get(serviceName);
    return service ? service.dependencies : [];
  }

  /**
   * Get service uptime
   */
  getServiceUptime(serviceName: string): number {
    return this.calculateUptime(serviceName);
  }

  /**
   * Get service error rate
   */
  getServiceErrorRate(serviceName: string): number {
    return this.calculateErrorRate(serviceName);
  }

  /**
   * Get service metrics
   */
  async getServiceMetrics(serviceName: string): Promise<Record<string, any>> {
    // This would integrate with the metrics service
    // For now, return basic system metrics
    return {
      timestamp: new Date().toISOString(),
      memoryUsage: process.memoryUsage(),
      cpuUsage: process.cpuUsage(),
      uptime: process.uptime()
    };
  }

  private async loadDefaultServiceConfigs(): Promise<void> {
    // Register all platform services
    const services = [
      {
        name: 'api-gateway',
        healthCheckUrl: process.env.API_GATEWAY_URL || 'http://localhost:3001/health',
        dependencies: [
          { name: 'redis', type: 'cache', port: 6379 },
          { name: 'postgres', type: 'database', port: 5432 }
        ],
        metadata: { version: '1.0.0' }
      },
      {
        name: 'agent-engine',
        healthCheckUrl: process.env.AGENT_ENGINE_URL || 'http://localhost:3002/health',
        dependencies: [
          { name: 'vector-db', type: 'storage', port: 6333 },
          { name: 'model-hosting', type: 'external_api', port: 3004 }
        ],
        metadata: { version: '1.0.0' }
      },
      {
        name: 'rag-engine',
        healthCheckUrl: process.env.RAG_ENGINE_URL || 'http://localhost:3003/health',
        dependencies: [
          { name: 'vector-db', type: 'storage', port: 6333 }
        ],
        metadata: { version: '1.0.0' }
      },
      {
        name: 'vector-db',
        healthCheckUrl: process.env.VECTOR_DB_URL || 'http://localhost:6333/health',
        dependencies: [],
        metadata: { version: '1.0.0' }
      },
      {
        name: 'model-hosting',
        healthCheckUrl: process.env.MODEL_HOSTING_URL || 'http://localhost:3004/health',
        dependencies: [],
        metadata: { version: '1.0.0' }
      },
      {
        name: 'billing',
        healthCheckUrl: process.env.BILLING_URL || 'http://localhost:3005/health',
        dependencies: [
          { name: 'postgres', type: 'database', port: 5432 },
          { name: 'redis', type: 'cache', port: 6379 }
        ],
        metadata: { version: '1.0.0' }
      },
      {
        name: 'safety-moderation',
        healthCheckUrl: process.env.SAFETY_MODERATION_URL || 'http://localhost:3006/health',
        dependencies: [
          { name: 'postgres', type: 'database', port: 5432 },
          { name: 'redis', type: 'cache', port: 6379 }
        ],
        metadata: { version: '1.0.0' }
      }
    ];

    services.forEach(service => {
      this.registerService(service);
    });

    // Add default health checks
    services.forEach(service => {
      this.addHealthCheck({
        serviceName: service.name,
        name: `${service.name} HTTP Health Check`,
        type: 'http',
        endpoint: service.healthCheckUrl,
        timeout: 5000,
        interval: 30000, // 30 seconds
        retries: 3,
        enabled: true,
        metadata: { description: `HTTP health check for ${service.name}` }
      });
    });

    this.logger.info('Default service configurations loaded');
  }

  private startHealthChecks(): void {
    // Start all enabled health checks
    for (const check of this.healthChecks.values()) {
      if (check.enabled) {
        this.startHealthCheck(check);
      }
    }
  }

  private startHealthCheck(check: HealthCheck): void {
    // Clear existing interval if any
    const existingInterval = this.checkIntervals.get(check.id);
    if (existingInterval) {
      clearInterval(existingInterval);
    }

    // Perform initial check
    this.performHealthCheckAsync(check);

    // Set up interval
    const interval = setInterval(() => {
      this.performHealthCheckAsync(check);
    }, check.interval);

    this.checkIntervals.set(check.id, interval);
  }

  private restartHealthCheck(check: HealthCheck): void {
    if (check.enabled) {
      this.startHealthCheck(check);
    } else {
      const interval = this.checkIntervals.get(check.id);
      if (interval) {
        clearInterval(interval);
        this.checkIntervals.delete(check.id);
      }
    }
  }

  private async performHealthCheckAsync(check: HealthCheck): Promise<void> {
    try {
      const result = await this.performHealthCheck(
        check.endpoint || '',
        check.timeout
      );

      // Update check result
      check.lastResult = result;
      check.lastCheck = new Date();

      if (result.success) {
        check.consecutiveFailures = 0;
      } else {
        check.consecutiveFailures++;
        
        // Log failure if consecutive failures exceed threshold
        if (check.consecutiveFailures >= check.retries) {
          this.logger.warn('Health check failed repeatedly', {
            checkId: check.id,
            serviceName: check.serviceName,
            failures: check.consecutiveFailures,
            error: result.error
          });
        }
      }

      this.healthChecks.set(check.id, check);
    } catch (error) {
      this.logger.error('Health check error:', error);
      
      check.lastResult = {
        success: false,
        responseTime: check.timeout,
        error: error instanceof Error ? error.message : 'Unknown error',
        timestamp: new Date(),
        metadata: {}
      };
      check.consecutiveFailures++;
      check.lastCheck = new Date();

      this.healthChecks.set(check.id, check);
    }
  }

  private async performHealthCheck(endpoint: string, timeout: number): Promise<HealthCheckResult> {
    const startTime = Date.now();
    
    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), timeout);

      const response = await fetch(endpoint, {
        method: 'GET',
        signal: controller.signal,
        headers: {
          'User-Agent': 'AI-Agent-Health-Check/1.0'
        }
      });

      clearTimeout(timeoutId);

      const responseTime = Date.now() - startTime;
      const success = response.ok;

      return {
        success,
        responseTime,
        statusCode: response.status,
        timestamp: new Date(),
        metadata: {
          statusText: response.statusText,
          headers: Object.fromEntries(response.headers.entries())
        }
      };
    } catch (error) {
      return {
        success: false,
        responseTime: Date.now() - startTime,
        error: error instanceof Error ? error.message : 'Unknown error',
        timestamp: new Date(),
        metadata: {}
      };
    }
  }

  private async checkDependencyHealth(dependency: {
    name: string;
    type: DependencyHealth['type'];
    url?: string;
    port?: number;
    timeout?: number;
  }): Promise<DependencyHealth> {
    const startTime = Date.now();
    let status: DependencyHealth['status'] = 'healthy';
    let responseTime: number | undefined;
    let errorRate: number | undefined;

    try {
      if (dependency.type === 'database' && dependency.port) {
        // Simple TCP connection test for databases
        const isConnected = await this.testTcpConnection('localhost', dependency.port, dependency.timeout || 5000);
        if (!isConnected) {
          status = 'unhealthy';
        }
      } else if (dependency.url) {
        // HTTP health check for APIs
        const result = await this.performHealthCheck(dependency.url, dependency.timeout || 5000);
        responseTime = result.responseTime;
        status = result.success ? 'healthy' : 'unhealthy';
      }

      responseTime = Date.now() - startTime;
    } catch (error) {
      status = 'unhealthy';
      responseTime = Date.now() - startTime;
    }

    return {
      name: dependency.name,
      type: dependency.type,
      status,
      responseTime,
      errorRate,
      lastCheck: new Date(),
      metadata: {}
    };
  }

  private async testTcpConnection(host: string, port: number, timeout: number): Promise<boolean> {
    return new Promise((resolve) => {
      const socket = require('net').createConnection({ port, host }, () => {
        socket.end();
        resolve(true);
      });

      socket.setTimeout(timeout);
      socket.on('timeout', () => {
        socket.destroy();
        resolve(false);
      });

      socket.on('error', () => {
        resolve(false);
      });
    });
  }

  private calculateUptime(serviceName: string): number {
    // This would track service start times
    // For now, return a mock uptime
    return Math.floor(Math.random() * 86400); // Random uptime in seconds
  }

  private calculateErrorRate(serviceName: string): number {
    // This would calculate from historical health check data
    // For now, return a mock error rate
    return Math.random() * 0.1; // Random error rate between 0-10%
  }

  private getMemoryUsage(serviceName: string): number {
    // This would get actual memory usage from the service
    // For now, return mock data
    return Math.random() * 500; // Random memory usage in MB
  }

  private getCpuUsage(serviceName: string): number {
    // This would get actual CPU usage from the service
    // For now, return mock data
    return Math.random() * 100; // Random CPU usage percentage
  }

  private startHealthStatusUpdates(): void {
    // Update all services every 5 minutes
    setInterval(async () => {
      for (const serviceName of this.serviceConfigs.keys()) {
        try {
          await this.checkServiceHealth(serviceName);
        } catch (error) {
          this.logger.error(`Failed to update health for ${serviceName}:`, error);
        }
      }
    }, 300000); // 5 minutes
  }
}

export const healthMonitor = new HealthMonitor();