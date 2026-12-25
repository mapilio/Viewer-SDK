import assert from 'node:assert/strict';
import { test } from 'node:test';
import { planOf } from '../../../../src/core/load/source.ts';
import { stac } from '../../../../src/data/stac/provider.ts';
import { cellsAround } from '../../../../src/nav/cells.ts';
import { graphOf } from '../../../../src/nav/graph.ts';
import { angleDiff, RAD } from '../../../../src/shared/angles.ts';
import { cameraFor } from '../../../../src/shared/camera.ts';
import { bearingBetween, fromLocal, localFrame, metresBetween } from '../../../../src/shared/local.ts';
import type { ImageDescriptor, ImageryProvider, LngLat, StacOptions } from '../../../../src/types/index.ts';
import { azimuthOf, pictureUrl, pointOfItem, STAC_LICENCE, STAC_ROOT, StacHost, stacId, stacItem } from '../../../fixtures/stac.ts';
import type { StacFixtureItem, StacOptions as HostOptions } from '../../../fixtures/stac.ts';
import { pointsNear, sequence, TOWN } from '../../../fixtures/town.ts';
import type { TownPoint, TownSequenceName } from '../../../fixtures/town.ts';
import { Clock } from '../../../helpers/clock.ts';
import { fails, ids, pass } from '../static/run.ts';

type Factory = (options: StacOptions, window: Window) => ImageryProvider;
type Shown = Omit<Awaited<ReturnType<ImageryProvider['getImage']>>, 'source'> & ImageDescriptor;

function setup(options: Partial<StacOptions> = {}, hostOptions: HostOptions = {}, host = new StacHost(hostOptions)) {
  const clock = new Clock({ fetch: host.fetch });
  const provider = (stac as Factory)({ url: STAC_ROOT, ...options }, clock.asWindow());
  let seen = 0;
  const done = <T>(promise: Promise<T>) => pass(clock, promise);
  return {
    host,
    clock,
    provider,
    done,
    image: async (point: TownPoint) => (await done(provider.getImage(stacId(point)))) as unknown as Shown,
    asked(): string[] {
      const list = host.asked.slice(seen);
      seen = host.asked.length;
      return list;
    },
  };
}

const own = sequence('main-east').points;
const middle = own[10]!;
const at: LngLat = [...middle.lngLat];
const first = (name: TownSequenceName): TownPoint => sequence(name).points[0]!;
const items = (change: (item: any) => void) => (body: { features?: StacFixtureItem[] }) => {
  body.features?.forEach(change);
  return body;
};
const kinds = (links: readonly { kind: string; imageId: string }[]) => links.map(({ kind, imageId }) => [kind, imageId]);

test('what the provider says of itself', async () => {
  const { provider, clock, host, image } = setup();
  assert.equal(provider.name, 'stac');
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
    batchSize: 50,
    maxRadius: 200,
    headingSemantics: 'image',
  });
  assert.equal(setup({ attribution: 'The town' }).provider.attribution, 'The town');
  await clock.settle();
  assert.deepEqual(host.requests, []);
  await image(first('cross-phone'));
  assert.equal(provider.capabilities.imageTiles, false);
  await image(middle);
  assert.equal(provider.capabilities.imageTiles, true);
});

test('the landing page is read once, on first use, and leads to the rest', async () => {
  for (const relative of [false, true]) {
    const { provider, done, asked, host } = setup({}, { relative });
    await done(Promise.all([provider.getImage(stacId(middle)), provider.getImage(stacId(middle)), provider.getNear(at, 20)]));
    await done(provider.getSequence!(middle.sequence));
    const [landing, ...rest] = asked();
    assert.equal(landing, '');
    assert.equal(rest.length, 3);
    assert.equal(rest[0], `/search?ids=${stacId(middle)}&limit=1`);
    assert.match(rest[1]!, /^\/search\?bbox=[-\d.,]+&limit=10000$/);
    assert.equal(rest[2], `/collections/${middle.sequence}/items?limit=1000`);
    await done(provider.getImage(stacId(middle)));
    assert.deepEqual(asked(), []);
    assert.ok(host.requests.every(({ credentials }) => credentials === 'same-origin'));
    host.assertNoStrays();
  }
});

test('a server without a link to its collections has them in the usual place', async () => {
  const { provider, done, host } = setup({ url: `${STAC_ROOT}/` });
  host.behave({ first: 1, answer: (body) => ({ ...body, links: body.links.filter(({ rel }: { rel: string }) => rel !== 'data') }) });
  assert.equal((await done(provider.getSequence!(middle.sequence))).frames.length, own.length);
});

