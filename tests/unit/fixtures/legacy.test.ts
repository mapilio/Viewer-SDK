import assert from 'node:assert/strict';
import { test } from 'node:test';
import { legacy, legacyFrames, legacyPath, legacyPhoto } from '../../fixtures/legacy.ts';
import type { LegacyEntry, LegacySequence } from '../../fixtures/legacy.ts';
import { TOWN, imageById, pointById, sequence } from '../../fixtures/town.ts';
import type { TownPoint, TownSequence } from '../../fixtures/town.ts';

const KEYS = [
  'photo_uuid',
  'created_by_id',
  'id',
  'capture_time',
  'filename',
  'latitude',
  'longitude',
  'uploaded_hash',
  'sequence_uuid',
  'heading',
  'resolution',
  'fov',
  'vfov',
];

function entriesOf(s: TownSequence): LegacyEntry[] {
  const answer = legacy('GET', legacyPath(s.id));
  assert.equal(answer.status, 200);
  return (answer.body as LegacySequence).data.entries;
}

const captured = (s: TownSequence): TownPoint[] => [...s.points, ...s.hidden].sort((a, b) => a.frame - b.frame);

const WITH_FLAGGED = TOWN.sequences.filter((s) => s.hidden.length > 0);
const OUT_OF_ORDER = TOWN.sequences.filter((s) => captured(s).some((p, i, all) => i > 0 && p.id < all[i - 1]!.id));

test('a sequence lists every frame it has, ordered by id', () => {
  for (const s of TOWN.sequences) {
    const answer = legacy('GET', legacyPath(s.id));
    assert.equal(answer.status, 200);
    assert.deepEqual(answer.headers, {
      'content-type': 'application/json',
      'cache-control': 'no-cache, private',
      'access-control-allow-origin': '*',
    });
    const body = answer.body as LegacySequence;
    assert.deepEqual(Object.keys(body), ['data']);
    assert.deepEqual(Object.keys(body.data), ['info', 'entries']);
    const first = captured(s).sort((a, b) => a.id - b.id)[0]!;
    assert.deepEqual(body.data.info, { sequence_uuid: s.id, start_address: first.properties.capture_address ?? null });

    const ids = body.data.entries.map((e) => e.id);
    assert.deepEqual(ids, ids.slice().sort((a, b) => a - b), s.name);
    assert.equal(ids.length, s.points.length + s.hidden.length, s.name);
    assert.deepEqual(new Set(ids), new Set(captured(s).map((p) => p.id)), s.name);
    assert.ok(body.data.entries.every((e) => e.sequence_uuid === s.id));
  }
});

test('an entry describes its frame', () => {
  const uuids = new Set<string>();
  for (const s of TOWN.sequences) {
    for (const e of entriesOf(s)) {
      const frame = imageById(e.id)!;
      const p = frame.properties;
      assert.deepEqual(Object.keys(e), KEYS);
      assert.equal(e.created_by_id, p.created_by_id);
      assert.equal(e.filename, p.filename);
      assert.equal(e.uploaded_hash, p.uploaded_hash);
      assert.equal(e.heading, p.heading);
      assert.equal(e.resolution, p.resolution);

      assert.equal(typeof e.latitude, 'string');
      assert.equal(typeof e.longitude, 'string');
      assert.deepEqual([Number(e.longitude), Number(e.latitude)], [...frame.lngLat]);
      assert.equal(e.fov, p.fov === null ? null : String(p.fov));

      assert.match(e.capture_time, /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d(\.\d{1,6})?$/);
      assert.equal(e.capture_time, p.capture_time.endsWith('.0') ? p.capture_time.slice(0, -2) : p.capture_time);
      assert.ok(Math.abs(Date.parse(`${e.capture_time.replace(' ', 'T')}Z`) / 1000 - frame.time) < 0.001);

      assert.match(e.photo_uuid, /^[A-Za-z0-9]{32}$/);
      uuids.add(e.photo_uuid);

      const sized = p.resolution === `${frame.width}x${frame.height}`;
      if (!sized || frame.width === 2 * frame.height || p.fov === null || p.fov <= 0 || p.fov >= 180) assert.equal(e.vfov, null);
      else {
        assert.match(e.vfov!, /^\d+\.\d$/);
        const pinhole = (2 * Math.atan((Math.tan((p.fov * Math.PI) / 360) * frame.height) / frame.width) * 180) / Math.PI;
        assert.ok(Math.abs(Number(e.vfov) - pinhole) <= 0.05 + 1e-9);
      }
    }
  }
  assert.equal(uuids.size, TOWN.images.length);
});

test('a frame without a field of view has null for both angles, and one without a size has no vertical angle', () => {
  const entries = entriesOf(sequence('gallery'));
  assert.deepEqual(entries.map((e) => e.fov), [null, '69.4', '69.4', '69.4', '69.4', '69.4', '69.4']);
  assert.deepEqual(entries.map((e) => e.resolution), ['4000x3000', '4000x3000', '4000x3000', '4000x3000', 'nonexnone', '3000x4000', '4000x3000']);
  assert.deepEqual(entries.map((e) => e.vfov), [null, '54.9', '54.9', '54.9', null, '85.4', '54.9']);
  assert.deepEqual(entries.slice(1, 4).map((e) => e.filename), ['Town Gallery (2).jpg', 'town+gallery_0003.jpg', 'town_gallery.0004.jpg']);
  assert.match(JSON.stringify(entries[0]), /"resolution":"4000x3000","fov":null,"vfov":null\}$/);
});

