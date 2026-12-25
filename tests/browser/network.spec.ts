import type { Page, Request } from '@playwright/test';
import { apiPath, apiRateLimited } from '../fixtures/api.ts';
import type { ApiDocument, ApiNode } from '../fixtures/api.ts';
import { legacyFrames } from '../fixtures/legacy.ts';
import { expect, mockNetwork, test } from '../fixtures/network.ts';
import { pictureCode, readPixel } from '../fixtures/pictures.ts';
import type { CropBox } from '../fixtures/pictures.ts';
import { tileBytes, townTiles } from '../fixtures/tiles.ts';
import { sequence } from '../fixtures/town.ts';
import type { TownPoint } from '../fixtures/town.ts';
import { PRODUCTION_HOSTS } from '../fixtures/world.ts';
import type { World } from '../fixtures/world.ts';
import type { Failed, Fetched, Probe } from './pages/network.ts';

const PAGE = '/tests/browser/pages/network.html';
const EAST = sequence('main-east').points[0]!;
const WIDE = sequence('cross-phone-wide').points[0]!;
const SMALL = sequence('small-flat').points[0]!;
const TILE = townTiles()[0]!;
const CELL: CropBox = { x0: 960, y0: 1920, x1: 1920, y1: 2880 };

const frame = (point: TownPoint): CropBox => ({ x0: 0, y0: 0, x1: point.width, y1: point.height });
const cell = (col: number, row: number): CropBox => ({ x0: col * 960, y0: row * 960, x1: (col + 1) * 960, y1: (row + 1) * 960 });
const derivative = (world: World): string => `https://${world.hosts.images}/im/${EAST.properties.uploaded_hash}/${EAST.properties.filename}/1080`;

function ask<K extends keyof Probe>(page: Page, call: K, ...args: Parameters<Probe[K]>): Promise<Awaited<ReturnType<Probe[K]>>> {
  return page.evaluate(
    ([name, given]) => (window as unknown as { probe: Record<string, (...values: unknown[]) => unknown> }).probe[name]!(...given),
    [call, args] as [string, unknown[]],
  ) as Promise<Awaited<ReturnType<Probe[K]>>>;
}

test('a tile reaches the page with the bytes and headers of the tile endpoint', async ({ page, network }) => {
  await page.goto(PAGE);
  const url = network.world.tileUrl(TILE.z, TILE.x, TILE.y);
  expect(await ask(page, 'bytes', url)).toEqual([...tileBytes(TILE.z, TILE.x, TILE.y)]);
  expect(await ask(page, 'get', url)).toMatchObject({
    status: 200,
    headers: { 'content-type': 'application/vnd.mapbox-vector-tile', 'cache-control': 'public, max-age=14400' },
  });
  expect(network.requests.map((request) => [request.seq, request.route, request.host, request.outcome, request.status, request.headers])).toEqual([
    [1, 'tiles', 'geo.example.invalid', 'answered', 200, {}],
    [2, 'tiles', 'geo.example.invalid', 'answered', 200, {}],
  ]);
});

test('a WFS answer reaches the page as GeoJSON', async ({ page, network }) => {
  await page.goto(PAGE);
  const url = network.world.wfsUrl({ CQL_FILTER: `id=${EAST.id}` });
  const collection = (await ask(page, 'json', url)) as { features: { properties: { id: number; uploaded_hash: string } }[] };
  expect(collection.features.map((feature) => feature.properties)).toMatchObject([{ id: EAST.id, uploaded_hash: EAST.properties.uploaded_hash }]);

  const fetched = (await ask(page, 'get', url)) as Fetched;
  expect(fetched).toMatchObject({ status: 200, headers: { 'content-type': 'application/json;charset=utf-8' } });
  expect(fetched.headers['cache-control']).toBeUndefined();
  expect(network.requests.map((request) => request.route)).toEqual(['wfs', 'wfs']);
});

test('a WFS request in another spelling fails in the page', async ({ page, network }) => {
  await page.goto(PAGE);
  const spelling = 'service=WFS&version=2.0.0&request=GetFeature&typeNames=mapilio:map_points&outputFormat=application/json';
  const url = `https://${network.world.hosts.geo}/mapilio/ows?${spelling}&CQL_FILTER=id=${EAST.id}`;
  expect(await ask(page, 'get', url)).toMatchObject({ failed: 'TypeError' });
  expect(network.requests.map((request) => [request.route, request.outcome, request.status])).toEqual([['wfs', 'answered', 200]]);
});

test('an exception of the WFS reaches the page, and a request the town cannot answer is a stray', async ({ page, network }) => {
  network.expectStrays();
  await page.goto(PAGE);
  const { world } = network;
  const exception = await ask(page, 'get', world.wfsUrl({ CQL_FILTER: "sequence_uuid='left open" }));
  expect(exception).toMatchObject({ status: 200, headers: { 'content-type': 'text/xml;charset=utf-8' } });
  expect(await ask(page, 'get', world.wfsUrl({ maxFeatures: 1 }))).toMatchObject({ failed: 'TypeError' });
  expect(await ask(page, 'get', world.tileUrl(3, 2, 2))).toMatchObject({ failed: 'TypeError' });
  expect(network.requests.map((request) => [request.route, request.outcome, request.stray])).toEqual([
    ['wfs', 'answered', null],
    ['wfs', 'stray', 'The WFS of the town does not serve this request: a request has to carry CQL_FILTER or bbox'],
    ['tiles', 'stray', 'The town has no tiles below zoom 6'],
  ]);
});

