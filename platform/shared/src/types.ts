import { z } from 'zod';

// Base schemas
export const IdSchema = z.string().uuid();
export const TimestampSchema = z.string().datetime();
export const EmailSchema = z.string().email();
export const NameSchema = z.string().min(1).max(255);

// Core entity schemas
export const TenantSchema = z.object({
  id: IdSchema,
  name: NameSchema,
  slug: z.string().regex(/^[a-z0-9-]+$/),
  status: z.enum(['ACTIVE', 'INACTIVE', 'SUSPENDED']),
  createdAt: TimestampSchema,
  updatedAt: TimestampSchema,
  settings: z.record(z.any()).optional(),
});

export const UserSchema = z.object({
  id: IdSchema,
  tenantId: IdSchema,
  email: EmailSchema,
  name: NameSchema,
  role: z.enum(['OWNER', 'ADMIN', 'MEMBER', 'VIEWER']),
  status: z.enum(['ACTIVE', 'INACTIVE', 'PENDING']),
  lastLoginAt: TimestampSchema.optional(),
  createdAt: TimestampSchema,
  updatedAt: TimestampSchema,
  preferences: z.record(z.any()).optional(),
});

export const WorkspaceSchema = z.object({
  id: IdSchema,
  tenantId: IdSchema,
  name: NameSchema,
  description: z.string().optional(),
  type: z.enum(['TEAM', 'PERSONAL', 'ENTERPRISE']),
  settings: z.record(z.any()).optional(),
  createdAt: TimestampSchema,
  updatedAt: TimestampSchema,
});

export const AgentSchema = z.object({
  id: IdSchema,
  workspaceId: IdSchema,
  name: NameSchema,
  description: z.string().optional(),
  type: z.enum(['CHAT', 'ASSISTANT', 'WORKFLOW', 'CUSTOM']),
  status: z.enum(['DRAFT', 'ACTIVE', 'INACTIVE', 'ERROR']),
  version: z.number(),
  modelConfig: z.object({
    provider: z.string(),
    modelName: z.string(),
    temperature: z.number().min(0).max(2),
    maxTokens: z.number().min(1).max(32000),
    topP: z.number().min(0).max(1),
    frequencyPenalty: z.number().min(0).max(2),
    presencePenalty: z.number().min(0).max(2),
  }),
  systemPrompt: z.string(),
  memoryConfig: z.object({
    shortTerm: z.object({
      enabled: z.boolean(),
      maxTokens: z.number(),
    }),
    longTerm: z.object({
      enabled: z.boolean(),
      maxDocuments: z.number(),
    }),
  }),
  connectors: z.array(z.object({
    id: IdSchema,
    name: z.string(),
    type: z.string(),
    config: z.record(z.any()),
    enabled: z.boolean(),
  })),
  safetyConfig: z.object({
    contentFilter: z.boolean(),
    maxOutputTokens: z.number(),
    blockedTopics: z.array(z.string()),
    allowedTopics: z.array(z.string()),
  }),
  createdAt: TimestampSchema,
  updatedAt: TimestampSchema,
  deployedAt: TimestampSchema.optional(),
});

export const ConversationSchema = z.object({
  id: IdSchema,
  agentId: IdSchema,
  sessionId: z.string(),
  userId: IdSchema.optional(),
  metadata: z.record(z.any()).optional(),
  status: z.enum(['ACTIVE', 'COMPLETED', 'ERROR']),
  createdAt: TimestampSchema,
  updatedAt: TimestampSchema,
});

export const MessageSchema = z.object({
  id: IdSchema,
  conversationId: IdSchema,
  role: z.enum(['user', 'assistant', 'system']),
  content: z.string(),
  tokens: z.number().optional(),
  metadata: z.record(z.any()).optional(),
  citations: z.array(z.object({
    source: z.string(),
    relevance: z.number().min(0).max(1),
    metadata: z.record(z.any()).optional(),
  })).optional(),
  createdAt: TimestampSchema,
});

export const KnowledgeBaseSchema = z.object({
  id: IdSchema,
  workspaceId: IdSchema,
  name: NameSchema,
  description: z.string().optional(),
  type: z.enum(['DOCUMENTS', 'API', 'DATABASE', 'WIKI']),
  config: z.record(z.any()),
  status: z.enum(['ACTIVE', 'INACTIVE', 'PROCESSING']),
  totalDocuments: z.number().default(0),
  totalVectors: z.number().default(0),
  lastSyncedAt: TimestampSchema.optional(),
  createdAt: TimestampSchema,
  updatedAt: TimestampSchema,
});

export const DocumentSchema = z.object({
  id: IdSchema,
  knowledgeBaseId: IdSchema,
  title: z.string(),
  content: z.string(),
  contentType: z.enum(['TEXT', 'HTML', 'PDF', 'MARKDOWN', 'JSON']),
  source: z.string(),
  metadata: z.record(z.any()).optional(),
  chunkingConfig: z.object({
    method: z.enum(['FIXED_SIZE', 'SEMANTIC', 'PARAGRAPH']),
    chunkSize: z.number(),
    chunkOverlap: z.number(),
  }),
  embeddingStatus: z.enum(['PENDING', 'PROCESSING', 'COMPLETED', 'FAILED']),
  vectorIds: z.array(z.string()).optional(),
  createdAt: TimestampSchema,
  updatedAt: TimestampSchema,
});

export const VectorSchema = z.object({
  id: IdSchema,
  documentId: IdSchema,
  knowledgeBaseId: IdSchema,
  vectorId: z.string(),
  embedding: z.array(z.number()),
  metadata: z.record(z.any()),
  chunkIndex: z.number(),
  chunkSize: z.number(),
  createdAt: TimestampSchema,
});

