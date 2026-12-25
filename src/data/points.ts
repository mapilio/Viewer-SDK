// The capture points of a cell as columns. A dense street has thousands of them, so they are not kept as
// one object each: an ImageStub is made for the few that somebody asks for.

import type { PointColumns } from '../nav/internal.ts';
import type { ImageStub } from '../types/index.ts';
import { timeOf } from './node.ts';
import { aborted, type Scope } from './request.ts';

/** Values that repeat, each kept once. */
function table(list: string[]): { list: string[]; index(value: string): number } {
  const known = new Map(list.map((value, i) => [value, i]));
  return {
    list,
    index(value) {
      let i = known.get(value);
      if (i === undefined) known.set(value, (i = list.push(value) - 1));
      return i;
    },
  };
}

export interface Draft {
  /** Adds a point. The time is in seconds, NaN when unknown, and so is a frame number that is not known. */
  push(lng: number, lat: number, time: number, frame: number, pano: boolean, sequence: string, creator: string): void;
  finish(id: PointColumns['id'], stub: (points: PointColumns, i: number) => ImageStub): PointColumns;
}

/** Columns with room for a number of points. */
export function draftPoints(room: number): Draft {
  const lng = new Float64Array(room);
  const lat = new Float64Array(room);
  const time = new Float64Array(room);
  const frame = new Float64Array(room);
  const pano = new Uint8Array(room);
  const sequence = new Uint32Array(room);
  const creator = new Uint32Array(room);
  const sequences = table([]);
  const creators = table(['']);
  let length = 0;
  return {
    push(east, north, seconds, number, is360, sequenceId, user) {
      lng[length] = east;
      lat[length] = north;
      time[length] = seconds;
      frame[length] = number;
      pano[length] = +is360;
      sequence[length] = sequences.index(sequenceId);
      creator[length++] = creators.index(user);
    },
    finish(id, stub) {
      const points: PointColumns = {
        length,
        lng: lng.subarray(0, length),
        lat: lat.subarray(0, length),
        time: time.subarray(0, length),
        frame: frame.subarray(0, length),
        pano: pano.subarray(0, length),
        sequence: sequence.subarray(0, length),
        sequences: sequences.list,
        creator: creator.subarray(0, length),
        creators: creators.list,
        id,
        stub: (i) => stub(points, i),
      };
      return points;
    },
  };
}

/** Columns with the points of a cell, if it has any yet, and some more behind them. */
export function joinPoints(base: PointColumns | null, stubs: readonly ImageStub[]): PointColumns {
  const count = base ? base.length : 0;
  const draft = draftPoints(count + stubs.length);
  if (base) {
    const { lng, lat, time, frame, pano, sequence, sequences, creator, creators } = base;
    for (let i = 0; i < count; i++) {
      draft.push(lng[i]!, lat[i]!, time[i]!, frame[i]!, !!pano[i], sequences[sequence[i]!]!, creators[creator[i]!]!);
    }
  }
  for (const { id, lngLat, sequenceId, frame = NaN, capturedAt, projection, contributorId = '' } of stubs) {
    // An image outside any sequence is a sequence of its own.
    draft.push(...lngLat, timeOf(capturedAt) / 1000, frame, projection === 'equirectangular', sequenceId ?? `#${id}`, contributorId);
  }
  return draft.finish(
    (i) => (i < count ? base!.id(i) : stubs[i - count]!.id),
    (_, i) => (i < count ? base!.stub(i) : stubs[i - count]!),
  );
}

/** Milliseconds of work between two breaks. A frame of a 60 Hz screen lasts 16.7. */
const SLICE = 4;

/** Runs work that yields now and then to its end: at once, or in slices with room for frames between them. */
export async function runSliced<T>(work: Iterator<unknown, T>, scope: Scope, signal: AbortSignal, atOnce: boolean): Promise<T> {
  let start = scope.performance.now();
  for (;;) {
    const step = work.next();
    if (step.done) return step.value;
    if (!atOnce && scope.performance.now() - start >= SLICE) {
      await new Promise<void>((resolve) => {
        scope.setTimeout(resolve, 0);
      });
      if (signal.aborted) throw aborted(signal);
      start = scope.performance.now();
    }
  }
}
