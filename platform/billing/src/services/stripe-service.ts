import Stripe from 'stripe';
import { EventEmitter } from 'events';
import { logger } from '../utils/logger';

export interface PaymentMethod {
  id: string;
  type: 'card' | 'bank_account' | 'paypal';
  last4?: string;
  brand?: string;
  expiryMonth?: number;
  expiryYear?: number;
  isDefault: boolean;
}

export interface PaymentIntent {
  id: string;
  amount: number;
  currency: string;
  status: 'requires_payment_method' | 'requires_confirmation' | 'requires_action' | 'processing' | 'requires_capture' | 'canceled' | 'succeeded';
  clientSecret?: string;
  metadata?: Record<string, any>;
}

export class StripeService extends EventEmitter {
  private stripe: Stripe;
  private isInitialized = false;
  private webhookEndpointSecret?: string;

  constructor() {
    super();
    const apiKey = process.env.STRIPE_SECRET_KEY || '';
    this.stripe = new Stripe(apiKey, {
      apiVersion: '2023-10-16',
    });
    this.webhookEndpointSecret = process.env.STRIPE_WEBHOOK_SECRET;
  }

  async initialize(): Promise<void> {
    logger.info('Initializing Stripe Service');
    
    try {
      if (!process.env.STRIPE_SECRET_KEY) {
        logger.warn('STRIPE_SECRET_KEY not configured, running in mock mode');
        this.isInitialized = true;
        return;
      }

      // Test Stripe connection
      await this.stripe.balance.retrieve();
      
      this.isInitialized = true;
      this.emit('initialized');
      
      logger.info('Stripe Service initialized');
    } catch (error) {
      logger.error('Failed to initialize Stripe Service:', error);
      throw error;
    }
  }

  async shutdown(): Promise<void> {
    this.isInitialized = false;
    this.emit('shutdown');
    
    logger.info('Stripe Service shutdown complete');
  }

  isReady(): boolean {
    return this.isInitialized;
  }

  // Customer Management
  async createCustomer(params: {
    email: string;
    name?: string;
    metadata?: Record<string, string>;
  }): Promise<Stripe.Customer> {
    try {
      const customer = await this.stripe.customers.create({
        email: params.email,
        name: params.name,
        metadata: params.metadata
      });
      
      logger.info(`Created Stripe customer: ${customer.id}`);
      return customer;
      
    } catch (error) {
      logger.error('Failed to create Stripe customer:', error);
      throw error;
    }
  }

  async updateCustomer(customerId: string, updates: {
    email?: string;
    name?: string;
    metadata?: Record<string, string>;
  }): Promise<Stripe.Customer> {
    try {
      const customer = await this.stripe.customers.update(customerId, updates);
      
      logger.info(`Updated Stripe customer: ${customerId}`);
      return customer;
      
    } catch (error) {
      logger.error(`Failed to update Stripe customer ${customerId}:`, error);
      throw error;
    }
  }

  async getCustomer(customerId: string): Promise<Stripe.Customer | null> {
    try {
      const customer = await this.stripe.customers.retrieve(customerId);
      return customer.deleted ? null : customer;
      
    } catch (error) {
      logger.error(`Failed to get Stripe customer ${customerId}:`, error);
      return null;
    }
  }

  // Payment Methods
  async createPaymentMethod(paymentMethodData: {
    type: 'card';
    card: {
      number: string;
      exp_month: number;
      exp_year: number;
      cvc: string;
    };
  }): Promise<Stripe.PaymentMethod> {
    try {
      const paymentMethod = await this.stripe.paymentMethods.create(paymentMethodData);
      
      logger.info(`Created payment method: ${paymentMethod.id}`);
      return paymentMethod;
      
    } catch (error) {
      logger.error('Failed to create payment method:', error);
      throw error;
    }
  }

  async attachPaymentMethod(paymentMethodId: string, customerId: string): Promise<Stripe.PaymentMethod> {
    try {
      const paymentMethod = await this.stripe.paymentMethods.attach(paymentMethodId, {
        customer: customerId
      });
      
      logger.info(`Attached payment method ${paymentMethodId} to customer ${customerId}`);
      return paymentMethod;
      
    } catch (error) {
      logger.error(`Failed to attach payment method ${paymentMethodId}:`, error);
      throw error;
    }
  }

