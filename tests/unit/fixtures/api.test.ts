import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MAX_LINKS, MIN_LINK_SEPARATION, NAV2, NavIndex, bearing } from '../../../src/nav/nav2.ts';
import { RAD, angleDiff, signedDiff, wrap360 } from '../../../src/shared/angles.ts';
import { bearingBetween, metresBetween } from '../../../src/shared/local.ts';
import {
  API_ALGORITHM,
  API_ALTERNATE_GROUPS,
  API_BASE,
  API_KEY,
  api,
  apiPath,
  apiRateLimited,
  apiUnavailable,
  apiWithdrawn,
} from '../../fixtures/api.ts';
import type {
  ApiAlternate,
  ApiAnswer,
  ApiDetection,
  ApiDocument,
  ApiImageDetections,
  ApiLink,
  ApiNode,
  ApiPage,
  ApiProblem,
  ApiQuery,
  ApiSearchRow,
  ApiSequenceDetections,
  ApiSequencePage,
} from '../../fixtures/api.ts';
import { decodePng, pictureCode, readPixel } from '../../fixtures/pictures.ts';
import { TOWN, pointById, pointsInBox, pointsNear, sequence, sequenceById } from '../../fixtures/town.ts';
import type { TownPoint, TownSequence, TownSequenceName } from '../../fixtures/town.ts';

const PROBLEMS = 'https://api.example.invalid/problems/';
const EXPOSED = 'ETag, Retry-After, RateLimit, RateLimit-Policy, Deprecation, Sunset, X-Request-ID';
const INSTANT = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d{3})?Z$/;
const FILE = /^https:\/\/images\.example\.invalid\/p\/\d+\/\w{8,}\//;
const ROUNDING = 0.05 + 1e-9;
const NODE_KEYS = [
  'id',
  'sequence',
  'captured_at',
  'captured_at_basis',
  'geometry',
  'pose',
  'camera',
  'image',
  'attribution',
  'detection_count',
];
const POSE_KEYS = [
  'bearing',
  'heading_source',
  'image_yaw',
  'image_yaw_source',
  'mount_offset',
  'pitch',
  'roll',
  'camera_height',
  'camera_height_source',
  'quality',
];
const ROW_KEYS = [
  'id',
  'index',
  'captured_at',
  'geometry',
  'bearing',
  'image_yaw',
  'pitch',
  'roll',
  'quality',
  'image',
  'detection_count',
];
const SEARCH_KEYS = [
  'id',
  'sequence',
  'captured_at',
  'geometry',
  'bearing',
  'image_yaw',
  'projection',
  'quality',
  'distance',
  'preview',
  'detection_count',
];

function get<T>(path: string, query: ApiQuery = {}): T {
  const answer = api<T>('GET', path, query);
  assert.equal(answer.status, 200, JSON.stringify(answer.body));
  assert.equal(answer.headers['content-type'], 'application/json');
  return answer.body!;
}

function refusal(path: string, query: ApiQuery, status: number, kind: string): ApiProblem {
  const answer = api<ApiProblem>('GET', path, query);
  const body = answer.body!;
  assert.equal(answer.status, status, `${path} ${JSON.stringify(query)} ${JSON.stringify(body)}`);
  assert.equal(answer.headers['content-type'], 'application/problem+json');
  assert.equal(answer.headers['access-control-allow-origin'], '*');
  assert.equal(body.type, PROBLEMS + kind);
  assert.equal(body.status, status);
  assert.equal(body.message, body.title);
  assert.ok(body.title.length > 0 && body.detail.endsWith('.'));
  return body;
}

const nodeOf = (id: number, include?: string): ApiNode =>
  get<ApiDocument<ApiNode>>(apiPath.image(id), include === undefined ? {} : { include }).data;
const pageOf = (s: TownSequence, query: ApiQuery = {}): ApiPage<ApiSequencePage> =>
  get<ApiPage<ApiSequencePage>>(apiPath.sequenceImages(s.id), query);
const searchOf = (query: ApiQuery): ApiPage<ApiSearchRow[]> => get<ApiPage<ApiSearchRow[]>>(apiPath.images, query);
const detectionsOf = (id: number): ApiImageDetections => get<ApiDocument<ApiImageDetections>>(apiPath.imageDetections(id)).data;
const millis = (point: TownPoint): number => Math.floor(Math.round(point.time * 1e6) / 1000);
const place = (point: TownPoint): string => point.lngLat.join(',');
const ids = (rows: readonly { id: number }[]): number[] => rows.map((row) => row.id);

function boxAround(point: TownPoint, by: number): string {
  const [lng, lat] = point.lngLat;
  return [lng - by, lat - by, lng + by, lat + by].join(',');
}

const NODES = new Map(TOWN.points.map((p) => [p.id, nodeOf(p.id, 'links,alternates')]));
const HIDDEN = TOWN.images.filter((p) => p.hidden);
const UNUSED_ID = Math.max(...TOWN.images.map((p) => p.id)) + 1;
const LONGEST = TOWN.sequences.slice().sort((a, b) => b.points.length - a.points.length)[0]!;
const DETECTED = TOWN.points.filter((p) => NODES.get(p.id)!.detection_count! > 0);
const nav = new NavIndex(
  TOWN.points.map((p) => {
    const user = p.properties.created_by_id;
    return { id: p.id, seq: p.sequence, ord: p.order, x: p.x, y: p.y, t: p.time, pano: p.pano, user };
  }),
);

const dayOf = (id: number): string => NODES.get(id)!.captured_at!.slice(0, 10);
const linksOf = (point: TownPoint): ApiLink[] => NODES.get(point.id)!.links!;
const alternatesOf = (point: TownPoint): ApiAlternate[] => NODES.get(point.id)!.alternates!.flatMap((group) => group.images);

test('a node describes its image of the town, member by member', () => {
  for (const point of TOWN.points) {
    const node = nodeOf(point.id);
    const s = sequenceById(point.sequence)!;
    assert.deepEqual(Object.keys(node), NODE_KEYS);
    assert.equal(node.id, point.id);
    assert.deepEqual(node.sequence, { id: s.id, index: point.frame, count: s.points.length });
    assert.match(node.captured_at!, INSTANT);
    assert.equal(Date.parse(node.captured_at!), millis(point));
    assert.ok(node.captured_at_basis === 'utc' || node.captured_at_basis === 'unknown');
    assert.deepEqual(node.geometry, { type: 'Point', coordinates: [...point.lngLat] });
    assert.deepEqual(Object.keys(node.pose), POSE_KEYS);
    assert.deepEqual(Object.keys(node.camera), ['projection', 'width', 'height', 'hfov', 'vfov', 'make', 'model']);
    assert.deepEqual(Object.keys(node.image), ['version', 'formats', 'placeholder', 'thumb', 'base', 'levels']);
    assert.deepEqual(Object.keys(node.attribution), ['contributor', 'licence', 'source']);
    assert.deepEqual([node.camera.width, node.camera.height], [point.width, point.height]);
    assert.equal(typeof node.detection_count, 'number');
  }
});

test('the index of a node is its frame number, which counts hidden frames as well', () => {
  const broken = TOWN.sequences.filter((s) => s.hidden.length > 0);
  assert.ok(broken.length > 0);
  for (const s of broken) {
    const indexes = s.points.map((p) => NODES.get(p.id)!.sequence.index);
    assert.deepEqual(indexes, s.points.map((p) => p.frame));
    assert.ok(s.hidden.every((p) => !indexes.includes(p.frame)));
    s.points.forEach((p, rank) => assert.equal(indexes[rank]! - rank, s.hidden.filter((flagged) => flagged.frame < p.frame).length));
  }
});

test('the projection follows the size of the stored image and nothing else', () => {
  const seen = new Set<string>();
  for (const point of TOWN.points) {
    const { camera } = NODES.get(point.id)!;
    seen.add(String(camera.projection));
    if (point.width !== 2 * point.height) assert.equal(camera.projection, 'perspective');
    else assert.equal(camera.projection, point.width >= 4000 ? 'equirectangular' : null);
    if (camera.projection === 'equirectangular') assert.deepEqual([camera.hfov, camera.vfov], [360, 180]);
    if (camera.projection === null) assert.deepEqual([camera.hfov, camera.vfov], [null, null]);
    if (camera.projection === 'perspective') {
      const fov = point.properties.fov;
      assert.equal(camera.hfov, fov !== null && fov > 10 && fov <= 120 ? fov : null);
      assert.equal(camera.hfov === null, camera.vfov === null);
      if (camera.hfov !== null && camera.vfov !== null) assert.equal(camera.vfov < camera.hfov, point.height < point.width);
    }
    assert.notEqual(camera.make, 'none');
    assert.notEqual(camera.model, 'none');
    assert.equal(camera.make, point.properties.device_make === 'none' ? null : point.properties.device_make);
  }
  assert.deepEqual([...seen].sort(), ['equirectangular', 'null', 'perspective']);
});

