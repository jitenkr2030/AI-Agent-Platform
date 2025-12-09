import { Router } from 'express';
import { logger } from '../utils/logger';
import { validateRequest } from '../middleware/validation';
import { asyncHandler } from '../utils/asyncHandler';

const router = Router();

// GET /api/v1/billing/usage - Get usage statistics
router.get('/usage',
  asyncHandler(async (req, res) => {
    try {
      const { period = 'current', modelId } = req.query;
      const tenantId = req.tenantId;

      // In production, this would query actual usage data
      const usage = {
        period,
        tenantId,
        modelId: modelId || 'all',
        tokens: {
          prompt: 1250000,
          completion: 850000,
          total: 2100000
        },
        requests: {
          total: 15000,
          successful: 14850,
          failed: 150
        },
        cost: {
          total: 157.50,
          breakdown: {
            'gpt-4-turbo': 89.25,
            'gpt-3.5-turbo': 45.30,
            'claude-3-sonnet': 22.95
          }
        },
        billing: {
          plan: 'pro',
          limits: {
            monthlyTokens: 10000000,
            monthlyCost: 1000
          },
          usage: {
            tokens: 2100000,
            cost: 157.50
          },
          remaining: {
            tokens: 7900000,
            cost: 842.50
          }
        },
        period: {
          start: new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString(), // 30 days ago
          end: new Date().toISOString()
        }
      };

      res.json({
        success: true,
        data: usage
      });

    } catch (error) {
      logger.error('Failed to get usage statistics:', error);
      
      res.status(500).json({
        success: false,
        error: {
          code: error.name || 'USAGE_ERROR',
          message: error.message || 'Failed to get usage statistics'
        }
      });
    }
  })
);

// GET /api/v1/billing/cost - Get cost breakdown
router.get('/cost',
  asyncHandler(async (req, res) => {
    try {
      const { period = 'current', groupBy = 'model' } = req.query;
      const tenantId = req.tenantId;

      // In production, this would query actual cost data
      const costBreakdown = {
        period,
        tenantId,
        groupBy,
        totalCost: 157.50,
        currency: 'USD',
        breakdown: [
          {
            modelId: 'gpt-4-turbo',
            modelName: 'GPT-4 Turbo',
            requests: 5200,
            tokens: 890000,
            cost: 89.25,
            percentage: 56.67,
            averageCostPerRequest: 0.017,
            averageCostPerToken: 0.0001
          },
          {
            modelId: 'gpt-3.5-turbo',
            modelName: 'GPT-3.5 Turbo',
            requests: 8200,
            tokens: 1100000,
            cost: 45.30,
            percentage: 28.76,
            averageCostPerRequest: 0.0055,
            averageCostPerToken: 0.000041
          },
          {
            modelId: 'claude-3-sonnet',
            modelName: 'Claude 3 Sonnet',
            requests: 1600,
            tokens: 110000,
            cost: 22.95,
            percentage: 14.57,
            averageCostPerRequest: 0.0143,
            averageCostPerToken: 0.000209
          }
        ],
        period: {
          start: new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString(),
          end: new Date().toISOString()
        }
      };

      res.json({
        success: true,
        data: costBreakdown
      });

    } catch (error) {
      logger.error('Failed to get cost breakdown:', error);
      
      res.status(500).json({
        success: false,
        error: {
          code: error.name || 'COST_ERROR',
          message: error.message || 'Failed to get cost breakdown'
        }
      });
    }
  })
);

