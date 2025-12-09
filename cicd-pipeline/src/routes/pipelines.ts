import { Router, Request, Response } from 'express';
import { Pipeline, Job, Repository } from '../services/database';
import { AuthenticatedRequest } from '../middleware/auth';
import { ErrorHandler } from '../middleware/error-handler';
import { RequestLogger } from '../middleware/logging';
import { RateLimitMiddleware } from '../middleware/rate-limit';

const router = Router();

/**
 * Pipeline Management Endpoints
 */

// Get all pipelines
router.get('/',
  RequestLogger.logger(),
  RateLimitMiddleware.createLimiter({
    windowMs: 60 * 1000, // 1 minute
    max: 100,
    message: 'Too many pipeline requests'
  }),
  ErrorHandler.asyncWrapper(async (req: AuthenticatedRequest, res: Response) => {
    const { 
      page = 1, 
      limit = 10, 
      status,
      search,
      sortBy = 'createdAt',
      sortOrder = 'desc',
      teamId,
      tags
    } = req.query;

    // Build query
    const query: any = {};
    
    // Filter by status
    if (status) {
      query.status = status;
    }
    
    // Filter by team (if user is not admin)
    if (req.user?.role !== 'admin' && req.user?.teamId) {
      query.teamId = req.user.teamId;
    } else if (teamId) {
      query.teamId = teamId;
    }
    
    // Search by name or description
    if (search) {
      query.$or = [
        { name: new RegExp(search as string, 'i') },
        { description: new RegExp(search as string, 'i') }
      ];
    }
    
    // Filter by tags
    if (tags) {
      const tagArray = (tags as string).split(',').map(tag => tag.trim());
      query.tags = { $in: tagArray };
    }

    // Build sort
    const sort: any = {};
    sort[sortBy as string] = sortOrder === 'asc' ? 1 : -1;

    // Execute query with pagination
    const skip = (Number(page) - 1) * Number(limit);
    const pipelines = await Pipeline.find(query)
      .populate('createdBy', 'email')
      .sort(sort)
      .skip(skip)
      .limit(Number(limit))
      .lean();

    const total = await Pipeline.countDocuments(query);

    // Get additional statistics for each pipeline
    const pipelinesWithStats = await Promise.all(
      pipelines.map(async (pipeline) => {
        const [recentJobs, lastRun] = await Promise.all([
          Job.find({ pipelineId: pipeline._id })
            .sort({ createdAt: -1 })
            .limit(5)
            .select('status createdAt duration branch')
            .lean(),
          Job.findOne({ pipelineId: pipeline._id })
            .sort({ createdAt: -1 })
            .select('createdAt status')
            .lean()
        ]);

        return {
          ...pipeline,
          recentJobs,
          lastRun: lastRun?.createdAt || null,
          lastRunStatus: lastRun?.status || null
        };
      })
    );

    res.json({
      pipelines: pipelinesWithStats,
      pagination: {
        page: Number(page),
        limit: Number(limit),
        total,
        pages: Math.ceil(total / Number(limit))
      }
    });
  })
);

