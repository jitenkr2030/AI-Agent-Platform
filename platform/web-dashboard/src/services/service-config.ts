import { DatabaseService } from './database';
import { RedisService } from './redis';
import { Logger } from '../utils/logger';
import { v4 as uuidv4 } from 'uuid';
import axios from 'axios';

export interface ServiceConfig {
  id: string;
  serviceName: string;
  configData: any;
  status: 'active' | 'inactive' | 'deprecated';
  createdAt: Date;
  updatedAt: Date;
}

export interface CreateServiceConfigRequest {
  serviceName: string;
  configData: any;
  status?: 'active' | 'inactive' | 'deprecated';
}

export interface UpdateServiceConfigRequest {
  configData?: any;
  status?: 'active' | 'inactive' | 'deprecated';
}

export interface ServiceHealthStatus {
  serviceName: string;
  status: 'healthy' | 'degraded' | 'down' | 'unknown';
  lastCheck: Date;
  responseTime: number;
  errorMessage?: string;
  dependencies: DependencyStatus[];
}

export interface DependencyStatus {
  name: string;
  status: 'healthy' | 'degraded' | 'down';
  lastCheck: Date;
  responseTime?: number;
}

export interface ServiceMetrics {
  serviceName: string;
  cpuUsage: number;
  memoryUsage: number;
  diskUsage: number;
  networkIO: NetworkIO;
  activeConnections: number;
  requestRate: number;
  errorRate: number;
  averageResponseTime: number;
}

export interface NetworkIO {
  bytesIn: number;
  bytesOut: number;
  packetsIn: number;
  packetsOut: number;
}

export class ServiceConfigService {
  private static instance: ServiceConfigService;
  private database: DatabaseService;
  private redis: RedisService;
  private logger: Logger;

  private constructor() {
    this.database = DatabaseService.getInstance();
    this.redis = RedisService.getInstance();
    this.logger = new Logger('ServiceConfigService');
  }

  public static getInstance(): ServiceConfigService {
    if (!ServiceConfigService.instance) {
      ServiceConfigService.instance = new ServiceConfigService();
    }
    return ServiceConfigService.instance;
  }

  public async initialize(): Promise<void> {
    try {
      // Initialize default service configurations
      await this.initializeDefaultConfigs();
      
      // Start health monitoring
      this.startHealthMonitoring();
      
      this.logger.info('Service config service initialized');
    } catch (error) {
      this.logger.error('Failed to initialize service config service', error);
      throw error;
    }
  }

  private async initializeDefaultConfigs(): Promise<void> {
    const defaultConfigs = [
      {
        serviceName: 'api-gateway',
        configData: {
          port: 3000,
          host: '0.0.0.0',
          cors: {
            origin: ['http://localhost:3000'],
            credentials: true
          },
          rateLimit: {
            windowMs: 900000, // 15 minutes
            max: 100
          },
          timeout: 30000,
          retryAttempts: 3
        },
        status: 'active'
      },
      {
        serviceName: 'agent-engine',
        configData: {
          maxConcurrentAgents: 10,
          agentTimeout: 300000, // 5 minutes
          maxRetries: 3,
          memoryLimit: '512MB',
          cpuLimit: '0.5'
        },
        status: 'active'
      },
      {
        serviceName: 'rag-engine',
        configData: {
          vectorDimensions: 1536,
          maxDocuments: 10000,
          chunkSize: 1000,
          chunkOverlap: 200,
          similarityThreshold: 0.7
        },
        status: 'active'
      },
      {
        serviceName: 'vector-db',
        configData: {
          host: 'localhost',
          port: 6333,
          timeout: 10000,
          maxConnections: 100
        },
        status: 'active'
      },
      {
        serviceName: 'model-hosting',
        configData: {
          maxModelSize: '2GB',
          maxConcurrentModels: 5,
          gpuRequired: false,
          autoScaling: true,
          minInstances: 1,
          maxInstances: 10
        },
        status: 'active'
      },
      {
        serviceName: 'billing',
        configData: {
          currency: 'USD',
          taxRate: 0.08,
          freeTierLimit: 1000,
          billingCycle: 'monthly'
        },
        status: 'active'
      },
      {
        serviceName: 'safety-moderation',
        configData: {
          contentFilter: true,
          toxicityThreshold: 0.7,
          spamDetection: true,
          customRules: []
        },
        status: 'active'
      },
      {
        serviceName: 'observability',
        configData: {
          jaegerEndpoint: 'http://localhost:14268/api/traces',
          elasticsearchUrl: 'http://localhost:9200',
          prometheusGateway: 'http://localhost:9091',
          logLevel: 'info'
        },
        status: 'active'
      },
      {
        serviceName: 'web-dashboard',
        configData: {
          port: 3003,
          sessionTimeout: 86400,
          maxFileUpload: '10MB',
          enableRealTime: true
        },
        status: 'active'
      }
    ];

    for (const config of defaultConfigs) {
      try {
        const existing = await this.database.getServiceConfig(config.serviceName);
        if (!existing) {
          await this.createConfig(config);
        }
      } catch (error) {
        this.logger.warn('Failed to initialize default config for service', {
          serviceName: config.serviceName,
          error: error instanceof Error ? error.message : error
        });
      }
    }
  }

