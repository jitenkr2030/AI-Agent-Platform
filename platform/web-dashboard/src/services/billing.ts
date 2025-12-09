import { DatabaseService } from './database';
import { RedisService } from './redis';
import { SocketService } from './socket';
import { Logger } from '../utils/logger';
import { v4 as uuidv4 } from 'uuid';

export interface UsageRecord {
  id: string;
  userId: string;
  serviceName: string;
  operationType: string;
  usageAmount: number;
  cost: number;
  timestamp: Date;
  metadata: Record<string, any>;
}

export interface BillingAccount {
  id: string;
  userId: string;
  status: 'active' | 'suspended' | 'closed';
  currency: string;
  billingCycle: 'monthly' | 'yearly';
  nextBillingDate: Date;
  totalUsage: number;
  totalCost: number;
  lastInvoiceId?: string;
  paymentMethodId?: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface Invoice {
  id: string;
  accountId: string;
  invoiceNumber: string;
  status: 'draft' | 'sent' | 'paid' | 'overdue' | 'cancelled';
  billingPeriod: {
    start: Date;
    end: Date;
  };
  subtotal: number;
  tax: number;
  total: number;
  currency: string;
  lineItems: InvoiceLineItem[];
  createdAt: Date;
  dueDate: Date;
  paidAt?: Date;
  paymentMethod?: string;
}

export interface InvoiceLineItem {
  id: string;
  description: string;
  quantity: number;
  unitPrice: number;
  totalPrice: number;
  serviceName: string;
  operationType: string;
  usagePeriod: {
    start: Date;
    end: Date;
  };
}

export interface PricingTier {
  id: string;
  name: string;
  serviceName: string;
  operationType: string;
  basePrice: number;
  unitPrice: number;
  freeTierLimit: number;
  tierLimit?: number;
  currency: string;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export interface UsageAnalytics {
  totalUsers: number;
  activeUsers: number;
  totalRevenue: number;
  revenueByService: Record<string, number>;
  revenueByTier: Record<string, number>;
  usageTrends: UsageTrend[];
  topUsers: TopUser[];
  monthlyRecurringRevenue: number;
  averageRevenuePerUser: number;
  churnRate: number;
  growthRate: number;
}

export interface UsageTrend {
  date: string;
  totalUsage: number;
  totalCost: number;
  activeUsers: number;
  newUsers: number;
}

export interface TopUser {
  userId: string;
  email: string;
  totalUsage: number;
  totalCost: number;
  usageByService: Record<string, number>;
}

export class BillingService {
  private static instance: BillingService;
  private database: DatabaseService;
  private redis: RedisService;
  private socketService: SocketService;
  private logger: Logger;
  private pricingTiers: Map<string, PricingTier> = new Map();

  private constructor() {
    this.database = DatabaseService.getInstance();
    this.redis = RedisService.getInstance();
    this.socketService = SocketService.getInstance();
    this.logger = new Logger('BillingService');
  }

  public static getInstance(): BillingService {
    if (!BillingService.instance) {
      BillingService.instance = new BillingService();
    }
    return BillingService.instance;
  }

  public async initialize(): Promise<void> {
    try {
      // Initialize pricing tiers
      await this.initializePricingTiers();
      
      // Start billing cycle processing
      this.startBillingCycleProcessing();
      
      this.logger.info('Billing service initialized');
    } catch (error) {
      this.logger.error('Failed to initialize billing service', error);
      throw error;
    }
  }

