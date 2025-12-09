import { Router, Request, Response } from 'express';
import { RoutingRule, ApiService } from '../services/database';
import { AuthMiddleware, AuthenticatedRequest } from '../middleware/auth';
import { ErrorHandlerMiddleware } from '../middleware/error-handler';
import { LoggingMiddleware } from '../middleware/logging';

const router = Router();

/**
 * Routing Rules Management Endpoints
 */

// Create a new routing rule
router.post('/',
  LoggingMiddleware.requestLogger(),
  AuthMiddleware.validateApiKey(),
  ErrorHandlerMiddleware.handleSpecificErrors(),
  ErrorHandlerMiddleware.asyncWrapper(async (req: AuthenticatedRequest, res: Response) => {
    const { 
      name, 
      priority, 
      conditions, 
      targetServiceId, 
      targetPath,
      loadBalancer,
      circuitBreaker,
      rateLimit,
      metadata 
    } = req.body;

    if (!name || !conditions || !targetServiceId) {
      throw new ErrorHandlerMiddleware.ValidationError('Name, conditions, and target service ID are required');
    }

    // Validate target service exists
    const targetService = await ApiService.findById(targetServiceId);
    if (!targetService) {
      throw new ErrorHandlerMiddleware.NotFoundError('Target service not found');
    }

    // Check if user can create rules for this service
    if (req.user?.role !== 'admin' && req.user?.serviceId !== targetServiceId) {
      throw new ErrorHandlerMiddleware.AuthorizationError('Access denied to create rules for this service');
    }

    // Validate conditions structure
    validateConditions(conditions);

    // Check for duplicate rule names
    const existingRule = await RoutingRule.findOne({ name });
    if (existingRule) {
      throw new ErrorHandlerMiddleware.ConflictError('Rule with this name already exists');
    }

    // Create routing rule
    const routingRule = new RoutingRule({
      name,
      priority: priority || 0,
      conditions,
      targetServiceId,
      targetPath: targetPath || '/',
      loadBalancer: loadBalancer || 'round-robin',
      circuitBreaker: circuitBreaker || {
        enabled: false,
        failureThreshold: 5,
        resetTimeout: 30000
      },
      rateLimit: rateLimit || {
        enabled: false,
        requests: 100,
        window: 60000
      },
      metadata: metadata || {},
      createdBy: req.user?.id,
      isActive: true
    });

    await routingRule.save();

    LoggingMiddleware.logWithContext('info', 'Routing rule created', req.headers['x-correlation-id'] as string, {
      ruleId: routingRule._id,
      ruleName: name,
      targetServiceId,
      priority: routingRule.priority
    });

    res.status(201).json({
      message: 'Routing rule created successfully',
      rule: routingRule
    });
  })
);

// Update routing rule
router.put('/:ruleId',
  LoggingMiddleware.requestLogger(),
  AuthMiddleware.validateApiKey(),
  ErrorHandlerMiddleware.handleSpecificErrors(),
  ErrorHandlerMiddleware.asyncWrapper(async (req: AuthenticatedRequest, res: Response) => {
    const { ruleId } = req.params;
    const updates = req.body;

    const routingRule = await RoutingRule.findById(ruleId);
    if (!routingRule) {
      throw new ErrorHandlerMiddleware.NotFoundError('Routing rule not found');
    }

    // Check permissions
    if (req.user?.role !== 'admin' && req.user?.serviceId !== routingRule.targetServiceId) {
      throw new ErrorHandlerMiddleware.AuthorizationError('Access denied to update this rule');
    }

    // Validate conditions if provided
    if (updates.conditions) {
      validateConditions(updates.conditions);
    }

    // Update allowed fields
    const allowedUpdates = [
      'name', 'priority', 'conditions', 'targetServiceId', 'targetPath',
      'loadBalancer', 'circuitBreaker', 'rateLimit', 'metadata', 'isActive'
    ];
    
    const updateData: any = {};
    allowedUpdates.forEach(field => {
      if (updates[field] !== undefined) {
        updateData[field] = updates[field];
      }
    });

    updateData.lastUpdated = new Date();

    const updatedRule = await RoutingRule.findByIdAndUpdate(
      ruleId,
      updateData,
      { new: true, runValidators: true }
    );

    LoggingMiddleware.logWithContext('info', 'Routing rule updated', req.headers['x-correlation-id'] as string, {
      ruleId,
      updatedFields: Object.keys(updateData)
    });

    res.json({
      message: 'Routing rule updated successfully',
      rule: updatedRule
    });
  })
);

// Get routing rule by ID
router.get('/:ruleId',
  LoggingMiddleware.requestLogger(),
  AuthMiddleware.optionalAuth(),
  ErrorHandlerMiddleware.handleSpecificErrors(),
  ErrorHandlerMiddleware.asyncWrapper(async (req: AuthenticatedRequest, res: Response) => {
    const { ruleId } = req.params;

    const routingRule = await RoutingRule.findById(ruleId);
    if (!routingRule) {
      throw new ErrorHandlerMiddleware.NotFoundError('Routing rule not found');
    }

    // Check access permissions
    if (req.user?.role !== 'admin' && req.user?.serviceId !== routingRule.targetServiceId) {
      throw new ErrorHandlerMiddleware.AuthorizationError('Access denied to this rule');
    }

    res.json({
      rule: routingRule
    });
  })
);

