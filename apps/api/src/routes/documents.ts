import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { getEnv } from '../env.js';
import { withTenantTx } from '../db/pool.js';
import { requireActiveSession, requireAuth } from '../lib/auth-hooks.js';
import { ApiError } from '../lib/errors.js';
import { detectFileExtension, validateMagicBytes } from '../lib/crypto.js';

const listQuerySchema = z.object({
  category_id: z.string().uuid().optional(),
  status: z.enum(['all', 'active', 'processing', 'failed', 'inactive']).optional().default('all'),
  search: z.string().trim().max(200).optional(),
  sort: z.enum(['newest', 'oldest', 'title', 'size']).optional().default('newest'),
  page: z.coerce.number().int().min(1).optional().default(1),
  limit: z.coerce.number().int().min(1).max(100).optional().default(25),
});

const patchDocSchema = z.object({
  title: z.string().trim().min(1).max(255).optional(),
  category_id: z.string().uuid().optional(),
  is_active: z.boolean().optional(),
});

async function streamFileWithLimits(
  stream: NodeJS.ReadableStream,
  destPath: string,
  maxBytes: number,
): Promise<{ sizeBytes: number; sha256: string; head: Buffer }> {
  await fsp.mkdir(path.dirname(destPath), { recursive: true });
  const hash = crypto.createHash('sha256');
  const writeStream = fs.createWriteStream(destPath, { flags: 'wx' });
  let sizeBytes = 0;
  let head = Buffer.alloc(0);

  try {
    await new Promise<void>((resolve, reject) => {
      let finished = false;
      const fail = (err: Error) => {
        if (finished) return;
        finished = true;
        writeStream.destroy();
        reject(err);
      };

      stream.on('data', (chunk: Buffer) => {
        sizeBytes += chunk.length;
        if (sizeBytes > maxBytes) {
          fail(new ApiError(413, `File exceeds the ${Math.round(maxBytes / (1024 * 1024))} MB upload limit`));
          return;
        }
        if (head.length < 512) {
          head = Buffer.concat([head, chunk.subarray(0, 512 - head.length)]);
        }
        hash.update(chunk);
        if (!writeStream.write(chunk)) {
          stream.pause();
          writeStream.once('drain', () => stream.resume());
        }
      });

      stream.on('error', (err) => fail(err));
      stream.on('end', () => {
        if (finished) return;
        writeStream.end(() => {
          finished = true;
          resolve();
        });
      });
      writeStream.on('error', (err) => fail(err));
    });
  } catch (err) {
    await fsp.unlink(destPath).catch(() => {});
    throw err;
  }

  return { sizeBytes, sha256: hash.digest('hex'), head };
}

