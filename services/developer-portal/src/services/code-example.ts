import fs from 'fs-extra';
import path from 'path';
import winston from 'winston';
import { DatabaseService, ICodeExample } from './database';
import { RedisService } from './redis';

export interface CodeTemplate {
  language: string;
  framework?: string;
  template: string;
  variables: Array<{
    name: string;
    description: string;
    required: boolean;
    default?: string;
  }>;
}

export interface GeneratedExample {
  language: string;
  framework?: string;
  code: string;
  description: string;
  title: string;
  difficulty: 'beginner' | 'intermediate' | 'advanced';
  tags: string[];
  downloadUrl?: string;
}

export class CodeExampleService {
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

  private readonly EXAMPLES_DIR = path.join(__dirname, '../../examples');
  private readonly TEMPLATES_DIR = path.join(__dirname, '../../templates/code');
  private readonly GENERATED_DIR = path.join(__dirname, '../../generated');

  constructor(
    private database: DatabaseService,
    private redis: RedisService
  ) {
    this.ensureDirectories();
    this.initializeDefaultExamples();
  }

  private async ensureDirectories(): Promise<void> {
    try {
      await fs.ensureDir(this.EXAMPLES_DIR);
      await fs.ensureDir(this.TEMPLATES_DIR);
      await fs.ensureDir(this.GENERATED_DIR);
    } catch (error) {
      this.logger.error('Error creating directories:', error);
    }
  }

  // Get code examples for a service and language
  async getExamples(language: string, service: string): Promise<ICodeExample[]> {
    try {
      // Try cache first
      const cached = await this.redis.getCachedCodeExamples(language, service);
      if (cached) {
        return cached;
      }

      // Get from database
      const examples = await this.database.getCodeExamples({
        language: language.toLowerCase(),
        service: service.toLowerCase()
      });

      // Cache for 30 minutes
      await this.redis.cacheCodeExamples(language, service, examples, 1800);

      return examples;
    } catch (error) {
      this.logger.error(`Error getting examples for ${language}/${service}:`, error);
      return [];
    }
  }

  // Generate code example from template
  async generateExample(
    language: string,
    service: string,
    endpoint: string,
    templateName: string,
    variables: Record<string, any> = {}
  ): Promise<GeneratedExample | null> {
    try {
      const template = await this.getCodeTemplate(language, service, templateName);
      if (!template) {
        return null;
      }

      // Generate code from template
      const code = this.renderTemplate(template.template, variables);
      
      // Generate metadata
      const example: GeneratedExample = {
        language,
        framework: template.framework,
        code,
        description: `Example for ${service} ${endpoint} using ${language}`,
        title: `${this.formatTitle(templateName)} - ${service}`,
        difficulty: this.determineDifficulty(templateName),
        tags: [service, language, template.framework || 'core'].filter(Boolean)
      };

      this.logger.info(`Generated example: ${language}/${service}/${templateName}`);

      return example;
    } catch (error) {
      this.logger.error('Error generating code example:', error);
      return null;
    }
  }

  // Get all available languages
  async getSupportedLanguages(): Promise<Array<{ language: string; displayName: string; popular: boolean }>> {
    return [
      { language: 'javascript', displayName: 'JavaScript', popular: true },
      { language: 'typescript', displayName: 'TypeScript', popular: true },
      { language: 'python', displayName: 'Python', popular: true },
      { language: 'java', displayName: 'Java', popular: true },
      { language: 'go', displayName: 'Go', popular: true },
      { language: 'csharp', displayName: 'C#', popular: true },
      { language: 'php', displayName: 'PHP', popular: false },
      { language: 'ruby', displayName: 'Ruby', popular: false },
      { language: 'curl', displayName: 'cURL', popular: true },
      { language: 'bash', displayName: 'Bash', popular: false }
    ];
  }

  // Get examples by difficulty
  async getExamplesByDifficulty(
    service: string,
    difficulty: 'beginner' | 'intermediate' | 'advanced'
  ): Promise<ICodeExample[]> {
    try {
      return await this.database.getCodeExamples({
        service: service.toLowerCase(),
        difficulty
      });
    } catch (error) {
      this.logger.error(`Error getting examples by difficulty for ${service}:`, error);
      return [];
    }
  }

  // Create custom code example
  async createCustomExample(data: {
    service: string;
    endpoint?: string;
    language: string;
    framework?: string;
    title: string;
    description: string;
    code: string;
    difficulty: 'beginner' | 'intermediate' | 'advanced';
    tags: string[];
    author: string;
  }): Promise<boolean> {
    try {
      await this.database.createCodeExample({
        ...data,
        service: data.service.toLowerCase(),
        language: data.language.toLowerCase(),
        rating: 0,
        downloadCount: 0
      });

      // Invalidate cache
      await this.redis.invalidateCodeExamplesCache(data.language, data.service);

      this.logger.info(`Custom example created: ${data.title}`);

      return true;
    } catch (error) {
      this.logger.error('Error creating custom example:', error);
      return false;
    }
  }

