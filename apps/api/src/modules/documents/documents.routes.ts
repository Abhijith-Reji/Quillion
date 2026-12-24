import fs from 'node:fs';
import fsp from 'node:fs/promises';
import type { FastifyInstance } from 'fastify';
import { getEnv } from '../../config/env.js';
import { requireActiveSession, requireAuth } from '../../lib/auth-hooks.js';
import { ApiError } from '../../lib/errors.js';
import {
  documentIdSchema,
  documentVersionParamsSchema,
  downloadQuerySchema,
  listDocumentsQuerySchema,
  patchDocumentSchema,
} from './documents.schemas.js';
import {
  getDocumentDetail,
  getVersionChunks,
  getVersionPreview,
  listDocuments,
  purgeDocument,
  resolveVersionFile,
  retryLatestDocumentVersion,
  updateDocument,
  uploadDocumentVersion,
} from './documents.service.js';

export async function documentRoutes(app: FastifyInstance): Promise<void> {
  app.get('/api/documents', { preHandler: [requireAuth] }, (req) => {
    const q = listDocumentsQuerySchema.parse(req.query);
    return listDocuments(req.auth!, q);
  });

  app.get('/api/documents/:id', { preHandler: [requireAuth] }, (req) => {
    const { id } = documentIdSchema.parse(req.params);
    return getDocumentDetail(req.auth!, id);
  });

  app.post(
    '/api/documents/upload',
    { preHandler: [requireAuth], config: { rateLimit: { max: 20, timeWindow: '1 minute' } } },
    async (req, reply) => {
    const filePart = await req.file({ limits: { fileSize: getEnv().MAX_UPLOAD_BYTES } });
    if (!filePart) throw new ApiError(400, 'No file uploaded');
    const fields = filePart.fields as Record<string, { value?: string } | undefined>;
    const result = await uploadDocumentVersion({
      auth: req.auth!,
      filename: filePart.filename,
      mimetype: filePart.mimetype,
      fileStream: filePart.file,
      requestedCategoryId: fields['category_id']?.value?.trim(),
      requestedTitle: fields['title']?.value?.trim(),
      requestedDocumentId: fields['document_id']?.value?.trim(),
    });
    reply.code(202).send(result);
  });

  app.post('/api/documents/:id/retry', { preHandler: [requireAuth] }, (req) => {
    const { id } = documentIdSchema.parse(req.params);
    return retryLatestDocumentVersion(req.auth!, id);
  });

  app.patch('/api/documents/:id', { preHandler: [requireAuth] }, (req) => {
    const { id } = documentIdSchema.parse(req.params);
    const body = patchDocumentSchema.parse(req.body);
    return updateDocument(req.auth!, id, body);
  });

  app.delete('/api/documents/:id', { preHandler: [requireActiveSession] }, (req) => {
    const { id } = documentIdSchema.parse(req.params);
    return purgeDocument(req.auth!, id);
  });

  app.get('/api/documents/:id/versions/:versionId/file', { preHandler: [requireAuth] }, async (req, reply) => {
    const { id, versionId } = documentVersionParamsSchema.parse(req.params);
    const { download } = downloadQuerySchema.parse(req.query);
    const row = await resolveVersionFile(req.auth!, id, versionId);
    const stat = await fsp.stat(row.resolved).catch(() => null);
    if (!stat) throw new ApiError(404, 'File missing on disk');

    const disposition = download === '1' || download === 'true' ? 'attachment' : 'inline';
    reply.header('X-Content-Type-Options', 'nosniff');
    reply.header('Content-Security-Policy', "default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'");
    reply.header('Content-Disposition', `${disposition}; filename="${row.original_filename.replace(/["\\\r\n]/g, '')}"`);
    reply.header('Accept-Ranges', 'bytes');
    reply.type(row.mime_type || 'application/octet-stream');

    const range = req.headers.range;
    if (range) {
      const match = range.match(/bytes=(\d+)-(\d*)/);
      if (match) {
        const start = Number(match[1]);
        const end = match[2] ? Math.min(Number(match[2]), stat.size - 1) : stat.size - 1;
        if (start >= stat.size || start > end) {
          reply.code(416).header('Content-Range', `bytes */${stat.size}`).send();
          return;
        }
        reply.code(206);
        reply.header('Content-Range', `bytes ${start}-${end}/${stat.size}`);
        reply.header('Content-Length', end - start + 1);
        return reply.send(fs.createReadStream(row.resolved, { start, end }));
      }
    }

    reply.header('Content-Length', stat.size);
    return reply.send(fs.createReadStream(row.resolved));
  });

  app.get('/api/documents/:id/versions/:versionId/preview', { preHandler: [requireAuth] }, (req) => {
    const { id, versionId } = documentVersionParamsSchema.parse(req.params);
    return getVersionPreview(req.auth!, id, versionId);
  });

  app.get('/api/documents/:id/versions/:versionId/chunks', { preHandler: [requireAuth] }, (req) => {
    const { id, versionId } = documentVersionParamsSchema.parse(req.params);
    return getVersionChunks(req.auth!, id, versionId);
  });
}
