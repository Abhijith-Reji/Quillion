import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const secretsDir = path.resolve(process.cwd(), 'secrets');
const privPath = path.join(secretsDir, 'jwt-ed25519-private.pem');
const pubPath = path.join(secretsDir, 'jwt-ed25519-public.pem');
const prevPubPath = path.join(secretsDir, 'jwt-ed25519-public-prev.pem');

if (!fs.existsSync(secretsDir)) {
  throw new Error('secrets/ directory does not exist. Run `npm run gen:keys` first.');
}

if (fs.existsSync(pubPath)) {
  fs.copyFileSync(pubPath, prevPubPath);
  console.log('Backed up previous public key to secrets/jwt-ed25519-public-prev.pem');
}

const { privateKey, publicKey } = crypto.generateKeyPairSync('ed25519', {
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  publicKeyEncoding: { type: 'spki', format: 'pem' },
});

fs.writeFileSync(privPath, privateKey, { mode: 0o600 });
fs.writeFileSync(pubPath, publicKey, { mode: 0o644 });

const newKid = `quillion-${new Date().toISOString().slice(0, 10)}-${crypto.randomBytes(2).toString('hex')}`;
console.log('Rotated Ed25519 JWT keypair cleanly (master.key untouched).');
console.log(`Update .env with:\n  JWT_KID=${newKid}\n  JWT_PREV_PUBLIC_KEY_PATH=./secrets/jwt-ed25519-public-prev.pem`);
console.log('Then restart quillion-api to activate the new key with zero downtime for in-flight tokens.');
