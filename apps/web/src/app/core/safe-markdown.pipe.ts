import { Pipe, PipeTransform } from '@angular/core';

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatInline(escaped: string): string {
  // Tokenize inline code spans first so bold/italic/link regexes never mangle code contents
  const inlineCodes: string[] = [];
  let s = escaped.replace(/`([^`]+)`/g, (_m, code: string) => {
    const idx = inlineCodes.length;
    inlineCodes.push(`<code class="md-code">${code}</code>`);
    return `@@INLINE_CODE_${idx}@@`;
  });
  // Bold
  s = s.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  // Italic (avoid matching inside words/URLs)
  s = s.replace(/(^|[\s(])\*([^*\n]+)\*/g, '$1<em>$2</em>');
  // Safe http/https links only
  s = s.replace(
    /\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g,
    '<a href="$2" target="_blank" rel="noopener noreferrer" class="md-link">$1</a>',
  );
  // Restore inline code spans
  s = s.replace(/@@INLINE_CODE_(\d+)@@/g, (_m, idx: string) => inlineCodes[Number(idx)] || '');
  return s;
}

@Pipe({ name: 'safeMarkdown', standalone: true })
export class SafeMarkdownPipe implements PipeTransform {
  transform(input: string | null | undefined): string {
    if (!input) return '';
    // Extract fenced code blocks before escaping line-by-line
    const codeBlocks: string[] = [];
    const tokenized = input.replace(/```([a-zA-Z0-9_-]*)\r?\n([\s\S]*?)```/g, (_m, lang: string, body: string) => {
      const idx = codeBlocks.length;
      const safeLang = lang ? ` data-lang="${escapeHtml(lang)}"` : '';
      codeBlocks.push(`<pre class="md-pre"${safeLang}><code>${escapeHtml(body.replace(/\n$/, ''))}</code></pre>`);
      return `\n@@CODE_BLOCK_${idx}@@\n`;
    });

    const lines = tokenized.replace(/\r\n/g, '\n').split('\n');
    const out: string[] = [];
    let inUl = false;
    let inOl = false;

    const closeLists = () => {
      if (inUl) {
        out.push('</ul>');
        inUl = false;
      }
      if (inOl) {
        out.push('</ol>');
        inOl = false;
      }
    };

    for (const rawLine of lines) {
      const trimmed = rawLine.trim();
      const cbMatch = trimmed.match(/^@@CODE_BLOCK_(\d+)@@$/);
      if (cbMatch) {
        closeLists();
        out.push(codeBlocks[Number(cbMatch[1])] || '');
        continue;
      }

      if (!trimmed) {
        closeLists();
        continue;
      }

      const hMatch = trimmed.match(/^(#{1,3})\s+(.+)$/);
      if (hMatch) {
        closeLists();
        const level = hMatch[1]!.length + 1; // h2..h4 inside message body
        out.push(`<h${level} class="md-h">${formatInline(escapeHtml(hMatch[2]!))}</h${level}>`);
        continue;
      }

      const bqMatch = trimmed.match(/^>\s?(.*)$/);
      if (bqMatch) {
        closeLists();
        out.push(`<blockquote class="md-bq">${formatInline(escapeHtml(bqMatch[1]!))}</blockquote>`);
        continue;
      }

      const ulMatch = trimmed.match(/^[-*]\s+(.+)$/);
      if (ulMatch) {
        if (inOl) {
          out.push('</ol>');
          inOl = false;
        }
        if (!inUl) {
          out.push('<ul class="md-list">');
          inUl = true;
        }
        out.push(`<li>${formatInline(escapeHtml(ulMatch[1]!))}</li>`);
        continue;
      }

      const olMatch = trimmed.match(/^\d+\.\s+(.+)$/);
      if (olMatch) {
        if (inUl) {
          out.push('</ul>');
          inUl = false;
        }
        if (!inOl) {
          out.push('<ol class="md-list">');
          inOl = true;
        }
        out.push(`<li>${formatInline(escapeHtml(olMatch[1]!))}</li>`);
        continue;
      }

      closeLists();
      out.push(`<p class="md-p">${formatInline(escapeHtml(trimmed))}</p>`);
    }

    closeLists();
    return out.join('\n');
  }
}
