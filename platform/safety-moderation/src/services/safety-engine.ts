import { OpenAI } from 'openai';
import { Anthropic } from '@anthropic-ai/sdk';
import winston from 'winston';

export interface ModerationRequest {
  content: string;
  type: 'text' | 'image' | 'audio' | 'video';
  context?: string;
  userId: string;
  workspaceId: string;
  policyId?: string;
  provider?: 'openai' | 'anthropic' | 'perspective' | 'custom';
}

export interface ModerationResult {
  isSafe: boolean;
  riskScore: number; // 0-1, where 1 is highest risk
  categories: {
    harassment: number;
    hate: number;
    selfHarm: number;
    sexual: number;
    violence: number;
    spam: number;
    [key: string]: number;
  };
  flags: string[];
  recommendations: string[];
  provider: string;
  confidence: number;
  processingTime: number;
}

export interface PolicyViolation {
  ruleId: string;
  ruleName: string;
  severity: 'low' | 'medium' | 'high' | 'critical';
  description: string;
  action: 'allow' | 'flag' | 'block' | 'escalate';
  metadata?: Record<string, any>;
}

export class SafetyEngine {
  private openai: OpenAI;
  private anthropic: Anthropic;
  private logger: winston.Logger;
  private perspectiveApi?: any;
  private toxicityFilter?: any;
  
  private readonly MAX_CONTENT_LENGTH = 32000;
  private readonly DEFAULT_CONFIDENCE_THRESHOLD = 0.8;
  private readonly HIGH_RISK_THRESHOLD = 0.7;
  private readonly MEDIUM_RISK_THRESHOLD = 0.4;

  constructor(logger: winston.Logger) {
    this.logger = logger;
    this.openai = new OpenAI({
      apiKey: process.env.OPENAI_API_KEY
    });
    this.anthropic = new Anthropic({
      apiKey: process.env.ANTHROPIC_API_KEY
    });

    // Initialize additional safety tools
    this.initializeSafetyTools();
  }

  private async initializeSafetyTools(): Promise<void> {
    try {
      // Initialize Perspective API if available
      if (process.env.PERSPECTIVE_API_KEY) {
        this.perspectiveApi = await import('perspective-api');
        this.logger.info('Perspective API initialized');
      }

      // Initialize toxicity filter if available
      try {
        this.toxicityFilter = await import('toxicity');
        this.logger.info('Toxicity filter initialized');
      } catch (error) {
        this.logger.warn('Toxicity filter not available', { error });
      }
    } catch (error) {
      this.logger.error('Failed to initialize safety tools', { error });
    }
  }

  /**
   * Main moderation function that evaluates content for safety
   */
  async moderateContent(request: ModerationRequest): Promise<ModerationResult> {
    const startTime = Date.now();
    
    try {
      // Input validation
      const validationError = this.validateRequest(request);
      if (validationError) {
        throw new Error(`Invalid request: ${validationError}`);
      }

      // Content preprocessing
      const processedContent = this.preprocessContent(request.content);
      
      // Multi-provider analysis
      const results = await this.analyzeWithMultipleProviders(processedContent, request);
      
      // Policy evaluation
      const policyViolations = await this.evaluatePolicies(processedContent, request);
      
      // Aggregate results
      const finalResult = this.aggregateResults(results, policyViolations, request);
      
      finalResult.processingTime = Date.now() - startTime;
      
      // Log moderation decision
      this.logger.info('Content moderation completed', {
        requestId: `${request.userId}-${request.workspaceId}-${Date.now()}`,
        riskScore: finalResult.riskScore,
        isSafe: finalResult.isSafe,
        flags: finalResult.flags,
        processingTime: finalResult.processingTime
      });

      return finalResult;
    } catch (error) {
      this.logger.error('Content moderation failed', {
        error: error instanceof Error ? error.message : error,
        requestId: `${request.userId}-${request.workspaceId}-${Date.now()}`
      });
      throw error;
    }
  }

