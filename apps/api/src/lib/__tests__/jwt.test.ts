import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { decodeProtectedHeader } from 'jose';
import { resetEnvCache } from '../../config/env.js';
import { resetJwtKeyCache, signAccessToken, verifyAccessToken } from '../jwt.js';

function writeKeyPair(dir: string, prefix: string) {
  const pair = crypto.generateKeyPairSync('ed25519', {
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    publicKeyEncoding: { type: 'spki', format: 'pem' },
  });
  const priv = path.join(dir, `${prefix}-priv.pem`);
  const pub = path.join(dir, `${prefix}-pub.pem`);
  fs.writeFileSync(priv, pair.privateKey);
  fs.writeFileSync(pub, pair.publicKey);
  return { priv, pub };
}

describe('EdDSA JWT signing, verification & key rotation fallback', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'quillion-jwt-test-'));

  before(() => {
    process.env['DATABASE_URL'] = 'postgres://user:pass@localhost:5432/test';
    process.env['JWT_ISSUER'] = 'https://quillion.lan';
    process.env['JWT_AUDIENCE'] = 'quillion-web';
  });

  after(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
    resetEnvCache();
    resetJwtKeyCache();
  });

  it('signs with EdDSA + kid and verifies claims cleanly', async () => {
    const k1 = writeKeyPair(tmpDir, 'k1');
    process.env['JWT_KID'] = 'test-kid-1';
    process.env['JWT_PRIVATE_KEY_PATH'] = k1.priv;
    process.env['JWT_PUBLIC_KEY_PATH'] = k1.pub;
    delete process.env['JWT_PREV_PUBLIC_KEY_PATH'];
    resetEnvCache();
    resetJwtKeyCache();

    const token = await signAccessToken({
      userId: '11111111-1111-4111-8111-111111111111',
      sessionId: '22222222-2222-4222-8222-222222222222',
      tenantId: '33333333-3333-4333-8333-333333333333',
      role: 'admin',
    });

    const header = decodeProtectedHeader(token);
    assert.equal(header.alg, 'EdDSA');
    assert.equal(header.kid, 'test-kid-1');

    const verified = await verifyAccessToken(token);
    assert.equal(verified.userId, '11111111-1111-4111-8111-111111111111');
    assert.equal(verified.role, 'admin');
  });

  it('verifies a token signed with the previous key via JWT_PREV_PUBLIC_KEY_PATH', async () => {
    const kOld = writeKeyPair(tmpDir, 'kold');
    const kNew = writeKeyPair(tmpDir, 'knew');

    process.env['JWT_KID'] = 'old-kid';
    process.env['JWT_PRIVATE_KEY_PATH'] = kOld.priv;
    process.env['JWT_PUBLIC_KEY_PATH'] = kOld.pub;
    delete process.env['JWT_PREV_PUBLIC_KEY_PATH'];
    resetEnvCache();
    resetJwtKeyCache();

    const oldToken = await signAccessToken({
      userId: '11111111-1111-4111-8111-111111111111',
      sessionId: '22222222-2222-4222-8222-222222222222',
      tenantId: '33333333-3333-4333-8333-333333333333',
      role: 'user',
    });

    // Rotate active key without previous fallback -> must fail
    process.env['JWT_KID'] = 'new-kid';
    process.env['JWT_PRIVATE_KEY_PATH'] = kNew.priv;
    process.env['JWT_PUBLIC_KEY_PATH'] = kNew.pub;
    delete process.env['JWT_PREV_PUBLIC_KEY_PATH'];
    resetEnvCache();
    resetJwtKeyCache();

    await assert.rejects(() => verifyAccessToken(oldToken));

    // Enable previous public key fallback -> must succeed
    process.env['JWT_PREV_PUBLIC_KEY_PATH'] = kOld.pub;
    resetEnvCache();
    resetJwtKeyCache();

    const verified = await verifyAccessToken(oldToken);
    assert.equal(verified.userId, '11111111-1111-4111-8111-111111111111');
  });

  it('rejects malformed tokens with TOKEN_INVALID', async () => {
    await assert.rejects(() => verifyAccessToken('not.a.jwt'), (err: unknown) => {
      return Boolean(err && typeof err === 'object' && 'code' in err && err.code === 'TOKEN_INVALID');
    });
  });
});