test('a link to the collections may end in a slash or carry a query', async () => {
  for (const [tail, path] of [['/', 'items?limit=1000'], ['?token=a/b', 'items?token=a/b&limit=1000'], ['/?token=a', 'items?token=a&limit=1000']] as const) {
    const { provider, done, host, asked } = setup();
    host.behave({ first: 1, answer: (body) => ({ ...body, links: body.links.map((link: any) => (link.rel === 'data' ? { ...link, href: link.href + tail } : link)) }) });
    await done(provider.getSequence!(middle.sequence)).catch(() => {});
    assert.equal(asked()[1], `/collections/${middle.sequence}/${path}`);
  }
});

test('the address of the server may be a path of the page', async () => {
  for (const relative of [false, true]) {
    const host = new StacHost({ relative });
    const window = { document: { baseURI: 'https://stac.example.invalid/tour/index.html' } };
    const clock = new Clock({ fetch: host.fetch, window });
    const provider = (stac as Factory)({ url: '/api' }, clock.asWindow());
    host.behave({ when: /ids=/, answer: items((item) => Object.values<{ href: string }>(item.assets).forEach((asset) => (asset.href = asset.href.replace(/^https:\/\/[^/]+/, '')))) });
    const { source } = await pass(clock, provider.getImage(stacId(middle)));
    assert.equal(source!.levels[0]!.url, pictureUrl(middle, 'sd.jpg'));
    assert.equal((await pass(clock, provider.getSequence!(middle.sequence))).frames.length, own.length);
    host.assertNoStrays();
  }
  const { provider, host } = setup({ url: '/api' });
  await assert.rejects(provider.getImage(stacId(middle)), fails('invalid_options'));
  assert.equal(host.requests.length, 0);
  for (const options of [undefined, null, {}, { url: '' }, { url: 7 }] as unknown as StacOptions[]) assert.throws(() => stac(options), fails('invalid_options'));
});

test('what is not a STAC API of version 1 is refused, and asked again the next time', async () => {
  for (const change of [{ stac_version: '0.9.0' }, { stac_version: undefined }, { links: [] }, { links: undefined }]) {
    const { provider, done, host } = setup();
    host.behave({ first: 1, answer: (body) => ({ ...body, ...change }) });
    await assert.rejects(done(provider.getImage(stacId(middle))), fails('provider_error'));
    assert.equal(host.requests.length, 1);
    assert.equal((await done(provider.getImage(stacId(middle)))).id, stacId(middle));
  }
});

test('every picture of the town makes a node, and a manifest the loader takes', async () => {
  const { image, host } = setup();
  for (const point of TOWN.points) {
    const node = await image(point);
    const sized = point.properties.resolution !== 'nonexnone';
    assert.deepEqual(node.lngLat, [...point.lngLat]);
    if (sized) assert.deepEqual([node.camera!.width, node.camera!.height, node.camera!.projection], [point.width, point.height, point.pano ? 'equirectangular' : 'perspective']);
    else assert.deepEqual([node.camera, node.projection], [undefined, 'perspective']);
    assert.equal(!!node.source, sized, String(point.id));
    if (!node.source) assert.deepEqual([node.url, node.previewUrl], [pictureUrl(point, 'sd.jpg'), pictureUrl(point, 'thumb.jpg')]);
    assert.ok(planOf(node));
  }
  host.assertNoStrays();
});

test('the size decides about a picture of which the server says neither size nor angle', async () => {
  const lens = (field_of_view?: number) =>
    items((item) => {
      item.properties['pers:interior_orientation'] = field_of_view === undefined ? undefined : { field_of_view };
      delete item.asset_templates;
    });
  for (const [angle, projection] of [[undefined, undefined], [360, 'equirectangular'], [65, 'perspective']] as const) {
    const { image, host } = setup();
    host.behave({ when: /search/, answer: lens(angle) });
    const node = await image(middle);
    assert.deepEqual([node.camera, node.source, node.projection], [undefined, undefined, projection]);
    assert.equal(cameraFor(node, { width: 6000, height: 3000 }).projection, projection ?? 'equirectangular');
  }
});

