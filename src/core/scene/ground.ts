// The arrows for the ways out of an image, and the circle under the pointer. An arrow with a distance lies on the
// road at its place. When that leaves the picture or gets under a control, the arrow stays behind at the edge of the
// room it has. An arrow without a distance stands on the pad: a ring at the bottom of the viewer that is drawn as if
// it lay on the ground in front of the camera. The pad takes over for all of them while none can be on the road.

import { angleDiff, clamp, lerpBearing, RAD, signedDiff } from '../../shared/angles.ts';
import type { Room } from '../../shared/room.ts';
import type { GroundCursor, GroundMarker, ScreenPoint, ViewState } from '../../types/index.ts';
import type { StageImage } from '../internal.ts';
import { groundDirection } from '../math/ground.ts';
import { apply, basis } from '../math/mat3.ts';
import { smooth } from '../math/projection.ts';
import { screenOf } from '../math/screen.ts';
import { rayAt, screenDensity } from '../math/view.ts';
import { strokes } from './items.ts';

/** The colours of a stage, and what else its style sheet decides. */
export interface Look {
  marker: string;
  branch: string;
  cursor: string;
  accent: string;
  focus: string;
  stroke: string;
  halo: string;
  fill: string;
  font: string;
  /** From the bottom edge to the centre of the pad, CSS px. */
  pad: number;
}

interface Box {
  x0: number;
  x1: number;
  y0: number;
  y1: number;
}

/** What is drawn of an arrow, in CSS px from its place. */
interface Outline {
  shape: ScreenPoint[];
  /** Goes around it while it has the focus. */
  ring: ScreenPoint[];
  box: Box;
}

export interface Mark extends Outline, ScreenPoint {
  marker: GroundMarker;
  pad: boolean;
  alpha: number;
  /** It answers to a press. */
  live: boolean;
}

/** Metres between the ground that the carrier hides and the tail of an arrow at its place. */
const GAP = 0.4;
/** An arrow keeps to its place in the resting view until its way is so many degrees off, or this part of the view. */
const SIDE = [30, 0.6] as const;
/** Width on the road, metres, as long as that is between these two on the screen, CSS px, and this part of the frame. */
const SPAN = 1.35;
const LEAST = 56;
const MOST = 98;
const PART = 0.19;
/** The outline of an arrow is no wider than this, whichever way it points: in a small frame, and in any other. */
const WIDEST = [48, 140] as const;
/** The nearer to the middle of the view the larger, by up to this part. */
const FIRST = 0.15;
/** No arrow lies flatter than this. Where the road does, the arrow is longer, as paint on a road is ... */
const FLAT = 0.51;
/** ... with the perspective of a length up to this part of its distance. */
const STRETCH = 0.33;
/** One that points aside lies less flat and is longer by a part: a chevron on its side is easily taken for a corner. */
const ASIDE = 0.6;
const KEEN = 0.25;
/** Degrees off the view up to which a way has an arrow on the road: to come in, and to stay. */
const AHEAD = [74, 78] as const;
/** An arrow makes room for the next one outwards fully up to here, and no more from there. */
const ROOM = [82, 92] as const;
/** Degrees below the horizon at which there is road for an arrow: to come in, and to stay. */
const DOWN = [1, 0.3] as const;
/** CSS px between two arrows. */
const CLEAR = 12;
/** CSS px beside the lower controls over which an arrow gets down to the lower edge. */
const SLOPE = 80;
/** Time an arrow takes to come and to go, ms. */
const FADE = 160;
/** Time after which road and pad change places, ms. */
const WAIT = 100;
/** An arrow answers to a field of at least so many CSS px. */
const FIELD = 44;
/** Other ways up to so many degrees apart are taken for the same one, which has turned. */
const SWING = 60;
/** Two arrows of the pad that are closer than this would stand on top of each other. */
const APART = 30;
/** The arrows of the pad are laid nearly as flat as its ring, so that those at the side keep a body. */
const TILT = 0.56;
/** They are this much shorter than the ones on the road. */
const SHORT = 0.8;
const PRIMARY = 1.3;