// Get pipeline by ID
router.get('/:id',
  RequestLogger.logger(),
  ErrorHandler.asyncWrapper(async (req: AuthenticatedRequest, res: Response) => {
    const { id } = req.params;

    const pipeline = await Pipeline.findById(id)
      .populate('createdBy', 'email')
      .lean();

    if (!pipeline) {
      throw new ErrorHandler.ResourceNotFoundError('Pipeline', id);
    }

    // Check access permissions
    if (req.user?.role !== 'admin' && pipeline.createdBy._id.toString() !== req.user?.id) {
      // Check if user has access through team or pipeline permissions
      if (!req.user?.pipelines?.includes(id) && req.user?.teamId !== pipeline.teamId) {
        throw new ErrorHandler.AuthorizationError();
      }
    }

    // Get pipeline statistics
    const stats = await Pipeline.aggregate([
      { $match: { _id: pipeline._id } },
      {
        $lookup: {
          from: 'jobs',
          localField: '_id',
          foreignField: 'pipelineId',
          as: 'jobs'
        }
      },
      {
        $project: {
          totalJobs: { $size: '$jobs' },
          successfulJobs: {
            $size: {
              $filter: {
                input: '$jobs',
                cond: { $eq: ['$$this.status', 'success'] }
              }
            }
          },
          failedJobs: {
            $size: {
              $filter: {
                input: '$jobs',
                cond: { $eq: ['$$this.status', 'failure'] }
              }
            }
          },
          averageDuration: {
            $avg: {
              $map: {
                input: {
                  $filter: {
                    input: '$jobs',
                    cond: { $ne: ['$$this.metrics.duration', null] }
                  }
                },
                in: '$$this.metrics.duration'
              }
            }
          }
        }
      }
    ]);

    const pipelineStats = stats[0] || {
      totalJobs: 0,
      successfulJobs: 0,
      failedJobs: 0,
      averageDuration: 0
    };

    // Get recent jobs
    const recentJobs = await Job.find({ pipelineId: id })
      .sort({ createdAt: -1 })
      .limit(10)
      .select('status createdAt duration branch trigger')
      .lean();

    res.json({
      pipeline: {
        ...pipeline,
        stats: pipelineStats,
        recentJobs
      }
    });
  })
);

// Create new pipeline
router.post('/',
  RequestLogger.logger(),
  RateLimitMiddleware.createLimiter({
    windowMs: 60 * 1000,
    max: 10,
    message: 'Too many pipeline creation requests'
  }),
  ErrorHandler.asyncWrapper(async (req: AuthenticatedRequest, res: Response) => {
    const {
      name,
      description,
      repositoryUrl,
      branch = 'main',
      trigger = 'webhook',
      stages,
      environmentVariables,
      secrets,
      notifications,
      teamId,
      tags
    } = req.body;

    // Validation
    if (!name || !repositoryUrl || !stages || !Array.isArray(stages) || stages.length === 0) {
      throw new ErrorHandler.ValidationError('Name, repository URL, and stages are required');
    }

    // Validate stages
    for (let i = 0; i < stages.length; i++) {
      const stage = stages[i];
      if (!stage.name || !stage.type || !stage.config?.commands) {
        throw new ErrorHandler.ValidationError(`Stage ${i + 1} is missing required fields: name, type, or commands`);
      }
    }

    // Check if repository exists
    const repository = await Repository.findOne({ url: repositoryUrl });
    if (!repository) {
      throw new ErrorHandler.ResourceNotFoundError('Repository', repositoryUrl);
    }

    // Check for duplicate pipeline name
    const existingPipeline = await Pipeline.findOne({ name });
    if (existingPipeline) {
      throw new ErrorHandler.ConflictError('Pipeline with this name already exists');
    }

    // Create pipeline
    const pipeline = new Pipeline({
      name,
      description,
      repositoryUrl,
      branch,
      trigger,
      stages: stages.map((stage: any, index: number) => ({
        ...stage,
        order: index + 1
      })),
      environmentVariables: environmentVariables || {},
      secrets: secrets || {},
      notifications: notifications || {},
      createdBy: req.user!.id,
      teamId: teamId || req.user?.teamId,
      tags: tags || [],
      status: 'active'
    });

    await pipeline.save();

    // Add pipeline to repository
    if (repository && !repository.pipelines.includes(pipeline._id)) {
      repository.pipelines.push(pipeline._id);
      if (!repository.defaultPipeline) {
        repository.defaultPipeline = pipeline._id;
      }
      await repository.save();
    }

    // Log pipeline creation
    RequestLogger.logWithContext('info', 'Pipeline created', req.headers['x-correlation-id'] as string, {
      pipelineId: pipeline._id,
      pipelineName: name,
      repositoryUrl,
      createdBy: req.user!.id,
      stagesCount: stages.length
    });

    res.status(201).json({
      message: 'Pipeline created successfully',
      pipeline: {
        id: pipeline._id,
        name: pipeline.name,
        repositoryUrl: pipeline.repositoryUrl,
        branch: pipeline.branch,
        trigger: pipeline.trigger,
        stages: pipeline.stages,
        status: pipeline.status,
        createdAt: pipeline.createdAt
      }
    });
  })
);

