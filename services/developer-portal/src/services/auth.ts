import jwt from 'jsonwebtoken';
import bcrypt from 'bcryptjs';
import { v4 as uuidv4 } from 'uuid';
import { DatabaseService, IDeveloper } from './database';
import { RedisService } from './redis';
import winston from 'winston';

export interface AuthResult {
  success: boolean;
  token?: string;
  developer?: IDeveloper;
  error?: string;
}

export interface TokenPayload {
  userId: string;
  email: string;
  role: string;
  iat?: number;
  exp?: number;
}

export interface ApiKeyInfo {
  id: string;
  key: string;
  name: string;
  permissions: string[];
  isActive: boolean;
  createdAt: Date;
  lastUsed?: Date;
}

export class AuthService {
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

  private readonly JWT_SECRET = process.env.JWT_SECRET || 'developer-portal-secret';
  private readonly JWT_EXPIRES_IN = process.env.JWT_EXPIRES_IN || '24h';
  private readonly SALT_ROUNDS = 12;

  constructor(
    private database: DatabaseService,
    private redis: RedisService
  ) {}

  // User registration
  async register(developerData: {
    email: string;
    name: string;
    password: string;
    company?: string;
  }): Promise<AuthResult> {
    try {
      // Check if developer already exists
      const existingDeveloper = await this.database.findDeveloperByEmail(developerData.email);
      if (existingDeveloper) {
        return {
          success: false,
          error: 'Developer with this email already exists'
        };
      }

      // Hash password
      const hashedPassword = await this.hashPassword(developerData.password);

      // Create developer
      const developer = await this.database.createDeveloper({
        email: developerData.email,
        name: developerData.name,
        password: hashedPassword,
        company: developerData.company,
        role: 'developer',
        verificationStatus: 'pending',
        verificationToken: uuidv4()
      });

      // Generate JWT token
      const token = this.generateToken({
        userId: developer._id.toString(),
        email: developer.email,
        role: developer.role
      });

      // Cache developer session
      await this.redis.setSession(`user_${developer._id}`, {
        userId: developer._id.toString(),
        email: developer.email,
        role: developer.role,
        lastLogin: new Date()
      }, 86400); // 24 hours

      this.logger.info(`Developer registered successfully: ${developer.email}`);

      return {
        success: true,
        token,
        developer: developer as any
      };
    } catch (error) {
      this.logger.error('Error during registration:', error);
      return {
        success: false,
        error: 'Registration failed'
      };
    }
  }

  // User login
  async login(email: string, password: string): Promise<AuthResult> {
    try {
      // Find developer
      const developer = await this.database.findDeveloperByEmail(email);
      if (!developer) {
        return {
          success: false,
          error: 'Invalid email or password'
        };
      }

      // Check if developer is active
      if (!developer.isActive) {
        return {
          success: false,
          error: 'Account is deactivated'
        };
      }

      // Verify password
      const isValidPassword = await this.verifyPassword(password, (developer as any).password);
      if (!isValidPassword) {
        return {
          success: false,
          error: 'Invalid email or password'
        };
      }

      // Update last login
      await this.database.findDeveloperById(developer._id.toString()).then(dev => {
        if (dev) {
          (dev as any).lastLogin = new Date();
          dev.save();
        }
      });

      // Generate JWT token
      const token = this.generateToken({
        userId: developer._id.toString(),
        email: developer.email,
        role: developer.role
      });

      // Cache developer session
      await this.redis.setSession(`user_${developer._id}`, {
        userId: developer._id.toString(),
        email: developer.email,
        role: developer.role,
        lastLogin: new Date()
      }, 86400); // 24 hours

      this.logger.info(`Developer logged in successfully: ${developer.email}`);

      return {
        success: true,
        token,
        developer
      };
    } catch (error) {
      this.logger.error('Error during login:', error);
      return {
        success: false,
        error: 'Login failed'
      };
    }
  }

  // Token verification
  async verifyToken(token: string): Promise<TokenPayload | null> {
    try {
      const decoded = jwt.verify(token, this.JWT_SECRET) as TokenPayload;
      return decoded;
    } catch (error) {
      this.logger.error('Token verification failed:', error);
      return null;
    }
  }

