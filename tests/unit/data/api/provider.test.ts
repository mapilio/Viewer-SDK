import assert from 'node:assert/strict';
import { test } from 'node:test';
import { planOf } from '../../../../src/core/load/source.ts';
import { mapilioApi } from '../../../../src/data/api/provider.ts';
import { angleDiff } from '../../../../src/shared/angles.ts';
import { metresBetween } from '../../../../src/shared/local.ts';
import type { ImageryProvider, LngLat, MapilioApiOptions } from '../../../../src/types/index.ts';
import { API_KEY, api, apiPath, apiRateLimited, apiUnavailable, apiWithdrawn } from '../../../fixtures/api.ts';
import type { ApiAnswer, ApiDocument, ApiImageDetections, ApiNode, ApiSequencePage } from '../../../fixtures/api.ts';
import { closest, pointsNear, sequence, TOWN } from '../../../fixtures/town.ts';
import type { TownSequenceName } from '../../../fixtures/town.ts';
import { World } from '../../../fixtures/world.ts';
import type { WorldAnswer, WorldOptions } from '../../../fixtures/world.ts';
import { Clock } from '../../../helpers/clock.ts';
import { fails, ids, pass } from '../static/run.ts';

type Factory = (options: MapilioApiOptions, window: Window) => ImageryProvider;

const BASE = 'https://api.example.invalid/api/v1';

function setup(options: Partial<MapilioApiOptions> = {}, worldOptions: WorldOptions = {}) {
  const world = new World(worldOptions);
  const clock = new Clock({ fetch: world.fetch });
  const provider = (mapilioApi as Factory)({ baseUrl: BASE, ...options }, clock.asWindow());
  let seen = 0;
  return {
    world,
    clock,
    provider,
    done: <T>(promise: Promise<T>, limit?: number) => pass(clock, promise, limit),
    asked(): string[] {
      const urls = world.requests.slice(seen).map(({ url }) => url.replace(`${BASE}/imagery`, ''));
      seen = world.requests.length;
      return urls;
    },
  };
}

const sent = (answer: ApiAnswer): WorldAnswer => ({ status: answer.status, headers: answer.headers, body: JSON.stringify(answer.body) });
const documentOf = (id: number | string): ApiNode => api<ApiDocument<ApiNode>>('GET', apiPath.image(Number(id)), { include: 'links,alternates' }).body!.data;
const changed = (id: string, change: (node: ApiNode) => void) => (_: unknown, usual: () => WorldAnswer) => {
  const node = structuredClone(documentOf(id));
  change(node);
  return { ...usual(), body: JSON.stringify({ data: node }) };
};
const middle = sequence('main-east').points[10]!;
const id = String(middle.id);
const at: LngLat = [...middle.lngLat];
const first = (name: TownSequenceName) => String(sequence(name).points[0]!.id);
const WHOLE = '?include=links,alternates';

test('what the provider says of itself', () => {
  const { provider } = setup();
  assert.equal(provider.name, 'mapilio-api');
  assert.equal(provider.attribution, 'Mapilio');
  assert.deepEqual(provider.capabilities, {
    links: 'server',
    alternates: 'server',
    nearest: true,
    sequences: true,
    detections: true,
    coverage: false,
    poseQuality: true,
    imageTiles: true,
    report: false,
    blur: false,
    batchSize: 50,
    maxRadius: 200,
    headingSemantics: 'image',
  });
  assert.equal(provider.coverage, undefined);
  assert.equal(provider.resolve, undefined);
  const drawn = setup({ graphTiles: true, key: 'a&b', attribution: 'Us' }).provider;
  assert.equal(drawn.attribution, 'Us');
  assert.equal(drawn.capabilities.coverage, true);
  assert.deepEqual(drawn.coverage!(), {
    tiles: [`${BASE}/imagery/graph/{z}/{x}/{y}?key=a%26b`],
    minzoom: 17,
    maxzoom: 17,
    pointLayer: 'images',
    pointMinzoom: 17,
  });
});

test('a provider without an address is refused at once', () => {
  for (const options of [undefined, null, {}, { baseUrl: '' }, { baseUrl: 7 }] as unknown as MapilioApiOptions[]) {
    assert.throws(() => mapilioApi(options), fails('invalid_options'));
  }
});

test('one request answers for an image, its links and its other passes', async () => {
  const { provider, done, asked, world } = setup();
  const [node, same] = await done(Promise.all([provider.getImage(id), provider.getImage(Number(id) as unknown as string)]));
  assert.equal(node, same);
  const answer = await done(provider.getLinks!(id));
  await done(provider.getImage(id));
  assert.deepEqual(asked(), [`/images/${id}${WHOLE}`]);
  assert.deepEqual(answer.links, node.links);
  world.assertNoStrays();
});

