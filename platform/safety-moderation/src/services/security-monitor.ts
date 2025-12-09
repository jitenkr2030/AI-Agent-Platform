import winston from 'winston';
import Redis from 'ioredis';
import { v4 as uuidv4 } from 'uuid';

export interface SecurityEvent {
  id: string;
  timestamp: Date;
  type: SecurityEventType;
  severity: 'low' | 'medium' | 'high' | 'critical';
  source: string;
  target?: string;
  userId?: string;
  workspaceId?: string;
  ipAddress: string;
  userAgent: string;
  description: string;
  details: Record<string, any>;
  status: 'open' | 'investigating' | 'resolved' | 'false_positive';
  actions: SecurityAction[];
  metadata: Record<string, any>;
}

export type SecurityEventType = 
  | 'authentication_failure'
  | 'authorization_failure'
  | 'rate_limit_exceeded'
  | 'suspicious_activity'
  | 'data_breach_attempt'
  | 'malicious_request'
  | 'privilege_escalation'
  | 'sql_injection_attempt'
  | 'xss_attempt'
  | 'csrf_attempt'
  | 'file_upload_malicious'
  | 'unusual_traffic_pattern'
  | 'api_abuse'
  | 'credential_stuffing'
  | 'session_hijacking'
  | 'ddos_attempt';

export interface SecurityAction {
  id: string;
  timestamp: Date;
  type: 'block' | 'throttle' | 'alert' | 'quarantine' | 'terminate_session' | 'require_mfa' | 'freeze_account';
  description: string;
  performedBy: string;
  result: 'success' | 'failure' | 'partial';
  metadata?: Record<string, any>;
}

export interface ThreatIntelligence {
  indicator: string;
  type: 'ip' | 'domain' | 'url' | 'file_hash' | 'email' | 'user_agent';
  source: string;
  confidence: number;
  category: 'malware' | 'phishing' | 'botnet' | 'tor' | 'proxy' | 'vpn' | 'unknown';
  firstSeen: Date;
  lastSeen: Date;
  tags: string[];
  metadata: Record<string, any>;
}

export interface SecurityRule {
  id: string;
  name: string;
  description: string;
  type: 'detection' | 'prevention' | 'response';
  enabled: boolean;
  priority: number;
  conditions: SecurityCondition[];
  actions: SecurityActionRule[];
  cooldown: number; // seconds
  severity: 'low' | 'medium' | 'high' | 'critical';
}

export interface SecurityCondition {
  field: string;
  operator: 'equals' | 'contains' | 'greater_than' | 'less_than' | 'in' | 'not_in' | 'regex';
  value: any;
  logicalOperator?: 'AND' | 'OR';
}

export interface SecurityActionRule {
  type: 'block' | 'throttle' | 'alert' | 'quarantine' | 'terminate_session' | 'require_mfa' | 'freeze_account';
  parameters?: Record<string, any>;
}

export interface SecurityMetrics {
  totalEvents: number;
  eventsByType: Record<SecurityEventType, number>;
  eventsBySeverity: Record<string, number>;
  activeThreats: number;
  blockedRequests: number;
  falsePositives: number;
  resolutionTime: Record<string, number>; // average resolution time by severity
}

export class SecurityMonitor {
  private logger: winston.Logger;
  private redis: Redis;
  private eventQueue: SecurityEvent[] = [];
  private threatIntelligence: Map<string, ThreatIntelligence> = new Map();
  private securityRules: SecurityRule[] = [];
  private eventHistory: Map<string, SecurityEvent[]> = new Map();
  private readonly MAX_EVENT_HISTORY = 10000;
  private readonly CLEANUP_INTERVAL = 60 * 60 * 1000; // 1 hour

  constructor(logger: winston.Logger, redis: Redis) {
    this.logger = logger;
    this.redis = redis;

    this.initializeSecurityRules();
    this.startBackgroundTasks();
  }

