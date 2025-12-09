import client from 'prom-client';
import { Request, Response, NextFunction } from 'express';

// Create metrics registry
export const register = new client.Registry();

// Add default metrics
client.collectDefaultMetrics({ register });

// Custom metrics
const httpRequestDuration = new client.Histogram({
  name: 'http_request_duration_seconds',
  help: 'Duration of HTTP requests in seconds',
  labelNames: ['method', 'route', 'status_code'] as const,
  buckets: [0.1, 0.3, 0.5, 0.7, 1, 3, 5, 7, 10]
});

const httpRequestsTotal = new client.Counter({
  name: 'http_requests_total',
  help: 'Total number of HTTP requests',
  labelNames: ['method', 'route', 'status_code'] as const
});

const inferenceRequestsTotal = new client.Counter({
  name: 'inference_requests_total',
  help: 'Total number of inference requests',
  labelNames: ['model_id', 'status', 'tenant_id'] as const
});

const inferenceLatency = new client.Histogram({
  name: 'inference_latency_seconds',
  help: 'Inference request latency in seconds',
  labelNames: ['model_id', 'tenant_id'] as const,
  buckets: [0.1, 0.5, 1, 2, 5, 10, 30, 60]
});

const inferenceTokensTotal = new client.Counter({
  name: 'inference_tokens_total',
  help: 'Total number of tokens processed',
  labelNames: ['model_id', 'type', 'tenant_id'] as const,
});

const gpuUtilization = new client.Gauge({
  name: 'gpu_utilization_percent',
  help: 'GPU utilization percentage',
  labelNames: ['gpu_id', 'gpu_name'] as const
});

const gpuMemoryUsage = new client.Gauge({
  name: 'gpu_memory_usage_bytes',
  help: 'GPU memory usage in bytes',
  labelNames: ['gpu_id', 'gpu_name'] as const
});

const modelInstancesTotal = new client.Gauge({
  name: 'model_instances_total',
  help: 'Total number of model instances',
  labelNames: ['model_id', 'status'] as const
});

const activeConnections = new client.Gauge({
  name: 'active_connections',
  help: 'Number of active connections'
});

const queueSize = new client.Gauge({
  name: 'request_queue_size',
  help: 'Current size of request queue',
  labelNames: ['model_id'] as const
});

// Register metrics
register.registerMetric(httpRequestDuration);
register.registerMetric(httpRequestsTotal);
register.registerMetric(inferenceRequestsTotal);
register.registerMetric(inferenceLatency);
register.registerMetric(inferenceTokensTotal);
register.registerMetric(gpuUtilization);
register.registerMetric(gpuMemoryUsage);
register.registerMetric(modelInstancesTotal);
register.registerMetric(activeConnections);
register.registerMetric(queueSize);

// Middleware to collect HTTP request metrics
export function metricsMiddleware(req: Request, res: Response, next: NextFunction) {
  const startTime = Date.now();

  res.on('finish', () => {
    const duration = (Date.now() - startTime) / 1000;
    const route = req.route?.path || req.path;
    
    httpRequestDuration
      .labels(req.method, route, res.statusCode.toString())
      .observe(duration);
    
    httpRequestsTotal
      .labels(req.method, route, res.statusCode.toString())
      .inc();
  });

  next();
}

// Utility functions to update metrics
export const updateInferenceMetrics = {
  request: (modelId: string, status: 'success' | 'error', tenantId: string) => {
    inferenceRequestsTotal
      .labels(modelId, status, tenantId)
      .inc();
  },

  latency: (modelId: string, latency: number, tenantId: string) => {
    inferenceLatency
      .labels(modelId, tenantId)
      .observe(latency / 1000); // Convert to seconds
  },

  tokens: (modelId: string, type: 'prompt' | 'completion', count: number, tenantId: string) => {
    inferenceTokensTotal
      .labels(modelId, type, tenantId)
      .inc(count);
  }
};

export const updateGPUMetrics = {
  utilization: (gpuId: string, gpuName: string, utilization: number) => {
    gpuUtilization
      .labels(gpuId, gpuName)
      .set(utilization);
  },

  memoryUsage: (gpuId: string, gpuName: string, usageBytes: number) => {
    gpuMemoryUsage
      .labels(gpuId, gpuName)
      .set(usageBytes);
  }
};

export const updateModelMetrics = {
  instances: (modelId: string, status: string, count: number) => {
    modelInstancesTotal
      .labels(modelId, status)
      .set(count);
  }
};

export const updateConnectionMetrics = {
  active: (count: number) => {
    activeConnections.set(count);
  },

  queue: (modelId: string, size: number) => {
    queueSize
      .labels(modelId)
      .set(size);
  }
};