test('a request sent with credentials cannot read the answer', async ({ page, network }) => {
  await page.goto(PAGE);
  const url = network.world.tileUrl(TILE.z, TILE.x, TILE.y);
  const outcome = await page.evaluate(
    (tile) =>
      fetch(tile, { credentials: 'include' }).then(
        (response) => String(response.status),
        (error: Error) => error.name,
      ),
    url,
  );
  expect(outcome).toBe('TypeError');
  expect(await ask(page, 'get', url)).toMatchObject({ status: 200 });
  expect(network.requests.map((request) => [request.route, request.outcome, request.status])).toEqual([
    ['tiles', 'answered', 200],
    ['tiles', 'answered', 200],
  ]);
});

test('a crop decodes with createImageBitmap and shows the part of the image it was cut from', async ({ page, network }) => {
  await page.goto(PAGE);
  const seen = await ask(page, 'picture', network.world.cropUrl(EAST, CELL, 480), [
    [0.5, 0.5],
    [0, 0],
  ]);
  expect([seen.width, seen.height]).toEqual([480, 480]);
  const centre = readPixel(seen.pixels[0]!)!;
  expect(centre).toMatchObject({ code: pictureCode(EAST), rendition: 'tile' });
  expect(centre.u).toBeCloseTo(1440 / 7680, 2);
  expect(centre.v).toBeCloseTo(2400 / 3840, 2);
  const corner = readPixel(seen.pixels[1]!)!;
  expect(corner.u).toBeCloseTo(960 / 7680, 2);
  expect(corner.v).toBeCloseTo(1920 / 3840, 2);

  const base = await ask(page, 'picture', network.world.cropUrl(EAST, frame(EAST), 1024), [[0.5, 0.5]]);
  expect([base.width, base.height]).toEqual([2048, 1024]);
  expect(readPixel(base.pixels[0]!)).toMatchObject({ code: pictureCode(EAST), rendition: 'base' });

  const fetched = (await ask(page, 'get', network.world.cropUrl(EAST, CELL, 480))) as Fetched;
  expect(fetched).toMatchObject({ status: 200, headers: { 'content-type': 'image/png' } });
  expect(fetched.headers['cache-control']).toBeUndefined();
  expect(network.requests.map((request) => request.route)).toEqual(['crop', 'crop', 'crop']);
});

test('the crop route answers the page 404 for an upper-case extension and 400 for a box outside the image', async ({ page, network }) => {
  await page.goto(PAGE);
  const found = network.world.cropUrl(WIDE, frame(WIDE), 756);
  expect(found).toContain('.jpg/');
  expect(await ask(page, 'get', found)).toMatchObject({ status: 200 });
  expect(await ask(page, 'get', found.replace('.jpg/', '.JPG/'))).toMatchObject({ status: 404 });
  expect(await ask(page, 'get', network.world.cropUrl(EAST, { ...CELL, x1: 9000 }, 480))).toMatchObject({ status: 400 });
  expect(await ask(page, 'element', found.replace('.jpg/', '.JPG/'))).toBe('error');
});

test('the whole file decodes as the stored image, for a loader that has nothing else left', async ({ page, network }) => {
  await page.goto(PAGE);
  const url = network.world.fileUrl(WIDE);
  expect(url.endsWith(`/ai/im/${WIDE.properties.uploaded_hash}/${WIDE.properties.filename}`)).toBe(true);
  const seen = await ask(page, 'picture', url, [
    [0.5, 0.5],
    [1, 1],
  ]);
  expect([seen.width, seen.height]).toEqual([WIDE.width, WIDE.height]);
  const centre = readPixel(seen.pixels[0]!)!;
  expect(centre).toMatchObject({ code: pictureCode(WIDE), rendition: 'fallback' });
  expect(centre.u).toBeCloseTo(0.5, 2);
  expect(centre.v).toBeCloseTo(0.5, 2);
  expect(readPixel(seen.pixels[1]!)!.u).toBeGreaterThan(0.99);
  expect(await ask(page, 'element', url)).toBe('load');
  expect(network.requests.map((request) => [request.route, request.status, request.headers])).toEqual([
    ['file', 200, {}],
    ['file', 200, {}],
  ]);
});

