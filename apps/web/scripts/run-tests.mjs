import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import esbuild from 'esbuild';

const here = path.dirname(fileURLToPath(import.meta.url));
const webRoot = path.resolve(here, '..');
const srcRoot = path.join(webRoot, 'src');

function findSpecs(dir) {
  const results = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) results.push(...findSpecs(full));
    else if (entry.name.endsWith('.spec.ts')) results.push(full);
  }
  return results.sort();
}

const specs = findSpecs(srcRoot);
if (specs.length === 0) {
  console.log('No spec files found.');
  process.exit(0);
}

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'quillion-web-test-'));

try {
  const outfiles = [];
  for (let i = 0; i < specs.length; i++) {
    const outfile = path.join(tmpDir, `spec-${i}-${path.basename(specs[i], '.ts')}.mjs`);
    await esbuild.build({
      entryPoints: [specs[i]],
      outfile,
      bundle: true,
      platform: 'node',
      format: 'esm',
      packages: 'external',
      target: 'node22',
      tsconfigRaw: JSON.stringify({
        compilerOptions: {
          experimentalDecorators: true,
          target: 'ES2022',
          module: 'ESNext',
        },
      }),
      plugins: [
        {
          name: 'stub-angular-core',
          setup(build) {
            build.onResolve({ filter: /^@angular\/core$/ }, () => ({
              path: '@angular/core',
              namespace: 'angular-stub',
            }));
            build.onLoad({ filter: /.*/, namespace: 'angular-stub' }, () => ({
              contents: 'export function Pipe() { return (target) => target; }',
              loader: 'js',
            }));
          },
        },
      ],
    });
    outfiles.push(outfile);
  }

  execFileSync(process.execPath, ['--test', ...outfiles], { stdio: 'inherit' });
} finally {
  fs.rmSync(tmpDir, { recursive: true, force: true });
}
