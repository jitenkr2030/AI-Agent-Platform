import { Server as SocketIOServer, Socket } from 'socket.io';
import { Logger } from '../utils/logger';

export interface SocketUser {
  id: string;
  socketId: string;
  userId: string;
  email: string;
  role: string;
  connectedAt: Date;
  lastActivity: Date;
  rooms: string[];
}

export interface SocketMessage {
  type: string;
  payload: any;
  timestamp: Date;
  userId?: string;
  room?: string;
}

export class SocketService {
  private static instance: SocketService;
  private io: SocketIOServer;
  private logger: Logger;
  private connectedUsers: Map<string, SocketUser> = new Map();
  private userSockets: Map<string, Set<string>> = new Map(); // userId -> Set of socketIds

  private constructor(io: SocketIOServer) {
    this.io = io;
    this.logger = new Logger('SocketService');
    this.initializeEventHandlers();
  }

  public static getInstance(): SocketService {
    if (!SocketService.instance) {
      throw new Error('SocketService not initialized. Call initialize() first.');
    }
    return SocketService.instance;
  }

  public static initialize(io: SocketIOServer): SocketService {
    if (!SocketService.instance) {
      SocketService.instance = new SocketService(io);
    }
    return SocketService.instance;
  }

  private initializeEventHandlers(): void {
    this.io.on('connection', (socket: Socket) => {
      this.handleConnection(socket);
    });
  }

  private handleConnection(socket: Socket): void {
    const socketId = socket.id;
    
    this.logger.info('Socket connected', {
      socketId,
      ip: socket.handshake.address
    });

    // Handle authentication
    socket.on('authenticate', async (data: { token: string; userId: string }) => {
      try {
        await this.authenticateSocket(socket, data);
      } catch (error) {
        this.logger.error('Socket authentication failed', {
          socketId,
          error: error instanceof Error ? error.message : error
        });
        socket.emit('auth_error', { message: 'Authentication failed' });
        socket.disconnect();
      }
    });

    // Handle joining rooms
    socket.on('join_room', (data: { room: string }) => {
      this.handleJoinRoom(socket, data.room);
    });

    socket.on('leave_room', (data: { room: string }) => {
      this.handleLeaveRoom(socket, data.room);
    });

    // Handle real-time updates
    socket.on('subscribe_updates', (data: { types: string[] }) => {
      this.handleSubscribeUpdates(socket, data.types);
    });

    socket.on('unsubscribe_updates', (data: { types: string[] }) => {
      this.handleUnsubscribeUpdates(socket, data.types);
    });

    // Handle ping/pong for connection health
    socket.on('ping', () => {
      socket.emit('pong', { timestamp: Date.now() });
    });

    // Handle disconnection
    socket.on('disconnect', (reason) => {
      this.handleDisconnection(socket, reason);
    });

    // Handle errors
    socket.on('error', (error) => {
      this.logger.error('Socket error', {
        socketId,
        error: error instanceof Error ? error.message : error
      });
    });
  }

  private async authenticateSocket(socket: Socket, data: { token: string; userId: string }): Promise<void> {
    try {
      // In a real implementation, you would validate the JWT token
      // For now, we'll create a mock user session
      
      const socketUser: SocketUser = {
        id: socket.id,
        socketId: socket.id,
        userId: data.userId,
        email: `user${data.userId.slice(-4)}@example.com`, // Mock email
        role: 'user', // Mock role
        connectedAt: new Date(),
        lastActivity: new Date(),
        rooms: []
      };

      // Store user connection
      this.connectedUsers.set(socket.id, socketUser);
      
      // Track user sockets
      if (!this.userSockets.has(data.userId)) {
        this.userSockets.set(data.userId, new Set());
      }
      this.userSockets.get(data.userId)!.add(socket.id);

      // Join user's personal room
      socket.join(`user_${data.userId}`);

      // Send authentication success
      socket.emit('authenticated', {
        userId: data.userId,
        socketId: socket.id,
        connectedAt: socketUser.connectedAt
      });

      // Notify admin room about new connection
      this.broadcastToRoom('admin_room', 'user_connected', {
        userId: data.userId,
        socketId: socket.id,
        email: socketUser.email
      });

      this.logger.info('Socket authenticated', {
        socketId: socket.id,
        userId: data.userId
      });
    } catch (error) {
      this.logger.error('Socket authentication error', {
        socketId: socket.id,
        error: error instanceof Error ? error.message : error
      });
      throw error;
    }
  }

