// Keeps the source folders layered: checks every relative import under src/ against the
// table below and fails on one that points the wrong way.
//
//   node scripts/check-deps.mjs

import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const SRC = join(ROOT, 'src');

// Folder (or file) -> what it may import, besides itself. The most specific rule wins.
export const RULES = {
  types: [],
  // The keys of the string tables are the keys of the English one.
  'types/strings.ts': ['types', 'locales/en.ts'],
  shared: ['types'],
  core: ['types', 'shared'],
  nav: ['types', 'shared', 'core/math'],
  data: ['types', 'shared', 'nav'],
  overlays: ['types', 'shared', 'core/math', 'core/scene/items.ts'],
  locales: ['types'],
  ui: ['types', 'shared', 'locales'],
  viewer: ['types', 'shared', 'core', 'nav', 'data', 'overlays', 'ui', 'locales'],
  element: ['types', 'shared', 'viewer', 'embed/protocol.ts'],
  react: ['types', 'shared', 'viewer', 'embed/protocol.ts'],
  embed: ['types', 'shared', 'viewer'],
  'embed/page': ['types', 'shared', 'locales', 'viewer', 'embed'],
  'embed/protocol.ts': ['types', 'shared'],
  'embed/client.ts': ['types', 'shared', 'embed/protocol.ts'],
  map: ['types', 'shared'],
  entries: ['types', 'shared', 'core', 'nav', 'data', 'overlays', 'ui', 'locales', 'viewer', 'element', 'react', 'embed', 'map'],
};

const inside = (path, scope) => path === scope || path.startsWith(scope.endsWith('.ts') ? scope + '\0' : scope + '/');

function ruleFor(file) {
  let best = null;
  for (const scope of Object.keys(RULES)) if (inside(file, scope) && (!best || scope.length > best.length)) best = scope;
  return best;
}

/**
 * Returns the imports that break the layering, as `{ file, target, scope }`. A file in no known folder, or of
 * another kind than .ts, has no scope.
 */
export function check(files) {
  const problems = [];
  for (const [file, text] of files) {
    const scope = file.endsWith('.ts') ? ruleFor(file) : null;
    if (!scope) {
      problems.push({ file, target: null, scope: null });
      continue;
    }
    const allowed = RULES[scope];
    // Comments that begin a line may show an import as an example.
    const code = text.replace(/^[ \t]*(?:\/\/.*|\/\*[^]*?\*\/)/gm, '');
    for (const match of code.matchAll(/(?:from|import)\s*\(?\s*['"`](\.{1,2}\/[^'"`]+)['"`]/g)) {
      const target = relative(SRC, resolve(SRC, dirname(file), match[1])).split('\\').join('/');
      if (inside(target, scope)) continue;
      if (!allowed.some((a) => inside(target, a))) problems.push({ file, target, scope });
    }
  }
  return problems;
}

function sources(dir, out = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) sources(path, out);
    else if (/\.[cm]?[jt]sx?$/.test(entry.name)) out.push([relative(SRC, path).split('\\').join('/'), readFileSync(path, 'utf8')]);
  }
  return out;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const problems = check(sources(SRC));
  for (const p of problems) {
    console.error(p.scope ? `src/${p.file} must not import src/${p.target} (${p.scope} may import: ${RULES[p.scope].join(', ') || 'nothing'})` : `src/${p.file} is in no known folder or is not a .ts file`);
  }
  if (problems.length) process.exit(1);
  console.log('Imports follow the layering.');
}
