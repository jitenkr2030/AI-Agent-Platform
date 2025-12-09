import winston from 'winston';
import axios from 'axios';

interface ActionParameter {
  name: string;
  type: 'string' | 'number' | 'boolean' | 'object' | 'array';
  required: boolean;
  description?: string;
  default?: any;
}

interface ActionDefinition {
  name: string;
  description: string;
  parameters: ActionParameter[];
  category: 'communication' | 'productivity' | 'data' | 'integration' | 'utility';
  requiresAuth: boolean;
  rateLimit?: {
    requests: number;
    window: number; // seconds
  };
}

interface ActionResult {
  success: boolean;
  data?: any;
  error?: string;
  metadata?: any;
}

export class ActionAdapter {
  private logger: winston.Logger;
  private actions: Map<string, ActionDefinition> = new Map();
  private rateLimiters: Map<string, { count: number; resetTime: number }> = new Map();

  constructor(logger: winston.Logger) {
    this.logger = logger;
    this.initializeActions();
  }

  private initializeActions() {
    // Communication actions
    this.registerAction({
      name: 'send_email',
      description: 'Send an email via SMTP',
      parameters: [
        { name: 'to', type: 'string', required: true, description: 'Recipient email address' },
        { name: 'subject', type: 'string', required: true, description: 'Email subject' },
        { name: 'body', type: 'string', required: true, description: 'Email body content' },
        { name: 'from', type: 'string', required: false, description: 'Sender email address' }
      ],
      category: 'communication',
      requiresAuth: true,
      rateLimit: { requests: 10, window: 60 }
    });

    this.registerAction({
      name: 'send_slack_message',
      description: 'Send a message to Slack channel',
      parameters: [
        { name: 'channel', type: 'string', required: true, description: 'Slack channel ID or name' },
        { name: 'message', type: 'string', required: true, description: 'Message content' },
        { name: 'username', type: 'string', required: false, description: 'Bot username' }
      ],
      category: 'communication',
      requiresAuth: true,
      rateLimit: { requests: 100, window: 60 }
    });

    this.registerAction({
      name: 'create_calendar_event',
      description: 'Create a calendar event',
      parameters: [
        { name: 'title', type: 'string', required: true, description: 'Event title' },
        { name: 'start', type: 'string', required: true, description: 'Start datetime (ISO format)' },
        { name: 'end', type: 'string', required: true, description: 'End datetime (ISO format)' },
        { name: 'attendees', type: 'array', required: false, description: 'List of attendee emails' },
        { name: 'location', type: 'string', required: false, description: 'Event location' },
        { name: 'description', type: 'string', required: false, description: 'Event description' }
      ],
      category: 'productivity',
      requiresAuth: true
    });

    // Data actions
    this.registerAction({
      name: 'query_database',
      description: 'Execute a database query',
      parameters: [
        { name: 'query', type: 'string', required: true, description: 'SQL query to execute' },
        { name: 'parameters', type: 'object', required: false, description: 'Query parameters' }
      ],
      category: 'data',
      requiresAuth: true,
      rateLimit: { requests: 50, window: 60 }
    });

    this.registerAction({
      name: 'get_weather',
      description: 'Get current weather for a location',
      parameters: [
        { name: 'location', type: 'string', required: true, description: 'City name or coordinates' },
        { name: 'units', type: 'string', required: false, default: 'celsius', description: 'Temperature units (celsius, fahrenheit)' }
      ],
      category: 'data',
      requiresAuth: false,
      rateLimit: { requests: 1000, window: 3600 }
    });

    // Integration actions
    this.registerAction({
      name: 'create_crm_contact',
      description: 'Create a contact in CRM system',
      parameters: [
        { name: 'name', type: 'string', required: true, description: 'Contact name' },
        { name: 'email', type: 'string', required: true, description: 'Contact email' },
        { name: 'phone', type: 'string', required: false, description: 'Contact phone' },
        { name: 'company', type: 'string', required: false, description: 'Company name' },
        { name: 'notes', type: 'string', required: false, description: 'Additional notes' }
      ],
      category: 'integration',
      requiresAuth: true
    });

    this.registerAction({
      name: 'create_ticket',
      description: 'Create a support ticket',
      parameters: [
        { name: 'subject', type: 'string', required: true, description: 'Ticket subject' },
        { name: 'description', type: 'string', required: true, description: 'Ticket description' },
        { name: 'priority', type: 'string', required: false, default: 'medium', description: 'Priority level (low, medium, high, urgent)' },
        { name: 'category', type: 'string', required: false, description: 'Ticket category' }
      ],
      category: 'integration',
      requiresAuth: true
    });

    // Utility actions
    this.registerAction({
      name: 'generate_pdf',
      description: 'Generate a PDF document',
      parameters: [
        { name: 'content', type: 'string', required: true, description: 'Content to include in PDF' },
        { name: 'title', type: 'string', required: false, description: 'PDF title' },
        { name: 'format', type: 'string', required: false, default: 'A4', description: 'Page format (A4, Letter, etc.)' }
      ],
      category: 'utility',
      requiresAuth: false
    });

    this.registerAction({
      name: 'webhook_call',
      description: 'Make a webhook HTTP request',
      parameters: [
        { name: 'url', type: 'string', required: true, description: 'Webhook URL' },
        { name: 'method', type: 'string', required: false, default: 'POST', description: 'HTTP method' },
        { name: 'payload', type: 'object', required: false, description: 'Request payload' },
        { name: 'headers', type: 'object', required: false, description: 'Request headers' }
      ],
      category: 'utility',
      requiresAuth: false
    });

    this.logger.info('Initialized action adapter', {
      totalActions: this.actions.size
    });
  }

