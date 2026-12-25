import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { NavIndex } from '../../../src/nav/nav2.ts';
import type { NavLinkKind, NavPoint } from '../../../src/nav/nav2.ts';
import { RAD, angleDiff, wrap360 } from '../../../src/shared/angles.ts';
import { bearingBetween, localFrame, metresBetween, toLocal } from '../../../src/shared/local.ts';
import {
  TOWN,
  buildTown,
  closest,
  imageByFile,
  imageById,
  pointById,
  pointsInBox,
  pointsNear,
  sequence,
  sequenceById,
  streetPosition,
} from '../../fixtures/town.ts';
import type { Town, TownPoint, TownSequence, TownSequenceName } from '../../fixtures/town.ts';

const DIGEST = 'cac65b11a557fb4570ed67a0357e57dc77a9bccadfec83dbe6718790c4673c97';

const PRINT_ZONE_AND_DIGEST = `
  const { createHash } = await import('node:crypto');
  const { TOWN } = await import(process.argv[1]);
  const offset = new Date(2025, 5, 14, 12).getTimezoneOffset();
  console.log(offset, createHash('sha256').update(JSON.stringify(TOWN)).digest('hex'));
`;

const FIRST_ID: Record<TownSequenceName, number> = {
  'main-east': 900000000,
  'main-onward': 900000069,
  'main-west': 900001000,
  'main-again': 900002000,
  cross: 900003000,
  'cross-phone': 900004000,
  'cross-phone-wide': 900005000,
  lane: 900006000,
  walk: 900007000,
  rig: 900008000,
  'small-pano': 900009000,
  'small-flat': 900010000,
  gallery: 900011000,
  single: 900012000,
};
const NAMES = Object.keys(FIRST_ID) as TownSequenceName[];
const VIDEO: TownSequenceName[] = ['main-east', 'main-onward', 'main-west', 'main-again', 'cross', 'lane', 'walk', 'rig'];
const COMPASS: TownSequenceName[] = ['cross-phone', 'cross-phone-wide', 'small-flat', 'gallery'];
const GALLERY_FILES = [
  'town_gallery_0001.jpg',
  'Town Gallery (2).jpg',
  'town+gallery_0003.jpg',
  'town_gallery.0004.jpg',
  'town_gallery_0005.jpg',
  'town_gallery_0006.jpg',
  'town_gallery_0007.jpg',
];
const TAG_ORDER = [
  'device_model',
  'heading',
  'project_key',
  'fov',
  'resolution',
  'capture_address',
  'device_make',
  'organization_key',
  'filename',
  'sequence_uuid',
  'uploaded_hash',
  'created_by_id',
  'id',
  'capture_time',
];
const NUMBERS = ['heading', 'fov', 'created_by_id', 'id'];

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CAPTURE_TIME = /^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2}):(\d{2})\.(\d{1,6})$/;

interface Stop extends NavPoint {
  point: TownPoint;
}

const nav = new NavIndex<Stop>(
  TOWN.points.map((point) => ({
    id: point.id,
    seq: point.sequence,
    ord: point.order,
    x: point.x,
    y: point.y,
    t: point.time,
    pano: point.pano,
    user: point.properties.created_by_id,
    point,
  })),
);

const linked = (from: TownPoint, kind: NavLinkKind): TownPoint[] =>
  nav.links(from.id).links.filter((link) => link.kind === kind).map((link) => link.to.point);

const digest = (town: Town): string => createHash('sha256').update(JSON.stringify(town)).digest('hex');
const first = (s: TownSequence): TownPoint => s.points[0]!;
const last = (s: TownSequence): TownPoint => s.points[s.points.length - 1]!;
const day = (s: TownSequence): string => first(s).properties.capture_time.slice(0, 10);
const track = (s: TownSequence): number => bearingBetween(first(s).lngLat, last(s).lngLat);
const captured = (s: TownSequence): TownPoint[] => [...s.points, ...s.hidden].sort((a, b) => a.frame - b.frame);
const gaps = (points: readonly TownPoint[]): number[] => points.slice(1).map((p, n) => metresBetween(points[n]!.lngLat, p.lngLat));
const median = (values: readonly number[]): number => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)]!;
const ascending = (values: readonly number[]): number[] => [...values].sort((a, b) => a - b);