  private initializeSecurityRules(): void {
    this.securityRules = [
      {
        id: 'rate-limit-001',
        name: 'Excessive Rate Limiting',
        description: 'Detect and block users exceeding rate limits',
        type: 'prevention',
        enabled: true,
        priority: 1,
        cooldown: 300, // 5 minutes
        severity: 'medium',
        conditions: [
          {
            field: 'type',
            operator: 'equals',
            value: 'rate_limit_exceeded'
          }
        ],
        actions: [
          {
            type: 'throttle',
            parameters: {
              duration: 3600, // 1 hour
              limit: 10 // requests per hour
            }
          },
          {
            type: 'alert'
          }
        ]
      },
      {
        id: 'auth-failure-002',
        name: 'Multiple Authentication Failures',
        description: 'Detect potential credential stuffing attacks',
        type: 'detection',
        enabled: true,
        priority: 2,
        cooldown: 600, // 10 minutes
        severity: 'high',
        conditions: [
          {
            field: 'type',
            operator: 'equals',
            value: 'authentication_failure'
          }
        ],
        actions: [
          {
            type: 'block',
            parameters: {
              duration: 1800 // 30 minutes
            }
          },
          {
            type: 'alert'
          }
        ]
      },
      {
        id: 'sql-injection-003',
        name: 'SQL Injection Attempts',
        description: 'Detect and block SQL injection attempts',
        type: 'prevention',
        enabled: true,
        priority: 1,
        cooldown: 0,
        severity: 'critical',
        conditions: [
          {
            field: 'type',
            operator: 'equals',
            value: 'sql_injection_attempt'
          }
        ],
        actions: [
          {
            type: 'block',
            parameters: {
              permanent: true
            }
          },
          {
            type: 'alert'
          }
        ]
      },
      {
        id: 'suspicious-activity-004',
        name: 'Suspicious Activity Pattern',
        description: 'Detect unusual patterns that may indicate attacks',
        type: 'detection',
        enabled: true,
        priority: 3,
        cooldown: 900, // 15 minutes
        severity: 'medium',
        conditions: [
          {
            field: 'type',
            operator: 'equals',
            value: 'suspicious_activity'
          }
        ],
        actions: [
          {
            type: 'alert'
          },
          {
            type: 'require_mfa'
          }
        ]
      }
    ];

    this.logger.info('Security rules initialized', { 
      rulesCount: this.securityRules.length 
    });
  }

  /**
   * Record a security event
   */
  async recordEvent(event: Omit<SecurityEvent, 'id' | 'timestamp' | 'status' | 'actions'>): Promise<string> {
    const securityEvent: SecurityEvent = {
      id: uuidv4(),
      timestamp: new Date(),
      status: 'open',
      actions: [],
      ...event
    };

    try {
      // Store event in Redis for real-time processing
      await this.redis.lpush('security:events', JSON.stringify(securityEvent));
      
      // Keep track in memory for quick access
      this.addToEventHistory(securityEvent);

      // Evaluate security rules
      await this.evaluateSecurityRules(securityEvent);

      // Process event immediately
      this.processEvent(securityEvent);

      this.logger.info('Security event recorded', {
        eventId: securityEvent.id,
        type: securityEvent.type,
        severity: securityEvent.severity,
        source: securityEvent.source
      });

      return securityEvent.id;
    } catch (error) {
      this.logger.error('Failed to record security event', { 
        error, 
        eventType: event.type 
      });
      throw error;
    }
  }

  /**
   * Get security events with filtering
   */
  async getEvents(filters?: {
    type?: SecurityEventType;
    severity?: string;
    status?: string;
    startDate?: Date;
    endDate?: Date;
    userId?: string;
    workspaceId?: string;
    limit?: number;
    offset?: number;
  }): Promise<{ events: SecurityEvent[], total: number }> {
    try {
      let events = Array.from(this.eventHistory.values()).flat();
      
      // Apply filters
      if (filters) {
        events = this.filterEvents(events, filters);
      }

      // Sort by timestamp descending
      events.sort((a, b) => b.timestamp.getTime() - a.timestamp.getTime());

      // Apply pagination
      const offset = filters?.offset || 0;
      const limit = filters?.limit || 100;
      const paginatedEvents = events.slice(offset, offset + limit);

      return {
        events: paginatedEvents,
        total: events.length
      };
    } catch (error) {
      this.logger.error('Failed to get security events', { error, filters });
      throw error;
    }
  }

