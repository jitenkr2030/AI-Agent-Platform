import { RedisService } from './redis';
import { Job, Pipeline, Repository } from './database';
import { EventEmitter } from 'events';
import cron from 'node-cron';
import { SocketService } from './socket';

export interface ScheduledJob {
  id: string;
  pipelineId: string;
  pipelineName: string;
  cronExpression: string;
  enabled: boolean;
  lastRun?: Date;
  nextRun?: Date;
  timezone: string;
  parameters?: Record<string, any>;
  notificationChannels?: string[];
}

export interface JobExecution {
  id: string;
  jobId: string;
  pipelineId: string;
  status: 'pending' | 'running' | 'completed' | 'failed' | 'cancelled';
  startedAt: Date;
  completedAt?: Date;
  duration?: number;
  triggeredBy: 'scheduled' | 'manual' | 'webhook' | 'retry';
  parameters?: Record<string, any>;
  logs: string[];
  error?: string;
  retryCount: number;
  maxRetries: number;
}

export interface QueueItem {
  id: string;
  type: 'job' | 'cleanup' | 'notification';
  data: any;
  priority: number;
  scheduledFor?: Date;
  attempts: number;
  maxAttempts: number;
  dependencies?: string[];
}

export class JobSchedulerService extends EventEmitter {
  private redis: RedisService;
  private runningJobs: Map<string, JobExecution> = new Map();
  private scheduledTasks: Map<string, cron.ScheduledTask> = new Map();
  private workerPool: Map<string, WorkerProcess> = new Map();
  private maxWorkers: number = 5;
  private availableWorkers: string[] = [];
  private jobQueue: QueueItem[] = [];
  private processingQueue: boolean = false;

  constructor(redis: RedisService) {
    super();
    this.redis = redis;
    this.setupWorkerPool();
  }

  public async start(): Promise<void> {
    console.log('📅 Job Scheduler Service starting...');

    // Load and start scheduled jobs
    await this.loadScheduledJobs();
    
    // Start queue processor
    this.startQueueProcessor();
    
    // Start worker pool manager
    this.startWorkerPoolManager();
    
    // Start health checks
    this.startHealthChecks();

    console.log('✅ Job Scheduler Service started');
  }

  public async stop(): Promise<void> {
    console.log('📅 Job Scheduler Service stopping...');

    // Stop all scheduled tasks
    this.scheduledTasks.forEach(task => task.stop());
    this.scheduledTasks.clear();

    // Stop all running jobs
    for (const [jobId, execution] of this.runningJobs.entries()) {
      await this.cancelJob(jobId, 'Scheduler shutdown');
    }

    // Stop worker pool
    this.workerPool.forEach(worker => worker.terminate());
    this.workerPool.clear();

    console.log('✅ Job Scheduler Service stopped');
  }

  private setupWorkerPool(): void {
    for (let i = 0; i < this.maxWorkers; i++) {
      const workerId = `worker_${i}`;
      this.availableWorkers.push(workerId);
      this.workerPool.set(workerId, new WorkerProcess(workerId));
    }
  }

  private async loadScheduledJobs(): Promise<void> {
    try {
      const scheduledJobs = await this.redis.getJSON<ScheduledJob[]>('scheduler:jobs');
      
      if (scheduledJobs) {
        for (const scheduledJob of scheduledJobs) {
          if (scheduledJob.enabled) {
            await this.scheduleJob(scheduledJob);
          }
        }
        console.log(`📅 Loaded ${scheduledJobs.length} scheduled jobs`);
      }
    } catch (error) {
      console.error('Failed to load scheduled jobs:', error);
    }
  }

  public async scheduleJob(scheduledJob: ScheduledJob): Promise<void> {
    try {
      // Validate cron expression
      if (!cron.validate(scheduledJob.cronExpression)) {
        throw new Error(`Invalid cron expression: ${scheduledJob.cronExpression}`);
      }

      // Create cron task
      const task = cron.schedule(
        scheduledJob.cronExpression,
        async () => {
          await this.triggerScheduledJob(scheduledJob);
        },
        {
          scheduled: true,
          timezone: scheduledJob.timezone || 'UTC'
        }
      );

      // Calculate next run time
      const nextRun = cron.getNextDate(scheduledJob.cronExpression, scheduledJob.timezone);
      
      // Store task
      this.scheduledTasks.set(scheduledJob.id, task);
      
      // Update scheduled job with next run time
      scheduledJob.nextRun = nextRun.toDate();
      await this.saveScheduledJob(scheduledJob);

      console.log(`📅 Scheduled job: ${scheduledJob.pipelineName} (${scheduledJob.cronExpression})`);
    } catch (error) {
      console.error('Failed to schedule job:', error);
      throw error;
    }
  }

