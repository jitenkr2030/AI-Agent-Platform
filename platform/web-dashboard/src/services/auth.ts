import jwt from 'jsonwebtoken';
import bcrypt from 'bcryptjs';
import passport from 'passport';
import { Strategy as JwtStrategy, ExtractJwt } from 'passport-jwt';
import { Strategy as LocalStrategy } from 'passport-local';
import { DatabaseService } from './database';
import { RedisService } from './redis';
import { Logger } from '../utils/logger';

export interface AuthUser {
  id: string;
  email: string;
  firstName: string;
  lastName: string;
  role: string;
  status: string;
}

export interface AuthTokenPayload {
  userId: string;
  email: string;
  role: string;
  iat: number;
  exp: number;
}

export interface LoginCredentials {
  email: string;
  password: string;
}

export interface RegisterData {
  email: string;
  password: string;
  firstName: string;
  lastName: string;
  role?: string;
}

export class AuthService {
  private static instance: AuthService;
  private database: DatabaseService;
  private redis: RedisService;
  private logger: Logger;
  private jwtSecret: string;
  private jwtExpiration: string;

  private constructor() {
    this.database = DatabaseService.getInstance();
    this.redis = RedisService.getInstance();
    this.logger = new Logger('AuthService');
    this.jwtSecret = process.env.JWT_SECRET || 'default-secret-key';
    this.jwtExpiration = process.env.JWT_EXPIRATION || '24h';
  }

  public static getInstance(): AuthService {
    if (!AuthService.instance) {
      AuthService.instance = new AuthService();
    }
    return AuthService.instance;
  }

  public async initialize(): Promise<void> {
    try {
      // Configure Passport strategies
      this.configurePassport();
      
      this.logger.info('Auth service initialized');
    } catch (error) {
      this.logger.error('Failed to initialize auth service', error);
      throw error;
    }
  }

  private configurePassport(): void {
    // JWT Strategy for API authentication
    passport.use(new JwtStrategy({
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      secretOrKey: this.jwtSecret
    }, async (payload: AuthTokenPayload, done) => {
      try {
        const user = await this.database.getUserById(payload.userId);
        
        if (!user || user.status !== 'active') {
          return done(null, false);
        }
        
        const authUser: AuthUser = {
          id: user.id,
          email: user.email,
          firstName: user.first_name,
          lastName: user.last_name,
          role: user.role,
          status: user.status
        };
        
        return done(null, authUser);
      } catch (error) {
        return done(error, false);
      }
    }));

    // Local Strategy for login
    passport.use(new LocalStrategy({
      usernameField: 'email',
      passwordField: 'password'
    }, async (email: string, password: string, done) => {
      try {
        const user = await this.database.getUserByEmail(email);
        
        if (!user) {
          return done(null, false, { message: 'Invalid credentials' });
        }
        
        if (user.status !== 'active') {
          return done(null, false, { message: 'Account is not active' });
        }
        
        const isPasswordValid = await bcrypt.compare(password, user.password_hash);
        
        if (!isPasswordValid) {
          return done(null, false, { message: 'Invalid credentials' });
        }
        
        // Update last login
        await this.database.updateUser(user.id, {
          last_login_at: new Date()
        });
        
        const authUser: AuthUser = {
          id: user.id,
          email: user.email,
          firstName: user.first_name,
          lastName: user.last_name,
          role: user.role,
          status: user.status
        };
        
        return done(null, authUser);
      } catch (error) {
        return done(error);
      }
    }));
  }

