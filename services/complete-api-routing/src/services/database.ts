import mongoose, { Schema, Document } from 'mongoose';
import winston from 'winston';

// Interfaces
export interface IServiceInstance extends Document {
  serviceId: string;
  name: string;
  version: string;
  host: string;
  port: number;
  protocol: 'http' | 'https';
  status: 'healthy' | 'unhealthy' | 'starting' | 'stopping';
  healthCheckUrl: string;
  metadata: {
    tags: string[];
    region?: string;
    datacenter?: string;
    environment: 'development' | 'staging' | 'production';
    capabilities: string[];
    limits: {
      maxRequests: number;
      maxConcurrency: number;
      rateLimit: number;
    };
  };
  metrics: {
    totalRequests: number;
    successfulRequests: number;
    failedRequests: number;
    averageResponseTime: number;
    lastRequestAt?: Date;
    lastHealthCheck?: Date;
  };
  registration: {
    registeredAt: Date;
    lastHeartbeat?: Date;
    ttl: number; // Time to live in seconds
  };
  loadBalancing: {
    weight: number;
    priority: number;
    activeConnections: number;
  };
  createdAt: Date;
  updatedAt: Date;
}

export interface IRoutingRule extends Document {
  name: string;
  description?: string;
  enabled: boolean;
  priority: number;
  conditions: Array<{
    type: 'path' | 'header' | 'query' | 'method' | 'body' | 'version';
    operator: 'equals' | 'contains' | 'starts_with' | 'ends_with' | 'matches' | 'greater_than' | 'less_than';
    value: any;
    caseSensitive?: boolean;
  }>;
  actions: Array<{
    type: 'route' | 'redirect' | 'rewrite' | 'add_header' | 'remove_header' | 'rate_limit' | 'circuit_breaker';
    config: any;
  }>;
  fallback?: {
    type: 'service' | 'static_response' | 'cache';
    config: any;
  };
  circuitBreaker?: {
    enabled: boolean;
    failureThreshold: number;
    timeout: number;
    resetTimeout: number;
  };
  rateLimit?: {
    enabled: boolean;
    window: number;
    maxRequests: number;
    strategy: 'sliding' | 'fixed' | 'token_bucket';
  };
  createdAt: Date;
  updatedAt: Date;
  createdBy: string;
  updatedBy: string;
}

export interface IApiVersion extends Document {
  serviceId: string;
  version: string;
  status: 'active' | 'deprecated' | 'experimental';
  releaseDate: Date;
  deprecationDate?: Date;
  supportedUntil?: Date;
  backwardCompatibility: {
    compatible: boolean;
    breakingChanges: string[];
    migrationGuide?: string;
  };
  features: string[];
  deprecations: Array<{
    feature: string;
    deprecatedIn: string;
    removedIn?: string;
    alternative?: string;
  }>;
  createdAt: Date;
  updatedAt: Date;
}

