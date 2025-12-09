import { Server as SocketIOServer, Socket } from 'socket.io';
import jwt from 'jsonwebtoken';
import { RedisService } from './redis';
import { Job, Pipeline } from './database';

export interface SocketUser {
  id: string;
  email: string;
  role: 'admin' | 'user' | 'viewer';
  permissions: string[];
  pipelines?: string[];
  teamId?: string;
}

export interface JobUpdate {
  jobId: string;
  pipelineId: string;
  pipelineName: string;
  status: string;
  stage?: {
    name: string;
    status: string;
    progress?: number;
  };
  progress?: number;
  logs?: string[];
  timestamp: Date;
}

export interface PipelineUpdate {
  pipelineId: string;
  name: string;
  status: string;
  lastRun?: Date;
  totalRuns: number;
  successRate: number;
  averageDuration: number;
}

export interface NotificationMessage {
  id: string;
  type: 'info' | 'success' | 'warning' | 'error';
  title: string;
  message: string;
  timestamp: Date;
  userId?: string;
  pipelineId?: string;
  jobId?: string;
  read: boolean;
}

export class SocketService {
  private io: SocketIOServer;
  private redis: RedisService;
  private connectedUsers: Map<string, SocketUser> = new Map();
  private userSockets: Map<string, Set<string>> = new Map(); // userId -> set of socket IDs
  private pipelineRooms: Map<string, Set<string>> = new Map(); // pipelineId -> set of socket IDs

  constructor(io: SocketIOServer, redis?: RedisService) {
    this.io = io;
    this.redis = redis || new RedisService();
    this.setupMiddleware();
  }

  private setupMiddleware(): void {
    // Authentication middleware
    this.io.use(async (socket, next) => {
      try {
        const token = socket.handshake.auth.token || socket.handshake.headers.authorization?.replace('Bearer ', '');
        
        if (!token) {
          return next(new Error('Authentication token required'));
        }

        // Verify JWT token
        const decoded = jwt.verify(token, process.env.JWT_SECRET || 'your-jwt-secret') as any;
        
        const user: SocketUser = {
          id: decoded.id,
          email: decoded.email,
          role: decoded.role || 'user',
          permissions: decoded.permissions || [],
          pipelines: decoded.pipelines || [],
          teamId: decoded.teamId
        };

        socket.data.user = user;
        this.connectedUsers.set(socket.id, user);
        
        next();
      } catch (error) {
        next(new Error('Authentication failed'));
      }
    });
  }

  public setupHandlers(): void {
    this.io.on('connection', (socket: Socket) => {
      console.log(`🔌 User connected: ${socket.data.user?.email} (${socket.id})`);
      
      this.handleConnection(socket);
      this.handleDisconnection(socket);
      this.handleJobSubscription(socket);
      this.handlePipelineSubscription(socket);
      this.handleNotificationSubscription(socket);
      this.handleJobControl(socket);
      this.handlePipelineControl(socket);
      this.handleChatMessages(socket);
    });
  }

  private handleConnection(socket: Socket): void {
    const user = socket.data.user;
    
    // Track user connections
    if (!this.userSockets.has(user.id)) {
      this.userSockets.set(user.id, new Set());
    }
    this.userSockets.get(user.id)!.add(socket.id);

    // Join user-specific room
    socket.join(`user:${user.id}`);
    
    // Join team room if applicable
    if (user.teamId) {
      socket.join(`team:${user.teamId}`);
    }

    // Join pipeline rooms based on user permissions
    this.joinUserPipelineRooms(socket, user);

    // Send initial data
    socket.emit('connection:confirmed', {
      userId: user.id,
      permissions: user.permissions,
      connectedAt: new Date()
    });

    // Broadcast user online status
    this.broadcastUserStatus(user.id, true);
  }

  private handleDisconnection(socket: Socket): void {
    socket.on('disconnect', () => {
      const user = socket.data.user;
      console.log(`🔌 User disconnected: ${user?.email} (${socket.id})`);
      
      // Remove from tracking
      this.connectedUsers.delete(socket.id);
      
      if (user) {
        const userSocketSet = this.userSockets.get(user.id);
        if (userSocketSet) {
          userSocketSet.delete(socket.id);
          if (userSocketSet.size === 0) {
            this.userSockets.delete(user.id);
            // Broadcast user offline status
            this.broadcastUserStatus(user.id, false);
          }
        }

        // Remove from pipeline rooms
        this.removeFromAllPipelineRooms(socket, user);
      }
    });
  }

