// Navigation links from capture points alone.
//
// Given the photos around a place (position, sequence, capture order and time) this decides
// where you can step from one of them: along its own sequence, onto a crossing street, or
// onto another sequence that carries on where this one ends. It also lists the other passes
// along the same street, which is what "other dates" is built from.
//
// Nothing here looks at pixels. Everything is derived from the track each sequence draws on
// the ground, so it runs on any archive that has positions. Units are metres, degrees
// clockwise from north, and seconds. What a position is, the caller decides: a metric tells
// how far apart two photos are and in which direction one lies from the other.
//
// This set of rules goes by the name nav-2, which the coming Mapilio API gives in its answers too.

import { angleDiff, clamp, RAD, wrap360 } from '../shared/angles.ts';
import { Grid } from './grid.ts';

export type NavId = string | number;

export interface NavFrame {
  id: NavId;
  /** Sequence the photo belongs to. */
  seq: string;
  /** Position inside its sequence. Neighbours differ by 1; more means that frames may be missing between them. */
  ord: number;
  /** Capture time in seconds; NaN when unknown, which counts as very long ago. */
  t: number;
  pano: boolean;
  /** Who took it; undefined when unknown. */
  user?: NavId;
  /** Direction of travel reported by the source. Only used when no track can be derived. */
  heading?: number | null;
}

/** A photo on a plane: x east and y north of any origin, in metres. */
export interface NavPoint extends NavFrame {
  x: number;
  y: number;
}

export interface Metric<P> {
  distance(a: P, b: P): number;
  /** Compass bearing from a to b. */
  bearing(a: P, b: P): number;
}

export type NavLinkKind = 'next' | 'prev' | 'continue' | 'branch';

export interface NavLink<P extends NavFrame = NavPoint> {
  kind: NavLinkKind;
  to: P;
  /** Metres from the current photo. */
  distance: number;
  /** Direction to walk in, degrees clockwise from north. */
  bearing: number;
  /** Ranking cost, lower is better. Sequence neighbours cost nothing. */
  cost: number;
}

export interface NavAlternate<P extends NavFrame = NavPoint> {
  to: P;
  distance: number;
  /** Captured while travelling the same way as the current photo. */
  sameDirection: boolean;
}

export interface NavResult<P extends NavFrame = NavPoint> {
  links: NavLink<P>[];
  alternates: NavAlternate<P>[];
}

// The thresholds of the rules. They stand alone, not in an object, so that the build can put them in place.

/** Below this angle between two tracks they run along the same street. */
const PARALLEL = 35;
/** Above this angle a pass counts as a crossing street. */
const CROSSING = 45;
/** A crossing pass needs at least this many frames near the junction ... */
const MIN_RUN = 3;
/** ... spread over at least this many metres. */
const MIN_SPAN = 10;
/** Junction radius: the larger of this and the factor times either spacing. */
const JUNCTION = 8;
const JUNCTION_FACTOR = 0.75;
/** How far a crossing pass may stop short of us when its axis runs through the camera. */
const RAY = 25;
const RAY_FACTOR = 2.5;
/** Extra cost for carrying on into a flat photo that looks back at you. */
const FLIP_PENALTY = 1;
/** Frames closer than this to the current one are skipped along the sequence. */
export const BURST = 1.5;
/** A parallel pass further sideways than this is another street, not another date. */
const LATERAL = 12;
/** Smallest search radius. */
const SEARCH = 30;
/** A branch that our own sequence passes within this distance is no branch. */
const OWN_ROUTE = 6;

/** The same thresholds by name. */
export const NAV2 = {
  parallelBelow: PARALLEL,
  crossingAbove: CROSSING,
  minRun: MIN_RUN,
  minSpan: MIN_SPAN,
  junctionRadius: JUNCTION,
  junctionFactor: JUNCTION_FACTOR,
  rayReach: RAY,
  rayReachFactor: RAY_FACTOR,
  flipPenalty: FLIP_PENALTY,
  burst: BURST,
  lateral: LATERAL,
  minSearchRadius: SEARCH,
  ownRoute: OWN_ROUTE,
};

export const MAX_LINKS = 6;
export const MIN_LINK_SEPARATION = 35;

const DAY = 86400;
const GAP = 60;

/** A photo and what its sequence says about it. */
export interface NavNode<P extends NavFrame> {
  p: P;
  prev: NavNode<P> | null;
  next: NavNode<P> | null;
  /** Distance to the next frame of the sequence. */
  step: number | null;
  /** Running index that jumps by 1000 over a hole, so a pass never spans one. */
  idx: number;
  /** Typical spacing of the frames around this one. */
  sp: number;
  /** Direction of travel, or null where the sequence gives none. */
  track: number | null;
  /** The track is the heading. */
  headed?: boolean;
}

