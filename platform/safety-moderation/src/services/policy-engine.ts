import winston from 'winston';
import { Pool } from 'pg';

export interface Policy {
  id: string;
  name: string;
  description: string;
  workspaceId: string;
  type: 'content' | 'usage' | 'security' | 'compliance';
  status: 'active' | 'inactive' | 'draft';
  priority: number;
  rules: PolicyRule[];
  metadata: Record<string, any>;
  createdAt: Date;
  updatedAt: Date;
  createdBy: string;
}

export interface PolicyRule {
  id: string;
  policyId: string;
  name: string;
  type: 'keyword' | 'regex' | 'ai' | 'threshold' | 'pattern';
  operator: 'equals' | 'contains' | 'matches' | 'greater_than' | 'less_than' | 'in_range';
  value: string | number | string[] | number[];
  field: string; // content, metadata.field, etc.
  action: 'allow' | 'block' | 'flag' | 'log' | 'escalate';
  severity: 'low' | 'medium' | 'high' | 'critical';
  enabled: boolean;
  conditions?: PolicyCondition[];
}

export interface PolicyCondition {
  field: string;
  operator: 'equals' | 'contains' | 'matches' | 'greater_than' | 'less_than';
  value: any;
  logicalOperator?: 'AND' | 'OR';
}

export interface PolicyEvaluationResult {
  policyId: string;
  policyName: string;
  violations: PolicyViolation[];
  recommendation: 'allow' | 'block' | 'flag' | 'escalate';
  confidence: number;
  details: string;
}

export interface PolicyViolation {
  ruleId: string;
  ruleName: string;
  violation: {
    field: string;
    expected: any;
    actual: any;
    condition: string;
  };
  severity: 'low' | 'medium' | 'high' | 'critical';
  metadata?: Record<string, any>;
}

export class PolicyEngine {
  private logger: winston.Logger;
  private db: Pool;
  private policyCache: Map<string, Policy> = new Map();
  private cacheTimeout: number = 5 * 60 * 1000; // 5 minutes

  constructor(logger: winston.Logger) {
    this.logger = logger;
    this.db = new Pool({
      connectionString: process.env.POSTGRES_URL
    });

    this.initializeDatabase();
  }

  private async initializeDatabase(): Promise<void> {
    try {
      await this.db.query(`
        CREATE TABLE IF NOT EXISTS policies (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          name VARCHAR(255) NOT NULL,
          description TEXT,
          workspace_id UUID NOT NULL,
          type VARCHAR(50) NOT NULL,
          status VARCHAR(20) NOT NULL DEFAULT 'active',
          priority INTEGER NOT NULL DEFAULT 0,
          rules JSONB NOT NULL DEFAULT '[]',
          metadata JSONB NOT NULL DEFAULT '{}',
          created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
          updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
          created_by UUID NOT NULL,
          FOREIGN KEY (workspace_id) REFERENCES workspaces(id)
        );

        CREATE TABLE IF NOT EXISTS policy_violations (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          policy_id UUID NOT NULL,
          workspace_id UUID NOT NULL,
          user_id UUID NOT NULL,
          content TEXT NOT NULL,
          violations JSONB NOT NULL,
          action_taken VARCHAR(50) NOT NULL,
          metadata JSONB NOT NULL DEFAULT '{}',
          created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
          FOREIGN KEY (policy_id) REFERENCES policies(id),
          FOREIGN KEY (workspace_id) REFERENCES workspaces(id)
        );

        CREATE INDEX IF NOT EXISTS idx_policies_workspace ON policies(workspace_id);
        CREATE INDEX IF NOT EXISTS idx_policies_status ON policies(status);
        CREATE INDEX IF NOT EXISTS idx_policy_violations_policy ON policy_violations(policy_id);
        CREATE INDEX IF NOT EXISTS idx_policy_violations_workspace ON policy_violations(workspace_id);
        CREATE INDEX IF NOT EXISTS idx_policy_violations_created ON policy_violations(created_at);
      `);

      this.logger.info('Policy database initialized');
    } catch (error) {
      this.logger.error('Failed to initialize policy database', { error });
      throw error;
    }
  }