  private handleJobSubscription(socket: Socket): void {
    socket.on('job:subscribe', async (data: { jobId: string }) => {
      try {
        const user = socket.data.user;
        const job = await Job.findById(data.jobId).populate('pipelineId');
        
        if (!job) {
          socket.emit('error', { message: 'Job not found' });
          return;
        }

        // Check permissions
        if (!this.canAccessPipeline(user, (job.pipelineId as any)._id.toString())) {
          socket.emit('error', { message: 'Access denied' });
          return;
        }

        // Join job room
        socket.join(`job:${data.jobId}`);
        
        // Send current job status
        socket.emit('job:status', {
          jobId: data.jobId,
          status: job.status,
          pipelineName: job.pipelineName,
          branch: job.branch,
          progress: this.calculateJobProgress(job),
          stages: job.stages.map(stage => ({
            name: stage.name,
            status: stage.status,
            progress: stage.status === 'running' ? 50 : stage.status === 'success' ? 100 : 0
          })),
          logs: job.logs.slice(-100), // Last 100 logs
          metrics: job.metrics
        });

        console.log(`📊 User ${user.email} subscribed to job ${data.jobId}`);
      } catch (error) {
        socket.emit('error', { message: 'Failed to subscribe to job' });
      }
    });

    socket.on('job:unsubscribe', (data: { jobId: string }) => {
      socket.leave(`job:${data.jobId}`);
      console.log(`📊 User unsubscribed from job ${data.jobId}`);
    });
  }

  private handlePipelineSubscription(socket: Socket): void {
    socket.on('pipeline:subscribe', async (data: { pipelineId: string }) => {
      try {
        const user = socket.data.user;
        
        // Check permissions
        if (!this.canAccessPipeline(user, data.pipelineId)) {
          socket.emit('error', { message: 'Access denied' });
          return;
        }

        // Join pipeline room
        socket.join(`pipeline:${data.pipelineId}`);
        
        // Add to pipeline room tracking
        if (!this.pipelineRooms.has(data.pipelineId)) {
          this.pipelineRooms.set(data.pipelineId, new Set());
        }
        this.pipelineRooms.get(data.pipelineId)!.add(socket.id);

        // Send current pipeline status
        const pipeline = await Pipeline.findById(data.pipelineId);
        if (pipeline) {
          socket.emit('pipeline:status', {
            pipelineId: data.pipelineId,
            name: pipeline.name,
            status: pipeline.status,
            lastRun: pipeline.lastRun,
            totalRuns: pipeline.totalRuns,
            successRate: pipeline.successRate,
            averageDuration: pipeline.averageDuration
          });
        }

        console.log(`🔧 User ${user.email} subscribed to pipeline ${data.pipelineId}`);
      } catch (error) {
        socket.emit('error', { message: 'Failed to subscribe to pipeline' });
      }
    });

    socket.on('pipeline:unsubscribe', (data: { pipelineId: string }) => {
      socket.leave(`pipeline:${data.pipelineId}`);
      
      // Remove from pipeline room tracking
      const roomSet = this.pipelineRooms.get(data.pipelineId);
      if (roomSet) {
        roomSet.delete(socket.id);
        if (roomSet.size === 0) {
          this.pipelineRooms.delete(data.pipelineId);
        }
      }
      
      console.log(`🔧 User unsubscribed from pipeline ${data.pipelineId}`);
    });
  }

  private handleNotificationSubscription(socket: Socket): void {
    socket.on('notifications:subscribe', () => {
      const user = socket.data.user;
      socket.join(`notifications:${user.id}`);
      console.log(`🔔 User ${user.email} subscribed to notifications`);
    });

    socket.on('notifications:mark-read', async (data: { notificationId: string }) => {
      // Mark notification as read in database
      // Implementation would depend on notification storage
      socket.emit('notifications:updated', { notificationId: data.notificationId, read: true });
    });
  }

