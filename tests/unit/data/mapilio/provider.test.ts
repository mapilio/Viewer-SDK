import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { BlurArea, ErrorCode, ImageNode, ImageStub, LngLat, MapilioRecord, ViewState } from '../../../../src/types/index.ts';
import { isViewerError } from '../../../../src/shared/errors.ts';
import { metresBetween } from '../../../../src/shared/local.ts';
import { DENSE, denseAnswer } from '../../../fixtures/dense.ts';
import { legacyPhoto } from '../../../fixtures/legacy.ts';
import { cellKey, cellsAround, placeInCells } from '../../../../src/nav/cells.ts';
import type { ClientGraph } from '../../../../src/nav/internal.ts';
import { pointsNear, sequence, TOWN } from '../../../fixtures/town.ts';
import { PRODUCTION_HOSTS, World } from '../../../fixtures/world.ts';
import { Clock } from '../../../helpers/clock.ts';
import { fakeOf, useFakeGraph } from '../fake-graph.ts';
import { setup } from '../setup.ts';
import type { Factory } from '../setup.ts';

useFakeGraph();
const { mapilio } = await import('../../../../src/data/mapilio/provider.ts');

const fails = (code: ErrorCode) => (error: unknown) => isViewerError(error) && error.code === code;
const main = sequence('main-east').points;
const middle = main[Math.floor(main.length / 2)]!;
const id = String(middle.id);
const at: LngLat = [...middle.lngLat];
const ids = (stubs: readonly ImageStub[]) => stubs.map((s) => s.id);
const SEVEN = { id: '7' } as ImageNode;
const cellsOf = (place: LngLat, radius: number) => cellsAround(place, radius).map(({ x, y }) => cellKey(x, y));
const homeOf = (place: LngLat) => placeInCells(place).map(Math.floor).join('/');
const boxes = (world: World) => world.requests.map((r) => new URL(r.url).searchParams.get('CQL_FILTER') ?? '').filter((filter) => filter.startsWith('BBOX'));
const EAST: LngLat = [10, 45.001];
const lone = (i: number): LngLat => [EAST[0] + i * 0.01, EAST[1]];
const counted = (routes: string[]) => Object.fromEntries([...new Set(routes)].map((r) => [r, routes.filter((q) => q === r).length]));

test('what the provider says of itself', () => {
  const { provider, world } = setup(mapilio);
  assert.equal(provider.name, 'mapilio');
  assert.equal(provider.attribution, 'Mapilio');
  assert.deepEqual(provider.capabilities, {
    links: 'client',
    alternates: 'client',
    nearest: true,
    sequences: true,
    detections: false,
    coverage: true,
    poseQuality: true,
    imageTiles: true,
    report: false,
    blur: true,
    batchSize: 1,
    maxRadius: 200,
    headingSemantics: 'mixed',
  });
  assert.equal(provider.getDetections, undefined);
  assert.equal(provider.reportUrl, undefined);
  assert.equal(provider.permalink!(SEVEN, {} as ViewState), 'https://mapilio.com/app?pId=7');
  assert.deepEqual(provider.coverage!(), {
    tiles: ['https://geo.example.invalid/map/{x}/{y}/{z}'],
    minzoom: 6,
    maxzoom: 17,
    pointLayer: 'map_points',
    pointMinzoom: 15,
    idProperty: 'id',
    lineLayer: 'map_roads_line',
  });
  assert.equal(setup(mapilio, { attribution: 'Me' }).provider.attribution, 'Me');
  assert.deepEqual(world.requests, []);
});

test('a request to blur is a report that people and programs can read', async () => {
  const sent: [string, RequestInit][] = [];
  const seen: string[] = [];
  const clock = new Clock({ window: { fetch: (async (url: string, init: RequestInit) => (sent.push([url, init]), new Response(''))) as typeof fetch } });
  const provider = (mapilio as Factory)({ legacyApiUrl: 'https://end.example.invalid', transformRequest: (url, kind) => void seen.push(`${kind} ${url}`) }, clock.asWindow());
  const area = (kind: BlurArea['kind'], box: BlurArea['box']): BlurArea => ({ kind, box });
  const areas = [area('face', [0.51234, 0.4412, 0.5304, 0.4688]), area('plate', [0.99, 0.5, 0.01, 0.51]), area('face', [0, 0, 0.1, 0.1])];
  const ask = (some: BlurArea[]) => provider.requestBlur!({ image: SEVEN, areas: some, view: {} as ViewState, permalink: 'https://host.example.invalid/secret' });
  await ask(areas);
  const [url, { method, body, headers }] = sent[0]!;
  assert.deepEqual([url, method, headers], ['https://end.example.invalid/api/image-report', 'POST', undefined]);
  assert.deepEqual(seen, ['data https://end.example.invalid/api/image-report']);
  assert.deepEqual(Object.fromEntries(body as URLSearchParams), {
    imagery_id: '7',
    message: `Blur request: 2 faces, 1 number plate\nhttps://mapilio.com/app?pId=7\n${JSON.stringify({ blur: areas })}`,
  });
  await ask(Array.from({ length: 10 }, () => area('plate', [0.12345, 0.12345, 0.12345, 0.12345])));
  const { message } = Object.fromEntries(sent[1]![1].body as URLSearchParams) as { message: string };
  assert.ok(message.startsWith('Blur request: 10 number plates\n'));
  assert.ok(message.length < 2000);
});

