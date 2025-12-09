import client from 'prom-client';
import { Request, Response, NextFunction } from 'express';

// Create metrics registry
export const register = new client.Registry();

// Add default metrics
client.collectDefaultMetrics({ register });

// Billing-specific metrics
const billingRequestsTotal = new client.Counter({
  name: 'billing_requests_total',
  help: 'Total number of billing requests',
  labelNames: ['method', 'route', 'status_code', 'tenant_id'] as const
});

const billingRequestDuration = new client.Histogram({
  name: 'billing_request_duration_seconds',
  help: 'Duration of billing requests in seconds',
  labelNames: ['method', 'route', 'tenant_id'] as const,
  buckets: [0.1, 0.3, 0.5, 0.7, 1, 3, 5, 7, 10]
});

const activeSubscriptions = new client.Gauge({
  name: 'billing_active_subscriptions',
  help: 'Number of active subscriptions',
  labelNames: ['plan_id', 'status'] as const
});

const subscriptionEventsTotal = new client.Counter({
  name: 'billing_subscription_events_total',
  help: 'Total number of subscription events',
  labelNames: ['event_type', 'plan_id', 'tenant_id'] as const
});

const invoicesGenerated = new client.Counter({
  name: 'billing_invoices_generated_total',
  help: 'Total number of invoices generated',
  labelNames: ['status', 'tenant_id'] as const
});

const invoiceAmount = new client.Histogram({
  name: 'billing_invoice_amount_dollars',
  help: 'Invoice amounts in dollars',
  labelNames: ['currency', 'tenant_id'] as const,
  buckets: [10, 25, 50, 100, 250, 500, 1000, 2500, 5000, 10000]
});

const usageRecordsTotal = new client.Counter({
  name: 'billing_usage_records_total',
  help: 'Total number of usage records',
  labelNames: ['resource_type', 'tenant_id'] as const
});

const usageAmount = new client.Histogram({
  name: 'billing_usage_amount',
  help: 'Usage amounts by resource type',
  labelNames: ['resource_type', 'tenant_id'] as const,
  buckets: [1, 10, 100, 1000, 10000, 100000, 1000000]
});

const alertsTriggered = new client.Counter({
  name: 'billing_alerts_triggered_total',
  help: 'Total number of billing alerts triggered',
  labelNames: ['alert_type', 'severity', 'tenant_id'] as const
});

const paymentAttempts = new client.Counter({
  name: 'billing_payment_attempts_total',
  help: 'Total number of payment attempts',
  labelNames: ['status', 'tenant_id'] as const
});

const paymentAmount = new client.Histogram({
  name: 'billing_payment_amount_dollars',
  help: 'Payment amounts in dollars',
  labelNames: ['currency', 'tenant_id'] as const,
  buckets: [5, 10, 25, 50, 100, 250, 500, 1000, 2500, 5000]
});

const revenueTotal = new client.Counter({
  name: 'billing_revenue_total_dollars',
  help: 'Total revenue in dollars',
  labelNames: ['currency', 'plan_id'] as const
});

const activeTenants = new client.Gauge({
  name: 'billing_active_tenants',
  help: 'Number of active tenants with billing'
});

const cacheHitRate = new client.Gauge({
  name: 'billing_cache_hit_rate',
  help: 'Cache hit rate for billing operations',
  labelNames: ['operation'] as const
});

// Register metrics
register.registerMetric(billingRequestsTotal);
register.registerMetric(billingRequestDuration);
register.registerMetric(activeSubscriptions);
register.registerMetric(subscriptionEventsTotal);
register.registerMetric(invoicesGenerated);
register.registerMetric(invoiceAmount);
register.registerMetric(usageRecordsTotal);
register.registerMetric(usageAmount);
register.registerMetric(alertsTriggered);
register.registerMetric(paymentAttempts);
register.registerMetric(paymentAmount);
register.registerMetric(revenueTotal);
register.registerMetric(activeTenants);
register.registerMetric(cacheHitRate);

// Middleware to collect HTTP request metrics
export function billingMetricsMiddleware(req: Request, res: Response, next: NextFunction) {
  const startTime = Date.now();
  const tenantId = (req as any).tenantId || 'unknown';

  res.on('finish', () => {
    const duration = (Date.now() - startTime) / 1000;
    const route = req.route?.path || req.path;
    
    billingRequestsTotal
      .labels(req.method, route, res.statusCode.toString(), tenantId)
      .inc();
    
    billingRequestDuration
      .labels(req.method, route, tenantId)
      .observe(duration);
  });

  next();
}

