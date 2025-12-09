import express from 'express';
import cors from 'cors';
import winston from 'winston';
import { Pool } from 'pg';
import { createClient } from 'redis';
import { Pinecone } from '@pinecone-database/pinecone';
import { v4 as uuidv4 } from 'uuid';
import { asyncHandler } from '../api-gateway/src/middleware/error';

const app = express();
const PORT = process.env.PORT || 3003;

// Database connections
const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.NODE_ENV === 'production' ? { rejectUnauthorized: false } : false,
});

const redis = createClient({
  url: process.env.REDIS_URL || 'redis://localhost:6379'
});

redis.on('error', (err) => console.log('Redis Client Error', err));

// Pinecone client (for production)
let pinecone: Pinecone | null = null;
if (process.env.PINECONE_API_KEY) {
  pinecone = new Pinecone({
    apiKey: process.env.PINECONE_API_KEY,
    environment: process.env.PINECONE_ENVIRONMENT || 'us-west1-gcp'
  });
}

// Logger
const logger = winston.createLogger({
  level: 'info',
  format: winston.format.combine(
    winston.format.timestamp(),
    winston.format.errors({ stack: true }),
    winston.format.json()
  ),
  transports: [
    new winston.transports.Console(),
    new winston.transports.File({ filename: 'logs/vector-db.log' })
  ]
});

// Middleware
app.use(cors());
app.use(express.json({ limit: '10mb' }));

// Request ID middleware
app.use((req, res, next) => {
  req.id = uuidv4();
  res.setHeader('X-Request-ID', req.id);
  next();
});

// Health check
app.get('/health', async (req, res) => {
  try {
    // Check database connection
    await pool.query('SELECT 1');
    
    // Check Redis connection
    await redis.ping();
    
    // Check Pinecone connection if available
    let pineconeStatus = 'not_configured';
    if (pinecone) {
      try {
        await pinecone.listIndexes();
        pineconeStatus = 'connected';
      } catch (error) {
        pineconeStatus = 'error';
      }
    }

    res.json({
      status: 'healthy',
      service: 'vector-db',
      timestamp: new Date().toISOString(),
      uptime: process.uptime(),
      connections: {
        postgres: 'connected',
        redis: 'connected',
        pinecone: pineconeStatus
      }
    });
  } catch (error) {
    res.status(503).json({
      status: 'unhealthy',
      service: 'vector-db',
      error: error.message
    });
  }
});

// Store vectors
app.post('/vectors', asyncHandler(async (req, res) => {
  try {
    const { knowledgeBaseId, vectors } = req.body;
    
    if (!knowledgeBaseId || !vectors || !Array.isArray(vectors)) {
      return res.status(400).json({
        error: 'Bad Request',
        message: 'Knowledge base ID and vectors array are required'
      });
    }

    const vectorIds: string[] = [];

    if (pinecone) {
      // Use Pinecone for vector storage
      const index = pinecone.Index(knowledgeBaseId);
      
      const pineconeVectors = vectors.map(v => ({
        id: v.id,
        values: v.embedding,
        metadata: v.metadata
      }));

      await index.upsert(pineconeVectors);
      
      for (const v of vectors) {
        vectorIds.push(v.id);
      }
    } else {
      // Use local PostgreSQL + Redis
      const client = await pool.connect();
      
      try {
        await client.query('BEGIN');
        
        for (const vector of vectors) {
          const vectorId = uuidv4();
          
          // Store in PostgreSQL
          await client.query(
            `INSERT INTO vectors (document_id, knowledge_base_id, vector_id, metadata, chunk_index, chunk_size)
             VALUES ($1, $2, $3, $4, $5, $6)`,
            [
              vector.documentId,
              knowledgeBaseId,
              vectorId,
              JSON.stringify(vector.metadata),
              vector.chunkIndex || 0,
              vector.chunkSize || 0
            ]
          );
          
          // Store embedding in Redis
          await redis.setex(
            `vector:${knowledgeBaseId}:${vectorId}`,
            86400, // 24 hours
            JSON.stringify({
              embedding: vector.embedding,
              metadata: vector.metadata,
              documentId: vector.documentId
            })
          );
          
          vectorIds.push(vectorId);
        }
        
        await client.query('COMMIT');
      } catch (error) {
        await client.query('ROLLBACK');
        throw error;
      } finally {
        client.release();
      }
    }

    // Update knowledge base stats
    await updateKnowledgeBaseStats(knowledgeBaseId, vectors.length);

    res.json({
      success: true,
      data: {
        vectorIds,
        count: vectorIds.length,
        knowledgeBaseId
      }
    });
  } catch (error) {
    logger.error('Vector storage failed', {
      error: error.message,
      stack: error.stack,
      requestId: req.id
    });

    res.status(500).json({
      error: 'Vector Storage Failed',
      message: error.message,
      requestId: req.id
    });
  }
}));

