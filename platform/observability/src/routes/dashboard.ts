import express from 'express';
import path from 'path';
import winston from 'winston';

const router = express.Router();
const logger = winston.createLogger({
  level: 'info',
  format: winston.format.combine(
    winston.format.timestamp(),
    winston.format.json()
  ),
  defaultMeta: { service: 'observability-dashboard-routes' },
  transports: [
    new winston.transports.Console()
  ]
});

// GET /dashboard - Main dashboard page
router.get('/', (req, res) => {
  try {
    const dashboardHtml = `
<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>AI Agent Platform - Observability Dashboard</title>
    <style>
        * {
            margin: 0;
            padding: 0;
            box-sizing: border-box;
        }
        
        body {
            font-family: 'Segoe UI', Tahoma, Geneva, Verdana, sans-serif;
            background: linear-gradient(135deg, #667eea 0%, #764ba2 100%);
            min-height: 100vh;
            color: #333;
        }
        
        .container {
            max-width: 1400px;
            margin: 0 auto;
            padding: 20px;
        }
        
        .header {
            background: rgba(255, 255, 255, 0.95);
            backdrop-filter: blur(10px);
            padding: 20px;
            border-radius: 15px;
            margin-bottom: 30px;
            box-shadow: 0 8px 32px rgba(0, 0, 0, 0.1);
        }
        
        .header h1 {
            color: #4a5568;
            margin-bottom: 10px;
            display: flex;
            align-items: center;
            gap: 10px;
        }
        
        .header .subtitle {
            color: #718096;
            font-size: 14px;
        }
        
        .stats-grid {
            display: grid;
            grid-template-columns: repeat(auto-fit, minmax(250px, 1fr));
            gap: 20px;
            margin-bottom: 30px;
        }
        
        .stat-card {
            background: rgba(255, 255, 255, 0.95);
            backdrop-filter: blur(10px);
            padding: 25px;
            border-radius: 15px;
            box-shadow: 0 8px 32px rgba(0, 0, 0, 0.1);
            transition: transform 0.3s ease;
        }
        
        .stat-card:hover {
            transform: translateY(-5px);
        }
        
        .stat-value {
            font-size: 2.5em;
            font-weight: bold;
            margin-bottom: 5px;
        }
        
        .stat-label {
            color: #718096;
            font-size: 14px;
            text-transform: uppercase;
            letter-spacing: 0.5px;
        }
        
        .stat-change {
            font-size: 12px;
            margin-top: 5px;
        }
        
        .positive { color: #38a169; }
        .negative { color: #e53e3e; }
        .neutral { color: #718096; }
        
        .healthy { color: #38a169; }
        .degraded { color: #d69e2e; }
        .unhealthy { color: #e53e3e; }
        .unknown { color: #718096; }
        
        .section {
            background: rgba(255, 255, 255, 0.95);
            backdrop-filter: blur(10px);
            padding: 25px;
            border-radius: 15px;
            margin-bottom: 30px;
            box-shadow: 0 8px 32px rgba(0, 0, 0, 0.1);
        }
        
        .section h2 {
            color: #4a5568;
            margin-bottom: 20px;
            display: flex;
            align-items: center;
            gap: 10px;
        }
        
        .services-grid {
            display: grid;
            grid-template-columns: repeat(auto-fill, minmax(300px, 1fr));
            gap: 15px;
        }
        
        .service-card {
            background: #f7fafc;
            border: 1px solid #e2e8f0;
            border-radius: 10px;
            padding: 20px;
            transition: all 0.3s ease;
        }
        
        .service-card:hover {
            box-shadow: 0 4px 20px rgba(0, 0, 0, 0.1);
        }
        
        .service-header {
            display: flex;
            justify-content: between;
            align-items: center;
            margin-bottom: 15px;
        }
        
        .service-name {
            font-weight: bold;
            color: #2d3748;
        }
        
        .service-status {
            padding: 4px 12px;
            border-radius: 20px;
            font-size: 12px;
            font-weight: bold;
            text-transform: uppercase;
        }
        
        .service-metrics {
            display: grid;
            grid-template-columns: 1fr 1fr;
            gap: 10px;
            font-size: 14px;
        }
        
        .metric-item {
            display: flex;
            justify-content: space-between;
        }
        
        .metric-value {
            font-weight: bold;
        }
        
        .tabs {
            display: flex;
            border-bottom: 2px solid #e2e8f0;
            margin-bottom: 20px;
        }
        
        .tab {
            padding: 12px 24px;
            background: none;
            border: none;
            cursor: pointer;
            font-size: 14px;
            color: #718096;
            transition: all 0.3s ease;
        }
        
        .tab.active {
            color: #667eea;
            border-bottom: 2px solid #667eea;
        }
        
        .tab:hover {
            color: #667eea;
        }
        
        .tab-content {
            display: none;
        }
        
        .tab-content.active {
            display: block;
        }
        
        .chart-container {
            height: 300px;
            background: #f7fafc;
            border-radius: 10px;
            display: flex;
            align-items: center;
            justify-content: center;
            color: #718096;
            font-style: italic;
        }
        
        .alerts-list {
            max-height: 400px;
            overflow-y: auto;
        }
        
        .alert-item {
            background: #fff5f5;
            border: 1px solid #fed7d7;
            border-radius: 8px;
            padding: 15px;
            margin-bottom: 10px;
        }
        
        .alert-item.warning {
            background: #fffbeb;
            border-color: #fde68a;
        }
        
        .alert-item.info {
            background: #eff6ff;
            border-color: #bfdbfe;
        }
        
        .alert-header {
            display: flex;
            justify-content: space-between;
            align-items: center;
            margin-bottom: 5px;
        }
        
        .alert-title {
            font-weight: bold;
            color: #2d3748;
        }
        
        .alert-time {
            font-size: 12px;
            color: #718096;
        }
        
        .refresh-btn {
            background: #667eea;
            color: white;
            border: none;
            padding: 10px 20px;
            border-radius: 8px;
            cursor: pointer;
            font-size: 14px;
            transition: background 0.3s ease;
        }
        
        .refresh-btn:hover {
            background: #5a67d8;
        }
        
        .loading {
            opacity: 0.5;
            pointer-events: none;
        }
        
        @media (max-width: 768px) {
            .stats-grid {
                grid-template-columns: 1fr;
            }
            
            .services-grid {
                grid-template-columns: 1fr;
            }
            
            .tabs {
                flex-wrap: wrap;
            }
        }
    </style>
</head>
<body>
    <div class="container">
        <div class="header">
            <h1>
                <span style="font-size: 1.2em;">📊</span>
                AI Agent Platform - Observability Dashboard
            </h1>
            <div class="subtitle">
                Real-time monitoring and insights • <span id="current-time"></span>
            </div>
        </div>
        
        <div class="stats-grid" id="stats-grid">
            <!-- Stats will be populated by JavaScript -->
        </div>
        
        <div class="tabs">
            <button class="tab active" onclick="switchTab('overview')">Overview</button>
            <button class="tab" onclick="switchTab('services')">Services</button>
            <button class="tab" onclick="switchTab('metrics')">Metrics</button>
            <button class="tab" onclick="switchTab('traces')">Traces</button>
            <button class="tab" onclick="switchTab('logs')">Logs</button>
            <button class="tab" onclick="switchTab('alerts')">Alerts</button>
            <button class="refresh-btn" onclick="refreshDashboard()" style="margin-left: auto;">
                🔄 Refresh
            </button>
        </div>
        
        <div id="overview" class="tab-content active">
            <div class="section">
                <h2>🏥 Service Health Overview</h2>
                <div class="services-grid" id="services-grid">
                    <!-- Services will be populated by JavaScript -->
                </div>
            </div>
            
            <div class="section">
                <h2>📈 System Metrics</h2>
                <div class="chart-container">
                    Metrics visualization will be implemented with a charting library
                </div>
            </div>
        </div>
        
        <div id="services" class="tab-content">
            <div class="section">
                <h2>🔧 Service Status</h2>
                <div class="services-grid" id="detailed-services-grid">
                    <!-- Detailed services will be populated by JavaScript -->
                </div>
            </div>
        </div>
        
        <div id="metrics" class="tab-content">
            <div class="section">
                <h2>📊 Performance Metrics</h2>
                <div class="chart-container">
                    Metrics charts will be implemented with a charting library
                </div>
            </div>
        </div>
        
        <div id="traces" class="tab-content">
            <div class="section">
                <h2>🔍 Distributed Tracing</h2>
                <div class="chart-container">
                    Trace visualization will be implemented
                </div>
            </div>
        </div>
        
        <div id="logs" class="tab-content">
            <div class="section">
                <h2>📝 System Logs</h2>
                <div class="chart-container">
                    Log viewer will be implemented
                </div>
            </div>
        </div>
        
        <div id="alerts" class="tab-content">
            <div class="section">
                <h2>🚨 Active Alerts</h2>
                <div class="alerts-list" id="alerts-list">
                    <!-- Alerts will be populated by JavaScript -->
                </div>
            </div>
        </div>
    </div>

    <script>
        // Update current time
        function updateTime() {
            document.getElementById('current-time').textContent = new Date().toLocaleString();
        }
        
        setInterval(updateTime, 1000);
        updateTime();
        
        // Tab switching
        function switchTab(tabName) {
            // Hide all tab contents
            document.querySelectorAll('.tab-content').forEach(content => {
                content.classList.remove('active');
            });
            
            // Remove active class from all tabs
            document.querySelectorAll('.tab').forEach(tab => {
                tab.classList.remove('active');
            });
            
            // Show selected tab content
            document.getElementById(tabName).classList.add('active');
            
            // Add active class to clicked tab
            event.target.classList.add('active');
        }
        
        // Refresh dashboard data
        async function refreshDashboard() {
            document.body.classList.add('loading');
            
            try {
                await Promise.all([
                    loadStats(),
                    loadServices(),
                    loadAlerts()
                ]);
            } catch (error) {
                console.error('Error refreshing dashboard:', error);
            } finally {
                document.body.classList.remove('loading');
            }
        }
        
        // Load dashboard statistics
        async function loadStats() {
            try {
                const response = await fetch('/api/metrics/summary');
                const data = await response.json();
                
                const statsGrid = document.getElementById('stats-grid');
                statsGrid.innerHTML = \`
                    <div class="stat-card">
                        <div class="stat-value" style="color: #667eea;">\${data.servicesCount || 0}</div>
                        <div class="stat-label">Total Services</div>
                    </div>
                    <div class="stat-card">
                        <div class="stat-value healthy">\${data.systemMetrics?.totalRequests || 0}</div>
                        <div class="stat-label">Total Requests</div>
                    </div>
                    <div class="stat-card">
                        <div class="stat-value \${data.systemMetrics?.totalErrors > 0 ? 'negative' : 'positive'}">
                            \${data.systemMetrics?.totalErrors || 0}
                        </div>
                        <div class="stat-label">Total Errors</div>
                    </div>
                    <div class="stat-card">
                        <div class="stat-value" style="color: #38a169;">
                            \${(data.systemMetrics?.avgResponseTime || 0).toFixed(2)}ms
                        </div>
                        <div class="stat-label">Avg Response Time</div>
                    </div>
                \`;
            } catch (error) {
                console.error('Error loading stats:', error);
            }
        }
        
        // Load services data
        async function loadServices() {
            try {
                const response = await fetch('/api/health');
                const data = await response.json();
                
                const servicesGrid = document.getElementById('services-grid');
                const detailedServicesGrid = document.getElementById('detailed-services-grid');
                
                servicesGrid.innerHTML = '';
                detailedServicesGrid.innerHTML = '';
                
                data.services.forEach(service => {
                    const serviceCard = \`
                        <div class="service-card">
                            <div class="service-header">
                                <div class="service-name">\${service.serviceName}</div>
                                <div class="service-status \${service.status}">\${service.status}</div>
                            </div>
                            <div class="service-metrics">
                                <div class="metric-item">
                                    <span>Response Time:</span>
                                    <span class="metric-value">\${service.responseTime}ms</span>
                                </div>
                                <div class="metric-item>Uptime:">
                                    <span<span class="metric</span>
                                    -value">\${formatUptime(service.uptime)}</span>
                                </div>
                            </div>
                        </div>
                    \`;
                    
                    servicesGrid.innerHTML += serviceCard;
                    
                    const detailedServiceCard = \`
                        <div class="service-card">
                            <div class="service-header">
                                -name">\${service.serviceName}</div>
                                <div class="service-status \${service.status}">\${service.status}<div class="service</div>
                            <div class="service</div>
                            -metrics">
                                <div class="metric-item">
                                    <span>Response Time:</span>
="metric-value">\${service.response                                    <span classTime}ms</span>
                                <div class="metric</div>
                                <span>Error Rate:</span>
                                   -item">
                                     <span class="metric-value">\${(service.errorRate * 100).toFixed(2)}%</span>
                                </div>
                                <div class="metric<span>Memory Usage <span class="metric-value">\-item">
                                    :</span>
                                   ${(service.memoryUsage / 1024 / 1024).toFixed(1)}MB</span>
                                </div>
                                <div class="metric-item">
                                    <span>CPU Usage:</span>
                                    -value">\${<span class="metricFixed(1)}service.cpuUsage.to%</span>
                                </div>
 </div>
                                                       \${service.alerts.length > 0 ? \`
                                <div style="margin-top: 10px; padding: 10px; background: #fff5f5; border-radius: 5px; font-size: 12px;">
                                    <strong>Alerts:</strong> \${service.alerts.join(', ')}
                                </div>
                            \` : ''}
                        </div>
                    \`;
                    
                    detailedServicesGrid.innerHTML += detailedServiceCard;
                });
            } catch (error) {
                console.error('Error loading services:', error);
            }
        }
        
        // Load alerts data
        async function loadAlerts() {
            try {
                const response = await fetch('/api/alerts?resolved=false&limit=10');
                const data = await response.json alertsList = document.getElementById();
                
                const('alerts-list');
                alertsList.innerHTML = '';
                
                if ( === 0)data.alerts.length {
                    alertsList.innerHTML = '<div style="text-align: center; color: #718096; padding: 20px;">No active alerts</div>';
                    return;
                }
                
                data.alerts.forEach(alert => {
                    const alertItem = \`
                        <div class="alert-item \${alert.severity}">
="alert-header">
                            <div class                                <div class="alert-title">\${alert.title}</div>
                                <div class="alert-time">\${new Date(alert.timestamp).toLocaleString()}</div>
                            </div>
                            <div style="margin-bottom: 5px;">\${alert.description}</div>
                            <div style="font-size: 12px; color: # Service: \${alert.service} • Severity: \${alert.sever718096;">
                               </div>
                        </div>
                    \`;
                    
                    alertsList.innerity}
                            HTML += alertItem;
                });
            } catch (error) {
                console.error('Error loading alerts:', error);
            }
        }
        
        // Format uptime
        function formatUptime(seconds) {
            const days = Math.floor(seconds / 86400);
            const hours = Math.floor((seconds % 86400) / 3600);
            const minutes = Math.floor((seconds % 3600) / 60);
            
            if (days > 0) {
                return \`\${days}d \${hours}h\`;
            } else if (hours > 0) {
                return \`\${hours}h \${minutes}m\`;
            } else {
                return \`\${minutes}m\`;
            }
        }
        
        // Auto-refresh every 30 seconds
        setInterval(refreshDashboard, 30000);
        
        // Initial load
        refreshDashboard();
    </script>
</body>
</html>`;

    res.setHeader('Content-Type', 'text/html');
    res.send(dashboardHtml);

    logger.info('Dashboard served', {
      requestId: req.id
    });
  } catch (error) {
    logger.error('Error serving dashboard:', error);
    res.status(500).json({
      error: 'Internal server error',
      message: error instanceof Error ? error.message : 'Unknown error'
    });
  }
});