// Utility functions to update billing metrics
export const updateBillingMetrics = {
  // Subscription metrics
  subscriptionCreated: (planId: string, tenantId: string) => {
    subscriptionEventsTotal
      .labels('created', planId, tenantId)
      .inc();
    
    activeSubscriptions
      .labels(planId, 'active')
      .inc();
  },

  subscriptionCanceled: (planId: string, tenantId: string) => {
    subscriptionEventsTotal
      .labels('canceled', planId, tenantId)
      .inc();
    
    activeSubscriptions
      .labels(planId, 'active')
      .dec();
  },

  subscriptionUpdated: (planId: string, tenantId: string) => {
    subscriptionEventsTotal
      .labels('updated', planId, tenantId)
      .inc();
  },

  // Invoice metrics
  invoiceGenerated: (amount: number, currency: string, status: string, tenantId: string) => {
    invoicesGenerated
      .labels(status, tenantId)
      .inc();
    
    invoiceAmount
      .labels(currency, tenantId)
      .observe(amount);
  },

  // Usage metrics
  usageRecorded: (resourceType: string, amount: number, tenantId: string) => {
    usageRecordsTotal
      .labels(resourceType, tenantId)
      .inc();
    
    usageAmount
      .labels(resourceType, tenantId)
      .observe(amount);
  },

  // Alert metrics
  alertTriggered: (alertType: string, severity: string, tenantId: string) => {
    alertsTriggered
      .labels(alertType, severity, tenantId)
      .inc();
  },

  // Payment metrics
  paymentAttempt: (status: string, tenantId: string) => {
    paymentAttempts
      .labels(status, tenantId)
      .inc();
  },

  paymentProcessed: (amount: number, currency: string, planId: string) => {
    paymentAmount
      .labels(currency, 'unknown')
      .observe(amount);
    
    revenueTotal
      .labels(currency, planId)
      .inc(amount);
  },

  // Tenant metrics
  activeTenant: (count: number) => {
    activeTenants.set(count);
  },

  // Cache metrics
  cacheHit: (operation: string, hit: boolean) => {
    // This would track hit rate over time
    // For now, just log the operation
  }
};

// Real-time metrics updates
export const updateRealTimeMetrics = {
  updateActiveSubscriptions: async (planId: string, status: string, count: number) => {
    activeSubscriptions
      .labels(planId, status)
      .set(count);
  },

  updateActiveTenants: async (count: number) => {
    activeTenants.set(count);
  },

  updateRevenueMetrics: async (planId: string, amount: number, currency: string = 'USD') => {
    revenueTotal
      .labels(currency, planId)
      .inc(amount);
  }
};

// Business metrics calculations
export class BillingMetricsCalculator {
  static calculateMRR(activeSubscriptions: Array<{ planId: string; amount: number }>): number {
    return activeSubscriptions.reduce((total, sub) => total + sub.amount, 0);
  }

  static calculateChurnRate(canceledSubscriptions: number, totalSubscriptions: number): number {
    if (totalSubscriptions === 0) return 0;
    return (canceledSubscriptions / totalSubscriptions) * 100;
  }

  static calculateARPU(totalRevenue: number, activeUsers: number): number {
    if (activeUsers === 0) return 0;
    return totalRevenue / activeUsers;
  }

  static calculateLTV(arpu: number, churnRate: number): number {
    if (churnRate === 0) return Infinity;
    return arpu / (churnRate / 100);
  }

  static calculateConversionRate(signups: number, conversions: number): number {
    if (signups === 0) return 0;
    return (conversions / signups) * 100;
  }
}

// Export metrics for external monitoring systems
export function getBillingMetricsSummary(): any {
  return {
    timestamp: new Date().toISOString(),
    subscriptions: {
      active: activeSubscriptions.values.reduce((sum, metric) => sum + metric.values, 0),
      totalEvents: subscriptionEventsTotal.hashMap.size
    },
    invoices: {
      totalGenerated: invoicesGenerated.hashMap.size,
      totalAmount: invoiceAmount.hashMap.size
    },
    usage: {
      totalRecords: usageRecordsTotal.hashMap.size,
      totalAmount: usageAmount.hashMap.size
    },
    alerts: {
      totalTriggered: alertsTriggered.hashMap.size
    },
    payments: {
      totalAttempts: paymentAttempts.hashMap.size,
      totalAmount: paymentAmount.hashMap.size
    },
    revenue: {
      total: revenueTotal.hashMap.size
    },
    tenants: {
      active: activeTenants.value
    }
  };
}

// Health check metrics
export function getHealthCheckMetrics(): any {
  return {
    totalRequests: billingRequestsTotal.hashMap.size,
    errorRate: this.calculateErrorRate(),
    responseTime: billingRequestDuration.hashMap.size,
    activeConnections: activeTenants.value
  };
}

function calculateErrorRate(): number {
  // Calculate error rate based on request metrics
  // This would be implemented with actual metrics data
  return 0.5; // Mock 0.5% error rate
}

// Custom metrics for business intelligence
export const businessMetrics = {
  // Customer Lifetime Value
  customerLTV: new client.Gauge({
    name: 'billing_customer_ltv_dollars',
    help: 'Customer lifetime value in dollars',
    labelNames: ['plan_id'] as const
  }),

  // Monthly Recurring Revenue
  mrr: new client.Gauge({
    name: 'billing_monthly_recurring_revenue_dollars',
    help: 'Monthly recurring revenue in dollars',
    labelNames: ['currency'] as const
  }),

  // Annual Recurring Revenue
  arr: new client.Gauge({
    name: 'billing_annual_recurring_revenue_dollars',
    help: 'Annual recurring revenue in dollars',
    labelNames: ['currency'] as const
  }),

  // Customer Acquisition Cost
  cac: new client.Gauge({
    name: 'billing_customer_acquisition_cost_dollars',
    help: 'Customer acquisition cost in dollars',
    labelNames: ['channel'] as const
  }),

  // Churn Rate
  churnRate: new client.Gauge({
    name: 'billing_churn_rate_percent',
    help: 'Customer churn rate percentage'
  }),

  // Net Revenue Retention
  nrr: new client.Gauge({
    name: 'billing_net_revenue_retention_percent',
    help: 'Net revenue retention percentage'
  })
};

// Register business metrics
Object.values(businessMetrics).forEach(metric => {
  register.registerMetric(metric);
});