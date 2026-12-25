import assert from 'node:assert/strict';
import { test } from 'node:test';
import { planOf } from '../../../../src/core/load/source.ts';
import { staticProvider } from '../../../../src/data/static/provider.ts';
import { graphOf } from '../../../../src/nav/graph.ts';
import { angleDiff } from '../../../../src/shared/angles.ts';
import { bearingBetween, metresBetween } from '../../../../src/shared/local.ts';
import type { GeoJsonObject, ImageDescriptor, ImageryProvider, ImageSource, LngLat, StaticItem, StaticOptions } from '../../../../src/types/index.ts';
import { World } from '../../../fixtures/world.ts';
import { pointsNear, sequence, TOWN } from '../../../fixtures/town.ts';
import type { TownPoint } from '../../../fixtures/town.ts';
import { Clock } from '../../../helpers/clock.ts';
import { fails, ids, pass } from './run.ts';

type Factory = (options: StaticOptions, window: Window) => ImageryProvider;
type Shown = Omit<Awaited<ReturnType<ImageryProvider['getImage']>>, 'source'> & ImageDescriptor;

const HERE: LngLat = [-30, 45];
const LIST = 'https://tour.example.invalid/list.json';
const east = (metres: number, north = 0): LngLat => [HERE[0] + metres / 78_847, HERE[1] + north / 111_132];

interface Sent {
  url: string;
  credentials: string | undefined;
  headers: unknown;
}

function serve(answer: () => { status?: number; body: unknown } | Promise<never>) {
  const sent: Sent[] = [];
  const fetch = (async (url, init) => {
    sent.push({ url: String(url), credentials: init?.credentials, headers: init?.headers });
    await new Promise((resolve) => setImmediate(resolve));
    init?.signal?.throwIfAborted();
    const { status = 200, body } = await answer();
    return new Response(JSON.stringify(body), { status });
  }) as typeof globalThis.fetch;
  return { sent, fetch };
}

function setup(options: StaticOptions, fetch: typeof globalThis.fetch = new World().fetch) {
  const clock = new Clock({ fetch });
  const provider = (staticProvider as Factory)(options, clock.asWindow());
  return { clock, provider, image: async (id: string | number) => (await provider.getImage(id as string)) as unknown as Shown };
}

const item = (id: string | number, lngLat: LngLat, rest: Partial<StaticItem> = {}): StaticItem => ({ id, lngLat, url: `/tour/${id}.jpg`, ...rest });
const row = (count: number, rest: (i: number) => Partial<StaticItem> = () => ({})): StaticItem[] =>
  Array.from({ length: count }, (_, i) => item(`p${i}`, east(6 * i), { sequenceId: 'walk', ...rest(i) }));
const itemOf = (point: TownPoint): StaticItem => ({
  id: point.id,
  lngLat: [...point.lngLat],
  url: `/town/${point.id}.jpg`,
  width: point.width,
  height: point.height,
  hfov: point.pano ? 360 : 70,
  sequenceId: point.sequence,
  capturedAt: new Date(point.time * 1000).toISOString(),
});
const town = TOWN.sequences.flatMap(({ points }) => points.map(itemOf));

test('what the provider says of itself', () => {
  const { provider } = setup({ items: [] });
  assert.equal(provider.name, 'static');
  assert.equal(provider.attribution, '');
  assert.deepEqual(provider.capabilities, {
    links: 'client',
    alternates: 'client',
    nearest: true,
    sequences: true,
    detections: false,
    coverage: false,
    poseQuality: false,
    imageTiles: false,
    report: false,
    blur: false,
    batchSize: 1000,
    maxRadius: 1000,
    headingSemantics: 'image',
  });
  assert.equal(setup({ items: [], attribution: 'Our town' }).provider.attribution, 'Our town');
  assert.equal(setup({ items: [], links: 'items' }).provider.capabilities.links, 'client');
  assert.equal(setup({ items: [], links: 'none' }).provider.capabilities.links, 'none');
});

