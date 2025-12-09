import winston from 'winston';
import { v4 as uuidv4 } from 'uuid';
import moment from 'moment';

interface Alert {
  id: string;
  title: string;
  description: string;
  severity: 'critical' | 'warning' | 'info';
  service: string;
  source: string;
  timestamp: Date;
  resolved: boolean;
  resolvedAt?: Date;
  acknowledged: boolean;
  acknowledgedAt?: Date;
  acknowledgedBy?: string;
  tags: string[];
  metadata: Record<string, any>;
  escalationPolicy?: string;
  dedupKey?: string;
  incidentId?: string;
}

interface AlertRule {
  id: string;
  name: string;
  description: string;
  condition: AlertCondition;
  severity: 'critical' | 'warning' | 'info';
  enabled: boolean;
  service: string;
  tags: string[];
  notificationChannels: NotificationChannel[];
  cooldown: number; // minutes
  lastTriggered?: Date;
  triggerCount: number;
  metadata: Record<string, any>;
}

interface AlertCondition {
  type: 'metric_threshold' | 'log_pattern' | 'trace_error_rate' | 'custom';
  metric?: string;
  operator: '>' | '<' | '>=' | '<=' | '==' | '!=';
  threshold: number;
  timeWindow: number; // minutes
  aggregation: 'avg' | 'sum' | 'max' | 'min';
  labels?: Record<string, string>;
}

interface NotificationChannel {
  type: 'slack' | 'pagerduty' | 'email' | 'webhook';
  config: Record<string, any>;
  enabled: boolean;
}

interface EscalationPolicy {
  id: string;
  name: string;
  description: string;
  steps: EscalationStep[];
  enabled: boolean;
}

interface EscalationStep {
  delay: number; // minutes
  channels: NotificationChannel[];
  repeat: number; // times to repeat
}

export class AlertingService {
  private logger: winston.Logger;
  private alerts: Map<string, Alert> = new Map();
  private alertRules: Map<string, AlertRule> = new Map();
  private escalationPolicies: Map<string, EscalationPolicy> = new Map();
  private activeConditions: Map<string, any> = new Map();

  constructor() {
    this.logger = winston.createLogger({
      level: 'info',
      format: winston.format.combine(
        winston.format.timestamp(),
        winston.format.json()
      ),
      defaultMeta: { service: 'alerting-service' },
      transports: [
        new winston.transports.Console(),
        new winston.transports.File({ filename: 'logs/alerting.log' })
      ]
    });
  }

  async initialize(): Promise<void> {
    try {
      // Load default alert rules
      await this.loadDefaultAlertRules();
      
      // Start alert evaluation process
      this.startAlertEvaluation();
      
      // Start escalation process
      this.startEscalationProcess();

      this.logger.info('Alerting service initialized successfully');
    } catch (error) {
      this.logger.error('Failed to initialize alerting service:', error);
      throw error;
    }
  }

  async shutdown(): Promise<void> {
    try {
      // Process any pending escalations
      await this.processPendingEscalations();
      
      this.logger.info('Alerting service shut down successfully');
    } catch (error) {
      this.logger.error('Error shutting down alerting service:', error);
      throw error;
    }
  }

  isHealthy(): boolean {
    return true; // Always healthy for now
  }

  async checkReadiness(): Promise<{ ready: boolean; message?: string }> {
    try {
      // Test notification channels
      const channels = ['slack', 'pagerduty', 'email'];
      const unavailableChannels: string[] = [];

      for (const channel of channels) {
        try {
          await this.testNotificationChannel(channel as any);
        } catch (error) {
          unavailableChannels.push(channel);
        }
      }

      if (unavailableChannels.length === channels.length) {
        return { ready: false, message: 'All notification channels unavailable' };
      }

      return { ready: true };
    } catch (error) {
      return { ready: false, message: error instanceof Error ? error.message : 'Unknown error' };
    }
  }

