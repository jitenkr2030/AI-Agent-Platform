import { EventEmitter } from 'events';
import Stripe from 'stripe';
import { queryWithRetry, executeTenantQuery } from '../utils/database';
import { logger } from '../utils/logger';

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

export interface CreateSubscriptionParams {
  tenantId: string;
  userId: string;
  planId: string;
  paymentMethodId?: string;
  trialDays?: number;
}

export class SubscriptionManager extends EventEmitter {
  private stripe: Stripe;
  private isInitialized = false;

  constructor() {
    super();
    this.stripe = new Stripe(process.env.STRIPE_SECRET_KEY || '', {
      apiVersion: '2023-10-16',
    });
  }

  async initialize(): Promise<void> {
    logger.info('Initializing Subscription Manager');
    
    try {
      // Create subscriptions table if it doesn't exist
      await this.createSubscriptionsTable();
      
      this.isInitialized = true;
      this.emit('initialized');
      
      logger.info('Subscription Manager initialized');
    } catch (error) {
      logger.error('Failed to initialize Subscription Manager:', error);
      throw error;
    }
  }

  async shutdown(): Promise<void> {
    this.isInitialized = false;
    this.emit('shutdown');
    
    logger.info('Subscription Manager shutdown complete');
  }

  isReady(): boolean {
    return this.isInitialized;
  }

  private async createSubscriptionsTable(): Promise<void> {
    const createTableQuery = `
      CREATE TABLE IF NOT EXISTS subscriptions (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        tenant_id VARCHAR(255) NOT NULL,
        user_id VARCHAR(255) NOT NULL,
        plan_id VARCHAR(255) NOT NULL,
        status VARCHAR(50) NOT NULL,
        current_period_start TIMESTAMPTZ NOT NULL,
        current_period_end TIMESTAMPTZ NOT NULL,
        cancel_at_period_end BOOLEAN NOT NULL DEFAULT FALSE,
        canceled_at TIMESTAMPTZ,
        trial_start TIMESTAMPTZ,
        trial_end TIMESTAMPTZ,
        stripe_subscription_id VARCHAR(255),
        stripe_customer_id VARCHAR(255),
        usage_tokens DECIMAL(20,6) NOT NULL DEFAULT 0,
        usage_requests INTEGER NOT NULL DEFAULT 0,
        usage_cost DECIMAL(20,6) NOT NULL DEFAULT 0,
        usage_storage DECIMAL(10,3) NOT NULL DEFAULT 0,
        limit_monthly_tokens INTEGER NOT NULL,
        limit_monthly_requests INTEGER NOT NULL,
        limit_monthly_cost DECIMAL(20,6) NOT NULL,
        overage_tokens DECIMAL(20,6) NOT NULL DEFAULT 0,
        overage_requests INTEGER NOT NULL DEFAULT 0,
        overage_cost DECIMAL(20,6) NOT NULL DEFAULT 0,
        metadata JSONB,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        UNIQUE(tenant_id)
      );
      
      CREATE INDEX IF NOT EXISTS idx_subscriptions_tenant_id ON subscriptions (tenant_id);
      CREATE INDEX IF NOT EXISTS idx_subscriptions_status ON subscriptions (status);
      CREATE INDEX IF NOT EXISTS idx_subscriptions_stripe_id ON subscriptions (stripe_subscription_id);
      CREATE INDEX IF NOT EXISTS idx_subscriptions_period ON subscriptions (current_period_end);
    `;

    await queryWithRetry(createTableQuery);
  }

