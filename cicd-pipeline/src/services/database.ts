import mongoose, { Schema, Document, Model } from 'mongoose';
import { RedisService } from './redis';

// Interface definitions
export interface IPipeline extends Document {
  name: string;
  description?: string;
  repositoryUrl: string;
  branch: string;
  trigger: 'webhook' | 'manual' | 'scheduled';
  status: 'active' | 'paused' | 'disabled';
  stages: IPipelineStage[];
  environmentVariables: Record<string, string>;
  secrets: Record<string, string>;
  notifications: {
    email?: string[];
    webhook?: string;
    slack?: string;
  };
  createdBy: string;
  teamId?: string;
  tags: string[];
  lastRun?: Date;
  totalRuns: number;
  successRate: number;
  averageDuration: number;
  metadata: Record<string, any>;
  createdAt: Date;
  updatedAt: Date;
}

export interface IPipelineStage extends Document {
  name: string;
  type: 'build' | 'test' | 'deploy' | 'custom';
  order: number;
  config: {
    image?: string;
    commands: string[];
    environment?: Record<string, string>;
    artifacts?: string[];
    cache?: boolean;
    timeout?: number;
    retryCount?: number;
    parallel?: boolean;
  };
  conditions?: {
    onSuccess?: boolean;
    onFailure?: boolean;
    always?: boolean;
  };
  dependencies?: string[];
  artifacts?: {
    path: string;
    type: 'file' | 'directory' | 'image';
    retention?: number;
  }[];
}

export interface IJob extends Document {
  pipelineId: string;
  pipelineName: string;
  trigger: 'webhook' | 'manual' | 'scheduled' | 'retry';
  status: 'pending' | 'running' | 'success' | 'failure' | 'cancelled' | 'timeout';
  branch: string;
  commitHash?: string;
  commitMessage?: string;
  author?: string;
  stages: IJobStage[];
  logs: IJobLog[];
  artifacts: IJobArtifact[];
  metrics: {
    startTime?: Date;
    endTime?: Date;
    duration?: number;
    successRate: number;
    testResults?: {
      total: number;
      passed: number;
      failed: number;
      skipped: number;
      coverage?: number;
    };
  };
  triggeredBy: string;
  environmentVariables: Record<string, string>;
  webhookPayload?: any;
  retryCount: number;
  maxRetries: number;
  createdAt: Date;
  updatedAt: Date;
}

export interface IJobStage extends Document {
  jobId: string;
  name: string;
  type: string;
  order: number;
  status: 'pending' | 'running' | 'success' | 'failure' | 'skipped' | 'cancelled';
  startTime?: Date;
  endTime?: Date;
  duration?: number;
  logs: string[];
  artifacts: string[];
  exitCode?: number;
  error?: string;
  retryCount: number;
}

export interface IJobLog extends Document {
  jobId: string;
  stageId?: string;
  level: 'debug' | 'info' | 'warn' | 'error';
  message: string;
  timestamp: Date;
  stream: 'stdout' | 'stderr';
}

export interface IJobArtifact extends Document {
  jobId: string;
  stageId?: string;
  name: string;
  type: 'file' | 'directory' | 'image' | 'report';
  path: string;
  size: number;
  mimeType?: string;
  downloadUrl?: string;
  retentionDays?: number;
  createdAt: Date;
}