  /**
   * Create an alert
   */
  createAlert(alert: Omit<Alert, 'id' | 'timestamp' | 'resolved' | 'acknowledged'>): Alert {
    const fullAlert: Alert = {
      id: uuidv4(),
      timestamp: new Date(),
      resolved: false,
      acknowledged: false,
      ...alert
    };

    this.alerts.set(fullAlert.id, fullAlert);
    
    // Auto-resolve based on cooldown if condition improves
    this.scheduleAutoResolve(fullAlert);

    this.logger.info('Alert created', {
      alertId: fullAlert.id,
      title: fullAlert.title,
      severity: fullAlert.severity,
      service: fullAlert.service
    });

    // Send notifications
    this.sendNotifications(fullAlert);

    return fullAlert;
  }

  /**
   * Resolve an alert
   */
  resolveAlert(alertId: string, resolvedBy?: string): void {
    const alert = this.alerts.get(alertId);
    if (!alert) {
      throw new Error(`Alert ${alertId} not found`);
    }

    alert.resolved = true;
    alert.resolvedAt = new Date();
    
    this.alerts.set(alertId, alert);

    this.logger.info('Alert resolved', {
      alertId,
      resolvedBy,
      title: alert.title
    });

    // Send resolution notification
    this.sendResolutionNotification(alert);
  }

  /**
   * Acknowledge an alert
   */
  acknowledgeAlert(alertId: string, acknowledgedBy: string): void {
    const alert = this.alerts.get(alertId);
    if (!alert) {
      throw new Error(`Alert ${alertId} not found`);
    }

    alert.acknowledged = true;
    alert.acknowledgedAt = new Date();
    alert.acknowledgedBy = acknowledgedBy;
    
    this.alerts.set(alertId, alert);

    this.logger.info('Alert acknowledged', {
      alertId,
      acknowledgedBy,
      title: alert.title
    });
  }

  /**
   * Create an alert rule
   */
  createAlertRule(rule: Omit<AlertRule, 'id' | 'triggerCount'>): AlertRule {
    const fullRule: AlertRule = {
      id: uuidv4(),
      triggerCount: 0,
      ...rule
    };

    this.alertRules.set(fullRule.id, fullRule);

    this.logger.info('Alert rule created', {
      ruleId: fullRule.id,
      name: fullRule.name,
      service: fullRule.service
    });

    return fullRule;
  }

  /**
   * Update an alert rule
   */
  updateAlertRule(ruleId: string, updates: Partial<AlertRule>): void {
    const rule = this.alertRules.get(ruleId);
    if (!rule) {
      throw new Error(`Alert rule ${ruleId} not found`);
    }

    const updatedRule = { ...rule, ...updates };
    this.alertRules.set(ruleId, updatedRule);

    this.logger.info('Alert rule updated', {
      ruleId,
      name: updatedRule.name
    });
  }

  /**
   * Delete an alert rule
   */
  deleteAlertRule(ruleId: string): void {
    const rule = this.alertRules.get(ruleId);
    if (!rule) {
      throw new Error(`Alert rule ${ruleId} not found`);
    }

    this.alertRules.delete(ruleId);

    this.logger.info('Alert rule deleted', {
      ruleId,
      name: rule.name
    });
  }

