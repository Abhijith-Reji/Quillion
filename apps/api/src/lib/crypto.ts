import crypto from 'node:crypto';
import { getEnv, readSecretFile } from '../config/env.js';

export function sha256Hex(input: string | Buffer): string {
  return crypto.createHash('sha256').update(input).digest('hex');
}

export function generateOpaqueToken(bytes = 32): string {
  return crypto.randomBytes(bytes).toString('base64url');
}

let masterKeyCache: Buffer | null = null;

function getMasterKey(): Buffer {
  if (!masterKeyCache) {
    const raw = readSecretFile(getEnv().MASTER_KEY_PATH);
    const key = Buffer.from(raw, 'base64');
    if (key.length !== 32) {
      throw new Error('AES-256-GCM master key must decode to exactly 32 bytes');
    }
    masterKeyCache = key;
  }
  return masterKeyCache;
}

export function encryptSecret(plaintext: string): string {
  const key = getMasterKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString('base64')}.${tag.toString('base64')}.${encrypted.toString('base64')}`;
}

export function decryptSecret(payload: string): string {
  const key = getMasterKey();
  const parts = payload.split('.');
  if (parts.length !== 3) {
    throw new Error('Invalid encrypted secret format');
  }
  const [ivB64, tagB64, dataB64] = parts;
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(ivB64!, 'base64'));
  decipher.setAuthTag(Buffer.from(tagB64!, 'base64'));
  const decrypted = Buffer.concat([decipher.update(Buffer.from(dataB64!, 'base64')), decipher.final()]);
  return decrypted.toString('utf8');
}

export type AllowedFileExt = 'pdf' | 'docx' | 'txt' | 'md' | 'csv' | 'html' | 'pptx' | 'xlsx';

export function detectFileExtension(filename: string): AllowedFileExt | null {
  const lower = filename.toLowerCase();
  if (lower.endsWith('.pdf')) return 'pdf';
  if (lower.endsWith('.docx')) return 'docx';
  if (lower.endsWith('.pptx')) return 'pptx';
  if (lower.endsWith('.xlsx')) return 'xlsx';
  if (lower.endsWith('.csv')) return 'csv';
  if (lower.endsWith('.html') || lower.endsWith('.htm')) return 'html';
  if (lower.endsWith('.txt')) return 'txt';
  if (lower.endsWith('.md') || lower.endsWith('.markdown')) return 'md';
  return null;
}

export function validateMagicBytes(ext: AllowedFileExt, head: Buffer): boolean {
  if (ext === 'pdf') {
    // %PDF-
    return head.length >= 5 && head.subarray(0, 5).toString('ascii') === '%PDF-';
  }
  if (ext === 'docx' || ext === 'pptx' || ext === 'xlsx') {
    // ZIP/OOXML container local file header PK\x03\x04
    return (
      head.length >= 4 &&
      head[0] === 0x50 &&
      head[1] === 0x4b &&
      (head[2] === 0x03 || head[2] === 0x05 || head[2] === 0x07) &&
      (head[3] === 0x04 || head[3] === 0x06 || head[3] === 0x08)
    );
  }
  // TXT / MD / CSV / HTML: reject NUL bytes in the leading sample to catch disguised binaries
  const sample = head.subarray(0, Math.min(head.length, 512));
  return !sample.includes(0x00);
}
