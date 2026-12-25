import assert from 'node:assert/strict';
import dns from 'node:dns';
import net from 'node:net';
import { test } from 'node:test';
import { api, apiPath, apiRateLimited } from '../../fixtures/api.ts';
import type { ApiDocument, ApiNode } from '../../fixtures/api.ts';
import { legacy, legacyPath } from '../../fixtures/legacy.ts';
import { decodePng, pictureCode, readPixel } from '../../fixtures/pictures.ts';
import type { CropBox, PixelReading } from '../../fixtures/pictures.ts';
import { tileAt, tileBytes, townTiles } from '../../fixtures/tiles.ts';
import { TOWN, sequence } from '../../fixtures/town.ts';
import type { TownPoint, TownSequenceName } from '../../fixtures/town.ts';
import { PRODUCTION_HOSTS, World, cropName } from '../../fixtures/world.ts';
import type { WorldAnswer } from '../../fixtures/world.ts';

const first = (name: TownSequenceName): TownPoint => sequence(name).points[0]!;
const frame = (point: TownPoint): CropBox => ({ x0: 0, y0: 0, x1: point.width, y1: point.height });

const EAST = first('main-east');
const PHONE = first('cross-phone');
const WIDE = first('cross-phone-wide');
const SMALL = first('small-flat');
const CELL: CropBox = { x0: 960, y0: 1920, x1: 1920, y1: 2880 };
const TILE = townTiles()[0]!;
const LEVEL = 1 / 255;

const turn = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

async function settled(promise: Promise<unknown>): Promise<boolean> {
  let over = false;
  const mark = (): void => {
    over = true;
  };
  promise.then(mark, mark);
  await turn();
  await turn();
  return over;
}

function answerOf(world: World, url: string, method = 'GET'): WorldAnswer {
  const exchange = world.receive(method, url);
  exchange.close();
  if (exchange.plan.kind !== 'answer') throw new Error(`${method} ${url} is not answered: ${exchange.plan.kind}`);
  return exchange.plan.answer;
}

const bytesOf = async (response: Response): Promise<Uint8Array> => new Uint8Array(await response.arrayBuffer());
const sizeOf = (png: Uint8Array): [width: number, height: number] => [Buffer.from(png).readUInt32BE(16), Buffer.from(png).readUInt32BE(20)];

function pixel(png: Uint8Array, across = 0.5, down = 0.5): PixelReading {
  const picture = decodePng(png);
  const x = Math.min(picture.width - 1, Math.floor(across * picture.width));
  const y = Math.min(picture.height - 1, Math.floor(down * picture.height));
  const reading = readPixel(picture.data, 4 * (y * picture.width + x));
  assert.ok(reading);
  return reading;
}

function nodeOf(point: TownPoint): ApiNode {
  const answer = api<ApiDocument<ApiNode>>('GET', apiPath.image(point.id));
  assert.equal(answer.status, 200);
  return answer.body!.data;
}

const cropOf = (point: TownPoint, name: string, tail: string): string =>
  `https://cdn.example.invalid/v2/im/extract/${point.properties.uploaded_hash}/${name}/${tail}`;

test('a point tile is answered with the bytes and headers of the tile endpoint', async () => {
  const world = new World();
  assert.equal(world.tileUrl(TILE.z, TILE.x, TILE.y), `https://geo.example.invalid/map/${TILE.x}/${TILE.y}/${TILE.z}`);
  for (const { z, x, y } of townTiles()) {
    const response = await world.fetch(world.tileUrl(z, x, y));
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('content-type'), 'application/vnd.mapbox-vector-tile');
    assert.equal(response.headers.get('cache-control'), 'public, max-age=14400');
    assert.deepEqual(await bytesOf(response), tileBytes(z, x, y));
  }
  assert.deepEqual(answerOf(world, world.tileUrl(TILE.z, TILE.x, TILE.y)).headers, {
    'content-type': 'application/vnd.mapbox-vector-tile',
    'cache-control': 'public, max-age=14400',
    'access-control-allow-origin': '*',
  });
  assert.ok(world.requests.every((request) => request.route === 'tiles' && request.host === 'geo.example.invalid'));
});

test('an empty tile is answered like any other, without bytes', async () => {
  const world = new World();
  for (const url of [world.tileUrl(TILE.z, TILE.x + 9, TILE.y), world.tileUrl(6, 2, 2)]) {
    const response = await world.fetch(url);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('content-type'), 'application/vnd.mapbox-vector-tile');
    assert.equal(response.headers.get('cache-control'), 'public, max-age=14400');
    assert.equal((await bytesOf(response)).length, 0);
  }
  world.assertNoStrays();
});

test('a tile below zoom 6 is a stray, because the town has none', async () => {
  const world = new World();
  const home = tileAt(TOWN.origin, 5);
  const urls = [world.tileUrl(5, home.x, home.y), world.tileUrl(3, 2, 2), world.tileUrl(0, 0, 0)];
  for (const url of urls) {
    await assert.rejects(world.fetch(url), /The town has no tiles below zoom 6$/);
  }
  assert.deepEqual(world.requests.map((request) => [request.route, request.outcome, request.status]), urls.map(() => ['tiles', 'stray', null]));
  assert.throws(() => world.assertNoStrays(), /The town has no tiles below zoom 6/);

  const lines = tileAt(TOWN.origin, 6);
  const response = await world.fetch(world.tileUrl(6, lines.x, lines.y));
  assert.equal(response.status, 200);
  assert.ok((await bytesOf(response)).length > 0);
});

test('a tile outside the grid of its zoom is a stray', async () => {
  const world = new World();
  const swapped = `https://geo.example.invalid/map/${TILE.z}/${TILE.x}/${TILE.y}`;
  await assert.rejects(world.fetch(world.tileUrl(3, 8, 0)), /no tile 3\/8\/0/);
  await assert.rejects(world.fetch(swapped), /the path is \/map\/\{x\}\/\{y\}\/\{z\}/);
  assert.deepEqual(world.requests.map((request) => [request.route, request.outcome]), [
    ['tiles', 'stray'],
    ['tiles', 'stray'],
  ]);
});

test('the WFS answers a request in the spelling of the SDK with features of the town', async () => {
  const world = new World();
  const url = world.wfsUrl({ CQL_FILTER: `id=${EAST.id}` });
  const spelling = 'service=WFS&version=1.0.0&request=GetFeature&typeName=mapilio%3Amap_points&outputFormat=application%2Fjson';
  assert.ok(url.startsWith(`https://geo.example.invalid/mapilio/ows?${spelling}&CQL_FILTER=`));

  const answer = answerOf(world, url);
  assert.equal(answer.status, 200);
  assert.deepEqual(answer.headers, { 'content-type': 'application/json;charset=utf-8', 'access-control-allow-origin': '*' });

  const response = await world.fetch(url);
  assert.equal(response.headers.get('content-type'), 'application/json;charset=utf-8');
  assert.equal(response.headers.get('cache-control'), null);
  const collection = await response.json();
  assert.equal(collection.features.length, 1);
  assert.deepEqual(collection.features[0].geometry.coordinates, [...EAST.lngLat]);
  assert.equal(collection.features[0].properties.uploaded_hash, EAST.properties.uploaded_hash);

  const frames = await (await world.fetch(world.wfsUrl({ CQL_FILTER: `sequence_uuid='${EAST.sequence}'`, propertyName: 'id,capture_time' }))).json();
  assert.equal(frames.features.length, sequence('main-east').points.length);
  world.assertNoStrays();
});

test('a WFS request the server turns down gets its exception, and one the fixture does not serve is a stray', async () => {
  const world = new World();
  const CQL_FILTER = `id=${EAST.id}`;
  const turnedDown = [
    world.wfsUrl({ CQL_FILTER, propertyName: 'id,altitude' }),
    world.wfsUrl({ CQL_FILTER: "sequence_uuid='left open" }),
    world.wfsUrl({ CQL_FILTER, bbox: '0,0,1,1' }),
  ];
  for (const url of turnedDown) {
    const response = await world.fetch(url);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('content-type'), 'text/xml;charset=utf-8');
    assert.match(await response.text(), /<ServiceExceptionReport/);
  }
  world.assertNoStrays();

  const unserved: [url: string, reason: RegExp][] = [
    [world.wfsUrl({ maxFeatures: 1 }), /: The WFS of the town does not serve this request: a request has to carry CQL_FILTER or bbox$/],
    [world.wfsUrl({ CQL_FILTER: 'heading > 10' }), /does not serve this request: CQL_FILTER has to be one of id=N, /],
    [world.wfsUrl({ CQL_FILTER, typeName: 'mapilio:features' }), /does not serve this request: the only layer is mapilio:map_points$/],
    [world.wfsUrl({ featureID: 'map_points.1' }), /does not serve this request: the parameter featureid is not one the fixture knows$/],
    [world.wfsUrl({ CQL_FILTER, srsName: 'EPSG:3857' }), /does not serve this request: srsName has to be EPSG:4326/],
    [world.wfsUrl({ CQL_FILTER, _: 1700000000000 }), /does not serve this request: the parameter _ is not one the fixture knows$/],
  ];
  for (const [url, reason] of unserved) await assert.rejects(world.fetch(url), reason);
  assert.deepEqual(
    world.requests.slice(turnedDown.length).map((request) => [request.route, request.outcome, request.status]),
    unserved.map(() => ['wfs', 'stray', null]),
  );
  assert.equal(world.strays.length, unserved.length);
  assert.throws(() => world.assertNoStrays(), /\n {5}The WFS of the town does not serve this request: a request has to carry CQL_FILTER or bbox\n/);

  world.behave('wfs', { fail: 503 });
  await assert.rejects(world.fetch(world.wfsUrl({ maxFeatures: 1 })), /does not serve this request/);
  assert.equal((await world.fetch(world.wfsUrl({ CQL_FILTER }))).status, 503);
});