// GET /dashboard/data - Get dashboard data for frontend
router.get('/data', async (req, res) => {
  try {
    const { type = 'overview' } = req.query;

    let data: any = {};

    switch (type) {
      case 'overview':
        // Get overview data
        const [metricsSummary, healthData, alertsData] = await Promise.all([
          fetch('/api/metrics/summary').then(r => r.json()).catch(() => ({})),
          fetch('/api/health').then(r => r.json()).catch(() => ({ services: [] })),
          fetch('/api/alerts?resolved=false&limit=10').then(r => r.json()).catch(() => ({ alerts: [] }))
        ]);

        data = {
          metrics: metricsSummary,
          services: healthData.services || [],
          alerts: alertsData.alerts || [],
          timestamp: new Date().toISOString()
        };
        break;

      case 'services':
        const servicesData = await fetch('/api/health').then(r => r.json()).catch(() => ({ services: [] }));
        data = {
          services: servicesData.services || [],
          timestamp: new Date().toISOString()
        };
        break;

      case 'metrics':
        const metricsData = await fetch('/api/metrics/summary').then(r => r.json()).catch(() => ({}));
        data = {
          summary: metricsData,
          timestamp: new Date().toISOString()
        };
        break;

      case 'traces':
        const tracesData = await fetch('/api/tracing/stats').then(r => r.json()).catch(() => ({}));
        data = {
          stats: tracesData,
          timestamp: new Date().toISOString()
        };
        break;

      case 'logs':
        const logsData = await fetch('/api/logs/stats').then(r => r.json()).catch(() => ({}));
        data = {
          stats: logsData,
          timestamp: new Date().toISOString()
        };
        break;

      case 'alerts':
        const alertsOnlyData = await fetch('/api/alerts?resolved=false&limit=50').then(r => r.json()).catch(() => ({ alerts: [] }));
        data = {
          alerts: alertsOnlyData.alerts || [],
          timestamp: new Date().toISOString()
        };
        break;

      default:
        throw new Error(`Unknown dashboard data type: ${type}`);
    }

    logger.info('Dashboard data retrieved', {
      type,
      requestId: req.id
    });

    res.json(data);
  } catch (error) {
    logger.error('Error getting dashboard data:', error);
    res.status(500).json({
      error: 'Internal server error',
      message: error instanceof Error ? error.message : 'Unknown error'
    });
  }
});