test('every public image of the town makes a node and a manifest the loader takes', async () => {
  const { provider, done, world } = setup();
  const nodes = await done(Promise.all(TOWN.points.map((point) => provider.getImage(String(point.id)))));
  nodes.forEach((node, i) => {
    const point = TOWN.points[i]!;
    const document = documentOf(point.id);
    assert.equal(node.id, String(point.id));
    assert.deepEqual(node.lngLat, [...point.lngLat]);
    assert.deepEqual([node.camera!.width, node.camera!.height], [point.width, point.height]);
    assert.equal(node.camera!.projection, document.camera.projection === 'equirectangular' ? 'equirectangular' : 'perspective');
    if (node.camera!.projection === 'perspective') {
      const { hfov } = document.camera;
      assert.deepEqual([node.camera!.hfov, node.camera!.hfovSource], hfov === null ? [70, 'default'] : [hfov, 'stored']);
    }
    const plan = planOf(node);
    assert.equal(plan.levels[0]!.url, document.image.base);
    assert.equal(node.source!.levels[node.source!.levels.length - 1]!.width, point.width);
    assert.equal(node.source!.credentials, 'omit');
    assert.ok(node.source!.levels.every(({ url }) => !url.includes('{format}')));
    assert.equal(node.raw && (node.raw as ApiNode).id, point.id);
  });
  world.assertNoStrays();
});

test('the manifest of a panorama', async () => {
  const { provider, done } = setup({ credentials: 'same-origin' });
  const rig = first('rig');
  const { image } = documentOf(rig);
  const { source } = await done(provider.getImage(rig));
  const folder = image.base.replace('base.webp', '');
  assert.deepEqual(source, {
    key: `${rig}/${image.version}`,
    width: 8192,
    height: 4096,
    levels: [
      { width: 2048, height: 1024, url: `${folder}base.webp` },
      { width: 8192, height: 4096, url: `${folder}1/{col}_{row}.webp`, tileWidth: 1024, tileHeight: 1024, cols: 8, rows: 4 },
    ],
    poster: image.thumb,
    credentials: 'same-origin',
    placeholder: image.placeholder,
  });
  assert.equal('placeholder' in (await done(provider.getImage(first('lane')))).source!, false);
});

test('a grid that does not halve into the finest one is left out', async () => {
  const { provider, done, world } = setup();
  const wide = first('cross-phone-wide');
  assert.deepEqual(documentOf(wide).image.levels.map(({ cols }) => cols), [1, 3, 4]);
  assert.deepEqual((await done(provider.getImage(wide))).source!.levels.map(({ cols }) => cols), [undefined, 4]);
  const level = (z: number, cols: number) => ({ z, width: cols * 1000, height: cols * 500, cols, rows: cols / 2, tile_width: 1000, tile_height: 1000, url: `u${z}` });
  world.behave('api', { answer: changed(id, (node) => (node.image.levels = [node.image.levels[0]!, level(1, 2), level(2, 4), level(3, 8)])) });
  assert.deepEqual((await done(provider.getImage(id))).source!.levels.map(({ cols }) => cols), [undefined, 2, 4, 8]);
});

test('travel and image centre keep their names apart, and the offset its sign', async () => {
  const { provider, done } = setup();
  for (const point of sequence('rig').points) {
    const { pose: wire } = documentOf(point.id);
    const { pose } = await done(provider.getImage(String(point.id)));
    assert.deepEqual(pose, {
      bearing: wire.image_yaw,
      bearingSource: 'measured',
      travelBearing: wire.bearing,
      mountOffset: -17.5,
      pitch: 2.4,
      roll: -1.8,
      cameraHeight: 2.5,
      cameraHeightSource: 'assumed',
      hiddenBelow: 0,
      hiddenBelowSource: 'assumed',
      grade: 'B',
    });
    assert.ok(angleDiff(pose.bearing!, pose.travelBearing! - pose.mountOffset) < 0.06);
  }
});

test('where the bearing of an image comes from', async () => {
  const { provider, done } = setup();
  for (const { name, points } of TOWN.sequences) {
    const { pose: wire } = documentOf(points[0]!.id);
    const { pose } = await done(provider.getImage(String(points[0]!.id)));
    const source = { measured: 'measured', direct: 'direct', assumed: 'travel', none: 'none' }[wire.image_yaw_source ?? 'none'];
    assert.deepEqual([pose.bearingSource, pose.bearing, pose.travelBearing, pose.grade], [source, wire.image_yaw, wire.bearing, wire.quality], name);
  }
  const small = (await done(provider.getImage(first('small-pano')))).pose;
  assert.deepEqual([small.bearing, small.mountOffset, small.pitch, small.cameraHeight], [null, 0, 0, 1.3]);
});

