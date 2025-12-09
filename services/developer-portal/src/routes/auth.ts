import { Router, Request, Response } from 'express';
import { body, validationResult } from 'express-validator';
import { AuthService } from '../services/auth';

export function authRoutes(authService: AuthService): Router {
  const router = Router();

  // Register new developer
  router.post('/register', [
    body('email')
      .isEmail()
      .normalizeEmail()
      .withMessage('Valid email is required'),
    body('name')
      .trim()
      .isLength({ min: 2, max: 100 })
      .withMessage('Name must be between 2 and 100 characters'),
    body('password')
      .isLength({ min: 8 })
      .withMessage('Password must be at least 8 characters long')
      .matches(/^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[@$!%*?&])[A-Za-z\d@$!%*?&]/)
      .withMessage('Password must contain at least one uppercase letter, one lowercase letter, one number, and one special character'),
    body('company')
      .optional()
      .trim()
      .isLength({ max: 100 })
      .withMessage('Company name must not exceed 100 characters')
  ], async (req: Request, res: Response) => {
    try {
      // Check for validation errors
      const errors = validationResult(req);
      if (!errors.isEmpty()) {
        return res.status(400).json({
          success: false,
          error: 'Validation failed',
          details: errors.array()
        });
      }

      const { email, name, password, company } = req.body;

      const result = await authService.register({
        email,
        name,
        password,
        company
      });

      if (!result.success) {
        return res.status(400).json({
          success: false,
          error: result.error
        });
      }

      res.status(201).json({
        success: true,
        data: {
          token: result.token,
          developer: {
            id: result.developer?.id,
            email: result.developer?.email,
            name: result.developer?.name,
            company: result.developer?.company,
            role: result.developer?.role,
            verificationStatus: result.developer?.verificationStatus
          }
        },
        message: 'Developer registered successfully'
      });

    } catch (error) {
      console.error('Registration error:', error);
      res.status(500).json({
        success: false,
        error: 'Internal server error'
      });
    }
  });

  // Login developer
  router.post('/login', [
    body('email')
      .isEmail()
      .normalizeEmail()
      .withMessage('Valid email is required'),
    body('password')
      .notEmpty()
      .withMessage('Password is required')
  ], async (req: Request, res: Response) => {
    try {
      // Check for validation errors
      const errors = validationResult(req);
      if (!errors.isEmpty()) {
        return res.status(400).json({
          success: false,
          error: 'Validation failed',
          details: errors.array()
        });
      }

      const { email, password } = req.body;

      const result = await authService.login(email, password);

      if (!result.success) {
        return res.status(401).json({
          success: false,
          error: result.error
        });
      }

      res.json({
        success: true,
        data: {
          token: result.token,
          developer: {
            id: result.developer?.id,
            email: result.developer?.email,
            name: result.developer?.name,
            company: result.developer?.company,
            role: result.developer?.role,
            lastLogin: result.developer?.lastLogin,
            preferences: result.developer?.preferences
          },
          refreshToken: authService['generateRefreshToken'](result.developer?.id || '')
        },
        message: 'Login successful'
      });

    } catch (error) {
      console.error('Login error:', error);
      res.status(500).json({
        success: false,
        error: 'Internal server error'
      });
    }
  });

  // Refresh token
  router.post('/refresh', [
    body('refreshToken')
      .notEmpty()
      .withMessage('Refresh token is required')
  ], async (req: Request, res: Response) => {
    try {
      const errors = validationResult(req);
      if (!errors.isEmpty()) {
        return res.status(400).json({
          success: false,
          error: 'Validation failed',
          details: errors.array()
        });
      }

      const { refreshToken } = req.body;

      const result = await authService.refreshToken(refreshToken);

      if (!result.success) {
        return res.status(401).json({
          success: false,
          error: result.error
        });
      }

      res.json({
        success: true,
        data: {
          token: result.token,
          developer: {
            id: result.developer?.id,
            email: result.developer?.email,
            name: result.developer?.name,
            role: result.developer?.role
          }
        },
        message: 'Token refreshed successfully'
      });

    } catch (error) {
      console.error('Token refresh error:', error);
      res.status(500).json({
        success: false,
        error: 'Internal server error'
      });
    }
  });

  // Logout
  router.post('/logout', async (req: Request, res: Response) => {
    try {
      const authHeader = req.headers.authorization;
      const token = authHeader && authHeader.split(' ')[1]; // Bearer TOKEN

      if (token) {
        await authService.logout(token);
      }

      res.json({
        success: true,
        message: 'Logout successful'
      });

    } catch (error) {
      console.error('Logout error:', error);
      res.status(500).json({
        success: false,
        error: 'Internal server error'
      });
    }
  });

  // Verify token
  router.get('/verify', async (req: Request, res: Response) => {
    try {
      const authHeader = req.headers.authorization;
      const token = authHeader && authHeader.split(' ')[1]; // Bearer TOKEN

      if (!token) {
        return res.status(401).json({
          success: false,
          error: 'No token provided'
        });
      }

      const payload = await authService.verifyToken(token);

      if (!payload) {
        return res.status(401).json({
          success: false,
          error: 'Invalid token'
        });
      }

      res.json({
        success: true,
        data: {
          valid: true,
          payload: {
            userId: payload.userId,
            email: payload.email,
            role: payload.role
          }
        }
      });

    } catch (error) {
      console.error('Token verification error:', error);
      res.status(500).json({
        success: false,
        error: 'Internal server error'
      });
    }
  });

  // Get current user profile
  router.get('/profile', async (req: Request, res: Response) => {
    try {
      const authHeader = req.headers.authorization;
      const token = authHeader && authHeader.split(' ')[1];

      if (!token) {
        return res.status(401).json({
          success: false,
          error: 'No token provided'
        });
      }

      const payload = await authService.verifyToken(token);
      if (!payload) {
        return res.status(401).json({
          success: false,
          error: 'Invalid token'
        });
      }

      // In a real implementation, you would fetch the user from the database
      res.json({
        success: true,
        data: {
          id: payload.userId,
          email: payload.email,
          name: 'Developer Name', // Would come from database
          role: payload.role,
          // Other profile fields would be populated from the database
        }
      });

    } catch (error) {
      console.error('Profile fetch error:', error);
      res.status(500).json({
        success: false,
        error: 'Internal server error'
      });
    }
  });

  // Update profile
  router.put('/profile', [
    body('name')
      .optional()
      .trim()
      .isLength({ min: 2, max: 100 })
      .withMessage('Name must be between 2 and 100 characters'),
    body('company')
      .optional()
      .trim()
      .isLength({ max: 100 })
      .withMessage('Company name must not exceed 100 characters'),
    body('preferences')
      .optional()
      .isObject()
      .withMessage('Preferences must be an object')
  ], async (req: Request, res: Response) => {
    try {
      const errors = validationResult(req);
      if (!errors.isEmpty()) {
        return res.status(400).json({
          success: false,
          error: 'Validation failed',
          details: errors.array()
        });
      }

      const authHeader = req.headers.authorization;
      const token = authHeader && authHeader.split(' ')[1];

      if (!token) {
        return res.status(401).json({
          success: false,
          error: 'No token provided'
        });
      }

      const payload = await authService.verifyToken(token);
      if (!payload) {
        return res.status(401).json({
          success: false,
          error: 'Invalid token'
        });
      }

      const updates = req.body;
      const success = await authService.updateProfile(payload.userId, updates);

      if (!success) {
        return res.status(400).json({
          success: false,
          error: 'Failed to update profile'
        });
      }

      res.json({
        success: true,
        message: 'Profile updated successfully'
      });

    } catch (error) {
      console.error('Profile update error:', error);
      res.status(500).json({
        success: false,
        error: 'Internal server error'
      });
    }
  });

  // Change password
  router.post('/change-password', [
    body('currentPassword')
      .notEmpty()
      .withMessage('Current password is required'),
    body('newPassword')
      .isLength({ min: 8 })
      .withMessage('New password must be at least 8 characters long')
      .matches(/^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[@$!%*?&])[A-Za-z\d@$!%*?&]/)
      .withMessage('New password must contain at least one uppercase letter, one lowercase letter, one number, and one special character')
  ], async (req: Request, res: Response) => {
    try {
      const errors = validationResult(req);
      if (!errors.isEmpty()) {
        return res.status(400).json({
          success: false,
          error: 'Validation failed',
          details: errors.array()
        });
      }

      const authHeader = req.headers.authorization;
      const token = authHeader && authHeader.split(' ')[1];

      if (!token) {
        return res.status(401).json({
          success: false,
          error: 'No token provided'
        });
      }

      const payload = await authService.verifyToken(token);
      if (!payload) {
        return res.status(401).json({
          success: false,
          error: 'Invalid token'
        });
      }

      const { currentPassword, newPassword } = req.body;
      const success = await authService.changePassword(
        payload.userId,
        currentPassword,
        newPassword
      );

      if (!success) {
        return res.status(400).json({
          success: false,
          error: 'Failed to change password. Please check your current password.'
        });
      }

      res.json({
        success: true,
        message: 'Password changed successfully'
      });

    } catch (error) {
      console.error('Password change error:', error);
      res.status(500).json({
        success: false,
        error: 'Internal server error'
      });
    }
  });

  // Reset password request
  router.post('/reset-password', [
    body('email')
      .isEmail()
      .normalizeEmail()
      .withMessage('Valid email is required')
  ], async (req: Request, res: Response) => {
    try {
      const errors = validationResult(req);
      if (!errors.isEmpty()) {
        return res.status(400).json({
          success: false,
          error: 'Validation failed',
          details: errors.array()
        });
      }

      const { email } = req.body;
      const success = await authService.resetPassword(email);

      if (!success) {
        return res.status(404).json({
          success: false,
          error: 'Email not found'
        });
      }

      // Note: In production, you would not reveal whether the email exists or not
      // for security reasons. You'd always return success.
      res.json({
        success: true,
        message: 'If the email exists, a reset link has been sent'
      });

    } catch (error) {
      console.error('Password reset error:', error);
      res.status(500).json({
        success: false,
        error: 'Internal server error'
      });
    }
  });

  // Generate API key
  router.post('/api-keys', [
    body('name')
      .trim()
      .isLength({ min: 1, max: 50 })
      .withMessage('API key name must be between 1 and 50 characters'),
    body('permissions')
      .isArray()
      .withMessage('Permissions must be an array'),
    body('permissions.*')
      .isString()
      .withMessage('Each permission must be a string')
  ], async (req: Request, res: Response) => {
    try {
      const errors = validationResult(req);
      if (!errors.isEmpty()) {
        return res.status(400).json({
          success: false,
          error: 'Validation failed',
          details: errors.array()
        });
      }

      const authHeader = req.headers.authorization;
      const token = authHeader && authHeader.split(' ')[1];

      if (!token) {
        return res.status(401).json({
          success: false,
          error: 'No token provided'
        });
      }

      const payload = await authService.verifyToken(token);
      if (!payload) {
        return res.status(401).json({
          success: false,
          error: 'Invalid token'
        });
      }

      const { name, permissions } = req.body;
      const apiKey = await authService.generateApiKey(payload.userId, name, permissions);

      if (!apiKey) {
        return res.status(400).json({
          success: false,
          error: 'Failed to generate API key'
        });
      }

      res.status(201).json({
        success: true,
        data: {
          apiKey: apiKey.key,
          name: apiKey.name,
          permissions: apiKey.permissions,
          createdAt: apiKey.createdAt,
          id: apiKey.id
        },
        message: 'API key generated successfully',
        warning: 'Make sure to copy your API key now. You won\'t be able to see it again.'
      });

    } catch (error) {
      console.error('API key generation error:', error);
      res.status(500).json({
        success: false,
        error: 'Internal server error'
      });
    }
  });

  // Get API keys
  router.get('/api-keys', async (req: Request, res: Response) => {
    try {
      const authHeader = req.headers.authorization;
      const token = authHeader && authHeader.split(' ')[1];

      if (!token) {
        return res.status(401).json({
          success: false,
          error: 'No token provided'
        });
      }

      const payload = await authService.verifyToken(token);
      if (!payload) {
        return res.status(401).json({
          success: false,
          error: 'Invalid token'
        });
      }

      const apiKeys = await authService.getDeveloperApiKeys(payload.userId);

      res.json({
        success: true,
        data: apiKeys
      });

    } catch (error) {
      console.error('API keys fetch error:', error);
      res.status(500).json({
        success: false,
        error: 'Internal server error'
      });
    }
  });

  // Revoke API key
  router.delete('/api-keys/:keyId', async (req: Request, res: Response) => {
    try {
      const { keyId } = req.params;

      const authHeader = req.headers.authorization;
      const token = authHeader && authHeader.split(' ')[1];

      if (!token) {
        return res.status(401).json({
          success: false,
          error: 'No token provided'
        });
      }

      const payload = await authService.verifyToken(token);
      if (!payload) {
        return res.status(401).json({
          success: false,
          error: 'Invalid token'
        });
      }

      const success = await authService.revokeApiKey(payload.userId, keyId);

      if (!success) {
        return res.status(404).json({
          success: false,
          error: 'API key not found'
        });
      }

      res.json({
        success: true,
        message: 'API key revoked successfully'
      });

    } catch (error) {
      console.error('API key revocation error:', error);
      res.status(500).json({
        success: false,
        error: 'Internal server error'
      });
    }
  });

  return router;
}