const EDGE = 'rgba(0, 0, 0, .5)';
/** The circle under the pointer: its radius in metres, and its least and most width and least depth in CSS px. */
const CURSOR = [0.6, 24, 88, 7] as const;

const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
const within = (v: number, low: number, high: number): number => (low > high ? (low + high) / 2 : clamp(v, low, high));
const ease = (t: number): number => smooth(clamp(t, 0, 1));
const isSmall = ({ width, height }: ViewState): boolean => width <= 400 && height <= 320;

/**
 * A chevron with round ends, as wide as 1, after the ring that goes around it: x across, y along the way, from the
 * middle.
 */
const DEPTH = 0.56;
const LINE = 0.22;
const LONG = DEPTH + LINE;
const RING = 41;
const POINTS = /* @__PURE__ */ (() => {
  const r = LINE / 2;
  const a = 0.5 - r;
  const low = r - LONG / 2;
  const n = Math.atan2(a, DEPTH);
  const arc = (x: number, y: number, radius: number, from: number, to: number, steps = 10): [number, number][] =>
    Array.from({ length: steps + 1 }, (_, i) => {
      const t = lerp(from, to, i / steps);
      return [x + Math.cos(t) * radius, y + Math.sin(t) * radius];
    });
  return [
    ...arc(0, -0.03, 0.7, 0, 2 * Math.PI, RING - 1),
    ...arc(0, low + DEPTH, r, Math.PI - n, n),
    ...arc(a, low, r, n, n - Math.PI),
    [0, low + DEPTH - (r * Math.hypot(a, DEPTH)) / a] as const,
    ...arc(-a, low, r, 2 * Math.PI - n, Math.PI - n),
  ];
})();

/** `most`: the width that it is not to exceed. */
function outline(put: (x: number, y: number) => ScreenPoint, most = Infinity): Outline {
  const all = POINTS.map(([x, y]) => put(x, y));
  const across = all.slice(RING).map(({ x }) => x);
  const k = Math.min(1, most / (Math.max(...across) - Math.min(...across)));
  const [ring, shape] = [all.slice(0, RING), all.slice(RING)].map((list) => list.map(({ x, y }) => ({ x: x * k, y: y * k }))) as [ScreenPoint[], ScreenPoint[]];
  const [x, y] = [shape.map((at) => at.x), shape.map((at) => at.y)];
  return { shape, ring, box: { x0: Math.min(...x), x1: Math.max(...x), y0: Math.min(...y), y1: Math.max(...y) } };
}

/** What a view shows of flat ground. */
interface Scene {
  view: ViewState;
  /** Of the camera, metres. */
  height: number;
  /** CSS px per radian. */
  focal: number;
  /** Where a place on the ground is on the screen, by its bearing and its distance. */
  at(bearing: number, distance: number, right?: number): ScreenPoint | null;
  /** On the screen, a line there across the way to it and one along the way, so many metres to either side. */
  cross(bearing: number, distance: number, metres: number): [acrossX: number, acrossY: number, alongX: number, alongY: number] | null;
  /** Direction through a point of the screen: its bearing in radians, and how far below the horizon it is. */
  through(x: number, y: number): [bearing: number, down: number];
  /** Metres to a place on the ground along the axis of the view. */
  depth(distance: number, turned?: number): number;
}

