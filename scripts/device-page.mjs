// Builds the device page: one HTML file with everything inline that a person opens on a phone to measure what
// the engine needs to know about it (see tests/device/device.ts).
//
//   node scripts/device-page.mjs [file]      default: dist/device/index.html

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { compile, shared } from './build.mjs';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));

export async function buildDevicePage(file = resolve(ROOT, 'dist/device/index.html')) {
  const { outputFiles } = await compile({ ...shared, entryPoints: ['tests/device/device.ts'], format: 'iife', sourcemap: false, write: false });
  const code = outputFiles[0].text.trim().replace(/<\/(script)/gi, '<\\/$1');
  const page = readFileSync(resolve(ROOT, 'tests/device/index.html'), 'utf8');
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, page.replace('<!-- script -->', () => `<script>${code}</script>`));
  return file;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const file = await buildDevicePage(process.argv[2] && resolve(process.argv[2]));
  console.log(`Wrote ${file} (${(readFileSync(file).length / 1024).toFixed(0)} KiB)`);
}
