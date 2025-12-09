import { EventEmitter } from 'events';
import { queryWithRetry, executeTenantQuery } from '../utils/database';
import { logger } from '../utils/logger';

export interface UsageRecord {
  id: string;
  tenantId: string;
  userId: string;
  subscriptionId?: string;
  resourceType: 'tokens' | 'requests' | 'storage' | 'compute' | 'api_calls';
  amount: number;
  cost: number;
  unitPrice: number;
  modelId?: string;
  requestId?: string;
  metadata?: Record<string, any>;
  timestamp: Date;
  period: string; // YYYY-MM format
}

export interface UsageSummary {
  totalUsage: number;
  totalCost: number;
  byResourceType: Record<string, { amount: number; cost: number }>;
  byModel: Record<string, { amount: number; cost: number }>;
  trends: {
    daily: Array<{ date: string; amount: number; cost: number }>;
    hourly: Array<{ hour: string; amount: number; cost: number }>;
  };
}

export class UsageTracker extends EventEmitter {
  private isInitialized = false;
  private batchQueue: UsageRecord[] = [];
  private batchSize = 100;
  private batchInterval = 5000; // 5 seconds

  constructor() {
    super();
    this.setupBatchProcessor();
  }

  async initialize(): Promise<void> {
    logger.info('Initializing Usage Tracker');
    
    try {
      // Create usage tracking table if it doesn't exist
      await this.createUsageTable();
      
      // Start batch processing
      this.startBatchProcessing();
      
      this.isInitialized = true;
      this.emit('initialized');
      
      logger.info('Usage Tracker initialized');
    } catch (error) {
      logger.error('Failed to initialize Usage Tracker:', error);
      throw error;
    }
  }

  async shutdown(): Promise<void> {
    // Process any remaining batched usage
    await this.processBatch();
    
    this.isInitialized = false;
    this.emit('shutdown');
    
    logger.info('Usage Tracker shutdown complete');
  }

  isReady(): boolean {
    return this.isInitialized;
  }

  private setupBatchProcessor(): void {
    setInterval(async () => {
      await this.processBatch();
    }, this.batchInterval);
  }

  private async createUsageTable(): Promise<void> {
    const createTableQuery = `
      CREATE TABLE IF NOT EXISTS usage_records (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        tenant_id VARCHAR(255) NOT NULL,
        user_id VARCHAR(255) NOT NULL,
        subscription_id VARCHAR(255),
        resource_type VARCHAR(50) NOT NULL,
        amount DECIMAL(20,6) NOT NULL,
        cost DECIMAL(20,6) NOT NULL,
        unit_price DECIMAL(20,6) NOT NULL,
        model_id VARCHAR(255),
        request_id VARCHAR(255),
        metadata JSONB,
        timestamp TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        period VARCHAR(7) NOT NULL, -- YYYY-MM format
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      
      CREATE INDEX IF NOT EXISTS idx_usage_records_tenant_period 
        ON usage_records (tenant_id, period);
      
      CREATE INDEX IF NOT EXISTS idx_usage_records_timestamp 
        ON usage_records (timestamp);
        
      CREATE INDEX IF NOT EXISTS idx_usage_records_resource_type 
        ON usage_records (resource_type);
        
      CREATE INDEX IF NOT EXISTS idx_usage_records_subscription 
        ON usage_records (subscription_id);
    `;

    await queryWithRetry(createTableQuery);
  }

  async recordUsage(usage: UsageRecord): Promise<void> {
    // Add to batch queue
    this.batchQueue.push(usage);
    
    // Process batch if it reaches the size limit
    if (this.batchQueue.length >= this.batchSize) {
      await this.processBatch();
    }
    
    this.emit('usage_recorded', usage);
  }

  async getUsage(
    tenantId: string, 
    period: string, 
    resourceType?: string,
    limit: number = 1000,
    offset: number = 0
  ): Promise<UsageRecord[]> {
    let query = `
      SELECT id, tenant_id, user_id, subscription_id, resource_type, amount, cost, 
             unit_price, model_id, request_id, metadata, timestamp, period
      FROM usage_records 
      WHERE tenant_id = $1 AND period = $2
    `;
    
    const params: any[] = [tenantId, period];
    
    if (resourceType) {
      query += ` AND resource_type = $3`;
      params.push(resourceType);
    }
    
    query += ` ORDER BY timestamp DESC LIMIT $${params.length + 1} OFFSET $${params.length + 2}`;
    params.push(limit, offset);
    
    const result = await executeTenantQuery(tenantId, query, params);
    
    return result.rows.map(row => ({
      id: row.id,
      tenantId: row.tenant_id,
      userId: row.user_id,
      subscriptionId: row.subscription_id,
      resourceType: row.resource_type,
      amount: parseFloat(row.amount),
      cost: parseFloat(row.cost),
      unitPrice: parseFloat(row.unit_price),
      modelId: row.model_id,
      requestId: row.request_id,
      metadata: row.metadata,
      timestamp: new Date(row.timestamp),
      period: row.period
    }));
  }