function sceneOf(view: ViewState, height: number): Scene {
  const project = screenOf(view);
  const turn = basis(view.bearing, view.pitch);
  const p = view.pitch * RAD;
  const at: Scene['at'] = (bearing, distance, right = 0) => {
    const [s, c] = [Math.sin(bearing), Math.cos(bearing)];
    return project(groundDirection(s * distance + c * right, c * distance - s * right, height));
  };
  return {
    view,
    height,
    focal: screenDensity(view),
    at,
    cross(bearing, distance, metres) {
      const [right, left, far, near] = [at(bearing, distance, metres), at(bearing, distance, -metres), at(bearing, distance + metres), at(bearing, distance - metres)];
      return right && left && far && near && [right.x - left.x, right.y - left.y, far.x - near.x, far.y - near.y];
    },
    through(x, y) {
      const to = apply(turn, rayAt(view, x, y));
      return [Math.atan2(to[0], to[2]), -Math.asin(to[1])];
    },
    depth: (distance, turned = 0) => distance * Math.cos(turned) * Math.cos(p) - height * Math.sin(p),
  };
}

const widest = (view: ViewState): number => WIDEST[+!isSmall(view)]!;

/** The width of an arrow so many metres away and so many degrees off the view, CSS px. Without a distance the most. */
function widthOf({ view, height, focal }: Scene, off = 0, distance = 0): number {
  const most = Math.min(clamp(PART * view.width, LEAST, MOST), widest(view) / (1 + FIRST));
  const wide = distance ? clamp((SPAN * focal) / Math.hypot(distance, height), Math.min(LEAST, most), most) : most;
  return wide * (1 + FIRST * ease(1 - Math.abs(off) / 50));
}

/**
 * An arrow on the road under a point of the screen, that points along a bearing. `lean`: how much faster than its way it
 * turns aside. `most`: how wide it may be. Null where the road behind it is out of sight.
 */
function lay(scene: Scene, { x, y }: ScreenPoint, bearing: number, off: number, lean: number, most: number): Outline | null {
  const { view, height } = scene;
  const [line, below] = scene.through(x, y);
  // Near the horizon the road has no end.
  const distance = height / Math.tan(Math.max(below, 1.5 * RAD));
  const e = 0.01 * distance;
  const cross = scene.cross(line, distance, e);
  if (!cross) return null;
  const [Rx, Ry, Ax, Ay] = cross.map((d) => d / (2 * e)) as typeof cross;
  const across = Math.hypot(Rx, Ry);
  const wide = widthOf(scene, off, distance);
  const flat = Math.hypot(Ax, Ay) / across;
  const longer = Math.max(1, FLAT / flat);
  // How much smaller things get to the right and away from the viewer, per width of the arrow.
  const metres = wide / across;
  const [turned, p] = [line - view.bearing * RAD, view.pitch * RAD];
  const depth = Math.max(scene.depth(distance, turned), e);
  const shrinks = (Math.cos(p) * metres) / depth;
  const [toRight, away] = [-Math.sin(turned) * shrinks, Math.cos(turned) * Math.cos(p) * Math.min(longer * metres, (STRETCH * distance) / LONG) / depth];
  // As the road has them there, a width to the right and one away. The more the arrow points aside the more the two are
  // straightened out, because a wide picture is skewed near its edges and bends a chevron out of shape.
  const aside = signedDiff(line / RAD, bearing) * RAD;
  const up = ease(Math.abs(aside) / (18 * RAD));
  const k = longer / across;
  const [rx, ry, ax, ay] = [lerp(Rx / across, 1, up), lerp(Ry / across, 0, up), lerp(Ax * k, 0, up), lerp(Ay * k, -Math.max(flat * longer, ASIDE), up)];
  // It points where a line along its way runs in the picture. On a road seen as flat as this one, that turns faster than
  // the way does.
  const turn = Math.atan2(lean * Math.sin(aside), Math.cos(aside));
  const [c, s] = [Math.cos(turn), Math.sin(turn)];
  return outline((px, py) => {
    const u = py * (1 + KEEN * up);
    const [r, a] = [px * c + u * s, u * c - px * s];
    const w = wide / (1 + toRight * r + away * a);
    return { x: (rx * r + ax * a) * w, y: (ry * r + ay * a) * w };
  }, most);
}