test('the WFS gives a feature another id on every request', async () => {
  const world = new World();
  const url = world.wfsUrl({ CQL_FILTER: `id=${EAST.id}` });
  const ids = new Set<string>();
  for (let i = 0; i < 3; i++) ids.add((await (await world.fetch(url)).json()).features[0].id);
  assert.equal(ids.size, 3);
});

test('a WFS request in another spelling is answered, but no page can read the answer', async () => {
  const world = new World();
  const spelling = 'service=WFS&version=2.0.0&request=GetFeature&typeNames=mapilio:map_points&outputFormat=application/json';
  const url = `https://geo.example.invalid/mapilio/ows?${spelling}&CQL_FILTER=id=${EAST.id}`;
  const answer = answerOf(world, url);
  assert.equal(answer.status, 200);
  assert.deepEqual(Object.keys(answer.headers), ['content-type']);
  assert.equal(JSON.parse(answer.body as string).features.length, 1);

  await assert.rejects(world.fetch(url), (error: Error) => error instanceof TypeError && /lets no other origin read it/.test(error.message));
  assert.deepEqual(world.requests.map((request) => [request.route, request.outcome, request.status, request.stray]), [
    ['wfs', 'answered', 200, null],
    ['wfs', 'answered', 200, null],
  ]);
});

test('the crop route cuts the box named as x_max, y_max, x_min, y_min and scales it to the height', async () => {
  const world = new World();
  const box = { x0: 960, y0: 1920, x1: 2880, y1: 2880 };
  const url = world.cropUrl(EAST, box, 480);
  assert.equal(url, cropOf(EAST, EAST.properties.filename, '2880/2880/960/1920/480'));

  const response = await world.fetch(url);
  assert.equal(response.status, 200);
  const png = await bytesOf(response);
  assert.deepEqual(sizeOf(png), [960, 480]);
  const centre = pixel(png);
  assert.equal(centre.code, pictureCode(EAST));
  assert.ok(Math.abs(centre.u - 1920 / 7680) <= LEVEL);
  assert.ok(Math.abs(centre.v - 2400 / 3840) <= LEVEL);
  const corner = pixel(png, 0, 0);
  assert.ok(Math.abs(corner.u - 960 / 7680) <= LEVEL);
  assert.ok(Math.abs(corner.v - 1920 / 3840) <= LEVEL);

  const other = first('main-west');
  const far = pixel(await bytesOf(await world.fetch(world.cropUrl(other, { x0: 4704, y0: 2016, x1: 5376, y1: 2688 }, 672))), 1, 1);
  assert.equal(far.code, pictureCode(other));
  assert.ok(far.u > 1 - 2 * LEVEL && far.v > 1 - 2 * LEVEL);
});

test('a crop says in its colours whether it is the base, a tile or the poster', async () => {
  const world = new World();
  const rendition = async (point: TownPoint, box: CropBox, height: number): Promise<string> =>
    pixel(await bytesOf(await world.fetch(world.cropUrl(point, box, height)))).rendition;

  assert.equal(await rendition(EAST, frame(EAST), 1024), 'base');
  assert.equal(await rendition(SMALL, frame(SMALL), SMALL.height), 'base');
  assert.equal(await rendition(EAST, CELL, 960), 'tile');
  assert.equal(await rendition(PHONE, { x0: 3000, y0: 1504, x1: 4000, y1: 2256 }, 752), 'tile');
  assert.equal(await rendition(EAST, { x0: 1920, y0: 0, x1: 5760, y1: 3840 }, 512), 'placeholder');
  assert.equal(await rendition(PHONE, frame(PHONE), 512), 'placeholder');
});

test('the crop route answers 400 for a box that is not in the image and 500 for a height it cannot read', () => {
  const world = new World();
  const name = EAST.properties.filename;
  const outside = ['7681/3840/0/0/1024', '7680/3841/0/0/1024', '0/0/7680/3840/1024', '960/960/960/0/512', 'wide/3840/0/0/512', '7680/3840/-1/0/512'];
  for (const tail of outside) {
    const answer = answerOf(world, cropOf(EAST, name, tail));
    assert.equal(answer.status, 400, tail);
    assert.deepEqual(answer.headers, { 'content-type': 'text/html; charset=utf-8', 'access-control-allow-origin': '*' });
  }
  for (const tail of ['7680/3840/0/0/0', '7680/3840/0/0/tall', '7680/3840/0/0/1.5']) {
    const answer = answerOf(world, cropOf(EAST, name, tail));
    assert.equal(answer.status, 500, tail);
    assert.deepEqual(answer.headers, { 'content-type': 'image/jpeg; charset=utf-8', 'access-control-allow-origin': '*' });
  }
  assert.ok(world.requests.every((request) => request.route === 'crop' && request.stray === null));
});

test('the crop route does not find a file asked for with its extension in upper case', async () => {
  const world = new World();
  const stored = WIDE.properties.filename;
  assert.ok(stored.endsWith('.JPG'));
  assert.equal(cropName(stored), `${stored.slice(0, -4)}.jpg`);
  assert.equal(cropName(PHONE.properties.filename), PHONE.properties.filename);
  assert.equal(cropName('no extension'), 'no extension');

  const url = world.cropUrl(WIDE, frame(WIDE), 756);
  assert.equal(url, cropOf(WIDE, cropName(stored), '4032/3024/0/0/756'));
  const found = await world.fetch(url);
  assert.equal(found.status, 200);
  assert.deepEqual(sizeOf(await bytesOf(found)), [1008, 756]);

  const missed = await world.fetch(cropOf(WIDE, stored, '4032/3024/0/0/756'));
  assert.equal(missed.status, 404);
  assert.equal(missed.headers.get('content-type'), 'text/html; charset=utf-8');

  const shouted = cropOf(EAST, EAST.properties.filename.replace('.jpg', '.JPG'), '7680/3840/0/0/1024');
  assert.equal((await world.fetch(shouted)).status, 404);
  assert.equal((await world.fetch(cropOf(EAST, 'another.jpg', '7680/3840/0/0/1024'))).status, 404);
});

test('the whole-file route sends the stored file under its stored name and under no other spelling', async () => {
  const world = new World();
  const { uploaded_hash: hash, filename } = WIDE.properties;
  const url = world.fileUrl(WIDE);
  assert.equal(url, `https://cdn.example.invalid/ai/im/${hash}/${filename}`);

  const response = await world.fetch(url);
  assert.equal(response.status, 200);
  const png = await bytesOf(response);
  assert.deepEqual(sizeOf(png), [WIDE.width, WIDE.height]);
  const centre = pixel(png);
  assert.equal(centre.rendition, 'fallback');
  assert.equal(centre.code, pictureCode(WIDE));
  assert.ok(Math.abs(centre.u - 0.5) <= LEVEL && Math.abs(centre.v - 0.5) <= LEVEL);

  assert.equal((await world.fetch(`https://cdn.example.invalid/ai/im/${hash}/${cropName(filename)}`)).status, 404);
  assert.equal((await world.fetch(`https://cdn.example.invalid/ai/im/${hash.slice(0, -2)}/${filename}`)).status, 404);
  assert.ok(world.requests.every((request) => request.route === 'file'));
});

test('a file name with a space, brackets, a plus sign or a second dot is found under its escaped spelling', async () => {
  const world = new World({ fileWidth: 256 });
  const gallery = sequence('gallery');
  const escaped = ['town_gallery_0001.jpg', 'Town%20Gallery%20(2).jpg', 'town%2Bgallery_0003.jpg', 'town_gallery.0004.jpg'];
  for (const [n, name] of escaped.entries()) {
    const point = gallery.points[n]!;
    assert.equal(encodeURIComponent(point.properties.filename), name);
    assert.equal(world.fileUrl(point), `https://cdn.example.invalid/ai/im/${point.properties.uploaded_hash}/${name}`);
    assert.equal(world.cropUrl(point, frame(point), 750), cropOf(point, name, '4000/3000/0/0/750'));

    const file = await world.fetch(world.fileUrl(point));
    assert.equal(file.status, 200, name);
    assert.equal(pixel(await bytesOf(file)).code, pictureCode(point));
    const crop = await world.fetch(world.cropUrl(point, frame(point), 750));
    assert.equal(crop.status, 200, name);
    const png = await bytesOf(crop);
    assert.deepEqual(sizeOf(png), [1000, 750]);
    assert.equal(pixel(png).code, pictureCode(point));
  }
  assert.equal(new Set(gallery.points.map(pictureCode)).size, gallery.points.length);
  world.assertNoStrays();
});