export interface ILoadBalancingStrategy extends Document {
  name: string;
  type: 'round_robin' | 'least_connections' | 'weighted_round_robin' | 'ip_hash' | 'random' | 'latency_based';
  config: {
    weights?: Record<string, number>;
    healthCheckEnabled: boolean;
    stickySession?: {
      enabled: boolean;
      cookieName?: string;
      ttl?: number;
    };
  };
  enabled: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export interface IRequestLog extends Document {
  requestId: string;
  method: string;
  path: string;
  query: any;
  headers: any;
  body?: any;
  client: {
    ip: string;
    userAgent?: string;
    apiKey?: string;
    userId?: string;
  };
  routing: {
    selectedService?: string;
    selectedInstance?: string;
    loadBalancer: string;
    circuitBreakerState?: string;
    routeTime: number;
  };
  response: {
    statusCode: number;
    headers: any;
    body?: any;
    size?: number;
    time: number;
  };
  errors?: Array<{
    code: string;
    message: string;
    timestamp: Date;
  }>;
  timestamp: Date;
}

export interface ICircuitBreakerState extends Document {
  serviceId: string;
  instanceId?: string;
  state: 'closed' | 'open' | 'half_open';
  failureCount: number;
  lastFailureTime?: Date;
  successCount: number;
  lastSuccessTime?: Date;
  nextAttempt?: Date;
  config: {
    failureThreshold: number;
    timeout: number;
    resetTimeout: number;
    monitoringPeriod: number;
  };
  metrics: {
    totalRequests: number;
    successfulRequests: number;
    failedRequests: number;
    averageResponseTime: number;
  };
  updatedAt: Date;
}

export interface IRateLimit extends Document {
  key: string;
  type: 'ip' | 'user' | 'api_key' | 'endpoint';
  window: number; // Time window in milliseconds
  maxRequests: number;
  strategy: 'sliding' | 'fixed' | 'token_bucket';
  requests: Array<{
    timestamp: number;
    count: number;
  }>;
  blocked: boolean;
  blockedUntil?: Date;
  lastRequest?: Date;
  createdAt: Date;
  updatedAt: Date;
}

export interface IServiceHealth extends Document {
  serviceId: string;
  instanceId?: string;
  status: 'healthy' | 'unhealthy' | 'unknown';
  checks: Array<{
    name: string;
    status: 'pass' | 'fail' | 'warn';
    responseTime?: number;
    message?: string;
    lastCheck: Date;
  }>;
  overallScore: number; // 0-100
  metadata: {
    cpuUsage?: number;
    memoryUsage?: number;
    diskUsage?: number;
    networkLatency?: number;
    errorRate?: number;
  };
  lastUpdated: Date;
  nextCheck: Date;
}

// Schemas
const ServiceInstanceSchema = new Schema<IServiceInstance>({
  serviceId: { type: String, required: true, index: true },
  name: { type: String, required: true },
  version: { type: String, required: true, index: true },
  host: { type: String, required: true },
  port: { type: Number, required: true },
  protocol: { type: String, enum: ['http', 'https'], required: true },
  status: { 
    type: String, 
    enum: ['healthy', 'unhealthy', 'starting', 'stopping'], 
    default: 'starting',
    index: true 
  },
  healthCheckUrl: { type: String, required: true },
  metadata: {
    tags: [{ type: String, index: true }],
    region: { type: String, index: true },
    datacenter: { type: String, index: true },
    environment: { 
      type: String, 
      enum: ['development', 'staging', 'production'], 
      required: true,
      index: true 
    },
    capabilities: [{ type: String }],
    limits: {
      maxRequests: { type: Number, default: 1000 },
      maxConcurrency: { type: Number, default: 100 },
      rateLimit: { type: Number, default: 100 }
    }
  },
  metrics: {
    totalRequests: { type: Number, default: 0 },
    successfulRequests: { type: Number, default: 0 },
    failedRequests: { type: Number, default: 0 },
    averageResponseTime: { type: Number, default: 0 },
    lastRequestAt: { type: Date },
    lastHealthCheck: { type: Date }
  },
  registration: {
    registeredAt: { type: Date, default: Date.now },
    lastHeartbeat: { type: Date },
    ttl: { type: Number, default: 300 } // 5 minutes
  },
  loadBalancing: {
    weight: { type: Number, default: 1 },
    priority: { type: Number, default: 1 },
    activeConnections: { type: Number, default: 0 }
  }
}, {
  timestamps: true
});

const RoutingRuleSchema = new Schema<IRoutingRule>({
  name: { type: String, required: true, unique: true },
  description: { type: String },
  enabled: { type: Boolean, default: true, index: true },
  priority: { type: Number, required: true, index: true },
  conditions: [{
    type: { 
      type: String, 
      enum: ['path', 'header', 'query', 'method', 'body', 'version'], 
      required: true 
    },
    operator: { 
      type: String, 
      enum: ['equals', 'contains', 'starts_with', 'ends_with', 'matches', 'greater_than', 'less_than'], 
      required: true 
    },
    value: { type: Schema.Types.Mixed, required: true },
    caseSensitive: { type: Boolean, default: false }
  }],
  actions: [{
    type: { 
      type: String, 
      enum: ['route', 'redirect', 'rewrite', 'add_header', 'remove_header', 'rate_limit', 'circuit_breaker'], 
      required: true 
    },
    config: { type: Schema.Types.Mixed, required: true }
  }],
  fallback: {
    type: {
      type: String,
      enum: ['service', 'static_response', 'cache'],
      required: true
    },
    config: { type: Schema.Types.Mixed, required: true }
  },
  circuitBreaker: {
    enabled: { type: Boolean, default: false },
    failureThreshold: { type: Number, default: 5 },
    timeout: { type: Number, default: 60000 },
    resetTimeout: { type: Number, default: 30000 }
  },
  rateLimit: {
    enabled: { type: Boolean, default: false },
    window: { type: Number, default: 60000 },
    maxRequests: { type: Number, default: 100 },
    strategy: { type: String, enum: ['sliding', 'fixed', 'token_bucket'], default: 'sliding' }
  },
  createdBy: { type: String, required: true },
  updatedBy: { type: String, required: true }
}, {
  timestamps: true
});

const ApiVersionSchema = new Schema<IApiVersion>({
  serviceId: { type: String, required: true, index: true },
  version: { type: String, required: true },
  status: { 
    type: String, 
    enum: ['active', 'deprecated', 'experimental'], 
    default: 'experimental',
    index: true 
  },
  releaseDate: { type: Date, required: true },
  deprecationDate: { type: Date },
  supportedUntil: { type: Date },
  backwardCompatibility: {
    compatible: { type: Boolean, default: true },
    breakingChanges: [{ type: String }],
    migrationGuide: { type: String }
  },
  features: [{ type: String }],
  deprecations: [{
    feature: { type: String, required: true },
    deprecatedIn: { type: String, required: true },
    removedIn: { type: String },
    alternative: { type: String }
  }]
}, {
  timestamps: true
});

const LoadBalancingStrategySchema = new Schema<ILoadBalancingStrategy>({
  name: { type: String, required: true, unique: true },
  type: { 
    type: String, 
    enum: ['round_robin', 'least_connections', 'weighted_round_robin', 'ip_hash', 'random', 'latency_based'], 
    required: true 
  },
  config: {
    weights: { type: Map, of: Number },
    healthCheckEnabled: { type: Boolean, default: true },
    stickySession: {
      enabled: { type: Boolean, default: false },
      cookieName: { type: String },
      ttl: { type: Number }
    }
  },
  enabled: { type: Boolean, default: true }
}, {
  timestamps: true
});

const RequestLogSchema = new Schema<IRequestLog>({
  requestId: { type: String, required: true, unique: true, index: true },
  method: { type: String, required: true, index: true },
  path: { type: String, required: true, index: true },
  query: { type: Schema.Types.Mixed },
  headers: { type: Schema.Types.Mixed },
  body: { type: Schema.Types.Mixed },
  client: {
    ip: { type: String, required: true, index: true },
    userAgent: { type: String },
    apiKey: { type: String },
    userId: { type: String, index: true }
  },
  routing: {
    selectedService: { type: String, index: true },
    selectedInstance: { type: String },
    loadBalancer: { type: String },
    circuitBreakerState: { type: String },
    routeTime: { type: Number }
  },
  response: {
    statusCode: { type: Number, required: true, index: true },
    headers: { type: Schema.Types.Mixed },
    body: { type: Schema.Types.Mixed },
    size: { type: Number },
    time: { type: Number, required: true }
  },
  errors: [{
    code: { type: String, required: true },
    message: { type: String, required: true },
    timestamp: { type: Date, required: true }
  }],
  timestamp: { type: Date, default: Date.now, index: true }
}, {
  timestamps: false
});

const CircuitBreakerStateSchema = new Schema<ICircuitBreakerState>({
  serviceId: { type: String, required: true, index: true },
  instanceId: { type: String, index: true },
  state: { 
    type: String, 
    enum: ['closed', 'open', 'half_open'], 
    default: 'closed',
    index: true 
  },
  failureCount: { type: Number, default: 0 },
  lastFailureTime: { type: Date },
  successCount: { type: Number, default: 0 },
  lastSuccessTime: { type: Date },
  nextAttempt: { type: Date },
  config: {
    failureThreshold: { type: Number, default: 5 },
    timeout: { type: Number, default: 60000 },
    resetTimeout: { type: Number, default: 30000 },
    monitoringPeriod: { type: Number, default: 10000 }
  },
  metrics: {
    totalRequests: { type: Number, default: 0 },
    successfulRequests: { type: Number, default: 0 },
    failedRequests: { type: Number, default: 0 },
    averageResponseTime: { type: Number, default: 0 }
  }
}, {
  timestamps: { createdAt: false, updatedAt: true }
});

const RateLimitSchema = new Schema<IRateLimit>({
  key: { type: String, required: true, index: true },
  type: { 
    type: String, 
    enum: ['ip', 'user', 'api_key', 'endpoint'], 
    required: true,
    index: true 
  },
  window: { type: Number, required: true },
  maxRequests: { type: Number, required: true },
  strategy: { 
    type: String, 
    enum: ['sliding', 'fixed', 'token_bucket'], 
    default: 'sliding' 
  },
  requests: [{
    timestamp: { type: Number, required: true },
    count: { type: Number, required: true }
  }],
  blocked: { type: Boolean, default: false, index: true },
  blockedUntil: { type: Date, index: true },
  lastRequest: { type: Date }
}, {
  timestamps: true
});

const ServiceHealthSchema = new Schema<IServiceHealth>({
  serviceId: { type: String, required: true, index: true },
  instanceId: { type: String, index: true },
  status: { 
    type: String, 
    enum: ['healthy', 'unhealthy', 'unknown'], 
    default: 'unknown',
    index: true 
  },
  checks: [{
    name: { type: String, required: true },
    status: { type: String, enum: ['pass', 'fail', 'warn'], required: true },
    responseTime: { type: Number },
    message: { type: String },
    lastCheck: { type: Date, required: true }
  }],
  overallScore: { type: Number, default: 0 },
  metadata: {
    cpuUsage: { type: Number },
    memoryUsage: { type: Number },
    diskUsage: { type: Number },
    networkLatency: { type: Number },
    errorRate: { type: Number }
  },
  lastUpdated: { type: Date, default: Date.now },
  nextCheck: { type: Date, required: true }
}, {
  timestamps: { createdAt: false, updatedAt: false }
});

// Indexes
ServiceInstanceSchema.index({ serviceId: 1, status: 1 });
ServiceInstanceSchema.index({ 'metadata.environment': 1, status: 1 });
ServiceInstanceSchema.index({ 'registration.lastHeartbeat': 1 });

RequestLogSchema.index({ timestamp: -1 });
RequestLogSchema.index({ 'client.ip': 1, timestamp: -1 });
RequestLogSchema.index({ 'routing.selectedService': 1, timestamp: -1 });

RateLimitSchema.index({ key: 1, type: 1 });
RateLimitSchema.index({ blocked: 1, blockedUntil: 1 });

ServiceHealthSchema.index({ serviceId: 1, lastUpdated: -1 });
ServiceHealthSchema.index({ status: 1, lastUpdated: -1 });

// Models
export const ServiceInstance = mongoose.model<IServiceInstance>('ServiceInstance', ServiceInstanceSchema);
export const RoutingRule = mongoose.model<IRoutingRule>('RoutingRule', RoutingRuleSchema);
export const ApiVersion = mongoose.model<IApiVersion>('ApiVersion', ApiVersionSchema);
export const LoadBalancingStrategy = mongoose.model<ILoadBalancingStrategy>('LoadBalancingStrategy', LoadBalancingStrategySchema);
export const RequestLog = mongoose.model<IRequestLog>('RequestLog', RequestLogSchema);
export const CircuitBreakerState = mongoose.model<ICircuitBreakerState>('CircuitBreakerState', CircuitBreakerStateSchema);
export const RateLimit = mongoose.model<IRateLimit>('RateLimit', RateLimitSchema);
export const ServiceHealth = mongoose.model<IServiceHealth>('ServiceHealth', ServiceHealthSchema);

export class DatabaseService {
  private logger = winston.createLogger({
    level: 'info',
    format: winston.format.combine(
      winston.format.timestamp(),
      winston.format.json()
    ),
    transports: [
      new winston.transports.Console()
    ]
  });