test('the levels of a panorama and of a photo', async () => {
  const { image } = setup({ credentials: 'include' });
  const rig = first('rig');
  assert.deepEqual((await image(rig)).source, {
    key: `${stacId(rig)}/2026-06-02T08:00:00+00:00`,
    width: 8192,
    height: 4096,
    levels: [
      { width: 2048, height: 1024, url: pictureUrl(rig, 'sd.jpg') },
      { width: 8192, height: 4096, url: pictureUrl(rig, 'tiles/{col}_{row}.jpg'), tileWidth: 512, tileHeight: 512, cols: 16, rows: 8 },
    ],
    poster: pictureUrl(rig, 'thumb.jpg'),
    credentials: 'include',
    fallback: { url: pictureUrl(rig, 'hd.jpg'), width: 8192, height: 4096 },
  });
  const photo = first('cross-phone-wide');
  assert.deepEqual((await image(photo)).source!.levels, [
    { width: 2048, height: 1536, url: pictureUrl(photo, 'sd.jpg') },
    { width: 4032, height: 3024, url: pictureUrl(photo, 'hd.jpg') },
  ]);
  const upright = TOWN.points.find(({ width, height }) => height > width && width > 2048)!;
  assert.deepEqual((await image(upright)).source!.levels, [
    { width: 2048, height: Math.round((2048 * upright.height) / upright.width), url: pictureUrl(upright, 'sd.jpg') },
    { width: upright.width, height: upright.height, url: pictureUrl(upright, 'hd.jpg') },
  ]);
  const small = first('small-flat');
  assert.deepEqual((await image(small)).source!.levels, [{ width: 1920, height: 960, url: pictureUrl(small, 'sd.jpg') }]);
});

test('a field of view of 360 degrees makes a panorama of any size', async () => {
  const { image, host } = setup();
  host.behave({
    when: /search/,
    answer: items((item) => {
      Object.assign(item.properties['pers:interior_orientation'], { sensor_array_dimensions: [6000, 2000], field_of_view: 360 });
      delete item.asset_templates;
    }),
  });
  const { camera, pose, source } = await image(first('cross-phone'));
  assert.deepEqual([camera!.projection, pose!.cameraHeight, source!.levels.length], ['equirectangular', 2, 2]);
});

test('a part of a panorama is shown flat, at an angle that a flat picture can have', async () => {
  const { image, host } = setup();
  host.behave({
    when: /search/,
    answer: items((item) => {
      Object.assign(item.properties['pers:interior_orientation'], { sensor_array_dimensions: [9000, 2000], field_of_view: 270 });
      delete item.asset_templates;
    }),
  });
  assert.deepEqual((await image(middle)).camera, { projection: 'perspective', width: 9000, height: 2000, hfov: 70, hfovSource: 'default' });
});

test('a tile matrix as other servers may write it', async () => {
  const { image, host } = setup();
  const matrix = (identifier: string, cols: number) => ({ identifier, tileWidth: 960, tileHeight: 960, matrixWidth: cols, matrixHeight: cols / 2 });
  host.behave({
    when: /search/,
    answer: items((item) => {
      item.properties['tiles:tile_matrix_sets'] = { own: { tileMatrix: [matrix('small', 4), matrix('big', 8)] } };
      item.properties['pers:interior_orientation'].sensor_array_dimensions = [7600, 3800];
      item.asset_templates.tiles.href = '/t/{TileMatrixSet}/{TileMatrix}/{TileRow}/{TileCol}';
      item.assets = { a: { href: '/a.jpg', roles: ['data', 'x'] }, b: { href: '/b.jpg', roles: ['visual'] }, c: { href: '/c.jpg' } };
    }),
  });
  const { source } = await image(middle);
  assert.deepEqual([source!.width, source!.height, source!.poster], [7600, 3800, undefined]);
  assert.deepEqual(source!.levels[0], { width: 2048, height: 1024, url: 'https://stac.example.invalid/b.jpg' });
  assert.equal(source!.levels[1]!.url, 'https://stac.example.invalid/t/own/big/{row}/{col}');
  assert.equal(source!.fallback!.url, 'https://stac.example.invalid/a.jpg');
  host.behave({ when: /search/, answer: items((item) => (item.properties['pers:interior_orientation'].sensor_array_dimensions = [6000, 3000])) });
  assert.deepEqual([(await image(own[11]!)).source!.width, (await image(own[12]!)).camera!.height], [7680, 3840]);
});

