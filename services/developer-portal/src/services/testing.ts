import { spawn } from 'node-pty';
import Docker from 'dockerode';
import fs from 'fs-extra';
import path from 'path';
import winston from 'winston';
import { DatabaseService, ITestingSession } from './database';
import { RedisService } from './redis';

export interface TestingEnvironment {
  id: string;
  name: string;
  type: 'docker' | 'local' | 'remote';
  status: 'running' | 'stopped' | 'error';
  config: {
    baseUrl: string;
    apiKey?: string;
    timeout?: number;
    retries?: number;
  };
  resources: {
    cpu?: string;
    memory?: string;
    disk?: string;
  };
  createdAt: Date;
  lastUsed?: Date;
}

export interface TestRequest {
  method: string;
  url: string;
  headers?: Record<string, string>;
  body?: any;
  timeout?: number;
  followRedirects?: boolean;
}

export interface TestResponse {
  status: number;
  statusText: string;
  headers: Record<string, string>;
  body: any;
  duration: number;
  size: number;
}

export interface TestResult {
  success: boolean;
  request: TestRequest;
  response?: TestResponse;
  error?: string;
  timestamp: Date;
}

export class TestingService {
  private logger = winston.createLogger({
    level: 'info',
    format: winston.format.combine(
      winston.format.timestamp(),
      winston.format.json()
    ),
    transports: [
      new winston.transports.Console()
    ]
  });

  private docker: Docker;
  private readonly TEST_DIR = path.join(__dirname, '../../testing');
  private readonly ENVIRONMENTS_DIR = path.join(this.TEST_DIR, 'environments');
  private readonly SCRIPTS_DIR = path.join(this.TEST_DIR, 'scripts');

  constructor(
    private database: DatabaseService,
    private redis: RedisService
  ) {
    this.docker = new Docker();
    this.ensureDirectories();
  }

  private async ensureDirectories(): Promise<void> {
    try {
      await fs.ensureDir(this.TEST_DIR);
      await fs.ensureDir(this.ENVIRONMENTS_DIR);
      await fs.ensureDir(this.SCRIPTS_DIR);
    } catch (error) {
      this.logger.error('Error creating testing directories:', error);
    }
  }

  // Create testing environment
  async createEnvironment(data: {
    name: string;
    type: 'docker' | 'local' | 'remote';
    config: {
      baseUrl: string;
      apiKey?: string;
      timeout?: number;
      retries?: number;
    };
    resources?: {
      cpu?: string;
      memory?: string;
      disk?: string;
    };
  }): Promise<TestingEnvironment | null> {
    try {
      const environmentId = this.generateId();
      
      const environment: TestingEnvironment = {
        id: environmentId,
        name: data.name,
        type: data.type,
        status: 'stopped',
        config: {
          baseUrl: data.config.baseUrl,
          apiKey: data.config.apiKey,
          timeout: data.config.timeout || 30000,
          retries: data.config.retries || 3,
          ...data.config
        },
        resources: data.resources || {},
        createdAt: new Date()
      };

      // Store in Redis for quick access
      await this.redis.createTestingEnvironment(environmentId, environment);

      // Create Docker container if type is docker
      if (data.type === 'docker') {
        await this.createDockerEnvironment(environment);
      }

      this.logger.info(`Testing environment created: ${environmentId}`);

      return environment;
    } catch (error) {
      this.logger.error('Error creating testing environment:', error);
      return null;
    }
  }

  // Get testing environment
  async getEnvironment(environmentId: string): Promise<TestingEnvironment | null> {
    try {
      return await this.redis.getTestingEnvironment<TestingEnvironment>(environmentId);
    } catch (error) {
      this.logger.error(`Error getting environment ${environmentId}:`, error);
      return null;
    }
  }

  // List all environments
  async listEnvironments(): Promise<TestingEnvironment[]> {
    try {
      // This would need to be implemented with proper environment listing
      // For now, return empty array as placeholder
      return [];
    } catch (error) {
      this.logger.error('Error listing environments:', error);
      return [];
    }
  }

  // Start environment
  async startEnvironment(environmentId: string): Promise<boolean> {
    try {
      const environment = await this.getEnvironment(environmentId);
      if (!environment) {
        return false;
      }

      if (environment.type === 'docker') {
        await this.startDockerEnvironment(environmentId);
      }

      // Update status
      environment.status = 'running';
      environment.lastUsed = new Date();
      await this.redis.createTestingEnvironment(environmentId, environment);

      this.logger.info(`Environment started: ${environmentId}`);

      return true;
    } catch (error) {
      this.logger.error(`Error starting environment ${environmentId}:`, error);
      return false;
    }
  }