export const UsageMetricsSchema = z.object({
  id: IdSchema,
  tenantId: IdSchema,
  workspaceId: IdSchema,
  agentId: IdSchema,
  userId: IdSchema,
  conversationId: IdSchema,
  resourceType: z.enum(['TOKENS_IN', 'TOKENS_OUT', 'VECTOR_QUERIES', 'GPU_MINUTES', 'STORAGE_GB', 'API_CALLS']),
  quantity: z.number(),
  cost: z.number(),
  timestamp: TimestampSchema,
  metadata: z.record(z.any()).optional(),
});

export const BillingAccountSchema = z.object({
  id: IdSchema,
  tenantId: IdSchema,
  status: z.enum(['ACTIVE', 'PAST_DUE', 'SUSPENDED']),
  plan: z.enum(['FREE', 'STARTER', 'PRO', 'ENTERPRISE']),
  billingEmail: EmailSchema,
  currency: z.string().default('USD'),
  currentPeriodStart: TimestampSchema,
  currentPeriodEnd: TimestampSchema,
  createdAt: TimestampSchema,
  updatedAt: TimestampSchema,
});

export const UsageRecordSchema = z.object({
  id: IdSchema,
  billingAccountId: IdSchema,
  period: z.string(), // YYYY-MM
  resourceType: z.enum(['TOKENS', 'GPU_MINUTES', 'STORAGE', 'API_CALLS']),
  quantity: z.number(),
  unitCost: z.number(),
  totalCost: z.number(),
  createdAt: TimestampSchema,
});

export const AlertSchema = z.object({
  id: IdSchema,
  tenantId: IdSchema,
  type: z.enum(['COST_THRESHOLD', 'USAGE_QUOTA', 'PERFORMANCE', 'ERROR', 'SAFETY']),
  severity: z.enum(['LOW', 'MEDIUM', 'HIGH', 'CRITICAL']),
  message: z.string(),
  status: z.enum(['OPEN', 'ACKNOWLEDGED', 'RESOLVED']),
  metadata: z.record(z.any()).optional(),
  createdAt: TimestampSchema,
  resolvedAt: TimestampSchema.optional(),
});

// API Request/Response schemas
export const CreateAgentRequestSchema = z.object({
  name: NameSchema,
  description: z.string().optional(),
  type: z.enum(['CHAT', 'ASSISTANT', 'WORKFLOW', 'CUSTOM']),
  modelConfig: z.object({
    provider: z.string(),
    modelName: z.string(),
    temperature: z.number().min(0).max(2),
    maxTokens: z.number().min(1).max(32000),
    topP: z.number().min(0).max(1),
    frequencyPenalty: z.number().min(0).max(2),
    presencePenalty: z.number().min(0).max(2),
  }),
  systemPrompt: z.string(),
  memoryConfig: z.object({
    shortTerm: z.object({
      enabled: z.boolean(),
      maxTokens: z.number(),
    }),
    longTerm: z.object({
      enabled: z.boolean(),
      maxDocuments: z.number(),
    }),
  }),
  safetyConfig: z.object({
    contentFilter: z.boolean(),
    maxOutputTokens: z.number(),
    blockedTopics: z.array(z.string()),
    allowedTopics: z.array(z.string()),
  }),
});

export const InvokeAgentRequestSchema = z.object({
  input: z.string(),
  sessionId: z.string().optional(),
  metadata: z.record(z.any()).optional(),
  stream: z.boolean().default(false),
});

export const InvokeAgentResponseSchema = z.object({
  response: z.string(),
  sessionId: z.string(),
  tokensUsed: z.number(),
  citations: z.array(z.object({
    source: z.string(),
    relevance: z.number().min(0).max(1),
    metadata: z.record(z.any()).optional(),
  })).optional(),
  cost: z.number(),
  latency: z.number(),
  metadata: z.record(z.any()).optional(),
});

export const IngestDocumentRequestSchema = z.object({
  knowledgeBaseId: IdSchema,
  title: z.string(),
  content: z.string(),
  contentType: z.enum(['TEXT', 'HTML', 'PDF', 'MARKDOWN', 'JSON']),
  source: z.string(),
  metadata: z.record(z.any()).optional(),
  chunkingConfig: z.object({
    method: z.enum(['FIXED_SIZE', 'SEMANTIC', 'PARAGRAPH']),
    chunkSize: z.number(),
    chunkOverlap: z.number(),
  }),
});

// Type exports
export type Tenant = z.infer<typeof TenantSchema>;
export type User = z.infer<typeof UserSchema>;
export type Workspace = z.infer<typeof WorkspaceSchema>;
export type Agent = z.infer<typeof AgentSchema>;
export type Conversation = z.infer<typeof ConversationSchema>;
export type Message = z.infer<typeof MessageSchema>;
export type KnowledgeBase = z.infer<typeof KnowledgeBaseSchema>;
export type Document = z.infer<typeof DocumentSchema>;
export type Vector = z.infer<typeof VectorSchema>;
export type UsageMetrics = z.infer<typeof UsageMetricsSchema>;
export type BillingAccount = z.infer<typeof BillingAccountSchema>;
export type UsageRecord = z.infer<typeof UsageRecordSchema>;
export type Alert = z.infer<typeof AlertSchema>;

export type CreateAgentRequest = z.infer<typeof CreateAgentRequestSchema>;
export type InvokeAgentRequest = z.infer<typeof InvokeAgentRequestSchema>;
export type InvokeAgentResponse = z.infer<typeof InvokeAgentResponseSchema>;
export type IngestDocumentRequest = z.infer<typeof IngestDocumentRequestSchema>;