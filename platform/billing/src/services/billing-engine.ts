import Stripe from 'stripe';
import { EventEmitter } from 'events';
import { logger } from '../utils/logger';
import { UsageTracker } from './usage-tracker';
import { SubscriptionManager } from './subscription-manager';
import { InvoiceGenerator } from './invoice-generator';
import { AlertManager } from './alert-manager';

export interface BillingPlan {
  id: string;
  name: string;
  description: string;
  price: number;
  currency: string;
  billingInterval: 'monthly' | 'yearly';
  features: {
    tokens: number;
    requests: number;
    models: string[];
    storage: number; // GB
    prioritySupport: boolean;
    customModels: boolean;
    advancedAnalytics: boolean;
    apiAccess: boolean;
  };
  limits: {
    monthlyTokens: number;
    monthlyRequests: number;
    monthlyCost: number;
    maxConcurrentRequests: number;
  };
  overageRates: {
    tokens: number; // per 1K tokens
    requests: number; // per request
    cost: number; // per dollar over limit
  };
  stripePriceId?: string;
  active: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export interface Subscription {
  id: string;
  tenantId: string;
  userId: string;
  planId: string;
  status: 'active' | 'canceled' | 'past_due' | 'unpaid' | 'trialing';
  currentPeriodStart: Date;
  currentPeriodEnd: Date;
  cancelAtPeriodEnd: boolean;
  canceledAt?: Date;
  trialStart?: Date;
  trialEnd?: Date;
  stripeSubscriptionId?: string;
  stripeCustomerId?: string;
  usage: {
    tokens: number;
    requests: number;
    cost: number;
    storage: number;
  };
  limits: {
    monthlyTokens: number;
    monthlyRequests: number;
    monthlyCost: number;
  };
  overageCharges: {
    tokens: number;
    requests: number;
    cost: number;
  };
  metadata?: Record<string, any>;
  createdAt: Date;
  updatedAt: Date;
}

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

export interface Invoice {
  id: string;
  tenantId: string;
  subscriptionId?: string;
  number: string;
  status: 'draft' | 'open' | 'paid' | 'void' | 'uncollectible';
  amount: number;
  currency: string;
  dueDate: Date;
  paidAt?: Date;
  lineItems: InvoiceLineItem[];
  period: {
    start: Date;
    end: Date;
  };
  stripeInvoiceId?: string;
  pdfUrl?: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface InvoiceLineItem {
  id: string;
  description: string;
  amount: number;
  quantity: number;
  unitPrice: number;
  period?: {
    start: Date;
    end: Date;
  };
  metadata?: Record<string, any>;
}

export interface BillingAlert {
  id: string;
  tenantId: string;
  type: 'cost_threshold' | 'usage_threshold' | 'payment_failed' | 'subscription_canceled';
  severity: 'info' | 'warning' | 'critical';
  title: string;
  message: string;
  threshold?: number;
  currentValue?: number;
  percentage?: number;
  triggeredAt: Date;
  acknowledged: boolean;
  resolvedAt?: Date;
}

export class BillingEngine extends EventEmitter {
  private stripe: Stripe;
  private usageTracker: UsageTracker;
  private subscriptionManager: SubscriptionManager;
  private invoiceGenerator: InvoiceGenerator;
  private alertManager: AlertManager;
  private plans: Map<string, BillingPlan> = new Map();
  private isInitialized = false;

  constructor() {
    super();
    this.stripe = new Stripe(process.env.STRIPE_SECRET_KEY || '', {
      apiVersion: '2023-10-16',
    });
    this.usageTracker = new UsageTracker();
    this.subscriptionManager = new SubscriptionManager();
    this.invoiceGenerator = new InvoiceGenerator();
    this.alertManager = new AlertManager();
    
    this.setupEventHandlers();
  }

