// Bundles a page of these tests, minified like the published files, with a mock viewer or the default one.
//
//   await serve(page, 'tests/browser/element/pages/element.ts', { real: true });
//   await page.goto('/tests/browser/element/pages/element.html');

import { build } from 'esbuild';
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Page } from '@playwright/test';
import { shared } from '../../../scripts/build.mjs';

const ROOT = resolve(fileURLToPath(new URL('../../..', import.meta.url)));
const REAL = join(ROOT, 'src/viewer/viewer.ts');
const OWN = join(ROOT, 'tests/browser/element/viewer.ts');

export interface BundleOptions {
  real?: boolean | undefined;
  /** The folder React is installed in. Default: that of the repository. */
  react?: string | undefined;
  /** What bundlers put in the place of NODE_ENV. Default 'development'. */
  mode?: string | undefined;
}

const bundles = new Map<string, Promise<string>>();

async function bundle(entry: string, { real = false, react, mode = 'development' }: BundleOptions): Promise<string> {
  const modern = !react || existsSync(join(react, 'react-dom/client.js'));
  const result = await build({
    ...shared,
    sourcemap: false,
    write: false,
    logLevel: 'error',
    format: 'esm',
    entryPoints: [entry],
    define: { ...shared.define!, REAL_VIEWER: String(real), 'process.env.NODE_ENV': JSON.stringify(mode) },
    alias: {
      ...(!modern && { 'react-dom/client': join(ROOT, 'tests/browser/react/legacy-root.ts') }),
      ...(react && { react: join(react, 'react'), 'react-dom': join(react, 'react-dom') }),
    },
    plugins: [
      {
        name: 'viewer',
        setup(b) {
          b.onResolve({ filter: /[\\/]viewer\.ts$/ }, ({ path, resolveDir }) => (/src[\\/](element|react)$/.test(resolveDir) && resolve(resolveDir, path) === REAL ? { path: OWN } : null));
        },
      },
      ...shared.plugins!,
    ],
  });
  return result.outputFiles![0]!.text;
}

export async function serve(page: Page, entry: string, options: BundleOptions = {}): Promise<void> {
  const key = JSON.stringify([entry, options]);
  if (!bundles.has(key)) bundles.set(key, bundle(entry, options));
  const body = await bundles.get(key)!;
  await page.route(/\/bundle\.js$/, (route) => route.fulfill({ contentType: 'text/javascript', body }));
}
