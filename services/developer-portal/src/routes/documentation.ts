import { Router, Request, Response } from 'express';
import { query, param, body, validationResult } from 'express-validator';
import { DocumentationService } from '../services/documentation';

export function documentationRoutes(documentationService: DocumentationService): Router {
  const router = Router();

  // Get all available services
  router.get('/services', async (req: Request, res: Response) => {
    try {
      const services = await documentationService.getAllServices();

      res.json({
        success: true,
        data: services
      });

    } catch (error) {
      console.error('Error fetching services:', error);
      res.status(500).json({
        success: false,
        error: 'Failed to fetch services'
      });
    }
  });

  // Get service documentation
  router.get('/service/:service', [
    param('service')
      .trim()
      .notEmpty()
      .withMessage('Service parameter is required')
  ], async (req: Request, res: Response) => {
    try {
      const errors = validationResult(req);
      if (!errors.isEmpty()) {
        return res.status(400).json({
          success: false,
          error: 'Validation failed',
          details: errors.array()
        });
      }

      const { service } = req.params;
      const documentation = await documentationService.getServiceDocumentation(service);

      if (!documentation) {
        return res.status(404).json({
          success: false,
          error: 'Documentation not found'
        });
      }

      res.json({
        success: true,
        data: documentation
      });

    } catch (error) {
      console.error('Error fetching service documentation:', error);
      res.status(500).json({
        success: false,
        error: 'Failed to fetch documentation'
      });
    }
  });

  // Get OpenAPI documentation
  router.get('/openapi/:service', [
    param('service')
      .trim()
      .notEmpty()
      .withMessage('Service parameter is required')
  ], async (req: Request, res: Response) => {
    try {
      const errors = validationResult(req);
      if (!errors.isEmpty()) {
        return res.status(400).json({
          success: false,
          error: 'Validation failed',
          details: errors.array()
        });
      }

      const { service } = req.params;
      const openapiDoc = await documentationService.generateOpenAPIDoc(service);

      if (!openapiDoc) {
        return res.status(404).json({
          success: false,
          error: 'OpenAPI documentation not found'
        });
      }

      res.json({
        success: true,
        data: openapiDoc
      });

    } catch (error) {
      console.error('Error generating OpenAPI documentation:', error);
      res.status(500).json({
        success: false,
        error: 'Failed to generate OpenAPI documentation'
      });
    }
  });

  // Search documentation
  router.get('/search', [
    query('q')
      .trim()
      .notEmpty()
      .withMessage('Search query is required'),
    query('service')
      .optional()
      .trim(),
    query('limit')
      .optional()
      .isInt({ min: 1, max: 100 })
      .withMessage('Limit must be between 1 and 100')
  ], async (req: Request, res: Response) => {
    try {
      const errors = validationResult(req);
      if (!errors.isEmpty()) {
        return res.status(400).json({
          success: false,
          error: 'Validation failed',
          details: errors.array()
        });
      }

      const { q: query, service, limit } = req.query;
      const results = await documentationService.searchDocumentation(
        query as string,
        service as string
      );

      // Limit results if specified
      const limitedResults = limit ? 
        results.slice(0, parseInt(limit as string)) : 
        results;

      res.json({
        success: true,
        data: {
          query,
          results: limitedResults,
          total: results.length
        }
      });

    } catch (error) {
      console.error('Error searching documentation:', error);
      res.status(500).json({
        success: false,
        error: 'Failed to search documentation'
      });
    }
  });

  // Get documentation sections
  router.get('/sections/:service', [
    param('service')
      .trim()
      .notEmpty()
      .withMessage('Service parameter is required')
  ], async (req: Request, res: Response) => {
    try {
      const errors = validationResult(req);
      if (!errors.isEmpty()) {
        return res.status(400).json({
          success: false,
          error: 'Validation failed',
          details: errors.array()
        });
      }

      const { service } = req.params;
      const sections = await documentationService.getDocumentationSections(service);

      res.json({
        success: true,
        data: sections
      });

    } catch (error) {
      console.error('Error fetching documentation sections:', error);
      res.status(500).json({
        success: false,
        error: 'Failed to fetch documentation sections'
      });
    }
  });

  // Get documentation statistics
  router.get('/stats', async (req: Request, res: Response) => {
    try {
      const stats = await documentationService.getDocumentationStats();

      res.json({
        success: true,
        data: stats
      });

    } catch (error) {
      console.error('Error fetching documentation stats:', error);
      res.status(500).json({
        success: false,
        error: 'Failed to fetch documentation statistics'
      });
    }
  });

  // Update documentation section (Admin only)
  router.put('/update/:service/:section', [
    param('service')
      .trim()
      .notEmpty()
      .withMessage('Service parameter is required'),
    param('section')
      .trim()
      .notEmpty()
      .withMessage('Section parameter is required'),
    body('content')
      .notEmpty()
      .withMessage('Content is required')
  ], async (req: Request, res: Response) => {
    try {
      const errors = validationResult(req);
      if (!errors.isEmpty()) {
        return res.status(400).json({
          success: false,
          error: 'Validation failed',
          details: errors.array()
        });
      }

      // In a real implementation, you would check for admin privileges here
      // const user = req.user; // from authentication middleware
      // if (user.role !== 'admin' && user.role !== 'super_admin') {
      //   return res.status(403).json({
      //     success: false,
      //     error: 'Insufficient permissions'
      //   });
      // }

      const { service, section } = req.params;
      const { content } = req.body;

      const success = await documentationService.updateDocumentation(service, section, content);

      if (!success) {
        return res.status(400).json({
          success: false,
          error: 'Failed to update documentation'
        });
      }

      res.json({
        success: true,
        message: 'Documentation updated successfully'
      });

    } catch (error) {
      console.error('Error updating documentation:', error);
      res.status(500).json({
        success: false,
        error: 'Failed to update documentation'
      });
    }
  });

  // Add API endpoint (Admin only)
  router.post('/endpoints', [
    body('service')
      .trim()
      .notEmpty()
      .withMessage('Service is required'),
    body('path')
      .trim()
      .notEmpty()
      .withMessage('Path is required'),
    body('method')
      .isIn(['GET', 'POST', 'PUT', 'DELETE', 'PATCH'])
      .withMessage('Method must be one of: GET, POST, PUT, DELETE, PATCH'),
    body('summary')
      .trim()
      .notEmpty()
      .withMessage('Summary is required'),
    body('description')
      .trim()
      .notEmpty()
      .withMessage('Description is required'),
    body('parameters')
      .optional()
      .isArray()
      .withMessage('Parameters must be an array'),
    body('responses')
      .optional()
      .isArray()
      .withMessage('Responses must be an array')
  ], async (req: Request, res: Response) => {
    try {
      const errors = validationResult(req);
      if (!errors.isEmpty()) {
        return res.status(400).json({
          success: false,
          error: 'Validation failed',
          details: errors.array()
        });
      }

      // Check admin permissions
      // const user = req.user;
      // if (user.role !== 'admin' && user.role !== 'super_admin') {
      //   return res.status(403).json({
      //     success: false,
      //     error: 'Insufficient permissions'
      //   });
      // }

      const endpointData = req.body;

      const success = await documentationService.addApiEndpoint(endpointData);

      if (!success) {
        return res.status(400).json({
          success: false,
          error: 'Failed to add API endpoint'
        });
      }

      res.status(201).json({
        success: true,
        message: 'API endpoint added successfully'
      });

    } catch (error) {
      console.error('Error adding API endpoint:', error);
      res.status(500).json({
        success: false,
        error: 'Failed to add API endpoint'
      });
    }
  });

  // Get specific endpoint details
  router.get('/endpoints/:service/:method/:path(*)', [
    param('service')
      .trim()
      .notEmpty()
      .withMessage('Service parameter is required'),
    param('method')
      .isIn(['GET', 'POST', 'PUT', 'DELETE', 'PATCH'])
      .withMessage('Method must be one of: GET, POST, PUT, DELETE, PATCH'),
    param('path')
      .trim()
      .notEmpty()
      .withMessage('Path parameter is required')
  ], async (req: Request, res: Response) => {
    try {
      const errors = validationResult(req);
      if (!errors.isEmpty()) {
        return res.status(400).json({
          success: false,
          error: 'Validation failed',
          details: errors.array()
        });
      }

      const { service, method, path } = req.params;
      
      // This would need to be implemented in the documentation service
      // For now, return a placeholder response
      const endpoint = {
        service,
        path: `/${path}`,
        method,
        summary: 'Endpoint summary',
        description: 'Endpoint description',
        parameters: [],
        responses: [],
        authentication: {
          required: false,
          type: 'none'
        }
      };

      res.json({
        success: true,
        data: endpoint
      });

    } catch (error) {
      console.error('Error fetching endpoint details:', error);
      res.status(500).json({
        success: false,
        error: 'Failed to fetch endpoint details'
      });
    }
  });

  // Validate OpenAPI documentation
  router.post('/validate-openapi', [
    body('openapi')
      .notEmpty()
      .withMessage('OpenAPI document is required'),
    body('openapi.openapi')
      .equals('3.0.0')
      .withMessage('Only OpenAPI 3.0.0 is supported')
  ], async (req: Request, res: Response) => {
    try {
      const errors = validationResult(req);
      if (!errors.isEmpty()) {
        return res.status(400).json({
          success: false,
          error: 'Validation failed',
          details: errors.array()
        });
      }

      const { openapi } = req.body;

      // This would implement OpenAPI validation logic
      // For now, return a simple validation result
      const validationResult = {
        valid: true,
        errors: [],
        warnings: []
      };

      res.json({
        success: true,
        data: validationResult
      });

    } catch (error) {
      console.error('Error validating OpenAPI document:', error);
      res.status(500).json({
        success: false,
        error: 'Failed to validate OpenAPI document'
      });
    }
  });

  // Generate documentation from OpenAPI
  router.post('/generate-from-openapi', [
    body('service')
      .trim()
      .notEmpty()
      .withMessage('Service is required'),
    body('openapi')
      .notEmpty()
      .withMessage('OpenAPI document is required')
  ], async (req: Request, res: Response) => {
    try {
      const errors = validationResult(req);
      if (!errors.isEmpty()) {
        return res.status(400).json({
          success: false,
          error: 'Validation failed',
          details: errors.array()
        });
      }

      // Check admin permissions
      // const user = req.user;
      // if (user.role !== 'admin' && user.role !== 'super_admin') {
      //   return res.status(403).json({
      //     success: false,
      //     error: 'Insufficient permissions'
      //   });
      // }

      const { service, openapi } = req.body;

      // This would implement OpenAPI to documentation generation
      // For now, return success
      res.json({
        success: true,
        message: 'Documentation generated successfully'
      });

    } catch (error) {
      console.error('Error generating documentation from OpenAPI:', error);
      res.status(500).json({
        success: false,
        error: 'Failed to generate documentation'
      });
    }
  });

  // Get documentation changelog
  router.get('/changelog/:service', [
    param('service')
      .trim()
      .notEmpty()
      .withMessage('Service parameter is required')
  ], async (req: Request, res: Response) => {
    try {
      const errors = validationResult(req);
      if (!errors.isEmpty()) {
        return res.status(400).json({
          success: false,
          error: 'Validation failed',
          details: errors.array()
        });
      }

      const { service } = req.params;
      
      // This would fetch changelog data from the documentation service
      // For now, return a placeholder
      const changelog = {
        service,
        versions: [
          {
            version: '1.0.0',
            date: '2024-01-01',
            changes: [
              'Initial API documentation',
              'Added authentication endpoints',
              'Added error handling examples'
            ]
          }
        ]
      };

      res.json({
        success: true,
        data: changelog
      });

    } catch (error) {
      console.error('Error fetching changelog:', error);
      res.status(500).json({
        success: false,
        error: 'Failed to fetch changelog'
      });
    }
  });

  return router;
}