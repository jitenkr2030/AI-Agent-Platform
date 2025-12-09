import winston from 'winston';
import axios from 'axios';
import { v4 as uuidv4 } from 'uuid';
import { Agent, InvokeAgentRequest, InvokeAgentResponse } from '@ai-agent-platform/shared';

interface AgentInvocationRequest {
  requestId: string;
  agentId: string;
  input: string;
  sessionId: string;
  context: any;
  options: {
    stream?: boolean;
    temperature?: number;
    maxTokens?: number;
  };
  timestamp: string;
}

interface ModelProvider {
  name: string;
  apiKey: string;
  baseUrl: string;
  models: string[];
}

class OpenAIProvider implements ModelProvider {
  name = 'openai';
  apiKey: string;
  baseUrl = 'https://api.openai.com/v1';
  models = ['gpt-4', 'gpt-4-turbo', 'gpt-3.5-turbo', 'gpt-3.5-turbo-16k'];

  constructor(apiKey: string) {
    this.apiKey = apiKey;
  }

  async generateResponse(prompt: string, config: any): Promise<any> {
    const response = await axios.post(`${this.baseUrl}/chat/completions`, {
      model: config.modelName,
      messages: [{ role: 'user', content: prompt }],
      temperature: config.temperature,
      max_tokens: config.maxTokens,
      top_p: config.topP,
      frequency_penalty: config.frequencyPenalty,
      presence_penalty: config.presencePenalty
    }, {
      headers: {
        'Authorization': `Bearer ${this.apiKey}`,
        'Content-Type': 'application/json'
      }
    });

    return {
      content: response.data.choices[0].message.content,
      usage: response.data.usage,
      model: response.data.model
    };
  }
}

class AnthropicProvider implements ModelProvider {
  name = 'anthropic';
  apiKey: string;
  baseUrl = 'https://api.anthropic.com/v1';
  models = ['claude-3-opus', 'claude-3-sonnet', 'claude-3-haiku'];

  constructor(apiKey: string) {
    this.apiKey = apiKey;
  }

  async generateResponse(prompt: string, config: any): Promise<any> {
    const response = await axios.post(`${this.baseUrl}/messages`, {
      model: config.modelName,
      max_tokens: config.maxTokens,
      messages: [{ role: 'user', content: prompt }]
    }, {
      headers: {
        'x-api-key': this.apiKey,
        'Content-Type': 'application/json',
        'anthropic-version': '2023-06-01'
      }
    });

    return {
      content: response.data.content[0].text,
      usage: response.data.usage,
      model: response.data.model
    };
  }
}

export class AgentEngine {
  private logger: winston.Logger;
  private modelProviders: Map<string, ModelProvider> = new Map();
  private agentCache: Map<string, Agent> = new Map();

  constructor(logger: winston.Logger) {
    this.logger = logger;
    this.initializeProviders();
  }

  private initializeProviders() {
    // Initialize model providers with API keys from environment
    const openaiKey = process.env.OPENAI_API_KEY;
    const anthropicKey = process.env.ANTHROPIC_API_KEY;

    if (openaiKey) {
      this.modelProviders.set('openai', new OpenAIProvider(openaiKey));
    }

    if (anthropicKey) {
      this.modelProviders.set('anthropic', new AnthropicProvider(anthropicKey));
    }

    this.logger.info('Initialized model providers', {
      providers: Array.from(this.modelProviders.keys())
    });
  }

  async invokeAgent(request: AgentInvocationRequest): Promise<InvokeAgentResponse> {
    const startTime = Date.now();

    try {
      this.logger.info('Invoking agent', {
        requestId: request.requestId,
        agentId: request.agentId,
        sessionId: request.sessionId,
        inputLength: request.input.length
      });

      // Load agent configuration
      const agent = await this.loadAgent(request.agentId);
      if (!agent) {
        throw new Error(`Agent not found: ${request.agentId}`);
      }

      // Check agent status
      if (agent.status !== 'ACTIVE') {
        throw new Error(`Agent is not active: ${agent.status}`);
      }

      // Build prompt with system context
      const prompt = this.buildPrompt(agent, request.input, request.context);

      // Get model provider
      const provider = this.modelProviders.get(agent.modelConfig.provider);
      if (!provider) {
        throw new Error(`Model provider not available: ${agent.modelConfig.provider}`);
      }

      // Generate response
      const modelConfig = {
        ...agent.modelConfig,
        temperature: request.options.temperature || agent.modelConfig.temperature,
        maxTokens: request.options.maxTokens || agent.modelConfig.maxTokens
      };

      const modelResponse = await provider.generateResponse(prompt, modelConfig);

      // Process response
      const response = await this.processResponse(
        agent,
        modelResponse,
        request
      );

      // Calculate metrics
      const latency = Date.now() - startTime;
      const tokensUsed = modelResponse.usage?.total_tokens || 0;
      const cost = this.calculateCost(agent.modelConfig.provider, tokensUsed);

      const result: InvokeAgentResponse = {
        response: response.content,
        sessionId: request.sessionId,
        tokensUsed,
        citations: response.citations,
        cost,
        latency,
        metadata: {
          modelUsed: modelResponse.model,
          provider: agent.modelConfig.provider,
          agentId: request.agentId,
          requestId: request.requestId
        }
      };

      this.logger.info('Agent invocation completed', {
        requestId: request.requestId,
        agentId: request.agentId,
        tokensUsed,
        cost,
        latency
      });

      return result;
    } catch (error) {
      this.logger.error('Agent invocation failed', {
        error: error.message,
        stack: error.stack,
        requestId: request.requestId,
        agentId: request.agentId
      });

      throw error;
    }
  }

