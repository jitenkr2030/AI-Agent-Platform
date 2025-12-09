# AI Agent Platform - API Reference

## Overview

The AI Agent Platform provides a comprehensive REST API for managing AI agents, knowledge bases, conversations, and billing. All API endpoints are versioned under `/api/v1/` and require authentication.

## Base URL

```
Production: https://api.your-domain.com/api/v1/
Development: http://localhost:3000/api/v1/
```

## Authentication

The API uses JWT (JSON Web Tokens) for authentication. Include the token in the Authorization header:

```
Authorization: Bearer <your-jwt-token>
```

## Rate Limiting

- **Standard endpoints**: 100 requests per 15 minutes per IP
- **Authentication endpoints**: 10 requests per 15 minutes per IP
- **Upload endpoints**: 10 requests per hour per IP

## Common Response Format

```json
{
  "success": true,
  "data": { ... },
  "message": "Optional message",
  "requestId": "uuid"
}
```

Error responses:

```json
{
  "error": "Error Type",
  "message": "Human readable message",
  "requestId": "uuid",
  "details": { ... }
}
```

## Endpoints

### Authentication

#### POST /auth/login
Authenticate user and get JWT token.

**Request:**
```json
{
  "email": "user@example.com",
  "password": "securepassword",
  "tenantSlug": "my-company"
}
```

**Response:**
```json
{
  "success": true,
  "data": {
    "token": "jwt-token",
    "user": {
      "id": "user-uuid",
      "email": "user@example.com",
      "name": "John Doe",
      "role": "OWNER"
    },
    "workspace": {
      "id": "workspace-uuid"
    },
    "tenant": {
      "id": "tenant-uuid"
    }
  }
}
```

#### POST /auth/register
Register new tenant and user.

**Request:**
```json
{
  "email": "owner@example.com",
  "password": "securepassword",
  "name": "John Doe",
  "tenantName": "My Company",
  "tenantSlug": "my-company"
}
```

#### POST /auth/refresh-token
Refresh JWT token.

**Request:**
```json
{
  "refreshToken": "refresh-token"
}
```

### Agents

#### GET /agents
List all agents in workspace.

**Query Parameters:**
- `workspaceId` (required): Workspace UUID
- `limit` (optional): Number of results (default: 50, max: 100)
- `offset` (optional): Pagination offset (default: 0)

**Response:**
```json
{
  "success": true,
  "data": [
    {
      "id": "agent-uuid",
      "name": "Customer Support Bot",
      "description": "Handles customer inquiries",
      "type": "CHAT",
      "status": "ACTIVE",
      "version": 1,
      "created_at": "2023-12-01T10:00:00Z",
      "updated_at": "2023-12-01T10:00:00Z"
    }
  ]
}
```

#### POST /agents
Create new agent.

**Request:**
```json
{
  "name": "Customer Support Bot",
  "description": "Handles customer inquiries",
  "type": "CHAT",
  "modelConfig": {
    "provider": "openai",
    "modelName": "gpt-4",
    "temperature": 0.7,
    "maxTokens": 1000,
    "topP": 1,
    "frequencyPenalty": 0,
    "presencePenalty": 0
  },
  "systemPrompt": "You are a helpful customer support representative.",
  "memoryConfig": {
    "shortTerm": {
      "enabled": true,
      "maxTokens": 4000
    },
    "longTerm": {
      "enabled": false,
      "maxDocuments": 100
    }
  },
  "safetyConfig": {
    "contentFilter": true,
    "maxOutputTokens": 2000,
    "blockedTopics": ["politics", "religion"],
    "allowedTopics": []
  }
}
```

#### GET /agents/{agentId}
Get specific agent details.

**Query Parameters:**
- `workspaceId` (required): Workspace UUID

#### PUT /agents/{agentId}
Update agent configuration.

#### POST /agents/{agentId}/deploy
Deploy agent to production.

#### POST /agents/{agentId}/deactivate
Deactivate agent.

#### DELETE /agents/{agentId}
Delete agent.

#### POST /agents/{agentId}/invoke
Invoke agent with user input.

**Request:**
```json
{
  "input": "How do I reset my password?",
  "sessionId": "session-uuid",
  "metadata": {
    "userId": "user-uuid",
    "channel": "web"
  },
  "stream": false
}
```

**Response:**
```json
{
  "success": true,
  "data": {
    "response": "To reset your password, click on the 'Forgot Password' link...",
    "sessionId": "session-uuid",
    "tokensUsed": 150,
    "citations": [
      {
        "source": "kb-123",
        "relevance": 0.95,
        "metadata": {
          "title": "Password Reset Guide"
        }
      }
    ],
    "cost": 0.003,
    "latency": 1200,
    "metadata": {
      "modelUsed": "gpt-4",
      "provider": "openai"
    }
  }
}
```