test('the legacy endpoint, the API and the files of its manifests answer the page', async ({ page, network }) => {
  await page.goto(PAGE);
  const { world } = network;
  const list = (await ask(page, 'json', world.legacyUrl(EAST.sequence))) as { data: { entries: { id: number }[] } };
  expect(list.data.entries.map((entry) => entry.id)).toEqual(legacyFrames(EAST.sequence).map((point) => point.id));

  const node = (await ask(page, 'json', world.apiUrl(apiPath.image(EAST.id)))) as ApiDocument<ApiNode>;
  expect(node.data.id).toBe(EAST.id);

  const base = await ask(page, 'picture', node.data.image.base, [[0.5, 0.5]]);
  expect([base.width, base.height]).toEqual([2048, 1024]);
  expect(readPixel(base.pixels[0]!)).toMatchObject({ code: pictureCode(EAST), rendition: 'base' });
  const level = node.data.image.levels[1]!;
  const corner = level.url
    .replace('{format}', node.data.image.formats[0]!)
    .replace('{col}', String(level.cols - 1))
    .replace('{row}', String(level.rows - 1));
  const tile = await ask(page, 'picture', corner, [[1, 1]]);
  expect([tile.width, tile.height]).toEqual([level.tile_width, level.tile_height]);
  expect(readPixel(tile.pixels[0]!)).toMatchObject({ code: pictureCode(EAST), rendition: 'tile' });
  expect(await ask(page, 'get', node.data.image.thumb)).toMatchObject({
    status: 200,
    headers: { 'cache-control': 'public, max-age=604800, s-maxage=31536000, immutable' },
  });

  expect(network.requests.map((request) => [request.route, request.headers])).toEqual([
    ['legacy', {}],
    ['api', {}],
    ['pyramid', {}],
    ['pyramid', {}],
    ['pyramid', {}],
  ]);
});

test('a node of the API lists every day a place was visited again and says that no more exist', async ({ page, network }) => {
  await page.goto(PAGE);
  const busy = sequence('main-east').points[12]!;
  const url = network.world.apiUrl(apiPath.image(busy.id), { include: 'alternates' });
  const node = ((await ask(page, 'json', url)) as ApiDocument<ApiNode>).data;
  expect(node.alternates?.map((group) => group.date)).toEqual(['2026-04-19', '2025-09-02', '2023-07-30', '2022-10-03']);
  expect(node.alternates_has_more).toBe(false);
});

test.describe('with an API that caps alternates at two days', () => {
  test.use({ worldOptions: { alternateGroups: 2 } });

  test('a node lists the two newest days and says that older ones exist', async ({ page, network }) => {
    await page.goto(PAGE);
    const busy = sequence('main-east').points[12]!;
    const url = network.world.apiUrl(apiPath.image(busy.id), { include: 'alternates' });
    const node = ((await ask(page, 'json', url)) as ApiDocument<ApiNode>).data;
    expect(node.alternates?.map((group) => group.date)).toEqual(['2026-04-19', '2025-09-02']);
    expect(node.alternates_has_more).toBe(true);
  });
});

test('an unknown legacy sequence is a failed request for the page', async ({ page, network }) => {
  await page.goto(PAGE);
  expect(await ask(page, 'get', network.world.legacyUrl('no-such-sequence'))).toMatchObject({ failed: 'TypeError' });
  expect(network.requests.map((request) => [request.route, request.outcome, request.status])).toEqual([['legacy', 'answered', 404]]);
});

test('a request to an unknown host is aborted and recorded, and the check for strays names it', async ({ page, network }) => {
  network.expectStrays();
  const failures: string[] = [];
  page.on('requestfailed', (request) => failures.push(request.failure()?.errorText ?? ''));
  await page.goto(PAGE);
  const urls = [
    'https://tiles.example.invalid/17/1/2.pbf',
    'https://pictures.example.invalid/a.jpg',
    `https://${network.world.hosts.images}/v3/im/extract/a/b.jpg`,
  ];
  expect(await ask(page, 'get', urls[0]!)).toMatchObject({ failed: 'TypeError' });
  expect(await ask(page, 'element', urls[1]!)).toBe('error');
  expect(await ask(page, 'get', urls[2]!)).toMatchObject({ failed: 'TypeError' });

  expect(network.strays.map((request) => [request.url, request.route, request.outcome, request.stray])).toEqual(
    urls.map((url) => [url, null, 'stray', 'The URL belongs to no route']),
  );
  expect(network.requests).toHaveLength(3);
  expect(network.peak()).toBe(0);
  await network.quiet({ idle: 50 });
  expect(failures).toHaveLength(3);
  expect(failures.join('\n')).not.toMatch(/proxy/i);
  expect(() => network.assertNoStrays()).toThrow(
    /never send:\n {2}1\. GET https:\/\/tiles\.example\.invalid\/17\/1\/2\.pbf\n {5}The URL belongs to no route\n {2}2\. /,
  );
});

test('a stray that the test did not announce fails it at its end', async ({ page, network }) => {
  test.fail();
  await page.goto(PAGE);
  expect(await ask(page, 'get', 'https://www.example.invalid/')).toMatchObject({ failed: 'TypeError' });
  expect(network.strays).toHaveLength(1);
});

test('a test that announces strays and sends none fails as well', async ({ page, network }) => {
  test.fail();
  network.expectStrays();
  await page.goto(PAGE);
  expect(await ask(page, 'get', network.world.tileUrl(TILE.z, TILE.x, TILE.y))).toMatchObject({ status: 200 });
  expect(network.strays).toHaveLength(0);
});

test('a test that never names the network is on it all the same', async ({ page }) => {
  test.fail();
  await page.goto(PAGE);
  expect(await ask(page, 'get', 'https://www.example.invalid/')).toMatchObject({ failed: 'TypeError' });
});

