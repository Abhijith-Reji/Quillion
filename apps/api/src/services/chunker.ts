import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import JSZip from 'jszip';
import mammoth from 'mammoth';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { getEnv } from '../config/env.js';
import type { AllowedFileExt } from '../lib/crypto.js';

const execFileAsync = promisify(execFile);

export interface TextChunk {
  index: number;
  content: string;
  metadata: {
    page?: number;
    heading?: string;
    format: AllowedFileExt;
    ocr?: boolean;
  };
}

// Rough token approximation (~4 chars per token for English prose)
const CHARS_PER_TOKEN = 4;

export function splitWithOverlap(text: string, targetTokens: number, overlapTokens: number): string[] {
  const maxChars = Math.max(400, targetTokens * CHARS_PER_TOKEN);
  const overlapChars = Math.min(Math.floor(maxChars * 0.5), Math.max(0, overlapTokens * CHARS_PER_TOKEN));
  const cleaned = text.replace(/\r\n/g, '\n').replace(/[ \t]+\n/g, '\n').trim();
  if (!cleaned) return [];
  if (cleaned.length <= maxChars) return [cleaned];

  const chunks: string[] = [];
  let cursor = 0;

  while (cursor < cleaned.length) {
    let end = Math.min(cleaned.length, cursor + maxChars);
    if (end < cleaned.length) {
      // Prefer paragraph break, then sentence end, then whitespace
      const slice = cleaned.slice(cursor, end);
      const paraIdx = slice.lastIndexOf('\n\n');
      const sentIdx = Math.max(slice.lastIndexOf('. '), slice.lastIndexOf('? '), slice.lastIndexOf('! '));
      const spaceIdx = slice.lastIndexOf(' ');
      if (paraIdx > maxChars * 0.5) {
        end = cursor + paraIdx + 2;
      } else if (sentIdx > maxChars * 0.5) {
        end = cursor + sentIdx + 2;
      } else if (spaceIdx > maxChars * 0.6) {
        end = cursor + spaceIdx + 1;
      }
    }

    const piece = cleaned.slice(cursor, end).trim();
    if (piece) chunks.push(piece);
    if (end >= cleaned.length) break;

    const nextCursor = Math.max(cursor + 1, end - overlapChars);
    cursor = nextCursor;
  }

  return chunks;
}

export function splitMarkdownByHeadings(
  text: string,
  targetTokens: number,
  overlapTokens: number,
  format: AllowedFileExt = 'md',
): TextChunk[] {
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  const sections: Array<{ heading?: string; body: string[] }> = [{ body: [] }];

  for (const line of lines) {
    const headingMatch = line.match(/^(#{1,3})\s+(.+)$/);
    if (headingMatch) {
      const heading = headingMatch[2]!.trim();
      if (sections[sections.length - 1]!.body.length > 0 || sections[sections.length - 1]!.heading) {
        sections.push({ heading, body: [line] });
      } else {
        sections[sections.length - 1] = { heading, body: [line] };
      }
    } else {
      sections[sections.length - 1]!.body.push(line);
    }
  }

  const out: TextChunk[] = [];
  for (const section of sections) {
    const body = section.body.join('\n').trim();
    if (!body) continue;
    const pieces = splitWithOverlap(body, targetTokens, overlapTokens);
    for (const piece of pieces) {
      out.push({
        index: out.length,
        content: piece,
        metadata: { heading: section.heading, format },
      });
    }
  }
  return out;
}

function decodeBasicEntities(str: string): string {
  return str
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&nbsp;/g, ' ');
}

export function extractDocxSectionsFromHtml(
  html: string,
  targetTokens: number,
  overlapTokens: number,
  format: AllowedFileExt = 'docx',
): TextChunk[] {
  const stripped = html
    .replace(/<(script|style|noscript)[^>]*>[\s\S]*?<\/\1>/gi, '')
    .replace(/<(nav|footer)[^>]*>[\s\S]*?<\/\1>/gi, '');

  const withMarkers = stripped
    .replace(/<h1[^>]*>([\s\S]*?)<\/h1>/gi, (_m, inner: string) => `\n\n# ${decodeBasicEntities(inner.replace(/<[^>]+>/g, '')).trim()}\n\n`)
    .replace(/<h2[^>]*>([\s\S]*?)<\/h2>/gi, (_m, inner: string) => `\n\n## ${decodeBasicEntities(inner.replace(/<[^>]+>/g, '')).trim()}\n\n`)
    .replace(/<h3[^>]*>([\s\S]*?)<\/h3>/gi, (_m, inner: string) => `\n\n### ${decodeBasicEntities(inner.replace(/<[^>]+>/g, '')).trim()}\n\n`)
    .replace(/<\/(p|li|tr|div|blockquote)>/gi, '\n\n')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, '');

  const plain = decodeBasicEntities(withMarkers).replace(/\n{3,}/g, '\n\n').trim();
  if (!plain) return [];
  return splitMarkdownByHeadings(plain, targetTokens, overlapTokens, format);
}

