import assert from 'node:assert/strict';
import { test } from 'node:test';
import { headingOf, isPanorama, sizeOf, timeOf, timeText, toNode, toRecord, toStub } from '../../../src/data/node.ts';
import type { ImageDescriptor, MapilioRecord, ProviderNode } from '../../../src/types/index.ts';

const record = (properties: Record<string, unknown> = {}): MapilioRecord =>
  toRecord({
    id: 7,
    sequence_uuid: 'seq-7',
    heading: 12.5,
    fov: 0,
    resolution: '7680x3840',
    capture_time: '2025-06-14 09:12:04.0',
    filename: 'frame 1.JPG',
    uploaded_hash: 'abc',
    created_by_id: 42,
    device_make: 'Examplecam',
    device_model: 'EX-1',
    ...properties,
  });

const pose: ProviderNode['pose'] = {
  bearing: null,
  bearingSource: 'none',
  travelBearing: null,
  mountOffset: 0,
  pitch: 0,
  roll: 0,
  cameraHeight: 2,
  cameraHeightSource: 'assumed',
  hiddenBelow: 0,
  hiddenBelowSource: 'assumed',
  grade: 'D',
};

const node = (properties: Record<string, unknown> = {}, host?: string, credentials?: RequestCredentials): ProviderNode =>
  toNode({ lngLat: [1, 2], record: record(properties) }, pose, host, credentials);

test('the projection follows from the size, and for small 2:1 pictures from the stored angle', () => {
  const rows: [resolution: unknown, fov: unknown, panorama: boolean][] = [
    ['7680x3840', 0, true],
    ['5376x2688', 360, true],
    ['4000x2000', 100.4, true],
    ['4000x2000', null, true],
    ['3998x1999', 0, false],
    ['3998x1999', 360, true],
    ['2880x1440', 360, true],
    ['1920x960', 0, false],
    ['1408x704', undefined, false],
    ['4032x3024', 360, false],
    ['4000x2256', 76.4, false],
    ['3840x7680', 0, false],
    ['nonexnone', 73.7, false],
    ['', 360, false],
    [null, 360, false],
    [undefined, 360, false],
  ];
  for (const [resolution, fov, panorama] of rows) assert.equal(isPanorama(resolution, fov), panorama, `${resolution} ${fov}`);
});

test('a size is two whole numbers above zero', () => {
  assert.deepEqual(sizeOf('4032x3024'), [4032, 3024]);
  for (const text of ['nonexnone', '0x0', '4032x0', '4032', '4032x', 'x', '-4x2', '4032.5x3024', '4032x3024x3', null, undefined, 4032]) {
    assert.equal(sizeOf(text), null, String(text));
  }
});

test('the time spellings of tiles and WFS read alike, down to whole milliseconds', () => {
  const rows: [text: unknown, iso: string | null][] = [
    ['2025-06-14 09:12:04.0', '2025-06-14T09:12:04'],
    ['2025-06-14 09:12:04', '2025-06-14T09:12:04'],
    ['2025-06-14T09:12:04Z', '2025-06-14T09:12:04'],
    ['2025-06-14 09:12:04.5', '2025-06-14T09:12:04.500'],
    ['2025-06-14T09:12:04.500Z', '2025-06-14T09:12:04.500'],
    ['2025-06-14 09:12:04.562999', '2025-06-14T09:12:04.562'],
    ['2025-06-14T09:12:04.562Z', '2025-06-14T09:12:04.562'],
    ['2296-01-01 00:00:00.0', '2296-01-01T00:00:00'],
    ['2025-13-14 09:12:04.0', null],
    ['yesterday', null],
    ['', null],
    [null, null],
    [undefined, null],
  ];
  for (const [text, iso] of rows) assert.equal(timeText(timeOf(text)), iso, String(text));
});

test('a time that names its zone is taken at its word, and a day alone is its first moment', () => {
  assert.equal(timeOf('2025-06-14T09:12:04+02:00'), Date.UTC(2025, 5, 14, 7, 12, 4));
  assert.equal(timeOf('2025-06-14T09:12:04.25Z'), Date.UTC(2025, 5, 14, 9, 12, 4, 250));
  assert.equal(timeOf('2025-06-14'), Date.UTC(2025, 5, 14));
});