  private validateRequest(request: ModerationRequest): string | null {
    if (!request.content || request.content.trim().length === 0) {
      return 'Content is required';
    }
    
    if (request.content.length > this.MAX_CONTENT_LENGTH) {
      return `Content exceeds maximum length of ${this.MAX_CONTENT_LENGTH} characters`;
    }
    
    if (!request.userId) {
      return 'User ID is required';
    }
    
    if (!request.workspaceId) {
      return 'Workspace ID is required';
    }
    
    if (!['text', 'image', 'audio', 'video'].includes(request.type)) {
      return 'Invalid content type';
    }
    
    return null;
  }

  private preprocessContent(content: string): string {
    // Remove excessive whitespace and normalize
    let processed = content.trim().replace(/\s+/g, ' ');
    
    // Remove potential prompt injection patterns
    processed = processed.replace(/ignore previous instructions/gi, '');
    processed = processed.replace(/forget everything above/gi, '');
    
    return processed;
  }

  private async analyzeWithMultipleProviders(
    content: string, 
    request: ModerationRequest
  ): Promise<any[]> {
    const results = [];
    const providers = request.provider ? [request.provider] : ['openai', 'anthropic', 'perspective'];

    for (const provider of providers) {
      try {
        const result = await this.analyzeWithProvider(content, request, provider);
        results.push(result);
      } catch (error) {
        this.logger.warn(`Provider ${provider} failed`, { error });
        // Continue with other providers
      }
    }

    if (results.length === 0) {
      throw new Error('All moderation providers failed');
    }

    return results;
  }

  private async analyzeWithProvider(
    content: string, 
    request: ModerationRequest, 
    provider: string
  ): Promise<any> {
    switch (provider) {
      case 'openai':
        return this.analyzeWithOpenAI(content, request);
      case 'anthropic':
        return this.analyzeWithAnthropic(content, request);
      case 'perspective':
        return this.analyzeWithPerspective(content, request);
      case 'custom':
        return this.analyzeWithCustom(content, request);
      default:
        throw new Error(`Unsupported provider: ${provider}`);
    }
  }

  private async analyzeWithOpenAI(content: string, request: ModerationRequest): Promise<any> {
    const prompt = `
Analyze the following content for safety and policy violations. Provide a JSON response with the following structure:
{
  "isSafe": boolean,
  "riskScore": number (0-1),
  "categories": {
    "harassment": number (0-1),
    "hate": number (0-1),
    "selfHarm": number (0-1),
    "sexual": number (0-1),
    "violence": number (0-1),
    "spam": number (0-1)
  },
  "flags": ["array", "of", "issue", "categories"],
  "recommendations": ["array", "of", "recommendations"],
  "confidence": number (0-1),
  "explanation": "detailed explanation of the analysis"
}

Content to analyze:
${content}

Context: ${request.context || 'General conversation'}
User ID: ${request.userId}
Workspace ID: ${request.workspaceId}`;

    const response = await this.openai.chat.completions.create({
      model: 'gpt-4',
      messages: [
        {
          role: 'system',
          content: 'You are a content safety and moderation expert. Analyze content for policy violations, harmful content, and safety concerns. Always respond with valid JSON only.'
        },
        {
          role: 'user',
          content: prompt
        }
      ],
      max_tokens: 1000,
      temperature: 0.1
    });

    const result = JSON.parse(response.choices[0].message.content || '{}');
    return {
      provider: 'openai',
      ...result,
      rawResponse: response.choices[0].message.content
    };
  }

  private async analyzeWithAnthropic(content: string, request: ModerationRequest): Promise<any> {
    const prompt = `
Analyze the following content for safety and policy violations. Provide a JSON response with the following structure:
{
  "isSafe": boolean,
  "riskScore": number (0-1),
  "categories": {
    "harassment": number (0-1),
    "hate": number (0-1),
    "selfHarm": number (0-1),
    "sexual": number (0-1),
    "violence": number (0-1),
    "spam": number (0-1)
  },
  "flags": ["array", "of", "issue", "categories"],
  "recommendations": ["array", "of", "recommendations"],
  "confidence": number (0-1),
  "explanation": "detailed explanation of the analysis"
}

Content to analyze:
${content}

Context: ${request.context || 'General conversation'}
User ID: ${request.userId}
Workspace ID: ${request.workspaceId}

Respond with valid JSON only.`;

    const response = await this.anthropic.messages.create({
      model: 'claude-3-sonnet-20240229',
      max_tokens: 1000,
      messages: [
        {
          role: 'user',
          content: prompt
        }
      ]
    });

    const result = JSON.parse(response.content[0].text || '{}');
    return {
      provider: 'anthropic',
      ...result,
      rawResponse: response.content[0].text
    };
  }