export interface IRepository extends Document {
  name: string;
  url: string;
  provider: 'github' | 'gitlab' | 'bitbucket' | 'custom';
  branch: string;
  accessToken?: string;
  webhookSecret?: string;
  autoDiscovery: boolean;
  pipelines: string[];
  defaultPipeline?: string;
  environmentVariables: Record<string, string>;
  secrets: Record<string, string>;
  metadata: Record<string, any>;
  createdBy: string;
  lastSync?: Date;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export interface IDeployment extends Document {
  jobId: string;
  pipelineId: string;
  environment: 'development' | 'staging' | 'production' | 'custom';
  target: {
    type: 'kubernetes' | 'docker' | 'serverless' | 'custom';
    name?: string;
    namespace?: string;
    config?: Record<string, any>;
  };
  status: 'pending' | 'deploying' | 'success' | 'failure' | 'rollback' | 'cancelled';
  version?: string;
  rollbackData?: {
    previousVersion?: string;
    trigger: 'manual' | 'automatic';
    reason?: string;
  };
  healthChecks: {
    endpoint?: string;
    timeout: number;
    interval: number;
    successThreshold: number;
    failureThreshold: number;
  };
  notifications: {
    email?: string[];
    webhook?: string;
    slack?: string;
  };
  logs: string[];
  artifacts: string[];
  startedBy: string;
  startedAt: Date;
  completedAt?: Date;
  duration?: number;
}

export interface ISystemConfig extends Document {
  key: string;
  value: any;
  type: 'string' | 'number' | 'boolean' | 'json';
  category: 'general' | 'security' | 'performance' | 'notifications' | 'integrations';
  isEncrypted: boolean;
  description?: string;
  updatedBy?: string;
  updatedAt: Date;
}

// Schemas
const PipelineStageSchema = new Schema<IPipelineStage>({
  name: { type: String, required: true },
  type: { 
    type: String, 
    required: true, 
    enum: ['build', 'test', 'deploy', 'custom'] 
  },
  order: { type: Number, required: true },
  config: {
    image: String,
    commands: [String],
    environment: Schema.Types.Mixed,
    artifacts: [String],
    cache: { type: Boolean, default: true },
    timeout: { type: Number, default: 3600 },
    retryCount: { type: Number, default: 0 },
    parallel: { type: Boolean, default: false }
  },
  conditions: {
    onSuccess: Boolean,
    onFailure: Boolean,
    always: Boolean
  },
  dependencies: [String],
  artifacts: [{
    path: String,
    type: { type: String, enum: ['file', 'directory', 'image'] },
    retention: Number
  }]
}, { _id: true });

const PipelineSchema = new Schema<IPipeline>({
  name: { type: String, required: true, unique: true },
  description: String,
  repositoryUrl: { type: String, required: true },
  branch: { type: String, default: 'main' },
  trigger: { 
    type: String, 
    enum: ['webhook', 'manual', 'scheduled'], 
    default: 'webhook' 
  },
  status: { 
    type: String, 
    enum: ['active', 'paused', 'disabled'], 
    default: 'active' 
  },
  stages: [PipelineStageSchema],
  environmentVariables: { type: Schema.Types.Mixed, default: {} },
  secrets: { type: Schema.Types.Mixed, default: {} },
  notifications: {
    email: [String],
    webhook: String,
    slack: String
  },
  createdBy: { type: String, required: true },
  teamId: String,
  tags: [String],
  lastRun: Date,
  totalRuns: { type: Number, default: 0 },
  successRate: { type: Number, default: 0 },
  averageDuration: { type: Number, default: 0 },
  metadata: { type: Schema.Types.Mixed, default: {} }
}, {
  timestamps: true
});

const JobStageSchema = new Schema<IJobStage>({
  jobId: { type: Schema.Types.ObjectId, ref: 'Job', required: true },
  name: { type: String, required: true },
  type: { type: String, required: true },
  order: { type: Number, required: true },
  status: { 
    type: String, 
    enum: ['pending', 'running', 'success', 'failure', 'skipped', 'cancelled'], 
    default: 'pending' 
  },
  startTime: Date,
  endTime: Date,
  duration: Number,
  logs: [String],
  artifacts: [String],
  exitCode: Number,
  error: String,
  retryCount: { type: Number, default: 0 }
}, { _id: true });

const JobLogSchema = new Schema<IJobLog>({
  jobId: { type: Schema.Types.ObjectId, ref: 'Job', required: true },
  stageId: { type: Schema.Types.ObjectId, ref: 'JobStage' },
  level: { 
    type: String, 
    enum: ['debug', 'info', 'warn', 'error'], 
    required: true 
  },
  message: { type: String, required: true },
  timestamp: { type: Date, default: Date.now },
  stream: { 
    type: String, 
    enum: ['stdout', 'stderr'], 
    default: 'stdout' 
  }
});

const JobArtifactSchema = new Schema<IJobArtifact>({
  jobId: { type: Schema.Types.ObjectId, ref: 'Job', required: true },
  stageId: { type: Schema.Types.ObjectId, ref: 'JobStage' },
  name: { type: String, required: true },
  type: { 
    type: String, 
    enum: ['file', 'directory', 'image', 'report'], 
    required: true 
  },
  path: { type: String, required: true },
  size: { type: Number, required: true },
  mimeType: String,
  downloadUrl: String,
  retentionDays: Number,
  createdAt: { type: Date, default: Date.now }
});

const JobSchema = new Schema<IJob>({
  pipelineId: { type: Schema.Types.ObjectId, ref: 'Pipeline', required: true },
  pipelineName: { type: String, required: true },
  trigger: { 
    type: String, 
    enum: ['webhook', 'manual', 'scheduled', 'retry'], 
    required: true 
  },
  status: { 
    type: String, 
    enum: ['pending', 'running', 'success', 'failure', 'cancelled', 'timeout'], 
    default: 'pending' 
  },
  branch: { type: String, required: true },
  commitHash: String,
  commitMessage: String,
  author: String,
  stages: [JobStageSchema],
  logs: [JobLogSchema],
  artifacts: [JobArtifactSchema],
  metrics: {
    startTime: Date,
    endTime: Date,
    duration: Number,
    successRate: { type: Number, default: 0 },
    testResults: {
      total: Number,
      passed: Number,
      failed: Number,
      skipped: Number,
      coverage: Number
    }
  },
  triggeredBy: { type: String, required: true },
  environmentVariables: { type: Schema.Types.Mixed, default: {} },
  webhookPayload: Schema.Types.Mixed,
  retryCount: { type: Number, default: 0 },
  maxRetries: { type: Number, default: 3 }
}, {
  timestamps: true
});

const RepositorySchema = new Schema<IRepository>({
  name: { type: String, required: true },
  url: { type: String, required: true },
  provider: { 
    type: String, 
    enum: ['github', 'gitlab', 'bitbucket', 'custom'], 
    required: true 
  },
  branch: { type: String, default: 'main' },
  accessToken: String,
  webhookSecret: String,
  autoDiscovery: { type: Boolean, default: true },
  pipelines: [{ type: Schema.Types.ObjectId, ref: 'Pipeline' }],
  defaultPipeline: { type: Schema.Types.ObjectId, ref: 'Pipeline' },
  environmentVariables: { type: Schema.Types.Mixed, default: {} },
  secrets: { type: Schema.Types.Mixed, default: {} },
  metadata: { type: Schema.Types.Mixed, default: {} },
  createdBy: { type: String, required: true },
  lastSync: Date,
  isActive: { type: Boolean, default: true }
}, {
  timestamps: true
});

const DeploymentSchema = new Schema<IDeployment>({
  jobId: { type: Schema.Types.ObjectId, ref: 'Job', required: true },
  pipelineId: { type: Schema.Types.ObjectId, ref: 'Pipeline', required: true },
  environment: { 
    type: String, 
    enum: ['development', 'staging', 'production', 'custom'], 
    required: true 
  },
  target: {
    type: { 
      type: String, 
      enum: ['kubernetes', 'docker', 'serverless', 'custom'], 
      required: true 
    },
    name: String,
    namespace: String,
    config: Schema.Types.Mixed
  },
  status: { 
    type: String, 
    enum: ['pending', 'deploying', 'success', 'failure', 'rollback', 'cancelled'], 
    default: 'pending' 
  },
  version: String,
  rollbackData: {
    previousVersion: String,
    trigger: { type: String, enum: ['manual', 'automatic'] },
    reason: String
  },
  healthChecks: {
    endpoint: String,
    timeout: { type: Number, default: 300 },
    interval: { type: Number, default: 30 },
    successThreshold: { type: Number, default: 3 },
    failureThreshold: { type: Number, default: 3 }
  },
  notifications: {
    email: [String],
    webhook: String,
    slack: String
  },
  logs: [String],
  artifacts: [String],
  startedBy: { type: String, required: true },
  startedAt: { type: Date, default: Date.now },
  completedAt: Date,
  duration: Number
});

const SystemConfigSchema = new Schema<ISystemConfig>({
  key: { type: String, required: true, unique: true },
  value: Schema.Types.Mixed,
  type: { 
    type: String, 
    enum: ['string', 'number', 'boolean', 'json'], 
    required: true 
  },
  category: { 
    type: String, 
    enum: ['general', 'security', 'performance', 'notifications', 'integrations'], 
    required: true 
  },
  isEncrypted: { type: Boolean, default: false },
  description: String,
  updatedBy: String,
  updatedAt: { type: Date, default: Date.now }
});

// Indexes for performance
PipelineSchema.index({ name: 1 }, { unique: true });
PipelineSchema.index({ createdBy: 1 });
PipelineSchema.index({ status: 1 });
PipelineSchema.index({ createdAt: -1 });

JobSchema.index({ pipelineId: 1, createdAt: -1 });
JobSchema.index({ status: 1 });
JobSchema.index({ triggeredBy: 1 });
JobSchema.index({ branch: 1 });

JobLogSchema.index({ jobId: 1, timestamp: -1 });
JobLogSchema.index({ level: 1, timestamp: -1 });

RepositorySchema.index({ name: 1 }, { unique: true });
RepositorySchema.index({ url: 1 });
RepositorySchema.index({ createdBy: 1 });

DeploymentSchema.index({ jobId: 1 });
DeploymentSchema.index({ status: 1 });
DeploymentSchema.index({ environment: 1, createdAt: -1 });

SystemConfigSchema.index({ key: 1 }, { unique: true });
SystemConfigSchema.index({ category: 1 });

// Models
export const Pipeline: Model<IPipeline> = mongoose.model<IPipeline>('Pipeline', PipelineSchema);
export const Job: Model<IJob> = mongoose.model<IJob>('Job', JobSchema);
export const JobStage: Model<IJobStage> = mongoose.model<IJobStage>('JobStage', JobStageSchema);
export const JobLog: Model<IJobLog> = mongoose.model<IJobLog>('JobLog', JobLogSchema);
export const JobArtifact: Model<IJobArtifact> = mongoose.model<IJobArtifact>('JobArtifact', JobArtifactSchema);
export const Repository: Model<IRepository> = mongoose.model<IRepository>('Repository', RepositorySchema);
export const Deployment: Model<IDeployment> = mongoose.model<IDeployment>('Deployment', DeploymentSchema);
export const SystemConfig: Model<ISystemConfig> = mongoose.model<ISystemConfig>('SystemConfig', SystemConfigSchema);

// Database service class
export class DatabaseService {
  private connection: typeof mongoose | null = null;

