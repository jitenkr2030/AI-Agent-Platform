import winston from 'winston';
import { Pool } from 'pg';
import Redis from 'ioredis';

export interface AuditLog {
  id: string;
  timestamp: Date;
  eventType: AuditEventType;
  userId?: string;
  workspaceId?: string;
  action: string;
  resource: string;
  resourceId?: string;
  ipAddress: string;
  userAgent: string;
  details: Record<string, any>;
  outcome: 'success' | 'failure' | 'partial';
  riskLevel: 'low' | 'medium' | 'high' | 'critical';
  complianceFlags: string[];
  metadata: Record<string, any>;
}

export type AuditEventType =
  | 'authentication'
  | 'authorization'
  | 'data_access'
  | 'data_modification'
  | 'data_deletion'
  | 'configuration_change'
  | 'security_event'
  | 'payment_operation'
  | 'user_management'
  | 'api_call'
  | 'file_operation'
  | 'system_event'
  | 'compliance_check'
  | 'policy_violation'
  | 'admin_action'
  | 'report_generation'
  | 'data_export'
  | 'data_import'
  | 'backup_operation'
  | 'restore_operation';

export interface AuditQuery {
  eventTypes?: AuditEventType[];
  userIds?: string[];
  workspaceIds?: string[];
  startDate?: Date;
  endDate?: Date;
  outcome?: 'success' | 'failure' | 'partial';
  riskLevel?: 'low' | 'medium' | 'high' | 'critical';
  searchText?: string;
  limit?: number;
  offset?: number;
  sortBy?: 'timestamp' | 'eventType' | 'riskLevel';
  sortOrder?: 'asc' | 'desc';
}

export interface ComplianceReport {
  period: {
    start: Date;
    end: Date;
  };
  totalEvents: number;
  eventsByType: Record<AuditEventType, number>;
  eventsByOutcome: Record<string, number>;
  eventsByRiskLevel: Record<string, number>;
  topUsers: Array<{ userId: string; count: number }>;
  topActions: Array<{ action: string; count: number }>;
  complianceScore: number;
  findings: ComplianceFinding[];
  recommendations: string[];
}

export interface ComplianceFinding {
  severity: 'low' | 'medium' | 'high' | 'critical';
  category: string;
  description: string;
  affectedEvents: number;
  recommendations: string[];
}

export class AuditLogger {
  private logger: winston.Logger;
  private db: Pool;
  private redis: Redis;
  private batchQueue: AuditLog[] = [];
  private readonly BATCH_SIZE = 100;
  private readonly BATCH_TIMEOUT = 5000; // 5 seconds
  private batchTimer: NodeJS.Timeout | null = null;

  constructor(logger: winston.Logger) {
    this.logger = logger;
    
    // Initialize database connection
    this.db = new Pool({
      connectionString: process.env.POSTGRES_URL
    });

    // Initialize Redis for caching
    this.redis = new Redis(process.env.REDIS_URL || 'redis://localhost:6379');

    this.initializeDatabase();
    this.startBatchProcessor();
  }