const [mainEast, mainNorth] = streetPosition(1, 0);
const [crossEast, crossNorth] = streetPosition(0, 1);
const alongMain = (p: TownPoint): number => p.x * mainEast + p.y * mainNorth;
const alongCross = (p: TownPoint): number => p.x * crossEast + p.y * crossNorth;

function greatCircle(from: TownPoint, to: TownPoint): number {
  const lat1 = from.lngLat[1] * RAD;
  const lat2 = to.lngLat[1] * RAD;
  const turn = (to.lngLat[0] - from.lngLat[0]) * RAD;
  const east = Math.sin(turn) * Math.cos(lat2);
  const north = Math.cos(lat1) * Math.sin(lat2) - Math.sin(lat1) * Math.cos(lat2) * Math.cos(turn);
  return wrap360(Math.atan2(east, north) / RAD);
}

function seconds(captureTime: string): number {
  const m = CAPTURE_TIME.exec(captureTime);
  assert.ok(m, captureTime);
  return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]), Number(m[6])) / 1000 + Number(`0.${m[7]}`);
}

test('building the town again gives the same town', () => {
  const again = buildTown();
  assert.notEqual(again, TOWN);
  assert.deepEqual(again, TOWN);
  assert.deepEqual(buildTown(), again);
});

test('the digest of the town is the one pinned here, in a new run in any time zone', () => {
  assert.equal(digest(TOWN), DIGEST);
  const town = new URL('../../fixtures/town.ts', import.meta.url).href;
  for (const [zone, offset] of [['Pacific/Kiritimati', -840], ['Asia/Kathmandu', -345], ['America/St_Johns', 150]] as const) {
    const printed = execFileSync(process.execPath, ['--input-type=module', '--eval', PRINT_ZONE_AND_DIGEST, town], {
      env: { ...process.env, TZ: zone },
      encoding: 'utf8',
    });
    assert.equal(printed.trim(), `${offset} ${DIGEST}`, zone);
  }
});

test('every id, sequence id, hash, user and file name is plainly invented', () => {
  assert.deepEqual(TOWN.sequences.map((s) => s.name), NAMES);
  for (const s of TOWN.sequences) {
    const ids = ascending(captured(s).map((p) => p.id));
    assert.deepEqual(ids, ids.map((_, n) => FIRST_ID[s.name] + n));
    assert.match(s.id, s.name === 'rig' ? /^TownRigs-0000-0000-0001-NotAUuid$/ : /^00000000-0000-4000-8000-0000000000\d\d$/);
    assert.ok(s.user >= 9001 && s.user <= 9009);
  }
  assert.equal(new Set(TOWN.sequences.map((s) => s.id)).size, 14);

  const hashes = TOWN.sequences.map((s) => first(s).properties.uploaded_hash);
  assert.equal(new Set(hashes).size, 14);
  assert.deepEqual(ascending([...new Set(hashes.map((hash) => hash.length))]), [96, 128, 160, 256]);
  for (const p of TOWN.images) {
    assert.match(p.properties.uploaded_hash, /^(?:0f){8}([0-9a-f]{4})\1+$/);
    assert.match(p.properties.filename, p.sequence === sequence('gallery').id ? /^town[_ +.]gallery[_ .]\(?\d+\)?\.jpg$/i : /^town_[a-z_]+[-_]\d+\.jpe?g$/i);
    assert.equal(p.properties.uploaded_hash, hashes[TOWN.sequences.findIndex((s) => s.id === p.sequence)]);
  }
});

test('ids start at 900000000 and fit in a signed 32-bit integer', () => {
  const ids = TOWN.images.map((p) => p.id);
  assert.deepEqual([Math.min(...ids), Math.max(...ids)], [900000000, 900012000]);
  assert.ok(Math.max(...ids) < 2 ** 31);
  assert.ok(ids.every(Number.isInteger));
});

