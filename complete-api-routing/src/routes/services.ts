import { Router, Request, Response } from 'express';
import { ApiService, RoutingRule } from '../services/database';
import { AuthMiddleware, AuthenticatedRequest } from '../middleware/auth';
import { ErrorHandlerMiddleware } from '../middleware/error-handler';
import { LoggingMiddleware } from '../middleware/logging';
import { RedisService } from '../services/redis';

const router = Router();

/**
 * Service Registration Endpoints
 */

// Register a new service instance
router.post('/register',
  LoggingMiddleware.requestLogger(),
  AuthMiddleware.validateApiKey(),
  ErrorHandlerMiddleware.handleSpecificErrors(),
  ErrorHandlerMiddleware.asyncWrapper(async (req: AuthenticatedRequest, res: Response) => {
    const { name, url, version, endpoints, metadata, healthCheckUrl } = req.body;
    const serviceId = req.user?.serviceId;

    if (!name || !url) {
      throw new ErrorHandlerMiddleware.ValidationError('Service name and URL are required');
    }

    // Check if service with same name and version already exists
    const existingService = await ApiService.findOne({ 
      name, 
      version: version || '1.0.0' 
    });

    if (existingService) {
      throw new ErrorHandlerMiddleware.ConflictError('Service with same name and version already exists');
    }

    // Create new service instance
    const serviceInstance = new ApiService({
      name,
      url,
      version: version || '1.0.0',
      endpoints: endpoints || [],
      metadata: metadata || {},
      healthCheckUrl: healthCheckUrl || `${url}/health`,
      registeredBy: serviceId,
      isActive: true,
      lastHeartbeat: new Date(),
      apiKey: req.user?.id ? undefined : generateApiKey()
    });

    await serviceInstance.save();

    // Cache service information
    const redis = new RedisService();
    await redis.set(
      `service:${serviceInstance._id}`,
      JSON.stringify({
        id: serviceInstance._id,
        name: serviceInstance.name,
        url: serviceInstance.url,
        version: serviceInstance.version,
        isActive: serviceInstance.isActive
      }),
      'EX',
      3600
    );

    LoggingMiddleware.logWithContext('info', 'Service registered', req.headers['x-correlation-id'] as string, {
      serviceId: serviceInstance._id,
      serviceName: serviceInstance.name,
      serviceUrl: serviceInstance.url,
      version: serviceInstance.version
    });

    res.status(201).json({
      message: 'Service registered successfully',
      service: {
        id: serviceInstance._id,
        name: serviceInstance.name,
        url: serviceInstance.url,
        version: serviceInstance.version,
        apiKey: serviceInstance.apiKey,
        healthCheckUrl: serviceInstance.healthCheckUrl
      }
    });
  })
);

// Update service information
router.put('/:serviceId',
  LoggingMiddleware.requestLogger(),
  AuthMiddleware.validateApiKey(),
  ErrorHandlerMiddleware.handleSpecificErrors(),
  ErrorHandlerMiddleware.asyncWrapper(async (req: AuthenticatedRequest, res: Response) => {
    const { serviceId } = req.params;
    const updates = req.body;
    const serviceIdFromAuth = req.user?.serviceId;

    // Check if user can update this service
    if (req.user?.role !== 'admin' && serviceIdFromAuth !== serviceId) {
      throw new ErrorHandlerMiddleware.AuthorizationError('Access denied to this service');
    }

    const serviceInstance = await ApiService.findById(serviceId);
    if (!serviceInstance) {
      throw new ErrorHandlerMiddleware.NotFoundError('Service not found');
    }

    // Update allowed fields
    const allowedUpdates = ['url', 'version', 'endpoints', 'metadata', 'healthCheckUrl', 'isActive'];
    const updateData: any = {};
    
    allowedUpdates.forEach(field => {
      if (updates[field] !== undefined) {
        updateData[field] = updates[field];
      }
    });

    updateData.lastUpdated = new Date();

    const updatedService = await ApiService.findByIdAndUpdate(
      serviceId,
      updateData,
      { new: true, runValidators: true }
    );

    // Update cache
    const redis = new RedisService();
    await redis.set(
      `service:${updatedService._id}`,
      JSON.stringify({
        id: updatedService._id,
        name: updatedService.name,
        url: updatedService.url,
        version: updatedService.version,
        isActive: updatedService.isActive
      }),
      'EX',
      3600
    );

    LoggingMiddleware.logWithContext('info', 'Service updated', req.headers['x-correlation-id'] as string, {
      serviceId,
      updatedFields: Object.keys(updateData)
    });

    res.json({
      message: 'Service updated successfully',
      service: updatedService
    });
  })
);