  constructor() {
    this.setupConnectionHandlers();
  }

  private setupConnectionHandlers(): void {
    mongoose.connection.on('connected', () => {
      this.logger.info('Connected to MongoDB');
    });

    mongoose.connection.on('error', (err) => {
      this.logger.error('MongoDB connection error:', err);
    });

    mongoose.connection.on('disconnected', () => {
      this.logger.warn('Disconnected from MongoDB');
    });
  }

  async initialize(): Promise<void> {
    try {
      const mongoUri = process.env.MONGODB_URI || 'mongodb://localhost:27017/complete-api-routing';
      
      await mongoose.connect(mongoUri, {
        maxPoolSize: 20,
        serverSelectionTimeoutMS: 5000,
        socketTimeoutMS: 45000,
        bufferCommands: false,
        retryWrites: true,
        w: 'majority'
      });

      this.logger.info('Database initialized successfully');
      
      // Create indexes
      await this.createIndexes();
    } catch (error) {
      this.logger.error('Failed to initialize database:', error);
      throw error;
    }
  }

  private async createIndexes(): Promise<void> {
    try {
      await Promise.all([
        ServiceInstance.createIndexes(),
        RoutingRule.createIndexes(),
        ApiVersion.createIndexes(),
        LoadBalancingStrategy.createIndexes(),
        RequestLog.createIndexes(),
        CircuitBreakerState.createIndexes(),
        RateLimit.createIndexes(),
        ServiceHealth.createIndexes()
      ]);
      
      this.logger.info('Database indexes created successfully');
    } catch (error) {
      this.logger.error('Failed to create indexes:', error);
      // Don't throw here as indexes might already exist
    }
  }