/** A flat photo that takes less than this part of the height of the frame is too small for arrows: to get them, and to keep them. */
const LOW = [0.5, 0.45] as const;

/** The part of the screen in which an arrow may lie, and how far down it may go between two places. */
interface Area extends Box {
  /** Height of the photo as a part of the frame. */
  part: number;
  floor(from: number, to: number): number;
}

/** `edges`: the corners of a flat photo, from the top left one clockwise. One that is behind the view limits nothing. */
function areaOf(view: ViewState, room: Room | null, edges: readonly (ScreenPoint | null)[] = []): Area {
  const { width, height } = view;
  const [side, base] = isSmall(view) ? [10, 14] : [16, 24];
  const { top, right, bottom, left, between = { left, right, bottom } } = room ?? { top: side, right: side, bottom: base, left: side };
  const area = {
    x0: left,
    x1: width - right,
    y0: top,
    y1: height - bottom,
    part: 1,
    floor: (from: number, to: number) => lerp(area.y1, Math.max(area.y1, low), ease(Math.min(from - between.left, width - between.right - to) / SLOPE)),
  };
  let low = height - between.bottom;
  edges.forEach((corner, i) => {
    if (!corner) return;
    const { x, y } = corner;
    if (i % 3) area.x1 = Math.min(area.x1, x - 4);
    else area.x0 = Math.max(area.x0, x + 4);
    if (i < 2) {
      area.y0 = Math.max(area.y0, y);
      // The farther of its sides, which does not get higher when the view turns.
      area.part = Math.min(area.part, ((edges[3 - i]?.y ?? Infinity) - y) / height);
    } else {
      low = Math.min(low, y - 4);
      area.y1 = Math.min(area.y1, low);
    }
  });
  return area;
}

/** How low a wide arrow in the middle of the frame may get. */
const floorOf = ({ view: { width } }: Scene, area: Area, wide: number): number => area.floor((width - wide) / 2, (width + wide) / 2);

/**
 * Metres to the middle of an arrow whose tail is just beyond the `hidden` metres, and not nearer than the ground that
 * this view shows with room to spare, also when it is turned aside a little.
 */
export function placeInView(view: ViewState, room: Room | null, height: number, hidden: number): number {
  const scene = sceneOf(view, height);
  const { width } = view;
  const ahead = view.bearing * RAD;
  const away = (y: number): number => height / Math.tan(Math.max(scene.through(width / 2, y)[1], 0.05));
  const half = Math.acos(rayAt(view, width, view.height / 2)[2]);
  const shown = away(floorOf(scene, areaOf(view, room), widthOf(scene)));
  let distance = Math.max(hidden + GAP, shown / Math.cos(Math.min(SIDE[0] * RAD, SIDE[1] * half)));
  const tail = scene.at(ahead, distance)!;
  for (let i = 0; i < 2; i++) {
    // Half as long as it lies there, and what the nearer half has more of the perspective.
    const flat = Math.max(FLAT, height / scene.depth(distance));
    distance = away(tail.y - (widthOf(scene, 0, distance) * flat * LONG) / 2 / (1 - STRETCH / 2));
  }
  return distance;
}

const headingOf = ({ marker, bearing }: Pick<Arrow, 'marker' | 'bearing'>): number => bearing + signedDiff(marker.bearing, marker.heading ?? marker.bearing);

/** An arrow of the pad. `pad`: from the lower edge to the centre. Where the controls reach under the pad it stands on them. */
function stand(view: ViewState, room: Room | null, pad: number, bearing: number, heading: number, big: boolean): Outline & ScreenPoint {
  const { width, height } = view;
  const [ring, size] = isSmall(view) ? [40, 25] : width < 600 ? [68, 34] : [72, 36.5];
  const { left = 0, right = 0 } = room?.between ?? {};
  const bottom = Math.max(pad, width / 2 - ring - size < Math.max(left, right) ? room!.bottom + ring / 2 : 0);
  const at = signedDiff(view.bearing, bearing) * RAD;
  const turn = signedDiff(view.bearing, heading) * RAD;
  const [c, s] = [Math.cos(turn), Math.sin(turn)].map((v) => v * size * (big ? PRIMARY : 1)) as [number, number];
  return {
    x: width / 2 + Math.sin(at) * ring,
    y: height - bottom - (Math.cos(at) * ring) / 2,
    ...outline((x, y) => ({ x: x * c + y * SHORT * s, y: (x * s - y * SHORT * c) * TILT })),
  };
}

