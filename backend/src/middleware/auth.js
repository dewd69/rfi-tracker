import jwt from 'jsonwebtoken';
import pool from '../db.js';
import { AppError, forbidden } from '../lib/errors.js';

export const DEFAULT_DEV_JWT_SECRET = 'dev-super-secret-jwt-key-change-in-production';
const JWT_EXPIRES_IN = '8h';

export function resolveJwtSecret() {
  const secret = process.env.JWT_SECRET;
  const isProd = process.env.NODE_ENV === 'production';

  if (isProd) {
    if (!secret || secret.trim().length < 16 || secret === DEFAULT_DEV_JWT_SECRET) {
      throw new Error(
        'FATAL: JWT_SECRET must be set to a strong, non-default secret in production mode.'
      );
    }
    return secret;
  }

  if (!secret || secret === DEFAULT_DEV_JWT_SECRET) {
    if (process.env.NODE_ENV !== 'test') {
      console.warn(
        '[SECURITY WARNING] Using default development JWT_SECRET. Set a strong JWT_SECRET before deploying to production!'
      );
    }
    return DEFAULT_DEV_JWT_SECRET;
  }

  return secret;
}

/**
 * Signs an 8-hour JWT for an authenticated user.
 *
 * @param {{ id: string, name: string, email: string, role: string }} user
 * @returns {string}
 */
export function signUserToken(user) {
  const secret = resolveJwtSecret();
  return jwt.sign(
    {
      sub: user.id,
      id: user.id,
      name: user.name,
      email: user.email,
      role: user.role,
    },
    secret,
    { expiresIn: JWT_EXPIRES_IN }
  );
}

/**
 * Express middleware that verifies the Bearer JWT, checks `is_active` in PostgreSQL
 * so deactivated users are immediately blocked, and attaches `req.user`.
 */
export async function authenticate(req, _res, next) {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return next(new AppError('Authentication token is required', 401, 'UNAUTHORIZED'));
  }

  const token = authHeader.slice('Bearer '.length).trim();
  if (!token) {
    return next(new AppError('Authentication token is required', 401, 'UNAUTHORIZED'));
  }

  let payload;
  try {
    const secret = resolveJwtSecret();
    payload = jwt.verify(token, secret);
  } catch (_err) {
    return next(new AppError('Invalid or expired authentication token', 401, 'INVALID_TOKEN'));
  }

  const userId = payload.id || payload.sub;
  if (!userId) {
    return next(new AppError('Invalid or expired authentication token', 401, 'INVALID_TOKEN'));
  }

  try {
    const userRes = await pool.query(
      `SELECT id, name, email, role, is_active
       FROM users
       WHERE id = $1`,
      [userId]
    );

    const dbUser = userRes.rows[0];
    if (!dbUser || !dbUser.is_active) {
      return next(new AppError('Account is inactive or no longer exists', 401, 'ACCOUNT_INACTIVE'));
    }

    req.user = {
      id: dbUser.id,
      name: dbUser.name,
      email: dbUser.email,
      role: dbUser.role,
    };
    return next();
  } catch (err) {
    return next(err);
  }
}

/**
 * Express middleware restricting access to users whose role is in `roles`.
 *
 * @param {...string} roles
 */
export function requireRole(...roles) {
  return (req, _res, next) => {
    if (!req.user) {
      return next(new AppError('Authentication required', 401, 'UNAUTHORIZED'));
    }

    if (!roles.includes(req.user.role)) {
      return next(
        forbidden(
          `Role "${req.user.role}" is not permitted to perform this action (requires: ${roles.join(', ')})`,
          'FORBIDDEN'
        )
      );
    }

    return next();
  };
}