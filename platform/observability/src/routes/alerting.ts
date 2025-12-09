import express from 'express';
import Joi from 'joi';
import { alertingService } from '../services/alerting-service';
import winston from 'winston';

const router = express.Router();
const logger = winston.createLogger({
  level: 'info',
  format: winston.format.combine(
    winston.format.timestamp(),
    winston.format.json()
  ),
  defaultMeta: { service: 'observability-alerting-routes' },
  transports: [
    new winston.transports.Console()
  ]
);

// Validation schemas
const alertsQuerySchema = Joi.object({
  service: Joi.string().optional(),
  severity: Joi.string().valid('critical', 'warning', 'info').optional(),
  resolved: Joi.boolean().optional(),
  acknowledged: Joi.boolean().optional(),
  startTime: Joi.date().optional(),
  endTime: Joi.date().optional(),
  tags: Joi.array().items(Joi.string()).optional(),
  limit: Joi.number().min(1).max(1000).default(100),
  offset: Joi.number().min(0).default(0)
});

const createAlertSchema = Joi.object({
  title: Joi.string().required(),
  description: Joi.string().required(),
  severity: Joi.string().valid('critical', 'warning', 'info').required(),
  service: Joi.string().required(),
  source: Joi.string().optional(),
  tags: Joi.array().items(Joi.string()).optional(),
  metadata: Joi.object().optional()
});

const createAlertRuleSchema = Joi.object({
  name: Joi.string().required(),
  description: Joi.string().required(),
  condition: Joi.object({
    type: Joi.string().valid('metric_threshold', 'log_pattern', 'trace_error_rate', 'custom').required(),
    metric: Joi.string().optional(),
    operator: Joi.string().valid('>', '<', '>=', '<=', '==', '!=').required(),
    threshold: Joi.number().required(),
    timeWindow: Joi.number().required(),
    aggregation: Joi.string().valid('avg', 'sum', 'max', 'min').required(),
    labels: Joi.object().optional()
  }).required(),
  severity: Joi.string().valid('critical', 'warning', 'info').required(),
  enabled: Joi.boolean().default(true),
  service: Joi.string().required(),
  tags: Joi.array().items(Joi.string()).optional(),
  notificationChannels: Joi.array().items(Joi.object({
    type: Joi.string().valid('slack', 'pagerduty', 'email', 'webhook').required(),
    config: Joi.object().required(),
    enabled: Joi.boolean().default(true)
  })).optional(),
  cooldown: Joi.number().min(1).max(1440).default(15), // minutes
  metadata: Joi.object().optional()
});

const testChannelSchema = Joi.object({
  channelType: Joi.string().valid('slack', 'pagerduty', 'email', 'webhook').required()
});

// GET /api/alerts - Query alerts
router.get('/', async (req, res) => {
  try {
    const { error, value } = alertsQuerySchema.validate(req.query);
    if (error) {
      return res.status(400).json({
        error: 'Validation error',
        details: error.details
      });
    }

    const result = alertingService.queryAlerts(value);

    logger.info('Alerts queried', {
      query: value,
      resultCount: result.alerts.length,
      requestId: req.id
    });

    res.json(result);
  } catch (error) {
    logger.error('Error querying alerts:', error);
    res.status(500).json({
      error: 'Internal server error',
      message: error instanceof Error ? error.message : 'Unknown error'
    });
  }
});

// GET /api/alerts/:alertId - Get specific alert
router.get('/:alertId', async (req, res) => {
  try {
    const { alertId } = req.params;
    const alert = alertingService.getAlert(alertId);

    if (!alert) {
      return res.status(404).json({
        error: 'Alert not found',
        alertId
      });
    }

    logger.info('Alert retrieved', {
      alertId,
      severity: alert.severity,
      service: alert.service,
      requestId: req.id
    });

    res.json(alert);
  } catch (error) {
    logger.error('Error getting alert:', error);
    res.status(500).json({
      error: 'Internal server error',
      message: error instanceof Error ? error.message : 'Unknown error'
    });
  }
});

// GET /api/alerts/stats - Get alert statistics
router.get('/stats', async (req, res) => {
  try {
    const { startTime, endTime } = req.query;
    
    const timeRange = startTime && endTime ? {
      start: new Date(startTime as string),
      end: new Date(endTime as string)
    } : undefined;

    const stats = alertingService.getAlertStats(timeRange);

    logger.info('Alert stats retrieved', {
      timeRange,
      requestId: req.id
    });

    res.json(stats);
  } catch (error) {
    logger.error('Error getting alert stats:', error);
    res.status(500).json({
      error: 'Internal server error',
      message: error instanceof Error ? error.message : 'Unknown error'
    });
  }
});

// POST /api/alerts - Create a new alert
router.post('/', async (req, res) => {
  try {
    const { error, value } = createAlertSchema.validate(req.body);
    if (error) {
      return res.status(400).json({
        error: 'Validation error',
        details: error.details
      });
    }

    const alert = alertingService.createAlert({
      ...value,
      source: value.source || 'manual',
      metadata: {
        ...value.metadata,
        createdBy: req.id,
        createdAt: new Date().toISOString()
      }
    });

    logger.info('Alert created', {
      alertId: alert.id,
      title: alert.title,
      severity: alert.severity,
      service: alert.service,
      requestId: req.id
    });

    res.status(201).json({
      message: 'Alert created successfully',
      alert
    });
  } catch (error) {
    logger.error('Error creating alert:', error);
    res.status(500).json({
      error: 'Internal server error',
      message: error instanceof Error ? error.message : 'Unknown error'
    });
  }
});

// PUT /api/alerts/:alertId/resolve - Resolve an alert
router.put('/:alertId/resolve', async (req, res) => {
  try {
    const { alertId } = req.params;
    const { resolvedBy } = req.body;

    alertingService.resolveAlert(alertId, resolvedBy || 'api');

    logger.info('Alert resolved', {
      alertId,
      resolvedBy: resolvedBy || 'api',
      requestId: req.id
    });

    res.json({
      message: 'Alert resolved successfully',
      alertId
    });
  } catch (error) {
    logger.error('Error resolving alert:', error);
    
    if (error instanceof Error && error.message.includes('not found')) {
      res.status(404).json({
        error: 'Alert not found'
      });
    } else {
      res.status(500).json({
        error: 'Internal server error',
        message: error instanceof Error ? error.message : 'Unknown error'
      });
    }
  }
});

// PUT /api/alerts/:alertId/acknowledge - Acknowledge an alert
router.put('/:alertId/acknowledge', async (req, res) => {
  try {
    const { alertId } = req.params;
    const { acknowledgedBy } = req.body;

    if (!acknowledgedBy) {
      return res.status(400).json({
        error: 'acknowledgedBy is required'
      });
    }

    alertingService.acknowledgeAlert(alertId, acknowledgedBy);

    logger.info('Alert acknowledged', {
      alertId,
      acknowledgedBy,
      requestId: req.id
    });

    res.json({
      message: 'Alert acknowledged successfully',
      alertId
    });
  } catch (error) {
    logger.error('Error acknowledging alert:', error);
    
    if (error instanceof Error && error.message.includes('not found')) {
      res.status(404).json({
        error: 'Alert not found'
      });
    } else {
      res.status(500).json({
        error: 'Internal server error',
        message: error instanceof Error ? error.message : 'Unknown error'
      });
    }
  }
});

// GET /api/alerts/rules - Get all alert rules
router.get('/rules', async (req, res) => {
  try {
    // This would return alert rules from the service
    // For now, return mock data
    const rules = [
      {
        id: 'rule-1',
        name: 'High Error Rate',
        description: 'Alert when error rate exceeds 5%',
        severity: 'critical',
        enabled: true,
        service: 'all',
        tags: ['errors', 'availability'],
        cooldown: 15,
        triggerCount: 5,
        condition: {
          type: 'metric_threshold',
          metric: 'http_errors_total',
          operator: '>',
          threshold: 0.05,
          timeWindow: 5,
          aggregation: 'avg'
        }
      },
      {
        id: 'rule-2',
        name: 'High Response Time',
        description: 'Alert when average response time exceeds 1 second',
        severity: 'warning',
        enabled: true,
        service: 'all',
        tags: ['performance'],
        cooldown: 30,
        triggerCount: 2,
        condition: {
          type: 'metric_threshold',
          metric: 'http_request_duration_seconds',
          operator: '>',
          threshold: 1.0,
          timeWindow: 5,
          aggregation: 'avg'
        }
      }
    ];

    logger.info('Alert rules retrieved', {
      rulesCount: rules.length,
      requestId: req.id
    });

    res.json({
      rules,
      count: rules.length
    });
  } catch (error) {
    logger.error('Error getting alert rules:', error);
    res.status(500).json({
      error: 'Internal server error',
      message: error instanceof Error ? error.message : 'Unknown error'
    });
  }
});

// POST /api/alerts/rules - Create a new alert rule
router.post('/rules', async (req, res) => {
  try {
    const { error, value } = createAlertRuleSchema.validate(req.body);
    if (error) {
      return res.status(400).json({
        error: 'Validation error',
        details: error.details
      });
    }

    const rule = alertingService.createAlertRule(value);

    logger.info('Alert rule created', {
      ruleId: rule.id,
      name: rule.name,
      severity: rule.severity,
      service: rule.service,
      requestId: req.id
    });

    res.status(201).json({
      message: 'Alert rule created successfully',
      rule
    });
  } catch (error) {
    logger.error('Error creating alert rule:', error);
    res.status(500).json({
      error: 'Internal server error',
      message: error instanceof Error ? error.message : 'Unknown error'
    });
  }
});

// PUT /api/alerts/rules/:ruleId - Update an alert rule
router.put('/rules/:ruleId', async (req, res) => {
  try {
    const { ruleId } = req.params;
    const updates = req.body;

    alertingService.updateAlertRule(ruleId, updates);

    logger.info('Alert rule updated', {
      ruleId,
      updates,
      requestId: req.id
    });

    res.json({
      message: 'Alert rule updated successfully',
      ruleId
    });
  } catch (error) {
    logger.error('Error updating alert rule:', error);
    
    if (error instanceof Error && error.message.includes('not found')) {
      res.status(404).json({
        error: 'Alert rule not found'
      });
    } else {
      res.status(500).json({
        error: 'Internal server error',
        message: error instanceof Error ? error.message : 'Unknown error'
      });
    }
  }
});

// DELETE /api/alerts/rules/:ruleId - Delete an alert rule
router.delete('/rules/:ruleId', async (req, res) => {
  try {
    const { ruleId } = req.params;

    alertingService.deleteAlertRule(ruleId);

    logger.info('Alert rule deleted', {
      ruleId,
      requestId: req.id
    });

    res.json({
      message: 'Alert rule deleted successfully',
      ruleId
    });
  } catch (error) {
    logger.error('Error deleting alert rule:', error);
    
    if (error instanceof Error && error.message.includes('not found')) {
      res.status(404).json({
        error: 'Alert rule not found'
      });
    } else {
      res.status(500).json({
        error: 'Internal server error',
        message: error instanceof Error ? error.message : 'Unknown error'
      });
    }
  }
});

// POST /api/alerts/test-channel - Test notification channel
router.post('/test-channel', async (req, res) => {
  try {
    const { error, value } = testChannelSchema.validate(req.body);
    if (error) {
      return res.status(400).json({
        error: 'Validation error',
        details: error.details
      });
    }

    await alertingService.testNotificationChannel(value.channelType);

    logger.info('Notification channel tested', {
      channelType: value.channelType,
      requestId: req.id
    });

    res.json({
      message: `Notification channel ${value.channelType} test successful`,
      channelType: value.channelType
    });
  } catch (error) {
    logger.error('Error testing notification channel:', error);
    
    if (error instanceof Error) {
      if (error.message.includes('not configured') || error.message.includes('not implemented')) {
        res.status(503).json({
          error: 'Channel not available',
          message: error.message
        });
      } else {
        res.status(500).json({
          error: 'Test failed',
          message: error.message
        });
      }
    } else {
      res.status(500).json({
        error: 'Internal server error',
        message: 'Unknown error'
      });
    }
  }
});

// GET /api/alerts/channels - Get available notification channels
router.get('/channels', async (req, res) => {
  try {
    const channels = [
      {
        type: 'slack',
        name: 'Slack',
        description: 'Send alerts to Slack channels',
        config: {
          webhookUrl: 'Slack webhook URL',
          channel: 'Slack channel name'
        },
        enabled: !!process.env.SLACK_WEBHOOK_URL
      },
      {
        type: 'pagerduty',
        name: 'PagerDuty',
        description: 'Send alerts to PagerDuty',
        config: {
          integrationKey: 'PagerDuty integration key'
        },
        enabled: !!process.env.PAGERDUTY_INTEGRATION_KEY
      },
      {
        type: 'email',
        name: 'Email',
        description: 'Send alerts via email',
        config: {
          smtpServer: 'SMTP server',
          recipients: 'Email recipients'
        },
        enabled: false
      },
      {
        type: 'webhook',
        name: 'Webhook',
        description: 'Send alerts to custom webhooks',
        config: {
          url: 'Webhook URL'
        },
        enabled: false
      }
    ];

    logger.info('Notification channels retrieved', {
      channelsCount: channels.length,
      requestId: req.id
    });

    res.json({
      channels,
      count: channels.length
    });
  } catch (error) {
    logger.error('Error getting notification channels:', error);
    res.status(500).json({
      error: 'Internal server error',
      message: error instanceof Error ? error.message : 'Unknown error'
    });
  }
});

// GET /api/alerts/health - Get alerting service health
router.get('/health', async (req, res) => {
  try {
    const isHealthy = alertingService.isHealthy();
    const readiness = await alertingService.checkReadiness();

    const health = {
      status: isHealthy && readiness.ready ? 'healthy' : 'unhealthy',
      service: 'alerting',
      timestamp: new Date().toISOString(),
      checks: {
        service: isHealthy,
        readiness: readiness
      },
      channels: {
        slack: !!process.env.SLACK_WEBHOOK_URL,
        pagerduty: !!process.env.PAGERDUTY_INTEGRATION_KEY
      }
    };

    res.status(isHealthy && readiness.ready ? 200 : 503).json(health);
  } catch (error) {
    logger.error('Error checking alerting health:', error);
    res.status(503).json({
      status: 'unhealthy',
      service: 'alerting',
      error: error instanceof Error ? error.message : 'Unknown error'
    });
  }
});

export { router as alertingRoutes };