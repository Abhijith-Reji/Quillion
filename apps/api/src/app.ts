import Fastify, { type FastifyInstance } from 'fastify';
import cookie from '@fastify/cookie';
import cors from '@fastify/cors';
import multipart from '@fastify/multipart';
import rateLimit from '@fastify/rate-limit';
import { getEnv } from './config/env.js';
import { errorHandler } from './lib/errors.js';
import { authRoutes } from './modules/auth/auth.routes.js';
import { categoryRoutes } from './modules/categories/categories.routes.js';
import { documentRoutes } from './modules/documents/documents.routes.js';
import { conversationRoutes } from './modules/conversations/conversations.routes.js';
import { chatRoutes } from './modules/chat/chat.routes.js';
import { settingsRoutes } from './modules/settings/settings.routes.js';
import { adminRoutes } from './modules/admin/admin.routes.js';
import { testOllamaConnection } from './services/ollama.js';

export async function buildApp(): Promise<FastifyInstance> {
  const env = getEnv();
  const app = Fastify({
    logger: { level: env.NODE_ENV === 'production' ? 'info' : 'debug' },
    trustProxy: true,
    bodyLimit: 1024 * 1024,
  });

  app.setErrorHandler(errorHandler);

  const allowedOrigins = new Set(
    env.CORS_ORIGINS.split(',')
      .map((s) => s.trim())
      .filter(Boolean),
  );

  await app.register(cors, {
    credentials: true,
    origin: (origin, cb) => {
      if (!origin || allowedOrigins.has(origin)) {
        cb(null, true);
      } else {
        cb(null, false);
      }
    },
  });

  await app.register(cookie);
  await app.register(multipart, {
    limits: {
      files: 1,
      fileSize: env.MAX_UPLOAD_BYTES,
    },
  });
  await app.register(rateLimit, {
    max: 180,
    timeWindow: '1 minute',
  });

  app.get('/api/health', async () => {
    let ollamaOnline = false;
    try {
      const check = await testOllamaConnection();
      ollamaOnline = check.ok;
    } catch {
      ollamaOnline = false;
    }
    return { ok: true, ollama_online: ollamaOnline };
  });

  await app.register(authRoutes);
  await app.register(categoryRoutes);
  await app.register(documentRoutes);
  await app.register(conversationRoutes);
  await app.register(chatRoutes);
  await app.register(settingsRoutes);
  await app.register(adminRoutes);

  return app;
}
