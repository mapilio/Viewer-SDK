// Compares the declarations the build emitted with the recorded public API,
// etc/viewer.api.d.ts, so that a change of the API is always a visible edit.
// The record holds every declaration file reachable from an entry or a locale module, in path order.
//
//   node scripts/check-api.mjs            compare (after `npm run build`)
//   node scripts/check-api.mjs --update   rewrite the record

import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const RECORD = 'etc/viewer.api.d.ts';

const lines = (text) => text.replace(/\r\n?/g, '\n').split('\n').map((line) => line.trimEnd());

/** The declaration files in the given folders under `types` and everything they refer to: path -> text. */
export function reachable(types, folders) {
  const list = (dir) => (existsSync(dir) ? readdirSync(dir) : []).filter((file) => file.endsWith('.d.ts')).map((file) => join(dir, file));
  const queue = folders.flatMap((folder) => list(join(types, folder)));
  const files = new Map();
  for (const path of queue) {
    if (files.has(path)) continue;
    const text = readFileSync(path, 'utf8');
    files.set(path, lines(text).join('\n').trim());
    for (const [, specifier] of text.matchAll(/(?:from|import)\s*\(?\s*['"](\.{1,2}\/[^'"]+)['"]/g)) {
      const target = resolve(dirname(path), specifier.replace(/\.js$/, '.d.ts'));
      if (!existsSync(target)) throw new Error(`${relative(types, path)} refers to ${specifier}, which has no declaration file`);
      queue.push(target);
    }
  }
  return files;
}

/** All declaration files under `types` that an entry or a locale module reaches, as one text. */
export function snapshot(types) {
  return [...reachable(types, ['entries', 'locales'])]
    .map(([path, text]) => [relative(types, path).split('\\').join('/'), text])
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([name, text]) => `// ---- ${name} ----\n\n${text}\n`)
    .join('\n');
}

/** Describes the first place where two snapshots differ, or returns null. */
export function difference(recorded, emitted, count = 8) {
  const a = lines(recorded.trim());
  const b = lines(emitted.trim());
  let at = 0;
  while (at < a.length && at < b.length && a[at] === b[at]) at++;
  if (at === a.length && at === b.length) return null;
  const file = b.slice(0, at + 1).findLast((line) => line.startsWith('// ---- '))?.slice(8, -5) ?? '';
  // Skip the common end, so that an inserted line is not shown against everything after it.
  let end = 0;
  while (end < Math.min(a.length, b.length) - at && a[a.length - 1 - end] === b[b.length - 1 - end]) end++;
  const show = (sign, all) => {
    const changed = all.slice(at, all.length - end);
    return [...changed.slice(0, count).map((line) => `${sign} ${line}`), ...(changed.length > count ? [`${sign} ... ${changed.length - count} more`] : [])];
  };
  return [`line ${at + 1}${file && `, in ${file}`}`, ...show('-', a), ...show('+', b)].join('\n');
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  let emitted;
  try {
    emitted = snapshot(join(ROOT, 'dist/types'));
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
  if (!emitted) {
    console.error('dist/types has no entries. Run `npm run build` first.');
    process.exit(1);
  }
  const path = join(ROOT, RECORD);
  if (process.argv.includes('--update')) {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, emitted);
    console.log(`Wrote ${RECORD}.`);
  } else {
    const found = difference(existsSync(path) ? readFileSync(path, 'utf8') : '', emitted);
    if (found) {
      console.error(`The public API differs from ${RECORD} (- recorded, + emitted), first at ${found}`);
      console.error('\nIf the change is intended, run `npm run check-api -- --update` and commit the file.');
      process.exit(1);
    }
    console.log(`The public API equals ${RECORD}.`);
  }
}