  async getCustomerPaymentMethods(customerId: string): Promise<Stripe.PaymentMethod[]> {
    try {
      const paymentMethods = await this.stripe.paymentMethods.list({
        customer: customerId,
        type: 'card'
      });
      
      return paymentMethods.data;
      
    } catch (error) {
      logger.error(`Failed to get payment methods for customer ${customerId}:`, error);
      return [];
    }
  }

  async setDefaultPaymentMethod(customerId: string, paymentMethodId: string): Promise<Stripe.Customer> {
    try {
      const customer = await this.stripe.customers.update(customerId, {
        invoice_settings: {
          default_payment_method: paymentMethodId
        }
      });
      
      logger.info(`Set default payment method ${paymentMethodId} for customer ${customerId}`);
      return customer;
      
    } catch (error) {
      logger.error(`Failed to set default payment method for customer ${customerId}:`, error);
      throw error;
    }
  }

  // Subscriptions
  async createSubscription(params: {
    customerId: string;
    priceId: string;
    trialPeriodDays?: number;
    metadata?: Record<string, string>;
  }): Promise<Stripe.Subscription> {
    try {
      const subscription = await this.stripe.subscriptions.create({
        customer: params.customerId,
        items: [{ price: params.priceId }],
        trial_period_days: params.trialPeriodDays,
        metadata: params.metadata,
        payment_behavior: 'default_incomplete',
        payment_settings: { save_default_payment_method: 'on_subscription' },
        expand: ['latest_invoice.payment_intent']
      });
      
      logger.info(`Created Stripe subscription: ${subscription.id}`);
      return subscription;
      
    } catch (error) {
      logger.error('Failed to create Stripe subscription:', error);
      throw error;
    }
  }

  async updateSubscription(subscriptionId: string, updates: {
    priceId?: string;
    cancelAtPeriodEnd?: boolean;
    metadata?: Record<string, string>;
  }): Promise<Stripe.Subscription> {
    try {
      const updateData: any = {};
      
      if (updates.priceId) {
        updateData.items = [{ price: updates.priceId }];
      }
      
      if (updates.cancelAtPeriodEnd !== undefined) {
        updateData.cancel_at_period_end = updates.cancelAtPeriodEnd;
      }
      
      if (updates.metadata) {
        updateData.metadata = updates.metadata;
      }
      
      const subscription = await this.stripe.subscriptions.update(subscriptionId, updateData);
      
      logger.info(`Updated Stripe subscription: ${subscriptionId}`);
      return subscription;
      
    } catch (error) {
      logger.error(`Failed to update Stripe subscription ${subscriptionId}:`, error);
      throw error;
    }
  }

  async cancelSubscription(subscriptionId: string, immediate: boolean = false): Promise<Stripe.Subscription> {
    try {
      let subscription: Stripe.Subscription;
      
      if (immediate) {
        subscription = await this.stripe.subscriptions.cancel(subscriptionId);
      } else {
        subscription = await this.stripe.subscriptions.update(subscriptionId, {
          cancel_at_period_end: true
        });
      }
      
      logger.info(`Cancelled Stripe subscription: ${subscriptionId} (immediate: ${immediate})`);
      return subscription;
      
    } catch (error) {
      logger.error(`Failed to cancel Stripe subscription ${subscriptionId}:`, error);
      throw error;
    }
  }

  async getSubscription(subscriptionId: string): Promise<Stripe.Subscription | null> {
    try {
      const subscription = await this.stripe.subscriptions.retrieve(subscriptionId);
      return subscription;
      
    } catch (error) {
      logger.error(`Failed to get Stripe subscription ${subscriptionId}:`, error);
      return null;
    }
  }

