import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createSend, Shared } from '../../../src/data/request.ts';
import { isViewerError } from '../../../src/shared/errors.ts';
import type { ErrorCode, ProviderRequestOptions } from '../../../src/types/index.ts';
import { Clock } from '../../helpers/clock.ts';

type Call = [url: string, init: RequestInit];

function sender(answer: (init: RequestInit) => Promise<Response>, options: ProviderRequestOptions = {}) {
  const calls: Call[] = [];
  const fetch = ((url: string, init: RequestInit) => {
    calls.push([url, init]);
    return answer(init);
  }) as typeof globalThis.fetch;
  const clock = new Clock({ window: { fetch } });
  return { calls, clock, send: createSend(clock.asWindow(), options) };
}

const ok = async (): Promise<Response> => new Response('{"a":1}');
const same = (body: unknown): unknown => body;
const fails = (code: ErrorCode, status?: number) => (error: unknown) => isViewerError(error) && error.code === code && error.status === status;

test('a request carries no header and no credentials unless told to', async () => {
  const { calls, clock, send } = sender(ok);
  assert.deepEqual(await send('https://a.invalid/x', 'data', {}, 'json', same), { a: 1 });
  const [url, init] = calls[0]!;
  assert.equal(url, 'https://a.invalid/x');
  assert.equal(init.credentials, 'omit');
  assert.equal(init.headers, undefined);
  assert.equal(init.priority, undefined);
  assert.equal(clock.pending.timeouts, 0);
});

test('credentials and priority are handed on', async () => {
  const { calls, send } = sender(ok, { credentials: 'include' });
  await send('https://a.invalid/x', 'data', { priority: 'low' }, 'json', same);
  assert.equal(calls[0]![1].credentials, 'include');
  assert.equal(calls[0]![1].priority, 'low');
});

test('the hook of the host may change the address, the credentials and the headers', async () => {
  const seen: string[] = [];
  const answers = [undefined, 'https://b.invalid/y', { url: 'https://c.invalid/z', credentials: 'same-origin' as const, headers: { 'x-key': '1' } }];
  const { calls, send } = sender(ok, {
    transformRequest: (url, kind) => {
      seen.push(`${kind} ${url}`);
      return answers[seen.length - 1];
    },
  });
  for (let i = 0; i < 3; i++) await send('https://a.invalid/x', i ? 'tile' : 'data', {}, 'json', same);
  assert.deepEqual(seen, ['data https://a.invalid/x', 'tile https://a.invalid/x', 'tile https://a.invalid/x']);
  assert.deepEqual(
    calls.map(([url, { credentials, headers }]) => [url, credentials, headers]),
    [
      ['https://a.invalid/x', 'omit', undefined],
      ['https://b.invalid/y', 'omit', undefined],
      ['https://c.invalid/z', 'same-origin', { 'x-key': '1' }],
    ],
  );
});

test('failures carry the codes of the library', async () => {
  const rows: [answer: () => Promise<Response>, code: ErrorCode, status?: number][] = [
    [async () => new Response('', { status: 500 }), 'provider_error', 500],
    [async () => new Response('', { status: 404 }), 'provider_error', 404],
    [async () => new Response('', { status: 429 }), 'rate_limited', 429],
    [async () => new Response('<?xml version="1.0" ?>'), 'provider_error'],
    [async () => Promise.reject(new TypeError('Failed to fetch')), 'network'],
  ];
  for (const [answer, code, status] of rows) await assert.rejects(sender(answer).send('https://a.invalid/', 'data', {}, 'json', same), fails(code, status), code);
});

test('an answer that arrived and is not what was asked for is the fault of the server', async () => {
  const { send } = sender(ok);
  await assert.rejects(send('https://a.invalid/', 'data', {}, 'json', (body: { list: number[] }) => body.list.length), (error: { cause?: unknown }) => fails('provider_error')(error) && error.cause instanceof TypeError);
  const cut = sender(async () => new Response(new ReadableStream({ start: (stream) => stream.error(new TypeError('terminated')) })));
  await assert.rejects(cut.send('https://a.invalid/', 'tile', {}, 'arrayBuffer', same), fails('network'));
});

