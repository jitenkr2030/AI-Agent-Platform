import { DatabaseService } from './database';
import { RedisService } from './redis';
import { SocketService } from './socket';
import { Logger } from '../utils/logger';
import { v4 as uuidv4 } from 'uuid';

export interface Alert {
  id: string;
  serviceName: string;
  alertType: string;
  severity: 'low' | 'medium' | 'high' | 'critical';
  title: string;
  message: string;
  status: 'open' | 'acknowledged' | 'resolved' | 'suppressed';
  triggeredAt: Date;
  resolvedAt?: Date;
  acknowledgedAt?: Date;
  acknowledgedBy?: string;
  escalationLevel: number;
  metadata: Record<string, any>;
  tags: string[];
  notificationsSent: NotificationRecord[];
  relatedAlerts: string[];
}

export interface AlertRule {
  id: string;
  name: string;
  description: string;
  serviceName: string;
  metricType: string;
  condition: AlertCondition;
  severity: 'low' | 'medium' | 'high' | 'critical';
  enabled: boolean;
  cooldownPeriod: number; // seconds
  escalationRules: EscalationRule[];
  notificationChannels: string[];
  tags: string[];
  createdAt: Date;
  updatedAt: Date;
}

export interface AlertCondition {
  operator: 'gt' | 'lt' | 'eq' | 'gte' | 'lte' | 'ne' | 'between';
  threshold: number;
  duration?: number; // seconds the condition must persist
  aggregation?: 'avg' | 'min' | 'max' | 'sum';
}

export interface EscalationRule {
  level: number;
  delay: number; // seconds
  severity: 'low' | 'medium' | 'high' | 'critical';
  notificationChannels: string[];
  assignees: string[];
}

export interface NotificationRecord {
  channel: string;
  sentAt: Date;
  status: 'sent' | 'failed' | 'pending';
  response?: string;
}

export interface NotificationChannel {
  id: string;
  name: string;
  type: 'email' | 'slack' | 'pagerduty' | 'webhook' | 'sms';
  configuration: Record<string, any>;
  enabled: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export interface AlertStatistics {
  totalAlerts: number;
  openAlerts: number;
  resolvedAlerts: number;
  acknowledgedAlerts: number;
  alertsBySeverity: Record<string, number>;
  alertsByService: Record<string, number>;
  averageResolutionTime: number;
  alertsLast24Hours: number;
  alertsLastWeek: number;
  topAlertingServices: { serviceName: string; count: number }[];
}

export class AlertService {
  private static instance: AlertService;
  private database: DatabaseService;
  private redis: RedisService;
  private socketService: SocketService;
  private logger: Logger;
  private alertRules: Map<string, AlertRule> = new Map();
  private notificationChannels: Map<string, NotificationChannel> = new Map();

  private constructor() {
    this.database = DatabaseService.getInstance();
    this.redis = RedisService.getInstance();
    this.socketService = SocketService.getInstance();
    this.logger = new Logger('AlertService');
  }

  public static getInstance(): AlertService {
    if (!AlertService.instance) {
      AlertService.instance = new AlertService();
    }
    return AlertService.instance;
  }

  public async initialize(): Promise<void> {
    try {
      // Load alert rules and notification channels
      await this.loadAlertRules();
      await this.loadNotificationChannels();
      
      // Start alert evaluation
      this.startAlertEvaluation();
      
      this.logger.info('Alert service initialized');
    } catch (error) {
      this.logger.error('Failed to initialize alert service', error);
      throw error;
    }
  }