test('a request to blur that the server refuses fails', async () => {
  const { provider, world } = setup(mapilio);
  world.behave('report', { fail: 500 });
  const request = { image: SEVEN, areas: [], view: {} as ViewState, permalink: '' };
  await assert.rejects(provider.requestBlur!(request), fails('provider_error'));
  provider.destroy!();
  await assert.rejects(provider.requestBlur!(request), fails('destroyed'));
});

test('reports go to an https address only', () => {
  const { provider } = setup(mapilio, { reportUrl: 'https://report.example.invalid/?image={id}' });
  assert.equal(provider.capabilities.report, true);
  assert.equal(provider.reportUrl!(SEVEN), 'https://report.example.invalid/?image=7');
  for (const reportUrl of ['http://report.example.invalid/{id}', 'javascript:alert({id})']) {
    const other = setup(mapilio, { reportUrl }).provider;
    assert.equal(other.capabilities.report, false);
    assert.equal(other.reportUrl, undefined);
  }
});

test('the default addresses are the public ones', async () => {
  const world = new World(PRODUCTION_HOSTS);
  const clock = new Clock({ fetch: world.fetch });
  const provider = (mapilio as Factory)({}, clock.asWindow());
  const work = Promise.all([
    provider.getImage(id),
    provider.getNear(at, 20),
    provider.getSequence!(middle.sequence),
    provider.resolve!({ sequenceId: middle.sequence, legacyIndex: 1 }),
  ]);
  await clock.runUntilIdle();
  await work;
  world.assertNoStrays();
  assert.deepEqual([...new Set(world.requests.map((r) => r.route))].sort(), ['legacy', 'tiles', 'wfs']);
  assert.ok(world.requests.every((r) => r.outcome === 'answered' && Object.keys(r.headers).length === 0));
});

test('an image by id takes one request, and none the second time', async () => {
  const { provider, done, asked, world } = setup(mapilio);
  const [node, same] = await done(Promise.all([provider.getImage(id), provider.getImage(id)]));
  assert.equal(node.id, id);
  assert.deepEqual(node.lngLat, at);
  assert.equal(node.sequence!.id, middle.sequence);
  assert.deepEqual(same, node);
  await done(provider.getImage(id));
  assert.deepEqual(asked(), ['wfs']);
  world.assertNoStrays();
});

test('every public image of the town makes a node', async () => {
  const { provider, done, world } = setup(mapilio);
  for (const point of TOWN.points) {
    const node = (await done(provider.getImage(String(point.id)))) as Awaited<ReturnType<typeof provider.getImage>> & { url?: string };
    if (point.properties.resolution === 'nonexnone') {
      assert.ok(node.url);
      assert.equal(node.camera, undefined);
    } else {
      assert.deepEqual([node.camera!.width, node.camera!.height, node.camera!.projection], [point.width, point.height, point.pano ? 'equirectangular' : 'perspective']);
      assert.ok(node.source!.key);
    }
  }
  world.assertNoStrays();
});

test('ids are checked before anything is asked', async () => {
  const { provider, world } = setup(mapilio);
  for (const bad of ['', '0', '-1', '1.5', '01', '7 OR 1=1', "7'", '1'.repeat(17), null, undefined, {}, 1.5] as string[]) {
    await assert.rejects(provider.getImage(bad), fails('invalid_id'), String(bad));
    await assert.rejects(provider.getLinks!(bad), fails('invalid_id'), String(bad));
  }
  for (const bad of ['', "a'b", 'a b', 'a/b', 'x'.repeat(65), null] as string[]) {
    await assert.rejects(provider.getSequence!(bad), fails('invalid_id'), String(bad));
    await assert.rejects(provider.resolve!({ sequenceId: bad, legacyIndex: 1 }), fails('invalid_id'), String(bad));
  }
  assert.deepEqual(world.requests, []);
});

test('an id given as a whole number is the same image', async () => {
  const { provider, done, asked } = setup(mapilio);
  assert.equal((await done(provider.getImage(middle.id as unknown as string))).id, id);
  await done(provider.getImage(id));
  assert.deepEqual(asked(), ['wfs']);
});

