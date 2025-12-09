import { EventEmitter } from 'events';
import { queryWithRetry, executeTenantQuery } from '../utils/database';
import { logger } from '../utils/logger';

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

export interface AlertThreshold {
  type: string;
  threshold: number;
  severity: 'info' | 'warning' | 'critical';
  enabled: boolean;
}

export class AlertManager extends EventEmitter {
  private isInitialized = false;
  private alertThresholds: Map<string, AlertThreshold[]> = new Map();

  constructor() {
    super();
    this.setupDefaultThresholds();
  }

  async initialize(): Promise<void> {
    logger.info('Initializing Alert Manager');
    
    try {
      // Create alerts table if it doesn't exist
      await this.createAlertsTable();
      
      this.isInitialized = true;
      this.emit('initialized');
      
      logger.info('Alert Manager initialized');
    } catch (error) {
      logger.error('Failed to initialize Alert Manager:', error);
      throw error;
    }
  }

  async shutdown(): Promise<void> {
    this.isInitialized = false;
    this.emit('shutdown');
    
    logger.info('Alert Manager shutdown complete');
  }

  isReady(): boolean {
    return this.isInitialized;
  }

  private setupDefaultThresholds(): void {
    // Default thresholds for different alert types
    this.alertThresholds.set('default', [
      {
        type: 'cost_threshold',
        threshold: 80, // 80% of monthly limit
        severity: 'warning',
        enabled: true
      },
      {
        type: 'cost_threshold',
        threshold: 95, // 95% of monthly limit
        severity: 'critical',
        enabled: true
      },
      {
        type: 'usage_threshold',
        threshold: 80, // 80% of usage limit
        severity: 'warning',
        enabled: true
      },
      {
        type: 'usage_threshold',
        threshold: 95, // 95% of usage limit
        severity: 'critical',
        enabled: true
      }
    ]);
  }

  private async createAlertsTable(): Promise<void> {
    const createTableQuery = `
      CREATE TABLE IF NOT EXISTS billing_alerts (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        tenant_id VARCHAR(255) NOT NULL,
        type VARCHAR(50) NOT NULL,
        severity VARCHAR(20) NOT NULL,
        title VARCHAR(255) NOT NULL,
        message TEXT NOT NULL,
        threshold DECIMAL(20,6),
        current_value DECIMAL(20,6),
        percentage DECIMAL(5,2),
        triggered_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        acknowledged BOOLEAN NOT NULL DEFAULT FALSE,
        resolved_at TIMESTAMPTZ,
        metadata JSONB,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      
      CREATE INDEX IF NOT EXISTS idx_billing_alerts_tenant_id ON billing_alerts (tenant_id);
      CREATE INDEX IF NOT EXISTS idx_billing_alerts_type ON billing_alerts (type);
      CREATE INDEX IF NOT EXISTS idx_billing_alerts_severity ON billing_alerts (severity);
      CREATE INDEX IF NOT EXISTS idx_billing_alerts_triggered_at ON billing_alerts (triggered_at);
      CREATE INDEX IF NOT EXISTS idx_billing_alerts_acknowledged ON billing_alerts (acknowledged);
    `;

    await queryWithRetry(createTableQuery);
  }

  async createAlert(params: Omit<BillingAlert, 'id' | 'triggeredAt' | 'acknowledged'>): Promise<BillingAlert> {
    const alert: BillingAlert = {
      id: `alert_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`,
      tenantId: params.tenantId,
      type: params.type,
      severity: params.severity,
      title: params.title,
      message: params.message,
      threshold: params.threshold,
      currentValue: params.currentValue,
      percentage: params.percentage,
      triggeredAt: new Date(),
      acknowledged: false
    };

    // Save to database
    await this.saveAlert(alert);

    this.emit('alert_triggered', alert);
    
    // Send notifications for critical alerts
    if (alert.severity === 'critical') {
      await this.sendCriticalAlert(alert);
    }
    
    logger.info(`Created alert ${alert.id} for tenant ${alert.tenantId}: ${alert.title}`);
    return alert;
  }

