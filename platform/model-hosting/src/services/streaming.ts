import { Server as SocketIOServer } from 'socket.io';
import { StreamingService } from './websocket';

export class StreamingManager {
  private streamingService: StreamingService;
  private io: SocketIOServer;

  constructor(io: SocketIOServer) {
    this.io = io;
    this.streamingService = new StreamingService(io);
  }

  async shutdown(): Promise<void> {
    await this.streamingService.shutdown();
  }

  getStreamingService(): StreamingService {
    return this.streamingService;
  }
}

// Export the main StreamingService class that was created in websocket.ts
export { StreamingService } from './websocket';