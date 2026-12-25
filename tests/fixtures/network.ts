// Playwright's `test` on the network of world.ts. A request for a route of the world is answered by the world, one for
// the test server goes through, and anything else is aborted and kept as a stray.
//
//   import { expect, test } from '../fixtures/network.ts';
//
//   test('...', async ({ page, network }) => {
//     network.world.behave('crop', { delay: 200 });
//   });
//
// A test fails at its end if there was a stray, unless it calls `network.expectStrays()`.

import { test as base } from '@playwright/test';
import type { Page, Request as PageRequest, Route, WebSocketRoute } from '@playwright/test';
import { World } from './world.ts';
import type { Exchange, WorldOptions, WorldRequest } from './world.ts';

export { expect } from '@playwright/test';

/** Context options for a spec that must not reach the internet: no service workers, and a proxy on a closed port. */
export const SEALED = { serviceWorkers: 'block', proxy: { server: 'http://127.0.0.1:9', bypass: '127.0.0.1, localhost' } } as const;

export interface NetworkOptions {
  /** Default: a new one. */
  world?: World;
  /** Origin of the test server. Default: the base URL of playwright.config.ts. */
  origin?: string;
}

export interface Network {
  readonly world: World;
  /** Strays included, requests to the test server left out. */
  readonly requests: readonly Readonly<WorldRequest>[];
  readonly strays: readonly Readonly<WorldRequest>[];
  /** The browser reports the end of a request a moment after the page has seen it, so wait for `quiet` first. */
  inFlight(host?: string): number;
  /** The most that were in flight at once. */
  peak(host?: string): number;
  /** Waits until no request has been under way for `idle` ms (250). Rejects after `timeout` ms (15000). */
  quiet(options?: { idle?: number; timeout?: number }): Promise<void>;
  assertNoStrays(): void;
}

/** Needs a connection, unlike `data:` and `blob:`. */
const REMOTE = /^(https?|wss?):/i;

/** Playwright lets the page read any answer without a CORS header. This one admits no page. */
const NO_ORIGIN = { 'access-control-allow-origin': 'https://no-origin.invalid' };

/** Headers the browser may add by itself, which look the same here as those set by the page. */
const BROWSER_OWN = new Set(['user-agent', 'priority', 'upgrade-insecure-requests']);