  async close(): Promise<void> {
    try {
      await mongoose.connection.close();
      this.logger.info('Database connection closed');
    } catch (error) {
      this.logger.error('Error closing database connection:', error);
      throw error;
    }
  }

  // Service Instance operations
  async registerServiceInstance(data: Partial<IServiceInstance>): Promise<IServiceInstance> {
    try {
      const instance = new ServiceInstance(data);
      return await instance.save();
    } catch (error) {
      this.logger.error('Error registering service instance:', error);
      throw error;
    }
  }

  async updateServiceInstance(instanceId: string, updates: Partial<IServiceInstance>): Promise<IServiceInstance | null> {
    try {
      return await ServiceInstance.findByIdAndUpdate(
        instanceId,
        { ...updates, 'registration.lastHeartbeat': new Date() },
        { new: true }
      );
    } catch (error) {
      this.logger.error('Error updating service instance:', error);
      throw error;
    }
  }

  async getServiceInstances(serviceId?: string, status?: string): Promise<IServiceInstance[]> {
    try {
      const query: any = {};
      if (serviceId) query.serviceId = serviceId;
      if (status) query.status = status;
      
      return await ServiceInstance.find(query).sort({ 'loadBalancing.priority': -1, 'loadBalancing.weight': -1 });
    } catch (error) {
      this.logger.error('Error getting service instances:', error);
      throw error;
    }
  }