  async checkAlerts(tenantId: string): Promise<BillingAlert[]> {
    const alerts: BillingAlert[] = [];
    
    try {
      // Check cost threshold alerts
      const costAlerts = await this.checkCostThresholdAlerts(tenantId);
      alerts.push(...costAlerts);
      
      // Check usage threshold alerts
      const usageAlerts = await this.checkUsageThresholdAlerts(tenantId);
      alerts.push(...usageAlerts);
      
      // Check payment status alerts
      const paymentAlerts = await this.checkPaymentAlerts(tenantId);
      alerts.push(...paymentAlerts);
      
    } catch (error) {
      logger.error(`Failed to check alerts for tenant ${tenantId}:`, error);
    }
    
    return alerts;
  }

  private async checkCostThresholdAlerts(tenantId: string): Promise<BillingAlert[]> {
    const alerts: BillingAlert[] = [];
    
    try {
      // Get current usage and limits
      const subscription = await this.getActiveSubscription(tenantId);
      if (!subscription) return alerts;
      
      const usage = await this.getCurrentUsage(tenantId);
      const limit = subscription.limits.monthlyCost;
      
      if (limit > 0 && usage.cost > 0) {
        const percentage = (usage.cost / limit) * 100;
        
        // Check against thresholds
        const thresholds = this.alertThresholds.get('default')?.filter(t => t.type === 'cost_threshold') || [];
        
        for (const threshold of thresholds) {
          if (percentage >= threshold.threshold && threshold.enabled) {
            // Check if similar alert already exists
            const existingAlert = await this.findExistingAlert(tenantId, 'cost_threshold', percentage);
            if (!existingAlert) {
              const alert = await this.createAlert({
                tenantId,
                type: 'cost_threshold',
                severity: threshold.severity,
                title: 'Monthly Cost Threshold Alert',
                message: `You have used ${percentage.toFixed(1)}% of your monthly cost limit ($${usage.cost.toFixed(2)} of $${limit.toFixed(2)})`,
                threshold: limit,
                currentValue: usage.cost,
                percentage
              });
              
              alerts.push(alert);
            }
          }
        }
      }
      
    } catch (error) {
      logger.error('Failed to check cost threshold alerts:', error);
    }
    
    return alerts;
  }

  private async checkUsageThresholdAlerts(tenantId: string): Promise<BillingAlert[]> {
    const alerts: BillingAlert[] = [];
    
    try {
      const subscription = await this.getActiveSubscription(tenantId);
      if (!subscription) return alerts;
      
      const usage = await this.getCurrentUsage(tenantId);
      
      // Check token usage
      if (subscription.limits.monthlyTokens > 0 && usage.tokens > 0) {
        const percentage = (usage.tokens / subscription.limits.monthlyTokens) * 100;
        alerts.push(...await this.checkResourceThreshold(tenantId, 'token', percentage, usage.tokens, subscription.limits.monthlyTokens));
      }
      
      // Check request usage
      if (subscription.limits.monthlyRequests > 0 && usage.requests > 0) {
        const percentage = (usage.requests / subscription.limits.monthlyRequests) * 100;
        alerts.push(...await this.checkResourceThreshold(tenantId, 'request', percentage, usage.requests, subscription.limits.monthlyRequests));
      }
      
    } catch (error) {
      logger.error('Failed to check usage threshold alerts:', error);
    }
    
    return alerts;
  }

  private async checkResourceThreshold(
    tenantId: string, 
    resourceType: string, 
    percentage: number, 
    currentValue: number, 
    limit: number
  ): Promise<BillingAlert[]> {
    const alerts: BillingAlert[] = [];
    
    const thresholds = this.alertThresholds.get('default')?.filter(t => t.type === 'usage_threshold') || [];
    
    for (const threshold of thresholds) {
      if (percentage >= threshold.threshold && threshold.enabled) {
        const existingAlert = await this.findExistingAlert(tenantId, 'usage_threshold', percentage, resourceType);
        if (!existingAlert) {
          const alert = await this.createAlert({
            tenantId,
            type: 'usage_threshold',
            severity: threshold.severity,
            title: `${resourceType.charAt(0).toUpperCase() + resourceType.slice(1)} Usage Alert`,
            message: `You have used ${percentage.toFixed(1)}% of your monthly ${resourceType} limit (${currentValue.toLocaleString()} of ${limit.toLocaleString()})`,
            threshold: limit,
            currentValue,
            percentage
          });
          
          alerts.push(alert);
        }
      }
    }
    
    return alerts;
  }

