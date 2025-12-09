import mongoose, { Schema, Document, Model } from 'mongoose';

// Interface definitions
export interface ISDK extends Document {
  name: string;
  version: string;
  description?: string;
  language: 'typescript' | 'javascript' | 'python' | 'java' | 'go' | 'csharp' | 'ruby' | 'php';
  platform: 'node' | 'browser' | 'universal';
  apiVersion: string;
  source: {
    openapi?: string;
    graphql?: string;
    protobuf?: string;
    custom?: string;
  };
  template: string;
  dependencies: Record<string, string>;
  devDependencies: Record<string, string>;
  scripts: Record<string, string>;
  files: SDKFile[];
  documentation: {
    readme: string;
    api: string;
    examples: string[];
  };
  build: {
    command: string;
    output: string;
    entry: string;
  };
  publish: {
    registry?: string;
    scope?: string;
    access: 'public' | 'private';
  };
  analytics: {
    downloads: number;
    stars: number;
    forks: number;
    issues: number;
  };
  status: 'active' | 'deprecated' | 'draft';
  createdBy: string;
  teamId?: string;
  tags: string[];
  metadata: Record<string, any>;
  createdAt: Date;
  updatedAt: Date;
}

export interface SDKFile extends Document {
  sdkId: string;
  path: string;
  content: string;
  type: 'source' | 'test' | 'doc' | 'config' | 'asset';
  language: string;
  size: number;
  checksum: string;
  generated: boolean;
  dependencies?: string[];
}

export interface SDKPackage extends Document {
  sdkId: string;
  version: string;
  name: string;
  registry: 'npm' | 'pypi' | 'maven' | 'go' | 'nuget' | 'rubygems' | 'packagist';
  packageName: string;
  downloadUrl: string;
  size: number;
  checksum: string;
  metadata: {
    description: string;
    keywords: string[];
    author: string;
    license: string;
    homepage: string;
    repository: string;
    engines?: Record<string, string>;
    os?: string[];
    cpu?: string[];
  };
  publishInfo: {
    publishedAt: Date;
    publishedBy: string;
    registryId?: string;
    status: 'pending' | 'published' | 'failed';
    error?: string;
  };
  downloadStats: {
    total: number;
    monthly: number;
    weekly: number;
    daily: number;
  };
  compatibility: {
    node?: string;
    python?: string;
    java?: string;
    go?: string;
    dotnet?: string;
  };
  createdAt: Date;
}