// List routing rules
router.get('/',
  LoggingMiddleware.requestLogger(),
  AuthMiddleware.optionalAuth(),
  ErrorHandlerMiddleware.handleSpecificErrors(),
  ErrorHandlerMiddleware.asyncWrapper(async (req: AuthenticatedRequest, res: Response) => {
    const { 
      page = 1, 
      limit = 10, 
      serviceId,
      name,
      isActive,
      sortBy = 'priority',
      sortOrder = 'desc'
    } = req.query;

    // Build query
    const query: any = {};
    
    // If not admin, only show rules for user's service
    if (req.user?.role !== 'admin' && req.user?.serviceId) {
      query.targetServiceId = req.user.serviceId;
    } else if (serviceId) {
      query.targetServiceId = serviceId;
    }
    
    if (name) query.name = new RegExp(name as string, 'i');
    if (isActive !== undefined) query.isActive = isActive === 'true';

    // Build sort
    const sort: any = {};
    sort[sortBy as string] = sortOrder === 'asc' ? 1 : -1;

    // Execute query with pagination
    const skip = (Number(page) - 1) * Number(limit);
    const rules = await RoutingRule.find(query)
      .populate('targetServiceId', 'name url version')
      .sort(sort)
      .skip(skip)
      .limit(Number(limit))
      .lean();

    const total = await RoutingRule.countDocuments(query);

    res.json({
      rules,
      pagination: {
        page: Number(page),
        limit: Number(limit),
        total,
        pages: Math.ceil(total / Number(limit))
      }
    });
  })
);

// Delete routing rule
router.delete('/:ruleId',
  LoggingMiddleware.requestLogger(),
  AuthMiddleware.validateApiKey(),
  ErrorHandlerMiddleware.handleSpecificErrors(),
  ErrorHandlerMiddleware.asyncWrapper(async (req: AuthenticatedRequest, res: Response) => {
    const { ruleId } = req.params;

    const routingRule = await RoutingRule.findById(ruleId);
    if (!routingRule) {
      throw new ErrorHandlerMiddleware.NotFoundError('Routing rule not found');
    }

    // Check permissions
    if (req.user?.role !== 'admin' && req.user?.serviceId !== routingRule.targetServiceId) {
      throw new ErrorHandlerMiddleware.AuthorizationError('Access denied to delete this rule');
    }

    await RoutingRule.findByIdAndDelete(ruleId);

    LoggingMiddleware.logWithContext('info', 'Routing rule deleted', req.headers['x-correlation-id'] as string, {
      ruleId,
      ruleName: routingRule.name,
      targetServiceId: routingRule.targetServiceId
    });

    res.json({
      message: 'Routing rule deleted successfully'
    });
  })
);

// Test routing rule conditions
router.post('/:ruleId/test',
  LoggingMiddleware.requestLogger(),
  AuthMiddleware.validateApiKey(),
  ErrorHandlerMiddleware.handleSpecificErrors(),
  ErrorHandlerMiddleware.asyncWrapper(async (req: AuthenticatedRequest, res: Response) => {
    const { ruleId } = req.params;
    const testRequest = req.body;

    const routingRule = await RoutingRule.findById(ruleId);
    if (!routingRule) {
      throw new ErrorHandlerMiddleware.NotFoundError('Routing rule not found');
    }

    // Check permissions
    if (req.user?.role !== 'admin' && req.user?.serviceId !== routingRule.targetServiceId) {
      throw new ErrorHandlerMiddleware.AuthorizationError('Access denied to test this rule');
    }

    // Evaluate rule conditions
    const matches = evaluateConditions(routingRule.conditions, testRequest);

    res.json({
      ruleId,
      ruleName: routingRule.name,
      matches,
      evaluatedConditions: routingRule.conditions,
      testRequest
    });
  })
);

// Get rules for a specific service
router.get('/service/:serviceId',
  LoggingMiddleware.requestLogger(),
  AuthMiddleware.optionalAuth(),
  ErrorHandlerMiddleware.handleSpecificErrors(),
  ErrorHandlerMiddleware.asyncWrapper(async (req: AuthenticatedRequest, res: Response) => {
    const { serviceId } = req.params;

    // Check if user can access this service
    if (req.user?.role !== 'admin' && req.user?.serviceId !== serviceId) {
      throw new ErrorHandlerMiddleware.AuthorizationError('Access denied to rules for this service');
    }

    const rules = await RoutingRule.find({ 
      targetServiceId: serviceId,
      isActive: true 
    })
    .populate('targetServiceId', 'name url version')
    .sort({ priority: -1 })
    .lean();

    res.json({
      serviceId,
      rules
    });
  })
);