test('an image that is unknown or was left out later is not found', async () => {
  const { provider, done } = setup(mapilio);
  await assert.rejects(done(provider.getImage('1')), (error: unknown) => fails('image_not_found')(error) && (error as { imageId?: string }).imageId === '1');
  const hidden = TOWN.images.find((p) => !TOWN.points.includes(p))!;
  await assert.rejects(done(provider.getImage(String(hidden.id))), fails('image_not_found'));
});

test('images near a place equal the town, nearest first, and stay loaded', async () => {
  const { provider, done, asked, world } = setup(mapilio);
  const found = await done(provider.getNear(at, 60));
  const expected = pointsNear(at, 60).map(({ point }) => String(point.id));
  assert.deepEqual(new Set(ids(found)), new Set(expected));
  assert.equal(found.length, expected.length);
  const distances = found.map((s) => metresBetween(s.lngLat, at));
  assert.deepEqual(distances, [...distances].sort((a, b) => a - b));
  assert.ok(asked().every((route) => route === 'tiles'));
  await done(provider.getNear(at, 60));
  assert.deepEqual(asked(), []);
  world.assertNoStrays();
});

test('no search goes further than 200 metres', async () => {
  const { provider, done } = setup(mapilio);
  const found = await done(provider.getNear(at, 5000));
  assert.ok(found.length > 0);
  assert.ok(found.every((s) => metresBetween(s.lngLat, at) <= 200));
});

test('an image has one record, whether from a tile, from WFS by id or from its sequence', async () => {
  const { provider, done } = setup(mapilio);
  const records = new Map<string, MapilioRecord>();
  for (const place of [at, [...sequence('gallery').points[0]!.lngLat] as LngLat, [...sequence('rig').points[0]!.lngLat] as LngLat, [...sequence('single').points[0]!.lngLat] as LngLat]) {
    for (const stub of await done(provider.getNear(place, 200))) records.set(stub.id, stub.raw as MapilioRecord);
  }
  assert.equal(records.size, TOWN.points.length);
  for (const { id: list } of TOWN.sequences) {
    for (const stub of (await done(provider.getSequence!(list))).frames) assert.deepEqual(stub.raw, records.get(stub.id), stub.id);
  }
  for (const name of ['main-east', 'rig', 'gallery', 'small-pano', 'walk'] as const) {
    const own = String(sequence(name).points[0]!.id);
    assert.deepEqual((await done(provider.getImage(own))).raw, records.get(own));
  }
});

test('the frames of a sequence come in the order they were taken', async () => {
  const { provider, done, asked, world } = setup(mapilio);
  for (const { id: list } of TOWN.sequences) {
    const { sequenceId, frames } = await done(provider.getSequence!(list));
    assert.equal(sequenceId, list);
    const points = TOWN.points.filter((p) => p.sequence === list).sort((a, b) => a.time - b.time || a.id - b.id);
    assert.deepEqual(ids(frames), points.map((p) => String(p.id)));
  }
  asked();
  await done(provider.getSequence!(TOWN.sequences[TOWN.sequences.length - 1]!.id));
  assert.deepEqual(asked(), []);
  const list = await done(provider.getSequence!(middle.sequence));
  list.frames.reverse().length = 1;
  assert.equal((await done(provider.getSequence!(middle.sequence))).frames.length, main.length);
  assert.deepEqual(await done(provider.getSequence!('no-such-sequence')), { sequenceId: 'no-such-sequence', frames: [] });
  world.assertNoStrays();
});

test('the nearest image is a 360° one and the newest of those, or simply the nearest', async () => {
  const { provider, done } = setup(mapilio);
  const hits = pointsNear(at, 50).map(({ point }) => point);
  const best = await done(provider.findNearest!(at));
  const panoramas = hits.filter((p) => p.pano);
  const newest = Math.max(...panoramas.map((p) => p.time));
  assert.equal(best!.projection, 'equirectangular');
  assert.equal(best!.capturedAt!.slice(0, 19), new Date(newest * 1000).toISOString().slice(0, 19));
  assert.equal((await done(provider.findNearest!(at, { prefer: 'nearest' })))!.id, id);
  assert.equal(await done(provider.findNearest!([0, 0], { radius: 100 })), null);
});

test('old links count along the list of the legacy API', async () => {
  const { provider, done, asked } = setup(mapilio);
  for (const { id: sequenceId } of TOWN.sequences) {
    for (const legacyIndex of [1, 2]) {
      const photo = legacyPhoto(sequenceId, legacyIndex);
      assert.equal(await done(provider.resolve!({ sequenceId, legacyIndex })), photo ? String(photo.id) : null, `${sequenceId} ${legacyIndex}`);
    }
  }
  assert.ok(asked().every((route) => route === 'legacy'));
  assert.equal(await done(provider.resolve!({ sequenceId: middle.sequence, legacyIndex: 9999 })), null);
  assert.equal(await done(provider.resolve!({ sequenceId: middle.sequence, legacyIndex: 0 })), null);
  await assert.rejects(done(provider.resolve!({ sequenceId: 'no-such-sequence', legacyIndex: 1 })), fails('network'));
});

