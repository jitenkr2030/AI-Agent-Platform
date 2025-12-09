import { Router } from 'express';
import { ModelHostingEngine, InferenceRequest, InferenceResponse } from '../services/model-hosting-engine';
import { LoadBalancer } from '../services/load-balancer';
import { logger } from '../utils/logger';
import { validateRequest } from '../middleware/validation';
import { asyncHandler } from '../utils/asyncHandler';

const router = Router();

// Initialize services (these would be injected in production)
const modelHostingEngine = new ModelHostingEngine();
const loadBalancer = new LoadBalancer();

// POST /api/v1/inference - Single inference request
router.post('/', 
  validateRequest({
    modelId: { type: 'string', required: true },
    messages: { type: 'array', required: true },
    parameters: { type: 'object', required: false }
  }),
  asyncHandler(async (req, res) => {
    const { modelId, messages, parameters, metadata } = req.body;
    const tenantId = req.tenantId;
    const userId = req.userId;

    const request: InferenceRequest = {
      id: req.requestId,
      tenantId,
      userId,
      modelId,
      messages,
      parameters,
      metadata
    };

    try {
      // Select best instance for this model
      const instance = await loadBalancer.selectInstance(modelId, request.id);
      
      if (!instance) {
        // No available instance, start one if auto-scaling is enabled
        try {
          await loadBalancer.startInstance(modelId);
          // Try selecting again after instance starts
          const newInstance = await loadBalancer.selectInstance(modelId, request.id);
          if (!newInstance) {
            return res.status(503).json({
              error: 'Service temporarily unavailable',
              message: 'No model instances available. Please try again in a moment.'
            });
          }
        } catch (error) {
          return res.status(503).json({
            error: 'Service temporarily unavailable',
            message: 'Failed to start model instance'
          });
        }
      }

      const selectedInstance = await loadBalancer.selectInstance(modelId, request.id);
      if (!selectedInstance) {
        return res.status(503).json({
          error: 'Service temporarily unavailable',
          message: 'No model instances available'
        });
      }

      // Assign request to instance
      await loadBalancer.assignRequest(selectedInstance.id, request.id);

      try {
        // Perform inference
        const response = await modelHostingEngine.infer(request);

        res.json({
          success: true,
          data: response
        });

      } finally {
        // Release request from instance
        await loadBalancer.releaseRequest(selectedInstance.id, request.id);
      }

    } catch (error) {
      logger.error(`Inference failed for request ${request.id}:`, error);
      
      const errorResponse = {
        success: false,
        error: {
          code: error.name || 'INFERENCE_ERROR',
          message: error.message || 'Inference failed',
          details: error.details || undefined
        }
      };

      if (error.message?.includes('not found')) {
        res.status(404).json(errorResponse);
      } else if (error.message?.includes('disabled')) {
        res.status(400).json(errorResponse);
      } else if (error.message?.includes('capacity')) {
        res.status(429).json(errorResponse);
      } else {
        res.status(500).json(errorResponse);
      }
    }
  })
);

// POST /api/v1/inference/stream - Streaming inference request
router.post('/stream',
  validateRequest({
    modelId: { type: 'string', required: true },
    messages: { type: 'array', required: true },
    parameters: { type: 'object', required: false }
  }),
  asyncHandler(async (req, res) => {
    const { modelId, messages, parameters, metadata } = req.body;
    const tenantId = req.tenantId;
    const userId = req.userId;

    const request: InferenceRequest = {
      id: req.requestId,
      tenantId,
      userId,
      modelId,
      messages,
      parameters: { ...parameters, stream: true },
      metadata
    };

    try {
      // Select best instance
      const instance = await loadBalancer.selectInstance(modelId, request.id);
      
      if (!instance) {
        return res.status(503).json({
          error: 'Service temporarily unavailable',
          message: 'No model instances available for streaming'
        });
      }

      // Assign request to instance
      await loadBalancer.assignRequest(instance.id, request.id);

      // Set up Server-Sent Events for streaming
      res.setHeader('Content-Type', 'text/event-stream');
      res.setHeader('Cache-Control', 'no-cache');
      res.setHeader('Connection', 'keep-alive');
      res.setHeader('X-Accel-Buffering', 'no');

      let requestCompleted = false;

      // Handle client disconnect
      req.on('close', async () => {
        if (!requestCompleted) {
          await loadBalancer.releaseRequest(instance.id, request.id);
        }
      });

      try {
        // Perform streaming inference
        const stream = await modelHostingEngine.inferStream(request);
        
        for await (const chunk of stream) {
          const data = JSON.stringify({
            id: chunk.id,
            content: chunk.content,
            tokens: chunk.tokens,
            timestamp: chunk.timestamp,
            finished: chunk.finished || false
          });

          res.write(`data: ${data}\n\n`);
          
          if (chunk.finished) {
            requestCompleted = true;
            break;
          }
        }

        res.write('event: done\ndata: {}\n\n');
        res.end();

      } catch (error) {
        logger.error(`Streaming inference failed for request ${request.id}:`, error);
        
        const errorData = JSON.stringify({
          error: {
            code: error.name || 'STREAM_ERROR',
            message: error.message || 'Streaming inference failed'
          }
        });

        res.write(`data: ${errorData}\n\n`);
        res.end();

      } finally {
        await loadBalancer.releaseRequest(instance.id, request.id);
      }

    } catch (error) {
      logger.error(`Streaming setup failed for request ${request.id}:`, error);
      
      res.status(500).json({
        success: false,
        error: {
          code: error.name || 'STREAM_SETUP_ERROR',
          message: error.message || 'Failed to setup streaming inference'
        }
      });
    }
  })
);