  /**
   * Get security metrics
   */
  async getMetrics(): Promise<SecurityMetrics> {
    try {
      const events = Array.from(this.eventHistory.values()).flat();
      const now = new Date();
      const last24Hours = new Date(now.getTime() - 24 * 60 * 60 * 1000);

      // Filter events from last 24 hours
      const recentEvents = events.filter(e => e.timestamp >= last24Hours);

      const metrics: SecurityMetrics = {
        totalEvents: recentEvents.length,
        eventsByType: {} as Record<SecurityEventType, number>,
        eventsBySeverity: {
          low: 0,
          medium: 0,
          high: 0,
          critical: 0
        },
        activeThreats: 0,
        blockedRequests: 0,
        falsePositives: 0,
        resolutionTime: {}
      };

      // Calculate metrics
      recentEvents.forEach(event => {
        // Events by type
        metrics.eventsByType[event.type] = (metrics.eventsByType[event.type] || 0) + 1;
        
        // Events by severity
        metrics.eventsBySeverity[event.severity]++;
        
        // Active threats (open or investigating)
        if (['open', 'investigating'].includes(event.status)) {
          metrics.activeThreats++;
        }
        
        // Blocked requests
        const hasBlockAction = event.actions.some(a => a.type === 'block');
        if (hasBlockAction && a.result === 'success') {
          metrics.blockedRequests++;
        }
        
        // False positives
        if (event.status === 'false_positive') {
          metrics.falsePositives++;
        }
      });

      // Calculate average resolution time
      const resolvedEvents = recentEvents.filter(e => e.status === 'resolved');
      if (resolvedEvents.length > 0) {
        const resolutionTimes = resolvedEvents.map(e => {
          const actionTime = e.actions.find(a => a.result === 'success')?.timestamp;
          return actionTime ? actionTime.getTime() - e.timestamp.getTime() : 0;
        });
        
        const avgResolutionTime = resolutionTimes.reduce((sum, time) => sum + time, 0) / resolutionTimes.length;
        metrics.resolutionTime.average = Math.round(avgResolutionTime / 1000); // seconds
      }

      return metrics;
    } catch (error) {
      this.logger.error('Failed to get security metrics', { error });
      throw error;
    }
  }

  /**
   * Check if IP/indicator is in threat intelligence
   */
  async checkThreatIntelligence(indicator: string, type: 'ip' | 'domain' | 'url' | 'email'): Promise<ThreatIntelligence | null> {
    try {
      const cached = this.threatIntelligence.get(indicator);
      if (cached) {
        return cached;
      }

      // Check Redis cache
      const cachedData = await this.redis.get(`threat_intel:${indicator}`);
      if (cachedData) {
        const threat = JSON.parse(cachedData) as ThreatIntelligence;
        this.threatIntelligence.set(indicator, threat);
        return threat;
      }

      // In a real implementation, this would query external threat intelligence feeds
      // For now, return null
      return null;
    } catch (error) {
      this.logger.error('Failed to check threat intelligence', { 
        error, 
        indicator, 
        type 
      });
      return null;
    }
  }

  /**
   * Add threat intelligence indicator
   */
  async addThreatIntelligence(threat: ThreatIntelligence): Promise<void> {
    try {
      // Cache in memory
      this.threatIntelligence.set(threat.indicator, threat);
      
      // Cache in Redis with expiration
      await this.redis.setex(
        `threat_intel:${threat.indicator}`, 
        86400, // 24 hours
        JSON.stringify(threat)
      );

      this.logger.info('Threat intelligence added', {
        indicator: threat.indicator,
        type: threat.type,
        category: threat.category
      });
    } catch (error) {
      this.logger.error('Failed to add threat intelligence', { error, threat });
      throw error;
    }
  }

  /**
   * Update security event status
   */
  async updateEventStatus(
    eventId: string, 
    status: 'open' | 'investigating' | 'resolved' | 'false_positive',
    notes?: string
  ): Promise<void> {
    try {
      const event = this.findEventById(eventId);
      if (!event) {
        throw new Error(`Security event ${eventId} not found`);
      }

      event.status = status;
      
      if (notes) {
        event.metadata.notes = notes;
      }

      // Update in Redis
      await this.redis.lrem('security:events', 0, JSON.stringify(event));

      this.logger.info('Security event status updated', {
        eventId,
        newStatus: status,
        notes
      });
    } catch (error) {
      this.logger.error('Failed to update event status', { error, eventId });
      throw error;
    }
  }

  /**
   * Process security event
   */
  private processEvent(event: SecurityEvent): void {
    // Add to processing queue
    this.eventQueue.push(event);

    // Process immediately for high/critical severity
    if (event.severity === 'critical' || event.severity === 'high') {
      this.processEventImmediately(event);
    }
  }

  private async processEventImmediately(event: SecurityEvent): Promise<void> {
    try {
      // Send alerts for critical events
      if (event.severity === 'critical') {
        await this.sendCriticalAlert(event);
      }

      // Execute automated actions
      for (const action of event.actions) {
        await this.executeSecurityAction(event, action);
      }
    } catch (error) {
      this.logger.error('Failed to process security event immediately', { 
        error, 
        eventId: event.id 
      });
    }
  }