test('a plus sign that is not escaped finds no file, while a space and a bracket may be written either way', async () => {
  const world = new World({ fileWidth: 256 });
  const [, spaced, plus] = sequence('gallery').points as [TownPoint, TownPoint, TownPoint];
  const statuses = async (point: TownPoint, name: string): Promise<number[]> => [
    (await world.fetch(`https://cdn.example.invalid/ai/im/${point.properties.uploaded_hash}/${name}`)).status,
    (await world.fetch(cropOf(point, name, '4000/3000/0/0/750'))).status,
  ];
  assert.deepEqual(await statuses(plus, 'town%2Bgallery_0003.jpg'), [200, 200]);
  assert.deepEqual(await statuses(plus, 'town+gallery_0003.jpg'), [404, 404]);
  assert.deepEqual(await statuses(plus, 'town%20gallery_0003.jpg'), [404, 404]);
  assert.deepEqual(await statuses(plus, 'town gallery_0003.jpg'), [404, 404]);

  assert.deepEqual(await statuses(spaced, 'Town%20Gallery%20(2).jpg'), [200, 200]);
  assert.deepEqual(await statuses(spaced, 'Town Gallery (2).jpg'), [200, 200]);
  assert.deepEqual(await statuses(spaced, 'Town%20Gallery%20%282%29.jpg'), [200, 200]);
  assert.deepEqual(await statuses(spaced, 'Town+Gallery+(2).jpg'), [404, 404]);
  assert.deepEqual(await statuses(spaced, 'Town%2BGallery%2B(2).jpg'), [404, 404]);
  assert.ok(world.requests.every((request) => request.outcome === 'answered' && (request.route === 'file' || request.route === 'crop')));
  world.assertNoStrays();
});

test('the whole file can be sent with fewer pixels and still shows the whole image', async () => {
  const world = new World({ fileWidth: 512 });
  const png = await bytesOf(await world.fetch(world.fileUrl(EAST)));
  assert.deepEqual(sizeOf(png), [512, 256]);
  const corner = pixel(png, 1, 1);
  assert.equal(corner.rendition, 'fallback');
  assert.ok(corner.u > 1 - 2 * LEVEL && corner.v > 1 - 2 * LEVEL);

  const roomy = new World({ fileWidth: 4096 });
  assert.deepEqual(sizeOf(await bytesOf(await roomy.fetch(roomy.fileUrl(SMALL)))), [SMALL.width, SMALL.height]);
});

test('the image host lets any origin read its pictures', async () => {
  const world = new World({ fileWidth: 256 });
  for (const url of [world.cropUrl(EAST, CELL, 960), world.fileUrl(EAST)]) {
    assert.deepEqual(answerOf(world, url).headers, { 'content-type': 'image/png', 'access-control-allow-origin': '*' });
    const response = await world.fetch(url);
    for (const name of ['cache-control', 'etag', 'expires', 'last-modified', 'content-length']) assert.equal(response.headers.get(name), null, name);
  }
});

test('a request for the derivative route is a stray', async () => {
  const world = new World();
  const { uploaded_hash: hash, filename } = EAST.properties;
  const urls = ['', '/1080', '/2080'].map((size) => `https://cdn.example.invalid/im/${hash}/${filename}${size}`);
  for (const url of urls) await assert.rejects(world.fetch(url), /does not use the derivative route/);

  assert.deepEqual(world.requests.map((request) => [request.route, request.outcome, request.status]), urls.map(() => ['derivative', 'stray', null]));
  assert.equal(world.peak(), 0);
  assert.deepEqual(world.strays.map((request) => request.url), urls);
  assert.throws(
    () => world.assertNoStrays(),
    (error: Error) =>
      error instanceof assert.AssertionError && urls.every((url) => error.message.includes(url)) && error.message.includes('derivative route'),
  );
});

test('the check for strays passes while every request had a route', async () => {
  const world = new World();
  await world.fetch(world.tileUrl(TILE.z, TILE.x, TILE.y));
  assert.equal((await world.fetch(cropOf(EAST, 'another.jpg', '7680/3840/0/0/1024'))).status, 404);
  assert.deepEqual(world.strays, []);
  world.assertNoStrays();
});

test('the legacy endpoint lists the frames of a sequence', async () => {
  const world = new World();
  for (const name of ['main-east', 'rig'] as const) {
    const { id } = sequence(name);
    const url = world.legacyUrl(id);
    assert.equal(url, `https://end.example.invalid/api/embed/${id}`);
    const response = await world.fetch(url);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('content-type'), 'application/json');
    assert.equal(response.headers.get('cache-control'), 'no-cache, private');
    assert.deepEqual(await response.json(), legacy('GET', legacyPath(id)).body);
  }
  assert.ok(world.requests.every((request) => request.route === 'legacy' && request.host === 'end.example.invalid'));
});

test('an unknown legacy sequence gets a 404 that no page can read', async () => {
  const world = new World();
  const url = world.legacyUrl('no-such-sequence');
  const answer = answerOf(world, url);
  assert.equal(answer.status, 404);
  assert.deepEqual(answer.headers, { 'content-type': 'application/json; charset=UTF-8' });
  assert.deepEqual(JSON.parse(answer.body as string), { success: false, message: ['Not Found'], error_code: 404 });
  await assert.rejects(world.fetch(url), TypeError);
  assert.equal(world.requests[1]!.status, 404);
});

test('the API is served under its base URL, documents and problems alike', async () => {
  const world = new World();
  const url = world.apiUrl(apiPath.image(EAST.id), { include: 'links,alternates' });
  assert.equal(url, `https://api.example.invalid/api/v1/imagery/images/${EAST.id}?include=links%2Calternates`);

  const expected = api('GET', apiPath.image(EAST.id), { include: 'links,alternates' });
  const response = await world.fetch(url);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('content-type'), 'application/json');
  assert.equal(response.headers.get('cache-control'), 'public, max-age=60, stale-while-revalidate=300');
  assert.equal(response.headers.get('etag'), expected.headers.etag);
  assert.deepEqual(await response.json(), JSON.parse(JSON.stringify(expected.body)));

  const page = await world.fetch(world.apiUrl(apiPath.sequenceImages(EAST.sequence), { limit: 5 }));
  assert.deepEqual(await page.json(), JSON.parse(JSON.stringify(api('GET', apiPath.sequenceImages(EAST.sequence), { limit: 5 }).body)));

  const near = await world.fetch(world.apiUrl(apiPath.images, { near: `${EAST.lngLat[0]},${EAST.lngLat[1]}`, radius: 20 }));
  assert.ok((await near.json()).data.length > 0);

  const unknown = await world.fetch(world.apiUrl(apiPath.image(1)));
  assert.equal(unknown.status, 404);
  assert.equal(unknown.headers.get('content-type'), 'application/problem+json');
  assert.equal((await unknown.json()).status, 404);
  assert.equal((await world.fetch(world.apiUrl(apiPath.image(EAST.id), { key: 'not-a-key' }))).status, 403);
  assert.equal((await world.fetch('https://api.example.invalid/api/v1/imagery/nothing')).status, 404);
  assert.ok(world.requests.every((request) => request.route === 'api' && request.host === 'api.example.invalid'));
});

test('the base URL of the API can be another one', async () => {
  const world = new World({ api: 'https://street.example.invalid/custom/v9/' });
  const url = world.apiUrl(apiPath.imageDetections(EAST.id));
  assert.equal(url, `https://street.example.invalid/custom/v9/imagery/images/${EAST.id}/detections`);
  assert.equal(world.hosts.api, 'street.example.invalid');
  const response = await world.fetch(url);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), JSON.parse(JSON.stringify(api('GET', apiPath.imageDetections(EAST.id)).body)));

  await assert.rejects(world.fetch(`https://api.example.invalid/api/v1/imagery/images/${EAST.id}`), /belongs to no route/);
  await assert.rejects(world.fetch(`https://street.example.invalid/custom/v9/images/${EAST.id}`), /belongs to no route/);
  await assert.rejects(world.fetch('https://street.example.invalid/custom/v9/imagerys'), /belongs to no route/);
});

test('a world can cap the alternates of its API lower, and a cap that is no count is refused when the world is made', async () => {
  const busy = TOWN.points[12]!;
  const read = async (world: World): Promise<ApiNode> => {
    const response = await world.fetch(world.apiUrl(apiPath.image(busy.id), { include: 'alternates' }));
    assert.equal(response.status, 200);
    return ((await response.json()) as ApiDocument<ApiNode>).data;
  };
  const usual = await read(new World());
  assert.deepEqual([usual.alternates?.length, usual.alternates_has_more], [4, false]);

  const capped = await read(new World({ alternateGroups: 2 }));
  assert.deepEqual([capped.alternates?.length, capped.alternates_has_more], [2, true]);
  assert.deepEqual(capped.alternates, usual.alternates?.slice(0, 2));
  assert.deepEqual({ ...capped, alternates: usual.alternates, alternates_has_more: false }, usual);
  assert.deepEqual(await read(new World({ alternateGroups: 4 })), usual);

  for (const bad of [0, -3, 2.5, Number.NaN]) {
    assert.throws(() => new World({ alternateGroups: bad }), (error: Error) => error instanceof RangeError && error.message.includes(`not ${bad}`));
  }
});