  private async initializePricingTiers(): Promise<void> {
    const defaultTiers: PricingTier[] = [
      {
        id: uuidv4(),
        name: 'API Gateway - Free Tier',
        serviceName: 'api-gateway',
        operationType: 'request',
        basePrice: 0,
        unitPrice: 0,
        freeTierLimit: 1000,
        currency: 'USD',
        isActive: true,
        createdAt: new Date(),
        updatedAt: new Date()
      },
      {
        id: uuidv4(),
        name: 'API Gateway - Standard',
        serviceName: 'api-gateway',
        operationType: 'request',
        basePrice: 0,
        unitPrice: 0.001,
        freeTierLimit: 1000,
        tierLimit: 100000,
        currency: 'USD',
        isActive: true,
        createdAt: new Date(),
        updatedAt: new Date()
      },
      {
        id: uuidv4(),
        name: 'API Gateway - Premium',
        serviceName: 'api-gateway',
        operationType: 'request',
        basePrice: 29.99,
        unitPrice: 0.0008,
        freeTierLimit: 0,
        currency: 'USD',
        isActive: true,
        createdAt: new Date(),
        updatedAt: new Date()
      },
      {
        id: uuidv4(),
        name: 'Agent Engine - Standard',
        serviceName: 'agent-engine',
        operationType: 'agent_run',
        basePrice: 0,
        unitPrice: 0.05,
        freeTierLimit: 10,
        currency: 'USD',
        isActive: true,
        createdAt: new Date(),
        updatedAt: new Date()
      },
      {
        id: uuidv4(),
        name: 'RAG Engine - Standard',
        serviceName: 'rag-engine',
        operationType: 'query',
        basePrice: 0,
        unitPrice: 0.02,
        freeTierLimit: 100,
        currency: 'USD',
        isActive: true,
        createdAt: new Date(),
        updatedAt: new Date()
      },
      {
        id: uuidv4(),
        name: 'Vector DB - Standard',
        serviceName: 'vector-db',
        operationType: 'vector_operation',
        basePrice: 0,
        unitPrice: 0.001,
        freeTierLimit: 1000,
        currency: 'USD',
        isActive: true,
        createdAt: new Date(),
        updatedAt: new Date()
      },
      {
        id: uuidv4(),
        name: 'Model Hosting - Standard',
        serviceName: 'model-hosting',
        operationType: 'inference',
        basePrice: 0.10,
        unitPrice: 0.001,
        freeTierLimit: 0,
        currency: 'USD',
        isActive: true,
        createdAt: new Date(),
        updatedAt: new Date()
      }
    ];

    for (const tier of defaultTiers) {
      this.pricingTiers.set(tier.id, tier);
    }

    this.logger.info('Pricing tiers initialized', {
      count: this.pricingTiers.size
    });
  }

  private startBillingCycleProcessing(): void {
    // Process billing cycles daily at midnight
    setInterval(async () => {
      try {
        await this.processBillingCycles();
      } catch (error) {
        this.logger.error('Billing cycle processing error', error);
      }
    }, 24 * 60 * 60 * 1000); // 24 hours

    this.logger.info('Billing cycle processing started');
  }

  public async recordUsage(usageData: {
    userId: string;
    serviceName: string;
    operationType: string;
    usageAmount: number;
    metadata?: Record<string, any>;
  }): Promise<UsageRecord> {
    try {
      const pricingTier = this.findPricingTier(usageData.serviceName, usageData.operationType);
      
      if (!pricingTier) {
        throw new Error(`No pricing tier found for ${usageData.serviceName}.${usageData.operationType}`);
      }

      // Calculate cost
      const cost = this.calculateCost(usageData.usageAmount, pricingTier);
      
      const usageRecord: UsageRecord = {
        id: uuidv4(),
        userId: usageData.userId,
        serviceName: usageData.serviceName,
        operationType: usageData.operationType,
        usageAmount: usageData.usageAmount,
        cost,
        timestamp: new Date(),
        metadata: usageData.metadata || {}
      };

      // Store usage record
      await this.database.createUsageRecord(usageRecord);

      // Update real-time usage cache
      await this.updateUsageCache(usageRecord);

      // Broadcast usage update
      await this.broadcastUsageUpdate(usageRecord);

      this.logger.debug('Usage recorded', {
        userId: usageData.userId,
        serviceName: usageData.serviceName,
        operationType: usageData.operationType,
        amount: usageData.usageAmount,
        cost
      });

      return usageRecord;
    } catch (error) {
      this.logger.error('Failed to record usage', {
        userId: usageData.userId,
        serviceName: usageData.serviceName,
        error: error instanceof Error ? error.message : error
      });
      throw error;
    }
  }