// Update pipeline
router.put('/:id',
  RequestLogger.logger(),
  RateLimitMiddleware.createLimiter({
    windowMs: 60 * 1000,
    max: 20,
    message: 'Too many pipeline update requests'
  }),
  ErrorHandler.asyncWrapper(async (req: AuthenticatedRequest, res: Response) => {
    const { id } = req.params;
    const updates = req.body;

    const pipeline = await Pipeline.findById(id);
    if (!pipeline) {
      throw new ErrorHandler.ResourceNotFoundError('Pipeline', id);
    }

    // Check permissions
    if (req.user?.role !== 'admin' && pipeline.createdBy.toString() !== req.user?.id) {
      throw new ErrorHandler.AuthorizationError('Only the pipeline creator or admin can update this pipeline');
    }

    // Validate stages if provided
    if (updates.stages && Array.isArray(updates.stages)) {
      for (let i = 0; i < updates.stages.length; i++) {
        const stage = updates.stages[i];
        if (!stage.name || !stage.type || !stage.config?.commands) {
          throw new ErrorHandler.ValidationError(`Stage ${i + 1} is missing required fields: name, type, or commands`);
        }
      }
    }

    // Update allowed fields
    const allowedUpdates = [
      'name', 'description', 'branch', 'trigger', 'stages', 
      'environmentVariables', 'secrets', 'notifications', 'tags', 'status'
    ];

    const updateData: any = {};
    allowedUpdates.forEach(field => {
      if (updates[field] !== undefined) {
        updateData[field] = updates[field];
      }
    });

    updateData.lastRun = pipeline.lastRun; // Preserve last run
    updateData.totalRuns = pipeline.totalRuns; // Preserve total runs
    updateData.successRate = pipeline.successRate; // Preserve success rate
    updateData.averageDuration = pipeline.averageDuration; // Preserve average duration

    // If stages are updated, re-order them
    if (updateData.stages) {
      updateData.stages = updateData.stages.map((stage: any, index: number) => ({
        ...stage,
        order: index + 1
      }));
    }

    const updatedPipeline = await Pipeline.findByIdAndUpdate(
      id,
      updateData,
      { new: true, runValidators: true }
    );

    // Log pipeline update
    RequestLogger.logWithContext('info', 'Pipeline updated', req.headers['x-correlation-id'] as string, {
      pipelineId: id,
      updatedFields: Object.keys(updateData),
      updatedBy: req.user!.id
    });

    res.json({
      message: 'Pipeline updated successfully',
      pipeline: updatedPipeline
    });
  })
);

// Delete pipeline
router.delete('/:id',
  RequestLogger.logger(),
  RateLimitMiddleware.createLimiter({
    windowMs: 60 * 1000,
    max: 5,
    message: 'Too many pipeline deletion requests'
  }),
  ErrorHandler.asyncWrapper(async (req: AuthenticatedRequest, res: Response) => {
    const { id } = req.params;

    const pipeline = await Pipeline.findById(id);
    if (!pipeline) {
      throw new ErrorHandler.ResourceNotFoundError('Pipeline', id);
    }

    // Check permissions
    if (req.user?.role !== 'admin' && pipeline.createdBy.toString() !== req.user?.id) {
      throw new ErrorHandler.AuthorizationError('Only the pipeline creator or admin can delete this pipeline');
    }

    // Check if pipeline has running jobs
    const runningJobs = await Job.countDocuments({ 
      pipelineId: id, 
      status: { $in: ['pending', 'running'] } 
    });

    if (runningJobs > 0) {
      throw new ErrorHandler.ConflictError(
        'Cannot delete pipeline with running jobs. Please wait for all jobs to complete or cancel them first.'
      );
    }

    // Delete pipeline
    await Pipeline.findByIdAndDelete(id);

    // Remove from repository
    await Repository.updateMany(
      { pipelines: id },
      { $pull: { pipelines: id } }
    );

    // Log pipeline deletion
    RequestLogger.logWithContext('info', 'Pipeline deleted', req.headers['x-correlation-id'] as string, {
      pipelineId: id,
      pipelineName: pipeline.name,
      deletedBy: req.user!.id
    });

    res.json({
      message: 'Pipeline deleted successfully'
    });
  })
);

