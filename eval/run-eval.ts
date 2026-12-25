import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';

// Minimal zero-dependency .env loader so eval/ works without root node_modules
const envFile = path.resolve(process.cwd(), '.env');
if (fs.existsSync(envFile)) {
  for (const rawLine of fs.readFileSync(envFile, 'utf8').split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim();
    const val = line.slice(eq + 1).trim().replace(/^["']|["']$/g, '');
    if (key && !(key in process.env)) process.env[key] = val;
  }
}

// Allow self-signed local Caddy certs during localhost eval runs
if (process.env['EVAL_ALLOW_SELF_SIGNED'] !== 'false') {
  process.env['NODE_TLS_REJECT_UNAUTHORIZED'] = '0';
}

interface EvalQuestion {
  id: string;
  type: 'fact' | 'followup' | 'negative';
  setup_question?: string;
  question: string;
  expected_title?: string;
  expected_page?: number;
  expected_heading?: string;
}

interface CitationSource {
  document_id: string;
  title: string;
  version_id: string;
  chunk_id: string;
  page?: number;
  heading?: string;
}

const BASE_URL = (process.env['EVAL_BASE_URL'] || 'https://localhost:8443').replace(/\/+$/, '');
const EMAIL = process.env['EVAL_EMAIL'] || process.env['ADMIN_EMAIL'] || '';
const PASSWORD = process.env['EVAL_PASSWORD'] || process.env['ADMIN_PASSWORD'] || '';
const MODE = process.argv.includes('--mode=full') ? 'full' : 'retrieval';
const EVAL_CATEGORY_NAME = 'Quillion Eval';

function percentile(values: number[], p: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
  return Math.round(sorted[idx]!);
}

async function apiJson<T>(
  urlPath: string,
  options: RequestInit & { token?: string } = {},
): Promise<T> {
  const headers: Record<string, string> = { ...(options.headers as Record<string, string>) };
  if (options.token) headers['Authorization'] = `Bearer ${options.token}`;
  if (options.body && !(options.body instanceof FormData) && !headers['Content-Type']) {
    headers['Content-Type'] = 'application/json';
  }
  const res = await fetch(`${BASE_URL}${urlPath}`, { ...options, headers });
  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) throw new Error(`${urlPath} failed (${res.status}): ${data.error || 'unknown error'}`);
  return data;
}

async function streamAsk(
  token: string,
  payload: { conversation_id?: string; question: string; category_ids: string[] },
): Promise<{
  conversationId: string;
  sources: CitationSource[];
  retrievalMs: number;
  ttftMs: number;
  answer: string;
  noEvidence: boolean;
}> {
  const start = performance.now();
  const res = await fetch(`${BASE_URL}/api/chat/ask`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify(payload),
  });
  if (!res.ok || !res.body) {
    throw new Error(`/api/chat/ask failed (${res.status})`);
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let conversationId = payload.conversation_id || '';
  let sources: CitationSource[] = [];
  let retrievalMs = 0;
  let ttftMs = 0;
  let answer = '';
  let noEvidence = false;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const frames = buffer.split('\n\n');
    buffer = frames.pop() || '';
    for (const frame of frames) {
      let event = 'message';
      let raw = '';
      for (const line of frame.split('\n')) {
        if (line.startsWith('event:')) event = line.slice(6).trim();
        else if (line.startsWith('data:')) raw += line.slice(5).trim();
      }
      if (!raw) continue;
      const parsed = JSON.parse(raw);
      if (event === 'meta' && parsed.conversation_id) conversationId = parsed.conversation_id;
      if (event === 'retrieval' && typeof parsed.retrieval_ms === 'number') retrievalMs = parsed.retrieval_ms;
      if (event === 'token' && typeof parsed.text === 'string') {
        if (ttftMs === 0) ttftMs = Math.round(performance.now() - start);
        answer += parsed.text;
      }
      if (event === 'sources' && Array.isArray(parsed.sources)) sources = parsed.sources;
      if (event === 'done') noEvidence = Boolean(parsed.no_evidence);
    }
  }
  return { conversationId, sources, retrievalMs, ttftMs, answer, noEvidence };
}

