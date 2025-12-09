import { Router, Request, Response } from 'express';
import { query, param, body, validationResult } from 'express-validator';
import { SDKService } from '../services/sdk';

export function sdkRoutes(sdkService: SDKService): Router {
  const router = Router();

  // Get available SDKs
  router.get('/available', async (req: Request, res: Response) => {
    try {
      const sdks = await sdkService.getAvailableSDKs();

      res.json({
        success: true,
        data: sdks
      });

    } catch (error) {
      console.error('Error fetching available SDKs:', error);
      res.status(500).json({
        success: false,
        error: 'Failed to fetch available SDKs'
      });
    }
  });

  // Get SDK information
  router.get('/info/:language/:version?', [
    param('language')
      .trim()
      .notEmpty()
      .withMessage('Language parameter is required'),
    param('version')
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

      const { language, version } = req.params;
      const sdkInfo = await sdkService.getSDKInfo(language, version || 'latest');

      if (!sdkInfo) {
        return res.status(404).json({
          success: false,
          error: 'SDK not found'
        });
      }

      res.json({
        success: true,
        data: sdkInfo
      });

    } catch (error) {
      console.error('Error fetching SDK info:', error);
      res.status(500).json({
        success: false,
        error: 'Failed to fetch SDK information'
      });
    }
  });

  // Download SDK package
  router.get('/download/:language/:version?', [
    param('language')
      .trim()
      .notEmpty()
      .withMessage('Language parameter is required'),
    param('version')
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

      const { language, version } = req.params;
      const packagePath = await sdkService.downloadSDK(language, version || 'latest');

      if (!packagePath) {
        return res.status(404).json({
          success: false,
          error: 'SDK package not found'
        });
      }

      // Set appropriate headers for file download
      const fileName = `ai-agent-sdk-${language}-${version || 'latest'}.tar.gz`;
      
      res.setHeader('Content-Type', 'application/gzip');
      res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
      
      // Stream the file
      const fs = require('fs');
      const stream = fs.createReadStream(packagePath);
      stream.pipe(res);

      // Clean up file after sending
      stream.on('end', () => {
        fs.unlinkSync(packagePath);
      });

    } catch (error) {
      console.error('Error downloading SDK:', error);
      res.status(500).json({
        success: false,
        error: 'Failed to download SDK'
      });
    }
  });

  // Install SDK via package manager
  router.post('/install/:language/:version?', [
    param('language')
      .trim()
      .notEmpty()
      .withMessage('Language parameter is required'),
    param('version')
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

      const { language, version } = req.params;
      const result = await sdkService.installSDK(language, version || 'latest');

      if (!result.success) {
        return res.status(400).json({
          success: false,
          error: result.error,
          command: result.command
        });
      }

      res.json({
        success: true,
        message: 'SDK installed successfully',
        command: result.command
      });

    } catch (error) {
      console.error('Error installing SDK:', error);
      res.status(500).json({
        success: false,
        error: 'Failed to install SDK'
      });
    }
  });

  // Get SDK documentation
  router.get('/docs/:language/:version?', [
    param('language')
      .trim()
      .notEmpty()
      .withMessage('Language parameter is required'),
    param('version')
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

      const { language, version } = req.params;
      const documentation = await sdkService.getSDKDocumentation(language, version || 'latest');

      if (!documentation) {
        return res.status(404).json({
          success: false,
          error: 'SDK documentation not found'
        });
      }

      res.json({
        success: true,
        data: {
          language,
          version: version || 'latest',
          documentation
        }
      });

    } catch (error) {
      console.error('Error fetching SDK documentation:', error);
      res.status(500).json({
        success: false,
        error: 'Failed to fetch SDK documentation'
      });
    }
  });

  // Test SDK functionality
  router.post('/test/:language/:version?', [
    param('language')
      .trim()
      .notEmpty()
      .withMessage('Language parameter is required'),
    param('version')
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

      const { language, version } = req.params;
      const testResult = await sdkService.testSDK(language, version || 'latest');

      if (!testResult.success) {
        return res.status(400).json({
          success: false,
          error: testResult.error,
          results: testResult.results
        });
      }

      res.json({
        success: true,
        message: 'SDK tests completed',
        results: testResult.results
      });

    } catch (error) {
      console.error('Error testing SDK:', error);
      res.status(500).json({
        success: false,
        error: 'Failed to test SDK'
      });
    }
  });

  // Get SDK features
  router.get('/features/:language/:version?', [
    param('language')
      .trim()
      .notEmpty()
      .withMessage('Language parameter is required'),
    param('version')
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

      const { language, version } = req.params;
      const features = await sdkService.getSDKFeatures(language, version || 'latest');

      res.json({
        success: true,
        data: {
          language,
          version: version || 'latest',
          features
        }
      });

    } catch (error) {
      console.error('Error fetching SDK features:', error);
      res.status(500).json({
        success: false,
        error: 'Failed to fetch SDK features'
      });
    }
  });

  // Get SDK examples/snippets
  router.get('/examples/:language/:version?', [
    param('language')
      .trim()
      .notEmpty()
      .withMessage('Language parameter is required'),
    param('version')
      .optional()
      .trim(),
    query('category')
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

      const { language, version } = req.params;
      const { category } = req.query;

      // This would fetch SDK-specific examples
      // For now, return placeholder examples
      const examples = [
        {
          title: 'Basic Client Setup',
          description: 'Initialize the AI Agent client',
          category: 'setup',
          code: getExampleCode(language, 'basic-setup'),
          difficulty: 'beginner'
        },
        {
          title: 'Create Agent',
          description: 'Create a new AI agent',
          category: 'agents',
          code: getExampleCode(language, 'create-agent'),
          difficulty: 'beginner'
        },
        {
          title: 'Error Handling',
          description: 'Handle errors gracefully',
          category: 'error-handling',
          code: getExampleCode(language, 'error-handling'),
          difficulty: 'intermediate'
        }
      ];

      const filteredExamples = category ? 
        examples.filter(ex => ex.category === category) : 
        examples;

      res.json({
        success: true,
        data: {
          language,
          version: version || 'latest',
          examples: filteredExamples
        }
      });

    } catch (error) {
      console.error('Error fetching SDK examples:', error);
      res.status(500).json({
        success: false,
        error: 'Failed to fetch SDK examples'
      });
    }
  });

  // Get SDK installation instructions
  router.get('/install-instructions/:language', [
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

      const { language } = req.params;

      const instructions = getInstallationInstructions(language);

      res.json({
        success: true,
        data: {
          language,
          instructions
        }
      });

    } catch (error) {
      console.error('Error fetching installation instructions:', error);
      res.status(500).json({
        success: false,
        error: 'Failed to fetch installation instructions'
      });
    }
  });

  // Get SDK compatibility information
  router.get('/compatibility/:language', [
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

      const { language } = req.params;

      const compatibility = getCompatibilityInfo(language);

      res.json({
        success: true,
        data: {
          language,
          compatibility
        }
      });

    } catch (error) {
      console.error('Error fetching compatibility information:', error);
      res.status(500).json({
        success: false,
        error: 'Failed to fetch compatibility information'
      });
    }
  });

  // Generate custom SDK
  router.post('/generate', [
    body('language')
      .trim()
      .notEmpty()
      .withMessage('Language is required'),
    body('version')
      .optional()
      .trim(),
    body('features')
      .isArray()
      .withMessage('Features must be an array'),
    body('customization')
      .optional()
      .isObject()
      .withMessage('Customization must be an object')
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

      const { language, version, features, customization } = req.body;

      // This would implement custom SDK generation
      // For now, return a placeholder response
      res.json({
        success: true,
        message: 'Custom SDK generation started',
        data: {
          language,
          version: version || 'latest',
          features,
          status: 'generating',
          estimatedTime: '5-10 minutes'
        }
      });

    } catch (error) {
      console.error('Error generating custom SDK:', error);
      res.status(500).json({
        success: false,
        error: 'Failed to generate custom SDK'
      });
    }
  });

  return router;
}