test('street names, devices and keys are made up as well', () => {
  const values = (key: 'capture_address' | 'device_make' | 'device_model' | 'organization_key' | 'project_key'): unknown[] =>
    [...new Set(TOWN.images.map((p) => p.properties[key]))].sort();
  assert.deepEqual(values('capture_address'), ['', 'Cross Street', 'Main Street', 'Sample Town', undefined]);
  assert.deepEqual(values('device_make'), ['Examplecam', 'Otherphone', 'Rigworks', 'Samplephone', 'none']);
  assert.deepEqual(values('device_model'), ['EX-360', 'EX-Dash', 'EX-Mini', 'OP 11', 'OP 9', 'RW-6', 'SP-1', 'SP-2', 'none']);
  assert.deepEqual(values('organization_key'), ['org0org0org0org0org0org0', undefined]);
  assert.deepEqual(values('project_key'), ['project001', undefined]);
});

test('the town stands in the open Atlantic', () => {
  assert.deepEqual(TOWN.origin, [-29.9980548, 44.9977619]);
  for (const p of TOWN.images) assert.ok(metresBetween(TOWN.origin, p.lngLat) < 300);
});

test('the main street has a 360° sequence of more than 60 frames about 5 m apart', () => {
  const east = sequence('main-east');
  assert.deepEqual([east.width, east.height, east.pano], [7680, 3840, true]);
  assert.equal(east.points.length, 66);
  assert.ok(Math.abs(median(gaps(east.points)) - 5) < 0.05);
  assert.equal(gaps(east.points).filter((gap) => gap < 4.8 || gap > 5.2).length, 1);
  assert.ok(alongMain(first(east)) < -155 && alongMain(last(east)) > 160);
  assert.ok(Math.abs(track(east) - 68) < 0.1);
  for (const p of east.points) assert.ok(Math.abs(alongCross(p) - 1.75) < 0.25);
});

test('another camera drove the main street the other way on another day', () => {
  const east = sequence('main-east');
  const west = sequence('main-west');
  assert.deepEqual([west.width, west.height, west.pano], [5376, 2688, true]);
  assert.equal(west.points.length, 64);
  assert.notEqual(west.user, east.user);
  assert.deepEqual([day(east), day(west)], ['2025-06-14', '2025-09-02']);
  assert.ok(angleDiff(track(west), track(east)) > 179.9);
  assert.ok(alongMain(first(west)) > 150 && alongMain(last(west)) < -150);
  for (const p of west.points) assert.ok(Math.abs(alongCross(p) + 1.75) < 0.25);
});

test('a third pass drove the main street on a third day', () => {
  const east = sequence('main-east');
  const again = sequence('main-again');
  assert.deepEqual([again.width, again.height, again.pano], [7680, 3840, true]);
  assert.equal(again.points.length, 62);
  assert.equal(new Set([day(east), day(sequence('main-west')), day(again)]).size, 3);
  assert.equal(day(again), '2026-04-19');
  assert.ok(angleDiff(track(again), track(east)) < 0.1);
  for (const p of again.points) assert.ok(Math.abs(alongCross(p) - 1.4) < 0.25);
});

test('a 360° sequence on the cross street gives the junction branches', () => {
  const cross = sequence('cross');
  assert.deepEqual([cross.width, cross.height, cross.pano], [5376, 2688, true]);
  assert.ok(Math.abs(track(cross) - 158) < 0.1);
  assert.equal(cross.points.length, 42);
  assert.ok(alongCross(first(cross)) < -95 && alongCross(last(cross)) > 105);
  for (const p of cross.points) assert.ok(Math.abs(alongMain(p) + 1.75) < 0.25);

  const onto = linked(closest('main-east'), 'branch');
  assert.equal(onto.length, 2);
  for (const p of onto) assert.equal(p.sequence, cross.id);
  assert.deepEqual(ascending(onto.map((p) => Math.sign(alongCross(p)))), [-1, 1]);

  const back = linked(closest('cross'), 'branch');
  assert.equal(back.length, 2);
  for (const p of back) assert.equal(p.sequence, sequence('main-east').id);
  assert.deepEqual(ascending(back.map((p) => Math.sign(alongMain(p)))), [-1, 1]);
});

