import assert from 'node:assert/strict';
import { test } from 'node:test';
import { poseOf } from '../../../../src/data/mapilio/heading.ts';
import { toRecord, toStub } from '../../../../src/data/node.ts';
import { classifyHeading, type HeadingClass } from '../../../../src/nav/heading.ts';
import { fromLocal, localFrame } from '../../../../src/shared/local.ts';
import type { ImageStub, ProviderNode } from '../../../../src/types/index.ts';
import { sequence } from '../../../fixtures/town.ts';
import type { TownSequenceName } from '../../../fixtures/town.ts';

const town = (name: TownSequenceName): ImageStub[] =>
  sequence(name).points.map((p) => toStub({ lngLat: [...p.lngLat], record: toRecord({ ...p.properties }) }));

const frame = localFrame([-30, 45]);
const line = (headings: readonly (number | null)[], step = 10): ImageStub[] =>
  headings.map((heading, i) => ({
    id: String(i),
    lngLat: fromLocal(frame, 0, i * step),
    sequenceId: 's',
    capturedAt: null,
    projection: 'perspective',
    heading,
  }));

test('the sequences of the town', () => {
  const expected: Record<TownSequenceName, HeadingClass> = {
    'main-east': 'travel',
    'main-onward': 'travel',
    'main-west': 'travel',
    'main-again': 'travel',
    cross: 'travel',
    'cross-phone': 'travel',
    'cross-phone-wide': 'travel',
    lane: 'travel',
    walk: 'unknown',
    rig: 'travel',
    'small-pano': 'unknown',
    'small-flat': 'unknown',
    gallery: 'travel',
    single: 'unknown',
  };
  for (const [name, kind] of Object.entries(expected)) assert.equal(classifyHeading(town(name as TownSequenceName)), kind, name);
});

test('five steps decide, not four', () => {
  assert.equal(classifyHeading(line([1, 1, 1, 1, 1])), 'unknown');
  assert.equal(classifyHeading(line([1, 1, 1, 1, 1, 1])), 'travel');
  assert.equal(classifyHeading([]), 'unknown');
});

test('the median of the deviations decides, up to ten degrees', () => {
  assert.equal(classifyHeading(line([9.9, 9.9, 9.9, 170, 170, 0])), 'travel');
  assert.equal(classifyHeading(line([10.1, 10.1, 10.1, 1, 1, 0])), 'direct');
  assert.equal(classifyHeading(line([270, 270, 270, 270, 270, 270])), 'direct');
  assert.equal(classifyHeading(line([359, 359, 359, 359, 359, 359])), 'travel');
  assert.equal(classifyHeading(line([1, 1, 1, 21, 21, 21, 0])), 'direct');
  assert.equal(classifyHeading(line([1, 1, 1, 18, 21, 21, 0])), 'travel');
});

test('steps below 2 m, above 150 m and from frames without a heading do not count', () => {
  assert.equal(classifyHeading(line([90, 90, 90, 90, 90, 90, 90], 1.9)), 'unknown');
  assert.equal(classifyHeading(line([90, 90, 90, 90, 90, 90, 90], 151)), 'unknown');
  assert.equal(classifyHeading(line([90, 90, 90, 90, 90, 90, 90], 149)), 'direct');
  assert.equal(classifyHeading(line([null, 1, 1, 1, 1, null, 1])), 'unknown');
});

test('bearing, source and grade by class, track and projection', () => {
  type Row = [heading: number | null, track: number | null, kind: HeadingClass, panorama: boolean, expected: Partial<ProviderNode['pose']>];
  const rows: Row[] = [
    [80, 90, 'travel', true, { bearing: 90, bearingSource: 'travel', travelBearing: 90, grade: 'D' }],
    [80, 90, 'travel', false, { bearing: 90, bearingSource: 'travel', travelBearing: 90, grade: 'C' }],
    [80, null, 'travel', false, { bearing: 80, bearingSource: 'travel', travelBearing: 80, grade: 'C' }],
    [80, 90, 'unknown', false, { bearing: 90, bearingSource: 'travel', travelBearing: 90, grade: 'D' }],
    [80, null, 'unknown', true, { bearing: 80, bearingSource: 'travel', travelBearing: 80, grade: 'D' }],
    [80, 90, 'direct', false, { bearing: 80, bearingSource: 'direct', travelBearing: 90, grade: 'C' }],
    [80, null, 'direct', true, { bearing: 80, bearingSource: 'direct', travelBearing: null, grade: 'C' }],
    [null, 90, 'direct', false, { bearing: 90, bearingSource: 'travel', travelBearing: 90, grade: 'D' }],
    [null, null, 'direct', false, { bearing: null, bearingSource: 'none', travelBearing: null, grade: 'D' }],
    [null, null, 'unknown', true, { bearing: null, bearingSource: 'none', travelBearing: null, grade: 'D' }],
    [80, 0, 'travel', true, { bearing: 0, bearingSource: 'travel', travelBearing: 0, grade: 'D' }],
  ];
  for (const [heading, track, kind, panorama, expected] of rows) {
    assert.deepEqual(
      poseOf(heading, track, kind, panorama),
      { mountOffset: 0, pitch: 0, roll: 0, cameraHeight: panorama ? 2 : 1.3, cameraHeightSource: 'assumed', hiddenBelow: 0, hiddenBelowSource: 'assumed', ...expected },
      JSON.stringify([heading, track, kind, panorama]),
    );
  }
});
