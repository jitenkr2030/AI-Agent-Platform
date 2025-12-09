import express from 'express';
import cors from 'cors';
import winston from 'winston';
import { Queue } from 'bullmq';
import IORedis from 'ioredis';
import { v4 as uuidv4 } from 'uuid';
import { AgentEngine } from './engine/agent-engine';
import { MemoryManager } from './services/memory-manager';
import { ActionAdapter } from './services/action-adapter';
import { PolicyEngine } from './services/policy-engine';
import { SafetyEngine } from './services/safety-engine';
import { asyncHandler } from '../api-gateway/src/middleware/error';

const app = express();
const PORT = process.env.PORT || 3001;

// Redis connection for queues and caching
const redis = new IORedis(process.env.REDIS_URL || 'redis://localhost:6379');

// Agent queue for processing
const agentQueue = new Queue('agent-processing', {
  connection: redis
});

// Logger
const logger = winston.createLogger({
  level: 'info',
  format: winston.format.combine(
    winston.format.timestamp(),
    winston.format.errors({ stack: true }),
    winston.format.json()
  ),
  transports: [
    new winston.transports.Console(),
    new winston.transports.File({ filename: 'logs/agent-engine.log' })
  ]
});

// Initialize engines
const agentEngine = new AgentEngine(logger);
const memoryManager = new MemoryManager(redis, logger);
const actionAdapter = new ActionAdapter(logger);
const policyEngine = new PolicyEngine(logger);
const safetyEngine = new SafetyEngine(logger);

// Middleware
app.use(cors());
app.use(express.json({ limit: '10mb' }));

// Request ID middleware
app.use((req, res, next) => {
  req.id = uuidv4();
  res.setHeader('X-Request-ID', req.id);
  next();
});

// Health check
app.get('/health', (req, res) => {
  res.json({
    status: 'healthy',
    service: 'agent-engine',
    timestamp: new Date().toISOString(),
    uptime: process.uptime()
  });
});

// Invoke agent endpoint
app.post('/invoke', asyncHandler(async (req, res) => {
  const { agentId, input, sessionId, context, options } = req.body;

  if (!agentId || !input) {
    return res.status(400).json({
      error: 'Bad Request',
      message: 'Agent ID and input are required'
    });
  }

  try {
    // Create invocation request
    const requestId = uuidv4();
    const invocationRequest = {
      requestId,
      agentId,
      input,
      sessionId: sessionId || uuidv4(),
      context: context || {},
      options: {
        stream: options?.stream || false,
        temperature: options?.temperature,
        maxTokens: options?.maxTokens
      },
      timestamp: new Date().toISOString()
    };

    // Add to queue for processing
    await agentQueue.add('invoke-agent', invocationRequest, {
      attempts: 3,
      backoff: {
        type: 'exponential',
        delay: 2000
      }
    });

    // For synchronous processing (non-streaming), wait for result
    if (!options?.stream) {
      // In a real implementation, you would use a promise-based approach
      // For now, return a mock response
      const response = await agentEngine.invokeAgent(invocationRequest);
      
      res.json({
        success: true,
        data: response
      });
    } else {
      // For streaming, return immediately with session info
      res.json({
        success: true,
        data: {
          sessionId: invocationRequest.sessionId,
          streamUrl: `/stream/${requestId}`,
          status: 'processing'
        }
      });
    }
  } catch (error) {
    logger.error('Agent invocation failed', {
      error: error.message,
      stack: error.stack,
      requestId: req.id,
      agentId,
      input
    });

    res.status(500).json({
      error: 'Internal Server Error',
      message: 'Agent invocation failed',
      requestId: req.id
    });
  }
}));

// Get agent status
app.get('/agents/:agentId/status', asyncHandler(async (req, res) => {
  const { agentId } = req.params;
  
  try {
    const status = await agentEngine.getAgentStatus(agentId);
    
    res.json({
      success: true,
      data: status
    });
  } catch (error) {
    res.status(500).json({
      error: 'Internal Server Error',
      message: 'Failed to get agent status',
      requestId: req.id
    });
  }
}));