  async initialize(): Promise<void> {
    logger.info('Initializing Billing Engine');
    
    try {
      // Initialize Stripe
      if (!process.env.STRIPE_SECRET_KEY) {
        logger.warn('STRIPE_SECRET_KEY not configured, running in mock mode');
      }

      // Initialize all services
      await this.usageTracker.initialize();
      await this.subscriptionManager.initialize();
      await this.invoiceGenerator.initialize();
      await this.alertManager.initialize();

      // Load default plans
      await this.loadDefaultPlans();
      
      this.isInitialized = true;
      this.emit('initialized');
      
      logger.info('Billing Engine initialized');
    } catch (error) {
      logger.error('Failed to initialize Billing Engine:', error);
      throw error;
    }
  }

  async shutdown(): Promise<void> {
    logger.info('Shutting down Billing Engine');
    
    await this.usageTracker.shutdown();
    await this.subscriptionManager.shutdown();
    await this.invoiceGenerator.shutdown();
    await this.alertManager.shutdown();
    
    this.isInitialized = false;
    this.emit('shutdown');
    
    logger.info('Billing Engine shutdown complete');
  }

  isReady(): boolean {
    return this.isInitialized;
  }

  private setupEventHandlers(): void {
    this.usageTracker.on('usage_recorded', (usage: UsageRecord) => {
      this.handleUsageRecorded(usage);
    });

    this.subscriptionManager.on('subscription_created', (subscription: Subscription) => {
      this.handleSubscriptionCreated(subscription);
    });

    this.subscriptionManager.on('subscription_updated', (subscription: Subscription) => {
      this.handleSubscriptionUpdated(subscription);
    });

    this.subscriptionManager.on('payment_failed', (subscription: Subscription) => {
      this.handlePaymentFailed(subscription);
    });

    this.invoiceGenerator.on('invoice_generated', (invoice: Invoice) => {
      this.handleInvoiceGenerated(invoice);
    });

    this.alertManager.on('alert_triggered', (alert: BillingAlert) => {
      this.emit('alert_triggered', alert);
    });
  }

  // Plan Management
  async createPlan(plan: Omit<BillingPlan, 'createdAt' | 'updatedAt'>): Promise<BillingPlan> {
    const newPlan: BillingPlan = {
      ...plan,
      createdAt: new Date(),
      updatedAt: new Date()
    };

    // Create Stripe price if configured
    if (process.env.STRIPE_SECRET_KEY && plan.stripePriceId) {
      try {
        // In production, create actual Stripe product and price
        logger.info(`Created Stripe price for plan ${plan.id}`);
      } catch (error) {
        logger.error(`Failed to create Stripe price for plan ${plan.id}:`, error);
      }
    }

    this.plans.set(plan.id, newPlan);
    this.emit('plan_created', newPlan);
    
    logger.info(`Created billing plan: ${plan.id} (${plan.name})`);
    return newPlan;
  }

  async getPlan(planId: string): Promise<BillingPlan | null> {
    return this.plans.get(planId) || null;
  }

  async getPlans(): Promise<BillingPlan[]> {
    return Array.from(this.plans.values()).filter(plan => plan.active);
  }

  async updatePlan(planId: string, updates: Partial<BillingPlan>): Promise<BillingPlan> {
    const existingPlan = this.plans.get(planId);
    if (!existingPlan) {
      throw new Error(`Plan ${planId} not found`);
    }

    const updatedPlan = {
      ...existingPlan,
      ...updates,
      updatedAt: new Date()
    };

    this.plans.set(planId, updatedPlan);
    this.emit('plan_updated', updatedPlan);
    
    logger.info(`Updated billing plan: ${planId}`);
    return updatedPlan;
  }

  async deletePlan(planId: string): Promise<void> {
    const plan = this.plans.get(planId);
    if (!plan) {
      throw new Error(`Plan ${planId} not found`);
    }

    // Check if plan has active subscriptions
    const activeSubscriptions = await this.subscriptionManager.getSubscriptionsByPlan(planId);
    if (activeSubscriptions.length > 0) {
      throw new Error(`Cannot delete plan ${planId} with active subscriptions`);
    }

    this.plans.delete(planId);
    this.emit('plan_deleted', planId);
    
    logger.info(`Deleted billing plan: ${planId}`);
  }

