import assert from 'node:assert/strict';
import dns from 'node:dns';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import tls from 'node:tls';
import '../../fixtures/no-network.ts';

const ELSEWHERE = [
  'https://geo.example.invalid/map/1/2/3',
  'http://cdn.example.invalid/ai/im/a/b.jpg',
  'https://192.0.2.1/',
  'http://192.0.2.1:8080/x?y=1',
  'https://[2001:db8::1]/',
  'https://localhost.example.invalid/',
  'https://127.0.0.1.example.invalid/',
];
const OFF = /: tests stay off the network\. Hand the code under test the fetch of a World/;

function countLookups(t: TestContext): () => number {
  const looked = t.mock.method(dns, 'lookup', () => {
    throw new Error('a host name was looked up');
  });
  return () => looked.mock.callCount();
}

function listen(): Promise<{ port: number; close: () => Promise<void> }> {
  return new Promise((resolve) => {
    const server = http.createServer((request, response) => response.end(`here: ${request.url}`));
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address() as net.AddressInfo;
      resolve({ port, close: () => new Promise((closed) => server.close(() => closed())) });
    });
  });
}

function letThrough(open: () => net.Socket): void {
  const socket = open();
  socket.on('error', () => undefined);
  socket.destroy();
}

test('the real fetch rejects for any host but this machine, before the name is looked up', async (t) => {
  const lookups = countLookups(t);
  for (const url of ELSEWHERE) {
    for (const input of [url, new URL(url), new Request(url)]) {
      await assert.rejects(
        fetch(input),
        (error: Error) => !(error instanceof TypeError) && error.message.startsWith(`The real fetch was called for ${url}: tests stay off the network.`),
        url,
      );
    }
  }
  await assert.rejects(fetch('https://geo.example.invalid/', { method: 'HEAD' }), OFF);
  assert.equal(lookups(), 0);
});

test('a socket to any host but this machine throws where it is opened', async (t) => {
  const lookups = countLookups(t);
  assert.throws(() => net.connect(443, 'geo.example.invalid'), /^Error: A socket was opened to geo\.example\.invalid:443: tests stay off the network\./);
  assert.throws(() => net.connect({ host: '192.0.2.1', port: 80 }), /A socket was opened to 192\.0\.2\.1:80: /);
  assert.throws(() => net.createConnection({ host: '2001:db8::1', port: 8080 }), /A socket was opened to 2001:db8::1:8080: /);
  assert.throws(() => net.createConnection(80, '::ffff:192.0.2.1'), OFF);
  assert.throws(() => new net.Socket().connect(80, 'www.example.invalid'), OFF);
  assert.throws(() => new net.Socket().connect({ port: 80, host: 'www.example.invalid' }), OFF);
  assert.throws(() => tls.connect({ host: 'geo.example.invalid', port: 443 }), OFF);
  assert.throws(() => tls.connect(443, 'geo.example.invalid'), OFF);
  assert.throws(() => http.get('http://api.example.invalid/api/v1/imagery/images/1'), OFF);
  assert.throws(() => https.get('https://cdn.example.invalid/ai/im/a/b.jpg'), OFF);
  assert.throws(() => https.request({ host: 'end.example.invalid', path: '/api/embed/x' }), OFF);

  const socket = new WebSocket('wss://sockets.example.invalid/live');
  await new Promise((resolve) => socket.addEventListener('close', resolve, { once: true }));
  assert.equal(socket.readyState, WebSocket.CLOSED);
  assert.equal(lookups(), 0);
});

test('a server the test starts on this machine is reached by the real fetch, by node:http and by a socket', async () => {
  const server = await listen();
  try {
    for (const host of ['127.0.0.1', 'localhost']) {
      const response = await fetch(`http://${host}:${server.port}/tile`);
      assert.equal(response.status, 200);
      assert.equal(await response.text(), 'here: /tile');
    }
    assert.equal(await (await fetch(new Request(`http://127.0.0.1:${server.port}/again`))).text(), 'here: /again');

    const body = await new Promise<string>((resolve, reject) => {
      const request = http.get({ host: '127.0.0.1', port: server.port, path: '/plain', agent: false }, (answer) => {
        let text = '';
        answer.setEncoding('utf8');
        answer.on('data', (chunk: string) => (text += chunk));
        answer.on('end', () => resolve(text));
      });
      request.on('error', reject);
    });
    assert.equal(body, 'here: /plain');

    for (const open of [() => net.connect(server.port, '127.0.0.1'), () => net.connect({ port: server.port, host: '127.0.0.1' })]) {
      const socket = open();
      await new Promise((resolve) => socket.once('connect', resolve));
      assert.equal(socket.remotePort, server.port);
      socket.destroy();
    }

    await assert.rejects(fetch(`http://[::1]:${server.port}/`), (error: Error) => error instanceof TypeError && !OFF.test(error.message));
  } finally {
    await server.close();
  }
});

test('every spelling of this machine is let through, and so are a pipe and a URL that needs no connection', async () => {
  for (const host of ['localhost', 'LOCALHOST', '127.0.0.1', '127.1.2.3', '127.255.255.254', '::1', '0:0:0:0:0:0:0:1', '::ffff:127.0.0.1']) {
    assert.doesNotThrow(() => letThrough(() => net.connect({ host, port: 9 })), host);
    assert.doesNotThrow(() => letThrough(() => net.connect(9, host)), host);
  }
  assert.doesNotThrow(() => letThrough(() => net.connect({ port: 9 })));
  assert.doesNotThrow(() => letThrough(() => net.connect(9)));
  assert.doesNotThrow(() => letThrough(() => new net.Socket().connect('9')));
  for (const host of ['128.0.0.1', '126.255.255.255', '::2', '::ffff:128.0.0.1', 'localhost.', 'local']) {
    assert.throws(() => net.connect({ host, port: 9 }), OFF, host);
  }

  const pipe = join(tmpdir(), 'no-such-pipe-of-the-viewer-tests');
  assert.doesNotThrow(() => letThrough(() => net.connect(pipe)));
  assert.doesNotThrow(() => letThrough(() => net.connect({ path: pipe })));
  assert.doesNotThrow(() => letThrough(() => net.connect({ path: pipe, host: 'www.example.invalid', port: 80 })));

  assert.equal(await (await fetch('data:text/plain,inline')).text(), 'inline');
  await assert.rejects(fetch('not a url'), TypeError);
  await assert.rejects(fetch('/tests/assets/pano/base.png'), TypeError);
});