test('an answer of the legacy API is not trusted', async () => {
  const { provider, done, world } = setup(mapilio);
  for (const body of ['null', '{"data":{"entries":[{"id":"7 OR 1"}]}}', '{"data":{"entries":[{}]}}', '{"data":{"entries":7}}']) {
    world.behave('legacy', { answer: (_, usual) => ({ ...usual(), body }) });
    await assert.rejects(done(provider.resolve!({ sequenceId: middle.sequence, legacyIndex: 1 })), fails('provider_error'), body);
  }
});

test('links wait for every cell around the image', async () => {
  const { provider, done, asked, world } = setup(mapilio);
  const links = await done(provider.getLinks!(id));
  const frames = TOWN.points.filter((p) => p.sequence === middle.sequence).sort((a, b) => a.time - b.time || a.id - b.id);
  const own = frames.indexOf(middle);
  assert.deepEqual(links.links.map((l) => l.imageId), [String(frames[own + 1]!.id), String(frames[own - 1]!.id)]);
  assert.equal(counted(asked()).wfs, 1);
  assert.deepEqual(fakeOf(provider).missing(id), []);
  await done(provider.getLinks!(id));
  assert.deepEqual(asked(), []);
  world.assertNoStrays();
});

test('once the surroundings are loaded the pose follows the track', async () => {
  const { provider, done, asked } = setup(mapilio);
  const before = await done(provider.getImage(id));
  assert.equal(before.pose.grade, 'D');
  assert.equal(before.pose.bearing, middle.properties.heading);
  await done(provider.getLinks!(id));
  asked();
  const after = await done(provider.getImage(id));
  assert.equal(after.pose.travelBearing, fakeOf(provider).track(id));
  assert.equal(after.pose.bearing, after.pose.travelBearing);
  assert.equal(after.pose.bearingSource, 'travel');
  assert.deepEqual(asked(), []);
});

test('an image that is in no tile yet is asked for with its surroundings and linked', async () => {
  const { provider, done, asked, world } = setup(mapilio);
  const { tile } = DENSE;
  world.behave('tiles', { answer: denseAnswer });
  const links = await done(provider.getLinks!(id));
  assert.equal(counted(asked()).wfs, 2);
  assert.match(new URL(world.requests.filter((r) => r.route === 'wfs')[1]!.url).searchParams.get('CQL_FILTER')!, /^BBOX/);
  assert.equal(links.links.length, 2);
  assert.ok(fakeOf(provider).log.includes(`add ${tile.x}/${tile.y} 19022`));
  await done(provider.getLinks!(id));
  assert.deepEqual(asked(), []);
  world.assertNoStrays();
});

test('a withdrawn image leaves the graph and does not come back with its tile', async () => {
  const { provider, done, world, clock } = setup(mapilio);
  await done(provider.getNear(at, 60));
  const next = String(main[main.indexOf(middle) + 1]!.id);
  assert.ok(fakeOf(provider).near(at, 60).some((s) => s.id === next));
  world.behave('wfs', { when: (r) => r.url.includes(`id%3D${next}`), answer: (_, usual) => ({ ...usual(), body: '{"type":"FeatureCollection","features":[]}' }) });
  await assert.rejects(done(provider.getImage(next)), fails('image_not_found'));
  assert.ok(!ids(await done(provider.getNear(at, 60))).includes(next));
  const links = await done(provider.getLinks!(id));
  assert.ok(!links.links.some((l) => l.imageId === next));
  await clock.run(60_000);
  assert.ok(!ids(await done(provider.getNear(at, 60))).includes(next));
});

test('when a tile fails the images around come from WFS, and the tile is asked for again', async () => {
  const { provider, done, asked, world, clock } = setup(mapilio);
  world.behave('tiles', { fail: 503 });
  const links = await done(provider.getLinks!(id));
  assert.equal(links.links.length, 2);
  assert.equal(counted(asked()).wfs, 2);
  const graph = fakeOf(provider);
  const few = graph.near(at, 140).length;
  world.behave('tiles', {});
  await clock.run(29_000);
  assert.deepEqual(asked(), []);
  let told = 0;
  graph.onChange((changed) => void (told += +changed.includes(id)));
  await clock.run(1_500);
  assert.ok(asked().every((route) => route === 'tiles'));
  assert.ok(told > 0);
  assert.ok(graph.near(at, 140).length > few);
  assert.equal(graph.near(at, 140).length, pointsNear(at, 140).length);
  await clock.run(300_000);
  assert.deepEqual(asked(), []);
  world.assertNoStrays();
});