  async deregisterServiceInstance(instanceId: string): Promise<boolean> {
    try {
      const result = await ServiceInstance.findByIdAndDelete(instanceId);
      return !!result;
    } catch (error) {
      this.logger.error('Error deregistering service instance:', error);
      throw error;
    }
  }

  // Routing Rule operations
  async createRoutingRule(data: Partial<IRoutingRule>): Promise<IRoutingRule> {
    try {
      const rule = new RoutingRule(data);
      return await rule.save();
    } catch (error) {
      this.logger.error('Error creating routing rule:', error);
      throw error;
    }
  }

  async getRoutingRules(enabled?: boolean): Promise<IRoutingRule[]> {
    try {
      const query: any = {};
      if (enabled !== undefined) query.enabled = enabled;
      
      return await RoutingRule.find(query).sort({ priority: -1 });
    } catch (error) {
      this.logger.error('Error getting routing rules:', error);
      throw error;
    }
  }

  async updateRoutingRule(ruleId: string, updates: Partial<IRoutingRule>): Promise<IRoutingRule | null> {
    try {
      return await RoutingRule.findByIdAndUpdate(ruleId, updates, { new: true });
    } catch (error) {
      this.logger.error('Error updating routing rule:', error);
      throw error;
    }
  }

  async deleteRoutingRule(ruleId: string): Promise<boolean> {
    try {
      const result = await RoutingRule.findByIdAndDelete(ruleId);
      return !!result;
    } catch (error) {
      this.logger.error('Error deleting routing rule:', error);
      throw error;
    }
  }

  // Request Log operations
  async logRequest(data: Partial<IRequestLog>): Promise<IRequestLog> {
    try {
      const log = new RequestLog(data);
      return await log.save();
    } catch (error) {
      this.logger.error('Error logging request:', error);
      throw error;
    }
  }

  async getRequestLogs(filters: {
    serviceId?: string;
    clientIp?: string;
    statusCode?: number;
    startDate?: Date;
    endDate?: Date;
    limit?: number;
  } = {}): Promise<IRequestLog[]> {
    try {
      const query: any = {};
      
      if (filters.serviceId) query['routing.selectedService'] = filters.serviceId;
      if (filters.clientIp) query['client.ip'] = filters.clientIp;
      if (filters.statusCode) query['response.statusCode'] = filters.statusCode;
      
      if (filters.startDate || filters.endDate) {
        query.timestamp = {};
        if (filters.startDate) query.timestamp.$gte = filters.startDate;
        if (filters.endDate) query.timestamp.$lte = filters.endDate;
      }
      
      return await RequestLog.find(query)
        .sort({ timestamp: -1 })
        .limit(filters.limit || 100);
    } catch (error) {
      this.logger.error('Error getting request logs:', error);
      throw error;
    }
  }