  constructor(private uri: string) {}

  async connect(): Promise<void> {
    try {
      this.connection = await mongoose.connect(this.uri, {
        // Connection options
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

  // Pipeline operations
  async createPipeline(data: Partial<IPipeline>): Promise<IPipeline> {
    return await Pipeline.create(data);
  }

  async findPipelines(query: any = {}, options: any = {}): Promise<IPipeline[]> {
    return await Pipeline.find(query)
      .sort(options.sort || { createdAt: -1 })
      .limit(options.limit || 50)
      .skip(options.skip || 0);
  }

  async findPipelineById(id: string): Promise<IPipeline | null> {
    return await Pipeline.findById(id);
  }

  async updatePipeline(id: string, data: Partial<IPipeline>): Promise<IPipeline | null> {
    return await Pipeline.findByIdAndUpdate(id, data, { new: true, runValidators: true });
  }

  async deletePipeline(id: string): Promise<boolean> {
    const result = await Pipeline.findByIdAndDelete(id);
    return !!result;
  }

  // Job operations
  async createJob(data: Partial<IJob>): Promise<IJob> {
    return await Job.create(data);
  }

  async findJobs(query: any = {}, options: any = {}): Promise<IJob[]> {
    return await Job.find(query)
      .populate('pipelineId', 'name')
      .sort(options.sort || { createdAt: -1 })
      .limit(options.limit || 50)
      .skip(options.skip || 0);
  }

  async findJobById(id: string): Promise<IJob | null> {
    return await Job.findById(id).populate('pipelineId');
  }

  async updateJob(id: string, data: Partial<IJob>): Promise<IJob | null> {
    return await Job.findByIdAndUpdate(id, data, { new: true, runValidators: true });
  }

  async deleteJob(id: string): Promise<boolean> {
    const result = await Job.findByIdAndDelete(id);
    return !!result;
  }

  // Repository operations
  async createRepository(data: Partial<IRepository>): Promise<IRepository> {
    return await Repository.create(data);
  }

  async findRepositories(query: any = {}, options: any = {}): Promise<IRepository[]> {
    return await Repository.find(query)
      .sort(options.sort || { createdAt: -1 })
      .limit(options.limit || 50)
      .skip(options.skip || 0);
  }

  async findRepositoryById(id: string): Promise<IRepository | null> {
    return await Repository.findById(id);
  }

  async updateRepository(id: string, data: Partial<IRepository>): Promise<IRepository | null> {
    return await Repository.findByIdAndUpdate(id, data, { new: true, runValidators: true });
  }

  async deleteRepository(id: string): Promise<boolean> {
    const result = await Repository.findByIdAndDelete(id);
    return !!result;
  }

  // Job log operations
  async addJobLog(jobId: string, log: Partial<IJobLog>): Promise<IJobLog> {
    return await JobLog.create({ ...log, jobId });
  }

  async findJobLogs(jobId: string, options: any = {}): Promise<IJobLog[]> {
    return await JobLog.find({ jobId })
      .sort({ timestamp: options.sort || { timestamp: -1 } })
      .limit(options.limit || 1000)
      .skip(options.skip || 0);
  }

  // Cleanup operations
  async cleanupOldLogs(daysToKeep: number = 30): Promise<number> {
    const cutoffDate = new Date();
    cutoffDate.setDate(cutoffDate.getDate() - daysToKeep);
    
    const result = await JobLog.deleteMany({ timestamp: { $lt: cutoffDate } });
    return result.deletedCount || 0;
  }

  async cleanupOldArtifacts(daysToKeep: number = 7): Promise<number> {
    const cutoffDate = new Date();
    cutoffDate.setDate(cutoffDate.getDate() - daysToKeep);
    
    const result = await JobArtifact.deleteMany({ createdAt: { $lt: cutoffDate } });
    return result.deletedCount || 0;
  }

  // Statistics
  async getPipelineStats(userId?: string): Promise<any> {
    const pipelineQuery = userId ? { createdBy: userId } : {};
    
    const [total, active, totalJobs, successJobs] = await Promise.all([
      Pipeline.countDocuments(pipelineQuery),
      Pipeline.countDocuments({ ...pipelineQuery, status: 'active' }),
      Job.countDocuments(),
      Job.countDocuments({ status: 'success' })
    ]);

    return {
      totalPipelines: total,
      activePipelines: active,
      totalJobs,
      successJobs,
      successRate: totalJobs > 0 ? (successJobs / totalJobs) * 100 : 0
    };
  }
}