test('a tile that keeps failing is asked for less and less often', async () => {
  const { provider, done, asked, world, clock } = setup(mapilio);
  world.behave('tiles', { fail: 'network' });
  await done(provider.getLinks!(id));
  const cells = fakeOf(provider).cells.size;
  asked();
  const rounds: number[] = [];
  for (let i = 0; i < 7; i++) {
    await clock.run(30_100);
    rounds.push(asked().length / cells);
  }
  assert.deepEqual(rounds, [1, 0, 1, 0, 0, 0, 1]);
});

test('what WFS gave stays when the tile fails again, and when it arrives without it', async () => {
  const { provider, done, world, clock } = setup(mapilio);
  world.behave('tiles', { fail: 503 });
  await done(provider.getLinks!(id));
  const graph = fakeOf(provider);
  const near = ids(graph.near(at, 40)).sort();
  assert.ok(near.includes(id));
  await clock.run(31_000);
  assert.deepEqual(ids(graph.near(at, 40)).sort(), near);
  world.behave('tiles', { answer: denseAnswer });
  let told = 0;
  graph.onChange((changed) => void (told += +changed.includes(id)));
  await clock.run(61_000);
  assert.ok(told > 0);
  assert.ok(near.every((one) => ids(graph.near(at, 40)).includes(one)));
  assert.ok(graph.near(at, 40).length > near.length);
  assert.equal(graph.links(id)!.links.length, 2);
});

test('an image that both WFS and the tile have is in the graph once', async () => {
  const { provider, done, world, clock } = setup(mapilio);
  world.behave('tiles', { fail: 503 });
  await done(provider.getLinks!(id));
  world.behave('tiles', {});
  await clock.run(31_000);
  const all = ids(fakeOf(provider).near(at, 140));
  assert.equal(new Set(all).size, all.length);
  assert.equal(all.length, pointsNear(at, 140).length);
});

test('one failed tile next to the image is made up for by a box of 60 metres', async () => {
  const point = TOWN.points.find((p) => cellsOf([...p.lngLat], 60).length > 1)!;
  const place: LngLat = [...point.lngLat];
  const other = cellsOf(place, 60).find((key) => key !== homeOf(place))!;
  const { provider, done, world } = setup(mapilio);
  world.behave('tiles', { when: (r) => r.url.includes(`/${other}/`), fail: 503 });
  await done(provider.getLinks!(String(point.id)));
  assert.equal(boxes(world).length, 1);
  const [west, south, east, north] = /^BBOX\(geom,(.*)\)$/.exec(boxes(world)[0]!)![1]!.split(',').map(Number) as [number, number, number, number];
  assert.ok(Math.abs(metresBetween([west, place[1]], [east, place[1]]) - 120) < 0.1);
  assert.ok(Math.abs(metresBetween([place[0], south], [place[0], north]) - 120) < 0.1);
  assert.equal(fakeOf(provider).near(place, 60).length, pointsNear(place, 60).length);
});

test('a box is asked for once until a tile is tried again, also by several callers at a time', async () => {
  const { provider, done, world, clock } = setup(mapilio);
  world.behave('tiles', { fail: 503 });
  await done(Promise.all([provider.getLinks!(id), provider.getLinks!(id), provider.getNear(at, 60)]));
  assert.equal(boxes(world).length, 1);
  const steps = main.slice(5, 10).map((p) => String(p.id));
  for (const step of [...steps, ...steps]) await done(provider.getLinks!(step));
  assert.equal(boxes(world).length, 6);
  await clock.run(31_000);
  await done(provider.getLinks!(id));
  assert.equal(boxes(world).length, 7);
});

test('a withdrawn image is not added over and over', async () => {
  const { provider, done, world } = setup(mapilio);
  world.behave('tiles', { fail: 503 });
  await done(provider.getLinks!(id));
  const graph = fakeOf(provider);
  const next = String(main[main.indexOf(middle) + 1]!.id);
  graph.remove(next);
  const count = () => [...graph.cells.values()].reduce((sum, points) => sum + (points?.length ?? 0), 0);
  for (let i = 0; i < 4; i++) await done(provider.getNear(at, 50 + i));
  const before = count();
  for (let i = 0; i < 4; i++) await done(provider.getNear(at, 40 + i));
  assert.equal(count(), before);
  assert.ok(!ids(graph.near(at, 60)).includes(next));
});

test('a failed tile that nobody needs any more is forgotten, not asked for again', async () => {
  const { provider, done, asked, world, clock } = setup(mapilio);
  world.behave('tiles', { fail: 503 });
  await done(provider.getNear(at, 10));
  asked();
  await clock.run(31_000);
  assert.deepEqual(asked(), []);
  assert.equal(fakeOf(provider).cells.size, 0);
  assert.equal(clock.pending.timeouts, 0);
});

