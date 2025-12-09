import { Request, Response } from 'express';
import { LoadBalancerService } from './load-balancer';
import { CircuitBreakerService } from './circuit-breaker';
import { HealthCheckService } from './health-check';
import { MonitoringService } from './monitoring';
import { DatabaseService } from './database';
import { RedisService } from './redis';
import fetch from 'node-fetch';
import createError from 'http-errors';

export interface RoutingRequest {
  method: string;
  path: string;
  headers: Record<string, string>;
  query: Record<string, any>;
  body?: any;
  client: {
    ip: string;
    userAgent?: string;
    apiKey?: string;
    userId?: string;
  };
  version?: string;
  timeout?: number;
}

export interface RoutingResponse {
  statusCode: number;
  headers: Record<string, string>;
  body?: any;
  responseTime: number;
  serviceId: string;
  instanceId: string;
}

export interface RoutingRule {
  id: string;
  name: string;
  conditions: Array<{
    type: string;
    operator: string;
    value: any;
    caseSensitive?: boolean;
  }>;
  actions: Array<{
    type: string;
    config: any;
  }>;
  priority: number;
  enabled: boolean;
}

export class RoutingService {
  private logger = require('winston').createLogger({
    level: 'info',
    format: winston.format.combine(
      winston.format.timestamp(),
      winston.format.json()
    ),
    transports: [new winston.transports.Console()]
  });

  constructor(
    private loadBalancer: LoadBalancerService,
    private circuitBreaker: CircuitBreakerService,
    private healthCheck: HealthCheckService,
    private monitoring: MonitoringService
  ) {}

  async routeRequest(request: RoutingRequest): Promise<RoutingResponse> {
    const startTime = Date.now();
    let selectedService: string | null = null;
    let selectedInstance: string | null = null;

    try {
      // 1. Find applicable routing rules
      const rules = await this.findApplicableRules(request);
      
      // 2. Evaluate conditions and determine target service
      const routingDecision = await this.evaluateRoutingRules(rules, request);
      selectedService = routingDecision.serviceId;
      
      // 3. Get available instances
      const instances = await this.getHealthyInstances(selectedService);
      if (instances.length === 0) {
        throw createError(503, `No healthy instances available for service: ${selectedService}`);
      }

      // 4. Select instance using load balancer
      selectedInstance = await this.loadBalancer.selectInstance(
        selectedService,
        instances,
        request.client.ip
      );

      // 5. Check circuit breaker
      const circuitState = await this.circuitBreaker.getState(selectedService, selectedInstance);
      if (circuitState === 'open') {
        throw createError(503, `Circuit breaker is open for service: ${selectedService}`);
      }

      // 6. Make the request
      const response = await this.makeRequest(selectedInstance, request);

      // 7. Record success
      await this.circuitBreaker.recordSuccess(selectedService, selectedInstance);
      await this.monitoring.recordRequest({
        serviceId: selectedService,
        instanceId: selectedInstance,
        method: request.method,
        path: request.path,
        statusCode: response.statusCode,
        responseTime: response.responseTime,
        success: response.statusCode < 400
      });

      return response;

    } catch (error) {
      // Record failure
      if (selectedService) {
        await this.circuitBreaker.recordFailure(selectedService, selectedInstance);
      }

      // Record metrics
      await this.monitoring.recordRequest({
        serviceId: selectedService || 'unknown',
        instanceId: selectedInstance || 'unknown',
        method: request.method,
        path: request.path,
        statusCode: error.status || 500,
        responseTime: Date.now() - startTime,
        success: false,
        error: error.message
      });

      throw error;
    }
  }

  private async findApplicableRules(request: RoutingRequest): Promise<RoutingRule[]> {
    try {
      // Get all enabled routing rules
      const rules = await DatabaseService.getRoutingRules(true);
      
      // Sort by priority (higher priority first)
      return rules
        .filter(rule => rule.enabled)
        .sort((a, b) => b.priority - a.priority);
    } catch (error) {
      this.logger.error('Error finding applicable rules:', error);
      return [];
    }
  }