test('a sequence of one image is a list of one', () => {
  const single = sequence('single');
  const entries = entriesOf(single);
  assert.deepEqual(entries.map((e) => [e.id, e.filename, e.fov, e.vfov]), [[900012000, 'town_single_0001.jpg', '66.8', '52.6']]);
  assert.equal(legacyPhoto(single.id, 1), single.points[0]);
  assert.equal(legacyPhoto(single.id, 2), undefined);
});

test('a time of whole seconds has no fraction, any other time keeps it', () => {
  const fractional: string[] = [];
  let whole = 0;
  for (const s of TOWN.sequences) {
    for (const e of entriesOf(s)) {
      const stored = imageById(e.id)!.properties.capture_time;
      if (stored.endsWith('.0')) {
        whole++;
        assert.match(e.capture_time, /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/);
        assert.equal(`${e.capture_time}.0`, stored);
      } else {
        fractional.push(s.name);
        assert.match(e.capture_time, /\.\d{0,5}[1-9]$/);
        assert.equal(e.capture_time, stored);
      }
    }
  }
  assert.ok(whole > 300);
  assert.deepEqual([...new Set(fractional)], ['rig']);
  assert.ok(fractional.length > 20);
});

test('an old link counts along the list from 1', () => {
  for (const s of TOWN.sequences) {
    const entries = entriesOf(s);
    assert.deepEqual(legacyFrames(s.id).map((p) => p.id), entries.map((e) => e.id));
    entries.forEach((e, i) => assert.equal(legacyPhoto(s.id, i + 1)!.id, e.id));
    for (const photoId of [0, -1, entries.length + 1, 1.5, Number.NaN]) assert.equal(legacyPhoto(s.id, photoId), undefined);
  }
  assert.equal(legacyPhoto('no such sequence', 1), undefined);
  assert.deepEqual(legacyFrames('no such sequence'), []);
});

test('the list is ordered by id, also where that is not the capture order', () => {
  assert.ok(OUT_OF_ORDER.length > 0);
  for (const s of OUT_OF_ORDER) {
    const listed = entriesOf(s).map((e) => e.id);
    assert.notDeepEqual(listed, captured(s).map((p) => p.id));
    const moved = captured(s).filter((frame, i) => legacyPhoto(s.id, i + 1)!.id !== frame.id);
    assert.ok(moved.length >= 2, s.name);
  }
});

test('an old link can mean a frame that was left out later, and the links after it count past it', () => {
  assert.ok(WITH_FLAGGED.length > 0);
  for (const s of WITH_FLAGGED) {
    const listed = legacyFrames(s.id);
    const flagged = listed.map((p, i) => (p.hidden ? i + 1 : 0)).filter((photoId) => photoId > 0);
    assert.equal(flagged.length, s.hidden.length);
    for (const photoId of flagged) {
      const frame = legacyPhoto(s.id, photoId)!;
      assert.equal(frame.hidden, true);
      assert.equal(pointById(frame.id), undefined);
      assert.ok(entriesOf(s).some((e) => e.id === frame.id));
    }
    const inTiles = listed.filter((p) => !p.hidden);
    listed.forEach((frame, i) => assert.equal(inTiles[i]?.id === frame.id, i + 1 < flagged[0]!, `${s.name} ${i + 1}`));
  }
});

test('an unknown sequence gets a 404', () => {
  for (const path of [legacyPath('00000000-0000-4000-8000-999999999999'), legacyPath('no such sequence'), '/api/embed/%E0%A4%A']) {
    const answer = legacy('GET', path);
    assert.equal(answer.status, 404);
    assert.deepEqual(answer.headers, { 'content-type': 'application/json; charset=UTF-8' });
    assert.deepEqual(answer.body, { success: false, message: ['Not Found'], error_code: 404 });
    assert.equal(JSON.stringify(answer.body), '{"success":false,"message":["Not Found"],"error_code":404}');
  }
});

test('anything but a GET of the sequence route is refused loudly', () => {
  const id = TOWN.sequences[0]!.id;
  const path = legacyPath(id);
  const refused = /answers GET \/api\/embed\/\{sequence\} only/;
  assert.equal(path, `/api/embed/${id}`);
  for (const method of ['HEAD', 'OPTIONS', 'POST', 'get']) assert.throws(() => legacy(method, path), refused);
  const others = [
    `${path}/`,
    `${path}?photoId=1`,
    '/api/embed',
    '/api/embed/',
    `/api/sequence-detail?sequence_uuid=${id}`,
    `/embed/${id}`,
    '',
  ];
  for (const other of others) assert.throws(() => legacy('GET', other), refused);
});

test('the documents survive a round trip through JSON', () => {
  const bodies = [...TOWN.sequences.map((s) => legacy('GET', legacyPath(s.id)).body), legacy('GET', legacyPath('no such sequence')).body];
  for (const body of bodies) assert.deepEqual(JSON.parse(JSON.stringify(body)), body);
});
