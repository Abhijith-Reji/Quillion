import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import mammoth from 'mammoth';
import { z } from 'zod';
import { getEnv } from '../../config/env.js';
import { withTenantTx } from '../../db/pool.js';
import { detectFileExtension, validateMagicBytes } from '../../lib/crypto.js';
import { ApiError } from '../../lib/errors.js';
import type { AuthContext } from '../../lib/jwt.js';
import { extractPptxSlidesFromBuffer, extractXlsxSheetsFromBuffer } from '../../services/chunker.js';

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
        if (head.length < 512) head = Buffer.concat([head, chunk.subarray(0, 512 - head.length)]);
        hash.update(chunk);
        if (!writeStream.write(chunk)) {
          stream.pause();
          writeStream.once('drain', () => stream.resume());
        }
      });

      stream.on('error', fail);
      stream.on('end', () => {
        if (finished) return;
        writeStream.end(() => {
          finished = true;
          resolve();
        });
      });
      writeStream.on('error', fail);
    });
  } catch (err) {
    await fsp.unlink(destPath).catch(() => {});
    throw err;
  }

  return { sizeBytes, sha256: hash.digest('hex'), head };
}

export async function listDocuments(
  auth: AuthContext,
  q: {
    category_id?: string;
    status: 'all' | 'active' | 'processing' | 'failed' | 'inactive';
    search?: string;
    sort: 'newest' | 'oldest' | 'title' | 'size';
    page: number;
    limit: number;
  },
) {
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
    if (q.status === 'inactive') conditions.push(`d.is_active = false`);
    else if (q.status === 'active') conditions.push(`d.is_active = true AND av.status = 'active'`);
    else if (q.status === 'processing') conditions.push(`lv.status = 'processing'`);
    else if (q.status === 'failed') conditions.push(`lv.status = 'failed'`);

    const whereSql = conditions.join(' AND ');

    const [rowsRes, countRes] = await Promise.all([
      client.query(
        `SELECT d.id, d.title, d.category_id, c.name AS category_name,
                d.active_version_id, d.is_active, d.created_at, d.updated_at,
                av.version_number AS active_version_number,
                av.chunk_count AS active_chunk_count,
                lv.id AS latest_version_id, lv.version_number AS latest_version_number,
                lv.original_filename, lv.mime_type, lv.size_bytes,
                lv.status AS latest_status, lv.error_message AS latest_error
         FROM documents d
         INNER JOIN categories c ON c.id = d.category_id
         LEFT JOIN document_versions av ON av.id = d.active_version_id
         LEFT JOIN LATERAL (
           SELECT * FROM document_versions v WHERE v.document_id = d.id ORDER BY v.version_number DESC LIMIT 1
         ) lv ON true
         WHERE ${whereSql}
         ORDER BY ${orderBy}
         LIMIT $${idx} OFFSET $${idx + 1}`,
        [...params, q.limit, offset],
      ),
      client.query<{ cnt: string }>(
        `SELECT COUNT(*)::text AS cnt
         FROM documents d
         LEFT JOIN document_versions av ON av.id = d.active_version_id
         LEFT JOIN LATERAL (
           SELECT * FROM document_versions v WHERE v.document_id = d.id ORDER BY v.version_number DESC LIMIT 1
         ) lv ON true
         WHERE ${whereSql}`,
        params,
      ),
    ]);

    return {
      documents: rowsRes.rows.map((r) => ({ ...r, size_bytes: r['size_bytes'] ? Number(r['size_bytes']) : 0 })),
      total: Number(countRes.rows[0]?.cnt ?? '0'),
      page: q.page,
      limit: q.limit,
    };
  });
}

export async function getDocumentDetail(auth: AuthContext, id: string) {
  return withTenantTx(auth, async (client) => {
    const docRes = await client.query(
      `SELECT d.id, d.title, d.category_id, c.name AS category_name, d.active_version_id, d.is_active, d.created_at, d.updated_at
       FROM documents d INNER JOIN categories c ON c.id = d.category_id
       WHERE d.id = $1 AND d.tenant_id = $2 AND d.user_id = $3`,
      [id, auth.tenantId, auth.userId],
    );
    if (docRes.rowCount === 0) throw new ApiError(404, 'Document not found');

    const versionsRes = await client.query(
      `SELECT id, version_number, original_filename, mime_type, size_bytes, sha256_hash, status, chunk_count, error_message, created_at
       FROM document_versions WHERE document_id = $1 AND tenant_id = $2 AND user_id = $3
       ORDER BY version_number DESC`,
      [id, auth.tenantId, auth.userId],
    );

    return {
      document: docRes.rows[0],
      versions: versionsRes.rows.map((v) => ({ ...v, size_bytes: Number(v['size_bytes']) })),
    };
  });
}

