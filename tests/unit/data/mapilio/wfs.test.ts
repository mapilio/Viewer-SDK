import assert from 'node:assert/strict';
import { test } from 'node:test';
import { boxFilter, imageFilter, readRows, sequenceFilter, wfsUrl } from '../../../../src/data/mapilio/wfs.ts';
import { toRecord } from '../../../../src/data/node.ts';
import { pointsNear, sequence, TOWN } from '../../../fixtures/town.ts';
import { wfs, wfsCollection } from '../../../fixtures/wfs.ts';

const BASE = 'https://geo.example.invalid/ows';
const ask = (filter: string) => wfs(new URL(wfsUrl(BASE, filter)).searchParams);
const point = TOWN.points[10]!;

test('the request has one fixed spelling', () => {
  assert.equal(
    wfsUrl(BASE, imageFilter('7')),
    `${BASE}?service=WFS&version=1.0.0&request=GetFeature&typeName=mapilio:map_points&outputFormat=application/json&CQL_FILTER=id%3D7`,
  );
  assert.ok(wfsUrl(`${BASE}?map=a`, 'x').startsWith(`${BASE}?map=a&service=WFS&`));
});

test('the town serves all three filters, and lets other origins read them', () => {
  for (const filter of [imageFilter(String(point.id)), sequenceFilter(point.sequence), boxFilter([...point.lngLat], 60)]) {
    const answer = ask(filter);
    assert.equal(answer.unserved, null, filter);
    assert.equal(answer.cors, true);
    assert.ok(wfsCollection(answer).features.length > 0, filter);
  }
});

test('an image by id', () => {
  const rows = readRows(wfsCollection(ask(imageFilter(String(point.id)))));
  assert.deepEqual(rows, [{ lngLat: [...point.lngLat], record: toRecord({ ...point.properties }) }]);
  assert.deepEqual(readRows(wfsCollection(ask(imageFilter('1')))), []);
});

test('the frames of a sequence', () => {
  const rows = readRows(wfsCollection(ask(sequenceFilter(sequence('rig').id))));
  assert.deepEqual(rows.map(({ record }) => record.id).sort((a, b) => a - b), sequence('rig').points.map((p) => p.id).sort((a, b) => a - b));
});

test('a box holds the circle it is made for', () => {
  const ids = new Set(readRows(wfsCollection(ask(boxFilter([...point.lngLat], 60)))).map(({ record }) => record.id));
  const circle = pointsNear(point.lngLat, 60);
  assert.ok(circle.length > 10);
  assert.ok(circle.every((hit) => ids.has(hit.point.id)));
});

test('features that describe no image are left out', () => {
  const properties = { id: 1, sequence_uuid: 's', uploaded_hash: 'h', filename: 'f' };
  const geometry = { coordinates: [1, 2] };
  const broken = [
    { geometry: null, properties },
    { geometry: { coordinates: ['1', '2'] }, properties },
    { geometry: { coordinates: [1] }, properties },
    { geometry, properties: null },
    { geometry, properties: { ...properties, id: '1' } },
    { geometry, properties: { ...properties, id: 1.5 } },
    { geometry, properties: { ...properties, filename: '' } },
    { geometry, properties: { ...properties, uploaded_hash: null } },
    { geometry, properties: { ...properties, sequence_uuid: undefined } },
  ];
  assert.equal(readRows({ features: [...broken, { geometry, properties }] }).length, 1);
});