test('two pictures and nothing else make a tour', async () => {
  const provider = staticProvider({
    items: [
      { id: 'a', lngLat: [29.01, 41.02], url: '/tour/a.jpg', bearing: 90 },
      { id: 'b', lngLat: [29.0101, 41.02], url: '/tour/b.jpg', bearing: 90 },
    ],
  });
  const node = (await provider.getImage('a')) as unknown as Shown;
  assert.equal(node.url, '/tour/a.jpg');
  assert.equal(node.camera, undefined);
  assert.equal(node.projection, undefined);
  assert.equal(node.pose!.bearing, 90);
  assert.equal(node.pose!.bearingSource, 'direct');
  assert.equal(node.sequence, null);
  const { links } = await provider.getLinks!('a');
  assert.deepEqual(links.map(({ imageId, kind }) => [imageId, kind]), [['b', 'continue']]);
  assert.ok(angleDiff(links[0]!.bearing, 90) < 0.1);
});

test('ids of any kind', async () => {
  const kinds = ['a b', 'ß/ü?&#', '日本', "it's", '../x', '0'];
  const { provider } = setup({ items: [...kinds.map((id, i) => item(id, east(i * 20))), item(7, east(500)), item(0.5, east(600)), item('', east(700))] });
  for (const id of kinds) assert.equal((await provider.getImage(id)).id, id);
  assert.equal((await provider.getImage('7')).id, '7');
  assert.equal((await provider.getImage(7 as unknown as string)).id, '7');
  assert.equal((await provider.getNear(HERE, 1000)).length, kinds.length + 1);
  await assert.rejects(provider.getImage('8'), fails('image_not_found', { imageId: '8' }));
  for (const bad of ['', null, undefined, 0.5, {}] as string[]) await assert.rejects(provider.getImage(bad), fails('invalid_id'));
  await assert.rejects(provider.getLinks!('8'), fails('image_not_found'));
});

test('an id that is there twice is the later one', async () => {
  const { provider } = setup({ items: [item('a', HERE, { url: '/old.jpg' }), item('a', east(5), { url: '/new.jpg' })] });
  assert.deepEqual((await provider.getImage('a')).lngLat, east(5));
  assert.equal((await provider.getNear(HERE, 100)).length, 1);
});

test('the size tells what is a panorama, unless the item says it', async () => {
  const cases: [Partial<StaticItem>, string, number?, string?][] = [
    [{ width: 4000, height: 2000 }, 'equirectangular'],
    [{ width: 3998, height: 1999 }, 'perspective', 70, 'default'],
    [{ width: 3998, height: 1999, hfov: 360 }, 'equirectangular'],
    [{ width: 4000, height: 3000, hfov: 81.5 }, 'perspective', 81.5, 'measured'],
    [{ width: 4000, height: 3000 }, 'perspective', 70, 'default'],
    [{ width: 2048, height: 1024, projection: 'equirectangular' }, 'equirectangular'],
    [{ width: 8000, height: 4000, projection: 'perspective' }, 'perspective', 70, 'default'],
  ];
  const { provider, image } = setup({ items: cases.map(([rest], i) => item(`c${i}`, HERE, rest)) });
  const stubs = new Map((await provider.getNear(HERE, 1)).map((stub) => [stub.id, stub]));
  for (const [i, [rest, projection, hfov, hfovSource]] of cases.entries()) {
    const { camera } = await image(`c${i}`);
    const { width, height } = rest as { width: number; height: number };
    assert.deepEqual(camera, { projection, width, height, ...(hfov && { hfov, hfovSource }) });
    assert.equal(stubs.get(`c${i}`)!.projection, projection);
  }
});