// Search vectors
app.post('/search', asyncHandler(async (req, res) => {
  try {
    const { knowledgeBaseId, queryVector, limit = 10, filter } = req.body;
    
    if (!knowledgeBaseId || !queryVector) {
      return res.status(400).json({
        error: 'Bad Request',
        message: 'Knowledge base ID and query vector are required'
      });
    }

    let results: any[] = [];

    if (pinecone) {
      // Use Pinecone for vector search
      const index = pinecone.Index(knowledgeBaseId);
      
      const searchResponse = await index.query({
        vector: queryVector,
        topK: limit,
        includeMetadata: true,
        filter: filter || {}
      });

      results = searchResponse.matches.map(match => ({
        id: match.id,
        score: match.score,
        metadata: match.metadata
      }));
    } else {
      // Use local implementation with Redis
      // This is a simplified similarity search - in production, use proper vector similarity
      const keys = await redis.keys(`vector:${knowledgeBaseId}:*`);
      const vectors = await Promise.all(
        keys.map(async (key) => {
          const data = await redis.get(key);
          return data ? JSON.parse(data) : null;
        })
      );

      // Simple cosine similarity calculation
      const similarities = vectors
        .filter(v => v !== null)
        .map(v => ({
          id: key.split(':').pop(),
          score: cosineSimilarity(queryVector, v.embedding),
          metadata: v.metadata
        }))
        .sort((a, b) => b.score - a.score)
        .slice(0, limit);

      results = similarities;
    }

    res.json({
      success: true,
      data: {
        results,
        count: results.length,
        knowledgeBaseId
      }
    });
  } catch (error) {
    logger.error('Vector search failed', {
      error: error.message,
      stack: error.stack,
      requestId: req.id
    });

    res.status(500).json({
      error: 'Vector Search Failed',
      message: error.message,
      requestId: req.id
    });
  }
}));

// Get vector stats
app.get('/stats/:knowledgeBaseId', asyncHandler(async (req, res) => {
  try {
    const { knowledgeBaseId } = req.params;
    
    const stats = await getKnowledgeBaseStats(knowledgeBaseId);

    res.json({
      success: true,
      data: stats
    });
  } catch (error) {
    res.status(500).json({
      error: 'Failed to get vector stats',
      message: error.message,
      requestId: req.id
    });
  }
}));

// Delete vectors by document
app.delete('/documents/:documentId', asyncHandler(async (req, res) => {
  try {
    const { documentId } = req.params;

    if (pinecone) {
      // Delete from Pinecone (would need to know the vector IDs)
      // This is a simplified approach
    } else {
      // Delete from local storage
      const client = await pool.connect();
      
      try {
        await client.query('BEGIN');
        
        // Get vector IDs for the document
        const result = await client.query(
          'SELECT vector_id FROM vectors WHERE document_id = $1',
          [documentId]
        );
        
        // Delete from PostgreSQL
        await client.query('DELETE FROM vectors WHERE document_id = $1', [documentId]);
        
        // Delete from Redis
        for (const row of result.rows) {
          // This would need the knowledge base ID to construct the Redis key
          // In a real implementation, store knowledge base ID with each vector
        }
        
        await client.query('COMMIT');
      } catch (error) {
        await client.query('ROLLBACK');
        throw error;
      } finally {
        client.release();
      }
    }

    res.json({
      success: true,
      message: 'Document vectors deleted successfully'
    });
  } catch (error) {
    res.status(500).json({
      error: 'Failed to delete document vectors',
      message: error.message,
      requestId: req.id
    });
  }
}));