test('a request that gets past the routes ends at a closed proxy, though the spec seals nothing itself', async ({ page, context, network }) => {
  await page.unrouteAll({ behavior: 'wait' });
  await context.unrouteAll({ behavior: 'wait' });
  const failures: string[] = [];
  page.on('requestfailed', (request) => failures.push(`${request.url()} ${request.failure()?.errorText}`));
  await page.goto(PAGE);
  expect(await ask(page, 'get', 'https://www.example.invalid/')).toMatchObject({ failed: 'TypeError' });
  expect(failures).toHaveLength(1);
  expect(failures[0]).toMatch(/^https:\/\/www\.example\.invalid\/ .*proxy/i);
  expect(network.requests).toEqual([]);
});

test('the derivative route is refused in the browser and fails the check for strays', async ({ page, network }) => {
  network.expectStrays();
  await page.goto(PAGE);
  const url = derivative(network.world);
  expect(await ask(page, 'get', url)).toMatchObject({ failed: 'TypeError' });
  expect(await ask(page, 'element', url)).toBe('error');
  expect(network.strays.map((request) => [request.route, request.outcome])).toEqual([
    ['derivative', 'stray'],
    ['derivative', 'stray'],
  ]);
  expect(() => network.assertNoStrays()).toThrow(/does not use the derivative route/);
});

test('requests to the test server and URLs the browser answers itself stay off the record', async ({ page, baseURL, network }) => {
  await page.goto(PAGE);
  expect(await ask(page, 'get', '/package.json')).toMatchObject({ status: 200 });
  expect(await ask(page, 'get', `${baseURL}${PAGE}`)).toMatchObject({ status: 200 });
  expect(await ask(page, 'get', 'data:text/plain,inline')).toMatchObject({ status: 200, size: 6 });
  const blob = await page.evaluate(async () => {
    const url = URL.createObjectURL(new Blob(['inline']));
    return (await fetch(url)).text();
  });
  expect(blob).toBe('inline');
  expect(await ask(page, 'socket', `ws://${new URL(baseURL!).host}/live`)).toBe('closed 1006');
  await network.quiet({ idle: 50 });
  expect(network.requests).toEqual([]);
});

test('only the origin named as the test server is let through', async ({ page, baseURL, network }) => {
  const strict = await mockNetwork(page, { origin: 'http://127.0.0.1:1' });
  await expect(page.goto(PAGE)).rejects.toThrow();
  expect(strict.strays.map((request) => request.url)).toEqual([`${baseURL}${PAGE}`]);
  expect(network.requests).toEqual([]);
});

test('a header the route does not allow makes the request a stray, and one it allows goes through', async ({ page, network }) => {
  network.expectStrays();
  await page.goto(PAGE);
  const { world } = network;
  const node = world.apiUrl(apiPath.image(EAST.id));
  expect(await ask(page, 'send', world.tileUrl(TILE.z, TILE.x, TILE.y), { 'X-Requested-With': 'XMLHttpRequest' })).toMatchObject({ failed: 'TypeError' });
  expect(await ask(page, 'send', node, { 'X-Api-Key': 'key' })).toMatchObject({ failed: 'TypeError' });
  expect(await ask(page, 'send', world.wfsUrl({ CQL_FILTER: `id=${EAST.id}` }), { Authorization: 'Bearer token', Expires: '0' })).toMatchObject({ status: 200 });
  expect(await ask(page, 'send', world.legacyUrl(EAST.sequence), { 'X-Anything': 'at all' })).toMatchObject({ status: 200 });
  expect(await ask(page, 'send', node, { Accept: 'application/json', 'Accept-Language': 'tr' })).toMatchObject({ status: 200 });
  expect(network.requests.map((request) => [request.route, request.outcome, request.headers, request.stray])).toEqual([
    ['tiles', 'stray', { 'x-requested-with': 'XMLHttpRequest' }, 'The header x-requested-with needs a preflight that this route does not allow'],
    ['api', 'stray', { 'x-api-key': 'key' }, 'The header x-api-key needs a preflight that this route does not allow'],
    ['wfs', 'answered', { authorization: 'Bearer token', expires: '0' }, null],
    ['legacy', 'answered', { 'x-anything': 'at all' }, null],
    ['api', 'answered', {}, null],
  ]);
});

test.describe('with a header allowed on the API and its files', () => {
  test.use({ worldOptions: { allowHeaders: { api: ['X-Api-Key'], files: ['x-api-key'] } } });

  test('a page that adds the header on purpose is answered, and the record shows the header', async ({ page, network }) => {
    await page.goto(PAGE);
    const { world } = network;
    const node = (await ask(page, 'json', world.apiUrl(apiPath.image(EAST.id)))) as ApiDocument<ApiNode>;
    expect(await ask(page, 'send', world.apiUrl(apiPath.image(EAST.id)), { 'X-Api-Key': 'key' })).toMatchObject({ status: 200 });
    expect(await ask(page, 'send', node.data.image.thumb, { 'x-api-key': 'key' })).toMatchObject({ status: 200 });
    expect(network.requests.map((request) => [request.route, request.headers])).toEqual([
      ['api', {}],
      ['api', { 'x-api-key': 'key' }],
      ['pyramid', { 'x-api-key': 'key' }],
    ]);
  });
});