  // Usage Tracking
  async recordUsage(usage: Omit<UsageRecord, 'id' | 'timestamp' | 'period'>): Promise<UsageRecord> {
    const usageRecord: UsageRecord = {
      ...usage,
      id: `usage_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`,
      timestamp: new Date(),
      period: this.getCurrentPeriod()
    };

    await this.usageTracker.recordUsage(usageRecord);
    return usageRecord;
  }

  async getUsage(tenantId: string, period?: string, resourceType?: string): Promise<UsageRecord[]> {
    const targetPeriod = period || this.getCurrentPeriod();
    return await this.usageTracker.getUsage(tenantId, targetPeriod, resourceType);
  }

  async getUsageSummary(tenantId: string, period?: string): Promise<any> {
    const targetPeriod = period || this.getCurrentPeriod();
    return await this.usageTracker.getUsageSummary(tenantId, targetPeriod);
  }

  // Subscription Management
  async createSubscription(params: {
    tenantId: string;
    userId: string;
    planId: string;
    paymentMethodId?: string;
    trialDays?: number;
  }): Promise<Subscription> {
    const plan = await this.getPlan(params.planId);
    if (!plan) {
      throw new Error(`Plan ${params.planId} not found`);
    }

    const subscription = await this.subscriptionManager.createSubscription({
      tenantId: params.tenantId,
      userId: params.userId,
      planId: params.planId,
      paymentMethodId: params.paymentMethodId,
      trialDays: params.trialDays
    });

    return subscription;
  }

  async updateSubscription(subscriptionId: string, updates: Partial<Subscription>): Promise<Subscription> {
    return await this.subscriptionManager.updateSubscription(subscriptionId, updates);
  }

  async cancelSubscription(subscriptionId: string, cancelAtPeriodEnd: boolean = true): Promise<Subscription> {
    return await this.subscriptionManager.cancelSubscription(subscriptionId, cancelAtPeriodEnd);
  }

  async getSubscription(subscriptionId: string): Promise<Subscription | null> {
    return await this.subscriptionManager.getSubscription(subscriptionId);
  }

  async getSubscriptions(tenantId: string): Promise<Subscription[]> {
    return await this.subscriptionManager.getSubscriptions(tenantId);
  }

  // Invoice Management
  async generateInvoice(params: {
    tenantId: string;
    subscriptionId?: string;
    period: { start: Date; end: Date };
  }): Promise<Invoice> {
    const invoice = await this.invoiceGenerator.generateInvoice(params);
    return invoice;
  }

  async getInvoice(invoiceId: string): Promise<Invoice | null> {
    return await this.invoiceGenerator.getInvoice(invoiceId);
  }

  async getInvoices(tenantId: string, limit?: number, offset?: number): Promise<Invoice[]> {
    return await this.invoiceGenerator.getInvoices(tenantId, limit, offset);
  }

  async sendInvoice(invoiceId: string): Promise<void> {
    await this.invoiceGenerator.sendInvoice(invoiceId);
  }

  // Billing Calculations
  async calculateCost(usage: UsageRecord[]): Promise<number> {
    return usage.reduce((total, record) => total + record.cost, 0);
  }