export async function mockNetwork(page: Page, options: NetworkOptions = {}): Promise<Network> {
  const world = options.world ?? new World();
  const server = new URL(options.origin ?? `http://127.0.0.1:${process.env.VIEWER_TEST_PORT ?? 5179}`).host;
  const passes = (url: string): boolean => !REMOTE.test(url) || new URL(url).host === server;

  // WebKit lists its own cache directives among the headers of a request.
  const webkit = page.context().browser()?.browserType().name() === 'webkit';
  const cacheDirective = (name: string, value: string): boolean =>
    (name === 'cache-control' && (value === 'no-cache' || value === 'max-age=0')) || (name === 'pragma' && value === 'no-cache');
  const setByPage = (headers: Record<string, string>): Record<string, string> =>
    Object.fromEntries(Object.entries(headers).filter(([name, value]) => !BROWSER_OWN.has(name) && !(webkit && cacheDirective(name, value))));

  const held = new Map<PageRequest, Exchange>();
  const hung = new WeakSet<PageRequest>();
  const moving = new Set<PageRequest>();
  const waits = new Map<ReturnType<typeof setTimeout>, () => void>();
  let stirred = Date.now();

  /** A pause that ends early when the page closes. */
  const wait = (ms: number): Promise<void> =>
    new Promise((resolve) => {
      const timer = setTimeout(() => {
        waits.delete(timer);
        resolve();
      }, ms);
      waits.set(timer, resolve);
    });

  /** A call that answers a route can fail on a page that is closing, a moment before the page says so. */
  const done = async (answered: Promise<void>): Promise<void> => {
    try {
      await answered;
    } catch (error) {
      if (!page.isClosed()) await wait(1000);
      if (!page.isClosed()) throw error;
    }
  };

  const ended = (request: PageRequest, failed: boolean): void => {
    moving.delete(request);
    stirred = Date.now();
    held.get(request)?.close(failed);
    held.delete(request);
  };

  page.on('request', (request) => {
    if (!hung.has(request)) moving.add(request);
    stirred = Date.now();
  });
  page.on('requestfinished', (request) => ended(request, false));
  page.on('requestfailed', (request) => ended(request, true));
  page.once('close', () => {
    for (const exchange of held.values()) exchange.close(true);
    held.clear();
    moving.clear();
    for (const [timer, resolve] of waits) {
      clearTimeout(timer);
      resolve();
    }
    waits.clear();
  });

  // Aborted as a failed connection: WebKit raises no error event on an image whose request ends as blocked or aborted.
  const serve = async (route: Route, request: PageRequest): Promise<void> => {
    const url = request.url();
    if (passes(url)) {
      await route.fallback();
      return;
    }
    const exchange = world.receive(request.method(), url, setByPage(request.headers()));
    const { plan } = exchange;
    if (plan.kind === 'stray') {
      await done(route.abort());
      return;
    }
    held.set(request, exchange);
    if (plan.kind === 'hang') {
      hung.add(request);
      moving.delete(request);
      // The page may have given the request up in the same moment.
      void plan.released.then(() => route.abort()).catch(() => undefined);
      return;
    }
    if (plan.delay > 0) await wait(plan.delay);
    if (exchange.request.outcome !== 'open' || page.isClosed()) return;
    exchange.sent();
    if (plan.kind === 'drop') {
      await done(route.abort());
      return;
    }
    const { status, headers, body } = plan.answer;
    await done(
      route.fulfill({
        status,
        headers: 'access-control-allow-origin' in headers ? { ...headers } : { ...headers, ...NO_ORIGIN },
        body: typeof body === 'string' ? body : Buffer.from(body),
      }),
    );
  };

  // The pages of the context that have no network of their own.
  const guard = async (route: Route, request: PageRequest): Promise<void> => {
    const url = request.url();
    if (passes(url)) {
      await route.fallback();
      return;
    }
    world.refuse(request.method(), url, 'Sent by a page that has no network of its own');
    await route.abort().catch(() => undefined);
  };

  const socket =
    (reason: string) =>
    (route: WebSocketRoute): void => {
      if (passes(route.url())) {
        route.connectToServer();
        return;
      }
      world.refuse('GET', route.url(), reason);
      route.close({ code: 1008, reason: 'Refused by the mock network' }).catch(() => undefined);
    };

  const context = page.context();
  await context.route(() => true, guard);
  await context.routeWebSocket(() => true, socket('Opened by a page that has no network of its own'));
  await page.route(() => true, serve);
  await page.routeWebSocket(() => true, socket('The viewer opens no WebSocket'));

  return {
    world,
    get requests() {
      return world.requests;
    },
    get strays() {
      return world.strays;
    },
    inFlight: (host) => world.inFlight(host),
    peak: (host) => world.peak(host),
    assertNoStrays: () => world.assertNoStrays(),
    async quiet({ idle = 250, timeout = 15_000 } = {}) {
      const called = Date.now();
      const deadline = called + timeout;
      while (moving.size > 0 || Date.now() - Math.max(stirred, called) < idle) {
        if (Date.now() >= deadline) {
          const open = [...moving].map((request) => `\n  ${request.method()} ${request.url()}`);
          throw new Error(`The network did not come to rest within ${timeout} ms${open.length ? `. Still under way:${open.join('')}` : ''}`);
        }
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
    },
  };
}

export interface TestNetwork extends Network {
  /** The test provokes strays on purpose. It then fails if there was none. */
  expectStrays(): void;
}

export interface NetworkFixtures {
  worldOptions: WorldOptions;
  network: TestNetwork;
}

/** The context options are set here, so that no project opens them again. */
export const test = base.extend<NetworkFixtures>({
  serviceWorkers: SEALED.serviceWorkers,
  proxy: SEALED.proxy,
  worldOptions: [{}, { option: true }],
  network: [
    async ({ page, baseURL, worldOptions }, use) => {
      const network = await mockNetwork(page, { world: new World(worldOptions), origin: baseURL });
      let provoked = false;
      const expectStrays = (): void => {
        provoked = true;
      };
      await use(Object.assign(network, { expectStrays }));
      if (!provoked) network.assertNoStrays();
      else if (network.strays.length === 0) throw new Error('The test said it would provoke strays, and no stray was recorded');
    },
    { auto: true },
  ],
});