// POST /api/v1/inference/batch - Batch inference request
router.post('/batch',
  validateRequest({
    requests: { 
      type: 'array', 
      required: true,
      minItems: 1,
      maxItems: 100,
      items: {
        modelId: { type: 'string', required: true },
        messages: { type: 'array', required: true },
        parameters: { type: 'object', required: false }
      }
    }
  }),
  asyncHandler(async (req, res) => {
    const { requests } = req.body;
    const tenantId = req.tenantId;
    const userId = req.userId;

    const batchRequests: InferenceRequest[] = requests.map((reqData: any, index: number) => ({
      id: `${req.requestId}-batch-${index}`,
      tenantId,
      userId,
      modelId: reqData.modelId,
      messages: reqData.messages,
      parameters: reqData.parameters,
      metadata: { batchId: req.requestId, batchIndex: index }
    }));

    try {
      const results: Array<{ index: number; success: boolean; response?: InferenceResponse; error?: any }> = [];

      // Process batch requests concurrently (with limits)
      const batchSize = 10; // Process 10 requests at a time
      for (let i = 0; i < batchRequests.length; i += batchSize) {
        const batch = batchRequests.slice(i, i + batchSize);
        const batchPromises = batch.map(async (request, batchIndex) => {
          const globalIndex = i + batchIndex;
          
          try {
            // Select instance
            const instance = await loadBalancer.selectInstance(request.modelId, request.id);
            
            if (!instance) {
              throw new Error(`No available instance for model ${request.modelId}`);
            }

            // Assign request
            await loadBalancer.assignRequest(instance.id, request.id);

            try {
              // Perform inference
              const response = await modelHostingEngine.infer(request);
              return {
                index: globalIndex,
                success: true,
                response
              };
            } finally {
              await loadBalancer.releaseRequest(instance.id, request.id);
            }

          } catch (error) {
            return {
              index: globalIndex,
              success: false,
              error: {
                code: error.name || 'BATCH_ERROR',
                message: error.message || 'Batch request failed'
              }
            };
          }
        });

        const batchResults = await Promise.all(batchPromises);
        results.push(...batchResults);
      }

      // Sort results by original index
      results.sort((a, b) => a.index - b.index);

      const successCount = results.filter(r => r.success).length;
      const failureCount = results.length - successCount;

      res.json({
        success: true,
        data: {
          batchId: req.requestId,
          totalRequests: results.length,
          successfulRequests: successCount,
          failedRequests: failureCount,
          results: results.map(result => ({
            index: result.index,
            success: result.success,
            response: result.response,
            error: result.error
          }))
        }
      });

    } catch (error) {
      logger.error(`Batch inference failed:`, error);
      
      res.status(500).json({
        success: false,
        error: {
          code: error.name || 'BATCH_PROCESSING_ERROR',
          message: error.message || 'Batch processing failed'
        }
      });
    }
  })
);

// GET /api/v1/inference/:requestId/status - Get inference status
router.get('/:requestId/status',
  asyncHandler(async (req, res) => {
    const { requestId } = req.params;

    try {
      // In production, this would query the actual request status
      // For now, return a mock response
      const status = {
        requestId,
        status: 'completed', // 'pending', 'processing', 'completed', 'failed'
        progress: 100,
        estimatedTimeRemaining: 0,
        createdAt: new Date().toISOString(),
        completedAt: new Date().toISOString()
      };

      res.json({
        success: true,
        data: status
      });

    } catch (error) {
      logger.error(`Failed to get status for request ${requestId}:`, error);
      
      res.status(500).json({
        success: false,
        error: {
          code: error.name || 'STATUS_ERROR',
          message: error.message || 'Failed to get request status'
        }
      });
    }
  })
);

// DELETE /api/v1/inference/:requestId - Cancel inference request
router.delete('/:requestId',
  asyncHandler(async (req, res) => {
    const { requestId } = req.params;

    try {
      // In production, this would cancel the actual request
      // For now, return success
      res.json({
        success: true,
        message: `Request ${requestId} cancelled successfully`
      });

    } catch (error) {
      logger.error(`Failed to cancel request ${requestId}:`, error);
      
      res.status(500).json({
        success: false,
        error: {
          code: error.name || 'CANCEL_ERROR',
          message: error.message || 'Failed to cancel request'
        }
      });
    }
  })
);

// GET /api/v1/inference/stats - Get inference statistics
router.get('/stats',
  asyncHandler(async (req, res) => {
    try {
      const stats = {
        totalRequests: 0, // Would be tracked in production
        activeRequests: 0,
        completedRequests: 0,
        failedRequests: 0,
        averageLatency: 0,
        requestsPerMinute: 0,
        models: await modelHostingEngine.getModels(),
        instanceMetrics: await loadBalancer.getInstanceMetrics()
      };

      res.json({
        success: true,
        data: stats
      });

    } catch (error) {
      logger.error('Failed to get inference stats:', error);
      
      res.status(500).json({
        success: false,
        error: {
          code: error.name || 'STATS_ERROR',
          message: error.message || 'Failed to get statistics'
        }
      });
    }
  })
);

export { router as inferenceRouter };