  // Invoices
  async createInvoice(params: {
    customerId: string;
    subscriptionId?: string;
    metadata?: Record<string, string>;
  }): Promise<Stripe.Invoice> {
    try {
      const invoice = await this.stripe.invoices.create({
        customer: params.customerId,
        subscription: params.subscriptionId,
        metadata: params.metadata,
        auto_advance: true
      });
      
      // Finalize the invoice
      const finalizedInvoice = await this.stripe.invoices.finalizeInvoice(invoice.id);
      
      logger.info(`Created Stripe invoice: ${finalizedInvoice.id}`);
      return finalizedInvoice;
      
    } catch (error) {
      logger.error('Failed to create Stripe invoice:', error);
      throw error;
    }
  }

  async getInvoice(invoiceId: string): Promise<Stripe.Invoice | null> {
    try {
      const invoice = await this.stripe.invoices.retrieve(invoiceId);
      return invoice;
      
    } catch (error) {
      logger.error(`Failed to get Stripe invoice ${invoiceId}:`, error);
      return null;
    }
  }

  async sendInvoice(invoiceId: string): Promise<Stripe.Invoice> {
    try {
      const invoice = await this.stripe.invoices.sendInvoice(invoiceId);
      
      logger.info(`Sent Stripe invoice: ${invoiceId}`);
      return invoice;
      
    } catch (error) {
      logger.error(`Failed to send Stripe invoice ${invoiceId}:`, error);
      throw error;
    }
  }

  // Payment Intents
  async createPaymentIntent(params: {
    amount: number;
    currency: string;
    customerId?: string;
    paymentMethodId?: string;
    metadata?: Record<string, string>;
  }): Promise<PaymentIntent> {
    try {
      const paymentIntentData: any = {
        amount: Math.round(params.amount * 100), // Convert to cents
        currency: params.currency,
        metadata: params.metadata
      };
      
      if (params.customerId) {
        paymentIntentData.customer = params.customerId;
      }
      
      if (params.paymentMethodId) {
        paymentIntentData.payment_method = params.paymentMethodId;
        paymentIntentData.confirmation_method = 'manual';
        paymentIntentData.confirm = true;
      }
      
      const paymentIntent = await this.stripe.paymentIntents.create(paymentIntentData);
      
      return {
        id: paymentIntent.id,
        amount: params.amount,
        currency: params.currency,
        status: paymentIntent.status as any,
        clientSecret: paymentIntent.client_secret || undefined,
        metadata: params.metadata
      };
      
    } catch (error) {
      logger.error('Failed to create payment intent:', error);
      throw error;
    }
  }

  async confirmPaymentIntent(paymentIntentId: string): Promise<PaymentIntent> {
    try {
      const paymentIntent = await this.stripe.paymentIntents.confirm(paymentIntentId);
      
      return {
        id: paymentIntent.id,
        amount: paymentIntent.amount / 100,
        currency: paymentIntent.currency,
        status: paymentIntent.status as any,
        clientSecret: paymentIntent.client_secret || undefined
      };
      
    } catch (error) {
      logger.error(`Failed to confirm payment intent ${paymentIntentId}:`, error);
      throw error;
    }
  }

  // Webhooks
  async constructEvent(payload: string | Buffer, signature: string): Promise<Stripe.Event> {
    if (!this.webhookEndpointSecret) {
      throw new Error('Webhook endpoint secret not configured');
    }
    
    try {
      const event = this.stripe.webhooks.constructEvent(
        payload, 
        signature, 
        this.webhookEndpointSecret
      );
      
      return event;
      
    } catch (error) {
      logger.error('Failed to construct Stripe webhook event:', error);
      throw error;
    }
  }

  // Product and Price Management
  async createProduct(params: {
    name: string;
    description?: string;
    metadata?: Record<string, string>;
  }): Promise<Stripe.Product> {
    try {
      const product = await this.stripe.products.create(params);
      
      logger.info(`Created Stripe product: ${product.id}`);
      return product;
      
    } catch (error) {
      logger.error('Failed to create Stripe product:', error);
      throw error;
    }
  }

