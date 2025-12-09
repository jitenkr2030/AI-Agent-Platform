import { Router, Request, Response } from 'express';
import { query, param, body, validationResult } from 'express-validator';
import { TestingService, TestRequest, TestResponse } from '../services/testing';

export function testingRoutes(testingService: TestingService): Router {
  const router = Router();

  // Create testing environment
  router.post('/environments', [
    body('name')
      .trim()
      .isLength({ min: 1, max: 100 })
      .withMessage('Name must be between 1 and 100 characters'),
    body('type')
      .isIn(['docker', 'local', 'remote'])
      .withMessage('Type must be one of: docker, local, remote'),
    body('config.baseUrl')
      .isURL()
      .withMessage('Valid base URL is required'),
    body('config.apiKey')
      .optional()
      .trim(),
    body('config.timeout')
      .optional()
      .isInt({ min: 1000, max: 60000 })
      .withMessage('Timeout must be between 1000 and 60000 milliseconds'),
    body('config.retries')
      .optional()
      .isInt({ min: 0, max: 10 })
      .withMessage('Retries must be between 0 and 10'),
    body('resources.cpu')
      .optional()
      .matches(/^\d+(\.\d+)?$/)
      .withMessage('CPU must be a valid number'),
    body('resources.memory')
      .optional()
      .matches(/^\d+[kmg]?$/)
      .withMessage('Memory must be a valid size (e.g., 512m, 1g)'),
    body('resources.disk')
      .optional()
      .matches(/^\d+[kmg]?$/)
      .withMessage('Disk must be a valid size (e.g., 1g, 10g)')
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

      const environmentData = req.body;

      const environment = await testingService.createEnvironment(environmentData);

      if (!environment) {
        return res.status(400).json({
          success: false,
          error: 'Failed to create testing environment'
        });
      }

      res.status(201).json({
        success: true,
        data: environment,
        message: 'Testing environment created successfully'
      });

    } catch (error) {
      console.error('Error creating testing environment:', error);
      res.status(500).json({
        success: false,
        error: 'Failed to create testing environment'
      });
    }
  });

  // Get testing environment
  router.get('/environments/:environmentId', [
    param('environmentId')
      .trim()
      .notEmpty()
      .withMessage('Environment ID parameter is required')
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

      const { environmentId } = req.params;
      const environment = await testingService.getEnvironment(environmentId);

      if (!environment) {
        return res.status(404).json({
          success: false,
          error: 'Testing environment not found'
        });
      }

      res.json({
        success: true,
        data: environment
      });

    } catch (error) {
      console.error('Error fetching testing environment:', error);
      res.status(500).json({
        success: false,
        error: 'Failed to fetch testing environment'
      });
    }
  });

  // List all environments
  router.get('/environments', async (req: Request, res: Response) => {
    try {
      const environments = await testingService.listEnvironments();

      res.json({
        success: true,
        data: environments
      });

    } catch (error) {
      console.error('Error listing environments:', error);
      res.status(500).json({
        success: false,
        error: 'Failed to list environments'
      });
    }
  });

  // Start environment
  router.post('/environments/:environmentId/start', [
    param('environmentId')
      .trim()
      .notEmpty()
      .withMessage('Environment ID parameter is required')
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

      const { environmentId } = req.params;
      const success = await testingService.startEnvironment(environmentId);

      if (!success) {
        return res.status(400).json({
          success: false,
          error: 'Failed to start environment'
        });
      }

      res.json({
        success: true,
        message: 'Environment started successfully'
      });

    } catch (error) {
      console.error('Error starting environment:', error);
      res.status(500).json({
        success: false,
        error: 'Failed to start environment'
      });
    }
  });

  // Stop environment
  router.post('/environments/:environmentId/stop', [
    param('environmentId')
      .trim()
      .notEmpty()
      .withMessage('Environment ID parameter is required')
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

      const { environmentId } = req.params;
      const success = await testingService.stopEnvironment(environmentId);

      if (!success) {
        return res.status(400).json({
          success: false,
          error: 'Failed to stop environment'
        });
      }

      res.json({
        success: true,
        message: 'Environment stopped successfully'
      });

    } catch (error) {
      console.error('Error stopping environment:', error);
      res.status(500).json({
        success: false,
        error: 'Failed to stop environment'
      });
    }
  });

  // Delete environment
  router.delete('/environments/:environmentId', [
    param('environmentId')
      .trim()
      .notEmpty()
      .withMessage('Environment ID parameter is required')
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

      const { environmentId } = req.params;
      const success = await testingService.deleteEnvironment(environmentId);

      if (!success) {
        return res.status(404).json({
          success: false,
          error: 'Environment not found'
        });
      }

      res.json({
        success: true,
        message: 'Environment deleted successfully'
      });

    } catch (error) {
      console.error('Error deleting environment:', error);
      res.status(500).json({
        success: false,
        error: 'Failed to delete environment'
      });
    }
  });

  // Execute test request
  router.post('/execute/:environmentId', [
    param('environmentId')
      .trim()
      .notEmpty()
      .withMessage('Environment ID parameter is required'),
    body('method')
      .isIn(['GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'HEAD', 'OPTIONS'])
      .withMessage('Method must be one of: GET, POST, PUT, DELETE, PATCH, HEAD, OPTIONS'),
    body('url')
      .trim()
      .notEmpty()
      .withMessage('URL is required'),
    body('headers')
      .optional()
      .isObject()
      .withMessage('Headers must be an object'),
    body('body')
      .optional()
      .custom((value) => {
        if (value !== null && typeof value !== 'object') {
          throw new Error('Body must be an object or null');
        }
        return true;
      }),
    body('timeout')
      .optional()
      .isInt({ min: 1000, max: 60000 })
      .withMessage('Timeout must be between 1000 and 60000 milliseconds'),
    body('followRedirects')
      .optional()
      .isBoolean()
      .withMessage('followRedirects must be a boolean')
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

      const { environmentId } = req.params;
      const { method, url, headers, body: requestBody, timeout, followRedirects } = req.body;

      // In a real implementation, you would get the user ID from authentication
      // const userId = req.user.id;
      const userId = 'demo-user'; // Placeholder

      const testRequest: TestRequest = {
        method,
        url,
        headers,
        body: requestBody,
        timeout,
        followRedirects
      };

      const result = await testingService.executeRequest(userId, environmentId, testRequest);

      res.json({
        success: true,
        data: result
      });

    } catch (error) {
      console.error('Error executing test request:', error);
      res.status(500).json({
        success: false,
        error: 'Failed to execute test request'
      });
    }
  });

  // Execute batch requests
  router.post('/batch/:environmentId', [
    param('environmentId')
      .trim()
      .notEmpty()
      .withMessage('Environment ID parameter is required'),
    body('requests')
      .isArray({ min: 1, max: 50 })
      .withMessage('Requests must be an array with 1-50 items'),
    body('requests.*.method')
      .isIn(['GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'HEAD', 'OPTIONS'])
      .withMessage('Method must be one of: GET, POST, PUT, DELETE, PATCH, HEAD, OPTIONS'),
    body('requests.*.url')
      .trim()
      .notEmpty()
      .withMessage('URL is required for each request')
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

      const { environmentId } = req.params;
      const { requests } = req.body;

      // In a real implementation, you would get the user ID from authentication
      // const userId = req.user.id;
      const userId = 'demo-user'; // Placeholder

      const results = await testingService.executeBatch(userId, environmentId, requests);

      res.json({
        success: true,
        data: {
          results,
          totalRequests: requests.length,
          successfulRequests: results.filter(r => r.success).length,
          failedRequests: results.filter(r => !r.success).length
        }
      });

    } catch (error) {
      console.error('Error executing batch requests:', error);
      res.status(500).json({
        success: false,
        error: 'Failed to execute batch requests'
      });
    }
  });

  // Create test script
  router.post('/scripts', [
    body('name')
      .trim()
      .isLength({ min: 1, max: 100 })
      .withMessage('Name must be between 1 and 100 characters'),
    body('language')
      .isIn(['javascript', 'typescript', 'python', 'bash'])
      .withMessage('Language must be one of: javascript, typescript, python, bash'),
    body('code')
      .notEmpty()
      .withMessage('Code is required'),
    body('environmentId')
      .trim()
      .notEmpty()
      .withMessage('Environment ID is required')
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

      const { name, language, code, environmentId } = req.body;

      const scriptPath = await testingService.createTestScript(name, language, code, environmentId);

      if (!scriptPath) {
        return res.status(400).json({
          success: false,
          error: 'Failed to create test script'
        });
      }

      res.status(201).json({
        success: true,
        data: {
          name,
          language,
          environmentId,
          scriptPath
        },
        message: 'Test script created successfully'
      });

    } catch (error) {
      console.error('Error creating test script:', error);
      res.status(500).json({
        success: false,
        error: 'Failed to create test script'
      });
    }
  });

  // Execute test script
  router.post('/scripts/:scriptId/execute/:environmentId', [
    param('scriptId')
      .trim()
      .notEmpty()
      .withMessage('Script ID parameter is required'),
    param('environmentId')
      .trim()
      .notEmpty()
      .withMessage('Environment ID parameter is required')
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

      const { scriptId, environmentId } = req.params;

      // In a real implementation, you would get the user ID from authentication
      // const userId = req.user.id;
      const userId = 'demo-user'; // Placeholder

      const result = await testingService.executeScript(userId, scriptId, environmentId);

      res.json({
        success: true,
        data: result
      });

    } catch (error) {
      console.error('Error executing test script:', error);
      res.status(500).json({
        success: false,
        error: 'Failed to execute test script'
      });
    }
  });

  // Get testing history
  router.get('/history', [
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

      const limit = req.query.limit ? parseInt(req.query.limit as string) : 50;

      // In a real implementation, you would get the user ID from authentication
      // const userId = req.user.id;
      const userId = 'demo-user'; // Placeholder

      const history = await testingService.getTestingHistory(userId, limit);

      res.json({
        success: true,
        data: history
      });

    } catch (error) {
      console.error('Error fetching testing history:', error);
      res.status(500).json({
        success: false,
        error: 'Failed to fetch testing history'
      });
    }
  });

  // Generate test report
  router.get('/reports/:environmentId?', [
    param('environmentId')
      .optional()
      .trim()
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

      const { environmentId } = req.params;

      // In a real implementation, you would get the user ID from authentication
      // const userId = req.user.id;
      const userId = 'demo-user'; // Placeholder

      const report = await testingService.generateTestReport(userId, environmentId);

      if (!report) {
        return res.status(404).json({
          success: false,
          error: 'Test report not found'
        });
      }

      res.json({
        success: true,
        data: report
      });

    } catch (error) {
      console.error('Error generating test report:', error);
      res.status(500).json({
        success: false,
        error: 'Failed to generate test report'
      });
    }
  });

  // Get testing statistics
  router.get('/stats', async (req: Request, res: Response) => {
    try {
      const stats = await testingService.getTestingStats();

      res.json({
        success: true,
        data: stats
      });

    } catch (error) {
      console.error('Error fetching testing statistics:', error);
      res.status(500).json({
        success: false,
        error: 'Failed to fetch testing statistics'
      });
    }
  });

  // Get available test templates
  router.get('/templates', async (req: Request, res: Response) => {
    try {
      const templates = [
        {
          id: 'basic-api-test',
          name: 'Basic API Test',
          description: 'Test basic API functionality',
          category: 'api',
          language: 'javascript',
          code: `// Basic API Test Template
const response = await fetch('{{endpoint}}', {
  method: '{{method}}',
  headers: {
    'X-API-Key': process.env.API_KEY,
    'Content-Type': 'application/json'
  }
});

const data = await response.json();
console.log('Response:', data);
console.log('Status:', response.status);`
        },
        {
          id: 'authentication-test',
          name: 'Authentication Test',
          description: 'Test authentication endpoints',
          category: 'auth',
          language: 'javascript',
          code: `// Authentication Test Template
const loginResponse = await fetch('/auth/login', {
  method: 'POST',
  headers: {
    'Content-Type': 'application/json'
  },
  body: JSON.stringify({
    email: 'test@example.com',
    password: 'password123'
  })
});

const authData = await loginResponse.json();
console.log('Login successful:', authData.success);`
        }
      ];

      res.json({
        success: true,
        data: templates
      });

    } catch (error) {
      console.error('Error fetching test templates:', error);
      res.status(500).json({
        success: false,
        error: 'Failed to fetch test templates'
      });
    }
  });

  return router;
}