  private async loadAlertRules(): Promise<void> {
    try {
      // In a real implementation, this would load from database
      const defaultRules: AlertRule[] = [
        {
          id: uuidv4(),
          name: 'High CPU Usage',
          description: 'Alert when CPU usage exceeds 80% for 5 minutes',
          serviceName: 'api-gateway',
          metricType: 'cpu',
          condition: {
            operator: 'gt',
            threshold: 80,
            duration: 300,
            aggregation: 'avg'
          },
          severity: 'high',
          enabled: true,
          cooldownPeriod: 1800, // 30 minutes
          escalationRules: [
            {
              level: 1,
              delay: 300,
              severity: 'high',
              notificationChannels: ['slack'],
              assignees: ['admin']
            },
            {
              level: 2,
              delay: 900,
              severity: 'critical',
              notificationChannels: ['pagerduty', 'email'],
              assignees: ['oncall']
            }
          ],
          notificationChannels: ['slack'],
          tags: ['cpu', 'performance'],
          createdAt: new Date(),
          updatedAt: new Date()
        },
        {
          id: uuidv4(),
          name: 'High Memory Usage',
          description: 'Alert when memory usage exceeds 90%',
          serviceName: 'agent-engine',
          metricType: 'memory',
          condition: {
            operator: 'gt',
            threshold: 90,
            duration: 180,
            aggregation: 'avg'
          },
          severity: 'critical',
          enabled: true,
          cooldownPeriod: 900, // 15 minutes
          escalationRules: [
            {
              level: 1,
              delay: 180,
              severity: 'critical',
              notificationChannels: ['pagerduty', 'email'],
              assignees: ['oncall', 'admin']
            }
          ],
          notificationChannels: ['pagerduty', 'email'],
          tags: ['memory', 'resource'],
          createdAt: new Date(),
          updatedAt: new Date()
        }
      ];

      for (const rule of defaultRules) {
        this.alertRules.set(rule.id, rule);
      }

      this.logger.info('Alert rules loaded', {
        count: this.alertRules.size
      });
    } catch (error) {
      this.logger.error('Failed to load alert rules', error);
    }
  }

  private async loadNotificationChannels(): Promise<void> {
    try {
      // In a real implementation, this would load from database
      const defaultChannels: NotificationChannel[] = [
        {
          id: uuidv4(),
          name: 'Admin Slack',
          type: 'slack',
          configuration: {
            webhookUrl: process.env.SLACK_WEBHOOK_URL || 'https://hooks.slack.com/services/YOUR/SLACK/WEBHOOK',
            channel: '#alerts',
            username: 'AlertBot'
          },
          enabled: true,
          createdAt: new Date(),
          updatedAt: new Date()
        },
        {
          id: uuidv4(),
          name: 'On-Call PagerDuty',
          type: 'pagerduty',
          configuration: {
            integrationKey: process.env.PAGERDUTY_INTEGRATION_KEY || 'your-integration-key',
            serviceKey: process.env.PAGERDUTY_SERVICE_KEY || 'your-service-key'
          },
          enabled: true,
          createdAt: new Date(),
          updatedAt: new Date()
        },
        {
          id: uuidv4(),
          name: 'Admin Email',
          type: 'email',
          configuration: {
            smtpHost: process.env.SMTP_HOST || 'localhost',
            smtpPort: parseInt(process.env.SMTP_PORT || '587'),
            username: process.env.SMTP_USERNAME || '',
            password: process.env.SMTP_PASSWORD || '',
            fromAddress: process.env.ALERT_EMAIL_FROM || 'alerts@ai-platform.com',
            toAddresses: process.env.ALERT_EMAIL_TO?.split(',') || ['admin@ai-platform.com']
          },
          enabled: true,
          createdAt: new Date(),
          updatedAt: new Date()
        }
      ];

      for (const channel of defaultChannels) {
        this.notificationChannels.set(channel.id, channel);
      }

      this.logger.info('Notification channels loaded', {
        count: this.notificationChannels.size
      });
    } catch (error) {
      this.logger.error('Failed to load notification channels', error);
    }
  }

  private startAlertEvaluation(): void {
    // Evaluate alerts every minute
    setInterval(async () => {
      try {
        await this.evaluateAlertRules();
      } catch (error) {
        this.logger.error('Alert evaluation error', error);
      }
    }, 60000);

    this.logger.info('Alert evaluation started');
  }

  private async evaluateAlertRules(): Promise<void> {
    for (const rule of this.alertRules.values()) {
      if (!rule.enabled) continue;

      try {
        await this.evaluateRule(rule);
      } catch (error) {
        this.logger.error('Failed to evaluate alert rule', {
          ruleId: rule.id,
          ruleName: rule.name,
          error: error instanceof Error ? error.message : error
        });
      }
    }
  }