export interface SDKTemplate extends Document {
  name: string;
  language: string;
  platform: string;
  description?: string;
  version: string;
  files: TemplateFile[];
  variables: TemplateVariable[];
  dependencies: Record<string, string>;
  scripts: Record<string, string>;
  license: string;
  author: string;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export interface TemplateFile {
  path: string;
  content: string;
  type: 'source' | 'test' | 'doc' | 'config' | 'asset';
  language: string;
  template: boolean;
  required: boolean;
}

export interface TemplateVariable {
  name: string;
  type: 'string' | 'number' | 'boolean' | 'array' | 'object';
  required: boolean;
  default?: any;
  description?: string;
  validation?: string;
}

export interface SDKGeneration extends Document {
  sdkId: string;
  status: 'pending' | 'running' | 'completed' | 'failed';
  progress: number;
  logs: GenerationLog[];
  startedAt: Date;
  completedAt?: Date;
  duration?: number;
  generatedBy: string;
  source: {
    type: 'openapi' | 'graphql' | 'protobuf' | 'manual';
    content: string;
    version?: string;
  };
  options: {
    language: string;
    platform: string;
    template?: string;
    includeTests: boolean;
    includeDocs: boolean;
    minify: boolean;
    generateTypes: boolean;
  };
  output: {
    files: string[];
    size: number;
    checksum: string;
  };
  error?: string;
}

export interface GenerationLog {
  level: 'info' | 'warn' | 'error' | 'debug';
  message: string;
  timestamp: Date;
  metadata?: Record<string, any>;
}

export interface SDKDownload extends Document {
  sdkId: string;
  packageId: string;
  version: string;
  ip: string;
  userAgent: string;
  referer?: string;
  country?: string;
  city?: string;
  timestamp: Date;
  success: boolean;
  error?: string;
  duration?: number;
}

export interface SDKReview extends Document {
  sdkId: string;
  userId: string;
  rating: number; // 1-5
  title?: string;
  comment?: string;
  version?: string;
  helpful: number;
  reported: boolean;
  status: 'pending' | 'approved' | 'rejected';
  createdAt: Date;
  updatedAt: Date;
}

export interface SystemConfig extends Document {
  key: string;
  value: any;
  type: 'string' | 'number' | 'boolean' | 'json';
  category: 'general' | 'generation' | 'publishing' | 'analytics' | 'integrations';
  isEncrypted: boolean;
  description?: string;
  updatedBy?: string;
  updatedAt: Date;
}

// Schemas
const SDKFileSchema = new Schema<SDKFile>({
  sdkId: { type: Schema.Types.ObjectId, ref: 'SDK', required: true },
  path: { type: String, required: true },
  content: { type: String, required: true },
  type: { 
    type: String, 
    enum: ['source', 'test', 'doc', 'config', 'asset'], 
    required: true 
  },
  language: { type: String, required: true },
  size: { type: Number, required: true },
  checksum: { type: String, required: true },
  generated: { type: Boolean, default: false },
  dependencies: [String]
}, { _id: true });

const SDKSchema = new Schema<ISDK>({
  name: { type: String, required: true, unique: true },
  version: { type: String, required: true },
  description: String,
  language: { 
    type: String, 
    enum: ['typescript', 'javascript', 'python', 'java', 'go', 'csharp', 'ruby', 'php'], 
    required: true 
  },
  platform: { 
    type: String, 
    enum: ['node', 'browser', 'universal'], 
    default: 'universal' 
  },
  apiVersion: { type: String, required: true },
  source: {
    openapi: String,
    graphql: String,
    protobuf: String,
    custom: String
  },
  template: { type: String, required: true },
  dependencies: { type: Schema.Types.Mixed, default: {} },
  devDependencies: { type: Schema.Types.Mixed, default: {} },
  scripts: { type: Schema.Types.Mixed, default: {} },
  files: [SDKFileSchema],
  documentation: {
    readme: String,
    api: String,
    examples: [String]
  },
  build: {
    command: String,
    output: String,
    entry: String
  },
  publish: {
    registry: String,
    scope: String,
    access: { type: String, enum: ['public', 'private'], default: 'public' }
  },
  analytics: {
    downloads: { type: Number, default: 0 },
    stars: { type: Number, default: 0 },
    forks: { type: Number, default: 0 },
    issues: { type: Number, default: 0 }
  },
  status: { 
    type: String, 
    enum: ['active', 'deprecated', 'draft'], 
    default: 'active' 
  },
  createdBy: { type: String, required: true },
  teamId: String,
  tags: [String],
  metadata: { type: Schema.Types.Mixed, default: {} }
}, {
  timestamps: true
});

const SDKPackageSchema = new Schema<SDKPackage>({
  sdkId: { type: Schema.Types.ObjectId, ref: 'SDK', required: true },
  version: { type: String, required: true },
  name: { type: String, required: true },
  registry: { 
    type: String, 
    enum: ['npm', 'pypi', 'maven', 'go', 'nuget', 'rubygems', 'packagist'], 
    required: true 
  },
  packageName: { type: String, required: true },
  downloadUrl: { type: String, required: true },
  size: { type: Number, required: true },
  checksum: { type: String, required: true },
  metadata: {
    description: String,
    keywords: [String],
    author: String,
    license: String,
    homepage: String,
    repository: String,
    engines: Schema.Types.Mixed,
    os: [String],
    cpu: [String]
  },
  publishInfo: {
    publishedAt: { type: Date, default: Date.now },
    publishedBy: { type: String, required: true },
    registryId: String,
    status: { 
      type: String, 
      enum: ['pending', 'published', 'failed'], 
      default: 'pending' 
    },
    error: String
  },
  downloadStats: {
    total: { type: Number, default: 0 },
    monthly: { type: Number, default: 0 },
    weekly: { type: Number, default: 0 },
    daily: { type: Number, default: 0 }
  },
  compatibility: {
    node: String,
    python: String,
    java: String,
    go: String,
    dotnet: String
  }
}, {
  timestamps: true
});

const TemplateFileSchema = new Schema<TemplateFile>({
  path: { type: String, required: true },
  content: { type: String, required: true },
  type: { 
    type: String, 
    enum: ['source', 'test', 'doc', 'config', 'asset'], 
    required: true 
  },
  language: { type: String, required: true },
  template: { type: Boolean, default: false },
  required: { type: Boolean, default: true }
});

const TemplateVariableSchema = new Schema<TemplateVariable>({
  name: { type: String, required: true },
  type: { 
    type: String, 
    enum: ['string', 'number', 'boolean', 'array', 'object'], 
    required: true 
  },
  required: { type: Boolean, default: false },
  default: Schema.Types.Mixed,
  description: String,
  validation: String
});

const SDKTemplateSchema = new Schema<SDKTemplate>({
  name: { type: String, required: true, unique: true },
  language: { type: String, required: true },
  platform: { type: String, required: true },
  description: String,
  version: { type: String, required: true },
  files: [TemplateFileSchema],
  variables: [TemplateVariableSchema],
  dependencies: { type: Schema.Types.Mixed, default: {} },
  scripts: { type: Schema.Types.Mixed, default: {} },
  license: { type: String, required: true },
  author: { type: String, required: true },
  isActive: { type: Boolean, default: true }
}, {
  timestamps: true
});

const GenerationLogSchema = new Schema<GenerationLog>({
  level: { 
    type: String, 
    enum: ['info', 'warn', 'error', 'debug'], 
    required: true 
  },
  message: { type: String, required: true },
  timestamp: { type: Date, default: Date.now },
  metadata: Schema.Types.Mixed
});

const SDKGenerationSchema = new Schema<SDKGeneration>({
  sdkId: { type: Schema.Types.ObjectId, ref: 'SDK', required: true },
  status: { 
    type: String, 
    enum: ['pending', 'running', 'completed', 'failed'], 
    default: 'pending' 
  },
  progress: { type: Number, default: 0 },
  logs: [GenerationLogSchema],
  startedAt: { type: Date, default: Date.now },
  completedAt: Date,
  duration: Number,
  generatedBy: { type: String, required: true },
  source: {
    type: { 
      type: String, 
      enum: ['openapi', 'graphql', 'protobuf', 'manual'], 
      required: true 
    },
    content: { type: String, required: true },
    version: String
  },
  options: {
    language: { type: String, required: true },
    platform: { type: String, required: true },
    template: String,
    includeTests: { type: Boolean, default: true },
    includeDocs: { type: Boolean, default: true },
    minify: { type: Boolean, default: false },
    generateTypes: { type: Boolean, default: true }
  },
  output: {
    files: [String],
    size: { type: Number, default: 0 },
    checksum: String
  },
  error: String
}, {
  timestamps: true
});

const SDKDownloadSchema = new Schema<SDKDownload>({
  sdkId: { type: Schema.Types.ObjectId, ref: 'SDK', required: true },
  packageId: { type: Schema.Types.ObjectId, ref: 'SDKPackage', required: true },
  version: { type: String, required: true },
  ip: { type: String, required: true },
  userAgent: String,
  referer: String,
  country: String,
  city: String,
  timestamp: { type: Date, default: Date.now },
  success: { type: Boolean, default: true },
  error: String,
  duration: Number
});

const SDKReviewSchema = new Schema<SDKReview>({
  sdkId: { type: Schema.Types.ObjectId, ref: 'SDK', required: true },
  userId: { type: String, required: true },
  rating: { type: Number, min: 1, max: 5, required: true },
  title: String,
  comment: String,
  version: String,
  helpful: { type: Number, default: 0 },
  reported: { type: Boolean, default: false },
  status: { 
    type: String, 
    enum: ['pending', 'approved', 'rejected'], 
    default: 'pending' 
  }
}, {
  timestamps: true
});

const SystemConfigSchema = new Schema<SystemConfig>({
  key: { type: String, required: true, unique: true },
  value: Schema.Types.Mixed,
  type: { 
    type: String, 
    enum: ['string', 'number', 'boolean', 'json'], 
    required: true 
  },
  category: { 
    type: String, 
    enum: ['general', 'generation', 'publishing', 'analytics', 'integrations'], 
    required: true 
  },
  isEncrypted: { type: Boolean, default: false },
  description: String,
  updatedBy: String,
  updatedAt: { type: Date, default: Date.now }
});

// Indexes for performance
SDKSchema.index({ name: 1 }, { unique: true });
SDKSchema.index({ language: 1, platform: 1 });
SDKSchema.index({ createdBy: 1 });
SDKSchema.index({ status: 1 });
SDKSchema.index({ createdAt: -1 });
SDKSchema.index({ 'analytics.downloads': -1 });

SDKPackageSchema.index({ sdkId: 1, version: 1 }, { unique: true });
SDKPackageSchema.index({ registry: 1, packageName: 1 });
SDKPackageSchema.index({ 'downloadStats.total': -1 });
SDKPackageSchema.index({ createdAt: -1 });

SDKTemplateSchema.index({ language: 1, platform: 1 });
SDKTemplateSchema.index({ isActive: 1 });
SDKTemplateSchema.index({ name: 1 }, { unique: true });

SDKGenerationSchema.index({ sdkId: 1, createdAt: -1 });
SDKGenerationSchema.index({ status: 1 });
SDKGenerationSchema.index({ generatedBy: 1 });

SDKDownloadSchema.index({ sdkId: 1, timestamp: -1 });
SDKDownloadSchema.index({ timestamp: -1 });
SDKDownloadSchema.index({ ip: 1, timestamp: -1 });

SDKReviewSchema.index({ sdkId: 1, createdAt: -1 });
SDKReviewSchema.index({ userId: 1 });

SystemConfigSchema.index({ key: 1 }, { unique: true });
SystemConfigSchema.index({ category: 1 });

// Models
export const SDK: Model<ISDK> = mongoose.model<ISDK>('SDK', SDKSchema);
export const SDKFile: Model<SDKFile> = mongoose.model<SDKFile>('SDKFile', SDKFileSchema);
export const SDKPackage: Model<SDKPackage> = mongoose.model<SDKPackage>('SDKPackage', SDKPackageSchema);
export const SDKTemplate: Model<SDKTemplate> = mongoose.model<SDKTemplate>('SDKTemplate', SDKTemplateSchema);
export const SDKGeneration: Model<SDKGeneration> = mongoose.model<SDKGeneration>('SDKGeneration', SDKGenerationSchema);
export const SDKDownload: Model<SDKDownload> = mongoose.model<SDKDownload>('SDKDownload', SDKDownloadSchema);
export const SDKReview: Model<SDKReview> = mongoose.model<SDKReview>('SDKReview', SDKReviewSchema);
export const SystemConfig: Model<SystemConfig> = mongoose.model<SystemConfig>('SystemConfig', SystemConfigSchema);

// Database service class
export class DatabaseService {
  private connection: typeof mongoose | null = null;