/** An arrow, and where it is on its way to. */
interface Arrow {
  marker: GroundMarker;
  /** The way it showed is no more. */
  gone?: boolean;
  /** Bearing and distance of its place, those it set out from, and how much of the way between them it has made. */
  bearing: number;
  distance: number | undefined;
  from: [bearing: number, distance: number | undefined];
  part: number;
  /** Degrees by which the view has jumped since the marker was set. */
  turned: number;
  /** Degrees off the view. */
  off: number;
  /** It has a place on the road, and how much of it shows there. */
  on?: boolean;
  shown: number;
  /** How much of it is there for the others, and how much room they make for it. */
  counts: number;
  weight: number;
  /** Where it was drawn last there was no road left. */
  sky?: boolean;
  /** Where on the screen it is drawn, and what is drawn there. */
  spot?: ScreenPoint;
  drawn?: Outline;
}

export interface Ground {
  room: Room | null;
  /** Time in which the arrows turn over to other ways, ms. */
  pace: number;
  setMarkers(markers: readonly GroundMarker[]): void;
  /**
   * The view has jumped by so many degrees with another image. The arrows keep their place on the screen until the next
   * markers are set, and turn over from there.
   */
  turn(by: number): void;
  /**
   * Places the arrows for a frame. `held` is always shown: on the pad when it is not on the road. `edges`: the corners of
   * a flat photo.
   */
  place(view: ViewState, image: StageImage, look: Look, held: unknown, time: number, edges?: readonly (ScreenPoint | null)[]): Mark[];
  /** The next frame would be another one. */
  readonly moving: boolean;
  hit(x: number, y: number): GroundMarker | null;
}