  private handleJoinRoom(socket: Socket, room: string): void {
    const user = this.connectedUsers.get(socket.id);
    if (!user) {
      socket.emit('error', { message: 'Not authenticated' });
      return;
    }

    socket.join(room);
    user.rooms.push(room);
    
    this.logger.debug('User joined room', {
      socketId: socket.id,
      userId: user.userId,
      room
    });

    socket.emit('joined_room', { room });
  }

  private handleLeaveRoom(socket: Socket, room: string): void {
    const user = this.connectedUsers.get(socket.id);
    if (!user) {
      socket.emit('error', { message: 'Not authenticated' });
      return;
    }

    socket.leave(room);
    user.rooms = user.rooms.filter(r => r !== room);
    
    this.logger.debug('User left room', {
      socketId: socket.id,
      userId: user.userId,
      room
    });

    socket.emit('left_room', { room });
  }

  private handleSubscribeUpdates(socket: Socket, types: string[]): void {
    const user = this.connectedUsers.get(socket.id);
    if (!user) {
      socket.emit('error', { message: 'Not authenticated' });
      return;
    }

    // Subscribe to specific update types
    types.forEach(type => {
      socket.join(`updates_${type}`);
    });

    this.logger.debug('User subscribed to updates', {
      socketId: socket.id,
      userId: user.userId,
      types
    });

    socket.emit('subscribed', { types });
  }

  private handleUnsubscribeUpdates(socket: Socket, types: string[]): void {
    const user = this.connectedUsers.get(socket.id);
    if (!user) {
      socket.emit('error', { message: 'Not authenticated' });
      return;
    }

    // Unsubscribe from specific update types
    types.forEach(type => {
      socket.leave(`updates_${type}`);
    });

    this.logger.debug('User unsubscribed from updates', {
      socketId: socket.id,
      userId: user.userId,
      types
    });

    socket.emit('unsubscribed', { types });
  }

  private handleDisconnection(socket: Socket, reason: string): void {
    const user = this.connectedUsers.get(socket.id);
    
    if (user) {
      // Remove from user sockets tracking
      const userSocketSet = this.userSockets.get(user.userId);
      if (userSocketSet) {
        userSocketSet.delete(socket.id);
        if (userSocketSet.size === 0) {
          this.userSockets.delete(user.userId);
        }
      }

      // Notify admin room about disconnection
      this.broadcastToRoom('admin_room', 'user_disconnected', {
        userId: user.userId,
        socketId: socket.id,
        reason
      });

      this.logger.info('Socket disconnected', {
        socketId: socket.id,
        userId: user.userId,
        reason
      });
    } else {
      this.logger.info('Socket disconnected (unauthenticated)', {
        socketId: socket.id,
        reason
      });
    }

    // Clean up
    this.connectedUsers.delete(socket.id);
  }

  // Public broadcasting methods
  public async broadcast(event: string, data: any): Promise<void> {
    try {
      this.io.emit(event, {
        ...data,
        timestamp: new Date(),
        source: 'system'
      });
      
      this.logger.debug('Event broadcasted', {
        event,
        dataSize: JSON.stringify(data).length
      });
    } catch (error) {
      this.logger.error('Failed to broadcast event', {
        event,
        error: error instanceof Error ? error.message : error
      });
    }
  }

  public async broadcastToRoom(room: string, event: string, data: any): Promise<void> {
    try {
      this.io.to(room).emit(event, {
        ...data,
        timestamp: new Date(),
        room
      });
      
      this.logger.debug('Event broadcasted to room', {
        room,
        event,
        dataSize: JSON.stringify(data).length
      });
    } catch (error) {
      this.logger.error('Failed to broadcast to room', {
        room,
        event,
        error: error instanceof Error ? error.message : error
      });
    }
  }

  public async broadcastToUser(userId: string, event: string, data: any): Promise<void> {
    try {
      const userRoom = `user_${userId}`;
      this.io.to(userRoom).emit(event, {
        ...data,
        timestamp: new Date(),
        userId
      });
      
      this.logger.debug('Event broadcasted to user', {
        userId,
        event,
        dataSize: JSON.stringify(data).length
      });
    } catch (error) {
      this.logger.error('Failed to broadcast to user', {
        userId,
        event,
        error: error instanceof Error ? error.message : error
      });
    }
  }

