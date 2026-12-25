import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(3000),
  HOST: z.string().default('0.0.0.0'),
  APP_ORIGIN: z.string().default('https://quillion.lan'),
  CORS_ORIGINS: z.string().default('https://quillion.lan,http://localhost:4200,http://localhost:3000'),
  COOKIE_SECURE: z
    .string()
    .default('true')
    .transform((v) => v.toLowerCase() !== 'false'),
  COOKIE_NAME: z.string().min(1).default('quillion_rt'),

  DATABASE_URL: z.string().min(1),
  DATABASE_MIGRATE_URL: z.string().optional(),
  APP_DB_USER: z.string().default('quillion_app'),
  APP_DB_PASSWORD: z.string().optional(),

  UPLOAD_DIR: z.string().default('./data/uploads'),
  MAX_UPLOAD_BYTES: z.coerce.number().int().positive().default(52428800),
  DEFAULT_STORAGE_QUOTA_BYTES: z.coerce.number().int().positive().default(5368709120),

  JWT_ISSUER: z.string().default('https://quillion.lan'),
  JWT_AUDIENCE: z.string().default('quillion-web'),
  JWT_KID: z.string().default('quillion-2026-01'),
  JWT_ACCESS_TTL_SECONDS: z.coerce.number().int().positive().default(900),
  JWT_REFRESH_TTL_SECONDS: z.coerce.number().int().positive().default(604800),
  JWT_PRIVATE_KEY_PATH: z.string().default('./secrets/jwt-ed25519-private.pem'),
  JWT_PUBLIC_KEY_PATH: z.string().default('./secrets/jwt-ed25519-public.pem'),
  JWT_PREV_PUBLIC_KEY_PATH: z.string().optional(),

  MASTER_KEY_PATH: z.string().default('./secrets/master.key'),

  OLLAMA_BASE_URL: z.string().default('http://ollama:11434'),
  OLLAMA_ALLOWED_HOSTS: z
    .string()
    .default('ollama:11434,host.docker.internal:11434,localhost:11434,127.0.0.1:11434'),
  DEFAULT_LLM_MODEL: z.string().default('qwen2.5:3b'),
  EMBEDDING_MODEL: z.string().default('nomic-embed-text'),
  EMBEDDING_DIM: z.coerce.number().int().positive().default(768),
  DEFAULT_NUM_CTX: z.coerce.number().int().min(512).max(131072).default(8192),
  OLLAMA_KEEP_ALIVE: z.string().default('30m'),

  WORKER_POLL_MS: z.coerce.number().int().min(250).default(1500),
  WORKER_LEASE_MINUTES: z.coerce.number().int().min(1).default(10),

  OCR_ENABLED: z
    .string()
    .default('true')
    .transform((v) => v.toLowerCase() !== 'false'),
  OCR_MAX_PAGES: z.coerce.number().int().min(1).max(100).default(20),
  OCR_LANG: z.string().min(2).max(32).default('eng'),
});

export type AppEnv = z.infer<typeof envSchema>;

let cachedEnv: AppEnv | null = null;

export function getEnv(): AppEnv {
  if (!cachedEnv) {
    cachedEnv = envSchema.parse(process.env);
  }
  return cachedEnv;
}

export function resetEnvCache(): void {
  cachedEnv = null;
}

export function readSecretFile(filePath: string): string {
  const resolved = path.isAbsolute(filePath) ? filePath : path.resolve(process.cwd(), filePath);
  return fs.readFileSync(resolved, 'utf8').trim();
}
