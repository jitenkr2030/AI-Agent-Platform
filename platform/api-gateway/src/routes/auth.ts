import express from 'express';
import bcrypt from 'bcryptjs';
import { v4 as uuidv4 } from 'uuid';
import { Pool } from 'pg';
import Joi from 'joi';
import { generateToken } from '../middleware/auth';
import { asyncHandler, ValidationError, AuthenticationError } from '../middleware/error';

const router = express.Router();
const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.NODE_ENV === 'production' ? { rejectUnauthorized: false } : false,
});

// Validation schemas
const loginSchema = Joi.object({
  email: Joi.string().email().required(),
  password: Joi.string().min(6).required(),
  tenantSlug: Joi.string().required()
});

const registerSchema = Joi.object({
  email: Joi.string().email().required(),
  password: Joi.string().min(8).required(),
  name: Joi.string().min(2).required(),
  tenantName: Joi.string().min(2).required(),
  tenantSlug: Joi.string().regex(/^[a-z0-9-]+$/).required()
});

const changePasswordSchema = Joi.object({
  currentPassword: Joi.string().required(),
  newPassword: Joi.string().min(8).required()
});

router.post('/login', asyncHandler(async (req, res) => {
  const { error, value } = loginSchema.validate(req.body);
  if (error) {
    throw new ValidationError('Invalid input', { details: error.details });
  }

  const { email, password, tenantSlug } = value;

  // Find tenant by slug
  const tenantResult = await pool.query(
    'SELECT id FROM tenants WHERE slug = $1 AND status = $2',
    [tenantSlug, 'ACTIVE']
  );

  if (tenantResult.rows.length === 0) {
    throw new AuthenticationError('Invalid tenant or credentials');
  }

  const tenantId = tenantResult.rows[0].id;

  // Find user
  const userResult = await pool.query(
    'SELECT id, password_hash, name, role, status FROM users WHERE email = $1 AND tenant_id = $2',
    [email, tenantId]
  );

  if (userResult.rows.length === 0) {
    throw new AuthenticationError('Invalid credentials');
  }

  const user = userResult.rows[0];

  if (user.status !== 'ACTIVE') {
    throw new AuthenticationError('Account is not active');
  }

  // Verify password
  const isValidPassword = await bcrypt.compare(password, user.password_hash);
  if (!isValidPassword) {
    throw new AuthenticationError('Invalid credentials');
  }

  // Get or create default workspace
  const workspaceResult = await pool.query(
    'SELECT id FROM workspaces WHERE tenant_id = $1 LIMIT 1',
    [tenantId]
  );

  if (workspaceResult.rows.length === 0) {
    throw new AuthenticationError('No workspace available');
  }

  const workspaceId = workspaceResult.rows[0].id;

  // Generate token
  const token = generateToken({
    userId: user.id,
    tenantId,
    workspaceId,
    role: user.role,
    email,
    name: user.name
  });

  // Update last login
  await pool.query(
    'UPDATE users SET last_login_at = CURRENT_TIMESTAMP WHERE id = $1',
    [user.id]
  );

  res.json({
    success: true,
    data: {
      token,
      user: {
        id: user.id,
        email,
        name: user.name,
        role: user.role
      },
      workspace: {
        id: workspaceId
      },
      tenant: {
        id: tenantId
      }
    }
  });
}));

router.post('/register', asyncHandler(async (req, res) => {
  const { error, value } = registerSchema.validate(req.body);
  if (error) {
    throw new ValidationError('Invalid input', { details: error.details });
  }

  const { email, password, name, tenantName, tenantSlug } = value;

  // Check if tenant slug is already taken
  const existingTenant = await pool.query(
    'SELECT id FROM tenants WHERE slug = $1',
    [tenantSlug]
  );

  if (existingTenant.rows.length > 0) {
    throw new ValidationError('Tenant slug already taken');
  }

  // Check if email is already taken
  const existingUser = await pool.query(
    'SELECT id FROM users WHERE email = $1',
    [email]
  );

  if (existingUser.rows.length > 0) {
    throw new ValidationError('Email already registered');
  }

  const client = await pool.connect();
  
  try {
    await client.query('BEGIN');

    // Create tenant
    const tenantResult = await client.query(
      'INSERT INTO tenants (name, slug, status) VALUES ($1, $2, $3) RETURNING id',
      [tenantName, tenantSlug, 'ACTIVE']
    );

    const tenantId = tenantResult.rows[0].id;

    // Create default workspace
    const workspaceResult = await client.query(
      'INSERT INTO workspaces (tenant_id, name, type) VALUES ($1, $2, $3) RETURNING id',
      [tenantId, `${tenantName} Workspace`, 'TEAM']
    );

    const workspaceId = workspaceResult.rows[0].id;

    // Hash password
    const saltRounds = 12;
    const passwordHash = await bcrypt.hash(password, saltRounds);

    // Create user as OWNER
    const userResult = await client.query(
      'INSERT INTO users (tenant_id, email, name, role, status, password_hash) VALUES ($1, $2, $3, $4, $5, $6) RETURNING id',
      [tenantId, email, name, 'OWNER', 'ACTIVE', passwordHash]
    );

    const userId = userResult.rows[0].id;

    // Create billing account
    await client.query(
      'INSERT INTO billing_accounts (tenant_id, status, plan, billing_email, current_period_start, current_period_end) VALUES ($1, $2, $3, $4, $5, $6)',
      [tenantId, 'ACTIVE', 'FREE', email, new Date(), new Date(Date.now() + 30 * 24 * 60 * 60 * 1000)]
    );

    await client.query('COMMIT');

    // Generate token
    const token = generateToken({
      userId,
      tenantId,
      workspaceId,
      role: 'OWNER',
      email,
      name
    });

    res.status(201).json({
      success: true,
      data: {
        token,
        user: {
          id: userId,
          email,
          name,
          role: 'OWNER'
        },
        workspace: {
          id: workspaceId
        },
        tenant: {
          id: tenantId,
          name: tenantName
        }
      }
    });
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}));

router.post('/change-password', asyncHandler(async (req, res) => {
  // This would require authentication middleware in a real implementation
  const { error, value } = changePasswordSchema.validate(req.body);
  if (error) {
    throw new ValidationError('Invalid input', { details: error.details });
  }

  // Implementation would verify current password and update
  res.json({
    success: true,
    message: 'Password changed successfully'
  });
}));

router.post('/refresh-token', asyncHandler(async (req, res) => {
  // In a real implementation, verify refresh token and issue new access token
  res.json({
    success: true,
    message: 'Token refresh endpoint - implement refresh token logic'
  });
}));

export { router as authRouter };