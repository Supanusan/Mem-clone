import dotenv from 'dotenv';
import { z } from 'zod';

dotenv.config();

const envSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce.number().int().positive().default(4000),
    CORS_ORIGIN: z.string().default('http://localhost:5173'),
    DATABASE_URL: z.string().min(1, 'DATABASE_URL is required'),
    JWT_ACCESS_SECRET: z.string().min(16, 'JWT_ACCESS_SECRET must be at least 16 characters'),
    JWT_REFRESH_SECRET: z.string().min(16, 'JWT_REFRESH_SECRET must be at least 16 characters'),
    JWT_ACCESS_EXPIRES_IN: z.string().default('15m'),
    JWT_REFRESH_EXPIRES_IN: z.string().default('7d'),
    STORAGE_PROVIDER: z.enum(['local']).default('local'),
    STORAGE_LOCAL_DIR: z.string().default('./uploads'),
    MAX_FILE_SIZE_MB: z.coerce.number().int().positive().default(25),
    AI_PROVIDER: z.enum(['none', 'openai', 'gemini', 'ollama']).default('none'),
    OPENAI_API_KEY: z.string().optional().default(''),
    GEMINI_API_KEY: z.string().optional().default(''),
    OLLAMA_BASE_URL: z.string().default('http://localhost:11434'),
    AI_CHAT_MODEL: z.string().optional().default(''),
    AI_EMBEDDING_MODEL: z.string().optional().default(''),
    AI_TIMEOUT_MS: z.coerce.number().int().positive().default(15000),
  })
  .superRefine((value, ctx) => {
    if (value.NODE_ENV !== 'production') return;

    const placeholderPattern = /^(change[_ -]?me|replace[_ -]?with|example|placeholder)/i;
    const productionSecrets = [
      ['JWT_ACCESS_SECRET', value.JWT_ACCESS_SECRET],
      ['JWT_REFRESH_SECRET', value.JWT_REFRESH_SECRET],
    ] as const;

    for (const [key, secret] of productionSecrets) {
      if (secret.length < 32 || placeholderPattern.test(secret)) {
        ctx.addIssue({
          code: 'custom',
          path: [key],
          message: `${key} must be a unique, non-placeholder secret of at least 32 characters in production`,
        });
      }
    }

    if (value.JWT_ACCESS_SECRET === value.JWT_REFRESH_SECRET) {
      ctx.addIssue({
        code: 'custom',
        path: ['JWT_REFRESH_SECRET'],
        message: 'JWT_REFRESH_SECRET must differ from JWT_ACCESS_SECRET in production',
      });
    }

    try {
      const databasePassword = decodeURIComponent(new URL(value.DATABASE_URL).password);
      if (databasePassword.length < 32 || placeholderPattern.test(databasePassword)) {
        ctx.addIssue({
          code: 'custom',
          path: ['DATABASE_URL'],
          message: 'DATABASE_URL must contain a non-placeholder database password of at least 32 characters in production',
        });
      }
    } catch {
      ctx.addIssue({
        code: 'custom',
        path: ['DATABASE_URL'],
        message: 'DATABASE_URL must be a valid URL with database credentials in production',
      });
    }
  });

const parsed = envSchema.safeParse(process.env);

if (!parsed.success) {
  console.error('❌ Invalid environment variables:', parsed.error.flatten().fieldErrors);
  process.exit(1);
}

export const env = parsed.data;