export function createGround(): Ground {
  let arrows: Arrow[] = [];
  let marks: Mark[] = [];
  /** There is road in the picture. */
  let road = false;
  /** The arrows stand on the pad; undefined until the first frame of new ones. */
  let onPad: boolean | undefined;
  /** How much of the pad shows. */
  let share = 0;
  /** Since when road and pad should change places. */
  let since = 0;
  let moving = false;
  let last = -1;

  /** Puts an arrow at its place, or at the edge of the area. */
  function fit(arrow: Arrow, scene: Scene, area: Area, most: number, lowest: (x: number, y: number, box: Box) => number): void {
    const { off } = arrow;
    const distance = arrow.distance!;
    const place = scene.at((scene.view.bearing + clamp(off, -80, 80)) * RAD, distance);
    if (!place) return;
    let spot = { x: within(place.x, area.x0 + 40, area.x1 - 40), y: within(place.y, area.y0 + 20, area.y1 - 20) };
    const lean = clamp((FLAT * Math.hypot(distance, scene.height)) / scene.height, 1, 4);
    for (let i = 0; i < 4; i++) {
      const drawn = lay(scene, spot, headingOf(arrow), off, lean, most);
      if (!drawn) break;
      const { box } = (arrow.drawn = drawn);
      const x = within(place.x, area.x0 - box.x0, area.x1 - box.x1);
      spot = { x, y: within(place.y, area.y0 - box.y0, lowest(x, spot.y, box)) };
    }
    arrow.spot = spot;
  }

  return {
    room: null,
    pace: FADE,
    setMarkers(next) {
      const old = arrows.filter(({ gone }) => !gone);
      if (!old.length) onPad = undefined;
      const kept = new Map<GroundMarker, Arrow>();
      const free = new Set(old);
      const pairs = old.flatMap((arrow) => next.map((marker) => ({ arrow, marker, turn: angleDiff(arrow.bearing, marker.bearing) })));
      for (const { arrow, marker, turn } of pairs.sort((a, b) => a.turn - b.turn)) {
        if (turn > SWING || kept.has(marker) || !free.delete(arrow)) continue;
        const { bearing, distance = marker.distance, marker: former, turned } = arrow;
        if (turned || former.bearing !== marker.bearing || former.distance !== marker.distance) Object.assign(arrow, { from: [bearing, distance], part: 0, turned: 0 });
        arrow.marker = marker;
        kept.set(marker, arrow);
      }
      for (const arrow of free) arrow.gone = true;
      arrows = [
        ...next.map((marker): Arrow => {
          const { bearing, distance } = marker;
          return kept.get(marker) ?? { marker, bearing, distance, from: [bearing, distance], part: 1, turned: 0, off: 0, shown: 0, counts: 0, weight: 0 };
        }),
        ...arrows.filter(({ gone }) => gone),
      ];
    },
    turn(by) {
      if (Math.abs(by) > SWING) return;
      for (const arrow of arrows) {
        arrow.turned += by;
        arrow.bearing += by;
        arrow.from[0] += by;
      }
    },
    get moving() {
      return moving;
    },
    place(view, { cameraHeight, hiddenBelow }, look, held, time, edges) {
      // At once where there was nothing before.
      const step = last < 0 ? 1 : Math.min(time - last, 34) / FADE;
      last = time;
      const scene = sceneOf(view, cameraHeight);
      const { width, bearing: ahead } = view;
      const area = areaOf(view, this.room, edges);

      /** The nearest road one can see in a direction: how far down the screen it is. */
      const shore = (bearing: number): number => scene.at(bearing, (hiddenBelow && cameraHeight / Math.tan(hiddenBelow * RAD)) + GAP / 2)?.y ?? Infinity;
      const lowest = (x: number, y: number, { x0, x1, y0, y1 }: Box): number =>
        Math.max(area.y0 - y0, Math.min(area.floor(x + x0, x + x1), ...[x0, 0, x1].map((d) => shore(scene.through(x + d, y)[0]))) - y1);

      // None in a view above the horizon, nor in one of nothing but the carrier.
      const most = widthOf(scene);
      const high = most * LONG * FLAT;
      const low = floorOf(scene, area, most);
      road =
        area.part > LOW[+road]! &&
        area.x1 - area.x0 > FIELD &&
        low - area.y0 > high &&
        scene.through(width / 2, low - high / 2)[1] > DOWN[+road]! * RAD &&
        shore(ahead * RAD) > area.y0 + (road ? 0 : high / 2);

      moving = false;
      /** Moves a value on to 0 or 1. */
      const fade = (value: number, on: boolean): number => {
        const next = clamp(value + (on ? step : -step), 0, 1);
        moving ||= next !== +on;
        return next;
      };
      for (const arrow of arrows) {
        const { marker, gone, from } = arrow;
        if (arrow.part < 1) {
          arrow.part = Math.min(1, arrow.part + (step * FADE) / this.pace);
          moving ||= arrow.part < 1;
        }
        const part = smooth(arrow.part);
        if (!gone) {
          arrow.bearing = lerpBearing(from[0], marker.bearing + arrow.turned, part);
          arrow.distance = marker.distance && lerp(from[1]!, marker.distance, part);
        }
        arrow.off = signedDiff(ahead, arrow.bearing);
        arrow.on = !gone && !!arrow.distance && road && !arrow.sky && Math.abs(arrow.off) <= AHEAD[+!!arrow.on]!;
        arrow.shown = fade(arrow.shown, arrow.on);
        arrow.counts = fade(arrow.counts, !gone);
        // They begin to make room before the outer one comes into view, so nothing jumps when that one shows.
        arrow.weight = arrow.distance ? smooth(arrow.counts) * ease((ROOM[1] - Math.abs(arrow.off)) / (ROOM[1] - ROOM[0])) : 0;
      }

      const near = road ? arrows.filter(({ weight }) => weight).sort((a, b) => a.off - b.off) : [];
      // Where they do not all fit beside each other they get smaller.
      const each = (area.x1 - area.x0 + CLEAR) / near.reduce((sum, { weight }) => sum + weight, 0) - CLEAR;
      for (const arrow of near) fit(arrow, scene, area, Math.min(widest(view), each), lowest);
      // Without their widths and what is between them, they have their distance if none is on the wrong side of another.
      let end = 0;
      const row = near.flatMap((arrow) => {
        const { spot, drawn, weight } = arrow;
        if (!drawn) return [];
        const { x0, x1, y0, y1 } = drawn.box;
        const { x, y } = spot!;
        const start = end + weight * (CLEAR / 2 - x0);
        end += weight * (x1 - x0 + CLEAR);
        return { arrow, weight, start, free: x - start, top: y + y0, low: y + y1, to: 0 };
      });
      // Each goes halfway between where the ones on its left alone would push it and where those on its right would. They
      // push as far as they are level with it.
      for (const side of [1, -1]) {
        const pushed = new Map<(typeof row)[0], number>();
        for (const one of row) {
          const { free, top, low } = one;
          const x = side * Math.max(side * free, ...[...pushed].map(([other, x]) => side * lerp(free, x, other.weight * clamp((40 - Math.max(top - other.low, other.top - low)) / 36, 0, 1))));
          pushed.set(one, x);
          one.to += x / 2;
        }
        row.reverse();
      }
      for (const { arrow, start, to } of row) {
        const { box } = arrow.drawn!;
        const { y } = arrow.spot!;
        const x = within(clamp(to, area.x0 - CLEAR / 2, area.x1 + CLEAR / 2 - end) + start, area.x0 - box.x0, area.x1 - box.x1);
        arrow.spot = { x, y: Math.min(y, lowest(x, y, box)) };
      }
      // Looking up, the corners of the picture leave the road before its middle does.
      for (const { arrow } of row) {
        const sky = scene.through(arrow.spot!.x, arrow.spot!.y)[1] < DOWN[+!arrow.sky]! * RAD;
        moving ||= sky !== !!arrow.sky;
        arrow.sky = sky;
      }

      const wantsPad = !arrows.some(({ on }) => on);
      if (onPad === undefined) share = +(onPad = wantsPad);
      if (wantsPad === onPad) since = 0;
      else if (since && time - since >= WAIT) onPad = wantsPad;
      else since ||= time;
      moving ||= wantsPad !== onPad;
      share = fade(share, onPad);
      arrows = arrows.filter(({ gone, shown, counts }) => !gone || shown || counts);

      marks = [];
      for (const { marker, on, spot, drawn, shown } of arrows) {
        const alpha = smooth(shown) * (1 - share);
        if (alpha && drawn) marks.push({ marker, pad: false, alpha, live: !!on && !onPad, ...spot!, ...drawn });
      }
      const always = ({ marker, distance, on }: Arrow): boolean => distance === undefined || (marker === held && !on);
      const standing: Arrow[] = [];
      for (const arrow of [...arrows].sort((a, b) => +(b.marker === held) - +(a.marker === held))) {
        if ((share || always(arrow)) && !standing.some(({ bearing }) => angleDiff(bearing, arrow.bearing) < APART)) standing.push(arrow);
      }
      const first = Math.min(...standing.map(({ off }) => Math.abs(off)));
      for (const arrow of standing) {
        const { marker, bearing, off, counts, gone } = arrow;
        const shows = always(arrow);
        marks.push({ marker, pad: true, alpha: (shows ? 1 : share) * smooth(counts), live: !gone && (shows || onPad), ...stand(view, this.room, look.pad, bearing, headingOf(arrow), Math.abs(off) === first) });
      }
      return marks;
    },
    hit(x, y) {
      let best: GroundMarker | null = null;
      let least = 0.5;
      for (const mark of marks) {
        const { x0, x1, y0, y1 } = mark.box;
        const away = Math.max(Math.abs(x - mark.x - (x0 + x1) / 2) / Math.max(FIELD, x1 - x0 + 8), Math.abs(y - mark.y - (y0 + y1) / 2) / Math.max(FIELD, y1 - y0 + 8));
        // Where the fields of two arrows overlap, the nearer centre counts.
        if (mark.live && away <= least) [best, least] = [mark.marker, away];
      }
      return best;
    },
  };
}