test('the API answers HEAD and OPTIONS as well', async () => {
  const world = new World();
  const url = world.apiUrl(apiPath.image(EAST.id));
  const head = await world.fetch(url, { method: 'head' });
  assert.equal(head.status, 200);
  assert.equal(head.headers.get('etag'), api('GET', apiPath.image(EAST.id)).headers.etag);
  assert.equal(await head.text(), '');
  const preflight = await world.fetch(url, { method: 'OPTIONS' });
  assert.equal(preflight.status, 204);
  assert.equal(answerOf(world, url, 'OPTIONS').headers['access-control-allow-methods'], 'GET, HEAD, OPTIONS');
  assert.deepEqual(world.requests.map((request) => request.method), ['HEAD', 'OPTIONS', 'OPTIONS']);
});

test('every file a manifest links to is served in the size the manifest states', async () => {
  const world = new World();
  const shapes = new Set<string>();
  let files = 0;
  for (const point of TOWN.points) {
    const shape = `${point.width}x${point.height}`;
    if (shapes.has(shape)) continue;
    shapes.add(shape);

    const { image, camera } = nodeOf(point);
    const get = async (url: string): Promise<[number, number]> => {
      const response = await world.fetch(url);
      assert.equal(response.status, 200, url);
      files++;
      return sizeOf(await bytesOf(response));
    };
    const thumb = camera.projection === 'equirectangular' ? 512 : 480;
    assert.deepEqual(await get(image.thumb), [thumb, Math.round((thumb * point.height) / point.width)], shape);
    assert.deepEqual(await get(image.base), [image.levels[0]!.width, image.levels[0]!.height], shape);
    for (const format of image.formats) {
      for (const level of image.levels) {
        for (let row = 0; row < level.rows; row++) {
          for (let col = 0; col < level.cols; col++) {
            const url = level.url.replace('{format}', format).replace('{col}', String(col)).replace('{row}', String(row));
            const width = Math.min(level.tile_width, level.width - col * level.tile_width);
            const height = Math.min(level.tile_height, level.height - row * level.tile_height);
            assert.deepEqual(await get(url), [width, height], url);
          }
        }
      }
    }
  }
  assert.equal(shapes.size, 10);
  assert.ok(shapes.has('3000x4000'));
  assert.ok(files > 200);
  assert.ok(world.requests.every((request) => request.route === 'pyramid' && request.host === 'images.example.invalid'));
});

test('the files of a manifest show the right part of the image and say what they are', async () => {
  const world = new World();
  const { image } = nodeOf(PHONE);
  const level = image.levels[1]!;
  assert.deepEqual([level.width, level.cols, level.rows], [2160, 3, 2]);
  const file = async (url: string): Promise<{ answer: WorldAnswer; seen: PixelReading }> => {
    const answer = answerOf(world, url);
    assert.equal(answer.status, 200);
    return { answer, seen: pixel(answer.body as Uint8Array) };
  };

  const tile = await file(level.url.replace('{format}', 'webp').replace('{col}', '1').replace('{row}', '1'));
  assert.deepEqual(tile.answer.headers, {
    'content-type': 'image/png',
    'cache-control': 'public, max-age=604800, s-maxage=31536000, immutable',
    'cross-origin-resource-policy': 'cross-origin',
    'access-control-allow-origin': '*',
  });
  assert.equal(tile.seen.rendition, 'tile');
  assert.equal(tile.seen.code, pictureCode(PHONE));
  assert.ok(Math.abs(tile.seen.u - 0.5) <= LEVEL);
  assert.ok(Math.abs(tile.seen.v - 0.75) <= LEVEL);

  assert.equal((await file(image.base)).seen.rendition, 'base');
  assert.equal((await file(image.thumb)).seen.rendition, 'placeholder');
  const response = await world.fetch(image.base);
  assert.equal(response.headers.get('cache-control'), 'public, max-age=604800, s-maxage=31536000, immutable');
});

test('a file the manifest does not link to is not found', async () => {
  const world = new World();
  const rig = first('rig');
  const { image } = nodeOf(EAST);
  const cells = image.levels[1]!.url.replace('{format}', 'webp');
  const hidden = sequence('main-east').hidden[0]!;
  const missing = [
    image.base.replace(image.version, '00000000'),
    image.base.replace('.webp', '.avif'),
    image.base.replace('.webp', '.png'),
    cells.replace('{col}', '8').replace('{row}', '0'),
    cells.replace('{col}', '0').replace('{row}', '4'),
    cells.replace('/1/', '/0/').replace('{col}', '0').replace('{row}', '0'),
    cells.replace('/1/', '/2/').replace('{col}', '0').replace('{row}', '0'),
    image.base.replace(`/${EAST.id}/`, `/${hidden.id}/`),
    image.base.replace(`/${EAST.id}/`, '/1/'),
    image.base.replace(`/${EAST.id}/`, '/east/'),
  ];
  for (const url of missing) {
    const answer = answerOf(world, url);
    assert.equal(answer.status, 404, url);
    assert.equal(answer.headers['cache-control'], 'public, max-age=60');
    assert.equal(answer.headers['access-control-allow-origin'], '*');
  }
  assert.ok(world.requests.every((request) => request.route === 'pyramid' && request.stray === null));

  const second = nodeOf(rig).image;
  assert.deepEqual(second.formats, ['webp', 'avif']);
  assert.equal((await world.fetch(second.base.replace('.webp', '.avif'))).status, 200);
});

test('a URL of no route is a stray and rejects with a message that names it', async () => {
  const world = new World();
  const urls = [
    'https://nowhere.example.invalid/picture.jpg',
    'https://cdn.example.invalid/v2/im/extract/short',
    'https://cdn.example.invalid/',
    'https://geo.example.invalid/mapilio/wfs?service=WFS',
    `http://cdn.example.invalid/ai/im/${EAST.properties.uploaded_hash}/${EAST.properties.filename}`,
    `https://images.example.invalid/p/${EAST.id}/base.webp`,
    '/tests/assets/pano/base.png',
    'not a url',
  ];
  for (const url of urls) {
    await assert.rejects(world.fetch(url), (error: Error) => error.message === `GET ${url}: The URL belongs to no route`);
  }
  assert.deepEqual(world.requests.map((request) => [request.route, request.outcome, request.url]), urls.map((url) => [null, 'stray', url]));
  assert.deepEqual(world.requests.slice(-2).map((request) => request.host), ['', '']);
  assert.equal(world.strays.length, urls.length);
  assert.throws(
    () => world.assertNoStrays(),
    /Requests the viewer should never send:\n {2}1\. GET https:\/\/nowhere\.example\.invalid\/picture\.jpg\n {5}The URL belongs to no route\n {2}2\. /,
  );
});

test('a request other than a GET is a stray on every route but the API and the reports', async () => {
  const world = new World();
  const urls = [
    world.tileUrl(TILE.z, TILE.x, TILE.y),
    world.wfsUrl({ CQL_FILTER: `id=${EAST.id}` }),
    world.cropUrl(EAST, CELL, 960),
    world.fileUrl(EAST),
    world.legacyUrl(EAST.sequence),
    nodeOf(EAST).image.base,
  ];
  for (const url of urls) await assert.rejects(world.fetch(url, { method: 'HEAD' }), /The viewer sends no HEAD request to this route/);
  const report = `${new URL(world.legacyUrl(EAST.sequence)).origin}/api/image-report`;
  await assert.rejects(world.fetch(report), /The viewer sends no GET request to this route/);
  assert.equal((await world.fetch(report, { method: 'POST', body: new URLSearchParams({ message: 'x' }) })).status, 200);
  await assert.rejects(world.fetch(world.apiUrl(apiPath.image(EAST.id)), { method: 'POST' }), /The viewer sends no POST request to this route/);
  assert.deepEqual(world.strays.map((request) => request.route), ['tiles', 'wfs', 'crop', 'file', 'legacy', 'pyramid', 'report', 'api']);
});

test('a crop with more pixels than any stored image is a stray', async () => {
  const world = new World();
  await assert.rejects(world.fetch(world.cropUrl(EAST, frame(EAST), 20_000)), /A crop of 40000x20000 px has more pixels than any stored image/);
  const rig = first('rig');
  assert.equal((await world.fetch(world.cropUrl(rig, frame(rig), rig.height))).status, 200);
  assert.equal((await world.fetch(world.cropUrl(EAST, { x0: 0, y0: 0, x1: 512, y1: 512 }, 1024))).status, 200);
});