function parseCsvRows(raw: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;
  const text = raw.replace(/^\uFEFF/, '');

  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    const next = text[i + 1];
    if (inQuotes) {
      if (ch === '"' && next === '"') {
        field += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field.trim());
      field = '';
    } else if (ch === '\r' && next === '\n') {
      row.push(field.trim());
      if (row.some(Boolean)) rows.push(row);
      row = [];
      field = '';
      i++;
    } else if (ch === '\n' || ch === '\r') {
      row.push(field.trim());
      if (row.some(Boolean)) rows.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }
  row.push(field.trim());
  if (row.some(Boolean)) rows.push(row);
  return rows;
}

export function extractCsvChunks(raw: string, targetTokens: number, overlapTokens: number): TextChunk[] {
  const rows = parseCsvRows(raw);
  if (rows.length === 0) return [];
  const header = rows[0]!;
  const bodyRows = rows.slice(1);
  if (bodyRows.length === 0) {
    return splitWithOverlap(header.join(' | '), targetTokens, overlapTokens).map((content, index) => ({
      index,
      content,
      metadata: { heading: 'Header', format: 'csv' },
    }));
  }

  const lines = bodyRows.map((cols) =>
    cols
      .map((val, idx) => (val ? `${header[idx] || `col_${idx + 1}`}: ${val}` : ''))
      .filter(Boolean)
      .join(' | '),
  );
  return splitWithOverlap(lines.join('\n'), targetTokens, overlapTokens).map((content, index) => ({
    index,
    content,
    metadata: { heading: `Rows (part ${index + 1})`, format: 'csv' },
  }));
}

export async function extractPptxSlidesFromBuffer(
  buffer: Buffer,
): Promise<Array<{ slide: number; text: string }>> {
  const zip = await JSZip.loadAsync(buffer);
  const slideFiles = Object.keys(zip.files)
    .map((name) => {
      const m = name.match(/^ppt\/slides\/slide(\d+)\.xml$/i);
      return m ? { name, num: Number(m[1]) } : null;
    })
    .filter((v): v is { name: string; num: number } => Boolean(v))
    .sort((a, b) => a.num - b.num);

  const slides: Array<{ slide: number; text: string }> = [];
  for (const s of slideFiles) {
    const xml = await zip.files[s.name]!.async('string');
    const runs = Array.from(xml.matchAll(/<a:t[^>]*>([\s\S]*?)<\/a:t>/gi))
      .map((m) => decodeBasicEntities(m[1] || '').trim())
      .filter(Boolean);
    const text = runs.join(' ').replace(/\s+/g, ' ').trim();
    if (text) slides.push({ slide: s.num, text });
  }
  return slides;
}

function columnLettersToIndex(ref: string): number {
  const letters = ref.replace(/[^A-Z]/gi, '').toUpperCase();
  let col = 0;
  for (const ch of letters) col = col * 26 + (ch.charCodeAt(0) - 64);
  return Math.max(0, col - 1);
}