test('the pose, the lens and the licence come from the item', async () => {
  const { image } = setup();
  const node = await image(middle);
  assert.deepEqual(node.pose, {
    bearing: azimuthOf(middle),
    bearingSource: 'direct',
    travelBearing: null,
    mountOffset: 0,
    pitch: 0,
    roll: 0,
    cameraHeight: 2,
    cameraHeightSource: 'assumed',
    hiddenBelow: 0,
    hiddenBelowSource: 'assumed',
    grade: null,
  });
  assert.deepEqual([node.capturedAt, node.capturedAtBasis], [stacItem(middle).properties.datetime, 'utc']);
  assert.deepEqual(node.sequence, { id: middle.sequence, frame: middle.order + 1 });
  assert.deepEqual(node.license, STAC_LICENCE);
  assert.deepEqual(node.contributor, { name: 'town-account-9001' });
  assert.equal('attribution' in node || 'device' in node, false);
  assert.equal((node.raw as StacFixtureItem).id, node.id);
  const phone = await image(first('cross-phone'));
  assert.deepEqual(phone.camera, { projection: 'perspective', width: 4000, height: 2256, hfov: 76, hfovSource: 'stored' });
  assert.deepEqual(phone.device, { make: 'Samplephone', model: 'SP-1' });
  const flat = await image(first('small-flat'));
  assert.ok(flat.camera!.projection === 'perspective' && flat.camera!.hfovSource === 'default');
});

test('an item that says little is shown all the same', async () => {
  const { provider, image, host } = setup();
  host.behave({
    when: /search/,
    answer: items((item) => {
      item.properties = { datetime: null, providers: [{ name: 'A', roles: ['host'] }, { name: 'B' }] };
      delete item.providers;
      delete item.collection;
      delete item.links;
      delete item.asset_templates;
      delete item.assets.sd;
      delete item.assets.thumb;
    }),
  });
  const node = await image(middle);
  assert.deepEqual([node.url, node.previewUrl, node.source], [pictureUrl(middle, 'hd.jpg'), undefined, undefined]);
  assert.deepEqual([node.capturedAt, node.capturedAtBasis, node.sequence, node.pose!.bearingSource], [null, 'unknown', null, 'none']);
  assert.equal((node as { attribution?: string }).attribution, 'A, B');
  assert.equal('license' in node || 'contributor' in node, false);
  assert.deepEqual(provider.transformRequest!(pictureUrl(middle, 'hd.jpg'), 'image'), { url: pictureUrl(middle, 'hd.jpg'), credentials: 'same-origin' });
  assert.equal(provider.transformRequest!(pictureUrl(middle, 'sd.jpg'), 'image'), undefined);
});

test('items without an id or a place are no pictures', async () => {
  const { provider, done, host } = setup();
  let count = 0;
  host.behave({
    when: /bbox/,
    answer: (body) => {
      const { features } = body;
      count = features.length;
      features[0].geometry = null;
      features[1].geometry = { type: 'Polygon', coordinates: [[at]] };
      delete features[2].id;
      features[3].properties = null;
      features.push(null);
      return body;
    },
  });
  assert.ok((await done(provider.getNear(at, 200))).length <= count - 4);
});

test('images near a place, nearest first, in the collections that are wanted', async () => {
  const { provider, done, host } = setup();
  const found = await done(provider.getNear(at, 60));
  assert.deepEqual(new Set(ids(found)), new Set(pointsNear(at, 60).map(({ point }) => stacId(point))));
  const distances = found.map(({ lngLat }) => metresBetween(at, lngLat));
  assert.deepEqual(distances, [...distances].sort((a, b) => a - b));
  const { raw, ...stub } = found[0]!;
  assert.deepEqual(stub, {
    id: stacId(middle),
    lngLat: at,
    sequenceId: middle.sequence,
    frame: middle.order + 1,
    capturedAt: stacItem(middle).properties.datetime,
    projection: 'equirectangular',
    heading: azimuthOf(middle),
  });
  assert.equal((raw as StacFixtureItem).collection, middle.sequence);
  assert.ok((await done(provider.getNear(at, 5000))).every(({ lngLat }) => metresBetween(at, lngLat) <= 200));

  const wanted = [first('main-west').sequence, first('rig').sequence];
  const some = setup({ collections: wanted });
  const near = await some.done(some.provider.getNear(at, 100));
  assert.deepEqual(new Set(near.map(({ sequenceId }) => sequenceId)), new Set(wanted));
  assert.ok(some.asked()[1]!.endsWith(`&collections=${wanted.join()}&limit=10000`));
  await assert.rejects(some.done(some.provider.getImage(stacId(middle))), fails('image_not_found'));
  host.assertNoStrays();
});

test('lists go on by the links of the server', async () => {
  for (const relative of [false, true]) {
    const { provider, done, asked, host } = setup({}, { page: 20, relative });
    const expected = pointsNear(at, 100).map(({ point }) => stacId(point));
    const found = await done(provider.getNear(at, 100));
    assert.deepEqual(new Set(ids(found)), new Set(expected));
    assert.equal(found.length, expected.length);
    assert.ok(asked().filter((path) => path.includes('token=')).length > 3);
    const { frames } = await done(provider.getSequence!(middle.sequence));
    assert.deepEqual(ids(frames), own.map(stacId));
    assert.equal(asked().length, Math.ceil(own.length / 20));
    host.assertNoStrays();
  }
});

