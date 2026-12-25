import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  extractCsvChunks,
  extractDocxSectionsFromHtml,
  splitMarkdownByHeadings,
  splitWithOverlap,
} from '../chunker.js';

describe('chunker heading preservation', () => {
  it('keeps Markdown section headings attached to metadata_json', () => {
    const md = [
      '# Overview',
      'Quillion runs strictly on your private local network over HTTPS.',
      '',
      '## Storage Quota',
      'Every workspace gets a 5 GB storage quota with atomic row locks.',
    ].join('\n');

    const chunks = splitMarkdownByHeadings(md, 500, 50, 'md');
    assert.equal(chunks.length, 2);
    assert.equal(chunks[0]?.metadata.heading, 'Overview');
    assert.equal(chunks[0]?.metadata.format, 'md');
    assert.equal(chunks[1]?.metadata.heading, 'Storage Quota');
    assert.match(chunks[1]?.content || '', /5 GB/);
  });

  it('extracts DOCX HTML headings into chunk metadata cleanly', () => {
    const html =
      '<h1>Architecture</h1><p>PostgreSQL 16 with pgvector 0.8+.</p><h2>Security</h2><p>EdDSA tokens &amp; RLS.</p>';
    const chunks = extractDocxSectionsFromHtml(html, 500, 50);
    assert.equal(chunks.length, 2);
    assert.equal(chunks[0]?.metadata.heading, 'Architecture');
    assert.equal(chunks[0]?.metadata.format, 'docx');
    assert.equal(chunks[1]?.metadata.heading, 'Security');
    assert.match(chunks[1]?.content || '', /EdDSA tokens & RLS/);
  });

  it('returns empty array on blank input', () => {
    assert.deepEqual(splitMarkdownByHeadings('   \n\n  ', 500, 50), []);
    assert.deepEqual(extractDocxSectionsFromHtml('<p>   </p>', 500, 50), []);
  });

  it('clamps oversized overlap so chunking cannot degenerate into 1-char steps', () => {
    const sample = 'Quillion stores local documents securely. '.repeat(80);
    const chunks = splitWithOverlap(sample, 150, 400);
    assert.ok(chunks.length < 25, `expected bounded chunk count, got ${chunks.length}`);
    assert.ok(chunks.length >= 2);
  });

  it('chunks CSV rows with column names and strips script tags from HTML', () => {
    const csv = 'Name,Role,Note\nAlice,Admin,"Lead, LAN"\nBob,User,Docs';
    const csvChunks = extractCsvChunks(csv, 500, 50);
    assert.equal(csvChunks.length, 1);
    assert.equal(csvChunks[0]?.metadata.format, 'csv');
    assert.match(csvChunks[0]?.content || '', /Name: Alice \| Role: Admin \| Note: Lead, LAN/);

    const html = '<html><script>alert(1)</script><body><h1>Guide</h1><p>Safe text.</p></body></html>';
    const htmlChunks = extractDocxSectionsFromHtml(html, 500, 50, 'html');
    assert.equal(htmlChunks.length, 1);
    assert.equal(htmlChunks[0]?.metadata.format, 'html');
    assert.equal(htmlChunks[0]?.metadata.heading, 'Guide');
    assert.ok(!htmlChunks[0]?.content.includes('alert(1)'));
  });
});