#### GET /agents/{agentId}/conversations
List agent conversations.

**Query Parameters:**
- `workspaceId` (required): Workspace UUID
- `limit` (optional): Number of results (default: 50)
- `offset` (optional): Pagination offset

#### GET /agents/conversations/{conversationId}/messages
Get conversation messages.

**Query Parameters:**
- `limit` (optional): Number of results (default: 100)
- `offset` (optional): Pagination offset

### Knowledge Bases

#### GET /rag/knowledge-bases
List knowledge bases in workspace.

#### POST /rag/knowledge-bases
Create new knowledge base.

**Request:**
```json
{
  "name": "Company Documentation",
  "description": "Internal company documentation",
  "type": "DOCUMENTS",
  "config": {
    "embeddingModel": "text-embedding-ada-002",
    "chunkSize": 1000,
    "chunkOverlap": 200
  }
}
```

#### POST /rag/ingest
Upload and process document.

**Headers:**
- `Content-Type: multipart/form-data`

**Body:**
- `file` (required): Document file (PDF, TXT, HTML, MD)
- `knowledgeBaseId` (required): Knowledge base UUID
- `title` (optional): Document title
- `source` (optional): Document source identifier
- `metadata` (optional): JSON metadata
- `chunkingConfig` (optional): JSON chunking configuration

#### POST /rag/ingest/text
Ingest text content directly.

**Request:**
```json
{
  "knowledgeBaseId": "kb-uuid",
  "title": "FAQ Document",
  "content": "Text content to process...",
  "source": "manual-input",
  "metadata": {
    "category": "faq",
    "department": "support"
  },
  "chunkingConfig": {
    "method": "FIXED_SIZE",
    "chunkSize": 1000,
    "chunkOverlap": 200
  }
}
```

#### POST /rag/retrieve
Retrieve relevant content from knowledge base.

**Request:**
```json
{
  "knowledgeBaseId": "kb-uuid",
  "query": "password reset instructions",
  "limit": 10,
  "filter": {
    "category": "support"
  }
}
```

**Response:**
```json
{
  "success": true,
  "data": [
    {
      "id": "chunk-uuid",
      "content": "To reset your password...",
      "metadata": {
        "title": "Password Reset Guide",
        "page": 1,
        "section": "account-management"
      },
      "relevance": 0.95
    }
  ]
}
```

#### POST /rag/generate
Generate response using RAG.

**Request:**
```json
{
  "knowledgeBaseId": "kb-uuid",
  "query": "How do I reset my password?",
  "context": {
    "userType": "customer"
  },
  "modelConfig": {
    "temperature": 0.7,
    "maxTokens": 500
  }
}
```

#### GET /rag/knowledge-bases/{knowledgeBaseId}/stats
Get knowledge base statistics.

**Response:**
```json
{
  "success": true,
  "data": {
    "knowledgeBaseId": "kb-uuid",
    "totalDocuments": 25,
    "totalChunks": 450,
    "totalVectors": 450,
    "lastUpdated": "2023-12-01T10:00:00Z",
    "storageSize": "15.2 MB"
  }
}
```

### Vector Database

#### POST /vectors
Store vectors in knowledge base.

#### POST /vectors/search
Search for similar vectors.

**Request:**
```json
{
  "knowledgeBaseId": "kb-uuid",
  "queryVector": [0.1, 0.2, 0.3, ...],
  "limit": 10,
  "filter": {
    "metadata.category": "faq"
  }
}
```

#### GET /vectors/stats/{knowledgeBaseId}
Get vector statistics.

### Usage and Billing

#### GET /usage
Get usage metrics.

**Query Parameters:**
- `startDate` (optional): Start date (ISO format)
- `endDate` (optional): End date (ISO format)
- `workspaceId` (optional): Filter by workspace

**Response:**
```json
{
  "success": true,
  "data": {
    "period": {
      "start": "2023-12-01T00:00:00Z",
      "end": "2023-12-31T23:59:59Z"
    },
    "totals": {
      "tokensIn": 150000,
      "tokensOut": 75000,
      "vectorQueries": 2500,
      "gpuMinutes": 45,
      "storageGB": 2.5,
      "cost": 45.67
    },
    "byAgent": [
      {
        "agentId": "agent-uuid",
        "agentName": "Support Bot",
        "tokensUsed": 120000,
        "cost": 36.00
      }
    ]
  }
}
```

#### GET /billing/account
Get billing account information.