  /**
   * Query alerts
   */
  queryAlerts(filters: {
    service?: string;
    severity?: string;
    resolved?: boolean;
    acknowledged?: boolean;
    startTime?: Date;
    endTime?: Date;
    tags?: string[];
    limit?: number;
    offset?: number;
  }): {
    alerts: Alert[];
    total: number;
    hasMore: boolean;
  } {
    let alerts = Array.from(this.alerts.values());

    // Apply filters
    if (filters.service) {
      alerts = alerts.filter(a => a.service === filters.service);
    }

    if (filters.severity) {
      alerts = alerts.filter(a => a.severity === filters.severity);
    }

    if (filters.resolved !== undefined) {
      alerts = alerts.filter(a => a.resolved === filters.resolved);
    }

    if (filters.acknowledged !== undefined) {
      alerts = alerts.filter(a => a.acknowledged === filters.acknowledged);
    }

    if (filters.startTime) {
      alerts = alerts.filter(a => a.timestamp >= filters.startTime!);
    }

    if (filters.endTime) {
      alerts = alerts.filter(a => a.timestamp <= filters.endTime!);
    }

    if (filters.tags && filters.tags.length > 0) {
      alerts = alerts.filter(a => 
        filters.tags!.some(tag => a.tags.includes(tag))
      );
    }

    // Sort by timestamp descending
    alerts.sort((a, b) => b.timestamp.getTime() - a.timestamp.getTime());

    // Pagination
    const offset = filters.offset || 0;
    const limit = filters.limit || 100;
    const paginatedAlerts = alerts.slice(offset, offset + limit);

    return {
      alerts: paginatedAlerts,
      total: alerts.length,
      hasMore: offset + limit < alerts.length
    };
  }

  /**
   * Get alert by ID
   */
  getAlert(alertId: string): Alert | null {
    return this.alerts.get(alertId) || null;
  }