test('a picture that is a URL is handed on as a descriptor', async () => {
  const { image } = setup({
    items: [
      item('sized', HERE, { width: 6000, height: 3000, previewUrl: '/tour/small.jpg' }),
      item('told', HERE, { projection: 'equirectangular' }),
    ],
  });
  const sized = await image('sized');
  assert.deepEqual([sized.url, sized.previewUrl, sized.source], ['/tour/sized.jpg', '/tour/small.jpg', undefined]);
  assert.ok(planOf(sized));
  const told = await image('told');
  assert.deepEqual([told.projection, told.camera, told.pose!.cameraHeight], ['equirectangular', undefined, 2]);
});

test('a full source goes through, with the credentials of the provider unless it has its own', async () => {
  const source: ImageSource = {
    key: 'k',
    width: 7680,
    height: 3840,
    levels: [
      { width: 2048, height: 1024, url: '/k/base.jpg' },
      { width: 7680, height: 3840, url: '/k/{col}_{row}.jpg', tileWidth: 960, tileHeight: 960, cols: 8, rows: 4 },
    ],
  };
  const items: StaticItem[] = [
    { id: 'a', lngLat: HERE, source },
    { id: 'b', lngLat: HERE, source: { ...source, credentials: 'omit' } },
  ];
  const { provider, image } = setup({ items });
  assert.equal(provider.capabilities.imageTiles, true);
  const node = await image('a');
  assert.deepEqual(node.source, { credentials: 'same-origin', ...source });
  assert.deepEqual(node.camera, { projection: 'equirectangular', width: 7680, height: 3840 });
  assert.equal(node.url, undefined);
  assert.equal(planOf(node).levels.length, 2);
  assert.equal((await image('b')).source!.credentials, 'omit');
  assert.equal((await setup({ items, credentials: 'include' }).image('a')).source!.credentials, 'include');
});

test('what an item says is in its node', async () => {
  const full = item('a', HERE, {
    bearing: -90,
    cameraHeight: 2.6,
    capturedAt: '2025-06-14T09:12:04Z',
    sequenceId: 'walk',
    frame: 12,
    attribution: 'The town',
    license: { id: 'CC0-1.0' },
    description: 'The town hall',
  });
  const { image } = setup({ items: [full, item('b', HERE, { capturedAt: '2025-06-14 09:12:04' }), item('c', HERE, { capturedAt: '2025-06-14' })] });
  const { pose, ...node } = await image('a');
  assert.deepEqual(node, {
    id: 'a',
    lngLat: HERE,
    capturedAt: '2025-06-14T09:12:04Z',
    capturedAtBasis: 'utc',
    url: '/tour/a.jpg',
    sequence: { id: 'walk', frame: 12 },
    attribution: 'The town',
    license: { id: 'CC0-1.0' },
    description: 'The town hall',
    raw: full,
  });
  assert.deepEqual(pose, {
    bearing: 270,
    bearingSource: 'direct',
    travelBearing: null,
    mountOffset: 0,
    pitch: 0,
    roll: 0,
    cameraHeight: 2.6,
    cameraHeightSource: 'measured',
    hiddenBelow: 0,
    hiddenBelowSource: 'assumed',
    grade: null,
  });
  assert.equal((await image('b')).capturedAtBasis, 'unknown');
  assert.deepEqual([(await image('c')).capturedAtBasis, (await image('c')).capturedAt], ['unknown', '2025-06-14']);
});

test('a pose that was measured can be stated as such', async () => {
  const measured = { bearing: 90, pitch: 2.5, roll: -1, grade: 'A' } as const;
  const { image } = setup({ items: [item('a', HERE, measured), item('b', HERE, { grade: 'A' }), item('c', HERE, { bearing: 9, grade: 'good', pitch: '3' } as object)] });
  const poses = (await Promise.all(['a', 'b', 'c'].map(image))).map(({ pose }) => [pose!.bearing, pose!.pitch, pose!.roll, pose!.grade]);
  assert.deepEqual(poses, [[90, 2.5, -1, 'A'], [null, 0, 0, null], [9, 0, 0, null]]);
  const odd = setup({ items: ['b', ['C'], Object.create(null), { toString: 1 }].map((grade, i) => item(`${i}`, HERE, { bearing: 9, grade } as object)) });
  for (const id of ['0', '1', '2', '3']) assert.equal((await odd.image(id)).pose!.grade, null);
});