test.describe('with a world of small files', () => {
  test.use({ worldOptions: { fileWidth: 512 } });

  test('requests are recorded in the order the page sent them, each with its route', async ({ page, network }) => {
    network.expectStrays();
    await page.goto(PAGE);
    const { world } = network;
    const urls = [
      world.wfsUrl({ CQL_FILTER: `id=${EAST.id}` }),
      world.tileUrl(TILE.z, TILE.x, TILE.y),
      world.cropUrl(EAST, frame(EAST), 1024),
      world.cropUrl(EAST, CELL, 960),
      world.fileUrl(EAST),
      'https://nowhere.example.invalid/',
      world.legacyUrl(EAST.sequence),
    ];
    for (const url of urls) await ask(page, 'get', url);
    expect(network.requests.map((request) => request.url)).toEqual(urls);
    expect(network.requests.map((request) => [request.seq, request.method, request.route, request.outcome, request.status])).toEqual([
      [1, 'GET', 'wfs', 'answered', 200],
      [2, 'GET', 'tiles', 'answered', 200],
      [3, 'GET', 'crop', 'answered', 200],
      [4, 'GET', 'crop', 'answered', 200],
      [5, 'GET', 'file', 'answered', 200],
      [6, 'GET', null, 'stray', null],
      [7, 'GET', 'legacy', 'answered', 200],
    ]);
  });

  test('a file name that needs escaping is found under the spelling the browser sends', async ({ page, network }) => {
    await page.goto(PAGE);
    const { world } = network;
    const gallery = sequence('gallery').points;
    const [spaced, plus, dotted] = [gallery[1]!, gallery[2]!, gallery[3]!];
    for (const point of [spaced, plus, dotted]) {
      const file = await ask(page, 'picture', world.fileUrl(point), [[0.5, 0.5]]);
      expect([file.width, file.height]).toEqual([512, 384]);
      expect(readPixel(file.pixels[0]!)).toMatchObject({ code: pictureCode(point), rendition: 'fallback' });
      const crop = await ask(page, 'picture', world.cropUrl(point, frame(point), 750), [[0.5, 0.5]]);
      expect([crop.width, crop.height]).toEqual([1000, 750]);
      expect(readPixel(crop.pixels[0]!)).toMatchObject({ code: pictureCode(point), rendition: 'base' });
      expect(await ask(page, 'element', world.fileUrl(point))).toBe('load');
    }
    const names = network.requests.map((request) => request.url.split('/').find((part) => part.endsWith('.jpg')));
    expect([...new Set(names)]).toEqual(['Town%20Gallery%20(2).jpg', 'town%2Bgallery_0003.jpg', 'town_gallery.0004.jpg']);

    const folder = `https://${world.hosts.images}/ai/im/${plus.properties.uploaded_hash}`;
    expect(await ask(page, 'get', `${folder}/town+gallery_0003.jpg`)).toMatchObject({ status: 404 });
    expect(await ask(page, 'get', `${folder}/Town Gallery (2).jpg`)).toMatchObject({ status: 200 });
    expect(network.requests.slice(-2).map((request) => request.url)).toEqual([`${folder}/town+gallery_0003.jpg`, `${folder}/Town%20Gallery%20(2).jpg`]);

    const upright = await ask(page, 'picture', world.fileUrl(gallery[5]!), [[0.5, 0.5]]);
    expect([upright.width, upright.height]).toEqual([512, 683]);
    expect(readPixel(upright.pixels[0]!)).toMatchObject({ code: pictureCode(gallery[5]!), rendition: 'fallback' });
  });
});

test('a delay holds the answer back in the browser', async ({ page, network }) => {
  await page.goto(PAGE);
  const { world } = network;
  world.behave('tiles', { delay: 300 });
  world.behave('crop', { delay: (request) => (request.url.endsWith('/1024') ? 400 : 0) });

  const tile = (await ask(page, 'get', world.tileUrl(TILE.z, TILE.x, TILE.y))) as Fetched;
  const base = (await ask(page, 'get', world.cropUrl(EAST, frame(EAST), 1024))) as Fetched;
  const part = (await ask(page, 'get', world.cropUrl(EAST, CELL, 960))) as Fetched;
  expect([tile.status, base.status, part.status]).toEqual([200, 200, 200]);
  expect(tile.ms).toBeGreaterThan(280);
  expect(base.ms).toBeGreaterThan(380);
  expect(part.ms).toBeLessThan(base.ms);
});

test('a route fails with the status the test sets, for as many requests as it says', async ({ page, network }) => {
  await page.goto(PAGE);
  const { world } = network;
  world.behave('crop', { fail: 503, first: 2 });
  const url = world.cropUrl(EAST, CELL, 960);
  const statuses: number[] = [];
  for (let i = 0; i < 3; i++) statuses.push(((await ask(page, 'get', url)) as Fetched).status);
  expect(statuses).toEqual([503, 503, 200]);
  expect(network.requests.map((request) => request.status)).toEqual([503, 503, 200]);
});