  async getUsageSummary(tenantId: string, period: string): Promise<UsageSummary> {
    const query = `
      SELECT 
        resource_type,
        SUM(amount) as total_amount,
        SUM(cost) as total_cost,
        model_id,
        COUNT(*) as record_count
      FROM usage_records 
      WHERE tenant_id = $1 AND period = $2
      GROUP BY resource_type, model_id
      ORDER BY total_cost DESC
    `;
    
    const result = await executeTenantQuery(tenantId, query, [tenantId, period]);
    
    const byResourceType: Record<string, { amount: number; cost: number }> = {};
    const byModel: Record<string, { amount: number; cost: number }> = {};
    let totalUsage = 0;
    let totalCost = 0;
    
    result.rows.forEach(row => {
      const amount = parseFloat(row.total_amount);
      const cost = parseFloat(row.total_cost);
      
      // Group by resource type
      if (!byResourceType[row.resource_type]) {
        byResourceType[row.resource_type] = { amount: 0, cost: 0 };
      }
      byResourceType[row.resource_type].amount += amount;
      byResourceType[row.resource_type].cost += cost;
      
      // Group by model
      if (row.model_id) {
        if (!byModel[row.model_id]) {
          byModel[row.model_id] = { amount: 0, cost: 0 };
        }
        byModel[row.model_id].amount += amount;
        byModel[row.model_id].cost += cost;
      }
      
      totalUsage += amount;
      totalCost += cost;
    });
    
    // Get trends
    const trends = await this.getUsageTrends(tenantId, period);
    
    return {
      totalUsage,
      totalCost,
      byResourceType,
      byModel,
      trends
    };
  }

  async calculateUsageSummary(usageRecords: UsageRecord[]): Promise<any> {
    const summary = {
      tokens: 0,
      requests: 0,
      storage: 0,
      compute: 0,
      api_calls: 0,
      cost: 0
    };
    
    usageRecords.forEach(usage => {
      summary[usage.resourceType] = (summary as any)[usage.resourceType] + usage.amount;
      summary.cost += usage.cost;
    });
    
    return summary;
  }

  async getUsageTrends(tenantId: string, period: string): Promise<any> {
    // Get daily trends
    const dailyQuery = `
      SELECT 
        DATE(timestamp) as date,
        SUM(amount) as total_amount,
        SUM(cost) as total_cost
      FROM usage_records 
      WHERE tenant_id = $1 AND period = $2
      GROUP BY DATE(timestamp)
      ORDER BY date
    `;
    
    const dailyResult = await executeTenantQuery(tenantId, dailyQuery, [tenantId, period]);
    
    const daily = dailyResult.rows.map(row => ({
      date: row.date,
      amount: parseFloat(row.total_amount),
      cost: parseFloat(row.total_cost)
    }));
    
    // Get hourly trends for current day
    const hourlyQuery = `
      SELECT 
        EXTRACT(hour FROM timestamp) as hour,
        SUM(amount) as total_amount,
        SUM(cost) as total_cost
      FROM usage_records 
      WHERE tenant_id = $1 
        AND period = $2
        AND DATE(timestamp) = CURRENT_DATE
      GROUP BY EXTRACT(hour FROM timestamp)
      ORDER BY hour
    `;
    
    const hourlyResult = await executeTenantQuery(tenantId, hourlyQuery, [tenantId, period]);
    
    const hourly = hourlyResult.rows.map(row => ({
      hour: `${Math.floor(row.hour).toString().padStart(2, '0')}:00`,
      amount: parseFloat(row.total_amount),
      cost: parseFloat(row.total_cost)
    }));
    
    return { daily, hourly };
  }