  private registerAction(action: ActionDefinition) {
    this.actions.set(action.name, action);
  }

  getAvailableActions(): ActionDefinition[] {
    return Array.from(this.actions.values());
  }

  getAction(actionName: string): ActionDefinition | undefined {
    return this.actions.get(actionName);
  }

  async executeAction(
    actionName: string,
    parameters: any,
    agentId?: string
  ): Promise<ActionResult> {
    const startTime = Date.now();

    try {
      // Check if action exists
      const action = this.getAction(actionName);
      if (!action) {
        return {
          success: false,
          error: `Action not found: ${actionName}`
        };
      }

      // Validate parameters
      const validation = this.validateParameters(parameters, action);
      if (!validation.valid) {
        return {
          success: false,
          error: `Parameter validation failed: ${validation.errors.join(', ')}`
        };
      }

      // Check rate limiting
      if (action.rateLimit) {
        const rateLimitCheck = this.checkRateLimit(actionName, action.rateLimit);
        if (!rateLimitCheck.allowed) {
          return {
            success: false,
            error: `Rate limit exceeded. Try again in ${rateLimitCheck.waitTime} seconds.`
          };
        }
      }

      // Execute the action
      const result = await this.executeActionLogic(actionName, parameters, agentId);

      this.logger.info('Action executed successfully', {
        action: actionName,
        agentId,
        duration: Date.now() - startTime,
        success: result.success
      });

      return result;
    } catch (error) {
      this.logger.error('Action execution failed', {
        action: actionName,
        error: error.message,
        stack: error.stack,
        agentId
      });

      return {
        success: false,
        error: error.message
      };
    }
  }

  private validateParameters(
    parameters: any,
    action: ActionDefinition
  ): { valid: boolean; errors: string[] } {
    const errors: string[] = [];

    for (const param of action.parameters) {
      const value = parameters[param.name];

      if (param.required && (value === undefined || value === null)) {
        errors.push(`Missing required parameter: ${param.name}`);
        continue;
      }

      if (value !== undefined && value !== null) {
        // Type validation
        if (!this.validateParameterType(value, param.type)) {
          errors.push(`Invalid type for parameter ${param.name}. Expected ${param.type}`);
        }
      } else if (param.default !== undefined) {
        // Use default value
        parameters[param.name] = param.default;
      }
    }

    return {
      valid: errors.length === 0,
      errors
    };
  }

  private validateParameterType(value: any, expectedType: string): boolean {
    switch (expectedType) {
      case 'string':
        return typeof value === 'string';
      case 'number':
        return typeof value === 'number' && !isNaN(value);
      case 'boolean':
        return typeof value === 'boolean';
      case 'object':
        return typeof value === 'object' && value !== null && !Array.isArray(value);
      case 'array':
        return Array.isArray(value);
      default:
        return true; // Unknown type, skip validation
    }
  }

  private checkRateLimit(actionName: string, rateLimit: { requests: number; window: number }) {
    const key = `${actionName}`;
    const now = Date.now();
    const windowMs = rateLimit.window * 1000;

    if (!this.rateLimiters.has(key)) {
      this.rateLimiters.set(key, { count: 0, resetTime: now + windowMs });
    }

    const limiter = this.rateLimiters.get(key)!;

    if (now > limiter.resetTime) {
      // Reset window
      limiter.count = 0;
      limiter.resetTime = now + windowMs;
    }

    if (limiter.count >= rateLimit.requests) {
      return {
        allowed: false,
        waitTime: Math.ceil((limiter.resetTime - now) / 1000)
      };
    }

    limiter.count++;
    return { allowed: true };
  }