test('flat phone photos come in two sizes', () => {
  const phone = sequence('cross-phone');
  const wide = sequence('cross-phone-wide');
  assert.deepEqual([phone.width, phone.height, phone.pano, phone.points.length], [4000, 2256, false, 26]);
  assert.deepEqual([wide.width, wide.height, wide.pano, wide.points.length], [4032, 3024, false, 12]);
  for (const p of phone.points) assert.deepEqual([p.pano, p.properties.fov, p.properties.resolution], [false, 76.4, '4000x2256']);
  for (const p of wide.points) assert.deepEqual([p.pano, p.properties.fov, p.properties.resolution], [false, 151.2, '4032x3024']);
});

test('one sequence starts where another ends', () => {
  const end = last(sequence('main-east'));
  const start = first(sequence('main-onward'));
  assert.notEqual(start.sequence, end.sequence);
  assert.equal(start.properties.created_by_id, end.properties.created_by_id);
  assert.equal(start.id, end.id + 1);
  assert.equal(start.time - end.time, 2);
  assert.ok(metresBetween(end.lngLat, start.lngLat) < 5);
  assert.deepEqual(linked(end, 'next'), []);
  assert.deepEqual(linked(end, 'continue'), [start]);
  assert.deepEqual(linked(start, 'continue'), [end]);
});

test('the lane is a dead end', () => {
  const lane = sequence('lane');
  assert.equal(lane.points.length, 12);
  assert.ok(linked(first(lane), 'branch').length > 0);
  assert.deepEqual(nav.links(last(lane).id).links.map((link) => link.kind), ['prev']);
  assert.deepEqual(pointsNear(last(lane).lngLat, 50).filter((found) => found.point.sequence !== lane.id), []);
});

test('the walk has frames about 1.5 m apart', () => {
  const walk = sequence('walk');
  assert.deepEqual([walk.width, walk.height, walk.pano], [5760, 2880, true]);
  assert.equal(walk.points.length, 40);
  assert.ok(Math.abs(median(gaps(walk.points)) - 1.5) < 0.05);
  assert.equal(gaps(walk.points).filter((gap) => gap < 1.4 || gap > 1.6).length, 1);
});

test('panoramas come with fov 0 and with fov 360', () => {
  const panoramas = TOWN.points.filter((p) => p.pano && p.width >= 4000);
  assert.deepEqual([...new Set(panoramas.map((p) => p.properties.fov))].sort(), [0, 360]);
  assert.equal(first(sequence('main-east')).properties.fov, 0);
  assert.equal(first(sequence('main-west')).properties.fov, 360);
});

test('a camera that left no name is called none', () => {
  const unnamed = TOWN.points.filter((p) => p.properties.device_make === 'none');
  assert.equal(unnamed.length, 244);
  for (const p of unnamed) assert.equal(p.properties.device_model, 'none');
  assert.equal(first(sequence('main-east')).properties.device_make, 'none');
  assert.equal(first(sequence('main-west')).properties.device_make, 'Examplecam');
});

test('some photos have -1 for a heading', () => {
  const without = TOWN.points.filter((p) => p.properties.heading === -1);
  assert.deepEqual(without.map((p) => p.id), [900005004, 900005005, 900005009]);
  for (const p of TOWN.images) assert.ok(p.properties.heading === -1 || (p.properties.heading >= 0 && p.properties.heading < 360));
});

test('capture times have no zone and one to six fractional digits', () => {
  const lengths = new Set<number>();
  for (const p of TOWN.images) {
    const fraction = CAPTURE_TIME.exec(p.properties.capture_time)?.[7];
    assert.ok(fraction, p.properties.capture_time);
    assert.ok(fraction === '0' || !fraction.endsWith('0'));
    assert.ok(Math.abs(seconds(p.properties.capture_time) - p.time) < 1e-6);
    lengths.add(fraction.length);
  }
  assert.deepEqual(ascending([...lengths]), [1, 2, 3, 4, 5, 6]);
  const stamps = sequence('rig').points.map((p) => p.properties.capture_time.slice(11));
  assert.deepEqual(stamps.slice(0, 4), ['07:55:12.0', '07:55:12.512345', '07:55:13.02469', '07:55:13.537035']);
  assert.deepEqual([5, 9, 13, 17, 20].map((n) => stamps[n]), ['07:55:14.562', '07:55:17.0', '07:55:18.5', '07:55:20.75', '07:55:22.2469']);
});