  private async checkPaymentAlerts(tenantId: string): Promise<BillingAlert[]> {
    const alerts: BillingAlert[] = [];
    
    try {
      const subscription = await this.getActiveSubscription(tenantId);
      if (!subscription) return alerts;
      
      // Check for payment failures
      if (subscription.status === 'past_due') {
        const existingAlert = await this.findExistingAlert(tenantId, 'payment_failed');
        if (!existingAlert) {
          const alert = await this.createAlert({
            tenantId,
            type: 'payment_failed',
            severity: 'critical',
            title: 'Payment Failed',
            message: `Payment for your subscription has failed. Please update your payment method to avoid service interruption.`,
            triggeredAt: new Date(),
            acknowledged: false
          });
          
          alerts.push(alert);
        }
      }
      
    } catch (error) {
      logger.error('Failed to check payment alerts:', error);
    }
    
    return alerts;
  }

  async getAlerts(tenantId: string, acknowledged?: boolean): Promise<BillingAlert[]> {
    let query = `
      SELECT * FROM billing_alerts WHERE tenant_id = $1
    `;
    
    const params: any[] = [tenantId];
    
    if (acknowledged !== undefined) {
      query += ` AND acknowledged = $2`;
      params.push(acknowledged);
    }
    
    query += ` ORDER BY triggered_at DESC`;
    
    const result = await executeTenantQuery(tenantId, query, params);
    
    return result.rows.map(row => this.mapDbRowToAlert(row));
  }

  async acknowledgeAlert(alertId: string): Promise<boolean> {
    const query = `
      UPDATE billing_alerts 
      SET acknowledged = TRUE, updated_at = NOW()
      WHERE id = $1 AND acknowledged = FALSE
      RETURNING *
    `;
    
    const result = await queryWithRetry(query, [alertId]);
    
    if (result.rows.length === 0) {
      return false;
    }
    
    const alert = this.mapDbRowToAlert(result.rows[0]);
    this.emit('alert_acknowledged', alert);
    
    logger.info(`Acknowledged alert ${alertId}`);
    return true;
  }

  async resolveAlert(alertId: string): Promise<boolean> {
    const query = `
      UPDATE billing_alerts 
      SET resolved_at = NOW(), updated_at = NOW()
      WHERE id = $1 AND resolved_at IS NULL
      RETURNING *
    `;
    
    const result = await queryWithRetry(query, [alertId]);
    
    if (result.rows.length === 0) {
      return false;
    }
    
    const alert = this.mapDbRowToAlert(result.rows[0]);
    this.emit('alert_resolved', alert);
    
    logger.info(`Resolved alert ${alertId}`);
    return true;
  }

  async getAlertStats(tenantId: string): Promise<any> {
    const query = `
      SELECT 
        COUNT(*) as total_alerts,
        COUNT(*) FILTER (WHERE severity = 'critical') as critical_alerts,
        COUNT(*) FILTER (WHERE severity = 'warning') as warning_alerts,
        COUNT(*) FILTER (WHERE severity = 'info') as info_alerts,
        COUNT(*) FILTER (WHERE acknowledged = FALSE) as unacknowledged_alerts,
        COUNT(*) FILTER (WHERE acknowledged = TRUE) as acknowledged_alerts,
        COUNT(*) FILTER (WHERE resolved_at IS NULL) as active_alerts,
        COUNT(*) FILTER (WHERE resolved_at IS NOT NULL) as resolved_alerts
      FROM billing_alerts 
      WHERE tenant_id = $1
    `;
    
    const result = await executeTenantQuery(tenantId, query, [tenantId]);
    
    return result.rows[0];
  }

  async updateAlertThresholds(tenantId: string, thresholds: AlertThreshold[]): Promise<void> {
    // In production, this would store per-tenant thresholds
    // For now, we just update the default thresholds
    this.alertThresholds.set(tenantId, thresholds);
    
    logger.info(`Updated alert thresholds for tenant ${tenantId}`);
  }