// Trigger pipeline execution
router.post('/:id/trigger',
  RequestLogger.pipelineLogger(),
  RateLimitMiddleware.createJobExecutionLimiter(),
  ErrorHandler.asyncWrapper(async (req: AuthenticatedRequest, res: Response) => {
    const { id } = req.params;
    const { branch, parameters, source = 'manual' } = req.body;

    const pipeline = await Pipeline.findById(id);
    if (!pipeline) {
      throw new ErrorHandler.ResourceNotFoundError('Pipeline', id);
    }

    // Check if pipeline is active
    if (pipeline.status !== 'active') {
      throw new ErrorHandler.PipelineError('Pipeline is not active', id);
    }

    // Check permissions
    if (req.user?.role !== 'admin' && 
        pipeline.createdBy.toString() !== req.user?.id &&
        !req.user?.permissions.includes('pipeline:trigger')) {
      throw new ErrorHandler.AuthorizationError('Insufficient permissions to trigger pipeline');
    }

    // Create job execution record
    const job = new Job({
      pipelineId: id,
      pipelineName: pipeline.name,
      trigger: 'manual',
      status: 'pending',
      branch: branch || pipeline.branch,
      environmentVariables: {
        ...pipeline.environmentVariables,
        ...parameters
      },
      triggeredBy: req.user!.id
    });

    await job.save();

    // Update pipeline statistics
    await Pipeline.findByIdAndUpdate(id, {
      $inc: { totalRuns: 1 },
      lastRun: new Date()
    });

    // Queue job for execution (in a real system, this would integrate with a job queue)
    // For now, we'll simulate immediate execution
    
    RequestLogger.logWithContext('info', 'Pipeline triggered', req.headers['x-correlation-id'] as string, {
      pipelineId: id,
      jobId: job._id,
      triggeredBy: req.user!.id,
      branch: branch || pipeline.branch,
      source
    });

    res.status(202).json({
      message: 'Pipeline execution initiated',
      job: {
        id: job._id,
        pipelineId: id,
        status: job.status,
        branch: job.branch,
        triggeredAt: job.createdAt
      }
    });
  })
);

// Get pipeline execution history
router.get('/:id/executions',
  RequestLogger.logger(),
  ErrorHandler.asyncWrapper(async (req: AuthenticatedRequest, res: Response) => {
    const { id } = req.params;
    const { page = 1, limit = 10, status, branch, dateFrom, dateTo } = req.query;

    // Check pipeline exists
    const pipeline = await Pipeline.findById(id);
    if (!pipeline) {
      throw new ErrorHandler.ResourceNotFoundError('Pipeline', id);
    }

    // Build query
    const query: any = { pipelineId: id };
    
    if (status) query.status = status;
    if (branch) query.branch = branch;
    
    if (dateFrom || dateTo) {
      query.createdAt = {};
      if (dateFrom) query.createdAt.$gte = new Date(dateFrom as string);
      if (dateTo) query.createdAt.$lte = new Date(dateTo as string);
    }

    // Execute query with pagination
    const skip = (Number(page) - 1) * Number(limit);
    const jobs = await Job.find(query)
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(Number(limit))
      .populate('triggeredBy', 'email')
      .select('status createdAt duration branch trigger triggeredBy')
      .lean();

    const total = await Job.countDocuments(query);

    res.json({
      executions: jobs,
      pagination: {
        page: Number(page),
        limit: Number(limit),
        total,
        pages: Math.ceil(total / Number(limit))
      }
    });
  })
);

