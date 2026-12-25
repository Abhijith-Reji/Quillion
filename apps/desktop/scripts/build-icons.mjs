import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pngToIco from 'png-to-ico';
import sharp from 'sharp';

const here = path.dirname(fileURLToPath(import.meta.url));
const desktopRoot = path.resolve(here, '..');
const svgPath = path.resolve(desktopRoot, '../web/public/assets/brand/quillion-app-icon.svg');
const buildDir = path.join(desktopRoot, 'build');

fs.mkdirSync(buildDir, { recursive: true });

// Strip embedded metadata if present so sharp renders reliably across platforms
const svgRaw = fs
  .readFileSync(svgPath, 'utf8')
  .replace(/<metadata>[\s\S]*?<\/metadata>/gi, '')
  .replace(/\s+xmlns:c2pa="[^"]*"/gi, '');
const svgBuf = Buffer.from(svgRaw, 'utf8');

const sizes = [16, 24, 32, 48, 64, 128, 256];
const pngBuffers = await Promise.all(
  sizes.map((size) =>
    sharp(svgBuf, { density: 512 })
      .resize(size, size, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
      .png()
      .toBuffer(),
  ),
);

const icoBuffer = await pngToIco(pngBuffers);
fs.writeFileSync(path.join(buildDir, 'icon.ico'), icoBuffer);

// Dedicated crisp tray icon (32x32)
await sharp(svgBuf, { density: 512 })
  .resize(32, 32, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
  .png()
  .toFile(path.join(buildDir, 'tray.png'));

console.log(`Generated build/icon.ico (${sizes.join(', ')}px) and build/tray.png`);
