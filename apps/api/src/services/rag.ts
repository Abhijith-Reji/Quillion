import fs from 'node:fs/promises';
import crypto from 'node:crypto';
import { withSystemTx, withTenantTx } from '../db/pool.js';
import { getEnv } from '../config/env.js';
import { detectFileExtension } from '../lib/crypto.js';
import { extractAndChunkDocument } from './chunker.js';
import { generateEmbeddings } from './ollama.js';

export interface CitationSource {
  document_id: string;
  title: string;
  version_id: string;
  chunk_id: string;
  snippet: string;
  page?: number;
  heading?: string;
  similarity: number;
  rrf_score: number;
}

export interface RetrievedChunkRow {
  chunk_id: string;
  document_id: string;
  version_id: string;
  title: string;
  content: string;
  metadata_json: { page?: number; heading?: string; format?: string };
  similarity: number;
  rank: number;
}

export interface HybridRetrievalResult {
  sources: CitationSource[];
  contextText: string;
  hasEvidence: boolean;
  retrievalMs: number;
  cacheHit: boolean;
}

// Simple in-memory LRU query embedding cache (keyed by sha256(model + normalized query))
const MAX_CACHE_ENTRIES = 256;
const embeddingCache = new Map<string, number[]>();

function getCachedEmbedding(key: string): number[] | undefined {
  const hit = embeddingCache.get(key);
  if (hit) {
    embeddingCache.delete(key);
    embeddingCache.set(key, hit);
  }
  return hit;
}

function setCachedEmbedding(key: string, vec: number[]): void {
  if (embeddingCache.size >= MAX_CACHE_ENTRIES) {
    const oldest = embeddingCache.keys().next().value;
    if (oldest) embeddingCache.delete(oldest);
  }
  embeddingCache.set(key, vec);
}

function vectorToPgLiteral(vec: number[]): string {
  return `[${vec.join(',')}]`;
}

