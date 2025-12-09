import express from 'express';
import Joi from 'joi';
import { Pool } from 'pg';
import { v4 as uuidv4 } from 'uuid';
import { asyncHandler, ValidationError, NotFoundError, AuthorizationError } from '../middleware/error';
import { requireRole } from '../middleware/auth';

const router = express.Router();
const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.NODE_ENV === 'production' ? { rejectUnauthorized: false } : false,
});

// Validation schemas
const createAgentSchema = Joi.object({
  name: Joi.string().min(1).max(255).required(),
  description: Joi.string().max(1000).optional(),
  type: Joi.string().valid('CHAT', 'ASSISTANT', 'WORKFLOW', 'CUSTOM').required(),
  modelConfig: Joi.object({
    provider: Joi.string().valid('openai', 'anthropic', 'cohere', 'huggingface').required(),
    modelName: Joi.string().required(),
    temperature: Joi.number().min(0).max(2).default(0.7),
    maxTokens: Joi.number().min(1).max(32000).default(1000),
    topP: Joi.number().min(0).max(1).default(1),
    frequencyPenalty: Joi.number().min(0).max(2).default(0),
    presencePenalty: Joi.number().min(0).max(2).default(0)
  }).required(),
  systemPrompt: Joi.string().required(),
  memoryConfig: Joi.object({
    shortTerm: Joi.object({
      enabled: Joi.boolean().default(true),
      maxTokens: Joi.number().min(0).max(16000).default(4000)
    }).required(),
    longTerm: Joi.object({
      enabled: Joi.boolean().default(false),
      maxDocuments: Joi.number().min(0).max(1000).default(100)
    }).required()
  }).required(),
  safetyConfig: Joi.object({
    contentFilter: Joi.boolean().default(true),
    maxOutputTokens: Joi.number().min(1).max(32000).default(2000),
    blockedTopics: Joi.array().items(Joi.string()).default([]),
    allowedTopics: Joi.array().items(Joi.string()).default([])
  }).required()
});

const updateAgentSchema = Joi.object({
  name: Joi.string().min(1).max(255).optional(),
  description: Joi.string().max(1000).optional(),
  modelConfig: Joi.object({
    provider: Joi.string().valid('openai', 'anthropic', 'cohere', 'huggingface'),
    modelName: Joi.string(),
    temperature: Joi.number().min(0).max(2),
    maxTokens: Joi.number().min(1).max(32000),
    topP: Joi.number().min(0).max(1),
    frequencyPenalty: Joi.number().min(0).max(2),
    presencePenalty: Joi.number().min(0).max(2)
  }).optional(),
  systemPrompt: Joi.string().optional(),
  memoryConfig: Joi.object({
    shortTerm: Joi.object({
      enabled: Joi.boolean(),
      maxTokens: Joi.number().min(0).max(16000)
    }),
    longTerm: Joi.object({
      enabled: Joi.boolean(),
      maxDocuments: Joi.number().min(0).max(1000)
    })
  }).optional(),
  safetyConfig: Joi.object({
    contentFilter: Joi.boolean(),
    maxOutputTokens: Joi.number().min(1).max(32000),
    blockedTopics: Joi.array().items(Joi.string()),
    allowedTopics: Joi.array().items(Joi.string())
  }).optional()
});

const invokeAgentSchema = Joi.object({
  input: Joi.string().required(),
  sessionId: Joi.string().optional(),
  metadata: Joi.object().optional(),
  stream: Joi.boolean().default(false)
});

// Get all agents for workspace
router.get('/', asyncHandler(async (req, res) => {
  const workspaceId = req.query.workspaceId as string;
  
  if (!workspaceId) {
    throw new ValidationError('Workspace ID required');
  }

  const result = await pool.query(
    `SELECT 
      id, name, description, type, status, version, 
      model_config, system_prompt, memory_config, 
      safety_config, created_at, updated_at, deployed_at
     FROM agents 
     WHERE workspace_id = $1 
     ORDER BY updated_at DESC`,
    [workspaceId]
  );

  res.json({
    success: true,
    data: result.rows
  });
}));

// Get specific agent
router.get('/:agentId', asyncHandler(async (req, res) => {
  const { agentId } = req.params;
  const workspaceId = req.query.workspaceId as string;

  if (!workspaceId) {
    throw new ValidationError('Workspace ID required');
  }

  const result = await pool.query(
    'SELECT * FROM agents WHERE id = $1 AND workspace_id = $2',
    [agentId, workspaceId]
  );

  if (result.rows.length === 0) {
    throw new NotFoundError('Agent not found');
  }

  res.json({
    success: true,
    data: result.rows[0]
  });
}));

