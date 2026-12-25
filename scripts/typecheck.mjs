// Type-checks part of the tree: the given files and folders plus everything they import.
//
//   node scripts/typecheck.mjs src/core/gl tests/unit/core
//   node scripts/typecheck.mjs                 the whole project

import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const paths = process.argv.slice(2);
let project = resolve(ROOT, 'tsconfig.json');

if (paths.length) {
  const dir = resolve(ROOT, 'node_modules/.cache/typecheck');
  mkdirSync(dir, { recursive: true });
  project = resolve(dir, `${paths.join('+').replace(/[^\w.+-]+/g, '_').slice(0, 120)}.json`);
  writeFileSync(project, JSON.stringify({ extends: resolve(ROOT, 'tsconfig.json'), include: paths.map((p) => resolve(ROOT, p)) }));
}

try {
  execFileSync(process.execPath, [resolve(ROOT, 'node_modules/typescript/bin/tsc'), '-p', project, '--noEmit'], { cwd: ROOT, stdio: 'inherit' });
} catch {
  process.exit(1);
}