  // Token refresh
  async refreshToken(refreshToken: string): Promise<AuthResult> {
    try {
      const decoded = jwt.verify(refreshToken, this.JWT_SECRET) as any;
      
      if (decoded.type !== 'refresh') {
        return {
          success: false,
          error: 'Invalid refresh token'
        };
      }

      // Get developer from database
      const developer = await this.database.findDeveloperById(decoded.userId);
      if (!developer || !developer.isActive) {
        return {
          success: false,
          error: 'Invalid refresh token'
        };
      }

      // Generate new access token
      const newToken = this.generateToken({
        userId: developer._id.toString(),
        email: developer.email,
        role: developer.role
      });

      return {
        success: true,
        token: newToken,
        developer
      };
    } catch (error) {
      this.logger.error('Token refresh failed:', error);
      return {
        success: false,
        error: 'Token refresh failed'
      };
    }
  }

  // Logout
  async logout(token: string): Promise<void> {
    try {
      const decoded = await this.verifyToken(token);
      if (decoded) {
        // Remove session from Redis
        await this.redis.deleteSession(`user_${decoded.userId}`);
        
        // Add token to blacklist (temporary blacklist)
        await this.redis.set(`blacklist_${token}`, true, 3600); // 1 hour blacklist
      }
    } catch (error) {
      this.logger.error('Error during logout:', error);
    }
  }

  // Generate API key
  async generateApiKey(developerId: string, name: string, permissions: string[]): Promise<ApiKeyInfo | null> {
    try {
      const developer = await this.database.findDeveloperById(developerId);
      if (!developer) {
        return null;
      }

      const apiKeyId = uuidv4();
      const apiKey = `dp_${apiKeyId}_${this.generateSecureRandomString(32)}`;

      const apiKeyInfo: ApiKeyInfo = {
        id: apiKeyId,
        key: apiKey,
        name,
        permissions,
        isActive: true,
        createdAt: new Date()
      };

      // Store API key in Redis for quick lookup
      await this.redis.storeApiKey(apiKeyId, {
        developerId,
        key: apiKey,
        name,
        permissions,
        isActive: true,
        createdAt: new Date()
      });

      // Update developer in database
      (developer as any).apiKeys.push(apiKeyInfo);
      await (developer as any).save();

      this.logger.info(`API key generated for developer ${developer.email}: ${name}`);

      return apiKeyInfo;
    } catch (error) {
      this.logger.error('Error generating API key:', error);
      return null;
    }
  }

  // Verify API key
  async verifyApiKey(apiKey: string): Promise<{ valid: boolean; permissions?: string[]; developerId?: string }> {
    try {
      // Extract API key ID from the full key
      const keyParts = apiKey.split('_');
      if (keyParts.length < 3 || keyParts[0] !== 'dp') {
        return { valid: false };
      }

      const apiKeyId = keyParts[1];

      // Check Redis first for quick lookup
      const cachedKey = await this.redis.getApiKey(apiKeyId);
      if (!cachedKey || !cachedKey.isActive) {
        return { valid: false };
      }

      // Verify the actual key matches
      if (cachedKey.key !== apiKey) {
        return { valid: false };
      }

      // Update last used timestamp
      await this.redis.storeApiKey(apiKeyId, {
        ...cachedKey,
        lastUsed: new Date()
      });

      // Update developer usage
      await this.database.updateDeveloperUsage(cachedKey.developerId);

      this.logger.debug(`API key verified successfully: ${apiKeyId}`);

      return {
        valid: true,
        permissions: cachedKey.permissions,
        developerId: cachedKey.developerId
      };
    } catch (error) {
      this.logger.error('Error verifying API key:', error);
      return { valid: false };
    }
  }

  // Revoke API key
  async revokeApiKey(developerId: string, keyId: string): Promise<boolean> {
    try {
      const developer = await this.database.findDeveloperById(developerId);
      if (!developer) {
        return false;
      }

      const apiKeyIndex = (developer as any).apiKeys.findIndex((key: any) => key.id === keyId);
      if (apiKeyIndex === -1) {
        return false;
      }

      // Mark as inactive in database
      (developer as any).apiKeys[apiKeyIndex].isActive = false;
      await (developer as any).save();

      // Remove from Redis
      await this.redis.revokeApiKey(keyId);

      this.logger.info(`API key revoked for developer ${developer.email}: ${keyId}`);

      return true;
    } catch (error) {
      this.logger.error('Error revoking API key:', error);
      return false;
    }
  }

