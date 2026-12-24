import type { FastifyInstance } from 'fastify';
import { getEnv } from '../../config/env.js';
import { requireAuth } from '../../lib/auth-hooks.js';
import { ApiError } from '../../lib/errors.js';
import { askSchema } from './chat.schemas.js';
import { prepareChatTurn, runChatTurn } from './chat.service.js';

function writeSseEvent(rawRes: NodeJS.WritableStream, event: string, data: unknown): void {
  rawRes.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
}

export async function chatRoutes(app: FastifyInstance): Promise<void> {
  const allowedOrigins = new Set(
    getEnv()
      .CORS_ORIGINS.split(',')
      .map((s) => s.trim())
      .filter(Boolean),
  );

  app.post(
    '/api/chat/ask',
    { preHandler: [requireAuth], config: { rateLimit: { max: 30, timeWindow: '1 minute' } } },
    async (req, reply) => {
      const auth = req.auth!;
      const body = askSchema.parse(req.body);
      const prepared = await prepareChatTurn(auth, body);

      const origin = req.headers.origin;
      if (origin && allowedOrigins.has(origin)) {
        reply.raw.setHeader('Access-Control-Allow-Origin', origin);
        reply.raw.setHeader('Access-Control-Allow-Credentials', 'true');
        reply.raw.setHeader('Vary', 'Origin');
      }
      reply.raw.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no',
      });
      reply.raw.flushHeaders?.();
      reply.hijack();

      const abortController = new AbortController();
      reply.raw.on('close', () => {
        if (!reply.raw.writableEnded) {
          abortController.abort();
        }
      });

      try {
        await runChatTurn({
          auth,
          input: body,
          prepared,
          signal: abortController.signal,
          callbacks: {
            onMeta: (conversationId) => writeSseEvent(reply.raw, 'meta', { conversation_id: conversationId }),
            onRetrieval: (info) => writeSseEvent(reply.raw, 'retrieval', info),
            onToken: (text) => writeSseEvent(reply.raw, 'token', { text }),
            onSources: (sources) => writeSseEvent(reply.raw, 'sources', { sources }),
            onDone: (info) => writeSseEvent(reply.raw, 'done', info),
          },
        });
      } catch (err) {
        if (!abortController.signal.aborted) {
          const message = err instanceof ApiError ? err.message : 'Unable to generate response right now.';
          req.log.error({ err }, 'Chat SSE stream error');
          writeSseEvent(reply.raw, 'error', { error: message });
        }
      } finally {
        if (!reply.raw.writableEnded) reply.raw.end();
      }
    },
  );
}
