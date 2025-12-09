import { Server, Socket } from 'socket.io';
import jwt from 'jsonwebtoken';
import winston from 'winston';
import { RedisService } from './redis';

export interface WebSocketUser {
  id: string;
  email: string;
  role: string;
  socketId: string;
  rooms: Set<string>;
  connectedAt: Date;
  lastActivity: Date;
}

export interface RoomInfo {
  id: string;
  name: string;
  type: 'documentation' | 'testing' | 'chat' | 'notification';
  users: Set<string>;
  createdAt: Date;
}

export interface ChatMessage {
  id: string;
  roomId: string;
  userId: string;
  userName: string;
  message: string;
  timestamp: Date;
  type: 'text' | 'code' | 'file' | 'system';
  metadata?: any;
}

export interface Notification {
  id: string;
  userId?: string; // If null, broadcast to all
  type: 'info' | 'success' | 'warning' | 'error';
  title: string;
  message: string;
  timestamp: Date;
  read: boolean;
  actionUrl?: string;
}

export class SocketService {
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

  private connectedUsers = new Map<string, WebSocketUser>();
  private rooms = new Map<string, RoomInfo>();
  private userSockets = new Map<string, string>(); // userId -> socketId

  constructor(
    private io: Server,
    private redis: RedisService
  ) {
    this.setupEventHandlers();
    this.initializeDefaultRooms();
  }

  private setupEventHandlers(): void {
    this.io.on('connection', (socket: Socket) => {
      this.handleConnection(socket);
    });

    // Cleanup inactive connections periodically
    setInterval(() => {
      this.cleanupInactiveConnections();
    }, 60000); // Every minute
  }

  private handleConnection(socket: Socket): void {
    this.logger.info(`New WebSocket connection: ${socket.id}`);

    // Handle authentication
    socket.on('authenticate', async (data: { token: string }) => {
      try {
        const user = await this.authenticateUser(data.token);
        if (user) {
          await this.registerUser(socket, user);
          socket.emit('authenticated', { success: true, user });
        } else {
          socket.emit('authenticated', { success: false, error: 'Invalid token' });
          socket.disconnect();
        }
      } catch (error) {
        this.logger.error('Authentication error:', error);
        socket.emit('authenticated', { success: false, error: 'Authentication failed' });
        socket.disconnect();
      }
    });

    // Handle joining rooms
    socket.on('join_room', async (data: { roomId: string }) => {
      await this.handleJoinRoom(socket, data.roomId);
    });

    // Handle leaving rooms
    socket.on('leave_room', async (data: { roomId: string }) => {
      await this.handleLeaveRoom(socket, data.roomId);
    });

    // Handle chat messages
    socket.on('chat_message', async (data: { roomId: string; message: string; type?: string }) => {
      await this.handleChatMessage(socket, data);
    });

    // Handle documentation collaboration
    socket.on('doc_edit', async (data: { roomId: string; content: string; cursor?: any }) => {
      await this.handleDocumentEdit(socket, data);
    });

    // Handle testing collaboration
    socket.on('test_run', async (data: { roomId: string; testId: string; status: string }) => {
      await this.handleTestRun(socket, data);
    });

    // Handle typing indicators
    socket.on('typing_start', (data: { roomId: string }) => {
      socket.to(data.roomId).emit('user_typing', {
        userId: this.getUserIdBySocket(socket.id),
        roomId: data.roomId
      });
    });

    socket.on('typing_stop', (data: { roomId: string }) => {
      socket.to(data.roomId).emit('user_stopped_typing', {
        userId: this.getUserIdBySocket(socket.id),
        roomId: data.roomId
      });
    });

    // Handle real-time notifications
    socket.on('subscribe_notifications', () => {
      const userId = this.getUserIdBySocket(socket.id);
      if (userId) {
        socket.join(`notifications:${userId}`);
      }
    });

    // Handle disconnect
    socket.on('disconnect', () => {
      this.handleDisconnection(socket);
    });

    // Handle errors
    socket.on('error', (error) => {
      this.logger.error(`WebSocket error for ${socket.id}:`, error);
    });
  }

