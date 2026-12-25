import { build } from 'esbuild';
import { writeFileSync } from 'node:fs';
import { serveFolders } from '../shared/serve.mjs';

await build({
  entryPoints: ['app.jsx'],
  outfile: 'public/app.js',
  bundle: true,
  define: { 'process.env.NODE_ENV': '"development"' },
  logLevel: 'warning',
});
writeFileSync(
  'public/index.html',
  '<!DOCTYPE html><title>Street</title><div id="root"></div><script src="/app.js"></script>',
);

serveFolders({ '/': 'public' });
