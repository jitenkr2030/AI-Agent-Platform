import { EventEmitter } from 'events';
import { logger } from '../utils/logger';

export interface InferenceMetrics {
  modelId: string;
  latency: number;
  tokens: {
    prompt: number;
    completion: number;
    total: number;
  };
  cost: number;
  success: boolean;
  timestamp: Date;
  tenantId?: string;
  userId?: string;
}

export interface ModelMetrics {
  modelId: string;
  totalRequests: number;
  successfulRequests: number;
  failedRequests: number;
  totalLatency: number;
  averageLatency: number;
  minLatency: number;
  maxLatency: number;
  totalTokens: number;
  totalCost: number;
  averageCostPerRequest: number;
  errorRate: number;
  requestsPerMinute: number;
  tokensPerMinute: number;
  costPerMinute: number;
  lastRequestTime: Date;
}

export interface TenantMetrics {
  tenantId: string;
  totalRequests: number;
  totalTokens: number;
  totalCost: number;
  activeModels: Set<string>;
  averageLatency: number;
  errorRate: number;
  requestsPerMinute: number;
  lastActivity: Date;
}

export class MetricsCollector extends EventEmitter {
  private inferenceMetrics: InferenceMetrics[] = [];
  private modelMetrics: Map<string, ModelMetrics> = new Map();
  private tenantMetrics: Map<string, TenantMetrics> = new Map();
  private maxMetricsHistory = 10000; // Keep last 10k inference metrics
  private metricsRetentionPeriod = 24 * 60 * 60 * 1000; // 24 hours
  private cleanupInterval: NodeJS.Timeout | null = null;

  constructor() {
    super();
    this.startCleanup();
  }

  async recordInference(metrics: InferenceMetrics): Promise<void> {
    const timestamp = metrics.timestamp || new Date();
    const inferenceMetrics = { ...metrics, timestamp };

    // Add to history
    this.inferenceMetrics.push(inferenceMetrics);
    
    // Update model metrics
    this.updateModelMetrics(metrics.modelId, inferenceMetrics);
    
    // Update tenant metrics
    if (metrics.tenantId) {
      this.updateTenantMetrics(metrics.tenantId, inferenceMetrics);
    }

    // Emit event for real-time monitoring
    this.emit('inference_recorded', inferenceMetrics);

    // Clean up old metrics if we exceed the limit
    if (this.inferenceMetrics.length > this.maxMetricsHistory) {
      this.inferenceMetrics = this.inferenceMetrics.slice(-this.maxMetricsHistory);
    }

    logger.debug(`Recorded inference metrics for model ${metrics.modelId}`);
  }

  private updateModelMetrics(modelId: string, inferenceMetrics: InferenceMetrics): void {
    const existing = this.modelMetrics.get(modelId) || {
      modelId,
      totalRequests: 0,
      successfulRequests: 0,
      failedRequests: 0,
      totalLatency: 0,
      averageLatency: 0,
      minLatency: Infinity,
      maxLatency: 0,
      totalTokens: 0,
      totalCost: 0,
      averageCostPerRequest: 0,
      errorRate: 0,
      requestsPerMinute: 0,
      tokensPerMinute: 0,
      costPerMinute: 0,
      lastRequestTime: new Date(0)
    };

    // Update counts
    existing.totalRequests++;
    if (inferenceMetrics.success) {
      existing.successfulRequests++;
    } else {
      existing.failedRequests++;
    }

    // Update latency
    existing.totalLatency += inferenceMetrics.latency;
    existing.averageLatency = existing.totalLatency / existing.totalRequests;
    existing.minLatency = Math.min(existing.minLatency, inferenceMetrics.latency);
    existing.maxLatency = Math.max(existing.maxLatency, inferenceMetrics.latency);

    // Update tokens and cost
    existing.totalTokens += inferenceMetrics.tokens.total;
    existing.totalCost += inferenceMetrics.cost;
    existing.averageCostPerRequest = existing.totalCost / existing.totalRequests;

    // Calculate error rate
    existing.errorRate = (existing.failedRequests / existing.totalRequests) * 100;

    // Update rate calculations (simplified)
    this.updateRates(existing, inferenceMetrics.timestamp);

    existing.lastRequestTime = inferenceMetrics.timestamp;

    this.modelMetrics.set(modelId, existing);
  }

