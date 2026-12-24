import crypto from 'node:crypto';
import fs from 'node:fs';
import { importPKCS8, importSPKI, jwtVerify, SignJWT, type KeyLike } from 'jose';
import { errors as joseErrors } from 'jose';
import { getEnv, readSecretFile } from '../config/env.js';
import { ApiError } from './errors.js';

export interface AuthContext {
  userId: string;
  sessionId: string;
  tenantId: string;
  role: 'user' | 'admin';
}

let privateKeyPromise: Promise<KeyLike> | null = null;
let publicKeyPromise: Promise<KeyLike> | null = null;
let prevPublicKeyPromise: Promise<KeyLike | null> | null = null;

function getPrivateKey(): Promise<KeyLike> {
  if (!privateKeyPromise) {
    const pem = readSecretFile(getEnv().JWT_PRIVATE_KEY_PATH);
    privateKeyPromise = importPKCS8(pem, 'EdDSA');
  }
  return privateKeyPromise;
}

function getPublicKey(): Promise<KeyLike> {
  if (!publicKeyPromise) {
    const pem = readSecretFile(getEnv().JWT_PUBLIC_KEY_PATH);
    publicKeyPromise = importSPKI(pem, 'EdDSA');
  }
  return publicKeyPromise;
}

function getPrevPublicKey(): Promise<KeyLike | null> {
  if (!prevPublicKeyPromise) {
    const prevPath = getEnv().JWT_PREV_PUBLIC_KEY_PATH;
    if (!prevPath || !fs.existsSync(prevPath)) {
      prevPublicKeyPromise = Promise.resolve(null);
    } else {
      prevPublicKeyPromise = importSPKI(readSecretFile(prevPath), 'EdDSA').catch(() => null);
    }
  }
  return prevPublicKeyPromise;
}

export function resetJwtKeyCache(): void {
  privateKeyPromise = null;
  publicKeyPromise = null;
  prevPublicKeyPromise = null;
}

export async function signAccessToken(auth: AuthContext): Promise<string> {
  const env = getEnv();
  const key = await getPrivateKey();
  return new SignJWT({
    sid: auth.sessionId,
    tid: auth.tenantId,
    role: auth.role,
  })
    .setProtectedHeader({ alg: 'EdDSA', kid: env.JWT_KID, typ: 'JWT' })
    .setSubject(auth.userId)
    .setJti(crypto.randomUUID())
    .setIssuer(env.JWT_ISSUER)
    .setAudience(env.JWT_AUDIENCE)
    .setIssuedAt()
    .setExpirationTime(`${env.JWT_ACCESS_TTL_SECONDS}s`)
    .sign(key);
}

async function verifyWithKey(token: string, key: KeyLike): Promise<AuthContext> {
  const env = getEnv();
  const { payload } = await jwtVerify(token, key, {
    algorithms: ['EdDSA'],
    issuer: env.JWT_ISSUER,
    audience: env.JWT_AUDIENCE,
  });
  const userId = typeof payload.sub === 'string' ? payload.sub : '';
  const sessionId = typeof payload['sid'] === 'string' ? payload['sid'] : '';
  const tenantId = typeof payload['tid'] === 'string' ? payload['tid'] : '';
  const role = payload['role'] === 'admin' ? 'admin' : 'user';
  if (!userId || !sessionId || !tenantId) {
    throw new ApiError(401, 'Invalid access token', 'TOKEN_INVALID');
  }
  return { userId, sessionId, tenantId, role };
}

export async function verifyAccessToken(token: string): Promise<AuthContext> {
  const primaryKey = await getPublicKey();
  try {
    return await verifyWithKey(token, primaryKey);
  } catch (err) {
    if (err instanceof ApiError) throw err;
    if (err instanceof joseErrors.JWTExpired) {
      throw new ApiError(401, 'Access token expired', 'TOKEN_EXPIRED');
    }
    // Zero-downtime rotation fallback: verify against previous public key if configured
    const prevKey = await getPrevPublicKey();
    if (prevKey) {
      try {
        return await verifyWithKey(token, prevKey);
      } catch (prevErr) {
        if (prevErr instanceof ApiError) throw prevErr;
        if (prevErr instanceof joseErrors.JWTExpired) {
          throw new ApiError(401, 'Access token expired', 'TOKEN_EXPIRED');
        }
      }
    }
    throw new ApiError(401, 'Invalid access token', 'TOKEN_INVALID');
  }
}
