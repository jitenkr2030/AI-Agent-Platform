import { Router } from 'express';
import { LoadBalancer } from '../services/load-balancer';
import { GPUManager } from '../services/gpu-manager';
import { ModelHostingEngine } from '../services/model-hosting-engine';
import { logger } from '../utils/logger';
import { validateRequest } from '../middleware/validation';
import { asyncHandler } from '../utils/asyncHandler';

const router = Router();

// Initialize services
const loadBalancer = new LoadBalancer();
const gpuManager = new GPUManager();
const modelHostingEngine = new ModelHostingEngine();

// GET /api/v1/scaling/status - Get scaling status
router.get('/status',
  asyncHandler(async (req, res) => {
    try {
      const instanceMetrics = await loadBalancer.getInstanceMetrics();
      const gpuStats = await gpuManager.getUtilizationStats();
      
      const scalingStatus = {
        instances: instanceMetrics,
        gpu: gpuStats,
        scaling: {
          activePolicies: 0, // Would be tracked in production
          lastScaleEvent: new Date().toISOString(),
          scaleEventsToday: 0 // Would be tracked in production
        }
      };

      res.json({
        success: true,
        data: scalingStatus
      });

    } catch (error) {
      logger.error('Failed to get scaling status:', error);
      
      res.status(500).json({
        success: false,
        error: {
          code: error.name || 'SCALING_STATUS_ERROR',
          message: error.message || 'Failed to get scaling status'
        }
      });
    }
  })
);

// POST /api/v1/scaling/policies - Create scaling policy
router.post('/policies',
  validateRequest({
    modelId: { type: 'string', required: true },
    minReplicas: { type: 'number', required: true, min: 0 },
    maxReplicas: { type: 'number', required: true, min: 1 },
    scaleUpThreshold: { type: 'number', required: true, min: 0, max: 1 },
    scaleDownThreshold: { type: 'number', required: true, min: 0, max: 1 },
    scaleUpCooldown: { type: 'number', required: true, min: 60 },
    scaleDownCooldown: { type: 'number', required: true, min: 300 },
    targetUtilization: { type: 'number', required: true, min: 0, max: 1 }
  }),
  asyncHandler(async (req, res) => {
    const policy = req.body;

    try {
      // Validate policy
      if (policy.minReplicas > policy.maxReplicas) {
        return res.status(400).json({
          success: false,
          error: {
            code: 'INVALID_POLICY',
            message: 'Min replicas cannot exceed max replicas'
          }
        });
      }

      if (policy.scaleUpThreshold <= policy.scaleDownThreshold) {
        return res.status(400).json({
          success: false,
          error: {
            code: 'INVALID_POLICY',
            message: 'Scale up threshold must be greater than scale down threshold'
          }
        });
      }

      await loadBalancer.setScalingPolicy(policy.modelId, policy);
      
      logger.info(`Created scaling policy for model ${policy.modelId}`);
      
      res.status(201).json({
        success: true,
        data: policy,
        message: `Scaling policy created for model ${policy.modelId}`
      });

    } catch (error) {
      logger.error('Failed to create scaling policy:', error);
      
      res.status(500).json({
        success: false,
        error: {
          code: error.name || 'POLICY_CREATE_ERROR',
          message: error.message || 'Failed to create scaling policy'
        }
      });
    }
  })
);

// GET /api/v1/scaling/policies/:modelId - Get scaling policy
router.get('/policies/:modelId',
  asyncHandler(async (req, res) => {
    const { modelId } = req.params;

    try {
      // In production, this would retrieve the actual policy
      // For now, return default policy
      const policy = {
        modelId,
        minReplicas: 1,
        maxReplicas: 10,
        scaleUpThreshold: 0.8,
        scaleDownThreshold: 0.3,
        scaleUpCooldown: 300, // 5 minutes
        scaleDownCooldown: 600, // 10 minutes
        targetUtilization: 0.7
      };

      res.json({
        success: true,
        data: policy
      });

    } catch (error) {
      logger.error(`Failed to get scaling policy for model ${modelId}:`, error);
      
      res.status(500).json({
        success: false,
        error: {
          code: error.name || 'POLICY_GET_ERROR',
          message: error.message || 'Failed to get scaling policy'
        }
      });
    }
  })
);