  private async executeActionLogic(
    actionName: string,
    parameters: any,
    agentId?: string
  ): Promise<ActionResult> {
    // This is where the actual action execution logic would go
    // For demonstration, I'll implement a few actions with real integrations

    switch (actionName) {
      case 'send_email':
        return await this.sendEmail(parameters);
      
      case 'send_slack_message':
        return await this.sendSlackMessage(parameters);
      
      case 'get_weather':
        return await this.getWeather(parameters);
      
      case 'webhook_call':
        return await this.makeWebhookCall(parameters);
      
      case 'create_calendar_event':
        return await this.createCalendarEvent(parameters);
      
      case 'generate_pdf':
        return await this.generatePDF(parameters);
      
      // Database and CRM actions would require proper integrations
      case 'query_database':
      case 'create_crm_contact':
      case 'create_ticket':
        return {
          success: false,
          error: `${actionName} requires integration setup. This is a demo implementation.`
        };
      
      default:
        return {
          success: false,
          error: `Action implementation not found: ${actionName}`
        };
    }
  }

  private async sendEmail(parameters: any): Promise<ActionResult> {
    // This would integrate with an email service like SendGrid, AWS SES, etc.
    // For demo purposes, we'll just log the attempt
    this.logger.info('Email action called', {
      to: parameters.to,
      subject: parameters.subject,
      from: parameters.from
    });

    // Simulate email sending
    await new Promise(resolve => setTimeout(resolve, 1000));

    return {
      success: true,
      data: {
        messageId: `email_${Date.now()}`,
        status: 'sent'
      },
      metadata: {
        to: parameters.to,
        subject: parameters.subject
      }
    };
  }

  private async sendSlackMessage(parameters: any): Promise<ActionResult> {
    const webhookUrl = process.env.SLACK_WEBHOOK_URL;
    
    if (!webhookUrl) {
      return {
        success: false,
        error: 'Slack webhook URL not configured'
      };
    }

    try {
      const response = await axios.post(webhookUrl, {
        text: parameters.message,
        channel: parameters.channel,
        username: parameters.username || 'AI Agent Bot'
      });

      return {
        success: response.status === 200,
        data: {
          messageId: response.data.ts || `msg_${Date.now()}`,
          channel: parameters.channel
        }
      };
    } catch (error) {
      return {
        success: false,
        error: `Slack API error: ${error.message}`
      };
    }
  }

  private async getWeather(parameters: any): Promise<ActionResult> {
    const apiKey = process.env.WEATHER_API_KEY;
    
    if (!apiKey) {
      return {
        success: false,
        error: 'Weather API key not configured'
      };
    }

    try {
      const response = await axios.get(`https://api.openweathermap.org/data/2.5/weather`, {
        params: {
          q: parameters.location,
          appid: apiKey,
          units: parameters.units || 'metric'
        }
      });

      const weather = response.data;
      
      return {
        success: true,
        data: {
          location: weather.name,
          temperature: weather.main.temp,
          humidity: weather.main.humidity,
          description: weather.weather[0].description,
          windSpeed: weather.wind.speed
        }
      };
    } catch (error) {
      return {
        success: false,
        error: `Weather API error: ${error.message}`
      };
    }
  }

  private async makeWebhookCall(parameters: any): Promise<ActionResult> {
    try {
      const response = await axios({
        method: parameters.method || 'POST',
        url: parameters.url,
        data: parameters.payload,
        headers: parameters.headers || {}
      });

      return {
        success: true,
        data: {
          statusCode: response.status,
          response: response.data
        }
      };
    } catch (error) {
      return {
        success: false,
        error: `Webhook error: ${error.message}`
      };
    }
  }

  private async createCalendarEvent(parameters: any): Promise<ActionResult> {
    // This would integrate with Google Calendar, Outlook, etc.
    // For demo purposes, we'll return a mock event ID
    this.logger.info('Calendar event created', {
      title: parameters.title,
      start: parameters.start,
      end: parameters.end
    });

    return {
      success: true,
      data: {
        eventId: `event_${Date.now()}`,
        title: parameters.title,
        start: parameters.start,
        end: parameters.end
      }
    };
  }

  private async generatePDF(parameters: any): Promise<ActionResult> {
    // This would use a library like Puppeteer or jsPDF to generate PDFs
    // For demo purposes, we'll return success
    this.logger.info('PDF generation requested', {
      title: parameters.title,
      contentLength: parameters.content?.length || 0
    });

    return {
      success: true,
      data: {
        pdfId: `pdf_${Date.now()}`,
        downloadUrl: `/api/download/pdf_${Date.now()}.pdf`
      }
    };
  }
}