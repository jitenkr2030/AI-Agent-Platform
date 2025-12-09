import mongoose, { Schema, Document } from 'mongoose';
import winston from 'winston';

// Interfaces
export interface IDeveloper extends Document {
  email: string;
  name: string;
  company?: string;
  role: 'developer' | 'admin' | 'super_admin';
  apiKeys: Array<{
    key: string;
    name: string;
    createdAt: Date;
    lastUsed?: Date;
    permissions: string[];
    isActive: boolean;
  }>;
  preferences: {
    theme: 'light' | 'dark';
    language: string;
    notifications: {
      email: boolean;
      webhook: boolean;
      slack: boolean;
    };
  };
  usage: {
    totalRequests: number;
    monthlyRequests: number;
    lastRequest?: Date;
    rateLimitTier: 'free' | 'pro' | 'enterprise';
  };
  createdAt: Date;
  updatedAt: Date;
  lastLogin?: Date;
  isActive: boolean;
  verificationStatus: 'pending' | 'verified' | 'rejected';
  verificationToken?: string;
}

export interface IApiEndpoint extends Document {
  service: string;
  path: string;
  method: 'GET' | 'POST' | 'PUT' | 'DELETE' | 'PATCH';
  summary: string;
  description: string;
  parameters: Array<{
    name: string;
    type: string;
    required: boolean;
    description: string;
    default?: any;
    enum?: string[];
  }>;
  responses: Array<{
    statusCode: number;
    description: string;
    schema: any;
    example: any;
  }>;
  tags: string[];
  authentication: {
    required: boolean;
    type: 'api_key' | 'jwt' | 'oauth' | 'none';
    scopes?: string[];
  };
  rateLimit?: {
    requests: number;
    window: string;
  };
  examples: Array<{
    language: string;
    code: string;
    description: string;
  }>;
  createdAt: Date;
  updatedAt: Date;
}

export interface ICodeExample extends Document {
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
  rating: number;
  downloadCount: number;
  createdAt: Date;
  updatedAt: Date;
}

export interface ITestingSession extends Document {
  developerId: mongoose.Types.ObjectId;
  endpoint: string;
  method: string;
  requestData: any;
  responseData?: any;
  statusCode?: number;
  executionTime?: number;
  isSuccessful: boolean;
  error?: string;
  createdAt: Date;
}