test('where no bearing is given the track gives one, on the first call', async () => {
  const { image } = setup({ items: row(8) });
  const { pose } = await image('p3');
  assert.equal(pose!.bearingSource, 'travel');
  assert.ok(angleDiff(pose!.bearing!, 90) < 0.1);
  assert.equal(pose!.bearing, pose!.travelBearing);
  assert.equal(pose!.cameraHeightSource, 'assumed');
  const alone = await setup({ items: [item('x', HERE)] }).image('x');
  assert.deepEqual([alone.pose!.bearing, alone.pose!.bearingSource], [null, 'none']);
});

test('a sequence has the order of the list', async () => {
  const items = row(6, (i) => ({ capturedAt: `2025-01-0${6 - i}T00:00:00Z`, ...(i !== 2 && { frame: 100 - i }) }));
  const { provider } = setup({ items });
  const { sequenceId, frames } = await provider.getSequence!('walk');
  assert.equal(sequenceId, 'walk');
  assert.deepEqual(ids(frames), ['p0', 'p1', 'p2', 'p3', 'p4', 'p5']);
  const { links } = await provider.getLinks!('p2');
  assert.deepEqual(links.map(({ imageId, kind }) => [kind, imageId]), [['next', 'p3'], ['prev', 'p1']]);
  frames.length = 0;
  assert.equal((await provider.getSequence!('walk')).frames.length, 6);
  assert.deepEqual(await provider.getSequence!('other'), { sequenceId: 'other', frames: [] });
});

test('or of the frame numbers, when every item has one', async () => {
  const { provider, image } = setup({ items: row(6, (i) => ({ frame: 100 - 10 * i })) });
  const { frames } = await provider.getSequence!('walk');
  assert.deepEqual(frames.map(({ id, frame }) => [id, frame]), [5, 4, 3, 2, 1, 0].map((i) => [`p${i}`, 100 - 10 * i]));
  const { links } = await provider.getLinks!('p2');
  assert.deepEqual(links.map(({ imageId, kind }) => [kind, imageId]), [['next', 'p1'], ['prev', 'p3']]);
  assert.deepEqual((await image('p2')).sequence, { id: 'walk', frame: 80 });
});

test('links that an item brings along take the place of the computed ones', async () => {
  const items = row(6);
  items[2]!.links = [{ imageId: 'p3' }, { imageId: 'p1' }, { imageId: 'p5' }, { imageId: 'p0' }, { imageId: 'gone' }, { imageId: 'hall', kind: 'continue' }];
  items[4]!.links = [];
  items.push(item('hall', east(12, 40), { width: 4096, height: 2048, capturedAt: '2025-02-03T04:05:06Z' }));
  const { provider } = setup({ items });
  const { links } = await provider.getLinks!('p2');
  assert.deepEqual(links.map(({ imageId, kind }) => [imageId, kind]), [['p3', 'next'], ['p1', 'prev'], ['p5', 'branch'], ['p0', 'branch'], ['hall', 'continue']]);
  const hall = links[4]!;
  assert.deepEqual([hall.projection, hall.capturedAt], ['equirectangular', '2025-02-03T04:05:06Z']);
  assert.equal(hall.bearing, bearingBetween(items[2]!.lngLat, east(12, 40)));
  assert.equal(hall.distance, metresBetween(items[2]!.lngLat, east(12, 40)));
  assert.deepEqual(graphOf(provider)!.links('p2')!.links, links);
  assert.deepEqual((await provider.getLinks!('p4')).links, []);
  assert.deepEqual((await provider.getLinks!('p1')).links.map(({ imageId }) => imageId), ['p2', 'p0']);
});

