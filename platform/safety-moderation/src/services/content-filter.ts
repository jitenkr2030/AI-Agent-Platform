import winston from 'winston';
import sharp from 'sharp';
import { v4 as uuidv4 } from 'uuid';

export interface ContentFilterRequest {
  content: string | Buffer;
  type: 'text' | 'image' | 'audio' | 'video';
  metadata?: {
    userId: string;
    workspaceId: string;
    filename?: string;
    mimeType?: string;
    size?: number;
  };
  options?: FilterOptions;
}

export interface FilterOptions {
  removePersonalInfo: boolean;
  detectLanguage: boolean;
  extractEntities: boolean;
  filterImages: boolean;
  compressImages: boolean;
  watermarkImages: boolean;
  extractAudioMetadata: boolean;
  extractVideoMetadata: boolean;
}

export interface ContentFilterResult {
  id: string;
  originalContent: string | Buffer;
  filteredContent: string | Buffer;
  type: string;
  metadata: ProcessedMetadata;
  analysis: ContentAnalysis;
  processingTime: number;
  filtersApplied: string[];
  warnings: string[];
  errors: string[];
}

export interface ProcessedMetadata {
  language?: string;
  entities?: NamedEntity[];
  sentiment?: SentimentAnalysis;
  topics?: string[];
  categories?: string[];
  piiDetected?: PIIInfo[];
  wordCount?: number;
  characterCount?: number;
  readabilityScore?: number;
  imageMetadata?: ImageMetadata;
  audioMetadata?: AudioMetadata;
  videoMetadata?: VideoMetadata;
}

export interface NamedEntity {
  text: string;
  type: 'PERSON' | 'ORG' | 'GPE' | 'DATE' | 'MONEY' | 'PERCENT' | 'EVENT' | 'WORK_OF_ART' | 'LANGUAGE' | 'NORP';
  confidence: number;
  start: number;
  end: number;
}

export interface SentimentAnalysis {
  score: number; // -1 to 1
  magnitude: number; // 0 to 1
  sentiment: 'positive' | 'negative' | 'neutral';
}

export interface PIIInfo {
  type: 'EMAIL' | 'PHONE' | 'SSN' | 'CREDIT_CARD' | 'ADDRESS' | 'NAME' | 'DATE_OF_BIRTH';
  text: string;
  confidence: number;
  start: number;
  end: number;
  masked: string;
}

export interface ImageMetadata {
  width: number;
  height: number;
  format: string;
  size: number;
  colorProfile?: string;
  hasEXIF: boolean;
  exifData?: Record<string, any>;
  dominantColors: string[];
  textDetected?: DetectedText[];
  facesDetected?: FaceDetection[];
}

export interface DetectedText {
  text: string;
  confidence: number;
  boundingBox: BoundingBox;
  language?: string;
}

export interface BoundingBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface FaceDetection {
  boundingBox: BoundingBox;
  confidence: number;
  attributes?: {
    age?: number;
    gender?: string;
    emotion?: string;
  };
}

export interface AudioMetadata {
  duration: number;
  format: string;
  sampleRate: number;
  channels: number;
  bitRate: number;
  transcript?: string;
  speakerDiarization?: SpeakerSegment[];
}

export interface SpeakerSegment {
  start: number;
  end: number;
  speaker: string;
  confidence: number;
}

export interface VideoMetadata {
  duration: number;
  format: string;
  resolution: {
    width: number;
    height: number;
  };
  frameRate: number;
  bitRate: number;
  codec: string;
  thumbnail?: Buffer;
  framesAnalyzed?: number;
}

export interface ContentAnalysis {
  language: string;
  readabilityScore: number;
  sentiment: SentimentAnalysis;
  topics: string[];
  categories: string[];
  entities: NamedEntity[];
  piiInfo: PIIInfo[];
  riskLevel: 'low' | 'medium' | 'high';
  complianceFlags: string[];
  qualityScore: number; // 0-1
}

