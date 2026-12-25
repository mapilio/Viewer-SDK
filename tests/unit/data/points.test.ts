import assert from 'node:assert/strict';
import { test } from 'node:test';
import { draftPoints, joinPoints, runSliced } from '../../../src/data/points.ts';
import { isViewerError } from '../../../src/shared/errors.ts';
import type { ImageStub } from '../../../src/types/index.ts';
import { Clock } from '../../helpers/clock.ts';

const stub = (id: string, more: Partial<ImageStub> = {}): ImageStub => ({
  id,
  lngLat: [1, 2],
  sequenceId: 's',
  capturedAt: '2025-06-14T09:12:04.250',
  projection: 'equirectangular',
  heading: null,
  ...more,
});

test('a draft with spare room gives columns of the length used', () => {
  const draft = draftPoints(10);
  draft.push(1, 2, 3, 4, true, 'b', 'u');
  draft.push(5, 6, NaN, NaN, false, 'a', '');
  draft.push(7, 8, 9, 10, true, 'b', 'u');
  const points = draft.finish(String, (_, i) => stub(String(i)));
  assert.equal(points.length, 3);
  assert.deepEqual([...points.lng], [1, 5, 7]);
  assert.deepEqual([...points.lat], [2, 6, 8]);
  assert.deepEqual([...points.time], [3, NaN, 9]);
  assert.deepEqual([...points.frame], [4, NaN, 10]);
  assert.deepEqual([...points.pano], [1, 0, 1]);
  assert.deepEqual([...points.sequence], [0, 1, 0]);
  assert.deepEqual(points.sequences, ['b', 'a']);
  assert.deepEqual([...points.creator], [1, 0, 1]);
  assert.deepEqual(points.creators, ['', 'u']);
  assert.equal(points.stub(2).id, '2');
});

test('stubs become columns that hand the same stubs out', () => {
  const stubs = [
    stub('a', { frame: 3, contributorId: 'u' }),
    stub('b', { projection: 'perspective', capturedAt: null }),
    stub('c', { sequenceId: null }),
    stub('d', { sequenceId: null }),
  ];
  const points = joinPoints(null, stubs);
  assert.deepEqual(stubs.map((_, i) => points.stub(i)), stubs);
  assert.deepEqual([...points.time], [Date.UTC(2025, 5, 14, 9, 12, 4, 250) / 1000, NaN, Date.UTC(2025, 5, 14, 9, 12, 4, 250) / 1000, Date.UTC(2025, 5, 14, 9, 12, 4, 250) / 1000]);
  assert.deepEqual([...points.frame], [3, NaN, NaN, NaN]);
  assert.deepEqual([...points.pano], [1, 0, 1, 1]);
  assert.equal(new Set(points.sequence).size, 3);
  assert.deepEqual([...points.creator], [1, 0, 0, 0]);
});

test('points added to columns come after those that were there', () => {
  const first = joinPoints(null, [stub('a', { contributorId: 'u' }), stub('b', { sequenceId: 't' })]);
  const both = joinPoints(first, [stub('c', { sequenceId: 't', contributorId: 'v', lngLat: [3, 4] })]);
  assert.deepEqual([0, 1, 2].map((i) => both.stub(i).id), ['a', 'b', 'c']);
  assert.deepEqual([0, 1, 2].map(both.id), ['a', 'b', 'c']);
  assert.deepEqual([...both.sequence].map((i) => both.sequences[i]), ['s', 't', 't']);
  assert.deepEqual([...both.creator].map((i) => both.creators[i]), ['u', '', 'v']);
  assert.deepEqual([...both.lng], [1, 1, 3]);
  assert.equal(first.length, 2);
});

test('points that are there already are added to without a stub for each', () => {
  const first = joinPoints(null, [stub('a', { frame: 7, contributorId: 'u' }), stub('b', { sequenceId: null, capturedAt: null, projection: 'perspective' })]);
  let made = 0;
  const watched = {
    ...first,
    stub(i: number): ImageStub {
      made++;
      return first.stub(i);
    },
  };
  const both = joinPoints(watched, [stub('c')]);
  assert.equal(made, 0);
  for (const name of ['lng', 'lat', 'time', 'frame', 'pano', 'sequence', 'creator'] as const) assert.deepEqual([...both[name]].slice(0, 2), [...first[name]], name);
  assert.deepEqual([both.sequences, both.creators], [['s', '#b'], ['', 'u']]);
  assert.equal(both.stub(1).id, 'b');
  assert.equal(made, 1);
});

function* steps(clock: { now: number }, count: number, cost: number): Generator<undefined, string, undefined> {
  for (let i = 0; i < count; i++) {
    clock.now += cost;
    yield;
  }
  return 'done';
}

function timed(): { clock: Clock; time: { now: number }; breaks: number[] } {
  const time = { now: 0 };
  const breaks: number[] = [];
  const clock = new Clock({ window: { performance: { now: () => time.now } } });
  const { setTimeout } = clock.window;
  clock.window.setTimeout = ((run: () => void, ms: number) => {
    breaks.push(time.now);
    return setTimeout(run, ms);
  }) as typeof clock.window.setTimeout;
  return { clock, time, breaks };
}

test('sliced work stops after four milliseconds and goes on in a later task', async () => {
  const { clock, time, breaks } = timed();
  const work = runSliced(steps(time, 10, 1), clock.asWindow(), new AbortController().signal, false);
  assert.deepEqual(breaks, [4]);
  await clock.run(1);
  assert.equal(await work, 'done');
  assert.deepEqual(breaks, [4, 8]);
});

test('urgent work runs through', async () => {
  const { clock, time, breaks } = timed();
  assert.equal(await runSliced(steps(time, 100, 1), clock.asWindow(), new AbortController().signal, true), 'done');
  assert.deepEqual(breaks, []);
});

test('work that nobody waits for any more ends at the next break', async () => {
  const { clock, time } = timed();
  const controller = new AbortController();
  const work = runSliced(steps(time, 100, 1), clock.asWindow(), controller.signal, false);
  controller.abort();
  const rejected = assert.rejects(work, (error) => isViewerError(error) && error.code === 'aborted');
  await clock.run(1);
  await rejected;
  assert.equal(time.now, 4);
});
