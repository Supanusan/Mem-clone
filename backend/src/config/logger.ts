import pino from 'pino';
import { env } from './env.js';

export const logger = pino({
  level: env.NODE_ENV === 'production' ? 'info' : 'debug',
  redact: {
    paths: [
      'req.headers.authorization',
      'req.headers.cookie',
      'req.headers["x-goog-api-key"]',
      'password',
      'passwordHash',
      'apiKey',
      '*.apiKey',
    ],
    censor: '[REDACTED]',
  },
});