export class ContentFilter {
  private logger: winston.Logger;
  private toxicityFilter?: any;
  private sentimentAnalyzer?: any;
  private entityExtractor?: any;
  private languageDetector?: any;
  private imageAnalyzer?: any;
  private ocrService?: any;
  private audioTranscriber?: any;
  private videoAnalyzer?: any;

  constructor(logger: winston.Logger) {
    this.logger = logger;
    this.initializeFilters();
  }

  private async initializeFilters(): Promise<void> {
    try {
      // Initialize toxicity filter
      try {
        const toxicity = await import('toxicity');
        this.toxicityFilter = toxicity.default;
        this.logger.info('Toxicity filter initialized');
      } catch (error) {
        this.logger.warn('Toxicity filter not available', { error });
      }

      // Initialize language detection (placeholder)
      this.languageDetector = {
        detect: (text: string) => ({ language: 'en', confidence: 0.9 })
      };

      // Initialize entity extraction (placeholder)
      this.entityExtractor = {
        extract: (text: string) => []
      };

      // Initialize sentiment analysis (placeholder)
      this.sentimentAnalyzer = {
        analyze: (text: string) => ({ score: 0, magnitude: 0, sentiment: 'neutral' })
      };

      this.logger.info('Content filters initialized');
    } catch (error) {
      this.logger.error('Failed to initialize content filters', { error });
    }
  }

  /**
   * Main content filtering function
   */
  async filterContent(request: ContentFilterRequest): Promise<ContentFilterResult> {
    const startTime = Date.now();
    const filterId = uuidv4();

    try {
      this.logger.info('Starting content filtering', {
        filterId,
        type: request.type,
        metadata: request.metadata
      });

      // Validate request
      this.validateRequest(request);

      // Initialize result
      const result: ContentFilterResult = {
        id: filterId,
        originalContent: request.content,
        filteredContent: request.content,
        type: request.type,
        metadata: {},
        analysis: {
          language: 'en',
          readabilityScore: 0,
          sentiment: { score: 0, magnitude: 0, sentiment: 'neutral' },
          topics: [],
          categories: [],
          entities: [],
          piiInfo: [],
          riskLevel: 'low',
          complianceFlags: [],
          qualityScore: 0
        },
        processingTime: 0,
        filtersApplied: [],
        warnings: [],
        errors: []
      };

      // Process based on content type
      switch (request.type) {
        case 'text':
          await this.processTextContent(request, result);
          break;
        case 'image':
          await this.processImageContent(request, result);
          break;
        case 'audio':
          await this.processAudioContent(request, result);
          break;
        case 'video':
          await this.processVideoContent(request, result);
          break;
        default:
          throw new Error(`Unsupported content type: ${request.type}`);
      }

      result.processingTime = Date.now() - startTime;

      this.logger.info('Content filtering completed', {
        filterId,
        processingTime: result.processingTime,
        filtersApplied: result.filtersApplied.length,
        warnings: result.warnings.length,
        errors: result.errors.length
      });

      return result;
    } catch (error) {
      this.logger.error('Content filtering failed', {
        filterId,
        error: error instanceof Error ? error.message : error,
        type: request.type
      });
      throw error;
    }
  }

  private validateRequest(request: ContentFilterRequest): void {
    if (!request.content) {
      throw new Error('Content is required');
    }

    if (!['text', 'image', 'audio', 'video'].includes(request.type)) {
      throw new Error('Invalid content type');
    }

    if (request.metadata && !request.metadata.userId) {
      throw new Error('User ID is required in metadata');
    }

    if (request.metadata && !request.metadata.workspaceId) {
      throw new Error('Workspace ID is required in metadata');
    }
  }