  private async evaluateRoutingRules(rules: RoutingRule[], request: RoutingRequest): Promise<{ serviceId: string; matchedRule?: RoutingRule }> {
    // Default routing logic
    let defaultService = this.getDefaultService(request.path);
    
    for (const rule of rules) {
      if (this.evaluateConditions(rule.conditions, request)) {
        // Apply rule actions
        const serviceId = this.extractServiceFromActions(rule.actions, request);
        if (serviceId) {
          this.logger.info(`Rule matched: ${rule.name} -> ${serviceId}`);
          return { serviceId, matchedRule: rule };
        }
      }
    }

    return { serviceId: defaultService };
  }

  private evaluateConditions(conditions: RoutingRule['conditions'], request: RoutingRequest): boolean {
    return conditions.every(condition => {
      const value = this.extractValueFromRequest(condition.type, request);
      return this.evaluateCondition(value, condition.operator, condition.value, condition.caseSensitive);
    });
  }

  private extractValueFromRequest(type: string, request: RoutingRequest): any {
    switch (type) {
      case 'path':
        return request.path;
      case 'method':
        return request.method;
      case 'header':
        return (name: string) => request.headers[name.toLowerCase()];
      case 'query':
        return (param: string) => request.query[param];
      case 'version':
        return request.version;
      default:
        return null;
    }
  }

  private evaluateCondition(actual: any, operator: string, expected: any, caseSensitive: boolean = false): boolean {
    let actualValue = actual;
    let expectedValue = expected;

    if (typeof actual === 'function') {
      // For header/query extraction functions
      return this.evaluateConditionFunction(actual, expected, operator, caseSensitive);
    }

    if (!caseSensitive && typeof actual === 'string' && typeof expected === 'string') {
      actualValue = actual.toLowerCase();
      expectedValue = expected.toLowerCase();
    }

    switch (operator) {
      case 'equals':
        return actualValue === expectedValue;
      case 'contains':
        return actualValue && actualValue.includes && actualValue.includes(expectedValue);
      case 'starts_with':
        return actualValue && actualValue.startsWith && actualValue.startsWith(expectedValue);
      case 'ends_with':
        return actualValue && actualValue.endsWith && actualValue.endsWith(expectedValue);
      case 'matches':
        return new RegExp(expectedValue).test(actualValue);
      case 'greater_than':
        return Number(actualValue) > Number(expectedValue);
      case 'less_than':
        return Number(actualValue) < Number(expectedValue);
      default:
        return false;
    }
  }

  private evaluateConditionFunction(func: Function, expected: any, operator: string, caseSensitive: boolean): boolean {
    // This is a simplified implementation
    // In practice, you'd need to handle header/query parameter names
    return false;
  }

  private extractServiceFromActions(actions: RoutingRule['actions'], request: RoutingRequest): string | null {
    const routeAction = actions.find(action => action.type === 'route');
    if (routeAction && routeAction.config.serviceId) {
      return routeAction.config.serviceId;
    }
    return null;
  }

  private getDefaultService(path: string): string {
    // Default routing logic based on path patterns
    if (path.startsWith('/api/v1/agents')) return 'agent-engine';
    if (path.startsWith('/api/v1/rag')) return 'rag-engine';
    if (path.startsWith('/api/v1/vector')) return 'vector-db';
    if (path.startsWith('/api/v1/models')) return 'model-hosting';
    if (path.startsWith('/api/v1/billing')) return 'billing';
    if (path.startsWith('/api/v1/safety')) return 'safety';
    if (path.startsWith('/api/v1/observability')) return 'observability';
    if (path.startsWith('/api/v1/dashboard')) return 'web-dashboard';
    
    // Default fallback
    return 'api-gateway';
  }

  private async getHealthyInstances(serviceId: string): Promise<any[]> {
    try {
      return await this.healthCheck.getHealthyInstances(serviceId);
    } catch (error) {
      this.logger.error(`Error getting healthy instances for ${serviceId}:`, error);
      return [];
    }
  }