  private updateTenantMetrics(tenantId: string, inferenceMetrics: InferenceMetrics): void {
    const existing = this.tenantMetrics.get(tenantId) || {
      tenantId,
      totalRequests: 0,
      totalTokens: 0,
      totalCost: 0,
      activeModels: new Set(),
      averageLatency: 0,
      errorRate: 0,
      requestsPerMinute: 0,
      lastActivity: new Date(0)
    };

    // Update counts
    existing.totalRequests++;
    existing.totalTokens += inferenceMetrics.tokens.total;
    existing.totalCost += inferenceMetrics.cost;
    existing.activeModels.add(inferenceMetrics.modelId);

    // Update average latency
    existing.averageLatency = (existing.averageLatency * (existing.totalRequests - 1) + inferenceMetrics.latency) / existing.totalRequests;

    // Update error rate (simplified)
    if (!inferenceMetrics.success) {
      existing.errorRate = Math.min(existing.errorRate + 0.1, 100); // Simple increment
    }

    // Update activity time
    existing.lastActivity = inferenceMetrics.timestamp;

    // Update rate calculations
    this.updateTenantRates(existing, inferenceMetrics.timestamp);

    this.tenantMetrics.set(tenantId, existing);
  }

  private updateRates(metrics: ModelMetrics, currentTime: Date): void {
    // Calculate rates based on recent requests (last 5 minutes)
    const fiveMinutesAgo = new Date(currentTime.getTime() - 5 * 60 * 1000);
    
    const recentRequests = this.inferenceMetrics.filter(
      m => m.modelId === metrics.modelId && m.timestamp >= fiveMinutesAgo
    );

    const recentTokens = recentRequests.reduce((sum, m) => sum + m.tokens.total, 0);
    const recentCost = recentRequests.reduce((sum, m) => sum + m.cost, 0);

    metrics.requestsPerMinute = recentRequests.length / 5; // Per minute
    metrics.tokensPerMinute = recentTokens / 5; // Per minute
    metrics.costPerMinute = recentCost / 5; // Per minute
  }

  private updateTenantRates(metrics: TenantMetrics, currentTime: Date): void {
    const fiveMinutesAgo = new Date(currentTime.getTime() - 5 * 60 * 1000);
    
    const recentRequests = this.inferenceMetrics.filter(
      m => m.tenantId === metrics.tenantId && m.timestamp >= fiveMinutesAgo
    );

    metrics.requestsPerMinute = recentRequests.length / 5; // Per minute
  }

  async getModelMetrics(modelId: string): Promise<ModelMetrics | null> {
    return this.modelMetrics.get(modelId) || null;
  }

  async getAllModelMetrics(): Promise<ModelMetrics[]> {
    return Array.from(this.modelMetrics.values());
  }

  async getTenantMetrics(tenantId: string): Promise<TenantMetrics | null> {
    return this.tenantMetrics.get(tenantId) || null;
  }

  async getAllTenantMetrics(): Promise<TenantMetrics[]> {
    return Array.from(this.tenantMetrics.values()).map(m => ({
      ...m,
      activeModels: m.activeModels
    }));
  }

  async getInferenceHistory(
    modelId?: string,
    tenantId?: string,
    limit: number = 100,
    startTime?: Date,
    endTime?: Date
  ): Promise<InferenceMetrics[]> {
    let filtered = this.inferenceMetrics;

    if (modelId) {
      filtered = filtered.filter(m => m.modelId === modelId);
    }

    if (tenantId) {
      filtered = filtered.filter(m => m.tenantId === tenantId);
    }

    if (startTime) {
      filtered = filtered.filter(m => m.timestamp >= startTime);
    }

    if (endTime) {
      filtered = filtered.filter(m => m.timestamp <= endTime);
    }

    // Sort by timestamp (newest first) and limit
    return filtered
      .sort((a, b) => b.timestamp.getTime() - a.timestamp.getTime())
      .slice(0, limit);
  }

