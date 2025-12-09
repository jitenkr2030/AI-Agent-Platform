import fs from 'fs-extra';
import path from 'path';
import yaml from 'js-yaml';
import { marked } from 'marked';
import winston from 'winston';
import { DatabaseService, IApiEndpoint } from './database';
import { RedisService } from './redis';

export interface DocumentationSection {
  id: string;
  title: string;
  content: string;
  order: number;
  type: 'overview' | 'getting-started' | 'api-reference' | 'examples' | 'faq' | 'changelog';
  service?: string;
}

export interface ServiceDocumentation {
  service: string;
  name: string;
  description: string;
  version: string;
  baseUrl: string;
  sections: DocumentationSection[];
  endpoints: IApiEndpoint[];
  lastUpdated: Date;
}

export interface CodeExample {
  language: string;
  framework?: string;
  title: string;
  description: string;
  code: string;
  difficulty: 'beginner' | 'intermediate' | 'advanced';
}

export class DocumentationService {
  private logger = winston.createLogger({
    level: 'info',
    format: winston.format.combine(
      winston.format.timestamp(),
      winston.format.json()
    ),
    transports: [
      new winston.transports.Console()
    ]
  });

  private readonly DOCS_DIR = path.join(__dirname, '../../docs');
  private readonly TEMPLATES_DIR = path.join(__dirname, '../../templates');
  private readonly PUBLIC_DIR = path.join(__dirname, '../../public');

  constructor(
    private database: DatabaseService,
    private redis: RedisService
  ) {
    this.ensureDirectories();
    this.initializeDefaultDocumentation();
  }

  private async ensureDirectories(): Promise<void> {
    try {
      await fs.ensureDir(this.DOCS_DIR);
      await fs.ensureDir(this.TEMPLATES_DIR);
      await fs.ensureDir(this.PUBLIC_DIR);
    } catch (error) {
      this.logger.error('Error creating directories:', error);
    }
  }

  private async initializeDefaultDocumentation(): Promise<void> {
    try {
      // Create default documentation files if they don't exist
      await this.createDefaultApiDocumentation();
      await this.createDefaultGettingStartedGuide();
      await this.createDefaultFAQ();
    } catch (error) {
      this.logger.error('Error initializing default documentation:', error);
    }
  }

  // Get complete service documentation
  async getServiceDocumentation(service: string): Promise<ServiceDocumentation | null> {
    try {
      // Try to get from cache first
      const cached = await this.redis.getCachedDocumentation(service);
      if (cached) {
        return cached;
      }

      // Get from database
      const endpoints = await this.database.getApiEndpointsByService(service);
      
      // Read documentation files
      const sections = await this.getDocumentationSections(service);

      // Load service metadata
      const serviceConfig = await this.getServiceConfig(service);

      const documentation: ServiceDocumentation = {
        service,
        name: serviceConfig?.name || this.formatServiceName(service),
        description: serviceConfig?.description || `${service} API documentation`,
        version: serviceConfig?.version || '1.0.0',
        baseUrl: serviceConfig?.baseUrl || `${process.env.API_BASE_URL}/${service}`,
        sections,
        endpoints,
        lastUpdated: new Date()
      };

      // Cache for 1 hour
      await this.redis.cacheDocumentation(service, documentation, 3600);

      return documentation;
    } catch (error) {
      this.logger.error(`Error getting service documentation for ${service}:`, error);
      return null;
    }
  }