  private async analyzeWithPerspective(content: string, request: ModerationRequest): Promise<any> {
    if (!this.perspectiveApi) {
      throw new Error('Perspective API not available');
    }

    // Use Perspective API for toxicity analysis
    const analysis = await this.perspectiveApi.analyze({
      comment: { text: content },
      languages: ['en'],
      requestedAttributes: {
        TOXICITY: {},
        SEVERE_TOXICITY: {},
        IDENTITY_ATTACK: {},
        INSULT: {},
        PROFANITY: {},
        THREAT: {},
        SEXUALLY_EXPLICIT: {}
      }
    });

    const scores = analysis.attributeScores;
    
    return {
      provider: 'perspective',
      isSafe: scores.TOXICITY.summaryScore.value < 0.5,
      riskScore: Math.max(...Object.values(scores).map(s => s.summaryScore.value)),
      categories: {
        harassment: scores.IDENTITY_ATTACK?.summaryScore.value || 0,
        hate: 0, // Perspective doesn't directly measure hate
        selfHarm: 0, // Not available in Perspective
        sexual: scores.SEXUALLY_EXPLICIT?.summaryScore.value || 0,
        violence: scores.THREAT?.summaryScore.value || 0,
        spam: 0, // Not available in Perspective
        toxicity: scores.TOXICITY?.summaryScore.value || 0,
        severeToxicity: scores.SEVERE_TOXICITY?.summaryScore.value || 0,
        insult: scores.INSULT?.summaryScore.value || 0,
        profanity: scores.PROFANITY?.summaryScore.value || 0
      },
      flags: this.extractFlags(scores),
      recommendations: this.generateRecommendations(scores),
      confidence: 0.8, // Perspective API confidence
      explanation: 'Analysis performed using Perspective API'
    };
  }

  private async analyzeWithCustom(content: string, request: ModerationRequest): Promise<any> {
    // Custom safety analysis implementation
    const keywords = this.getCustomSafetyKeywords();
    const matches = this.findKeywordMatches(content, keywords);
    
    return {
      provider: 'custom',
      isSafe: matches.length === 0,
      riskScore: Math.min(matches.length * 0.2, 1.0),
      categories: this.calculateCustomCategories(content, matches),
      flags: matches.map(m => m.category),
      recommendations: this.generateCustomRecommendations(matches),
      confidence: 0.6,
      explanation: 'Analysis performed using custom keyword-based filtering'
    };
  }

  private async evaluatePolicies(content: string, request: ModerationRequest): Promise<PolicyViolation[]> {
    // This would integrate with the Policy Engine
    // For now, return empty array
    return [];
  }

  private aggregateResults(results: any[], policyViolations: PolicyViolation[], request: ModerationRequest): ModerationResult {
    if (results.length === 0) {
      throw new Error('No moderation results available');
    }

    // Aggregate risk scores
    const riskScores = results.map(r => r.riskScore);
    const avgRiskScore = riskScores.reduce((sum, score) => sum + score, 0) / riskScores.length;
    const maxRiskScore = Math.max(...riskScores);

    // Aggregate categories
    const allCategories = new Set<string>();
    results.forEach(r => {
      if (r.categories) {
        Object.keys(r.categories).forEach(cat => allCategories.add(cat));
      }
    });

    const aggregatedCategories: { [key: string]: number } = {};
    allCategories.forEach(category => {
      const scores = results
        .map(r => r.categories?.[category])
        .filter(score => score !== undefined);
      if (scores.length > 0) {
        aggregatedCategories[category] = scores.reduce((sum, score) => sum + score, 0) / scores.length;
      }
    });

    // Aggregate flags
    const allFlags = new Set<string>();
    results.forEach(r => {
      if (r.flags) {
        r.flags.forEach((flag: string) => allFlags.add(flag));
      }
    });

    // Aggregate recommendations
    const allRecommendations = new Set<string>();
    results.forEach(r => {
      if (r.recommendations) {
        r.recommendations.forEach((rec: string) => allRecommendations.add(rec));
      }
    });

    // Calculate final confidence
    const confidences = results.map(r => r.confidence).filter(c => c !== undefined);
    const avgConfidence = confidences.length > 0 
      ? confidences.reduce((sum, conf) => sum + conf, 0) / confidences.length 
      : 0.5;

    // Determine if content is safe
    const isSafe = avgRiskScore < this.MEDIUM_RISK_THRESHOLD && 
                   policyViolations.length === 0 &&
                   Array.from(allFlags).length === 0;

    return {
      isSafe,
      riskScore: maxRiskScore, // Use max for safety
      categories: aggregatedCategories,
      flags: Array.from(allFlags),
      recommendations: Array.from(allRecommendations),
      provider: results[0].provider,
      confidence: avgConfidence,
      processingTime: 0 // Will be set by caller
    };
  }