test('every request is recorded in order with a sequence number and its route', async () => {
  const world = new World({ fileWidth: 256 });
  const base = nodeOf(EAST).image.base;
  const derivative = `https://cdn.example.invalid/im/${EAST.properties.uploaded_hash}/${EAST.properties.filename}/1080`;
  const urls = [
    world.tileUrl(TILE.z, TILE.x, TILE.y),
    world.wfsUrl({ CQL_FILTER: `id=${EAST.id}` }),
    world.cropUrl(EAST, CELL, 960),
    world.fileUrl(EAST),
    world.legacyUrl(EAST.sequence),
    world.apiUrl(apiPath.image(EAST.id)),
    base,
    derivative,
    'https://nowhere.example.invalid/',
  ];
  await Promise.allSettled(urls.map((url) => world.fetch(url)));
  assert.deepEqual(
    world.requests.map((request) => [request.seq, request.method, request.route, request.host, request.outcome, request.status]),
    [
      [1, 'GET', 'tiles', 'geo.example.invalid', 'answered', 200],
      [2, 'GET', 'wfs', 'geo.example.invalid', 'answered', 200],
      [3, 'GET', 'crop', 'cdn.example.invalid', 'answered', 200],
      [4, 'GET', 'file', 'cdn.example.invalid', 'answered', 200],
      [5, 'GET', 'legacy', 'end.example.invalid', 'answered', 200],
      [6, 'GET', 'api', 'api.example.invalid', 'answered', 200],
      [7, 'GET', 'pyramid', 'images.example.invalid', 'answered', 200],
      [8, 'GET', 'derivative', 'cdn.example.invalid', 'stray', null],
      [9, 'GET', null, 'nowhere.example.invalid', 'stray', null],
    ],
  );
  assert.deepEqual(world.requests.map((request) => request.url), urls);
  assert.deepEqual(world.hosts, {
    geo: 'geo.example.invalid',
    images: 'cdn.example.invalid',
    legacy: 'end.example.invalid',
    api: 'api.example.invalid',
    files: 'images.example.invalid',
  });
});

test('no host of the world is a name that resolves unless a test asks for the public ones', async () => {
  const world = new World();
  assert.equal(new Set(Object.values(world.hosts)).size, 5);
  for (const host of Object.values(world.hosts)) assert.match(host, /^[a-z]+\.example\.invalid$/);

  assert.deepEqual(PRODUCTION_HOSTS, { geo: 'https://geo.mapilio.com', images: 'https://cdn.mapilio.com', legacy: 'https://end.mapilio.com' });
  assert.ok(Object.isFrozen(PRODUCTION_HOSTS));
  const production = new World({ ...PRODUCTION_HOSTS, fileWidth: 64 });
  assert.deepEqual(production.hosts, {
    geo: 'geo.mapilio.com',
    images: 'cdn.mapilio.com',
    legacy: 'end.mapilio.com',
    api: 'api.example.invalid',
    files: 'images.example.invalid',
  });
  const urls = [
    production.tileUrl(TILE.z, TILE.x, TILE.y),
    production.wfsUrl({ CQL_FILTER: `id=${EAST.id}` }),
    production.cropUrl(EAST, CELL, 960),
    production.fileUrl(SMALL),
    production.legacyUrl(EAST.sequence),
  ];
  assert.equal(urls[0], `https://geo.mapilio.com/map/${TILE.x}/${TILE.y}/${TILE.z}`);
  assert.ok(urls[1]!.startsWith('https://geo.mapilio.com/mapilio/ows?service=WFS&'));
  assert.ok(urls[2]!.startsWith(`https://cdn.mapilio.com/v2/im/extract/${EAST.properties.uploaded_hash}/`));
  assert.equal(urls[3], `https://cdn.mapilio.com/ai/im/${SMALL.properties.uploaded_hash}/${SMALL.properties.filename}`);
  assert.equal(urls[4], `https://end.mapilio.com/api/embed/${EAST.sequence}`);
  for (const url of urls) {
    assert.equal((await production.fetch(url)).status, 200, url);
    await assert.rejects(world.fetch(url), /belongs to no route/);
  }
  production.assertNoStrays();
  await assert.rejects(production.fetch(world.tileUrl(TILE.z, TILE.x, TILE.y)), /belongs to no route/);
});

test('the hosts can be replaced', async () => {
  const world = new World({
    geo: 'https://points.example.invalid',
    images: 'https://pictures.example.invalid:8443/',
    legacy: 'http://old.example.invalid',
  });
  assert.equal(world.tileUrl(TILE.z, TILE.x, TILE.y), `https://points.example.invalid/map/${TILE.x}/${TILE.y}/${TILE.z}`);
  assert.ok(world.wfsUrl().startsWith('https://points.example.invalid/mapilio/ows?'));
  assert.ok(world.cropUrl(EAST, CELL, 960).startsWith('https://pictures.example.invalid:8443/v2/im/extract/'));
  assert.ok(world.fileUrl(EAST).startsWith('https://pictures.example.invalid:8443/ai/im/'));
  assert.equal(world.legacyUrl(EAST.sequence), `http://old.example.invalid/api/embed/${EAST.sequence}`);
  assert.deepEqual(
    [world.hosts.geo, world.hosts.images, world.hosts.legacy],
    ['points.example.invalid', 'pictures.example.invalid:8443', 'old.example.invalid'],
  );

  assert.equal((await world.fetch(world.tileUrl(TILE.z, TILE.x, TILE.y))).status, 200);
  assert.equal((await world.fetch(world.cropUrl(EAST, CELL, 960))).status, 200);
  assert.equal((await world.fetch(world.legacyUrl(EAST.sequence))).status, 200);
  const usual = new World();
  await assert.rejects(world.fetch(usual.cropUrl(EAST, CELL, 960)), /belongs to no route/);
  await assert.rejects(world.fetch(usual.tileUrl(TILE.z, TILE.x, TILE.y)), /belongs to no route/);
});

test('the stand-in for fetch takes a URL object and a Request and gives the response its address', async () => {
  const world = new World();
  const url = world.tileUrl(TILE.z, TILE.x, TILE.y);
  const fetch = world.fetch;
  for (const input of [url, new URL(url), new Request(url)]) {
    const response = await fetch(input);
    assert.equal(response.status, 200);
    assert.equal(response.url, url);
    assert.equal(response.ok, true);
  }
  const head = await fetch(new Request(world.apiUrl(apiPath.image(EAST.id)), { method: 'HEAD' }));
  assert.equal(head.status, 200);
  assert.deepEqual(world.requests.map((request) => request.method), ['GET', 'GET', 'GET', 'HEAD']);
});

test('of the headers of an answer, fetch shows those a page on another origin may read', async () => {
  const world = new World();
  const url = world.apiUrl(apiPath.image(EAST.id));
  const sent = answerOf(world, url).headers;
  assert.deepEqual(Object.keys(sent).sort(), [
    'access-control-allow-origin',
    'access-control-expose-headers',
    'cache-control',
    'content-type',
    'etag',
    'vary',
    'x-request-id',
  ]);
  const response = await world.fetch(url);
  assert.deepEqual([...response.headers.keys()].sort(), ['cache-control', 'content-type', 'etag', 'x-request-id']);
});

test('a request sent with credentials cannot read an answer that is for any origin', async () => {
  const world = new World();
  const url = world.tileUrl(TILE.z, TILE.x, TILE.y);
  await assert.rejects(
    world.fetch(url, { credentials: 'include' }),
    (error: Error) => error instanceof TypeError && error.message.includes('sent with credentials'),
  );
  await assert.rejects(world.fetch(new Request(url, { credentials: 'include' })), TypeError);
  assert.equal((await world.fetch(new Request(url, { credentials: 'include' }), { credentials: 'omit' })).status, 200);
  assert.equal((await world.fetch(url, { credentials: 'same-origin' })).status, 200);
  assert.deepEqual(world.requests.map((request) => [request.outcome, request.status]), [
    ['answered', 200],
    ['answered', 200],
    ['answered', 200],
    ['answered', 200],
  ]);
});

test('an answer never arrives in the turn of the event loop that asked for it', async () => {
  const world = new World();
  let arrived = false;
  const pending = world.fetch(world.tileUrl(TILE.z, TILE.x, TILE.y)).then(() => {
    arrived = true;
  });
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(arrived, false);
  assert.equal(world.inFlight(), 1);
  assert.equal(world.requests[0]!.outcome, 'open');
  await pending;
  assert.equal(world.inFlight(), 0);
});