  // Get documentation sections
  async getDocumentationSections(service: string): Promise<DocumentationSection[]> {
    try {
      const sections: DocumentationSection[] = [];

      // Read overview section
      const overviewPath = path.join(this.DOCS_DIR, service, 'overview.md');
      if (await fs.pathExists(overviewPath)) {
        const content = await fs.readFile(overviewPath, 'utf8');
        sections.push({
          id: 'overview',
          title: 'Overview',
          content: this.renderMarkdown(content),
          order: 1,
          type: 'overview',
          service
        });
      }

      // Read getting started section
      const gettingStartedPath = path.join(this.DOCS_DIR, service, 'getting-started.md');
      if (await fs.pathExists(gettingStartedPath)) {
        const content = await fs.readFile(gettingStartedPath, 'utf8');
        sections.push({
          id: 'getting-started',
          title: 'Getting Started',
          content: this.renderMarkdown(content),
          order: 2,
          type: 'getting-started',
          service
        });
      }

      // Read API reference section
      const apiRefPath = path.join(this.DOCS_DIR, service, 'api-reference.md');
      if (await fs.pathExists(apiRefPath)) {
        const content = await fs.readFile(apiRefPath, 'utf8');
        sections.push({
          id: 'api-reference',
          title: 'API Reference',
          content: this.renderMarkdown(content),
          order: 3,
          type: 'api-reference',
          service
        });
      }

      // Read examples section
      const examplesPath = path.join(this.DOCS_DIR, service, 'examples.md');
      if (await fs.pathExists(examplesPath)) {
        const content = await fs.readFile(examplesPath, 'utf8');
        sections.push({
          id: 'examples',
          title: 'Examples',
          content: this.renderMarkdown(content),
          order: 4,
          type: 'examples',
          service
        });
      }

      // Read FAQ section
      const faqPath = path.join(this.DOCS_DIR, service, 'faq.md');
      if (await fs.pathExists(faqPath)) {
        const content = await fs.readFile(faqPath, 'utf8');
        sections.push({
          id: 'faq',
          title: 'FAQ',
          content: this.renderMarkdown(content),
          order: 5,
          type: 'faq',
          service
        });
      }

      // Read changelog section
      const changelogPath = path.join(this.DOCS_DIR, service, 'changelog.md');
      if (await fs.pathExists(changelogPath)) {
        const content = await fs.readFile(changelogPath, 'utf8');
        sections.push({
          id: 'changelog',
          title: 'Changelog',
          content: this.renderMarkdown(content),
          order: 6,
          type: 'changelog',
          service
        });
      }

      return sections.sort((a, b) => a.order - b.order);
    } catch (error) {
      this.logger.error(`Error getting documentation sections for ${service}:`, error);
      return [];
    }
  }

  // Get all services
  async getAllServices(): Promise<Array<{ service: string; name: string; description: string; version: string }>> {
    try {
      const services = [
        { service: 'api-gateway', name: 'API Gateway', description: 'Central API gateway and routing service', version: '1.0.0' },
        { service: 'agent-engine', name: 'Agent Engine', description: 'AI agent creation and management', version: '1.0.0' },
        { service: 'rag-engine', name: 'RAG Engine', description: 'Retrieval-augmented generation service', version: '1.0.0' },
        { service: 'vector-db', name: 'Vector Database', description: 'Vector storage and similarity search', version: '1.0.0' },
        { service: 'model-hosting', name: 'Model Hosting', description: 'AI model deployment and inference', version: '1.0.0' },
        { service: 'billing', name: 'Billing Service', description: 'Usage tracking and billing management', version: '1.0.0' },
        { service: 'safety', name: 'Safety & Moderation', description: 'Content safety and moderation', version: '1.0.0' },
        { service: 'observability', name: 'Observability', description: 'Monitoring and logging service', version: '1.0.0' },
        { service: 'web-dashboard', name: 'Web Dashboard', description: 'Admin dashboard and monitoring', version: '1.0.0' }
      ];

      return services;
    } catch (error) {
      this.logger.error('Error getting all services:', error);
      return [];
    }
  }

  // Generate OpenAPI/Swagger documentation
  async generateOpenAPIDoc(service: string): Promise<any> {
    try {
      const endpoints = await this.database.getApiEndpointsByService(service);
      const serviceConfig = await this.getServiceConfig(service);

      const openapi = {
        openapi: '3.0.0',
        info: {
          title: serviceConfig?.name || this.formatServiceName(service),
          description: serviceConfig?.description || `${service} API`,
          version: serviceConfig?.version || '1.0.0'
        },
        servers: [
          {
            url: serviceConfig?.baseUrl || `${process.env.API_BASE_URL}/${service}`,
            description: 'Production server'
          }
        ],
        paths: {},
        components: {
          securitySchemes: {
            ApiKeyAuth: {
              type: 'apiKey',
              in: 'header',
              name: 'X-API-Key'
            },
            BearerAuth: {
              type: 'http',
              scheme: 'bearer',
              bearerFormat: 'JWT'
            }
          },
          schemas: {}
        }
      };

      // Convert endpoints to OpenAPI format
      endpoints.forEach(endpoint => {
        const path = endpoint.path;
        const method = endpoint.method.toLowerCase();

        if (!openapi.paths[path]) {
          openapi.paths[path] = {};
        }

        openapi.paths[path][method] = {
          summary: endpoint.summary,
          description: endpoint.description,
          tags: endpoint.tags,
          parameters: endpoint.parameters.map(param => ({
            name: param.name,
            in: 'query',
            description: param.description,
            required: param.required,
            schema: {
              type: param.type
            }
          })),
          responses: {
            '200': {
              description: 'Success',
              content: {
                'application/json': {
                  schema: {
                    type: 'object',
                    properties: endpoint.responses.find(r => r.statusCode === 200)?.schema || {}
                  },
                  example: endpoint.responses.find(r => r.statusCode === 200)?.example || {}
                }
              }
            },
            '400': {
              description: 'Bad Request'
            },
            '401': {
              description: 'Unauthorized'
            },
            '500': {
              description: 'Internal Server Error'
            }
          },
          security: endpoint.authentication.required ? 
            (endpoint.authentication.type === 'api_key' ? [{ ApiKeyAuth: [] }] : [{ BearerAuth: [] }]) : 
            []
        };
      });

      return openapi;
    } catch (error) {
      this.logger.error(`Error generating OpenAPI documentation for ${service}:`, error);
      return null;
    }
  }