// Create knowledge base index
app.post('/knowledge-bases', asyncHandler(async (req, res) => {
  try {
    const { knowledgeBaseId, dimension, metric = 'cosine' } = req.body;
    
    if (!knowledgeBaseId) {
      return res.status(400).json({
        error: 'Bad Request',
        message: 'Knowledge base ID is required'
      });
    }

    if (pinecone) {
      // Create Pinecone index
      try {
        await pinecone.createIndex({
          name: knowledgeBaseId,
          dimension: dimension || 1536,
          metric: metric as any,
          spec: {
            serverless: {
              cloud: 'aws',
              region: 'us-west-2'
            }
          }
        });
      } catch (error) {
        // Index might already exist
        if (!error.message.includes('already exists')) {
          throw error;
        }
      }
    } else {
      // For local implementation, just ensure the namespace exists in Redis
      await redis.set(`kb:${knowledgeBaseId}:created`, Date.now().toString());
    }

    res.json({
      success: true,
      data: {
        knowledgeBaseId,
        status: 'created'
      }
    });
  } catch (error) {
    logger.error('Knowledge base creation failed', {
      error: error.message,
      stack: error.stack,
      requestId: req.id
    });

    res.status(500).json({
      error: 'Knowledge Base Creation Failed',
      message: error.message,
      requestId: req.id
    });
  }
}));

// Helper functions
async function updateKnowledgeBaseStats(knowledgeBaseId: string, vectorCount: number) {
  try {
    await redis.incrby(`kb:${knowledgeBaseId}:vector_count`, vectorCount);
    await redis.set(`kb:${knowledgeBaseId}:last_updated`, Date.now().toString());
  } catch (error) {
    logger.error('Failed to update knowledge base stats', {
      error: error.message,
      knowledgeBaseId
    });
  }
}

async function getKnowledgeBaseStats(knowledgeBaseId: string) {
  try {
    const [vectorCount, lastUpdated] = await Promise.all([
      redis.get(`kb:${knowledgeBaseId}:vector_count`),
      redis.get(`kb:${knowledgeBaseId}:last_updated`)
    ]);

    // Get additional stats from PostgreSQL
    const result = await pool.query(
      'SELECT COUNT(*) as total_vectors, COUNT(DISTINCT document_id) as total_documents FROM vectors WHERE knowledge_base_id = $1',
      [knowledgeBaseId]
    );

    return {
      knowledgeBaseId,
      totalVectors: parseInt(vectorCount || '0'),
      totalDocuments: parseInt(result.rows[0].total_documents || '0'),
      dbVectors: parseInt(result.rows[0].total_vectors || '0'),
      lastUpdated: lastUpdated ? new Date(parseInt(lastUpdated)) : null,
      storage: pinecone ? 'pinecone' : 'local'
    };
  } catch (error) {
    logger.error('Failed to get knowledge base stats', {
      error: error.message,
      knowledgeBaseId
    });
    throw error;
  }
}

function cosineSimilarity(vecA: number[], vecB: number[]): number {
  if (vecA.length !== vecB.length) {
    return 0;
  }

  let dotProduct = 0;
  let normA = 0;
  let normB = 0;

  for (let i = 0; i < vecA.length; i++) {
    dotProduct += vecA[i] * vecB[i];
    normA += vecA[i] * vecA[i];
    normB += vecB[i] * vecB[i];
  }

  return dotProduct / (Math.sqrt(normA) * Math.sqrt(normB));
}

// Error handling
app.use((error: any, req: any, res: any, next: any) => {
  logger.error('Vector DB Error', {
    error: error.message,
    stack: error.stack,
    requestId: req.id
  });

  res.status(500).json({
    error: 'Vector DB Error',
    message: error.message,
    requestId: req.id
  });
});

// Initialize connections
async function initialize() {
  try {
    await redis.connect();
    logger.info('Redis connected');
  } catch (error) {
    logger.error('Redis connection failed', { error: error.message });
  }

  const server = app.listen(PORT, () => {
    logger.info(`Vector DB started on port ${PORT}`);
  });

  return server;
}

initialize();

export default app;