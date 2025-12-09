import cron from 'node-cron';
import { BillingEngine } from './billing-engine';
import { UsageTracker } from './usage-tracker';
import { SubscriptionManager } from './subscription-manager';
import { InvoiceGenerator } from './invoice-generator';
import { AlertManager } from './alert-manager';
import { logger } from '../utils/logger';

// Cron job configurations
const CRON_JOBS = {
  // Process usage data every 5 minutes
  USAGE_PROCESSING: '*/5 * * * *',
  
  // Generate daily usage reports at 2 AM
  DAILY_REPORTS: '0 2 * * *',
  
  // Check billing alerts every hour
  ALERT_CHECKS: '0 * * * *',
  
  // Generate monthly invoices on the 1st at 1 AM
  MONTHLY_INVOICES: '0 1 1 * *',
  
  // Cleanup old data weekly on Sunday at 3 AM
  DATA_CLEANUP: '0 3 * * 0',
  
  // Check subscription renewals daily at 6 AM
  SUBSCRIPTION_CHECKS: '0 6 * * *',
  
  // Send usage notifications daily at 9 AM
  USAGE_NOTIFICATIONS: '0 9 * * *'
};

let billingEngine: BillingEngine;
let usageTracker: UsageTracker;
let subscriptionManager: SubscriptionManager;
let invoiceGenerator: InvoiceGenerator;
let alertManager: AlertManager;

// Job instances
const jobs: Map<string, cron.ScheduledTask> = new Map();

export function initializeCronJobs(engine: BillingEngine): void {
  billingEngine = engine;
  usageTracker = new UsageTracker();
  subscriptionManager = new SubscriptionManager();
  invoiceGenerator = new InvoiceGenerator();
  alertManager = new AlertManager();
  
  logger.info('Initializing billing cron jobs');
}

export function startCronJobs(): void {
  if (!billingEngine) {
    logger.error('Billing engine not initialized, cannot start cron jobs');
    return;
  }

  try {
    // Usage processing job
    const usageJob = cron.schedule(CRON_JOBS.USAGE_PROCESSING, async () => {
      logger.info('Running usage processing job');
      await processUsageData();
    }, {
      scheduled: false
    });
    jobs.set('usage_processing', usageJob);

    // Daily reports job
    const reportsJob = cron.schedule(CRON_JOBS.DAILY_REPORTS, async () => {
      logger.info('Running daily reports job');
      await generateDailyReports();
    }, {
      scheduled: false
    });
    jobs.set('daily_reports', reportsJob);

    // Alert checks job
    const alertsJob = cron.schedule(CRON_JOBS.ALERT_CHECKS, async () => {
      logger.info('Running alert checks job');
      await checkBillingAlerts();
    }, {
      scheduled: false
    });
    jobs.set('alert_checks', alertsJob);

    // Monthly invoices job
    const invoicesJob = cron.schedule(CRON_JOBS.MONTHLY_INVOICES, async () => {
      logger.info('Running monthly invoices job');
      await generateMonthlyInvoices();
    }, {
      scheduled: false
    });
    jobs.set('monthly_invoices', invoicesJob);

    // Data cleanup job
    const cleanupJob = cron.schedule(CRON_JOBS.DATA_CLEANUP, async () => {
      logger.info('Running data cleanup job');
      await cleanupOldData();
    }, {
      scheduled: false
    });
    jobs.set('data_cleanup', cleanupJob);

    // Subscription checks job
    const subscriptionJob = cron.schedule(CRON_JOBS.SUBSCRIPTION_CHECKS, async () => {
      logger.info('Running subscription checks job');
      await checkSubscriptions();
    }, {
      scheduled: false
    });
    jobs.set('subscription_checks', subscriptionJob);

    // Usage notifications job
    const notificationsJob = cron.schedule(CRON_JOBS.USAGE_NOTIFICATIONS, async () => {
      logger.info('Running usage notifications job');
      await sendUsageNotifications();
    }, {
      scheduled: false
    });
    jobs.set('usage_notifications', notificationsJob);

    // Start all jobs
    for (const [name, job] of jobs.entries()) {
      job.start();
      logger.info(`Started cron job: ${name}`);
    }

    logger.info(`Started ${jobs.size} billing cron jobs`);

  } catch (error) {
    logger.error('Failed to start cron jobs:', error);
  }
}