  private async initializeDatabase(): Promise<void> {
    try {
      await this.db.query(`
        CREATE TABLE IF NOT EXISTS audit_logs (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          timestamp TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
          event_type VARCHAR(100) NOT NULL,
          user_id UUID,
          workspace_id UUID,
          action VARCHAR(255) NOT NULL,
          resource VARCHAR(255) NOT NULL,
          resource_id VARCHAR(255),
          ip_address INET NOT NULL,
          user_agent TEXT,
          details JSONB NOT NULL DEFAULT '{}',
          outcome VARCHAR(20) NOT NULL,
          risk_level VARCHAR(20) NOT NULL DEFAULT 'low',
          compliance_flags TEXT[] DEFAULT '{}',
          metadata JSONB NOT NULL DEFAULT '{}',
          created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
        );

        CREATE INDEX IF NOT EXISTS idx_audit_logs_timestamp ON audit_logs(timestamp);
        CREATE INDEX IF NOT EXISTS idx_audit_logs_user ON audit_logs(user_id);
        CREATE INDEX IF NOT EXISTS idx_audit_logs_workspace ON audit_logs(workspace_id);
        CREATE INDEX IF NOT EXISTS idx_audit_logs_event_type ON audit_logs(event_type);
        CREATE INDEX IF NOT EXISTS idx_audit_logs_outcome ON audit_logs(outcome);
        CREATE INDEX IF NOT EXISTS idx_audit_logs_risk_level ON audit_logs(risk_level);
        CREATE INDEX IF NOT EXISTS idx_audit_logs_compliance ON audit_logs USING GIN(compliance_flags);
        CREATE INDEX IF NOT EXISTS idx_audit_logs_details ON audit_logs USING GIN(details);
        CREATE INDEX IF NOT EXISTS idx_audit_logs_search ON audit_logs USING GIN(to_tsvector('english', action || ' ' || resource));

        -- Create audit log archive table for long-term storage
        CREATE TABLE IF NOT EXISTS audit_logs_archive (
          LIKE audit_logs INCLUDING ALL
        );

        -- Function to archive old logs
        CREATE OR REPLACE FUNCTION archive_old_audit_logs()
        RETURNS void AS $$
        BEGIN
          -- Move logs older than 90 days to archive
          WITH moved_logs AS (
            DELETE FROM audit_logs 
            WHERE timestamp < NOW() - INTERVAL '90 days'
            RETURNING *
          )
          INSERT INTO audit_logs_archive 
          SELECT * FROM moved_logs;
        END;
        $$ LANGUAGE plpgsql;
      `);

      this.logger.info('Audit database initialized');
    } catch (error) {
      this.logger.error('Failed to initialize audit database', { error });
      throw error;
    }
  }

  /**
   * Log an audit event
   */
  async log(event: Omit<AuditLog, 'id' | 'timestamp' | 'createdAt'>): Promise<string> {
    const auditLog: AuditLog = {
      id: this.generateId(),
      timestamp: new Date(),
      ...event
    };

    try {
      // Add to batch queue for efficient database writes
      this.batchQueue.push(auditLog);

      // Log to application logger as well
      this.logger.info('Audit event logged', {
        eventType: auditLog.eventType,
        userId: auditLog.userId,
        action: auditLog.action,
        resource: auditLog.resource,
        outcome: auditLog.outcome,
        riskLevel: auditLog.riskLevel
      });

      // Cache critical events in Redis for real-time monitoring
      if (auditLog.riskLevel === 'high' || auditLog.riskLevel === 'critical') {
        await this.cacheCriticalEvent(auditLog);
      }

      // Process batch if it reaches the threshold
      if (this.batchQueue.length >= this.BATCH_SIZE) {
        await this.processBatch();
      }

      return auditLog.id;
    } catch (error) {
      this.logger.error('Failed to log audit event', { error, event });
      throw error;
    }
  }