  /**
   * Create a new policy
   */
  async createPolicy(policy: Omit<Policy, 'id' | 'createdAt' | 'updatedAt'>): Promise<Policy> {
    try {
      const query = `
        INSERT INTO policies (name, description, workspace_id, type, status, priority, rules, metadata, created_by)
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
        RETURNING *;
      `;

      const result = await this.db.query(query, [
        policy.name,
        policy.description,
        policy.workspaceId,
        policy.type,
        policy.status,
        policy.priority,
        JSON.stringify(policy.rules),
        JSON.stringify(policy.metadata),
        policy.createdBy
      ]);

      const createdPolicy = this.mapRowToPolicy(result.rows[0]);
      this.policyCache.set(createdPolicy.id, createdPolicy);

      this.logger.info('Policy created', {
        policyId: createdPolicy.id,
        name: createdPolicy.name,
        workspaceId: createdPolicy.workspaceId
      });

      return createdPolicy;
    } catch (error) {
      this.logger.error('Failed to create policy', { error, policy });
      throw error;
    }
  }

  /**
   * Update an existing policy
   */
  async updatePolicy(id: string, updates: Partial<Policy>): Promise<Policy> {
    try {
      const setClause = [];
      const values = [];
      let paramCount = 1;

      if (updates.name !== undefined) {
        setClause.push(`name = $${paramCount++}`);
        values.push(updates.name);
      }
      if (updates.description !== undefined) {
        setClause.push(`description = $${paramCount++}`);
        values.push(updates.description);
      }
      if (updates.status !== undefined) {
        setClause.push(`status = $${paramCount++}`);
        values.push(updates.status);
      }
      if (updates.priority !== undefined) {
        setClause.push(`priority = $${paramCount++}`);
        values.push(updates.priority);
      }
      if (updates.rules !== undefined) {
        setClause.push(`rules = $${paramCount++}`);
        values.push(JSON.stringify(updates.rules));
      }
      if (updates.metadata !== undefined) {
        setClause.push(`metadata = $${paramCount++}`);
        values.push(JSON.stringify(updates.metadata));
      }

      setClause.push(`updated_at = NOW()`);
      values.push(id);

      const query = `
        UPDATE policies 
        SET ${setClause.join(', ')}
        WHERE id = $${paramCount}
        RETURNING *;
      `;

      const result = await this.db.query(query, values);

      if (result.rows.length === 0) {
        throw new Error(`Policy with id ${id} not found`);
      }

      const updatedPolicy = this.mapRowToPolicy(result.rows[0]);
      this.policyCache.set(updatedPolicy.id, updatedPolicy);

      this.logger.info('Policy updated', {
        policyId: updatedPolicy.id,
        name: updatedPolicy.name,
        updates: Object.keys(updates)
      });

      return updatedPolicy;
    } catch (error) {
      this.logger.error('Failed to update policy', { error, policyId: id });
      throw error;
    }
  }

  /**
   * Delete a policy
   */
  async deletePolicy(id: string): Promise<void> {
    try {
      const result = await this.db.query('DELETE FROM policies WHERE id = $1', [id]);
      
      if (result.rowCount === 0) {
        throw new Error(`Policy with id ${id} not found`);
      }

      this.policyCache.delete(id);

      this.logger.info('Policy deleted', { policyId: id });
    } catch (error) {
      this.logger.error('Failed to delete policy', { error, policyId: id });
      throw error;
    }
  }

  /**
   * Get policies for a workspace
   */
  async getPolicies(workspaceId: string, type?: string, status?: string): Promise<Policy[]> {
    try {
      let query = 'SELECT * FROM policies WHERE workspace_id = $1';
      const values = [workspaceId];
      let paramCount = 2;

      if (type) {
        query += ` AND type = $${paramCount++}`;
        values.push(type);
      }

      if (status) {
        query += ` AND status = $${paramCount++}`;
        values.push(status);
      }

      query += ' ORDER BY priority DESC, created_at DESC';

      const result = await this.db.query(query, values);

      return result.rows.map(row => this.mapRowToPolicy(row));
    } catch (error) {
      this.logger.error('Failed to get policies', { error, workspaceId });
      throw error;
    }
  }