export async function uploadDocumentVersion(params: {
  auth: AuthContext;
  filename: string;
  mimetype: string;
  fileStream: NodeJS.ReadableStream;
  requestedCategoryId?: string;
  requestedTitle?: string;
  requestedDocumentId?: string;
}) {
  const { auth } = params;
  const env = getEnv();
  const uploadRoot = path.resolve(process.cwd(), env.UPLOAD_DIR);

  const originalFilename = path.basename(params.filename || 'document.txt');
  const ext = detectFileExtension(originalFilename);
  if (!ext) {
    throw new ApiError(400, 'Unsupported file type. Allowed formats: PDF, DOCX, PPTX, XLSX, CSV, HTML, TXT, MD.');
  }

  const isValidDocId = Boolean(
    params.requestedDocumentId && z.string().uuid().safeParse(params.requestedDocumentId).success,
  );
  const docId = isValidDocId ? params.requestedDocumentId! : crypto.randomUUID();
  const versionId = crypto.randomUUID();
  const absPath = path.resolve(uploadRoot, auth.tenantId, auth.userId, docId, `${versionId}.${ext}`);
  if (!absPath.startsWith(uploadRoot + path.sep)) {
    throw new ApiError(400, 'Invalid storage path');
  }

  const { sizeBytes, sha256, head } = await streamFileWithLimits(
    params.fileStream,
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
    return await withTenantTx(auth, async (client) => {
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
      if (params.requestedCategoryId && z.string().uuid().safeParse(params.requestedCategoryId).success) {
        const catCheck = await client.query<{ id: string }>(
          `SELECT id FROM categories WHERE id = $1 AND tenant_id = $2 AND user_id = $3`,
          [params.requestedCategoryId, auth.tenantId, auth.userId],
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
      if (isValidDocId) {
        // Lock parent document row so concurrent version uploads cannot collide on version_number
        const lockDoc = await client.query<{ id: string }>(
          `SELECT id FROM documents WHERE id = $1 AND tenant_id = $2 AND user_id = $3 FOR UPDATE`,
          [docId, auth.tenantId, auth.userId],
        );
        if (lockDoc.rowCount === 0) throw new ApiError(404, 'Document not found');
        const maxRes = await client.query<{ max_v: number }>(
          `SELECT COALESCE(MAX(version_number), 0)::int AS max_v FROM document_versions WHERE document_id = $1`,
          [docId],
        );
        nextVersionNumber = (maxRes.rows[0]?.max_v ?? 0) + 1;
      } else {
        const title = (params.requestedTitle || originalFilename.replace(/\.[^.]+$/, '')).slice(0, 255);
        await client.query(
          `INSERT INTO documents (id, tenant_id, user_id, category_id, title, is_active) VALUES ($1,$2,$3,$4,$5,true)`,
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
          params.mimetype || 'application/octet-stream',
          sizeBytes,
          sha256,
        ],
      );

      await client.query(`INSERT INTO ingestion_jobs (tenant_id, version_id, status) VALUES ($1, $2, 'queued')`, [
        auth.tenantId,
        versionId,
      ]);
      await client.query(`UPDATE users SET storage_used_bytes = storage_used_bytes + $2, updated_at = now() WHERE id = $1`, [
        auth.userId,
        sizeBytes,
      ]);
      await client.query(`UPDATE documents SET updated_at = now() WHERE id = $1`, [docId]);

      return { document_id: docId, version: versionRes.rows[0], storage_used_bytes: used + sizeBytes };
    });
  } catch (err) {
    await fsp.unlink(absPath).catch(() => {});
    throw err;
  }
}

export async function retryLatestDocumentVersion(auth: AuthContext, docId: string) {
  return withTenantTx(auth, async (client) => {
    const lv = await client.query<{ id: string; status: string }>(
      `SELECT id, status FROM document_versions
       WHERE document_id = $1 AND tenant_id = $2 AND user_id = $3
       ORDER BY version_number DESC LIMIT 1`,
      [docId, auth.tenantId, auth.userId],
    );
    if (lv.rowCount === 0) throw new ApiError(404, 'Document not found');
    if (lv.rows[0]!.status !== 'failed') throw new ApiError(400, 'Only failed versions can be retried');

    await client.query(`UPDATE document_versions SET status = 'processing', error_message = NULL WHERE id = $1`, [
      lv.rows[0]!.id,
    ]);
    await client.query(`INSERT INTO ingestion_jobs (tenant_id, version_id, status) VALUES ($1, $2, 'queued')`, [
      auth.tenantId,
      lv.rows[0]!.id,
    ]);
    return { ok: true, version_id: lv.rows[0]!.id };
  });
}

export async function updateDocument(
  auth: AuthContext,
  id: string,
  body: { title?: string; category_id?: string; is_active?: boolean },
) {
  return withTenantTx(auth, async (client) => {
    const existing = await client.query(
      `SELECT id FROM documents WHERE id = $1 AND tenant_id = $2 AND user_id = $3`,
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
       SET title = COALESCE($2, title), category_id = COALESCE($3, category_id),
           is_active = COALESCE($4, is_active), updated_at = now()
       WHERE id = $1 AND tenant_id = $5 AND user_id = $6
       RETURNING id, title, category_id, is_active, updated_at`,
      [id, body.title ?? null, body.category_id ?? null, body.is_active ?? null, auth.tenantId, auth.userId],
    );

    if (body.category_id) {
      await client.query(
        `UPDATE document_chunks SET category_id = $2 WHERE document_id = $1 AND tenant_id = $3 AND user_id = $4`,
        [id, body.category_id, auth.tenantId, auth.userId],
      );
    }

    return { document: updated.rows[0] };
  });
}

export async function purgeDocument(auth: AuthContext, id: string) {
  return withTenantTx(auth, async (client) => {
    // Lock target document row so concurrent DELETE calls cannot double-decrement quota
    const docLock = await client.query(
      `SELECT id FROM documents WHERE id = $1 AND tenant_id = $2 AND user_id = $3 FOR UPDATE`,
      [id, auth.tenantId, auth.userId],
    );
    if (docLock.rowCount === 0) throw new ApiError(404, 'Document not found');

    const versionsRes = await client.query<{ file_path: string; size_bytes: string }>(
      `SELECT file_path, size_bytes FROM document_versions WHERE document_id = $1 AND tenant_id = $2 AND user_id = $3`,
      [id, auth.tenantId, auth.userId],
    );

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
}

export async function resolveVersionFile(auth: AuthContext, docId: string, versionId: string) {
  const uploadRoot = path.resolve(process.cwd(), getEnv().UPLOAD_DIR);
  const row = await withTenantTx(auth, async (client) => {
    const res = await client.query<{
      file_path: string;
      mime_type: string;
      original_filename: string;
      size_bytes: string;
    }>(
      `SELECT file_path, mime_type, original_filename, size_bytes
       FROM document_versions WHERE id = $1 AND document_id = $2 AND tenant_id = $3 AND user_id = $4`,
      [versionId, docId, auth.tenantId, auth.userId],
    );
    return res.rows[0] || null;
  });
  if (!row) throw new ApiError(404, 'Document version not found');
  const resolved = path.resolve(row.file_path);
  if (!resolved.startsWith(uploadRoot + path.sep)) throw new ApiError(404, 'File not found');
  return { ...row, resolved, size_bytes: Number(row.size_bytes) };
}

export async function getVersionPreview(auth: AuthContext, docId: string, versionId: string) {
  const row = await resolveVersionFile(auth, docId, versionId);
  const ext = detectFileExtension(row.original_filename);
  if (ext === 'pdf') {
    return { kind: 'pdf', original_filename: row.original_filename, size_bytes: row.size_bytes };
  }
  const stat = await fsp.stat(row.resolved).catch(() => null);
  if (!stat) throw new ApiError(404, 'File missing on disk');

  let content: string;
  if (ext === 'docx') {
    const extracted = await mammoth.extractRawText({ buffer: await fsp.readFile(row.resolved) });
    content = extracted.value || '';
  } else if (ext === 'pptx') {
    const slides = await extractPptxSlidesFromBuffer(await fsp.readFile(row.resolved));
    content = slides.map((s) => `## Slide ${s.slide}\n\n${s.text}`).join('\n\n');
  } else if (ext === 'xlsx') {
    const sheets = await extractXlsxSheetsFromBuffer(await fsp.readFile(row.resolved));
    content = sheets.map((s) => `## ${s.name}\n\n${s.text}`).join('\n\n');
  } else if (ext === 'html') {
    const rawHtml = await fsp.readFile(row.resolved, 'utf8');
    content = rawHtml
      .replace(/<(script|style|noscript)[^>]*>[\s\S]*?<\/\1>/gi, '')
      .replace(/<[^>]+>/g, ' ')
      .replace(/[ \t]{2,}/g, ' ')
      .trim();
  } else {
    content = await fsp.readFile(row.resolved, 'utf8');
  }

  return {
    kind: ext === 'md' || ext === 'pptx' || ext === 'xlsx' ? 'markdown' : 'text',
    original_filename: row.original_filename,
    size_bytes: row.size_bytes,
    content: content.slice(0, 250_000),
    truncated: content.length > 250_000,
  };
}

export async function getVersionChunks(auth: AuthContext, docId: string, versionId: string) {
  return withTenantTx(auth, async (client) => {
    const res = await client.query(
      `SELECT id, chunk_index, content, metadata_json, is_active
       FROM document_chunks
       WHERE document_id = $1 AND version_id = $2 AND tenant_id = $3 AND user_id = $4
       ORDER BY chunk_index ASC LIMIT 500`,
      [docId, versionId, auth.tenantId, auth.userId],
    );
    return { chunks: res.rows };
  });
}