// PUT /api/v1/scaling/policies/:modelId - Update scaling policy
router.put('/policies/:modelId',
  validateRequest({
    minReplicas: { type: 'number', required: false, min: 0 },
    maxReplicas: { type: 'number', required: false, min: 1 },
    scaleUpThreshold: { type: 'number', required: false, min: 0, max: 1 },
    scaleDownThreshold: { type: 'number', required: false, min: 0, max: 1 },
    scaleUpCooldown: { type: 'number', required: false, min: 60 },
    scaleDownCooldown: { type: 'number', required: false, min: 300 },
    targetUtilization: { type: 'number', required: false, min: 0, max: 1 }
  }),
  asyncHandler(async (req, res) => {
    const { modelId } = req.params;
    const updates = req.body;

    try {
      // Get current policy and merge updates
      const currentPolicy = {
        modelId,
        minReplicas: 1,
        maxReplicas: 10,
        scaleUpThreshold: 0.8,
        scaleDownThreshold: 0.3,
        scaleUpCooldown: 300,
        scaleDownCooldown: 600,
        targetUtilization: 0.7
      };

      const updatedPolicy = { ...currentPolicy, ...updates };

      // Validate updated policy
      if (updatedPolicy.minReplicas > updatedPolicy.maxReplicas) {
        return res.status(400).json({
          success: false,
          error: {
            code: 'INVALID_POLICY',
            message: 'Min replicas cannot exceed max replicas'
          }
        });
      }

      if (updatedPolicy.scaleUpThreshold <= updatedPolicy.scaleDownThreshold) {
        return res.status(400).json({
          success: false,
          error: {
            code: 'INVALID_POLICY',
            message: 'Scale up threshold must be greater than scale down threshold'
          }
        });
      }

      await loadBalancer.setScalingPolicy(modelId, updatedPolicy);
      
      logger.info(`Updated scaling policy for model ${modelId}`);
      
      res.json({
        success: true,
        data: updatedPolicy,
        message: `Scaling policy updated for model ${modelId}`
      });

    } catch (error) {
      logger.error(`Failed to update scaling policy for model ${modelId}:`, error);
      
      res.status(500).json({
        success: false,
        error: {
          code: error.name || 'POLICY_UPDATE_ERROR',
          message: error.message || 'Failed to update scaling policy'
        }
      });
    }
  })
);

// DELETE /api/v1/scaling/policies/:modelId - Delete scaling policy
router.delete('/policies/:modelId',
  asyncHandler(async (req, res) => {
    const { modelId } = req.params;

    try {
      // In production, this would remove the actual policy
      logger.info(`Deleted scaling policy for model ${modelId}`);
      
      res.json({
        success: true,
        message: `Scaling policy deleted for model ${modelId}`
      });

    } catch (error) {
      logger.error(`Failed to delete scaling policy for model ${modelId}:`, error);
      
      res.status(500).json({
        success: false,
        error: {
          code: error.name || 'POLICY_DELETE_ERROR',
          message: error.message || 'Failed to delete scaling policy'
        }
      });
    }
  })
);

// POST /api/v1/scaling/scale - Manual scaling
router.post('/scale',
  validateRequest({
    modelId: { type: 'string', required: true },
    action: { type: 'string', required: true, enum: ['up', 'down', 'set'] },
    replicas: { type: 'number', required: false, min: 0 },
    reason: { type: 'string', required: false }
  }),
  asyncHandler(async (req, res) => {
    const { modelId, action, replicas, reason } = req.body;

    try {
      let actualReplicas = replicas;

      if (action === 'up') {
        // Scale up by replicas
        const instances = await loadBalancer.scaleUp(modelId, replicas || 1);
        actualReplicas = instances.length;
      } else if (action === 'down') {
        // Scale down by replicas
        const stoppedInstanceIds = await loadBalancer.scaleDown(modelId, replicas || 1);
        actualReplicas = -stoppedInstanceIds.length;
      } else if (action === 'set') {
        // Scale to specific number of replicas
        if (replicas === undefined) {
          return res.status(400).json({
            success: false,
            error: {
              code: 'MISSING_REPLICAS',
              message: 'Replicas parameter required for set action'
            }
          });
        }

        const model = await modelHostingEngine.getModel(modelId);
        if (!model) {
          return res.status(404).json({
            success: false,
            error: {
              code: 'MODEL_NOT_FOUND',
              message: `Model ${modelId} not found`
            }
          });
        }

        // Get current instance count
        const currentInstances = await loadBalancer.getInstanceMetrics();
        const modelMetrics = currentInstances.models.find(m => m.modelId === modelId);
        const currentReplicas = modelMetrics?.totalInstances || 0;

        if (replicas > currentReplicas) {
          // Scale up
          const instances = await loadBalancer.scaleUp(modelId, replicas - currentReplicas);
          actualReplicas = instances.length;
        } else if (replicas < currentReplicas) {
          // Scale down
          const stoppedInstanceIds = await loadBalancer.scaleDown(modelId, currentReplicas - replicas);
          actualReplicas = -stoppedInstanceIds.length;
        } else {
          actualReplicas = 0; // No change needed
        }
      }

      logger.info(`Manual scaling for model ${modelId}: ${action} by ${actualReplicas} replicas. Reason: ${reason || 'manual'}`);
      
      res.json({
        success: true,
        data: {
          modelId,
          action,
          targetReplicas: replicas,
          actualChange: actualReplicas,
          reason: reason || 'manual'
        },
        message: `Model ${modelId} scaled ${action} by ${Math.abs(actualReplicas)} replicas`
      });

    } catch (error) {
      logger.error(`Failed to scale model ${modelId}:`, error);
      
      res.status(500).json({
        success: false,
        error: {
          code: error.name || 'SCALE_ERROR',
          message: error.message || 'Failed to scale model'
        }
      });
    }
  })
);

