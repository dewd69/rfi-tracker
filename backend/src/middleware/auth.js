import jwt from 'jsonwebtoken';
import { AppError, forbidden } from '../lib/errors.js';

const JWT_SECRET = process.env.JWT_SECRET || 'dev-super-secret-jwt-key-change-in-production';
const JWT_EXPIRES_IN = '8h';

/**
 * Signs an 8-hour JWT for an authenticated user.
 *
 * @param {{ id: string, name: string, email: string, role: string }} user
 * @returns {string}
 */
export function signUserToken(user) {
  return jwt.sign(
    {
      sub: user.id,
      id: user.id,
      name: user.name,
      email: user.email,
      role: user.role,
    },
    JWT_SECRET,
    { expiresIn: JWT_EXPIRES_IN }
  );
}

/**
 * Express middleware that verifies the Bearer JWT and attaches `req.user = { id, name, email, role }`.
 */
export function authenticate(req, _res, next) {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return next(new AppError('Authentication token is required', 401, 'UNAUTHORIZED'));
  }

  const token = authHeader.slice('Bearer '.length).trim();
  if (!token) {
    return next(new AppError('Authentication token is required', 401, 'UNAUTHORIZED'));
  }

  try {
    const payload = jwt.verify(token, JWT_SECRET);
    req.user = {
      id: payload.id || payload.sub,
      name: payload.name,
      email: payload.email,
      role: payload.role,
    };
    return next();
  } catch (_err) {
    return next(new AppError('Invalid or expired authentication token', 401, 'INVALID_TOKEN'));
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