test('only the tile somebody waits in is decoded at once', async () => {
  const breaks = async (priority?: 'low'): Promise<number> => {
    const { provider, done, world, clock } = setup(mapilio);
    world.behave('tiles', { answer: denseAnswer });
    let time = 0;
    let count = 0;
    const { setTimeout } = clock.window;
    Object.defineProperty(clock.window, 'performance', { value: { now: () => (time += 1) } });
    clock.window.setTimeout = ((run: () => void, ms: number) => {
      count += +(ms === 0);
      return setTimeout(run, ms);
    }) as typeof setTimeout;
    await done(provider.getNear([...TOWN.origin], 1, { priority }));
    return count;
  };
  assert.equal(await breaks(), 0);
  assert.ok((await breaks('low')) > 100);
});

test('the class of a sequence reaches the pose, from its list or from the tiles', async () => {
  const point = sequence('cross-phone').points[8]!;
  const own = String(point.id);
  const { provider, done } = setup(mapilio);
  assert.equal((await done(provider.getImage(own))).pose.grade, 'D');
  await done(provider.getSequence!(point.sequence));
  assert.equal((await done(provider.getImage(own))).pose.grade, 'C');
  const other = setup(mapilio);
  await other.done(other.provider.getLinks!(own));
  assert.equal((await other.done(other.provider.getImage(own))).pose.grade, 'C');
});

test('frames without a time come last', async () => {
  const { provider, done, world } = setup(mapilio);
  world.behave('wfs', {
    answer: (_, usual) => {
      const answer = usual();
      const list = JSON.parse(String(answer.body)) as { features: { properties: { id: number; capture_time: string | null } }[] };
      for (const { properties } of list.features) if (properties.id === main[0]!.id) properties.capture_time = null;
      return { ...answer, body: JSON.stringify(list) };
    },
  });
  const { frames } = await done(provider.getSequence!(middle.sequence));
  assert.deepEqual(ids(frames), [...main.slice(1), main[0]!].map((p) => String(p.id)));
});

test('with neither tiles nor WFS there are no links and the first error is told', async () => {
  const { provider, done, world } = setup(mapilio);
  await done(provider.getImage(id));
  world.behave('tiles', { fail: 503 });
  world.behave('wfs', { fail: 500 });
  await assert.rejects(done(provider.getLinks!(id)), fails('provider_error'));
  await assert.rejects(done(provider.getNear(at, 60)), fails('provider_error'));
});

test('a WFS that refuses a request without a JSON body is a failure, not an empty place', async () => {
  const { provider, done, world } = setup(mapilio);
  world.behave('wfs', { answer: (_, usual) => ({ ...usual(), body: '<ServiceExceptionReport/>' }) });
  await assert.rejects(done(provider.getImage(id)), fails('provider_error'));
  for (const body of ['{}', 'null', '[]', '{"features":null}', '{"features":[null]}']) {
    world.behave('wfs', { answer: (_, usual) => ({ ...usual(), body }) });
    await assert.rejects(done(provider.getImage(id)), fails('provider_error'), body);
  }
  world.behave('wfs', { fail: 429 });
  await assert.rejects(done(provider.getImage(id)), fails('rate_limited'));
});

test('sixteen cells are kept, and the graph forgets the others', async () => {
  const { provider, done } = setup(mapilio);
  const graph = fakeOf(provider);
  await done(provider.getLinks!(id));
  const own = [...graph.cells.keys()];
  for (let i = 1; i <= 24; i++) await done(provider.getNear([at[0] + i * 0.01, at[1]], 10));
  assert.ok(graph.cells.size <= 16 + own.length, `${graph.cells.size}`);
  assert.ok(graph.log.some((line) => line.startsWith('remove')));
  assert.ok(own.every((key) => graph.cells.has(key)));
});

test('the tiles around a place that a viewer keeps are not dropped until it leaves', async () => {
  const { provider, done } = setup(mapilio);
  const graph = fakeOf(provider) as unknown as Required<ClientGraph> & ReturnType<typeof fakeOf>;
  const [one, two] = [{}, {}];
  const held = (place: LngLat) => cellsOf(place, 140).filter((key) => graph.cells.has(key)).length;
  const elsewhere = async () => {
    for (let i = 0; i < 24; i++) await done(provider.getNear(lone(i), 10));
  };
  const [here, there] = [lone(50), lone(60)];
  for (const place of [here, there]) await done(provider.getNear(place, 140));
  graph.retain(one, here);
  graph.retain(two, there);
  await elsewhere();
  assert.deepEqual([held(here), held(there)], [here, there].map((place) => cellsOf(place, 140).length));
  graph.retain(one, there);
  graph.retain(two, null);
  await elsewhere();
  assert.deepEqual([held(here), held(there)], [0, cellsOf(there, 140).length]);
  graph.retain(one, null);
  await elsewhere();
  assert.equal(held(there), 0);
  assert.equal(graph.cells.size, 16);
});

