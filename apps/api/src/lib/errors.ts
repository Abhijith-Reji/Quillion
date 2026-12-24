import type { FastifyError, FastifyReply, FastifyRequest } from 'fastify';
import { ZodError } from 'zod';

export class ApiError extends Error {
  constructor(
    public readonly statusCode: number,
    message: string,
    public readonly code?: string,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

export function errorHandler(err: FastifyError | Error, _req: FastifyRequest, reply: FastifyReply): void {
  if (err instanceof ApiError) {
    const payload: Record<string, string> = { error: err.message };
    if (err.code) payload['code'] = err.code;
    reply.code(err.statusCode).send(payload);
    return;
  }

  if (err instanceof ZodError) {
    const first = err.issues[0];
    const detail = first ? `${first.path.join('.') || 'input'}: ${first.message}` : 'invalid request payload';
    reply.code(400).send({ error: detail });
    return;
  }

  const fastifyErr = err as FastifyError;
  if (fastifyErr.statusCode && fastifyErr.statusCode >= 400 && fastifyErr.statusCode < 500) {
    reply.code(fastifyErr.statusCode).send({ error: fastifyErr.message || 'bad request' });
    return;
  }

  _req.log.error({ err }, 'Unhandled internal server error');
  reply.code(500).send({ error: 'internal server error' });
}