  private findPricingTier(serviceName: string, operationType: string): PricingTier | null {
    for (const tier of this.pricingTiers.values()) {
      if (tier.serviceName === serviceName && 
          tier.operationType === operationType && 
          tier.isActive) {
        return tier;
      }
    }
    return null;
  }

  private calculateCost(usageAmount: number, pricingTier: PricingTier): number {
    // Check if usage is within free tier
    if (usageAmount <= pricingTier.freeTierLimit) {
      return 0;
    }

    // Calculate billable usage (usage above free tier)
    const billableUsage = Math.max(0, usageAmount - pricingTier.freeTierLimit);
    
    // Apply tier limits if specified
    let finalBillableUsage = billableUsage;
    if (pricingTier.tierLimit && billableUsage > pricingTier.tierLimit) {
      finalBillableUsage = pricingTier.tierLimit;
    }

    // Calculate total cost (base price + usage cost)
    const usageCost = finalBillableUsage * pricingTier.unitPrice;
    const totalCost = pricingTier.basePrice + usageCost;

    return Math.round(totalCost * 100) / 100; // Round to 2 decimal places
  }

  private async updateUsageCache(usageRecord: UsageRecord): Promise<void> {
    try {
      const userUsageKey = `usage:${usageRecord.userId}`;
      const serviceUsageKey = `usage:${usageRecord.serviceName}`;
      
      // Update user usage cache
      const currentUserUsage = await this.redis.client.get(userUsageKey) || '0';
      const newUserUsage = parseFloat(currentUserUsage) + usageRecord.usageAmount;
      await this.redis.client.setEx(userUsageKey, 86400, newUserUsage.toString()); // 24 hours

      // Update service usage cache
      const currentServiceUsage = await this.redis.client.get(serviceUsageKey) || '0';
      const newServiceUsage = parseFloat(currentServiceUsage) + usageRecord.usageAmount;
      await this.redis.client.setEx(serviceUsageKey, 86400, newServiceUsage.toString());

      // Update user cost cache
      const userCostKey = `cost:${usageRecord.userId}`;
      const currentUserCost = await this.redis.client.get(userCostKey) || '0';
      const newUserCost = parseFloat(currentUserCost) + usageRecord.cost;
      await this.redis.client.setEx(userCostKey, 86400, newUserCost.toString());
    } catch (error) {
      this.logger.error('Failed to update usage cache', {
        usageRecordId: usageRecord.id,
        error: error instanceof Error ? error.message : error
      });
    }
  }

  private async broadcastUsageUpdate(usageRecord: UsageRecord): Promise<void> {
    try {
      await this.socketService.broadcastToUser(usageRecord.userId, 'usage_update', usageRecord);
      await this.socketService.broadcastToRoom('admin_room', 'service_usage', usageRecord);
    } catch (error) {
      this.logger.error('Failed to broadcast usage update', {
        usageRecordId: usageRecord.id,
        error: error instanceof Error ? error.message : error
      });
    }
  }

  public async getUserUsage(userId: string, dateRange?: { start: Date; end: Date }): Promise<UsageRecord[]> {
    try {
      // Get usage from database
      let query = `
        SELECT * FROM usage_records 
        WHERE user_id = $1
      `;
      
      const params: any[] = [userId];
      
      if (dateRange) {
        query += ' AND timestamp >= $2 AND timestamp <= $3';
        params.push(dateRange.start, dateRange.end);
      }
      
      query += ' ORDER BY timestamp DESC';
      
      const result = await this.database.query(query, params);
      
      return result.rows.map(row => ({
        id: row.id,
        userId: row.user_id,
        serviceName: row.service_name,
        operationType: row.operation_type,
        usageAmount: parseFloat(row.usage_amount),
        cost: parseFloat(row.cost),
        timestamp: row.timestamp,
        metadata: JSON.parse(row.metadata || '{}')
      }));
    } catch (error) {
      this.logger.error('Failed to get user usage', {
        userId,
        dateRange,
        error: error instanceof Error ? error.message : error
      });
      throw error;
    }
  }

