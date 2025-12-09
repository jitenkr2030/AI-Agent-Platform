import { EventEmitter } from 'events';
import { logger } from '../utils/logger';
import { GPUManager, GPUAllocation } from './gpu-manager';

export interface ModelInstance {
  id: string;
  modelId: string;
  gpuId: string;
  status: 'starting' | 'ready' | 'busy' | 'stopping' | 'error';
  requests: Set<string>; // Active request IDs
  maxConcurrentRequests: number;
  currentLoad: number; // 0-1
  lastHealthCheck: Date;
  startupTime: Date;
  metadata?: Record<string, any>;
}

export interface LoadBalancingStrategy {
  name: string;
  selectInstance(instances: ModelInstance[], requestId: string): ModelInstance | null;
}

export interface ScalingPolicy {
  minReplicas: number;
  maxReplicas: number;
  scaleUpThreshold: number; // Load threshold to scale up (0-1)
  scaleDownThreshold: number; // Load threshold to scale down (0-1)
  scaleUpCooldown: number; // Seconds
  scaleDownCooldown: number; // Seconds
  targetUtilization: number; // Target CPU/GPU utilization (0-1)
}

export class LoadBalancer extends EventEmitter {
  private instances: Map<string, ModelInstance> = new Map();
  private instancesByModel: Map<string, Set<string>> = new Map();
  private scalingPolicies: Map<string, ScalingPolicy> = new Map();
  private strategies: Map<string, LoadBalancingStrategy> = new Map();
  private gpuManager: GPUManager;
  private isInitialized = false;
  private healthCheckInterval: NodeJS.Timeout | null = null;
  private scalingInterval: NodeJS.Timeout | null = null;

  constructor(gpuManager?: GPUManager) {
    super();
    this.gpuManager = gpuManager || new GPUManager();
    this.setupStrategies();
    this.setupEventHandlers();
  }

  async initialize(): Promise<void> {
    logger.info('Initializing Load Balancer');
    
    try {
      // Ensure GPU Manager is initialized
      if (!this.gpuManager.isReady()) {
        await this.gpuManager.initialize();
      }
      
      // Start health checking
      this.startHealthChecks();
      
      // Start auto-scaling
      this.startAutoScaling();
      
      this.isInitialized = true;
      this.emit('initialized');
      
      logger.info('Load Balancer initialized');
    } catch (error) {
      logger.error('Failed to initialize Load Balancer:', error);
      throw error;
    }
  }

  async shutdown(): Promise<void> {
    logger.info('Shutting down Load Balancer');
    
    if (this.healthCheckInterval) {
      clearInterval(this.healthCheckInterval);
      this.healthCheckInterval = null;
    }
    
    if (this.scalingInterval) {
      clearInterval(this.scalingInterval);
      this.scalingInterval = null;
    }
    
    // Stop all instances
    for (const instance of this.instances.values()) {
      await this.stopInstance(instance.id);
    }
    
    this.isInitialized = false;
    this.emit('shutdown');
  }

  isReady(): boolean {
    return this.isInitialized;
  }

  private setupStrategies(): void {
    // Round Robin Strategy
    this.strategies.set('round-robin', {
      name: 'round-robin',
      selectInstance: (instances, requestId) => {
        const readyInstances = instances.filter(i => i.status === 'ready' && i.currentLoad < 1);
        if (readyInstances.length === 0) return null;
        
        // Simple round robin based on request ID hash
        const index = parseInt(requestId.replace(/\D/g, '')) % readyInstances.length;
        return readyInstances[index];
      }
    });

    // Least Loaded Strategy
    this.strategies.set('least-loaded', {
      name: 'least-loaded',
      selectInstance: (instances, requestId) => {
        const readyInstances = instances.filter(i => i.status === 'ready' && i.currentLoad < 1);
        if (readyInstances.length === 0) return null;
        
        return readyInstances.sort((a, b) => a.currentLoad - b.currentLoad)[0];
      }
    });

    // Weighted Round Robin Strategy
    this.strategies.set('weighted', {
      name: 'weighted',
      selectInstance: (instances, requestId) => {
        const readyInstances = instances.filter(i => i.status === 'ready' && i.currentLoad < 1);
        if (readyInstances.length === 0) return null;
        
        // Weight instances by available capacity
        const weights = readyInstances.map(instance => ({
          instance,
          weight: (1 - instance.currentLoad) * (instance.maxConcurrentRequests - instance.requests.size)
        }));
        
        const totalWeight = weights.reduce((sum, w) => sum + w.weight, 0);
        if (totalWeight === 0) return readyInstances[0];
        
        // Random selection based on weights
        let random = Math.random() * totalWeight;
        for (const { instance, weight } of weights) {
          if (random <= weight) {
            return instance;
          }
          random -= weight;
        }
        
        return readyInstances[0];
      }
    });
  }