test('a server whose pages lead in a circle, or on into nothing, is left at some point', async () => {
  const { provider, done, host } = setup();
  const next = { rel: 'next', href: `${STAC_ROOT}/collections/${middle.sequence}/items?limit=1000` };
  host.behave({ when: /items/, answer: (body) => ({ ...body, links: [next] }) });
  assert.deepEqual(ids((await done(provider.getSequence!(middle.sequence))).frames), own.map(stacId));
  assert.equal(host.requests.length, 2);
  host.behave({ when: /items/, answer: () => ({ features: [], links: [next] }) });
  await done(provider.getSequence!(first('rig').sequence));
  assert.equal(host.requests.length, 3);
  let pages = 0;
  host.behave({ when: /items/, answer: (body) => ({ ...body, links: [{ rel: 'next', href: `${next.href}&page=${pages++}` }] }) });
  await done(provider.getSequence!(first('lane').sequence));
  assert.equal(host.requests.length, 103);
});

test('a list that goes on only for those who send a body is no answer', async () => {
  const { provider, done, host } = setup({}, { page: 20 });
  const change = (also: boolean) => (body: any) => ({
    ...body,
    links: body.links.flatMap((link: any) => (link.rel === 'next' ? [{ ...link, method: 'POST', body: {} }, ...(also ? [link] : [])] : link)),
  });
  host.behave({ when: /items|bbox/, answer: change(false) });
  await assert.rejects(done(provider.getSequence!(middle.sequence)), fails('provider_error'));
  await assert.rejects(done(provider.getNear(at, 100)), fails('provider_error'));
  host.behave({ when: /items/, answer: change(true) });
  assert.equal((await done(provider.getSequence!(middle.sequence))).frames.length, own.length);
});

test('a sequence by rank, or by time where ranks are missing', async () => {
  const { provider, done, asked, host } = setup();
  host.behave({
    when: /items/,
    first: 1,
    answer: items((item) => (item.properties['geovisio:rank_in_collection'] *= -1)),
  });
  const turned = first('cross').sequence;
  assert.deepEqual(ids((await done(provider.getSequence!(turned))).frames), sequence('cross').points.map(stacId).reverse());
  host.behave({ when: /items/, answer: (body) => ({ ...body, features: body.features.reverse() }) });
  const { sequenceId, frames } = await done(provider.getSequence!(middle.sequence));
  assert.equal(sequenceId, middle.sequence);
  assert.deepEqual(ids(frames), own.map(stacId));
  asked();
  frames.length = 0;
  assert.equal((await done(provider.getSequence!(middle.sequence))).frames.length, own.length);
  assert.deepEqual(asked(), []);

  host.behave({
    when: /items/,
    answer: (body) => {
      delete body.features[5].properties['geovisio:rank_in_collection'];
      return { ...body, features: body.features.reverse() };
    },
  });
  const phone = sequence('cross-phone').points;
  assert.deepEqual(ids((await done(provider.getSequence!(phone[0]!.sequence))).frames), phone.map(stacId));
  host.behave(null);
  assert.deepEqual(await done(provider.getSequence!('none')), { sequenceId: 'none', frames: [] });
  host.behave({ status: 503 });
  await assert.rejects(done(provider.getSequence!(first('rig').sequence)), fails('provider_error', { status: 503 }));
});

test('a server that is not there is no empty sequence', async () => {
  const { provider, done, host } = setup();
  host.behave({ status: 404 });
  await assert.rejects(done(provider.getSequence!(middle.sequence)), fails('provider_error', { status: 404 }));
});