  private async evaluateRule(rule: AlertRule): Promise<void> {
    try {
      // Get current metrics for the service
      const metrics = await this.redis.getCachedMonitoringData(rule.serviceName);
      
      if (!metrics) {
        this.logger.debug('No metrics available for rule evaluation', {
          ruleId: rule.id,
          serviceName: rule.serviceName
        });
        return;
      }

      // Extract metric value based on rule type
      const metricValue = this.extractMetricValue(metrics, rule.metricType);
      
      if (metricValue === null) {
        this.logger.debug('Metric not found for rule evaluation', {
          ruleId: rule.id,
          metricType: rule.metricType
        });
        return;
      }

      // Check if condition is met
      const conditionMet = this.evaluateCondition(metricValue, rule.condition);
      
      if (conditionMet) {
        await this.triggerAlert(rule, metricValue);
      }
    } catch (error) {
      this.logger.error('Rule evaluation failed', {
        ruleId: rule.id,
        error: error instanceof Error ? error.message : error
      });
    }
  }

  private extractMetricValue(metrics: any, metricType: string): number | null {
    switch (metricType) {
      case 'cpu':
        return metrics.cpu.usage;
      case 'memory':
        return metrics.memory.usage;
      case 'disk':
        return metrics.disk.usage;
      case 'responseTime':
        return metrics.application.responseTime;
      case 'errorRate':
        return metrics.application.errorRate;
      case 'requestRate':
        return metrics.application.requestRate;
      default:
        return null;
    }
  }

  private evaluateCondition(value: number, condition: AlertCondition): boolean {
    switch (condition.operator) {
      case 'gt':
        return value > condition.threshold;
      case 'gte':
        return value >= condition.threshold;
      case 'lt':
        return value < condition.threshold;
      case 'lte':
        return value <= condition.threshold;
      case 'eq':
        return value === condition.threshold;
      case 'ne':
        return value !== condition.threshold;
      case 'between':
        // For between, threshold should be an array [min, max]
        if (Array.isArray(condition.threshold) && condition.threshold.length === 2) {
          return value >= condition.threshold[0] && value <= condition.threshold[1];
        }
        return false;
      default:
        return false;
    }
  }

  private async triggerAlert(rule: AlertRule, metricValue: number): Promise<void> {
    try {
      // Check cooldown period
      const alertKey = `alert_cooldown:${rule.id}`;
      const lastTriggered = await this.redis.client.get(alertKey);
      
      if (lastTriggered) {
        const lastTriggeredTime = parseInt(lastTriggered, 10);
        const cooldownExpired = Date.now() - lastTriggeredTime > rule.cooldownPeriod * 1000;
        
        if (!cooldownExpired) {
          this.logger.debug('Alert rule in cooldown period', {
            ruleId: rule.id,
            cooldownRemaining: rule.cooldownPeriod - Math.floor((Date.now() - lastTriggeredTime) / 1000)
          });
          return;
        }
      }

      // Create alert
      const alert: Alert = {
        id: uuidv4(),
        serviceName: rule.serviceName,
        alertType: rule.metricType,
        severity: rule.severity,
        title: `${rule.name} - ${rule.serviceName}`,
        message: `${rule.description}: ${metricValue.toFixed(2)} (threshold: ${rule.condition.threshold})`,
        status: 'open',
        triggeredAt: new Date(),
        escalationLevel: 1,
        metadata: {
          ruleId: rule.id,
          ruleName: rule.name,
          metricValue,
          threshold: rule.condition.threshold,
          condition: rule.condition
        },
        tags: [...rule.tags, rule.serviceName],
        notificationsSent: [],
        relatedAlerts: []
      };

      // Store alert
      await this.storeAlert(alert);
      
      // Send notifications
      await this.sendNotifications(alert, rule.notificationChannels);
      
      // Set cooldown
      await this.redis.client.setEx(alertKey, rule.cooldownPeriod, Date.now().toString());
      
      // Broadcast alert
      await this.broadcastAlert(alert);

      this.logger.info('Alert triggered', {
        alertId: alert.id,
        ruleId: rule.id,
        serviceName: rule.serviceName,
        severity: rule.severity
      });
    } catch (error) {
      this.logger.error('Failed to trigger alert', {
        ruleId: rule.id,
        error: error instanceof Error ? error.message : error
      });
    }
  }

