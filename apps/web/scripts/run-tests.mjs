import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import esbuild from 'esbuild';

const here = path.dirname(fileURLToPath(import.meta.url));
const webRoot = path.resolve(here, '..');
const entry = path.join(webRoot, 'src/app/core/safe-markdown.pipe.spec.ts');
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'quillion-web-test-'));
const outfile = path.join(tmpDir, 'safe-markdown.pipe.spec.mjs');

try {
  await esbuild.build({
    entryPoints: [entry],
    outfile,
    bundle: true,
    platform: 'node',
    format: 'esm',
    packages: 'external',
    target: 'node22',
    // Keep Angular decorators out of runtime evaluation when testing pure pipe logic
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

  execFileSync(process.execPath, ['--test', outfile], { stdio: 'inherit' });
} finally {
  fs.rmSync(tmpDir, { recursive: true, force: true });
}
