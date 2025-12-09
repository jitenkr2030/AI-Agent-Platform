import express from 'express';
import cors from 'cors';
import multer from 'multer';
import winston from 'winston';
import { v4 as uuidv4 } from 'uuid';
import { DocumentProcessor } from './services/document-processor';
import { EmbeddingService } from './services/embedding-service';
import { VectorStore } from './services/vector-store';
import { RetrievalEngine } from './services/retrieval-engine';
import { CitationGenerator } from './services/citation-generator';
import { asyncHandler } from '../api-gateway/src/middleware/error';

const app = express();
const PORT = process.env.PORT || 3002;

// Configure multer for file uploads
const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 10 * 1024 * 1024, // 10MB limit
  },
  fileFilter: (req, file, cb) => {
    const allowedTypes = ['text/plain', 'text/html', 'application/pdf', 'application/json'];
    if (allowedTypes.includes(file.mimetype)) {
      cb(null, true);
    } else {
      cb(new Error('Invalid file type'), false);
    }
  }
});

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
    new winston.transports.File({ filename: 'logs/rag-engine.log' })
  ]
});

// Initialize services
const documentProcessor = new DocumentProcessor(logger);
const embeddingService = new EmbeddingService(logger);
const vectorStore = new VectorStore(logger);
const retrievalEngine = new RetrievalEngine(vectorStore, logger);
const citationGenerator = new CitationGenerator(logger);

// Middleware
app.use(cors());
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true, limit: '10mb' }));

// Request ID middleware
app.use((req, res, next) => {
  req.id = uuidv4();
  res.setHeader('X-Request-ID', req.id);
  next();
});

// Health check
app.get('/health', (req, res) => {
  res.json({
    status: 'healthy',
    service: 'rag-engine',
    timestamp: new Date().toISOString(),
    uptime: process.uptime()
  });
});

// Ingest document
app.post('/ingest', upload.single('file'), asyncHandler(async (req, res) => {
  try {
    const { knowledgeBaseId, title, source, metadata, chunkingConfig } = req.body;
    
    if (!knowledgeBaseId || !req.file) {
      return res.status(400).json({
        error: 'Bad Request',
        message: 'Knowledge base ID and file are required'
      });
    }

    const documentId = uuidv4();
    const requestId = req.id;

    logger.info('Starting document ingestion', {
      requestId,
      documentId,
      knowledgeBaseId,
      title: title || req.file.originalname,
      fileSize: req.file.size,
      fileType: req.file.mimetype
    });

    // Process document
    const processedDoc = await documentProcessor.processDocument({
      id: documentId,
      content: req.file.buffer.toString(),
      contentType: getContentType(req.file.mimetype),
      title: title || req.file.originalname,
      source,
      metadata: metadata ? JSON.parse(metadata) : {},
      chunkingConfig: chunkingConfig ? JSON.parse(chunkingConfig) : {
        method: 'FIXED_SIZE',
        chunkSize: 1000,
        chunkOverlap: 200
      }
    });

    // Generate embeddings
    const embeddings = await embeddingService.generateEmbeddings(processedDoc.chunks);

    // Store in vector database
    const vectorIds = await vectorStore.storeVectors({
      documentId,
      knowledgeBaseId,
      chunks: processedDoc.chunks,
      embeddings
    });

    // Update document with vector IDs
    processedDoc.vectorIds = vectorIds;
    processedDoc.embeddingStatus = 'COMPLETED';

    logger.info('Document ingestion completed', {
      requestId,
      documentId,
      chunkCount: processedDoc.chunks.length,
      vectorCount: vectorIds.length
    });

    res.json({
      success: true,
      data: {
        documentId,
        chunkCount: processedDoc.chunks.length,
        vectorCount: vectorIds.length,
        status: 'completed'
      }
    });
  } catch (error) {
    logger.error('Document ingestion failed', {
      error: error.message,
      stack: error.stack,
      requestId: req.id
    });

    res.status(500).json({
      error: 'Document Ingestion Failed',
      message: error.message,
      requestId: req.id
    });
  }
}));

// Ingest text content
app.post('/ingest/text', asyncHandler(async (req, res) => {
  try {
    const { knowledgeBaseId, title, content, source, metadata, chunkingConfig } = req.body;
    
    if (!knowledgeBaseId || !content) {
      return res.status(400).json({
        error: 'Bad Request',
        message: 'Knowledge base ID and content are required'
      });
    }

    const documentId = uuidv4();
    const requestId = req.id;

    logger.info('Starting text ingestion', {
      requestId,
      documentId,
      knowledgeBaseId,
      title: title || 'Untitled',
      contentLength: content.length
    });

    // Process document
    const processedDoc = await documentProcessor.processDocument({
      id: documentId,
      content,
      contentType: 'TEXT',
      title: title || 'Untitled',
      source: source || 'direct_input',
      metadata: metadata || {},
      chunkingConfig: chunkingConfig || {
        method: 'FIXED_SIZE',
        chunkSize: 1000,
        chunkOverlap: 200
      }
    });

    // Generate embeddings
    const embeddings = await embeddingService.generateEmbeddings(processedDoc.chunks);

    // Store in vector database
    const vectorIds = await vectorStore.storeVectors({
      documentId,
      knowledgeBaseId,
      chunks: processedDoc.chunks,
      embeddings
    });

    processedDoc.vectorIds = vectorIds;
    processedDoc.embeddingStatus = 'COMPLETED';

    logger.info('Text ingestion completed', {
      requestId,
      documentId,
      chunkCount: processedDoc.chunks.length,
      vectorCount: vectorIds.length
    });

    res.json({
      success: true,
      data: {
        documentId,
        chunkCount: processedDoc.chunks.length,
        vectorCount: vectorIds.length,
        status: 'completed'
      }
    });
  } catch (error) {
    logger.error('Text ingestion failed', {
      error: error.message,
      stack: error.stack,
      requestId: req.id
    });

    res.status(500).json({
      error: 'Text Ingestion Failed',
      message: error.message,
      requestId: req.id
    });
  }
}));