  async getUsageStats(tenantId: string, days: number = 30): Promise<any> {
    const query = `
      SELECT 
        COUNT(*) as total_records,
        SUM(amount) as total_usage,
        SUM(cost) as total_cost,
        AVG(amount) as avg_usage_per_record,
        MAX(timestamp) as last_usage,
        MIN(timestamp) as first_usage
      FROM usage_records 
      WHERE tenant_id = $1 
        AND timestamp >= NOW() - INTERVAL '${days} days'
    `;
    
    const result = await executeTenantQuery(tenantId, query, [tenantId]);
    
    return {
      period: `${days} days`,
      totalRecords: parseInt(result.rows[0].total_records) || 0,
      totalUsage: parseFloat(result.rows[0].total_usage) || 0,
      totalCost: parseFloat(result.rows[0].total_cost) || 0,
      averageUsagePerRecord: parseFloat(result.rows[0].avg_usage_per_record) || 0,
      lastUsage: result.rows[0].last_usage ? new Date(result.rows[0].last_usage) : null,
      firstUsage: result.rows[0].first_usage ? new Date(result.rows[0].first_usage) : null
    };
  }

  async exportUsageData(
    tenantId: string, 
    startDate: Date, 
    endDate: Date, 
    format: 'csv' | 'json' = 'csv'
  ): Promise<string> {
    const query = `
      SELECT 
        timestamp,
        resource_type,
        amount,
        cost,
        unit_price,
        model_id,
        request_id,
        metadata
      FROM usage_records 
      WHERE tenant_id = $1 
        AND timestamp >= $2 
        AND timestamp <= $3
      ORDER BY timestamp DESC
    `;
    
    const result = await executeTenantQuery(tenantId, query, [
      tenantId, 
      startDate.toISOString(), 
      endDate.toISOString()
    ]);
    
    if (format === 'json') {
      return JSON.stringify(result.rows, null, 2);
    }
    
    // Generate CSV
    const headers = [
      'timestamp',
      'resource_type',
      'amount',
      'cost',
      'unit_price',
      'model_id',
      'request_id',
      'metadata'
    ];
    
    const csvRows = [headers.join(',')];
    
    result.rows.forEach(row => {
      const csvRow = [
        row.timestamp,
        row.resource_type,
        row.amount,
        row.cost,
        row.unit_price,
        row.model_id || '',
        row.request_id || '',
        row.metadata ? JSON.stringify(row.metadata).replace(/"/g, '""') : ''
      ].join(',');
      
      csvRows.push(csvRow);
    });
    
    return csvRows.join('\n');
  }

  async cleanupOldUsage(retentionDays: number = 365): Promise<number> {
    const cutoffDate = new Date(Date.now() - retentionDays * 24 * 60 * 60 * 1000);
    
    const deleteQuery = `
      DELETE FROM usage_records 
      WHERE timestamp < $1
    `;
    
    const result = await queryWithRetry(deleteQuery, [cutoffDate]);
    
    const deletedCount = result.rowCount || 0;
    logger.info(`Cleaned up ${deletedCount} old usage records older than ${retentionDays} days`);
    
    return deletedCount;
  }

  // Batch processing methods
  private startBatchProcessing(): void {
    // Already set up in constructor with setInterval
  }

  private async processBatch(): Promise<void> {
    if (this.batchQueue.length === 0) {
      return;
    }
    
    const batch = this.batchQueue.splice(0, this.batchSize);
    
    try {
      const insertQuery = `
        INSERT INTO usage_records (
          tenant_id, user_id, subscription_id, resource_type, amount, cost, 
          unit_price, model_id, request_id, metadata, timestamp, period
        ) VALUES 
      `;
      
      const values = [];
      const params: any[] = [];
      
      batch.forEach((usage, index) => {
        const baseIndex = index * 12;
        values.push(`($${baseIndex + 1}, $${baseIndex + 2}, $${baseIndex + 3}, $${baseIndex + 4}, 
                     $${baseIndex + 5}, $${baseIndex + 6}, $${baseIndex + 7}, $${baseIndex + 8}, 
                     $${baseIndex + 9}, $${baseIndex + 10}, $${baseIndex + 11}, $${baseIndex + 12})`);
        
        params.push(
          usage.tenantId,
          usage.userId,
          usage.subscriptionId || null,
          usage.resourceType,
          usage.amount,
          usage.cost,
          usage.unitPrice,
          usage.modelId || null,
          usage.requestId || null,
          usage.metadata ? JSON.stringify(usage.metadata) : null,
          usage.timestamp.toISOString(),
          usage.period
        );
      });
      
      const finalQuery = insertQuery + values.join(', ') + `
        ON CONFLICT (id) DO UPDATE SET
          amount = EXCLUDED.amount,
          cost = EXCLUDED.cost,
          updated_at = NOW()
      `;
      
      await queryWithRetry(finalQuery, params);
      
      logger.debug(`Processed batch of ${batch.length} usage records`);
      
    } catch (error) {
      logger.error('Failed to process usage batch:', error);
      
      // Re-add failed records to queue for retry
      this.batchQueue.unshift(...batch);
      
      // If queue gets too large, log warning
      if (this.batchQueue.length > 10000) {
        logger.warn(`Usage tracking queue has grown to ${this.batchQueue.length} records`);
      }
    }
  }

  // Real-time usage tracking methods
  async trackTokens(
    tenantId: string, 
    userId: string, 
    modelId: string, 
    tokens: number, 
    cost: number,
    requestId?: string,
    metadata?: any
  ): Promise<void> {
    await this.recordUsage({
      id: '', // Will be generated by database
      tenantId,
      userId,
      resourceType: 'tokens',
      amount: tokens,
      cost,
      unitPrice: cost / tokens,
      modelId,
      requestId,
      metadata,
      timestamp: new Date(),
      period: this.getCurrentPeriod()
    });
  }

  async trackRequest(
    tenantId: string,
    userId: string,
    resourceType: string,
    amount: number = 1,
    cost: number = 0,
    metadata?: any
  ): Promise<void> {
    await this.recordUsage({
      id: '',
      tenantId,
      userId,
      resourceType: resourceType as any,
      amount,
      cost,
      unitPrice: amount > 0 ? cost / amount : 0,
      metadata,
      timestamp: new Date(),
      period: this.getCurrentPeriod()
    });
  }

  private getCurrentPeriod(): string {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  }

  // Analytics methods
  async getTopModels(tenantId: string, period: string, limit: number = 10): Promise<any[]> {
    const query = `
      SELECT 
        model_id,
        SUM(amount) as total_tokens,
        SUM(cost) as total_cost,
        COUNT(*) as request_count
      FROM usage_records 
      WHERE tenant_id = $1 AND period = $2 AND model_id IS NOT NULL
      GROUP BY model_id
      ORDER BY total_cost DESC
      LIMIT $3
    `;
    
    const result = await executeTenantQuery(tenantId, query, [tenantId, period, limit]);
    
    return result.rows.map(row => ({
      modelId: row.model_id,
      totalTokens: parseFloat(row.total_tokens),
      totalCost: parseFloat(row.total_cost),
      requestCount: parseInt(row.request_count),
      averageCostPerToken: parseFloat(row.total_cost) / parseFloat(row.total_tokens)
    }));
  }

  async getUsageForecast(tenantId: string, daysAhead: number = 7): Promise<any> {
    // Simple linear regression based on historical usage
    const query = `
      SELECT 
        DATE(timestamp) as date,
        SUM(cost) as daily_cost,
        SUM(amount) as daily_usage
      FROM usage_records 
      WHERE tenant_id = $1 
        AND timestamp >= NOW() - INTERVAL '30 days'
      GROUP BY DATE(timestamp)
      ORDER BY date
    `;
    
    const result = await executeTenantQuery(tenantId, query, [tenantId]);
    
    if (result.rows.length < 7) {
      return {
        forecast: [],
        confidence: 'low',
        message: 'Insufficient historical data for accurate forecasting'
      };
    }
    
    // Simple trend calculation
    const dailyData = result.rows.map((row, index) => ({
      day: index,
      cost: parseFloat(row.daily_cost),
      usage: parseFloat(row.daily_usage)
    }));
    
    // Calculate trend (simple linear regression)
    const n = dailyData.length;
    const sumX = dailyData.reduce((sum, d) => sum + d.day, 0);
    const sumY = dailyData.reduce((sum, d) => sum + d.cost, 0);
    const sumXY = dailyData.reduce((sum, d) => sum + d.day * d.cost, 0);
    const sumX2 = dailyData.reduce((sum, d) => sum + d.day * d.day, 0);
    
    const slope = (n * sumXY - sumX * sumY) / (n * sumX2 - sumX * sumX);
    const intercept = (sumY - slope * sumX) / n;
    
    const forecast = [];
    for (let i = 1; i <= daysAhead; i++) {
      const day = n + i;
      const predictedCost = slope * day + intercept;
      const predictedUsage = predictedCost / (sumY / n) * (sumX / n); // Simplified estimation
      
      forecast.push({
        date: new Date(Date.now() + i * 24 * 60 * 60 * 1000),
        predictedCost: Math.max(0, predictedCost),
        predictedUsage: Math.max(0, predictedUsage)
      });
    }
    
    return {
      forecast,
      confidence: n >= 14 ? 'high' : n >= 7 ? 'medium' : 'low',
      trend: slope > 0 ? 'increasing' : slope < 0 ? 'decreasing' : 'stable'
    };
  }
}