  // Search documentation
  async searchDocumentation(query: string, service?: string): Promise<Array<{
    type: 'endpoint' | 'documentation';
    title: string;
    content: string;
    url: string;
    relevance: number;
  }>> {
    try {
      const results: any[] = [];

      // Search endpoints
      let endpoints;
      if (service) {
        endpoints = await this.database.getApiEndpointsByService(service);
      } else {
        // Search all endpoints (this would need a full-text search in production)
        endpoints = []; // Placeholder
      }

      endpoints.forEach(endpoint => {
        const searchText = `${endpoint.summary} ${endpoint.description} ${endpoint.path}`.toLowerCase();
        if (searchText.includes(query.toLowerCase())) {
          results.push({
            type: 'endpoint',
            title: `${endpoint.method} ${endpoint.path}`,
            content: endpoint.description,
            url: `/docs/${service}#${endpoint.path}`,
            relevance: this.calculateRelevance(query, searchText)
          });
        }
      });

      // Search documentation sections
      const services = await this.getAllServices();
      for (const svc of services) {
        if (service && svc.service !== service) continue;

        const sections = await this.getDocumentationSections(svc.service);
        for (const section of sections) {
          const searchText = `${section.title} ${section.content}`.toLowerCase();
          if (searchText.includes(query.toLowerCase())) {
            results.push({
              type: 'documentation',
              title: section.title,
              content: section.content.substring(0, 200) + '...',
              url: `/docs/${svc.service}#${section.id}`,
              relevance: this.calculateRelevance(query, searchText)
            });
          }
        }
      }

      // Sort by relevance
      return results.sort((a, b) => b.relevance - a.relevance);
    } catch (error) {
      this.logger.error('Error searching documentation:', error);
      return [];
    }
  }

  // Update documentation
  async updateDocumentation(service: string, section: string, content: string): Promise<boolean> {
    try {
      const filePath = path.join(this.DOCS_DIR, service, `${section}.md`);
      
      // Ensure directory exists
      await fs.ensureDir(path.dirname(filePath));
      
      // Write content
      await fs.writeFile(filePath, content);

      // Invalidate cache
      await this.redis.invalidateDocumentationCache(service);

      this.logger.info(`Documentation updated for ${service}/${section}`);

      return true;
    } catch (error) {
      this.logger.error(`Error updating documentation for ${service}/${section}:`, error);
      return false;
    }
  }

  // Add or update API endpoint
  async addApiEndpoint(endpointData: Partial<IApiEndpoint>): Promise<boolean> {
    try {
      await this.database.createApiEndpoint(endpointData);
      
      // Invalidate cache
      if (endpointData.service) {
        await this.redis.invalidateDocumentationCache(endpointData.service);
      }

      this.logger.info(`API endpoint added: ${endpointData.service} ${endpointData.method} ${endpointData.path}`);

      return true;
    } catch (error) {
      this.logger.error('Error adding API endpoint:', error);
      return false;
    }
  }

  // Get documentation statistics
  async getDocumentationStats(): Promise<any> {
    try {
      const services = await this.getAllServices();
      const stats = {
        totalServices: services.length,
        totalEndpoints: 0,
        totalSections: 0,
        services: []
      };

      for (const service of services) {
        const endpoints = await this.database.getApiEndpointsByService(service.service);
        const sections = await this.getDocumentationSections(service.service);

        stats.totalEndpoints += endpoints.length;
        stats.totalSections += sections.length;
        stats.services.push({
          service: service.service,
          name: service.name,
          endpoints: endpoints.length,
          sections: sections.length
        });
      }

      return stats;
    } catch (error) {
      this.logger.error('Error getting documentation stats:', error);
      return null;
    }
  }

  // Utility methods
  private renderMarkdown(content: string): string {
    const renderer = new marked.Renderer();
    
    // Custom renderer for code blocks with syntax highlighting
    renderer.code = (code, language) => {
      const validLanguage = language && hljs.getLanguage(language) ? language : 'plaintext';
      const highlighted = hljs.highlight(code, { language: validLanguage }).value;
      return `<pre><code class="hljs language-${validLanguage}">${highlighted}</code></pre>`;
    };

    return marked(content, { renderer });
  }

  private formatServiceName(service: string): string {
    return service
      .split('-')
      .map(word => word.charAt(0).toUpperCase() + word.slice(1))
      .join(' ');
  }