  private async sendCriticalAlert(event: SecurityEvent): Promise<void> {
    // In a real implementation, this would send alerts via email, SMS, Slack, etc.
    this.logger.warn('CRITICAL SECURITY ALERT', {
      eventId: event.id,
      type: event.type,
      description: event.description,
      source: event.source,
      ipAddress: event.ipAddress
    });
  }

  private async executeSecurityAction(event: SecurityEvent, action: SecurityAction): Promise<void> {
    try {
      const actionId = uuidv4();
      const securityAction: SecurityAction = {
        id: actionId,
        timestamp: new Date(),
        type: action.type,
        description: action.description,
        performedBy: 'security-monitor',
        result: 'success'
      };

      switch (action.type) {
        case 'block':
          await this.executeBlockAction(event, action);
          break;
        case 'throttle':
          await this.executeThrottleAction(event, action);
          break;
        case 'alert':
          await this.executeAlertAction(event, action);
          break;
        case 'terminate_session':
          await this.executeTerminateSessionAction(event, action);
          break;
        case 'freeze_account':
          await this.executeFreezeAccountAction(event, action);
          break;
        case 'require_mfa':
          await this.executeRequireMFAAction(event, action);
          break;
      }

      event.actions.push(securityAction);
    } catch (error) {
      this.logger.error('Failed to execute security action', { 
        error, 
        eventId: event.id, 
        actionType: action.type 
      });
    }
  }

  private async executeBlockAction(event: SecurityEvent, action: SecurityActionRule): Promise<void> {
    const duration = action.parameters?.duration || 3600; // 1 hour default
    
    // Block IP in Redis
    await this.redis.setex(`blocked:${event.ipAddress}`, duration, JSON.stringify({
      reason: event.description,
      eventId: event.id,
      timestamp: new Date().toISOString()
    }));

    this.logger.warn('IP blocked', {
      ipAddress: event.ipAddress,
      duration,
      reason: event.description
    });
  }

  private async executeThrottleAction(event: SecurityEvent, action: SecurityActionRule): Promise<void> {
    const limit = action.parameters?.limit || 10;
    const duration = action.parameters?.duration || 3600;
    
    // Set rate limit in Redis
    await this.redis.setex(`throttled:${event.ipAddress}`, duration, limit.toString());

    this.logger.warn('IP throttled', {
      ipAddress: event.ipAddress,
      limit,
      duration
    });
  }

  private async executeAlertAction(event: SecurityEvent, action: SecurityActionRule): Promise<void> {
    // Send alert to monitoring systems
    this.logger.info('Security alert sent', {
      eventId: event.id,
      severity: event.severity,
      type: event.type
    });
  }

  private async executeTerminateSessionAction(event: SecurityEvent, action: SecurityActionRule): Promise<void> {
    if (event.userId) {
      // Invalidate user sessions
      await this.redis.del(`session:${event.userId}*`);
      
      this.logger.warn('User sessions terminated', {
        userId: event.userId,
        eventId: event.id
      });
    }
  }

  private async executeFreezeAccountAction(event: SecurityEvent, action: SecurityActionRule): Promise<void> {
    if (event.userId) {
      // Mark account as frozen
      await this.redis.setex(`frozen:${event.userId}`, 86400, JSON.stringify({
        reason: event.description,
        eventId: event.id,
        timestamp: new Date().toISOString()
      }));

      this.logger.warn('Account frozen', {
        userId: event.userId,
        reason: event.description
      });
    }
  }

  private async executeRequireMFAAction(event: SecurityEvent, action: SecurityActionRule): Promise<void> {
    if (event.userId) {
      // Force MFA requirement
      await this.redis.setex(`mfa_required:${event.userId}`, 86400, JSON.stringify({
        reason: event.description,
        eventId: event.id,
        timestamp: new Date().toISOString()
      }));

      this.logger.warn('MFA required', {
        userId: event.userId,
        reason: event.description
      });
    }
  }

  private async evaluateSecurityRules(event: SecurityEvent): Promise<void> {
    for (const rule of this.securityRules) {
      if (!rule.enabled) continue;

      try {
        // Check if conditions match
        if (this.evaluateRuleConditions(event, rule.conditions)) {
          // Check cooldown period
          if (await this.isRuleInCooldown(rule.id, event.ipAddress)) {
            continue;
          }

          // Execute rule actions
          for (const actionRule of rule.actions) {
            event.actions.push({
              id: uuidv4(),
              timestamp: new Date(),
              type: actionRule.type,
              description: `Rule ${rule.name} triggered`,
              performedBy: 'security-rule-engine',
              result: 'success',
              metadata: { ruleId: rule.id, ruleName: rule.name }
            });
          }

          // Set cooldown
          await this.setRuleCooldown(rule.id, event.ipAddress, rule.cooldown);
        }
      } catch (error) {
        this.logger.error('Failed to evaluate security rule', { 
          error, 
          ruleId: rule.id 
        });
      }
    }
  }