test('an image that is opened, or whose links are asked for, counts as in use', async () => {
  for (const how of ['open', 'links', 'prefetch'] as const) {
    const { provider, done } = setup(mapilio);
    const graph = fakeOf(provider);
    await done(provider.getNear(at, 200));
    if (how === 'open') await done(provider.getImage(id, { priority: 'high' }));
    else await done(provider.getLinks!(id, how === 'links' ? {} : { priority: 'low' }));
    for (let i = 0; i < 24; i++) await done(provider.getNear(lone(i), 10));
    assert.equal(cellsOf(at, 140).every((key) => graph.cells.has(key)), how !== 'prefetch', how);
  }
});

test('the caches hold sixteen cells, two hundred images and four sequences', async () => {
  const { provider, done, asked } = setup(mapilio);
  const twice = async (work: () => Promise<unknown>, first: number): Promise<void> => {
    await work();
    assert.equal(asked().length, first);
    await work();
    assert.deepEqual(asked(), []);
  };
  await twice(async () => {
    for (let i = 0; i < 16; i++) await done(provider.getNear(lone(i), 1));
  }, 16);
  await twice(async () => {
    for (const point of TOWN.points.slice(0, 200)) await done(provider.getImage(String(point.id)));
  }, 200);
  await twice(async () => {
    for (const { id: list } of TOWN.sequences.slice(0, 4)) await done(provider.getSequence!(list));
  }, 4);
});

test('an image of a sequence that is loaded is not asked for', async () => {
  const { provider, done, asked } = setup(mapilio);
  const alone = await done(provider.getImage(id));
  const fresh = setup(mapilio);
  const { frames } = await fresh.done(fresh.provider.getSequence!(middle.sequence));
  fresh.asked();
  const found = await fresh.done(fresh.provider.getImage(id));
  assert.deepEqual(fresh.asked(), []);
  assert.deepEqual([found.id, found.lngLat, found.camera, found.source], [alone.id, alone.lngLat, alone.camera, alone.source]);
  for (const stub of frames) await fresh.done(fresh.provider.getImage(stub.id));
  assert.deepEqual(fresh.asked(), []);
  assert.equal(asked().length, 1);
});

test('requests carry no header and no credentials, and those of one place are shared', async () => {
  const seen: RequestInit[] = [];
  const world = new World();
  const clock = new Clock({
    fetch: ((url: string, init: RequestInit) => {
      seen.push(init);
      return world.fetch(url, init);
    }) as typeof fetch,
  });
  const provider = (mapilio as Factory)({ tileUrl: 'https://geo.example.invalid/map/{x}/{y}/{z}', wfsUrl: 'https://geo.example.invalid/mapilio/ows' }, clock.asWindow());
  const all = Promise.all([provider.getLinks!(id), provider.getNear(at, 60), provider.getLinks!(id)]);
  await clock.run(100);
  await all;
  assert.equal(new Set(world.requests.map((r) => r.url)).size, world.requests.length);
  assert.ok(seen.every(({ credentials, headers }) => credentials === 'omit' && headers === undefined));
});

test('the host sees every request before it goes out', async () => {
  const kinds: string[] = [];
  const { provider, done, world } = setup(
    mapilio,
    {
      transformRequest(url, kind) {
        kinds.push(`${kind} ${new URL(url).host}`);
        return { url, headers: { 'x-key': 'k' } };
      },
    },
    { allowHeaders: { geo: ['x-key'], legacy: ['x-key'] } },
  );
  await done(provider.getImage(id));
  await done(provider.getNear(at, 10));
  await done(provider.resolve!({ sequenceId: middle.sequence, legacyIndex: 1 }));
  assert.deepEqual([...new Set(kinds)], ['data geo.example.invalid', 'tile geo.example.invalid', 'data end.example.invalid']);
  assert.ok(world.requests.every((r) => r.headers['x-key'] === 'k'));
  assert.equal(typeof provider.transformRequest, 'function');
  world.assertNoStrays();
});

test('credentials are the choice of the host, for data and pictures', async () => {
  const seen: (string | undefined)[] = [];
  const world = new World();
  const clock = new Clock({
    fetch: ((url: string, init: RequestInit) => {
      seen.push(init.credentials);
      return world.fetch(url, { ...init, credentials: 'omit' });
    }) as typeof fetch,
  });
  const provider = (mapilio as Factory)({ wfsUrl: 'https://geo.example.invalid/mapilio/ows', imageHost: 'https://cdn.example.invalid', credentials: 'include' }, clock.asWindow());
  const work = provider.getImage(id);
  await clock.run(5);
  assert.equal((await work).source!.credentials, 'include');
  assert.deepEqual(seen, ['include']);
});

test('a zoom that no tile has is brought to one that has points', async () => {
  for (const [tileZoom, zoom] of [[16.4, 16], [NaN, 17], [18, 17], [3, 15]] as const) {
    const { provider, done, world } = setup(mapilio, { tileZoom });
    assert.equal((await done(provider.getNear(at, 60))).length, pointsNear(at, 60).length);
    assert.ok(world.requests.every((r) => r.url.endsWith(`/${zoom}`)));
    world.assertNoStrays();
  }
});