export async function retrieveHybridContext(params: {
  tenantId: string;
  userId: string;
  query: string;
  embeddingModel: string;
  topK: number;
  similarityThreshold: number;
  categoryIds?: string[];
  documentIds?: string[];
  allowSummaryFallback?: boolean;
}): Promise<HybridRetrievalResult> {
  const start = performance.now();
  const normalizedQuery = params.query.trim().toLowerCase().replace(/\s+/g, ' ');
  const cacheKey = crypto
    .createHash('sha256')
    .update(`${params.embeddingModel}::${normalizedQuery}`)
    .digest('hex');

  let queryVec = getCachedEmbedding(cacheKey);
  let cacheHit = true;
  if (!queryVec) {
    cacheHit = false;
    const emb = await generateEmbeddings([params.query], params.embeddingModel);
    queryVec = emb.vectors[0]!;
    setCachedEmbedding(cacheKey, queryVec);
  }

  const pgVec = vectorToPgLiteral(queryVec);
  const candidateLimit = Math.max(params.topK * 3, 15);
  const catFilter = params.categoryIds && params.categoryIds.length > 0 ? params.categoryIds : null;
  const docFilter = params.documentIds && params.documentIds.length > 0 ? params.documentIds : null;

  const { vectorRows, ftsRows } = await withTenantTx(
    { tenantId: params.tenantId, userId: params.userId },
    async (client) => {
      // pgvector 0.8+ iterative HNSW scan settings inside the same transaction
    await client.query(`SET LOCAL hnsw.iterative_scan = relaxed_order`);
    await client.query(`SET LOCAL hnsw.ef_search = 40`);
    await client.query(`SET LOCAL hnsw.max_scan_tuples = 20000`);

    const vecSql = `
      SELECT
        c.id AS chunk_id,
        c.document_id,
        c.version_id,
        d.title,
        c.content,
        c.metadata_json,
        (1 - (c.embedding <=> $2::vector))::float8 AS similarity
      FROM document_chunks c
      INNER JOIN documents d ON d.id = c.document_id
      WHERE c.tenant_id = $1
        AND c.user_id = $3
        AND c.is_active = true
        AND d.is_active = true
        AND ($4::uuid[] IS NULL OR c.category_id = ANY($4::uuid[]))
        AND ($5::uuid[] IS NULL OR c.document_id = ANY($5::uuid[]))
      ORDER BY c.embedding <=> $2::vector ASC
      LIMIT $6
    `;

    const ftsSql = `
      SELECT
        c.id AS chunk_id,
        c.document_id,
        c.version_id,
        d.title,
        c.content,
        c.metadata_json,
        ts_rank_cd(c.search_tsv, plainto_tsquery('english', $2))::float8 AS fts_rank
      FROM document_chunks c
      INNER JOIN documents d ON d.id = c.document_id
      WHERE c.tenant_id = $1
        AND c.user_id = $3
        AND c.is_active = true
        AND d.is_active = true
        AND c.search_tsv @@ plainto_tsquery('english', $2)
        AND ($4::uuid[] IS NULL OR c.category_id = ANY($4::uuid[]))
        AND ($5::uuid[] IS NULL OR c.document_id = ANY($5::uuid[]))
      ORDER BY fts_rank DESC
      LIMIT $6
    `;

    const [vecRes, ftsRes] = await Promise.all([
      client.query(vecSql, [params.tenantId, pgVec, params.userId, catFilter, docFilter, candidateLimit]),
      client.query(ftsSql, [
        params.tenantId,
        params.query,
        params.userId,
        catFilter,
        docFilter,
        candidateLimit,
      ]),
    ]);

    return {
      vectorRows: vecRes.rows as Array<{
        chunk_id: string;
        document_id: string;
        version_id: string;
        title: string;
        content: string;
        metadata_json: { page?: number; heading?: string };
        similarity: number;
      }>,
      ftsRows: ftsRes.rows as Array<{
        chunk_id: string;
        document_id: string;
        version_id: string;
        title: string;
        content: string;
        metadata_json: { page?: number; heading?: string };
        fts_rank: number;
      }>,
    };
  });

  // Reciprocal Rank Fusion (k = 60) + track raw cosine similarity & keyword hit
  const RRF_K = 60;
  const fused = new Map<
    string,
    {
      chunk_id: string;
      document_id: string;
      version_id: string;
      title: string;
      content: string;
      metadata_json: { page?: number; heading?: string };
      similarity: number;
      ftsMatched: boolean;
      rrfScore: number;
    }
  >();

  vectorRows.forEach((row, idx) => {
    fused.set(row.chunk_id, {
      ...row,
      similarity: row.similarity,
      ftsMatched: false,
      rrfScore: 1 / (RRF_K + idx + 1),
    });
  });

  ftsRows.forEach((row, idx) => {
    const existing = fused.get(row.chunk_id);
    if (existing) {
      existing.rrfScore += 1 / (RRF_K + idx + 1);
      existing.ftsMatched = true;
    } else {
      fused.set(row.chunk_id, {
        chunk_id: row.chunk_id,
        document_id: row.document_id,
        version_id: row.version_id,
        title: row.title,
        content: row.content,
        metadata_json: row.metadata_json,
        similarity: 0,
        ftsMatched: true,
        rrfScore: 1 / (RRF_K + idx + 1),
      });
    }
  });

  // No-evidence guard: require raw cosine similarity >= threshold OR exact FTS keyword match
  let qualified = Array.from(fused.values())
    .filter((item) => item.similarity >= params.similarityThreshold || item.ftsMatched)
    .sort((a, b) => b.rrfScore - a.rrfScore)
    .slice(0, params.topK);

  // Broad summary/overview queries often lack specific FTS keywords and score ~0.48-0.54
  // with nomic-embed-text; fall back to top scoped chunks so summaries work reliably.
  if (qualified.length === 0 && params.allowSummaryFallback && vectorRows.length > 0) {
    qualified = vectorRows.slice(0, params.topK).map((row, idx) => ({
      ...row,
      similarity: row.similarity,
      ftsMatched: false,
      rrfScore: 1 / (RRF_K + idx + 1),
    }));
  }

  const retrievalMs = Math.round(performance.now() - start);

  if (qualified.length === 0) {
    return { sources: [], contextText: '', hasEvidence: false, retrievalMs, cacheHit };
  }

  const sources: CitationSource[] = qualified.map((item) => ({
    document_id: item.document_id,
    title: item.title,
    version_id: item.version_id,
    chunk_id: item.chunk_id,
    snippet: item.content.slice(0, 260).trim() + (item.content.length > 260 ? '…' : ''),
    page: item.metadata_json?.page,
    heading: item.metadata_json?.heading,
    similarity: Number(item.similarity.toFixed(4)),
    rrf_score: Number(item.rrfScore.toFixed(5)),
  }));

  const contextText = qualified
    .map((item, idx) => {
      const loc = item.metadata_json?.page
        ? `page ${item.metadata_json.page}`
        : item.metadata_json?.heading
          ? `section "${item.metadata_json.heading}"`
          : 'passage';
      return `[Source ${idx + 1}: ${item.title} (${loc})]\n${item.content}`;
    })
    .join('\n\n---\n\n');

  return { sources, contextText, hasEvidence: true, retrievalMs, cacheHit };
}