  /**
   * Get a specific policy by ID
   */
  async getPolicy(id: string): Promise<Policy | null> {
    try {
      // Check cache first
      const cached = this.policyCache.get(id);
      if (cached) {
        return cached;
      }

      const result = await this.db.query('SELECT * FROM policies WHERE id = $1', [id]);

      if (result.rows.length === 0) {
        return null;
      }

      const policy = this.mapRowToPolicy(result.rows[0]);
      this.policyCache.set(id, policy);

      return policy;
    } catch (error) {
      this.logger.error('Failed to get policy', { error, policyId: id });
      throw error;
    }
  }

  /**
   * Evaluate content against policies
   */
  async evaluatePolicies(
    content: string, 
    metadata: Record<string, any>,
    workspaceId: string,
    userId: string
  ): Promise<PolicyEvaluationResult[]> {
    try {
      const policies = await this.getPolicies(workspaceId, 'content', 'active');
      const results: PolicyEvaluationResult[] = [];

      for (const policy of policies) {
        const violations = await this.evaluatePolicy(policy, content, metadata);
        
        if (violations.length > 0) {
          const recommendation = this.determineRecommendation(violations);
          const confidence = this.calculateConfidence(violations);
          
          results.push({
            policyId: policy.id,
            policyName: policy.name,
            violations,
            recommendation,
            confidence,
            details: `Found ${violations.length} violations in policy "${policy.name}"`
          });

          // Log the violation
          await this.logPolicyViolation(
            policy.id,
            workspaceId,
            userId,
            content,
            violations,
            recommendation
          );
        }
      }

      this.logger.info('Policy evaluation completed', {
        workspaceId,
        contentLength: content.length,
        policiesEvaluated: policies.length,
        violationsFound: results.length
      });

      return results;
    } catch (error) {
      this.logger.error('Failed to evaluate policies', { error, workspaceId });
      throw error;
    }
  }

  /**
   * Evaluate a single policy against content
   */
  private async evaluatePolicy(
    policy: Policy,
    content: string,
    metadata: Record<string, any>
  ): Promise<PolicyViolation[]> {
    const violations: PolicyViolation[] = [];

    for (const rule of policy.rules) {
      if (!rule.enabled) continue;

      try {
        const violation = this.evaluateRule(rule, content, metadata);
        if (violation) {
          violations.push(violation);
        }
      } catch (error) {
        this.logger.warn('Rule evaluation failed', {
          policyId: policy.id,
          ruleId: rule.id,
          ruleName: rule.name,
          error
        });
      }
    }

    return violations;
  }

  /**
   * Evaluate a single rule against content
   */
  private evaluateRule(
    rule: PolicyRule,
    content: string,
    metadata: Record<string, any>
  ): PolicyViolation | null {
    const fieldValue = this.getFieldValue(content, metadata, rule.field);

    if (this.evaluateCondition(fieldValue, rule.operator, rule.value)) {
      return {
        ruleId: rule.id,
        ruleName: rule.name,
        violation: {
          field: rule.field,
          expected: rule.value,
          actual: fieldValue,
          condition: rule.operator
        },
        severity: rule.severity
      };
    }

    return null;
  }

  /**
   * Get value from a field path
   */
  private getFieldValue(content: string, metadata: Record<string, any>, field: string): any {
    if (field === 'content') {
      return content;
    }

    if (field.startsWith('metadata.')) {
      const path = field.substring(9); // Remove 'metadata.' prefix
      return this.getNestedValue(metadata, path);
    }

    return null;
  }

  /**
   * Get nested value from object using dot notation
   */
  private getNestedValue(obj: any, path: string): any {
    return path.split('.').reduce((current, key) => current?.[key], obj);
  }

  /**
   * Evaluate a condition
   */
  private evaluateCondition(value: any, operator: string, expected: any): boolean {
    switch (operator) {
      case 'equals':
        return value === expected;
      
      case 'contains':
        if (typeof value === 'string' && typeof expected === 'string') {
          return value.toLowerCase().includes(expected.toLowerCase());
        }
        if (Array.isArray(value) && value.includes(expected)) {
          return true;
        }
        return false;
      
      case 'matches':
        if (typeof value === 'string' && typeof expected === 'string') {
          const regex = new RegExp(expected, 'i');
          return regex.test(value);
        }
        return false;
      
      case 'greater_than':
        return Number(value) > Number(expected);
      
      case 'less_than':
        return Number(value) < Number(expected);
      
      case 'in_range':
        if (Array.isArray(expected) && expected.length === 2) {
          const num = Number(value);
          return num >= Number(expected[0]) && num <= Number(expected[1]);
        }
        return false;
      
      default:
        return false;
    }
  }

