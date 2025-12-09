import { EventEmitter } from 'events';
import PDFDocument from 'pdfkit';
import fs from 'fs';
import path from 'path';
import { queryWithRetry, executeTenantQuery } from '../utils/database';
import { logger } from '../utils/logger';

export interface Invoice {
  id: string;
  tenantId: string;
  subscriptionId?: string;
  number: string;
  status: 'draft' | 'open' | 'paid' | 'void' | 'uncollectible';
  amount: number;
  currency: string;
  dueDate: Date;
  paidAt?: Date;
  lineItems: InvoiceLineItem[];
  period: {
    start: Date;
    end: Date;
  };
  stripeInvoiceId?: string;
  pdfUrl?: string;
  customerInfo: {
    name: string;
    email: string;
    address?: {
      line1: string;
      line2?: string;
      city: string;
      state: string;
      postalCode: string;
      country: string;
    };
  };
  createdAt: Date;
  updatedAt: Date;
}

export interface InvoiceLineItem {
  id: string;
  description: string;
  amount: number;
  quantity: number;
  unitPrice: number;
  period?: {
    start: Date;
    end: Date;
  };
  metadata?: Record<string, any>;
}

export interface GenerateInvoiceParams {
  tenantId: string;
  subscriptionId?: string;
  period: {
    start: Date;
    end: Date;
  };
  includeUsage?: boolean;
  includeOverage?: boolean;
}

export class InvoiceGenerator extends EventEmitter {
  private isInitialized = false;
  private invoicesDir: string;

  constructor() {
    super();
    this.invoicesDir = process.env.INVOICES_DIR || path.join(process.cwd(), 'invoices');
    this.ensureInvoicesDirectory();
  }

  async initialize(): Promise<void> {
    logger.info('Initializing Invoice Generator');
    
    try {
      // Create invoices table if it doesn't exist
      await this.createInvoicesTable();
      
      this.isInitialized = true;
      this.emit('initialized');
      
      logger.info('Invoice Generator initialized');
    } catch (error) {
      logger.error('Failed to initialize Invoice Generator:', error);
      throw error;
    }
  }

  async shutdown(): Promise<void> {
    this.isInitialized = false;
    this.emit('shutdown');
    
    logger.info('Invoice Generator shutdown complete');
  }

  isReady(): boolean {
    return this.isInitialized;
  }

  private ensureInvoicesDirectory(): void {
    if (!fs.existsSync(this.invoicesDir)) {
      fs.mkdirSync(this.invoicesDir, { recursive: true });
    }
  }

  private async createInvoicesTable(): Promise<void> {
    const createTableQuery = `
      CREATE TABLE IF NOT EXISTS invoices (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        tenant_id VARCHAR(255) NOT NULL,
        subscription_id VARCHAR(255),
        invoice_number VARCHAR(100) NOT NULL UNIQUE,
        status VARCHAR(50) NOT NULL,
        amount DECIMAL(20,6) NOT NULL,
        currency VARCHAR(3) NOT NULL DEFAULT 'USD',
        due_date TIMESTAMPTZ NOT NULL,
        paid_at TIMESTAMPTZ,
        period_start TIMESTAMPTZ NOT NULL,
        period_end TIMESTAMPTZ NOT NULL,
        stripe_invoice_id VARCHAR(255),
        pdf_url TEXT,
        customer_name VARCHAR(255) NOT NULL,
        customer_email VARCHAR(255) NOT NULL,
        customer_address JSONB,
        line_items JSONB NOT NULL,
        metadata JSONB,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      
      CREATE INDEX IF NOT EXISTS idx_invoices_tenant_id ON invoices (tenant_id);
      CREATE INDEX IF NOT EXISTS idx_invoices_status ON invoices (status);
      CREATE INDEX IF NOT EXISTS idx_invoices_number ON invoices (invoice_number);
      CREATE INDEX IF NOT EXISTS idx_invoices_period ON invoices (period_start, period_end);
    `;

    await queryWithRetry(createTableQuery);
  }

