// Serves the examples and prints their addresses:
//
//   npm run build && npm run examples
//   node scripts/examples.mjs [--port 5180]
//
// It is the server of serve.mjs with two additions: /embed/v1/ is answered with dist/embed, the way a host of the embed
// page would do it, and a script that has only a .jsx beside it is bundled from that.

import { build } from 'esbuild';
import { existsSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startServer } from './serve.mjs';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));

const bundle = async (file) => {
  const result = await build({
    absWorkingDir: ROOT,
    entryPoints: [file],
    bundle: true,
    write: false,
    logLevel: 'silent',
    jsx: 'automatic',
    define: { 'process.env.NODE_ENV': '"development"' },
  });
  return result.outputFiles[0].contents;
};

export async function serveExamples(options = {}) {
  const { server, port, url } = await startServer({ ...options, quiet: true });
  const [serve] = server.listeners('request');
  server.removeAllListeners('request');
  server.on('request', (request, response) => {
    const { pathname } = new URL(request.url, 'http://localhost');
    request.url = request.url.replace(/^\/embed\/v1\//, '/dist/embed/');
    const script = /^\/(examples\/[\w-]+\/[\w-]+)\.js$/.exec(pathname)?.[1];
    if (!script || existsSync(join(ROOT, script + '.js')) || !existsSync(join(ROOT, script + '.jsx'))) return serve(request, response);
    bundle(script + '.jsx').then(
      (code) => response.writeHead(200, { 'content-type': 'text/javascript; charset=utf-8', 'cache-control': 'no-cache' }).end(code),
      (error) => response.writeHead(500, { 'content-type': 'text/plain; charset=utf-8' }).end(error.message),
    );
  });
  return { server, port, url };
}

export const examples = () =>
  readdirSync(join(ROOT, 'examples'), { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && entry.name !== 'dev' && existsSync(join(ROOT, 'examples', entry.name, 'index.html')))
    .map(({ name }) => name);

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (!existsSync(join(ROOT, 'dist/embed/index.html'))) {
    console.error('The examples use the built package. Run `npm run build` first.');
    process.exit(1);
  }
  const at = process.argv.indexOf('--port');
  try {
    const { url } = await serveExamples({ port: at < 0 ? 5180 : process.argv[at + 1] });
    console.log(['The examples are at', ...examples().map((name) => `  ${url}/examples/${name}/`), 'Press Ctrl+C to stop.'].join('\n'));
  } catch (error) {
    console.error(error.code === 'EADDRINUSE' ? `The port is taken. Try another one: npm run examples -- --port ${error.port + 1}` : error.message);
    process.exit(1);
  }
}