// Helper functions
function getExampleCode(language: string, exampleType: string): string {
  const examples: Record<string, Record<string, string>> = {
    javascript: {
      'basic-setup': `const { AIAgentClient } = require('ai-agent-sdk-js');

const client = new AIAgentClient({
  apiKey: 'your-api-key',
  baseUrl: 'https://api.ai-agent.com'
});`,
      'create-agent': `const agent = await client.agents.create({
  name: 'My Agent',
  description: 'A helpful AI assistant',
  type: 'conversational'
});

console.log('Agent created:', agent.id);`,
      'error-handling': `try {
  const result = await client.agents.list();
  console.log('Success:', result);
} catch (error) {
  if (error.status === 401) {
    console.error('Authentication failed');
  } else if (error.status === 429) {
    console.error('Rate limit exceeded');
  } else {
    console.error('Error:', error.message);
  }
}`
    },
    python: {
      'basic-setup': `from ai_agent_sdk import AIAgentClient

client = AIAgentClient(
    api_key="your-api-key",
    base_url="https://api.ai-agent.com"
)`,
      'create-agent': `agent = client.agents.create(
    name="My Agent",
    description="A helpful AI assistant",
    type="conversational"
)

print(f"Agent created: {agent.id}")`,
      'error-handling': `try:
    result = client.agents.list()
    print("Success:", result)
except Exception as error:
    if hasattr(error, 'status_code'):
        if error.status_code == 401:
            print("Authentication failed")
        elif error.status_code == 429:
            print("Rate limit exceeded")
        else:
            print(f"Error: {error}")
    else:
        print(f"Error: {error}")`
    }
  };

  return examples[language]?.[exampleType] || '// Example not available';
}