  /**
   * Query audit logs with filtering and pagination
   */
  async queryAuditLogs(query: AuditQuery): Promise<{ 
    logs: AuditLog[]; 
    total: number; 
    hasMore: boolean 
  }> {
    try {
      let whereConditions = [];
      let queryParams = [];
      let paramCount = 1;

      // Build WHERE clause
      if (query.eventTypes && query.eventTypes.length > 0) {
        whereConditions.push(`event_type = ANY($${paramCount++})`);
        queryParams.push(query.eventTypes);
      }

      if (query.userIds && query.userIds.length > 0) {
        whereConditions.push(`user_id = ANY($${paramCount++})`);
        queryParams.push(query.userIds);
      }

      if (query.workspaceIds && query.workspaceIds.length > 0) {
        whereConditions.push(`workspace_id = ANY($${paramCount++})`);
        queryParams.push(query.workspaceIds);
      }

      if (query.startDate) {
        whereConditions.push(`timestamp >= $${paramCount++}`);
        queryParams.push(query.startDate);
      }

      if (query.endDate) {
        whereConditions.push(`timestamp <= $${paramCount++}`);
        queryParams.push(query.endDate);
      }

      if (query.outcome) {
        whereConditions.push(`outcome = $${paramCount++}`);
        queryParams.push(query.outcome);
      }

      if (query.riskLevel) {
        whereConditions.push(`risk_level = $${paramCount++}`);
        queryParams.push(query.riskLevel);
      }

      if (query.searchText) {
        whereConditions.push(`to_tsvector('english', action || ' ' || resource) @@ plainto_tsquery('english', $${paramCount++})`);
        queryParams.push(query.searchText);
      }

      const whereClause = whereConditions.length > 0 ? `WHERE ${whereConditions.join(' AND ')}` : '';

      // Get total count
      const countQuery = `
        SELECT COUNT(*) as total 
        FROM audit_logs 
        ${whereClause}
      `;
      const countResult = await this.db.query(countQuery, queryParams);
      const total = parseInt(countResult.rows[0].total);

      // Build ORDER BY clause
      const sortBy = query.sortBy || 'timestamp';
      const sortOrder = query.sortOrder || 'desc';
      const orderClause = `ORDER BY ${sortBy} ${sortOrder.toUpperCase()}`;

      // Build LIMIT and OFFSET
      const limit = query.limit || 100;
      const offset = query.offset || 0;
      const limitClause = `LIMIT ${limit} OFFSET ${offset}`;

      // Fetch logs
      const fetchQuery = `
        SELECT * FROM audit_logs 
        ${whereClause} 
        ${orderClause} 
        ${limitClause}
      `;
      
      const result = await this.db.query(fetchQuery, queryParams);
      const logs = result.rows.map(row => this.mapRowToAuditLog(row));

      return {
        logs,
        total,
        hasMore: offset + limit < total
      };
    } catch (error) {
      this.logger.error('Failed to query audit logs', { error, query });
      throw error;
    }
  }

  /**
   * Get audit statistics for a time period
   */
  async getAuditStatistics(startDate: Date, endDate: Date): Promise<{
    totalEvents: number;
    eventsByType: Record<AuditEventType, number>;
    eventsByOutcome: Record<string, number>;
    eventsByRiskLevel: Record<string, number>;
    topUsers: Array<{ userId: string; count: number }>;
    topActions: Array<{ action: string; count: number }>;
    dailyBreakdown: Array<{ date: string; count: number }>;
  }> {
    try {
      // Get overall statistics
      const statsQuery = `
        SELECT 
          COUNT(*) as total_events,
          event_type,
          outcome,
          risk_level,
          user_id,
          action
        FROM audit_logs 
        WHERE timestamp >= $1 AND timestamp <= $2
        GROUP BY event_type, outcome, risk_level, user_id, action
      `;

      const result = await this.db.query(statsQuery, [startDate, endDate]);
      
      const stats = {
        totalEvents: 0,
        eventsByType: {} as Record<AuditEventType, number>,
        eventsByOutcome: {} as Record<string, number>,
        eventsByRiskLevel: {} as Record<string, number>,
        topUsers: [] as Array<{ userId: string; count: number }>,
        topActions: [] as Array<{ action: string; count: number }>,
        dailyBreakdown: [] as Array<{ date: string; count: number }>
      };

      const userCounts = new Map<string, number>();
      const actionCounts = new Map<string, number>();

      result.rows.forEach(row => {
        const count = parseInt(row.count) || 0;
        stats.totalEvents += count;

        // Events by type
        stats.eventsByType[row.event_type] = (stats.eventsByType[row.event_type] || 0) + count;

        // Events by outcome
        stats.eventsByOutcome[row.outcome] = (stats.eventsByOutcome[row.outcome] || 0) + count;

        // Events by risk level
        stats.eventsByRiskLevel[row.risk_level] = (stats.eventsByRiskLevel[row.risk_level] || 0) + count;

        // Top users
        if (row.user_id) {
          userCounts.set(row.user_id, (userCounts.get(row.user_id) || 0) + count);
        }

        // Top actions
        actionCounts.set(row.action, (actionCounts.get(row.action) || 0) + count);
      });

      // Sort and limit top users and actions
      stats.topUsers = Array.from(userCounts.entries())
        .sort(([,a], [,b]) => b - a)
        .slice(0, 10)
        .map(([userId, count]) => ({ userId, count }));

      stats.topActions = Array.from(actionCounts.entries())
        .sort(([,a], [,b]) => b - a)
        .slice(0, 10)
        .map(([action, count]) => ({ action, count }));

      // Get daily breakdown
      const dailyQuery = `
        SELECT 
          DATE(timestamp) as date,
          COUNT(*) as count
        FROM audit_logs 
        WHERE timestamp >= $1 AND timestamp <= $2
        GROUP BY DATE(timestamp)
        ORDER BY date
      `;

      const dailyResult = await this.db.query(dailyQuery, [startDate, endDate]);
      stats.dailyBreakdown = dailyResult.rows.map(row => ({
        date: row.date,
        count: parseInt(row.count)
      }));

      return stats;
    } catch (error) {
      this.logger.error('Failed to get audit statistics', { error, startDate, endDate });
      throw error;
    }
  }

