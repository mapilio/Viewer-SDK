import assert from 'node:assert/strict';
import { test } from 'node:test';
import { drawSight, type Sight } from '../../../src/map/cone.ts';
import { angleDiff } from '../../../src/shared/angles.ts';
import { bearingBetween, metresBetween } from '../../../src/shared/local.ts';
import type { LngLat } from '../../../src/types/index.ts';

interface Shape {
  features: { properties: { accuracy: string }; geometry: { type: string; coordinates: unknown } }[];
}

const HERE: LngLat = [-40.01, 30.02];
const sight = (changes: Partial<Sight> = {}): Sight => ({ lngLat: HERE, bearing: 30, hfov: 90, bearingAccuracy: 'exact', ...changes });
const shapes = (changes?: Partial<Sight>) => (drawSight(sight(changes)) as Shape).features;
const ringOf = (changes?: Partial<Sight>): LngLat[] => (shapes(changes)[0]!.geometry.coordinates as LngLat[][])[0]!;

const width = (ring: LngLat[], from: LngLat): number => {
  const bearings = ring.slice(1, -1).map((corner) => bearingBetween(from, corner));
  return bearings.slice(1).reduce((sum, bearing, i) => sum + angleDiff(bearing, bearings[i]!), 0);
};

test('nothing is drawn while there is no image', () => {
  assert.deepEqual(shapes({ lngLat: null }), []);
});

test('the cone is as wide as the picture, around the bearing', () => {
  const ring = ringOf();
  assert.deepEqual(ring[0], HERE);
  assert.deepEqual(ring[ring.length - 1], HERE);
  const outer = ring.slice(1, -1);
  for (const corner of outer) assert.ok(Math.abs(metresBetween(HERE, corner) - 40) < 0.05);
  const ends = [outer[0]!, outer[outer.length - 1]!].map((corner) => bearingBetween(HERE, corner));
  assert.ok(angleDiff(ends[0]!, 75) < 0.1);
  assert.ok(angleDiff(ends[1]!, 345) < 0.1);
  assert.deepEqual(shapes()[1]!.geometry, { type: 'Point', coordinates: HERE });
});

test('with a zoom the cone has one length on the screen, and an end when the map is far away', () => {
  const lengthAt = (zoom: number): number => {
    const { features } = drawSight(sight(), zoom) as Shape;
    return metresBetween(HERE, (features[0]!.geometry.coordinates as LngLat[][])[0]![1]!);
  };
  assert.ok(Math.abs(lengthAt(17) - 33.1) < 0.1, `${lengthAt(17)}`);
  for (let zoom = 3; zoom < 22; zoom++) assert.ok(Math.abs((lengthAt(zoom + 1) * 2) / lengthAt(zoom) - 1) < 0.02, `zoom ${zoom}`);
  assert.equal(lengthAt(0), lengthAt(1));
  assert.ok(lengthAt(0) < 1.1e6);
});

test('the ring runs against the clock, as GeoJSON asks for', () => {
  const ring = ringOf();
  const area = ring.slice(1).reduce((sum, [x, y], i) => sum + (ring[i]![0] - HERE[0]) * (y - HERE[1]) - (x - HERE[0]) * (ring[i]![1] - HERE[1]), 0);
  assert.ok(area > 0);
});

test('how far a bearing can be trusted is told, and leaves the shape alone', () => {
  for (const bearingAccuracy of ['exact', 'approximate', 'assumed'] as const) {
    assert.ok(Math.abs(width(ringOf({ bearingAccuracy }), HERE) - 90) < 0.2);
    assert.deepEqual(shapes({ bearingAccuracy }).map(({ properties }) => properties.accuracy), [bearingAccuracy, bearingAccuracy]);
  }
});

test('without a bearing there is a dot alone', () => {
  assert.deepEqual(shapes({ bearingAccuracy: 'none' }).map(({ geometry }) => geometry.type), ['Point']);
});

test('at the 180th meridian the cone stays in one piece', () => {
  for (const [lng, bearing] of [
    [179.9999, 90],
    [-179.9999, 270],
  ] as const) {
    const ring = ringOf({ lngLat: [lng, 10], bearing });
    const lngs = ring.map((corner) => corner[0]);
    assert.ok(Math.max(...lngs) - Math.min(...lngs) < 0.001);
    assert.ok(lngs.some((value) => Math.abs(value) > 180));
  }
});