  constructor(private uri: string) {}

  async connect(): Promise<void> {
    try {
      this.connection = await mongoose.connect(this.uri, {
        maxPoolSize: 10,
        serverSelectionTimeoutMS: 5000,
        socketTimeoutMS: 45000,
        family: 4
      });

      console.log('📊 Connected to MongoDB');
    } catch (error) {
      console.error('Failed to connect to MongoDB:', error);
      throw error;
    }
  }

  async disconnect(): Promise<void> {
    if (this.connection) {
      await this.connection.disconnect();
      console.log('📊 Disconnected from MongoDB');
    }
  }

  isConnected(): boolean {
    return this.connection?.connection.readyState === 1;
  }

  // SDK operations
  async createSDK(data: Partial<ISDK>): Promise<ISDK> {
    return await SDK.create(data);
  }

  async findSDKs(query: any = {}, options: any = {}): Promise<ISDK[]> {
    return await SDK.find(query)
      .populate('files')
      .sort(options.sort || { createdAt: -1 })
      .limit(options.limit || 50)
      .skip(options.skip || 0);
  }

  async findSDKById(id: string): Promise<ISDK | null> {
    return await SDK.findById(id).populate('files');
  }

  async findSDKByName(name: string): Promise<ISDK | null> {
    return await SDK.findOne({ name }).populate('files');
  }