test('requests in flight are counted per host, and the most at once is kept', async () => {
  const world = new World();
  const cells = [0, 1, 2, 3, 4].map((col) => world.fetch(world.cropUrl(EAST, { x0: col * 960, y0: 0, x1: (col + 1) * 960, y1: 960 }, 960)));
  const tiles = townTiles().slice(0, 2).map(({ z, x, y }) => world.fetch(world.tileUrl(z, x, y)));
  assert.equal(world.inFlight(world.hosts.images), 5);
  assert.equal(world.inFlight(world.hosts.geo), 2);
  assert.equal(world.inFlight(world.hosts.legacy), 0);
  assert.equal(world.inFlight(), 7);

  await Promise.all([...cells, ...tiles]);
  assert.equal(world.inFlight(world.hosts.images), 0);
  assert.equal(world.inFlight(), 0);
  assert.equal(world.peak(world.hosts.images), 5);
  assert.equal(world.peak(world.hosts.geo), 2);
  assert.equal(world.peak(world.hosts.legacy), 0);
  assert.equal(world.peak(), 7);
  assert.throws(() => world.peak(PRODUCTION_HOSTS.images), /none of the hosts/);
  assert.throws(() => world.inFlight(`https://${world.hosts.images}`), /none of the hosts/);

  await world.fetch(world.fileUrl(SMALL));
  assert.equal(world.peak(world.hosts.images), 5);
});

test('a client that keeps three requests going is counted at three', async () => {
  const world = new World();
  world.behave('crop', { delay: 2 });
  const urls: string[] = [];
  for (let row = 0; row < 2; row++) {
    for (let col = 0; col < 8; col++) urls.push(world.cropUrl(EAST, { x0: col * 960, y0: row * 960, x1: (col + 1) * 960, y1: (row + 1) * 960 }, 960));
  }
  let next = 0;
  const worker = async (): Promise<void> => {
    while (next < urls.length) await world.fetch(urls[next++]!);
  };
  await Promise.all([worker(), worker(), worker()]);
  assert.equal(world.peak(world.hosts.images), 3);
  assert.equal(world.peak(), 3);
  assert.deepEqual(world.requests.map((request) => request.url), urls);
});

test('a carrier can put the outcome on the record while the request is still in flight', () => {
  const world = new World({ fileWidth: 64 });
  world.behave('file', { fail: 'network', first: 1 });
  const dropped = world.receive('GET', world.fileUrl(SMALL));
  const answered = world.receive('GET', world.fileUrl(SMALL));
  const outcomes = (): unknown[] => world.requests.map((request) => [request.outcome, request.status]);
  assert.deepEqual(outcomes(), [['open', null], ['open', null]]);

  dropped.sent();
  answered.sent();
  assert.deepEqual(outcomes(), [['dropped', null], ['answered', 200]]);
  assert.equal(world.inFlight(world.hosts.images), 2);

  dropped.close(true);
  answered.close();
  answered.close();
  assert.deepEqual(outcomes(), [['dropped', null], ['answered', 200]]);
  assert.equal(world.inFlight(world.hosts.images), 0);
  assert.equal(world.inFlight(), 0);
  assert.equal(world.peak(world.hosts.images), 2);

  world.behave('file', { hang: true });
  const hung = world.receive('GET', world.fileUrl(SMALL));
  hung.sent();
  assert.equal(hung.request.outcome, 'open');
  hung.close(true);
  assert.equal(hung.request.outcome, 'aborted');
});

test('a carrier can refuse a request for a reason of its own', () => {
  const world = new World();
  const tile = world.tileUrl(TILE.z, TILE.x, TILE.y);
  world.behave('tiles', { fail: 500, first: 1 });
  const refused = world.refuse('get', tile, 'Sent from the wrong page');
  world.refuse('GET', 'wss://sockets.example.invalid/live', 'No socket is opened');
  assert.deepEqual(refused, {
    seq: 1,
    method: 'GET',
    url: tile,
    host: 'geo.example.invalid',
    headers: {},
    route: 'tiles',
    stray: 'Sent from the wrong page',
    outcome: 'stray',
    status: null,
  });
  assert.deepEqual(world.strays.map((request) => [request.seq, request.route, request.host]), [
    [1, 'tiles', 'geo.example.invalid'],
    [2, null, 'sockets.example.invalid'],
  ]);
  assert.equal(world.peak(), 0);
  assert.throws(
    () => world.assertNoStrays(),
    /\n {5}Sent from the wrong page\n {2}2\. GET wss:\/\/sockets\.example\.invalid\/live\n {5}No socket is opened$/,
  );
  assert.equal(answerOf(world, tile).status, 500);
});

test('a fixed delay holds the answer of a route back', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const world = new World();
  world.behave('wfs', { delay: 300 });
  const pending = world.fetch(world.wfsUrl({ CQL_FILTER: `id=${EAST.id}` }));
  t.mock.timers.tick(299);
  assert.equal(await settled(pending), false);
  assert.equal(world.inFlight(world.hosts.geo), 1);
  assert.equal(world.requests[0]!.outcome, 'open');

  const tile = world.fetch(world.tileUrl(TILE.z, TILE.x, TILE.y));
  assert.equal(await settled(tile), true);

  t.mock.timers.tick(1);
  assert.equal((await pending).status, 200);
  assert.equal(world.inFlight(world.hosts.geo), 0);
  assert.equal(world.peak(world.hosts.geo), 2);
});

test('a delay function decides for each request', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const world = new World();
  const seen: number[] = [];
  world.behave('crop', {
    delay: (request) => {
      seen.push(request.seq);
      return request.url.endsWith('/1024') ? 500 : 20;
    },
  });
  const base = world.fetch(world.cropUrl(EAST, frame(EAST), 1024));
  const tile = world.fetch(world.cropUrl(EAST, CELL, 960));
  assert.deepEqual(seen, [1, 2]);
  t.mock.timers.tick(20);
  assert.equal(await settled(tile), true);
  assert.equal(await settled(base), false);
  t.mock.timers.tick(480);
  assert.equal((await base).status, 200);
});

test('a route can fail with a status that a page can read', async () => {
  const world = new World();
  world.behave('file', { fail: 503 });
  const response = await world.fetch(world.fileUrl(EAST));
  assert.equal(response.status, 503);
  assert.equal(response.ok, false);
  assert.equal(await response.text(), 'A failure the test asked for');
  assert.equal(world.requests[0]!.status, 503);
  assert.equal(world.requests[0]!.outcome, 'answered');
  assert.equal((await world.fetch(world.cropUrl(EAST, CELL, 960))).status, 200);
});

test('a route can fail its first requests and answer the ones after', async () => {
  const world = new World();
  world.behave('crop', { fail: 500, first: 2 });
  const statuses: number[] = [];
  for (let i = 0; i < 4; i++) statuses.push((await world.fetch(world.cropUrl(EAST, CELL, 960))).status);
  assert.deepEqual(statuses, [500, 500, 200, 200]);
  assert.deepEqual(world.requests.map((request) => request.status), statuses);
});

test('a route that hangs never answers', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const world = new World();
  world.behave('crop', { hang: true, delay: 10 });
  const controller = new AbortController();
  const pending = world.fetch(world.cropUrl(EAST, CELL, 960), { signal: controller.signal });
  t.mock.timers.tick(3_600_000);
  assert.equal(await settled(pending), false);
  assert.equal(world.inFlight(world.hosts.images), 1);
  assert.deepEqual([world.requests[0]!.outcome, world.requests[0]!.status], ['open', null]);

  controller.abort();
  await assert.rejects(pending, { name: 'AbortError' });
  assert.equal(world.inFlight(world.hosts.images), 0);
  assert.equal(world.requests[0]!.outcome, 'aborted');
});

test('a request left hanging is counted until the test releases it, and then fails like a lost connection', async () => {
  const world = new World({ fileWidth: 64 });
  world.behave('crop', { hang: true, first: 2 });
  world.behave('tiles', { hang: true, first: 1 });
  const crops = [world.fetch(world.cropUrl(EAST, CELL, 960)), world.fetch(world.cropUrl(EAST, frame(EAST), 1024))];
  const tile = world.fetch(world.tileUrl(TILE.z, TILE.x, TILE.y));
  assert.equal((await world.fetch(world.cropUrl(EAST, CELL, 960))).status, 200);
  assert.equal(world.inFlight(), 3);
  assert.equal(world.peak(world.hosts.images), 3);

  assert.equal(world.release('crop'), 2);
  assert.equal(world.inFlight(world.hosts.images), 0);
  assert.equal(world.inFlight(world.hosts.geo), 1);
  for (const pending of crops) {
    await assert.rejects(pending, (error: Error) => error instanceof TypeError && /the connection of GET .* was lost/.test(error.message));
  }
  assert.deepEqual(world.requests.map((request) => [request.route, request.outcome, request.status]), [
    ['crop', 'dropped', null],
    ['crop', 'dropped', null],
    ['tiles', 'open', null],
    ['crop', 'answered', 200],
  ]);
  assert.equal(world.release('crop'), 0);
  assert.equal(world.release(), 1);
  await assert.rejects(tile, TypeError);
  assert.equal(world.inFlight(), 0);

  assert.equal((await world.fetch(world.fileUrl(SMALL))).status, 200);
  assert.equal(world.peak(world.hosts.images), 3);
  assert.equal(world.peak(), 4);
  world.assertNoStrays();
});