  public async unscheduleJob(jobId: string): Promise<void> {
    const task = this.scheduledTasks.get(jobId);
    if (task) {
      task.stop();
      this.scheduledJobs.delete(jobId);
      
      // Remove from storage
      await this.redis.del(`scheduler:job:${jobId}`);
      
      console.log(`📅 Unscheduled job: ${jobId}`);
    }
  }

  public async triggerScheduledJob(scheduledJob: ScheduledJob): Promise<void> {
    try {
      console.log(`🚀 Triggering scheduled job: ${scheduledJob.pipelineName}`);

      // Create job execution
      const jobExecution: JobExecution = {
        id: `exec_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`,
        jobId: scheduledJob.id,
        pipelineId: scheduledJob.pipelineId,
        status: 'pending',
        startedAt: new Date(),
        triggeredBy: 'scheduled',
        parameters: scheduledJob.parameters,
        logs: [],
        retryCount: 0,
        maxRetries: 3
      };

      // Add to queue
      await this.addToQueue({
        id: jobExecution.id,
        type: 'job',
        data: {
          execution: jobExecution,
          pipelineId: scheduledJob.pipelineId,
          parameters: scheduledJob.parameters,
          notificationChannels: scheduledJob.notificationChannels
        },
        priority: 1,
        maxAttempts: 3
      });

      // Update last run time
      scheduledJob.lastRun = new Date();
      await this.saveScheduledJob(scheduledJob);

      // Emit event
      this.emit('job:triggered', {
        jobId: scheduledJob.id,
        pipelineId: scheduledJob.pipelineId,
        executionId: jobExecution.id,
        triggeredBy: 'scheduled'
      });

    } catch (error) {
      console.error('Failed to trigger scheduled job:', error);
    }
  }

  public async executeJob(
    pipelineId: string, 
    triggeredBy: 'manual' | 'webhook' | 'retry',
    parameters?: Record<string, any>
  ): Promise<string> {
    try {
      const pipeline = await Pipeline.findById(pipelineId);
      if (!pipeline) {
        throw new Error(`Pipeline not found: ${pipelineId}`);
      }

      if (pipeline.status !== 'active') {
        throw new Error(`Pipeline is not active: ${pipeline.name}`);
      }

      // Create job execution
      const jobExecution: JobExecution = {
        id: `exec_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`,
        jobId: `job_${Date.now()}`,
        pipelineId,
        status: 'pending',
        startedAt: new Date(),
        triggeredBy,
        parameters,
        logs: [],
        retryCount: 0,
        maxRetries: 3
      };

      // Add to queue
      await this.addToQueue({
        id: jobExecution.id,
        type: 'job',
        data: {
          execution: jobExecution,
          pipelineId,
          parameters,
          triggeredBy
        },
        priority: triggeredBy === 'manual' ? 10 : 5,
        maxAttempts: 3
      });

      // Emit event
      this.emit('job:triggered', {
        jobId: jobExecution.jobId,
        pipelineId,
        executionId: jobExecution.id,
        triggeredBy
      });

      return jobExecution.id;

    } catch (error) {
      console.error('Failed to execute job:', error);
      throw error;
    }
  }

  public async cancelJob(jobId: string, reason?: string): Promise<boolean> {
    const execution = this.runningJobs.get(jobId);
    if (!execution) {
      return false;
    }

    try {
      execution.status = 'cancelled';
      execution.completedAt = new Date();
      execution.duration = execution.completedAt.getTime() - execution.startedAt.getTime();
      if (reason) {
        execution.logs.push(`Job cancelled: ${reason}`);
      }

      // Find and terminate worker
      const workerId = this.findWorkerByJob(jobId);
      if (workerId) {
        const worker = this.workerPool.get(workerId);
        if (worker) {
          await worker.terminate();
        }
        this.availableWorkers.push(workerId);
      }

      // Update job status in database
      await Job.findByIdAndUpdate(jobId, {
        status: 'cancelled',
        'metrics.endTime': execution.completedAt,
        'metrics.duration': execution.duration
      });

      // Emit events
      this.emit('job:cancelled', {
        jobId,
        executionId: execution.id,
        reason,
        duration: execution.duration
      });

      this.runningJobs.delete(jobId);
      return true;

    } catch (error) {
      console.error('Failed to cancel job:', error);
      return false;
    }
  }