test('a bearing that the camera reported is taken as such', async () => {
  const { provider, done, world } = setup();
  world.behave('api', { answer: changed(id, ({ pose }) => Object.assign(pose, { image_yaw: 12.5, image_yaw_source: 'direct', camera_height: 1.8, camera_height_source: 'measured' })) });
  const { pose } = await done(provider.getImage(id));
  assert.deepEqual([pose.bearing, pose.bearingSource, pose.cameraHeight, pose.cameraHeightSource], [12.5, 'direct', 1.8, 'measured']);
});

test('the rest of a node', async () => {
  const { provider, done } = setup();
  const lone = await done(provider.getImage(id));
  const document = documentOf(id);
  assert.deepEqual([lone.capturedAt, lone.capturedAtBasis, lone.detectionCount], [document.captured_at, 'utc', document.detection_count]);
  assert.deepEqual(lone.sequence, { id: middle.sequence, frame: middle.frame, count: sequence('main-east').points.length });
  assert.deepEqual(lone.contributor, { id: '9001', name: 'town-contributor-9001' });
  assert.deepEqual(lone.license, document.attribution.licence);
  assert.equal('attribution' in lone || 'device' in lone, false);
  assert.deepEqual((await done(provider.getImage(first('cross-phone-wide')))).contributor, { id: '9004' });
  const imported = await done(provider.getImage(first('small-flat')));
  assert.equal(imported.attribution, 'sample-author, Sample Street Archive');
  assert.equal(imported.capturedAtBasis, 'unknown');
  assert.deepEqual(imported.device, { make: 'Examplecam', model: 'EX-Dash' });
});

test('values that are new to the client are taken for the least that can be meant', async () => {
  const { provider, done, world } = setup();
  world.behave('api', {
    answer: changed(id, (node) => {
      Object.assign(node, { captured_at_basis: 'guess', detection_count: null });
      Object.assign(node.pose, { quality: 'E', image_yaw_source: 'magic', camera_height: null, heading_source: 'x' });
      node.attribution.licence = null;
      node.links![0]!.type = 'lift' as never;
      node.links![1]!.projection = 'fisheye' as never;
    }),
  });
  const node = await done(provider.getImage(id));
  assert.deepEqual([node.capturedAtBasis, node.pose.grade, node.pose.bearingSource, node.pose.cameraHeight], ['unknown', 'D', 'travel', 2]);
  assert.deepEqual(['license' in node, 'detectionCount' in node], [false, false]);
  assert.equal(node.links!.length, documentOf(id).links!.length - 1);
  assert.equal(node.links![0]!.projection, 'perspective');
});

test('a picture of a projection that is new to the client is shown flat and points nowhere', async () => {
  const { provider, done, world } = setup();
  world.behave('api', { answer: changed(id, ({ camera }) => Object.assign(camera, { projection: 'fisheye', width: 3000, height: 3000, hfov: 120 })) });
  const { camera, pose } = await done(provider.getImage(id));
  assert.deepEqual(camera, { projection: 'perspective', width: 3000, height: 3000, hfov: 70, hfovSource: 'default' });
  assert.deepEqual([pose.bearing, pose.bearingSource, pose.travelBearing], [null, 'none', documentOf(id).pose.bearing]);
});

test('an angle that no flat picture can have is not taken for one', async () => {
  for (const [hfov, taken] of [[170, 170], [171, 70], [190, 70], [360, 70], [0, 70], [-5, 70]] as const) {
    const { provider, done, world } = setup();
    world.behave('api', { answer: changed(id, ({ camera }) => Object.assign(camera, { projection: 'perspective', width: 4000, height: 3000, hfov })) });
    const { camera, pose } = await done(provider.getImage(id));
    assert.deepEqual(camera, { projection: 'perspective', width: 4000, height: 3000, hfov: taken, hfovSource: taken === hfov ? 'stored' : 'default' });
    assert.equal(pose.bearing, documentOf(id).pose.image_yaw);
  }
});

test('a small 2:1 picture whose projection is open counts as a panorama only with an angle that says so', async () => {
  for (const [hfov, projection] of [[360, 'equirectangular'], [null, 'perspective']] as const) {
    const { provider, done, world } = setup();
    world.behave('api', { answer: changed(first('small-pano'), (node) => (node.camera.hfov = hfov)) });
    assert.equal((await done(provider.getImage(first('small-pano')))).camera!.projection, projection);
  }
});