// Retrieve relevant content
app.post('/retrieve', asyncHandler(async (req, res) => {
  try {
    const { knowledgeBaseId, query, limit = 10, filter } = req.body;
    
    if (!knowledgeBaseId || !query) {
      return res.status(400).json({
        error: 'Bad Request',
        message: 'Knowledge base ID and query are required'
      });
    }

    const requestId = req.id;

    logger.info('Retrieving relevant content', {
      requestId,
      knowledgeBaseId,
      query: query.substring(0, 100),
      limit
    });

    // Retrieve relevant chunks
    const results = await retrievalEngine.retrieve({
      knowledgeBaseId,
      query,
      limit,
      filter
    });

    logger.info('Content retrieval completed', {
      requestId,
      resultCount: results.length
    });

    res.json({
      success: true,
      data: results
    });
  } catch (error) {
    logger.error('Content retrieval failed', {
      error: error.message,
      stack: error.stack,
      requestId: req.id
    });

    res.status(500).json({
      error: 'Content Retrieval Failed',
      message: error.message,
      requestId: req.id
    });
  }
}));

// Generate response with citations
app.post('/generate', asyncHandler(async (req, res) => {
  try {
    const { knowledgeBaseId, query, context, modelConfig } = req.body;
    
    if (!knowledgeBaseId || !query) {
      return res.status(400).json({
        error: 'Bad Request',
        message: 'Knowledge base ID and query are required'
      });
    }

    const requestId = req.id;

    logger.info('Generating RAG response', {
      requestId,
      knowledgeBaseId,
      query: query.substring(0, 100)
    });

    // Retrieve relevant content
    const retrievedContent = await retrievalEngine.retrieve({
      knowledgeBaseId,
      query,
      limit: 10
    });

    if (retrievedContent.length === 0) {
      return res.json({
        success: true,
        data: {
          response: 'No relevant information found in the knowledge base.',
          citations: [],
          confidence: 0
        }
      });
    }

    // Generate citations
    const citations = citationGenerator.generateCitations(retrievedContent);

    // Build context for LLM
    const contextText = retrievedContent
      .map((chunk, index) => `[${index + 1}] ${chunk.content}`)
      .join('\n\n');

    // In a real implementation, this would call the LLM
    // For now, return a mock response
    const response = `Based on the available information:\n\n${contextText}\n\nTherefore, ${query.toLowerCase().startsWith('what') ? 'the answer is' : 'I can tell you that'} this relates to the content found in the knowledge base.`;

    logger.info('RAG response generated', {
      requestId,
      citationCount: citations.length,
      responseLength: response.length
    });

    res.json({
      success: true,
      data: {
        response,
        citations,
        confidence: Math.min(0.9, retrievedContent.length * 0.15), // Simple confidence scoring
        retrievedChunks: retrievedContent.length
      }
    });
  } catch (error) {
    logger.error('RAG generation failed', {
      error: error.message,
      stack: error.stack,
      requestId: req.id
    });

    res.status(500).json({
      error: 'RAG Generation Failed',
      message: error.message,
      requestId: req.id
    });
  }
}));

// Get document status
app.get('/documents/:documentId/status', asyncHandler(async (req, res) => {
  try {
    const { documentId } = req.params;
    
    // In a real implementation, check document status in database
    const status = {
      documentId,
      status: 'COMPLETED',
      chunksProcessed: 10,
      vectorsStored: 10,
      lastUpdated: new Date().toISOString()
    };

    res.json({
      success: true,
      data: status
    });
  } catch (error) {
    res.status(500).json({
      error: 'Failed to get document status',
      message: error.message,
      requestId: req.id
    });
  }
}));

// Get knowledge base stats
app.get('/knowledge-bases/:knowledgeBaseId/stats', asyncHandler(async (req, res) => {
  try {
    const { knowledgeBaseId } = req.params;
    
    // Get stats from vector store
    const stats = await vectorStore.getStats(knowledgeBaseId);

    res.json({
      success: true,
      data: stats
    });
  } catch (error) {
    res.status(500).json({
      error: 'Failed to get knowledge base stats',
      message: error.message,
      requestId: req.id
    });
  }
}));

// Delete document
app.delete('/documents/:documentId', asyncHandler(async (req, res) => {
  try {
    const { documentId } = req.params;
    
    // Delete from vector store
    await vectorStore.deleteDocument(documentId);

    res.json({
      success: true,
      message: 'Document deleted successfully'
    });
  } catch (error) {
    res.status(500).json({
      error: 'Failed to delete document',
      message: error.message,
      requestId: req.id
    });
  }
}));

function getContentType(mimeType: string): 'TEXT' | 'HTML' | 'PDF' | 'MARKDOWN' | 'JSON' {
  switch (mimeType) {
    case 'text/plain':
      return 'TEXT';
    case 'text/html':
      return 'HTML';
    case 'application/pdf':
      return 'PDF';
    case 'application/json':
      return 'JSON';
    default:
      return 'TEXT';
  }
}

// Error handling
app.use((error: any, req: any, res: any, next: any) => {
  logger.error('RAG Engine Error', {
    error: error.message,
    stack: error.stack,
    requestId: req.id
  });

  res.status(500).json({
    error: 'RAG Engine Error',
    message: error.message,
    requestId: req.id
  });
});

const server = app.listen(PORT, () => {
  logger.info(`RAG Engine started on port ${PORT}`);
});

export default app;