  public async retryJob(jobId: string): Promise<string> {
    const job = await Job.findById(jobId);
    if (!job) {
      throw new Error(`Job not found: ${jobId}`);
    }

    if (job.retryCount >= job.maxRetries) {
      throw new Error(`Maximum retries reached for job: ${jobId}`);
    }

    return await this.executeJob(job.pipelineId.toString(), 'retry', {
      originalJobId: jobId,
      retryCount: job.retryCount + 1
    });
  }

  private startQueueProcessor(): void {
    setInterval(async () => {
      if (!this.processingQueue && this.jobQueue.length > 0) {
        this.processingQueue = true;
        try {
          await this.processQueue();
        } catch (error) {
          console.error('Queue processing error:', error);
        } finally {
          this.processingQueue = false;
        }
      }
    }, 1000); // Process every second
  }

  private async processQueue(): Promise<void> {
    const maxConcurrent = 3; // Process up to 3 jobs concurrently
    
    for (let i = 0; i < Math.min(maxConcurrent, this.jobQueue.length); i++) {
      const queueItem = this.jobQueue.shift();
      if (queueItem) {
        await this.processQueueItem(queueItem);
      }
    }
  }

  private async processQueueItem(queueItem: QueueItem): Promise<void> {
    try {
      if (queueItem.type === 'job') {
        await this.processJobQueueItem(queueItem);
      } else if (queueItem.type === 'cleanup') {
        await this.processCleanupQueueItem(queueItem);
      } else if (queueItem.type === 'notification') {
        await this.processNotificationQueueItem(queueItem);
      }
    } catch (error) {
      console.error('Failed to process queue item:', error);
      
      if (queueItem.attempts < queueItem.maxAttempts) {
        queueItem.attempts++;
        this.jobQueue.push(queueItem); // Re-queue for retry
      }
    }
  }

  private async processJobQueueItem(queueItem: QueueItem): Promise<void> {
    const { execution, pipelineId, parameters } = queueItem.data;
    
    // Get available worker
    const workerId = await this.getAvailableWorker();
    if (!workerId) {
      // Re-queue if no workers available
      this.jobQueue.unshift(queueItem);
      return;
    }

    try {
      // Mark job as running
      execution.status = 'running';
      this.runningJobs.set(execution.jobId, execution);

      // Get worker and execute job
      const worker = this.workerPool.get(workerId)!;
      const result = await worker.executeJob({
        jobId: execution.jobId,
        pipelineId,
        parameters
      });

      // Handle result
      if (result.success) {
        execution.status = 'completed';
        execution.completedAt = new Date();
        execution.duration = execution.completedAt.getTime() - execution.startedAt.getTime();
        execution.logs.push(...result.logs);
      } else {
        throw new Error(result.error || 'Job execution failed');
      }

    } catch (error) {
      execution.status = 'failed';
      execution.completedAt = new Date();
      execution.duration = execution.completedAt.getTime() - execution.startedAt.getTime();
      execution.error = error instanceof Error ? error.message : 'Unknown error';
      execution.logs.push(`Error: ${execution.error}`);

      // Retry logic
      if (execution.retryCount < execution.maxRetries) {
        execution.retryCount++;
        // Re-queue for retry
        this.jobQueue.push({
          ...queueItem,
          data: {
            ...queueItem.data,
            execution: {
              ...execution,
              retryCount: execution.retryCount
            }
          }
        });
      }
    } finally {
      // Release worker
      this.availableWorkers.push(workerId);
      this.runningJobs.delete(execution.jobId);
    }

    // Emit events
    this.emit('job:updated', {
      jobId: execution.jobId,
      executionId: execution.id,
      status: execution.status,
      duration: execution.duration,
      logs: execution.logs.slice(-10), // Last 10 logs
      error: execution.error
    });
  }

  private async processCleanupQueueItem(queueItem: QueueItem): Promise<void> {
    const { type, age } = queueItem.data;
    
    if (type === 'old_jobs') {
      const cutoffDate = new Date(Date.now() - age);
      const result = await Job.deleteMany({
        createdAt: { $lt: cutoffDate },
        status: { $in: ['completed', 'failed', 'cancelled'] }
      });
      
      console.log(`🧹 Cleaned up ${result.deletedCount} old jobs`);
    }
  }

  private async processNotificationQueueItem(queueItem: QueueItem): Promise<void> {
    const { type, data } = queueItem.data;
    
    // Implementation would send notifications via email, Slack, etc.
    console.log(`📢 Sending notification: ${type}`, data);
  }

  private async getAvailableWorker(): Promise<string | null> {
    if (this.availableWorkers.length === 0) {
      return null;
    }
    return this.availableWorkers.shift() || null;
  }