  private async getServiceConfig(service: string): Promise<any> {
    try {
      const configPath = path.join(this.DOCS_DIR, service, 'config.json');
      if (await fs.pathExists(configPath)) {
        return await fs.readJson(configPath);
      }
      return null;
    } catch (error) {
      this.logger.error(`Error reading service config for ${service}:`, error);
      return null;
    }
  }

  private calculateRelevance(query: string, text: string): number {
    const queryLower = query.toLowerCase();
    const textLower = text.toLowerCase();
    
    let score = 0;
    
    // Exact match bonus
    if (textLower.includes(queryLower)) {
      score += 10;
    }
    
    // Word boundary bonus
    const words = queryLower.split(' ');
    words.forEach(word => {
      const regex = new RegExp(`\\b${word}\\b`, 'gi');
      const matches = textLower.match(regex);
      if (matches) {
        score += matches.length * 5;
      }
    });
    
    return score;
  }

  private async createDefaultApiDocumentation(): Promise<void> {
    const services = await this.getAllServices();
    
    for (const service of services) {
      const serviceDir = path.join(this.DOCS_DIR, service.service);
      await fs.ensureDir(serviceDir);

      // Create overview.md if it doesn't exist
      const overviewPath = path.join(serviceDir, 'overview.md');
      if (!await fs.pathExists(overviewPath)) {
        const content = `# ${service.name}

${service.description}

## Features
- High-performance API
- Comprehensive documentation
- Real-time monitoring
- Secure authentication

## Quick Start
Get started with our API by following the [Getting Started guide](./getting-started.md).
`;
        await fs.writeFile(overviewPath, content);
      }

      // Create config.json
      const configPath = path.join(serviceDir, 'config.json');
      if (!await fs.pathExists(configPath)) {
        const config = {
          name: service.name,
          description: service.description,
          version: service.version,
          baseUrl: `${process.env.API_BASE_URL || 'http://localhost:3000'}/${service.service}`
        };
        await fs.writeJson(configPath, config, { spaces: 2 });
      }
    }
  }

  private async createDefaultGettingStartedGuide(): Promise<void> {
    const content = `# Getting Started

Welcome to our API! This guide will help you get started quickly.

## Authentication

All API requests require authentication using one of the following methods:

### API Key
\`\`\`
curl -H "X-API-Key: your-api-key" https://api.example.com/endpoint
\`\`\`

### Bearer Token
\`\`\`
curl -H "Authorization: Bearer your-jwt-token" https://api.example.com/endpoint
\`\`\`

## Making Your First Request

Here's a simple example to get started:

\`\`\`javascript
const response = await fetch('https://api.example.com/endpoint', {
  headers: {
    'X-API-Key': 'your-api-key',
    'Content-Type': 'application/json'
  }
});

const data = await response.json();
console.log(data);
\`\`\`

## SDKs

We provide SDKs for popular programming languages:

- JavaScript/Node.js
- Python
- Java
- Go
- C#

## Support

Need help? Check our [FAQ](./faq.md) or contact our support team.
`;
    
    const services = await this.getAllServices();
    
    for (const service of services) {
      const filePath = path.join(this.DOCS_DIR, service.service, 'getting-started.md');
      if (!await fs.pathExists(filePath)) {
        await fs.writeFile(filePath, content);
      }
    }
  }

  private async createDefaultFAQ(): Promise<void> {
    const content = `# Frequently Asked Questions

## General Questions

### What is this API for?
This API provides access to our platform's core services including agent management, vector search, and more.

### How do I get started?
Check our [Getting Started guide](./getting-started.md) for a quick introduction.

### What authentication methods are supported?
We support API key authentication and JWT bearer tokens.

## Technical Questions

### What is the rate limit?
Rate limits vary by endpoint. Check the documentation for specific limits.

### What response formats are supported?
All endpoints return JSON by default.

### How do I handle errors?
All error responses follow a standard format with error codes and messages.

## Billing and Usage

### How is usage calculated?
Usage is tracked per API request. Check your dashboard for detailed metrics.

### What happens if I exceed my limit?
You will receive a 429 Too Many Requests response. Upgrade your plan for higher limits.

## Support

### How do I contact support?
You can reach our support team through the developer portal or email us at support@example.com.

### Where can I find more examples?
Check the [Examples section](./examples.md) for code samples in various languages.
`;
    
    const services = await this.getAllServices();
    
    for (const service of services) {
      const filePath = path.join(this.DOCS_DIR, service.service, 'faq.md');
      if (!await fs.pathExists(filePath)) {
        await fs.writeFile(filePath, content);
      }
    }
  }
}

// Import hljs for syntax highlighting
import hljs from 'highlight.js';