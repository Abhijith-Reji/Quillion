import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const desktopRoot = path.resolve(here, '..');
const srcHtml = path.join(desktopRoot, 'src/connect.html');
const distDir = path.join(desktopRoot, 'dist');

fs.mkdirSync(distDir, { recursive: true });
fs.copyFileSync(srcHtml, path.join(distDir, 'connect.html'));
console.log('Copied src/connect.html -> dist/connect.html');