  private setupEventHandlers(): void {
    this.on('instance-status-changed', (instanceId: string, oldStatus: string, newStatus: string) => {
      logger.info(`Instance ${instanceId} status changed: ${oldStatus} -> ${newStatus}`);
    });
  }

  private startHealthChecks(): void {
    this.healthCheckInterval = setInterval(async () => {
      await this.performHealthChecks();
    }, 30000); // Check every 30 seconds
  }

  private startAutoScaling(): void {
    this.scalingInterval = setInterval(async () => {
      await this.performAutoScaling();
    }, 60000); // Check every minute
  }

  private async performHealthChecks(): Promise<void> {
    for (const instance of this.instances.values()) {
      try {
        if (instance.status === 'ready' || instance.status === 'busy') {
          const isHealthy = await this.checkInstanceHealth(instance);
          
          if (!isHealthy && instance.status !== 'error') {
            const oldStatus = instance.status;
            instance.status = 'error';
            instance.lastHealthCheck = new Date();
            this.emit('instance-status-changed', instance.id, oldStatus, 'error');
          } else {
            instance.lastHealthCheck = new Date();
          }
        }
      } catch (error) {
        logger.error(`Health check failed for instance ${instance.id}:`, error);
        
        if (instance.status !== 'error') {
          const oldStatus = instance.status;
          instance.status = 'error';
          this.emit('instance-status-changed', instance.id, oldStatus, 'error');
        }
      }
    }
  }

  private async checkInstanceHealth(instance: ModelInstance): Promise<boolean> {
    // In production, this would ping the actual model instance endpoint
    // For now, we'll simulate health checks based on recent activity
    
    const timeSinceLastCheck = Date.now() - instance.lastHealthCheck.getTime();
    if (timeSinceLastCheck > 120000) { // 2 minutes
      return false;
    }
    
    // Check if instance is overloaded
    if (instance.currentLoad > 1.0) {
      return false;
    }
    
    return true;
  }

  private async performAutoScaling(): Promise<void> {
    for (const [modelId, policy] of this.scalingPolicies.entries()) {
      try {
        await this.evaluateScalingForModel(modelId, policy);
      } catch (error) {
        logger.error(`Auto-scaling evaluation failed for model ${modelId}:`, error);
      }
    }
  }

  private async evaluateScalingForModel(modelId: string, policy: ScalingPolicy): Promise<void> {
    const modelInstances = this.getInstancesByModel(modelId);
    const readyInstances = modelInstances.filter(i => i.status === 'ready');
    
    if (readyInstances.length === 0) {
      // No ready instances, scale up
      await this.scaleUp(modelId, policy.minReplicas);
      return;
    }
    
    // Calculate average load
    const averageLoad = readyInstances.reduce((sum, instance) => sum + instance.currentLoad, 0) / readyInstances.length;
    const totalRequests = Array.from(readyInstances).reduce((sum, instance) => sum + instance.requests.size, 0);
    
    // Scale up logic
    if (averageLoad > policy.scaleUpThreshold || totalRequests > readyInstances.length * 2) {
      const canScaleUp = readyInstances.length < policy.maxReplicas;
      
      if (canScaleUp) {
        await this.scaleUp(modelId, 1);
        logger.info(`Scaled up model ${modelId} due to high load (${averageLoad.toFixed(2)})`);
      }
    }
    
    // Scale down logic
    if (averageLoad < policy.scaleDownThreshold && readyInstances.length > policy.minReplicas) {
      await this.scaleDown(modelId, 1);
      logger.info(`Scaled down model ${modelId} due to low load (${averageLoad.toFixed(2)})`);
    }
  }

  async setScalingPolicy(modelId: string, policy: ScalingPolicy): Promise<void> {
    this.scalingPolicies.set(modelId, policy);
    logger.info(`Set scaling policy for model ${modelId}: min=${policy.minReplicas}, max=${policy.maxReplicas}`);
  }