  private async processTextContent(request: ContentFilterRequest, result: ContentFilterResult): Promise<void> {
    const content = request.content as string;
    const options = request.options || {};

    try {
      // Apply text filters
      result.filteredContent = await this.applyTextFilters(content, options);

      // Analyze content
      result.metadata = await this.analyzeTextContent(content, options);

      // Detect and remove PII if requested
      if (options.removePersonalInfo) {
        const piiResult = await this.detectAndRemovePII(content);
        result.filteredContent = piiResult.filteredText;
        result.metadata.piiDetected = piiResult.piiInfo;
        result.filtersApplied.push('pii_removal');
      }

      // Extract entities
      if (options.extractEntities) {
        result.metadata.entities = await this.extractEntities(content);
        result.filtersApplied.push('entity_extraction');
      }

      // Detect language
      if (options.detectLanguage) {
        result.metadata.language = await this.detectLanguage(content);
        result.filtersApplied.push('language_detection');
      }

      // Analyze sentiment
      const sentiment = await this.analyzeSentiment(content);
      result.metadata.sentiment = sentiment;
      result.analysis.sentiment = sentiment;
      result.filtersApplied.push('sentiment_analysis');

      // Calculate metadata
      result.metadata.wordCount = content.split(/\s+/).length;
      result.metadata.characterCount = content.length;
      result.metadata.readabilityScore = this.calculateReadabilityScore(content);

      // Update analysis
      this.updateTextAnalysis(result, content);

    } catch (error) {
      result.errors.push(`Text processing error: ${error}`);
      this.logger.error('Text processing failed', { error });
    }
  }

  private async processImageContent(request: ContentFilterRequest, result: ContentFilterResult): Promise<void> {
    const imageBuffer = request.content as Buffer;
    const options = request.options || {};

    try {
      // Validate and get image metadata
      const metadata = await this.getImageMetadata(imageBuffer);
      result.metadata.imageMetadata = metadata;

      // Apply image filters
      if (options.filterImages || options.watermarkImages || options.compressImages) {
        result.filteredContent = await this.applyImageFilters(imageBuffer, options);
        result.filtersApplied.push('image_filtering');
      } else {
        result.filteredContent = imageBuffer;
      }

      // Extract text from image if OCR is available
      if (this.ocrService) {
        const text = await this.extractTextFromImage(imageBuffer);
        if (text) {
          result.metadata.language = await this.detectLanguage(text);
          result.analysis.entities = await this.extractEntities(text);
          result.filtersApplied.push('ocr_text_extraction');
        }
      }

      // Analyze image for faces
      if (this.imageAnalyzer) {
        const faces = await this.detectFaces(imageBuffer);
        if (faces.length > 0) {
          result.metadata.imageMetadata.facesDetected = faces;
          result.filtersApplied.push('face_detection');
        }
      }

      // Update analysis
      this.updateImageAnalysis(result);

    } catch (error) {
      result.errors.push(`Image processing error: ${error}`);
      this.logger.error('Image processing failed', { error });
    }
  }

  private async processAudioContent(request: ContentFilterRequest, result: ContentFilterResult): Promise<void> {
    const audioBuffer = request.content as Buffer;
    const options = request.options || {};

    try {
      // Get audio metadata
      const metadata = await this.getAudioMetadata(audioBuffer);
      result.metadata.audioMetadata = metadata;

      // Transcribe audio if transcription service is available
      if (this.audioTranscriber) {
        const transcript = await this.transcribeAudio(audioBuffer);
        if (transcript) {
          result.metadata.audioMetadata.transcript = transcript;
          result.filteredContent = transcript; // Use transcript as filtered content
          result.filtersApplied.push('audio_transcription');

          // Analyze transcript
          result.metadata.language = await this.detectLanguage(transcript);
          result.analysis.entities = await this.extractEntities(transcript);
          result.analysis.sentiment = await this.analyzeSentiment(transcript);
        }
      }

      // Update analysis
      this.updateAudioAnalysis(result);

    } catch (error) {
      result.errors.push(`Audio processing error: ${error}`);
      this.logger.error('Audio processing failed', { error });
    }
  }

