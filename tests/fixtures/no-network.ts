// Keeps a Node process off the network: from the import on, the global fetch and every TCP connection fail for any host
// but this machine. world.ts imports it as well.
//
//   node --import ./tests/fixtures/no-network.ts --test "tests/unit/**/*.test.ts"

import net from 'node:net';

const LOOPBACK = new net.BlockList();
LOOPBACK.addSubnet('127.0.0.0', 8, 'ipv4');
LOOPBACK.addAddress('::1', 'ipv6');

/** Names are not looked up: only `localhost` counts. */
function isLoopback(host: string): boolean {
  const name = host.replace(/^\[(.*)\]$/, '$1').toLowerCase();
  if (name === 'localhost') return true;
  const family = net.isIP(name);
  return family !== 0 && LOOPBACK.check(name, family === 4 ? 'ipv4' : 'ipv6');
}

function refusal(what: string): Error {
  return new Error(`${what}: tests stay off the network. Hand the code under test the fetch of a World (tests/fixtures/world.ts), or a server on localhost`);
}

const realFetch = globalThis.fetch;

const guardedFetch: typeof fetch = (input, init) => {
  const url = input instanceof Request ? input.url : String(input);
  let target: URL | null = null;
  try {
    target = new URL(url);
  } catch {
    // Not a URL. The call below says so.
  }
  if (target && (target.protocol === 'http:' || target.protocol === 'https:') && !isLoopback(target.hostname)) {
    return Promise.reject(refusal(`The real fetch was called for ${url}`));
  }
  return realFetch(input, init);
};

interface Destination {
  host: string;
  port: unknown;
}

/** Where `socket.connect` leads, or null for a pipe. The arguments are options, a path, or a port and a host. */
function destination(args: readonly unknown[]): Destination | null {
  const first: unknown = Array.isArray(args[0]) ? args[0][0] : args[0];
  if (typeof first === 'object' && first !== null) {
    const { path, host, port } = first as { path?: unknown; host?: unknown; port?: unknown };
    if (path) return null;
    return { host: typeof host === 'string' && host !== '' ? host : 'localhost', port };
  }
  if (typeof first === 'string' && !(Number(first) >= 0)) return null;
  return { host: typeof args[1] === 'string' && args[1] !== '' ? args[1] : 'localhost', port: first };
}

const realConnect = net.Socket.prototype.connect;

function guardedConnect(this: net.Socket, ...args: unknown[]): net.Socket {
  const to = destination(args);
  if (to && !isLoopback(to.host)) throw refusal(`A socket was opened to ${to.host}${to.port === undefined ? '' : `:${String(to.port)}`}`);
  return Reflect.apply(realConnect, this, args) as net.Socket;
}

globalThis.fetch = guardedFetch;
net.Socket.prototype.connect = guardedConnect as typeof realConnect;
