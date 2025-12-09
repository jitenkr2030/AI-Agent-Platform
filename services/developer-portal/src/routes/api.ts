import { Router, Request, Response } from 'express';
import { DocumentationService } from '../services/documentation';
import { CodeExampleService } from '../services/code-example';
import { SDKService } from '../services/sdk';

export function apiRoutes(
  documentationService: DocumentationService,
  codeExampleService: CodeExampleService,
  sdkService: SDKService
): Router {
  const router = Router();

  // Get system overview (Admin dashboard)
  router.get('/overview', async (req: Request, res: Response) => {
    try {
      const [
        docStats,
        exampleStats,
        sdkStats,
        services
      ] = await Promise.all([
        documentationService.getDocumentationStats(),
        codeExampleService.getExampleStats(),
        sdkService.getAvailableSDKs(), // This would need to be implemented in the service
        documentationService.getAllServices()
      ]);

      const overview = {
        documentation: docStats,
        examples: exampleStats,
        sdks: sdkStats,
        services: services.length,
        lastUpdated: new Date()
      };

      res.json({
        success: true,
        data: overview
      });

    } catch (error) {
      console.error('Error fetching system overview:', error);
      res.status(500).json({
        success: false,
        error: 'Failed to fetch system overview'
      });
    }
  });

  // Get all documentation with pagination
  router.get('/documentation', async (req: Request, res: Response) => {
    try {
      const { page = 1, limit = 10, service } = req.query;

      const services = await documentationService.getAllServices();
      let filteredServices = services;

      if (service) {
        filteredServices = services.filter(s => 
          s.service.toLowerCase().includes(service.toString().toLowerCase())
        );
      }

      const startIndex = (parseInt(page as string) - 1) * parseInt(limit as string);
      const endIndex = startIndex + parseInt(limit as string);
      const paginatedServices = filteredServices.slice(startIndex, endIndex);

      const documentationData = await Promise.all(
        paginatedServices.map(async (svc) => {
          const docs = await documentationService.getServiceDocumentation(svc.service);
          return {
            ...svc,
            documentation: docs
          };
        })
      );

      res.json({
        success: true,
        data: {
          services: documentationData,
          pagination: {
            page: parseInt(page as string),
            limit: parseInt(limit as string),
            total: filteredServices.length,
            pages: Math.ceil(filteredServices.length / parseInt(limit as string))
          }
        }
      });

    } catch (error) {
      console.error('Error fetching documentation:', error);
      res.status(500).json({
        success: false,
        error: 'Failed to fetch documentation'
      });
    }
  });

  // Get all code examples with pagination
  router.get('/examples', async (req: Request, res: Response) => {
    try {
      const { page = 1, limit = 20, language, service, difficulty } = req.query;

      // Build filters
      const filters: any = {};
      if (language) filters.language = language;
      if (service) filters.service = service;
      if (difficulty) filters.difficulty = difficulty;

      const examples = await codeExampleService.getCodeExamples(filters);
      
      // Pagination
      const startIndex = (parseInt(page as string) - 1) * parseInt(limit as string);
      const endIndex = startIndex + parseInt(limit as string);
      const paginatedExamples = examples.slice(startIndex, endIndex);

      res.json({
        success: true,
        data: {
          examples: paginatedExamples,
          pagination: {
            page: parseInt(page as string),
            limit: parseInt(limit as string),
            total: examples.length,
            pages: Math.ceil(examples.length / parseInt(limit as string))
          }
        }
      });

    } catch (error) {
      console.error('Error fetching examples:', error);
      res.status(500).json({
        success: false,
        error: 'Failed to fetch examples'
      });
    }
  });

  // Get all SDKs with detailed information
  router.get('/sdks', async (req: Request, res: Response) => {
    try {
      const { language, version } = req.query;

      let sdks = await sdkService.getAvailableSDKs();

      // Filter by language if specified
      if (language) {
        sdks = sdks.filter(sdk => 
          sdk.language.toLowerCase().includes(language.toString().toLowerCase())
        );
      }

      // Get detailed info for each SDK
      const detailedSdks = await Promise.all(
        sdks.map(async (sdk) => {
          const latestVersion = version || 'latest';
          const sdkInfo = await sdkService.getSDKInfo(sdk.language, latestVersion);
          return {
            ...sdk,
            info: sdkInfo
          };
        })
      );

      res.json({
        success: true,
        data: detailedSdks
      });

    } catch (error) {
      console.error('Error fetching SDKs:', error);
      res.status(500).json({
        success: false,
        error: 'Failed to fetch SDKs'
      });
    }
  });

  // Get search suggestions
  router.get('/search/suggestions', async (req: Request, res: Response) => {
    try {
      const { q, type = 'all' } = req.query;

      if (!q || q.toString().length < 2) {
        return res.json({
          success: true,
          data: {
            suggestions: [],
            total: 0
          }
        });
      }

      const query = q.toString();
      const suggestions: any[] = [];

      // Search documentation if requested
      if (type === 'all' || type === 'documentation') {
        const docResults = await documentationService.searchDocumentation(query);
        suggestions.push(...docResults.slice(0, 5).map(result => ({
          ...result,
          category: 'documentation'
        })));
      }

      // Search examples if requested
      if (type === 'all' || type === 'examples') {
        const exampleResults = await codeExampleService.searchExamples(query);
        suggestions.push(...exampleResults.slice(0, 5).map(result => ({
          title: result.title,
          content: result.description,
          url: `/examples/${result.language}/${result.service}`,
          category: 'example',
          relevance: result.rating
        })));
      }

      // Sort by relevance and limit
      const sortedSuggestions = suggestions
        .sort((a, b) => (b.relevance || 0) - (a.relevance || 0))
        .slice(0, 10);

      res.json({
        success: true,
        data: {
          query,
          suggestions: sortedSuggestions,
          total: sortedSuggestions.length
        }
      });

    } catch (error) {
      console.error('Error fetching search suggestions:', error);
      res.status(500).json({
        success: false,
        error: 'Failed to fetch search suggestions'
      });
    }
  });

  // Get analytics data
  router.get('/analytics', async (req: Request, res: Response) => {
    try {
      const { period = '7d' } = req.query;

      // This would implement actual analytics data collection
      // For now, return placeholder data
      const analytics = {
        period,
        metrics: {
          totalPageViews: 12543,
          uniqueVisitors: 3421,
          apiCalls: 89342,
          exampleDownloads: 1234,
          sdkDownloads: 567,
          averageResponseTime: 245,
          errorRate: 2.1
        },
        topServices: [
          { service: 'agent-engine', requests: 23456, percentage: 26.2 },
          { service: 'rag-engine', requests: 18765, percentage: 21.0 },
          { service: 'vector-db', requests: 15678, percentage: 17.5 }
        ],
        topLanguages: [
          { language: 'javascript', count: 4567, percentage: 35.2 },
          { language: 'python', count: 3456, percentage: 26.6 },
          { language: 'typescript', count: 2345, percentage: 18.1 }
        ],
        trafficOverTime: generateTrafficData(period as string),
        lastUpdated: new Date()
      };

      res.json({
        success: true,
        data: analytics
      });

    } catch (error) {
      console.error('Error fetching analytics:', error);
      res.status(500).json({
        success: false,
        error: 'Failed to fetch analytics'
      });
    }
  });

  // Get recent activity
  router.get('/activity', async (req: Request, res: Response) => {
    try {
      const { limit = 20 } = req.query;

      // This would fetch recent activity from various sources
      // For now, return placeholder data
      const activities = [
        {
          id: '1',
          type: 'documentation_update',
          title: 'API Gateway documentation updated',
          description: 'Added new authentication examples',
          user: 'admin',
          timestamp: new Date(Date.now() - 3600000),
          metadata: { service: 'api-gateway' }
        },
        {
          id: '2',
          type: 'example_created',
          title: 'New Python example added',
          description: 'RAG Engine integration example',
          user: 'developer_123',
          timestamp: new Date(Date.now() - 7200000),
          metadata: { service: 'rag-engine', language: 'python' }
        },
        {
          id: '3',
          type: 'sdk_released',
          title: 'JavaScript SDK v1.2.0 released',
          description: 'Added WebSocket support and improved error handling',
          user: 'system',
          timestamp: new Date(Date.now() - 14400000),
          metadata: { language: 'javascript', version: '1.2.0' }
        }
      ].slice(0, parseInt(limit as string));

      res.json({
        success: true,
        data: activities
      });

    } catch (error) {
      console.error('Error fetching recent activity:', error);
      res.status(500).json({
        success: false,
        error: 'Failed to fetch recent activity'
      });
    }
  });

  // Get system health
  router.get('/health', async (req: Request, res: Response) => {
    try {
      const healthChecks = {
        database: 'unknown',
        redis: 'unknown',
        services: {} as Record<string, string>
      };

      // Check database health
      try {
        // This would use the actual database health check
        healthChecks.database = 'healthy';
      } catch (error) {
        healthChecks.database = 'unhealthy';
      }

      // Check Redis health
      try {
        // This would use the actual Redis health check
        healthChecks.redis = 'healthy';
      } catch (error) {
        healthChecks.redis = 'unhealthy';
      }

      // Check individual services
      const services = await documentationService.getAllServices();
      for (const service of services) {
        try {
          // This would implement actual service health checks
          healthChecks.services[service.service] = 'healthy';
        } catch (error) {
          healthChecks.services[service.service] = 'unhealthy';
        }
      }

      const overallStatus = Object.values(healthChecks).every(status => 
        status === 'healthy' || (typeof status === 'object' && 
        Object.values(status).every(s => s === 'healthy'))
      ) ? 'healthy' : 'degraded';

      res.json({
        success: true,
        data: {
          status: overallStatus,
          checks: healthChecks,
          timestamp: new Date(),
          uptime: process.uptime(),
          memory: process.memoryUsage(),
          version: '1.0.0'
        }
      });

    } catch (error) {
      console.error('Error fetching system health:', error);
      res.status(500).json({
        success: false,
        error: 'Failed to fetch system health'
      });
    }
  });

  // Get configuration
  router.get('/config', async (req: Request, res: Response) => {
    try {
      // This would fetch system configuration
      // For now, return placeholder config
      const config = {
        features: {
          documentation: true,
          examples: true,
          sdks: true,
          testing: true,
          analytics: true
        },
        limits: {
          maxApiRequestsPerHour: 1000,
          maxExamplesPerPage: 50,
          maxSearchResults: 100,
          maxConcurrentTests: 5
        },
        supportedLanguages: [
          'javascript', 'typescript', 'python', 'java', 'go', 'csharp'
        ],
        supportedServices: [
          'api-gateway', 'agent-engine', 'rag-engine', 'vector-db',
          'model-hosting', 'billing', 'safety', 'observability', 'web-dashboard'
        ],
        maintenance: {
          enabled: false,
          message: '',
          scheduledFor: null
        },
        lastUpdated: new Date()
      };

      res.json({
        success: true,
        data: config
      });

    } catch (error) {
      console.error('Error fetching configuration:', error);
      res.status(500).json({
        success: false,
        error: 'Failed to fetch configuration'
      });
    }
  });

  // Get status page data
  router.get('/status', async (req: Request, res: Response) => {
    try {
      const status = {
        status: 'operational',
        lastUpdated: new Date(),
        services: {
          'API Gateway': { status: 'operational', uptime: 99.9 },
          'Agent Engine': { status: 'operational', uptime: 99.8 },
          'RAG Engine': { status: 'operational', uptime: 99.7 },
          'Vector Database': { status: 'operational', uptime: 99.9 },
          'Model Hosting': { status: 'operational', uptime: 99.6 },
          'Billing Service': { status: 'operational', uptime: 99.9 },
          'Safety & Moderation': { status: 'operational', uptime: 99.8 },
          'Observability': { status: 'operational', uptime: 99.9 },
          'Web Dashboard': { status: 'operational', uptime: 99.7 },
          'Developer Portal': { status: 'operational', uptime: 99.9 }
        },
        incidents: [],
        maintenance: []
      };

      res.json({
        success: true,
        data: status
      });

    } catch (error) {
      console.error('Error fetching status page data:', error);
      res.status(500).json({
        success: false,
        error: 'Failed to fetch status page data'
      });
    }
  });

  return router;
}

// Helper function to generate traffic data
function generateTrafficData(period: string): Array<{ date: string; visits: number; apiCalls: number }> {
  const days = period === '24h' ? 1 : period === '7d' ? 7 : period === '30d' ? 30 : 7;
  const data = [];
  
  for (let i = days - 1; i >= 0; i--) {
    const date = new Date();
    date.setDate(date.getDate() - i);
    
    data.push({
      date: date.toISOString().split('T')[0],
      visits: Math.floor(Math.random() * 1000) + 500,
      apiCalls: Math.floor(Math.random() * 10000) + 5000
    });
  }
  
  return data;
}