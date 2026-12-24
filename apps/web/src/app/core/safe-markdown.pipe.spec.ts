import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { SafeMarkdownPipe } from './safe-markdown.pipe';

describe('SafeMarkdownPipe', () => {
  const pipe = new SafeMarkdownPipe();

  it('escapes raw HTML tags to prevent XSS', () => {
    const html = pipe.transform('<script>alert(1)</script> **safe**');
    assert.ok(!html.includes('<script>'));
    assert.ok(html.includes('&lt;script&gt;'));
    assert.ok(html.includes('<strong>safe</strong>'));
  });

  it('blocks javascript: URLs and permits https:// links', () => {
    const bad = pipe.transform('[click](javascript:alert(1))');
    assert.ok(!bad.includes('<a '));
    const good = pipe.transform('[Quillion](https://quillion.lan)');
    assert.ok(good.includes('href="https://quillion.lan"'));
  });

  it('renders headings, lists, and fenced code blocks', () => {
    const out = pipe.transform('# Title\n- item one\n```sql\nSELECT 1;\n```');
    assert.ok(out.includes('<h2 class="md-h">Title</h2>'));
    assert.ok(out.includes('<ul class="md-list">'));
    assert.ok(out.includes('<pre class="md-pre" data-lang="sql">'));
  });

  it('does not format * or ** inside inline code spans', () => {
    const out = pipe.transform('Use `a * b * c` and `foo **bar** baz`.');
    assert.ok(out.includes('<code class="md-code">a * b * c</code>'));
    assert.ok(out.includes('<code class="md-code">foo **bar** baz</code>'));
    assert.ok(!out.includes('<em>'));
    assert.ok(!out.includes('<strong>'));
  });
});