**Response:**
```json
{
  "success": true,
  "data": {
    "id": "billing-uuid",
    "status": "ACTIVE",
    "plan": "PRO",
    "billingEmail": "billing@example.com",
    "currentPeriod": {
      "start": "2023-12-01T00:00:00Z",
      "end": "2023-12-31T23:59:59Z"
    },
    "limits": {
      "tokensPerMonth": 1000000,
      "vectorQueriesPerMonth": 100000,
      "storageGB": 50,
      "gpuMinutesPerMonth": 500
    }
  }
}
```

#### GET /billing/invoices
List invoices.

**Query Parameters:**
- `limit` (optional): Number of results (default: 10)
- `offset` (optional): Pagination offset

#### POST /billing/subscription
Update subscription plan.

**Request:**
```json
{
  "plan": "ENTERPRISE",
  "paymentMethodId": "pm_123"
}
```

### Webhooks

#### POST /webhooks/{webhookId}
Receive webhook events.

**Request Headers:**
- `X-Webhook-Signature`: HMAC signature for verification

**Request Body:**
```json
{
  "event": "agent.invoked",
  "data": {
    "agentId": "agent-uuid",
    "sessionId": "session-uuid",
    "timestamp": "2023-12-01T10:00:00Z"
  }
}
```

## Error Codes

| Code | Description |
|------|-------------|
| 400 | Bad Request - Invalid request format |
| 401 | Unauthorized - Missing or invalid authentication |
| 403 | Forbidden - Insufficient permissions |
| 404 | Not Found - Resource not found |
| 409 | Conflict - Resource already exists |
| 422 | Unprocessable Entity - Validation error |
| 429 | Too Many Requests - Rate limit exceeded |
| 500 | Internal Server Error - Server error |
| 502 | Bad Gateway - External service error |
| 503 | Service Unavailable - Service temporarily unavailable |

## SDK Examples

### JavaScript/Node.js

```javascript
const { APIClient } = require('@ai-agent-platform/sdk');

const client = new APIClient({
  baseURL: 'https://api.your-domain.com/api/v1/',
  apiKey: 'your-api-key'
});

// Create agent
const agent = await client.agents.create({
  name: 'My Agent',
  type: 'CHAT',
  modelConfig: {
    provider: 'openai',
    modelName: 'gpt-4'
  },
  systemPrompt: 'You are a helpful assistant.'
});

// Invoke agent
const response = await client.agents.invoke(agent.id, {
  input: 'Hello, how are you?'
});

console.log(response.response);
```

### Python

```python
from ai_agent_platform import APIClient

client = APIClient(
    base_url='https://api.your-domain.com/api/v1/',
    api_key='your-api-key'
)

# Create agent
agent = client.agents.create({
    'name': 'My Agent',
    'type': 'CHAT',
    'model_config': {
        'provider': 'openai',
        'model_name': 'gpt-4'
    },
    'system_prompt': 'You are a helpful assistant.'
})

# Invoke agent
response = client.agents.invoke(agent['id'], {
    'input': 'Hello, how are you?'
})

print(response['response'])
```

### cURL

```bash
# Authenticate
curl -X POST https://api.your-domain.com/api/v1/auth/login \
  -H "Content-Type: application/json" \
  -d '{"email": "user@example.com", "password": "password"}'

# Create agent
curl -X POST https://api.your-domain.com/api/v1/agents \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "name": "My Agent",
    "type": "CHAT",
    "modelConfig": {
      "provider": "openai",
      "modelName": "gpt-4"
    },
    "systemPrompt": "You are a helpful assistant."
  }'

# Invoke agent
curl -X POST https://api.your-domain.com/api/v1/agents/agent-uuid/invoke \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"input": "Hello, how are you?"}'
```

## WebSocket API

For real-time agent responses, use WebSocket connection:

```
wss://api.your-domain.com/api/v1/ws
```

**Authentication:**
Send authentication message after connecting:

```json
{
  "type": "auth",
  "token": "your-jwt-token"
}
```

**Invoke agent:**
```json
{
  "type": "invoke",
  "agentId": "agent-uuid",
  "input": "Hello",
  "sessionId": "session-uuid"
}
```

**Receive streaming response:**
```json
{
  "type": "response_chunk",
  "data": {
    "content": "Hello! I'm...",
    "isComplete": false
  }
}
```

## Rate Limiting Headers

API responses include rate limiting headers:

- `X-RateLimit-Limit`: Request limit per window
- `X-RateLimit-Remaining`: Requests remaining in current window
- `X-RateLimit-Reset`: Time when limit resets (Unix timestamp)

## SDKs and Libraries

Official SDKs are available for:
- JavaScript/Node.js
- Python
- Go
- Rust

Community SDKs:
- C#/.NET
- PHP
- Ruby
- Java

For SDK downloads and documentation, visit: https://docs.ai-agent-platform.com/sdk