// Create new agent
router.post('/', requireRole(['OWNER', 'ADMIN', 'MEMBER']), asyncHandler(async (req, res) => {
  const { error, value } = createAgentSchema.validate(req.body);
  if (error) {
    throw new ValidationError('Invalid agent configuration', { details: error.details });
  }

  const workspaceId = req.body.workspaceId || req.query.workspaceId;
  if (!workspaceId) {
    throw new ValidationError('Workspace ID required');
  }

  const agentId = uuidv4();
  const {
    name,
    description,
    type,
    modelConfig,
    systemPrompt,
    memoryConfig,
    safetyConfig
  } = value;

  const result = await pool.query(
    `INSERT INTO agents (
      id, workspace_id, name, description, type, status, version,
      model_config, system_prompt, memory_config, safety_config
    ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
    RETURNING *`,
    [
      agentId,
      workspaceId,
      name,
      description || null,
      type,
      'DRAFT',
      1,
      JSON.stringify(modelConfig),
      systemPrompt,
      JSON.stringify(memoryConfig),
      JSON.stringify(safetyConfig)
    ]
  );

  res.status(201).json({
    success: true,
    data: result.rows[0]
  });
}));

// Update agent
router.put('/:agentId', requireRole(['OWNER', 'ADMIN', 'MEMBER']), asyncHandler(async (req, res) => {
  const { agentId } = req.params;
  const workspaceId = req.query.workspaceId as string;

  if (!workspaceId) {
    throw new ValidationError('Workspace ID required');
  }

  const { error, value } = updateAgentSchema.validate(req.body);
  if (error) {
    throw new ValidationError('Invalid agent update', { details: error.details });
  }

  // Check if agent exists and user has access
  const existingAgent = await pool.query(
    'SELECT * FROM agents WHERE id = $1 AND workspace_id = $2',
    [agentId, workspaceId]
  );

  if (existingAgent.rows.length === 0) {
    throw new NotFoundError('Agent not found');
  }

  const currentAgent = existingAgent.rows[0];

  // Update agent
  const updatedData = {
    ...currentAgent,
    ...value,
    version: currentAgent.version + 1
  };

  const result = await pool.query(
    `UPDATE agents SET
      name = $3, description = $4, model_config = $5, system_prompt = $6,
      memory_config = $7, safety_config = $8, version = $9, updated_at = CURRENT_TIMESTAMP
     WHERE id = $1 AND workspace_id = $2
     RETURNING *`,
    [
      agentId,
      workspaceId,
      updatedData.name,
      updatedData.description,
      JSON.stringify(updatedData.modelConfig),
      updatedData.system_prompt,
      JSON.stringify(updatedData.memory_config),
      JSON.stringify(updatedData.safety_config),
      updatedData.version
    ]
  );

  res.json({
    success: true,
    data: result.rows[0]
  });
}));

// Deploy agent
router.post('/:agentId/deploy', requireRole(['OWNER', 'ADMIN']), asyncHandler(async (req, res) => {
  const { agentId } = req.params;
  const workspaceId = req.query.workspaceId as string;

  if (!workspaceId) {
    throw new ValidationError('Workspace ID required');
  }

  const result = await pool.query(
    'UPDATE agents SET status = $3, deployed_at = CURRENT_TIMESTAMP WHERE id = $1 AND workspace_id = $2 RETURNING *',
    [agentId, workspaceId, 'ACTIVE']
  );

  if (result.rows.length === 0) {
    throw new NotFoundError('Agent not found');
  }

  res.json({
    success: true,
    data: result.rows[0]
  });
}));

// Deactivate agent
router.post('/:agentId/deactivate', requireRole(['OWNER', 'ADMIN']), asyncHandler(async (req, res) => {
  const { agentId } = req.params;
  const workspaceId = req.query.workspaceId as string;

  if (!workspaceId) {
    throw new ValidationError('Workspace ID required');
  }

  const result = await pool.query(
    'UPDATE agents SET status = $3 WHERE id = $1 AND workspace_id = $2 RETURNING *',
    [agentId, workspaceId, 'INACTIVE']
  );

  if (result.rows.length === 0) {
    throw new NotFoundError('Agent not found');
  }

  res.json({
    success: true,
    data: result.rows[0]
  });
}));

// Delete agent
router.delete('/:agentId', requireRole(['OWNER', 'ADMIN']), asyncHandler(async (req, res) => {
  const { agentId } = req.params;
  const workspaceId = req.query.workspaceId as string;

  if (!workspaceId) {
    throw new ValidationError('Workspace ID required');
  }

  const result = await pool.query(
    'DELETE FROM agents WHERE id = $1 AND workspace_id = $2 RETURNING id',
    [agentId, workspaceId]
  );

  if (result.rows.length === 0) {
    throw new NotFoundError('Agent not found');
  }

  res.json({
    success: true,
    message: 'Agent deleted successfully'
  });
}));