test('a custom answer reaches the page with its status, headers and body', async ({ page, network }) => {
  await page.goto(PAGE);
  const { world } = network;
  const limited = apiRateLimited(7);
  world.behave('api', { first: 1, answer: () => ({ status: limited.status, headers: limited.headers, body: JSON.stringify(limited.body) }) });
  const url = world.apiUrl(apiPath.image(EAST.id));
  expect(await ask(page, 'get', url)).toMatchObject({ status: 429, headers: { 'retry-after': '7' } });
  expect(await ask(page, 'get', url)).toMatchObject({ status: 200 });

  world.behave('tiles', {
    answer: (request, usual) => ({ ...usual(), headers: { ...usual().headers, 'cache-control': `no-store, seq=${request.seq}` } }),
  });
  const tile = world.tileUrl(TILE.z, TILE.x, TILE.y);
  expect(await ask(page, 'get', tile)).toMatchObject({ status: 200, headers: { 'cache-control': 'no-store, seq=3' } });
  expect(await ask(page, 'bytes', tile)).toEqual([...tileBytes(TILE.z, TILE.x, TILE.y)]);
});

test('a redirect that a test scripts is not handed to the browser, which would follow it past the mock', async ({ page, context, baseURL, network }) => {
  network.expectStrays();
  const sent: string[] = [];
  context.on('request', (request) => sent.push(request.url()));
  await page.goto(PAGE);
  const { world } = network;
  const url = world.fileUrl(SMALL);
  const elsewhere = 'https://moved.example.invalid/picture.jpg';
  expect(() => world.behave('file', { fail: 302 })).toThrow(/A route cannot fail with status 302\. A redirect is not played/);

  world.behave('file', { first: 1, answer: () => ({ status: 302, headers: { location: elsewhere, 'access-control-allow-origin': '*' }, body: '' }) });
  expect(await ask(page, 'get', url)).toMatchObject({ failed: 'TypeError' });
  expect(await ask(page, 'get', url)).toMatchObject({ status: 200 });
  await network.quiet({ idle: 50 });
  expect(network.requests.map((request) => [request.route, request.outcome, request.status])).toEqual([
    ['file', 'stray', null],
    ['file', 'answered', 200],
  ]);
  expect(network.strays[0]!.stray).toMatch(/^The answer a test gave this route has status 302\. A redirect is not played/);
  expect(sent.filter((address) => !address.startsWith(baseURL!))).toEqual([url, url]);
});

test('a behaviour that throws fails the request in the page and leaves a stray, not a request that stays open', async ({ page, network }) => {
  network.expectStrays();
  await page.goto(PAGE);
  const { world } = network;
  const url = world.tileUrl(TILE.z, TILE.x, TILE.y);
  world.behave('tiles', {
    first: 1,
    answer: () => {
      throw new Error('boom');
    },
  });
  expect(await ask(page, 'get', url)).toMatchObject({ failed: 'TypeError' });
  expect(network.requests[0]).toMatchObject({ route: 'tiles', outcome: 'stray', status: null, stray: 'No answer could be worked out: boom' });
  expect(network.inFlight()).toBe(0);
  expect(await ask(page, 'get', url)).toMatchObject({ status: 200 });
  await network.quiet({ idle: 50 });
  expect(network.peak()).toBe(1);
});

test('a lost connection is a failed request for the page and no stray', async ({ page, network }) => {
  await page.goto(PAGE);
  const { world } = network;
  world.behave('file', { fail: 'network' });
  expect(await ask(page, 'get', world.fileUrl(EAST))).toMatchObject({ failed: 'TypeError' });
  expect(await ask(page, 'element', world.fileUrl(EAST))).toBe('error');
  expect(network.requests.map((request) => [request.route, request.outcome, request.status])).toEqual([
    ['file', 'dropped', null],
    ['file', 'dropped', null],
  ]);
  await network.quiet({ idle: 50 });
  expect(network.inFlight()).toBe(0);
});

test('a request that hangs stays open until the page gives it up', async ({ page, network }) => {
  await page.goto(PAGE);
  const { world } = network;
  world.behave('crop', { hang: true });
  const pending = ask(page, 'get', world.cropUrl(EAST, CELL, 960), 500);
  await expect.poll(() => network.inFlight(world.hosts.images)).toBe(1);
  expect(network.requests[0]).toMatchObject({ outcome: 'open', status: null });

  const given = (await pending) as Failed;
  expect(given.failed).toBe('AbortError');
  expect(given.ms).toBeGreaterThan(480);
  await expect.poll(() => network.requests[0]!.outcome).toBe('aborted');
  expect(network.inFlight()).toBe(0);
  expect(network.peak(world.hosts.images)).toBe(1);
  expect(world.release()).toBe(0);
});

test('a request left hanging fails in the page like a lost connection once the test lets it go', async ({ page, network }) => {
  await page.goto(PAGE);
  const { world } = network;
  const url = world.cropUrl(EAST, CELL, 960);
  world.behave('crop', { hang: true, first: 1 });
  const pending = ask(page, 'get', url);
  await expect.poll(() => network.inFlight(world.hosts.images)).toBe(1);
  expect(world.release('tiles')).toBe(0);
  expect(network.requests[0]).toMatchObject({ outcome: 'open', status: null });

  expect(world.release('crop')).toBe(1);
  expect(network.requests[0]).toMatchObject({ outcome: 'dropped', status: null, stray: null });
  expect(network.inFlight()).toBe(0);
  expect(await pending).toMatchObject({ failed: 'TypeError' });
  expect(await ask(page, 'get', url)).toMatchObject({ status: 200 });
  await network.quiet({ idle: 50 });
  expect(network.requests.map((request) => request.outcome)).toEqual(['dropped', 'answered']);
  expect(network.inFlight()).toBe(0);
  expect(network.peak(world.hosts.images)).toBe(1);
});

