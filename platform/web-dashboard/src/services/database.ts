import { Pool, PoolClient, QueryResult } from 'pg';
import { Logger } from '../utils/logger';

export interface DatabaseConfig {
  host: string;
  port: number;
  database: string;
  user: string;
  password: string;
  ssl?: boolean;
  max?: number;
  idleTimeoutMillis?: number;
  connectionTimeoutMillis?: number;
}

export class DatabaseService {
  private static instance: DatabaseService;
  private pool: Pool;
  private logger: Logger;

  private constructor() {
    this.logger = new Logger('DatabaseService');
    
    const config: DatabaseConfig = {
      host: process.env.POSTGRES_HOST || 'localhost',
      port: parseInt(process.env.POSTGRES_PORT || '5432', 10),
      database: process.env.POSTGRES_DB || 'ai_agent_platform',
      user: process.env.POSTGRES_USER || 'postgres',
      password: process.env.POSTGRES_PASSWORD || 'password',
      ssl: process.env.NODE_ENV === 'production',
      max: 20,
      idleTimeoutMillis: 30000,
      connectionTimeoutMillis: 2000
    };

    this.pool = new Pool(config);
    
    // Handle pool errors
    this.pool.on('error', (err) => {
      this.logger.error('Unexpected error on idle client', err);
    });
  }

  public static getInstance(): DatabaseService {
    if (!DatabaseService.instance) {
      DatabaseService.instance = new DatabaseService();
    }
    return DatabaseService.instance;
  }

  public async testConnection(): Promise<boolean> {
    try {
      const client = await this.pool.connect();
      const result = await client.query('SELECT NOW() as current_time');
      client.release();
      
      this.logger.info('Database connection successful', {
        currentTime: result.rows[0].current_time
      });
      
      return true;
    } catch (error) {
      this.logger.error('Database connection failed', error);
      throw error;
    }
  }

  public async query(text: string, params?: any[]): Promise<QueryResult> {
    const start = Date.now();
    try {
      const result = await this.pool.query(text, params);
      const duration = Date.now() - start;
      
      this.logger.debug('Executed query', {
        query: text,
        duration: `${duration}ms`,
        rows: result.rowCount
      });
      
      return result;
    } catch (error) {
      this.logger.error('Query execution failed', {
        query: text,
        error: error instanceof Error ? error.message : error
      });
      throw error;
    }
  }

  public async getClient(): Promise<PoolClient> {
    return await this.pool.connect();
  }

