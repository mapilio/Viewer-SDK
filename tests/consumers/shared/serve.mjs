import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { extname, join } from 'node:path';

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript' };

/** Listens on a free port and prints the address, which run.mjs waits for. */
export function listen(handler) {
  const server = createServer(handler);
  server.listen(0, '127.0.0.1', () => console.log(`Listening on http://127.0.0.1:${server.address().port}`));
}

/** A key is the path of a folder on the server, with a slash at both ends. */
export function serveFolders(folders, headers = {}) {
  const paths = Object.keys(folders).sort((a, b) => b.length - a.length);
  listen(async (request, response) => {
    const { pathname } = new URL(request.url, 'http://localhost');
    const path = paths.find((prefix) => pathname.startsWith(prefix));
    try {
      const body = await readFile(join(folders[path], pathname.slice(path.length) || 'index.html'));
      response.writeHead(200, { 'content-type': TYPES[extname(pathname) || '.html'] ?? 'text/plain', ...headers });
      response.end(body);
    } catch {
      response.writeHead(404).end();
    }
  });
}
