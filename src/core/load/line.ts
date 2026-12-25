// How fast image files come in, which decides whether the sharp parts of a photo are loaded with quality 'auto'. All
// viewers of a page share the line, and so what is known about it.
//
// The rate is taken over the time in which at least one body was coming in, whatever came before it: how long a host
// takes to answer is a matter of the limiter.

import type { Line } from '../page.ts';

/** Bytes per ms. Between the two everything stays as it was. */
const GOOD = 200;
const POOR = 120;
/** Fewer bytes than this say nothing: a small file comes in one piece. */
const ENOUGH = 100_000;
/** What was measured fades with this, in ms of that time. */
const MEMORY = 3000;

/**
 * Notes that `bytes` have come, and that `bodies` more of them are coming in from then on. The start of one may be told
 * late.
 */
export function measure(line: Line, now: number, bytes: number, bodies = 0): void {
  const at = Math.max(line.at, now);
  if (line.bodies) {
    const left = Math.exp((line.at - at) / MEMORY);
    line.ms = line.ms * left + (1 - left) * MEMORY;
    line.bytes = line.bytes * left + bytes;
    line.sum += bytes;
  }
  line.at = at;
  line.bodies += bodies;
  // The first part of a file is slower than the rest.
  if (bodies >= 0 || line.sum < ENOUGH) return;
  const isSlow = line.bytes / line.ms < (line.isSlow ? GOOD : POOR);
  if (isSlow === line.isSlow) return;
  line.isSlow = isSlow;
  for (const tell of [...line.listeners]) tell();
}