test('a route that stops hanging ends none of the requests it holds, and a request given up is not released again', async () => {
  const world = new World({ fileWidth: 64 });
  const url = world.fileUrl(SMALL);
  world.behave('file', { hang: true });
  const held = world.fetch(url);
  const controller = new AbortController();
  const given = world.fetch(url, { signal: controller.signal });
  world.behave('file', null);
  assert.equal((await world.fetch(url)).status, 200);
  assert.equal(await settled(held), false);
  assert.equal(world.inFlight(), 2);

  controller.abort();
  await assert.rejects(given, { name: 'AbortError' });
  assert.equal(world.release(), 1);
  await assert.rejects(held, TypeError);
  assert.equal(world.release(), 0);
  assert.deepEqual(world.requests.map((request) => request.outcome), ['dropped', 'aborted', 'answered']);
  assert.equal(world.inFlight(), 0);
});

test('a behaviour that throws ends its request as a stray and rejects with the error as the cause', async () => {
  const world = new World();
  const url = world.cropUrl(EAST, CELL, 960);
  const boom = new Error('boom');
  world.behave('crop', {
    first: 1,
    answer: () => {
      throw boom;
    },
  });
  await assert.rejects(
    world.fetch(url),
    (error: Error & { cause?: unknown }) => error.message === `GET ${url}: No answer could be worked out: boom` && error.cause === boom,
  );
  assert.deepEqual(
    [world.requests[0]!.outcome, world.requests[0]!.status, world.requests[0]!.stray],
    ['stray', null, 'No answer could be worked out: boom'],
  );
  assert.equal(world.inFlight(), 0);
  assert.equal(world.peak(), 0);
  assert.equal((await world.fetch(url)).status, 200);

  world.behave('tiles', {
    first: 1,
    when: () => {
      throw new TypeError('no such member');
    },
  });
  world.behave('wfs', {
    first: 1,
    delay: () => {
      throw 'late';
    },
  });
  await assert.rejects(world.fetch(world.tileUrl(TILE.z, TILE.x, TILE.y)), /No answer could be worked out: no such member/);
  await assert.rejects(world.fetch(world.wfsUrl({ CQL_FILTER: `id=${EAST.id}` })), /No answer could be worked out: late/);
  assert.deepEqual(world.requests.map((request) => request.outcome), ['stray', 'answered', 'stray', 'stray']);
  assert.equal(world.inFlight(), 0);
  assert.throws(() => world.assertNoStrays(), /1\. GET .*\n {5}No answer could be worked out: boom\n {2}3\. GET /);
});

test('a redirect cannot be scripted: failing with one throws, and answering with one is a stray', async () => {
  const world = new World({ fileWidth: 64 });
  const url = world.fileUrl(SMALL);
  for (const status of [301, 302, 303, 307, 308]) {
    assert.throws(
      () => world.behave('file', { fail: status }),
      (error: Error) => error instanceof RangeError && error.message.includes(`status ${status}`) && error.message.includes('A redirect is not played'),
    );
  }
  assert.equal((await world.fetch(url)).status, 200);

  const moved = { location: world.cropUrl(SMALL, frame(SMALL), SMALL.height), 'access-control-allow-origin': '*' };
  world.behave('file', { first: 1, answer: () => ({ status: 302, headers: moved, body: '' }) });
  await assert.rejects(world.fetch(url), /The answer a test gave this route has status 302\. A redirect is not played/);
  assert.deepEqual(world.requests.map((request) => [request.route, request.outcome, request.status]), [
    ['file', 'answered', 200],
    ['file', 'stray', null],
  ]);
  assert.equal(world.inFlight(), 0);
  assert.throws(() => world.assertNoStrays(), /A redirect is not played/);

  world.behave('file', { fail: 304 });
  assert.equal((await world.fetch(url)).status, 304);
});

test('a header that needs a preflight the route does not allow makes the request a stray', async () => {
  const world = new World({ fileWidth: 64 });
  const tile = world.tileUrl(TILE.z, TILE.x, TILE.y);
  const wfs = world.wfsUrl({ CQL_FILTER: `id=${EAST.id}` });
  const crop = world.cropUrl(EAST, CELL, 960);
  const node = world.apiUrl(apiPath.image(EAST.id));
  const answered = /^200$/;
  const cases: [url: string, headers: Record<string, string>, outcome: RegExp][] = [
    [tile, { 'Cache-Control': 'no-cache' }, /The header cache-control needs a preflight that this route does not allow/],
    [tile, { Authorization: 'Bearer token' }, /The header authorization needs/],
    [wfs, { 'X-Requested-With': 'XMLHttpRequest' }, /The header x-requested-with needs/],
    [wfs, { Range: 'bytes=0-99' }, answered],
    [crop, { 'Cache-Control': 'no-cache', Pragma: 'no-cache' }, /The headers cache-control, pragma need a preflight that this route does not allow/],
    [world.fileUrl(SMALL), { 'If-None-Match': '"abc"' }, /The header if-none-match needs/],
    [node, { 'Content-Type': 'application/json' }, /The header content-type needs/],
    [node, { 'X-Api-Key': 'key' }, /The header x-api-key needs/],
    [node, { Accept: 'application/json', 'Accept-Language': 'tr-TR, en;q=0.5' }, answered],
    [node, { Accept: `application/json${', text/plain'.repeat(12)}` }, /The header accept needs/],
    [node, { Range: 'bytes=0-99, 200-299' }, /The header range needs/],
    [nodeOf(EAST).image.base, { 'Cache-Control': 'max-age=0' }, /The header cache-control needs/],
  ];
  for (const [url, headers, outcome] of cases) {
    const seen = await world.fetch(url, { headers }).then(
      (response) => String(response.status),
      (error: Error) => error.message,
    );
    assert.match(seen, outcome, `${url} ${JSON.stringify(headers)}`);
  }
  assert.deepEqual(world.strays.map((request) => [request.route, request.headers]), [
    ['tiles', { 'cache-control': 'no-cache' }],
    ['tiles', { authorization: 'Bearer token' }],
    ['wfs', { 'x-requested-with': 'XMLHttpRequest' }],
    ['crop', { 'cache-control': 'no-cache', pragma: 'no-cache' }],
    ['file', { 'if-none-match': '"abc"' }],
    ['api', { 'content-type': 'application/json' }],
    ['api', { 'x-api-key': 'key' }],
    ['api', { accept: `application/json${', text/plain'.repeat(12)}` }],
    ['api', { range: 'bytes=0-99, 200-299' }],
    ['pyramid', { 'cache-control': 'max-age=0' }],
  ]);
  assert.equal(world.requests.length - world.strays.length, 2);
  assert.throws(() => world.assertNoStrays(), /The header cache-control needs a preflight that this route does not allow/);
});

test('each route lets through the headers its preflight allows, and a plain request carries none', async () => {
  const world = new World({ fileWidth: 64 });
  const allowed: [url: string, headers: Record<string, string>][] = [
    [world.tileUrl(TILE.z, TILE.x, TILE.y), { Range: 'bytes=0-99, 200-299', 'Content-Type': 'application/json' }],
    [world.wfsUrl({ CQL_FILTER: `id=${EAST.id}` }), { Authorization: 'Bearer token', 'Cache-Control': 'no-cache', Expires: '0' }],
    [world.cropUrl(EAST, CELL, 960), { 'X-Requested-With': 'XMLHttpRequest' }],
    [world.fileUrl(SMALL), { 'X-Requested-With': 'XMLHttpRequest', 'Content-Type': 'application/json' }],
    [world.legacyUrl(EAST.sequence), { 'X-Anything': 'at all', Authorization: 'Bearer token' }],
  ];
  for (const [url, headers] of allowed) assert.equal((await world.fetch(url, { headers })).status, 200, url);
  assert.deepEqual(world.requests.map((request) => request.headers), [
    { 'content-type': 'application/json', range: 'bytes=0-99, 200-299' },
    { authorization: 'Bearer token', 'cache-control': 'no-cache', expires: '0' },
    { 'x-requested-with': 'XMLHttpRequest' },
    { 'content-type': 'application/json', 'x-requested-with': 'XMLHttpRequest' },
    { authorization: 'Bearer token', 'x-anything': 'at all' },
  ]);

  const plain = { Accept: 'image/avif,image/webp,*/*;q=0.8', 'Accept-Language': 'en', 'Content-Type': 'text/plain;charset=UTF-8', Range: 'bytes=100-' };
  const dropped = { Referer: 'https://app.example.invalid/', Cookie: 'a=b', 'Sec-Fetch-Mode': 'cors', 'Proxy-Authorization': 'Basic eA==', 'Accept-Encoding': 'gzip' };
  const before = world.requests.length;
  assert.equal((await world.fetch(world.apiUrl(apiPath.image(EAST.id)), { headers: plain })).status, 200);
  assert.equal((await world.fetch(new Request(world.apiUrl(apiPath.image(EAST.id)), { headers: dropped }))).status, 200);
  assert.equal((await world.fetch(world.apiUrl(apiPath.image(EAST.id)))).status, 200);
  assert.deepEqual(world.requests.slice(before).map((request) => request.headers), [{}, {}, {}]);
  world.assertNoStrays();
});

