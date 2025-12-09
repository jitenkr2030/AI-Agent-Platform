import { EventEmitter } from 'events';
import { logger } from '../utils/logger';

export interface GPUInfo {
  id: string;
  name: string;
  memory: {
    total: number; // GB
    used: number; // GB
    free: number; // GB
    utilization: number; // percentage
  };
  compute: {
    utilization: number; // percentage
    temperature: number; // Celsius
    powerDraw: number; // Watts
  };
  status: 'available' | 'busy' | 'error' | 'maintenance';
  lastUpdated: Date;
}

export interface GPUAllocation {
  id: string;
  gpuId: string;
  modelId: string;
  requestId: string;
  memoryAllocated: number; // GB
  allocatedAt: Date;
  expiresAt: Date;
}

export class GPUManager extends EventEmitter {
  private gpus: Map<string, GPUInfo> = new Map();
  private allocations: Map<string, GPUAllocation> = new Map();
  private isInitialized = false;
  private monitoringInterval: NodeJS.Timeout | null = null;
  private maxGPUs = parseInt(process.env.MAX_GPUS || '8');
  private defaultMemoryPerGPU = parseInt(process.env.GPU_MEMORY_GB || '40'); // GB

  constructor() {
    super();
    this.setupEventHandlers();
  }

  async initialize(): Promise<void> {
    logger.info('Initializing GPU Manager');
    
    try {
      // Simulate GPU detection - in production, this would interface with nvidia-smi or similar
      await this.detectGPUs();
      
      // Start monitoring
      this.startMonitoring();
      
      this.isInitialized = true;
      this.emit('initialized');
      
      logger.info(`GPU Manager initialized with ${this.gpus.size} GPUs`);
    } catch (error) {
      logger.error('Failed to initialize GPU Manager:', error);
      throw error;
    }
  }

  async shutdown(): Promise<void> {
    logger.info('Shutting down GPU Manager');
    
    if (this.monitoringInterval) {
      clearInterval(this.monitoringInterval);
      this.monitoringInterval = null;
    }
    
    // Clear all allocations
    this.allocations.clear();
    
    this.isInitialized = false;
    this.emit('shutdown');
  }

  isReady(): boolean {
    return this.isInitialized;
  }

  private setupEventHandlers(): void {
    this.on('gpu-status-changed', (gpuId: string, oldStatus: string, newStatus: string) => {
      logger.info(`GPU ${gpuId} status changed: ${oldStatus} -> ${newStatus}`);
    });
  }

  private async detectGPUs(): Promise<void> {
    // In production, this would detect actual GPUs using:
    // - nvidia-smi for NVIDIA GPUs
    // - rocm-smi for AMD GPUs
    // - System APIs for cloud GPUs
    
    // Simulate GPU detection based on environment
    const gpuCount = parseInt(process.env.GPU_COUNT || '1');
    
    for (let i = 0; i < gpuCount; i++) {
      const gpuId = `gpu-${i}`;
      const gpu: GPUInfo = {
        id: gpuId,
        name: `Tesla V100-${i}`,
        memory: {
          total: this.defaultMemoryPerGPU,
          used: 0,
          free: this.defaultMemoryPerGPU,
          utilization: 0
        },
        compute: {
          utilization: 0,
          temperature: 35 + Math.random() * 10, // Simulate temperature variation
          powerDraw: 150 + Math.random() * 50 // Simulate power consumption
        },
        status: 'available',
        lastUpdated: new Date()
      };
      
      this.gpus.set(gpuId, gpu);
    }
  }

  private startMonitoring(): void {
    // Monitor GPUs every 5 seconds
    this.monitoringInterval = setInterval(async () => {
      await this.updateGPUStats();
    }, 5000);
  }

  private async updateGPUStats(): Promise<void> {
    for (const [gpuId, gpu] of this.gpus.entries()) {
      try {
        // In production, this would fetch real GPU stats
        const updatedStats = await this.getGPUStats(gpuId);
        
        const oldStatus = gpu.status;
        gpu.memory = updatedStats.memory;
        gpu.compute = updatedStats.compute;
        gpu.status = updatedStats.status;
        gpu.lastUpdated = new Date();
        
        if (oldStatus !== gpu.status) {
          this.emit('gpu-status-changed', gpuId, oldStatus, gpu.status);
        }
        
      } catch (error) {
        logger.error(`Failed to update stats for GPU ${gpuId}:`, error);
        gpu.status = 'error';
        this.emit('gpu-status-changed', gpuId, 'available', 'error');
      }
    }
  }