// GET /api/v1/scaling/events - Get scaling events
router.get('/events',
  asyncHandler(async (req, res) => {
    try {
      const { modelId, limit = 50, offset = 0 } = req.query;

      // In production, this would query actual scaling events from database
      const events = [
        {
          id: 'event-1',
          modelId: modelId || 'gpt-4-turbo',
          action: 'scale_up',
          replicas: 1,
          trigger: 'auto',
          reason: 'High load detected (85% utilization)',
          timestamp: new Date(Date.now() - 3600000).toISOString(), // 1 hour ago
          duration: 120000 // 2 minutes
        },
        {
          id: 'event-2',
          modelId: modelId || 'gpt-4-turbo',
          action: 'scale_down',
          replicas: -1,
          trigger: 'auto',
          reason: 'Low load detected (25% utilization)',
          timestamp: new Date(Date.now() - 7200000).toISOString(), // 2 hours ago
          duration: 180000 // 3 minutes
        }
      ];

      const paginatedEvents = events.slice(offset, offset + limit);

      res.json({
        success: true,
        data: {
          events: paginatedEvents,
          total: events.length,
          limit: parseInt(limit as string),
          offset: parseInt(offset as string)
        }
      });

    } catch (error) {
      logger.error('Failed to get scaling events:', error);
      
      res.status(500).json({
        success: false,
        error: {
          code: error.name || 'EVENTS_ERROR',
          message: error.message || 'Failed to get scaling events'
        }
      });
    }
  })
);

// GET /api/v1/scaling/gpu - Get GPU information
router.get('/gpu',
  asyncHandler(async (req, res) => {
    try {
      const gpus = await gpuManager.getAllGPUs();
      const allocations = await gpuManager.getGPUAllocations();
      const utilization = await gpuManager.getUtilizationStats();
      
      const gpuInfo = {
        gpus,
        allocations,
        utilization,
        summary: {
          totalGPUs: gpus.length,
          availableGPUs: gpus.filter(g => g.status === 'available').length,
          busyGPUs: gpus.filter(g => g.status === 'busy').length,
          errorGPUs: gpus.filter(g => g.status === 'error').length,
          totalAllocations: allocations.length
        }
      };

      res.json({
        success: true,
        data: gpuInfo
      });

    } catch (error) {
      logger.error('Failed to get GPU information:', error);
      
      res.status(500).json({
        success: false,
        error: {
          code: error.name || 'GPU_INFO_ERROR',
          message: error.message || 'Failed to get GPU information'
        }
      });
    }
  })
);

// POST /api/v1/scaling/gpu/allocate - Allocate GPU
router.post('/gpu/allocate',
  validateRequest({
    modelId: { type: 'string', required: true },
    requestId: { type: 'string', required: true },
    memoryRequired: { type: 'number', required: true, min: 1 }
  }),
  asyncHandler(async (req, res) => {
    const { modelId, requestId, memoryRequired } = req.body;

    try {
      const allocation = await gpuManager.allocateGPU(modelId, requestId, memoryRequired);
      
      res.status(201).json({
        success: true,
        data: allocation,
        message: `GPU allocated successfully`
      });

    } catch (error) {
      logger.error('Failed to allocate GPU:', error);
      
      const statusCode = error.message?.includes('No GPU available') ? 503 : 500;
      
      res.status(statusCode).json({
        success: false,
        error: {
          code: error.name || 'GPU_ALLOCATE_ERROR',
          message: error.message || 'Failed to allocate GPU'
        }
      });
    }
  })
);

// DELETE /api/v1/scaling/gpu/allocate/:allocationId - Release GPU allocation
router.delete('/gpu/allocate/:allocationId',
  asyncHandler(async (req, res) => {
    const { allocationId } = req.params;

    try {
      await gpuManager.releaseGPU(allocationId);
      
      res.json({
        success: true,
        message: `GPU allocation ${allocationId} released successfully`
      });

    } catch (error) {
      logger.error(`Failed to release GPU allocation ${allocationId}:`, error);
      
      const statusCode = error.message?.includes('not found') ? 404 : 500;
      
      res.status(statusCode).json({
        success: false,
        error: {
          code: error.name || 'GPU_RELEASE_ERROR',
          message: error.message || 'Failed to release GPU allocation'
        }
      });
    }
  })
);

export { router as scalingRouter };