  private startHealthMonitoring(): void {
    // Check service health every 30 seconds
    setInterval(async () => {
      try {
        await this.checkAllServicesHealth();
      } catch (error) {
        this.logger.error('Health monitoring error', error);
      }
    }, 30000);

    this.logger.info('Health monitoring started');
  }

  private async checkAllServicesHealth(): Promise<void> {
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
        await this.checkServiceHealth(serviceName);
      } catch (error) {
        this.logger.error('Health check failed for service', {
          serviceName,
          error: error instanceof Error ? error.message : error
        });
      }
    }
  }

  public async createConfig(request: CreateServiceConfigRequest): Promise<ServiceConfig> {
    try {
      // Check if config already exists
      const existing = await this.database.getServiceConfig(request.serviceName);
      
      if (existing) {
        throw new Error('Configuration for this service already exists');
      }

      const configId = uuidv4();
      
      const configData = {
        id: configId,
        serviceName: request.serviceName,
        configData: request.configData,
        status: request.status || 'active'
      };

      const config = await this.database.createServiceConfig(configData);

      // Cache the configuration
      await this.redis.cacheServiceConfig(request.serviceName, config.configData);

      // Create audit log
      await this.database.createAuditLog({
        id: uuidv4(),
        userId: 'system',
        action: 'service_config_created',
        resourceType: 'service_config',
        resourceId: configId,
        details: {
          serviceName: request.serviceName,
          configKeys: Object.keys(request.configData)
        },
        ipAddress: '127.0.0.1',
        userAgent: 'web-dashboard'
      });

      this.logger.info('Service config created', {
        serviceName: request.serviceName,
        configId
      });

      return {
        id: config.id,
        serviceName: config.service_name,
        configData: JSON.parse(config.config_data),
        status: config.status,
        createdAt: config.created_at,
        updatedAt: config.updated_at
      };
    } catch (error) {
      this.logger.error('Service config creation failed', {
        serviceName: request.serviceName,
        error: error instanceof Error ? error.message : error
      });
      throw error;
    }
  }

  public async getConfig(serviceName: string): Promise<ServiceConfig | null> {
    try {
      // Try to get from cache first
      const cached = await this.redis.getCachedServiceConfig(serviceName);
      if (cached) {
        return {
          id: 'cached',
          serviceName,
          configData: cached,
          status: 'active',
          createdAt: new Date(),
          updatedAt: new Date()
        };
      }

      // Get from database
      const config = await this.database.getServiceConfig(serviceName);
      
      if (!config) {
        return null;
      }

      // Cache the result
      await this.redis.cacheServiceConfig(serviceName, JSON.parse(config.config_data));

      return {
        id: config.id,
        serviceName: config.service_name,
        configData: JSON.parse(config.config_data),
        status: config.status,
        createdAt: config.created_at,
        updatedAt: config.updated_at
      };
    } catch (error) {
      this.logger.error('Failed to get service config', {
        serviceName,
        error: error instanceof Error ? error.message : error
      });
      throw error;
    }
  }

  public async updateConfig(serviceName: string, updates: UpdateServiceConfigRequest): Promise<ServiceConfig | null> {
    try {
      const existing = await this.database.getServiceConfig(serviceName);
      
      if (!existing) {
        throw new Error('Service configuration not found');
      }

      let newConfigData = JSON.parse(existing.config_data);
      
      // Merge config data if provided
      if (updates.configData) {
        newConfigData = { ...newConfigData, ...updates.configData };
      }

      const updatedConfig = await this.database.updateServiceConfig(serviceName, {
        configData: newConfigData,
        status: updates.status || existing.status
      });

      if (!updatedConfig) {
        return null;
      }

      // Update cache
      await this.redis.cacheServiceConfig(serviceName, newConfigData);

      // Create audit log
      await this.database.createAuditLog({
        id: uuidv4(),
        userId: 'system',
        action: 'service_config_updated',
        resourceType: 'service_config',
        resourceId: updatedConfig.id,
        details: {
          serviceName,
          updatedFields: Object.keys(updates.configData || {})
        },
        ipAddress: '127.0.0.1',
        userAgent: 'web-dashboard'
      });

      this.logger.info('Service config updated', {
        serviceName,
        updatedFields: Object.keys(updates.configData || {})
      });

      return {
        id: updatedConfig.id,
        serviceName: updatedConfig.service_name,
        configData: JSON.parse(updatedConfig.config_data),
        status: updatedConfig.status,
        createdAt: updatedConfig.created_at,
        updatedAt: updatedConfig.updated_at
      };
    } catch (error) {
      this.logger.error('Service config update failed', {
        serviceName,
        error: error instanceof Error ? error.message : error
      });
      throw error;
    }
  }

  public async getAllConfigs(): Promise<ServiceConfig[]> {
    try {
      const query = `
        SELECT id, service_name, config_data, status, created_at, updated_at
        FROM service_configs 
        WHERE status = 'active'
        ORDER BY service_name
      `;

      const result = await this.database.query(query);
      
      return result.rows.map(row => ({
        id: row.id,
        serviceName: row.service_name,
        configData: JSON.parse(row.config_data),
        status: row.status,
        createdAt: row.created_at,
        updatedAt: row.updated_at
      }));
    } catch (error) {
      this.logger.error('Failed to get all service configs', {
        error: error instanceof Error ? error.message : error
      });
      throw error;
    }
  }

  public async checkServiceHealth(serviceName: string): Promise<ServiceHealthStatus> {
    const startTime = Date.now();
    
    try {
      let healthEndpoint = '';
      let timeout = 5000;

      // Define health check endpoints for each service
      const healthEndpoints: Record<string, { endpoint: string; timeout: number }> = {
        'api-gateway': { endpoint: 'http://localhost:3000/health', timeout: 3000 },
        'agent-engine': { endpoint: 'http://localhost:3001/health', timeout: 5000 },
        'rag-engine': { endpoint: 'http://localhost:3002/health', timeout: 5000 },
        'vector-db': { endpoint: 'http://localhost:6333/health', timeout: 2000 },
        'model-hosting': { endpoint: 'http://localhost:3004/health', timeout: 10000 },
        'billing': { endpoint: 'http://localhost:3005/health', timeout: 3000 },
        'safety-moderation': { endpoint: 'http://localhost:3006/health', timeout: 3000 },
        'observability': { endpoint: 'http://localhost:3007/health', timeout: 5000 },
        'web-dashboard': { endpoint: 'http://localhost:3003/health', timeout: 3000 }
      };

      const config = healthEndpoints[serviceName];
      if (!config) {
        throw new Error(`No health check endpoint configured for ${serviceName}`);
      }

      healthEndpoint = config.endpoint;
      timeout = config.timeout;

      const response = await axios.get(healthEndpoint, { timeout });
      const responseTime = Date.now() - startTime;

      // Update service status in database
      await this.database.createServiceStatus({
        id: uuidv4(),
        serviceName,
        status: 'healthy',
        metrics: {
          responseTime,
          statusCode: response.status,
          timestamp: new Date()
        },
        lastCheck: new Date()
      });

      const status: ServiceHealthStatus = {
        serviceName,
        status: 'healthy',
        lastCheck: new Date(),
        responseTime,
        dependencies: []
      };

      // Cache the health status
      await this.redis.cacheMonitoringData(serviceName, status, 60); // Cache for 1 minute

      return status;
    } catch (error) {
      const responseTime = Date.now() - startTime;
      const errorMessage = error instanceof Error ? error.message : 'Unknown error';

      // Update service status in database
      await this.database.createServiceStatus({
        id: uuidv4(),
        serviceName,
        status: 'down',
        metrics: {
          responseTime,
          error: errorMessage,
          timestamp: new Date()
        },
        lastCheck: new Date()
      });

      const status: ServiceHealthStatus = {
        serviceName,
        status: 'down',
        lastCheck: new Date(),
        responseTime,
        errorMessage,
        dependencies: []
      };

      // Cache the health status
      await this.redis.cacheMonitoringData(serviceName, status, 60);

      return status;
    }
  }

  public async getServiceHealth(serviceName?: string): Promise<ServiceHealthStatus[]> {
    try {
      if (serviceName) {
        const cached = await this.redis.getCachedMonitoringData(serviceName);
        if (cached) {
          return [cached];
        }
        return [await this.checkServiceHealth(serviceName)];
      }

      // Get all services health
      const services = [
        'api-gateway', 'agent-engine', 'rag-engine', 'vector-db',
        'model-hosting', 'billing', 'safety-moderation', 'observability'
      ];

      const healthStatuses = await Promise.allSettled(
        services.map(service => this.checkServiceHealth(service))
      );

      return healthStatuses.map((result, index) => {
        if (result.status === 'fulfilled') {
          return result.value;
        } else {
          return {
            serviceName: services[index],
            status: 'unknown' as const,
            lastCheck: new Date(),
            responseTime: 0,
            errorMessage: result.reason?.message || 'Health check failed',
            dependencies: []
          };
        }
      });
    } catch (error) {
      this.logger.error('Failed to get service health', {
        serviceName,
        error: error instanceof Error ? error.message : error
      });
      throw error;
    }
  }

  public async restartService(serviceName: string): Promise<void> {
    try {
      // This would typically involve calling a service management API
      // or sending a signal to restart the service process
      // For now, we'll just log the action

      // Create audit log
      await this.database.createAuditLog({
        id: uuidv4(),
        userId: 'system',
        action: 'service_restarted',
        resourceType: 'service',
        resourceId: serviceName,
        details: {
          serviceName,
          restartTime: new Date()
        },
        ipAddress: '127.0.0.1',
        userAgent: 'web-dashboard'
      });

      // Invalidate cache
      await this.redis.invalidateServiceConfig(serviceName);
      await this.redis.invalidatePattern(`monitoring:${serviceName}`);

      this.logger.info('Service restart initiated', {
        serviceName
      });

      // In a real implementation, you would:
      // 1. Send a restart signal to the service manager (PM2, systemd, etc.)
      // 2. Wait for the service to come back up
      // 3. Verify health check passes
    } catch (error) {
      this.logger.error('Service restart failed', {
        serviceName,
        error: error instanceof Error ? error.message : error
      });
      throw error;
    }
  }

  public async getServiceMetrics(serviceName: string): Promise<ServiceMetrics | null> {
    try {
      // In a real implementation, this would fetch actual metrics
      // from monitoring systems like Prometheus, Grafana, or system APIs
      
      const mockMetrics: ServiceMetrics = {
        serviceName,
        cpuUsage: Math.random() * 100,
        memoryUsage: Math.random() * 100,
        diskUsage: Math.random() * 100,
        networkIO: {
          bytesIn: Math.floor(Math.random() * 1000000),
          bytesOut: Math.floor(Math.random() * 1000000),
          packetsIn: Math.floor(Math.random() * 1000),
          packetsOut: Math.floor(Math.random() * 1000)
        },
        activeConnections: Math.floor(Math.random() * 100),
        requestRate: Math.random() * 1000,
        errorRate: Math.random() * 5,
        averageResponseTime: Math.random() * 1000
      };

      return mockMetrics;
    } catch (error) {
      this.logger.error('Failed to get service metrics', {
        serviceName,
        error: error instanceof Error ? error.message : error
      });
      return null;
    }
  }
}