  private findWorkerByJob(jobId: string): string | null {
    for (const [workerId, worker] of this.workerPool.entries()) {
      if (worker.getCurrentJob() === jobId) {
        return workerId;
      }
    }
    return null;
  }

  private startWorkerPoolManager(): void {
    setInterval(async () => {
      // Check worker health and restart if needed
      for (const [workerId, worker] of this.workerPool.entries()) {
        if (!worker.isHealthy()) {
          console.log(`🔄 Restarting unhealthy worker: ${workerId}`);
          await worker.terminate();
          
          const newWorker = new WorkerProcess(workerId);
          this.workerPool.set(workerId, newWorker);
          this.availableWorkers.push(workerId);
        }
      }
    }, 30000); // Check every 30 seconds
  }

  private startHealthChecks(): void {
    setInterval(async () => {
      // Check scheduled jobs
      for (const [jobId, scheduledJob] of this.scheduledJobs.entries()) {
        if (scheduledJob.enabled && scheduledJob.nextRun) {
          const now = new Date();
          const nextRun = new Date(scheduledJob.nextRun);
          
          // If next run is overdue by more than 5 minutes, reschedule
          if (nextRun.getTime() < now.getTime() - 5 * 60 * 1000) {
            console.log(`⚠️ Rescheduling overdue job: ${jobId}`);
            await this.unscheduleJob(jobId);
            await this.scheduleJob(scheduledJob);
          }
        }
      }
    }, 60000); // Check every minute
  }

  private async addToQueue(queueItem: QueueItem): Promise<void> {
    // Insert based on priority
    const insertionIndex = this.jobQueue.findIndex(item => item.priority < queueItem.priority);
    if (insertionIndex === -1) {
      this.jobQueue.push(queueItem);
    } else {
      this.jobQueue.splice(insertionIndex, 0, queueItem);
    }
    
    // Store in Redis for persistence
    await this.redis.lpush('job:queue', JSON.stringify(queueItem));
  }

  private async saveScheduledJob(scheduledJob: ScheduledJob): Promise<void> {
    await this.redis.set(`scheduler:job:${scheduledJob.id}`, scheduledJob);
    
    // Update list of all scheduled jobs
    const allJobs = Array.from(this.scheduledTasks.keys()).map(id => {
      // This would need to be updated to get the actual scheduled job objects
      return { id, enabled: true };
    });
    await this.redis.set('scheduler:jobs', allJobs);
  }

  // Public getters
  public getRunningJobs(): JobExecution[] {
    return Array.from(this.runningJobs.values());
  }

  public getQueueStatus(): { length: number; processing: boolean } {
    return {
      length: this.jobQueue.length,
      processing: this.processingQueue
    };
  }

  public getScheduledJobs(): ScheduledJob[] {
    return Array.from(this.scheduledTasks.entries()).map(([id, task]) => {
      // This would need to be enhanced to return actual job objects
      return {
        id,
        pipelineId: '',
        pipelineName: '',
        cronExpression: '',
        enabled: true,
        timezone: 'UTC'
      };
    });
  }

  public getWorkerStats(): { total: number; available: number; busy: number } {
    return {
      total: this.maxWorkers,
      available: this.availableWorkers.length,
      busy: this.maxWorkers - this.availableWorkers.length
    };
  }
}

// Worker process class (simplified)
class WorkerProcess {
  private currentJob: string | null = null;
  private healthy: boolean = true;

  constructor(private workerId: string) {}

  public async executeJob(jobData: any): Promise<{ success: boolean; logs: string[]; error?: string }> {
    this.currentJob = jobData.jobId;
    
    try {
      // Simulate job execution
      const logs = [
        `[${new Date().toISOString()}] Starting job execution`,
        `[${new Date().toISOString()}] Pipeline: ${jobData.pipelineId}`,
        `[${new Date().toISOString()}] Parameters: ${JSON.stringify(jobData.parameters)}`,
        `[${new Date().toISOString()}] Job completed successfully`
      ];

      // Simulate processing time
      await new Promise(resolve => setTimeout(resolve, 2000));

      this.currentJob = null;
      return { success: true, logs };
    } catch (error) {
      this.currentJob = null;
      return { false, 
        
        success: logs: [], 
        error: error instanceof Error ? error.message : 'Unknown error' 
      };
    }
  }

  public getCurrentJob(): string | null {
    return this.currentJob;
  }

  public isHealthy(): boolean {
    return this.healthy;
  }

  public async terminate(): Promise<void> {
    this.healthy = false;
    // Clean up resources
    this.currentJob = null;
  }
}

export default JobSchedulerService;