function getInstallationInstructions(language: string): string {
  const instructions: Record<string, string> = {
    javascript: `# Installation Instructions for JavaScript SDK

## Using npm
\`\`\`bash
npm install ai-agent-sdk-js
\`\`\`

## Using yarn
\`\`\`bash
yarn add ai-agent-sdk-js
\`\`\`

## Usage
\`\`\`javascript
const { AIAgentClient } = require('ai-agent-sdk-js');

const client = new AIAgentClient({
  apiKey: 'your-api-key',
  baseUrl: 'https://api.ai-agent.com'
});
\`\`\``,
    python: `# Installation Instructions for Python SDK

## Using pip
\`\`\`bash
pip install ai-agent-sdk-py
\`\`\`

## Usage
\`\`\`python
from ai_agent_sdk import AIAgentClient

client = AIAgentClient(
    api_key="your-api-key",
    base_url="https://api.ai-agent.com"
)
\`\`\``,
    java: `# Installation Instructions for Java SDK

## Using Maven
\`\`\`xml
<dependency>
    <groupId>com.ai-agent</groupId>
    <artifactId>ai-agent-sdk-java</artifactId>
    <version>1.0.0</version>
</dependency>
\`\`\`

## Usage
\`\`\`java
import com.aiagent.sdk.AIAgentClient;

AIAgentClient client = new AIAgentClient.Builder()
    .apiKey("your-api-key")
    .baseUrl("https://api.ai-agent.com")
    .build();
\`\`\``
  };

  return instructions[language] || 'Installation instructions not available for this language.';
}

function getCompatibilityInfo(language: string): any {
  const compatibility: Record<string, any> = {
    javascript: {
      nodejs: '>=14.0.0',
      browsers: ['Chrome >= 60', 'Firefox >= 55', 'Safari >= 12'],
      frameworks: ['React', 'Vue.js', 'Angular', 'Express.js'],
      packageManagers: ['npm', 'yarn', 'pnpm']
    },
    python: {
      python: '>=3.7',
      frameworks: ['Django', 'Flask', 'FastAPI'],
      packageManagers: ['pip', 'poetry', 'pipenv']
    },
    java: {
      java: '>=8',
      frameworks: ['Spring Boot', 'Jakarta EE'],
      buildTools: ['Maven', 'Gradle']
    }
  };

  return compatibility[language] || { message: 'Compatibility information not available' };
}