export async function documentRoutes(app: FastifyInstance): Promise<void> {
  app.get('/api/documents', { preHandler: [requireAuth] }, async (req) => {
    const auth = req.auth!;
    const q = listQuerySchema.parse(req.query);
    const offset = (q.page - 1) * q.limit;

    const orderBy =
      q.sort === 'title'
        ? 'LOWER(d.title) ASC'
        : q.sort === 'oldest'
          ? 'd.created_at ASC'
          : q.sort === 'size'
            ? 'COALESCE(lv.size_bytes, 0) DESC'
            : 'd.updated_at DESC';

    return withTenantTx(auth, async (client) => {
      const conditions: string[] = ['d.tenant_id = $1', 'd.user_id = $2'];
      const params: unknown[] = [auth.tenantId, auth.userId];
      let idx = 3;

      if (q.category_id) {
        conditions.push(`d.category_id = $${idx++}`);
        params.push(q.category_id);
      }
      if (q.search) {
        conditions.push(`(d.title ILIKE $${idx} OR COALESCE(lv.original_filename, '') ILIKE $${idx})`);
        params.push(`%${q.search}%`);
        idx++;
      }
      if (q.status === 'inactive') {
        conditions.push(`d.is_active = false`);
      } else if (q.status === 'active') {
        conditions.push(`d.is_active = true AND av.status = 'active'`);
      } else if (q.status === 'processing') {
        conditions.push(`lv.status = 'processing'`);
      } else if (q.status === 'failed') {
        conditions.push(`lv.status = 'failed'`);
      }

      const whereSql = conditions.join(' AND ');

      const listSql = `
        SELECT
          d.id, d.title, d.category_id, c.name AS category_name,
          d.active_version_id, d.is_active, d.created_at, d.updated_at,
          av.version_number AS active_version_number,
          av.chunk_count AS active_chunk_count,
          lv.id AS latest_version_id,
          lv.version_number AS latest_version_number,
          lv.original_filename,
          lv.mime_type,
          lv.size_bytes,
          lv.status AS latest_status,
          lv.error_message AS latest_error
        FROM documents d
        INNER JOIN categories c ON c.id = d.category_id
        LEFT JOIN document_versions av ON av.id = d.active_version_id
        LEFT JOIN LATERAL (
          SELECT * FROM document_versions v WHERE v.document_id = d.id ORDER BY v.version_number DESC LIMIT 1
        ) lv ON true
        WHERE ${whereSql}
        ORDER BY ${orderBy}
        LIMIT $${idx} OFFSET $${idx + 1}
      `;

      const countSql = `
        SELECT COUNT(*)::text AS cnt
        FROM documents d
        LEFT JOIN document_versions av ON av.id = d.active_version_id
        LEFT JOIN LATERAL (
          SELECT * FROM document_versions v WHERE v.document_id = d.id ORDER BY v.version_number DESC LIMIT 1
        ) lv ON true
        WHERE ${whereSql}
      `;

      const [rowsRes, countRes] = await Promise.all([
        client.query(listSql, [...params, q.limit, offset]),
        client.query<{ cnt: string }>(countSql, params),
      ]);

      return {
        documents: rowsRes.rows.map((r) => ({ ...r, size_bytes: r['size_bytes'] ? Number(r['size_bytes']) : 0 })),
        total: Number(countRes.rows[0]?.cnt ?? '0'),
        page: q.page,
        limit: q.limit,
      };
    });
  });

  app.get('/api/documents/:id', { preHandler: [requireAuth] }, async (req) => {
    const auth = req.auth!;
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params);

    return withTenantTx(auth, async (client) => {
      const docRes = await client.query(
        `SELECT d.id, d.title, d.category_id, c.name AS category_name, d.active_version_id, d.is_active, d.created_at, d.updated_at
         FROM documents d
         INNER JOIN categories c ON c.id = d.category_id
         WHERE d.id = $1 AND d.tenant_id = $2 AND d.user_id = $3`,
        [id, auth.tenantId, auth.userId],
      );
      if (docRes.rowCount === 0) throw new ApiError(404, 'Document not found');

      const versionsRes = await client.query(
        `SELECT id, version_number, original_filename, mime_type, size_bytes, sha256_hash, status, chunk_count, error_message, created_at
         FROM document_versions
         WHERE document_id = $1 AND tenant_id = $2 AND user_id = $3
         ORDER BY version_number DESC`,
        [id, auth.tenantId, auth.userId],
      );

      return {
        document: docRes.rows[0],
        versions: versionsRes.rows.map((v) => ({ ...v, size_bytes: Number(v['size_bytes']) })),
      };
    });
  });

  app.post('/api/documents/upload', { preHandler: [requireAuth] }, async (req, reply) => {
    const auth = req.auth!;
    const env = getEnv();
    const uploadRoot = path.resolve(process.cwd(), env.UPLOAD_DIR);

    const filePart = await req.file({ limits: { fileSize: env.MAX_UPLOAD_BYTES } });
    if (!filePart) throw new ApiError(400, 'No file uploaded');

    const originalFilename = path.basename(filePart.filename || 'document.txt');
    const ext = detectFileExtension(originalFilename);
    if (!ext) {
      throw new ApiError(400, 'Unsupported file type. Allowed formats: PDF, DOCX, TXT, MD.');
    }

    const fields = filePart.fields as Record<string, { value?: string } | undefined>;
    const requestedCategoryId = fields['category_id']?.value?.trim();
    const requestedTitle = fields['title']?.value?.trim();
    const requestedDocumentId = fields['document_id']?.value?.trim();

    const docId = requestedDocumentId && z.string().uuid().safeParse(requestedDocumentId).success
      ? requestedDocumentId
      : crypto.randomUUID();
    const versionId = crypto.randomUUID();
    const relPath = path.join(auth.tenantId, auth.userId, docId, `${versionId}.${ext}`);
    const absPath = path.resolve(uploadRoot, relPath);
    if (!absPath.startsWith(uploadRoot + path.sep)) {
      throw new ApiError(400, 'Invalid storage path');
    }

    const { sizeBytes, sha256, head } = await streamFileWithLimits(
      filePart.file,
      absPath,
      env.MAX_UPLOAD_BYTES,
    );

    if (sizeBytes === 0) {
      await fsp.unlink(absPath).catch(() => {});
      throw new ApiError(400, 'Uploaded file is empty');
    }

    if (!validateMagicBytes(ext, head)) {
      await fsp.unlink(absPath).catch(() => {});
      throw new ApiError(400, `File contents do not match the .${ext} format`);
    }

    try {
      const created = await withTenantTx(auth, async (client) => {
        // Atomic quota lock on users row
        const userRes = await client.query<{ storage_quota_bytes: string; storage_used_bytes: string }>(
          `SELECT storage_quota_bytes, storage_used_bytes FROM users WHERE id = $1 FOR UPDATE`,
          [auth.userId],
        );
        const quota = Number(userRes.rows[0]?.storage_quota_bytes ?? env.DEFAULT_STORAGE_QUOTA_BYTES);
        const used = Number(userRes.rows[0]?.storage_used_bytes ?? 0);
        if (used + sizeBytes > quota) {
          throw new ApiError(413, 'Storage quota exceeded (5 GB limit). Delete old documents to free space.');
        }

        let categoryId: string;
        if (requestedCategoryId && z.string().uuid().safeParse(requestedCategoryId).success) {
          const catCheck = await client.query<{ id: string }>(
            `SELECT id FROM categories WHERE id = $1 AND tenant_id = $2 AND user_id = $3`,
            [requestedCategoryId, auth.tenantId, auth.userId],
          );
          if (catCheck.rowCount === 0) throw new ApiError(400, 'Selected category not found');
          categoryId = catCheck.rows[0]!.id;
        } else {
          const defCat = await client.query<{ id: string }>(
            `SELECT id FROM categories WHERE tenant_id = $1 AND user_id = $2 AND is_default = true LIMIT 1`,
            [auth.tenantId, auth.userId],
          );
          if (defCat.rowCount === 0) throw new ApiError(500, 'Default General category missing');
          categoryId = defCat.rows[0]!.id;
        }

        let nextVersionNumber = 1;
        if (requestedDocumentId) {
          const docCheck = await client.query<{ id: string; max_v: number }>(
            `SELECT d.id, COALESCE(MAX(v.version_number), 0)::int AS max_v
             FROM documents d
             LEFT JOIN document_versions v ON v.document_id = d.id
             WHERE d.id = $1 AND d.tenant_id = $2 AND d.user_id = $3
             GROUP BY d.id`,
            [docId, auth.tenantId, auth.userId],
          );
          if (docCheck.rowCount === 0) throw new ApiError(404, 'Document not found');
          nextVersionNumber = docCheck.rows[0]!.max_v + 1;
        } else {
          const title = (requestedTitle || originalFilename.replace(/\.[^.]+$/, '')).slice(0, 255);
          await client.query(
            `INSERT INTO documents (id, tenant_id, user_id, category_id, title, is_active)
             VALUES ($1, $2, $3, $4, $5, true)`,
            [docId, auth.tenantId, auth.userId, categoryId, title],
          );
        }

        const versionRes = await client.query(
          `INSERT INTO document_versions (
            id, tenant_id, user_id, document_id, version_number, file_path,
            original_filename, mime_type, size_bytes, sha256_hash, status
          ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'processing')
          RETURNING id, document_id, version_number, original_filename, mime_type, size_bytes, status, created_at`,
          [
            versionId,
            auth.tenantId,
            auth.userId,
            docId,
            nextVersionNumber,
            absPath,
            originalFilename,
            filePart.mimetype || 'application/octet-stream',
            sizeBytes,
            sha256,
          ],
        );

        await client.query(
          `INSERT INTO ingestion_jobs (tenant_id, version_id, status) VALUES ($1, $2, 'queued')`,
          [auth.tenantId, versionId],
        );

        await client.query(
          `UPDATE users SET storage_used_bytes = storage_used_bytes + $2, updated_at = now() WHERE id = $1`,
          [auth.userId, sizeBytes],
        );

        await client.query(`UPDATE documents SET updated_at = now() WHERE id = $1`, [docId]);

        return { document_id: docId, version: versionRes.rows[0], storage_used_bytes: used + sizeBytes };
      });

      reply.code(202).send(created);
    } catch (err) {
      await fsp.unlink(absPath).catch(() => {});
      throw err;
    }
  });

  app.post('/api/documents/:id/retry', { preHandler: [requireAuth] }, async (req) => {
    const auth = req.auth!;
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
    return withTenantTx(auth, async (client) => {
      const lv = await client.query<{ id: string; status: string }>(
        `SELECT id, status FROM document_versions
         WHERE document_id = $1 AND tenant_id = $2 AND user_id = $3
         ORDER BY version_number DESC LIMIT 1`,
        [id, auth.tenantId, auth.userId],
      );
      if (lv.rowCount === 0) throw new ApiError(404, 'Document not found');
      const version = lv.rows[0]!;
      if (version.status !== 'failed') {
        throw new ApiError(400, 'Only failed versions can be retried');
      }
      await client.query(`UPDATE document_versions SET status = 'processing', error_message = NULL WHERE id = $1`, [
        version.id,
      ]);
      await client.query(
        `INSERT INTO ingestion_jobs (tenant_id, version_id, status) VALUES ($1, $2, 'queued')`,
        [auth.tenantId, version.id],
      );
      return { ok: true, version_id: version.id };
    });
  });

  app.patch('/api/documents/:id', { preHandler: [requireAuth] }, async (req) => {
    const auth = req.auth!;
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
    const body = patchDocSchema.parse(req.body);

    return withTenantTx(auth, async (client) => {
      const existing = await client.query<{ id: string; category_id: string }>(
        `SELECT id, category_id FROM documents WHERE id = $1 AND tenant_id = $2 AND user_id = $3`,
        [id, auth.tenantId, auth.userId],
      );
      if (existing.rowCount === 0) throw new ApiError(404, 'Document not found');

      if (body.category_id) {
        const cat = await client.query(
          `SELECT 1 FROM categories WHERE id = $1 AND tenant_id = $2 AND user_id = $3`,
          [body.category_id, auth.tenantId, auth.userId],
        );
        if (cat.rowCount === 0) throw new ApiError(400, 'Target category not found');
      }

      const updated = await client.query(
        `UPDATE documents
         SET title = COALESCE($2, title),
             category_id = COALESCE($3, category_id),
             is_active = COALESCE($4, is_active),
             updated_at = now()
         WHERE id = $1 AND tenant_id = $5 AND user_id = $6
         RETURNING id, title, category_id, is_active, updated_at`,
        [id, body.title ?? null, body.category_id ?? null, body.is_active ?? null, auth.tenantId, auth.userId],
      );

      // Keep chunk category_id immediately in sync for filtered RAG retrieval
      if (body.category_id) {
        await client.query(
          `UPDATE document_chunks SET category_id = $2 WHERE document_id = $1 AND tenant_id = $3 AND user_id = $4`,
          [id, body.category_id, auth.tenantId, auth.userId],
        );
      }

      return { document: updated.rows[0] };
    });
  });

  // Hard purge via transactional file_cleanup_outbox
  app.delete('/api/documents/:id', { preHandler: [requireActiveSession] }, async (req) => {
    const auth = req.auth!;
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params);

    return withTenantTx(auth, async (client) => {
      const versionsRes = await client.query<{ file_path: string; size_bytes: string }>(
        `SELECT file_path, size_bytes FROM document_versions
         WHERE document_id = $1 AND tenant_id = $2 AND user_id = $3`,
        [id, auth.tenantId, auth.userId],
      );
      if (versionsRes.rowCount === 0) {
        const docCheck = await client.query(
          `SELECT 1 FROM documents WHERE id = $1 AND tenant_id = $2 AND user_id = $3`,
          [id, auth.tenantId, auth.userId],
        );
        if (docCheck.rowCount === 0) throw new ApiError(404, 'Document not found');
      }

      const freedBytes = versionsRes.rows.reduce((sum, r) => sum + Number(r.size_bytes), 0);

      for (const v of versionsRes.rows) {
        await client.query(`INSERT INTO file_cleanup_outbox (file_path) VALUES ($1)`, [v.file_path]);
      }

      await client.query(`DELETE FROM documents WHERE id = $1 AND tenant_id = $2 AND user_id = $3`, [
        id,
        auth.tenantId,
        auth.userId,
      ]);

      await client.query(
        `UPDATE users SET storage_used_bytes = GREATEST(0, storage_used_bytes - $2), updated_at = now() WHERE id = $1`,
        [auth.userId, freedBytes],
      );

      return { ok: true, freed_bytes: freedBytes };
    });
  });

  // Authenticated streaming file preview (HTTP Range support)
  app.get('/api/documents/:id/versions/:versionId/file', { preHandler: [requireAuth] }, async (req, reply) => {
    const auth = req.auth!;
    const { id, versionId } = z.object({ id: z.string().uuid(), versionId: z.string().uuid() }).parse(req.params);
    const uploadRoot = path.resolve(process.cwd(), getEnv().UPLOAD_DIR);

    const row = await withTenantTx(auth, async (client) => {
      const res = await client.query<{ file_path: string; mime_type: string; original_filename: string }>(
        `SELECT file_path, mime_type, original_filename
         FROM document_versions
         WHERE id = $1 AND document_id = $2 AND tenant_id = $3 AND user_id = $4`,
        [versionId, id, auth.tenantId, auth.userId],
      );
      return res.rows[0] || null;
    });

    if (!row) throw new ApiError(404, 'Document version not found');
    const resolved = path.resolve(row.file_path);
    if (!resolved.startsWith(uploadRoot + path.sep)) {
      throw new ApiError(404, 'File not found');
    }

    const stat = await fsp.stat(resolved).catch(() => null);
    if (!stat) throw new ApiError(404, 'File missing on disk');

    reply.header('X-Content-Type-Options', 'nosniff');
    reply.header('Content-Security-Policy', "default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'");
    reply.header('Content-Disposition', `inline; filename="${row.original_filename.replace(/["\\\r\n]/g, '')}"`);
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
        return reply.send(fs.createReadStream(resolved, { start, end }));
      }
    }

    reply.header('Content-Length', stat.size);
    return reply.send(fs.createReadStream(resolved));
  });
}