test('the chain of the server and the branches of the graph make the links', async () => {
  const [linked, bare] = [setup(), setup({}, { chain: false })];
  let branches = 0;
  for (const point of [...own.slice(5, 45), ...sequence('cross').points]) {
    const { links, alternates } = await linked.done(linked.provider.getLinks!(stacId(point)));
    const computed = await bare.done(bare.provider.getLinks!(stacId(point)));
    const { points } = TOWN.sequences.find(({ id }) => id === point.sequence)!;
    const [next, prev] = [points[point.order + 1], points[point.order - 1]];
    const chain = ([['next', next], ['prev', prev]] as const).filter(([, to]) => to && metresBetween(point.lngLat, to.lngLat) >= 1.5);
    assert.deepEqual(kinds(links.slice(0, chain.length)), chain.map(([kind, to]) => [kind, stacId(to!)]));
    for (const { imageId, bearing, distance, projection, capturedAt } of links) {
      const to = pointOfItem(imageId)!;
      assert.ok(angleDiff(bearing, bearingBetween(point.lngLat, to.lngLat)) < 1);
      assert.ok(Math.abs(distance - metresBetween(point.lngLat, to.lngLat)) < 0.2);
      assert.equal(projection, to.pano ? 'equirectangular' : 'perspective');
      assert.equal(capturedAt, stacItem(to).properties.datetime);
    }
    links.forEach((a, i) => links.slice(i + 1).forEach((b) => assert.ok(angleDiff(a.bearing, b.bearing) >= 35)));
    assert.equal(new Set(links.map(({ imageId }) => imageId)).size, links.length);
    assert.deepEqual(alternates, computed.alternates);
    branches += links.filter(({ kind }) => kind === 'branch').length;
    assert.deepEqual(graphOf(linked.provider)!.links(stacId(point))!.links, links);
  }
  assert.ok(branches > 5);
  linked.host.assertNoStrays();
});

test('a place holds no two links in one direction, and a chain no two next frames', async () => {
  const last = own[own.length - 1]!;
  const aside = (to: LngLat) => ({ rel: 'next', href: '/x', id: 'aside', geometry: { type: 'Point', coordinates: to } });
  const ask = async (point: TownPoint, to?: LngLat) => {
    const { provider, done, host } = setup();
    host.behave({ when: /ids=/, answer: items((item) => (item.links = to ? [aside(to)] : [])) });
    return kinds((await done(provider.getLinks!(stacId(point)))).links);
  };
  assert.ok((await ask(last)).some(([kind]) => kind === 'continue'));
  assert.equal((await ask(last, [last.lngLat[0] + 0.001, last.lngLat[1] + 0.0003])).some(([kind]) => kind === 'continue'), false);
  const north = (await ask(middle, [at[0], at[1] + 0.01])).filter(([kind]) => kind === 'next');
  assert.deepEqual(north, [['next', 'aside']]);
});

test('the chain goes on where the next frame is far away, and passes over one that is too close', async () => {
  const far: LngLat = [at[0] + 0.02, at[1]];
  const { provider, done, host } = setup();
  const change = (place: LngLat) => items((item) => {
    if (item.id === stacId(middle)) for (const link of item.links) if (link.rel === 'next') Object.assign(link, { id: 'far-away', geometry: { type: 'Point', coordinates: place } });
  });
  host.behave({ when: /ids=/, answer: change(far) });
  const { links } = await done(provider.getLinks!(stacId(middle)));
  assert.deepEqual(kinds(links).slice(0, 2), [['next', 'far-away'], ['prev', stacId(own[9]!)]]);
  assert.deepEqual([links[0]!.capturedAt, links[0]!.projection, links[0]!.sequenceId], [null, 'equirectangular', middle.sequence]);
  assert.ok(links[0]!.distance > 1500);
  const close = setup();
  close.host.behave({ when: /ids=/, answer: change([at[0] + 0.00001, at[1]]) });
  const computed = (await close.done(close.provider.getLinks!(stacId(middle)))).links;
  assert.deepEqual(new Set(computed.map(({ imageId }) => imageId)).has('far-away'), false);
  assert.ok(kinds(computed).some(([kind, to]) => kind === 'next' && to === stacId(own[11]!)));
});

test('images that came several at a time have the chain as well', async () => {
  const far: LngLat = [at[0] + 0.02, at[1]];
  const { provider, done, host, asked } = setup();
  host.behave({
    when: /ids=/,
    answer: items((item) => {
      for (const link of item.links) if (link.rel === 'next') Object.assign(link, { id: 'far-away', geometry: { type: 'Point', coordinates: far } });
    }),
  });
  const [a, b] = [stacId(middle), stacId(own[11]!)];
  await done(provider.getImages!([a, b]));
  await done(provider.getLinks!(stacId(own[12]!)));
  asked();
  assert.equal(graphOf(provider)!.links(a), null);
  const { links } = await done(provider.getLinks!(a));
  assert.deepEqual(kinds(links)[0], ['next', 'far-away']);
  assert.deepEqual(graphOf(provider)!.links(a)!.links, links);
  assert.deepEqual(asked().filter((path) => path.includes('ids=')), [`/search?ids=${a}&limit=1`]);
  await done(provider.getImages!([a, b]));
  assert.deepEqual((await done(provider.getLinks!(a))).links, links);
  assert.deepEqual(asked(), []);

  host.behave({ when: /ids=/, answer: () => ({ features: [] }) });
  await assert.rejects(done(provider.getLinks!(b)), fails('image_not_found', { imageId: b }));
});