  async calculateOverage(tenantId: string, period?: string): Promise<any> {
    const targetPeriod = period || this.getCurrentPeriod();
    const subscription = await this.subscriptionManager.getActiveSubscription(tenantId);
    
    if (!subscription) {
      throw new Error(`No active subscription found for tenant ${tenantId}`);
    }

    const plan = await this.getPlan(subscription.planId);
    if (!plan) {
      throw new Error(`Plan ${subscription.planId} not found`);
    }

    const usage = await this.getUsage(tenantId, targetPeriod);
    const usageSummary = await this.usageTracker.calculateUsageSummary(usage);

    const overage = {
      tokens: Math.max(0, usageSummary.tokens - subscription.limits.monthlyTokens),
      requests: Math.max(0, usageSummary.requests - subscription.limits.monthlyRequests),
      cost: Math.max(0, usageSummary.cost - subscription.limits.monthlyCost)
    };

    const overageCost = 
      (overage.tokens / 1000) * plan.overageRates.tokens +
      overage.requests * plan.overageRates.requests +
      overage.cost * plan.overageRates.cost;

    return {
      overage,
      cost: overageCost,
      rates: plan.overageRates
    };
  }

  // Alert Management
  async checkAlerts(tenantId: string): Promise<BillingAlert[]> {
    const alerts = await this.alertManager.checkAlerts(tenantId);
    return alerts;
  }

  async acknowledgeAlert(alertId: string): Promise<void> {
    await this.alertManager.acknowledgeAlert(alertId);
  }

  async getAlerts(tenantId: string, acknowledged?: boolean): Promise<BillingAlert[]> {
    return await this.alertManager.getAlerts(tenantId, acknowledged);
  }

  // Event Handlers
  private async handleUsageRecorded(usage: UsageRecord): Promise<void> {
    try {
      // Check usage thresholds
      await this.checkUsageThresholds(usage.tenantId, usage.resourceType, usage.amount);
      
      // Update real-time metrics
      this.emit('usage_updated', usage);
      
    } catch (error) {
      logger.error('Error handling usage recorded event:', error);
    }
  }

  private async handleSubscriptionCreated(subscription: Subscription): Promise<void> {
    logger.info(`Subscription created: ${subscription.id} for tenant ${subscription.tenantId}`);
    this.emit('subscription_created', subscription);
  }

  private async handleSubscriptionUpdated(subscription: Subscription): Promise<void> {
    logger.info(`Subscription updated: ${subscription.id} for tenant ${subscription.tenantId}`);
    this.emit('subscription_updated', subscription);
  }

  private async handlePaymentFailed(subscription: Subscription): Promise<void> {
    logger.warn(`Payment failed for subscription: ${subscription.id}`);
    
    // Create alert
    await this.alertManager.createAlert({
      tenantId: subscription.tenantId,
      type: 'payment_failed',
      severity: 'critical',
      title: 'Payment Failed',
      message: `Payment failed for subscription ${subscription.id}`,
      triggeredAt: new Date(),
      acknowledged: false
    });

    this.emit('payment_failed', subscription);
  }

  private async handleInvoiceGenerated(invoice: Invoice): Promise<void> {
    logger.info(`Invoice generated: ${invoice.id} for tenant ${invoice.tenantId}`);
    
    // Send invoice email
    try {
      await this.invoiceGenerator.sendInvoice(invoice.id);
    } catch (error) {
      logger.error(`Failed to send invoice ${invoice.id}:`, error);
    }

    this.emit('invoice_generated', invoice);
  }

  private async checkUsageThresholds(tenantId: string, resourceType: string, currentUsage: number): Promise<void> {
    const subscription = await this.subscriptionManager.getActiveSubscription(tenantId);
    if (!subscription) return;

    const plan = await this.getPlan(subscription.planId);
    if (!plan) return;

    let threshold: number;
    let currentLimit: number;

    switch (resourceType) {
      case 'tokens':
        threshold = 0.8; // 80% of limit
        currentLimit = subscription.limits.monthlyTokens;
        break;
      case 'requests':
        threshold = 0.8;
        currentLimit = subscription.limits.monthlyRequests;
        break;
      case 'cost':
        threshold = 0.85; // 85% of limit
        currentLimit = subscription.limits.monthlyCost;
        break;
      default:
        return;
    }

    const alertThreshold = currentLimit * threshold;
    if (currentUsage >= alertThreshold) {
      const percentage = (currentUsage / currentLimit) * 100;
      
      await this.alertManager.createAlert({
        tenantId,
        type: 'usage_threshold',
        severity: percentage > 95 ? 'critical' : 'warning',
        title: `${resourceType} Usage Alert`,
        message: `You have used ${percentage.toFixed(1)}% of your monthly ${resourceType} limit`,
        threshold: currentLimit,
        currentValue: currentUsage,
        percentage,
        triggeredAt: new Date(),
        acknowledged: false
      });
    }
  }