test('links and other passes in the terms of the viewer', async () => {
  const { provider, done } = setup();
  for (const point of [...sequence('main-east').points, ...sequence('cross').points]) {
    const document = documentOf(point.id);
    const { links, alternates, alternatesHasMore } = await done(provider.getLinks!(String(point.id)));
    assert.deepEqual(
      links,
      document.links!.map((l) => ({
        imageId: String(l.id),
        kind: l.type,
        bearing: l.bearing,
        distance: l.distance,
        projection: l.projection ?? 'perspective',
        capturedAt: l.captured_at,
        ...(['next', 'prev'].includes(l.type) && { sequenceId: point.sequence }),
      })),
    );
    assert.deepEqual(
      alternates,
      document.alternates!.flatMap(({ images }) =>
        images.map((a) => ({
          imageId: String(a.id),
          capturedAt: a.captured_at,
          distance: a.distance,
          sameDirection: a.direction === 'same',
          projection: a.projection ?? 'perspective',
          sequenceId: null,
        })),
      ),
    );
    assert.equal(alternatesHasMore, false);
  }
  const capped = setup({}, { alternateGroups: 1 });
  const busy = String(sequence('main-east').points.find((p) => documentOf(p.id).alternates!.length > 1)!.id);
  assert.equal((await capped.done(capped.provider.getLinks!(busy))).alternatesHasMore, true);
});

test('several images take one request, and only for those that are not there', async () => {
  const { provider, done, asked, world } = setup();
  const [a, b, c] = sequence('main-east').points.map((p) => String(p.id)) as [string, string, string];
  await done(provider.getImage(b));
  asked();
  const nodes = await done(provider.getImages!([a, '1', b, c, a]));
  assert.deepEqual(nodes.map((node) => node.id), [a, b, c, a]);
  assert.deepEqual(asked(), [`/images?ids=${a},1,${c}&include=links`]);
  assert.ok(nodes.every((node) => node.links!.length));
  assert.equal((await done(provider.getImage(a))).id, a);
  assert.deepEqual(await done(provider.getImages!([c, b])), [nodes[2], nodes[1]]);
  assert.deepEqual(await done(provider.getImages!([])), []);
  assert.deepEqual(asked(), []);
  assert.deepEqual((await done(provider.getLinks!(a))).alternates.length, documentOf(a).alternates!.flatMap(({ images }) => images).length);
  assert.deepEqual(asked(), [`/images/${a}${WHOLE}`]);
  world.assertNoStrays();
});

test('images near a place, page after page', async () => {
  const { provider, done, asked, world } = setup();
  const centre = `${Number(at[0].toFixed(6))},${Number(at[1].toFixed(6))}`;
  const found = await done(provider.getNear(at, 60));
  assert.deepEqual(asked(), [`/images?near=${centre}&radius=60&limit=500`]);
  assert.deepEqual(new Set(ids(found)), new Set(pointsNear(at, 60).map(({ point }) => String(point.id))));
  assert.deepEqual(ids(found.slice(0, 1)), [id]);
  const stub = found[0]!;
  const { raw, ...rest } = stub;
  const document = documentOf(id);
  assert.deepEqual(rest, {
    id,
    lngLat: at,
    sequenceId: middle.sequence,
    frame: middle.frame,
    capturedAt: document.captured_at,
    projection: 'equirectangular',
    heading: document.pose.image_yaw,
  });
  assert.equal((raw as { quality: string }).quality, document.pose.quality);

  await done(provider.getNear(at, 50));
  await done(provider.getNear(at, 0.2));
  await done(provider.getNear(at, 999));
  assert.deepEqual(asked(), [`?near=${centre}&limit=500`, `?near=${centre}&radius=1&limit=500`, `?near=${centre}&radius=200&limit=500`].map((q) => `/images${q}`));

  world.behave('api', {
    answer({ url }) {
      const query = new URL(url).searchParams;
      query.set('limit', '40');
      return sent(api('GET', apiPath.images, query));
    },
  });
  const paged = await done(provider.getNear(at, 200));
  const expected = pointsNear(at, 200).map(({ point }) => String(point.id));
  assert.equal(paged.length, expected.length);
  assert.deepEqual(new Set(ids(paged)), new Set(expected));
  assert.equal(asked().length, Math.ceil(expected.length / 40));
  world.assertNoStrays();
});

test('a place next to the meridian or beyond the edge of the map is written in plain numbers', async () => {
  const { provider, done, asked } = setup();
  await done(provider.getNear([0.0000004, -0.00000123], 60));
  await done(provider.getNear([181, 10], 60));
  assert.deepEqual(asked().map((url) => /near=([^&]*)/.exec(url)![1]), ['0,-0.000001', '-179,10']);
});

