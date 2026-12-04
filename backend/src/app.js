import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import { ZodError } from 'zod';
import healthRouter from './routes/health.js';
import authRouter from './routes/auth.js';
import metaRouter from './routes/meta.js';
import rfisRouter from './routes/rfis.js';
import progressRouter from './routes/progress.js';
import adminRouter from './routes/admin.js';
import { AppError, notFound } from './lib/errors.js';

function buildCorsOptions() {
  const isProd = process.env.NODE_ENV === 'production';

  if (!isProd) {
    return { origin: true };
  }

  const rawOrigins = process.env.CORS_ORIGINS || process.env.CORS_ORIGIN || '';
  const allowedOrigins = rawOrigins
    .split(',')
    .map((o) => o.trim().replace(/\/+\$/, ''))
    .filter(Boolean);

  return {
    origin(origin, callback) {
      // Allow server-to-server / curl / health checks with no Origin header
      if (!origin) {
        return callback(null, true);
      }
      const normalized = origin.replace(/\/+\$/, '');
      if (allowedOrigins.includes(normalized)) {
        return callback(null, true);
      }
      return callback(new AppError(`Origin "${origin}" is not allowed by CORS`, 403, 'CORS_FORBIDDEN'));
    },
  };
}

export function createApp() {
  const app = express();

  app.set('trust proxy', 1);

  app.use(helmet());
  app.use(cors(buildCorsOptions()));

  // General API rate limit: 300 requests per minute per IP
  const generalLimiter = rateLimit({
    windowMs: 60 * 1000,
    max: 300,
    standardHeaders: true,
    legacyHeaders: false,
    skip: () => process.env.NODE_ENV === 'test',
    handler: (_req, res) => {
      res.status(429).json({
        error: 'Too many requests from this IP, please try again after one minute.',
        code: 'RATE_LIMIT_EXCEEDED',
      });
    },
  });

  // Strict login rate limit: 10 attempts per minute per IP
  const loginLimiter = rateLimit({
    windowMs: 60 * 1000,
    max: 10,
    standardHeaders: true,
    legacyHeaders: false,
    skip: () => process.env.NODE_ENV === 'test',
    handler: (_req, res) => {
      res.status(429).json({
        error: 'Too many login attempts from this IP. Please wait 60 seconds before trying again.',
        code: 'LOGIN_RATE_LIMIT_EXCEEDED',
      });
    },
  });

  app.use(generalLimiter);
  app.use(express.json({ limit: '100kb' }));

  app.use('/api/health', healthRouter);
  app.use('/api/auth/login', loginLimiter);
  app.use('/api/auth', authRouter);
  app.use('/api/meta', metaRouter);
  app.use('/api/rfis', rfisRouter);
  app.use('/api', progressRouter);
  app.use('/api/admin', adminRouter);

  app.use((_req, _res, next) => {
    next(notFound('Route not found'));
  });

  app.use((err, _req, res, _next) => {
    if (err instanceof ZodError) {
      const firstIssue = err.issues?.[0];
      const pathPrefix =
        firstIssue?.path?.length > 0 ? `${firstIssue.path.join('.')}: ` : '';
      const message = firstIssue
        ? `${pathPrefix}${firstIssue.message}`
        : 'Invalid request payload';
      return res.status(400).json({
        error: message,
        code: 'VALIDATION_ERROR',
      });
    }

    if (err?.type === 'entity.too.large') {
      return res.status(413).json({
        error: 'Request payload exceeds the 100kb size limit',
        code: 'PAYLOAD_TOO_LARGE',
      });
    }

    if (err?.type === 'entity.parse.failed') {
      return res.status(400).json({
        error: 'Malformed JSON body',
        code: 'INVALID_JSON',
      });
    }

    const isAppError = err instanceof AppError;
    const status = isAppError && Number.isInteger(err.status) ? err.status : 500;
    const isInternal = status >= 500;

    if (process.env.NODE_ENV !== 'test') {
      console.error('[error]', err);
    }

    const message = isInternal
      ? 'Internal server error'
      : err.message || 'Request failed';
    const code = isInternal ? 'INTERNAL_ERROR' : err.code || 'ERROR';

    return res.status(status).json({ error: message, code });
  });

  return app;
}

const app = createApp();
export default app;