  /**
   * Get alert statistics
   */
  getAlertStats(timeRange?: { start: Date; end: Date }): {
    totalAlerts: number;
    activeAlerts: number;
    resolvedAlerts: number;
    criticalAlerts: number;
    warningAlerts: number;
    infoAlerts: number;
    acknowledgedAlerts: number;
    alertsPerService: Record<string, number>;
    alertsPerHour: Array<{ hour: string; count: number }>;
    topAlertServices: Array<{ service: string; count: number }>;
  } {
    let alerts = Array.from(this.alerts.values());

    if (timeRange) {
      alerts = alerts.filter(a => 
        a.timestamp >= timeRange.start && a.timestamp <= timeRange.end
      );
    }

    const totalAlerts = alerts.length;
    const activeAlerts = alerts.filter(a => !a.resolved).length;
    const resolvedAlerts = alerts.filter(a => a.resolved).length;
    const criticalAlerts = alerts.filter(a => a.severity === 'critical').length;
    const warningAlerts = alerts.filter(a => a.severity === 'warning').length;
    const infoAlerts = alerts.filter(a => a.severity === 'info').length;
    const acknowledgedAlerts = alerts.filter(a => a.acknowledged).length;

    // Alerts per service
    const alertsPerService: Record<string, number> = {};
    alerts.forEach(alert => {
      alertsPerService[alert.service] = (alertsPerService[alert.service] || 0) + 1;
    });

    // Alerts per hour
    const alertsPerHourMap = new Map<string, number>();
    alerts.forEach(alert => {
      const hour = moment(alert.timestamp).startOf('hour').format('YYYY-MM-DD HH:00:00');
      alertsPerHourMap.set(hour, (alertsPerHourMap.get(hour) || 0) + 1);
    });

    const alertsPerHour = Array.from(alertsPerHourMap.entries())
      .map(([hour, count]) => ({ hour, count }))
      .sort((a, b) => a.hour.localeCompare(b.hour));

    // Top alert services
    const topAlertServices = Object.entries(alertsPerService)
      .map(([service, count]) => ({ service, count }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 10);

    return {
      totalAlerts,
      activeAlerts,
      resolvedAlerts,
      criticalAlerts,
      warningAlerts,
      infoAlerts,
      acknowledgedAlerts,
      alertsPerService,
      alertsPerHour,
      topAlertServices
    };
  }

  /**
   * Test notification channel
   */
  async testNotificationChannel(channelType: 'slack' | 'pagerduty' | 'email' | 'webhook'): Promise<void> {
    switch (channelType) {
      case 'slack':
        await this.testSlackChannel();
        break;
      case 'pagerduty':
        await this.testPagerDutyChannel();
        break;
      case 'email':
        await this.testEmailChannel();
        break;
      case 'webhook':
        await this.testWebhookChannel();
        break;
      default:
        throw new Error(`Unknown channel type: ${channelType}`);
    }
  }

  private async loadDefaultAlertRules(): Promise<void> {
    // High error rate rule
    this.createAlertRule({
      name: 'High Error Rate',
      description: 'Alert when error rate exceeds 5%',
      condition: {
        type: 'metric_threshold',
        metric: 'http_errors_total',
        operator: '>',
        threshold: 0.05,
        timeWindow: 5,
        aggregation: 'avg'
      },
      severity: 'critical',
      enabled: true,
      service: 'all',
      tags: ['errors', 'availability'],
      notificationChannels: [
        {
          type: 'slack',
          config: {
            channel: process.env.SLACK_ALERT_CHANNEL || '#alerts',
            webhookUrl: process.env.SLACK_WEBHOOK_URL
          },
          enabled: true
        },
        {
          type: 'pagerduty',
          config: {
            integrationKey: process.env.PAGERDUTY_INTEGRATION_KEY
          },
          enabled: true
        }
      ],
      cooldown: 15,
      metadata: {}
    });

    // High response time rule
    this.createAlertRule({
      name: 'High Response Time',
      description: 'Alert when average response time exceeds 1 second',
      condition: {
        type: 'metric_threshold',
        metric: 'http_request_duration_seconds',
        operator: '>',
        threshold: 1.0,
        timeWindow: 5,
        aggregation: 'avg'
      },
      severity: 'warning',
      enabled: true,
      service: 'all',
      tags: ['performance'],
      notificationChannels: [
        {
          type: 'slack',
          config: {
            channel: process.env.SLACK_ALERT_CHANNEL || '#alerts',
            webhookUrl: process.env.SLACK_WEBHOOK_URL
          },
          enabled: true
        }
      ],
      cooldown: 30,
      metadata: {}
    });

    // Memory usage rule
    this.createAlertRule({
      name: 'High Memory Usage',
      description: 'Alert when memory usage exceeds 80%',
      condition: {
        type: 'metric_threshold',
        metric: 'memory_usage_bytes',
        operator: '>',
        threshold: 0.8,
        timeWindow: 10,
        aggregation: 'avg'
      },
      severity: 'warning',
      enabled: true,
      service: 'all',
      tags: ['memory', 'resources'],
      notificationChannels: [
        {
          type: 'slack',
          config: {
            channel: process.env.SLACK_ALERT_CHANNEL || '#alerts',
            webhookUrl: process.env.SLACK_WEBHOOK_URL
          },
          enabled: true
        }
      ],
      cooldown: 60,
      metadata: {}
    });

    this.logger.info('Default alert rules loaded');
  }

  private startAlertEvaluation(): void {
    // Evaluate alert rules every 30 seconds
    setInterval(async () => {
      await this.evaluateAlertRules();
    }, 30000);
  }

  private startEscalationProcess(): void {
    // Process escalations every minute
    setInterval(async () => {
      await this.processEscalations();
    }, 60000);
  }

  private async evaluateAlertRules(): Promise<void> {
    for (const rule of this.alertRules.values()) {
      if (!rule.enabled) continue;

      try {
        const shouldTrigger = await this.evaluateCondition(rule.condition);
        
        if (shouldTrigger) {
          const now = new Date();
          
          // Check cooldown
          if (rule.lastTriggered && 
              moment(now).diff(moment(rule.lastTriggered), 'minutes') < rule.cooldown) {
            continue;
          }

          // Create alert
          const alert = this.createAlert({
            title: rule.name,
            description: rule.description,
            severity: rule.severity,
            service: rule.service,
            source: 'alert-rule',
            tags: rule.tags,
            metadata: {
              ruleId: rule.id,
              condition: rule.condition
            },
            escalationPolicy: rule.escalationPolicy
          });

          // Update rule
          rule.lastTriggered = now;
          rule.triggerCount++;
          this.alertRules.set(rule.id, rule);
        }
      } catch (error) {
        this.logger.error(`Error evaluating alert rule ${rule.name}:`, error);
      }
    }
  }

  private async evaluateCondition(condition: AlertCondition): Promise<boolean> {
    // This would integrate with the metrics service to evaluate conditions
    // For now, return false (no alerts triggered)
    return false;
  }

  private async processEscalations(): Promise<void> {
    const unacknowledgedAlerts = Array.from(this.alerts.values())
      .filter(alert => !alert.resolved && !alert.acknowledged);

    for (const alert of unacknowledgedAlerts) {
      // Check if alert needs escalation based on time
      const timeSinceAlert = moment().diff(moment(alert.timestamp), 'minutes');
      
      if (timeSinceAlert >= 5 && alert.severity === 'critical') {
        await this.escalateAlert(alert);
      }
    }
  }

  private async processPendingEscalations(): Promise<void> {
    // Process any remaining escalations before shutdown
    await this.processEscalations();
  }

  private async escalateAlert(alert: Alert): Promise<void> {
    this.logger.warn('Alert escalated', {
      alertId: alert.id,
      title: alert.title,
      timeSinceAlert: moment().diff(moment(alert.timestamp), 'minutes')
    });

    // Send additional notifications for escalated alerts
    // Implementation would depend on escalation policies
  }

  private scheduleAutoResolve(alert: Alert): void {
    // Auto-resolve after 1 hour for non-critical alerts
    const autoResolveTime = moment(alert.timestamp).add(1, 'hour');
    
    setTimeout(() => {
      if (!alert.resolved && alert.severity !== 'critical') {
        this.resolveAlert(alert.id, 'auto-resolve');
      }
    }, autoResolveTime.diff(moment()));
  }

  private async sendNotifications(alert: Alert): Promise<void> {
    // Send to all notification channels
    const channels = [
      { type: 'slack', config: { channel: '#alerts' } },
      { type: 'pagerduty', config: {} }
    ];

    for (const channel of channels) {
      try {
        await this.sendNotification(channel as NotificationChannel, alert);
      } catch (error) {
        this.logger.error(`Failed to send notification via ${channel.type}:`, error);
      }
    }
  }

  private async sendResolutionNotification(alert: Alert): Promise<void> {
    // Send resolution notifications
    this.logger.info('Sending resolution notification', {
      alertId: alert.id,
      title: alert.title
    });
  }

  private async sendNotification(channel: NotificationChannel, alert: Alert): Promise<void> {
    switch (channel.type) {
      case 'slack':
        await this.sendSlackNotification(channel.config, alert);
        break;
      case 'pagerduty':
        await this.sendPagerDutyNotification(channel.config, alert);
        break;
      case 'email':
        await this.sendEmailNotification(channel.config, alert);
        break;
      case 'webhook':
        await this.sendWebhookNotification(channel.config, alert);
        break;
    }
  }

  private async sendSlackNotification(config: Record<string, any>, alert: Alert): Promise<void> {
    const webhookUrl = config.webhookUrl || process.env.SLACK_WEBHOOK_URL;
    if (!webhookUrl) {
      throw new Error('Slack webhook URL not configured');
    }

    const payload = {
      channel: config.channel || '#alerts',
      username: 'AI Agent Alerts',
      icon_emoji: this.getSeverityEmoji(alert.severity),
      attachments: [
        {
          color: this.getSeverityColor(alert.severity),
          title: alert.title,
          text: alert.description,
          fields: [
            { title: 'Service', value: alert.service, short: true },
            { title: 'Severity', value: alert.severity, short: true },
            { title: 'Time', value: alert.timestamp.toISOString(), short: true }
          ],
          footer: 'AI Agent Platform',
          ts: Math.floor(alert.timestamp.getTime() / 1000)
        }
      ]
    };

    const response = await fetch(webhookUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });

    if (!response.ok) {
      throw new Error(`Slack notification failed: ${response.statusText}`);
    }
  }

