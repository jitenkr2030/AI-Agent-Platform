import { DatabaseService } from './database';
import { RedisService } from './redis';
import { AuthService, AuthUser } from './auth';
import { Logger } from '../utils/logger';
import { v4 as uuidv4 } from 'uuid';

export interface UserProfile {
  id: string;
  email: string;
  firstName: string;
  lastName: string;
  role: string;
  status: string;
  lastLoginAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

export interface CreateUserRequest {
  email: string;
  password: string;
  firstName: string;
  lastName: string;
  role?: string;
  status?: string;
}

export interface UpdateUserRequest {
  firstName?: string;
  lastName?: string;
  role?: string;
  status?: string;
}

export interface UserFilter {
  role?: string;
  status?: string;
  search?: string;
  page?: number;
  limit?: number;
}

export interface PaginatedUsers {
  users: UserProfile[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

export class UserService {
  private static instance: UserService;
  private database: DatabaseService;
  private redis: RedisService;
  private authService: AuthService;
  private logger: Logger;

  private constructor() {
    this.database = DatabaseService.getInstance();
    this.redis = RedisService.getInstance();
    this.authService = AuthService.getInstance();
    this.logger = new Logger('UserService');
  }

  public static getInstance(): UserService {
    if (!UserService.instance) {
      UserService.instance = new UserService();
    }
    return UserService.instance;
  }

  public async initialize(): Promise<void> {
    try {
      // Initialize any required data or checks
      this.logger.info('User service initialized');
    } catch (error) {
      this.logger.error('Failed to initialize user service', error);
      throw error;
    }
  }

  public async createUser(request: CreateUserRequest, createdBy: string): Promise<UserProfile> {
    try {
      // Check if user already exists
      const existingUser = await this.database.getUserByEmail(request.email);
      
      if (existingUser) {
        throw new Error('User with this email already exists');
      }

      // Hash password
      const bcrypt = require('bcryptjs');
      const passwordHash = await bcrypt.hash(request.password, 12);

      // Create user
      const userId = uuidv4();
      
      const userData = {
        id: userId,
        email: request.email,
        passwordHash,
        firstName: request.firstName,
        lastName: request.lastName,
        role: request.role || 'user',
        status: request.status || 'active',
        createdBy,
        updatedBy: createdBy
      };

      const user = await this.database.createUser(userData);

      // Create audit log
      await this.database.createAuditLog({
        id: uuidv4(),
        userId: createdBy,
        action: 'user_created',
        resourceType: 'user',
        resourceId: user.id,
        details: {
          targetUserEmail: user.email,
          targetUserRole: user.role,
          targetUserStatus: user.status
        },
        ipAddress: '127.0.0.1',
        userAgent: 'web-dashboard'
      });

      this.logger.info('User created successfully', {
        createdBy,
        targetUserId: user.id,
        targetUserEmail: user.email
      });

      return {
        id: user.id,
        email: user.email,
        firstName: user.first_name,
        lastName: user.last_name,
        role: user.role,
        status: user.status,
        lastLoginAt: user.last_login_at,
        createdAt: user.created_at,
        updatedAt: user.updated_at
      };
    } catch (error) {
      this.logger.error('User creation failed', {
        createdBy,
        email: request.email,
        error: error instanceof Error ? error.message : error
      });
      throw error;
    }
  }

  public async getUser(id: string): Promise<UserProfile | null> {
    try {
      const user = await this.database.getUserById(id);

      if (!user) {
        return null;
      }

      return {
        id: user.id,
        email: user.email,
        firstName: user.first_name,
        lastName: user.last_name,
        role: user.role,
        status: user.status,
        lastLoginAt: user.last_login_at,
        createdAt: user.created_at,
        updatedAt: user.updated_at
      };
    } catch (error) {
      this.logger.error('Failed to get user', {
        userId: id,
        error: error instanceof Error ? error.message : error
      });
      throw error;
    }
  }

  public async getUserByEmail(email: string): Promise<UserProfile | null> {
    try {
      const user = await this.database.getUserByEmail(email);

      if (!user) {
        return null;
      }

      return {
        id: user.id,
        email: user.email,
        firstName: user.first_name,
        lastName: user.last_name,
        role: user.role,
        status: user.status,
        lastLoginAt: user.last_login_at,
        createdAt: user.created_at,
        updatedAt: user.updated_at
      };
    } catch (error) {
      this.logger.error('Failed to get user by email', {
        email,
        error: error instanceof Error ? error.message : error
      });
      throw error;
    }
  }

  public async updateUser(id: string, updates: UpdateUserRequest, updatedBy: string): Promise<UserProfile | null> {
    try {
      const existingUser = await this.database.getUserById(id);

      if (!existingUser) {
        throw new Error('User not found');
      }

      // Prepare update data
      const updateData: any = {};
      
      if (updates.firstName !== undefined) updateData.first_name = updates.firstName;
      if (updates.lastName !== undefined) updateData.last_name = updates.lastName;
      if (updates.role !== undefined) updateData.role = updates.role;
      if (updates.status !== undefined) updateData.status = updates.status;
      
      updateData.updated_by = updatedBy;

      const updatedUser = await this.database.updateUser(id, updateData);

      if (!updatedUser) {
        return null;
      }

      // Invalidate user cache
      await this.redis.invalidateUserAuth(id);

      // Create audit log
      await this.database.createAuditLog({
        id: uuidv4(),
        userId: updatedBy,
        action: 'user_updated',
        resourceType: 'user',
        resourceId: id,
        details: {
          updatedFields: Object.keys(updateData),
          previousRole: existingUser.role,
          newRole: updates.role,
          previousStatus: existingUser.status,
          newStatus: updates.status
        },
        ipAddress: '127.0.0.1',
        userAgent: 'web-dashboard'
      });

      this.logger.info('User updated successfully', {
        updatedBy,
        userId: id,
        updatedFields: Object.keys(updateData)
      });

      return {
        id: updatedUser.id,
        email: updatedUser.email,
        firstName: updatedUser.first_name,
        lastName: updatedUser.last_name,
        role: updatedUser.role,
        status: updatedUser.status,
        lastLoginAt: updatedUser.last_login_at,
        createdAt: updatedUser.created_at,
        updatedAt: updatedUser.updated_at
      };
    } catch (error) {
      this.logger.error('User update failed', {
        updatedBy,
        userId: id,
        error: error instanceof Error ? error.message : error
      });
      throw error;
    }
  }

  public async deleteUser(id: string, deletedBy: string): Promise<boolean> {
    try {
      const existingUser = await this.database.getUserById(id);

      if (!existingUser) {
        throw new Error('User not found');
      }

      const success = await this.database.deleteUser(id);

      if (success) {
        // Invalidate user cache
        await this.redis.invalidateUserAuth(id);

        // Create audit log
        await this.database.createAuditLog({
          id: uuidv4(),
          userId: deletedBy,
          action: 'user_deleted',
          resourceType: 'user',
          resourceId: id,
          details: {
            deletedUserEmail: existingUser.email,
            deletedUserRole: existingUser.role
          },
          ipAddress: '127.0.0.1',
          userAgent: 'web-dashboard'
        });

        this.logger.info('User deleted successfully', {
          deletedBy,
          userId: id,
          userEmail: existingUser.email
        });
      }

      return success;
    } catch (error) {
      this.logger.error('User deletion failed', {
        deletedBy,
        userId: id,
        error: error instanceof Error ? error.message : error
      });
      throw error;
    }
  }

  public async getUsers(filter: UserFilter = {}): Promise<PaginatedUsers> {
    try {
      const page = filter.page || 1;
      const limit = Math.min(filter.limit || 20, 100); // Max 100 per page
      const offset = (page - 1) * limit;

      // Build query conditions
      let whereConditions = ["status != 'deleted'"];
      const queryParams: any[] = [];

      if (filter.role) {
        whereConditions.push(`role = $${queryParams.length + 1}`);
        queryParams.push(filter.role);
      }

      if (filter.status) {
        whereConditions.push(`status = $${queryParams.length + 1}`);
        queryParams.push(filter.status);
      }

      if (filter.search) {
        whereConditions.push(`(
          email ILIKE $${queryParams.length + 1} OR 
          first_name ILIKE $${queryParams.length + 1} OR 
          last_name ILIKE $${queryParams.length + 1}
        )`);
        queryParams.push(`%${filter.search}%`);
      }

      const whereClause = whereConditions.join(' AND ');

      // Get total count
      const countQuery = `SELECT COUNT(*) as total FROM users WHERE ${whereClause}`;
      const countResult = await this.database.query(countQuery, queryParams);
      const total = parseInt(countResult.rows[0].total, 10);

      // Get users with pagination
      const query = `
        SELECT id, email, first_name, last_name, role, status, 
               last_login_at, created_at, updated_at
        FROM users 
        WHERE ${whereClause}
        ORDER BY created_at DESC 
        LIMIT $${queryParams.length + 1} OFFSET $${queryParams.length + 2}
      `;
      
      queryParams.push(limit, offset);

      const result = await this.database.query(query, queryParams);

      const users: UserProfile[] = result.rows.map(row => ({
        id: row.id,
        email: row.email,
        firstName: row.first_name,
        lastName: row.last_name,
        role: row.role,
        status: row.status,
        lastLoginAt: row.last_login_at,
        createdAt: row.created_at,
        updatedAt: row.updated_at
      }));

      const totalPages = Math.ceil(total / limit);

      return {
        users,
        total,
        page,
        limit,
        totalPages
      };
    } catch (error) {
      this.logger.error('Failed to get users', {
        filter,
        error: error instanceof Error ? error.message : error
      });
      throw error;
    }
  }

  public async getUserStats(): Promise<any> {
    try {
      const query = `
        SELECT 
          COUNT(*) as total_users,
          COUNT(CASE WHEN status = 'active' THEN 1 END) as active_users,
          COUNT(CASE WHEN status = 'inactive' THEN 1 END) as inactive_users,
          COUNT(CASE WHEN status = 'suspended' THEN 1 END) as suspended_users,
          COUNT(CASE WHEN role = 'admin' THEN 1 END) as admin_users,
          COUNT(CASE WHEN role = 'user' THEN 1 END) as regular_users,
          COUNT(CASE WHEN last_login_at >= NOW() - INTERVAL '30 days' THEN 1 END) as recent_logins,
          MAX(last_login_at) as last_login,
          COUNT(CASE WHEN created_at >= NOW() - INTERVAL '30 days' THEN 1 END) as new_users_30d
        FROM users 
        WHERE status != 'deleted'
      `;

      const result = await this.database.query(query);
      const stats = result.rows[0];

      return {
        totalUsers: parseInt(stats.total_users, 10),
        activeUsers: parseInt(stats.active_users, 10),
        inactiveUsers: parseInt(stats.inactive_users, 10),
        suspendedUsers: parseInt(stats.suspended_users, 10),
        adminUsers: parseInt(stats.admin_users, 10),
        regularUsers: parseInt(stats.regular_users, 10),
        recentLogins: parseInt(stats.recent_logins, 10),
        lastLogin: stats.last_login,
        newUsers30d: parseInt(stats.new_users_30d, 10)
      };
    } catch (error) {
      this.logger.error('Failed to get user stats', {
        error: error instanceof Error ? error.message : error
      });
      throw error;
    }
  }

  public async getUserActivity(userId: string, days: number = 30): Promise<any[]> {
    try {
      const query = `
        SELECT 
          DATE(created_at) as date,
          action,
          resource_type,
          COUNT(*) as count
        FROM audit_log 
        WHERE user_id = $1 
          AND created_at >= NOW() - INTERVAL '${days} days'
        GROUP BY DATE(created_at), action, resource_type
        ORDER BY date DESC, count DESC
      `;

      const result = await this.database.query(query, [userId]);
      return result.rows;
    } catch (error) {
      this.logger.error('Failed to get user activity', {
        userId,
        days,
        error: error instanceof Error ? error.message : error
      });
      throw error;
    }
  }

  public async changeUserRole(userId: string, newRole: string, changedBy: string): Promise<void> {
    try {
      const existingUser = await this.database.getUserById(userId);

      if (!existingUser) {
        throw new Error('User not found');
      }

      if (existingUser.role === newRole) {
        throw new Error('User already has this role');
      }

      // Update user role
      await this.database.updateUser(userId, {
        role: newRole,
        updated_by: changedBy
      });

      // Invalidate user cache
      await this.redis.invalidateUserAuth(userId);

      // Create audit log
      await this.database.createAuditLog({
        id: uuidv4(),
        userId: changedBy,
        action: 'user_role_changed',
        resourceType: 'user',
        resourceId: userId,
        details: {
          targetUserEmail: existingUser.email,
          previousRole: existingUser.role,
          newRole
        },
        ipAddress: '127.0.0.1',
        userAgent: 'web-dashboard'
      });

      this.logger.info('User role changed successfully', {
        changedBy,
        userId,
        previousRole: existingUser.role,
        newRole
      });
    } catch (error) {
      this.logger.error('User role change failed', {
        changedBy,
        userId,
        newRole,
        error: error instanceof Error ? error.message : error
      });
      throw error;
    }
  }

  public async suspendUser(userId: string, suspendedBy: string, reason?: string): Promise<void> {
    try {
      const existingUser = await this.database.getUserById(userId);

      if (!existingUser) {
        throw new Error('User not found');
      }

      if (existingUser.status === 'suspended') {
        throw new Error('User is already suspended');
      }

      // Update user status
      await this.database.updateUser(userId, {
        status: 'suspended',
        updated_by: suspendedBy
      });

      // Invalidate user cache
      await this.redis.invalidateUserAuth(userId);

      // Create audit log
      await this.database.createAuditLog({
        id: uuidv4(),
        userId: suspendedBy,
        action: 'user_suspended',
        resourceType: 'user',
        resourceId: userId,
        details: {
          targetUserEmail: existingUser.email,
          previousStatus: existingUser.status,
          reason
        },
        ipAddress: '127.0.0.1',
        userAgent: 'web-dashboard'
      });

      this.logger.info('User suspended successfully', {
        suspendedBy,
        userId,
        reason
      });
    } catch (error) {
      this.logger.error('User suspension failed', {
        suspendedBy,
        userId,
        reason,
        error: error instanceof Error ? error.message : error
      });
      throw error;
    }
  }

  public async activateUser(userId: string, activatedBy: string): Promise<void> {
    try {
      const existingUser = await this.database.getUserById(userId);

      if (!existingUser) {
        throw new Error('User not found');
      }

      if (existingUser.status === 'active') {
        throw new Error('User is already active');
      }

      // Update user status
      await this.database.updateUser(userId, {
        status: 'active',
        updated_by: activatedBy
      });

      // Invalidate user cache
      await this.redis.invalidateUserAuth(userId);

      // Create audit log
      await this.database.createAuditLog({
        id: uuidv4(),
        userId: activatedBy,
        action: 'user_activated',
        resourceType: 'user',
        resourceId: userId,
        details: {
          targetUserEmail: existingUser.email,
          previousStatus: existingUser.status
        },
        ipAddress: '127.0.0.1',
        userAgent: 'web-dashboard'
      });

      this.logger.info('User activated successfully', {
        activatedBy,
        userId
      });
    } catch (error) {
      this.logger.error('User activation failed', {
        activatedBy,
        userId,
        error: error instanceof Error ? error.message : error
      });
      throw error;
    }
  }

  public async bulkUpdateUsers(userIds: string[], updates: UpdateUserRequest, updatedBy: string): Promise<{ success: number; failed: number }> {
    try {
      let success = 0;
      let failed = 0;

      for (const userId of userIds) {
        try {
          await this.updateUser(userId, updates, updatedBy);
          success++;
        } catch (error) {
          this.logger.error('Bulk update failed for user', {
            userId,
            error: error instanceof Error ? error.message : error
          });
          failed++;
        }
      }

      // Create audit log for bulk operation
      await this.database.createAuditLog({
        id: uuidv4(),
        userId: updatedBy,
        action: 'bulk_user_update',
        resourceType: 'user',
        resourceId: 'bulk_operation',
        details: {
          userIds,
          updates,
          success,
          failed
        },
        ipAddress: '127.0.0.1',
        userAgent: 'web-dashboard'
      });

      this.logger.info('Bulk user update completed', {
        updatedBy,
        totalUsers: userIds.length,
        success,
        failed
      });

      return { success, failed };
    } catch (error) {
      this.logger.error('Bulk user update failed', {
        updatedBy,
        userIds,
        error: error instanceof Error ? error.message : error
      });
      throw error;
    }
  }
}