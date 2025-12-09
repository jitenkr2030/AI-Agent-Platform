import { Router } from 'express';
import { ModelHostingEngine, ModelConfig } from '../services/model-hosting-engine';
import { logger } from '../utils/logger';
import { validateRequest } from '../middleware/validation';
import { asyncHandler } from '../utils/asyncHandler';

const router = Router();
const modelHostingEngine = new ModelHostingEngine();

// GET /api/v1/models - List all models
router.get('/',
  asyncHandler(async (req, res) => {
    try {
      const models = await modelHostingEngine.getModels();
      
      res.json({
        success: true,
        data: {
          models,
          count: models.length
        }
      });

    } catch (error) {
      logger.error('Failed to list models:', error);
      
      res.status(500).json({
        success: false,
        error: {
          code: error.name || 'MODELS_LIST_ERROR',
          message: error.message || 'Failed to list models'
        }
      });
    }
  })
);

// GET /api/v1/models/:modelId - Get specific model
router.get('/:modelId',
  asyncHandler(async (req, res) => {
    const { modelId } = req.params;

    try {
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

      res.json({
        success: true,
        data: model
      });

    } catch (error) {
      logger.error(`Failed to get model ${modelId}:`, error);
      
      res.status(500).json({
        success: false,
        error: {
          code: error.name || 'MODEL_GET_ERROR',
          message: error.message || 'Failed to get model'
        }
      });
    }
  })
);

// POST /api/v1/models - Create new model
router.post('/',
  validateRequest({
    id: { type: 'string', required: true },
    name: { type: 'string', required: true },
    provider: { type: 'string', required: true, enum: ['openai', 'anthropic', 'custom', 'local'] },
    modelName: { type: 'string', required: true },
    maxTokens: { type: 'number', required: true, min: 1 },
    temperature: { type: 'number', required: true, min: 0, max: 2 },
    streaming: { type: 'boolean', required: true },
    batchSize: { type: 'number', required: true, min: 1, max: 100 },
    autoScaling: { type: 'boolean', required: true },
    minReplicas: { type: 'number', required: true, min: 0 },
    maxReplicas: { type: 'number', required: true, min: 1 },
    gpuMemory: { type: 'number', required: true, min: 1 },
    costPerToken: { type: 'number', required: true, min: 0 },
    enabled: { type: 'boolean', required: true },
    metadata: { type: 'object', required: false }
  }),
  asyncHandler(async (req, res) => {
    const modelConfig: ModelConfig = req.body;

    try {
      // Check if model already exists
      const existingModel = await modelHostingEngine.getModel(modelConfig.id);
      if (existingModel) {
        return res.status(409).json({
          success: false,
          error: {
            code: 'MODEL_ALREADY_EXISTS',
            message: `Model ${modelConfig.id} already exists`
          }
        });
      }

      const newModel = await modelHostingEngine.createModel(modelConfig);
      
      logger.info(`Created new model: ${newModel.id} (${newModel.name})`);
      
      res.status(201).json({
        success: true,
        data: newModel,
        message: `Model ${newModel.name} created successfully`
      });

    } catch (error) {
      logger.error('Failed to create model:', error);
      
      const statusCode = error.message?.includes('already exists') ? 409 : 500;
      
      res.status(statusCode).json({
        success: false,
        error: {
          code: error.name || 'MODEL_CREATE_ERROR',
          message: error.message || 'Failed to create model'
        }
      });
    }
  })
);