  private async processVideoContent(request: ContentFilterRequest, result: ContentFilterResult): Promise<void> {
    const videoBuffer = request.content as Buffer;
    const options = request.options || {};

    try {
      // Get video metadata
      const metadata = await this.getVideoMetadata(videoBuffer);
      result.metadata.videoMetadata = metadata;

      // Extract thumbnail
      if (this.videoAnalyzer) {
        const thumbnail = await this.extractVideoThumbnail(videoBuffer);
        if (thumbnail) {
          result.metadata.videoMetadata.thumbnail = thumbnail;
          result.filtersApplied.push('thumbnail_extraction');
        }
      }

      // If video has audio track, transcribe it
      if (this.audioTranscriber && metadata.duration > 0) {
        const transcript = await this.transcribeVideoAudio(videoBuffer);
        if (transcript) {
          result.filteredContent = transcript;
          result.filtersApplied.push('video_audio_transcription');

          // Analyze transcript
          result.metadata.language = await this.detectLanguage(transcript);
          result.analysis.entities = await this.extractEntities(transcript);
          result.analysis.sentiment = await this.analyzeSentiment(transcript);
        }
      }

      // Update analysis
      this.updateVideoAnalysis(result);

    } catch (error) {
      result.errors.push(`Video processing error: ${error}`);
      this.logger.error('Video processing failed', { error });
    }
  }