  /**
   * Generate compliance report
   */
  async generateComplianceReport(startDate: Date, endDate: Date): Promise<ComplianceReport> {
    try {
      const statistics = await this.getAuditStatistics(startDate, endDate);
      
      // Analyze compliance
      const findings = await this.analyzeCompliance(startDate, endDate);
      const recommendations = this.generateComplianceRecommendations(findings);
      const complianceScore = this.calculateComplianceScore(statistics, findings);

      return {
        period: { start: startDate, end: endDate },
        totalEvents: statistics.totalEvents,
        eventsByType: statistics.eventsByType,
        eventsByOutcome: statistics.eventsByOutcome,
        eventsByRiskLevel: statistics.eventsByRiskLevel,
        topUsers: statistics.topUsers,
        topActions: statistics.topActions,
        complianceScore,
        findings,
        recommendations
      };
    } catch (error) {
      this.logger.error('Failed to generate compliance report', { error, startDate, endDate });
      throw error;
    }
  }

  /**
   * Archive old audit logs
   */
  async archiveOldLogs(): Promise<{ archived: number }> {
    try {
      const result = await this.db.query('SELECT archive_old_audit_logs() as archived');
      const archived = parseInt(result.rows[0].archived);

      this.logger.info('Audit logs archived', { archived });

      return { archived };
    } catch (error) {
      this.logger.error('Failed to archive audit logs', { error });
      throw error;
    }
  }

  /**
   * Export audit logs to file
   */
  async exportAuditLogs(
    query: AuditQuery, 
    format: 'json' | 'csv' | 'pdf'
  ): Promise<{ data: string; filename: string }> {
    try {
      const { logs } = await this.queryAuditLogs({ ...query, limit: 10000 }); // Max 10k logs

      const timestamp = new Date().toISOString().split('T')[0];
      const filename = `audit-logs-${timestamp}.${format}`;

      switch (format) {
        case 'json':
          return {
            data: JSON.stringify(logs, null, 2),
            filename
          };
        case 'csv':
          return {
            data: this.convertToCSV(logs),
            filename
          };
        case 'pdf':
          // In a real implementation, this would generate a PDF report
          return {
            data: JSON.stringify(logs, null, 2),
            filename
          };
        default:
          throw new Error(`Unsupported export format: ${format}`);
      }
    } catch (error) {
      this.logger.error('Failed to export audit logs', { error, format });
      throw error;
    }
  }