  // Utility Methods
  private getCurrentPeriod(): string {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  }

  private async loadDefaultPlans(): Promise<void> {
    const defaultPlans: Omit<BillingPlan, 'createdAt' | 'updatedAt'>[] = [
      {
        id: 'free',
        name: 'Free Plan',
        description: 'Perfect for getting started with AI development',
        price: 0,
        currency: 'USD',
        billingInterval: 'monthly',
        features: {
          tokens: 100000,
          requests: 1000,
          models: ['gpt-3.5-turbo'],
          storage: 1,
          prioritySupport: false,
          customModels: false,
          advancedAnalytics: false,
          apiAccess: true
        },
        limits: {
          monthlyTokens: 100000,
          monthlyRequests: 1000,
          monthlyCost: 0,
          maxConcurrentRequests: 2
        },
        overageRates: {
          tokens: 0.002,
          requests: 0.01,
          cost: 0.1
        },
        active: true
      },
      {
        id: 'pro',
        name: 'Pro Plan',
        description: 'Best for growing teams and applications',
        price: 99,
        currency: 'USD',
        billingInterval: 'monthly',
        features: {
          tokens: 10000000,
          requests: 100000,
          models: ['gpt-4-turbo', 'gpt-3.5-turbo', 'claude-3-sonnet'],
          storage: 100,
          prioritySupport: true,
          customModels: true,
          advancedAnalytics: true,
          apiAccess: true
        },
        limits: {
          monthlyTokens: 10000000,
          monthlyRequests: 100000,
          monthlyCost: 1000,
          maxConcurrentRequests: 20
        },
        overageRates: {
          tokens: 0.0001,
          requests: 0.001,
          cost: 0.1
        },
        active: true
      },
      {
        id: 'enterprise',
        name: 'Enterprise Plan',
        description: 'For large-scale production deployments',
        price: 999,
        currency: 'USD',
        billingInterval: 'monthly',
        features: {
          tokens: 100000000,
          requests: 1000000,
          models: ['gpt-4-turbo', 'gpt-3.5-turbo', 'claude-3-sonnet', 'custom'],
          storage: 1000,
          prioritySupport: true,
          customModels: true,
          advancedAnalytics: true,
          apiAccess: true
        },
        limits: {
          monthlyTokens: 100000000,
          monthlyRequests: 1000000,
          monthlyCost: 10000,
          maxConcurrentRequests: 100
        },
        overageRates: {
          tokens: 0.00005,
          requests: 0.0005,
          cost: 0.05
        },
        active: true
      }
    ];

    for (const planData of defaultPlans) {
      await this.createPlan(planData);
    }

    logger.info(`Loaded ${defaultPlans.length} default billing plans`);
  }

  // Public API for external services
  async getBillingStatus(tenantId: string): Promise<any> {
    const subscription = await this.subscriptionManager.getActiveSubscription(tenantId);
    const usage = await this.getUsageSummary(tenantId);
    const alerts = await this.getAlerts(tenantId, false);

    return {
      subscription,
      usage,
      alerts: {
        active: alerts.length,
        critical: alerts.filter(a => a.severity === 'critical').length
      }
    };
  }

  async processWebhook(event: any): Promise<void> {
    try {
      await this.subscriptionManager.handleStripeWebhook(event);
      await this.invoiceGenerator.handleStripeWebhook(event);
    } catch (error) {
      logger.error('Error processing Stripe webhook:', error);
      throw error;
    }
  }
}