// GET /dashboard/config - Get dashboard configuration
router.get('/config', (req, res) => {
  try {
    const config = {
      refreshInterval: 30000, // 30 seconds
      chartTypes: {
        metrics: 'line',
        traces: 'timeline',
        logs: 'table'
      },
      colors: {
        healthy: '#38a169',
        degraded: '#d69e2e',
        unhealthy: '#e53e3e',
        unknown: '#718096',
        critical: '#e53e3e',
        warning: '#d69e2e',
        info: '#3182ce'
      },
      endpoints: {
        metrics: '/api/metrics',
        traces: '/api/tracing',
        logs: '/api/logs',
        alerts: '/api/alerts',
        health: '/api/health'
      },
      timestamp: new Date().toISOString()
    };

    logger.info('Dashboard config retrieved', {
      requestId: req.id
    });

    res.json(config);
  } catch (error) {
    logger.error('Error getting dashboard config:', error);
    res.status(500).json({
      error: 'Internal server error',
      message: error instanceof Error ? error.message : 'Unknown error'
    });
  }
});

// GET /dashboard/status - Get overall platform status
router.get('/status', async (req, res) => {
  try {
    const [tracingHealth, loggingHealth, metricsHealth, alertingHealth, healthHealth] = await Promise.all([
      fetch('/api/tracing/health').then(r => r.json()).catch(() => ({ status: 'unknown' })),
      fetch('/api/logs/health').then(r => r.json()).catch(() => ({ status: 'unknown' })),
      fetch('/api/metrics/health').then(r => r.json()).catch(() => ({ status: 'unknown' })),
      fetch('/api/alerts/health').then(r => r.json()).catch(() => ({ status: 'unknown' })),
      fetch('/api/health/health').then(r => r.json()).catch(() => ({ status: 'unknown' }))
    ]);

    const overallStatus = {
      status: 'healthy',
      services: {
        tracing: tracingHealth.status,
        logging: loggingHealth.status,
        metrics: metricsHealth.status,
        alerting: alertingHealth.status,
        health: healthHealth.status
      },
      timestamp: new Date().toISOString(),
      lastCheck: new Date().toISOString()
    };

    // Determine overall status
    const serviceStatuses = Object.values(overallStatus.services);
    if (serviceStatuses.includes('unhealthy')) {
      overallStatus.status = 'unhealthy';
    } else if (serviceStatuses.includes('degraded')) {
      overallStatus.status = 'degraded';
    }

    logger.info('Platform status retrieved', {
      overallStatus: overallStatus.status,
      requestId: req.id
    });

    res.json(overallStatus);
  } catch (error) {
    logger.error('Error getting platform status:', error);
    res.status(500).json({
      error: 'Internal server error',
      message: error instanceof Error ? error.message : 'Unknown error'
    });
  }
});

export { router as dashboardRoutes };