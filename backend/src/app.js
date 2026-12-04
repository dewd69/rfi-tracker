import express from 'express';
import cors from 'cors';
import { ZodError } from 'zod';
import healthRouter from './routes/health.js';
import authRouter from './routes/auth.js';
import metaRouter from './routes/meta.js';
import rfisRouter from './routes/rfis.js';
import progressRouter from './routes/progress.js';
import { AppError, notFound } from './lib/errors.js';

export function createApp() {
  const app = express();

  app.use(
    cors({
      origin: process.env.CORS_ORIGIN || '*',
    })
  );
  app.use(express.json());

  app.use('/api/health', healthRouter);
  app.use('/api/auth', authRouter);
  app.use('/api/meta', metaRouter);
  app.use('/api/rfis', rfisRouter);
  app.use('/api', progressRouter);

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
    const code = isInternal
      ? 'INTERNAL_ERROR'
      : err.code || 'ERROR';

    return res.status(status).json({ error: message, code });
  });

  return app;
}

const app = createApp();
export default app;