test('one tile of a lower zoom serves all its cells', async () => {
  const { provider, done, asked } = setup(mapilio, { tileZoom: 15 });
  const found = await done(provider.getNear(at, 60));
  assert.equal(found.length, pointsNear(at, 60).length);
  assert.ok(asked().length <= 2);
});

test('a caller who gives up gets aborted and the request with him', { timeout: 5_000 }, async () => {
  const { provider, world, clock } = setup(mapilio);
  world.behave('wfs', { hang: true });
  const controller = new AbortController();
  const work = assert.rejects(provider.getImage(id, { signal: controller.signal }), fails('aborted'));
  await clock.settle();
  controller.abort();
  await work;
  await clock.settle();
  assert.deepEqual(world.requests.map((r) => r.outcome), ['aborted']);
});

test('a search that is given up ends', { timeout: 5_000 }, async () => {
  const { provider, world, clock } = setup(mapilio);
  world.behave('tiles', { hang: true });
  const controller = new AbortController();
  const work = assert.rejects(provider.findNearest!(at, { signal: controller.signal }), fails('aborted'));
  await clock.settle();
  controller.abort();
  await work;
  await clock.settle();
  assert.ok(world.requests.length > 0);
  assert.ok(world.requests.every((r) => r.outcome === 'aborted'));
});

test('destroy ends every kind of request at once', { timeout: 5_000 }, async () => {
  const { provider, world, clock } = setup(mapilio);
  world.behave('tiles', { fail: 503 });
  world.behave('wfs', { when: (r) => r.url.includes('BBOX') || r.url.includes('sequence_uuid'), hang: true });
  world.behave('legacy', { hang: true });
  const waiting = [
    provider.getLinks!(id),
    provider.getNear(at, 30),
    provider.findNearest!(at),
    provider.getSequence!(middle.sequence),
    provider.resolve!({ sequenceId: middle.sequence, legacyIndex: 1 }),
  ].map((work) => assert.rejects(work, fails('destroyed')));
  for (let i = 0; i < 10; i++) await clock.run(1);
  world.behave('tiles', { hang: true });
  waiting.push(assert.rejects(provider.getNear(lone(0), 1), fails('destroyed')));
  await clock.settle();
  const open = world.requests.filter((r) => r.outcome === 'open').map((r) => r.route);
  assert.deepEqual([...new Set(open)].sort(), ['legacy', 'tiles', 'wfs']);
  provider.destroy!();
  await Promise.all(waiting);
  await clock.settle();
  assert.ok(world.requests.every((r) => r.outcome !== 'open'));
  assert.equal(clock.pending.timeouts, 0);
});

test('destroy during a repair is not taken for a repair that failed', { timeout: 5_000 }, async () => {
  const point = TOWN.points.find((p) => cellsOf([...p.lngLat], 60).length > 1)!;
  const place: LngLat = [...point.lngLat];
  const other = cellsOf(place, 60).find((key) => key !== homeOf(place))!;
  const { provider, world, clock } = setup(mapilio);
  world.behave('tiles', { when: (r) => r.url.includes(`/${other}/`), fail: 503 });
  world.behave('wfs', { when: (r) => r.url.includes('BBOX'), hang: true });
  const waiting = [provider.getNear(place, 60), provider.getLinks!(String(point.id))].map((work) => assert.rejects(work, fails('destroyed')));
  await clock.run(20);
  assert.equal(boxes(world).length, 1);
  provider.destroy!();
  await Promise.all(waiting);
});

test('a destroyed provider refuses every call and stays empty', async () => {
  const { provider, world, done, clock } = setup(mapilio);
  await done(provider.getLinks!(id));
  await done(provider.getSequence!(middle.sequence));
  const count = world.requests.length;
  provider.destroy!();
  const calls = [
    () => provider.getImage(id),
    () => provider.getLinks!(id),
    () => provider.getNear(at, 30),
    () => provider.findNearest!(at),
    () => provider.getSequence!(middle.sequence),
    () => provider.resolve!({ sequenceId: middle.sequence, legacyIndex: 1 }),
  ];
  for (const call of calls) await assert.rejects(call(), fails('destroyed'));
  await clock.run(300_000);
  assert.equal(world.requests.length, count);
  assert.equal(clock.pending.timeouts, 0);
  assert.equal(fakeOf(provider).cells.size, 0);
});

test('after destroy nothing is asked any more', async () => {
  const { provider, world, done, clock } = setup(mapilio);
  world.behave('tiles', { fail: 503 });
  await done(provider.getLinks!(id));
  const count = world.requests.length;
  provider.destroy!();
  await clock.run(200_000);
  assert.equal(world.requests.length, count);
  assert.equal(clock.pending.timeouts, 0);
  assert.equal(fakeOf(provider).cells.size, 0);
});