test('a link of the server leaves out what is nearer to it than 35 degrees, and one within 1.5 metres is none', async () => {
  const aside = async (point: TownPoint, bearing: number, distance: number) => {
    const { provider, done, host } = setup();
    const to = fromLocal(localFrame(point.lngLat), distance * Math.sin(bearing * RAD), distance * Math.cos(bearing * RAD));
    host.behave({ when: /ids=/, answer: items((item) => (item.links = [{ rel: 'next', href: '/x', id: 'aside', geometry: { type: 'Point', coordinates: to } }])) });
    return (await done(provider.getLinks!(stacId(point)))).links;
  };
  const bare = setup({}, { chain: false });
  let seen = 0;
  for (const point of own.slice(5, 45)) {
    const branch = (await bare.done(bare.provider.getLinks!(stacId(point)))).links.find(({ kind }) => kind === 'branch');
    if (!branch || seen++ > 2) continue;
    for (const [turn, stays] of [[-36, true], [-34, false], [34, false], [36, true]] as const) {
      const links = await aside(point, branch.bearing + turn, 20);
      assert.equal(links[0]!.imageId, 'aside');
      assert.equal(links.some(({ imageId }) => imageId === branch.imageId), stays, `${point.id} ${turn}`);
    }
  }
  assert.ok(seen > 0);
  assert.equal((await aside(middle, 0, 1.4)).some(({ imageId }) => imageId === 'aside'), false);
  assert.equal((await aside(middle, 0, 1.6)).some(({ imageId }) => imageId === 'aside'), true);
});

test('one search is enough for a cell, on the equator as well', async () => {
  for (const lat of [0.0005, 21, 45]) {
    const host = new StacHost();
    const boxes: string[] = [];
    const place = { type: 'Point', coordinates: [10, lat] };
    const fetch: typeof globalThis.fetch = async (url, init) => {
      if (String(url).includes('bbox=')) {
        boxes.push(String(url));
        return new Response(JSON.stringify({ features: [] }));
      }
      const answer = await host.fetch(url, init);
      if (!String(url).includes('ids=')) return answer;
      const body = await answer.json();
      body.features[0].geometry = place;
      return new Response(JSON.stringify(body));
    };
    const clock = new Clock({ fetch });
    const provider = (stac as Factory)({ url: STAC_ROOT }, clock.asWindow());
    await pass(clock, provider.getLinks!(stacId(middle)));
    assert.equal(boxes.length, cellsAround([10, lat], 140).length);
  }
});

test('once the surroundings are loaded the travel direction is known', async () => {
  const { provider, done } = setup();
  await done(provider.getLinks!(stacId(middle)));
  const { pose } = await done(provider.getImage(stacId(middle)));
  assert.ok(angleDiff(pose.travelBearing!, 68) < 5);
  assert.equal(pose.bearing, azimuthOf(middle));
});

test('the best image near a place, or the nearest', async () => {
  const { provider, done } = setup();
  const best = await done(provider.findNearest!(at));
  const panoramas = pointsNear(at, 50).filter(({ point }) => point.pano).sort((a, b) => b.point.time - a.point.time);
  assert.equal(best!.id, stacId(panoramas[0]!.point));
  assert.equal((await done(provider.findNearest!(at, { prefer: 'nearest' })))!.id, stacId(middle));
  assert.equal(await done(provider.findNearest!([10, 10], { radius: 30 })), null);
});

test('several images take one request, and only for those that are not there', async () => {
  const { provider, done, asked, host } = setup();
  const [a, b, c] = own.map(stacId) as [string, string, string];
  await done(provider.getImage(b));
  asked();
  const nodes = await done(provider.getImages!([a, 'none', b, c]));
  assert.deepEqual(nodes.map(({ id }) => id), [a, b, c]);
  assert.deepEqual(asked(), [`/search?ids=${a},none,${c}&limit=3`]);
  assert.deepEqual(await done(provider.getImages!([])), []);
  assert.deepEqual(asked(), []);
  host.assertNoStrays();
});