test('a request left hanging is over when the page loads anew', async ({ page, network }) => {
  await page.goto(PAGE);
  const { world } = network;
  const url = world.cropUrl(EAST, CELL, 960);
  world.behave('crop', { hang: true, first: 1 });
  await page.evaluate((hanging) => {
    void fetch(hanging).catch(() => undefined);
  }, url);
  await expect.poll(() => network.inFlight(world.hosts.images)).toBe(1);
  await page.waitForTimeout(200);
  expect(network.requests[0]).toMatchObject({ outcome: 'open', status: null });

  await page.reload();
  await expect.poll(() => network.requests[0]!.outcome).toBe('aborted');
  expect(network.inFlight()).toBe(0);
  expect(await ask(page, 'get', url)).toMatchObject({ status: 200 });
});

test('a request the page gives up while it is delayed is recorded as aborted', async ({ page, network }) => {
  await page.goto(PAGE);
  const { world } = network;
  world.behave('tiles', { delay: 600 });
  const url = world.tileUrl(TILE.z, TILE.x, TILE.y);
  expect(await ask(page, 'get', url, 100)).toMatchObject({ failed: 'AbortError' });
  await expect.poll(() => network.requests[0]!.outcome).toBe('aborted');
  expect(network.inFlight()).toBe(0);

  world.behave('tiles', null);
  await page.waitForTimeout(700);
  expect(await ask(page, 'get', url)).toMatchObject({ status: 200 });
  expect(network.requests.map((request) => [request.outcome, request.status])).toEqual([
    ['aborted', null],
    ['answered', 200],
  ]);
});

test('requests the page sends together are in flight together, though each is answered at once', async ({ page, network }) => {
  await page.goto(PAGE);
  const { world } = network;
  const urls = [0, 1, 2, 3, 4, 5].map((col) => world.cropUrl(EAST, cell(col, 0), 960));
  expect(await ask(page, 'pool', urls, 6)).toEqual(urls.map(() => 200));
  await network.quiet({ idle: 50 });
  expect(network.peak(world.hosts.images)).toBe(6);
  expect(network.inFlight(world.hosts.images)).toBe(0);
});

test('a page that keeps three requests going is counted at three, host by host', async ({ page, network }) => {
  await page.goto(PAGE);
  const { world } = network;
  const urls = [0, 1, 2, 3].flatMap((row) => [0, 1, 2, 3, 4, 5, 6, 7].map((col) => world.cropUrl(EAST, cell(col, row), 960)));
  expect(await ask(page, 'pool', urls, 3)).toEqual(urls.map(() => 200));
  expect(network.requests.map((request) => request.url).sort()).toEqual([...urls].sort());
  expect(network.peak(world.hosts.images)).toBe(3);
  expect(network.peak(world.hosts.geo)).toBe(0);
  expect(network.peak()).toBe(3);

  world.behave('tiles', { delay: 100 });
  await ask(page, 'pool', [world.tileUrl(TILE.z, TILE.x, TILE.y), world.wfsUrl({ CQL_FILTER: `id=${EAST.id}` })], 2);
  await network.quiet({ idle: 50 });
  expect(network.peak(world.hosts.geo)).toBe(2);
  expect(network.peak(world.hosts.images)).toBe(3);
  expect(network.inFlight()).toBe(0);
});

test('quiet waits until the last answer has arrived', async ({ page, network }) => {
  await page.goto(PAGE);
  const { world } = network;
  world.behave('crop', { delay: 300 });
  await page.waitForTimeout(300);
  await page.evaluate(
    (urls) => {
      void Promise.all(urls.map((url) => fetch(url).then((response) => response.arrayBuffer()))).then(() => {
        document.title = 'arrived';
      });
    },
    [world.cropUrl(EAST, cell(0, 0), 960), world.cropUrl(EAST, cell(1, 0), 960)],
  );
  await network.quiet({ idle: 100 });
  expect(await page.title()).toBe('arrived');
  expect(network.requests.map((request) => request.outcome)).toEqual(['answered', 'answered']);
  expect(network.inFlight()).toBe(0);
});

test('quiet does not wait for a request that is left hanging', async ({ page, network }) => {
  await page.goto(PAGE);
  const { world } = network;
  world.behave('tiles', { hang: true });
  await page.evaluate((url) => {
    void fetch(url).catch(() => undefined);
  }, world.tileUrl(TILE.z, TILE.x, TILE.y));
  await expect.poll(() => network.inFlight(world.hosts.geo)).toBe(1);
  await network.quiet({ idle: 100, timeout: 2_000 });
  expect(network.requests[0]).toMatchObject({ route: 'tiles', outcome: 'open' });
});

test('quiet gives up after its time and names what is still under way', async ({ page, network }) => {
  await page.goto(PAGE);
  const { world } = network;
  world.behave('crop', { delay: 30_000 });
  const url = world.cropUrl(EAST, CELL, 960);
  await page.evaluate((slow) => {
    void fetch(slow).catch(() => undefined);
  }, url);
  const waited = await network.quiet({ timeout: 300 }).then(
    () => null,
    (error: Error) => error.message,
  );
  expect(waited).toContain('did not come to rest within 300 ms');
  expect(waited).toContain(`GET ${url}`);
});