  // Stop environment
  async stopEnvironment(environmentId: string): Promise<boolean> {
    try {
      const environment = await this.getEnvironment(environmentId);
      if (!environment) {
        return false;
      }

      if (environment.type === 'docker') {
        await this.stopDockerEnvironment(environmentId);
      }

      // Update status
      environment.status = 'stopped';
      await this.redis.createTestingEnvironment(environmentId, environment);

      this.logger.info(`Environment stopped: ${environmentId}`);

      return true;
    } catch (error) {
      this.logger.error(`Error stopping environment ${environmentId}:`, error);
      return false;
    }
  }

  // Delete environment
  async deleteEnvironment(environmentId: string): Promise<boolean> {
    try {
      const environment = await this.getEnvironment(environmentId);
      if (!environment) {
        return false;
      }

      // Stop if running
      if (environment.status === 'running') {
        await this.stopEnvironment(environmentId);
      }

      // Clean up Docker container if exists
      if (environment.type === 'docker') {
        await this.cleanupDockerEnvironment(environmentId);
      }

      // Remove from Redis
      await this.redis.deleteTestingEnvironment(environmentId);

      this.logger.info(`Environment deleted: ${environmentId}`);

      return true;
    } catch (error) {
      this.logger.error(`Error deleting environment ${environmentId}:`, error);
      return false;
    }
  }

  // Execute test request
  async executeRequest(
    developerId: string,
    environmentId: string,
    request: TestRequest
  ): Promise<TestResult> {
    try {
      const startTime = Date.now();
      const environment = await this.getEnvironment(environmentId);
      
      if (!environment) {
        throw new Error('Environment not found');
      }

      if (environment.status !== 'running') {
        throw new Error('Environment is not running');
      }

      // Execute request using appropriate method
      let response: TestResponse;
      
      if (environment.type === 'docker') {
        response = await this.executeRequestInDocker(environmentId, request);
      } else {
        response = await this.executeRequestDirect(environment, request);
      }

      const duration = Date.now() - startTime;
      response.duration = duration;

      // Store test session in database
      await this.database.createTestingSession({
        developerId,
        endpoint: request.url,
        method: request.method,
        requestData: request,
        responseData: response,
        statusCode: response.status,
        executionTime: duration,
        isSuccessful: response.status >= 200 && response.status < 300
      });

      const result: TestResult = {
        success: response.status >= 200 && response.status < 300,
        request,
        response,
        timestamp: new Date()
      };

      this.logger.info(`Test request executed: ${request.method} ${request.url}`);

      return result;
    } catch (error) {
      const result: TestResult = {
        success: false,
        request,
        error: error instanceof Error ? error.message : 'Unknown error',
        timestamp: new Date()
      };

      // Store failed test session
      await this.database.createTestingSession({
        developerId,
        endpoint: request.url,
        method: request.method,
        requestData: request,
        error: result.error,
        isSuccessful: false
      });

      this.logger.error('Error executing test request:', error);

      return result;
    }
  }

  // Execute multiple requests (batch testing)
  async executeBatch(
    developerId: string,
    environmentId: string,
    requests: TestRequest[]
  ): Promise<TestResult[]> {
    try {
      const results: TestResult[] = [];
      
      for (const request of requests) {
        const result = await this.executeRequest(developerId, environmentId, request);
        results.push(result);
        
        // Add delay between requests to avoid overwhelming the API
        if (requests.indexOf(request) < requests.length - 1) {
          await this.delay(1000);
        }
      }

      return results;
    } catch (error) {
      this.logger.error('Error executing batch requests:', error);
      throw error;
    }
  }

  // Create test script
  async createTestScript(
    name: string,
    language: string,
    code: string,
    environmentId: string
  ): Promise<string | null> {
    try {
      const scriptId = this.generateId();
      const scriptPath = path.join(this.SCRIPTS_DIR, `${scriptId}.${this.getFileExtension(language)}`);
      
      await fs.writeFile(scriptPath, code);

      // Store script metadata
      const scriptData = {
        id: scriptId,
        name,
        language,
        code,
        environmentId,
        createdAt: new Date()
      };

      // This would be stored in database in a real implementation
      this.logger.info(`Test script created: ${scriptId}`);

      return scriptPath;
    } catch (error) {
      this.logger.error('Error creating test script:', error);
      return null;
    }
  }