  private handleJobControl(socket: Socket): void {
    socket.on('job:cancel', async (data: { jobId: string }) => {
      try {
        const user = socket.data.user;
        
        if (!user.permissions.includes('job:cancel')) {
          socket.emit('error', { message: 'Permission denied' });
          return;
        }

        // Cancel job logic would go here
        console.log(`🛑 User ${user.email} cancelled job ${data.jobId}`);
        
        // Broadcast cancellation
        this.io.to(`job:${data.jobId}`).emit('job:cancelled', {
          jobId: data.jobId,
          cancelledBy: user.email,
          timestamp: new Date()
        });

      } catch (error) {
        socket.emit('error', { message: 'Failed to cancel job' });
      }
    });

    socket.on('job:retry', async (data: { jobId: string }) => {
      try {
        const user = socket.data.user;
        
        if (!user.permissions.includes('job:retry')) {
          socket.emit('error', { message: 'Permission denied' });
          return;
        }

        // Retry job logic would go here
        console.log(`🔄 User ${user.email} retried job ${data.jobId}`);
        
        socket.emit('job:retry:initiated', {
          jobId: data.jobId,
          retryBy: user.email,
          timestamp: new Date()
        });

      } catch (error) {
        socket.emit('error', { message: 'Failed to retry job' });
      }
    });
  }

  private handlePipelineControl(socket: Socket): void {
    socket.on('pipeline:trigger', async (data: { pipelineId: string; branch?: string }) => {
      try {
        const user = socket.data.user;
        
        if (!user.permissions.includes('pipeline:trigger')) {
          socket.emit('error', { message: 'Permission denied' });
          return;
        }

        // Trigger pipeline logic would go here
        console.log(`🚀 User ${user.email} triggered pipeline ${data.pipelineId}`);
        
        socket.emit('pipeline:trigger:initiated', {
          pipelineId: data.pipelineId,
          triggeredBy: user.email,
          branch: data.branch,
          timestamp: new Date()
        });

      } catch (error) {
        socket.emit('error', { message: 'Failed to trigger pipeline' });
      }
    });

    socket.on('pipeline:pause', async (data: { pipelineId: string }) => {
      try {
        const user = socket.data.user;
        
        if (!user.permissions.includes('pipeline:manage')) {
          socket.emit('error', { message: 'Permission denied' });
          return;
        }

        // Pause pipeline logic would go here
        console.log(`⏸️ User ${user.email} paused pipeline ${data.pipelineId}`);
        
      } catch (error) {
        socket.emit('error', { message: 'Failed to pause pipeline' });
      }
    });
  }

  private handleChatMessages(socket: Socket): void {
    socket.on('chat:message', async (data: { room: string; message: string; pipelineId?: string }) => {
      try {
        const user = socket.data.user;
        
        const chatMessage = {
          id: `msg_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`,
          userId: user.id,
          userName: user.email,
          message: data.message,
          timestamp: new Date(),
          room: data.room,
          pipelineId: data.pipelineId
        };

        // Store message in Redis for persistence
        if (this.redis) {
          await this.redis.lpush(`chat:${data.room}`, JSON.stringify(chatMessage));
          await this.redis.expire(`chat:${data.room}`, 86400); // 24 hours
        }

        // Broadcast to room
        this.io.to(data.room).emit('chat:message', chatMessage);

      } catch (error) {
        socket.emit('error', { message: 'Failed to send message' });
      }
    });

    socket.on('chat:history', async (data: { room: string; limit?: number }) => {
      try {
        if (this.redis) {
          const messages = await this.redis.lrange(`chat:${data.room}`, 0, (data.limit || 50) - 1);
          const history = messages.map(msg => JSON.parse(msg)).reverse();
          socket.emit('chat:history', { room: data.room, messages: history });
        }
      } catch (error) {
        socket.emit('error', { message: 'Failed to get chat history' });
      }
    });
  }