  public async sendToSocket(socketId: string, event: string, data: any): Promise<void> {
    try {
      const socket = this.io.sockets.sockets.get(socketId);
      if (socket) {
        socket.emit(event, {
          ...data,
          timestamp: new Date(),
          socketId
        });
        
        this.logger.debug('Event sent to socket', {
          socketId,
          event,
          dataSize: JSON.stringify(data).length
        });
      } else {
        this.logger.warn('Socket not found for message', {
          socketId,
          event
        });
      }
    } catch (error) {
      this.logger.error('Failed to send to socket', {
        socketId,
        event,
        error: error instanceof Error ? error.message : error
      });
    }
  }

  // Real-time monitoring methods
  public async broadcastMetricsUpdate(metrics: any): Promise<void> {
    await this.broadcastToRoom('admin_room', 'metrics_update', {
      type: 'system_metrics',
      data: metrics
    });
  }

  public async broadcastAlert(alert: any): Promise<void> {
    await this.broadcast('alert', {
      type: 'system_alert',
      alert
    });
    
    await this.broadcastToRoom('admin_room', 'alert', {
      type: 'admin_alert',
      alert
    });
  }

  public async broadcastUserActivity(userId: string, activity: any): Promise<void> {
    await this.broadcastToUser(userId, 'user_activity', activity);
    await this.broadcastToRoom('admin_room', 'user_activity', {
      userId,
      activity
    });
  }

  public async broadcastServiceStatus(serviceName: string, status: any): Promise<void> {
    await this.broadcast('service_status', {
      serviceName,
      status
    });
    
    await this.broadcastToRoom('admin_room', 'service_status', {
      serviceName,
      status
    });
  }

  public async broadcastSystemEvent(event: any): Promise<void> {
    await this.broadcast('system_event', event);
    await this.broadcastToRoom('admin_room', 'system_event', event);
  }

  // Connection management methods
  public getConnectedUsers(): SocketUser[] {
    return Array.from(this.connectedUsers.values());
  }

  public getUserConnections(userId: string): string[] {
    const sockets = this.userSockets.get(userId);
    return sockets ? Array.from(sockets) : [];
  }

  public getConnectionCount(): number {
    return this.connectedUsers.size;
  }

  public getUserCount(): number {
    return this.userSockets.size;
  }

  public isUserConnected(userId: string): boolean {
    return this.userSockets.has(userId);
  }

  public disconnectUser(userId: string, reason?: string): number {
    const sockets = this.userSockets.get(userId);
    if (!sockets) {
      return 0;
    }

    let disconnectedCount = 0;
    
    sockets.forEach(socketId => {
      const socket = this.io.sockets.sockets.get(socketId);
      if (socket) {
        socket.disconnect(true);
        disconnectedCount++;
      }
    });

    this.logger.info('User disconnected by admin', {
      userId,
      disconnectedCount,
      reason
    });

    return disconnectedCount;
  }

  public disconnectSocket(socketId: string, reason?: string): boolean {
    const socket = this.io.sockets.sockets.get(socketId);
    if (socket) {
      socket.disconnect(true);
      this.logger.info('Socket disconnected by admin', {
        socketId,
        reason
      });
      return true;
    }
    return false;
  }

  // Health and monitoring
  public getConnectionStats(): any {
    const roomStats: Record<string, number> = {};
    const updateTypeStats: Record<string, number> = {};

    // Count users in each room
    this.connectedUsers.forEach(user => {
      user.rooms.forEach(room => {
        roomStats[room] = (roomStats[room] || 0) + 1;
      });
    });

    // Count subscriptions to update types
    this.io.sockets.sockets.forEach(socket => {
      socket.rooms.forEach(room => {
        if (room.startsWith('updates_')) {
          const updateType = room.replace('updates_', '');
          updateTypeStats[updateType] = (updateTypeStats[updateType] || 0) + 1;
        }
      });
    });

    return {
      totalConnections: this.connectedUsers.size,
      totalUsers: this.userSockets.size,
      rooms: roomStats,
      updateSubscriptions: updateTypeStats,
      uptime: process.uptime()
    };
  }

  public async performHealthCheck(): Promise<any> {
    const stats = this.getConnectionStats();
    
    return {
      status: 'healthy',
      connections: stats.totalConnections,
      users: stats.totalUsers,
      uptime: stats.uptime,
      lastCheck: new Date()
    };
  }
}