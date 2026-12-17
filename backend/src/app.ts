import compression from 'compression';
import cookieParser from 'cookie-parser';
import cors from 'cors';
import express from 'express';
import rateLimit from 'express-rate-limit';
import helmet from 'helmet';
import { pinoHttp } from 'pino-http';
import { env } from './config/env.js';
import { logger } from './config/logger.js';
import { csrfProtection } from './middleware/csrf.js';
import { errorHandler, notFoundHandler } from './middleware/errorHandler.js';
import { aiRouter } from './routes/ai.routes.js';
import { createAuthRouter } from './routes/auth.routes.js';
import { filesRouter } from './routes/files.routes.js';
import { healthRouter } from './routes/health.routes.js';
import { dashboardRouter, notesRouter } from './routes/notes.routes.js';
import { collectionsRouter, foldersRouter, graphRouter } from './routes/organization.routes.js';
import { searchRouter } from './routes/search.routes.js';

export function createApp() {
  const app = express();

  app.use(helmet());
  app.use(
    cors({
      origin: env.CORS_ORIGIN.split(',').map((o) => o.trim()),
      credentials: true,
    })
  );
  app.use(
    rateLimit({
      windowMs: 15 * 60 * 1000,
      max: 300,
      standardHeaders: true,
      legacyHeaders: false,
    })
  );
  app.use(compression());
  app.use(express.json({ limit: '2mb' }));
  app.use(express.urlencoded({ extended: true }));
  app.use(cookieParser());
  app.use(csrfProtection);
  app.use(pinoHttp({ logger }));

  app.use('/api/v1/health', healthRouter);
  app.use('/api/v1/auth', createAuthRouter());
  app.use('/api/v1/notes', notesRouter);
  app.use('/api/v1/dashboard', dashboardRouter);
  app.use('/api/v1/folders', foldersRouter);
  app.use('/api/v1/collections', collectionsRouter);
  app.use('/api/v1/graph', graphRouter);
  app.use('/api/v1/files', filesRouter);
  app.use('/api/v1/search', searchRouter);
  app.use('/api/v1/ai', aiRouter);

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