// Invoke agent
router.post('/:agentId/invoke', asyncHandler(async (req, res) => {
  const { agentId } = req.params;
  const workspaceId = req.query.workspaceId as string;

  if (!workspaceId) {
    throw new ValidationError('Workspace ID required');
  }

  const { error, value } = invokeAgentSchema.validate(req.body);
  if (error) {
    throw new ValidationError('Invalid invocation request', { details: error.details });
  }

  const { input, sessionId, metadata, stream } = value;

  // Get agent details
  const agentResult = await pool.query(
    'SELECT * FROM agents WHERE id = $1 AND workspace_id = $2 AND status = $3',
    [agentId, workspaceId, 'ACTIVE']
  );

  if (agentResult.rows.length === 0) {
    throw new NotFoundError('Active agent not found');
  }

  const agent = agentResult.rows[0];

  // Create or get conversation
  let conversationId;
  if (sessionId) {
    const convResult = await pool.query(
      'SELECT id FROM conversations WHERE agent_id = $1 AND session_id = $2',
      [agentId, sessionId]
    );
    
    if (convResult.rows.length > 0) {
      conversationId = convResult.rows[0].id;
    }
  }

  if (!conversationId) {
    const newConvId = uuidv4();
    const newSessionId = sessionId || uuidv4();
    
    await pool.query(
      'INSERT INTO conversations (id, agent_id, session_id, user_id, metadata, status) VALUES ($1, $2, $3, $4, $5, $6)',
      [newConvId, agentId, newSessionId, req.user?.id || null, JSON.stringify(metadata || {}), 'ACTIVE']
    );
    
    conversationId = newConvId;
  }

  // Save user message
  const userMessageId = uuidv4();
  await pool.query(
    'INSERT INTO messages (id, conversation_id, role, content, metadata) VALUES ($1, $2, $3, $4, $5)',
    [userMessageId, conversationId, 'user', input, JSON.stringify(metadata || {})]
  );

  // TODO: Here you would integrate with the actual agent engine
  // For now, return a mock response
  const mockResponse = {
    response: `Hello! I'm ${agent.name}. I received your message: "${input}". This is a mock response from the agent engine.`,
    sessionId: sessionId || 'new-session',
    tokensUsed: Math.floor(input.length / 4), // Rough estimate
    citations: [],
    cost: 0.001, // Mock cost
    latency: Math.random() * 1000, // Mock latency
    metadata: {
      agentId,
      conversationId,
      modelUsed: agent.model_config.provider
    }
  };

  // Save assistant message
  const assistantMessageId = uuidv4();
  await pool.query(
    'INSERT INTO messages (id, conversation_id, role, content, tokens) VALUES ($1, $2, $3, $4, $5)',
    [assistantMessageId, conversationId, 'assistant', mockResponse.response, mockResponse.tokensUsed]
  );

  res.json({
    success: true,
    data: mockResponse
  });
}));

// Get agent conversations
router.get('/:agentId/conversations', asyncHandler(async (req, res) => {
  const { agentId } = req.params;
  const workspaceId = req.query.workspaceId as string;
  const limit = parseInt(req.query.limit as string) || 50;
  const offset = parseInt(req.query.offset as string) || 0;

  if (!workspaceId) {
    throw new ValidationError('Workspace ID required');
  }

  const result = await pool.query(
    `SELECT 
      c.id, c.session_id, c.status, c.created_at, c.updated_at,
      COUNT(m.id) as message_count
     FROM conversations c
     LEFT JOIN messages m ON c.id = m.conversation_id
     WHERE c.agent_id = $1
     GROUP BY c.id, c.session_id, c.status, c.created_at, c.updated_at
     ORDER BY c.updated_at DESC
     LIMIT $2 OFFSET $3`,
    [agentId, limit, offset]
  );

  res.json({
    success: true,
    data: result.rows
  });
}));

// Get conversation messages
router.get('/conversations/:conversationId/messages', asyncHandler(async (req, res) => {
  const { conversationId } = req.params;
  const limit = parseInt(req.query.limit as string) || 100;
  const offset = parseInt(req.query.offset as string) || 0;

  const result = await pool.query(
    'SELECT id, role, content, tokens, metadata, citations, created_at FROM messages WHERE conversation_id = $1 ORDER BY created_at ASC LIMIT $2 OFFSET $3',
    [conversationId, limit, offset]
  );

  res.json({
    success: true,
    data: result.rows
  });
}));

export { router as agentRouter };