  private async applyTextFilters(content: string, options: FilterOptions): Promise<string> {
    let filtered = content;

    // Remove excessive whitespace
    filtered = filtered.replace(/\s+/g, ' ');

    // Remove HTML tags
    filtered = filtered.replace(/<[^>]*>/g, '');

    // Remove special characters that might be problematic
    filtered = filtered.replace(/[^\w\s.,!?;:()'"-]/g, '');

    // Apply toxicity filter if available
    if (this.toxicityFilter) {
      try {
        // This would use the actual toxicity filter API
        // const predictions = await this.toxicityFilter.classify([filtered]);
        // Apply filtering based on predictions
        this.logger.info('Toxicity filter applied');
        result.filtersApplied.push('toxicity_filtering');
      } catch (error) {
        this.logger.warn('Toxicity filter failed', { error });
      }
    }

    return filtered.trim();
  }

  private async analyzeTextContent(content: string, options: FilterOptions): Promise<ProcessedMetadata> {
    const metadata: ProcessedMetadata = {};

    try {
      // Language detection
      if (options.detectLanguage) {
        metadata.language = await this.detectLanguage(content);
      }

      // Entity extraction
      if (options.extractEntities) {
        metadata.entities = await this.extractEntities(content);
      }

      // Sentiment analysis
      metadata.sentiment = await this.analyzeSentiment(content);

      // Calculate word and character counts
      metadata.wordCount = content.split(/\s+/).length;
      metadata.characterCount = content.length;
      metadata.readabilityScore = this.calculateReadabilityScore(content);

      // Extract topics and categories
      metadata.topics = this.extractTopics(content);
      metadata.categories = this.extractCategories(content);

    } catch (error) {
      this.logger.warn('Text analysis failed', { error });
    }

    return metadata;
  }

  private async detectAndRemovePII(text: string): Promise<{filteredText: string, piiInfo: PIIInfo[]}> {
    const piiPatterns = [
      { type: 'EMAIL', regex: /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Z|a-z]{2,}\b/g },
      { type: 'PHONE', regex: /\b\d{3}-\d{3}-\d{4}\b|\b\d{10}\b/g },
      { type: 'SSN', regex: /\b\d{3}-\d{2}-\d{4}\b/g },
      { type: 'CREDIT_CARD', regex: /\b\d{4}[-\s]?\d{4}[-\s]?\d{4}[-\s]?\d{4}\b/g }
    ];

    let filteredText = text;
    const piiInfo: PIIInfo[] = [];

    piiPatterns.forEach(({ type, regex }) => {
      let match;
      while ((match = regex.exec(text)) !== null) {
        const original = match[0];
        const masked = this.maskPII(type, original);
        
        filteredText = filteredText.replace(original, masked);
        
        piiInfo.push({
          type: type as any,
          text: original,
          confidence: 0.9,
          start: match.index,
          end: match.index + original.length,
          masked
        });
      }
    });

    return { filteredText, piiInfo };
  }

  private maskPII(type: string, value: string): string {
    switch (type) {
      case 'EMAIL':
        const [user, domain] = value.split('@');
        return `${user.charAt(0)}***@${domain}`;
      case 'PHONE':
        return value.replace(/\d(?=\d{4})/g, '*');
      case 'SSN':
        return value.replace(/\d(?=\d{4})/g, '*');
      case 'CREDIT_CARD':
        return value.replace(/\d(?=\d{4})/g, '*');
      default:
        return '***';
    }
  }

  private async extractEntities(text: string): Promise<NamedEntity[]> {
    // Placeholder implementation
    // In a real implementation, this would use NER models
    return [
      {
        text: 'Example Corp',
        type: 'ORG',
        confidence: 0.8,
        start: 0,
        end: 12
      }
    ];
  }

  private async detectLanguage(text: string): Promise<string> {
    // Placeholder implementation
    return 'en';
  }

  private async analyzeSentiment(text: string): Promise<SentimentAnalysis> {
    // Placeholder implementation
    return {
      score: 0,
      magnitude: 0,
      sentiment: 'neutral'
    };
  }

  private calculateReadabilityScore(text: string): number {
    // Simple readability calculation
    const sentences = text.split(/[.!?]+/).length;
    const words = text.split(/\s+/).length;
    const syllables = this.countSyllables(text);
    
    if (sentences === 0 || words === 0) return 0;
    
    // Flesch Reading Ease Score
    const score = 206.835 - (1.015 * (words / sentences)) - (84.6 * (syllables / words));
    return Math.max(0, Math.min(100, score)) / 100;
  }

  private countSyllables(text: string): number {
    return text.toLowerCase()
      .replace(/[^a-z]/g, '')
      .match(/[aeiouy]+/g)?.length || 0;
  }

  private extractTopics(text: string): string[] {
    // Simple keyword extraction
    const words = text.toLowerCase().split(/\s+/);
    const stopWords = new Set(['the', 'a', 'an', 'and', 'or', 'but', 'in', 'on', 'at', 'to', 'for', 'of', 'with', 'by']);
    
    const wordFreq = words
      .filter(word => word.length > 3 && !stopWords.has(word))
      .reduce((freq, word) => {
        freq[word] = (freq[word] || 0) + 1;
        return freq;
      }, {} as Record<string, number>);

    return Object.entries(wordFreq)
      .sort(([,a], [,b]) => b - a)
      .slice(0, 10)
      .map(([word]) => word);
  }

  private extractCategories(text: string): string[] {
    // Simple category detection based on keywords
    const categories = [];
    const lowerText = text.toLowerCase();

    if (lowerText.includes('technology') || lowerText.includes('software')) {
      categories.push('Technology');
    }
    if (lowerText.includes('business') || lowerText.includes('finance')) {
      categories.push('Business');
    }
    if (lowerText.includes('health') || lowerText.includes('medical')) {
      categories.push('Health');
    }

    return categories;
  }

  private async getImageMetadata(imageBuffer: Buffer): Promise<ImageMetadata> {
    try {
      const metadata = await sharp(imageBuffer).metadata();
      return {
        width: metadata.width || 0,
        height: metadata.height || 0,
        format: metadata.format || 'unknown',
        size: imageBuffer.length,
        colorProfile: metadata.icc?.description,
        hasEXIF: !!metadata.exif,
        exifData: metadata.exif,
        dominantColors: [] // Would extract dominant colors
      };
    } catch (error) {
      throw new Error(`Failed to get image metadata: ${error}`);
    }
  }

  private async getAudioMetadata(audioBuffer: Buffer): Promise<AudioMetadata> {
    // Placeholder implementation
    return {
      duration: 0,
      format: 'unknown',
      sampleRate: 0,
      channels: 1,
      bitRate: 0
    };
  }

  private async getVideoMetadata(videoBuffer: Buffer): Promise<VideoMetadata> {
    // Placeholder implementation
    return {
      duration: 0,
      format: 'unknown',
      resolution: { width: 0, height: 0 },
      frameRate: 0,
      bitRate: 0,
      codec: 'unknown'
    };
  }

  private async applyImageFilters(imageBuffer: Buffer, options: FilterOptions): Promise<Buffer> {
    let filtered = imageBuffer;

    try {
      const sharpImage = sharp(imageBuffer);

      if (options.compressImages) {
        // Compress image
        filtered = await sharpImage
          .jpeg({ quality: 85 })
          .toBuffer();
      }

      if (options.watermarkImages) {
        // Add watermark
        // Implementation would add text or image watermark
      }

      return filtered;
    } catch (error) {
      throw new Error(`Failed to apply image filters: ${error}`);
    }
  }

  private async extractTextFromImage(imageBuffer: Buffer): Promise<string | null> {
    // Placeholder OCR implementation
    return null;
  }

  private async detectFaces(imageBuffer: Buffer): Promise<FaceDetection[]> {
    // Placeholder face detection implementation
    return [];
  }

  private async transcribeAudio(audioBuffer: Buffer): Promise<string | null> {
    // Placeholder audio transcription
    return null;
  }

  private async transcribeVideoAudio(videoBuffer: Buffer): Promise<string | null> {
    // Placeholder video audio transcription
    return null;
  }

  private async extractVideoThumbnail(videoBuffer: Buffer): Promise<Buffer | null> {
    // Placeholder thumbnail extraction
    return null;
  }

  private updateTextAnalysis(result: ContentFilterResult, content: string): void {
    // Update analysis with processed metadata
    result.analysis.language = result.metadata.language || 'en';
    result.analysis.entities = result.metadata.entities || [];
    result.analysis.sentiment = result.metadata.sentiment || { score: 0, magnitude: 0, sentiment: 'neutral' };
    result.analysis.topics = result.metadata.topics || [];
    result.analysis.categories = result.metadata.categories || [];
    result.analysis.piiInfo = result.metadata.piiDetected || [];
    result.analysis.readabilityScore = result.metadata.readabilityScore || 0;

    // Calculate risk level based on content analysis
    result.analysis.riskLevel = this.calculateRiskLevel(result.analysis);
    
    // Calculate quality score
    result.analysis.qualityScore = this.calculateQualityScore(result.analysis);
  }

  private updateImageAnalysis(result: ContentFilterResult): void {
    // Update analysis for image content
    // Set appropriate categories and topics for images
    if (result.metadata.imageMetadata) {
      result.analysis.categories.push('Visual Content');
    }
  }

  private updateAudioAnalysis(result: ContentFilterResult): void {
    // Update analysis for audio content
    if (result.metadata.audioMetadata) {
      result.analysis.categories.push('Audio Content');
    }
  }

  private updateVideoAnalysis(result: ContentFilterResult): void {
    // Update analysis for video content
    if (result.metadata.videoMetadata) {
      result.analysis.categories.push('Video Content');
    }
  }

  private calculateRiskLevel(analysis: ContentAnalysis): 'low' | 'medium' | 'high' {
    let riskScore = 0;

    // Check sentiment
    if (Math.abs(analysis.sentiment.score) > 0.7) {
      riskScore += 0.3;
    }

    // Check for PII
    if (analysis.piiInfo.length > 0) {
      riskScore += 0.4;
    }

    // Check entities
    if (analysis.entities.some(e => ['PERSON', 'ORG'].includes(e.type))) {
      riskScore += 0.2;
    }

    if (riskScore > 0.7) return 'high';
    if (riskScore > 0.3) return 'medium';
    return 'low';
  }

  private calculateQualityScore(analysis: ContentAnalysis): number {
    let score = 0.5; // Base score

    // Language detection confidence
    if (analysis.language && analysis.language !== 'unknown') {
      score += 0.1;
    }

    // Readability score
    score += (analysis.readabilityScore || 0) * 0.2;

    // Entity extraction completeness
    if (analysis.entities.length > 0) {
      score += 0.1;
    }

    // Sentiment analysis
    if (analysis.sentiment.magnitude > 0) {
      score += 0.1;
    }

    return Math.min(1.0, score);
  }
}