test('the best image near a place comes first in a search, the panoramas before the rest', async () => {
  const { provider, done, asked, world } = setup();
  const best = await done(provider.findNearest!(at));
  const panoramas = pointsNear(at, 50).filter(({ point }) => point.width >= 4000 && point.pano);
  assert.equal(best!.id, String(panoramas.sort((a, b) => b.point.time - a.point.time)[0]!.point.id));
  assert.equal(asked().length, 1);
  assert.equal((await done(provider.findNearest!(at, { prefer: 'nearest', radius: 20 })))!.id, id);
  assert.match(asked()[0]!, /&radius=20&limit=1$/);
  const flat = closest('gallery');
  const near = await done(provider.findNearest!([...flat.lngLat], { radius: 5 }));
  assert.equal(near!.sequenceId, flat.sequence);
  assert.deepEqual(asked().map((url) => url.replace(/.*&radius=5/, '')), ['&sort=newest&projection=equirectangular&limit=1', '&sort=newest&limit=1']);
  assert.equal(await done(provider.findNearest!([10, 10])), null);
  world.assertNoStrays();
});

test('the whole list of a sequence, by frame, read once', async () => {
  const { provider, done, asked, world } = setup();
  for (const { id: list, points } of TOWN.sequences) {
    const { sequenceId, frames } = await done(provider.getSequence!(list));
    assert.equal(sequenceId, list);
    assert.deepEqual(ids(frames), points.map((p) => String(p.id)));
    assert.deepEqual(frames.map(({ frame }) => frame), points.map((p) => p.frame));
    frames.forEach((stub) => {
      const { camera, pose } = documentOf(stub.id);
      assert.deepEqual([stub.projection, stub.heading], [camera.projection ?? 'perspective', pose.image_yaw]);
      assert.equal(stub.contributorId, String(TOWN.sequences.find((s) => s.id === list)!.user));
    });
  }
  assert.deepEqual(asked()[0], `/sequences/${TOWN.sequences[0]!.id}/images?limit=1000`);
  const last = TOWN.sequences[TOWN.sequences.length - 1]!.id;
  (await done(provider.getSequence!(last))).frames.length = 0;
  assert.ok((await done(provider.getSequence!(last))).frames.length > 0);
  assert.deepEqual(asked(), []);
  assert.deepEqual(await done(provider.getSequence!('no-such-one')), { sequenceId: 'no-such-one', frames: [] });
  world.assertNoStrays();
});

test('a frame with a camera or a contributor of its own keeps it', async () => {
  const { provider, done, world } = setup();
  world.behave('api', {
    answer: (_, usual) => {
      const body = JSON.parse(usual().body as string) as { data: ApiSequencePage };
      const { sequence: common, images } = body.data;
      images[1]!.camera = { ...common.camera, projection: 'perspective' };
      Object.assign(images[2]!, { attribution: { ...common.attribution, contributor: { id: 5, name: null } } });
      return { ...usual(), body: JSON.stringify(body) };
    },
  });
  const { frames } = await done(provider.getSequence!(middle.sequence));
  assert.deepEqual(frames.slice(0, 3).map(({ projection, contributorId }) => [projection, contributorId]), [
    ['equirectangular', '9001'],
    ['perspective', '9001'],
    ['equirectangular', '5'],
  ]);
});

test('a long sequence comes in pages, shared by all who ask', async () => {
  const { provider, done, asked, world } = setup();
  world.behave('api', {
    answer({ url }) {
      const { searchParams: query } = new URL(url);
      query.set('limit', '25');
      return sent(api('GET', apiPath.sequenceImages(middle.sequence), query));
    },
  });
  const [a, b] = await done(Promise.all([provider.getSequence!(middle.sequence), provider.getSequence!(middle.sequence)]));
  assert.deepEqual(ids(a.frames), sequence('main-east').points.map((p) => String(p.id)));
  assert.deepEqual(a, b);
  assert.equal(asked().length, Math.ceil(a.frames.length / 25));
});

test('a server whose pages lead in a circle, or never end, is left at some point', async () => {
  for (const [turn, count] of [[1, 2], [3, 4], [Infinity, 100]] as const) {
    const { provider, done, asked, world } = setup();
    let pages = 0;
    world.behave('api', {
      answer: ({ url }) => {
        const { pathname, searchParams } = new URL(url);
        searchParams.delete('cursor');
        const answer = sent(api('GET', pathname.replace(/.*(?=\/api\/v1)/, ''), searchParams));
        const pagination = { has_more: true, next_cursor: `c${pages++ % turn}` };
        return { ...answer, body: JSON.stringify({ ...JSON.parse(answer.body as string), pagination }) };
      },
    });
    await done(provider.getNear(at, 5));
    assert.equal(asked().length, count);
    pages = 0;
    await done(provider.getSequence!(middle.sequence));
    assert.equal(asked().length, count);
  }
});