test('a test that adds headers on purpose says which a host allows, and a Request brings its own', async () => {
  const world = new World({ fileWidth: 64, allowHeaders: { images: ['Authorization'], api: ['x-api-key'] } });
  const crop = world.cropUrl(EAST, CELL, 960);
  const node = world.apiUrl(apiPath.image(EAST.id));
  assert.equal((await world.fetch(crop, { headers: { authorization: 'Bearer token' } })).status, 200);
  assert.equal((await world.fetch(world.fileUrl(SMALL), { headers: new Headers({ Authorization: 'Bearer token' }) })).status, 200);
  assert.equal((await world.fetch(new Request(node, { headers: { 'X-Api-Key': 'key' } }))).status, 200);
  assert.equal((await world.fetch(new Request(node, { headers: { 'X-Other': '1' } }), { headers: { 'X-Api-Key': 'key' } })).status, 200);
  assert.deepEqual(world.requests.map((request) => request.headers), [
    { authorization: 'Bearer token' },
    { authorization: 'Bearer token' },
    { 'x-api-key': 'key' },
    { 'x-api-key': 'key' },
  ]);

  await assert.rejects(world.fetch(node, { headers: { Authorization: 'Bearer token' } }), /The header authorization needs/);
  await assert.rejects(world.fetch(world.tileUrl(TILE.z, TILE.x, TILE.y), { headers: { 'X-Api-Key': 'key' } }), /The header x-api-key needs/);
  await assert.rejects(world.fetch(nodeOf(EAST).image.base, { headers: { Authorization: 'Bearer token' } }), /The header authorization needs/);
  assert.equal(world.strays.length, 3);

  const exchange = world.receive('GET', crop, { Authorization: 'Bearer token', 'User-Agent': 'a browser', Origin: 'https://app.example.invalid' });
  exchange.close();
  assert.equal(exchange.plan.kind, 'stray');
  assert.deepEqual(exchange.request.headers, { authorization: 'Bearer token', 'user-agent': 'a browser' });
});

test('a route can lose the connection, which rejects as fetch does', async () => {
  const world = new World();
  world.behave('tiles', { fail: 'network', first: 1 });
  const url = world.tileUrl(TILE.z, TILE.x, TILE.y);
  await assert.rejects(world.fetch(url), (error: Error) => error instanceof TypeError && error.message.includes(url));
  assert.deepEqual([world.requests[0]!.outcome, world.requests[0]!.status, world.requests[0]!.stray], ['dropped', null, null]);
  assert.equal(world.inFlight(), 0);
  assert.equal((await world.fetch(url)).status, 200);
});

test('a custom answer can replace what the route sends or change it', async () => {
  const world = new World();
  const url = world.apiUrl(apiPath.image(EAST.id));
  const limited = apiRateLimited(7);
  world.behave('api', { first: 1, answer: () => ({ status: limited.status, headers: limited.headers, body: JSON.stringify(limited.body) }) });
  const refused = await world.fetch(url);
  assert.equal(refused.status, 429);
  assert.equal(refused.headers.get('retry-after'), '7');
  assert.equal((await refused.json()).status, 429);
  assert.equal((await world.fetch(url)).status, 200);

  world.behave('tiles', {
    answer: (request, usual) => ({ ...usual(), headers: { ...usual().headers, 'cache-control': `no-store, seq=${request.seq}` } }),
  });
  const tile = await world.fetch(world.tileUrl(TILE.z, TILE.x, TILE.y));
  assert.equal(tile.headers.get('cache-control'), 'no-store, seq=3');
  assert.deepEqual(await bytesOf(tile), tileBytes(TILE.z, TILE.x, TILE.y));
});

test('a behaviour can be kept to some requests of a route', async () => {
  const world = new World();
  world.behave('crop', { when: (request) => !request.url.endsWith('/1024'), fail: 502, first: 1 });
  const base = world.cropUrl(EAST, frame(EAST), 1024);
  const tile = world.cropUrl(EAST, CELL, 960);
  const statuses: number[] = [];
  for (const url of [base, tile, base, tile]) statuses.push((await world.fetch(url)).status);
  assert.deepEqual(statuses, [200, 502, 200, 200]);
});

test('a route behaves again once the test says so', async () => {
  const world = new World();
  const url = world.legacyUrl(EAST.sequence);
  world.behave('legacy', { fail: 429 });
  assert.equal((await world.fetch(url)).status, 429);
  world.behave('legacy', { fail: 'network' });
  await assert.rejects(world.fetch(url), TypeError);
  world.behave('legacy', null);
  assert.equal((await world.fetch(url)).status, 200);
});

test('a request whose signal is already aborted is not sent', async () => {
  const world = new World();
  const url = world.cropUrl(EAST, CELL, 960);
  await assert.rejects(world.fetch(url, { signal: AbortSignal.abort() }), { name: 'AbortError' });
  await assert.rejects(world.fetch(new Request(url, { signal: AbortSignal.abort(new Error('gone')) })), /gone/);
  assert.deepEqual(world.requests, []);
  assert.equal(world.peak(), 0);
});

test('aborting a request that is waiting rejects with the reason and frees its place', async () => {
  const world = new World();
  world.behave('crop', { delay: 3_600_000 });
  const url = world.cropUrl(EAST, CELL, 960);

  const controller = new AbortController();
  const pending = world.fetch(url, { signal: controller.signal });
  assert.equal(world.inFlight(world.hosts.images), 1);
  controller.abort();
  await assert.rejects(pending, (error: Error) => error instanceof DOMException && error.name === 'AbortError');
  assert.equal(world.inFlight(world.hosts.images), 0);

  const moved = new AbortController();
  const second = world.fetch(new Request(url, { signal: moved.signal }));
  moved.abort(new Error('the viewer moved on'));
  await assert.rejects(second, /the viewer moved on/);

  world.behave('crop', null);
  const quick = new AbortController();
  const third = world.fetch(url, { signal: quick.signal });
  quick.abort();
  await assert.rejects(third, { name: 'AbortError' });
  await turn();

  assert.deepEqual(world.requests.map((request) => [request.outcome, request.status]), [
    ['aborted', null],
    ['aborted', null],
    ['aborted', null],
  ]);
  assert.equal(world.inFlight(), 0);
  assert.equal(world.peak(world.hosts.images), 1);
});

test('aborting after the answer has arrived changes nothing', async () => {
  const world = new World();
  const controller = new AbortController();
  const response = await world.fetch(world.cropUrl(EAST, CELL, 960), { signal: controller.signal });
  controller.abort();
  assert.deepEqual(sizeOf(await bytesOf(response)), [960, 960]);
  assert.deepEqual([world.requests[0]!.outcome, world.requests[0]!.status], ['answered', 200]);
  assert.equal(world.inFlight(), 0);
});

test('nothing reaches the real network', async (t) => {
  const fetched = t.mock.method(globalThis, 'fetch', () => Promise.reject(new Error('the real fetch was called')));
  const connected = t.mock.method(net.Socket.prototype, 'connect', () => {
    throw new Error('a socket was opened');
  });
  const resolved = t.mock.method(dns, 'lookup', () => {
    throw new Error('a host name was looked up');
  });

  const world = new World({ ...PRODUCTION_HOSTS, fileWidth: 256 });
  const { image } = nodeOf(EAST);
  const urls = [
    world.tileUrl(TILE.z, TILE.x, TILE.y),
    world.wfsUrl({ CQL_FILTER: `id=${EAST.id}` }),
    world.cropUrl(EAST, CELL, 960),
    world.fileUrl(EAST),
    world.legacyUrl(EAST.sequence),
    world.legacyUrl('no-such-sequence'),
    world.apiUrl(apiPath.image(EAST.id)),
    image.thumb,
    image.base,
    `${PRODUCTION_HOSTS.images}/im/${EAST.properties.uploaded_hash}/${EAST.properties.filename}/1080`,
    'https://www.example.invalid/',
  ];
  assert.ok(urls.slice(0, 6).every((url) => new URL(url).hostname.endsWith('.mapilio.com')));
  const outcomes = await Promise.allSettled(urls.map((url) => world.fetch(url)));
  assert.deepEqual(outcomes.map((outcome) => outcome.status), [
    'fulfilled',
    'fulfilled',
    'fulfilled',
    'fulfilled',
    'fulfilled',
    'rejected',
    'fulfilled',
    'fulfilled',
    'fulfilled',
    'rejected',
    'rejected',
  ]);

  world.behave('crop', { hang: true });
  const controller = new AbortController();
  const hung = world.fetch(world.cropUrl(EAST, CELL, 960), { signal: controller.signal });
  controller.abort();
  await assert.rejects(hung, { name: 'AbortError' });
  world.behave('file', { fail: 'network' });
  await assert.rejects(world.fetch(world.fileUrl(EAST)), TypeError);

  assert.equal(world.requests.length, urls.length + 2);
  assert.equal(fetched.mock.callCount(), 0);
  assert.equal(connected.mock.callCount(), 0);
  assert.equal(resolved.mock.callCount(), 0);
});