export type Near<P extends NavFrame> = [distance: number, node: NavNode<P>];

/** Compass bearing from a to b on a plane. */
export function bearing(a: { x: number; y: number }, b: { x: number; y: number }): number {
  return wrap360(Math.atan2(b.x - a.x, b.y - a.y) / RAD);
}

const PLANE: Metric<NavPoint> = { distance: (a, b) => Math.hypot(a.x - b.x, a.y - b.y), bearing };

export function median(values: number[]): number {
  const v = values.slice().sort((a, b) => a - b);
  const m = v.length >> 1;
  return v.length % 2 ? v[m]! : (v[m - 1]! + v[m]!) / 2;
}

/** Whole numbers by value, everything else by code unit. */
export function compareIds(a: NavId, b: NavId): number {
  if (a === b) return 0;
  const byValue = [a, b].every((id) => /^\d+$/.test(String(id))) && Number(a) - Number(b);
  return byValue || (String(a) < String(b) ? -1 : 1);
}

function nearest<P extends NavFrame>(run: Near<P>[]): Near<P> {
  let best = run[0]!;
  for (const c of run) {
    if (c[0] < best[0] || (c[0] === best[0] && compareIds(c[1].p.id, best[1].p.id) < 0)) best = c;
  }
  return best;
}

/** Spacing-derived distances for a frame: s, the ideal hop, the search radius and the gap limit. */
function spacing(n: NavNode<NavFrame>): [s: number, hop: number, radius: number, gap: number] {
  const s = clamp(n.sp, 2, 15);
  return [s, clamp(s, 4, 12), clamp(3 * s, 15, 40), Math.max(40, 4 * s)];
}

/** The two ways along a sequence. */
export type Side = 'next' | 'prev';
const SIDES = ['next', 'prev'] as const;

/** The first frame on one side that is wanted, among so many and up to the first step longer than `gap`. */
function seek<P extends NavFrame>(
  n: NavNode<P>,
  side: Side,
  gap: number,
  most: number,
  { distance }: Metric<P>,
  wanted: (q: NavNode<P>) => boolean,
): NavNode<P> | null {
  let last = n;
  for (; most > 0; most--) {
    const q = last[side];
    if (!q || distance(last.p, q.p) > gap) return null;
    if (wanted(q)) return q;
    last = q;
  }
  return null;
}

/**
 * Groups the frames of one sequence into passes: runs of consecutive frames. With `split`
 * a pass is also cut where it turns, so that a pass which rounds a corner is judged as two
 * straight pieces.
 */
function passes<P extends NavFrame>(found: Near<P>[], split: boolean): Near<P>[][] {
  const sorted = found.slice().sort((a, b) => a[1].idx - b[1].idx);
  const out: Near<P>[][] = [[sorted[0]!]];
  for (let i = 1; i < sorted.length; i++) {
    const c = sorted[i]!;
    const piece = out[out.length - 1]!;
    const last = piece[piece.length - 1]![1];
    const q = c[1];
    let cut = q.idx - last.idx > 3;
    if (!cut && split) {
      const first = piece[0]![1];
      if (q.track === null || last.track === null || first.track === null) {
        cut = (q.track === null) !== (last.track === null);
      } else {
        cut = angleDiff(q.track, last.track) > 20 || angleDiff(q.track, first.track) > 35;
      }
    }
    if (cut) out.push([c]);
    else piece.push(c);
  }
  return out;
}

/**
 * Links and alternates of one photo. `around` gives every photo within a radius of it, itself
 * left out, with the distance.
 */
