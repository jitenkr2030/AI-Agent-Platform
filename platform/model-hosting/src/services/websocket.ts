import { Server as SocketIOServer, Socket } from 'socket.io';
import { logger } from '../utils/logger';
import { StreamingChunk } from '../services/model-hosting-engine';

interface StreamingConnection {
  id: string;
  socket: Socket;
  requestId: string;
  modelId: string;
  tenantId: string;
  userId: string;
  createdAt: Date;
  lastActivity: Date;
}

export class StreamingService {
  private connections: Map<string, StreamingConnection> = new Map();
  private io: SocketIOServer;
  private cleanupInterval: NodeJS.Timeout | null = null;

  constructor(io: SocketIOServer) {
    this.io = io;
    this.setupCleanup();
  }

  async shutdown(): Promise<void> {
    // Clean up all connections
    for (const connection of this.connections.values()) {
      try {
        connection.socket.disconnect();
      } catch (error) {
        logger.error('Error disconnecting socket:', error);
      }
    }
    
    this.connections.clear();
    
    if (this.cleanupInterval) {
      clearInterval(this.cleanupInterval);
      this.cleanupInterval = null;
    }
    
    logger.info('Streaming service shutdown complete');
  }

  private setupCleanup(): void {
    // Clean up stale connections every 5 minutes
    this.cleanupInterval = setInterval(() => {
      this.cleanupStaleConnections();
    }, 5 * 60 * 1000);
  }

  private cleanupStaleConnections(): void {
    const now = Date.now();
    const staleThreshold = 30 * 60 * 1000; // 30 minutes
    const inactiveThreshold = 10 * 60 * 1000; // 10 minutes

    for (const [connectionId, connection] of this.connections.entries()) {
      const isStale = now - connection.createdAt.getTime() > staleThreshold;
      const isInactive = now - connection.lastActivity.getTime() > inactiveThreshold;

      if (isStale || isInactive) {
        logger.info(`Cleaning up stale streaming connection: ${connectionId}`);
        connection.socket.disconnect();
        this.connections.delete(connectionId);
      }
    }
  }

  handleConnection(socket: Socket): void {
    const connectionId = socket.id;
    
    logger.info(`New streaming connection: ${connectionId}`);
    
    // Handle authentication
    socket.on('authenticate', (data: { requestId: string; token: string }) => {
      this.authenticateConnection(socket, data);
    });

    // Handle streaming subscription
    socket.on('subscribe', (data: { requestId: string; modelId: string }) => {
      this.subscribeToStream(socket, data);
    });

    // Handle unsubscription
    socket.on('unsubscribe', (data: { requestId: string }) => {
      this.unsubscribeFromStream(socket, data.requestId);
    });

    // Handle ping/pong for keepalive
    socket.on('ping', () => {
      socket.emit('pong');
      const connection = this.connections.get(connectionId);
      if (connection) {
        connection.lastActivity = new Date();
      }
    });

    // Handle disconnect
    socket.on('disconnect', (reason) => {
      logger.info(`Streaming connection disconnected: ${connectionId}, reason: ${reason}`);
      this.connections.delete(connectionId);
    });

    // Handle errors
    socket.on('error', (error) => {
      logger.error(`Streaming socket error for ${connectionId}:`, error);
    });
  }

  private authenticateConnection(socket: Socket, data: { requestId: string; token: string }): void {
    // In production, validate the JWT token
    // For now, accept any token for demo purposes
    
    const { requestId, token } = data;
    
    // Create connection record
    const connection: StreamingConnection = {
      id: socket.id,
      socket,
      requestId,
      modelId: '', // Will be set when subscribing
      tenantId: 'default', // Would be extracted from token
      userId: 'user', // Would be extracted from token
      createdAt: new Date(),
      lastActivity: new Date()
    };

    this.connections.set(socket.id, connection);
    
    socket.emit('authenticated', { requestId, status: 'success' });
    logger.info(`Streaming connection authenticated: ${socket.id} for request ${requestId}`);
  }

  private subscribeToStream(socket: Socket, data: { requestId: string; modelId: string }): void {
    const connection = this.connections.get(socket.id);
    if (!connection) {
      socket.emit('error', { message: 'Connection not authenticated' });
      return;
    }

    connection.requestId = data.requestId;
    connection.modelId = data.modelId;
    connection.lastActivity = new Date();

    // Join room for this request
    socket.join(`stream:${data.requestId}`);
    
    socket.emit('subscribed', { 
      requestId: data.requestId, 
      modelId: data.modelId,
      status: 'success' 
    });
    
    logger.info(`Socket ${socket.id} subscribed to stream ${data.requestId}`);
  }

  private unsubscribeFromStream(socket: Socket, requestId: string): void {
    const connection = this.connections.get(socket.id);
    if (!connection) {
      return;
    }

    // Leave room
    socket.leave(`stream:${requestId}`);
    
    socket.emit('unsubscribed', { requestId, status: 'success' });
    logger.info(`Socket ${socket.id} unsubscribed from stream ${requestId}`);
  }

  // Send streaming chunk to connected clients
  sendStreamingChunk(requestId: string, chunk: StreamingChunk): void {
    const room = `stream:${requestId}`;
    
    this.io.to(room).emit('stream_chunk', {
      id: chunk.id,
      content: chunk.content,
      tokens: chunk.tokens,
      timestamp: chunk.timestamp,
      finished: chunk.finished || false
    });
    
    // Update last activity for all connections in this room
    const sockets = this.io.sockets.adapter.rooms.get(room);
    if (sockets) {
      for (const socketId of sockets) {
        const connection = this.connections.get(socketId);
        if (connection) {
          connection.lastActivity = new Date();
        }
      }
    }
  }

  // Send error to connected clients
  sendStreamError(requestId: string, error: { code: string; message: string }): void {
    const room = `stream:${requestId}`;
    
    this.io.to(room).emit('stream_error', {
      requestId,
      error,
      timestamp: new Date().toISOString()
    });
    
    logger.error(`Stream error sent for request ${requestId}:`, error);
  }

  // Get connection statistics
  getConnectionStats(): any {
    const now = Date.now();
    const activeConnections = Array.from(this.connections.values());
    
    // Group by model
    const modelStats = new Map<string, number>();
    for (const connection of activeConnections) {
      if (connection.modelId) {
        modelStats.set(connection.modelId, (modelStats.get(connection.modelId) || 0) + 1);
      }
    }

    return {
      totalConnections: activeConnections.length,
      activeRequests: new Set(activeConnections.map(c => c.requestId)).size,
      connectionsByModel: Object.fromEntries(modelStats),
      averageConnectionAge: activeConnections.length > 0 
        ? activeConnections.reduce((sum, c) => sum + (now - c.createdAt.getTime()), 0) / activeConnections.length / 1000
        : 0,
      oldestConnection: activeConnections.length > 0 
        ? Math.min(...activeConnections.map(c => c.createdAt.getTime()))
        : null
    };
  }

  // Force disconnect a connection
  disconnectConnection(connectionId: string, reason: string = 'Server disconnect'): void {
    const connection = this.connections.get(connectionId);
    if (connection) {
      connection.socket.disconnect(reason);
      this.connections.delete(connectionId);
      logger.info(`Forced disconnect of streaming connection ${connectionId}: ${reason}`);
    }
  }
}

export function setupWebSocket(io: SocketIOServer, streamingService: StreamingService): void {
  io.on('connection', (socket) => {
    streamingService.handleConnection(socket);
  });

  logger.info('WebSocket server initialized for streaming');
}