  public async getUserUsageSummary(userId: string, dateRange?: { start: Date; end: Date }): Promise<any> {
    try {
      const usage = await this.getUserUsage(userId, dateRange);
      
      const summary = {
        totalUsage: 0,
        totalCost: 0,
        usageByService: {} as Record<string, number>,
        usageByOperation: {} as Record<string, number>,
        costByService: {} as Record<string, number>,
        costByOperation: {} as Record<string, number>,
        dailyUsage: {} as Record<string, number>,
        dailyCost: {} as Record<string, number>
      };

      for (const record of usage) {
        summary.totalUsage += record.usageAmount;
        summary.totalCost += record.cost;
        
        // By service
        summary.usageByService[record.serviceName] = 
          (summary.usageByService[record.serviceName] || 0) + record.usageAmount;
        summary.costByService[record.serviceName] = 
          (summary.costByService[record.serviceName] || 0) + record.cost;
        
        // By operation
        const operationKey = `${record.serviceName}.${record.operationType}`;
        summary.usageByOperation[operationKey] = 
          (summary.usageByOperation[operationKey] || 0) + record.usageAmount;
        summary.costByOperation[operationKey] = 
          (summary.costByOperation[operationKey] || 0) + record.cost;
        
        // By day
        const day = record.timestamp.toISOString().split('T')[0];
        summary.dailyUsage[day] = (summary.dailyUsage[day] || 0) + record.usageAmount;
        summary.dailyCost[day] = (summary.dailyCost[day] || 0) + record.cost;
      }

      return summary;
    } catch (error) {
      this.logger.error('Failed to get user usage summary', {
        userId,
        error: error instanceof Error ? error.message : error
      });
      throw error;
    }
  }

  public async getBillingAnalytics(dateRange?: { start: Date; end: Date }): Promise<UsageAnalytics> {
    try {
      const startDate = dateRange?.start || new Date(Date.now() - 30 * 24 * 60 * 60 * 1000); // 30 days ago
      const endDate = dateRange?.end || new Date();

      // Get usage analytics from database
      const analytics = await this.database.getUsageAnalytics('all', { start: startDate, end: endDate });
      
      let totalRevenue = 0;
      let totalUsage = 0;
      const revenueByService: Record<string, number> = {};
      const usageTrends: UsageTrend[] = [];
      
      // Process analytics data
      for (const record of analytics) {
        const cost = parseFloat(record.total_cost);
        const usage = parseFloat(record.total_usage);
        
        totalRevenue += cost;
        totalUsage += usage;
        
        revenueByService[record.service_name] = 
          (revenueByService[record.service_name] || 0) + cost;
      }

      // Get top users
      const topUsersQuery = `
        SELECT 
          ur.user_id,
          u.email,
          SUM(ur.usage_amount) as total_usage,
          SUM(ur.cost) as total_cost,
          COUNT(DISTINCT ur.service_name) as services_used
        FROM usage_records ur
        JOIN users u ON ur.user_id = u.id
        WHERE ur.timestamp >= $1 AND ur.timestamp <= $2
        GROUP BY ur.user_id, u.email
        ORDER BY total_cost DESC
        LIMIT 10
      `;
      
      const topUsersResult = await this.database.query(topUsersQuery, [startDate, endDate]);
      const topUsers: TopUser[] = topUsersResult.rows.map(row => ({
        userId: row.user_id,
        email: row.email,
        totalUsage: parseFloat(row.total_usage),
        totalCost: parseFloat(row.total_cost),
        usageByService: {} // Would need additional queries to get this detail
      }));

      // Get daily usage trends
      const trendsQuery = `
        SELECT 
          DATE(timestamp) as date,
          SUM(usage_amount) as total_usage,
          SUM(cost) as total_cost,
          COUNT(DISTINCT user_id) as active_users,
          COUNT(DISTINCT user_id) FILTER (WHERE timestamp >= CURRENT_DATE) as new_users
        FROM usage_records 
        WHERE timestamp >= $1 AND timestamp <= $2
        GROUP BY DATE(timestamp)
        ORDER BY date
      `;
      
      const trendsResult = await this.database.query(trendsQuery, [startDate, endDate]);
      const trends: UsageTrend[] = trendsResult.rows.map(row => ({
        date: row.date,
        totalUsage: parseFloat(row.total_usage),
        totalCost: parseFloat(row.total_cost),
        activeUsers: parseInt(row.active_users),
        newUsers: parseInt(row.new_users)
      }));

      // Get total users count
      const usersQuery = 'SELECT COUNT(*) as total_users FROM users WHERE status = \'active\'';
      const usersResult = await this.database.query(usersQuery);
      const totalUsers = parseInt(usersResult.rows[0].total_users);

      // Get active users (used service in date range)
      const activeUsersQuery = `
        SELECT COUNT(DISTINCT user_id) as active_users 
        FROM usage_records 
        WHERE timestamp >= $1 AND timestamp <= $2
      `;
      const activeUsersResult = await this.database.query(activeUsersQuery, [startDate, endDate]);
      const activeUsers = parseInt(activeUsersResult.rows[0].active_users);

      return {
        totalUsers,
        activeUsers,
        totalRevenue,
        revenueByService,
        revenueByTier: {}, // Would need tier-specific aggregation
        usageTrends: trends,
        topUsers,
        monthlyRecurringRevenue: totalRevenue, // Simplified calculation
        averageRevenuePerUser: activeUsers > 0 ? totalRevenue / activeUsers : 0,
        churnRate: 0, // Would need historical data
        growthRate: 0 // Would need comparative analysis
      };
    } catch (error) {
      this.logger.error('Failed to get billing analytics', {
        dateRange,
        error: error instanceof Error ? error.message : error
      });
      throw error;
    }
  }