  async createSubscription(params: CreateSubscriptionParams): Promise<Subscription> {
    try {
      const plan = await this.getPlan(params.planId);
      if (!plan) {
        throw new Error(`Plan ${params.planId} not found`);
      }

      const now = new Date();
      const periodStart = now;
      const periodEnd = new Date(now.getTime() + (plan.billingInterval === 'monthly' ? 30 : 365) * 24 * 60 * 60 * 1000);

      let stripeCustomerId = params.tenantId; // Use tenant ID as customer ID in mock mode
      let stripeSubscriptionId = `sub_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;

      // Create Stripe customer and subscription if configured
      if (process.env.STRIPE_SECRET_KEY && plan.stripePriceId) {
        try {
          // Create or get customer
          const customer = await this.stripe.customers.create({
            metadata: {
              tenantId: params.tenantId,
              userId: params.userId
            }
          });
          stripeCustomerId = customer.id;

          // Create subscription
          const subscription = await this.stripe.subscriptions.create({
            customer: customer.id,
            items: [{ price: plan.stripePriceId }],
            trial_period_days: params.trialDays,
            metadata: {
              tenantId: params.tenantId,
              userId: params.userId,
              planId: params.planId
            }
          });

          stripeSubscriptionId = subscription.id;
        } catch (error) {
          logger.error('Failed to create Stripe subscription:', error);
          throw new Error('Failed to create subscription with payment provider');
        }
      }

      const subscription: Subscription = {
        id: `sub_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`,
        tenantId: params.tenantId,
        userId: params.userId,
        planId: params.planId,
        status: params.trialDays ? 'trialing' : 'active',
        currentPeriodStart: periodStart,
        currentPeriodEnd: periodEnd,
        cancelAtPeriodEnd: false,
        trialStart: params.trialDays ? periodStart : undefined,
        trialEnd: params.trialDays ? new Date(periodStart.getTime() + params.trialDays * 24 * 60 * 60 * 1000) : undefined,
        stripeSubscriptionId,
        stripeCustomerId,
        usage: {
          tokens: 0,
          requests: 0,
          cost: 0,
          storage: 0
        },
        limits: {
          monthlyTokens: plan.limits.monthlyTokens,
          monthlyRequests: plan.limits.monthlyRequests,
          monthlyCost: plan.limits.monthlyCost
        },
        overageCharges: {
          tokens: 0,
          requests: 0,
          cost: 0
        },
        metadata: {
          planName: plan.name,
          planPrice: plan.price,
          billingInterval: plan.billingInterval
        },
        createdAt: now,
        updatedAt: now
      };

      // Save to database
      await this.saveSubscription(subscription);

      this.emit('subscription_created', subscription);
      
      logger.info(`Created subscription ${subscription.id} for tenant ${params.tenantId} with plan ${params.planId}`);
      return subscription;

    } catch (error) {
      logger.error('Failed to create subscription:', error);
      throw error;
    }
  }

  async updateSubscription(subscriptionId: string, updates: Partial<Subscription>): Promise<Subscription> {
    const subscription = await this.getSubscription(subscriptionId);
    if (!subscription) {
      throw new Error(`Subscription ${subscriptionId} not found`);
    }

    const updatedSubscription = {
      ...subscription,
      ...updates,
      updatedAt: new Date()
    };

    await this.saveSubscription(updatedSubscription);
    
    this.emit('subscription_updated', updatedSubscription);
    
    logger.info(`Updated subscription ${subscriptionId}`);
    return updatedSubscription;
  }

  async cancelSubscription(subscriptionId: string, cancelAtPeriodEnd: boolean = true): Promise<Subscription> {
    const subscription = await this.getSubscription(subscriptionId);
    if (!subscription) {
      throw new Error(`Subscription ${subscriptionId} not found`);
    }

    // Cancel in Stripe if configured
    if (process.env.STRIPE_SECRET_KEY && subscription.stripeSubscriptionId) {
      try {
        await this.stripe.subscriptions.update(subscription.stripeSubscriptionId, {
          cancel_at_period_end: cancelAtPeriodEnd
        });
      } catch (error) {
        logger.error('Failed to cancel Stripe subscription:', error);
      }
    }

    const updates: Partial<Subscription> = {
      cancelAtPeriodEnd,
      canceledAt: cancelAtPeriodEnd ? undefined : new Date(),
      status: cancelAtPeriodEnd ? 'active' : 'canceled'
    };

    const updatedSubscription = await this.updateSubscription(subscriptionId, updates);
    
    if (!cancelAtPeriodEnd) {
      this.emit('subscription_canceled', updatedSubscription);
    }
    
    logger.info(`Cancelled subscription ${subscriptionId} (immediate: ${!cancelAtPeriodEnd})`);
    return updatedSubscription;
  }

  async getSubscription(subscriptionId: string): Promise<Subscription | null> {
    const query = `
      SELECT * FROM subscriptions WHERE id = $1
    `;
    
    const result = await queryWithRetry(query, [subscriptionId]);
    
    if (result.rows.length === 0) {
      return null;
    }
    
    return this.mapDbRowToSubscription(result.rows[0]);
  }

  async getSubscriptions(tenantId: string): Promise<Subscription[]> {
    const query = `
      SELECT * FROM subscriptions WHERE tenant_id = $1 ORDER BY created_at DESC
    `;
    
    const result = await executeTenantQuery(tenantId, query, [tenantId]);
    
    return result.rows.map(row => this.mapDbRowToSubscription(row));
  }

  async getActiveSubscription(tenantId: string): Promise<Subscription | null> {
    const query = `
      SELECT * FROM subscriptions 
      WHERE tenant_id = $1 AND status IN ('active', 'trialing') 
      ORDER BY created_at DESC LIMIT 1
    `;
    
    const result = await executeTenantQuery(tenantId, query, [tenantId]);
    
    if (result.rows.length === 0) {
      return null;
    }
    
    return this.mapDbRowToSubscription(result.rows[0]);
  }

  async getSubscriptionsByPlan(planId: string): Promise<Subscription[]> {
    const query = `
      SELECT * FROM subscriptions WHERE plan_id = $1 AND status IN ('active', 'trialing')
    `;
    
    const result = await queryWithRetry(query, [planId]);
    
    return result.rows.map(row => this.mapDbRowToSubscription(row));
  }

  async updateUsage(subscriptionId: string, usageUpdate: Partial<Subscription['usage']>): Promise<Subscription> {
    const subscription = await this.getSubscription(subscriptionId);
    if (!subscription) {
      throw new Error(`Subscription ${subscriptionId} not found`);
    }

    const updatedUsage = {
      ...subscription.usage,
      ...usageUpdate
    };

    const updatedSubscription = await this.updateSubscription(subscriptionId, { usage: updatedUsage });
    
    // Check if usage limits are exceeded and create alerts
    await this.checkUsageLimits(updatedSubscription);
    
    return updatedSubscription;
  }

  async getSubscriptionMetrics(tenantId: string): Promise<any> {
    const subscription = await this.getActiveSubscription(tenantId);
    if (!subscription) {
      return {
        hasActiveSubscription: false,
        usage: null,
        limits: null,
        overage: null
      };
    }

    // Calculate usage percentages
    const usagePercentages = {
      tokens: subscription.limits.monthlyTokens > 0 
        ? (subscription.usage.tokens / subscription.limits.monthlyTokens) * 100 
        : 0,
      requests: subscription.limits.monthlyRequests > 0 
        ? (subscription.usage.requests / subscription.limits.monthlyRequests) * 100 
        : 0,
      cost: subscription.limits.monthlyCost > 0 
        ? (subscription.usage.cost / subscription.limits.monthlyCost) * 100 
        : 0
    };

    // Calculate overage
    const overage = {
      tokens: Math.max(0, subscription.usage.tokens - subscription.limits.monthlyTokens),
      requests: Math.max(0, subscription.usage.requests - subscription.limits.monthlyRequests),
      cost: Math.max(0, subscription.usage.cost - subscription.limits.monthlyCost)
    };

    return {
      hasActiveSubscription: true,
      subscription: {
        id: subscription.id,
        planId: subscription.planId,
        status: subscription.status,
        currentPeriodEnd: subscription.currentPeriodEnd,
        daysUntilRenewal: Math.ceil((subscription.currentPeriodEnd.getTime() - Date.now()) / (1000 * 60 * 60 * 24))
      },
      usage: subscription.usage,
      limits: subscription.limits,
      usagePercentages,
      overage,
      plan: subscription.metadata
    };
  }

  async handleStripeWebhook(event: Stripe.Event): Promise<void> {
    try {
      switch (event.type) {
        case 'customer.subscription.created':
          await this.handleSubscriptionCreated(event.data.object as Stripe.Subscription);
          break;
        
        case 'customer.subscription.updated':
          await this.handleSubscriptionUpdated(event.data.object as Stripe.Subscription);
          break;
        
        case 'customer.subscription.deleted':
          await this.handleSubscriptionDeleted(event.data.object as Stripe.Subscription);
          break;
        
        case 'invoice.payment_succeeded':
          await this.handlePaymentSucceeded(event.data.object as Stripe.Invoice);
          break;
        
        case 'invoice.payment_failed':
          await this.handlePaymentFailed(event.data.object as Stripe.Invoice);
          break;
        
        default:
          logger.info(`Unhandled Stripe webhook event: ${event.type}`);
      }
    } catch (error) {
      logger.error('Error handling Stripe webhook:', error);
      throw error;
    }
  }

  private async handleSubscriptionCreated(stripeSubscription: Stripe.Subscription): Promise<void> {
    const tenantId = stripeSubscription.metadata?.tenantId;
    if (!tenantId) {
      logger.warn('No tenant ID in subscription metadata');
      return;
    }

    // Update local subscription with Stripe data
    const updates: Partial<Subscription> = {
      stripeSubscriptionId: stripeSubscription.id,
      stripeCustomerId: stripeSubscription.customer as string,
      status: this.mapStripeStatus(stripeSubscription.status),
      currentPeriodStart: new Date(stripeSubscription.current_period_start * 1000),
      currentPeriodEnd: new Date(stripeSubscription.current_period_end * 1000),
      cancelAtPeriodEnd: stripeSubscription.cancel_at_period_end || false
    };

    const localSubscription = await this.getActiveSubscription(tenantId);
    if (localSubscription) {
      await this.updateSubscription(localSubscription.id, updates);
    }
  }

  private async handleSubscriptionUpdated(stripeSubscription: Stripe.Subscription): Promise<void> {
    const tenantId = stripeSubscription.metadata?.tenantId;
    if (!tenantId) return;

    const updates: Partial<Subscription> = {
      status: this.mapStripeStatus(stripeSubscription.status),
      currentPeriodStart: new Date(stripeSubscription.current_period_start * 1000),
      currentPeriodEnd: new Date(stripeSubscription.current_period_end * 1000),
      cancelAtPeriodEnd: stripeSubscription.cancel_at_period_end || false
    };

    const localSubscription = await this.getActiveSubscription(tenantId);
    if (localSubscription) {
      await this.updateSubscription(localSubscription.id, updates);
    }
  }

  private async handleSubscriptionDeleted(stripeSubscription: Stripe.Subscription): Promise<void> {
    const tenantId = stripeSubscription.metadata?.tenantId;
    if (!tenantId) return;

    const localSubscription = await this.getActiveSubscription(tenantId);
    if (localSubscription) {
      await this.updateSubscription(localSubscription.id, {
        status: 'canceled',
        canceledAt: new Date()
      });
      
      this.emit('subscription_canceled', localSubscription);
    }
  }

  private async handlePaymentSucceeded(stripeInvoice: Stripe.Invoice): Promise<void> {
    const tenantId = stripeInvoice.metadata?.tenantId;
    if (!tenantId) return;

    // Reset usage for new billing period
    const subscription = await this.getActiveSubscription(tenantId);
    if (subscription) {
      await this.updateSubscription(subscription.id, {
        usage: {
          tokens: 0,
          requests: 0,
          cost: 0,
          storage: 0
        },
        overageCharges: {
          tokens: 0,
          requests: 0,
          cost: 0
        }
      });
      
      logger.info(`Payment succeeded and usage reset for subscription ${subscription.id}`);
    }
  }

  private async handlePaymentFailed(stripeInvoice: Stripe.Invoice): Promise<void> {
    const tenantId = stripeInvoice.metadata?.tenantId;
    if (!tenantId) return;

    const subscription = await this.getActiveSubscription(tenantId);
    if (subscription) {
      await this.updateSubscription(subscription.id, { status: 'past_due' });
      this.emit('payment_failed', subscription);
    }
  }

  private async saveSubscription(subscription: Subscription): Promise<void> {
    const query = `
      INSERT INTO subscriptions (
        id, tenant_id, user_id, plan_id, status, current_period_start, current_period_end,
        cancel_at_period_end, canceled_at, trial_start, trial_end, stripe_subscription_id,
        stripe_customer_id, usage_tokens, usage_requests, usage_cost, usage_storage,
        limit_monthly_tokens, limit_monthly_requests, limit_monthly_cost,
        overage_tokens, overage_requests, overage_cost, metadata, created_at, updated_at
      ) VALUES (
        $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17,
        $18, $19, $20, $21, $22, $23, $24, $25, $26
      ) ON CONFLICT (tenant_id) DO UPDATE SET
        plan_id = EXCLUDED.plan_id,
        status = EXCLUDED.status,
        current_period_start = EXCLUDED.current_period_start,
        current_period_end = EXCLUDED.current_period_end,
        cancel_at_period_end = EXCLUDED.cancel_at_period_end,
        canceled_at = EXCLUDED.canceled_at,
        trial_start = EXCLUDED.trial_start,
        trial_end = EXCLUDED.trial_end,
        stripe_subscription_id = EXCLUDED.stripe_subscription_id,
        stripe_customer_id = EXCLUDED.stripe_customer_id,
        usage_tokens = EXCLUDED.usage_tokens,
        usage_requests = EXCLUDED.usage_requests,
        usage_cost = EXCLUDED.usage_cost,
        usage_storage = EXCLUDED.usage_storage,
        limit_monthly_tokens = EXCLUDED.limit_monthly_tokens,
        limit_monthly_requests = EXCLUDED.limit_monthly_requests,
        limit_monthly_cost = EXCLUDED.limit_monthly_cost,
        overage_tokens = EXCLUDED.overage_tokens,
        overage_requests = EXCLUDED.overage_requests,
        overage_cost = EXCLUDED.overage_cost,
        metadata = EXCLUDED.metadata,
        updated_at = NOW()
    `;

    await queryWithRetry(query, [
      subscription.id,
      subscription.tenantId,
      subscription.userId,
      subscription.planId,
      subscription.status,
      subscription.currentPeriodStart.toISOString(),
      subscription.currentPeriodEnd.toISOString(),
      subscription.cancelAtPeriodEnd,
      subscription.canceledAt?.toISOString() || null,
      subscription.trialStart?.toISOString() || null,
      subscription.trialEnd?.toISOString() || null,
      subscription.stripeSubscriptionId || null,
      subscription.stripeCustomerId || null,
      subscription.usage.tokens,
      subscription.usage.requests,
      subscription.usage.cost,
      subscription.usage.storage,
      subscription.limits.monthlyTokens,
      subscription.limits.monthlyRequests,
      subscription.limits.monthlyCost,
      subscription.overageCharges.tokens,
      subscription.overageCharges.requests,
      subscription.overageCharges.cost,
      subscription.metadata ? JSON.stringify(subscription.metadata) : null,
      subscription.createdAt.toISOString(),
      subscription.updatedAt.toISOString()
    ]);
  }

  private mapDbRowToSubscription(row: any): Subscription {
    return {
      id: row.id,
      tenantId: row.tenant_id,
      userId: row.user_id,
      planId: row.plan_id,
      status: row.status,
      currentPeriodStart: new Date(row.current_period_start),
      currentPeriodEnd: new Date(row.current_period_end),
      cancelAtPeriodEnd: row.cancel_at_period_end,
      canceledAt: row.canceled_at ? new Date(row.canceled_at) : undefined,
      trialStart: row.trial_start ? new Date(row.trial_start) : undefined,
      trialEnd: row.trial_end ? new Date(row.trial_end) : undefined,
      stripeSubscriptionId: row.stripe_subscription_id,
      stripeCustomerId: row.stripe_customer_id,
      usage: {
        tokens: parseFloat(row.usage_tokens) || 0,
        requests: parseInt(row.usage_requests) || 0,
        cost: parseFloat(row.usage_cost) || 0,
        storage: parseFloat(row.usage_storage) || 0
      },
      limits: {
        monthlyTokens: parseInt(row.limit_monthly_tokens) || 0,
        monthlyRequests: parseInt(row.limit_monthly_requests) || 0,
        monthlyCost: parseFloat(row.limit_monthly_cost) || 0
      },
      overageCharges: {
        tokens: parseFloat(row.overage_tokens) || 0,
        requests: parseInt(row.overage_requests) || 0,
        cost: parseFloat(row.overage_cost) || 0
      },
      metadata: row.metadata,
      createdAt: new Date(row.created_at),
      updatedAt: new Date(row.updated_at)
    };
  }

  private mapStripeStatus(stripeStatus: Stripe.Subscription.Status): Subscription['status'] {
    switch (stripeStatus) {
      case 'active':
        return 'active';
      case 'canceled':
        return 'canceled';
      case 'past_due':
        return 'past_due';
      case 'unpaid':
        return 'unpaid';
      case 'trialing':
        return 'trialing';
      default:
        return 'active';
    }
  }

  private async checkUsageLimits(subscription: Subscription): Promise<void> {
    const limits = subscription.limits;
    const usage = subscription.usage;
    
    // Check for exceeded limits and update overage charges
    const newOverage = {
      tokens: Math.max(0, usage.tokens - limits.monthlyTokens),
      requests: Math.max(0, usage.requests - limits.monthlyRequests),
      cost: Math.max(0, usage.cost - limits.monthlyCost)
    };

    if (JSON.stringify(newOverage) !== JSON.stringify(subscription.overageCharges)) {
      await this.updateSubscription(subscription.id, { overageCharges: newOverage });
    }
  }

  // Mock plan getter - in production, this would come from a plan service
  private async getPlan(planId: string): Promise<any> {
    // Mock plans for demo
    const plans = {
      free: {
        id: 'free',
        name: 'Free Plan',
        price: 0,
        billingInterval: 'monthly' as const,
        limits: {
          monthlyTokens: 100000,
          monthlyRequests: 1000,
          monthlyCost: 0
        }
      },
      pro: {
        id: 'pro',
        name: 'Pro Plan',
        price: 99,
        billingInterval: 'monthly' as const,
        limits: {
          monthlyTokens: 10000000,
          monthlyRequests: 100000,
          monthlyCost: 1000
        }
      },
      enterprise: {
        id: 'enterprise',
        name: 'Enterprise Plan',
        price: 999,
        billingInterval: 'monthly' as const,
        limits: {
          monthlyTokens: 100000000,
          monthlyRequests: 1000000,
          monthlyCost: 10000
        }
      }
    };

    return plans[planId as keyof typeof plans] || null;
  }
}