  async generateInvoice(params: GenerateInvoiceParams): Promise<Invoice> {
    try {
      const { tenantId, subscriptionId, period, includeUsage = true, includeOverage = true } = params;

      // Get customer information
      const customerInfo = await this.getCustomerInfo(tenantId);
      
      // Generate line items based on subscription and usage
      const lineItems = await this.generateLineItems(tenantId, subscriptionId, period, includeUsage, includeOverage);
      
      // Calculate total amount
      const amount = lineItems.reduce((sum, item) => sum + item.amount, 0);
      
      // Generate invoice number
      const invoiceNumber = await this.generateInvoiceNumber();
      
      // Create invoice record
      const invoice: Invoice = {
        id: `inv_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`,
        tenantId,
        subscriptionId,
        number: invoiceNumber,
        status: 'open',
        amount,
        currency: 'USD',
        dueDate: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000), // 30 days from now
        lineItems,
        period,
        customerInfo,
        createdAt: new Date(),
        updatedAt: new Date()
      };

      // Save to database
      await this.saveInvoice(invoice);
      
      // Generate PDF
      const pdfPath = await this.generatePDF(invoice);
      invoice.pdfUrl = pdfPath;
      
      // Update database with PDF URL
      await this.updateInvoicePDF(invoice.id, pdfPath);
      
      this.emit('invoice_generated', invoice);
      
      logger.info(`Generated invoice ${invoice.number} for tenant ${tenantId} (${invoice.amount} ${invoice.currency})`);
      return invoice;

    } catch (error) {
      logger.error('Failed to generate invoice:', error);
      throw error;
    }
  }

  async getInvoice(invoiceId: string): Promise<Invoice | null> {
    const query = `
      SELECT * FROM invoices WHERE id = $1
    `;
    
    const result = await queryWithRetry(query, [invoiceId]);
    
    if (result.rows.length === 0) {
      return null;
    }
    
    return this.mapDbRowToInvoice(result.rows[0]);
  }

  async getInvoices(
    tenantId: string, 
    limit: number = 50, 
    offset: number = 0,
    status?: Invoice['status']
  ): Promise<Invoice[]> {
    let query = `
      SELECT * FROM invoices WHERE tenant_id = $1
    `;
    
    const params: any[] = [tenantId];
    
    if (status) {
      query += ` AND status = $2`;
      params.push(status);
    }
    
    query += ` ORDER BY created_at DESC LIMIT $${params.length + 1} OFFSET $${params.length + 2}`;
    params.push(limit, offset);
    
    const result = await executeTenantQuery(tenantId, query, params);
    
    return result.rows.map(row => this.mapDbRowToInvoice(row));
  }

  async getInvoiceByNumber(invoiceNumber: string): Promise<Invoice | null> {
    const query = `
      SELECT * FROM invoices WHERE invoice_number = $1
    `;
    
    const result = await queryWithRetry(query, [invoiceNumber]);
    
    if (result.rows.length === 0) {
      return null;
    }
    
    return this.mapDbRowToInvoice(result.rows[0]);
  }

  async updateInvoiceStatus(
    invoiceId: string, 
    status: Invoice['status'], 
    paidAt?: Date
  ): Promise<Invoice> {
    const invoice = await this.getInvoice(invoiceId);
    if (!invoice) {
      throw new Error(`Invoice ${invoiceId} not found`);
    }

    const updates: any = {
      status,
      updatedAt: new Date()
    };

    if (paidAt) {
      updates.paidAt = paidAt.toISOString();
    }

    const query = `
      UPDATE invoices 
      SET status = $1, paid_at = $2, updated_at = NOW()
      WHERE id = $3
      RETURNING *
    `;
    
    const result = await queryWithRetry(query, [
      status,
      paidAt?.toISOString() || null,
      invoiceId
    ]);
    
    const updatedInvoice = this.mapDbRowToInvoice(result.rows[0]);
    
    this.emit('invoice_updated', updatedInvoice);
    
    return updatedInvoice;
  }

  async sendInvoice(invoiceId: string): Promise<void> {
    const invoice = await this.getInvoice(invoiceId);
    if (!invoice) {
      throw new Error(`Invoice ${invoiceId} not found`);
    }

    try {
      // In production, this would integrate with email service
      logger.info(`Sending invoice ${invoice.number} to ${invoice.customerInfo.email}`);
      
      // Mock email sending
      await this.sendEmail(invoice);
      
      // Update status to sent (if applicable)
      if (invoice.status === 'open') {
        await this.updateInvoiceStatus(invoiceId, 'open');
      }
      
    } catch (error) {
      logger.error(`Failed to send invoice ${invoice.number}:`, error);
      throw error;
    }
  }

  async generatePDF(invoice: Invoice): Promise<string> {
    return new Promise((resolve, reject) => {
      try {
        const fileName = `${invoice.number}.pdf`;
        const filePath = path.join(this.invoicesDir, fileName);
        const relativePath = `/invoices/${fileName}`;

        const doc = new PDFDocument({ margin: 50 });
        const stream = fs.createWriteStream(filePath);
        
        doc.pipe(stream);

        // Header
        doc.fontSize(20).text('INVOICE', { align: 'center' });
        doc.moveDown();
        
        // Company info (mock)
        doc.fontSize(12)
           .text('AI Platform Inc.')
           .text('123 Tech Street')
           .text('San Francisco, CA 94105')
           .text('support@aiplatform.com')
           .moveDown();

        // Invoice details
        doc.fontSize(12)
           .text(`Invoice Number: ${invoice.number}`)
           .text(`Date: ${invoice.createdAt.toLocaleDateString()}`)
           .text(`Due Date: ${invoice.dueDate.toLocaleDateString()}`)
           .moveDown();

        // Customer info
        doc.fontSize(12)
           .text('Bill To:', { underline: true })
           .text(invoice.customerInfo.name)
           .text(invoice.customerInfo.email);
           
        if (invoice.customerInfo.address) {
          const addr = invoice.customerInfo.address;
          doc.text(addr.line1);
          if (addr.line2) doc.text(addr.line2);
          doc.text(`${addr.city}, ${addr.state} ${addr.postalCode}`);
          doc.text(addr.country);
        }
        
        doc.moveDown();

        // Line items table
        doc.fontSize(12).text('Description', { underline: true });
        doc.moveDown(0.5);

        doc.fontSize(10);
        invoice.lineItems.forEach(item => {
          doc.text(item.description, { continued: true });
          doc.text(item.quantity.toString(), { align: 'right', continued: true });
          doc.text(item.unitPrice.toFixed(4), { align: 'right', continued: true });
          doc.text(item.amount.toFixed(2), { align: 'right' });
        });

        doc.moveDown();

        // Total
        doc.fontSize(12)
           .text('Total:', { align: 'right', continued: true })
           .text(`${invoice.currency} ${invoice.amount.toFixed(2)}`, { align: 'right' });

        // Period
        doc.moveDown();
        doc.fontSize(10)
           .text(`Service Period: ${invoice.period.start.toLocaleDateString()} - ${invoice.period.end.toLocaleDateString()}`);

        // Footer
        doc.moveDown(2);
        doc.fontSize(10)
           .text('Thank you for your business!', { align: 'center' });

        doc.end();

        stream.on('finish', () => {
          logger.info(`Generated PDF for invoice ${invoice.number}: ${filePath}`);
          resolve(relativePath);
        });

        stream.on('error', (error) => {
          logger.error(`Failed to generate PDF for invoice ${invoice.number}:`, error);
          reject(error);
        });

      } catch (error) {
        logger.error(`Error generating PDF for invoice ${invoice.number}:`, error);
        reject(error);
      }
    });
  }

  async downloadInvoicePDF(invoiceId: string): Promise<Buffer> {
    const invoice = await this.getInvoice(invoiceId);
    if (!invoice || !invoice.pdfUrl) {
      throw new Error(`PDF not found for invoice ${invoiceId}`);
    }

    const filePath = path.join(process.cwd(), invoice.pdfUrl);
    
    if (!fs.existsSync(filePath)) {
      throw new Error(`PDF file not found: ${filePath}`);
    }

    return fs.readFileSync(filePath);
  }

  async handleStripeWebhook(event: any): Promise<void> {
    try {
      switch (event.type) {
        case 'invoice.created':
          await this.handleInvoiceCreated(event.data.object);
          break;
        
        case 'invoice.updated':
          await this.handleInvoiceUpdated(event.data.object);
          break;
        
        case 'invoice.payment_succeeded':
          await this.handleInvoicePaymentSucceeded(event.data.object);
          break;
        
        case 'invoice.payment_failed':
          await this.handleInvoicePaymentFailed(event.data.object);
          break;
        
        default:
          logger.info(`Unhandled Stripe invoice webhook: ${event.type}`);
      }
    } catch (error) {
      logger.error('Error handling Stripe invoice webhook:', error);
      throw error;
    }
  }

  private async handleInvoiceCreated(stripeInvoice: any): Promise<void> {
    // Sync with local invoice if needed
    logger.info(`Stripe invoice created: ${stripeInvoice.id}`);
  }

  private async handleInvoiceUpdated(stripeInvoice: any): Promise<void> {
    // Update local invoice status
    logger.info(`Stripe invoice updated: ${stripeInvoice.id}`);
  }

  private async handleInvoicePaymentSucceeded(stripeInvoice: any): Promise<void> {
    const invoice = await this.getInvoiceByNumber(stripeInvoice.number);
    if (invoice) {
      await this.updateInvoiceStatus(invoice.id, 'paid', new Date());
      logger.info(`Payment succeeded for invoice ${invoice.number}`);
    }
  }

  private async handleInvoicePaymentFailed(stripeInvoice: any): Promise<void> {
    const invoice = await this.getInvoiceByNumber(stripeInvoice.number);
    if (invoice) {
      await this.updateInvoiceStatus(invoice.id, 'uncollectible');
      logger.warn(`Payment failed for invoice ${invoice.number}`);
    }
  }

  private async getCustomerInfo(tenantId: string): Promise<Invoice['customerInfo']> {
    // In production, this would fetch from user/tenant database
    return {
      name: `Tenant ${tenantId}`,
      email: `billing@tenant-${tenantId}.com`,
      address: {
        line1: '123 Business St',
        city: 'San Francisco',
        state: 'CA',
        postalCode: '94105',
        country: 'US'
      }
    };
  }

  private async generateLineItems(
    tenantId: string,
    subscriptionId?: string,
    period?: { start: Date; end: Date },
    includeUsage?: boolean,
    includeOverage?: boolean
  ): Promise<InvoiceLineItem[]> {
    const lineItems: InvoiceLineItem[] = [];

    // Add subscription fee
    if (subscriptionId) {
      const subscription = await this.getSubscription(subscriptionId);
      if (subscription) {
        lineItems.push({
          id: `item_${Date.now()}_sub`,
          description: `${subscription.metadata?.planName || 'Subscription'} - Monthly Plan`,
          amount: subscription.metadata?.planPrice || 0,
          quantity: 1,
          unitPrice: subscription.metadata?.planPrice || 0,
          period: period
        });
      }
    }

    // Add usage charges
    if (includeUsage && period) {
      const usageSummary = await this.getUsageSummary(tenantId, period);
      
      // Token usage
      if (usageSummary.tokens > 0) {
        lineItems.push({
          id: `item_${Date.now()}_tokens`,
          description: `Token Usage (${usageSummary.tokens.toLocaleString()} tokens)`,
          amount: usageSummary.tokenCost,
          quantity: usageSummary.tokens,
          unitPrice: usageSummary.tokenCost / usageSummary.tokens,
          period: period
        });
      }

      // Request charges
      if (usageSummary.requests > 0) {
        lineItems.push({
          id: `item_${Date.now()}_requests`,
          description: `API Requests (${usageSummary.requests.toLocaleString()} requests)`,
          amount: usageSummary.requestCost,
          quantity: usageSummary.requests,
          unitPrice: usageSummary.requestCost / usageSummary.requests,
          period: period
        });
      }
    }

    // Add overage charges
    if (includeOverage && subscriptionId) {
      const overage = await this.calculateOverage(tenantId, subscriptionId);
      
      if (overage.tokens > 0) {
        lineItems.push({
          id: `item_${Date.now()}_overage_tokens`,
          description: `Token Overage (${overage.tokens.toLocaleString()} tokens over limit)`,
          amount: overage.tokenCost,
          quantity: overage.tokens,
          unitPrice: overage.tokenCost / overage.tokens,
          period: period
        });
      }

      if (overage.requests > 0) {
        lineItems.push({
          id: `item_${Date.now()}_overage_requests`,
          description: `Request Overage (${overage.requests.toLocaleString()} requests over limit)`,
          amount: overage.requestCost,
          quantity: overage.requests,
          unitPrice: overage.requestCost / overage.requests,
          period: period
        });
      }
    }

    return lineItems;
  }

  private async generateInvoiceNumber(): Promise<string> {
    const year = new Date().getFullYear();
    const month = String(new Date().getMonth() + 1).padStart(2, '0');
    
    // Get the next sequence number for this month
    const query = `
      SELECT COUNT(*) as count 
      FROM invoices 
      WHERE invoice_number LIKE $1
    `;
    
    const result = await queryWithRetry(query, [`${year}${month}-%`]);
    const count = parseInt(result.rows[0].count) + 1;
    
    return `${year}${month}-${String(count).padStart(4, '0')}`;
  }

  private async saveInvoice(invoice: Invoice): Promise<void> {
    const query = `
      INSERT INTO invoices (
        id, tenant_id, subscription_id, invoice_number, status, amount, currency,
        due_date, period_start, period_end, stripe_invoice_id, pdf_url,
        customer_name, customer_email, customer_address, line_items, created_at, updated_at
      ) VALUES (
        $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18
      )
    `;

    await queryWithRetry(query, [
      invoice.id,
      invoice.tenantId,
      invoice.subscriptionId || null,
      invoice.number,
      invoice.status,
      invoice.amount,
      invoice.currency,
      invoice.dueDate.toISOString(),
      invoice.period.start.toISOString(),
      invoice.period.end.toISOString(),
      invoice.stripeInvoiceId || null,
      invoice.pdfUrl || null,
      invoice.customerInfo.name,
      invoice.customerInfo.email,
      invoice.customerInfo.address ? JSON.stringify(invoice.customerInfo.address) : null,
      JSON.stringify(invoice.lineItems),
      invoice.createdAt.toISOString(),
      invoice.updatedAt.toISOString()
    ]);
  }

  private async updateInvoicePDF(invoiceId: string, pdfUrl: string): Promise<void> {
    const query = `
      UPDATE invoices 
      SET pdf_url = $1, updated_at = NOW()
      WHERE id = $2
    `;
    
    await queryWithRetry(query, [pdfUrl, invoiceId]);
  }

  private mapDbRowToInvoice(row: any): Invoice {
    return {
      id: row.id,
      tenantId: row.tenant_id,
      subscriptionId: row.subscription_id,
      number: row.invoice_number,
      status: row.status,
      amount: parseFloat(row.amount),
      currency: row.currency,
      dueDate: new Date(row.due_date),
      paidAt: row.paid_at ? new Date(row.paid_at) : undefined,
      lineItems: JSON.parse(row.line_items),
      period: {
        start: new Date(row.period_start),
        end: new Date(row.period_end)
      },
      stripeInvoiceId: row.stripe_invoice_id,
      pdfUrl: row.pdf_url,
      customerInfo: {
        name: row.customer_name,
        email: row.customer_email,
        address: row.customer_address ? JSON.parse(row.customer_address) : undefined
      },
      createdAt: new Date(row.created_at),
      updatedAt: new Date(row.updated_at)
    };
  }

  // Mock methods - in production, these would integrate with actual services
  private async getSubscription(subscriptionId: string): Promise<any> {
    // Mock subscription data
    return {
      id: subscriptionId,
      metadata: {
        planName: 'Pro Plan',
        planPrice: 99.00
      }
    };
  }

  private async getUsageSummary(tenantId: string, period: { start: Date; end: Date }): Promise<any> {
    // Mock usage summary
    return {
      tokens: 1500000,
      requests: 15000,
      tokenCost: 15.00,
      requestCost: 7.50
    };
  }

  private async calculateOverage(tenantId: string, subscriptionId: string): Promise<any> {
    // Mock overage calculation
    return {
      tokens: 500000,
      requests: 5000,
      tokenCost: 5.00,
      requestCost: 2.50
    };
  }

  private async sendEmail(invoice: Invoice): Promise<void> {
    // Mock email sending
    logger.info(`Mock email sent to ${invoice.customerInfo.email} for invoice ${invoice.number}`);
    
    // In production, integrate with:
    // - SendGrid
    // - AWS SES
    // - Mailgun
    // - etc.
  }
}