test('the levels of a manifest climb from the base to the stored image and cover it with their tiles', () => {
  for (const point of TOWN.points) {
    const { image, camera } = NODES.get(point.id)!;
    assert.ok(image.version.length >= 8);
    assert.equal(image.formats[0], 'webp');
    for (const url of [image.thumb, image.base, ...image.levels.map((level) => level.url)]) {
      assert.match(url, FILE);
      assert.ok(url.includes(`/p/${point.id}/${image.version}/`));
    }
    assert.ok(image.thumb.endsWith('/thumb.webp'));
    assert.equal(image.base, image.levels[0]!.url.replace('{format}', image.formats[0]!));

    const top = image.levels[image.levels.length - 1]!;
    assert.deepEqual([top.width, top.height], [camera.width, camera.height]);
    assert.deepEqual([image.levels[0]!.cols, image.levels[0]!.rows], [1, 1]);
    image.levels.forEach((level, z) => {
      assert.equal(level.z, z);
      assert.deepEqual(Object.keys(level), ['z', 'width', 'height', 'cols', 'rows', 'tile_width', 'tile_height', 'url']);
      if (z > 0) assert.ok(level.width > image.levels[z - 1]!.width && level.height > image.levels[z - 1]!.height);
      assert.ok(level.cols * level.tile_width >= level.width && (level.cols - 1) * level.tile_width < level.width);
      assert.ok(level.rows * level.tile_height >= level.height && (level.rows - 1) * level.tile_height < level.height);
      assert.ok(Math.abs(level.width / level.height - camera.width / camera.height) < 1 / level.height);
      assert.ok(level.url.includes('{format}'));
      const tiled = level.cols * level.rows > 1;
      assert.equal(level.url.includes('{col}') && level.url.includes('{row}'), tiled);
      assert.equal(/\{(?!format\}|col\}|row\})/.test(level.url), false);
    });

    if (camera.projection === 'equirectangular') {
      assert.equal(image.levels.length, 2);
      assert.deepEqual([image.levels[0]!.width, image.levels[0]!.height], [2048, 1024]);
      assert.deepEqual([top.cols, top.rows], camera.width > 8192 ? [16, 8] : [8, 4]);
      assert.deepEqual([top.tile_width, top.tile_height], [camera.width / top.cols, camera.height / top.rows]);
    } else {
      assert.equal(image.levels[0]!.width, Math.min(1080, camera.width));
      for (const level of image.levels) {
        const large = level.width > 2048 || level.height > 2048;
        assert.equal(level.cols * level.rows > 1, large);
        if (large) assert.ok(level.tile_width <= 1024 && level.tile_height <= 1024);
      }
    }
  }
});

test('the placeholder is a small picture of the image itself, and one sequence has none yet', () => {
  let missing = 0;
  for (const point of TOWN.points) {
    const { image } = NODES.get(point.id)!;
    if (image.placeholder === null) {
      missing++;
      continue;
    }
    assert.deepEqual(Object.keys(image.placeholder), ['type', 'width', 'height', 'data']);
    assert.equal(image.placeholder.type, 'image/png');
    const picture = decodePng(Buffer.from(image.placeholder.data, 'base64'));
    assert.deepEqual([picture.width, picture.height], [64, Math.round((64 * point.height) / point.width)]);
    assert.deepEqual([image.placeholder.width, image.placeholder.height], [picture.width, picture.height]);
    const seen = readPixel(picture.data, 4 * (picture.width * (picture.height >> 1) + (picture.width >> 1)))!;
    assert.equal(seen.rendition, 'placeholder');
    assert.equal(seen.code, pictureCode(point));
  }
  assert.ok(missing > 0 && missing < TOWN.points.length);
  const unmade = TOWN.sequences.filter((s) => s.points.some((p) => NODES.get(p.id)!.image.placeholder === null));
  assert.equal(unmade.length, 1);
  assert.ok(unmade[0]!.points.every((p) => NODES.get(p.id)!.image.placeholder === null));
  assert.ok(TOWN.points.some((p) => NODES.get(p.id)!.image.formats.join() === 'webp,avif'));
  assert.ok(TOWN.points.some((p) => NODES.get(p.id)!.image.formats.join() === 'webp'));
});

test('a sequence has one class of heading, and the pose follows from it', () => {
  const classOf = (name: TownSequenceName): string => NODES.get(sequence(name).points[0]!.id)!.pose.heading_source;
  for (const name of ['main-east', 'main-onward', 'main-west', 'main-again', 'cross', 'lane', 'walk', 'rig'] as const) {
    assert.equal(classOf(name), sequence(name).step >= 2 ? 'track' : 'unknown', name);
  }
  for (const name of ['cross-phone', 'cross-phone-wide', 'gallery'] as const) assert.equal(classOf(name), 'gps_course', name);
  for (const name of ['small-pano', 'small-flat', 'single'] as const) assert.equal(classOf(name), 'unknown', name);
  assert.deepEqual([...new Set(TOWN.sequences.map((s) => classOf(s.name)))].sort(), ['gps_course', 'track', 'unknown']);

  for (const s of TOWN.sequences) {
    for (const point of s.points) {
      const { pose, camera } = NODES.get(point.id)!;
      assert.equal(pose.heading_source, classOf(s.name));
      assert.equal(pose.camera_height === null, pose.camera_height_source === null);
      if (pose.camera_height !== null) assert.equal(pose.camera_height_source, 'assumed');
      assert.ok(pose.bearing !== null && pose.bearing >= 0 && pose.bearing < 360);

      const heading = point.properties.heading;
      if (heading > 0) assert.ok(angleDiff(pose.bearing, heading) <= ROUNDING);
      if (s.name === 'rig') continue;
      assert.deepEqual([pose.mount_offset, pose.pitch, pose.roll], [null, null, null]);
      if (pose.heading_source === 'unknown') assert.deepEqual([pose.image_yaw, pose.image_yaw_source], [null, null]);
      else assert.deepEqual([pose.image_yaw, pose.image_yaw_source], [pose.bearing, 'assumed']);
      assert.equal(pose.quality, pose.heading_source !== 'unknown' && camera.projection === 'perspective' ? 'C' : 'D');
    }
  }
  const grades = TOWN.points.map((p) => NODES.get(p.id)!.pose.quality);
  assert.deepEqual(['A', 'B', 'C', 'D'].map((grade) => grades.filter((given) => given === grade).length), [0, 31, 45, 319]);
  const heights = TOWN.points.map((p) => NODES.get(p.id)!.pose.camera_height);
  assert.ok(heights.includes(null) && heights.some((h) => h !== null));
});

test('the rig is calibrated: its image centre is the bearing less the mount offset, 17.5 degrees to the right of travel', () => {
  const rig = sequence('rig');
  assert.equal(rig.points.length, 31);
  for (const point of rig.points) {
    const { pose } = NODES.get(point.id)!;
    assert.deepEqual([pose.mount_offset, pose.pitch, pose.roll], [-17.5, 2.4, -1.8]);
    assert.deepEqual([pose.heading_source, pose.image_yaw_source, pose.quality], ['track', 'measured', 'B']);
    assert.ok(pose.bearing !== null && pose.image_yaw !== null && pose.image_yaw >= 0 && pose.image_yaw < 360);
    assert.ok(Math.abs(signedDiff(pose.bearing, pose.image_yaw) - 17.5) < 1e-9);
    assert.ok(angleDiff(pose.image_yaw, wrap360(pose.bearing - pose.mount_offset!)) < 1e-9);
    assert.ok(angleDiff(pose.image_yaw, wrap360(pose.bearing + pose.mount_offset!)) > 34.9);
    const next = rig.points[point.order + 1];
    if (next) assert.ok(Math.abs(signedDiff(bearingBetween(point.lngLat, next.lngLat), pose.image_yaw) - 17.5) < 0.2);
  }
  const first = NODES.get(rig.points[0]!.id)!.pose;
  assert.deepEqual([rig.points[0]!.properties.heading, first.bearing, first.image_yaw], [69.7460305, 69.7, 87.2]);

  const { data } = pageOf(rig);
  assert.equal(data.sequence.pose.mount_offset, -17.5);
  assert.ok(data.images.every((row) => row.pitch === 2.4 && row.roll === -1.8 && row.quality === 'B'));
  assert.deepEqual([data.images[0]!.bearing, data.images[0]!.image_yaw], [69.7, 87.2]);
  const found = searchOf({ near: place(rig.points[0]!), radius: 1, limit: 500 }).data.find((row) => row.id === rig.points[0]!.id);
  assert.deepEqual([found?.bearing, found?.image_yaw, found?.quality], [69.7, 87.2, 'B']);

  const others = TOWN.points.filter((p) => p.sequence !== rig.id).map((p) => NODES.get(p.id)!.pose);
  assert.ok(others.every((pose) => pose.mount_offset === null && pose.image_yaw_source !== 'measured' && pose.quality !== 'B'));
});

test('a frame without a usable heading gets its direction of travel from the track', () => {
  const without = TOWN.points.filter((p) => p.properties.heading <= 0);
  assert.ok(without.some((p) => p.properties.heading < 0));
  assert.ok(without.some((p) => p.properties.heading === 0));
  for (const point of without) {
    const frames = sequenceById(point.sequence)!.points;
    const before = frames[Math.max(0, point.order - 1)]!;
    const after = frames[Math.min(frames.length - 1, point.order + 1)]!;
    assert.ok(angleDiff(NODES.get(point.id)!.pose.bearing!, bearingBetween(before.lngLat, after.lngLat)) < 3, String(point.id));
  }
});

test('the clock of a sequence is known as UTC or not known at all', () => {
  const bases = new Set<string>();
  for (const s of TOWN.sequences) {
    const basis = NODES.get(s.points[0]!.id)!.captured_at_basis;
    bases.add(basis);
    assert.ok(s.points.every((p) => NODES.get(p.id)!.captured_at_basis === basis));
  }
  assert.deepEqual([...bases].sort(), ['unknown', 'utc']);
});

test('attribution names the contributor, the licence and the source of imported imagery', () => {
  const names = new Map<number, string | null>();
  let imported = 0;
  for (const point of TOWN.points) {
    const { attribution } = NODES.get(point.id)!;
    assert.equal(attribution.contributor.id, point.properties.created_by_id);
    if (names.has(attribution.contributor.id)) assert.equal(attribution.contributor.name, names.get(attribution.contributor.id));
    names.set(attribution.contributor.id, attribution.contributor.name);
    assert.deepEqual(Object.keys(attribution.licence!), ['id', 'name', 'url']);
    assert.ok(attribution.licence!.url.startsWith('https://'));
    if (attribution.source !== null) {
      imported++;
      assert.deepEqual(Object.keys(attribution.source), ['name', 'url', 'contributor', 'changes']);
      assert.ok(Object.values(attribution.source).every((text) => typeof text === 'string' && text.length > 0));
      assert.ok(new URL(attribution.source.url).hostname.endsWith('.invalid'));
    }
  }
  assert.ok(imported > 0 && imported < TOWN.points.length);
  assert.ok([...names.values()].includes(null));
  const given = [...names.values()].filter((name) => name !== null);
  assert.ok(given.length > 0);
  assert.equal(new Set(given).size, given.length);
});

