import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export interface DesktopConfig {
  serverUrl: string;
  trustedCaPins: Record<string, string>;
}

export const DEFAULT_SERVER_URL = 'https://localhost:8443';

export interface ValidatedServerUrl {
  ok: true;
  origin: string;
  hostname: string;
}

export interface InvalidServerUrl {
  ok: false;
  error: string;
}

export function validateServerUrl(raw: string): ValidatedServerUrl | InvalidServerUrl {
  const trimmed = raw.trim();
  if (!trimmed) {
    return { ok: false, error: 'Please enter a server URL.' };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, error: 'Enter a valid URL (for example, https://quillion.lan:8443).' };
  }

  if (parsed.username || parsed.password) {
    return { ok: false, error: 'Server URL must not include embedded credentials.' };
  }

  const protocol = parsed.protocol.toLowerCase();
  const hostname = parsed.hostname.toLowerCase();
  const isLocalHttp =
    protocol === 'http:' && (hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '::1');

  if (protocol !== 'https:' && !isLocalHttp) {
    return {
      ok: false,
      error: 'Only https:// URLs are allowed (http:// is permitted only for localhost dev).',
    };
  }

  return { ok: true, origin: parsed.origin, hostname };
}

export function isSameOrigin(targetUrl: string, allowedOrigin: string): boolean {
  try {
    return new URL(targetUrl).origin === allowedOrigin;
  } catch {
    return false;
  }
}

export interface CertLike {
  data: string;
  fingerprint: string;
  issuerName: string;
  subjectName: string;
  issuerCert?: CertLike;
}

/**
 * Walks the certificate chain to find the topmost (root/issuer) CA certificate.
 * Prevents pinning short-lived leaf certificates (Caddy rotates leaves ~every 12h).
 */
export function resolveIssuerOrRootCert(leaf: CertLike): CertLike {
  let current = leaf;
  const seen = new Set<string>();
  for (let depth = 0; depth < 10; depth++) {
    const id = current.fingerprint || current.data;
    if (seen.has(id)) break;
    seen.add(id);

    const next = current.issuerCert;
    if (!next) break;
    const nextId = next.fingerprint || next.data;
    if (nextId === id) break; // Self-signed root reached
    current = next;
  }
  return current;
}

export function computePemSha256(pemOrDer: string): string {
  // Normalize PEM body if present, otherwise hash raw text deterministically
  const normalized = pemOrDer.replace(/\r\n/g, '\n').trim();
  const pemBody = normalized
    .replace(/-----BEGIN [^-]+-----/g, '')
    .replace(/-----END [^-]+-----/g, '')
    .replace(/\s+/g, '');
  const bytes =
    normalized.includes('-----BEGIN') && pemBody.length > 0
      ? Buffer.from(pemBody, 'base64')
      : Buffer.from(normalized, 'utf8');
  return crypto.createHash('sha256').update(bytes).digest('hex').toUpperCase();
}

export function formatFingerprintShort(sha256Hex: string): string {
  return sha256Hex.match(/.{1,4}/g)?.join(' ') ?? sha256Hex;
}

export function readConfigFile(filePath: string): DesktopConfig {
  try {
    if (!fs.existsSync(filePath)) {
      return { serverUrl: DEFAULT_SERVER_URL, trustedCaPins: {} };
    }
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8')) as Partial<DesktopConfig>;
    const validated = typeof parsed.serverUrl === 'string' ? validateServerUrl(parsed.serverUrl) : null;
    const trustedCaPins: Record<string, string> = {};
    if (parsed.trustedCaPins && typeof parsed.trustedCaPins === 'object') {
      for (const [host, pin] of Object.entries(parsed.trustedCaPins)) {
        if (typeof host === 'string' && typeof pin === 'string' && /^[0-9A-Fa-f]{64}$/.test(pin)) {
          trustedCaPins[host.toLowerCase()] = pin.toUpperCase();
        }
      }
    }
    return {
      serverUrl: validated?.ok ? validated.origin : DEFAULT_SERVER_URL,
      trustedCaPins,
    };
  } catch {
    return { serverUrl: DEFAULT_SERVER_URL, trustedCaPins: {} };
  }
}

export function writeConfigFile(filePath: string, config: DesktopConfig): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmpPath = `${filePath}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(config, null, 2), 'utf8');
  fs.renameSync(tmpPath, filePath);
}