// PUT /api/v1/models/:modelId - Update model
router.put('/:modelId',
  validateRequest({
    name: { type: 'string', required: false },
    maxTokens: { type: 'number', required: false, min: 1 },
    temperature: { type: 'number', required: false, min: 0, max: 2 },
    streaming: { type: 'boolean', required: false },
    batchSize: { type: 'number', required: false, min: 1, max: 100 },
    autoScaling: { type: 'boolean', required: false },
    minReplicas: { type: 'number', required: false, min: 0 },
    maxReplicas: { type: 'number', required: false, min: 1 },
    gpuMemory: { type: 'number', required: false, min: 1 },
    costPerToken: { type: 'number', required: false, min: 0 },
    enabled: { type: 'boolean', required: false },
    metadata: { type: 'object', required: false }
  }),
  asyncHandler(async (req, res) => {
    const { modelId } = req.params;
    const updates = req.body;

    try {
      const updatedModel = await modelHostingEngine.updateModel(modelId, updates);
      
      logger.info(`Updated model: ${updatedModel.id}`);
      
      res.json({
        success: true,
        data: updatedModel,
        message: `Model ${updatedModel.name} updated successfully`
      });

    } catch (error) {
      logger.error(`Failed to update model ${modelId}:`, error);
      
      const statusCode = error.message?.includes('not found') ? 404 : 500;
      
      res.status(statusCode).json({
        success: false,
        error: {
          code: error.name || 'MODEL_UPDATE_ERROR',
          message: error.message || 'Failed to update model'
        }
      });
    }
  })
);

// DELETE /api/v1/models/:modelId - Delete model
router.delete('/:modelId',
  asyncHandler(async (req, res) => {
    const { modelId } = req.params;

    try {
      await modelHostingEngine.deleteModel(modelId);
      
      logger.info(`Deleted model: ${modelId}`);
      
      res.json({
        success: true,
        message: `Model ${modelId} deleted successfully`
      });

    } catch (error) {
      logger.error(`Failed to delete model ${modelId}:`, error);
      
      const statusCode = error.message?.includes('not found') ? 404 : 500;
      
      res.status(statusCode).json({
        success: false,
        error: {
          code: error.name || 'MODEL_DELETE_ERROR',
          message: error.message || 'Failed to delete model'
        }
      });
    }
  })
);

// GET /api/v1/models/:modelId/metrics - Get model metrics
router.get('/:modelId/metrics',
  asyncHandler(async (req, res) => {
    const { modelId } = req.params;

    try {
      const metrics = await modelHostingEngine.getModelMetrics(modelId);
      
      res.json({
        success: true,
        data: metrics
      });

    } catch (error) {
      logger.error(`Failed to get metrics for model ${modelId}:`, error);
      
      const statusCode = error.message?.includes('not found') ? 404 : 500;
      
      res.status(statusCode).json({
        success: false,
        error: {
          code: error.name || 'MODEL_METRICS_ERROR',
          message: error.message || 'Failed to get model metrics'
        }
      });
    }
  })
);

// POST /api/v1/models/:modelId/scale - Manual scaling
router.post('/:modelId/scale',
  validateRequest({
    replicas: { type: 'number', required: true, min: 0 }
  }),
  asyncHandler(async (req, res) => {
    const { modelId } = req.params;
    const { replicas } = req.body;

    try {
      await modelHostingEngine.scaleModel(modelId, replicas);
      
      logger.info(`Manually scaled model ${modelId} to ${replicas} replicas`);
      
      res.json({
        success: true,
        message: `Model ${modelId} scaled to ${replicas} replicas`
      });

    } catch (error) {
      logger.error(`Failed to scale model ${modelId}:`, error);
      
      const statusCode = error.message?.includes('not found') ? 404 : 500;
      
      res.status(statusCode).json({
        success: false,
        error: {
          code: error.name || 'MODEL_SCALE_ERROR',
          message: error.message || 'Failed to scale model'
        }
      });
    }
  })
);

// GET /api/v1/models/providers - Get supported providers
router.get('/providers',
  asyncHandler(async (req, res) => {
    const providers = [
      {
        id: 'openai',
        name: 'OpenAI',
        description: 'OpenAI GPT models including GPT-4 and GPT-3.5',
        supportedFeatures: ['chat', 'completion', 'streaming', 'functions'],
        models: ['gpt-4', 'gpt-4-turbo', 'gpt-3.5-turbo', 'gpt-3.5-turbo-16k']
      },
      {
        id: 'anthropic',
        name: 'Anthropic',
        description: 'Anthropic Claude models for safe and helpful AI',
        supportedFeatures: ['chat', 'completion', 'streaming'],
        models: ['claude-3-opus', 'claude-3-sonnet', 'claude-3-haiku']
      },
      {
        id: 'custom',
        name: 'Custom',
        description: 'Custom model endpoints for fine-tuned or private models',
        supportedFeatures: ['chat', 'completion', 'streaming'],
        models: ['custom-model-1', 'custom-model-2']
      },
      {
        id: 'local',
        name: 'Local',
        description: 'Locally hosted models for privacy and control',
        supportedFeatures: ['chat', 'completion', 'streaming'],
        models: ['llama-2-7b', 'llama-2-13b', 'llama-2-70b']
      }
    ];

    res.json({
      success: true,
      data: {
        providers,
        count: providers.length
      }
    });
  })
);