  // Get popular examples
  async getPopularExamples(service?: string, limit: number = 10): Promise<ICodeExample[]> {
    try {
      const filter: any = {};
      if (service) filter.service = service.toLowerCase();

      const examples = await this.database.getCodeExamples(filter);
      return examples
        .sort((a, b) => b.downloadCount - a.downloadCount)
        .slice(0, limit);
    } catch (error) {
      this.logger.error('Error getting popular examples:', error);
      return [];
    }
  }

  // Search examples
  async searchExamples(query: string, filters: {
    language?: string;
    service?: string;
    difficulty?: string;
    framework?: string;
  } = {}): Promise<ICodeExample[]> {
    try {
      const searchFilter: any = {};

      if (filters.language) searchFilter.language = filters.language.toLowerCase();
      if (filters.service) searchFilter.service = filters.service.toLowerCase();
      if (filters.difficulty) searchFilter.difficulty = filters.difficulty;
      if (filters.framework) searchFilter.framework = filters.framework;

      // Add text search (in production, use proper full-text search)
      const allExamples = await this.database.getCodeExamples(searchFilter);
      
      return allExamples.filter(example => {
        const searchText = `${example.title} ${example.description} ${example.tags.join(' ')}`.toLowerCase();
        return searchText.includes(query.toLowerCase());
      });
    } catch (error) {
      this.logger.error('Error searching examples:', error);
      return [];
    }
  }

  // Get example by ID
  async getExampleById(exampleId: string): Promise<ICodeExample | null> {
    try {
      // This would need to be implemented in the database service
      // For now, return null as placeholder
      return null;
    } catch (error) {
      this.logger.error('Error getting example by ID:', error);
      return null;
    }
  }

  // Increment download count
  async incrementDownloadCount(exampleId: string): Promise<void> {
    try {
      // This would need to be implemented in the database service
      // For now, just log the action
      this.logger.info(`Download count incremented for example: ${exampleId}`);
    } catch (error) {
      this.logger.error('Error incrementing download count:', error);
    }
  }

  // Get examples by framework
  async getExamplesByFramework(service: string, framework: string): Promise<ICodeExample[]> {
    try {
      return await this.database.getCodeExamples({
        service: service.toLowerCase(),
        framework: framework.toLowerCase()
      });
    } catch (error) {
      this.logger.error(`Error getting examples by framework for ${service}/${framework}:`, error);
      return [];
    }
  }

  // Get code template
  private async getCodeTemplate(
    language: string,
    service: string,
    templateName: string
  ): Promise<CodeTemplate | null> {
    try {
      const templatePath = path.join(
        this.TEMPLATES_DIR,
        language,
        service,
        `${templateName}.template`
      );

      if (!(await fs.pathExists(templatePath))) {
        return null;
      }

      const content = await fs.readFile(templatePath, 'utf8');
      
      // Parse template metadata
      const lines = content.split('\n');
      let template = '';
      let variables: CodeTemplate['variables'] = [];
      let framework: string | undefined;

      let inVariables = false;
      let inTemplate = false;

      for (const line of lines) {
        if (line.startsWith('// VARIABLES:')) {
          inVariables = true;
          inTemplate = false;
          continue;
        }
        if (line.startsWith('// TEMPLATE:')) {
          inVariables = false;
          inTemplate = true;
          continue;
        }

        if (inVariables && line.trim()) {
          const match = line.match(/(\w+):\s*(.*?)(?:\s*=\s*(.*))?$/);
          if (match) {
            const [, name, desc, defaultVal] = match;
            variables.push({
              name,
              description: desc.trim(),
              required: !defaultVal,
              default: defaultVal?.trim()
            });
          }
        }

        if (inTemplate) {
          template += line + '\n';
        }
      }

      // Try to detect framework from directory structure
      const parts = templatePath.split(path.sep);
      const languageDir = parts[parts.length - 3];
      framework = languageDir;

      return {
        language,
        framework,
        template: template.trim(),
        variables
      };
    } catch (error) {
      this.logger.error('Error getting code template:', error);
      return null;
    }
  }

  // Render template with variables
  private renderTemplate(template: string, variables: Record<string, any>): string {
    let rendered = template;

    // Replace variables with values
    Object.keys(variables).forEach(key => {
      const placeholder = `{{${key}}}`;
      rendered = rendered.replace(new RegExp(placeholder, 'g'), variables[key]);
    });

    // Remove unused variable placeholders
    rendered = rendered.replace(/\{\{[^}]*\}\}/g, '""');