test('several frames share one capture second', () => {
  const sharing = new Map<string, number[]>();
  for (const { id, properties } of sequence('main-east').points) {
    sharing.set(properties.capture_time, [...(sharing.get(properties.capture_time) ?? []), id]);
  }
  assert.deepEqual(sharing.get('2025-06-14 09:12:04.0'), [900000000, 900000001, 900000002]);
  assert.equal(Math.max(...[...sharing.values()].map((ids) => ids.length)), 3);
  assert.ok([...sharing.values()].filter((ids) => ids.length > 1).length > 20);
});

test('one phone writes its file names in upper case', () => {
  for (const p of sequence('cross-phone-wide').points) assert.match(p.properties.filename, /^TOWN_PHONE_\d{4}\.JPG$/);
  for (const p of sequence('cross-phone').points) assert.match(p.properties.filename, /^town_cross_phone_\d{4}\.jpeg$/);
  const endings = new Set(TOWN.images.map((p) => p.properties.filename.slice(p.properties.filename.lastIndexOf('.'))));
  assert.deepEqual([...endings].sort(), ['.JPG', '.jpeg', '.jpg']);
});

test('one sequence id is not a UUID and its images carry organization and project keys', () => {
  const rig = sequence('rig');
  assert.equal(rig.id.length, 32);
  assert.doesNotMatch(rig.id, UUID);
  for (const s of TOWN.sequences) if (s !== rig) assert.match(s.id, UUID);
  for (const p of TOWN.images) {
    const keyed = p.sequence === rig.id;
    assert.equal('organization_key' in p.properties, keyed);
    assert.equal('project_key' in p.properties, keyed);
  }
  assert.equal(first(rig).properties.organization_key?.length, 24);
  assert.equal(first(rig).properties.project_key?.length, 10);
});

test('a 2:1 image narrower than 4000 px is a panorama only with fov 360', () => {
  const pano = sequence('small-pano');
  const flat = sequence('small-flat');
  assert.deepEqual([pano.width, pano.height, first(pano).properties.fov, pano.pano], [2880, 1440, 360, true]);
  assert.deepEqual([flat.width, flat.height, first(flat).properties.fov, flat.pano], [1920, 960, 0, false]);
  for (const p of TOWN.images) assert.equal(p.pano, p.width === 2 * p.height && (p.width >= 4000 || p.properties.fov === 360));
});

test('ids do not run evenly along a sequence', () => {
  const east = sequence('main-east').points.map((p) => p.id);
  assert.deepEqual([east.length, east[65]! - east[0]! + 1], [66, 69]);
  assert.deepEqual(east.slice(29, 33), [900000029, 900000030, 900000034, 900000035]);
  const phone = sequence('cross-phone').points.map((p) => p.id);
  assert.deepEqual(phone.slice(5, 9), [900004005, 900004007, 900004006, 900004008]);
  assert.deepEqual(phone.slice(14, 18), [900004014, 900004016, 900004015, 900004017]);
});

test('frames that were left out later are hidden from the public town', () => {
  const hidden = TOWN.images.filter((p) => p.hidden);
  assert.deepEqual(hidden.map((p) => p.id), [900000031, 900000032, 900000033, 900003027, 900007018, 900007019]);
  assert.equal(TOWN.images.length, 401);
  assert.equal(TOWN.points.length, 395);
  for (const p of hidden) {
    const s = sequenceById(p.sequence);
    assert.equal(p.order, -1);
    assert.equal(pointById(p.id), undefined);
    assert.equal(imageById(p.id), p);
    assert.equal(TOWN.points.includes(p), false);
    assert.equal(s?.points.includes(p), false);
    assert.equal(s?.hidden.includes(p), true);
  }
  for (const id of [900000031, 900000032, 900000033]) assert.ok(metresBetween(imageById(id)!.lngLat, imageById(900000030)!.lngLat) < 1.5);
  assert.ok(Math.abs(alongMain(imageById(900003027)!) - alongMain(imageById(900003026)!)) > 15);
});