// GET /api/v1/billing/projections - Get cost projections
router.get('/projections',
  asyncHandler(async (req, res) => {
    try {
      const { period = '30d' } = req.query;
      const tenantId = req.tenantId;

      // Calculate projections based on current usage
      const dailyAverage = 157.50 / 30; // Current month average
      
      const projections = {
        tenantId,
        period,
        baseRate: dailyAverage,
        projections: {
          '7d': {
            projectedCost: dailyAverage * 7,
            confidence: 'high',
            factors: ['Current usage trend', 'Seasonal patterns']
          },
          '30d': {
            projectedCost: dailyAverage * 30,
            confidence: 'medium',
            factors: ['Current usage trend', 'Model mix changes']
          },
          '90d': {
            projectedCost: dailyAverage * 90,
            confidence: 'low',
            factors: ['Historical trends', 'Growth projections']
          }
        },
        recommendations: [
          {
            type: 'cost_optimization',
            title: 'Consider using GPT-3.5 Turbo for simple tasks',
            potentialSavings: '15-25%',
            description: 'Move non-critical tasks to a cheaper model'
          },
          {
            type: 'usage_optimization',
            title: 'Implement request batching',
            potentialSavings: '10-20%',
            description: 'Batch similar requests to reduce overhead'
          }
        ],
        lastUpdated: new Date().toISOString()
      };

      res.json({
        success: true,
        data: projections
      });

    } catch (error) {
      logger.error('Failed to get cost projections:', error);
      
      res.status(500).json({
        success: false,
        error: {
          code: error.name || 'PROJECTIONS_ERROR',
          message: error.message || 'Failed to get cost projections'
        }
      });
    }
  })
);

// GET /api/v1/billing/alerts - Get billing alerts
router.get('/alerts',
  asyncHandler(async (req, res) => {
    try {
      const tenantId = req.tenantId;

      // In production, this would check actual alert conditions
      const alerts = [
        {
          id: 'alert-1',
          type: 'cost_threshold',
          severity: 'warning',
          title: 'Approaching monthly cost limit',
          message: 'You have used 85% of your monthly budget ($850 of $1000)',
          threshold: 1000,
          current: 850,
          percentage: 85,
          triggeredAt: new Date(Date.now() - 3600000).toISOString(),
          acknowledged: false
        },
        {
          id: 'alert-2',
          type: 'unusual_usage',
          severity: 'info',
          title: 'Unusual usage pattern detected',
          message: 'Your usage has increased by 45% compared to last month',
          threshold: 50,
          current: 45,
          triggeredAt: new Date(Date.now() - 7200000).toISOString(),
          acknowledged: true
        }
      ];

      const activeAlerts = alerts.filter(alert => !alert.acknowledged);
      const criticalAlerts = alerts.filter(alert => alert.severity === 'critical');

      res.json({
        success: true,
        data: {
          alerts,
          summary: {
            total: alerts.length,
            active: activeAlerts.length,
            critical: criticalAlerts.length,
            acknowledged: alerts.length - activeAlerts.length
          }
        }
      });

    } catch (error) {
      logger.error('Failed to get billing alerts:', error);
      
      res.status(500).json({
        success: false,
        error: {
          code: error.name || 'ALERTS_ERROR',
          message: error.message || 'Failed to get billing alerts'
        }
      });
    }
  })
);

// POST /api/v1/billing/alerts/:alertId/acknowledge - Acknowledge alert
router.post('/alerts/:alertId/acknowledge',
  asyncHandler(async (req, res) => {
    const { alertId } = req.params;

    try {
      // In production, this would update the alert in the database
      logger.info(`Alert ${alertId} acknowledged by tenant ${req.tenantId}`);
      
      res.json({
        success: true,
        message: `Alert ${alertId} acknowledged successfully`
      });

    } catch (error) {
      logger.error(`Failed to acknowledge alert ${alertId}:`, error);
      
      res.status(500).json({
        success: false,
        error: {
          code: error.name || 'ALERT_ACKNOWLEDGE_ERROR',
          message: error.message || 'Failed to acknowledge alert'
        }
      });
    }
  })
);

// GET /api/v1/billing/plan - Get current billing plan
router.get('/plan',
  asyncHandler(async (req, res) => {
    try {
      const tenantId = req.tenantId;

      // In production, this would fetch from billing system
      const plan = {
        tenantId,
        current: {
          id: 'pro',
          name: 'Pro Plan',
          price: 99.99,
          currency: 'USD',
          billingCycle: 'monthly',
          features: {
            monthlyTokens: 10000000,
            monthlyRequests: 100000,
            prioritySupport: true,
            advancedAnalytics: true,
            customModels: true,
            apiAccess: true
          },
          limits: {
            tokens: 10000000,
            requests: 100000,
            cost: 1000
          },
          overageRates: {
            tokens: 0.0001,
            requests: 0.001,
            cost: 0.10
          }
        },
        usage: {
          tokens: 2100000,
          requests: 15000,
          cost: 157.50
        },
        remaining: {
          tokens: 7900000,
          requests: 85000,
          cost: 842.50
        },
        nextBilling: {
          date: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString(),
          estimatedCost: 180.25, // Based on projection
          currency: 'USD'
        }
      };

      res.json({
        success: true,
        data: plan
      });

    } catch (error) {
      logger.error('Failed to get billing plan:', error);
      
      res.status(500).json({
        success: false,
        error: {
          code: error.name || 'PLAN_ERROR',
          message: error.message || 'Failed to get billing plan'
        }
      });
    }
  })
);