export interface IFeedback extends Document {
  developerId: mongoose.Types.ObjectId;
  type: 'bug' | 'feature_request' | 'documentation' | 'general';
  title: string;
  description: string;
  status: 'open' | 'in_progress' | 'resolved' | 'closed';
  priority: 'low' | 'medium' | 'high' | 'urgent';
  assignedTo?: string;
  resolvedAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

export interface ISystemConfig extends Document {
  key: string;
  value: any;
  type: 'string' | 'number' | 'boolean' | 'object' | 'array';
  description: string;
  isPublic: boolean;
  updatedBy: string;
  updatedAt: Date;
}

// Schemas
const DeveloperSchema = new Schema<IDeveloper>({
  email: { type: String, required: true, unique: true, lowercase: true },
  name: { type: String, required: true },
  company: { type: String },
  role: { type: String, enum: ['developer', 'admin', 'super_admin'], default: 'developer' },
  apiKeys: [{
    key: { type: String, required: true },
    name: { type: String, required: true },
    createdAt: { type: Date, default: Date.now },
    lastUsed: { type: Date },
    permissions: [{ type: String }],
    isActive: { type: Boolean, default: true }
  }],
  preferences: {
    theme: { type: String, enum: ['light', 'dark'], default: 'light' },
    language: { type: String, default: 'en' },
    notifications: {
      email: { type: Boolean, default: true },
      webhook: { type: Boolean, default: false },
      slack: { type: Boolean, default: false }
    }
  },
  usage: {
    totalRequests: { type: Number, default: 0 },
    monthlyRequests: { type: Number, default: 0 },
    lastRequest: { type: Date },
    rateLimitTier: { type: String, enum: ['free', 'pro', 'enterprise'], default: 'free' }
  },
  lastLogin: { type: Date },
  isActive: { type: Boolean, default: true },
  verificationStatus: { type: String, enum: ['pending', 'verified', 'rejected'], default: 'pending' },
  verificationToken: { type: String }
}, {
  timestamps: true
});

const ApiEndpointSchema = new Schema<IApiEndpoint>({
  service: { type: String, required: true, index: true },
  path: { type: String, required: true },
  method: { type: String, enum: ['GET', 'POST', 'PUT', 'DELETE', 'PATCH'], required: true },
  summary: { type: String, required: true },
  description: { type: String, required: true },
  parameters: [{
    name: { type: String, required: true },
    type: { type: String, required: true },
    required: { type: Boolean, default: false },
    description: { type: String, required: true },
    default: { type: Schema.Types.Mixed },
    enum: [{ type: String }]
  }],
  responses: [{
    statusCode: { type: Number, required: true },
    description: { type: String, required: true },
    schema: { type: Schema.Types.Mixed },
    example: { type: Schema.Types.Mixed }
  }],
  tags: [{ type: String, index: true }],
  authentication: {
    required: { type: Boolean, default: false },
    type: { type: String, enum: ['api_key', 'jwt', 'oauth', 'none'], default: 'none' },
    scopes: [{ type: String }]
  },
  rateLimit: {
    requests: { type: Number },
    window: { type: String }
  },
  examples: [{
    language: { type: String, required: true },
    code: { type: String, required: true },
    description: { type: String }
  }]
}, {
  timestamps: true
});

const CodeExampleSchema = new Schema<ICodeExample>({
  service: { type: String, required: true, index: true },
  endpoint: { type: String, index: true },
  language: { type: String, required: true, index: true },
  framework: { type: String, index: true },
  title: { type: String, required: true },
  description: { type: String, required: true },
  code: { type: String, required: true },
  difficulty: { type: String, enum: ['beginner', 'intermediate', 'advanced'], default: 'beginner' },
  tags: [{ type: String, index: true }],
  author: { type: String, required: true },
  rating: { type: Number, default: 0, min: 0, max: 5 },
  downloadCount: { type: Number, default: 0 }
}, {
  timestamps: true
});

const TestingSessionSchema = new Schema<ITestingSession>({
  developerId: { type: Schema.Types.ObjectId, ref: 'Developer', required: true, index: true },
  endpoint: { type: String, required: true },
  method: { type: String, required: true },
  requestData: { type: Schema.Types.Mixed },
  responseData: { type: Schema.Types.Mixed },
  statusCode: { type: Number },
  executionTime: { type: Number },
  isSuccessful: { type: Boolean, default: false },
  error: { type: String }
}, {
  timestamps: { createdAt: true, updatedAt: false }
});

const FeedbackSchema = new Schema<IFeedback>({
  developerId: { type: Schema.Types.ObjectId, ref: 'Developer', required: true },
  type: { type: String, enum: ['bug', 'feature_request', 'documentation', 'general'], required: true },
  title: { type: String, required: true },
  description: { type: String, required: true },
  status: { type: String, enum: ['open', 'in_progress', 'resolved', 'closed'], default: 'open' },
  priority: { type: String, enum: ['low', 'medium', 'high', 'urgent'], default: 'medium' },
  assignedTo: { type: String },
  resolvedAt: { type: Date }
}, {
  timestamps: true
});

const SystemConfigSchema = new Schema<ISystemConfig>({
  key: { type: String, required: true, unique: true },
  value: { type: Schema.Types.Mixed, required: true },
  type: { type: String, enum: ['string', 'number', 'boolean', 'object', 'array'], required: true },
  description: { type: String, required: true },
  isPublic: { type: Boolean, default: false },
  updatedBy: { type: String, required: true },
  updatedAt: { type: Date, default: Date.now }
});

// Indexes
ApiEndpointSchema.index({ service: 1, method: 1, path: 1 }, { unique: true });
CodeExampleSchema.index({ service: 1, language: 1, difficulty: 1 });
TestingSessionSchema.index({ developerId: 1, createdAt: -1 });
FeedbackSchema.index({ status: 1, priority: 1, createdAt: -1 });

// Models
export const Developer = mongoose.model<IDeveloper>('Developer', DeveloperSchema);
export const ApiEndpoint = mongoose.model<IApiEndpoint>('ApiEndpoint', ApiEndpointSchema);
export const CodeExample = mongoose.model<ICodeExample>('CodeExample', CodeExampleSchema);
export const TestingSession = mongoose.model<ITestingSession>('TestingSession', TestingSessionSchema);
export const Feedback = mongoose.model<IFeedback>('Feedback', FeedbackSchema);
export const SystemConfig = mongoose.model<ISystemConfig>('SystemConfig', SystemConfigSchema);

export class DatabaseService {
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

  constructor() {
    // Set up connection event listeners
    mongoose.connection.on('connected', () => {
      this.logger.info('Connected to MongoDB');
    });

    mongoose.connection.on('error', (err) => {
      this.logger.error('MongoDB connection error:', err);
    });

    mongoose.connection.on('disconnected', () => {
      this.logger.warn('Disconnected from MongoDB');
    });
  }

  async initialize(): Promise<void> {
    try {
      const mongoUri = process.env.MONGODB_URI || 'mongodb://localhost:27017/developer-portal';
      
      await mongoose.connect(mongoUri, {
        maxPoolSize: 10,
        serverSelectionTimeoutMS: 5000,
        socketTimeoutMS: 45000,
        bufferCommands: false
      });

      this.logger.info('Database initialized successfully');
    } catch (error) {
      this.logger.error('Failed to initialize database:', error);
      throw error;
    }
  }

  async close(): Promise<void> {
    try {
      await mongoose.connection.close();
      this.logger.info('Database connection closed');
    } catch (error) {
      this.logger.error('Error closing database connection:', error);
      throw error;
    }
  }

