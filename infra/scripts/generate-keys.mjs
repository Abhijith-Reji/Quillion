import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const secretsDir = path.resolve(process.cwd(), 'secrets');
fs.mkdirSync(secretsDir, { recursive: true });

const privPath = path.join(secretsDir, 'jwt-ed25519-private.pem');
const pubPath = path.join(secretsDir, 'jwt-ed25519-public.pem');
const masterPath = path.join(secretsDir, 'master.key');

if (!fs.existsSync(privPath) || !fs.existsSync(pubPath)) {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('ed25519', {
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    publicKeyEncoding: { type: 'spki', format: 'pem' },
  });
  fs.writeFileSync(privPath, privateKey, { mode: 0o600 });
  fs.writeFileSync(pubPath, publicKey, { mode: 0o644 });
  console.log('Generated Ed25519 JWT keypair in secrets/');
} else {
  console.log('Ed25519 JWT keypair already exists in secrets/ — skipping.');
}

if (!fs.existsSync(masterPath)) {
  const masterKey = crypto.randomBytes(32).toString('base64');
  fs.writeFileSync(masterPath, masterKey, { mode: 0o600 });
  console.log('Generated 32-byte AES-256-GCM master key in secrets/master.key');
} else {
  console.log('Master key already exists in secrets/master.key — skipping.');
}