// POST /api/v1/billing/webhook - Handle billing webhooks
router.post('/webhook',
  asyncHandler(async (req, res) => {
    const { event, data } = req.body;
    const signature = req.headers['stripe-signature'] as string;

    try {
      // Verify webhook signature (for Stripe)
      // In production, verify the webhook signature
      
      logger.info(`Received billing webhook: ${event}`, data);
      
      // Handle different webhook events
      switch (event) {
        case 'invoice.payment_succeeded':
          logger.info(`Payment succeeded for invoice ${data.id}`);
          break;
          
        case 'invoice.payment_failed':
          logger.warn(`Payment failed for invoice ${data.id}`);
          break;
          
        case 'customer.subscription.updated':
          logger.info(`Subscription updated: ${data.id}`);
          break;
          
        case 'customer.subscription.deleted':
          logger.warn(`Subscription cancelled: ${data.id}`);
          break;
          
        default:
          logger.info(`Unhandled webhook event: ${event}`);
      }
      
      res.json({
        success: true,
        message: 'Webhook processed successfully'
      });

    } catch (error) {
      logger.error(`Failed to process webhook ${event}:`, error);
      
      res.status(400).json({
        success: false,
        error: {
          code: 'WEBHOOK_ERROR',
          message: error.message || 'Failed to process webhook'
        }
      });
    }
  })
);

// GET /api/v1/billing/invoices - Get invoices
router.get('/invoices',
  asyncHandler(async (req, res) => {
    try {
      const { limit = 20, offset = 0, status } = req.query;
      const tenantId = req.tenantId;

      // In production, this would query actual invoices
      const invoices = [
        {
          id: 'inv_001',
          number: 'INV-2024-001',
          amount: 157.50,
          currency: 'USD',
          status: 'paid',
          dueDate: new Date(Date.now() - 15 * 24 * 60 * 60 * 1000).toISOString(),
          paidAt: new Date(Date.now() - 14 * 24 * 60 * 60 * 1000).toISOString(),
          period: {
            start: new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString(),
            end: new Date().toISOString()
          },
          lineItems: [
            {
              description: 'GPT-4 Turbo - 890K tokens',
              amount: 89.25,
              quantity: 890000,
              unitPrice: 0.0001
            },
            {
              description: 'GPT-3.5 Turbo - 1.1M tokens',
              amount: 45.30,
              quantity: 1100000,
              unitPrice: 0.000041
            }
          ]
        },
        {
          id: 'inv_002',
          number: 'INV-2024-002',
          amount: 99.99,
          currency: 'USD',
          status: 'pending',
          dueDate: new Date(Date.now() + 15 * 24 * 60 * 60 * 1000).toISOString(),
          period: {
            start: new Date().toISOString(),
            end: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString()
          },
          lineItems: [
            {
              description: 'Pro Plan - Monthly subscription',
              amount: 99.99,
              quantity: 1,
              unitPrice: 99.99
            }
          ]
        }
      ];

      let filteredInvoices = invoices;
      if (status) {
        filteredInvoices = invoices.filter(inv => inv.status === status);
      }

      const paginatedInvoices = filteredInvoices.slice(offset, offset + limit);

      res.json({
        success: true,
        data: {
          invoices: paginatedInvoices,
          total: filteredInvoices.length,
          limit: parseInt(limit as string),
          offset: parseInt(offset as string)
        }
      });

    } catch (error) {
      logger.error('Failed to get invoices:', error);
      
      res.status(500).json({
        success: false,
        error: {
          code: error.name || 'INVOICES_ERROR',
          message: error.message || 'Failed to get invoices'
        }
      });
    }
  })
);

export { router as billingRouter };