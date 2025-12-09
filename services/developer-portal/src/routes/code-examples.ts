import { Router, Request, Response } from 'express';
import { query, param, body, validationResult } from 'express-validator';
import { CodeExampleService } from '../services/code-example';

export function codeExampleRoutes(codeExampleService: CodeExampleService): Router {
  const router = Router();

  // Get supported languages
  router.get('/languages', async (req: Request, res: Response) => {
    try {
      const languages = await codeExampleService.getSupportedLanguages();

      res.json({
        success: true,
        data: languages
      });

    } catch (error) {
      console.error('Error fetching languages:', error);
      res.status(500).json({
        success: false,
        error: 'Failed to fetch supported languages'
      });
    }
  });

  // Get code examples for a service and language
  router.get('/service/:service/language/:language', [
    param('service')
      .trim()
      .notEmpty()
      .withMessage('Service parameter is required'),
    param('language')
      .trim()
      .notEmpty()
      .withMessage('Language parameter is required')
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

      const { service, language } = req.params;
      const examples = await codeExampleService.getExamples(language, service);

      res.json({
        success: true,
        data: examples
      });

    } catch (error) {
      console.error('Error fetching code examples:', error);
      res.status(500).json({
        success: false,
        error: 'Failed to fetch code examples'
      });
    }
  });

  // Generate code example from template
  router.post('/generate', [
    body('language')
      .trim()
      .notEmpty()
      .withMessage('Language is required'),
    body('service')
      .trim()
      .notEmpty()
      .withMessage('Service is required'),
    body('endpoint')
      .trim()
      .notEmpty()
      .withMessage('Endpoint is required'),
    body('templateName')
      .trim()
      .notEmpty()
      .withMessage('Template name is required'),
    body('variables')
      .optional()
      .isObject()
      .withMessage('Variables must be an object')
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

      const { language, service, endpoint, templateName, variables } = req.body;

      const example = await codeExampleService.generateExample(
        language,
        service,
        endpoint,
        templateName,
        variables
      );

      if (!example) {
        return res.status(404).json({
          success: false,
          error: 'Template not found'
        });
      }

      res.json({
        success: true,
        data: example
      });

    } catch (error) {
      console.error('Error generating code example:', error);
      res.status(500).json({
        success: false,
        error: 'Failed to generate code example'
      });
    }
  });

  // Get examples by difficulty
  router.get('/service/:service/difficulty/:difficulty', [
    param('service')
      .trim()
      .notEmpty()
      .withMessage('Service parameter is required'),
    param('difficulty')
      .isIn(['beginner', 'intermediate', 'advanced'])
      .withMessage('Difficulty must be one of: beginner, intermediate, advanced')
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

      const { service, difficulty } = req.params;
      const examples = await codeExampleService.getExamplesByDifficulty(service, difficulty);

      res.json({
        success: true,
        data: examples
      });

    } catch (error) {
      console.error('Error fetching examples by difficulty:', error);
      res.status(500).json({
        success: false,
        error: 'Failed to fetch examples by difficulty'
      });
    }
  });

  // Get popular examples
  router.get('/popular', [
    query('service')
      .optional()
      .trim(),
    query('limit')
      .optional()
      .isInt({ min: 1, max: 50 })
      .withMessage('Limit must be between 1 and 50')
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

      const { service, limit } = req.query;
      const examples = await codeExampleService.getPopularExamples(
        service as string,
        limit ? parseInt(limit as string) : 10
      );

      res.json({
        success: true,
        data: examples
      });

    } catch (error) {
      console.error('Error fetching popular examples:', error);
      res.status(500).json({
        success: false,
        error: 'Failed to fetch popular examples'
      });
    }
  });

  // Search examples
  router.get('/search', [
    query('q')
      .trim()
      .notEmpty()
      .withMessage('Search query is required'),
    query('language')
      .optional()
      .trim(),
    query('service')
      .optional()
      .trim(),
    query('difficulty')
      .optional()
      .isIn(['beginner', 'intermediate', 'advanced'])
      .withMessage('Difficulty must be one of: beginner, intermediate, advanced'),
    query('framework')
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

      const { q: query, language, service, difficulty, framework } = req.query;
      
      const filters = {
        language: language as string,
        service: service as string,
        difficulty: difficulty as string,
        framework: framework as string
      };

      // Remove undefined values
      Object.keys(filters).forEach(key => {
        if (filters[key as keyof typeof filters] === undefined) {
          delete filters[key as keyof typeof filters];
        }
      });

      const results = await codeExampleService.searchExamples(query as string, filters);

      res.json({
        success: true,
        data: {
          query,
          results,
          total: results.length
        }
      });

    } catch (error) {
      console.error('Error searching examples:', error);
      res.status(500).json({
        success: false,
        error: 'Failed to search examples'
      });
    }
  });

  // Get examples by framework
  router.get('/service/:service/framework/:framework', [
    param('service')
      .trim()
      .notEmpty()
      .withMessage('Service parameter is required'),
    param('framework')
      .trim()
      .notEmpty()
      .withMessage('Framework parameter is required')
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

      const { service, framework } = req.params;
      const examples = await codeExampleService.getExamplesByFramework(service, framework);

      res.json({
        success: true,
        data: examples
      });

    } catch (error) {
      console.error('Error fetching examples by framework:', error);
      res.status(500).json({
        success: false,
        error: 'Failed to fetch examples by framework'
      });
    }
  });

  // Create custom example
  router.post('/custom', [
    body('service')
      .trim()
      .notEmpty()
      .withMessage('Service is required'),
    body('language')
      .trim()
      .notEmpty()
      .withMessage('Language is required'),
    body('title')
      .trim()
      .isLength({ min: 1, max: 200 })
      .withMessage('Title must be between 1 and 200 characters'),
    body('description')
      .trim()
      .isLength({ min: 1, max: 1000 })
      .withMessage('Description must be between 1 and 1000 characters'),
    body('code')
      .notEmpty()
      .withMessage('Code is required'),
    body('difficulty')
      .isIn(['beginner', 'intermediate', 'advanced'])
      .withMessage('Difficulty must be one of: beginner, intermediate, advanced'),
    body('tags')
      .isArray()
      .withMessage('Tags must be an array'),
    body('author')
      .trim()
      .notEmpty()
      .withMessage('Author is required')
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

      const exampleData = req.body;

      const success = await codeExampleService.createCustomExample(exampleData);

      if (!success) {
        return res.status(400).json({
          success: false,
          error: 'Failed to create custom example'
        });
      }

      res.status(201).json({
        success: true,
        message: 'Custom example created successfully'
      });

    } catch (error) {
      console.error('Error creating custom example:', error);
      res.status(500).json({
        success: false,
        error: 'Failed to create custom example'
      });
    }
  });

  // Get example statistics
  router.get('/stats', async (req: Request, res: Response) => {
    try {
      const stats = await codeExampleService.getExampleStats();

      res.json({
        success: true,
        data: stats
      });

    } catch (error) {
      console.error('Error fetching example statistics:', error);
      res.status(500).json({
        success: false,
        error: 'Failed to fetch example statistics'
      });
    }
  });

  // Get templates for a language and service
  router.get('/templates/:language/:service', [
    param('language')
      .trim()
      .notEmpty()
      .withMessage('Language parameter is required'),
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

      const { language, service } = req.params;

      // This would get available templates for the language and service
      // For now, return a placeholder
      const templates = [
        {
          name: 'basic-usage',
          description: 'Basic usage example',
          variables: ['apiKey', 'endpoint']
        },
        {
          name: 'authentication',
          description: 'Authentication example',
          variables: ['apiKey']
        },
        {
          name: 'error-handling',
          description: 'Error handling example',
          variables: ['apiKey', 'endpoint']
        }
      ];

      res.json({
        success: true,
        data: templates
      });

    } catch (error) {
      console.error('Error fetching templates:', error);
      res.status(500).json({
        success: false,
        error: 'Failed to fetch templates'
      });
    }
  });

  // Download example code
  router.get('/download/:exampleId', [
    param('exampleId')
      .trim()
      .notEmpty()
      .withMessage('Example ID parameter is required')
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

      const { exampleId } = req.params;

      // Get example by ID
      const example = await codeExampleService.getExampleById(exampleId);

      if (!example) {
        return res.status(404).json({
          success: false,
          error: 'Example not found'
        });
      }

      // Set appropriate headers for file download
      const fileName = `${example.title.replace(/[^a-z0-9]/gi, '_').toLowerCase()}.${getFileExtension(example.language)}`;
      
      res.setHeader('Content-Type', 'text/plain');
      res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
      res.send(example.code);

      // Increment download count
      await codeExampleService.incrementDownloadCount(exampleId);

    } catch (error) {
      console.error('Error downloading example:', error);
      res.status(500).json({
        success: false,
        error: 'Failed to download example'
      });
    }
  });

  // Rate example (if implemented)
  router.post('/rate/:exampleId', [
    param('exampleId')
      .trim()
      .notEmpty()
      .withMessage('Example ID parameter is required'),
    body('rating')
      .isInt({ min: 1, max: 5 })
      .withMessage('Rating must be between 1 and 5')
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

      const { exampleId } = req.params;
      const { rating } = req.body;

      // This would implement rating functionality
      // For now, return success
      res.json({
        success: true,
        message: 'Rating submitted successfully'
      });

    } catch (error) {
      console.error('Error rating example:', error);
      res.status(500).json({
        success: false,
        error: 'Failed to submit rating'
      });
    }
  });

  return router;
}

// Helper function to get file extension based on language
function getFileExtension(language: string): string {
  const extensions: Record<string, string> = {
    javascript: 'js',
    typescript: 'ts',
    python: 'py',
    java: 'java',
    go: 'go',
    csharp: 'cs',
    php: 'php',
    ruby: 'rb',
    curl: 'sh',
    bash: 'sh'
  };

  return extensions[language] || 'txt';
}