test('a frame cut from video heads for the next captured frame, hidden or not', () => {
  for (const name of VIDEO) {
    const frames = captured(sequence(name));
    frames.slice(1).forEach((to, n) => {
      const from = frames[n]!;
      const distance = metresBetween(from.lngLat, to.lngLat);
      const miss = distance * Math.sin(angleDiff(from.properties.heading, greatCircle(from, to)) * RAD);
      assert.ok(distance < 1 || miss < 0.0015, `${name} ${from.frame}`);
    });
    assert.equal(frames[frames.length - 1]!.properties.heading, frames[frames.length - 2]!.properties.heading);
  }
  assert.ok(angleDiff(imageById(900000029)!.properties.heading, 68) < 2);
  assert.ok(angleDiff(imageById(900000030)!.properties.heading, 68) > 90);
  assert.ok(angleDiff(imageById(900003026)!.properties.heading, 158) > 60);
});

test('a phone reports a compass course near its track, and one camera reports 0', () => {
  for (const name of COMPASS) {
    const s = sequence(name);
    const offsets = s.points.filter((p) => p.properties.heading !== -1).map((p) => angleDiff(p.properties.heading, track(s)));
    assert.ok(Math.max(...offsets) < 3.5, name);
    assert.ok(Math.max(...offsets) > 0.5, name);
  }
  for (const p of sequence('small-pano').points) assert.equal(p.properties.heading, 0);
});

test('every image agrees with its own properties', () => {
  const [unread, upright] = [sequence('gallery').points[4], sequence('gallery').points[5]];
  TOWN.images.forEach((p, index) => {
    const s = sequenceById(p.sequence);
    assert.equal(p.index, index);
    assert.equal(p.properties.id, p.id);
    assert.equal(p.properties.sequence_uuid, p.sequence);
    assert.equal(p.properties.resolution, p === unread ? 'nonexnone' : `${p.width}x${p.height}`);
    assert.deepEqual([p.width, p.height], p === upright ? [s?.height, s?.width] : [s?.width, s?.height]);
    assert.deepEqual([p.pano, p.properties.created_by_id], [s?.pano, s?.user]);
    assert.equal(imageByFile(p.properties.uploaded_hash, p.properties.filename), p);
  });
  assert.equal(new Set(TOWN.images.map((p) => p.id)).size, 401);
});

test('properties have one spelling and one order', () => {
  for (const p of TOWN.images) {
    const keys = Object.keys(p.properties);
    assert.deepEqual(keys, TAG_ORDER.filter((key) => keys.includes(key)));
    for (const [key, value] of Object.entries(p.properties)) {
      if (value === null) assert.deepEqual([key, p], ['fov', sequence('gallery').points[0]]);
      else assert.equal(typeof value, NUMBERS.includes(key) ? 'number' : 'string', key);
    }
  }
});

test('the gallery is seven phone photos on a path with nothing else near it', () => {
  const gallery = sequence('gallery');
  assert.deepEqual([gallery.width, gallery.height, gallery.pano, gallery.points.length, gallery.hidden.length], [4000, 3000, false, 7, 0]);
  assert.ok(Math.abs(track(gallery) - 68) < 1);
  assert.ok(Math.abs(median(gaps(gallery.points)) - 6) < 0.2);
  for (const p of gallery.points) {
    assert.ok(Math.abs(alongCross(p) + 105) < 0.5);
    assert.deepEqual(pointsNear(p.lngLat, 100).filter((found) => found.point.sequence !== gallery.id), []);
    const found = nav.links(p.id);
    assert.deepEqual(found.links.filter((link) => link.to.point.sequence !== gallery.id), []);
    assert.deepEqual(found.alternates, []);
  }
});

test('file names of the gallery have a space and brackets, a plus sign and a second dot', () => {
  const gallery = sequence('gallery');
  assert.deepEqual(gallery.points.map((p) => p.properties.filename), GALLERY_FILES);
  assert.deepEqual(GALLERY_FILES.map(encodeURIComponent).filter((escaped, n) => escaped !== GALLERY_FILES[n]), [
    'Town%20Gallery%20(2).jpg',
    'town%2Bgallery_0003.jpg',
  ]);
  assert.deepEqual(GALLERY_FILES.filter((name) => name.split('.').length > 2), ['town_gallery.0004.jpg']);
  for (const p of TOWN.images) {
    if (p.sequence === gallery.id) continue;
    assert.equal(encodeURIComponent(p.properties.filename), p.properties.filename);
    assert.equal(p.properties.filename.split('.').length, 2);
  }
});