  private async storeAlert(alert: Alert): Promise<void> {
    try {
      await this.database.createAlert({
        id: alert.id,
        serviceName: alert.serviceName,
        alertType: alert.alertType,
        severity: alert.severity,
        title: alert.title,
        message: alert.message,
        status: alert.status,
        triggeredAt: alert.triggeredAt,
        resolvedAt: alert.resolvedAt
      });
    } catch (error) {
      this.logger.error('Failed to store alert', {
        alertId: alert.id,
        error: error instanceof Error ? error.message : error
      });
    }
  }

  private async sendNotifications(alert: Alert, channels: string[]): Promise<void> {
    for (const channelName of channels) {
      const channel = Array.from(this.notificationChannels.values())
        .find(c => c.name.toLowerCase().includes(channelName.toLowerCase()) && c.enabled);
      
      if (channel) {
        try {
          const record = await this.sendNotification(alert, channel);
          alert.notificationsSent.push(record);
        } catch (error) {
          this.logger.error('Notification failed', {
            alertId: alert.id,
            channel: channel.name,
            error: error instanceof Error ? error.message : error
          });
        }
      }
    }
  }

  private async sendNotification(alert: Alert, channel: NotificationChannel): Promise<NotificationRecord> {
    const sentAt = new Date();
    
    try {
      let status: 'sent' | 'failed' | 'pending' = 'pending';
      let response = '';

      switch (channel.type) {
        case 'slack':
          await this.sendSlackNotification(alert, channel.configuration);
          status = 'sent';
          break;
        case 'email':
          await this.sendEmailNotification(alert, channel.configuration);
          status = 'sent';
          break;
        case 'pagerduty':
          await this.sendPagerDutyNotification(alert, channel.configuration);
          status = 'sent';
          break;
        case 'webhook':
          await this.sendWebhookNotification(alert, channel.configuration);
          status = 'sent';
          break;
        default:
          status = 'failed';
          response = `Unsupported channel type: ${channel.type}`;
      }

      return {
        channel: channel.name,
        sentAt,
        status,
        response
      };
    } catch (error) {
      return {
        channel: channel.name,
        sentAt,
        status: 'failed',
        response: error instanceof Error ? error.message : 'Unknown error'
      };
    }
  }

  private async sendSlackNotification(alert: Alert, config: any): Promise<void> {
    const payload = {
      channel: config.channel,
      username: config.username || 'AlertBot',
      text: `🚨 *${alert.severity.toUpperCase()} ALERT*`,
      attachments: [
        {
          color: this.getSeverityColor(alert.severity),
          title: alert.title,
          text: alert.message,
          fields: [
            {
              title: 'Service',
              value: alert.serviceName,
              short: true
            },
            {
              title: 'Severity',
              value: alert.severity,
              short: true
            },
            {
              title: 'Triggered',
              value: alert.triggeredAt.toISOString(),
              short: true
            }
          ],
          footer: 'AI Agent Platform',
          ts: Math.floor(alert.triggeredAt.getTime() / 1000)
        }
      ]
    };

    // Send to Slack webhook
    const response = await fetch(config.webhookUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });

    if (!response.ok) {
      throw new Error(`Slack notification failed: ${response.statusText}`);
    }
  }

  private async sendEmailNotification(alert: Alert, config: any): Promise<void> {
    // In a real implementation, you would use nodemailer or similar
    this.logger.info('Email notification would be sent', {
      to: config.toAddresses,
      subject: `[${alert.severity.toUpperCase()}] ${alert.title}`,
      body: alert.message
    });
  }

  private async sendPagerDutyNotification(alert: Alert, config: any): Promise<void> {
    const payload = {
      routing_key: config.integrationKey,
      event_action: 'trigger',
      dedup_key: `${alert.serviceName}-${alert.alertType}`,
      payload: {
        summary: alert.title,
        severity: this.mapSeverityToPagerDuty(alert.severity),
        source: alert.serviceName,
        component: 'ai-agent-platform',
        group: 'monitoring',
        class: alert.alertType,
        custom_details: {
          message: alert.message,
          serviceName: alert.serviceName,
          alertType: alert.alertType,
          triggeredAt: alert.triggeredAt.toISOString(),
          metadata: alert.metadata
        }
      }
    };

    // Send to PagerDuty Events API
    const response = await fetch('https://events.pagerduty.com/v2/enqueue', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });

    if (!response.ok) {
      throw new Error(`PagerDuty notification failed: ${response.statusText}`);
    }
  }

  private async sendWebhookNotification(alert: Alert, config: any): Promise<void> {
    const payload = {
      id: alert.id,
      serviceName: alert.serviceName,
      alertType: alert.alertType,
      severity: alert.severity,
      title: alert.title,
      message: alert.message,
      triggeredAt: alert.triggeredAt,
      metadata: alert.metadata,
      tags: alert.tags
    };

    const response = await fetch(config.url, {
      method: 'POST',
      headers: { 
        'Content-Type': 'application/json',
        ...config.headers
      },
      body: JSON.stringify(payload)
    });

    if (!response.ok) {
      throw new Error(`Webhook notification failed: ${response.statusText}`);
    }
  }

  private async broadcastAlert(alert: Alert): Promise<void> {
    try {
      await this.socketService.broadcast('alert_triggered', alert);
      await this.socketService.broadcastToRoom('admin_room', 'new_alert', alert);
      
      // Update cached alerts
      const cachedAlerts = await this.redis.getCachedAlerts();
      cachedAlerts.unshift(alert);
      
      // Keep only last 100 alerts in cache
      if (cachedAlerts.length > 100) {
        cachedAlerts.splice(100);
      }
      
      await this.redis.cacheAlerts(cachedAlerts);
    } catch (error) {
      this.logger.error('Failed to broadcast alert', {
        alertId: alert.id,
        error: error instanceof Error ? error.message : error
      });
    }
  }

  private getSeverityColor(severity: string): string {
    switch (severity) {
      case 'critical':
        return 'danger';
      case 'high':
        return 'warning';
      case 'medium':
        return '#ffaa00';
      case 'low':
        return '#00ff00';
      default:
        return '#cccccc';
    }
  }

  private mapSeverityToPagerDuty(severity: string): string {
    switch (severity) {
      case 'critical':
        return 'critical';
      case 'high':
        return 'error';
      case 'medium':
        return 'warning';
      case 'low':
        return 'info';
      default:
        return 'info';
    }
  }

  public async getAlerts(filters?: {
    status?: string;
    severity?: string;
    serviceName?: string;
    dateFrom?: Date;
    dateTo?: Date;
    limit?: number;
  }): Promise<Alert[]> {
    try {
      const dbAlerts = await this.database.getAlerts(filters);
      
      return dbAlerts.map(alert => ({
        id: alert.id,
        serviceName: alert.service_name,
        alertType: alert.alert_type,
        severity: alert.severity,
        title: alert.title,
        message: alert.message,
        status: alert.status,
        triggeredAt: alert.triggered_at,
        resolvedAt: alert.resolved_at,
        acknowledgedAt: alert.acknowledged_at,
        acknowledgedBy: alert.acknowledged_by,
        escalationLevel: 1,
        metadata: {},
        tags: [],
        notificationsSent: [],
        relatedAlerts: []
      }));
    } catch (error) {
      this.logger.error('Failed to get alerts', {
        filters,
        error: error instanceof Error ? error.message : error
      });
      throw error;
    }
  }

  public async acknowledgeAlert(alertId: string, acknowledgedBy: string): Promise<void> {
    try {
      // Update alert in database
      await this.database.query(
        `UPDATE alerts 
         SET status = 'acknowledged', acknowledged_at = NOW(), acknowledged_by = $1
         WHERE id = $2`,
        [acknowledgedBy, alertId]
      );

      // Create audit log
      await this.database.createAuditLog({
        id: uuidv4(),
        userId: acknowledgedBy,
        action: 'alert_acknowledged',
        resourceType: 'alert',
        resourceId: alertId,
        details: {
          alertId,
          acknowledgedBy,
          acknowledgedAt: new Date()
        },
        ipAddress: '127.0.0.1',
        userAgent: 'web-dashboard'
      });

      this.logger.info('Alert acknowledged', {
        alertId,
        acknowledgedBy
      });
    } catch (error) {
      this.logger.error('Failed to acknowledge alert', {
        alertId,
        acknowledgedBy,
        error: error instanceof Error ? error.message : error
      });
      throw error;
    }
  }

  public async resolveAlert(alertId: string, resolvedBy: string): Promise<void> {
    try {
      // Update alert in database
      await this.database.query(
        `UPDATE alerts 
         SET status = 'resolved', resolved_at = NOW()
         WHERE id = $1`,
        [alertId]
      );

      // Create audit log
      await this.database.createAuditLog({
        id: uuidv4(),
        userId: resolvedBy,
        action: 'alert_resolved',
        resourceType: 'alert',
        resourceId: alertId,
        details: {
          alertId,
          resolvedBy,
          resolvedAt: new Date()
        },
        ipAddress: '127.0.0.1',
        userAgent: 'web-dashboard'
      });

      this.logger.info('Alert resolved', {
        alertId,
        resolvedBy
      });
    } catch (error) {
      this.logger.error('Failed to resolve alert', {
        alertId,
        resolvedBy,
        error: error instanceof Error ? error.message : error
      });
      throw error;
    }
  }

  public async getAlertStatistics(): Promise<AlertStatistics> {
    try {
      const query = `
        SELECT 
          COUNT(*) as total_alerts,
          COUNT(CASE WHEN status = 'open' THEN 1 END) as open_alerts,
          COUNT(CASE WHEN status = 'acknowledged' THEN 1 END) as acknowledged_alerts,
          COUNT(CASE WHEN status = 'resolved' THEN 1 END) as resolved_alerts,
          COUNT(CASE WHEN severity = 'critical' THEN 1 END) as critical_alerts,
          COUNT(CASE WHEN severity = 'high' THEN 1 END) as high_alerts,
          COUNT(CASE WHEN severity = 'medium' THEN 1 END) as medium_alerts,
          COUNT(CASE WHEN severity = 'low' THEN 1 END) as low_alerts,
          COUNT(CASE WHEN triggered_at >= NOW() - INTERVAL '24 hours' THEN 1 END) as alerts_last_24h,
          COUNT(CASE WHEN triggered_at >= NOW() - INTERVAL '7 days' THEN 1 END) as alerts_last_week,
          AVG(EXTRACT(EPOCH FROM (resolved_at - triggered_at))) as avg_resolution_time,
          service_name,
          COUNT(*) as service_alert_count
        FROM alerts 
        WHERE triggered_at >= NOW() - INTERVAL '30 days'
        GROUP BY service_name
        ORDER BY service_alert_count DESC
      `;

      const result = await this.database.query(query);
      
      const stats = result.rows[0] || {};
      
      // Get top alerting services
      const topServices = result.rows
        .sort((a, b) => parseInt(b.service_alert_count) - parseInt(a.service_alert_count))
        .slice(0, 5)
        .map(row => ({
          serviceName: row.service_name,
          count: parseInt(row.service_alert_count)
        }));

      return {
        totalAlerts: parseInt(stats.total_alerts || '0'),
        openAlerts: parseInt(stats.open_alerts || '0'),
        resolvedAlerts: parseInt(stats.resolved_alerts || '0'),
        acknowledgedAlerts: parseInt(stats.acknowledged_alerts || '0'),
        alertsBySeverity: {
          critical: parseInt(stats.critical_alerts || '0'),
          high: parseInt(stats.high_alerts || '0'),
          medium: parseInt(stats.medium_alerts || '0'),
          low: parseInt(stats.low_alerts || '0')
        },
        alertsByService: Object.fromEntries(
          result.rows.map(row => [row.service_name, parseInt(row.service_alert_count)])
        ),
        averageResolutionTime: parseFloat(stats.avg_resolution_time || '0'),
        alertsLast24Hours: parseInt(stats.alerts_last_24h || '0'),
        alertsLastWeek: parseInt(stats.alerts_last_week || '0'),
        topAlertingServices: topServices
      };
    } catch (error) {
      this.logger.error('Failed to get alert statistics', error);
      throw error;
    }
  }

  public stop(): void {
    this.alertRules.clear();
    this.notificationChannels.clear();
    this.logger.info('Alert service stopped');
  }
}