type Line = readonly [width: number, color: string];

function trace(ctx: CanvasRenderingContext2D, { x, y }: ScreenPoint, points: ScreenPoint[]): void {
  ctx.beginPath();
  for (const point of points) ctx.lineTo(x + point.x, y + point.y);
  ctx.closePath();
}

/** `scale`: canvas pixels per CSS pixel. */
export function drawMark(ctx: CanvasRenderingContext2D, mark: Mark, look: Look, lit: boolean, scale: number): void {
  ctx.save();
  ctx.globalAlpha = mark.alpha;
  ctx.lineJoin = 'round';
  trace(ctx, mark, mark.shape);
  // The shadow keeps its size on the canvas, whatever the transform is.
  ctx.shadowColor = 'rgba(0, 0, 0, .4)';
  ctx.shadowBlur = 3 * scale;
  ctx.shadowOffsetY = scale;
  strokes(ctx, lit ? [3, '#fff'] : [2, EDGE]);
  ctx.shadowColor = 'transparent';
  ctx.fillStyle = lit ? look.accent : mark.marker.kind === 'branch' ? look.branch : look.marker;
  ctx.fill();
  ctx.restore();
}

/** The ring around an arrow that has the focus. */
export function drawFocus(ctx: CanvasRenderingContext2D, mark: Mark, lines: readonly Line[]): void {
  trace(ctx, mark, mark.ring);
  strokes(ctx, ...lines);
}