  async startInstance(modelId: string, gpuMemoryRequired: number = 40): Promise<ModelInstance> {
    const instanceId = `instance-${modelId}-${Date.now()}`;
    
    try {
      // Allocate GPU
      const allocation = await this.gpuManager.allocateGPU(modelId, instanceId, gpuMemoryRequired);
      
      // Create instance
      const instance: ModelInstance = {
        id: instanceId,
        modelId,
        gpuId: allocation.gpuId,
        status: 'starting',
        requests: new Set(),
        maxConcurrentRequests: 10, // Default, could be configurable
        currentLoad: 0,
        lastHealthCheck: new Date(),
        startupTime: new Date(),
        metadata: {
          allocationId: allocation.id
        }
      };
      
      this.instances.set(instanceId, instance);
      
      // Add to model index
      if (!this.instancesByModel.has(modelId)) {
        this.instancesByModel.set(modelId, new Set());
      }
      this.instancesByModel.get(modelId)!.add(instanceId);
      
      // Simulate instance startup
      setTimeout(async () => {
        try {
          await this.initializeInstance(instance);
          const oldStatus = instance.status;
          instance.status = 'ready';
          this.emit('instance-status-changed', instanceId, oldStatus, 'ready');
          this.emit('instance-started', instance);
        } catch (error) {
          logger.error(`Failed to initialize instance ${instanceId}:`, error);
          const oldStatus = instance.status;
          instance.status = 'error';
          this.emit('instance-status-changed', instanceId, oldStatus, 'error');
        }
      }, 2000);
      
      logger.info(`Started instance ${instanceId} for model ${modelId} on GPU ${allocation.gpuId}`);
      return instance;
      
    } catch (error) {
      logger.error(`Failed to start instance for model ${modelId}:`, error);
      throw error;
    }
  }

  async stopInstance(instanceId: string): Promise<void> {
    const instance = this.instances.get(instanceId);
    if (!instance) {
      throw new Error(`Instance ${instanceId} not found`);
    }
    
    const oldStatus = instance.status;
    instance.status = 'stopping';
    this.emit('instance-status-changed', instanceId, oldStatus, 'stopping');
    
    // Wait for active requests to complete (with timeout)
    const maxWaitTime = 30000; // 30 seconds
    const startTime = Date.now();
    
    while (instance.requests.size > 0 && (Date.now() - startTime) < maxWaitTime) {
      await new Promise(resolve => setTimeout(resolve, 1000));
    }
    
    // Force stop if requests are still active
    if (instance.requests.size > 0) {
      logger.warn(`Force stopping instance ${instanceId} with ${instance.requests.size} active requests`);
      instance.requests.clear();
    }
    
    // Release GPU allocation
    if (instance.metadata?.allocationId) {
      try {
        await this.gpuManager.releaseGPU(instance.metadata.allocationId);
      } catch (error) {
        logger.error(`Failed to release GPU allocation for instance ${instanceId}:`, error);
      }
    }
    
    // Remove from indexes
    this.instances.delete(instanceId);
    this.instancesByModel.get(instance.modelId)?.delete(instanceId);
    if (this.instancesByModel.get(instance.modelId)?.size === 0) {
      this.instancesByModel.delete(instance.modelId);
    }
    
    this.emit('instance-stopped', instance);
    logger.info(`Stopped instance ${instanceId}`);
  }

  private async initializeInstance(instance: ModelInstance): Promise<void> {
    // In production, this would:
    // 1. Load the model onto the GPU
    // 2. Initialize the inference server
    // 3. Perform warm-up requests
    // 4. Set up monitoring
    
    // Simulate model loading time
    await new Promise(resolve => setTimeout(resolve, 1000));
    
    // Simulate warm-up
    await new Promise(resolve => setTimeout(resolve, 500));
  }

  async selectInstance(modelId: string, requestId: string, strategy: string = 'least-loaded'): Promise<ModelInstance | null> {
    const modelInstances = this.getInstancesByModel(modelId);
    const instances = modelInstances
      .map(id => this.instances.get(id))
      .filter((instance): instance is ModelInstance => instance !== undefined);
    
    const strategyObj = this.strategies.get(strategy);
    if (!strategyObj) {
      throw new Error(`Unknown load balancing strategy: ${strategy}`);
    }
    
    return strategyObj.selectInstance(instances, requestId);
  }

  async assignRequest(instanceId: string, requestId: string): Promise<void> {
    const instance = this.instances.get(instanceId);
    if (!instance) {
      throw new Error(`Instance ${instanceId} not found`);
    }
    
    if (instance.status !== 'ready' && instance.status !== 'busy') {
      throw new Error(`Instance ${instanceId} is not available (status: ${instance.status})`);
    }
    
    if (instance.requests.size >= instance.maxConcurrentRequests) {
      throw new Error(`Instance ${instanceId} is at capacity`);
    }
    
    instance.requests.add(requestId);
    instance.currentLoad = instance.requests.size / instance.maxConcurrentRequests;
    
    if (instance.status === 'ready') {
      const oldStatus = instance.status;
      instance.status = 'busy';
      this.emit('instance-status-changed', instanceId, oldStatus, 'busy');
    }
    
    logger.debug(`Assigned request ${requestId} to instance ${instanceId}`);
  }

