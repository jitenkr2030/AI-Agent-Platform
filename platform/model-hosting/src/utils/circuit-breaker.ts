import { logger } from '../utils/logger';

interface CircuitBreakerOptions {
  timeout: number; // Request timeout in ms
  errorThresholdPercentage: number; // Percentage of failures to open circuit
  resetTimeout: number; // Time to wait before attempting to close circuit
  monitoringPeriod?: number; // Period to monitor failures in ms
  minimumNumberOfCalls?: number; // Minimum calls before evaluating failure rate
}

interface CircuitBreakerState {
  status: 'closed' | 'open' | 'half-open';
  failureCount: number;
  successCount: number;
  nextAttempt: number;
  lastFailureTime?: number;
}

export class CircuitBreaker {
  private options: CircuitBreakerOptions;
  private state: CircuitBreakerState;
  private eventListeners: Map<string, Function[]> = new Map();

  constructor(options: Partial<CircuitBreakerOptions> = {}) {
    this.options = {
      timeout: 60000, // 1 minute
      errorThresholdPercentage: 50,
      resetTimeout: 30000, // 30 seconds
      monitoringPeriod: 60000, // 1 minute
      minimumNumberOfCalls: 5,
      ...options
    };

    this.state = {
      status: 'closed',
      failureCount: 0,
      successCount: 0,
      nextAttempt: Date.now()
    };

    // Start monitoring period reset
    setTimeout(() => this.resetMonitoringPeriod(), this.options.monitoringPeriod);
  }

  async execute<T>(fn: () => Promise<T>): Promise<T> {
    // Check if circuit is open
    if (this.state.status === 'open') {
      if (Date.now() >= this.state.nextAttempt) {
        // Move to half-open state
        this.state.status = 'half-open';
        this.emit('half-open');
      } else {
        throw new Error('Circuit breaker is open');
      }
    }

    // Execute function with timeout
    const timeoutPromise = new Promise<never>((_, reject) => {
      setTimeout(() => reject(new Error('Function timeout')), this.options.timeout);
    });

    try {
      const result = await Promise.race([fn(), timeoutPromise]);
      
      // Function succeeded
      this.onSuccess();
      return result;

    } catch (error) {
      // Function failed
      this.onFailure();
      throw error;
    }
  }

  private onSuccess(): void {
    this.state.failureCount = 0;
    
    if (this.state.status === 'half-open') {
      // Close circuit after successful call in half-open state
      this.state.status = 'closed';
      this.emit('closed');
    }
  }

  private onFailure(): void {
    this.state.failureCount++;
    this.state.lastFailureTime = Date.now();
    
    // Calculate failure rate
    const totalCalls = this.state.failureCount + this.state.successCount;
    
    if (this.state.status === 'half-open') {
      // Immediately open circuit on first failure in half-open state
      this.state.status = 'open';
      this.state.nextAttempt = Date.now() + this.options.resetTimeout;
      this.emit('open');
    } else if (
      totalCalls >= this.options.minimumNumberOfCalls! &&
      (this.state.failureCount / totalCalls) * 100 >= this.options.errorThresholdPercentage
    ) {
      // Open circuit based on failure rate
      this.state.status = 'open';
      this.state.nextAttempt = Date.now() + this.options.resetTimeout;
      this.emit('open');
    }
  }

  private resetMonitoringPeriod(): void {
    this.state.failureCount = 0;
    this.state.successCount = 0;
    
    // Schedule next reset
    setTimeout(() => this.resetMonitoringPeriod(), this.options.monitoringPeriod);
  }

  // Event handling
  on(event: 'closed' | 'open' | 'half-open', callback: () => void): void {
    if (!this.eventListeners.has(event)) {
      this.eventListeners.set(event, []);
    }
    this.eventListeners.get(event)!.push(callback);
  }

  private emit(event: 'closed' | 'open' | 'half-open'): void {
    const listeners = this.eventListeners.get(event) || [];
    listeners.forEach(callback => callback());
    logger.info(`Circuit breaker state changed to ${event}`);
  }

  // Getters
  getStatus(): string {
    return this.state.status;
  }

  getFailureCount(): number {
    return this.state.failureCount;
  }

  getSuccessCount(): number {
    return this.state.successCount;
  }

  getLastFailureTime(): number | undefined {
    return this.state.lastFailureTime;
  }

  // Manual operations
  reset(): void {
    this.state = {
      status: 'closed',
      failureCount: 0,
      successCount: 0,
      nextAttempt: Date.now()
    };
    this.emit('closed');
  }

  forceOpen(): void {
    this.state.status = 'open';
    this.state.nextAttempt = Date.now() + this.options.resetTimeout;
    this.emit('open');
  }

  forceClosed(): void {
    this.state.status = 'closed';
    this.state.failureCount = 0;
    this.state.successCount = 0;
    this.emit('closed');
  }
}