export async function safeRemoveFileIfExists(filePath: string): Promise<void> {
  try {
    await fs.unlink(filePath);
  } catch (err: unknown) {
    const code = (err as NodeJS.ErrnoException)?.code;
    if (code !== 'ENOENT') throw err;
  }
}

export async function processVersionJob(versionId: string): Promise<number> {
  const meta = await withSystemTx(async (client) => {
    const res = await client.query<{
      version_id: string;
      document_id: string;
      tenant_id: string;
      user_id: string;
      category_id: string;
      file_path: string;
      original_filename: string;
      chunk_size: number;
      chunk_overlap: number;
    }>(
      `SELECT
         dv.id AS version_id,
         dv.document_id,
         dv.tenant_id,
         dv.user_id,
         d.category_id,
         dv.file_path,
         dv.original_filename,
         COALESCE(ws.chunk_size, 500) AS chunk_size,
         COALESCE(ws.chunk_overlap, 70) AS chunk_overlap
       FROM document_versions dv
       INNER JOIN documents d ON d.id = dv.document_id
       LEFT JOIN workspace_ai_settings ws ON ws.tenant_id = dv.tenant_id AND ws.user_id = dv.user_id
       WHERE dv.id = $1`,
      [versionId],
    );
    return res.rows[0] || null;
  });

  if (!meta) {
    throw new Error(`Document version ${versionId} not found`);
  }

  const ext = detectFileExtension(meta.original_filename);
  if (!ext) {
    throw new Error(`Unsupported file extension for "${meta.original_filename}"`);
  }

  const chunks = await extractAndChunkDocument({
    filePath: meta.file_path,
    ext,
    chunkSizeTokens: meta.chunk_size,
    chunkOverlapTokens: meta.chunk_overlap,
  });

  // Batch embed chunks in groups of 16 to avoid huge payloads on CPU Ollama
  const BATCH_SIZE = 16;
  const vectors: number[][] = [];
  let embeddingModel = getEnv().EMBEDDING_MODEL;
  for (let i = 0; i < chunks.length; i += BATCH_SIZE) {
    const slice = chunks.slice(i, i + BATCH_SIZE).map((c) => c.content);
    const emb = await generateEmbeddings(slice);
    embeddingModel = emb.model;
    vectors.push(...emb.vectors);
  }

  // Atomic flip: deactivate old version & chunks, insert & activate new version chunks
  await withSystemTx(async (client) => {
    await client.query(`DELETE FROM document_chunks WHERE version_id = $1`, [meta.version_id]);

    await client.query(
      `UPDATE document_chunks SET is_active = false WHERE document_id = $1 AND is_active = true`,
      [meta.document_id],
    );
    await client.query(
      `UPDATE document_versions SET status = 'inactive' WHERE document_id = $1 AND status = 'active' AND id <> $2`,
      [meta.document_id, meta.version_id],
    );

    for (let i = 0; i < chunks.length; i++) {
      const chunk = chunks[i]!;
      const vecLiteral = vectorToPgLiteral(vectors[i]!);
      await client.query(
        `INSERT INTO document_chunks (
          tenant_id, user_id, document_id, version_id, category_id,
          chunk_index, content, metadata_json, embedding_model, is_active, embedding
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9,true,$10::vector)`,
        [
          meta.tenant_id,
          meta.user_id,
          meta.document_id,
          meta.version_id,
          meta.category_id,
          chunk.index,
          chunk.content,
          JSON.stringify(chunk.metadata),
          embeddingModel,
          vecLiteral,
        ],
      );
    }

    await client.query(
      `UPDATE document_versions
       SET status = 'active', chunk_count = $2, error_message = NULL
       WHERE id = $1`,
      [meta.version_id, chunks.length],
    );

    await client.query(
      `UPDATE documents SET active_version_id = $2, updated_at = now() WHERE id = $1`,
      [meta.document_id, meta.version_id],
    );
  });

  return chunks.length;
}