  public async transaction<T>(callback: (client: PoolClient) => Promise<T>): Promise<T> {
    const client = await this.getClient();
    
    try {
      await client.query('BEGIN');
      const result = await callback(client);
      await client.query('COMMIT');
      return result;
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  // User Management Methods
  public async createUser(userData: any): Promise<any> {
    const query = `
      INSERT INTO users (
        id, email, password_hash, first_name, last_name, role, status,
        created_at, updated_at, created_by, updated_by
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, NOW(), NOW(), $8, $9)
      RETURNING id, email, first_name, last_name, role, status, created_at
    `;
    
    const params = [
      userData.id,
      userData.email,
      userData.passwordHash,
      userData.firstName,
      userData.lastName,
      userData.role || 'user',
      userData.status || 'active',
      userData.createdBy,
      userData.updatedBy
    ];

    const result = await this.query(query, params);
    return result.rows[0];
  }

  public async getUserByEmail(email: string): Promise<any> {
    const query = `
      SELECT id, email, password_hash, first_name, last_name, role, status,
             last_login_at, created_at, updated_at
      FROM users 
      WHERE email = $1 AND status != 'deleted'
    `;
    
    const result = await this.query(query, [email]);
    return result.rows[0] || null;
  }

  public async getUserById(id: string): Promise<any> {
    const query = `
      SELECT id, email, first_name, last_name, role, status,
             last_login_at, created_at, updated_at
      FROM users 
      WHERE id = $1 AND status != 'deleted'
    `;
    
    const result = await this.query(query, [id]);
    return result.rows[0] || null;
  }

  public async updateUser(id: string, updates: any): Promise<any> {
    const fields = [];
    const values = [];
    let paramCount = 1;

    Object.keys(updates).forEach(key => {
      if (updates[key] !== undefined) {
        fields.push(`${key} = $${paramCount}`);
        values.push(updates[key]);
        paramCount++;
      }
    });

    if (fields.length === 0) {
      throw new Error('No valid fields to update');
    }

    fields.push(`updated_at = NOW()`);
    values.push(id);

    const query = `
      UPDATE users 
      SET ${fields.join(', ')}
      WHERE id = $${paramCount} AND status != 'deleted'
      RETURNING id, email, first_name, last_name, role, status, updated_at
    `;

    const result = await this.query(query, values);
    return result.rows[0] || null;
  }

  public async deleteUser(id: string): Promise<boolean> {
    const query = `
      UPDATE users 
      SET status = 'deleted', updated_at = NOW()
      WHERE id = $1
    `;
    
    const result = await this.query(query, [id]);
    return result.rowCount > 0;
  }

  // Service Configuration Methods
  public async createServiceConfig(configData: any): Promise<any> {
    const query = `
      INSERT INTO service_configs (
        id, service_name, config_data, status, created_at, updated_at
      ) VALUES ($1, $2, $3, $4, NOW(), NOW())
      RETURNING *
    `;
    
    const params = [
      configData.id,
      configData.serviceName,
      JSON.stringify(configData.configData),
      configData.status || 'active'
    ];

    const result = await this.query(query, params);
    return result.rows[0];
  }

  public async getServiceConfig(serviceName: string): Promise<any> {
    const query = `
      SELECT * FROM service_configs 
      WHERE service_name = $1 AND status = 'active'
      ORDER BY created_at DESC 
      LIMIT 1
    `;
    
    const result = await this.query(query, [serviceName]);
    return result.rows[0] || null;
  }

  public async updateServiceConfig(serviceName: string, configData: any): Promise<any> {
    const query = `
      UPDATE service_configs 
      SET config_data = $2, updated_at = NOW()
      WHERE service_name = $1 AND status = 'active'
      RETURNING *
    `;
    
    const result = await this.query(query, [
      serviceName,
      JSON.stringify(configData)
    ]);
    
    return result.rows[0] || null;
  }

  // Monitoring Methods
  public async createServiceStatus(statusData: any): Promise<any> {
    const query = `
      INSERT INTO service_status (
        id, service_name, status, metrics, last_check, created_at
      ) VALUES ($1, $2, $3, $4, $5, NOW())
      ON CONFLICT (service_name) 
      DO UPDATE SET 
        status = EXCLUDED.status,
        metrics = EXCLUDED.metrics,
        last_check = EXCLUDED.last_check,
        updated_at = NOW()
      RETURNING *
    `;
    
    const params = [
      statusData.id,
      statusData.serviceName,
      statusData.status,
      JSON.stringify(statusData.metrics),
      statusData.lastCheck
    ];

    const result = await this.query(query, params);
    return result.rows[0];
  }

  public async getServiceStatus(serviceName?: string): Promise<any[]> {
    let query = `
      SELECT * FROM service_status 
      WHERE 1=1
    `;
    
    const params = [];
    if (serviceName) {
      query += ' AND service_name = $1';
      params.push(serviceName);
    }
    
    query += ' ORDER BY updated_at DESC';
    
    const result = await this.query(query, params);
    return result.rows;
  }

  // Alert Methods
  public async createAlert(alertData: any): Promise<any> {
    const query = `
      INSERT INTO alerts (
        id, service_name, alert_type, severity, title, message,
        status, triggered_at, resolved_at, created_at
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, NOW())
      RETURNING *
    `;
    
    const params = [
      alertData.id,
      alertData.serviceName,
      alertData.alertType,
      alertData.severity,
      alertData.title,
      alertData.message,
      alertData.status || 'open',
      alertData.triggeredAt,
      alertData.resolvedAt
    ];

    const result = await this.query(query, params);
    return result.rows[0];
  }

  public async getAlerts(filters?: any): Promise<any[]> {
    let query = `
      SELECT * FROM alerts 
      WHERE 1=1
    `;
    
    const params = [];
    let paramCount = 1;

    if (filters?.serviceName) {
      query += ` AND service_name = $${paramCount}`;
      params.push(filters.serviceName);
      paramCount++;
    }

    if (filters?.severity) {
      query += ` AND severity = $${paramCount}`;
      params.push(filters.severity);
      paramCount++;
    }

    if (filters?.status) {
      query += ` AND status = $${paramCount}`;
      params.push(filters.status);
      paramCount++;
    }

    query += ' ORDER BY triggered_at DESC';
    
    const result = await this.query(query, params);
    return result.rows;
  }

  // Billing Methods
  public async createUsageRecord(usageData: any): Promise<any> {
    const query = `
      INSERT INTO usage_records (
        id, user_id, service_name, operation_type, usage_amount,
        cost, timestamp, metadata
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
      RETURNING *
    `;
    
    const params = [
      usageData.id,
      usageData.userId,
      usageData.serviceName,
      usageData.operationType,
      usageData.usageAmount,
      usageData.cost,
      usageData.timestamp,
      JSON.stringify(usageData.metadata || {})
    ];

    const result = await this.query(query, params);
    return result.rows[0];
  }

  public async getUsageAnalytics(userId: string, dateRange: { start: Date; end: Date }): Promise<any> {
    const query = `
      SELECT 
        service_name,
        operation_type,
        SUM(usage_amount) as total_usage,
        SUM(cost) as total_cost,
        COUNT(*) as operation_count
      FROM usage_records 
      WHERE user_id = $1 
        AND timestamp >= $2 
        AND timestamp <= $3
      GROUP BY service_name, operation_type
      ORDER BY total_cost DESC
    `;
    
    const result = await this.query(query, [
      userId,
      dateRange.start,
      dateRange.end
    ]);
    
    return result.rows;
  }

  // System Methods
  public async getSystemMetrics(): Promise<any> {
    const query = `
      SELECT 
        service_name,
        status,
        last_check,
        metrics
      FROM service_status 
      ORDER BY service_name
    `;
    
    const result = await this.query(query);
    return result.rows;
  }

  public async getAuditLog(filters?: any): Promise<any[]> {
    let query = `
      SELECT * FROM audit_log 
      WHERE 1=1
    `;
    
    const params = [];
    let paramCount = 1;

    if (filters?.userId) {
      query += ` AND user_id = $${paramCount}`;
      params.push(filters.userId);
      paramCount++;
    }

    if (filters?.action) {
      query += ` AND action = $${paramCount}`;
      params.push(filters.action);
      paramCount++;
    }

    if (filters?.dateFrom) {
      query += ` AND created_at >= $${paramCount}`;
      params.push(filters.dateFrom);
      paramCount++;
    }

    if (filters?.dateTo) {
      query += ` AND created_at <= $${paramCount}`;
      params.push(filters.dateTo);
      paramCount++;
    }

    query += ' ORDER BY created_at DESC LIMIT 1000';
    
    const result = await this.query(query, params);
    return result.rows;
  }

  public async createAuditLog(logData: any): Promise<any> {
    const query = `
      INSERT INTO audit_log (
        id, user_id, action, resource_type, resource_id,
        details, ip_address, user_agent, created_at
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, NOW())
      RETURNING *
    `;
    
    const params = [
      logData.id,
      logData.userId,
      logData.action,
      logData.resourceType,
      logData.resourceId,
      JSON.stringify(logData.details || {}),
      logData.ipAddress,
      logData.userAgent
    ];

    const result = await this.query(query, params);
    return result.rows[0];
  }

  public async close(): Promise<void> {
    await this.pool.end();
    this.logger.info('Database connection pool closed');
  }
}