test.describe('with the world at the public hosts', () => {
  test.use({ worldOptions: { ...PRODUCTION_HOSTS, fileWidth: 512 } });

  test('no request of the page leaves the machine', async ({ page, baseURL, network }) => {
    network.expectStrays();
    const sent: Request[] = [];
    const failures: string[] = [];
    page.context().on('request', (request) => sent.push(request));
    page.context().on('requestfailed', (request) => failures.push(request.failure()?.errorText ?? ''));
    await page.goto(PAGE);
    const { world } = network;
    expect([world.hosts.geo, world.hosts.images, world.hosts.legacy]).toEqual(['geo.mapilio.com', 'cdn.mapilio.com', 'end.mapilio.com']);
    const node = (await ask(page, 'json', world.apiUrl(apiPath.image(EAST.id)))) as ApiDocument<ApiNode>;
    const urls = [
      world.tileUrl(TILE.z, TILE.x, TILE.y),
      world.wfsUrl({ CQL_FILTER: `id=${EAST.id}` }),
      world.cropUrl(EAST, CELL, 960),
      world.fileUrl(EAST),
      world.legacyUrl(EAST.sequence),
      world.legacyUrl('no-such-sequence'),
      node.data.image.thumb,
      node.data.image.base,
      derivative(world),
      'https://www.example.invalid/',
    ];
    for (const url of urls) await ask(page, 'get', url);
    await ask(page, 'get', '/package.json');
    await network.quiet({ idle: 100 });

    const server = new URL(baseURL!);
    const elsewhere: string[] = [];
    for (const request of sent) {
      const response = await request.response();
      const address = response ? await response.serverAddr() : null;
      if (new URL(request.url()).origin === server.origin) expect(address).toEqual({ ipAddress: '127.0.0.1', port: Number(server.port) });
      else {
        expect(address).toBeNull();
        elsewhere.push(request.url());
      }
    }
    expect(elsewhere).toEqual([world.apiUrl(apiPath.image(EAST.id)), ...urls]);
    expect(network.requests.map((request) => request.url)).toEqual(elsewhere);
    expect(sent.length).toBeGreaterThan(elsewhere.length + 2);
    expect(failures.length).toBeGreaterThanOrEqual(2);
    expect(failures.join('\n')).not.toMatch(/proxy/i);
  });
});

test('a WebSocket to another host is refused and recorded', async ({ page, network }) => {
  network.expectStrays();
  await page.goto(PAGE);
  expect(await ask(page, 'socket', 'wss://sockets.example.invalid/live')).toBe('closed 1008');
  expect(network.strays.map((request) => [request.url, request.stray])).toEqual([
    ['wss://sockets.example.invalid/live', 'The viewer opens no WebSocket'],
  ]);
  expect(() => network.assertNoStrays()).toThrow(/sockets\.example\.invalid/);
});

test('another page of the context gets the test server and nothing else', async ({ page, context, network }) => {
  network.expectStrays();
  await page.goto(PAGE);
  const tile = network.world.tileUrl(TILE.z, TILE.x, TILE.y);
  const other = await context.newPage();
  await other.goto(PAGE);
  expect(await ask(other, 'get', '/package.json')).toMatchObject({ status: 200 });
  expect(await ask(other, 'get', tile)).toMatchObject({ failed: 'TypeError' });
  expect(await ask(other, 'socket', 'wss://sockets.example.invalid/live')).toBe('closed 1008');
  expect(network.strays.map((request) => [request.url, request.route, request.stray])).toEqual([
    [tile, 'tiles', 'Sent by a page that has no network of its own'],
    ['wss://sockets.example.invalid/live', null, 'Opened by a page that has no network of its own'],
  ]);
  expect(await ask(page, 'get', tile)).toMatchObject({ status: 200 });
  expect(network.requests).toHaveLength(3);
});

test('a popup to another host is stopped and recorded', async ({ page, context, network }) => {
  network.expectStrays();
  await page.goto(PAGE);
  const [popup] = await Promise.all([
    context.waitForEvent('page'),
    page.evaluate(() => {
      window.open('https://www.example.invalid/about');
    }),
  ]);
  await expect.poll(() => network.strays.map((request) => [request.url, request.stray])).toEqual([
    ['https://www.example.invalid/about', 'Sent by a page that has no network of its own'],
  ]);
  await popup.goto(PAGE);
  expect(await ask(popup, 'get', '/package.json')).toMatchObject({ status: 200 });
  expect(() => network.assertNoStrays()).toThrow(/www\.example\.invalid\/about/);
});

test('a second page can have a network of its own', async ({ page, context, baseURL, network: first }) => {
  await page.goto(PAGE);
  const other = await context.newPage();
  const second = await mockNetwork(other, { origin: baseURL });
  await other.goto(PAGE);
  expect(await ask(page, 'get', first.world.tileUrl(TILE.z, TILE.x, TILE.y))).toMatchObject({ status: 200 });
  expect(await ask(other, 'get', second.world.wfsUrl({ CQL_FILTER: `id=${EAST.id}` }))).toMatchObject({ status: 200 });
  expect(first.requests.map((request) => request.route)).toEqual(['tiles']);
  expect(second.requests.map((request) => request.route)).toEqual(['wfs']);
  second.assertNoStrays();
});