  private async makeRequest(instanceId: string, request: RoutingRequest): Promise<RoutingResponse> {
    const startTime = Date.now();
    
    try {
      // Parse instance information
      const instance = await this.parseInstanceId(instanceId);
      const url = `${instance.protocol}://${instance.host}:${instance.port}${request.path}`;
      
      // Prepare headers
      const headers = {
        ...request.headers,
        'X-Forwarded-For': request.client.ip,
        'X-Forwarded-Proto': 'https',
        'X-Request-ID': this.generateRequestId(),
        'X-Service-Routing': 'complete-api-routing'
      };

      // Make HTTP request
      const response = await fetch(url, {
        method: request.method,
        headers,
        body: request.body ? JSON.stringify(request.body) : undefined,
        timeout: request.timeout || 30000
      });

      const responseTime = Date.now() - startTime;
      const contentType = response.headers.get('content-type') || '';
      
      let body: any;
      if (contentType.includes('application/json')) {
        body = await response.json();
      } else if (contentType.includes('text/')) {
        body = await response.text();
      } else {
        const buffer = await response.arrayBuffer();
        body = Buffer.from(buffer).toString('base64');
      }

      return {
        statusCode: response.status,
        headers: Object.fromEntries(response.headers.entries()),
        body,
        responseTime,
        serviceId: instance.serviceId,
        instanceId: instance.instanceId
      };

    } catch (error) {
      const responseTime = Date.now() - startTime;
      
      if (error.name === 'TimeoutError') {
        throw createError(504, `Request timeout for instance: ${instanceId}`);
      }
      
      throw createError(502, `Service communication error: ${error.message}`);
    }
  }

  private parseInstanceId(instanceId: string): { serviceId: string; instanceId: string; host: string; port: number; protocol: string } {
    // Parse instance ID format: serviceId:instanceId
    const parts = instanceId.split(':');
    if (parts.length !== 2) {
      throw createError(500, 'Invalid instance ID format');
    }
    
    const [serviceId, actualInstanceId] = parts;
    
    // In a real implementation, you'd look up the instance details
    // For now, return placeholder data
    return {
      serviceId,
      instanceId: actualInstanceId,
      host: 'localhost',
      port: 3000,
      protocol: 'http'
    };
  }

  private generateRequestId(): string {
    return `${Date.now()}-${Math.random().toString(36).substr(2, 9)}`;
  }

  // Proxy request handler
  async handleProxyRequest(req: Request, res: Response): Promise<void> {
    try {
      const routingRequest: RoutingRequest = {
        method: req.method,
        path: req.path,
        headers: req.headers as Record<string, string>,
        query: req.query,
        body: req.body,
        client: {
          ip: req.ip || 'unknown',
          userAgent: req.headers['user-agent'],
          apiKey: req.headers['x-api-key'] as string,
          userId: (req as any).user?.id
        },
        version: req.headers['x-service-version'] as string,
        timeout: parseInt(req.headers['x-timeout'] as string) || 30000
      };

      const response = await this.routeRequest(routingRequest);

      // Set response headers
      Object.entries(response.headers).forEach(([key, value]) => {
        if (key.toLowerCase() !== 'content-length' && key.toLowerCase() !== 'transfer-encoding') {
          res.setHeader(key, value);
        }
      });

      // Set routing headers
      res.setHeader('X-Service-ID', response.serviceId);
      res.setHeader('X-Instance-ID', response.instanceId);
      res.setHeader('X-Response-Time', `${response.responseTime}ms`);
      res.setHeader('X-Request-ID', routingRequest.client.ip);

      res.status(response.statusCode).send(response.body);

    } catch (error) {
      this.logger.error('Proxy request error:', error);
      
      const statusCode = error.status || 500;
      const message = error.message || 'Internal server error';
      
      res.status(statusCode).json({
        error: {
          code: 'ROUTING_ERROR',
          message,
          timestamp: new Date().toISOString(),
          requestId: (req as any).requestId
        }
      });
    }
  }

  // Get routing statistics
  async getRoutingStats(): Promise<any> {
    try {
      return await this.monitoring.getRoutingStats();
    } catch (error) {
      this.logger.error('Error getting routing stats:', error);
      return null;
    }
  }

  // Health check for routing service
  async healthCheck(): Promise<boolean> {
    try {
      const [loadBalancerHealth, circuitBreakerHealth, healthCheckHealth, monitoringHealth] = await Promise.all([
        this.loadBalancer.healthCheck(),
        this.circuitBreaker.healthCheck(),
        this.healthCheck.healthCheck(),
        this.monitoring.healthCheck()
      ]);

      return loadBalancerHealth && circuitBreakerHealth && healthCheckHealth && monitoringHealth;
    } catch (error) {
      this.logger.error('Routing service health check failed:', error);
      return false;
    }
  }
}