// Bulk update rule priorities
router.put('/bulk/priorities',
  LoggingMiddleware.requestLogger(),
  AuthMiddleware.validateApiKey(),
  ErrorHandlerMiddleware.handleSpecificErrors(),
  ErrorHandlerMiddleware.asyncWrapper(async (req: AuthenticatedRequest, res: Response) => {
    const { rulePriorities } = req.body; // Array of { ruleId, priority }

    if (!Array.isArray(rulePriorities)) {
      throw new ErrorHandlerMiddleware.ValidationError('rulePriorities must be an array');
    }

    const bulkOps = rulePriorities.map(({ ruleId, priority }: { ruleId: string, priority: number }) => ({
      updateOne: {
        filter: { _id: ruleId },
        update: { priority, lastUpdated: new Date() }
      }
    }));

    // Validate all rules belong to user's service (if not admin)
    if (req.user?.role !== 'admin') {
      const ruleIds = rulePriorities.map((rp: any) => rp.ruleId);
      const rules = await RoutingRule.find({ _id: { $in: ruleIds } });
      
      const unauthorizedRules = rules.filter(rule => rule.targetServiceId.toString() !== req.user?.serviceId);
      if (unauthorizedRules.length > 0) {
        throw new ErrorHandlerMiddleware.AuthorizationError('Access denied to update some rules');
      }
    }

    await RoutingRule.bulkWrite(bulkOps);

    LoggingMiddleware.logWithContext('info', 'Bulk rule priorities updated', req.headers['x-correlation-id'] as string, {
      updatedCount: rulePriorities.length,
      ruleIds: rulePriorities.map((rp: any) => rp.ruleId)
    });

    res.json({
      message: 'Rule priorities updated successfully',
      updatedCount: rulePriorities.length
    });
  })
);

// Get rule execution statistics
router.get('/:ruleId/stats',
  LoggingMiddleware.requestLogger(),
  AuthMiddleware.optionalAuth(),
  ErrorHandlerMiddleware.handleSpecificErrors(),
  ErrorHandlerMiddleware.asyncWrapper(async (req: AuthenticatedRequest, res: Response) => {
    const { ruleId } = req.params;
    const { period = '24h' } = req.query;

    const routingRule = await RoutingRule.findById(ruleId);
    if (!routingRule) {
      throw new ErrorHandlerMiddleware.NotFoundError('Routing rule not found');
    }

    // Check permissions
    if (req.user?.role !== 'admin' && req.user?.serviceId !== routingRule.targetServiceId) {
      throw new ErrorHandlerMiddleware.AuthorizationError('Access denied to stats for this rule');
    }

    // Get statistics from request logs
    // This would typically query a time-series database
    // For now, return placeholder data
    const stats = {
      ruleId,
      ruleName: routingRule.name,
      period,
      totalRequests: 0,
      matchedRequests: 0,
      successRate: 0,
      averageResponseTime: 0,
      errorRate: 0,
      lastExecuted: null
    };

    res.json({
      stats
    });
  })
);

/**
 * Helper Functions
 */

// Validate routing rule conditions structure
function validateConditions(conditions: any): void {
  if (!Array.isArray(conditions)) {
    throw new ErrorHandlerMiddleware.ValidationError('Conditions must be an array');
  }

  conditions.forEach((condition: any, index: number) => {
    if (!condition.field || !condition.operator) {
      throw new ErrorHandlerMiddleware.ValidationError(`Condition at index ${index} must have field and operator`);
    }

    const validOperators = ['equals', 'not_equals', 'contains', 'not_contains', 'starts_with', 'ends_with', 'regex', 'exists', 'not_exists'];
    if (!validOperators.includes(condition.operator)) {
      throw new ErrorHandlerMiddleware.ValidationError(`Invalid operator in condition at index ${index}: ${condition.operator}`);
    }
  });
}

// Evaluate routing rule conditions against a request
function evaluateConditions(conditions: any[], request: any): boolean {
  if (!conditions || conditions.length === 0) {
    return true; // No conditions means always match
  }

  return conditions.every((condition: any) => {
    const fieldValue = getNestedValue(request, condition.field);
    
    switch (condition.operator) {
      case 'equals':
        return fieldValue === condition.value;
      case 'not_equals':
        return fieldValue !== condition.value;
      case 'contains':
        return String(fieldValue || '').includes(condition.value);
      case 'not_contains':
        return !String(fieldValue || '').includes(condition.value);
      case 'starts_with':
        return String(fieldValue || '').startsWith(condition.value);
      case 'ends_with':
        return String(fieldValue || '').endsWith(condition.value);
      case 'regex':
        const regex = new RegExp(condition.value);
        return regex.test(String(fieldValue || ''));
      case 'exists':
        return fieldValue !== undefined && fieldValue !== null;
      case 'not_exists':
        return fieldValue === undefined || fieldValue === null;
      default:
        return false;
    }
  });
}

// Get nested value from object using dot notation
function getNestedValue(obj: any, path: string): any {
  return path.split('.').reduce((current, key) => {
    return current && current[key] !== undefined ? current[key] : undefined;
  }, obj);
}

export default router;