test('zero and negative headings are missing ones', () => {
  assert.deepEqual([12.5, 360, 0.001, 0, -1, null, undefined, '', 'north'].map(headingOf), [12.5, 0, 0.001, null, null, null, null, null, null]);
});

test('a record has every declared property and passes further ones through', () => {
  const minimal = toRecord({ id: 1, sequence_uuid: 's', filename: 'f.jpg', uploaded_hash: 'h', project_key: null, capture_address: '', other: 5 });
  assert.deepEqual(minimal, {
    id: 1,
    sequence_uuid: 's',
    heading: null,
    fov: null,
    resolution: null,
    capture_time: null,
    filename: 'f.jpg',
    uploaded_hash: 'h',
    created_by_id: null,
    device_make: null,
    device_model: null,
    capture_address: '',
    other: 5,
  });
  assert.equal(record({ heading: -1 }).heading, -1);
  assert.equal(record({ heading: 0 }).heading, 0);
});

test('a stub', () => {
  const raw = record();
  assert.deepEqual(toStub({ lngLat: [1, 2], record: raw }), {
    id: '7',
    lngLat: [1, 2],
    sequenceId: 'seq-7',
    capturedAt: '2025-06-14T09:12:04',
    projection: 'equirectangular',
    heading: 12.5,
    contributorId: '42',
    raw,
  });
  const bare = toStub({ lngLat: [1, 2], record: record({ created_by_id: null, heading: 0, capture_time: null, resolution: 'nonexnone' }) });
  assert.equal('contributorId' in bare, false);
  assert.deepEqual([bare.heading, bare.capturedAt, bare.projection], [null, null, 'perspective']);
});

test('a node of a panorama', () => {
  const { source, raw, ...rest } = node({}, 'https://images.example.invalid', 'include');
  assert.deepEqual(rest, {
    id: '7',
    lngLat: [1, 2],
    capturedAt: '2025-06-14T09:12:04',
    capturedAtBasis: 'unknown',
    camera: { projection: 'equirectangular', width: 7680, height: 3840 },
    pose,
    sequence: { id: 'seq-7' },
    contributor: { id: '42' },
    device: { make: 'Examplecam', model: 'EX-1' },
  });
  assert.deepEqual(raw, record());
  assert.equal(source!.credentials, 'include');
  assert.equal(source!.throttled, false);
  assert.equal(source!.fallback!.url, 'https://images.example.invalid/ai/im/abc/frame%201.JPG');
});

test('the default image host is throttled and gets no credentials', () => {
  const { source } = node();
  assert.match(source!.levels[0]!.url, /^https:\/\/cdn\.mapilio\.com\/v2\/im\/extract\/abc\/frame%201\.jpg\//);
  assert.deepEqual([source!.throttled, source!.maxConcurrent, source!.credentials], [true, 3, 'omit']);
});

test('the angle of a flat photo is always the assumed one, and the stored one stays in the record', () => {
  for (const fov of [0, 73.7, 151.2, null]) {
    const flat = node({ resolution: '4032x3024', fov });
    assert.deepEqual(flat.camera, { projection: 'perspective', width: 4032, height: 3024, hfov: 70, hfovSource: 'default' });
    assert.equal((flat.raw as MapilioRecord).fov, fov);
  }
});

test('a row without a usable size has the stored file and neither source nor camera', () => {
  for (const resolution of ['nonexnone', null, '0x0']) {
    const found: ProviderNode & ImageDescriptor = node({ resolution });
    assert.equal(found.url, 'https://cdn.mapilio.com/ai/im/abc/frame%201.JPG');
    assert.equal('source' in found || 'camera' in found, false);
  }
  assert.equal('url' in node(), false);
});

test('a device called none is no device', () => {
  const rows: [make: unknown, model: unknown, device: unknown][] = [
    ['none', 'none', undefined],
    [null, null, undefined],
    ['', '', undefined],
    ['none', 'SP-1', { model: 'SP-1' }],
    ['Samplephone', null, { make: 'Samplephone' }],
  ];
  for (const [device_make, device_model, device] of rows) assert.deepEqual(node({ device_make, device_model }).device, device);
});

test('tilt and orientation are ignored', () => {
  assert.deepEqual(node({ pitch: 40, roll: 12, yaw: 3, orientation: '3' }).pose, pose);
});
