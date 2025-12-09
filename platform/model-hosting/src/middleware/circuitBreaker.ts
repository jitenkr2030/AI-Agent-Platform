import { Request, Response, NextFunction } from 'express';
import { CircuitBreaker } from '../utils/circuit-breaker';
import { logger } from '../utils/logger';

interface CircuitBreakerConfig {
  timeout: number;
  errorThresholdPercentage: number;
  resetTimeout: number;
}

// Registry of circuit breakers for different services
const circuitBreakers = new Map<string, CircuitBreaker>();

// Default configurations for different services
const defaultConfigs: Record<string, CircuitBreakerConfig> = {
  openai: {
    timeout: 30000,
    errorThresholdPercentage: 50,
    resetTimeout: 60000
  },
  anthropic: {
    timeout: 30000,
    errorThresholdPercentage: 50,
    resetTimeout: 60000
  },
  database: {
    timeout: 10000,
    errorThresholdPercentage: 30,
    resetTimeout: 30000
  },
  redis: {
    timeout: 5000,
    errorThresholdPercentage: 40,
    resetTimeout: 30000
  },
  custom_model: {
    timeout: 60000,
    errorThresholdPercentage: 60,
    resetTimeout: 120000
  }
};

function getCircuitBreaker(serviceName: string): CircuitBreaker {
  if (!circuitBreakers.has(serviceName)) {
    const config = defaultConfigs[serviceName] || {
      timeout: 30000,
      errorThresholdPercentage: 50,
      resetTimeout: 60000
    };
    
    const circuitBreaker = new CircuitBreaker(config);
    
    // Log circuit breaker state changes
    circuitBreaker.on('open', () => {
      logger.warn(`Circuit breaker opened for service: ${serviceName}`);
    });
    
    circuitBreaker.on('half-open', () => {
      logger.info(`Circuit breaker half-open for service: ${serviceName}`);
    });
    
    circuitBreaker.on('closed', () => {
      logger.info(`Circuit breaker closed for service: ${serviceName}`);
    });
    
    circuitBreakers.set(serviceName, circuitBreaker);
  }
  
  return circuitBreakers.get(serviceName)!;
}

export function circuitBreakerMiddleware(serviceName?: string) {
  return (req: Request, res: Response, next: NextFunction) => {
    // Determine service name from request or use provided name
    const targetService = serviceName || determineServiceFromRequest(req);
    
    if (!targetService) {
      return next(); // No circuit breaker needed
    }
    
    const circuitBreaker = getCircuitBreaker(targetService);
    
    // Override res.json to catch response errors
    const originalJson = res.json;
    res.json = function(body: any) {
      // Check if response indicates an error
      if (body && body.success === false && body.error) {
        circuitBreaker.onFailure();
      }
      
      return originalJson.call(this, body);
    };
    
    // Store circuit breaker in request for manual use
    req.circuitBreaker = circuitBreaker;
    req.targetService = targetService;
    
    next();
  };
}

function determineServiceFromRequest(req: Request): string | null {
  // Determine service based on request path or headers
  const path = req.path.toLowerCase();
  
  if (path.includes('inference') || path.includes('models')) {
    // Extract model provider from request body if available
    if (req.body && req.body.modelId) {
      const modelId = req.body.modelId.toLowerCase();
      if (modelId.includes('gpt') || modelId.includes('openai')) {
        return 'openai';
      } else if (modelId.includes('claude') || modelId.includes('anthropic')) {
        return 'anthropic';
      } else if (modelId.includes('custom')) {
        return 'custom_model';
      }
    }
    return 'openai'; // Default to OpenAI for inference
  }
  
  if (path.includes('database') || path.includes('query')) {
    return 'database';
  }
  
  if (path.includes('cache') || path.includes('redis')) {
    return 'redis';
  }
  
  return null;
}

// Extend Request interface to include circuit breaker
declare global {
  namespace Express {
    interface Request {
      circuitBreaker?: CircuitBreaker;
      targetService?: string;
    }
  }
}

// Helper to execute protected calls
export async function executeWithCircuitBreaker<T>(
  serviceName: string,
  operation: () => Promise<T>
): Promise<T> {
  const circuitBreaker = getCircuitBreaker(serviceName);
  return await circuitBreaker.execute(operation);
}

// Helper to check circuit breaker status
export function getCircuitBreakerStatus(serviceName: string): any {
  const circuitBreaker = circuitBreakers.get(serviceName);
  if (!circuitBreaker) {
    return { status: 'not_found' };
  }
  
  return {
    status: circuitBreaker.getStatus(),
    failureCount: circuitBreaker.getFailureCount(),
    successCount: circuitBreaker.getSuccessCount(),
    lastFailureTime: circuitBreaker.getLastFailureTime()
  };
}