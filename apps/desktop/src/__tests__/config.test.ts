import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  computePemSha256,
  isSameOrigin,
  resolveIssuerOrRootCert,
  validateServerUrl,
  type CertLike,
} from '../config.js';

describe('desktop server URL validation', () => {
  it('accepts https URLs and localhost http URLs', () => {
    const lan = validateServerUrl('https://quillion.lan:8443/chat');
    assert.deepEqual(lan, { ok: true, origin: 'https://quillion.lan:8443', hostname: 'quillion.lan' });

    const dev = validateServerUrl('http://localhost:4200');
    assert.deepEqual(dev, { ok: true, origin: 'http://localhost:4200', hostname: 'localhost' });
  });

  it('rejects remote http, file, javascript, and embedded credentials', () => {
    assert.equal(validateServerUrl('http://quillion.lan:8443').ok, false);
    assert.equal(validateServerUrl('file:///C:/secret.txt').ok, false);
    assert.equal(validateServerUrl('javascript:alert(1)').ok, false);
    assert.equal(validateServerUrl('https://user:pass@quillion.lan:8443').ok, false);
  });

  it('checks same-origin navigation safely', () => {
    assert.equal(isSameOrigin('https://quillion.lan:8443/documents', 'https://quillion.lan:8443'), true);
    assert.equal(isSameOrigin('https://evil.example/documents', 'https://quillion.lan:8443'), false);
    assert.equal(isSameOrigin('not-a-url', 'https://quillion.lan:8443'), false);
  });
});

describe('root/issuer CA resolution (no leaf pinning)', () => {
  it('walks issuerCert chain to the root CA and handles self-signed loops', () => {
    const root: CertLike = {
      data: 'ROOT-PEM',
      fingerprint: 'sha256/root',
      issuerName: 'Caddy Local Authority',
      subjectName: 'Caddy Local Authority',
    };
    root.issuerCert = root;

    const intermediate: CertLike = {
      data: 'INT-PEM',
      fingerprint: 'sha256/int',
      issuerName: 'Caddy Local Authority',
      subjectName: 'Caddy Local Intermediate',
      issuerCert: root,
    };

    const leaf: CertLike = {
      data: 'LEAF-PEM',
      fingerprint: 'sha256/leaf',
      issuerName: 'Caddy Local Intermediate',
      subjectName: 'localhost',
      issuerCert: intermediate,
    };

    assert.equal(resolveIssuerOrRootCert(leaf), root);
    assert.match(computePemSha256('ROOT-PEM'), /^[0-9A-F]{64}$/);
  });
});