  private async getGPUStats(gpuId: string): Promise<GPUInfo> {
    const gpu = this.gpus.get(gpuId);
    if (!gpu) {
      throw new Error(`GPU ${gpuId} not found`);
    }

    // Simulate real-time GPU stats
    const utilization = Math.random() * 100;
    const memoryUsed = (this.defaultMemoryPerGPU * utilization / 100) * 0.8; // Simulate memory usage
    const temperature = 35 + utilization * 0.3 + Math.random() * 5;
    const powerDraw = 150 + utilization * 2 + Math.random() * 20;

    return {
      ...gpu,
      memory: {
        total: gpu.memory.total,
        used: memoryUsed,
        free: gpu.memory.total - memoryUsed,
        utilization: utilization
      },
      compute: {
        utilization: utilization,
        temperature: temperature,
        powerDraw: powerDraw
      },
      status: this.determineGPUStatus(utilization, memoryUsed)
    };
  }

  private determineGPUStatus(utilization: number, memoryUsed: number): 'available' | 'busy' | 'error' {
    if (utilization > 95 || memoryUsed > gpu.memory.total * 0.95) {
      return 'busy';
    }
    if (utilization > 80 || memoryUsed > gpu.memory.total * 0.8) {
      return 'available'; // Still available but under high load
    }
    return 'available';
  }

  async allocateGPU(modelId: string, requestId: string, requiredMemory: number): Promise<GPUAllocation> {
    // Find the best available GPU
    const availableGPU = this.findBestAvailableGPU(requiredMemory);
    
    if (!availableGPU) {
      throw new Error(`No GPU available with ${requiredMemory}GB memory`);
    }

    const allocation: GPUAllocation = {
      id: `alloc-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`,
      gpuId: availableGPU.id,
      modelId,
      requestId,
      memoryAllocated: requiredMemory,
      allocatedAt: new Date(),
      expiresAt: new Date(Date.now() + 30 * 60 * 1000) // 30 minutes
    };

    this.allocations.set(allocation.id, allocation);
    
    // Update GPU memory usage
    const gpu = this.gpus.get(availableGPU.id)!;
    gpu.memory.used += requiredMemory;
    gpu.memory.free = gpu.memory.total - gpu.memory.used;
    gpu.memory.utilization = (gpu.memory.used / gpu.memory.total) * 100;

    this.emit('gpu-allocated', allocation);
    
    logger.info(`Allocated GPU ${availableGPU.id} to model ${modelId} (${requiredMemory}GB)`);
    return allocation;
  }

  async releaseGPU(allocationId: string): Promise<void> {
    const allocation = this.allocations.get(allocationId);
    if (!allocation) {
      throw new Error(`Allocation ${allocationId} not found`);
    }

    const gpu = this.gpus.get(allocation.gpuId);
    if (gpu) {
      gpu.memory.used -= allocation.memoryAllocated;
      gpu.memory.free = gpu.memory.total - gpu.memory.used;
      gpu.memory.utilization = (gpu.memory.used / gpu.memory.total) * 100;
      
      if (gpu.memory.utilization < 1) { // Clean up floating point errors
        gpu.memory.used = 0;
        gpu.memory.free = gpu.memory.total;
        gpu.memory.utilization = 0;
      }
    }

    this.allocations.delete(allocationId);
    this.emit('gpu-released', allocation);
    
    logger.info(`Released GPU ${allocation.gpuId} allocation ${allocationId}`);
  }

  private findBestAvailableGPU(requiredMemory: number): GPUInfo | null {
    const availableGPUs = Array.from(this.gpus.values())
      .filter(gpu => gpu.status === 'available' && gpu.memory.free >= requiredMemory)
      .sort((a, b) => {
        // Sort by memory utilization (lowest first) and then by GPU ID
        const aUtil = (a.memory.used / a.memory.total) * 100;
        const bUtil = (b.memory.used / b.memory.total) * 100;
        if (Math.abs(aUtil - bUtil) < 5) {
          return a.id.localeCompare(b.id);
        }
        return aUtil - bUtil;
      });

    return availableGPUs.length > 0 ? availableGPUs[0] : null;
  }

  async getAvailableGPUs(): Promise<GPUInfo[]> {
    return Array.from(this.gpus.values()).filter(gpu => gpu.status === 'available');
  }