// Get service information
router.get('/:serviceId',
  LoggingMiddleware.requestLogger(),
  AuthMiddleware.optionalAuth(),
  ErrorHandlerMiddleware.handleSpecificErrors(),
  ErrorHandlerMiddleware.asyncWrapper(async (req: AuthenticatedRequest, res: Response) => {
    const { serviceId } = req.params;

    const serviceInstance = await ApiService.findById(serviceId);
    if (!serviceInstance) {
      throw new ErrorHandlerMiddleware.NotFoundError('Service not found');
    }

    // Check access permissions
    if (req.user?.role !== 'admin' && req.user?.serviceId !== serviceId) {
      throw new ErrorHandlerMiddleware.AuthorizationError('Access denied to this service');
    }

    res.json({
      service: serviceInstance
    });
  })
);

// List all services
router.get('/',
  LoggingMiddleware.requestLogger(),
  AuthMiddleware.optionalAuth(),
  ErrorHandlerMiddleware.handleSpecificErrors(),
  ErrorHandlerMiddleware.asyncWrapper(async (req: AuthenticatedRequest, res: Response) => {
    const { 
      page = 1, 
      limit = 10, 
      name, 
      version, 
      isActive,
      sortBy = 'name',
      sortOrder = 'asc'
    } = req.query;

    // Build query
    const query: any = {};
    if (name) query.name = new RegExp(name as string, 'i');
    if (version) query.version = version;
    if (isActive !== undefined) query.isActive = isActive === 'true';

    // Build sort
    const sort: any = {};
    sort[sortBy as string] = sortOrder === 'desc' ? -1 : 1;

    // Execute query with pagination
    const skip = (Number(page) - 1) * Number(limit);
    const services = await ApiService.find(query)
      .sort(sort)
      .skip(skip)
      .limit(Number(limit))
      .lean();

    const total = await ApiService.countDocuments(query);

    res.json({
      services,
      pagination: {
        page: Number(page),
        limit: Number(limit),
        total,
        pages: Math.ceil(total / Number(limit))
      }
    });
  })
);

// Heartbeat endpoint for service health
router.post('/:serviceId/heartbeat',
  LoggingMiddleware.requestLogger(),
  AuthMiddleware.validateApiKey(),
  ErrorHandlerMiddleware.handleSpecificErrors(),
  ErrorHandlerMiddleware.asyncWrapper(async (req: AuthenticatedRequest, res: Response) => {
    const { serviceId } = req.params;
    const { status, responseTime, metadata } = req.body;

    const serviceInstance = await ApiService.findById(serviceId);
    if (!serviceInstance) {
      throw new ErrorHandlerMiddleware.NotFoundError('Service not found');
    }

    // Update heartbeat information
    serviceInstance.lastHeartbeat = new Date();
    if (status) serviceInstance.status = status;
    if (responseTime) serviceInstance.responseTime = responseTime;
    if (metadata) serviceInstance.metadata = { ...serviceInstance.metadata, ...metadata };

    await serviceInstance.save();

    // Update cache
    const redis = new RedisService();
    await redis.set(
      `service_health:${serviceId}`,
      JSON.stringify({
        status: serviceInstance.status,
        lastHeartbeat: serviceInstance.lastHeartbeat,
        responseTime: serviceInstance.responseTime
      }),
      'EX',
      300 // 5 minutes
    );

    LoggingMiddleware.logWithContext('info', 'Heartbeat received', req.headers['x-correlation-id'] as string, {
      serviceId,
      status,
      responseTime
    });

    res.json({
      message: 'Heartbeat recorded successfully',
      timestamp: serviceInstance.lastHeartbeat,
      status: serviceInstance.status
    });
  })
);

