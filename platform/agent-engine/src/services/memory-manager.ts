import IORedis from 'ioredis';
import winston from 'winston';

interface MemoryEntry {
  type: 'short-term' | 'long-term';
  content: string;
  metadata: any;
  timestamp: string;
  tokens: number;
}

interface SessionMemory {
  sessionId: string;
  shortTerm: MemoryEntry[];
  longTerm: MemoryEntry[];
  lastUpdated: string;
}

export class MemoryManager {
  private redis: IORedis;
  private logger: winston.Logger;
  private readonly SHORT_TERM_PREFIX = 'memory:short:';
  private readonly LONG_TERM_PREFIX = 'memory:long:';
  private readonly SESSION_PREFIX = 'memory:session:';

  constructor(redis: IORedis, logger: winston.Logger) {
    this.redis = redis;
    this.logger = logger;
  }

  async getMemory(agentId: string, sessionId?: string): Promise<any> {
    try {
      if (sessionId) {
        // Get specific session memory
        return await this.getSessionMemory(agentId, sessionId);
      } else {
        // Get all memory for agent
        return await this.getAllAgentMemory(agentId);
      }
    } catch (error) {
      this.logger.error('Failed to get memory', {
        error: error.message,
        agentId,
        sessionId
      });
      throw error;
    }
  }

  private async getSessionMemory(agentId: string, sessionId: string): Promise<SessionMemory> {
    const shortTermKey = `${this.SHORT_TERM_PREFIX}${agentId}:${sessionId}`;
    const longTermKey = `${this.LONG_TERM_PREFIX}${agentId}:${sessionId}`;
    const sessionKey = `${this.SESSION_PREFIX}${agentId}:${sessionId}`;

    const [shortTermData, longTermData, sessionData] = await Promise.all([
      this.redis.get(shortTermKey),
      this.redis.get(longTermKey),
      this.redis.get(sessionKey)
    ]);

    const shortTerm: MemoryEntry[] = shortTermData ? JSON.parse(shortTermData) : [];
    const longTerm: MemoryEntry[] = longTermData ? JSON.parse(longTermData) : [];

    return {
      sessionId,
      shortTerm,
      longTerm,
      lastUpdated: sessionData || new Date().toISOString()
    };
  }

  private async getAllAgentMemory(agentId: string): Promise<any> {
    // Get all session keys for the agent
    const sessionKeys = await this.redis.keys(`${this.SESSION_PREFIX}${agentId}:*`);
    
    const sessions = await Promise.all(
      sessionKeys.map(async (key) => {
        const sessionId = key.split(':').pop();
        return await this.getSessionMemory(agentId, sessionId!);
      })
    );

    return {
      agentId,
      totalSessions: sessions.length,
      sessions
    };
  }

  async addToShortTermMemory(
    agentId: string,
    sessionId: string,
    content: string,
    metadata: any = {}
  ): Promise<void> {
    try {
      const entry: MemoryEntry = {
        type: 'short-term',
        content,
        metadata,
        timestamp: new Date().toISOString(),
        tokens: this.estimateTokens(content)
      };

      const key = `${this.SHORT_TERM_PREFIX}${agentId}:${sessionId}`;
      let memory: MemoryEntry[] = [];

      // Get existing memory
      const existingData = await this.redis.get(key);
      if (existingData) {
        memory = JSON.parse(existingData);
      }

      // Add new entry
      memory.push(entry);

      // Trim if over limit (keep last 20 entries)
      if (memory.length > 20) {
        memory = memory.slice(-20);
      }

      // Save back to Redis
      await this.redis.set(key, JSON.stringify(memory), 'EX', 3600); // 1 hour TTL

      // Update session timestamp
      await this.redis.set(
        `${this.SESSION_PREFIX}${agentId}:${sessionId}`,
        new Date().toISOString(),
        'EX',
        86400 // 24 hours
      );

      this.logger.debug('Added to short-term memory', {
        agentId,
        sessionId,
        contentLength: content.length,
        tokenCount: entry.tokens
      });
    } catch (error) {
      this.logger.error('Failed to add to short-term memory', {
        error: error.message,
        agentId,
        sessionId
      });
      throw error;
    }
  }

  async addToLongTermMemory(
    agentId: string,
    sessionId: string,
    content: string,
    metadata: any = {}
  ): Promise<void> {
    try {
      const entry: MemoryEntry = {
        type: 'long-term',
        content,
        metadata,
        timestamp: new Date().toISOString(),
        tokens: this.estimateTokens(content)
      };

      const key = `${this.LONG_TERM_PREFIX}${agentId}:${sessionId}`;
      let memory: MemoryEntry[] = [];

      // Get existing memory
      const existingData = await this.redis.get(key);
      if (existingData) {
        memory = JSON.parse(existingData);
      }

      // Add new entry
      memory.push(entry);

      // Trim if over limit (keep last 100 entries)
      if (memory.length > 100) {
        memory = memory.slice(-100);
      }

      // Save to Redis (longer TTL for long-term memory)
      await this.redis.set(key, JSON.stringify(memory), 'EX', 604800); // 7 days

      this.logger.debug('Added to long-term memory', {
        agentId,
        sessionId,
        contentLength: content.length,
        tokenCount: entry.tokens
      });
    } catch (error) {
      this.logger.error('Failed to add to long-term memory', {
        error: error.message,
        agentId,
        sessionId
      });
      throw error;
    }
  }