  private async sendPagerDutyNotification(config: Record<string, any>, alert: Alert): Promise<void> {
    const integrationKey = config.integrationKey || process.env.PAGERDUTY_INTEGRATION_KEY;
    if (!integrationKey) {
      throw new Error('PagerDuty integration key not configured');
    }

    const payload = {
      routing_key: integrationKey,
      event_action: 'trigger',
      dedup_key: alert.dedupKey || alert.id,
      payload: {
        summary: alert.title,
        source: alert.source,
        severity: alert.severity,
        component: alert.service,
        group: 'ai-agent-platform',
        class: 'monitoring',
        custom_details: {
          description: alert.description,
          service: alert.service,
          timestamp: alert.timestamp.toISOString(),
          metadata: alert.metadata
        }
      }
    };

    const response = await fetch('https://events.pagerduty.com/v2/enqueue', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });

    if (!response.ok) {
      throw new Error(`PagerDuty notification failed: ${response.statusText}`);
    }
  }

  private async sendEmailNotification(config: Record<string, any>, alert: Alert): Promise<void> {
    // Email implementation would go here
    this.logger.info('Email notification would be sent', { alertId: alert.id });
  }

  private async sendWebhookNotification(config: Record<string, any>, alert: Alert): Promise<void> {
    const webhookUrl = config.url;
    if (!webhookUrl) {
      throw new Error('Webhook URL not configured');
    }

    const response = await fetch(webhookUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        alert,
        timestamp: new Date().toISOString()
      })
    });

    if (!response.ok) {
      throw new Error(`Webhook notification failed: ${response.statusText}`);
    }
  }

  private async testSlackChannel(): Promise<void> {
    const webhookUrl = process.env.SLACK_WEBHOOK_URL;
    if (!webhookUrl) {
      throw new Error('Slack webhook URL not configured');
    }

    const testPayload = {
      channel: '#alerts',
      username: 'AI Agent Alerts',
      text: '🔔 Test notification from AI Agent Platform'
    };

    const response = await fetch(webhookUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(testPayload)
    });

    if (!response.ok) {
      throw new Error(`Slack test failed: ${response.statusText}`);
    }
  }

  private async testPagerDutyChannel(): Promise<void> {
    const integrationKey = process.env.PAGERDUTY_INTEGRATION_KEY;
    if (!integrationKey) {
      throw new Error('PagerDuty integration key not configured');
    }

    const testPayload = {
      routing_key: integrationKey,
      event_action: 'trigger',
      dedup_key: 'test-notification',
      payload: {
        summary: 'Test notification from AI Agent Platform',
        source: 'observability-service',
        severity: 'info'
      }
    };

    const response = await fetch('https://events.pagerduty.com/v2/enqueue', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(testPayload)
    });

    if (!response.ok) {
      throw new Error(`PagerDuty test failed: ${response.statusText}`);
    }

    // Resolve the test incident
    await fetch('https://events.pagerduty.com/v2/enqueue', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        routing_key: integrationKey,
        event_action: 'resolve',
        dedup_key: 'test-notification'
      })
    });
  }

  private async testEmailChannel(): Promise<void> {
    // Email test implementation
    throw new Error('Email channel not implemented');
  }

  private async testWebhookChannel(): Promise<void> {
    // Webhook test implementation
    throw new Error('Webhook channel not implemented');
  }

  private getSeverityEmoji(severity: string): string {
    switch (severity) {
      case 'critical': return ':rotating_light:';
      case 'warning': return ':warning:';
      case 'info': return ':information_source:';
      default: return ':bell:';
    }
  }

  private getSeverityColor(severity: string): string {
    switch (severity) {
      case 'critical': return 'danger';
      case 'warning': return 'warning';
      case 'info': return 'good';
      default: return '#439FE0';
    }
  }
}

export const alertingService = new AlertingService();