test('detections of an image, asked for only where there are any', async () => {
  const { provider, done, asked, world } = setup();
  const seen = TOWN.points.filter((p) => documentOf(p.id).detection_count);
  assert.ok(seen.length > 5);
  for (const point of seen) {
    const wire = api<ApiDocument<ApiImageDetections>>('GET', apiPath.imageDetections(point.id)).body!.data.detections;
    assert.deepEqual(
      await done(provider.getDetections!(String(point.id))),
      wire.map(({ object_id, position, ...rest }) => ({
        ...rest,
        objectId: String(object_id),
        ...(position && { position: { lngLat: [position.lon, position.lat], quality: position.quality } }),
      })),
    );
  }
  assert.equal(asked()[0], `/images/${seen[0]!.id}/detections`);
  const bare = String(TOWN.points.find((p) => documentOf(p.id).detection_count === 0)!.id);
  assert.deepEqual(await done(provider.getDetections!(bare)), []);
  await done(provider.getImage(bare));
  asked();
  assert.deepEqual(await done(provider.getDetections!(bare)), []);
  assert.deepEqual(asked(), []);
  world.assertNoStrays();
});

test('ids are checked before they enter an address', async () => {
  const { provider, world } = setup();
  for (const bad of ['', '0', '-1', '1.5', '01', '7/../8', '7?x', '1'.repeat(17), null, {}, 1.5] as string[]) {
    for (const ask of [provider.getImage, provider.getLinks!, provider.getDetections!]) await assert.rejects(ask(bad), fails('invalid_id'), String(bad));
    await assert.rejects(provider.getImages!(['7', bad]), fails('invalid_id'));
  }
  for (const bad of ['', '.', '..', 'x'.repeat(65), '\ud800', null] as string[]) await assert.rejects(provider.getSequence!(bad), fails('invalid_id'));
  assert.equal(world.requests.length, 0);
  const { done, asked, provider: other } = setup();
  await done(other.getSequence!('a/b?c#d é'));
  assert.deepEqual(asked(), ['/sequences/a%2Fb%3Fc%23d%20%C3%A9/images?limit=1000']);
});

test('the key goes into the query, at its end, and nowhere else', async () => {
  const { provider, done, world } = setup({ key: API_KEY, baseUrl: `${BASE}/` });
  await done(
    Promise.all([provider.getImage(id), provider.getImages!([first('rig')]), provider.getNear(at, 50), provider.getSequence!(middle.sequence), provider.getDetections!(id)]),
  );
  assert.equal(world.requests.length, 5);
  for (const { url, headers, outcome } of world.requests) {
    assert.match(url, new RegExp(`[?&]key=${API_KEY}$`));
    assert.deepEqual(headers, {});
    assert.equal(outcome, 'answered');
  }
  assert.equal(JSON.stringify(await done(provider.getImage(id))).includes(API_KEY), false);
  world.assertNoStrays();
});

test('a refusal has the code and the words of the server', async () => {
  const { provider, done } = setup({ key: 'nobody' });
  await assert.rejects(done(provider.getImage(id)), fails('provider_error', { status: 403, message: 'Key not allowed', fatal: false }));
  await assert.rejects(done(provider.getSequence!(middle.sequence)), fails('provider_error', { status: 403 }));
  for (const [status, code] of [[401, 'provider_error'], [422, 'provider_error'], [429, 'rate_limited'], [500, 'provider_error'], [503, 'provider_error']] as const) {
    const { provider, done, world } = setup();
    world.behave('api', { fail: status });
    await assert.rejects(done(provider.getImage(id)), fails(code, { status, message: `The server answered ${status}` }));
    assert.equal(world.requests.length, 1);
  }
});

test('an image that is unknown, and one that was withdrawn', async () => {
  const { provider, done, asked, world } = setup();
  await assert.rejects(done(provider.getImage('7')), fails('image_not_found', { status: 404, imageId: '7', fatal: true }));
  await assert.rejects(done(provider.getLinks!('7')), fails('image_not_found', { imageId: '7' }));
  const hidden = String(TOWN.images.find((p) => p.hidden)!.id);
  await assert.rejects(done(provider.getImage(hidden)), fails('image_not_found'));
  await assert.rejects(done(provider.getDetections!('7')), fails('image_not_found', { imageId: '7' }));

  await done(provider.getImages!([id]));
  world.behave('api', { answer: () => sent(apiWithdrawn(Number(id))) });
  await assert.rejects(done(provider.getLinks!(id)), fails('image_unavailable', { status: 410, imageId: id }));
  asked();
  await assert.rejects(done(provider.getImage(id)), fails('image_unavailable'));
  assert.equal(asked().length, 1);
  assert.deepEqual((await done(provider.getSequence!(middle.sequence))).frames, []);
});