/** The circle under the pointer. Returns its place and its width, or null where there is no such ground. */
export function drawCursor(
  ctx: CanvasRenderingContext2D,
  view: ViewState,
  { ground, cameraHeight, hiddenBelow, isAssumed }: StageImage,
  { bearing, distance, state }: GroundCursor,
  color: string,
): (ScreenPoint & { wide: number }) | null {
  if (!ground || (!isAssumed && hiddenBelow && distance * Math.tan(hiddenBelow * RAD) < cameraHeight)) return null;
  const scene = sceneOf(view, cameraHeight);
  const [radius, least, most, deepest] = CURSOR;
  const b = bearing * RAD;
  const centre = scene.at(b, distance);
  const cross = scene.cross(b, distance, radius);
  if (!centre || !cross) return null;
  const [rx, ry, fx, fy] = cross;
  const [across, down] = [Math.hypot(rx, fx), Math.hypot(ry, fy)];
  const wide = clamp(across, least, most);
  const [kx, ky] = [wide / across / 2, Math.max(wide / across, deepest / down) / 2];
  const go = state === 'go';
  ctx.save();
  if (!go) ctx.globalAlpha = 0.45;
  ctx.save();
  ctx.transform(rx * kx, ry * ky, fx * kx, fy * ky, centre.x, centre.y);
  ctx.beginPath();
  ctx.arc(0, 0, 1, 0, 7);
  ctx.restore();
  if (go) {
    ctx.globalAlpha = 0.3;
    ctx.fillStyle = color;
    ctx.fill();
    ctx.globalAlpha = 1;
  }
  strokes(ctx, [4, 'rgba(0, 0, 0, .35)'], [2, color]);
  ctx.restore();
  return { ...centre, wide };
}
