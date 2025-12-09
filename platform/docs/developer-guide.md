# AI Agent Platform - Developer Guide

## Table of Contents

1. [Getting Started](#getting-started)
2. [Quick Start Tutorial](#quick-start-tutorial)
3. [Agent Development](#agent-development)
4. [Knowledge Base Integration](#knowledge-base-integration)
5. [Advanced Features](#advanced-features)
6. [Best Practices](#best-practices)
7. [Troubleshooting](#troubleshooting)

## Getting Started

### Prerequisites

- Node.js 18+ or Python 3.11+
- API key from [AI Agent Platform](https://platform.ai-agent-platform.com)
- Basic understanding of REST APIs and webhooks

### Installation

#### Using npm
```bash
npm install @ai-agent-platform/sdk
```

#### Using pip
```bash
pip install ai-agent-platform
```

#### Using yarn
```bash
yarn add @ai-agent-platform/sdk
```

### Basic Setup

```javascript
const { APIClient } = require('@ai-agent-platform/sdk');

// Initialize client
const client = new APIClient({
  baseURL: 'https://api.your-domain.com/api/v1/',
  apiKey: 'your-api-key', // Get from dashboard
  workspaceId: 'your-workspace-id'
});
```

### Authentication

1. Sign up at [AI Agent Platform](https://platform.ai-agent-platform.com)
2. Create a workspace
3. Generate an API key from your workspace settings
4. Use the API key in your client initialization

## Quick Start Tutorial

Let's build a simple customer support agent in 5 minutes.

### Step 1: Create Your First Agent

```javascript
const agent = await client.agents.create({
  name: 'Customer Support Bot',
  description: 'Handles customer inquiries and support tickets',
  type: 'CHAT',
  modelConfig: {
    provider: 'openai',
    modelName: 'gpt-4',
    temperature: 0.7,
    maxTokens: 1000,
    topP: 1.0,
    frequencyPenalty: 0.0,
    presencePenalty: 0.0
  },
  systemPrompt: `You are a helpful customer support representative for our company.
  
Your responsibilities:
- Answer customer questions politely and professionally
- Provide accurate information about our products and services
- Escalate complex issues to human agents when necessary
- Always be courteous and empathetic

Guidelines:
- Never make up information you don't know
- If you don't know something, say so honestly
- Always offer to escalate if the customer needs human assistance
- Keep responses concise but informative`,
  memoryConfig: {
    shortTerm: {
      enabled: true,
      maxTokens: 4000
    },
    longTerm: {
      enabled: false,
      maxDocuments: 100
    }
  },
  safetyConfig: {
    contentFilter: true,
    maxOutputTokens: 2000,
    blockedTopics: ['politics', 'religion', 'personal health advice'],
    allowedTopics: []
  }
});

console.log('Agent created:', agent.id);
```

### Step 2: Create a Knowledge Base

```javascript
const knowledgeBase = await client.rag.knowledgeBases.create({
  name: 'Customer Support Knowledge Base',
  description: 'FAQs, product documentation, and support guides',
  type: 'DOCUMENTS',
  config: {
    embeddingModel: 'text-embedding-ada-002',
    chunkSize: 1000,
    chunkOverlap: 200
  }
});

console.log('Knowledge base created:', knowledgeBase.id);
```

### Step 3: Add Documents

Upload your support documentation:

```javascript
// Upload PDF document
const fs = require('fs');

const document = await client.rag.documents.upload({
  knowledgeBaseId: knowledgeBase.id,
  file: fs.createReadStream('./support-guide.pdf'),
  title: 'Customer Support Guide',
  metadata: {
    category: 'support',
    department: 'customer-service'
  }
});

console.log('Document uploaded:', document.id);
```

Or add text content directly:

```javascript
const textContent = `
Frequently Asked Questions

Q: How do I reset my password?
A: Click the "Forgot Password" link on the login page and follow the instructions.

Q: How long does shipping take?
A: Standard shipping takes 3-5 business days. Express shipping takes 1-2 business days.

Q: What is your return policy?
A: We offer 30-day returns for unused items in original packaging.
`;

const document = await client.rag.documents.create({
  knowledgeBaseId: knowledgeBase.id,
  title: 'FAQ Document',
  content: textContent,
  source: 'faq-upload',
  metadata: {
    category: 'faq',
    type: 'text'
  },
  chunkingConfig: {
    method: 'PARAGRAPH',
    chunkSize: 800,
    chunkOverlap: 100
  }
});
```

### Step 4: Test Your Agent

```javascript
const response = await client.agents.invoke(agent.id, {
  input: 'How do I reset my password?',
  sessionId: 'user-session-123',
  metadata: {
    userId: 'user-456',
    channel: 'web'
  }
});

console.log('Agent Response:', response.response);
console.log('Citations:', response.citations);
console.log('Cost:', response.cost);
console.log('Tokens Used:', response.tokensUsed);
```

### Step 5: Deploy to Production

```javascript
// Deploy the agent
await client.agents.deploy(agent.id);

console.log('Agent deployed successfully!');
```

## Agent Development

### Agent Types

#### 1. Chat Agent
Simple conversational agent for customer support, FAQ bots, etc.

```javascript
{
  type: 'CHAT',
  systemPrompt: 'You are a helpful assistant...'
}
```

#### 2. Assistant Agent
Task-oriented agent that can perform actions and integrations.

```javascript
{
  type: 'ASSISTANT',
  systemPrompt: 'You are a personal assistant that can help with scheduling...',
  connectors: [
    {
      id: 'calendar-connector',
      name: 'Google Calendar',
      type: 'calendar',
      config: { ... },
      enabled: true
    }
  ]
}
```

#### 3. Workflow Agent
Agent that follows specific workflows and business processes.

```javascript
{
  type: 'WORKFLOW',
  systemPrompt: 'You are a loan application processor...',
  memoryConfig: {
    shortTerm: { enabled: true, maxTokens: 8000 },
    longTerm: { enabled: true, maxDocuments: 500 }
  }
}
```

#### 4. Custom Agent
Fully customizable agent with specific behavior patterns.

```javascript
{
  type: 'CUSTOM',
  systemPrompt: 'You are a specialized legal assistant...',
  safetyConfig: {
    contentFilter: true,
    maxOutputTokens: 4000,
    blockedTopics: ['unauthorized legal advice']
  }
}
```

### Model Configuration

#### OpenAI Models
```javascript
{
  modelConfig: {
    provider: 'openai',
    modelName: 'gpt-4', // or 'gpt-4-turbo', 'gpt-3.5-turbo'
    temperature: 0.7,   // 0.0 (deterministic) to 2.0 (creative)
    maxTokens: 1000,    // Maximum response length
    topP: 1.0,          // Nucleus sampling (0.0 to 1.0)
    frequencyPenalty: 0.0, // Reduce repetition (-2.0 to 2.0)
    presencePenalty: 0.0   // Encourage new topics (-2.0 to 2.0)
  }
}
```

#### Anthropic Claude Models
```javascript
{
  modelConfig: {
    provider: 'anthropic',
    modelName: 'claude-3-sonnet', // or 'claude-3-opus', 'claude-3-haiku'
    temperature: 0.7,
    maxTokens: 1000,
    topP: 1.0,
    frequencyPenalty: 0.0,
    presencePenalty: 0.0
  }
}
```

### Memory Configuration

#### Short-term Memory
Stores conversation context within a session.

```javascript
{
  memoryConfig: {
    shortTerm: {
      enabled: true,
      maxTokens: 4000  // Typical: 2000-8000 tokens
    }
  }
}
```

#### Long-term Memory
Stores important information across sessions.

```javascript
{
  memoryConfig: {
    longTerm: {
      enabled: true,
      maxDocuments: 100  // Maximum documents to remember
    }
  }
}
```

### Safety Configuration

```javascript
{
  safetyConfig: {
    contentFilter: true,           // Enable content moderation
    maxOutputTokens: 2000,         // Limit response length
    blockedTopics: [               // Topics to avoid
      'politics',
      'religion',
      'medical advice',
      'financial advice'
    ],
    allowedTopics: [               // Topics explicitly allowed
      'product information',
      'technical support'
    ]
  }
}
```

## Knowledge Base Integration

### Document Processing

#### File Upload
```javascript
// Supported formats: PDF, TXT, HTML, MD, DOCX
const document = await client.rag.documents.upload({
  knowledgeBaseId: kb.id,
  file: fileStream,
  title: 'Product Manual',
  metadata: {
    version: '2.1',
    language: 'en',
    department: 'engineering'
  }
});
```

#### Text Input
```javascript
const document = await client.rag.documents.create({
  knowledgeBaseId: kb.id,
  title: 'API Documentation',
  content: `# API Documentation

## Authentication

All API requests require authentication...

## Endpoints

### GET /users
Retrieve user information...`,
  source: 'api-docs-v2',
  contentType: 'MARKDOWN'
});
```

### Chunking Strategies

#### Fixed Size
```javascript
{
  chunkingConfig: {
    method: 'FIXED_SIZE',
    chunkSize: 1000,      // Characters per chunk
    chunkOverlap: 200     // Overlap between chunks
  }
}
```

#### Semantic
```javascript
{
  chunkingConfig: {
    method: 'SEMANTIC',
    chunkSize: 1000,
    chunkOverlap: 200,
    similarityThreshold: 0.7
  }
}
```

#### Paragraph
```javascript
{
  chunkingConfig: {
    method: 'PARAGRAPH',
    chunkSize: 800,
    chunkOverlap: 100
  }
}
```

### Retrieval

#### Basic Retrieval
```javascript
const results = await client.rag.retrieve({
  knowledgeBaseId: kb.id,
  query: 'password reset instructions',
  limit: 10
});
```

#### Filtered Retrieval
```javascript
const results = await client.rag.retrieve({
  knowledgeBaseId: kb.id,
  query: 'shipping policy',
  limit: 5,
  filter: {
    category: 'policy',
    department: 'operations'
  }
});
```

#### RAG Generation
```javascript
const response = await client.rag.generate({
  knowledgeBaseId: kb.id,
  query: 'How do I change my shipping address?',
  context: {
    userType: 'premium'
  },
  modelConfig: {
    temperature: 0.5,
    maxTokens: 500
  }
});
```

## Advanced Features

### Streaming Responses

For real-time agent responses:

```javascript
// WebSocket connection
const ws = new WebSocket('wss://api.your-domain.com/api/v1/ws');

// Authenticate
ws.send(JSON.stringify({
  type: 'auth',
  token: 'your-jwt-token'
}));

// Stream invocation
ws.send(JSON.stringify({
  type: 'invoke',
  agentId: agent.id,
  input: 'Tell me about your products',
  sessionId: 'session-123'
}));

// Receive chunks
ws.onmessage = (event) => {
  const message = JSON.parse(event.data);
  if (message.type === 'response_chunk') {
    process.stdout.write(message.data.content);
  } else if (message.type === 'response_complete') {
    console.log('\n[Response complete]');
  }
};
```

### Connectors

#### Slack Integration
```javascript
const connector = await client.connectors.create({
  name: 'Slack Workspace',
  type: 'slack',
  config: {
    workspaceId: 'T1234567890',
    botToken: 'xoxb-your-bot-token',
    signingSecret: 'your-signing-secret'
  }
});
```

#### Email Integration
```javascript
const connector = await client.connectors.create({
  name: 'Email Service',
  type: 'email',
  config: {
    provider: 'sendgrid',
    apiKey: 'your-sendgrid-api-key',
    fromEmail: 'noreply@your-domain.com'
  }
});
```

#### CRM Integration
```javascript
const connector = await client.connectors.create({
  name: 'Salesforce CRM',
  type: 'crm',
  config: {
    instanceUrl: 'https://your-instance.salesforce.com',
    clientId: 'your-client-id',
    clientSecret: 'your-client-secret',
    username: 'integration-user@your-domain.com'
  }
});
```

### Webhooks

#### Setting Up Webhooks
```javascript
const webhook = await client.webhooks.create({
  name: 'Agent Events',
  url: 'https://your-app.com/webhooks/agent-events',
  events: [
    'agent.invoked',
    'agent.completed',
    'agent.error',
    'usage.limit_reached'
  ],
  secret: 'your-webhook-secret'
});
```

#### Verifying Webhooks
```javascript
const crypto = require('crypto');

function verifyWebhook(payload, signature, secret) {
  const expectedSignature = crypto
    .createHmac('sha256', secret)
    .update(payload)
    .digest('hex');
  
  return crypto.timingSafeEqual(
    Buffer.from(signature, 'hex'),
    Buffer.from(expectedSignature, 'hex')
  );
}
```

### Multi-Agent Orchestration

```javascript
// Create specialized agents
const supportAgent = await client.agents.create({...});
const salesAgent = await client.agents.create({...});
const technicalAgent = await client.agents.create({...});

// Orchestrate between agents
async function handleComplexQuery(query, userId) {
  // Route to appropriate agent based on query type
  if (query.toLowerCase().includes('buy') || query.toLowerCase().includes('price')) {
    return await client.agents.invoke(salesAgent.id, {
      input: query,
      sessionId: `user-${userId}`,
      context: { previousAgent: 'none' }
    });
  } else if (query.toLowerCase().includes('error') || query.toLowerCase().includes('bug')) {
    return await client.agents.invoke(technicalAgent.id, {
      input: query,
      sessionId: `user-${userId}`,
      context: { previousAgent: 'none' }
    });
  } else {
    return await client.agents.invoke(supportAgent.id, {
      input: query,
      sessionId: `user-${userId}`,
      context: { previousAgent: 'none' }
    });
  }
}
```

## Best Practices

### Agent Design

1. **Start Simple**: Begin with basic chat agents before adding complex features
2. **Clear System Prompts**: Write specific, actionable system prompts
3. **Appropriate Model Selection**: Use smaller models for simple tasks, larger models for complex reasoning
4. **Memory Management**: Enable only the memory types you need
5. **Safety First**: Always configure content filtering

### Knowledge Base Management

1. **Document Quality**: Ensure documents are well-formatted and accurate
2. **Appropriate Chunking**: Choose chunking strategy based on document type
3. **Regular Updates**: Keep knowledge bases current
4. **Version Control**: Tag and version your knowledge base updates

### Performance Optimization

1. **Caching**: Cache frequent queries and responses
2. **Batch Processing**: Process multiple documents together
3. **Connection Pooling**: Use connection pools for database operations
4. **Rate Limiting**: Implement client-side rate limiting

### Cost Management

1. **Token Tracking**: Monitor token usage per agent
2. **Model Selection**: Choose cost-effective models for your use case
3. **Response Length**: Limit max tokens to reduce costs
4. **Usage Alerts**: Set up billing alerts and usage limits

### Security

1. **API Key Management**: Store API keys securely, rotate regularly
2. **Input Validation**: Validate all user inputs
3. **Output Filtering**: Configure appropriate content filters
4. **Access Control**: Use proper authentication and authorization

## Troubleshooting

### Common Issues

#### Authentication Errors
```javascript
// Error: 401 Unauthorized
// Solution: Check your API key and workspace ID
const client = new APIClient({
  apiKey: 'correct-api-key',
  workspaceId: 'correct-workspace-id'
});
```

#### Model Provider Errors
```javascript
// Error: Model provider not available
// Solution: Ensure you have valid API keys for the model provider
// Check environment variables or config
```

#### Knowledge Base Issues
```javascript
// Error: No relevant documents found
// Solution: Check knowledge base configuration and document processing status
const kb = await client.rag.knowledgeBases.get(kbId);
console.log(kb.status); // Should be 'ACTIVE'
```

#### Rate Limiting
```javascript
// Error: 429 Too Many Requests
// Solution: Implement exponential backoff
async function retryWithBackoff(fn, maxRetries = 3) {
  for (let i = 0; i < maxRetries; i++) {
    try {
      return await fn();
    } catch (error) {
      if (error.statusCode === 429 && i < maxRetries - 1) {
        await new Promise(resolve => setTimeout(resolve, Math.pow(2, i) * 1000));
        continue;
      }
      throw error;
    }
  }
}
```

### Debug Mode

Enable debug mode for detailed logging:

```javascript
const client = new APIClient({
  apiKey: 'your-api-key',
  debug: true, // Enable debug logging
  timeout: 30000 // 30 second timeout
});
```

### Getting Help

- **Documentation**: [https://docs.ai-agent-platform.com](https://docs.ai-agent-platform.com)
- **Support**: [https://support.ai-agent-platform.com](https://support.ai-agent-platform.com)
- **Community**: [https://community.ai-agent-platform.com](https://community.ai-agent-platform.com)
- **GitHub**: [https://github.com/ai-agent-platform](https://github.com/ai-agent-platform)

### Support Levels

- **Free Tier**: Community support via GitHub issues
- **Starter**: Email support during business hours
- **Pro**: Priority support with 4-hour response time
- **Enterprise**: Dedicated support team with SLAs

---

For more detailed information, see our [API Reference](api-reference.md) and [Architecture Guide](architecture.md).