  // Execute test script
  async executeScript(
    developerId: string,
    scriptId: string,
    environmentId: string
  ): Promise<{ success: boolean; output: string; error?: string }> {
    try {
      const scriptPath = path.join(this.SCRIPTS_DIR, `${scriptId}.js`); // Assuming JavaScript for now
      
      if (!(await fs.pathExists(scriptPath))) {
        throw new Error('Script not found');
      }

      const environment = await this.getEnvironment(environmentId);
      if (!environment) {
        throw new Error('Environment not found');
      }

      // Execute script in isolated environment
      const output = await this.executeScriptInSandbox(scriptPath, environment);

      return {
        success: true,
        output
      };
    } catch (error) {
      this.logger.error('Error executing test script:', error);
      return {
        success: false,
        output: '',
        error: error instanceof Error ? error.message : 'Unknown error'
      };
    }
  }

  // Get developer testing history
  async getTestingHistory(
    developerId: string,
    limit: number = 50
  ): Promise<ITestingSession[]> {
    try {
      return await this.database.getDeveloperTestingHistory(developerId, limit);
    } catch (error) {
      this.logger.error('Error getting testing history:', error);
      return [];
    }
  }

  // Generate test report
  async generateTestReport(developerId: string, environmentId?: string): Promise<any> {
    try {
      const sessions = await this.database.getDeveloperTestingHistory(developerId, 100);
      
      let filteredSessions = sessions;
      if (environmentId) {
        // Filter by environment (would need environment ID in session model)
        filteredSessions = sessions; // Placeholder
      }

      const totalTests = filteredSessions.length;
      const successfulTests = filteredSessions.filter(s => s.isSuccessful).length;
      const failedTests = totalTests - successfulTests;
      
      const avgResponseTime = filteredSessions
        .filter(s => s.executionTime)
        .reduce((sum, s) => sum + (s.executionTime || 0), 0) / (totalTests || 1);

      const endpoints = [...new Set(filteredSessions.map(s => s.endpoint))];
      const methods = [...new Set(filteredSessions.map(s => s.method))];

      return {
        summary: {
          totalTests,
          successfulTests,
          failedTests,
          successRate: totalTests > 0 ? (successfulTests / totalTests) * 100 : 0,
          averageResponseTime: Math.round(avgResponseTime)
        },
        details: {
          uniqueEndpoints: endpoints.length,
          uniqueMethods: methods.length,
          topEndpoints: this.getTopEndpoints(filteredSessions),
          methodDistribution: this.getMethodDistribution(filteredSessions)
        },
        recentTests: filteredSessions.slice(0, 10)
      };
    } catch (error) {
      this.logger.error('Error generating test report:', error);
      return null;
    }
  }

  // Get testing statistics
  async getTestingStats(): Promise<any> {
    try {
      // This would aggregate statistics across all developers
      return {
        totalEnvironments: 0,
        activeEnvironments: 0,
        totalTestsExecuted: 0,
        averageSuccessRate: 0,
        popularEndpoints: []
      };
    } catch (error) {
      this.logger.error('Error getting testing stats:', error);
      return null;
    }
  }

  // Private helper methods
  private async createDockerEnvironment(environment: TestingEnvironment): Promise<void> {
    try {
      const containerName = `test-env-${environment.id}`;
      
      // Create container with necessary tools
      const container = await this.docker.createContainer({
        Image: 'node:18-alpine',
        name: containerName,
        Cmd: ['sh', '-c', 'sleep infinity'],
        HostConfig: {
          Memory: this.parseMemory(environment.resources.memory || '512m'),
          CpuPeriod: 100000,
          CpuQuota: parseInt((environment.resources.cpu || '0.5').replace('m', '')) * 1000
        },
        Env: [
          `BASE_URL=${environment.config.baseUrl}`,
          `API_KEY=${environment.config.apiKey || ''}`
        ]
      });

      environment.status = 'stopped';
    } catch (error) {
      this.logger.error('Error creating Docker environment:', error);
      environment.status = 'error';
    }
  }

  private async startDockerEnvironment(environmentId: string): Promise<void> {
    try {
      const containerName = `test-env-${environmentId}`;
      const containers = await this.docker.listContainers({ names: [containerName] });
      
      if (containers.length > 0) {
        const container = this.docker.getContainer(containers[0].Id);
        await container.start();
      }
    } catch (error) {
      this.logger.error('Error starting Docker environment:', error);
      throw error;
    }
  }