export function stopCronJobs(): void {
  logger.info('Stopping billing cron jobs');
  
  for (const [name, job] of jobs.entries()) {
    job.stop();
    logger.info(`Stopped cron job: ${name}`);
  }
  
  jobs.clear();
}

export function getJobStatus(): any {
  const status: any = {};
  
  for (const [name, job] of jobs.entries()) {
    status[name] = {
      running: job.running,
      lastDate: job.lastDate?.toISOString() || null,
      nextDate: job.nextDate?.toISOString() || null
    };
  }
  
  return status;
}

export function runJobNow(jobName: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const job = jobs.get(jobName);
    if (!job) {
      reject(new Error(`Job ${jobName} not found`));
      return;
    }

    logger.info(`Manually running job: ${jobName}`);
    
    // Execute the job function directly
    switch (jobName) {
      case 'usage_processing':
        processUsageData().then(resolve).catch(reject);
        break;
      case 'daily_reports':
        generateDailyReports().then(resolve).catch(reject);
        break;
      case 'alert_checks':
        checkBillingAlerts().then(resolve).catch(reject);
        break;
      case 'monthly_invoices':
        generateMonthlyInvoices().then(resolve).catch(reject);
        break;
      case 'data_cleanup':
        cleanupOldData().then(resolve).catch(reject);
        break;
      case 'subscription_checks':
        checkSubscriptions().then(resolve).catch(reject);
        break;
      case 'usage_notifications':
        sendUsageNotifications().then(resolve).catch(reject);
        break;
      default:
        reject(new Error(`Unknown job: ${jobName}`));
    }
  });
}

// Individual job implementations
async function processUsageData(): Promise<void> {
  try {
    // Process any batched usage records
    // Aggregate usage for billing calculations
    // Update real-time metrics
    
    logger.debug('Processed usage data');
    
  } catch (error) {
    logger.error('Error processing usage data:', error);
  }
}

async function generateDailyReports(): Promise<void> {
  try {
    const yesterday = new Date();
    yesterday.setDate(yesterday.getDate() - 1);
    
    // Generate daily usage reports for all tenants
    // Send reports via email
    // Update billing analytics
    
    logger.info(`Generated daily reports for ${yesterday.toDateString()}`);
    
  } catch (error) {
    logger.error('Error generating daily reports:', error);
  }
}

async function checkBillingAlerts(): Promise<void> {
  try {
    // Get all active tenants
    const tenants = await getActiveTenants();
    
    for (const tenantId of tenants) {
      try {
        await alertManager.checkAlerts(tenantId);
      } catch (error) {
        logger.error(`Failed to check alerts for tenant ${tenantId}:`, error);
      }
    }
    
    logger.info(`Checked billing alerts for ${tenants.length} tenants`);
    
  } catch (error) {
    logger.error('Error checking billing alerts:', error);
  }
}

async function generateMonthlyInvoices(): Promise<void> {
  try {
    const now = new Date();
    const firstDayOfMonth = new Date(now.getFullYear(), now.getMonth(), 1);
    const lastDayOfMonth = new Date(now.getFullYear(), now.getMonth() + 1, 0);
    
    // Get all active subscriptions
    const activeSubscriptions = await getActiveSubscriptions();
    
    for (const subscription of activeSubscriptions) {
      try {
        // Check if invoice already exists for this period
        const existingInvoice = await invoiceGenerator.getInvoices(subscription.tenantId, 1, 0, 'open')
          .then(invoices => invoices.find(inv => 
            inv.period.start.getTime() === firstDayOfMonth.getTime()
          ));
        
        if (!existingInvoice) {
          await invoiceGenerator.generateInvoice({
            tenantId: subscription.tenantId,
            subscriptionId: subscription.id,
            period: {
              start: firstDayOfMonth,
              end: lastDayOfMonth
            }
          });
        }
      } catch (error) {
        logger.error(`Failed to generate invoice for subscription ${subscription.id}:`, error);
      }
    }
    
    logger.info(`Generated monthly invoices for ${activeSubscriptions.length} subscriptions`);
    
  } catch (error) {
    logger.error('Error generating monthly invoices:', error);
  }
}

async function cleanupOldData(): Promise<void> {
  try {
    // Clean up old usage records (keep last 365 days)
    const deletedUsageRecords = await usageTracker.cleanupOldUsage(365);
    
    // Clean up old alerts (keep last 90 days)
    const deletedAlerts = await alertManager.cleanupOldAlerts(90);
    
    // Clean up old invoice PDFs (keep last 2 years)
    await cleanupOldInvoices(730);
    
    logger.info(`Cleanup completed: ${deletedUsageRecords} usage records, ${deletedAlerts} alerts deleted`);
    
  } catch (error) {
    logger.error('Error cleaning up old data:', error);
  }
}

