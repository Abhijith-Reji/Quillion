import fs from 'node:fs/promises';
import mammoth from 'mammoth';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import type { AllowedFileExt } from '../lib/crypto.js';

export interface TextChunk {
  index: number;
  content: string;
  metadata: {
    page?: number;
    heading?: string;
    format: AllowedFileExt;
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
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, ' ');
}

export function extractDocxSectionsFromHtml(
  html: string,
  targetTokens: number,
  overlapTokens: number,
): TextChunk[] {
  const withMarkers = html
    .replace(/<h1[^>]*>([\s\S]*?)<\/h1>/gi, (_m, inner: string) => `\n\n# ${decodeBasicEntities(inner.replace(/<[^>]+>/g, '')).trim()}\n\n`)
    .replace(/<h2[^>]*>([\s\S]*?)<\/h2>/gi, (_m, inner: string) => `\n\n## ${decodeBasicEntities(inner.replace(/<[^>]+>/g, '')).trim()}\n\n`)
    .replace(/<h3[^>]*>([\s\S]*?)<\/h3>/gi, (_m, inner: string) => `\n\n### ${decodeBasicEntities(inner.replace(/<[^>]+>/g, '')).trim()}\n\n`)
    .replace(/<\/(p|li|tr|div|blockquote)>/gi, '\n\n')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, '');

  const plain = decodeBasicEntities(withMarkers).replace(/\n{3,}/g, '\n\n').trim();
  if (!plain) return [];
  return splitMarkdownByHeadings(plain, targetTokens, overlapTokens, 'docx');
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
      throw new Error(
        'No extractable text layer found in PDF. Scanned/image-only PDFs are not supported in v1 (OCR is deferred).',
      );
    }
    return chunks;
  }

  if (params.ext === 'docx') {
    const raw = await fs.readFile(params.filePath);
    const htmlResult = await mammoth.convertToHtml({ buffer: raw });
    const docxChunks = extractDocxSectionsFromHtml(htmlResult.value || '', targetTokens, overlapTokens);
    if (docxChunks.length === 0) {
      throw new Error('DOCX document contains no extractable text.');
    }
    return docxChunks;
  }

  if (params.ext === 'md') {
    const text = await fs.readFile(params.filePath, 'utf8');
    const mdChunks = splitMarkdownByHeadings(text, targetTokens, overlapTokens, 'md');
    if (mdChunks.length === 0) {
      throw new Error('Markdown document contains no extractable text.');
    }
    return mdChunks;
  }

  // TXT
  const text = await fs.readFile(params.filePath, 'utf8');
  const pieces = splitWithOverlap(text, targetTokens, overlapTokens);
  if (pieces.length === 0) {
    throw new Error('Text document is empty.');
  }
  return pieces.map((piece, index) => ({
    index,
    content: piece,
    metadata: { format: 'txt' },
  }));
}