export async function extractXlsxSheetsFromBuffer(
  buffer: Buffer,
): Promise<Array<{ name: string; text: string }>> {
  const zip = await JSZip.loadAsync(buffer);

  // Shared strings table (if present)
  const sharedStrings: string[] = [];
  const ssFile = zip.files['xl/sharedStrings.xml'];
  if (ssFile) {
    const ssXml = await ssFile.async('string');
    for (const siMatch of ssXml.matchAll(/<si[^>]*>([\s\S]*?)<\/si>/gi)) {
      const inner = siMatch[1] || '';
      const txt = Array.from(inner.matchAll(/<t[^>]*>([\s\S]*?)<\/t>/gi))
        .map((m) => decodeBasicEntities(m[1] || ''))
        .join('');
      sharedStrings.push(txt.trim());
    }
  }

  // Resolve sheet display names
  const sheetNames: string[] = [];
  const wbFile = zip.files['xl/workbook.xml'];
  if (wbFile) {
    const wbXml = await wbFile.async('string');
    for (const m of wbXml.matchAll(/<sheet\b[^>]*name="([^"]+)"/gi)) {
      sheetNames.push(decodeBasicEntities(m[1] || ''));
    }
  }

  const sheetFiles = Object.keys(zip.files)
    .map((name) => {
      const m = name.match(/^xl\/worksheets\/sheet(\d+)\.xml$/i);
      return m ? { name, num: Number(m[1]) } : null;
    })
    .filter((v): v is { name: string; num: number } => Boolean(v))
    .sort((a, b) => a.num - b.num);

  const sheets: Array<{ name: string; text: string }> = [];
  for (const sf of sheetFiles) {
    const xml = await zip.files[sf.name]!.async('string');
    const rowLines: string[] = [];

    for (const rowMatch of xml.matchAll(/<row\b[^>]*>([\s\S]*?)<\/row>/gi)) {
      const cells: string[] = [];
      for (const cellMatch of (rowMatch[1] || '').matchAll(/<c\b([^>]*)>([\s\S]*?)<\/c>/gi)) {
        const attrs = cellMatch[1] || '';
        const body = cellMatch[2] || '';
        const refMatch = attrs.match(/\br="([A-Z]+\d+)"/i);
        const typeMatch = attrs.match(/\bt="([^"]+)"/i);
        const colIdx = refMatch ? columnLettersToIndex(refMatch[1]!) : cells.length;
        const type = typeMatch?.[1] || '';

        let val = '';
        if (type === 's') {
          const vMatch = body.match(/<v[^>]*>([\s\S]*?)<\/v>/i);
          val = vMatch ? sharedStrings[Number(vMatch[1])] || '' : '';
        } else if (type === 'inlineStr') {
          val = Array.from(body.matchAll(/<t[^>]*>([\s\S]*?)<\/t>/gi))
            .map((m) => decodeBasicEntities(m[1] || ''))
            .join('');
        } else {
          const vMatch = body.match(/<v[^>]*>([\s\S]*?)<\/v>/i);
          val = vMatch ? decodeBasicEntities(vMatch[1] || '') : '';
        }
        cells[colIdx] = val.trim();
      }
      const line = cells.filter((c) => Boolean(c)).join(' | ');
      if (line) rowLines.push(line);
    }

    if (rowLines.length > 0) {
      sheets.push({
        name: sheetNames[sf.num - 1] || `Sheet ${sf.num}`,
        text: rowLines.join('\n'),
      });
    }
  }
  return sheets;
}

async function runPdfOcr(filePath: string): Promise<Array<{ page: number; text: string }>> {
  const env = getEnv();
  if (!env.OCR_ENABLED) return [];

  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'quillion-ocr-'));
  try {
    const prefix = path.join(tmpDir, 'page');
    await execFileAsync(
      'pdftoppm',
      ['-png', '-r', '200', '-f', '1', '-l', String(env.OCR_MAX_PAGES), filePath, prefix],
      { timeout: 60_000 },
    );

    const files = (await fs.readdir(tmpDir))
      .filter((f) => f.endsWith('.png'))
      .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));

    const out: Array<{ page: number; text: string }> = [];
    for (let i = 0; i < files.length; i++) {
      const pngPath = path.join(tmpDir, files[i]!);
      const { stdout } = await execFileAsync('tesseract', [pngPath, 'stdout', '-l', env.OCR_LANG], {
        timeout: 60_000,
        maxBuffer: 10 * 1024 * 1024,
      });
      const cleaned = stdout.replace(/\s+/g, ' ').trim();
      if (cleaned) out.push({ page: i + 1, text: cleaned });
    }
    return out;
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
  }
}