export function selectLinks<P extends NavFrame>(
  n: NavNode<P>,
  metric: Metric<P>,
  around: (radius: number) => Iterable<Near<P>>,
): NavResult<P> {
  const p = n.p;
  const { distance, bearing } = metric;
  const [s, hop, R, gap] = spacing(n);
  const links: NavLink<P>[] = [];
  const alternates: NavAlternate<P>[] = [];

  // Frames in practically the same spot are skipped.
  const [next, prev] = SIDES.map((kind) => {
    const to = seek(n, kind, gap, 400, metric, (q) => distance(p, q.p) >= BURST)?.p;
    if (!to || distance(p, to) > gap) return false;
    return links.push({ kind, to, distance: distance(p, to), bearing: bearing(p, to), cost: 0 });
  });
  const track = n.track;
  if (track === null) return { links, alternates };

  const radius = next && prev ? Math.max(R, 2 * hop + 10, SEARCH) : Math.max(2 * R, SEARCH);

  // Our own route for a dozen frames either way. A "crossing" pass that lands on it is
  // another capture of the road we are already on, not a turn.
  const own: NavNode<P>[] = [];
  for (const side of SIDES) seek(n, side, gap, 12, metric, (q) => !own.push(q));

  const bySequence = new Map<string, Near<P>[]>();
  for (const near of around(radius)) {
    const q = near[1];
    // A later part of our own sequence counts as another pass.
    if (q.p.seq === p.seq && Math.abs(q.idx - n.idx) <= 8) continue;
    const list = bySequence.get(q.p.seq);
    if (list) list.push(near);
    else bySequence.set(q.p.seq, [near]);
  }

  const scored: NavLink<P>[] = [];
  const parallel = (angle: number): boolean => angle < PARALLEL || angle > 180 - PARALLEL;

  for (const found of bySequence.values()) {
    // Other passes along this street: one per pass, its nearest frame.
    for (const run of passes(found, false)) {
      const [d0, c0] = nearest(run);
      if (c0.track === null) continue;
      const turn = angleDiff(c0.track, track);
      if (!parallel(turn)) continue;
      if (d0 <= 0.5 || Math.abs(d0 * Math.sin((bearing(p, c0.p) - track) * RAD)) <= LATERAL) {
        alternates.push({ to: c0.p, distance: d0, sameDirection: turn < 90 });
      }
    }

    for (const run of passes(found, true)) {
      const [d0, c0] = nearest(run);
      if (c0.track === null) continue;
      const turn = angleDiff(c0.track, track);

      if (parallel(turn)) {
        // A parallel pass can only carry on where our own sequence stops.
        for (const forward of [true, false]) {
          if (forward ? next : prev) continue;
          const axis = forward ? track : wrap360(track + 180);
          for (const [d, q] of run) {
            if (d < 1.5) continue;
            const b = bearing(p, q.p);
            const off = angleDiff(b, axis);
            if (off > 50) continue;
            const age = ageBetween(p, q.p);
            const sameSession = p.user !== undefined && q.p.user === p.user && age <= 900;
            let cost =
              Math.abs(d - hop) / hop +
              off / 50 +
              (sameSession ? 0 : 1.5) +
              0.5 * Math.min(1, age / DAY / 365) +
              (p.pano && !q.p.pano ? 0.75 : 0);
            // A flat photo that faces the other way.
            if (!q.p.pano && q.track !== null && angleDiff(q.track, axis) > 90) cost += FLIP_PENALTY;
            scored.push({ kind: 'continue', to: q.p, distance: d, bearing: b, cost });
          }
        }
        continue;
      }
      if (turn < CROSSING || turn > 180 - CROSSING) continue;

      // A crossing street.
      const theirs = clamp(c0.sp, 5, 12);
      const junction = Math.max(JUNCTION, JUNCTION_FACTOR * s, JUNCTION_FACTOR * clamp(c0.sp, 2, 15));
      if (run.length < MIN_RUN || !spans(run, MIN_SPAN, metric)) continue;
      const axis0 = c0.track;
      if (run.some((c) => c[1].track !== null && angleDiff(c[1].track, axis0) > 40)) continue;
      if (d0 > junction) {
        // The pass stops short of us. Take it only when its line runs through our position.
        if (d0 > Math.max(RAY, RAY_FACTOR * theirs)) continue;
        const off = Math.abs(d0 * Math.sin((bearing(p, c0.p) - axis0) * RAD));
        if (off > junction) continue;
      }
      for (const forward of [true, false]) {
        const axis = forward ? axis0 : wrap360(axis0 + 180);
        let best: NavLink<P> | null = null;
        for (const [d, q] of run) {
          if (d < 0.6 * theirs || d > 2.5 * theirs + junction) continue;
          const b = bearing(p, q.p);
          const off = angleDiff(b, axis);
          if (off > 60) continue;
          // A flat photo upstream of the junction looks back at us.
          if (!q.p.pano && !forward) continue;
          if (own.some((f) => distance(f.p, q.p) <= Math.max(OWN_ROUTE, 0.6 * s))) continue;
          const age = ageBetween(p, q.p);
          const cost =
            Math.abs(d - theirs) / theirs +
            off / 60 +
            (age < DAY ? 0 : 0.5) +
            0.5 * Math.min(1, age / DAY / 365) +
            (p.pano && !q.p.pano ? 0.75 : 0);
          if (!best || cost < best.cost || (cost === best.cost && compareIds(q.p.id, best.to.id) < 0)) {
            best = { kind: 'branch', to: q.p, distance: d, bearing: b, cost };
          }
        }
        if (best) scored.push(best);
      }
    }
  }

  scored.sort((a, b) => a.cost - b.cost || compareIds(a.to.id, b.to.id));
  for (const c of scored) {
    if (links.length >= MAX_LINKS) break;
    if (links.some((l) => angleDiff(c.bearing, l.bearing) < MIN_LINK_SEPARATION)) continue;
    links.push(c);
  }
  alternates.sort((a, b) => a.distance - b.distance || compareIds(a.to.id, b.to.id));
  return { links, alternates };
}