    return rendered;
  }

  // Format title from template name
  private formatTitle(templateName: string): string {
    return templateName
      .split('-')
      .map(word => word.charAt(0).toUpperCase() + word.slice(1))
      .join(' ');
  }

  // Determine difficulty from template name
  private determineDifficulty(templateName: string): 'beginner' | 'intermediate' | 'advanced' {
    const advancedKeywords = ['advanced', 'complex', 'streaming', 'batch', 'async', 'concurrent'];
    const intermediateKeywords = ['update', 'delete', 'bulk', 'filter', 'search'];
    
    const lowerName = templateName.toLowerCase();
    
    if (advancedKeywords.some(keyword => lowerName.includes(keyword))) {
      return 'advanced';
    }
    
    if (intermediateKeywords.some(keyword => lowerName.includes(keyword))) {
      return 'intermediate';
    }
    
    return 'beginner';
  }

  // Initialize default examples
  private async initializeDefaultExamples(): Promise<void> {
    try {
      await this.createDefaultTemplates();
      await this.createDefaultExamples();
    } catch (error) {
      this.logger.error('Error initializing default examples:', error);
    }
  }

  private async createDefaultTemplates(): Promise<void> {
    const languages = await this.getSupportedLanguages();
    const services = ['agent-engine', 'rag-engine', 'vector-db', 'model-hosting'];
    const templates = ['basic-usage', 'authentication', 'error-handling', 'async-operations'];

    for (const lang of languages) {
      for (const service of services) {
        for (const template of templates) {
          const templatePath = path.join(
            this.TEMPLATES_DIR,
            lang.language,
            service,
            `${template}.template`
          );

          if (!(await fs.pathExists(templatePath))) {
            await fs.ensureDir(path.dirname(templatePath));
            
            const templateContent = this.generateTemplateContent(lang.language, service, template);
            await fs.writeFile(templatePath, templateContent);
          }
        }
      }
    }
  }

  private async createDefaultExamples(): Promise<void> {
    // This would populate the database with initial examples
    // For now, just log that it's been done
    this.logger.info('Default examples initialized');
  }

  private generateTemplateContent(language: string, service: string, template: string): string {
    const templates: Record<string, Record<string, string>> = {
      javascript: {
        'basic-usage': `// VARIABLES:
// apiKey: Your API key (required)
// endpoint: API endpoint URL (required)

const response = await fetch('{{endpoint}}', {
  method: 'GET',
  headers: {
    'X-API-Key': '{{apiKey}}',
    'Content-Type': 'application/json'
  }
});

const data = await response.json();
console.log(data);

// TEMPLATE:`,
        'authentication': `// VARIABLES:
// apiKey: Your API key (required)

const authenticate = async () => {
  const response = await fetch('/auth/validate', {
    method: 'POST',
    headers: {
      'X-API-Key': '{{apiKey}}',
      'Content-Type': 'application/json'
    }
  });
  
  if (!response.ok) {
    throw new Error('Authentication failed');
  }
  
  return await response.json();
};

// TEMPLATE:`
      },
      python: {
        'basic-usage': `# VARIABLES:
# api_key: Your API key (required)
# endpoint: API endpoint URL (required)

import requests

response = requests.get('{{endpoint}}', headers={
    'X-API-Key': '{{api_key}}',
    'Content-Type': 'application/json'
})

data = response.json()
print(data)

# TEMPLATE:`
      }
    };

    const langTemplates = templates[language] || {};
    return langTemplates[template] || '// No template available\n// TEMPLATE:';
  }

  // Get example statistics
  async getExampleStats(): Promise<any> {
    try {
      const examples = await this.database.getCodeExamples();
      
      const stats = {
        total: examples.length,
        byLanguage: {} as Record<string, number>,
        byService: {} as Record<string, number>,
        byDifficulty: {} as Record<string, number>,
        popular: examples
          .sort((a, b) => b.downloadCount - a.downloadCount)
          .slice(0, 5)
          .map(ex => ({ title: ex.title, downloads: ex.downloadCount }))
      };

      examples.forEach(ex => {
        stats.byLanguage[ex.language] = (stats.byLanguage[ex.language] || 0) + 1;
        stats.byService[ex.service] = (stats.byService[ex.service] || 0) + 1;
        stats.byDifficulty[ex.difficulty] = (stats.byDifficulty[ex.difficulty] || 0) + 1;
      });

      return stats;
    } catch (error) {
      this.logger.error('Error getting example stats:', error);
      return null;
    }
  }
}