test('include adds links, alternates and detections in that order and nothing unasked', () => {
  const point = DETECTED[0]!;
  const plain = Object.keys(nodeOf(point.id));
  assert.deepEqual(Object.keys(nodeOf(point.id, 'links')), [...plain, 'algorithm', 'links']);
  assert.deepEqual(Object.keys(nodeOf(point.id, 'alternates')), [...plain, 'algorithm', 'alternates', 'alternates_has_more']);
  assert.deepEqual(Object.keys(nodeOf(point.id, 'detections')), [...plain, 'detections']);
  const all = nodeOf(point.id, 'links,alternates,detections');
  assert.deepEqual(Object.keys(all), [...plain, 'algorithm', 'links', 'alternates', 'alternates_has_more', 'detections']);
  assert.deepEqual(nodeOf(point.id, 'detections,alternates,links'), all);
  assert.equal(all.algorithm, API_ALGORITHM);
  assert.equal(API_ALGORITHM, 'nav-2');
  assert.deepEqual(all.detections, detectionsOf(point.id));
  assert.deepEqual(all.links, NODES.get(point.id)!.links);
  assert.deepEqual(all.alternates, NODES.get(point.id)!.alternates);
});

test('the links of a node are those of nav-2 over the public frames', () => {
  const kinds = new Set<string>();
  for (const point of TOWN.points) {
    const links = linksOf(point);
    const expected = nav.links(point.id).links;
    assert.deepEqual(links.map((link) => [link.type, link.id]), expected.map((link) => [link.kind, link.to.id]), String(point.id));
    assert.ok(links.length <= MAX_LINKS);
    links.forEach((link, i) => {
      kinds.add(link.type);
      const target = pointById(link.id)!;
      const theirs = NODES.get(link.id)!;
      assert.deepEqual(Object.keys(link), ['type', 'id', 'bearing', 'distance', 'geometry', 'projection', 'captured_at', 'preview']);
      assert.ok(Math.abs(link.distance - expected[i]!.distance) <= ROUNDING);
      assert.ok(angleDiff(link.bearing, expected[i]!.bearing) <= ROUNDING);
      assert.ok(link.bearing >= 0 && link.bearing < 360);
      assert.ok(Math.abs(link.distance - metresBetween(point.lngLat, target.lngLat)) < 0.06 + 0.006 * link.distance);
      assert.ok(angleDiff(link.bearing, bearingBetween(point.lngLat, target.lngLat)) < 0.3);
      assert.deepEqual(link.geometry, theirs.geometry);
      assert.equal(link.projection, theirs.camera.projection);
      assert.equal(link.captured_at, theirs.captured_at);
      assert.deepEqual(link.preview, { thumb: theirs.image.thumb, base: theirs.image.base });
    });

    const along = links.filter((link) => link.type === 'next' || link.type === 'prev');
    assert.deepEqual(links.slice(0, along.length), along);
    assert.ok(links.filter((link) => link.type === 'next').length <= 1 && links.filter((link) => link.type === 'prev').length <= 1);
    links.forEach((link, i) => {
      if (link.type === 'next' || link.type === 'prev') return;
      for (const earlier of links.slice(0, i)) assert.ok(angleDiff(link.bearing, earlier.bearing) >= MIN_LINK_SEPARATION - 2 * ROUNDING);
    });
  }
  assert.deepEqual([...kinds].sort(), ['branch', 'continue', 'next', 'prev']);
});

test('next and prev answer each other between neighbouring frames', () => {
  let pairs = 0;
  for (const point of TOWN.points) {
    const frames = sequenceById(point.sequence)!.points;
    for (const link of linksOf(point)) {
      if (link.type !== 'next' && link.type !== 'prev') continue;
      const target = pointById(link.id)!;
      const step = link.type === 'next' ? 1 : -1;
      assert.equal(target.sequence, point.sequence);
      assert.ok((target.order - point.order) * step > 0);
      assert.ok((target.frame - point.frame) * step > 0);
      assert.ok(link.distance <= 60);
      for (let order = point.order + step; order !== target.order; order += step) {
        const skipped = frames[order]!;
        assert.ok(Math.hypot(skipped.x - point.x, skipped.y - point.y) < NAV2.burst);
      }
      if (target.order === point.order + step && link.distance <= 40) {
        const back = linksOf(target).find((other) => other.type === (link.type === 'next' ? 'prev' : 'next'));
        assert.equal(back?.id, point.id);
        assert.equal(back?.distance, link.distance);
        assert.ok(angleDiff(back!.bearing, link.bearing + 180) <= 0.1 + 1e-9);
        pairs++;
      }
    }
  }
  assert.ok(pairs > TOWN.points.length);
});

test('next and prev step over hidden frames', () => {
  let stepped = 0;
  for (const s of TOWN.sequences) {
    s.points.forEach((point, rank) => {
      const after = s.points[rank + 1];
      if (!after || after.frame === point.frame + 1) return;
      const apart = Math.hypot(after.x - point.x, after.y - point.y);
      if (apart < NAV2.burst || apart > 40) return;
      stepped++;
      assert.equal(linksOf(point).find((link) => link.type === 'next')?.id, after.id, s.name);
      assert.equal(linksOf(after).find((link) => link.type === 'prev')?.id, point.id, s.name);
    });
  }
  assert.ok(stepped > 0);
});

test('alternates are other passes by day, newest first, the nearest of each direction', () => {
  let most = 0;
  const directions = new Set<string>();
  for (const point of TOWN.points) {
    const node = NODES.get(point.id)!;
    const found = nav.links(point.id).alternates;
    assert.equal(node.alternates_has_more, false);
    assert.ok(node.alternates!.length <= API_ALTERNATE_GROUPS);
    most = Math.max(most, node.alternates!.length);
    const dates = node.alternates!.map((group) => group.date);
    assert.deepEqual(dates, dates.slice().sort().reverse());
    assert.equal(new Set(dates).size, dates.length);
    assert.deepEqual(new Set(dates), new Set(found.map((a) => dayOf(a.to.id))));

    for (const group of node.alternates!) {
      assert.deepEqual(Object.keys(group), ['date', 'images']);
      assert.match(group.date, /^\d{4}-\d\d-\d\d$/);
      assert.ok(['same', 'opposite', 'same,opposite'].includes(group.images.map((image) => image.direction).join()));
      for (const image of group.images) {
        directions.add(image.direction);
        const theirs = NODES.get(image.id)!;
        assert.deepEqual(Object.keys(image), ['id', 'captured_at', 'distance', 'direction', 'geometry', 'projection', 'preview']);
        assert.equal(image.captured_at!.slice(0, 10), group.date);
        assert.equal(image.captured_at, theirs.captured_at);
        assert.deepEqual(image.geometry, theirs.geometry);
        assert.equal(image.projection, theirs.camera.projection);
        assert.deepEqual(image.preview, { thumb: theirs.image.thumb, base: theirs.image.base });

        const rivals = found.filter((a) => dayOf(a.to.id) === group.date && a.sameDirection === (image.direction === 'same'));
        const nearest = rivals.reduce((best, a) => (a.distance < best.distance ? a : best));
        assert.equal(image.id, nearest.to.id);
        assert.ok(Math.abs(image.distance - nearest.distance) <= ROUNDING);

        const there = pointById(image.id)!;
        const aside = Math.hypot(there.x - point.x, there.y - point.y) * Math.sin((bearing(point, there) - nav.track(point.id)!) * RAD);
        assert.ok(Math.abs(aside) <= NAV2.lateral + 1e-9);
        const turn = angleDiff(nav.track(point.id)!, nav.track(there.id)!);
        assert.equal(image.direction, turn < 90 ? 'same' : 'opposite');
      }
    }
  }
  assert.equal(most, 4);
  assert.deepEqual([...directions].sort(), ['opposite', 'same']);
});

test('a server with a lower cap on alternates keeps the newest day groups and says that older ones exist', () => {
  assert.equal(API_ALTERNATE_GROUPS, 30);
  const capped = (id: number, alternateGroups: number): ApiNode =>
    api<ApiDocument<ApiNode>>('GET', apiPath.image(id), { include: 'links,alternates' }, { alternateGroups }).body!.data;

  const busy = TOWN.points[12]!;
  const dates = ['2026-04-19', '2025-09-02', '2023-07-30', '2022-10-03'];
  assert.deepEqual(NODES.get(busy.id)!.alternates!.map((group) => group.date), dates);
  for (const cap of [1, 2, 3]) {
    const node = capped(busy.id, cap);
    assert.deepEqual(node.alternates!.map((group) => group.date), dates.slice(0, cap));
    assert.equal(node.alternates_has_more, true);
  }
  for (const cap of [4, 5, 30, 1000]) assert.deepEqual(capped(busy.id, cap), NODES.get(busy.id));

  let cut = 0;
  for (const point of TOWN.points) {
    const whole = NODES.get(point.id)!;
    for (const cap of [1, 2, 3, 4]) {
      const node = capped(point.id, cap);
      assert.deepEqual(node.alternates, whole.alternates!.slice(0, cap));
      assert.equal(node.alternates_has_more, whole.alternates!.length > cap);
      assert.deepEqual({ ...node, alternates: whole.alternates, alternates_has_more: false }, whole);
      if (node.alternates_has_more) cut++;
    }
  }
  assert.equal(cut, 491);
});