  async releaseRequest(instanceId: string, requestId: string): Promise<void> {
    const instance = this.instances.get(instanceId);
    if (!instance) {
      logger.warn(`Instance ${instanceId} not found for request release ${requestId}`);
      return;
    }
    
    instance.requests.delete(requestId);
    instance.currentLoad = instance.requests.size / instance.maxConcurrentRequests;
    
    if (instance.status === 'busy' && instance.requests.size === 0) {
      const oldStatus = instance.status;
      instance.status = 'ready';
      this.emit('instance-status-changed', instanceId, oldStatus, 'ready');
    }
    
    logger.debug(`Released request ${requestId} from instance ${instanceId}`);
  }

  private getInstancesByModel(modelId: string): ModelInstance[] {
    const instanceIds = this.instancesByModel.get(modelId) || new Set();
    return Array.from(instanceIds)
      .map(id => this.instances.get(id))
      .filter((instance): instance is ModelInstance => instance !== undefined);
  }

  async scaleUp(modelId: string, replicas: number): Promise<ModelInstance[]> {
    const instances: ModelInstance[] = [];
    
    for (let i = 0; i < replicas; i++) {
      try {
        const instance = await this.startInstance(modelId);
        instances.push(instance);
      } catch (error) {
        logger.error(`Failed to scale up instance ${i + 1} for model ${modelId}:`, error);
      }
    }
    
    if (instances.length > 0) {
      this.emit('scaled-up', modelId, instances);
    }
    
    return instances;
  }

  async scaleDown(modelId: string, replicas: number): Promise<string[]> {
    const modelInstances = this.getInstancesByModel(modelId);
    const scalableInstances = modelInstances.filter(instance => 
      instance.status === 'ready' && 
      instance.requests.size === 0
    );
    
    const instancesToStop = scalableInstances
      .sort((a, b) => b.startupTime.getTime() - a.startupTime.getTime()) // Stop newest instances first
      .slice(0, replicas);
    
    const stoppedInstanceIds: string[] = [];
    
    for (const instance of instancesToStop) {
      try {
        await this.stopInstance(instance.id);
        stoppedInstanceIds.push(instance.id);
      } catch (error) {
        logger.error(`Failed to scale down instance ${instance.id}:`, error);
      }
    }
    
    if (stoppedInstanceIds.length > 0) {
      this.emit('scaled-down', modelId, stoppedInstanceIds);
    }
    
    return stoppedInstanceIds;
  }

  async getInstanceMetrics(): Promise<any> {
    const instances = Array.from(this.instances.values());
    const modelMetrics = new Map<string, any>();
    
    for (const instance of instances) {
      if (!modelMetrics.has(instance.modelId)) {
        modelMetrics.set(instance.modelId, {
          modelId: instance.modelId,
          totalInstances: 0,
          readyInstances: 0,
          busyInstances: 0,
          errorInstances: 0,
          totalRequests: 0,
          averageLoad: 0,
          totalCapacity: 0
        });
      }
      
      const metrics = modelMetrics.get(instance.modelId);
      metrics.totalInstances++;
      
      if (instance.status === 'ready') metrics.readyInstances++;
      else if (instance.status === 'busy') metrics.busyInstances++;
      else if (instance.status === 'error') metrics.errorInstances++;
      
      metrics.totalRequests += instance.requests.size;
      metrics.totalCapacity += instance.maxConcurrentRequests;
    }
    
    // Calculate average load for each model
    for (const [modelId, metrics] of modelMetrics.entries()) {
      const modelInstances = this.getInstancesByModel(modelId);
      if (modelInstances.length > 0) {
        metrics.averageLoad = modelInstances.reduce((sum, instance) => sum + instance.currentLoad, 0) / modelInstances.length;
      }
    }
    
    return {
      totalInstances: instances.length,
      instancesByStatus: {
        ready: instances.filter(i => i.status === 'ready').length,
        busy: instances.filter(i => i.status === 'busy').length,
        starting: instances.filter(i => i.status === 'starting').length,
        stopping: instances.filter(i => i.status === 'stopping').length,
        error: instances.filter(i => i.status === 'error').length
      },
      models: Array.from(modelMetrics.values())
    };
  }

  // Event handlers
  on(event: 'initialized' | 'shutdown', listener: () => void): this;
  on(event: 'instance-started', listener: (instance: ModelInstance) => void): this;
  on(event: 'instance-stopped', listener: (instance: ModelInstance) => void): this;
  on(event: 'instance-status-changed', listener: (instanceId: string, oldStatus: string, newStatus: string) => void): this;
  on(event: 'scaled-up', listener: (modelId: string, instances: ModelInstance[]) => void): this;
  on(event: 'scaled-down', listener: (modelId: string, instanceIds: string[]) => void): this;
  on(event: string | symbol, listener: (...args: any[]) => void): this {
    return super.on(event, listener);
  }
}