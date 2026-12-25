// How fast a pointer was when it let go.

/** Where a pointer was, CSS pixels, and when, ms. */
export interface Sample {
  x: number;
  y: number;
  time: number;
}

/** The stretch before the release that counts, ms. */
export const SPAN = 100;
/** A pointer that has not left its place for this long rests, ms and CSS pixels. Letting go often nudges it. */
const REST = 50;
const STILL = 2;
/** No throw is faster, CSS pixels per ms: at the opening zoom it is good for half a turn. */
const FASTEST = 5;

/** Adds a sample. The track keeps what the last SPAN needs and no more. */
export function record(track: Sample[], sample: Sample): void {
  while (track[1] && track[1].time <= sample.time - SPAN) track.shift();
  track.push(sample);
}

/**
 * Where the pointer was at a moment since the track began. Taking the nearest sample instead would tie the
 * result to the sampling rate.
 */
function at(track: readonly Sample[], time: number): Sample {
  const next = track.findIndex((sample) => sample.time >= time);
  const b = track[next] || track[track.length - 1]!;
  const a = track[next - 1];
  if (!a) return b;
  const k = (time - a.time) / (b.time - a.time);
  return { x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k, time };
}

/** Velocity at the end of a track, CSS pixels per ms; none after a rest. */
export function velocity(track: readonly Sample[], now: number): [vx: number, vy: number] {
  const last = track[track.length - 1]!;
  const { x, y } = at(track, now - REST);
  if (Math.hypot(last.x - x, last.y - y) <= STILL) return [0, 0];
  const first = at(track, last.time - SPAN);
  const dx = last.x - first.x;
  const dy = last.y - first.y;
  // Two samples of the same moment are no speed, and some browsers blur the time of an event.
  const time = Math.max(last.time - first.time, 16, Math.hypot(dx, dy) / FASTEST);
  return [dx / time, dy / time];
}