  // Public methods for broadcasting updates
  public broadcastJobUpdate(jobUpdate: JobUpdate): void {
    // Broadcast to job-specific room
    this.io.to(`job:${jobUpdate.jobId}`).emit('job:update', jobUpdate);
    
    // Broadcast to pipeline room
    this.io.to(`pipeline:${jobUpdate.pipelineId}`).emit('pipeline:job:update', jobUpdate);
  }

  public broadcastPipelineUpdate(pipelineUpdate: PipelineUpdate): void {
    this.io.to(`pipeline:${pipelineUpdate.pipelineId}`).emit('pipeline:update', pipelineUpdate);
  }

  public sendNotification(notification: NotificationMessage): void {
    if (notification.userId) {
      // Send to specific user
      this.io.to(`notifications:${notification.userId}`).emit('notification', notification);
    } else {
      // Send to all connected users
      this.io.emit('notification', notification);
    }
  }

  public broadcastToPipeline(pipelineId: string, event: string, data: any): void {
    this.io.to(`pipeline:${pipelineId}`).emit(event, data);
  }

  public broadcastToTeam(teamId: string, event: string, data: any): void {
    this.io.to(`team:${teamId}`).emit(event, data);
  }

  public sendToUser(userId: string, event: string, data: any): void {
    this.io.to(`user:${userId}`).emit(event, data);
  }

  // Utility methods
  private canAccessPipeline(user: SocketUser, pipelineId: string): boolean {
    return user.role === 'admin' || 
           user.pipelines?.includes(pipelineId) || 
           user.permissions.includes('pipeline:read:all');
  }

  private joinUserPipelineRooms(socket: Socket, user: SocketUser): void {
    if (user.role === 'admin') {
      // Admin can access all pipelines - but we don't want to join all rooms
      // Instead, they'll explicitly subscribe
      return;
    }

    if (user.pipelines) {
      user.pipelines.forEach(pipelineId => {
        socket.join(`pipeline:${pipelineId}`);
        if (!this.pipelineRooms.has(pipelineId)) {
          this.pipelineRooms.set(pipelineId, new Set());
        }
        this.pipelineRooms.get(pipelineId)!.add(socket.id);
      });
    }
  }

  private removeFromAllPipelineRooms(socket: Socket, user: SocketUser): void {
    if (user.pipelines) {
      user.pipelines.forEach(pipelineId => {
        socket.leave(`pipeline:${pipelineId}`);
        
        const roomSet = this.pipelineRooms.get(pipelineId);
        if (roomSet) {
          roomSet.delete(socket.id);
          if (roomSet.size === 0) {
            this.pipelineRooms.delete(pipelineId);
          }
        }
      });
    }
  }

  private calculateJobProgress(job: any): number {
    if (!job.stages || job.stages.length === 0) return 0;
    
    const completedStages = job.stages.filter((stage: any) => 
      ['success', 'failure', 'cancelled'].includes(stage.status)
    ).length;
    
    return Math.round((completedStages / job.stages.length) * 100);
  }

  private broadcastUserStatus(userId: string, online: boolean): void {
    // Broadcast user online/offline status to relevant users
    this.io.emit('user:status', { userId, online, timestamp: new Date() });
  }

  // Get connection statistics
  public getConnectionStats(): any {
    const totalConnections = this.io.sockets.sockets.size;
    const uniqueUsers = this.userSockets.size;
    const activePipelines = this.pipelineRooms.size;

    return {
      totalConnections,
      uniqueUsers,
      activePipelines,
      connectedUsers: Array.from(this.userSockets.keys())
    };
  }

  // Get users in a pipeline room
  public getPipelineUsers(pipelineId: string): SocketUser[] {
    const socketIds = this.pipelineRooms.get(pipelineId);
    if (!socketIds) return [];

    return Array.from(socketIds)
      .map(socketId => this.connectedUsers.get(socketId))
      .filter(user => user !== undefined) as SocketUser[];
  }

  // Force disconnect a user
  public disconnectUser(userId: string, reason?: string): void {
    const userSockets = this.userSockets.get(userId);
    if (userSockets) {
      userSockets.forEach(socketId => {
        const socket = this.io.sockets.sockets.get(socketId);
        if (socket) {
          socket.emit('force:disconnect', { reason: reason || 'Session terminated' });
          socket.disconnect(true);
        }
      });
    }
  }
}