  async getAlertThresholds(tenantId?: string): Promise<AlertThreshold[]> {
    return this.alertThresholds.get(tenantId || 'default') || [];
  }

  async cleanupOldAlerts(retentionDays: number = 90): Promise<number> {
    const cutoffDate = new Date(Date.now() - retentionDays * 24 * 60 * 60 * 1000);
    
    const query = `
      DELETE FROM billing_alerts 
      WHERE triggered_at < $1 AND acknowledged = TRUE
    `;
    
    const result = await queryWithRetry(query, [cutoffDate]);
    
    const deletedCount = result.rowCount || 0;
    logger.info(`Cleaned up ${deletedCount} old alerts older than ${retentionDays} days`);
    
    return deletedCount;
  }

  // Private helper methods
  private async saveAlert(alert: BillingAlert): Promise<void> {
    const query = `
      INSERT INTO billing_alerts (
        id, tenant_id, type, severity, title, message, threshold, current_value, 
        percentage, triggered_at, acknowledged, metadata, created_at, updated_at
      ) VALUES (
        $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14
      )
    `;

    await queryWithRetry(query, [
      alert.id,
      alert.tenantId,
      alert.type,
      alert.severity,
      alert.title,
      alert.message,
      alert.threshold || null,
      alert.currentValue || null,
      alert.percentage || null,
      alert.triggeredAt.toISOString(),
      alert.acknowledged,
      null, // metadata
      alert.triggeredAt.toISOString(),
      alert.triggeredAt.toISOString()
    ]);
  }

  private async findExistingAlert(
    tenantId: string, 
    type: string, 
    percentage?: number, 
    resourceType?: string
  ): Promise<BillingAlert | null> {
    const query = `
      SELECT * FROM billing_alerts 
      WHERE tenant_id = $1 
        AND type = $2 
        AND acknowledged = FALSE 
        AND resolved_at IS NULL
      ORDER BY triggered_at DESC 
      LIMIT 1
    `;
    
    const result = await executeTenantQuery(tenantId, query, [tenantId, type]);
    
    if (result.rows.length === 0) {
      return null;
    }
    
    return this.mapDbRowToAlert(result.rows[0]);
  }

  private mapDbRowToAlert(row: any): BillingAlert {
    return {
      id: row.id,
      tenantId: row.tenant_id,
      type: row.type,
      severity: row.severity,
      title: row.title,
      message: row.message,
      threshold: row.threshold ? parseFloat(row.threshold) : undefined,
      currentValue: row.current_value ? parseFloat(row.current_value) : undefined,
      percentage: row.percentage ? parseFloat(row.percentage) : undefined,
      triggeredAt: new Date(row.triggered_at),
      acknowledged: row.acknowledged,
      resolvedAt: row.resolved_at ? new Date(row.resolved_at) : undefined
    };
  }

  private async sendCriticalAlert(alert: BillingAlert): Promise<void> {
    try {
      // In production, send notifications via:
      // - Email
      // - Slack/Discord
      // - SMS
      // - Push notifications
      
      logger.error(`CRITICAL ALERT for tenant ${alert.tenantId}: ${alert.title} - ${alert.message}`);
      
      // Mock notification sending
      await this.sendEmailNotification(alert);
      
    } catch (error) {
      logger.error(`Failed to send critical alert ${alert.id}:`, error);
    }
  }

  private async sendEmailNotification(alert: BillingAlert): Promise<void> {
    // Mock email sending
    logger.info(`Mock email sent for critical alert ${alert.id}`);
  }

  // Mock methods - in production, these would integrate with actual services
  private async getActiveSubscription(tenantId: string): Promise<any> {
    // Mock subscription data
    return {
      id: 'sub_mock',
      limits: {
        monthlyCost: 1000,
        monthlyTokens: 10000000,
        monthlyRequests: 100000
      },
      status: 'active'
    };
  }

  private async getCurrentUsage(tenantId: string): Promise<any> {
    // Mock usage data
    return {
      cost: 750.00,
      tokens: 7500000,
      requests: 75000
    };
  }
}