test('one frame of the gallery has no field of view, and it is the first', () => {
  const gallery = sequence('gallery');
  assert.deepEqual(TOWN.images.filter((p) => p.properties.fov === null), [gallery.points[0]]);
  assert.equal('fov' in gallery.points[0]!.properties, true);
  assert.deepEqual(gallery.points.slice(1).map((p) => p.properties.fov), [69.4, 69.4, 69.4, 69.4, 69.4, 69.4]);
});

test('one frame of the gallery has a size that was never read and is stored as nonexnone', () => {
  const unread = TOWN.images.filter((p) => !/^\d+x\d+$/.test(p.properties.resolution));
  assert.deepEqual(unread, [sequence('gallery').points[4]]);
  assert.deepEqual([unread[0]?.properties.resolution, unread[0]?.width, unread[0]?.height, unread[0]?.pano], ['nonexnone', 4000, 3000, false]);
});

test('one frame of the gallery was held upright', () => {
  const upright = TOWN.images.filter((p) => p.height > p.width);
  assert.deepEqual(upright, [sequence('gallery').points[5]]);
  assert.deepEqual([upright[0]?.width, upright[0]?.height, upright[0]?.properties.resolution, upright[0]?.pano], [3000, 4000, '3000x4000', false]);
});

test('one sequence is a single photo, far from every other image', () => {
  const single = sequence('single');
  assert.deepEqual(TOWN.sequences.filter((s) => s.points.length + s.hidden.length === 1), [single]);
  assert.deepEqual([single.width, single.height, single.pano], [4032, 3024, false]);
  const photo = first(single);
  assert.deepEqual([photo.id, photo.frame, photo.order, photo.properties.filename], [900012000, 0, 0, 'town_single_0001.jpg']);
  assert.ok(photo.properties.heading > 298 && photo.properties.heading < 304);
  assert.deepEqual(pointsNear(photo.lngLat, 140), [{ point: photo, distance: 0 }]);
  assert.equal(nav.track(photo.id), null);
  assert.deepEqual(nav.links(photo.id), { links: [], alternates: [] });
});

test('public points are ordered by id, the frames of a sequence by capture time and then id', () => {
  assert.deepEqual(TOWN.points, TOWN.images.filter((p) => !p.hidden).sort((a, b) => a.id - b.id));
  for (const s of TOWN.sequences) {
    assert.deepEqual(s.points, [...s.points].sort((a, b) => a.time - b.time || a.id - b.id));
    s.points.forEach((p, order) => assert.equal(p.order, order));
    assert.deepEqual(captured(s).map((p) => p.frame), captured(s).map((_, n) => n));
    assert.deepEqual(captured(s), TOWN.images.filter((p) => p.sequence === s.id));
  }
  assert.equal(TOWN.sequences.reduce((sum, s) => sum + s.points.length, 0), 395);
});

test('metres and degrees give the same position', () => {
  const frame = localFrame(TOWN.origin);
  for (const p of TOWN.images) {
    const [x, y] = toLocal(frame, p.lngLat);
    assert.ok(Math.abs(x - p.x) < 0.0000501 && Math.abs(y - p.y) < 0.0000501);
    for (const degrees of p.lngLat) assert.equal(Number(degrees.toFixed(8)), degrees);
  }
});

test('the town cannot be changed', () => {
  const s = TOWN.sequences[0]!;
  const p = TOWN.images[0]!;
  for (const part of [TOWN, TOWN.origin, TOWN.images, TOWN.points, TOWN.sequences, s, s.points, s.hidden, p, p.lngLat, p.properties]) {
    assert.ok(Object.isFrozen(part));
  }
  assert.throws(() => {
    (p.properties as { heading: number }).heading = 0;
  }, TypeError);
  assert.throws(() => {
    (TOWN.points as TownPoint[]).pop();
  }, TypeError);
  assert.ok(Object.isFrozen(buildTown().images[0]?.properties));
});