const hang = ({ signal }: RequestInit): Promise<Response> =>
  new Promise((_, reject) => {
    signal!.addEventListener('abort', () => reject(signal!.reason));
  });

test('a request that is not answered within ten seconds times out', async () => {
  const { clock, send } = sender(hang);
  const pending = assert.rejects(send('https://a.invalid/', 'data', {}, 'json', same), fails('timeout'));
  await clock.run(9_999);
  assert.equal(clock.pending.timeouts, 1);
  await clock.run(1);
  await pending;
  assert.equal(clock.pending.timeouts, 0);
});

test('a request has timed out also where the browser ends it with an error of its own', async () => {
  const { clock, send } = sender(({ signal }) => new Promise((_, reject) => signal!.addEventListener('abort', () => reject(new DOMException('', 'AbortError')))));
  const pending = assert.rejects(send('https://a.invalid/', 'data', {}, 'json', same), fails('timeout'));
  await clock.run(10_000);
  await pending;
});

test('a caller who gives up gets aborted, before and during the request', async () => {
  const { calls, clock, send } = sender(hang);
  const controller = new AbortController();
  const pending = assert.rejects(send('https://a.invalid/', 'data', { signal: controller.signal }, 'json', same), (error: { cause?: unknown }) => fails('aborted')(error) && error.cause === 'enough');
  controller.abort('enough');
  await pending;
  await assert.rejects(send('https://a.invalid/', 'data', { signal: controller.signal }, 'json', same), fails('aborted'));
  assert.equal(calls.length, 1);
  assert.equal(clock.pending.timeouts, 0);
});

test('callers with one key share one piece of work', async () => {
  const shared = new Shared();
  let runs = 0;
  const work = async (): Promise<number> => ++runs;
  assert.deepEqual(await Promise.all([shared.join('a', undefined, work), shared.join('a', undefined, work), shared.join('b', undefined, work)]), [1, 1, 2]);
  assert.equal(await shared.join('a', undefined, work), 3);
});

test('shared work is called off when the last caller gives up', async () => {
  const shared = new Shared();
  const [one, two] = [new AbortController(), new AbortController()];
  let inner: AbortSignal | undefined;
  const work = (signal: AbortSignal): Promise<never> => {
    inner = signal;
    return new Promise((_, reject) => {
      signal.addEventListener('abort', () => reject(new Error('called off')));
    });
  };
  const first = assert.rejects(shared.join('a', one.signal, work), fails('aborted'));
  const second = assert.rejects(shared.join('a', two.signal, work), fails('aborted'));
  one.abort();
  await first;
  assert.equal(inner!.aborted, false);
  two.abort();
  await second;
  assert.equal(inner!.aborted, true);
  await assert.rejects(shared.join('a', one.signal, work), fails('aborted'));
  assert.equal(await shared.join('a', undefined, async () => 'new'), 'new');
});

test('shared work fails for every caller', async () => {
  const shared = new Shared();
  const work = (): Promise<never> => Promise.reject(new Error('no'));
  const all = await Promise.allSettled([shared.join('a', undefined, work), shared.join('a', new AbortController().signal, work)]);
  assert.deepEqual(all.map((r) => r.status), ['rejected', 'rejected']);
});

test('at the end all work is called off, and all who wait or come later are told', async () => {
  const shared = new Shared();
  const signals: AbortSignal[] = [];
  const never = (signal: AbortSignal): Promise<never> => {
    signals.push(signal);
    return new Promise(() => {});
  };
  const waiting = [shared.join('a', undefined, never), shared.join('a', new AbortController().signal, never), shared.join('b', undefined, never)];
  const told = Promise.all(waiting.map((work) => assert.rejects(work, fails('destroyed'))));
  shared.end();
  await told;
  assert.deepEqual(signals.map((signal) => signal.aborted), [true, true]);
  await assert.rejects(shared.join('a', undefined, never), fails('destroyed'));
  assert.equal(signals.length, 2);
});
