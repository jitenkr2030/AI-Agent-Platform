import { Request, Response, NextFunction } from 'express';
import winston from 'winston';

interface ServiceCircuitBreaker {
  state: 'CLOSED' | 'OPEN' | 'HALF_OPEN';
  failures: number;
  lastFailureTime: number;
  successThreshold: number;
  failureThreshold: number;
  timeout: number;
}

class CircuitBreakerRegistry {
  private breakers: Map<string, ServiceCircuitBreaker> = new Map();

  getBreaker(serviceName: string): ServiceCircuitBreaker {
    if (!this.breakers.has(serviceName)) {
      this.breakers.set(serviceName, {
        state: 'CLOSED',
        failures: 0,
        lastFailureTime: 0,
        successThreshold: 3,
        failureThreshold: 5,
        timeout: 60000 // 1 minute
      });
    }
    return this.breakers.get(serviceName)!;
  }

  recordSuccess(serviceName: string): void {
    const breaker = this.getBreaker(serviceName);
    breaker.failures = 0;
    
    if (breaker.state === 'HALF_OPEN') {
      breaker.state = 'CLOSED';
    }
  }

  recordFailure(serviceName: string): void {
    const breaker = this.getBreaker(serviceName);
    breaker.failures++;
    breaker.lastFailureTime = Date.now();

    if (breaker.failures >= breaker.failureThreshold) {
      breaker.state = 'OPEN';
    }
  }

  canExecute(serviceName: string): boolean {
    const breaker = this.getBreaker(serviceName);
    
    if (breaker.state === 'CLOSED') {
      return true;
    }
    
    if (breaker.state === 'OPEN') {
      const timeSinceLastFailure = Date.now() - breaker.lastFailureTime;
      if (timeSinceLastFailure > breaker.timeout) {
        breaker.state = 'HALF_OPEN';
        return true;
      }
      return false;
    }
    
    return breaker.state === 'HALF_OPEN';
  }
}

const circuitBreakerRegistry = new CircuitBreakerRegistry();

export const circuitBreaker = () => {
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    // Add circuit breaker functionality to fetch/axios
    const originalFetch = global.fetch;
    
    global.fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
      const url = typeof input === 'string' ? input : input.toString();
      
      // Extract service name from URL (this is a simple heuristic)
      let serviceName = 'external';
      if (url.includes('openai.com')) serviceName = 'openai';
      else if (url.includes('anthropic.com')) serviceName = 'anthropic';
      else if (url.includes('vector-db')) serviceName = 'vector-db';
      else if (url.includes('model-hosting')) serviceName = 'model-hosting';
      
      const breaker = circuitBreakerRegistry.getBreaker(serviceName);
      
      if (!circuitBreakerRegistry.canExecute(serviceName)) {
        throw new Error(`Circuit breaker is OPEN for service: ${serviceName}`);
      }
      
      try {
        const response = await originalFetch(input, init);
        
        if (response.ok) {
          circuitBreakerRegistry.recordSuccess(serviceName);
        } else {
          circuitBreakerRegistry.recordFailure(serviceName);
        }
        
        return response;
      } catch (error) {
        circuitBreakerRegistry.recordFailure(serviceName);
        throw error;
      }
    };

    next();
  };
};

export const getCircuitBreakerStatus = (serviceName: string): ServiceCircuitBreaker => {
  return circuitBreakerRegistry.getBreaker(serviceName);
};

export const resetCircuitBreaker = (serviceName: string): void => {
  const breaker = circuitBreakerRegistry.getBreaker(serviceName);
  breaker.state = 'CLOSED';
  breaker.failures = 0;
  breaker.lastFailureTime = 0;
};