  async createPrice(params: {
    productId: string;
    unitAmount: number;
    currency: string;
    recurring?: {
      interval: 'month' | 'year';
      intervalCount?: number;
    };
    metadata?: Record<string, string>;
  }): Promise<Stripe.Price> {
    try {
      const price = await this.stripe.prices.create({
        product: params.productId,
        unit_amount: Math.round(params.unitAmount * 100), // Convert to cents
        currency: params.currency,
        recurring: params.recurring,
        metadata: params.metadata
      });
      
      logger.info(`Created Stripe price: ${price.id}`);
      return price;
      
    } catch (error) {
      logger.error('Failed to create Stripe price:', error);
      throw error;
    }
  }

  // Usage Records (for metered billing)
  async createUsageRecord(params: {
    subscriptionItemId: string;
    quantity: number;
    timestamp?: number;
    action?: 'increment' | 'set';
  }): Promise<Stripe.UsageRecord> {
    try {
      const usageRecord = await this.stripe.subscriptionItems.createUsageRecord(
        params.subscriptionItemId,
        {
          quantity: params.quantity,
          timestamp: params.timestamp || Math.floor(Date.now() / 1000),
          action: params.action || 'increment'
        }
      );
      
      logger.info(`Created usage record for subscription item: ${params.subscriptionItemId}`);
      return usageRecord;
      
    } catch (error) {
      logger.error('Failed to create usage record:', error);
      throw error;
    }
  }

  // Analytics and Reporting
  async getBalance(): Promise<Stripe.Balance> {
    try {
      return await this.stripe.balance.retrieve();
      
    } catch (error) {
      logger.error('Failed to get Stripe balance:', error);
      throw error;
    }
  }

  async getCharges(params: {
    customerId?: string;
    limit?: number;
    created?: {
      gte?: number;
      lte?: number;
    };
  }): Promise<Stripe.ApiList<Stripe.Charge>> {
    try {
      return await this.stripe.charges.list({
        customer: params.customerId,
        limit: params.limit,
        created: params.created
      });
      
    } catch (error) {
      logger.error('Failed to get Stripe charges:', error);
      throw error;
    }
  }

  async getPaymentMethods(customerId: string, type: string = 'card'): Promise<Stripe.ApiList<Stripe.PaymentMethod>> {
    try {
      return await this.stripe.paymentMethods.list({
        customer: customerId,
        type: type as any
      });
      
    } catch (error) {
      logger.error(`Failed to get payment methods for customer ${customerId}:`, error);
      throw error;
    }
  }

  // Utility Methods
  async formatAmount(amount: number, currency: string): Promise<string> {
    // This would use Intl.NumberFormat for proper currency formatting
    return new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: currency.toUpperCase()
    }).format(amount);
  }

  async validateWebhookSignature(payload: string, signature: string): Promise<boolean> {
    try {
      await this.constructEvent(payload, signature);
      return true;
    } catch (error) {
      logger.error('Invalid webhook signature:', error);
      return false;
    }
  }

  // Mock Methods (for testing without Stripe)
  async mockPaymentIntent(params: {
    amount: number;
    currency: string;
    customerId?: string;
  }): Promise<PaymentIntent> {
    // Return mock payment intent for testing
    return {
      id: `pi_mock_${Date.now()}`,
      amount: params.amount,
      currency: params.currency,
      status: 'succeeded',
      clientSecret: `pi_mock_${Date.now()}_secret`,
      metadata: { mock: 'true' }
    };
  }

  async mockCustomer(params: {
    email: string;
    name?: string;
  }): Promise<Stripe.Customer> {
    // Return mock customer for testing
    return {
      id: `cus_mock_${Date.now()}`,
      email: params.email,
      name: params.name,
      created: Math.floor(Date.now() / 1000),
      livemode: false,
      object: 'customer',
      metadata: {},
      subscriptions: { object: 'list', data: [], has_more: false, total_count: 0 },
      invoice_credit_balance: 0,
      balance: 0,
      currency: 'usd',
      delinquent: false,
      default_source: null,
      description: null,
      discount: null,
      email: params.email,
      invoice_settings: { default_payment_method: null, footer: null },
      livemode: false,
      name: params.name,
      next_invoice_sequence: 1,
      phone: null,
      shipping: null,
      tax_exempt: 'none'
    } as Stripe.Customer;
  }
}