// GET /api/v1/models/:modelId/capabilities - Get model capabilities
router.get('/:modelId/capabilities',
  asyncHandler(async (req, res) => {
    const { modelId } = req.params;

    try {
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

      const capabilities = {
        modelId: model.id,
        modelName: model.name,
        provider: model.provider,
        features: {
          chat: true,
          completion: true,
          streaming: model.streaming,
          functions: model.provider === 'openai',
          embeddings: false, // Would be true for embedding models
          imageGeneration: false, // Would be true for image models
          audio: false // Would be true for audio models
        },
        limits: {
          maxTokens: model.maxTokens,
          maxConcurrentRequests: model.batchSize,
          temperature: {
            min: 0,
            max: 2,
            default: model.temperature
          },
          cost: {
            perToken: model.costPerToken,
            currency: 'USD'
          }
        },
        scaling: {
          autoScaling: model.autoScaling,
          minReplicas: model.minReplicas,
          maxReplicas: model.maxReplicas,
          recommendedReplicas: Math.ceil((model.minReplicas + model.maxReplicas) / 2)
        }
      };

      res.json({
        success: true,
        data: capabilities
      });

    } catch (error) {
      logger.error(`Failed to get capabilities for model ${modelId}:`, error);
      
      res.status(500).json({
        success: false,
        error: {
          code: error.name || 'MODEL_CAPABILITIES_ERROR',
          message: error.message || 'Failed to get model capabilities'
        }
      });
    }
  })
);

// POST /api/v1/models/:modelId/warmup - Warm up model
router.post('/:modelId/warmup',
  validateRequest({
    requests: { type: 'number', required: false, min: 1, max: 10 }
  }),
  asyncHandler(async (req, res) => {
    const { modelId } = req.params;
    const { requests = 3 } = req.body;

    try {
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

      if (!model.enabled) {
        return res.status(400).json({
          success: false,
          error: {
            code: 'MODEL_DISABLED',
            message: `Model ${modelId} is disabled`
          }
        });
      }

      // Perform warmup requests
      const warmupResults = [];
      for (let i = 0; i < requests; i++) {
        try {
          const warmupRequest = {
            id: `${req.requestId}-warmup-${i}`,
            tenantId: req.tenantId,
            userId: req.userId,
            modelId: modelId,
            messages: [
              {
                role: 'user',
                content: 'Hello, this is a warmup request. Please respond with "Warmup successful".'
              }
            ],
            parameters: {
              maxTokens: 10,
              temperature: 0.1
            }
          };

          const response = await modelHostingEngine.infer(warmupRequest);
          warmupResults.push({
            request: i + 1,
            success: true,
            latency: response.latency,
            tokens: response.tokens
          });

        } catch (error) {
          warmupResults.push({
            request: i + 1,
            success: false,
            error: error.message
          });
        }
      }

      const successfulRequests = warmupResults.filter(r => r.success).length;
      
      res.json({
        success: true,
        data: {
          modelId,
          warmupRequests: requests,
          successfulRequests,
          failedRequests: requests - successfulRequests,
          results: warmupResults,
          averageLatency: warmupResults
            .filter(r => r.success)
            .reduce((sum, r) => sum + r.latency, 0) / successfulRequests || 0
        },
        message: `Warmup completed: ${successfulRequests}/${requests} requests successful`
      });

    } catch (error) {
      logger.error(`Failed to warm up model ${modelId}:`, error);
      
      res.status(500).json({
        success: false,
        error: {
          code: error.name || 'MODEL_WARMUP_ERROR',
          message: error.message || 'Failed to warm up model'
        }
      });
    }
  })
);

export { router as modelsRouter };