  private async stopDockerEnvironment(environmentId: string): Promise<void> {
    try {
      const containerName = `test-env-${environmentId}`;
      const containers = await this.docker.listContainers({ names: [containerName] });
      
      if (containers.length > 0) {
        const container = this.docker.getContainer(containers[0].Id);
        await container.stop();
      }
    } catch (error) {
      this.logger.error('Error stopping Docker environment:', error);
      throw error;
    }
  }

  private async cleanupDockerEnvironment(environmentId: string): Promise<void> {
    try {
      const containerName = `test-env-${environmentId}`;
      const containers = await this.docker.listContainers({ names: [containerName] });
      
      if (containers.length > 0) {
        const container = this.docker.getContainer(containers[0].Id);
        await container.remove({ force: true });
      }
    } catch (error) {
      this.logger.error('Error cleaning up Docker environment:', error);
    }
  }

  private async executeRequestInDocker(environmentId: string, request: TestRequest): Promise<TestResponse> {
    // This would execute the request within the Docker container
    // For now, return a placeholder response
    return {
      status: 200,
      statusText: 'OK',
      headers: { 'content-type': 'application/json' },
      body: { message: 'Request executed in Docker' },
      duration: 0,
      size: 0
    };
  }

  private async executeRequestDirect(environment: TestingEnvironment, request: TestRequest): Promise<TestResponse> {
    // This would make the actual HTTP request
    // For now, return a placeholder response
    return {
      status: 200,
      statusText: 'OK',
      headers: { 'content-type': 'application/json' },
      body: { message: 'Request executed directly' },
      duration: 0,
      size: 0
    };
  }

  private async executeScriptInSandbox(scriptPath: string, environment: TestingEnvironment): Promise<string> {
    return new Promise((resolve, reject) => {
      const pty = spawn('node', [scriptPath], {
        cols: 80,
        rows: 30,
        cwd: path.dirname(scriptPath),
        env: {
          ...process.env,
          BASE_URL: environment.config.baseUrl,
          API_KEY: environment.config.apiKey || '',
          TIMEOUT: environment.config.timeout?.toString() || '30000'
        }
      });

      let output = '';

      pty.on('data', (data) => {
        output += data.toString();
      });

      pty.on('exit', (code) => {
        if (code === 0) {
          resolve(output);
        } else {
          reject(new Error(`Script exited with code ${code}: ${output}`));
        }
      });

      pty.on('error', (error) => {
        reject(error);
      });
    });
  }

  private generateId(): string {
    return Math.random().toString(36).substr(2, 9);
  }

  private getFileExtension(language: string): string {
    const extensions: Record<string, string> = {
      javascript: 'js',
      typescript: 'ts',
      python: 'py',
      bash: 'sh'
    };

    return extensions[language] || 'js';
  }

  private delay(ms: number): Promise<void> {
    return new Promise(resolve => setTimeout(resolve, ms));
  }

  private parseMemory(memoryStr: string): number {
    const match = memoryStr.match(/^(\d+)([kmg]?)$/i);
    if (!match) return 512 * 1024 * 1024; // Default 512MB

    const value = parseInt(match[1]);
    const unit = match[2].toLowerCase();

    switch (unit) {
      case 'k': return value * 1024;
      case 'm': return value * 1024 * 1024;
      case 'g': return value * 1024 * 1024 * 1024;
      default: return value;
    }
  }

  private getTopEndpoints(sessions: ITestingSession[]): Array<{ endpoint: string; count: number }> {
    const endpointCounts: Record<string, number> = {};
    
    sessions.forEach(session => {
      endpointCounts[session.endpoint] = (endpointCounts[session.endpoint] || 0) + 1;
    });

    return Object.entries(endpointCounts)
      .sort(([, a], [, b]) => b - a)
      .slice(0, 10)
      .map(([endpoint, count]) => ({ endpoint, count }));
  }

  private getMethodDistribution(sessions: ITestingSession[]): Record<string, number> {
    const methodCounts: Record<string, number> = {};
    
    sessions.forEach(session => {
      methodCounts[session.method] = (methodCounts[session.method] || 0) + 1;
    });

    return methodCounts;
  }

  // Health check
  async healthCheck(): Promise<boolean> {
    try {
      // Test Docker connection
      try {
        await this.docker.ping();
      } catch (error) {
        this.logger.warn('Docker health check failed:', error);
        // Continue even if Docker is not available
      }

      // Test database connection
      const dbHealth = await this.database.healthCheck();
      
      // Test Redis connection
      const redisHealth = await this.redis.healthCheck();

      return dbHealth && redisHealth;
    } catch (error) {
      this.logger.error('Testing service health check failed:', error);
      return false;
    }
  }
}