export async function extractAndChunkDocument(params: {
  filePath: string;
  ext: AllowedFileExt;
  chunkSizeTokens?: number;
  chunkOverlapTokens?: number;
}): Promise<TextChunk[]> {
  const targetTokens = params.chunkSizeTokens ?? 500;
  const overlapTokens = params.chunkOverlapTokens ?? 70;
  const chunks: TextChunk[] = [];

  if (params.ext === 'pdf') {
    const raw = await fs.readFile(params.filePath);
    const data = new Uint8Array(raw);
    const doc = await getDocument({ data, useSystemFonts: true, disableFontFace: true }).promise;
    let totalExtractedChars = 0;

    for (let pageNum = 1; pageNum <= doc.numPages; pageNum++) {
      const page = await doc.getPage(pageNum);
      const content = await page.getTextContent();
      const strings = content.items
        .map((item) => ('str' in item ? item.str : ''))
        .join(' ')
        .replace(/\s+/g, ' ')
        .trim();

      totalExtractedChars += strings.length;
      if (!strings) continue;

      const pageChunks = splitWithOverlap(strings, targetTokens, overlapTokens);
      for (const piece of pageChunks) {
        chunks.push({
          index: chunks.length,
          content: piece,
          metadata: { page: pageNum, format: 'pdf' },
        });
      }
    }

    await doc.destroy();

    if (totalExtractedChars < 20) {
      const env = getEnv();
      if (!env.OCR_ENABLED) {
        throw new Error('No extractable text layer found in PDF (local OCR is disabled via OCR_ENABLED=false).');
      }
      const ocrPages = await runPdfOcr(params.filePath);
      const ocrTotal = ocrPages.reduce((sum, p) => sum + p.text.length, 0);
      if (ocrTotal < 20) {
        throw new Error('No extractable text found in PDF even after OCR. The file may be blank or unreadable.');
      }
      for (const page of ocrPages) {
        for (const piece of splitWithOverlap(page.text, targetTokens, overlapTokens)) {
          chunks.push({
            index: chunks.length,
            content: piece,
            metadata: { page: page.page, format: 'pdf', ocr: true },
          });
        }
      }
    }
    return chunks;
  }

  if (params.ext === 'docx') {
    const raw = await fs.readFile(params.filePath);
    const htmlResult = await mammoth.convertToHtml({ buffer: raw });
    const docxChunks = extractDocxSectionsFromHtml(htmlResult.value || '', targetTokens, overlapTokens, 'docx');
    if (docxChunks.length === 0) throw new Error('DOCX document contains no extractable text.');
    return docxChunks;
  }

  if (params.ext === 'html') {
    const html = await fs.readFile(params.filePath, 'utf8');
    const htmlChunks = extractDocxSectionsFromHtml(html, targetTokens, overlapTokens, 'html');
    if (htmlChunks.length === 0) throw new Error('HTML document contains no extractable text.');
    return htmlChunks;
  }

  if (params.ext === 'csv') {
    const text = await fs.readFile(params.filePath, 'utf8');
    const csvChunks = extractCsvChunks(text, targetTokens, overlapTokens);
    if (csvChunks.length === 0) throw new Error('CSV document contains no extractable rows.');
    return csvChunks;
  }

  if (params.ext === 'pptx') {
    const slides = await extractPptxSlidesFromBuffer(await fs.readFile(params.filePath));
    for (const s of slides) {
      for (const piece of splitWithOverlap(s.text, targetTokens, overlapTokens)) {
        chunks.push({
          index: chunks.length,
          content: piece,
          metadata: { page: s.slide, heading: `Slide ${s.slide}`, format: 'pptx' },
        });
      }
    }
    if (chunks.length === 0) throw new Error('PPTX presentation contains no extractable slide text.');
    return chunks;
  }

  if (params.ext === 'xlsx') {
    const sheets = await extractXlsxSheetsFromBuffer(await fs.readFile(params.filePath));
    for (const sheet of sheets) {
      for (const piece of splitWithOverlap(sheet.text, targetTokens, overlapTokens)) {
        chunks.push({
          index: chunks.length,
          content: piece,
          metadata: { heading: sheet.name, format: 'xlsx' },
        });
      }
    }
    if (chunks.length === 0) throw new Error('XLSX workbook contains no extractable cell text.');
    return chunks;
  }

  if (params.ext === 'md') {
    const text = await fs.readFile(params.filePath, 'utf8');
    const mdChunks = splitMarkdownByHeadings(text, targetTokens, overlapTokens, 'md');
    if (mdChunks.length === 0) throw new Error('Markdown document contains no extractable text.');
    return mdChunks;
  }

  // TXT
  const text = await fs.readFile(params.filePath, 'utf8');
  const pieces = splitWithOverlap(text, targetTokens, overlapTokens);
  if (pieces.length === 0) throw new Error('Text document is empty.');
  return pieces.map((piece, index) => ({
    index,
    content: piece,
    metadata: { format: 'txt' },
  }));
}