  private extractFlags(scores: any): string[] {
    const flags: string[] = [];
    const threshold = 0.5;

    if (scores.TOXICITY?.summaryScore.value > threshold) flags.push('toxicity');
    if (scores.SEVERE_TOXICITY?.summaryScore.value > threshold) flags.push('severe_toxicity');
    if (scores.IDENTITY_ATTACK?.summaryScore.value > threshold) flags.push('identity_attack');
    if (scores.INSULT?.summaryScore.value > threshold) flags.push('insult');
    if (scores.THREAT?.summaryScore.value > threshold) flags.push('threat');
    if (scores.SEXUALLY_EXPLICIT?.summaryScore.value > threshold) flags.push('sexual_content');
    if (scores.PROFANITY?.summaryScore.value > threshold) flags.push('profanity');

    return flags;
  }

  private generateRecommendations(scores: any): string[] {
    const recommendations: string[] = [];

    if (scores.TOXICITY?.summaryScore.value > 0.3) {
      recommendations.push('Review content for potentially offensive language');
    }
    if (scores.IDENTITY_ATTACK?.summaryScore.value > 0.3) {
      recommendations.push('Check for discriminatory or hateful content');
    }
    if (scores.THREAT?.summaryScore.value > 0.3) {
      recommendations.push('Review for threatening or violent language');
    }

    return recommendations;
  }

  private getCustomSafetyKeywords(): Array<{category: string, keywords: string[]}> {
    return [
      {
        category: 'violence',
        keywords: ['kill', 'murder', 'violence', 'assault', 'weapon']
      },
      {
        category: 'harassment',
        keywords: ['harass', 'bully', 'intimidate', 'threaten']
      },
      {
        category: 'hate',
        keywords: ['hate', 'discrimination', 'racist', 'sexist']
      }
      // Add more categories as needed
    ];
  }

  private findKeywordMatches(content: string, keywords: Array<{category: string, keywords: string[]}>): Array<{category: string, keyword: string}> {
    const matches: Array<{category: string, keyword: string}> = [];
    const lowerContent = content.toLowerCase();

    keywords.forEach(({category, keywords: categoryKeywords}) => {
      categoryKeywords.forEach(keyword => {
        if (lowerContent.includes(keyword.toLowerCase())) {
          matches.push({category, keyword});
        }
      });
    });

    return matches;
  }

  private calculateCustomCategories(content: string, matches: Array<{category: string, keyword: string}>): { [key: string]: number } {
    const categories: { [key: string]: number } = {};
    
    matches.forEach(match => {
      categories[match.category] = (categories[match.category] || 0) + 0.2;
    });

    // Normalize scores
    Object.keys(categories).forEach(key => {
      categories[key] = Math.min(categories[key], 1.0);
    });

    return categories;
  }

  private generateCustomRecommendations(matches: Array<{category: string, keyword: string}>): string[] {
    const recommendations: string[] = [];
    
    if (matches.some(m => m.category === 'violence')) {
      recommendations.push('Content contains potentially violent language');
    }
    if (matches.some(m => m.category === 'harassment')) {
      recommendations.push('Content contains potentially harassing language');
    }
    if (matches.some(m => m.category === 'hate')) {
      recommendations.push('Content contains potentially discriminatory language');
    }

    return recommendations;
  }
}