test('the cap on alternates changes no other route and has to be a whole number of at least 1', () => {
  const point = TOWN.points[12]!;
  const paths = [apiPath.images, apiPath.imageDetections(point.id), apiPath.sequenceImages(point.sequence), apiPath.sequenceDetections(point.sequence)];
  const queries: ApiQuery[] = [{ ids: String(point.id), include: 'links' }, {}, { limit: 5 }, {}];
  paths.forEach((path, n) => {
    const usual = api('GET', path, queries[n]);
    const capped = api('GET', path, queries[n], { alternateGroups: 1 });
    assert.deepEqual({ ...capped, headers: { ...capped.headers, 'x-request-id': '' } }, { ...usual, headers: { ...usual.headers, 'x-request-id': '' } });
  });
  assert.deepEqual(api('GET', apiPath.image(point.id), {}, {}).body, api('GET', apiPath.image(point.id)).body);
  assert.deepEqual(api('GET', apiPath.image(point.id), {}, { alternateGroups: 1 }).body, api('GET', apiPath.image(point.id)).body);

  for (const bad of [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
    assert.throws(
      () => api('GET', apiPath.image(point.id), {}, { alternateGroups: bad }),
      (error: Error) => error instanceof RangeError && error.message === `alternateGroups has to be a whole number of at least 1, not ${bad}`,
    );
  }
});

test('two images that list each other as alternates agree on distance and direction', () => {
  let mutual = 0;
  for (const point of TOWN.points) {
    for (const there of alternatesOf(point)) {
      const back = alternatesOf(pointById(there.id)!).find((image) => image.id === point.id);
      if (!back) continue;
      mutual++;
      assert.equal(back.distance, there.distance);
      assert.equal(back.direction, there.direction);
    }
  }
  assert.ok(mutual > 0);
});

test('a batch answers in the order asked, with null for a hidden or unknown image', () => {
  const [a, b] = [TOWN.points[0]!, TOWN.points[TOWN.points.length - 1]!];
  const asked = [b.id, HIDDEN[0]!.id, a.id, UNUSED_ID, b.id];
  const plain = get<ApiDocument<(ApiNode | null)[]>>(apiPath.images, { ids: asked.join(',') }).data;
  assert.deepEqual(plain, [nodeOf(b.id), null, nodeOf(a.id), null, nodeOf(b.id)]);
  const linked = get<ApiDocument<(ApiNode | null)[]>>(apiPath.images, { ids: asked.join(','), include: 'links' }).data;
  assert.deepEqual(linked, [nodeOf(b.id, 'links'), null, nodeOf(a.id, 'links'), null, nodeOf(b.id, 'links')]);
  assert.deepEqual(Object.keys(get<object>(apiPath.images, { ids: String(a.id) })), ['data']);

  const fifty = TOWN.points.slice(0, 50).map((p) => p.id);
  assert.deepEqual(ids(get<ApiDocument<ApiNode[]>>(apiPath.images, { ids: fifty.join(',') }).data), fifty);
  refusal(apiPath.images, { ids: [...fifty, b.id].join(',') }, 422, 'invalid-parameter');
  for (const include of ['alternates', 'detections', 'links,alternates']) {
    refusal(apiPath.images, { ids: String(a.id), include }, 422, 'invalid-parameter');
  }
  for (const bad of ['', '0', 'abc', `${a.id},`, `${a.id};${b.id}`, '-1', '1.5']) {
    refusal(apiPath.images, { ids: bad }, 422, 'invalid-parameter');
  }
  for (const paged of [{ limit: 10 }, { cursor: 'x' }]) refusal(apiPath.images, { ids: String(a.id), ...paged }, 422, 'invalid-parameter');
});

test('a sequence page lists the public frames in capture order, by time and then id', () => {
  for (const s of TOWN.sequences) {
    const { data, pagination } = pageOf(s);
    assert.deepEqual(Object.keys(data), ['sequence', 'images']);
    assert.deepEqual(Object.keys(data.sequence), ['id', 'count', 'captured_at_basis', 'camera', 'pose', 'attribution', 'image_templates']);
    assert.deepEqual(ids(data.images), ids(s.points), s.name);
    assert.deepEqual(pagination, { limit: 500, has_more: false, next_cursor: null, prev_cursor: null });
    assert.equal(data.sequence.id, s.id);
    assert.equal(data.sequence.count, s.points.length);

    const first = NODES.get(s.points[0]!.id)!;
    const cameras = s.points.map((p) => JSON.stringify(NODES.get(p.id)!.camera));
    const shared = JSON.stringify(data.sequence.camera);
    const framesWith = (camera: string): number => cameras.filter((other) => other === camera).length;
    assert.equal(data.sequence.captured_at_basis, first.captured_at_basis);
    assert.ok(cameras.every((camera) => framesWith(camera) <= framesWith(shared)), s.name);
    assert.deepEqual(data.sequence.attribution, first.attribution);
    assert.deepEqual(data.sequence.pose, {
      heading_source: first.pose.heading_source,
      mount_offset: first.pose.mount_offset,
      camera_height: first.pose.camera_height,
      camera_height_source: first.pose.camera_height_source,
    });

    data.images.forEach((row, i) => {
      const node = NODES.get(row.id)!;
      const own = JSON.stringify(node.camera) !== shared;
      assert.deepEqual(Object.keys(row), own ? [...ROW_KEYS, 'camera'] : ROW_KEYS);
      assert.equal(row.index, node.sequence.index);
      if (i > 0) assert.ok(row.index > data.images[i - 1]!.index);
      assert.equal(row.captured_at, node.captured_at);
      assert.deepEqual(row.geometry, node.geometry);
      for (const member of ['bearing', 'image_yaw', 'pitch', 'roll', 'quality'] as const) assert.equal(row[member], node.pose[member]);
      assert.equal(row.detection_count, node.detection_count);
      assert.deepEqual(row.camera ?? data.sequence.camera, node.camera);
      assert.deepEqual(node.attribution, data.sequence.attribution);
      const fill = (template: string): string => template.replace('{key}', row.image.key).replace('{version}', row.image.version);
      assert.equal(fill(data.sequence.image_templates.thumb), node.image.thumb);
      assert.equal(fill(data.sequence.image_templates.base), node.image.base);
    });
  }
});

test('a frame whose camera is not the one of its sequence carries its own in its row', () => {
  const gallery = sequence('gallery');
  const { data } = pageOf(gallery);
  const usual = { projection: 'perspective', width: 4000, height: 3000, hfov: 69.4, vfov: 54.9, make: 'Samplephone', model: 'SP-2' };
  assert.deepEqual(data.sequence.camera, usual);
  assert.deepEqual(data.images.map((row) => row.camera), [
    { ...usual, hfov: null, vfov: null },
    undefined,
    undefined,
    undefined,
    undefined,
    { ...usual, width: 3000, height: 4000, vfov: 85.4 },
    undefined,
  ]);
  assert.deepEqual(gallery.points.map((p) => NODES.get(p.id)!.camera), data.images.map((row) => row.camera ?? usual));
  assert.equal(gallery.points[4]!.properties.resolution, 'nonexnone');

  for (const s of TOWN.sequences) {
    if (s !== gallery) assert.ok(pageOf(s).data.images.every((row) => !('camera' in row)), s.name);
  }
});

test('a frame held upright has levels that are taller than wide', () => {
  const upright = sequence('gallery').points[5]!;
  const { image, camera } = NODES.get(upright.id)!;
  assert.deepEqual([camera.projection, camera.width, camera.height], ['perspective', 3000, 4000]);
  const shapes = image.levels.map((level) => [level.width, level.height, level.cols, level.rows]);
  assert.deepEqual(shapes, [[1080, 1440, 1, 1], [2160, 2880, 3, 3], [3000, 4000, 3, 4]]);
  assert.deepEqual([image.placeholder?.width, image.placeholder?.height], [64, 85]);
  assert.deepEqual(detectionsOf(upright.id).size, [3000, 4000]);
});

test('an image that is a sequence by itself has no links, no alternates and a page of one row', () => {
  const single = sequence('single');
  const photo = single.points[0]!;
  const node = NODES.get(photo.id)!;
  assert.deepEqual(node.sequence, { id: single.id, index: 0, count: 1 });
  assert.deepEqual([node.links, node.alternates, node.alternates_has_more], [[], [], false]);
  assert.deepEqual([node.pose.bearing, node.pose.heading_source, node.pose.image_yaw, node.pose.quality], [301.7, 'unknown', null, 'D']);

  const { data, pagination } = pageOf(single);
  assert.deepEqual([data.sequence.count, ids(data.images)], [1, [photo.id]]);
  assert.deepEqual(pagination, { limit: 500, has_more: false, next_cursor: null, prev_cursor: null });
  assert.deepEqual(ids(pageOf(single, { around: photo.id, limit: 1 }).data.images), [photo.id]);
  assert.deepEqual(ids(searchOf({ near: place(photo), radius: 140, limit: 500 }).data), [photo.id]);
});

test('cursors walk a sequence forwards and backwards without losing or repeating a frame', () => {
  const all = ids(LONGEST.points);
  const limit = 7;
  assert.ok(all.length > 3 * limit);

  const pages: ApiPage<ApiSequencePage>[] = [pageOf(LONGEST, { limit })];
  assert.equal(pages[0]!.pagination.prev_cursor, null);
  while (pages[pages.length - 1]!.pagination.next_cursor !== null) {
    const { pagination } = pages[pages.length - 1]!;
    assert.equal(pagination.has_more, true);
    pages.push(pageOf(LONGEST, { limit, cursor: pagination.next_cursor! }));
  }
  assert.deepEqual(pages.flatMap((page) => ids(page.data.images)), all);
  assert.equal(pages.length, Math.ceil(all.length / limit));
  assert.ok(pages.every((page) => page.pagination.limit === limit && page.data.sequence.count === all.length));
  assert.equal(pages[pages.length - 1]!.pagination.has_more, false);
  assert.equal(pages[pages.length - 1]!.data.images.length, all.length % limit || limit);

  let page = pages[pages.length - 1]!;
  const back: number[] = ids(page.data.images);
  while (page.pagination.prev_cursor !== null) {
    page = pageOf(LONGEST, { limit, cursor: page.pagination.prev_cursor });
    assert.equal(page.data.images.length, Math.min(limit, all.length - back.length));
    assert.equal(page.pagination.has_more, true);
    back.unshift(...ids(page.data.images));
  }
  assert.deepEqual(back, all);

  const second = pages[1]!;
  assert.deepEqual(pageOf(LONGEST, { limit, cursor: second.pagination.prev_cursor! }).data.images, pages[0]!.data.images);
  assert.deepEqual(ids(pageOf(LONGEST, { limit: 3, cursor: pages[0]!.pagination.next_cursor! }).data.images), all.slice(limit, limit + 3));
});

test('around returns the page that holds an image, with half the limit before it', () => {
  const frames = LONGEST.points;
  const all = ids(frames);
  for (const limit of [1, 2, 9, 10]) {
    for (const at of [0, 1, Math.floor(limit / 2), frames.length >> 1, frames.length - 2, frames.length - 1]) {
      const page = pageOf(LONGEST, { around: all[at]!, limit });
      const got = ids(page.data.images);
      const from = Math.max(0, at - Math.floor(limit / 2));
      assert.deepEqual(got, all.slice(from, from + got.length));
      assert.ok(got.includes(all[at]!));
      assert.ok(got.length <= limit);
      assert.equal(got.indexOf(all[at]!), Math.min(at, Math.floor(limit / 2)));
      assert.equal(page.pagination.has_more, from + got.length < all.length);
      assert.equal(page.pagination.prev_cursor === null, from === 0);
      if (page.pagination.next_cursor !== null) {
        assert.equal(ids(pageOf(LONGEST, { limit, cursor: page.pagination.next_cursor }).data.images)[0], all[from + got.length]);
      }
      if (page.pagination.prev_cursor !== null) {
        assert.equal(ids(pageOf(LONGEST, { limit, cursor: page.pagination.prev_cursor }).data.images).pop(), all[from - 1]);
      }
    }
  }
  assert.deepEqual(ids(pageOf(LONGEST, { around: all[0]! }).data.images), all);
});

test('a sequence page refuses a cursor that is not its own and an image that is not in it', () => {
  const other = TOWN.sequences.find((s) => s !== LONGEST)!;
  const mine = pageOf(LONGEST, { limit: 5 }).pagination.next_cursor!;
  const path = apiPath.sequenceImages(LONGEST.id);
  refusal(apiPath.sequenceImages(other.id), { cursor: mine }, 422, 'invalid-parameter');
  const foreign = searchOf({ near: place(LONGEST.points[0]!), limit: 1 }).pagination.next_cursor!;
  for (const cursor of ['', 'x', 'e30', mine.slice(0, -4), `${mine}A`, foreign]) refusal(path, { cursor }, 422, 'invalid-parameter');
  refusal(path, { cursor: mine, around: LONGEST.points[0]!.id }, 422, 'invalid-parameter');
  for (const around of [other.points[0]!.id, UNUSED_ID, 'abc', 0]) refusal(path, { around }, 422, 'invalid-parameter');
  for (const limit of [0, 1001, -1, 1.5, 'ten', '']) refusal(path, { limit }, 422, 'invalid-parameter');
  assert.equal(pageOf(LONGEST, { limit: 1000 }).pagination.limit, 1000);
  refusal(apiPath.sequenceImages('no-such-sequence'), {}, 404, 'not-found');
  refusal(`${API_BASE}/sequences/%E0%A4%A/images`, {}, 404, 'not-found');
  refusal(apiPath.sequenceDetections('no-such-sequence'), {}, 404, 'not-found');
});

test('a search near a position returns the true circle, nearest first', () => {
  const centres = [TOWN.origin, ...TOWN.sequences.map((s) => s.points[s.points.length >> 1]!.lngLat)];
  for (const centre of centres) {
    for (const radius of [1, 12.5, 50, 200]) {
      const { data, pagination } = searchOf({ near: centre.join(','), radius, limit: 500 });
      const expected = pointsNear(centre, radius);
      assert.deepEqual(ids(data), expected.map((r) => r.point.id));
      assert.deepEqual(pagination, { limit: 500, has_more: false, next_cursor: null });
      const inside = new Set(ids(data));
      for (const point of TOWN.points) assert.equal(inside.has(point.id), metresBetween(centre, point.lngLat) <= radius);
      data.forEach((row, i) => {
        const node = NODES.get(row.id)!;
        assert.deepEqual(Object.keys(row), SEARCH_KEYS);
        assert.ok(Math.abs(row.distance! - expected[i]!.distance) <= ROUNDING);
        assert.deepEqual(row.sequence, { id: node.sequence.id, index: node.sequence.index });
        assert.equal(row.captured_at, node.captured_at);
        assert.deepEqual(row.geometry, node.geometry);
        assert.deepEqual([row.bearing, row.image_yaw, row.quality], [node.pose.bearing, node.pose.image_yaw, node.pose.quality]);
        assert.equal(row.projection, node.camera.projection);
        assert.deepEqual(row.preview, { thumb: node.image.thumb, base: node.image.base });
        assert.equal(row.detection_count, node.detection_count);
      });
    }
  }
});

test('the radius of a search is honoured to the millimetre and defaults to 50 m', () => {
  const centre = TOWN.origin;
  const ranked = pointsNear(centre, 200);
  assert.ok(ranked.length > 30);
  for (const k of [0, 9, 29, ranked.length - 1]) {
    const { point, distance } = ranked[k]!;
    if (distance < 1.01) continue;
    const reach = (radius: number): number[] => ids(searchOf({ near: centre.join(','), radius: radius.toFixed(3), limit: 500 }).data);
    assert.ok(reach(Math.ceil(distance * 1000) / 1000).includes(point.id));
    assert.ok(!reach(Math.floor(distance * 1000) / 1000 - 0.001).includes(point.id));
  }
  const usual = searchOf({ near: centre.join(',') });
  assert.equal(usual.pagination.limit, 20);
  assert.deepEqual(ids(usual.data), pointsNear(centre, 50).slice(0, 20).map((r) => r.point.id));
  assert.equal(usual.pagination.has_more, pointsNear(centre, 50).length > 20);
  assert.deepEqual(searchOf({ near: centre.join(','), radius: 50, sort: 'distance', limit: 20 }), usual);
  assert.deepEqual(searchOf({ near: '0,0', radius: 200 }), { data: [], pagination: { limit: 20, has_more: false, next_cursor: null } });
});

test('a search can put the newest images first', () => {
  const near = TOWN.origin.join(',');
  const byDistance = searchOf({ near, radius: 60, limit: 500 }).data;
  const newest = searchOf({ near, radius: 60, limit: 500, sort: 'newest' }).data;
  const times = newest.map((row) => Date.parse(row.captured_at!));
  assert.deepEqual(times, times.slice().sort((a, b) => b - a));
  assert.deepEqual(ids(newest).sort(), ids(byDistance).sort());
  assert.notDeepEqual(ids(newest), ids(byDistance));
  assert.ok(new Set(newest.map((row) => row.sequence.id)).size > 3);
  newest.forEach((row) => assert.deepEqual(row, byDistance.find((other) => other.id === row.id)));
});

test('a search pages with a cursor that belongs to the query it came from', () => {
  for (const query of [
    { near: TOWN.origin.join(','), radius: 80 },
    { near: TOWN.origin.join(','), radius: 80, sort: 'newest' },
    { bbox: boxAround(pointsNear(TOWN.origin, 50)[0]!.point, 0.0008) },
  ]) {
    const all = searchOf({ ...query, limit: 500 }).data;
    assert.ok(all.length > 20);
    const got: ApiSearchRow[] = [];
    let cursor: string | null = null;
    let pages = 0;
    do {
      const page: ApiPage<ApiSearchRow[]> = searchOf({ ...query, limit: 9, ...(cursor === null ? {} : { cursor }) });
      assert.equal(page.pagination.limit, 9);
      assert.equal(page.pagination.has_more, page.pagination.next_cursor !== null);
      assert.equal('prev_cursor' in page.pagination, false);
      got.push(...page.data);
      cursor = page.pagination.next_cursor;
      pages++;
    } while (cursor !== null);
    assert.deepEqual(got, all);
    assert.equal(pages, Math.ceil(all.length / 9));
  }

  const near = TOWN.origin.join(',');
  const cursor = searchOf({ near, radius: 80, limit: 5 }).pagination.next_cursor!;
  assert.equal(searchOf({ near, radius: 80, limit: 3, cursor }).data.length, 3);
  const others: Record<string, string | number>[] = [
    { near, radius: 81 },
    { near, radius: 80, sort: 'newest' },
    { near, radius: 80, projection: 'perspective' },
    { near, radius: 80, captured_after: '2020-01-01' },
    { bbox: boxAround(TOWN.points[0]!, 0.001) },
  ];
  for (const other of others) refusal(apiPath.images, { ...other, cursor }, 422, 'invalid-parameter');
  const foreign = pageOf(LONGEST, { limit: 5 }).pagination.next_cursor!;
  for (const bad of ['', 'x', cursor.slice(2), foreign]) {
    refusal(apiPath.images, { near, radius: 80, cursor: bad }, 422, 'invalid-parameter');
  }
});

test('a box search honours its edges exactly and orders by id', () => {
  const inside = (west: number, south: number, east: number, north: number): number[] => {
    const { data, pagination } = searchOf({ bbox: [west, south, east, north].join(',') });
    assert.deepEqual(ids(data), pointsInBox(west, south, east, north).map((p) => p.id));
    assert.deepEqual(ids(data), ids(data).slice().sort((a, b) => a - b));
    assert.deepEqual(pagination, { limit: 500, has_more: false, next_cursor: null });
    for (const row of data) assert.equal('distance' in row, false);
    return ids(data);
  };
  const by = 0.0004;
  const nudge = 1e-9;
  for (const s of TOWN.sequences) {
    for (const point of [s.points[0]!, s.points[s.points.length - 1]!]) {
      const [lng, lat] = point.lngLat;
      assert.ok(inside(lng, lat, lng, lat).includes(point.id));
      assert.ok(inside(lng, lat - by, lng + by, lat + by).includes(point.id));
      assert.ok(!inside(lng + nudge, lat - by, lng + by, lat + by).includes(point.id));
      assert.ok(inside(lng - by, lat - by, lng, lat + by).includes(point.id));
      assert.ok(!inside(lng - by, lat - by, lng - nudge, lat + by).includes(point.id));
      assert.ok(inside(lng - by, lat, lng + by, lat + by).includes(point.id));
      assert.ok(!inside(lng - by, lat + nudge, lng + by, lat + by).includes(point.id));
      assert.ok(inside(lng - by, lat - by, lng + by, lat).includes(point.id));
      assert.ok(!inside(lng - by, lat - by, lng + by, lat - nudge).includes(point.id));
    }
  }
  const row = searchOf({ bbox: boxAround(TOWN.points[0]!, 0) }).data[0]!;
  assert.deepEqual(Object.keys(row), SEARCH_KEYS.filter((key) => key !== 'distance'));
});

test('a box of up to 0.02 degrees a side is searched, a larger one is too large and a backward one invalid', () => {
  const [lng, lat] = TOWN.origin;
  const west = Number((lng - 0.01).toFixed(4));
  const south = Number((lat - 0.01).toFixed(4));
  const box = (width: number, height: number): string => [west, south, (west + width).toFixed(4), (south + height).toFixed(4)].join(',');
  const [east, north] = [Number((west + 0.02).toFixed(4)), Number((south + 0.02).toFixed(4))];
  assert.deepEqual(ids(searchOf({ bbox: box(0.02, 0.02) }).data), ids(pointsInBox(west, south, east, north)));
  assert.ok(searchOf({ bbox: box(0.02, 0.02), limit: 1 }).pagination.has_more);

  for (const [width, height] of [[0.0201, 0.01], [0.01, 0.0201], [1, 1]] as const) {
    const problem = refusal(apiPath.images, { bbox: box(width, height) }, 422, 'area-too-large');
    assert.deepEqual(problem.errors!.map((error) => error.parameter), ['bbox']);
  }
  const backward = [
    `${west + 0.01},${south},${west},${south + 0.01}`,
    `${west},${south + 0.01},${west + 0.01},${south}`,
    '179.99,0,-179.99,0.01',
  ];
  for (const bbox of backward) refusal(apiPath.images, { bbox }, 422, 'invalid-parameter');
  for (const bbox of ['', '1,2,3', '1,2,3,4,5', 'a,b,c,d', '0,0,0.01,91', '181,0,181.01,0.01', '0 0 0.01 0.01']) {
    refusal(apiPath.images, { bbox }, 422, 'invalid-parameter');
  }
  for (const extra of [{ radius: 10 }, { sort: 'newest' }]) {
    refusal(apiPath.images, { bbox: box(0.01, 0.01), ...extra }, 422, 'invalid-parameter');
  }
});

test('a search filters by projection and by capture time, from an instant on and up to another', () => {
  const near = TOWN.origin.join(',');
  const base = { near, radius: 200, limit: 500 };
  const all = searchOf(base).data;
  for (const projection of ['equirectangular', 'perspective']) {
    const rows = searchOf({ ...base, projection }).data;
    assert.ok(rows.length > 0 && rows.length < all.length);
    assert.deepEqual(rows, all.filter((row) => row.projection === projection));
  }
  const neither = TOWN.points.find((p) => NODES.get(p.id)!.camera.projection === null)!;
  const around = { near: place(neither), radius: 200, limit: 500 };
  assert.ok(ids(searchOf(around).data).includes(neither.id));
  for (const projection of ['equirectangular', 'perspective']) {
    assert.ok(!ids(searchOf({ ...around, projection }).data).includes(neither.id));
  }

  const times = [...new Set(all.map((row) => row.captured_at!))].sort((a, b) => Date.parse(a) - Date.parse(b));
  const middle = times[times.length >> 1]!;
  const from = Date.parse(middle);
  assert.deepEqual(searchOf({ ...base, captured_after: middle }).data, all.filter((row) => Date.parse(row.captured_at!) >= from));
  assert.deepEqual(searchOf({ ...base, captured_before: middle }).data, all.filter((row) => Date.parse(row.captured_at!) < from));
  assert.ok(ids(searchOf({ ...base, captured_after: middle }).data).some((id) => NODES.get(id)!.captured_at === middle));
  assert.ok(!ids(searchOf({ ...base, captured_before: middle }).data).some((id) => NODES.get(id)!.captured_at === middle));

  const day = NODES.get(sequence('main-east').points[0]!.id)!.captured_at!.slice(0, 10);
  const next = new Date(Date.parse(`${day}T00:00:00Z`) + 86400000).toISOString().slice(0, 10);
  const thatDay = searchOf({ ...base, captured_after: day, captured_before: next }).data;
  assert.ok(thatDay.length > 0);
  assert.deepEqual(thatDay, all.filter((row) => row.captured_at!.startsWith(day)));
  const corner = pointById(thatDay[0]!.id)!;
  const [lng, lat] = corner.lngLat;
  const filters = { captured_after: day, captured_before: next, projection: 'equirectangular' };
  const boxed = searchOf({ bbox: boxAround(corner, 0.005), ...filters }).data;
  const expected = pointsInBox(lng - 0.005, lat - 0.005, lng + 0.005, lat + 0.005).filter((p) => {
    const node = NODES.get(p.id)!;
    return dayOf(p.id) === day && node.camera.projection === 'equirectangular';
  });
  assert.ok(boxed.length > 0);
  assert.deepEqual(ids(boxed), ids(expected));

  for (const bad of ['yesterday', '2025-13-01', '2025-06-14 09:00:00', '2025-06-14T09:00:00', '2025-06-14T09:00:00+02:00', '']) {
    refusal(apiPath.images, { ...base, captured_after: bad }, 422, 'invalid-parameter');
    refusal(apiPath.images, { ...base, captured_before: bad }, 422, 'invalid-parameter');
  }
  refusal(apiPath.images, { ...base, projection: 'fisheye' }, 422, 'invalid-parameter');
});

test('detections are boxes inside their image, and exactly one crosses the seam of a panorama', () => {
  assert.ok(DETECTED.length >= 3);
  const keys = new Set<string>();
  const crossing: ApiImageDetections[] = [];
  const edges = new Set<string>();
  let flat = 0;
  for (const point of DETECTED) {
    const node = NODES.get(point.id)!;
    const found = detectionsOf(point.id);
    assert.deepEqual(Object.keys(found), ['image_id', 'size', 'projection', 'run', 'detections']);
    assert.equal(found.image_id, point.id);
    assert.deepEqual(found.size, [point.width, point.height]);
    assert.equal(found.projection, node.camera.projection);
    assert.match(found.run, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/);
    assert.ok(Date.parse(found.run) > Math.max(...sequenceById(point.sequence)!.points.map(millis)));
    assert.equal(found.detections.length, node.detection_count);

    for (const detection of found.detections) {
      assert.deepEqual(Object.keys(detection), ['key', 'object_id', 'class', 'score', 'confidence', 'box', 'position']);
      assert.ok(!keys.has(detection.key));
      keys.add(detection.key);
      assert.ok(Number.isSafeInteger(detection.object_id) && detection.object_id > 0);
      assert.match(detection.class, /^detect-sample-[a-z]+-s\d$/);
      assert.ok(detection.score > 0 && detection.score <= 1 && detection.confidence > 0 && detection.confidence <= 1);
      const [x0, y0, x1, y1] = detection.box;
      assert.equal(detection.box.length, 4);
      assert.ok(detection.box.every((v) => v >= 0 && v <= 1));
      assert.ok(y0 < y1);
      assert.notEqual(x0, x1);
      if (x0 > x1) crossing.push(found);
      if (x0 === 0) edges.add(`${found.projection} left`);
      if (x1 === 1) edges.add(`${found.projection} right`);
      if (found.projection === 'perspective') flat++;

      if (detection.position !== null) {
        assert.deepEqual(Object.keys(detection.position), ['lon', 'lat', 'quality']);
        assert.ok(metresBetween([detection.position.lon, detection.position.lat], point.lngLat) < 100);
        if (found.projection === 'equirectangular') assert.equal(detection.position.quality, 'on_track');
        if (detection.position.quality === 'on_track') {
          const { lon, lat } = detection.position;
          assert.ok(sequenceById(point.sequence)!.points.some((p) => metresBetween([lon, lat], p.lngLat) < 0.02));
        }
      }
    }
  }
  assert.equal(crossing.length, 1);
  assert.equal(crossing[0]!.projection, 'equirectangular');
  assert.ok(flat > 0);
  assert.ok(edges.has('equirectangular left') && edges.has('equirectangular right') && edges.has('perspective left'));
});

test('an object keeps its number, class, confidence and position through the frames of a run', () => {
  const objects = new Map<string, ApiDetection[]>();
  const qualities = new Set<string>();
  for (const point of DETECTED) {
    for (const detection of detectionsOf(point.id).detections) {
      const name = `${point.sequence} ${detection.object_id}`;
      objects.set(name, [...(objects.get(name) ?? []), detection]);
      qualities.add(detection.position?.quality ?? 'none');
    }
  }
  const lasting = (detection: ApiDetection): unknown[] => [detection.class, detection.confidence, detection.position];
  for (const seen of objects.values()) {
    for (const detection of seen) assert.deepEqual(lasting(detection), lasting(seen[0]!));
  }
  assert.ok([...objects.values()].some((seen) => seen.length > 1));
  assert.ok(objects.size > new Set([...objects.keys()].map((name) => name.split(' ')[0])).size);
  assert.deepEqual([...qualities].sort(), ['none', 'on_track', 'triangulated']);
});

test('the detections of a sequence are those of its images, in order, and an image without any says so', () => {
  let listed = 0;
  for (const s of TOWN.sequences) {
    const answer = api<ApiPage<ApiSequenceDetections>>('GET', apiPath.sequenceDetections(s.id));
    assert.equal(answer.status, 200);
    const { data, pagination } = answer.body!;
    const expected = s.points.filter((p) => NODES.get(p.id)!.detection_count! > 0);
    assert.deepEqual(Object.keys(data), ['sequence_id', 'run', 'images']);
    assert.equal(data.sequence_id, s.id);
    assert.deepEqual(pagination, { limit: 250, has_more: false, next_cursor: null });
    assert.deepEqual(data.images.map((image) => image.image_id), ids(expected));
    for (const image of data.images) {
      const { run, ...rest } = detectionsOf(image.image_id);
      assert.deepEqual(image, rest);
      assert.equal(run, data.run);
      listed++;
    }
    assert.equal(detectionsOf(s.points[0]!.id).run, data.run);
  }
  assert.equal(listed, DETECTED.length);

  const bare = TOWN.points.find((p) => NODES.get(p.id)!.detection_count === 0)!;
  assert.deepEqual(detectionsOf(bare.id).detections, []);
  assert.equal(detectionsOf(bare.id).image_id, bare.id);
  refusal(apiPath.sequenceDetections(LONGEST.id), { cursor: 'x' }, 422, 'invalid-parameter');
  refusal(apiPath.sequenceDetections(LONGEST.id), { limit: 10 }, 422, 'invalid-parameter');
  refusal(apiPath.imageDetections(bare.id), { include: 'links' }, 422, 'invalid-parameter');
});

test('a hidden frame is in no document', () => {
  assert.ok(HIDDEN.length > 0);
  const linked = new Set(TOWN.points.flatMap((p) => [...ids(linksOf(p)), ...ids(alternatesOf(p))]));
  for (const frame of HIDDEN) {
    const s = sequenceById(frame.sequence)!;
    const problem = refusal(apiPath.image(frame.id), {}, 404, 'not-found');
    assert.equal(problem.detail, `No public image has the id ${frame.id}.`);
    refusal(apiPath.image(frame.id), { include: 'links,alternates,detections' }, 404, 'not-found');
    refusal(apiPath.imageDetections(frame.id), {}, 404, 'not-found');
    refusal(apiPath.sequenceImages(s.id), { around: frame.id }, 422, 'invalid-parameter');
    assert.deepEqual(get<ApiDocument<unknown[]>>(apiPath.images, { ids: String(frame.id) }).data, [null]);
    assert.ok(!ids(searchOf({ near: place(frame), radius: 30, limit: 500 }).data).includes(frame.id));
    assert.ok(!ids(searchOf({ bbox: boxAround(frame, 0) }).data).includes(frame.id));
    assert.ok(!ids(searchOf({ bbox: boxAround(frame, 0.0005) }).data).includes(frame.id));
    assert.ok(!linked.has(frame.id));
    const page = pageOf(s).data;
    assert.ok(!ids(page.images).includes(frame.id));
    assert.ok(!page.images.some((row) => row.index === frame.frame));
    assert.equal(page.sequence.count, s.points.length);
    const listed = api<ApiPage<ApiSequenceDetections>>('GET', apiPath.sequenceDetections(s.id)).body!.data.images;
    assert.ok(!listed.some((image) => image.image_id === frame.id));
  }
  for (const id of linked) assert.ok(pointById(id));
});

test('a request the API does not describe is refused with a problem document', () => {
  const image = apiPath.image(TOWN.points[0]!.id);
  const near = TOWN.origin.join(',');
  const cases: [path: string, query: ApiQuery, status: number, kind: string][] = [
    [apiPath.image(UNUSED_ID), {}, 404, 'not-found'],
    [apiPath.imageDetections(UNUSED_ID), {}, 404, 'not-found'],
    [`${API_BASE}/graph/17/1/1`, {}, 404, 'not-found'],
    [`${API_BASE}`, {}, 404, 'not-found'],
    [`${API_BASE}/`, {}, 404, 'not-found'],
    [`${apiPath.images}/`, {}, 404, 'not-found'],
    [`${image}/`, {}, 404, 'not-found'],
    [`${image}/links`, {}, 404, 'not-found'],
    [`${API_BASE}/sequences`, {}, 404, 'not-found'],
    [`${API_BASE}/sequences/${LONGEST.id}`, {}, 404, 'not-found'],
    [`${apiPath.images}?near=${near}`, {}, 404, 'not-found'],
    ['/api/v2/imagery/images', { near }, 404, 'not-found'],
    ['/images', { near }, 404, 'not-found'],
    [`${API_BASE}/images/abc`, {}, 422, 'invalid-parameter'],
    [`${API_BASE}/images/0`, {}, 422, 'invalid-parameter'],
    [`${API_BASE}/images/-5`, {}, 422, 'invalid-parameter'],
    [`${API_BASE}/images/1.5`, {}, 422, 'invalid-parameter'],
    [`${API_BASE}/images/${'9'.repeat(17)}`, {}, 422, 'invalid-parameter'],
    [`${API_BASE}/images/abc/detections`, {}, 422, 'invalid-parameter'],
    [image, { include: 'everything' }, 422, 'invalid-parameter'],
    [image, { include: 'links,links' }, 422, 'invalid-parameter'],
    [image, { include: 'links, alternates' }, 422, 'invalid-parameter'],
    [image, { include: '' }, 422, 'invalid-parameter'],
    [image, { fields: 'id' }, 422, 'invalid-parameter'],
    [image, { limit: 10 }, 422, 'invalid-parameter'],
    [apiPath.images, {}, 422, 'invalid-parameter'],
    [apiPath.images, { limit: 10 }, 422, 'invalid-parameter'],
    [apiPath.images, { near, bbox: boxAround(TOWN.points[0]!, 0.001) }, 422, 'invalid-parameter'],
    [apiPath.images, { near, ids: String(TOWN.points[0]!.id) }, 422, 'invalid-parameter'],
    [apiPath.images, { near, radius: 0 }, 422, 'invalid-parameter'],
    [apiPath.images, { near, radius: 0.5 }, 422, 'invalid-parameter'],
    [apiPath.images, { near, radius: 200.5 }, 422, 'invalid-parameter'],
    [apiPath.images, { near, radius: 'far' }, 422, 'invalid-parameter'],
    [apiPath.images, { near, sort: 'oldest' }, 422, 'invalid-parameter'],
    [apiPath.images, { near, limit: 0 }, 422, 'invalid-parameter'],
    [apiPath.images, { near, limit: 501 }, 422, 'invalid-parameter'],
    [apiPath.images, { near, include: 'links' }, 422, 'invalid-parameter'],
    [apiPath.images, { near, look_at: near }, 422, 'invalid-parameter'],
    [apiPath.images, { near: '12.5' }, 422, 'invalid-parameter'],
    [apiPath.images, { near: `${near},5` }, 422, 'invalid-parameter'],
    [apiPath.images, { near: '10,95' }, 422, 'invalid-parameter'],
    [apiPath.images, { near: '190,10' }, 422, 'invalid-parameter'],
    [apiPath.images, { near: 'here' }, 422, 'invalid-parameter'],
    [apiPath.images, { Near: near }, 422, 'invalid-parameter'],
    [image, { key: 'someone-elses-key' }, 403, 'key-not-allowed'],
    [image, { key: '' }, 403, 'key-not-allowed'],
    [apiPath.images, { near, key: API_KEY.toUpperCase() }, 403, 'key-not-allowed'],
    [apiPath.sequenceImages(LONGEST.id), { key: 'x' }, 403, 'key-not-allowed'],
  ];
  for (const [path, query, status, kind] of cases) {
    const problem = refusal(path, query, status, kind);
    const members = ['type', 'title', 'status', 'detail', 'message'];
    assert.deepEqual(Object.keys(problem), status === 422 ? [...members, 'errors'] : members);
    if (status === 422) {
      assert.equal(problem.errors!.length, 1);
      assert.deepEqual(Object.keys(problem.errors![0]!), ['parameter', 'detail']);
      assert.equal(problem.detail, `${problem.errors![0]!.parameter} ${problem.errors![0]!.detail}.`);
    }
  }

  assert.ok(!JSON.stringify(api('GET', image, { key: 'someone-elses-key' })).includes('someone-elses-key'));

  const twice = new URLSearchParams({ near });
  twice.append('radius', '10');
  twice.append('radius', '20');
  assert.deepEqual(refusal(apiPath.images, twice, 422, 'invalid-parameter').errors!.map((error) => error.parameter), ['radius']);
});

test('the key is optional, and the right one changes nothing', () => {
  const point = TOWN.points[0]!;
  const near = place(point);
  assert.deepEqual(get(apiPath.image(point.id), { include: 'links', key: API_KEY }), get(apiPath.image(point.id), { include: 'links' }));
  assert.deepEqual(get(apiPath.images, { near, key: API_KEY }), get(apiPath.images, { near }));
  assert.deepEqual(get(apiPath.images, { ids: String(point.id), key: API_KEY }), get(apiPath.images, { ids: String(point.id) }));
  assert.deepEqual(get(apiPath.imageDetections(point.id), { key: API_KEY }), get(apiPath.imageDetections(point.id)));
  assert.deepEqual(get(apiPath.sequenceImages(point.sequence), { key: API_KEY }), get(apiPath.sequenceImages(point.sequence)));
  assert.deepEqual(get(apiPath.sequenceDetections(point.sequence), { key: API_KEY }), get(apiPath.sequenceDetections(point.sequence)));
  const parsed = new URLSearchParams({ near, radius: '25', key: API_KEY });
  assert.deepEqual(get(apiPath.images, parsed), get(apiPath.images, { near, radius: 25 }));
});

test('the problem documents have fixed texts', () => {
  assert.deepEqual(api('GET', apiPath.image(900000999)).body, {
    type: 'https://api.example.invalid/problems/not-found',
    title: 'Image not found',
    status: 404,
    detail: 'No public image has the id 900000999.',
    message: 'Image not found',
  });
  assert.deepEqual(api('GET', apiPath.images, { near: TOWN.origin.join(','), radius: 500 }).body, {
    type: 'https://api.example.invalid/problems/invalid-parameter',
    title: 'Invalid parameter',
    status: 422,
    detail: 'radius must be between 1 and 200.',
    message: 'Invalid parameter',
    errors: [{ parameter: 'radius', detail: 'must be between 1 and 200' }],
  });
  assert.deepEqual(apiRateLimited(12).body, {
    type: 'https://api.example.invalid/problems/rate-limited',
    title: 'Too many requests',
    status: 429,
    detail: 'The request quota for this key is used up. Retry after 12 seconds.',
    message: 'Too many requests',
  });
});

test('the answers no request can bring about are there for a test to hand out', () => {
  const point = TOWN.points[0]!;
  const withdrawn = apiWithdrawn(point.id);
  assert.equal(withdrawn.status, 410);
  assert.equal(withdrawn.body!.type, `${PROBLEMS}gone`);
  assert.equal(withdrawn.body!.status, 410);
  assert.ok(withdrawn.body!.detail.includes(String(point.id)));
  assert.equal(withdrawn.headers['cache-control'], 'public, max-age=60');
  assert.equal(api('GET', apiPath.image(point.id)).status, 200);

  const limited = apiRateLimited();
  assert.equal(limited.status, 429);
  assert.equal(limited.headers['retry-after'], '12');
  assert.equal(limited.headers['cache-control'], 'no-store');
  assert.equal(limited.headers['ratelimit-policy'], '"key";q=10000;w=60');
  assert.equal(limited.headers['ratelimit'], '"key";a=0;w=12');
  assert.equal(apiRateLimited(3).headers['retry-after'], '3');
  assert.ok(apiRateLimited(3).body!.detail.endsWith('Retry after 3 seconds.'));

  const down = apiUnavailable(7);
  assert.equal(down.status, 503);
  assert.equal(down.body!.type, `${PROBLEMS}unavailable`);
  assert.equal(down.headers['retry-after'], '7');
  assert.equal(down.headers['cache-control'], 'no-store');

  for (const answer of [withdrawn, limited, down]) {
    assert.equal(answer.headers['content-type'], 'application/problem+json');
    assert.equal(answer.headers['access-control-allow-origin'], '*');
    assert.equal(answer.headers['access-control-expose-headers'], EXPOSED);
    assert.ok(answer.headers['x-request-id']);
    assert.equal(answer.body!.message, answer.body!.title);
    assert.equal(answer.body!.status, answer.status);
  }
});

test('every answer carries the CORS headers and a request id, and each kind its cache rule', () => {
  const point = DETECTED[0]!;
  const short = 'public, max-age=60, stale-while-revalidate=300';
  const long = 'public, max-age=86400, stale-while-revalidate=604800';
  const answers: [answer: ApiAnswer, cache: string | undefined][] = [
    [api('GET', apiPath.image(point.id)), short],
    [api('GET', apiPath.image(point.id), { include: 'detections' }), short],
    [api('GET', apiPath.images, { ids: String(point.id) }), short],
    [api('GET', apiPath.images, { near: place(point) }), short],
    [api('GET', apiPath.images, { bbox: boxAround(point, 0.001) }), short],
    [api('GET', apiPath.sequenceImages(point.sequence)), short],
    [api('GET', apiPath.imageDetections(point.id)), long],
    [api('GET', apiPath.sequenceDetections(point.sequence)), long],
    [api('GET', apiPath.image(UNUSED_ID)), 'public, max-age=60'],
    [api('GET', apiPath.sequenceImages('no-such-sequence')), 'public, max-age=60'],
    [api('GET', apiPath.images), undefined],
    [api('GET', apiPath.image(point.id), { key: 'x' }), undefined],
    [api('OPTIONS', apiPath.image(point.id)), undefined],
  ];
  for (const [answer, cache] of answers) {
    assert.equal(answer.headers['access-control-allow-origin'], '*');
    assert.equal(answer.headers['access-control-expose-headers'], EXPOSED);
    assert.match(answer.headers['x-request-id']!, /^[\w-]{8,}$/);
    assert.equal(answer.headers['cache-control'], cache);
    assert.equal('access-control-allow-credentials' in answer.headers, false);
    assert.ok(Object.keys(answer.headers).every((name) => name === name.toLowerCase()));
    if (answer.status !== 204) assert.equal(answer.headers['vary'], 'Accept-Encoding');
    const type = answer.status === 200 ? 'application/json' : answer.status === 204 ? undefined : 'application/problem+json';
    assert.equal(answer.headers['content-type'], type);
    assert.equal(answer.headers['etag'] !== undefined, answer.status === 200);
    if (answer.status === 200) assert.match(answer.headers['etag']!, /^"[^"]+"$/);
  }
  const etag = (query: ApiQuery = {}): string | undefined => api('GET', apiPath.image(point.id), query).headers['etag'];
  assert.notEqual(etag(), etag({ include: 'links' }));
  assert.equal(etag(), etag());
});

test('HEAD answers like GET without a body, OPTIONS answers the preflight, and other methods throw', () => {
  const point = TOWN.points[0]!;
  const requests: [path: string, query: ApiQuery][] = [
    [apiPath.image(point.id), { include: 'links' }],
    [apiPath.image(UNUSED_ID), {}],
    [apiPath.images, {}],
    [apiPath.sequenceImages(point.sequence), { limit: 3 }],
  ];
  for (const [path, query] of requests) {
    const got = api('GET', path, query);
    const head = api('HEAD', path, query);
    assert.notEqual(got.body, null);
    assert.equal(head.body, null);
    assert.equal(head.status, got.status);
    assert.deepEqual(head.headers, got.headers);
  }
  for (const path of [apiPath.image(point.id), apiPath.images, `${API_BASE}/nowhere`]) {
    const preflight = api('OPTIONS', path);
    assert.equal(preflight.status, 204);
    assert.equal(preflight.body, null);
    assert.equal(preflight.headers['access-control-allow-methods'], 'GET, HEAD, OPTIONS');
    assert.equal(preflight.headers['access-control-max-age'], '7200');
    assert.equal(preflight.headers['access-control-allow-origin'], '*');
  }
  for (const method of ['POST', 'PUT', 'PATCH', 'DELETE', 'get', '']) {
    assert.throws(() => api(method, apiPath.image(point.id)), /answers GET, HEAD and OPTIONS only/);
  }
});

test('a query can be a parsed one or a plain record, with numbers or text', () => {
  const point = TOWN.points[0]!;
  const near = place(point);
  const plain = api('GET', apiPath.images, { near, radius: 30, limit: 5 });
  assert.deepEqual(api('GET', apiPath.images, new URLSearchParams({ near, radius: '30', limit: '5' })), plain);
  assert.deepEqual(api('GET', apiPath.images, { near, radius: '30', limit: '5', sort: undefined }), plain);
  const url = new URL(`https://api.example.invalid${apiPath.image(point.id)}?include=links,alternates`);
  assert.deepEqual(api('GET', url.pathname, url.searchParams).body, { data: NODES.get(point.id) });
  assert.equal(apiPath.sequenceImages('a b/c'), `${API_BASE}/sequences/a%20b%2Fc/images`);
  for (const s of TOWN.sequences) {
    const { pathname } = new URL(`https://api.example.invalid${apiPath.sequenceImages(s.id)}`);
    assert.equal(get<ApiPage<ApiSequencePage>>(pathname).data.sequence.id, s.id);
  }
});

test('every document survives a round trip through JSON without loss', () => {
  const point = DETECTED[0]!;
  const flat = TOWN.points.find((p) => NODES.get(p.id)!.camera.projection === 'perspective')!;
  const bodies: unknown[] = [
    ...TOWN.points.map((p) => api('GET', apiPath.image(p.id), { include: 'links,alternates,detections' }).body),
    ...TOWN.sequences.map((s) => api('GET', apiPath.sequenceImages(s.id)).body),
    ...TOWN.sequences.map((s) => api('GET', apiPath.sequenceDetections(s.id)).body),
    ...DETECTED.map((p) => api('GET', apiPath.imageDetections(p.id)).body),
    api('GET', apiPath.images, { ids: `${point.id},${HIDDEN[0]!.id},${flat.id}`, include: 'links' }).body,
    api('GET', apiPath.images, { near: TOWN.origin.join(','), radius: 200, limit: 500 }).body,
    api('GET', apiPath.images, { bbox: boxAround(point, 0.002), limit: 7 }).body,
    api('GET', apiPath.sequenceImages(LONGEST.id), { limit: 4, around: LONGEST.points[9]!.id }).body,
    api('GET', apiPath.image(UNUSED_ID)).body,
    api('GET', apiPath.images, { near: 'x' }).body,
    api('GET', apiPath.images, { bbox: '0,0,1,1' }).body,
    api('GET', apiPath.image(point.id), { key: 'x' }).body,
    apiWithdrawn(point.id).body,
    apiRateLimited().body,
    apiUnavailable().body,
  ];
  for (const body of bodies) {
    assert.notEqual(body, null);
    const text = JSON.stringify(body);
    assert.deepEqual(JSON.parse(text), body);
    assert.equal(JSON.stringify(JSON.parse(text)), text);
    assert.equal(/"(?:image_id|object_id|index|count|width|height|distance|bearing)":"/.test(text), false);
  }
});

test('one answer can be changed without changing the next', () => {
  const point = DETECTED[0]!;
  const query = { include: 'links,alternates,detections' };
  const before = JSON.stringify(api('GET', apiPath.image(point.id), query));
  const node = api<ApiDocument<ApiNode>>('GET', apiPath.image(point.id), query).body!.data;
  node.geometry.coordinates[0] = 0;
  node.links!.length = 0;
  node.image.levels.pop();
  node.image.formats.push('jpeg');
  node.attribution.licence!.id = 'changed';
  node.detections!.detections[0]!.box[0] = 9;
  if (node.detections!.detections[0]!.position) node.detections!.detections[0]!.position.lon = 0;
  assert.equal(JSON.stringify(api('GET', apiPath.image(point.id), query)), before);

  const page = pageOf(LONGEST);
  const pageBefore = JSON.stringify(page);
  page.data.images.length = 0;
  page.data.sequence.camera.width = 1;
  page.data.sequence.attribution.contributor.id = 0;
  assert.equal(JSON.stringify(pageOf(LONGEST)), pageBefore);
});