test('ids are checked before they enter an address', async () => {
  const { provider, host, done, asked } = setup();
  for (const bad of ['', '.', '..', 'a,b', '\ud800', null, {}, 1.5] as string[]) {
    await assert.rejects(provider.getImage(bad), fails('invalid_id'), String(bad));
    await assert.rejects(provider.getLinks!(bad), fails('invalid_id'), String(bad));
    await assert.rejects(provider.getSequence!(bad), fails('invalid_id'), String(bad));
    await assert.rejects(provider.getImages!([bad]), fails('invalid_id'), String(bad));
  }
  assert.equal(host.requests.length, 0);
  await assert.rejects(done(provider.getImage('a&limit=5#ü')), fails('image_not_found', { imageId: 'a&limit=5#ü' }));
  await done(provider.getSequence!('a/b?c'));
  assert.deepEqual(host.requests.slice(1).map(({ url }) => url.replace(STAC_ROOT, '')), ['/search?ids=a%26limit%3D5%23%C3%BC&limit=1', '/collections/a%2Fb%3Fc/items?limit=1000']);
  assert.equal(asked().length, 3);
});

test('nobody looks for a second page once all that was asked for is there', async () => {
  const { provider, done, host } = setup();
  host.behave({ when: /ids=/, answer: (body) => ({ ...body, links: [{ rel: 'next', href: `${STAC_ROOT}/search?token=after-1` }] }) });
  await done(provider.getImage(stacId(middle)));
  assert.equal(host.requests.length, 2);
});

test('a server that does not know the parameter ids does not pass another image off', async () => {
  const { provider, done, host } = setup();
  host.behave({ when: /ids=/, answer: items((item) => (item.id = 'other')) });
  await assert.rejects(done(provider.getImage(stacId(middle))), fails('image_not_found'));
});

test('failures have the codes of the viewer', async () => {
  for (const [status, code] of [[401, 'provider_error'], [429, 'rate_limited'], [500, 'provider_error']] as const) {
    const { provider, done, host } = setup();
    host.behave({ when: /search/, status });
    await assert.rejects(done(provider.getImage(stacId(middle))), fails(code, { status }));
    await assert.rejects(done(provider.getNear(at, 20)), fails(code, { status }));
  }
  const { provider, done, host, clock } = setup();
  host.behave({ status: 'network' });
  await assert.rejects(done(provider.getImage(stacId(middle))), fails('network'));
  host.behave({ answer: () => null });
  await assert.rejects(done(provider.getImage(stacId(middle))), fails('provider_error'));
  host.behave({ hang: true });
  const late = provider.getImage(stacId(middle));
  late.catch(() => {});
  await clock.run(10_001);
  await assert.rejects(late, fails('timeout'));
});

test('a caller can give up, and the end of the provider reaches all', async () => {
  const { provider, done, host, clock } = setup();
  host.behave({ hang: true });
  const calls: ((signal: AbortSignal) => Promise<unknown>)[] = [
    (signal) => provider.getImage(stacId(middle), { signal }),
    (signal) => provider.getImages!([stacId(middle)], { signal }),
    (signal) => provider.getNear(at, 50, { signal }),
    (signal) => provider.getLinks!(stacId(middle), { signal }),
    (signal) => provider.getSequence!(middle.sequence, { signal }),
    (signal) => provider.findNearest!(at, { signal }),
  ];
  for (const call of calls) {
    const control = new AbortController();
    const pending = call(control.signal);
    await clock.settle();
    control.abort();
    await assert.rejects(pending, fails('aborted'));
    await assert.rejects(call(control.signal), fails('aborted'));
  }
  assert.ok(host.requests.every(({ outcome }) => outcome === 'aborted'));

  host.behave(null);
  await done(provider.getImage(stacId(middle)));
  host.behave({ hang: true });
  const waiting = [provider.getNear(at, 50), provider.getSequence!(middle.sequence), provider.getLinks!(stacId(middle))];
  await clock.settle();
  provider.destroy!();
  for (const pending of waiting) await assert.rejects(pending, fails('destroyed'));
  const { length } = host.requests;
  await assert.rejects(provider.getImage(stacId(middle)), fails('destroyed'));
  assert.equal(host.requests.length, length);
  assert.equal(clock.pending.timeouts, 0);
});

test('the hook and the credentials hold for every request', async () => {
  const host = new StacHost();
  const seen: string[] = [];
  const { provider, done } = setup(
    {
      url: 'https://proxy.example.invalid/api',
      credentials: 'include',
      transformRequest: (url, kind) => {
        seen.push(kind);
        return url.replace('proxy', 'stac');
      },
    },
    {},
    host,
  );
  const { source } = await done(provider.getImage(stacId(middle)));
  assert.equal(source!.credentials, 'include');
  await done(provider.getSequence!(middle.sequence));
  assert.deepEqual(seen, ['data', 'data', 'data']);
  assert.ok(host.requests.every(({ credentials }) => credentials === 'include'));
  host.assertNoStrays();
});