test('links can come from the items only, or not at all', async () => {
  const items = row(6);
  items[2]!.links = [{ imageId: 'p5' }];
  const given = setup({ items, links: 'items' }).provider;
  assert.deepEqual((await given.getLinks!('p2')).links.map(({ imageId }) => imageId), ['p5']);
  assert.deepEqual((await given.getLinks!('p1')).links, []);
  const none = setup({ items, links: 'none' }).provider;
  assert.deepEqual((await none.getLinks!('p2')).links, []);
  assert.deepEqual(graphOf(none)!.links('p2')!.links, []);
  assert.ok((await none.getImage('p2')).pose.travelBearing !== null);
});

test('over the town the computed links are those of the graph, with the other passes', async () => {
  const { provider, clock } = setup({ items: town });
  const frames = sequence('main-east').points;
  const own = String(frames[10]!.id);
  const { links, alternates } = await provider.getLinks!(own);
  const to = (kind: string) => links.find((link) => link.kind === kind)?.imageId;
  assert.deepEqual([to('next'), to('prev')], [String(frames[11]!.id), String(frames[9]!.id)]);
  assert.ok(alternates.length > 0);
  assert.ok(alternates.every(({ sequenceId }) => sequenceId !== frames[0]!.sequence));
  const kinds = new Set<string>();
  for (const { id } of [...frames, ...sequence('cross').points]) for (const { kind } of (await provider.getLinks!(String(id))).links) kinds.add(kind);
  assert.deepEqual([...kinds].sort(), ['branch', 'continue', 'next', 'prev']);
  assert.deepEqual((await setup({ items: town, links: 'none' }).provider.getLinks!(own)).alternates, alternates);
  assert.equal(clock.pending.timeouts, 0);
});

test('images near a place, nearest first and no further than a kilometre', async () => {
  const { provider } = setup({ items: town });
  const at: LngLat = [...sequence('main-east').points[10]!.lngLat];
  assert.deepEqual(new Set(ids(await provider.getNear(at, 60))), new Set(pointsNear(at, 60).map(({ point }) => String(point.id))));
  const distances = (await provider.getNear(at, 60)).map(({ lngLat }) => metresBetween(at, lngLat));
  assert.deepEqual(distances, [...distances].sort((a, b) => a - b));
  const far = setup({ items: [item('a', HERE), item('b', east(990)), item('c', east(1100))] }).provider;
  assert.deepEqual(ids(await far.getNear(HERE, 5000)), ['a', 'b']);
});

test('the best image near a place, or the nearest', async () => {
  const items = [
    item('flat', east(1), { width: 4000, height: 3000, capturedAt: '2026-01-01T00:00:00Z' }),
    item('old', east(2), { width: 4096, height: 2048, capturedAt: '2020-01-01T00:00:00Z' }),
    item('new', east(9), { width: 4096, height: 2048, capturedAt: '2025-01-01T00:00:00Z' }),
    item('far', east(60), { width: 4096, height: 2048, capturedAt: '2026-01-01T00:00:00Z' }),
  ];
  const { provider } = setup({ items });
  assert.equal((await provider.findNearest!(HERE))!.id, 'new');
  assert.equal((await provider.findNearest!(HERE, { prefer: 'nearest' }))!.id, 'flat');
  assert.equal((await provider.findNearest!(HERE, { radius: 100 }))!.id, 'far');
  assert.equal(await provider.findNearest!([0, 0]), null);
});

test('several images by id, without those that are not there', async () => {
  const { provider } = setup({ items: row(5) });
  const nodes = await provider.getImages!(['p3', 'x', 'p1']);
  assert.deepEqual(nodes.map(({ id }) => id), ['p3', 'p1']);
  assert.deepEqual(nodes[0], await provider.getImage('p3'));
});

test('as many images at once as the provider says it takes', async () => {
  const items = Array.from({ length: 1000 }, (_, i) => item(i, east(240 * (i % 40), 300 * Math.floor(i / 40)), { sequenceId: String(Math.floor(i / 40)), width: 4096, height: 2048 }));
  const { provider } = setup({ items });
  const all = items.map(({ id }) => String(id));
  assert.equal(provider.capabilities.batchSize, all.length);
  const nodes = await provider.getImages!(all);
  assert.deepEqual(nodes.map(({ id }) => id), all);
  assert.deepEqual(graphOf(provider)!.near(HERE, 1000), []);
});