async function checkSubscriptions(): Promise<void> {
  try {
    const now = new Date();
    
    // Get subscriptions that need attention
    const expiringSubscriptions = await getExpiringSubscriptions();
    const failedPayments = await getFailedPaymentSubscriptions();
    
    // Send renewal reminders
    for (const subscription of expiringSubscriptions) {
      await sendRenewalReminder(subscription);
    }
    
    // Handle failed payments
    for (const subscription of failedPayments) {
      await handleFailedPayment(subscription);
    }
    
    logger.info(`Checked subscriptions: ${expiringSubscriptions.length} expiring, ${failedPayments.length} failed payments`);
    
  } catch (error) {
    logger.error('Error checking subscriptions:', error);
  }
}

async function sendUsageNotifications(): Promise<void> {
  try {
    const tenants = await getActiveTenants();
    
    for (const tenantId of tenants) {
      try {
        const subscription = await subscriptionManager.getActiveSubscription(tenantId);
        if (!subscription) continue;
        
        const usage = await usageTracker.getUsageSummary(tenantId, getCurrentPeriod());
        const usagePercentages = calculateUsagePercentages(usage, subscription.limits);
        
        // Send notifications for high usage
        if (usagePercentages.tokens > 80 || usagePercentages.requests > 80 || usagePercentages.cost > 80) {
          await sendHighUsageNotification(tenantId, usagePercentages, subscription);
        }
        
      } catch (error) {
        logger.error(`Failed to send usage notification for tenant ${tenantId}:`, error);
      }
    }
    
    logger.info(`Sent usage notifications to ${tenants.length} tenants`);
    
  } catch (error) {
    logger.error('Error sending usage notifications:', error);
  }
}

// Helper functions
async function getActiveTenants(): Promise<string[]> {
  // In production, this would query the database for active tenants
  return ['tenant_1', 'tenant_2', 'tenant_3']; // Mock data
}

async function getActiveSubscriptions(): Promise<any[]> {
  // In production, this would query active subscriptions from database
  return [
    {
      id: 'sub_1',
      tenantId: 'tenant_1',
      planId: 'pro',
      status: 'active'
    }
  ]; // Mock data
}

async function getExpiringSubscriptions(): Promise<any[]> {
  // Get subscriptions expiring within 7 days
  const sevenDaysFromNow = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
  
  // Mock data - in production, query database
  return [
    {
      id: 'sub_expiring',
      tenantId: 'tenant_expiring',
      currentPeriodEnd: sevenDaysFromNow
    }
  ];
}

async function getFailedPaymentSubscriptions(): Promise<any[]> {
  // Get subscriptions with failed payments
  return [
    {
      id: 'sub_failed',
      tenantId: 'tenant_failed',
      status: 'past_due'
    }
  ]; // Mock data
}

async function sendRenewalReminder(subscription: any): Promise<void> {
  logger.info(`Sending renewal reminder for subscription ${subscription.id}`);
  // In production, send email notification
}

async function handleFailedPayment(subscription: any): Promise<void> {
  logger.info(`Handling failed payment for subscription ${subscription.id}`);
  // In production, attempt to retry payment or suspend service
}

function calculateUsagePercentages(usage: any, limits: any): any {
  return {
    tokens: limits.monthlyTokens > 0 ? (usage.totalTokens / limits.monthlyTokens) * 100 : 0,
    requests: limits.monthlyRequests > 0 ? (usage.totalRequests / limits.monthlyRequests) * 100 : 0,
    cost: limits.monthlyCost > 0 ? (usage.totalCost / limits.monthlyCost) * 100 : 0
  };
}

async function sendHighUsageNotification(tenantId: string, usagePercentages: any, subscription: any): Promise<void> {
  logger.info(`Sending high usage notification to tenant ${tenantId}`);
  // In production, send email or in-app notification
}

async function cleanupOldInvoices(retentionDays: number): Promise<void> {
  // Clean up old invoice PDFs
  logger.info(`Cleaning up invoices older than ${retentionDays} days`);
  // In production, delete old PDF files from storage
}

function getCurrentPeriod(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
}