  private buildPrompt(agent: Agent, userInput: string, context: any): string {
    let prompt = `${agent.systemPrompt}\n\n`;

    // Add context if available
    if (context && Object.keys(context).length > 0) {
      prompt += `Context:\n${JSON.stringify(context, null, 2)}\n\n`;
    }

    // Add user input
    prompt += `User: ${userInput}\n\nAssistant:`;

    return prompt;
  }

  private async processResponse(
    agent: Agent,
    modelResponse: any,
    request: AgentInvocationRequest
  ): Promise<{ content: string; citations: any[] }> {
    let content = modelResponse.content;

    // Apply safety filtering
    if (agent.safetyConfig.contentFilter) {
      content = await this.applySafetyFilter(content, agent);
    }

    // Extract citations (this would integrate with RAG system)
    const citations = await this.extractCitations(request, content);

    // Apply post-processing
    content = await this.applyPostProcessing(content, agent);

    return { content, citations };
  }

  private async applySafetyFilter(content: string, agent: Agent): Promise<string> {
    // Simple safety filtering - in production, use more sophisticated methods
    let filteredContent = content;

    // Check for blocked topics
    for (const topic of agent.safetyConfig.blockedTopics) {
      if (content.toLowerCase().includes(topic.toLowerCase())) {
        filteredContent = 'I cannot discuss that topic.';
        break;
      }
    }

    // Apply length limit
    const maxLength = agent.safetyConfig.maxOutputTokens * 4; // Rough character estimation
    if (filteredContent.length > maxLength) {
      filteredContent = filteredContent.substring(0, maxLength) + '...';
    }

    return filteredContent;
  }

  private async extractCitations(request: AgentInvocationRequest, content: string): Promise<any[]> {
    // This would integrate with the RAG system to extract citations
    // For now, return empty array
    return [];
  }

  private async applyPostProcessing(content: string, agent: Agent): Promise<string> {
    // Apply any post-processing rules
    let processed = content;

    // Remove any system prompt leakage
    processed = processed.replace(/^(System:|Assistant:)/gm, '');

    // Clean up formatting
    processed = processed.trim();

    return processed;
  }

  private calculateCost(provider: string, tokensUsed: number): number {
    // Pricing model - in production, this would be more sophisticated
    const pricing: Record<string, number> = {
      'openai': 0.002, // $0.002 per 1K tokens
      'anthropic': 0.008, // $0.008 per 1K tokens
      'cohere': 0.0015, // $0.0015 per 1K tokens
      'huggingface': 0.0001 // $0.0001 per 1K tokens
    };

    const pricePerToken = pricing[provider] || 0.001;
    return (tokensUsed / 1000) * pricePerToken;
  }

  private async loadAgent(agentId: string): Promise<Agent | null> {
    // Check cache first
    if (this.agentCache.has(agentId)) {
      return this.agentCache.get(agentId)!;
    }

    // In production, load from database
    // For now, return a mock agent
    const mockAgent: Agent = {
      id: agentId,
      workspaceId: 'mock-workspace',
      name: 'Mock Agent',
      description: 'A mock agent for testing',
      type: 'CHAT',
      status: 'ACTIVE',
      version: 1,
      modelConfig: {
        provider: 'openai',
        modelName: 'gpt-3.5-turbo',
        temperature: 0.7,
        maxTokens: 1000,
        topP: 1,
        frequencyPenalty: 0,
        presencePenalty: 0
      },
      systemPrompt: 'You are a helpful AI assistant.',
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
      connectors: [],
      safetyConfig: {
        contentFilter: true,
        maxOutputTokens: 2000,
        blockedTopics: [],
        allowedTopics: []
      },
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    };

    // Cache the agent
    this.agentCache.set(agentId, mockAgent);

    return mockAgent;
  }

  async getAgentStatus(agentId: string): Promise<any> {
    const agent = await this.loadAgent(agentId);
    
    if (!agent) {
      return {
        status: 'NOT_FOUND',
        agentId
      };
    }

    return {
      status: agent.status,
      type: agent.type,
      version: agent.version,
      modelConfig: agent.modelConfig,
      lastUpdated: agent.updatedAt,
      connectors: agent.connectors.length,
      memoryEnabled: agent.memoryConfig.shortTerm.enabled || agent.memoryConfig.longTerm.enabled
    };
  }

  // Health check for model providers
  async checkProviderHealth(): Promise<Record<string, boolean>> {
    const health: Record<string, boolean> = {};

    for (const [name, provider] of this.modelProviders) {
      try {
        // Simple health check - make a minimal API call
        await provider.generateResponse('Hello', {
          modelName: provider.models[0],
          temperature: 0.1,
          maxTokens: 5
        });
        health[name] = true;
      } catch (error) {
        health[name] = false;
        this.logger.warn(`Provider health check failed`, {
          provider: name,
          error: error.message
        });
      }
    }

    return health;
  }
}