  private async authenticateUser(token: string): Promise<WebSocketUser | null> {
    try {
      // Verify JWT token
      const decoded = jwt.verify(token, process.env.JWT_SECRET || 'developer-portal-secret') as any;
      
      // Get user info from Redis or database
      const sessionData = await this.redis.getSession(`user_${decoded.userId}`);
      if (!sessionData) {
        return null;
      }

      return {
        id: decoded.userId,
        email: decoded.email,
        role: decoded.role,
        socketId: '', // Will be set when registering
        rooms: new Set(),
        connectedAt: new Date(),
        lastActivity: new Date()
      };
    } catch (error) {
      this.logger.error('Token verification failed:', error);
      return null;
    }
  }

  private async registerUser(socket: Socket, user: WebSocketUser): Promise<void> {
    try {
      // Update user with socket ID
      user.socketId = socket.id;
      user.lastActivity = new Date();

      // Store user connection
      this.connectedUsers.set(socket.id, user);
      this.userSockets.set(user.id, socket.id);

      // Store in Redis for persistence
      await this.redis.setSession(`ws_user_${user.id}`, {
        id: user.id,
        email: user.email,
        role: user.role,
        socketId: socket.id,
        connectedAt: user.connectedAt
      }, 3600); // 1 hour

      // Add to user room
      socket.join(`user:${user.id}`);

      // Send welcome message
      socket.emit('welcome', {
        message: 'Welcome to the Developer Portal!',
        user,
        rooms: Array.from(this.rooms.values()).map(r => ({
          id: r.id,
          name: r.name,
          type: r.type,
          userCount: r.users.size
        }))
      });

      // Notify about user count in documentation rooms
      await this.updateRoomUserCounts();

      this.logger.info(`User authenticated: ${user.email} (${socket.id})`);
    } catch (error) {
      this.logger.error('Error registering user:', error);
    }
  }

  private async handleJoinRoom(socket: Socket, roomId: string): Promise<void> {
    try {
      const userId = this.getUserIdBySocket(socket.id);
      if (!userId) {
        socket.emit('error', { message: 'User not authenticated' });
        return;
      }

      const room = this.rooms.get(roomId);
      if (!room) {
        socket.emit('error', { message: 'Room not found' });
        return;
      }

      // Join socket room
      socket.join(roomId);
      
      // Add user to room
      room.users.add(userId);
      this.connectedUsers.get(socket.id)?.rooms.add(roomId);

      // Update Redis room membership
      await this.redis.addUserToRoom(roomId, userId);

      // Notify room members
      socket.to(roomId).emit('user_joined', {
        userId,
        roomId,
        timestamp: new Date()
      });

      // Send room info to user
      socket.emit('room_joined', {
        roomId,
        room: {
          id: room.id,
          name: room.name,
          type: room.type,
          userCount: room.users.size
        }
      });

      this.logger.info(`User ${userId} joined room ${roomId}`);
    } catch (error) {
      this.logger.error('Error joining room:', error);
      socket.emit('error', { message: 'Failed to join room' });
    }
  }

  private async handleLeaveRoom(socket: Socket, roomId: string): Promise<void> {
    try {
      const userId = this.getUserIdBySocket(socket.id);
      if (!userId) return;

      const room = this.rooms.get(roomId);
      if (!room) return;

      // Leave socket room
      socket.leave(roomId);
      
      // Remove user from room
      room.users.delete(userId);
      this.connectedUsers.get(socket.id)?.rooms.delete(roomId);

      // Update Redis room membership
      await this.redis.removeUserFromRoom(roomId, userId);

      // Notify room members
      socket.to(roomId).emit('user_left', {
        userId,
        roomId,
        timestamp: new Date()
      });

      this.logger.info(`User ${userId} left room ${roomId}`);
    } catch (error) {
      this.logger.error('Error leaving room:', error);
    }
  }