// Get agent memory
app.get('/agents/:agentId/memory', asyncHandler(async (req, res) => {
  const { agentId } = req.params;
  const sessionId = req.query.sessionId as string;
  
  try {
    const memory = await memoryManager.getMemory(agentId, sessionId);
    
    res.json({
      success: true,
      data: memory
    });
  } catch (error) {
    res.status(500).json({
      error: 'Internal Server Error',
      message: 'Failed to get agent memory',
      requestId: req.id
    });
  }
}));

// Clear agent memory
app.delete('/agents/:agentId/memory', asyncHandler(async (req, res) => {
  const { agentId } = req.params;
  const sessionId = req.query.sessionId as string;
  
  try {
    await memoryManager.clearMemory(agentId, sessionId);
    
    res.json({
      success: true,
      message: 'Memory cleared successfully'
    });
  } catch (error) {
    res.status(500).json({
      error: 'Internal Server Error',
      message: 'Failed to clear agent memory',
      requestId: req.id
    });
  }
}));

// Execute action
app.post('/actions/execute', asyncHandler(async (req, res) => {
  const { actionType, parameters, agentId } = req.body;
  
  try {
    const result = await actionAdapter.executeAction(actionType, parameters, agentId);
    
    res.json({
      success: true,
      data: result
    });
  } catch (error) {
    logger.error('Action execution failed', {
      error: error.message,
      actionType,
      agentId,
      requestId: req.id
    });

    res.status(500).json({
      error: 'Action Execution Failed',
      message: error.message,
      requestId: req.id
    });
  }
}));

// Validate agent safety
app.post('/safety/validate', asyncHandler(async (req, res) => {
  const { content, agentId, context } = req.body;
  
  try {
    const validation = await safetyEngine.validateContent(content, agentId, context);
    
    res.json({
      success: true,
      data: validation
    });
  } catch (error) {
    res.status(500).json({
      error: 'Safety Check Failed',
      message: 'Failed to validate content safety',
      requestId: req.id
    });
  }
}));

// Check policy compliance
app.post('/policy/check', asyncHandler(async (req, res) => {
  const { action, context, agentId } = req.body;
  
  try {
    const compliance = await policyEngine.checkCompliance(action, context, agentId);
    
    res.json({
      success: true,
      data: compliance
    });
  } catch (error) {
    res.status(500).json({
      error: 'Policy Check Failed',
      message: 'Failed to check policy compliance',
      requestId: req.id
    });
  }
}));

// Stream response (WebSocket implementation would go here)
// For now, return a simple endpoint
app.get('/stream/:requestId', (req, res) => {
  res.json({
    message: 'Streaming endpoint - implement WebSocket for real-time responses',
    requestId: req.params.requestId
  });
});

// Error handling
app.use((error: any, req: any, res: any, next: any) => {
  logger.error('Agent Engine Error', {
    error: error.message,
    stack: error.stack,
    requestId: req.id
  });

  res.status(500).json({
    error: 'Agent Engine Error',
    message: error.message,
    requestId: req.id
  });
});

// Process queue jobs
agentQueue.process('invoke-agent', 10, async (job) => {
  const { requestId, agentId, input, sessionId, context, options } = job.data;
  
  logger.info('Processing agent invocation', {
    requestId,
    agentId,
    sessionId
  });

  try {
    const result = await agentEngine.invokeAgent({
      requestId,
      agentId,
      input,
      sessionId,
      context,
      options,
      timestamp: job.data.timestamp
    });

    return result;
  } catch (error) {
    logger.error('Agent invocation job failed', {
      error: error.message,
      requestId,
      agentId
    });
    
    throw error;
  }
});

const server = app.listen(PORT, () => {
  logger.info(`Agent Engine started on port ${PORT}`);
});

export default app;