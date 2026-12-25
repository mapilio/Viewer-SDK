import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const read = (name: string): string => readFileSync(fileURLToPath(new URL(`../../../src/embed/page/${name}`, import.meta.url)), 'utf8');

const headers: Record<string, string> = JSON.parse(read('index.html.headers'));
const policy = new Map(headers['Content-Security-Policy']!.split('; ').map((rule) => [rule.split(' ')[0]!, rule.split(' ').slice(1)]));

test('the page allows its own script and the hosts of the provider, and everybody to frame it', () => {
  assert.deepEqual(policy.get('default-src'), ["'none'"]);
  assert.deepEqual(policy.get('script-src'), ["'self'"]);
  assert.deepEqual(policy.get('style-src'), ["'self'"]);
  assert.deepEqual(policy.get('base-uri'), ["'none'"]);
  assert.deepEqual(policy.get('form-action'), ["'none'"]);
  assert.equal(policy.has('frame-ancestors'), false);
  assert.equal('X-Frame-Options' in headers, false);
  assert.equal(headers['Cross-Origin-Embedder-Policy'], 'require-corp');
  assert.equal(headers['Cross-Origin-Resource-Policy'], 'cross-origin');
  const hosts = ['cdn', 'geo', 'end'].map((name) => `https://${name}.mapilio.com`);
  assert.deepEqual(policy.get('connect-src'), hosts);
  assert.deepEqual(policy.get('img-src'), hosts.slice(0, 1));
});

const next: { source: string; headers: { key: string; value: string }[] }[] = JSON.parse(read('next-headers.json'));

test('the files for the web servers say the same', () => {
  assert.deepEqual(Object.fromEntries(next[0]!.headers.map(({ key, value }) => [key, value])), headers);
  const blocks = read('nginx.conf').split(/^location /m).slice(1);
  const lines = blocks.map((block) => Object.fromEntries([...block.matchAll(/add_header (\S+) "([^"]*)"/g)].map(([, key, value]) => [key, value])));
  assert.deepEqual(lines[0], headers);
  assert.deepEqual(lines[1], {});
  assert.match(blocks[1]!, /^= \/embed\/v1\/index\.html \{\s*return 301 \/embed\/v1\/\$is_args\$args;/);
  assert.deepEqual(lines[2], Object.fromEntries(next[1]!.headers.map(({ key, value }) => [key, value])));
});

test('Next has a rule for every address of the page, and for the script as it is found from there', () => {
  const [page, script] = next.map(({ source }) => new RegExp(`^${source.replace(/:\w+(?=\()/g, '')}$`)) as [RegExp, RegExp];
  const [, src] = /<script src="([^"]*)"/.exec(read('index.html'))!;
  for (const path of ['/embed/v1', '/embed/v1/', '/embed/v1/index.html']) {
    assert.match(path, page);
    const found = new URL(src!.replace('embed.js', 'embed-AB12CD34.js'), `https://frame.example.invalid${path}?image=1`).pathname;
    assert.equal(found, '/embed/v1/embed-AB12CD34.js');
    assert.match(found, script);
  }
  for (const path of ['/embed', '/embed/v10', '/embed/v1/other.html', '/embed/v1/embed-AB12CD34.js']) assert.doesNotMatch(path, page);
  assert.deepEqual(JSON.parse(read('next-rewrites.json')), [{ source: '/embed/v1', destination: '/embed/v1/index.html' }]);
});