  public async register(registerData: RegisterData, createdBy?: string): Promise<{ user: AuthUser; token: string }> {
    try {
      // Check if user already exists
      const existingUser = await this.database.getUserByEmail(registerData.email);
      
      if (existingUser) {
        throw new Error('User with this email already exists');
      }
      
      // Hash password
      const passwordHash = await bcrypt.hash(registerData.password, 12);
      
      // Create user
      const userId = `user_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
      
      const userData = {
        id: userId,
        email: registerData.email,
        passwordHash,
        firstName: registerData.firstName,
        lastName: registerData.lastName,
        role: registerData.role || 'user',
        status: 'active',
        createdBy,
        updatedBy: createdBy
      };
      
      const user = await this.database.createUser(userData);
      
      // Generate token
      const token = this.generateToken({
        id: user.id,
        email: user.email,
        firstName: user.first_name,
        lastName: user.last_name,
        role: user.role,
        status: user.status
      });
      
      // Cache user authentication data
      const authData = {
        userId: user.id,
        email: user.email,
        role: user.role,
        loginTime: Date.now()
      };
      
      await this.redis.cacheUserAuth(user.id, authData);
      
      // Create audit log
      await this.database.createAuditLog({
        id: `audit_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`,
        userId: user.id,
        action: 'user_registered',
        resourceType: 'user',
        resourceId: user.id,
        details: {
          email: user.email,
          role: user.role
        },
        ipAddress: '127.0.0.1', // Will be set by middleware
        userAgent: 'web-dashboard'
      });
      
      this.logger.info('User registered successfully', {
        userId: user.id,
        email: user.email,
        role: user.role
      });
      
      return {
        user: {
          id: user.id,
          email: user.email,
          firstName: user.first_name,
          lastName: user.last_name,
          role: user.role,
          status: user.status
        },
        token
      };
    } catch (error) {
      this.logger.error('Registration failed', {
        email: registerData.email,
        error: error instanceof Error ? error.message : error
      });
      throw error;
    }
  }

  public async login(credentials: LoginCredentials, ipAddress?: string, userAgent?: string): Promise<{ user: AuthUser; token: string }> {
    try {
      const user = await this.database.getUserByEmail(credentials.email);
      
      if (!user) {
        throw new Error('Invalid credentials');
      }
      
      if (user.status !== 'active') {
        throw new Error('Account is not active');
      }
      
      const isPasswordValid = await bcrypt.compare(credentials.password, user.password_hash);
      
      if (!isPasswordValid) {
        throw new Error('Invalid credentials');
      }
      
      // Update last login
      await this.database.updateUser(user.id, {
        last_login_at: new Date()
      });
      
      // Generate token
      const token = this.generateToken({
        id: user.id,
        email: user.email,
        firstName: user.first_name,
        lastName: user.last_name,
        role: user.role,
        status: user.status
      });
      
      // Cache user authentication data
      const authData = {
        userId: user.id,
        email: user.email,
        role: user.role,
        loginTime: Date.now(),
        ipAddress,
        userAgent
      };
      
      await this.redis.cacheUserAuth(user.id, authData);
      
      // Create audit log
      await this.database.createAuditLog({
        id: `audit_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`,
        userId: user.id,
        action: 'user_login',
        resourceType: 'user',
        resourceId: user.id,
        details: {
          email: user.email,
          loginTime: new Date()
        },
        ipAddress,
        userAgent
      });
      
      this.logger.info('User logged in successfully', {
        userId: user.id,
        email: user.email,
        ipAddress
      });
      
      return {
        user: {
          id: user.id,
          email: user.email,
          firstName: user.first_name,
          lastName: user.last_name,
          role: user.role,
          status: user.status
        },
        token
      };
    } catch (error) {
      this.logger.error('Login failed', {
        email: credentials.email,
        ipAddress,
        error: error instanceof Error ? error.message : error
      });
      throw error;
    }
  }

  public async logout(userId: string, token?: string): Promise<void> {
    try {
      // Invalidate user auth cache
      await this.redis.invalidateUserAuth(userId);
      
      // If token is provided, you could add it to a blacklist
      if (token) {
        // Add token to blacklist (implement token blacklist if needed)
        await this.redis.invalidatePattern(`token:blacklist:*`);
      }
      
      // Create audit log
      await this.database.createAuditLog({
        id: `audit_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`,
        userId,
        action: 'user_logout',
        resourceType: 'user',
        resourceId: userId,
        details: {
          logoutTime: new Date()
        },
        ipAddress: '127.0.0.1',
        userAgent: 'web-dashboard'
      });
      
      this.logger.info('User logged out successfully', {
        userId
      });
    } catch (error) {
      this.logger.error('Logout failed', {
        userId,
        error: error instanceof Error ? error.message : error
      });
      throw error;
    }
  }

  public async refreshToken(token: string): Promise<string> {
    try {
      // Verify the existing token
      const decoded = jwt.verify(token, this.jwtSecret) as AuthTokenPayload;
      
      // Get fresh user data
      const user = await this.database.getUserById(decoded.userId);
      
      if (!user || user.status !== 'active') {
        throw new Error('Invalid token or user not active');
      }
      
      // Generate new token
      const newToken = this.generateToken({
        id: user.id,
        email: user.email,
        firstName: user.first_name,
        lastName: user.last_name,
        role: user.role,
        status: user.status
      });
      
      this.logger.info('Token refreshed successfully', {
        userId: user.id
      });
      
      return newToken;
    } catch (error) {
      this.logger.error('Token refresh failed', {
        error: error instanceof Error ? error.message : error
      });
      throw error;
    }
  }

  public async validateToken(token: string): Promise<AuthUser | null> {
    try {
      const decoded = jwt.verify(token, this.jwtSecret) as AuthTokenPayload;
      
      const user = await this.database.getUserById(decoded.userId);
      
      if (!user || user.status !== 'active') {
        return null;
      }
      
      return {
        id: user.id,
        email: user.email,
        firstName: user.first_name,
        lastName: user.last_name,
        role: user.role,
        status: user.status
      };
    } catch (error) {
      this.logger.error('Token validation failed', {
        error: error instanceof Error ? error.message : error
      });
      return null;
    }
  }

  public async changePassword(userId: string, currentPassword: string, newPassword: string): Promise<void> {
    try {
      const user = await this.database.getUserById(userId);
      
      if (!user) {
        throw new Error('User not found');
      }
      
      // Verify current password
      const isCurrentPasswordValid = await bcrypt.compare(currentPassword, user.password_hash);
      
      if (!isCurrentPasswordValid) {
        throw new Error('Current password is incorrect');
      }
      
      // Hash new password
      const newPasswordHash = await bcrypt.hash(newPassword, 12);
      
      // Update password
      await this.database.updateUser(userId, {
        password_hash: newPasswordHash
      });
      
      // Invalidate all sessions for this user
      await this.redis.invalidateUserAuth(userId);
      
      // Create audit log
      await this.database.createAuditLog({
        id: `audit_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`,
        userId,
        action: 'password_changed',
        resourceType: 'user',
        resourceId: userId,
        details: {
          changeTime: new Date()
        },
        ipAddress: '127.0.0.1',
        userAgent: 'web-dashboard'
      });
      
      this.logger.info('Password changed successfully', {
        userId
      });
    } catch (error) {
      this.logger.error('Password change failed', {
        userId,
        error: error instanceof Error ? error.message : error
      });
      throw error;
    }
  }

  public async resetPassword(email: string): Promise<string> {
    try {
      const user = await this.database.getUserByEmail(email);
      
      if (!user) {
        // Don't reveal if email exists or not
        return 'If the email exists, a reset link has been sent';
      }
      
      // Generate reset token
      const resetToken = jwt.sign(
        { userId: user.id, email: user.email, purpose: 'password_reset' },
        this.jwtSecret,
        { expiresIn: '1h' }
      );
      
      // Invalidate user sessions
      await this.redis.invalidateUserAuth(user.id);
      
      // Create audit log
      await this.database.createAuditLog({
        id: `audit_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`,
        userId: user.id,
        action: 'password_reset_requested',
        resourceType: 'user',
        resourceId: user.id,
        details: {
          email,
          requestTime: new Date()
        },
        ipAddress: '127.0.0.1',
        userAgent: 'web-dashboard'
      });
      
      this.logger.info('Password reset requested', {
        userId: user.id,
        email
      });
      
      // In production, you would send this token via email
      return resetToken;
    } catch (error) {
      this.logger.error('Password reset request failed', {
        email,
        error: error instanceof Error ? error.message : error
      });
      throw error;
    }
  }

  private generateToken(user: AuthUser): string {
    const payload: Omit<AuthTokenPayload, 'iat' | 'exp'> = {
      userId: user.id,
      email: user.email,
      role: user.role
    };
    
    return jwt.sign(payload, this.jwtSecret, {
      expiresIn: this.jwtExpiration,
      issuer: 'ai-agent-platform',
      audience: 'web-dashboard'
    });
  }

  public getPassport(): typeof passport {
    return passport;
  }
}