/** Seconds between two photos, without end when either time is unknown. */
function ageBetween(a: NavFrame, b: NavFrame): number {
  const age = Math.abs(a.t - b.t);
  return age >= 0 ? age : Infinity;
}

function spans<P extends NavFrame>(run: Near<P>[], metres: number, { distance }: Metric<P>): boolean {
  return run.some((a, i) => run.slice(i + 1).some((b) => distance(a[1].p, b[1].p) >= metres));
}

/** Wires up one sequence, given in order: neighbours, running index, local spacing and track. */
export function linkSequence<P extends NavFrame>(frames: readonly P[], metric: Metric<P>): NavNode<P>[] {
  const { distance, bearing } = metric;
  const list = frames.map((p): NavNode<P> => ({ p, prev: null, next: null, step: null, idx: 0, sp: 5, track: null }));
  const steps: number[] = [];
  let idx = 0;
  for (let k = 1; k < list.length; k++) {
    const n = list[k]!;
    const a = list[k - 1]!;
    const adjacent = n.p.ord - a.p.ord === 1;
    const d = distance(a.p, n.p);
    if (adjacent) {
      n.prev = a;
      a.next = n;
      a.step = d;
      steps.push(d);
    }
    n.idx = idx += adjacent && d <= GAP ? 1 : 1000;
  }
  const overall = steps.length ? median(steps) : 5;
  let from = 0;
  for (const n of list) {
    while (n.p.ord - list[from]!.p.ord > 5) from++;
    const local: number[] = [];
    for (let j = from; j < list.length && list[j]!.p.ord - n.p.ord <= 5; j++) {
      const { step } = list[j]!;
      if (step !== null && step < GAP) local.push(step);
    }
    n.sp = local.length ? median(local) : overall;

    // The direction between the first frames on either side that are at least 4 m away, unless they are too far
    // along the sequence or behind a gap.
    const [ahead = n, behind = n] = SIDES.map((side) => seek(n, side, GAP, 6, metric, (q) => distance(n.p, q.p) >= 4) ?? undefined);
    if (behind !== ahead) n.track = bearing(behind.p, ahead.p);
    else if (n.p.heading) [n.track, n.headed] = [wrap360(n.p.heading), true];
  }
  return list;
}

/** Links between photos on a plane that are all known from the start. */
export class NavIndex<P extends NavPoint = NavPoint> {
  private _nodes = new Map<NavId, NavNode<P>>();
  private _grid = new Grid<NavNode<P>>();

  constructor(points: Iterable<P>) {
    const sequences = new Map<string, Map<NavId, P>>();
    for (const p of points) {
      const frames = sequences.get(p.seq) ?? new Map<NavId, P>();
      sequences.set(p.seq, frames.set(p.id, p));
    }
    for (const frames of sequences.values()) {
      for (const n of linkSequence<P>([...frames.values()].sort((a, b) => a.ord - b.ord), PLANE)) {
        this._nodes.set(n.p.id, n);
        this._grid.add(n.p.x, n.p.y, n);
      }
    }
  }

  get size(): number {
    return this._nodes.size;
  }

  /** Direction of travel at a photo, or null when the sequence gives none. */
  track(id: NavId): number | null {
    return this._nodes.get(id)?.track ?? null;
  }

  /** Typical distance between the frames around a photo, in metres. */
  spacing(id: NavId): number {
    return clamp(this._nodes.get(id)?.sp ?? 5, 2, 15);
  }

  /** Links and alternates of one photo. Unknown ids give empty lists. */
  links(id: NavId): NavResult<P> {
    const n = this._nodes.get(id);
    if (!n) return { links: [], alternates: [] };
    const around = (radius: number): Near<P>[] =>
      this._grid
        .around(n.p.x, n.p.y, radius)
        .map((q): Near<P> => [PLANE.distance(n.p, q.p), q])
        .filter(([d, q]) => q !== n && d <= radius);
    return selectLinks<P>(n, PLANE, around);
  }
}