  async getRelevantMemory(
    agentId: string,
    sessionId: string,
    query: string,
    limit: number = 10
  ): Promise<MemoryEntry[]> {
    try {
      const sessionMemory = await this.getSessionMemory(agentId, sessionId);
      const allMemory = [...sessionMemory.shortTerm, ...sessionMemory.longTerm];

      // Simple relevance scoring based on keyword matching
      const queryWords = query.toLowerCase().split(/\s+/);
      const scoredMemory = allMemory.map(entry => {
        const content = entry.content.toLowerCase();
        const score = queryWords.reduce((acc, word) => {
          return acc + (content.includes(word) ? 1 : 0);
        }, 0);
        return { ...entry, relevanceScore: score };
      });

      // Sort by relevance and recency
      const relevant = scoredMemory
        .filter(entry => entry.relevanceScore > 0)
        .sort((a, b) => {
          if (a.relevanceScore !== b.relevanceScore) {
            return b.relevanceScore - a.relevanceScore;
          }
          return new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime();
        })
        .slice(0, limit)
        .map(({ relevanceScore, ...entry }) => entry); // Remove score from output

      return relevant;
    } catch (error) {
      this.logger.error('Failed to get relevant memory', {
        error: error.message,
        agentId,
        sessionId,
        query
      });
      throw error;
    }
  }

  async clearMemory(agentId: string, sessionId?: string): Promise<void> {
    try {
      if (sessionId) {
        // Clear specific session
        await Promise.all([
          this.redis.del(`${this.SHORT_TERM_PREFIX}${agentId}:${sessionId}`),
          this.redis.del(`${this.LONG_TERM_PREFIX}${agentId}:${sessionId}`),
          this.redis.del(`${this.SESSION_PREFIX}${agentId}:${sessionId}`)
        ]);
      } else {
        // Clear all memory for agent
        const keys = await this.redis.keys(`*${agentId}*`);
        if (keys.length > 0) {
          await this.redis.del(...keys);
        }
      }

      this.logger.info('Memory cleared', {
        agentId,
        sessionId
      });
    } catch (error) {
      this.logger.error('Failed to clear memory', {
        error: error.message,
        agentId,
        sessionId
      });
      throw error;
    }
  }

  async getMemoryStats(agentId: string): Promise<any> {
    try {
      const sessionKeys = await this.redis.keys(`${this.SESSION_PREFIX}${agentId}:*`);
      const shortTermKeys = await this.redis.keys(`${this.SHORT_TERM_PREFIX}${agentId}:*`);
      const longTermKeys = await this.redis.keys(`${this.LONG_TERM_PREFIX}${agentId}:*`);

      let totalShortTermTokens = 0;
      let totalLongTermTokens = 0;

      // Calculate token usage
      const shortTermData = await Promise.all(
        shortTermKeys.map(key => this.redis.get(key))
      );

      for (const data of shortTermData) {
        if (data) {
          const memory: MemoryEntry[] = JSON.parse(data);
          totalShortTermTokens += memory.reduce((sum, entry) => sum + entry.tokens, 0);
        }
      }

      const longTermData = await Promise.all(
        longTermKeys.map(key => this.redis.get(key))
      );

      for (const data of longTermData) {
        if (data) {
          const memory: MemoryEntry[] = JSON.parse(data);
          totalLongTermTokens += memory.reduce((sum, entry) => sum + entry.tokens, 0);
        }
      }

      return {
        agentId,
        totalSessions: sessionKeys.length,
        totalShortTermEntries: shortTermKeys.length,
        totalLongTermEntries: longTermKeys.length,
        totalShortTermTokens,
        totalLongTermTokens,
        totalTokens: totalShortTermTokens + totalLongTermTokens
      };
    } catch (error) {
      this.logger.error('Failed to get memory stats', {
        error: error.message,
        agentId
      });
      throw error;
    }
  }

  private estimateTokens(text: string): number {
    // Rough token estimation (1 token ≈ 4 characters for English text)
    return Math.ceil(text.length / 4);
  }

  // Periodic cleanup of expired memory
  async cleanupExpiredMemory(): Promise<void> {
    try {
      const now = new Date();
      const cutoff = new Date(now.getTime() - 24 * 60 * 60 * 1000); // 24 hours ago

      // Get all session keys
      const sessionKeys = await this.redis.keys(`${this.SESSION_PREFIX}*`);
      
      for (const key of sessionKeys) {
        const lastUpdated = await this.redis.get(key);
        if (lastUpdated && new Date(lastUpdated) < cutoff) {
          // Remove expired session
          const sessionId = key.split(':').pop();
          const agentId = key.split(':')[2];
          
          await Promise.all([
            this.redis.del(`${this.SHORT_TERM_PREFIX}${agentId}:${sessionId}`),
            this.redis.del(`${this.LONG_TERM_PREFIX}${agentId}:${sessionId}`),
            this.redis.del(key)
          ]);

          this.logger.debug('Cleaned up expired memory', {
            agentId,
            sessionId,
            lastUpdated
          });
        }
      }
    } catch (error) {
      this.logger.error('Failed to cleanup expired memory', {
        error: error.message
      });
    }
  }
}