  async getGPUById(gpuId: string): Promise<GPUInfo | null> {
    return this.gpus.get(gpuId) || null;
  }

  async getAllGPUs(): Promise<GPUInfo[]> {
    return Array.from(this.gpus.values());
  }

  async getGPUAllocations(gpuId?: string): Promise<GPUAllocation[]> {
    const allocations = Array.from(this.allocations.values());
    
    if (gpuId) {
      return allocations.filter(alloc => alloc.gpuId === gpuId);
    }
    
    return allocations;
  }

  async getTotalMemoryUsage(): Promise<{ total: number; used: number; free: number }> {
    let total = 0;
    let used = 0;
    
    for (const gpu of this.gpus.values()) {
      total += gpu.memory.total;
      used += gpu.memory.used;
    }
    
    return {
      total,
      used,
      free: total - used
    };
  }

  async getUtilizationStats(): Promise<{
    gpuCount: number;
    averageUtilization: number;
    totalAllocations: number;
    memoryUtilization: number;
  }> {
    const gpus = Array.from(this.gpus.values());
    const gpuCount = gpus.length;
    
    const averageUtilization = gpus.reduce((sum, gpu) => sum + gpu.compute.utilization, 0) / gpuCount;
    const totalAllocations = this.allocations.size;
    
    const memoryUsage = await this.getTotalMemoryUsage();
    const memoryUtilization = (memoryUsage.used / memoryUsage.total) * 100;
    
    return {
      gpuCount,
      averageUtilization,
      totalAllocations,
      memoryUtilization
    };
  }

  async scaleGPUs(targetCount: number): Promise<void> {
    const currentCount = this.gpus.size;
    
    if (targetCount > currentCount) {
      // Add GPUs
      for (let i = currentCount; i < targetCount; i++) {
        const gpuId = `gpu-${i}`;
        const gpu: GPUInfo = {
          id: gpuId,
          name: `Tesla V100-${i}`,
          memory: {
            total: this.defaultMemoryPerGPU,
            used: 0,
            free: this.defaultMemoryPerGPU,
            utilization: 0
          },
          compute: {
            utilization: 0,
            temperature: 35 + Math.random() * 10,
            powerDraw: 150 + Math.random() * 50
          },
          status: 'available',
          lastUpdated: new Date()
        };
        
        this.gpus.set(gpuId, gpu);
        this.emit('gpu-added', gpu);
      }
      
      logger.info(`Scaled up GPUs: ${currentCount} -> ${targetCount}`);
      
    } else if (targetCount < currentCount) {
      // Remove GPUs (only if they have no allocations)
      const gpusToRemove = Array.from(this.gpus.values())
        .filter(gpu => !Array.from(this.allocations.values()).some(alloc => alloc.gpuId === gpu.id))
        .sort((a, b) => b.id.localeCompare(a.id))
        .slice(0, currentCount - targetCount);
      
      for (const gpu of gpusToRemove) {
        this.gpus.delete(gpu.id);
        this.emit('gpu-removed', gpu.id);
      }
      
      logger.info(`Scaled down GPUs: ${currentCount} -> ${currentCount - gpusToRemove.length}`);
    }
  }

  async cleanupExpiredAllocations(): Promise<void> {
    const now = new Date();
    const expiredAllocations = Array.from(this.allocations.entries())
      .filter(([_, allocation]) => allocation.expiresAt < now);
    
    for (const [allocationId] of expiredAllocations) {
      await this.releaseGPU(allocationId);
    }
    
    if (expiredAllocations.length > 0) {
      logger.info(`Cleaned up ${expiredAllocations.length} expired GPU allocations`);
    }
  }

  // Event handlers for external monitoring
  on(event: 'initialized' | 'shutdown', listener: () => void): this;
  on(event: 'gpu-added', listener: (gpu: GPUInfo) => void): this;
  on(event: 'gpu-removed', listener: (gpuId: string) => void): this;
  on(event: 'gpu-allocated', listener: (allocation: GPUAllocation) => void): this;
  on(event: 'gpu-released', listener: (allocation: GPUAllocation) => void): this;
  on(event: 'gpu-status-changed', listener: (gpuId: string, oldStatus: string, newStatus: string) => void): this;
  on(event: string | symbol, listener: (...args: any[]) => void): this {
    return super.on(event, listener);
  }
}