  async updateSDK(id: string, data: Partial<ISDK>): Promise<ISDK | null> {
    return await SDK.findByIdAndUpdate(id, data, { new: true, runValidators: true });
  }

  async deleteSDK(id: string): Promise<boolean> {
    const result = await SDK.findByIdAndDelete(id);
    return !!result;
  }

  // SDK Package operations
  async createSDKPackage(data: Partial<SDKPackage>): Promise<SDKPackage> {
    return await SDKPackage.create(data);
  }

  async findSDKPackages(query: any = {}, options: any = {}): Promise<SDKPackage[]> {
    return await SDKPackage.find(query)
      .populate('sdkId', 'name version language')
      .sort(options.sort || { createdAt: -1 })
      .limit(options.limit || 50)
      .skip(options.skip || 0);
  }

  async findSDKPackageById(id: string): Promise<SDKPackage | null> {
    return await SDKPackage.findById(id).populate('sdkId', 'name version language');
  }

  async updateSDKPackage(id: string, data: Partial<SDKPackage>): Promise<SDKPackage | null> {
    return await SDKPackage.findByIdAndUpdate(id, data, { new: true, runValidators: true });
  }

  // SDK Template operations
  async createSDKTemplate(data: Partial<SDKTemplate>): Promise<SDKTemplate> {
    return await SDKTemplate.create(data);
  }

  async findSDKTemplates(query: any = {}, options: any = {}): Promise<SDKTemplate[]> {
    return await SDKTemplate.find(query)
      .sort(options.sort || { name: 1 })
      .limit(options.limit || 50)
      .skip(options.skip || 0);
  }

  async findSDKTemplateById(id: string): Promise<SDKTemplate | null> {
    return await SDKTemplate.findById(id);
  }

