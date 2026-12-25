import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { decryptSecret, detectFileExtension, encryptSecret, validateMagicBytes } from '../crypto.js';

describe('crypto & file validation helpers', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'quillion-crypto-test-'));
  const keyPath = path.join(tmpDir, 'master.key');

  before(() => {
    process.env['DATABASE_URL'] = 'postgres://user:pass@localhost:5432/test';
    process.env['MASTER_KEY_PATH'] = keyPath;
    fs.writeFileSync(keyPath, crypto.randomBytes(32).toString('base64'));
  });

  after(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('encrypts and decrypts secrets with AES-256-GCM', () => {
    const cipher = encryptSecret('sk-local-secret-123');
    assert.notEqual(cipher, 'sk-local-secret-123');
    assert.equal(cipher.split('.').length, 3);
    assert.equal(decryptSecret(cipher), 'sk-local-secret-123');
  });

  it('rejects tampered ciphertext', () => {
    const parts = encryptSecret('hello').split('.');
    const badData = Buffer.from('tampered').toString('base64');
    assert.throws(() => decryptSecret(`${parts[0]}.${parts[1]}.${badData}`));
  });

  it('detects allowed file extensions and rejects disallowed ones', () => {
    assert.equal(detectFileExtension('Report.PDF'), 'pdf');
    assert.equal(detectFileExtension('spec.docx'), 'docx');
    assert.equal(detectFileExtension('deck.pptx'), 'pptx');
    assert.equal(detectFileExtension('sheet.xlsx'), 'xlsx');
    assert.equal(detectFileExtension('table.csv'), 'csv');
    assert.equal(detectFileExtension('page.html'), 'html');
    assert.equal(detectFileExtension('page.htm'), 'html');
    assert.equal(detectFileExtension('notes.md'), 'md');
    assert.equal(detectFileExtension('guide.markdown'), 'md');
    assert.equal(detectFileExtension('readme.txt'), 'txt');
    assert.equal(detectFileExtension('payload.exe'), null);
    assert.equal(detectFileExtension('script.js'), null);
  });

  it('validates PDF, DOCX, and text magic bytes accurately', () => {
    assert.equal(validateMagicBytes('pdf', Buffer.from('%PDF-1.7\n')), true);
    assert.equal(validateMagicBytes('pdf', Buffer.from('not a pdf')), false);
    assert.equal(validateMagicBytes('docx', Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x14])), true);
    assert.equal(validateMagicBytes('pptx', Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x14])), true);
    assert.equal(validateMagicBytes('xlsx', Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x14])), true);
    assert.equal(validateMagicBytes('docx', Buffer.from('fake docx')), false);
    assert.equal(validateMagicBytes('txt', Buffer.from('clean plain text')), true);
    assert.equal(validateMagicBytes('csv', Buffer.from('a,b\n1,2')), true);
    assert.equal(validateMagicBytes('html', Buffer.from('<h1>Hi</h1>')), true);
    assert.equal(validateMagicBytes('md', Buffer.from([0x68, 0x69, 0x00, 0x62])), false);
  });
});