  private async handleChatMessage(socket: Socket, data: { roomId: string; message: string; type?: string }): Promise<void> {
    try {
      const userId = this.getUserIdBySocket(socket.id);
      if (!userId) return;

      const user = this.connectedUsers.get(socket.id);
      if (!user) return;

      const message: ChatMessage = {
        id: this.generateId(),
        roomId: data.roomId,
        userId,
        userName: user.email,
        message: data.message,
        timestamp: new Date(),
        type: (data.type as any) || 'text'
      };

      // Store message in Redis (for persistence)
      await this.redis.set(`chat:${data.roomId}:${message.id}`, message, 86400); // 24 hours

      // Broadcast to room
      this.io.to(data.roomId).emit('chat_message', message);

      // Update user activity
      user.lastActivity = new Date();

      this.logger.info(`Chat message in ${data.roomId} from ${user.email}`);
    } catch (error) {
      this.logger.error('Error handling chat message:', error);
    }
  }

  private async handleDocumentEdit(socket: Socket, data: { roomId: string; content: string; cursor?: any }): Promise<void> {
    try {
      const userId = this.getUserIdBySocket(socket.id);
      if (!userId) return;

      // Broadcast edit to all other users in the room
      socket.to(data.roomId).emit('doc_edit', {
        userId,
        content: data.content,
        cursor: data.cursor,
        timestamp: new Date()
      });

      // Update user activity
      const user = this.connectedUsers.get(socket.id);
      if (user) {
        user.lastActivity = new Date();
      }
    } catch (error) {
      this.logger.error('Error handling document edit:', error);
    }
  }

  private async handleTestRun(socket: Socket, data: { roomId: string; testId: string; status: string }): Promise<void> {
    try {
      const userId = this.getUserIdBySocket(socket.id);
      if (!userId) return;

      // Broadcast test status to room
      socket.to(data.roomId).emit('test_update', {
        userId,
        testId: data.testId,
        status: data.status,
        timestamp: new Date()
      });

      // Update user activity
      const user = this.connectedUsers.get(socket.id);
      if (user) {
        user.lastActivity = new Date();
      }
    } catch (error) {
      this.logger.error('Error handling test run:', error);
    }
  }

  private handleDisconnection(socket: Socket): void {
    try {
      const user = this.connectedUsers.get(socket.id);
      if (user) {
        // Remove from all rooms
        for (const roomId of user.rooms) {
          const room = this.rooms.get(roomId);
          if (room) {
            room.users.delete(user.id);
            socket.to(roomId).emit('user_left', {
              userId: user.id,
              roomId,
              timestamp: new Date()
            });
          }
        }

        // Clean up mappings
        this.connectedUsers.delete(socket.id);
        this.userSockets.delete(user.id);

        // Update Redis
        this.redis.deleteSession(`ws_user_${user.id}`);

        this.logger.info(`User disconnected: ${user.email} (${socket.id})`);
      }
    } catch (error) {
      this.logger.error('Error handling disconnection:', error);
    }
  }

  // Public methods for external use
  public async sendNotification(userId: string | null, notification: Omit<Notification, 'id' | 'timestamp'>): Promise<void> {
    try {
      const fullNotification: Notification = {
        ...notification,
        id: this.generateId(),
        timestamp: new Date(),
        read: false
      };

      if (userId) {
        // Send to specific user
        this.io.to(`notifications:${userId}`).emit('notification', fullNotification);
      } else {
        // Broadcast to all connected users
        this.io.emit('notification', fullNotification);
      }

      // Store in Redis for persistence
      await this.redis.set(`notification:${fullNotification.id}`, fullNotification, 604800); // 7 days

      this.logger.info(`Notification sent to ${userId || 'all users'}: ${notification.title}`);
    } catch (error) {
      this.logger.error('Error sending notification:', error);
    }
  }

  public async broadcastToRoom(roomId: string, event: string, data: any): Promise<void> {
    try {
      this.io.to(roomId).emit(event, data);
    } catch (error) {
      this.logger.error('Error broadcasting to room:', error);
    }
  }

