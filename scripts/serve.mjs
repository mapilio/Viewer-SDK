// Static file server for examples and browser tests.
//
//   node scripts/serve.mjs [--port 5173] [--host 127.0.0.1] [--delay <ms>] [--quiet]
//
// The repository root is served as is. `--delay` adds latency to every image response, which is
// handy for watching the progressive loader work. A request can ask for its own delay with
// ?delay=<ms> and for a failure with ?fail=<status>.
//
// A TypeScript file is answered with its bundle, so a page can load the sources directly:
//   <script type="module" src="/tests/browser/pages/network.ts"></script>
// Add ?min=1 to get it minified the way the published files are.
//
// /town/geo/... and /town/images/... are answered by the invented town of the tests, so that the
// development page (/examples/dev/) needs no other server.
//
// A file named like the page plus ".headers" (JSON, header name -> value) adds response
// headers to that page, for example a Content-Security-Policy to test under.

import { createServer } from 'node:http';
import { createReadStream, existsSync, readFileSync, statSync } from 'node:fs';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.woff2': 'font/woff2',
  '.pbf': 'application/x-protobuf',
  '.mvt': 'application/vnd.mapbox-vector-tile',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
};

const IMAGE = new Set(['.jpg', '.jpeg', '.png', '.webp', '.avif']);

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) continue;
    const key = a.slice(2);
    const next = argv[i + 1];
    if (next === undefined || next.startsWith('--')) out[key] = true;
    else {
      out[key] = next;
      i++;
    }
  }
  return out;
}

function inside(base, target) {
  return target === base || target.startsWith(base + sep);
}

async function bundle(file, minified) {
  const [{ build }, { compile, shared }] = await Promise.all([import('esbuild'), import('./build.mjs')]);
  const options = { ...shared, entryPoints: [file], format: 'esm', sourcemap: 'inline', write: false, logLevel: 'silent' };
  const result = await (minified ? compile({ ...options, sourcemap: false }) : build({ ...options, minify: false, mangleProps: undefined }));
  return Buffer.from(result.outputFiles[0].contents);
}

function extraHeaders(file) {
  if (!existsSync(file + '.headers')) return {};
  try {
    return JSON.parse(readFileSync(file + '.headers', 'utf8'));
  } catch {
    return {};
  }
}

export function startServer(options = {}) {
  const port = Number(options.port ?? 5173);
  const host = options.host ?? '127.0.0.1';
  const delay = Number(options.delay ?? 0);
  const quiet = Boolean(options.quiet);

  const server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://localhost');
    let pathname;
    try {
      pathname = decodeURIComponent(url.pathname);
    } catch {
      res.writeHead(400).end('Bad request');
      return;
    }

    const town = /^\/town\/(geo|images|legacy)(\/.*)$/.exec(url.pathname);
    if (town) {
      import('../examples/dev/town.ts').then(
        ({ answerTown }) => {
          const { status, headers, body } = answerTown(town[1], town[2] + url.search);
          setTimeout(() => res.writeHead(status, headers).end(body), delay);
        },
        (error) => res.writeHead(500, { 'content-type': TYPES['.txt'] }).end(String(error?.stack ?? error)),
      );
      return;
    }

    let file = normalize(join(ROOT, pathname));
    if (!inside(ROOT, file)) {
      res.writeHead(403).end('Forbidden');
      return;
    }
    if (existsSync(file) && statSync(file).isDirectory()) file = join(file, 'index.html');
    if (!existsSync(file) || !statSync(file).isFile()) {
      res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8', 'access-control-allow-origin': '*' });
      res.end('Not found');
      return;
    }

    const ext = extname(file).toLowerCase();
    const fail = Number(url.searchParams.get('fail') ?? 0);
    const wait = Number(url.searchParams.get('delay') ?? (IMAGE.has(ext) ? delay : 0));

    const send = () => {
      if (res.destroyed) return;
      if (fail >= 400) {
        res.writeHead(fail, { 'access-control-allow-origin': '*' }).end();
        return;
      }
      const headers = { 'access-control-allow-origin': '*', 'cache-control': 'no-cache', ...extraHeaders(file) };
      if (ext === '.ts') {
        bundle(file, url.searchParams.has('min')).then(
          (code) => {
            res.writeHead(200, { ...headers, 'content-type': TYPES['.js'], 'content-length': code.length });
            res.end(req.method === 'HEAD' ? undefined : code);
          },
          (error) => {
            res.writeHead(500, { ...headers, 'content-type': TYPES['.txt'] });
            res.end(String(error?.message ?? error));
          },
        );
        return;
      }
      res.writeHead(200, { ...headers, 'content-type': TYPES[ext] ?? 'application/octet-stream', 'content-length': statSync(file).size });
      if (req.method === 'HEAD') res.end();
      else createReadStream(file).pipe(res);
    };

    if (wait > 0) setTimeout(send, wait);
    else send();
  });

  return new Promise((done, failed) => {
    server.once('error', failed);
    server.listen(port, host, () => {
      const address = server.address();
      const actual = typeof address === 'object' && address ? address.port : port;
      if (!quiet) console.log(`Serving ${ROOT} at http://${host}:${actual}/`);
      done({ server, port: actual, url: `http://${host}:${actual}` });
    });
  });
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = parseArgs(process.argv.slice(2));
  startServer(args).catch((error) => {
    console.error(error.message);
    process.exit(1);
  });
}