  private evaluateRuleConditions(event: SecurityEvent, conditions: SecurityCondition[]): boolean {
    if (conditions.length === 0) return true;

    const results = conditions.map(condition => this.evaluateCondition(event, condition));
    
    // Group by logical operator
    const andConditions = conditions.filter(c => c.logicalOperator !== 'OR');
    const orConditions = conditions.filter(c => c.logicalOperator === 'OR');

    const andResults = andConditions.map(c => this.evaluateCondition(event, c));
    const orResults = orConditions.map(c => this.evaluateCondition(event, c));

    // All AND conditions must be true
    const andPass = andResults.length === 0 || andResults.every(r => r);
    
    // At least one OR condition must be true
    const orPass = orResults.length === 0 || orResults.some(r => r);

    return andPass && orPass;
  }

  private evaluateCondition(event: SecurityEvent, condition: SecurityCondition): boolean {
    const value = this.getFieldValue(event, condition.field);
    
    switch (condition.operator) {
      case 'equals':
        return value === condition.value;
      case 'contains':
        return String(value).toLowerCase().includes(String(condition.value).toLowerCase());
      case 'greater_than':
        return Number(value) > Number(condition.value);
      case 'less_than':
        return Number(value) < Number(condition.value);
      case 'in':
        return Array.isArray(condition.value) && condition.value.includes(value);
      case 'not_in':
        return Array.isArray(condition.value) && !condition.value.includes(value);
      case 'regex':
        return new RegExp(condition.value as string).test(String(value));
      default:
        return false;
    }
  }

  private getFieldValue(event: SecurityEvent, field: string): any {
    const fields = field.split('.');
    let current = event;
    
    for (const f of fields) {
      current = current[f as keyof SecurityEvent];
    }
    
    return current;
  }

  private async isRuleInCooldown(ruleId: string, ipAddress: string): Promise<boolean> {
    const key = `cooldown:${ruleId}:${ipAddress}`;
    const cooldown = await this.redis.get(key);
    return cooldown !== null;
  }

  private async setRuleCooldown(ruleId: string, ipAddress: string, duration: number): Promise<void> {
    const key = `cooldown:${ruleId}:${ipAddress}`;
    await this.redis.setex(key, duration, Date.now().toString());
  }

  private addToEventHistory(event: SecurityEvent): void {
    // Add to user's event history
    const userKey = event.userId || 'anonymous';
    if (!this.eventHistory.has(userKey)) {
      this.eventHistory.set(userKey, []);
    }
    
    const userEvents = this.eventHistory.get(userKey)!;
    userEvents.push(event);
    
    // Maintain history limit
    if (userEvents.length > 1000) {
      userEvents.shift();
    }
  }

  private filterEvents(events: SecurityEvent[], filters: any): SecurityEvent[] {
    return events.filter(event => {
      if (filters.type && event.type !== filters.type) return false;
      if (filters.severity && event.severity !== filters.severity) return false;
      if (filters.status && event.status !== filters.status) return false;
      if (filters.userId && event.userId !== filters.userId) return false;
      if (filters.workspaceId && event.workspaceId !== filters.workspaceId) return false;
      
      if (filters.startDate && event.timestamp < filters.startDate) return false;
      if (filters.endDate && event.timestamp > filters.endDate) return false;
      
      return true;
    });
  }

  private findEventById(eventId: string): SecurityEvent | null {
    for (const events of this.eventHistory.values()) {
      const event = events.find(e => e.id === eventId);
      if (event) return event;
    }
    return null;
  }

  private startBackgroundTasks(): void {
    // Clean up old events periodically
    setInterval(() => {
      this.cleanupOldEvents();
    }, this.CLEANUP_INTERVAL);
  }

  private cleanupOldEvents(): void {
    const cutoffTime = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000); // 7 days ago
    
    for (const [userId, events] of this.eventHistory.entries()) {
      const recentEvents = events.filter(e => e.timestamp >= cutoffTime);
      
      if (recentEvents.length === 0) {
        this.eventHistory.delete(userId);
      } else {
        this.eventHistory.set(userId, recentEvents);
      }
    }

    this.logger.info('Old security events cleaned up');
  }
}