  public async getConnectedUsers(): Promise<WebSocketUser[]> {
    return Array.from(this.connectedUsers.values());
  }

  public async getRoomUsers(roomId: string): Promise<string[]> {
    const room = this.rooms.get(roomId);
    return room ? Array.from(room.users) : [];
  }

  public async isUserOnline(userId: string): Promise<boolean> {
    return this.userSockets.has(userId);
  }

  public async getOnlineUserCount(): Promise<number> {
    return this.connectedUsers.size;
  }

  public async sendToUser(userId: string, event: string, data: any): Promise<void> {
    try {
      const socketId = this.userSockets.get(userId);
      if (socketId) {
        this.io.to(socketId).emit(event, data);
      }
    } catch (error) {
      this.logger.error('Error sending to user:', error);
    }
  }

  // Utility methods
  private getUserIdBySocket(socketId: string): string | null {
    const user = this.connectedUsers.get(socketId);
    return user ? user.id : null;
  }

  private generateId(): string {
    return Math.random().toString(36).substr(2, 9);
  }

  private async initializeDefaultRooms(): Promise<void> {
    const defaultRooms = [
      {
        id: 'general',
        name: 'General Discussion',
        type: 'chat' as const
      },
      {
        id: 'api-gateway-docs',
        name: 'API Gateway Documentation',
        type: 'documentation' as const
      },
      {
        id: 'agent-engine-docs',
        name: 'Agent Engine Documentation',
        type: 'documentation' as const
      },
      {
        id: 'rag-engine-docs',
        name: 'RAG Engine Documentation',
        type: 'documentation' as const
      },
      {
        id: 'vector-db-docs',
        name: 'Vector Database Documentation',
        type: 'documentation' as const
      },
      {
        id: 'model-hosting-docs',
        name: 'Model Hosting Documentation',
        type: 'documentation' as const
      },
      {
        id: 'billing-docs',
        name: 'Billing Service Documentation',
        type: 'documentation' as const
      },
      {
        id: 'safety-docs',
        name: 'Safety & Moderation Documentation',
        type: 'documentation' as const
      },
      {
        id: 'observability-docs',
        name: 'Observability Documentation',
        type: 'documentation' as const
      },
      {
        id: 'web-dashboard-docs',
        name: 'Web Dashboard Documentation',
        type: 'documentation' as const
      },
      {
        id: 'testing-playground',
        name: 'API Testing Playground',
        type: 'testing' as const
      }
    ];

    for (const roomData of defaultRooms) {
      const room: RoomInfo = {
        id: roomData.id,
        name: roomData.name,
        type: roomData.type,
        users: new Set(),
        createdAt: new Date()
      };

      this.rooms.set(roomData.id, room);
    }

    this.logger.info(`Initialized ${defaultRooms.length} default rooms`);
  }

  private async updateRoomUserCounts(): Promise<void> {
    const roomCounts = Array.from(this.rooms.entries()).map(([id, room]) => ({
      id,
      name: room.name,
      type: room.type,
      userCount: room.users.size
    }));

    // Send updates to all connected clients
    this.io.emit('room_user_counts', roomCounts);
  }

  private cleanupInactiveConnections(): void {
    const now = new Date();
    const inactiveThreshold = 30 * 60 * 1000; // 30 minutes

    for (const [socketId, user] of this.connectedUsers.entries()) {
      if (now.getTime() - user.lastActivity.getTime() > inactiveThreshold) {
        this.logger.info(`Cleaning up inactive connection: ${user.email}`);
        // Force disconnect inactive users
        // Note: In a real implementation, you might want to be more graceful
      }
    }
  }

  // Health check
  public async healthCheck(): Promise<boolean> {
    try {
      const stats = {
        connectedUsers: this.connectedUsers.size,
        rooms: this.rooms.size,
        redisHealthy: await this.redis.healthCheck()
      };

      this.logger.info('WebSocket service health check:', stats);
      return stats.redisHealthy;
    } catch (error) {
      this.logger.error('WebSocket service health check failed:', error);
      return false;
    }
  }
}