  /**
   * Determine recommendation based on violations
   */
  private determineRecommendation(violations: PolicyViolation[]): 'allow' | 'block' | 'flag' | 'escalate' {
    const hasCritical = violations.some(v => v.severity === 'critical');
    const hasHigh = violations.some(v => v.severity === 'high');
    const hasMedium = violations.some(v => v.severity === 'medium');

    if (hasCritical) {
      return 'escalate';
    } else if (hasHigh) {
      return 'block';
    } else if (hasMedium) {
      return 'flag';
    } else {
      return 'allow';
    }
  }

  /**
   * Calculate confidence based on violations
   */
  private calculateConfidence(violations: PolicyViolation[]): number {
    if (violations.length === 0) return 0.0;

    const severityScores = {
      low: 0.3,
      medium: 0.6,
      high: 0.8,
      critical: 1.0
    };

    const totalScore = violations.reduce((sum, v) => sum + severityScores[v.severity], 0);
    return Math.min(totalScore / violations.length, 1.0);
  }

  /**
   * Log policy violation
   */
  private async logPolicyViolation(
    policyId: string,
    workspaceId: string,
    userId: string,
    content: string,
    violations: PolicyViolation[],
    action: string
  ): Promise<void> {
    try {
      await this.db.query(`
        INSERT INTO policy_violations (policy_id, workspace_id, user_id, content, violations, action_taken)
        VALUES ($1, $2, $3, $4, $5, $6)
      `, [
        policyId,
        workspaceId,
        userId,
        content,
        JSON.stringify(violations),
        action
      ]);

      this.logger.info('Policy violation logged', {
        policyId,
        workspaceId,
        userId,
        violationsCount: violations.length,
        action
      });
    } catch (error) {
      this.logger.error('Failed to log policy violation', { error, policyId });
    }
  }

  /**
   * Get policy violations for reporting
   */
  async getPolicyViolations(
    workspaceId: string,
    startDate?: Date,
    endDate?: Date,
    policyId?: string
  ): Promise<any[]> {
    try {
      let query = `
        SELECT pv.*, p.name as policy_name, p.type as policy_type
        FROM policy_violations pv
        JOIN policies p ON pv.policy_id = p.id
        WHERE pv.workspace_id = $1
      `;
      
      const values = [workspaceId];
      let paramCount = 2;

      if (policyId) {
        query += ` AND pv.policy_id = $${paramCount++}`;
        values.push(policyId);
      }

      if (startDate) {
        query += ` AND pv.created_at >= $${paramCount++}`;
        values.push(startDate);
      }

      if (endDate) {
        query += ` AND pv.created_at <= $${paramCount++}`;
        values.push(endDate);
      }

      query += ' ORDER BY pv.created_at DESC';

      const result = await this.db.query(query, values);
      return result.rows;
    } catch (error) {
      this.logger.error('Failed to get policy violations', { error, workspaceId });
      throw error;
    }
  }

  /**
   * Clean up expired cache entries
   */
  cleanupCache(): void {
    const now = Date.now();
    for (const [id, policy] of this.policyCache.entries()) {
      // In a real implementation, you'd track when each policy was cached
      // For now, we'll just clear everything periodically
      if (now % this.cacheTimeout < 1000) { // Every 5 minutes
        this.policyCache.delete(id);
      }
    }
  }

  /**
   * Map database row to Policy object
   */
  private mapRowToPolicy(row: any): Policy {
    return {
      id: row.id,
      name: row.name,
      description: row.description,
      workspaceId: row.workspace_id,
      type: row.type,
      status: row.status,
      priority: row.priority,
      rules: row.rules || [],
      metadata: row.metadata || {},
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      createdBy: row.created_by
    };
  }
}