  private async processBatch(): Promise<void> {
    if (this.batchQueue.length === 0) return;

    const batch = this.batchQueue.splice(0, this.BATCH_SIZE);

    try {
      const values = batch.map((log, index) => {
        const baseIndex = index * 12; // 12 parameters per row
        return `(
          $${baseIndex + 1}, $${baseIndex + 2}, $${baseIndex + 3}, $${baseIndex + 4},
          $${baseIndex + 5}, $${baseIndex + 6}, $${baseIndex + 7}, $${baseIndex + 8},
          $${baseIndex + 9}, $${baseIndex + 10}, $${baseIndex + 11}, $${baseIndex + 12}
        )`;
      }).join(', ');

      const query = `
        INSERT INTO audit_logs (
          id, timestamp, event_type, user_id, workspace_id, action, resource, 
          resource_id, ip_address, user_agent, details, outcome, risk_level, 
          compliance_flags, metadata
        ) VALUES ${values}
      `;

      const params = batch.flatMap(log => [
        log.id,
        log.timestamp,
        log.eventType,
        log.userId,
        log.workspaceId,
        log.action,
        log.resource,
        log.resourceId,
        log.ipAddress,
        log.userAgent,
        JSON.stringify(log.details),
        log.outcome,
        log.riskLevel,
        log.complianceFlags,
        JSON.stringify(log.metadata)
      ]);

      await this.db.query(query, params);

      this.logger.debug('Audit batch processed', { batchSize: batch.length });
    } catch (error) {
      this.logger.error('Failed to process audit batch', { error, batchSize: batch.length });
      
      // Re-add failed batch to queue for retry
      this.batchQueue.unshift(...batch);
      throw error;
    }
  }

  private startBatchProcessor(): void {
    // Process batch on timeout
    this.batchTimer = setTimeout(async () => {
      await this.processBatch();
      this.startBatchProcessor(); // Schedule next batch
    }, this.BATCH_TIMEOUT);

    // Process batch on process exit
    process.on('SIGTERM', () => this.processBatch());
    process.on('SIGINT', () => this.processBatch());
  }

  private async cacheCriticalEvent(event: AuditLog): Promise<void> {
    const key = `critical_audit:${event.id}`;
    await this.redis.setex(key, 86400, JSON.stringify(event)); // 24 hour cache

    // Add to critical events list
    await this.redis.lpush('critical_audit_events', event.id);
    
    // Maintain list size
    await this.redis.ltrim('critical_audit_events', 0, 999); // Keep last 1000
  }

  private async analyzeCompliance(startDate: Date, endDate: Date): Promise<ComplianceFinding[]> {
    const findings: ComplianceFinding[] = [];

    try {
      // Check for failed authentication attempts
      const authFailures = await this.db.query(`
        SELECT COUNT(*) as count
        FROM audit_logs 
        WHERE event_type = 'authentication' 
        AND outcome = 'failure' 
        AND timestamp >= $1 AND timestamp <= $2
      `, [startDate, endDate]);

      const failureCount = parseInt(authFailures.rows[0].count);
      if (failureCount > 100) {
        findings.push({
          severity: failureCount > 500 ? 'critical' : 'high',
          category: 'Authentication Security',
          description: `High number of authentication failures (${failureCount})`,
          affectedEvents: failureCount,
          recommendations: [
            'Implement stronger password policies',
            'Enable multi-factor authentication',
            'Monitor for brute force attacks'
          ]
        });
      }

      // Check for data access without proper authorization
      const unauthorizedAccess = await this.db.query(`
        SELECT COUNT(*) as count
        FROM audit_logs 
        WHERE event_type = 'data_access' 
        AND outcome = 'failure' 
        AND timestamp >= $1 AND timestamp <= $2
      `, [startDate, endDate]);

      const accessCount = parseInt(unauthorizedAccess.rows[0].count);
      if (accessCount > 50) {
        findings.push({
          severity: accessCount > 200 ? 'high' : 'medium',
          category: 'Authorization Control',
          description: `Unauthorized data access attempts (${accessCount})`,
          affectedEvents: accessCount,
          recommendations: [
            'Review user permissions',
            'Implement principle of least privilege',
            'Add additional authorization checks'
          ]
        });
      }

      // Check for high-risk events
      const highRiskEvents = await this.db.query(`
        SELECT COUNT(*) as count
        FROM audit_logs 
        WHERE risk_level IN ('high', 'critical') 
        AND timestamp >= $1 AND timestamp <= $2
      `, [startDate, endDate]);

      const riskCount = parseInt(highRiskEvents.rows[0].count);
      if (riskCount > 20) {
        findings.push({
          severity: 'high',
          category: 'Risk Management',
          description: `High number of high-risk events (${riskCount})`,
          affectedEvents: riskCount,
          recommendations: [
            'Investigate root causes',
            'Enhance monitoring and alerting',
            'Review security controls'
          ]
        });
      }

      return findings;
    } catch (error) {
      this.logger.error('Failed to analyze compliance', { error, startDate, endDate });
      return [];
    }
  }