  // Developer operations
  async createDeveloper(data: Partial<IDeveloper>): Promise<IDeveloper> {
    try {
      const developer = new Developer(data);
      return await developer.save();
    } catch (error) {
      this.logger.error('Error creating developer:', error);
      throw error;
    }
  }

  async findDeveloperByEmail(email: string): Promise<IDeveloper | null> {
    try {
      return await Developer.findOne({ email: email.toLowerCase() }).exec();
    } catch (error) {
      this.logger.error('Error finding developer by email:', error);
      throw error;
    }
  }

  async findDeveloperById(id: string): Promise<IDeveloper | null> {
    try {
      return await Developer.findById(id).exec();
    } catch (error) {
      this.logger.error('Error finding developer by ID:', error);
      throw error;
    }
  }

  async updateDeveloperUsage(developerId: string, increment: boolean = true): Promise<void> {
    try {
      const update = increment 
        ? { $inc: { 'usage.totalRequests': 1, 'usage.monthlyRequests': 1 }, 'usage.lastRequest': new Date() }
        : { $set: { 'usage.lastRequest': new Date() } };
      
      await Developer.findByIdAndUpdate(developerId, update);
    } catch (error) {
      this.logger.error('Error updating developer usage:', error);
      throw error;
    }
  }

  // API Endpoint operations
  async createApiEndpoint(data: Partial<IApiEndpoint>): Promise<IApiEndpoint> {
    try {
      const endpoint = new ApiEndpoint(data);
      return await endpoint.save();
    } catch (error) {
      this.logger.error('Error creating API endpoint:', error);
      throw error;
    }
  }

  async getApiEndpointsByService(service: string): Promise<IApiEndpoint[]> {
    try {
      return await ApiEndpoint.find({ service }).exec();
    } catch (error) {
      this.logger.error('Error getting API endpoints by service:', error);
      throw error;
    }
  }

  // Code Example operations
  async createCodeExample(data: Partial<ICodeExample>): Promise<ICodeExample> {
    try {
      const example = new CodeExample(data);
      return await example.save();
    } catch (error) {
      this.logger.error('Error creating code example:', error);
      throw error;
    }
  }

  async getCodeExamples(filters: any = {}): Promise<ICodeExample[]> {
    try {
      return await CodeExample.find(filters).exec();
    } catch (error) {
      this.logger.error('Error getting code examples:', error);
      throw error;
    }
  }

  // Testing Session operations
  async createTestingSession(data: Partial<ITestingSession>): Promise<ITestingSession> {
    try {
      const session = new TestingSession(data);
      return await session.save();
    } catch (error) {
      this.logger.error('Error creating testing session:', error);
      throw error;
    }
  }

  async getDeveloperTestingHistory(developerId: string, limit: number = 50): Promise<ITestingSession[]> {
    try {
      return await TestingSession.find({ developerId })
        .sort({ createdAt: -1 })
        .limit(limit)
        .exec();
    } catch (error) {
      this.logger.error('Error getting developer testing history:', error);
      throw error;
    }
  }

  // Feedback operations
  async createFeedback(data: Partial<IFeedback>): Promise<IFeedback> {
    try {
      const feedback = new Feedback(data);
      return await feedback.save();
    } catch (error) {
      this.logger.error('Error creating feedback:', error);
      throw error;
    }
  }

  async getFeedbackByStatus(status: string): Promise<IFeedback[]> {
    try {
      return await Feedback.find({ status }).exec();
    } catch (error) {
      this.logger.error('Error getting feedback by status:', error);
      throw error;
    }
  }

  // System Config operations
  async getSystemConfig(key: string): Promise<ISystemConfig | null> {
    try {
      return await SystemConfig.findOne({ key }).exec();
    } catch (error) {
      this.logger.error('Error getting system config:', error);
      throw error;
    }
  }

  async setSystemConfig(key: string, value: any, type: string, description: string, updatedBy: string, isPublic: boolean = false): Promise<ISystemConfig> {
    try {
      return await SystemConfig.findOneAndUpdate(
        { key },
        {
          key,
          value,
          type,
          description,
          updatedBy,
          updatedAt: new Date(),
          isPublic
        },
        { upsert: true, new: true }
      ).exec();
    } catch (error) {
      this.logger.error('Error setting system config:', error);
      throw error;
    }
  }

  // Utility methods
  async getDatabaseStats(): Promise<any> {
    try {
      const stats = {
        developers: await Developer.countDocuments(),
        apiEndpoints: await ApiEndpoint.countDocuments(),
        codeExamples: await CodeExample.countDocuments(),
        testingSessions: await TestingSession.countDocuments(),
        feedback: await Feedback.countDocuments()
      };
      return stats;
    } catch (error) {
      this.logger.error('Error getting database stats:', error);
      throw error;
    }
  }

  async healthCheck(): Promise<boolean> {
    try {
      await mongoose.connection.db.admin().ping();
      return true;
    } catch (error) {
      this.logger.error('Database health check failed:', error);
      return false;
    }
  }
}