  private async processBillingCycles(): Promise<void> {
    try {
      // This would process recurring billing for subscribed users
      // Generate invoices for users with active billing cycles
      
      this.logger.info('Billing cycle processing completed');
    } catch (error) {
      this.logger.error('Billing cycle processing failed', error);
    }
  }

  public async getPricingTiers(): Promise<PricingTier[]> {
    return Array.from(this.pricingTiers.values());
  }

  public async createPricingTier(tier: Omit<PricingTier, 'id' | 'createdAt' | 'updatedAt'>): Promise<PricingTier> {
    const newTier: PricingTier = {
      ...tier,
      id: uuidv4(),
      createdAt: new Date(),
      updatedAt: new Date()
    };

    this.pricingTiers.set(newTier.id, newTier);
    
    this.logger.info('Pricing tier created', {
      tierId: newTier.id,
      serviceName: tier.serviceName,
      operationType: tier.operationType
    });

    return newTier;
  }

  public async updatePricingTier(tierId: string, updates: Partial<PricingTier>): Promise<PricingTier | null> {
    const existingTier = this.pricingTiers.get(tierId);
    
    if (!existingTier) {
      return null;
    }

    const updatedTier: PricingTier = {
      ...existingTier,
      ...updates,
      updatedAt: new Date()
    };

    this.pricingTiers.set(tierId, updatedTier);
    
    this.logger.info('Pricing tier updated', {
      tierId,
      updates: Object.keys(updates)
    });

    return updatedTier;
  }

  public async getUserBillingInfo(userId: string): Promise<BillingAccount | null> {
    try {
      // In a real implementation, this would query the billing accounts table
      // For now, return mock data
      return {
        id: `billing_${userId}`,
        userId,
        status: 'active',
        currency: 'USD',
        billingCycle: 'monthly',
        nextBillingDate: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
        totalUsage: 0,
        totalCost: 0,
        createdAt: new Date(),
        updatedAt: new Date()
      };
    } catch (error) {
      this.logger.error('Failed to get user billing info', {
        userId,
        error: error instanceof Error ? error.message : error
      });
      return null;
    }
  }

  public stop(): void {
    this.pricingTiers.clear();
    this.logger.info('Billing service stopped');
  }
}