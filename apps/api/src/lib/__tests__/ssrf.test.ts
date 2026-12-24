import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { validateAiEndpointUrl } from '../ssrf.js';

describe('validateAiEndpointUrl (SSRF allowlist)', () => {
  const allowed = ['ollama:11434', 'host.docker.internal:11434', 'localhost:11434'];

  it('accepts allowlisted Ollama hosts and strips trailing slashes', () => {
    const url = validateAiEndpointUrl('http://ollama:11434///', allowed);
    assert.equal(url.toString(), 'http://ollama:11434/');
  });

  it('rejects non-allowlisted hosts', () => {
    assert.throws(() => validateAiEndpointUrl('http://evil.example.com:11434', allowed), /not in the server allowlist/);
  });

  it('blocks internal DB/SSH ports even if listed', () => {
    assert.throws(() => validateAiEndpointUrl('http://localhost:5432', [...allowed, 'localhost:5432']), /blocked/);
    assert.throws(() => validateAiEndpointUrl('http://localhost:22', [...allowed, 'localhost:22']), /blocked/);
  });

  it('blocks link-local and cloud metadata addresses', () => {
    assert.throws(
      () => validateAiEndpointUrl('http://169.254.169.254/latest/meta-data', ['169.254.169.254:80']),
      /blocked/,
    );
    assert.throws(
      () => validateAiEndpointUrl('http://metadata.google.internal', ['metadata.google.internal:80']),
      /blocked/,
    );
  });

  it('blocks unsupported protocols and embedded credentials', () => {
    assert.throws(() => validateAiEndpointUrl('file:///etc/passwd', allowed), /http/);
    assert.throws(() => validateAiEndpointUrl('http://user:pass@ollama:11434', allowed), /credentials/);
  });
});