// Delete service
router.delete('/:serviceId',
  LoggingMiddleware.requestLogger(),
  AuthMiddleware.validateApiKey(),
  ErrorHandlerMiddleware.handleSpecificErrors(),
  ErrorHandlerMiddleware.asyncWrapper(async (req: AuthenticatedRequest, res: Response) => {
    const { serviceId } = req.params;

    const serviceInstance = await ApiService.findById(serviceId);
    if (!serviceInstance) {
      throw new ErrorHandlerMiddleware.NotFoundError('Service not found');
    }

    // Check permissions
    if (req.user?.role !== 'admin' && req.user?.serviceId !== serviceId) {
      throw new ErrorHandlerMiddleware.AuthorizationError('Access denied to this service');
    }

    // Delete associated routing rules
    await RoutingRule.deleteMany({ serviceId });

    // Delete the service
    await ApiService.findByIdAndDelete(serviceId);

    // Remove from cache
    const redis = new RedisService();
    await redis.del(`service:${serviceId}`);
    await redis.del(`service_health:${serviceId}`);

    LoggingMiddleware.logWithContext('info', 'Service deleted', req.headers['x-correlation-id'] as string, {
      serviceId,
      serviceName: serviceInstance.name
    });

    res.json({
      message: 'Service deleted successfully'
    });
  })
);

// Get service health status
router.get('/:serviceId/health',
  LoggingMiddleware.requestLogger(),
  ErrorHandlerMiddleware.handleSpecificErrors(),
  ErrorHandlerMiddleware.asyncWrapper(async (req: Request, res: Response) => {
    const { serviceId } = req.params;

    const serviceInstance = await ApiService.findById(serviceId);
    if (!serviceInstance) {
      throw new ErrorHandlerMiddleware.NotFoundError('Service not found');
    }

    // Check cache first
    const redis = new RedisService();
    const cachedHealth = await redis.get(`service_health:${serviceId}`);
    
    let healthStatus;
    if (cachedHealth) {
      healthStatus = JSON.parse(cachedHealth);
    } else {
      // Perform health check
      const healthCheckUrl = serviceInstance.healthCheckUrl;
      const startTime = Date.now();
      
      try {
        const response = await fetch(healthCheckUrl, {
          method: 'GET',
          timeout: 5000
        } as any);
        
        const responseTime = Date.now() - startTime;
        healthStatus = {
          status: response.ok ? 'healthy' : 'unhealthy',
          responseTime,
          lastCheck: new Date(),
          statusCode: response.status
        };
      } catch (error) {
        healthStatus = {
          status: 'unhealthy',
          responseTime: Date.now() - startTime,
          lastCheck: new Date(),
          error: error instanceof Error ? error.message : 'Health check failed'
        };
      }

      // Cache the result
      await redis.set(
        `service_health:${serviceId}`,
        JSON.stringify(healthStatus),
        'EX',
        60 // 1 minute cache
      );
    }

    res.json({
      serviceId,
      serviceName: serviceInstance.name,
      ...healthStatus
    });
  })
);

// Utility function to generate API key
function generateApiKey(): string {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  let result = '';
  for (let i = 0; i < 32; i++) {
    result += chars.charAt(Math.floor(Math.random() * chars.length));
  }
  return result;
}

export default router;