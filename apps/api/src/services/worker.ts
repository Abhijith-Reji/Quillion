import type { FastifyBaseLogger } from 'fastify';
import { withSystemTx } from '../db/pool.js';
import { getEnv } from '../config/env.js';
import { processVersionJob, safeRemoveFileIfExists } from './rag.js';

let timer: NodeJS.Timeout | null = null;
let running = false;

export async function recoverStaleJobs(logger: FastifyBaseLogger): Promise<void> {
  const leaseMinutes = getEnv().WORKER_LEASE_MINUTES;
  const res = await withSystemTx(async (client) => {
    return client.query(
      `UPDATE ingestion_jobs
       SET status = 'queued', locked_at = NULL, next_run_at = now(), updated_at = now()
       WHERE status = 'processing'
         AND locked_at < now() - ($1 || ' minutes')::interval`,
      [String(leaseMinutes)],
    );
  });
  if (res.rowCount && res.rowCount > 0) {
    logger.warn({ count: res.rowCount }, 'Recovered stale ingestion jobs back to queued');
  }
}

async function claimAndRunOneIngestionJob(logger: FastifyBaseLogger): Promise<boolean> {
  const job = await withSystemTx(async (client) => {
    const res = await client.query<{
      id: string;
      version_id: string;
      attempts: number;
      max_attempts: number;
    }>(
      `WITH candidate AS (
         SELECT id
         FROM ingestion_jobs
         WHERE status = 'queued' AND next_run_at <= now()
         ORDER BY created_at ASC
         LIMIT 1
         FOR UPDATE SKIP LOCKED
       )
       UPDATE ingestion_jobs j
       SET status = 'processing', locked_at = now(), attempts = j.attempts + 1, updated_at = now()
       FROM candidate c
       WHERE j.id = c.id
       RETURNING j.id, j.version_id, j.attempts, j.max_attempts`,
    );
    return res.rows[0] || null;
  });

  if (!job) return false;

  try {
    const chunkCount = await processVersionJob(job.version_id);
    await withSystemTx(async (client) => {
      await client.query(
        `UPDATE ingestion_jobs SET status = 'completed', locked_at = NULL, last_error = NULL, updated_at = now() WHERE id = $1`,
        [job.id],
      );
    });
    logger.info({ jobId: job.id, versionId: job.version_id, chunkCount }, 'Ingestion job completed');
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    const shouldFailPermanently =
      job.attempts >= job.max_attempts ||
      message.includes('No extractable text layer') ||
      message.includes('Unsupported file extension');

    await withSystemTx(async (client) => {
      if (shouldFailPermanently) {
        await client.query(
          `UPDATE ingestion_jobs SET status = 'failed', locked_at = NULL, last_error = $2, updated_at = now() WHERE id = $1`,
          [job.id, message.slice(0, 1000)],
        );
        await client.query(
          `UPDATE document_versions
           SET status = 'failed', error_message = $2
           WHERE id = $1 AND status = 'processing'`,
          [job.version_id, message.slice(0, 1000)],
        );
      } else {
        const backoffSec = Math.min(300, Math.pow(2, job.attempts) * 10);
        await client.query(
          `UPDATE ingestion_jobs
           SET status = 'queued',
               locked_at = NULL,
               last_error = $2,
               next_run_at = now() + ($3 || ' seconds')::interval,
               updated_at = now()
           WHERE id = $1`,
          [job.id, message.slice(0, 1000), String(backoffSec)],
        );
      }
    });

    logger.error({ jobId: job.id, versionId: job.version_id, err: message }, 'Ingestion job failed');
  }

  return true;
}

async function sweepCleanupOutbox(logger: FastifyBaseLogger): Promise<void> {
  const rows = await withSystemTx(async (client) => {
    const res = await client.query<{ id: string; file_path: string; attempts: number }>(
      `SELECT id, file_path, attempts
       FROM file_cleanup_outbox
       WHERE next_run_at <= now()
       ORDER BY created_at ASC
       LIMIT 10
       FOR UPDATE SKIP LOCKED`,
    );
    return res.rows;
  });

  for (const row of rows) {
    try {
      await safeRemoveFileIfExists(row.file_path);
      await withSystemTx(async (client) => {
        await client.query(`DELETE FROM file_cleanup_outbox WHERE id = $1`, [row.id]);
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const backoffSec = Math.min(3600, Math.pow(2, row.attempts + 1) * 15);
      await withSystemTx(async (client) => {
        await client.query(
          `UPDATE file_cleanup_outbox
           SET attempts = attempts + 1,
               last_error = $2,
               next_run_at = now() + ($3 || ' seconds')::interval
           WHERE id = $1`,
          [row.id, msg.slice(0, 500), String(backoffSec)],
        );
      });
      logger.warn({ outboxId: row.id, err: msg }, 'Cleanup outbox delete retry scheduled');
    }
  }
}

export function startBackgroundWorker(logger: FastifyBaseLogger): void {
  const pollMs = getEnv().WORKER_POLL_MS;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      await claimAndRunOneIngestionJob(logger);
      await sweepCleanupOutbox(logger);
    } catch (err) {
      logger.error({ err }, 'Background worker tick error');
    } finally {
      running = false;
    }
  };
  timer = setInterval(() => void tick(), pollMs);
  logger.info({ pollMs }, 'Durable ingestion & cleanup worker started');
}

export function stopBackgroundWorker(): void {
  if (timer) {
    clearInterval(timer);
    timer = null;
  }
}
