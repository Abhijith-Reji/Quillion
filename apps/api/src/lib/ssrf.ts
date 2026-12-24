import { ApiError } from './errors.js';

const BLOCKED_PORTS = new Set([5432, 6379, 22, 23, 25, 3306, 27017]);

function isLinkLocalOrMetadata(hostname: string): boolean {
  const lower = hostname.toLowerCase();
  if (lower === 'metadata.google.internal' || lower === 'metadata') return true;
  if (lower.startsWith('169.254.')) return true;
  if (lower === '0.0.0.0' || lower === '[::]') return true;
  return false;
}

export function normalizeEndpointHostPort(url: URL): string {
  const defaultPort = url.protocol === 'https:' ? '443' : '80';
  return `${url.hostname.toLowerCase()}:${url.port || defaultPort}`;
}

export function validateAiEndpointUrl(rawUrl: string, allowedHosts: string[]): URL {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new ApiError(400, 'Endpoint URL is not a valid URL');
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new ApiError(400, 'Endpoint URL must use http:// or https://');
  }

  if (parsed.username || parsed.password) {
    throw new ApiError(400, 'Endpoint URL must not contain embedded credentials');
  }

  const portNum = parsed.port ? Number(parsed.port) : parsed.protocol === 'https:' ? 443 : 80;
  if (BLOCKED_PORTS.has(portNum)) {
    throw new ApiError(400, `Port ${portNum} is blocked for AI endpoints`);
  }

  if (isLinkLocalOrMetadata(parsed.hostname)) {
    throw new ApiError(400, 'Link-local and metadata endpoints are blocked');
  }

  const normalizedAllowed = new Set(allowedHosts.map((h) => h.trim().toLowerCase()).filter(Boolean));
  const hostPort = normalizeEndpointHostPort(parsed);
  if (!normalizedAllowed.has(hostPort) && !normalizedAllowed.has(parsed.hostname.toLowerCase())) {
    throw new ApiError(
      400,
      `Endpoint host "${hostPort}" is not in the server allowlist`,
    );
  }

  // Strip trailing slash for consistent path joining
  parsed.pathname = parsed.pathname.replace(/\/+$/, '');
  parsed.search = '';
  parsed.hash = '';
  return parsed;
}