// Get pipeline statistics
router.get('/:id/stats',
  RequestLogger.logger(),
  ErrorHandler.asyncWrapper(async (req: AuthenticatedRequest, res: Response) => {
    const { id } = req.params;
    const { period = '30d' } = req.query;

    // Check pipeline exists
    const pipeline = await Pipeline.findById(id);
    if (!pipeline) {
      throw new ErrorHandler.ResourceNotFoundError('Pipeline', id);
    }

    // Calculate date range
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

    // Get execution statistics
    const stats = await Job.aggregate([
      {
        $match: {
          pipelineId: pipeline._id,
          createdAt: { $gte: startDate, $lte: endDate }
        }
      },
      {
        $group: {
          _id: null,
          totalExecutions: { $sum: 1 },
          successfulExecutions: {
            $sum: { $cond: [{ $eq: ['$status', 'success'] }, 1, 0] }
          },
          failedExecutions: {
            $sum: { $cond: [{ $eq: ['$status', 'failure'] }, 1, 0] }
          },
          cancelledExecutions: {
            $sum: { $cond: [{ $eq: ['$status', 'cancelled'] }, 1, 0] }
          },
          averageDuration: { $avg: '$metrics.duration' },
          totalDuration: { $sum: '$metrics.duration' }
        }
      }
    ]);

    // Get daily execution counts
    const dailyStats = await Job.aggregate([
      {
        $match: {
          pipelineId: pipeline._id,
          createdAt: { $gte: startDate, $lte: endDate }
        }
      },
      {
        $group: {
          _id: {
            date: { $dateToString: { format: '%Y-%m-%d', date: '$createdAt' } },
            status: '$status'
          },
          count: { $sum: 1 }
        }
      },
      {
        $group: {
          _id: '$_id.date',
          executions: {
            $push: {
              status: '$_id.status',
              count: '$count'
            }
          },
          total: { $sum: '$count' }
        }
      },
      {
        $sort: { _id: 1 }
      }
    ]);

    const result = stats[0] || {
      totalExecutions: 0,
      successfulExecutions: 0,
      failedExecutions: 0,
      cancelledExecutions: 0,
      averageDuration: 0,
      totalDuration: 0
    };

    const successRate = result.totalExecutions > 0 
      ? (result.successfulExecutions / result.totalExecutions) * 100 
      : 0;

    res.json({
      period,
      stats: {
        ...result,
        successRate,
        failureRate: result.totalExecutions > 0 
          ? (result.failedExecutions / result.totalExecutions) * 100 
          : 0
      },
      dailyStats
    });
  })
);

// Get pipeline configuration
router.get('/:id/config',
  RequestLogger.logger(),
  ErrorHandler.asyncWrapper(async (req: AuthenticatedRequest, res: Response) => {
    const { id } = req.params;
    const { format = 'json' } = req.query;

    const pipeline = await Pipeline.findById(id)
      .select('-secrets') // Never expose secrets
      .lean();

    if (!pipeline) {
      throw new ErrorHandler.ResourceNotFoundError('Pipeline', id);
    }

    // Check permissions
    if (req.user?.role !== 'admin' && pipeline.createdBy.toString() !== req.user?.id) {
      if (!req.user?.pipelines?.includes(id) && req.user?.teamId !== pipeline.teamId) {
        throw new ErrorHandler.AuthorizationError();
      }
    }

    if (format === 'yaml') {
      // Convert to YAML format
      const yaml = require('yaml');
      const config = {
        name: pipeline.name,
        description: pipeline.description,
        repository: pipeline.repositoryUrl,
        branch: pipeline.branch,
        trigger: pipeline.trigger,
        stages: pipeline.stages.map(stage => ({
          name: stage.name,
          type: stage.type,
          image: stage.config.image,
          commands: stage.config.commands,
          environment: stage.config.environment,
          artifacts: stage.config.artifacts
        }))
      };
      
      res.setHeader('Content-Type', 'application/x-yaml');
      res.send(yaml.stringify(config));
    } else {
      res.json({
        pipeline: {
          ...pipeline,
          secrets: undefined // Explicitly remove secrets
        }
      });
    }
  })
);

export default router;