async function main(): Promise<void> {
  if (!EMAIL || !PASSWORD) {
    throw new Error('Set EVAL_EMAIL/EVAL_PASSWORD (or ADMIN_EMAIL/ADMIN_PASSWORD) before running eval:retrieval');
  }

  console.log(`Running Quillion eval (${MODE}) against ${BASE_URL}...`);
  const login = await apiJson<{ access_token: string }>('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify({ email: EMAIL, password: PASSWORD }),
  });
  const token = login.access_token;

  // Ensure dedicated eval category exists
  const catList = await apiJson<{ categories: Array<{ id: string; name: string }> }>('/api/categories', { token });
  let evalCat = catList.categories.find((c) => c.name === EVAL_CATEGORY_NAME);
  if (!evalCat) {
    const created = await apiJson<{ category: { id: string; name: string } }>('/api/categories', {
      method: 'POST',
      token,
      body: JSON.stringify({ name: EVAL_CATEGORY_NAME }),
    });
    evalCat = created.category;
  }

  // Ensure corpus docs are uploaded & indexed
  const corpusDir = path.resolve(process.cwd(), 'eval/corpus');
  const files = fs.readdirSync(corpusDir).filter((f) => /\.(md|txt|pdf|docx)$/i.test(f));
  const existingDocs = await apiJson<{
    documents: Array<{ id: string; title: string; latest_status: string }>;
  }>(`/api/documents?category_id=${evalCat.id}&limit=100`, { token });

  for (const filename of files) {
    const title = filename.replace(/\.[^.]+$/, '');
    if (existingDocs.documents.some((d) => d.title === title)) continue;
    const buf = fs.readFileSync(path.join(corpusDir, filename));
    const form = new FormData();
    form.append('category_id', evalCat.id);
    form.append('title', title);
    form.append('file', new Blob([buf]), filename);
    console.log(`Uploading eval corpus file: ${filename}`);
    await apiJson('/api/documents/upload', { method: 'POST', token, body: form });
  }

  // Wait for all eval corpus docs to become active
  let corpusReady = false;
  for (let attempt = 0; attempt < 60; attempt++) {
    const check = await apiJson<{
      documents: Array<{ id: string; title: string; latest_status: string; latest_error: string | null }>;
    }>(`/api/documents?category_id=${evalCat.id}&limit=100`, { token });
    const failed = check.documents.find((d) => d.latest_status === 'failed');
    if (failed) throw new Error(`Eval doc "${failed.title}" failed indexing: ${failed.latest_error}`);
    if (check.documents.length >= files.length && check.documents.every((d) => d.latest_status === 'active')) {
      corpusReady = true;
      break;
    }
    await new Promise((r) => setTimeout(r, 2000));
  }
  if (!corpusReady) {
    throw new Error('Timed out waiting for eval corpus documents to finish indexing (120s).');
  }

  const questions = JSON.parse(fs.readFileSync(path.resolve(process.cwd(), 'eval/questions.json'), 'utf8')) as EvalQuestion[];
  const positive = questions.filter((q) => q.type !== 'negative');
  const negative = questions.filter((q) => q.type === 'negative');

  let hitsAt5 = 0;
  let reciprocalSum = 0;
  let citationMatches = 0;
  let citationTotal = 0;
  let negFalsePositives = 0;
  const retrievalLatencies: number[] = [];
  const ttftLatencies: number[] = [];
  const details: unknown[] = [];

  for (const q of questions) {
    let convId: string | undefined;
    if (q.type === 'followup' && q.setup_question) {
      const setup = await streamAsk(token, { question: q.setup_question, category_ids: [evalCat.id] });
      convId = setup.conversationId;
    }
    const res = await streamAsk(token, {
      conversation_id: convId,
      question: q.question,
      category_ids: [evalCat.id],
    });
    retrievalLatencies.push(res.retrievalMs);
    if (res.ttftMs > 0 && !res.noEvidence) ttftLatencies.push(res.ttftMs);

    if (q.type === 'negative') {
      const fp = res.sources.length > 0 && !res.noEvidence;
      if (fp) negFalsePositives++;
      details.push({ id: q.id, type: q.type, passed: !fp, no_evidence: res.noEvidence, retrieval_ms: res.retrievalMs });
      console.log(`[${fp ? 'FAIL' : 'PASS'}] ${q.id} (negative) retrieval=${res.retrievalMs}ms sources=${res.sources.length}`);
    } else {
      const top5 = res.sources.slice(0, 5);
      const rankIdx = top5.findIndex((s) => s.title === q.expected_title);
      const hit = rankIdx !== -1;
      if (hit) {
        hitsAt5++;
        reciprocalSum += 1 / (rankIdx + 1);
      }

      if (q.expected_page || q.expected_heading) {
        citationTotal++;
        const matchedLoc = top5.some(
          (s) =>
            s.title === q.expected_title &&
            ((q.expected_page && s.page === q.expected_page) ||
              (q.expected_heading && s.heading?.toLowerCase() === q.expected_heading.toLowerCase())),
        );
        if (matchedLoc) citationMatches++;
      }

      details.push({
        id: q.id,
        type: q.type,
        passed: hit,
        rank: hit ? rankIdx + 1 : null,
        retrieval_ms: res.retrievalMs,
        ttft_ms: res.ttftMs,
      });
      console.log(
        `[${hit ? 'PASS' : 'FAIL'}] ${q.id} rank=${hit ? rankIdx + 1 : 'miss'} retrieval=${res.retrievalMs}ms ttft=${res.ttftMs}ms`,
      );
    }

    // Delete eval conversation so user history stays clean
    if (res.conversationId) {
      await fetch(`${BASE_URL}/api/conversations/${res.conversationId}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` },
      }).catch(() => {});
    }
  }

  const report = {
    ran_at: new Date().toISOString(),
    base_url: BASE_URL,
    total_questions: questions.length,
    positive_count: positive.length,
    negative_count: negative.length,
    hit_rate_at_5: Number(((hitsAt5 / positive.length) * 100).toFixed(1)),
    mrr: Number((reciprocalSum / positive.length).toFixed(3)),
    citation_accuracy:
      citationTotal > 0 ? Number(((citationMatches / citationTotal) * 100).toFixed(1)) : null,
    negative_false_positive_rate: Number(((negFalsePositives / negative.length) * 100).toFixed(1)),
    retrieval_p50_ms: percentile(retrievalLatencies, 50),
    retrieval_p95_ms: percentile(retrievalLatencies, 95),
    ttft_p50_ms: percentile(ttftLatencies, 50),
    ttft_p95_ms: percentile(ttftLatencies, 95),
    details,
  };

  const outFile = path.resolve(process.cwd(), 'eval/last-report.json');
  fs.writeFileSync(outFile, JSON.stringify(report, null, 2));

  console.log('\n=== Quillion Retrieval Eval Summary ===');
  console.log(`Hit Rate@5:                   ${report.hit_rate_at_5}% (${hitsAt5}/${positive.length})`);
  console.log(`MRR:                          ${report.mrr}`);
  console.log(`Citation Accuracy:            ${report.citation_accuracy}% (${citationMatches}/${citationTotal})`);
  console.log(`Negative False-Positive Rate: ${report.negative_false_positive_rate}% (${negFalsePositives}/${negative.length})`);
  console.log(`Retrieval Latency p50 / p95:  ${report.retrieval_p50_ms} ms / ${report.retrieval_p95_ms} ms`);
  console.log(`TTFT p50 / p95:               ${report.ttft_p50_ms} ms / ${report.ttft_p95_ms} ms`);
  console.log(`Saved detailed report to ${outFile}`);
}

main().catch((err) => {
  console.error('Eval failed:', err);
  process.exit(1);
});