  // Circuit Breaker operations
  async getCircuitBreakerState(serviceId: string, instanceId?: string): Promise<ICircuitBreakerState | null> {
    try {
      const query: any = { serviceId };
      if (instanceId) query.instanceId = instanceId;
      
      return await CircuitBreakerState.findOne(query);
    } catch (error) {
      this.logger.error('Error getting circuit breaker state:', error);
      throw error;
    }
  }

  async updateCircuitBreakerState(serviceId: string, instanceId: string, updates: Partial<ICircuitBreakerState>): Promise<ICircuitBreakerState> {
    try {
      return await CircuitBreakerState.findOneAndUpdate(
        { serviceId, instanceId },
        updates,
        { upsert: true, new: true }
      );
    } catch (error) {
      this.logger.error('Error updating circuit breaker state:', error);
      throw error;
    }
  }

  // Rate Limit operations
  async checkRateLimit(key: string, type: string, window: number, maxRequests: number): Promise<{
    allowed: boolean;
    remaining: number;
    resetTime: number;
  }> {
    try {
      const now = Date.now();
      const windowStart = now - window;
      
      let rateLimit = await RateLimit.findOne({ key, type });
      
      if (!rateLimit) {
        rateLimit = new RateLimit({
          key,
          type,
          window,
          maxRequests,
          requests: [{ timestamp: now, count: 1 }],
          blocked: false
        });
      } else {
        // Clean old requests outside the window
        rateLimit.requests = rateLimit.requests.filter(req => req.timestamp > windowStart);
        
        // Add current request
        const lastRequest = rateLimit.requests[rateLimit.requests.length - 1];
        if (lastRequest && now - lastRequest.timestamp < 1000) {
          lastRequest.count++;
        } else {
          rateLimit.requests.push({ timestamp: now, count: 1 });
        }
      }
      
      const totalRequests = rateLimit.requests.reduce((sum, req) => sum + req.count, 0);
      const remaining = Math.max(0, maxRequests - totalRequests);
      const allowed = totalRequests <= maxRequests && !rateLimit.blocked;
      
      rateLimit.lastRequest = new Date(now);
      rateLimit.requests = rateLimit.requests.slice(-100); // Keep only last 100 requests
      
      await rateLimit.save();
      
      return {
        allowed,
        remaining,
        resetTime: now + window
      };
    } catch (error) {
      this.logger.error('Error checking rate limit:', error);
      // Fail open - allow request if rate limiting fails
      return {
        allowed: true,
        remaining: maxRequests,
        resetTime: Date.now() + window
      };
    }
  }

  // Health Check operations
  async updateServiceHealth(data: Partial<IServiceHealth>): Promise<IServiceHealth> {
    try {
      return await ServiceHealth.findOneAndUpdate(
        { serviceId: data.serviceId, instanceId: data.instanceId },
        data,
        { upsert: true, new: true }
      );
    } catch (error) {
      this.logger.error('Error updating service health:', error);
      throw error;
    }
  }

  async getServiceHealth(serviceId?: string): Promise<IServiceHealth[]> {
    try {
      const query: any = {};
      if (serviceId) query.serviceId = serviceId;
      
      return await ServiceHealth.find(query).sort({ overallScore: -1 });
    } catch (error) {
      this.logger.error('Error getting service health:', error);
      throw error;
    }
  }

  // Utility methods
  async getDatabaseStats(): Promise<any> {
    try {
      const stats = {
        serviceInstances: await ServiceInstance.countDocuments(),
        routingRules: await RoutingRule.countDocuments(),
        requestLogs: await RequestLog.countDocuments(),
        circuitBreakers: await CircuitBreakerState.countDocuments(),
        rateLimits: await RateLimit.countDocuments(),
        serviceHealth: await ServiceHealth.countDocuments()
      };
      return stats;
    } catch (error) {
      this.logger.error('Error getting database stats:', error);
      throw error;
    }
  }

  async healthCheck(): Promise<boolean> {
    try {
      await mongoose.connection.db.admin().ping();
      return true;
    } catch (error) {
      this.logger.error('Database health check failed:', error);
      return false;
    }
  }
}