test('answers that cannot be read, lost connections and servers that take too long', async () => {
  const { provider, done, world, clock } = setup();
  for (const body of ['', 'null', '{"data":null}', '{"data":{"id":7}}', '<html>']) {
    world.behave('api', { answer: (_, usual) => ({ ...usual(), body }) });
    await assert.rejects(done(provider.getImage(id)), fails('provider_error'), body);
  }
  world.behave('api', { fail: 'network' });
  await assert.rejects(done(provider.getImage(id)), fails('network'));
  world.behave('api', { hang: true });
  const late = provider.getImage(id);
  late.catch(() => {});
  await clock.run(10_001);
  await assert.rejects(late, fails('timeout'));
  world.behave('api', null);
  assert.equal((await done(provider.getImage(id))).id, id);
});

test('a server that asks for a break gets one, and a step is tried once more', async () => {
  for (const [answer, code] of [[apiRateLimited(12), 'rate_limited'], [apiUnavailable(12), 'provider_error']] as const) {
    const { provider, done, asked, world, clock } = setup();
    const other = String(middle.id + 1);
    world.behave('api', { first: 1, answer: () => sent(answer) });
    const step = provider.getImage(id);
    step.catch(() => {});
    await clock.run(100);
    assert.equal(asked().length, 1);
    await assert.rejects(done(provider.getImage(other, { priority: 'low' })), fails(code, { status: answer.status, message: answer.body!.title }));
    const [again, next] = [provider.getImage(id), provider.getImage(other, { priority: 'high' })];
    await clock.run(11_000);
    assert.deepEqual(asked(), []);
    await clock.run(1000);
    assert.deepEqual((await Promise.all([step, again, next])).map((node) => node.id), [id, id, other]);
    assert.deepEqual(asked().sort(), [`/images/${id}${WHOLE}`, `/images/${other}${WHOLE}`]);
    assert.equal((await done(provider.getImage(first('rig'), { priority: 'low' }))).id, first('rig'));
    assert.equal(clock.pending.timeouts, 0);
  }
});

test('of two breaks the one that ends last counts, whichever was asked for first', async () => {
  const others = [1, 2, 3].map((step) => String(middle.id + step));
  for (const [first, second, end] of [[2, 20, 21], [20, 2, 20]] as const) {
    const { provider, done, asked, world, clock } = setup();
    const waits = [first, second];
    const delays = [0, 1000];
    world.behave('api', { first: 2, delay: () => delays.shift()!, answer: () => sent(apiRateLimited(waits.shift()!)) });
    const steps = [provider.getImage(id), provider.getImage(others[0]!)];
    await clock.run(1100);
    steps.push(provider.getImage(others[1]!));
    assert.equal(asked().length, 2);
    await clock.run(4000);
    await assert.rejects(done(provider.getImage(others[2]!, { priority: 'low' })), fails('rate_limited'));
    await clock.run((end - 1) * 1000 - 4200);
    assert.deepEqual(asked(), []);
    await clock.run(1200);
    assert.deepEqual((await Promise.all(steps)).map((node) => node.id), [id, others[0], others[1]]);
    assert.equal(asked().length, 3);
    assert.equal(clock.pending.timeouts, 0);
  }
});

test('whoever waits is sent away when the break becomes a long one', async () => {
  const { provider, asked, world, clock } = setup();
  const waits = [2, 3600];
  const delays = [0, 1000];
  world.behave('api', { first: 2, delay: () => delays.shift()!, answer: () => sent(apiRateLimited(waits.shift()!)) });
  const steps = [provider.getImage(id), provider.getImage(String(middle.id + 1))];
  steps.forEach((step) => step.catch(() => {}));
  await clock.run(3000);
  for (const step of steps) await assert.rejects(step, fails('rate_limited', { status: 429 }));
  assert.equal(asked().length, 2);
});

test('a server that keeps refusing is not asked a third time', async () => {
  const { provider, world, clock } = setup();
  world.behave('api', { answer: () => sent(apiRateLimited(2)) });
  const step = provider.getImage(id);
  step.catch(() => {});
  await clock.run(10_000);
  await assert.rejects(step, fails('rate_limited', { status: 429 }));
  assert.equal(world.requests.length, 2);
});

