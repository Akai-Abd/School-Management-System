import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import { z } from 'zod';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(__dirname, '../../../../.env') });
dotenv.config();

function parseAppOrigins(raw: string): string[] | null {
  const parts = raw.split(',').map((s) => s.trim()).filter(Boolean);
  if (parts.length === 0) return null;
  const origins: string[] = [];
  for (const part of parts) {
    try {
      const url = new URL(part);
      if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
      origins.push(url.origin);
    } catch {
      return null;
    }
  }
  return [...new Set(origins)];
}

const envSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    APP_MODE: z.enum(['saas', 'standalone']).default('standalone'),
    PORT: z.coerce.number().int().positive().default(4000),
    APP_ORIGIN: z.string().default('http://localhost:5173'),
    LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
    DATABASE_URL: z
      .string()
      .min(1)
      .default('postgresql://school_erp:school_erp_dev@localhost:5432/school_erp?schema=public'),
    REDIS_URL: z.string().min(1).default('redis://localhost:6379'),
    SESSION_SECRET: z
      .string()
      .min(16)
      .default('dev-session-secret-change-in-production-32'),
    SESSION_TTL_HOURS: z.coerce.number().int().min(1).max(720).default(24),
    COOKIE_SECURE: z
      .enum(['true', 'false'])
      .default('false')
      .transform((v) => v === 'true'),
    ENABLE_DEMO_QUICK_SIGNIN: z
      .enum(['true', 'false'])
      .default('false')
      .transform((v) => v === 'true'),
    ENABLE_EMBEDDED_WORKER: z
      .enum(['true', 'false'])
      .default('true')
      .transform((v) => v === 'true'),
    STORAGE_DRIVER: z.enum(['local', 's3']).default('local'),
    LOCAL_STORAGE_DIR: z.string().min(1).default('./storage'),
    MAX_UPLOAD_MB: z.coerce.number().int().min(1).max(100).default(10),
    S3_BUCKET: z.string().optional(),
    S3_REGION: z.string().optional(),
    S3_ENDPOINT: z.string().optional(),
    S3_ACCESS_KEY_ID: z.string().optional(),
    S3_SECRET_ACCESS_KEY: z.string().optional(),
    RAZORPAY_KEY_ID: z.string().optional(),
    RAZORPAY_KEY_SECRET: z.string().optional(),
    RAZORPAY_WEBHOOK_SECRET: z.string().optional(),
    WHATSAPP_BILLING_NUMBER: z.string().optional(),
    LICENSE_PRIVATE_KEY: z.string().optional(),
    LICENSE_PUBLIC_KEY: z.string().optional(),
    RESEND_API_KEY: z.string().optional(),
    EMAIL_FROM: z.string().optional(),
    EMAIL_WEBHOOK_URL: z.string().url().optional(),
    TWILIO_ACCOUNT_SID: z.string().optional(),
    TWILIO_AUTH_TOKEN: z.string().optional(),
    TWILIO_FROM_NUMBER: z.string().optional(),
    SMS_WEBHOOK_URL: z.string().url().optional(),
    WEBHOOK_AUTH_TOKEN: z.string().optional(),
  })
  .superRefine((data, ctx) => {
    if (!parseAppOrigins(data.APP_ORIGIN)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['APP_ORIGIN'],
        message: 'APP_ORIGIN must be one or more comma-separated http(s) origins',
      });
    }
    if (data.NODE_ENV === 'production' && data.SESSION_SECRET.startsWith('dev-')) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['SESSION_SECRET'],
        message: 'Production requires a non-default SESSION_SECRET',
      });
    }
    if (data.STORAGE_DRIVER === 's3') {
      for (const key of ['S3_BUCKET', 'S3_REGION', 'S3_ACCESS_KEY_ID', 'S3_SECRET_ACCESS_KEY'] as const) {
        if (!data[key]) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: [key],
            message: `${key} is required when STORAGE_DRIVER=s3`,
          });
        }
      }
    }
  })
  .transform((data) => {
    const origins = parseAppOrigins(data.APP_ORIGIN)!;
    return {
      ...data,
      APP_ORIGIN: origins[0]!,
      APP_ORIGINS: origins,
    };
  });

export type AppEnv = z.infer<typeof envSchema>;

export function loadEnv(raw: NodeJS.ProcessEnv = process.env): AppEnv {
  return envSchema.parse(raw);
}

export const env = loadEnv();