  // Get developer's API keys
  async getDeveloperApiKeys(developerId: string): Promise<ApiKeyInfo[]> {
    try {
      const developer = await this.database.findDeveloperById(developerId);
      if (!developer) {
        return [];
      }

      // Mask the actual keys for security
      return (developer as any).apiKeys.map((key: any) => ({
        ...key,
        key: this.maskApiKey(key.key)
      }));
    } catch (error) {
      this.logger.error('Error getting developer API keys:', error);
      return [];
    }
  }

  // Update developer profile
  async updateProfile(developerId: string, updates: Partial<IDeveloper>): Promise<boolean> {
    try {
      const developer = await this.database.findDeveloperById(developerId);
      if (!developer) {
        return false;
      }

      // Update allowed fields
      const allowedUpdates = ['name', 'company', 'preferences'];
      for (const field of allowedUpdates) {
        if (updates[field as keyof IDeveloper] !== undefined) {
          (developer as any)[field] = updates[field as keyof IDeveloper];
        }
      }

      await (developer as any).save();

      // Update session cache
      const sessionData = await this.redis.getSession(`user_${developerId}`);
      if (sessionData) {
        await this.redis.setSession(`user_${developerId}`, {
          ...sessionData,
          name: updates.name || sessionData.name,
          company: updates.company || sessionData.company
        }, 86400);
      }

      this.logger.info(`Developer profile updated: ${developer.email}`);

      return true;
    } catch (error) {
      this.logger.error('Error updating developer profile:', error);
      return false;
    }
  }

  // Password management
  async changePassword(developerId: string, currentPassword: string, newPassword: string): Promise<boolean> {
    try {
      const developer = await this.database.findDeveloperById(developerId);
      if (!developer) {
        return false;
      }

      // Verify current password
      const isValidPassword = await this.verifyPassword(currentPassword, (developer as any).password);
      if (!isValidPassword) {
        return false;
      }

      // Hash new password
      const hashedPassword = await this.hashPassword(newPassword);

      // Update password
      (developer as any).password = hashedPassword;
      await (developer as any).save();

      this.logger.info(`Password changed for developer: ${developer.email}`);

      return true;
    } catch (error) {
      this.logger.error('Error changing password:', error);
      return false;
    }
  }

  async resetPassword(email: string): Promise<boolean> {
    try {
      const developer = await this.database.findDeveloperByEmail(email);
      if (!developer) {
        return false;
      }

      // Generate reset token
      const resetToken = uuidv4();
      const resetTokenExpiry = new Date(Date.now() + 3600000); // 1 hour

      // Store reset token (in production, send via email)
      await this.redis.set(`reset_${resetToken}`, {
        developerId: developer._id.toString(),
        email: developer.email,
        expiresAt: resetTokenExpiry
      }, 3600);

      this.logger.info(`Password reset initiated for: ${email}`);

      // In production, send email with reset link
      // For now, just log the token
      this.logger.info(`Reset token for ${email}: ${resetToken}`);

      return true;
    } catch (error) {
      this.logger.error('Error initiating password reset:', error);
      return false;
    }
  }

  // Utility methods
  private generateToken(payload: Omit<TokenPayload, 'iat' | 'exp'>): string {
    return jwt.sign(payload, this.JWT_SECRET, {
      expiresIn: this.JWT_EXPIRES_IN
    });
  }

  private generateRefreshToken(userId: string): string {
    return jwt.sign({ userId, type: 'refresh' }, this.JWT_SECRET, {
      expiresIn: '7d'
    });
  }

  private async hashPassword(password: string): Promise<string> {
    return await bcrypt.hash(password, this.SALT_ROUNDS);
  }

  private async verifyPassword(password: string, hashedPassword: string): Promise<boolean> {
    return await bcrypt.compare(password, hashedPassword);
  }

  private generateSecureRandomString(length: number): string {
    const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
    let result = '';
    for (let i = 0; i < length; i++) {
      result += chars.charAt(Math.floor(Math.random() * chars.length));
    }
    return result;
  }

  private maskApiKey(apiKey: string): string {
    if (apiKey.length <= 8) {
      return '*'.repeat(apiKey.length);
    }
    return apiKey.substring(0, 4) + '*'.repeat(apiKey.length - 8) + apiKey.substring(apiKey.length - 4);
  }

  // Health check
  async healthCheck(): Promise<boolean> {
    try {
      // Test database connection
      const dbHealth = await this.database.healthCheck();
      
      // Test Redis connection
      const redisHealth = await this.redis.healthCheck();

      return dbHealth && redisHealth;
    } catch (error) {
      this.logger.error('Auth service health check failed:', error);
      return false;
    }
  }
}