test('the direction of travel in a batch is the one the graph finds', async () => {
  const { provider } = setup({ items: town.map((member, i) => ({ ...member, ...(i % 3 === 0 && { bearing: 7 }) })) });
  const wanted = town.filter((_, i) => i % 10 === 0).map(({ id }) => String(id));
  const nodes = await provider.getImages!(wanted);
  const found = nodes.filter(({ pose }) => pose.travelBearing !== null);
  assert.ok(found.length > 0.8 * wanted.length);
  for (const { id, pose } of found) {
    await provider.getLinks!(id);
    assert.equal(pose.travelBearing, graphOf(provider)!.track(id), id);
    assert.deepEqual((await provider.getImage(id)).pose, pose);
  }
});

const collection: GeoJsonObject = {
  type: 'FeatureCollection',
  name: 'tour',
  features: [
    { type: 'Feature', id: 1, geometry: { type: 'Point', coordinates: [...HERE, 12.5] }, properties: { url: '/1.jpg', bearing: 10, sequenceId: 5 } },
    { type: 'Feature', id: 'row 2', geometry: { type: 'Point', coordinates: east(6) }, properties: { id: 'two', url: '/2.jpg', sequenceId: 5, bearing: 'north' } },
    { type: 'Feature', geometry: { type: 'Point', coordinates: east(12) }, properties: { id: 3, source: { key: '3', width: 100, height: 50, levels: [{ url: '/3.jpg', width: 100, height: 50 }] }, links: [{ imageId: 1 }] } },
    { type: 'Feature', id: 4, geometry: { type: 'LineString', coordinates: [HERE, east(5)] }, properties: { url: '/4.jpg' } },
    { type: 'Feature', id: 5, geometry: null, properties: { url: '/5.jpg', lngLat: HERE } },
    { type: 'Feature', id: 6, geometry: { type: 'Point', coordinates: HERE }, properties: null },
    { type: 'Feature', id: 7, geometry: { type: 'Point', coordinates: ['1', '2'] }, properties: { url: '/7.jpg' } },
    { type: 'Feature', id: 8, geometry: { type: 'Point', coordinates: [0, 91] }, properties: { url: '/8.jpg' } },
    { type: 'Feature', geometry: { type: 'Point', coordinates: HERE }, properties: { url: '/9.jpg' } },
    null as never,
  ],
};

test('a collection may hold other things as well', async () => {
  const { provider, image } = setup({ items: collection });
  assert.deepEqual(ids(await provider.getNear(HERE, 1000)), ['1', 'two', '3']);
  for (const id of ['4', '5', '6', '7', '8']) await assert.rejects(provider.getImage(id), fails('image_not_found'));
  const node = await image(1);
  assert.deepEqual([node.lngLat, node.sequence!.id, node.pose!.bearing], [HERE, '5', 10]);
  assert.equal((await image('two')).pose!.bearingSource, 'travel');
  assert.deepEqual((await provider.getLinks!('3')).links.map(({ imageId, kind }) => [imageId, kind]), [['1', 'branch']]);
  assert.deepEqual(ids((await provider.getSequence!('5')).frames), ['1', 'two']);
});