  async getAggregatedMetrics(
    period: '1h' | '6h' | '24h' | '7d' = '24h'
  ): Promise<any> {
    const now = new Date();
    let startTime: Date;

    switch (period) {
      case '1h':
        startTime = new Date(now.getTime() - 60 * 60 * 1000);
        break;
      case '6h':
        startTime = new Date(now.getTime() - 6 * 60 * 60 * 1000);
        break;
      case '24h':
        startTime = new Date(now.getTime() - 24 * 60 * 60 * 1000);
        break;
      case '7d':
        startTime = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
        break;
    }

    const periodMetrics = this.inferenceMetrics.filter(
      m => m.timestamp >= startTime
    );

    const totalRequests = periodMetrics.length;
    const successfulRequests = periodMetrics.filter(m => m.success).length;
    const failedRequests = totalRequests - successfulRequests;
    const totalTokens = periodMetrics.reduce((sum, m) => sum + m.tokens.total, 0);
    const totalCost = periodMetrics.reduce((sum, m) => sum + m.cost, 0);
    const averageLatency = totalRequests > 0 
      ? periodMetrics.reduce((sum, m) => sum + m.latency, 0) / totalRequests 
      : 0;

    // Group by model
    const modelBreakdown = new Map<string, any>();
    for (const metrics of periodMetrics) {
      if (!modelBreakdown.has(metrics.modelId)) {
        modelBreakdown.set(metrics.modelId, {
          modelId: metrics.modelId,
          requests: 0,
          tokens: 0,
          cost: 0
        });
      }
      
      const breakdown = modelBreakdown.get(metrics.modelId);
      breakdown.requests++;
      breakdown.tokens += metrics.tokens.total;
      breakdown.cost += metrics.cost;
    }

    return {
      period,
      startTime,
      endTime: now,
      totalRequests,
      successfulRequests,
      failedRequests,
      errorRate: totalRequests > 0 ? (failedRequests / totalRequests) * 100 : 0,
      totalTokens,
      totalCost,
      averageLatency,
      models: Array.from(modelBreakdown.values())
    };
  }

  private startCleanup(): void {
    this.cleanupInterval = setInterval(() => {
      this.cleanupOldMetrics();
    }, 60 * 60 * 1000); // Clean up every hour
  }

  private cleanupOldMetrics(): void {
    const cutoffTime = new Date(Date.now() - this.metricsRetentionPeriod);
    
    const initialCount = this.inferenceMetrics.length;
    this.inferenceMetrics = this.inferenceMetrics.filter(
      m => m.timestamp >= cutoffTime
    );
    
    const removedCount = initialCount - this.inferenceMetrics.length;
    
    if (removedCount > 0) {
      logger.info(`Cleaned up ${removedCount} old inference metrics`);
    }
  }

  // Reset metrics (useful for testing or maintenance)
  reset(): void {
    this.inferenceMetrics = [];
    this.modelMetrics.clear();
    this.tenantMetrics.clear();
    logger.info('Metrics collector reset');
  }

  // Export metrics for external systems
  exportMetrics(): string {
    return JSON.stringify({
      inferenceMetrics: this.inferenceMetrics,
      modelMetrics: Array.from(this.modelMetrics.entries()),
      tenantMetrics: Array.from(this.tenantMetrics.entries()).map(([tenantId, metrics]) => ({
        ...metrics,
        activeModels: Array.from(metrics.activeModels)
      }))
    }, null, 2);
  }

  async shutdown(): Promise<void> {
    if (this.cleanupInterval) {
      clearInterval(this.cleanupInterval);
      this.cleanupInterval = null;
    }
    
    logger.info('Metrics collector shutdown complete');
  }
}