  async findSDKTemplatesByLanguage(language: string, platform: string): Promise<SDKTemplate[]> {
    return await SDKTemplate.find({ 
      language, 
      platform, 
      isActive: true 
    }).sort({ name: 1 });
  }

  // SDK Generation operations
  async createSDKGeneration(data: Partial<SDKGeneration>): Promise<SDKGeneration> {
    return await SDKGeneration.create(data);
  }

  async findSDKGenerations(query: any = {}, options: any = {}): Promise<SDKGeneration[]> {
    return await SDKGeneration.find(query)
      .populate('sdkId', 'name version')
      .sort(options.sort || { createdAt: -1 })
      .limit(options.limit || 50)
      .skip(options.skip || 0);
  }

  async findSDKGenerationById(id: string): Promise<SDKGeneration | null> {
    return await SDKGeneration.findById(id).populate('sdkId', 'name version');
  }

  async updateSDKGeneration(id: string, data: Partial<SDKGeneration>): Promise<SDKGeneration | null> {
    return await SDKGeneration.findByIdAndUpdate(id, data, { new: true, runValidators: true });
  }

  // Download tracking
  async recordDownload(data: Partial<SDKDownload>): Promise<SDKDownload> {
    return await SDKDownload.create(data);
  }

  async getDownloadStats(sdkId: string, period: string = '30d'): Promise<any> {
    const endDate = new Date();
    const startDate = new Date();
    
    switch (period) {
      case '7d':
        startDate.setDate(startDate.getDate() - 7);
        break;
      case '30d':
        startDate.setDate(startDate.getDate() - 30);
        break;
      case '90d':
        startDate.setDate(startDate.getDate() - 90);
        break;
      default:
        startDate.setDate(startDate.getDate() - 30);
    }

    const stats = await SDKDownload.aggregate([
      {
        $match: {
          sdkId: new mongoose.Types.ObjectId(sdkId),
          timestamp: { $gte: startDate, $lte: endDate }
        }
      },
      {
        $group: {
          _id: null,
          totalDownloads: { $sum: 1 },
          successfulDownloads: {
            $sum: { $cond: ['$success', 1, 0] }
          },
          uniqueIPs: { $addToSet: '$ip' }
        }
      }
    ]);

    const result = stats[0] || {
      totalDownloads: 0,
      successfulDownloads: 0,
      uniqueIPs: []
    };

    return {
      period,
      ...result,
      uniqueIPCount: result.uniqueIPs.length,
      successRate: result.totalDownloads > 0 
        ? (result.successfulDownloads / result.totalDownloads) * 100 
        : 0
    };
  }

  // Review operations
  async createSDKReview(data: Partial<SDKReview>): Promise<SDKReview> {
    return await SDKReview.create(data);
  }

  async findSDKReviews(query: any = {}, options: any = {}): Promise<SDKReview[]> {
    return await SDKReview.find(query)
      .sort(options.sort || { createdAt: -1 })
      .limit(options.limit || 50)
      .skip(options.skip || 0);
  }

  // Statistics
  async getSDKStats(): Promise<any> {
    const [totalSDKs, activeSDKs, totalDownloads, totalReviews] = await Promise.all([
      SDK.countDocuments(),
      SDK.countDocuments({ status: 'active' }),
      SDKDownload.countDocuments({ success: true }),
      SDKReview.countDocuments({ status: 'approved' })
    ]);

    return {
      totalSDKs,
      activeSDKs,
      totalDownloads,
      totalReviews,
      averageRating: 0 // Would need aggregation query
    };
  }

  async getPopularSDKs(limit: number = 10): Promise<any[]> {
    return await SDK.find({ status: 'active' })
      .sort({ 'analytics.downloads': -1 })
      .limit(limit)
      .select('name version description language platform analytics downloads')
      .lean();
  }

  // Cleanup operations
  async cleanupOldDownloads(daysToKeep: number = 90): Promise<number> {
    const cutoffDate = new Date();
    cutoffDate.setDate(cutoffDate.getDate() - daysToKeep);
    
    const result = await SDKDownload.deleteMany({ 
      timestamp: { $lt: cutoffDate } 
    });
    
    return result.deletedCount || 0;
  }

  async cleanupOldGenerations(daysToKeep: number = 30): Promise<number> {
    const cutoffDate = new Date();
    cutoffDate.setDate(cutoffDate.getDate() - daysToKeep);
    
    const result = await SDKGeneration.deleteMany({
      createdAt: { $lt: cutoffDate },
      status: { $in: ['completed', 'failed'] }
    });
    
    return result.deletedCount || 0;
  }
}