test('images are found by id, by file and by sequence', () => {
  const p = closest('main-east');
  assert.equal(p.id, 900000036);
  assert.equal(pointById(900000036), p);
  assert.equal(imageById(900000036), p);
  assert.equal(imageByFile(p.properties.uploaded_hash, 'town_main_east-000037.jpg'), p);
  assert.equal(pointById(99999), undefined);
  assert.equal(imageById(99999), undefined);
  assert.equal(imageByFile(p.properties.uploaded_hash, 'town_cross-000001.jpg'), undefined);
  NAMES.forEach((name, n) => {
    assert.equal(sequence(name), TOWN.sequences[n]);
    assert.equal(sequenceById(sequence(name).id), TOWN.sequences[n]);
  });
  assert.equal(sequenceById('00000000-0000-4000-8000-000000000010'), undefined);
});

test('a box of degrees returns its public points, edges included', () => {
  const p = closest('main-east');
  const [lng, lat] = p.lngLat;
  assert.deepEqual(pointsInBox(lng, lat, lng, lat), [p]);
  assert.deepEqual(pointsInBox(-30, 44.99, -29.99, 45), TOWN.points);
  assert.deepEqual(pointsInBox(-29.99, 44.99, -29.98, 45), []);

  const box = pointsInBox(lng - 0.0002, lat - 0.0001, lng + 0.0002, lat + 0.0001);
  assert.ok(box.length > 10 && box.length < 100);
  assert.deepEqual(box, TOWN.points.filter((q) => Math.abs(q.lngLat[0] - lng) <= 0.0002 && Math.abs(q.lngLat[1] - lat) <= 0.0001));

  const hidden = imageById(900000032)!;
  assert.deepEqual(pointsInBox(hidden.lngLat[0], hidden.lngLat[1], hidden.lngLat[0], hidden.lngLat[1]), []);
});

test('a search around a position returns its public points, nearest first', () => {
  const found = pointsNear(TOWN.origin, 10);
  assert.equal(found.length, TOWN.points.filter((p) => metresBetween(TOWN.origin, p.lngLat) <= 10).length);
  assert.ok(found.length > 10);
  found.forEach((entry, n) => {
    assert.equal(entry.distance, metresBetween(TOWN.origin, entry.point.lngLat));
    assert.ok(entry.distance <= 10);
    assert.ok(n === 0 || entry.distance >= found[n - 1]!.distance);
  });
  const p = closest('lane');
  assert.deepEqual(pointsNear(p.lngLat, 0), [{ point: p, distance: 0 }]);
  assert.deepEqual(pointsNear(imageById(900003027)!.lngLat, 1), []);
});

test('the closest frame of a sequence to a place is found in metres from the junction', () => {
  for (const name of NAMES) {
    const p = closest(name);
    assert.equal(p.sequence, sequence(name).id);
    for (const q of sequence(name).points) assert.ok(Math.hypot(q.x, q.y) >= Math.hypot(p.x, p.y));
  }
  const [x, y] = streetPosition(200, 0);
  assert.equal(closest('main-east', x, y), last(sequence('main-east')));
  assert.equal(closest('main-west', x, y), first(sequence('main-west')));
  assert.equal(closest('main-east', x), closest('main-east', x, 0));
});

test('a place is given in metres along the main street and along the cross street', () => {
  const [x, y] = streetPosition(100, 0);
  assert.ok(Math.abs(Math.hypot(x, y) - 100) < 1e-9);
  assert.ok(Math.abs(Math.atan2(x, y) / (Math.PI / 180) - 68) < 1e-9);
  const [u, v] = streetPosition(0, 50);
  assert.ok(Math.abs(Math.hypot(u, v) - 50) < 1e-9);
  assert.ok(Math.abs(Math.atan2(u, v) / (Math.PI / 180) - 158) < 1e-9);
  assert.deepEqual(streetPosition(0, 0), [0, 0]);
  assert.deepEqual(streetPosition(100, 50), [x + u, y + v]);
});
