import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, readFileSync } from 'node:fs';

function compile(...args) {
  const { status } = spawnSync(process.execPath, ['node_modules/typescript/bin/tsc', ...args], { stdio: 'inherit' });
  assert.equal(status, 0, `tsc ${args.join(' ')}`);
}

compile('-p', '.');
// From es2022 on the lib declares Error.cause, and this compiler declares it as an Error.
compile('-p', '.', '--lib', 'es2022,dom');

// The declarations of a library that builds on the viewer have to name its types by the entries of the package.
copyFileSync('library/street.mts', 'library/street.cts');
copyFileSync('library/street.mts', 'library/street.ts');
for (const [file, declarations, resolution, module] of [
  ['street.ts', 'street.d.ts', 'node', 'esnext'],
  ['street.mts', 'street.d.mts', 'node16', 'node16'],
  ['street.cts', 'street.d.cts', 'node16', 'node16'],
]) {
  const flags = ['--declaration', '--emitDeclarationOnly', '--strict', '--target', 'es2019', '--lib', 'es2019,dom'];
  compile(...flags, '--moduleResolution', resolution, '--module', module, '--outDir', 'out', `library/${file}`);
  const text = readFileSync(`out/${declarations}`, 'utf8');
  assert.deepEqual(text.match(/@mapilio\/viewer\/dist[^"')]*/g), null, file);
}