test('members that cannot be used count as not given', async () => {
  const odd = (id: string, metres: number, rest: object) => ({ id, lngLat: east(metres), url: `/${id}.jpg`, sequenceId: 'walk', ...rest }) as StaticItem;
  const items = [
    odd('a', 0, { links: '[{"imageId":"c"}]', width: '4000', height: '2000', capturedAt: 1_700_000_000_000 }),
    odd('b', 6, { links: [null, 7, {}, { imageId: null }, { imageId: 'd' }], width: 4000, height: 3000, hfov: '81', cameraHeight: '2.5' }),
    odd('c', 12, { links: { imageId: 'a' }, width: 4000, height: 3000, hfov: 190, cameraHeight: -1, frame: '3' }),
    odd('d', 18, { source: { levels: {} }, width: NaN, height: 0, sequenceId: null }),
    odd('e', 24, { source: { key: 'e', width: 100, height: 50, levels: [null] }, bearing: '90' }),
    odd('f', 30, { source: { levels: {} }, url: undefined }),
    odd('g', 36, { url: 7 }),
  ];
  const { provider, image } = setup({ items });
  assert.deepEqual(ids(await provider.getNear(HERE, 1000)), ['a', 'b', 'c', 'd', 'e']);
  assert.equal((await provider.getImages!(['a', 'b', 'c', 'd', 'e'])).length, 5);
  const links = async (id: string) => (await provider.getLinks!(id)).links.map(({ imageId }) => imageId);
  assert.deepEqual([await links('a'), await links('b')], [['b'], ['d']]);
  const [a, b, c, d, e] = await Promise.all(['a', 'b', 'c', 'd', 'e'].map(image));
  assert.deepEqual([a!.camera, a!.capturedAt, a!.raw], [undefined, null, items[0]]);
  assert.deepEqual(b!.camera, { projection: 'perspective', width: 4000, height: 3000, hfov: 70, hfovSource: 'default' });
  assert.deepEqual([b!.pose!.cameraHeight, b!.pose!.cameraHeightSource, c!.pose!.cameraHeight], [1.3, 'assumed', 1.3]);
  assert.deepEqual(c!.camera, b!.camera);
  assert.deepEqual([d!.source, d!.url, d!.camera, d!.sequence], [undefined, '/d.jpg', undefined, null]);
  assert.deepEqual([e!.source, e!.url, e!.pose!.bearingSource], [undefined, '/e.jpg', 'travel']);
});

test('a list behind a URL is read once, on first use', async () => {
  for (const body of [row(4), { type: 'FeatureCollection', features: row(4).map(({ id, lngLat, ...properties }) => ({ type: 'Feature', id, geometry: { type: 'Point', coordinates: lngLat }, properties })) }]) {
    const { sent, fetch } = serve(() => ({ body }));
    const { provider, clock } = setup({ items: LIST }, fetch);
    await clock.settle();
    assert.equal(sent.length, 0);
    const [a, b] = await pass(clock, Promise.all([provider.getImage('p1'), provider.getNear(HERE, 50), provider.getSequence!('walk')]));
    assert.equal(a.id, 'p1');
    assert.equal(b.length, 4);
    await provider.getLinks!('p2');
    assert.deepEqual(sent, [{ url: LIST, credentials: 'same-origin', headers: undefined }]);
  }
});

test('tiles in a list behind a URL are known once it is there', async () => {
  const levels = [{ url: '/b.jpg', width: 10, height: 5 }, { url: '/{col}.jpg', width: 40, height: 20, tileWidth: 10, tileHeight: 10 }];
  const { fetch } = serve(() => ({ body: [{ id: 'a', lngLat: HERE, source: { key: 'a', width: 40, height: 20, levels } }] }));
  const { provider, clock } = setup({ items: LIST }, fetch);
  assert.equal(provider.capabilities.imageTiles, false);
  await pass(clock, provider.getImage('a'));
  assert.equal(provider.capabilities.imageTiles, true);
});

test('a list that failed is asked for again the next time', async () => {
  let status = 503;
  const { sent, fetch } = serve(() => ({ status, body: row(2) }));
  const { provider, clock } = setup({ items: LIST }, fetch);
  await assert.rejects(pass(clock, provider.getImage('p0')), fails('provider_error', { status: 503 }));
  status = 200;
  assert.equal((await pass(clock, provider.getImage('p0'))).id, 'p0');
  assert.equal(sent.length, 2);
});