  private generateComplianceRecommendations(findings: ComplianceFinding[]): string[] {
    const recommendations = new Set<string>();

    findings.forEach(finding => {
      finding.recommendations.forEach(rec => recommendations.add(rec));
    });

    // Add general recommendations based on findings
    if (findings.length > 0) {
      recommendations.add('Conduct regular security assessments');
      recommendations.add('Implement comprehensive security training');
      recommendations.add('Review and update security policies');
      recommendations.add('Establish incident response procedures');
    }

    return Array.from(recommendations);
  }

  private calculateComplianceScore(
    statistics: any, 
    findings: ComplianceFinding[]
  ): number {
    let score = 100;

    // Deduct points for critical findings
    const criticalFindings = findings.filter(f => f.severity === 'critical');
    score -= criticalFindings.length * 20;

    // Deduct points for high findings
    const highFindings = findings.filter(f => f.severity === 'high');
    score -= highFindings.length * 10;

    // Deduct points for medium findings
    const mediumFindings = findings.filter(f => f.severity === 'medium');
    score -= mediumFindings.length * 5;

    // Deduct points for failure rates
    const totalEvents = statistics.totalEvents;
    const failureRate = totalEvents > 0 ? statistics.eventsByOutcome.failure / totalEvents : 0;
    score -= failureRate * 30;

    return Math.max(0, Math.min(100, score));
  }

  private convertToCSV(logs: AuditLog[]): string {
    if (logs.length === 0) return '';

    const headers = [
      'ID', 'Timestamp', 'Event Type', 'User ID', 'Workspace ID', 
      'Action', 'Resource', 'Resource ID', 'IP Address', 'Outcome', 'Risk Level'
    ];

    const csvRows = [headers.join(',')];

    logs.forEach(log => {
      const row = [
        log.id,
        log.timestamp.toISOString(),
        log.eventType,
        log.userId || '',
        log.workspaceId || '',
        log.action,
        log.resource,
        log.resourceId || '',
        log.ipAddress,
        log.outcome,
        log.riskLevel
      ].map(field => `"${String(field).replace(/"/g, '""')}"`);

      csvRows.push(row.join(','));
    });

    return csvRows.join('\n');
  }

  private mapRowToAuditLog(row: any): AuditLog {
    return {
      id: row.id,
      timestamp: row.timestamp,
      eventType: row.event_type,
      userId: row.user_id,
      workspaceId: row.workspace_id,
      action: row.action,
      resource: row.resource,
      resourceId: row.resource_id,
      ipAddress: row.ip_address,
      userAgent: row.user_agent,
      details: row.details || {},
      outcome: row.outcome,
      riskLevel: row.risk_level,
      complianceFlags: row.compliance_flags || [],
      metadata: row.metadata || {}
    };
  }

  private generateId(): string {
    return 'audit_' + Date.now() + '_' + Math.random().toString(36).substr(2, 9);
  }
}