test('nobody waits for a long break, or for one that has no length', async () => {
  const { provider, done, asked, world, clock } = setup();
  world.behave('api', { first: 1, answer: () => sent(apiRateLimited(3600)) });
  await assert.rejects(done(provider.getImage(id)), fails('rate_limited'));
  await assert.rejects(done(provider.getImage(id)), fails('rate_limited'));
  assert.equal(asked().length, 1);
  await clock.run(3_600_000);
  assert.equal((await done(provider.getImage(id))).id, id);

  const plain = setup();
  plain.world.behave('api', { first: 1, answer: () => ({ ...sent(apiRateLimited(1)), headers: { 'access-control-allow-origin': '*', 'retry-after': 'soon' } }) });
  await assert.rejects(plain.done(plain.provider.getImage(id)), fails('rate_limited'));
  assert.equal((await plain.done(plain.provider.getImage(id))).id, id);
});

test('a prefetch that is refused is not sent again', async () => {
  const { provider, done, world } = setup();
  world.behave('api', { answer: () => sent(apiRateLimited(2)) });
  await assert.rejects(done(provider.getImage(id, { priority: 'low' })), fails('rate_limited'));
  assert.equal(world.requests.length, 1);
});

test('a caller can give up while it waits for an answer or for the end of a break', async () => {
  const { provider, done, world, clock } = setup();
  world.behave('api', { hang: true });
  const calls: ((signal: AbortSignal) => Promise<unknown>)[] = [
    (signal) => provider.getImage(id, { signal }),
    (signal) => provider.getImages!([id], { signal }),
    (signal) => provider.getNear(at, 50, { signal }),
    (signal) => provider.getLinks!(id, { signal }),
    (signal) => provider.getSequence!(middle.sequence, { signal }),
    (signal) => provider.findNearest!(at, { signal }),
    (signal) => provider.getDetections!(id, { signal }),
  ];
  for (const call of calls) {
    const control = new AbortController();
    const pending = call(control.signal);
    await clock.settle();
    control.abort();
    await assert.rejects(pending, fails('aborted'));
    await assert.rejects(call(control.signal), fails('aborted'));
  }
  assert.equal(world.inFlight(), 0);
  assert.ok(world.requests.every(({ outcome }) => outcome === 'aborted'));

  world.behave('api', { first: 1, answer: () => sent(apiRateLimited(5)) });
  const control = new AbortController();
  const [left, stayed] = [provider.getImage(id, { signal: control.signal }), provider.getImage(id)];
  await clock.run(1000);
  control.abort();
  await assert.rejects(left, fails('aborted'));
  await clock.run(4500);
  assert.equal((await stayed).id, id);
  world.behave('api', { first: 1, answer: () => sent(apiRateLimited(5)) });
  const alone = new AbortController();
  const pending = provider.getNear(at, 50, { signal: alone.signal });
  await clock.run(1000);
  alone.abort();
  await assert.rejects(pending, fails('aborted'));
  assert.equal(clock.pending.timeouts, 0);
  await clock.run(5000);
  assert.ok((await done(provider.getNear(at, 50))).length);
});

test('after the end nothing is asked and nobody waits', async () => {
  const { provider, world, clock, done } = setup();
  await done(provider.getImage(id));
  world.behave('api', { hang: true });
  const waiting = [provider.getNear(at, 50), provider.getSequence!(middle.sequence)];
  await clock.settle();
  provider.destroy!();
  for (const pending of waiting) await assert.rejects(pending, fails('destroyed'));
  const { length } = world.requests;
  await assert.rejects(provider.getImage(id), fails('destroyed'));
  assert.equal(world.requests.length, length);
  assert.equal(clock.pending.timeouts, 0);
});

test('the hook sees every request and may change it', async () => {
  const world = new World({ allowHeaders: { api: ['x-host'] } });
  const inits: RequestInit[] = [];
  const fetch: typeof globalThis.fetch = (url, init) => {
    inits.push(init!);
    return world.fetch(url, init);
  };
  const clock = new Clock({ fetch });
  const seen: string[] = [];
  const hook: MapilioApiOptions['transformRequest'] = (url, kind) => {
    seen.push(kind);
    return { url: url.replace('proxy.example.invalid', 'api.example.invalid'), headers: { 'x-host': '1' }, credentials: 'same-origin' };
  };
  const provider = (mapilioApi as Factory)({ baseUrl: 'https://proxy.example.invalid/api/v1', transformRequest: hook }, clock.asWindow());
  assert.equal(provider.transformRequest, hook);
  await pass(clock, provider.getNear(at, 20));
  await pass(clock, provider.getImage(id));
  assert.deepEqual(seen, ['data', 'data']);
  assert.deepEqual(inits.map(({ credentials }) => credentials), ['same-origin', 'same-origin']);
  assert.deepEqual(world.requests.map(({ headers }) => headers), [{ 'x-host': '1' }, { 'x-host': '1' }]);
  world.assertNoStrays();
  const usual = setup();
  await usual.done(usual.provider.getImage(id));
  assert.ok(metresBetween((await usual.done(usual.provider.getImage(id))).lngLat, at) < 0.01);
});