test('what is not a list fails without throwing', async () => {
  await assert.rejects((staticProvider as () => ImageryProvider)().getImage('a'), fails('invalid_options'));
  for (const items of [undefined, null, {}, { type: 'Feature' }, { type: 'FeatureCollection' }, 7] as unknown as StaticItem[][]) {
    const { provider } = setup({ items });
    await assert.rejects(provider.getImage('a'), fails('invalid_options'));
    await assert.rejects(provider.getNear(HERE, 10), fails('invalid_options'));
  }
  const { fetch } = serve(() => ({ body: { type: 'Topology' } }));
  const { provider, clock } = setup({ items: LIST }, fetch);
  await assert.rejects(pass(clock, provider.getImage('a')), fails('provider_error'));
  const lost = setup({ items: LIST }, serve(() => Promise.reject(new TypeError('lost'))).fetch);
  await assert.rejects(pass(lost.clock, lost.provider.getImage('a')), fails('network'));
});

test('entries of a list that are no pictures at a place are left out', async () => {
  const { provider } = setup({ items: [null, 'a', 7, {}, { id: 'a', lngLat: HERE }, { id: 'b', url: '/b.jpg' }, item('c', HERE)] as StaticItem[] });
  assert.deepEqual(ids(await provider.getNear(HERE, 1000)), ['c']);
});

test('the hook and the credentials hold for the list and for the pictures', async () => {
  const { sent, fetch } = serve(() => ({ body: [item('a', HERE, { previewUrl: '/small.jpg' })] }));
  const { provider, clock } = setup(
    {
      items: LIST,
      credentials: 'include',
      transformRequest: (url, kind) =>
        kind === 'data' ? { url: `${url}?token=1`, headers: { 'x-tour': '1' } } : url.startsWith('/small') ? `${url}?signed` : url === '/open.jpg' ? { url, credentials: 'omit' } : undefined,
    },
    fetch,
  );
  await pass(clock, provider.getImage('a'));
  assert.deepEqual(sent, [{ url: `${LIST}?token=1`, credentials: 'include', headers: { 'x-tour': '1' } }]);
  const hook = provider.transformRequest!;
  assert.deepEqual(hook('/tour/a.jpg', 'image'), { url: '/tour/a.jpg', credentials: 'include' });
  assert.deepEqual(hook('/small.jpg', 'image'), { url: '/small.jpg?signed', credentials: 'include' });
  assert.deepEqual(hook('/open.jpg', 'image'), { url: '/open.jpg', credentials: 'omit' });
  assert.equal(hook('/other.jpg', 'image'), undefined);
});

test('a caller can give up, and the end of the provider reaches all', async () => {
  const { sent, fetch } = serve(() => ({ body: row(3) }));
  const { provider, clock } = setup({ items: LIST }, fetch);
  const control = new AbortController();
  const [left, stayed] = [provider.getImage('p1', { signal: control.signal }), provider.getImage('p1')];
  control.abort('enough');
  await assert.rejects(left, fails('aborted'));
  assert.equal((await pass(clock, stayed)).id, 'p1');
  assert.equal(sent.length, 1);
  await assert.rejects(provider.getImage('p2', { signal: control.signal }), fails('aborted'));
  await assert.rejects(provider.getNear(HERE, 5, { signal: control.signal }), fails('aborted'));
  await assert.rejects(provider.getSequence!('walk', { signal: control.signal }), fails('aborted'));

  const other = setup({ items: LIST }, fetch);
  const pending = other.provider.getNear(HERE, 5);
  other.provider.destroy!();
  await assert.rejects(pending, fails('destroyed'));
  await assert.rejects(other.provider.getImage('p1'), fails('destroyed'));
  await other.clock.settle();
  assert.equal(other.clock.pending.timeouts, 0);
});

test('a list given in the page asks nobody', async () => {
  const world = new World();
  const { provider, clock } = setup({ items: town }, world.fetch);
  for (const { points } of TOWN.sequences) await provider.getImage(String(points[0]!.id), { priority: 'high' });
  await provider.findNearest!([...TOWN.origin]);
  await clock.runUntilIdle();
  assert.equal(world.requests.length, 0);
});
