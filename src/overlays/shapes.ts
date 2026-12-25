// How boxes, polygons and lines get onto the screen. The projection has a pole behind the camera and the image
// has a seam, so every shape takes the same way: its coordinates are made continuous, its edges are divided, the
// points become directions, what is too far from the view axis is cut off, and the rest is projected and drawn.

import { clamp, RAD, signedDiff } from '../shared/angles.ts';
import { attempt } from '../shared/attempt.ts';
import { apply, applyInverse, basis } from '../core/math/mat3.ts';
import type { Vec3 } from '../core/math/mat3.ts';
import { project } from '../core/math/projection.ts';
import { rayAt, viewLens } from '../core/math/view.ts';
import { dot, Overlay, SLACK, strokes, write } from '../core/scene/items.ts';
import type { AnyOptions, SceneHost } from '../core/scene/items.ts';
import type { DrawFrame, OverlayOptions, OverlayPath, OverlayPosition, OverlayStyle, PolygonConstructor, ScreenPoint, ViewState } from '../types/index.ts';

export type Space = OverlayPosition['space'];
type Towards = (position: OverlayPosition) => Vec3 | null;

export interface Shape {
  space: Space;
  /** Points of the lines that make up the shape. */
  rings: readonly (readonly (readonly number[])[])[];
  kind: 'dot' | 'line' | 'area';
  /** Edges run along great circles, not along the lines of the image. */
  geodesic?: boolean;
  /** Tells the shapes of a layer apart. */
  key?: string;
  label?: string | null;
  detail: unknown;
  style?: OverlayStyle;
  icon?: CanvasImageSource | null;
  /** Shapes of equal size are labelled in this order, the highest first. */
  score?: number;
}

/** Edges are divided into steps of this many degrees. */
const STEP = 2;
/** What is outside the picture by more than this, in degrees, is cut off. */
const MARGIN = 10;
/** Below this size on screen a shape is a dot, and below the other an icon where there is one. */
const DOT = 10;
const ICON = 32;
/** Shapes drawn in full while the view moves. The rest are dots. */
const FULL = 60;

const position = (space: Space, [a, b, c]: readonly number[]): OverlayPosition =>
  space === 'image'
    ? { space, u: a!, v: b! }
    : space === 'sphere'
      ? { space, yaw: a!, pitch: b! }
      : { space, lngLat: [a!, b!], alt: c };

const unit = (v: Vec3): Vec3 => {
  const n = Math.hypot(...v) || 1;
  return [v[0] / n, v[1] / n, v[2] / n];
};

/** Not Math.min(...values): a path can have more points than a call takes arguments. */
function span(values: readonly number[]): [low: number, high: number] {
  let [low, high] = [Infinity, -Infinity];
  for (const value of values) {
    if (value < low) low = value;
    if (value > high) high = value;
  }
  return [low, high];
}

/** Reads data that comes from outside. What cannot be read is reported once, here, and left out. */
export const readEach = <T, R>(list: readonly T[], read: (one: T, index: number) => R[]): R[] =>
  list.flatMap((one, i) => attempt(() => read(one, i), []));

/** The first numbers of a list; throws when one of them is missing. */
export function numbers(list: readonly number[], count: number): number[] {
  const some = list.slice(0, count);
  if (some.length < count || !some.every(Number.isFinite)) throw new TypeError(`Not a place: ${list}`);
  return some;
}

const mix = (a: readonly number[], b: readonly number[], t: number): number[] => a.map((from, i) => from + ((b[i] ?? from) - from) * t);

/** The way round after which the first coordinate is the same place again; Infinity where there is none. */
export function period(space: Space, towards: Towards): number {
  if (space === 'sphere') return 360;
  if (space === 'geo') return Infinity;
  // A panorama is one whose left edge and right edge look the same way.
  const [left, right] = [0, 1].map((u) => towards({ space: 'image', u, v: 0.5 }));
  return left && right && Math.hypot(left[0] - right[0], left[1] - right[1], left[2] - right[2]) < 1e-6 ? 1 : Infinity;
}

/** Takes the short way from each point to the next, across the seam if need be. */
export function unwrap(points: readonly (readonly number[])[], round: number): number[][] {
  let last: number | undefined;
  return points.map(([a, ...rest]) => {
    last = last === undefined || round === Infinity ? a! : a! - Math.round((a! - last) / round) * round;
    return [last, ...rest];
  });
}

/** The directions along a line. */
export function divide(space: Space, points: readonly (readonly number[])[], geodesic: boolean, towards: Towards): (Vec3 | null)[] {
  const out: (Vec3 | null)[] = [];
  points.forEach((to, i) => {
    const from = points[i - 1];
    const end = towards(position(space, to));
    if (from) {
      const start = out[out.length - 1];
      if (geodesic || space === 'geo') {
        if (start && end) {
          const [a, b] = [unit(start), unit(end)];
          const angle = Math.acos(clamp(a[0] * b[0] + a[1] * b[1] + a[2] * b[2], -1, 1));
          const steps = Math.ceil(angle / RAD / STEP);
          for (let j = 1; j < steps; j++) {
            const [p, q] = [Math.sin(angle * (1 - j / steps)), Math.sin((angle * j) / steps)];
            out.push([a[0] * p + b[0] * q, a[1] * p + b[1] * q, a[2] * p + b[2] * q]);
          }
        }
      } else {
        const [across, down] = space === 'image' ? [360, 180] : [1, 1];
        const steps = Math.ceil(Math.max(Math.abs(to[0]! - from[0]!) * across, Math.abs(to[1]! - from[1]!) * down) / STEP - 1e-9);
        for (let j = 1; j < steps; j++) out.push(towards(position(space, mix(from, to, j / steps))));
      }
    }
    out.push(end);
  });
  return out;
}

/** Where directions of the world are on the screen, and which of them are near enough to the view axis to be drawn. */
export interface Eye {
  (world: Vec3): Vec3;
  /** Least cosine of the angle to the view axis. */
  limit: number;
  put(ray: Vec3): ScreenPoint;
  /** The direction of the world at a point of the screen. */
  at(point: ScreenPoint): Vec3;
}

export function eyeOf(view: ViewState): Eye {
  const shape = viewLens(view);
  const turn = basis(view.bearing, view.pitch);
  const corner = Math.acos(rayAt(view, 0, 0)[2]) + MARGIN * RAD;
  const eye = ((world) => unit(applyInverse(turn, world))) as Eye;
  eye.limit = Math.cos(Math.min(corner, Math.acos(-shape.planet) - 2 * RAD));
  eye.put = (ray) => {
    const [x, y] = project(shape, ray)!;
    return { x: ((x + 1) / 2) * view.width, y: ((1 - y) / 2) * view.height };
  };
  eye.at = ({ x, y }) => apply(turn, rayAt(view, x, y));
  return eye;
}

/**
 * How often a closed line goes around a direction, counted against the clock as seen from within. An area on the
 * screen can be cut, but around the camera it is always closed.
 */
export function turnsAround(line: readonly (Vec3 | null)[], [x, y, z]: Vec3): number {
  const flat = Math.hypot(x, z);
  const [right, front] = flat > 1e-6 ? [z / flat, -x / flat] : [1, 0];
  let turned = 0;
  let last: number | undefined;
  for (const v of line) {
    if (!v) continue;
    const angle = Math.atan2(v[0] * y * front + v[1] * (z * right - x * front) - v[2] * y * right, v[0] * right + v[2] * front) / RAD;
    if (last !== undefined) turned += signedDiff(last, angle);
    last = angle;
  }
  return Math.round(turned / 360);
}

/** The parts of a line that can be drawn. The line is whole when nothing was cut off. */
export function clip(line: readonly (Vec3 | null)[], eye: Eye): { pieces: ScreenPoint[][]; whole: boolean } {
  const pieces: ScreenPoint[][] = [];
  let whole = true;
  let piece: ScreenPoint[] | null = null;
  let last: Vec3 | null = null;
  /** Where the edge between a visible and a hidden direction is cut. */
  const cut = (seen: Vec3, hidden: Vec3): ScreenPoint => {
    for (let i = 0; i < 16; i++) {
      const middle = unit(mix(seen, hidden, 0.5) as Vec3);
      if (middle[2] >= eye.limit) seen = middle;
      else hidden = middle;
    }
    return eye.put(seen);
  };
  for (const world of line) {
    const ray = world && eye(world);
    if (ray && ray[2] >= eye.limit) {
      if (!piece) {
        pieces.push((piece = []));
        if (last) piece.push(cut(ray, last));
      }
      piece.push(eye.put(ray));
    } else {
      if (piece && ray) piece.push(cut(last!, ray));
      piece = null;
      whole = false;
    }
    last = ray;
  }
  return { pieces, whole };
}

/** Distance from a point to the drawn lines; 0 inside a closed one. */
export function distanceTo({ x, y }: ScreenPoint, lines: readonly (readonly ScreenPoint[])[], closed: boolean): number {
  let least = Infinity;
  let within = false;
  for (const line of lines) {
    line.forEach((b, i) => {
      const a = line[i - 1] ?? b;
      const [dx, dy] = [b.x - a.x, b.y - a.y];
      const t = clamp(((x - a.x) * dx + (y - a.y) * dy) / (dx * dx + dy * dy || 1), 0, 1);
      least = Math.min(least, Math.hypot(a.x + dx * t - x, a.y + dy * t - y));
      if (a.y > y !== b.y > y && x < (dx * (y - a.y)) / dy + a.x) within = !within;
    });
  }
  return closed && within ? 0 : least;
}

/** Metres from the camera along the ground. */
export type Flat = readonly [east: number, north: number];

/** The part of the way from `a` to `b` that is within a distance of the origin, as two fractions; null when none is. */
export function within([ax, ay]: Flat, [bx, by]: Flat, distance: number): [from: number, to: number] | null {
  const [dx, dy] = [bx - ax, by - ay];
  const length = dx * dx + dy * dy || 1e-12;
  const middle = -(ax * dx + ay * dy) / length;
  const half = middle * middle - (ax * ax + ay * ay - distance * distance) / length;
  if (half < 0) return null;
  const [from, to] = [middle - Math.sqrt(half), middle + Math.sqrt(half)].map((t) => clamp(t, 0, 1)) as [number, number];
  return from < to ? [from, to] : null;
}

type Rect = readonly [x: number, y: number, width: number, height: number];

const overlap = (a: Rect, b: Rect): boolean => a[0] < b[0] + b[2] && b[0] < a[0] + a[2] && a[1] < b[1] + b[3] && b[1] < a[1] + a[3];

/**
 * Finds room for things on the screen, first come, first served. Returns for each the one that is in its way, or
 * itself where there is room. What found room joins `taken`.
 */
export function declutter<T extends { rect: Rect }>(things: readonly T[], taken: T[]): T[] {
  return things.map((thing) => {
    const other = taken.find(({ rect }) => overlap(rect, thing.rect));
    if (!other) taken.push(thing);
    return other ?? thing;
  });
}

/** What the shapes of one frame share, whichever overlay they belong to. */
interface Sheet {
  frame: DrawFrame;
  eye: Eye;
  round: number;
  /** Places that a label must leave free. */
  taken: { rect: Rect }[];
  /** Distances of the shapes from the centre of the view, and the farthest that is drawn in full. */
  seen: number[];
  reach: number;
  full: number;
}

const sheets = new WeakMap<CanvasRenderingContext2D, Sheet>();

function sheetOf(ctx: CanvasRenderingContext2D, frame: DrawFrame, towards: Towards): Sheet {
  let sheet = sheets.get(ctx);
  if (sheet?.frame !== frame) {
    // Which shapes are the nearest is known from the frame before: they come one by one, from several overlays.
    const reach = sheet?.seen.sort((a, b) => a - b)[FULL - 1] ?? Infinity;
    sheet = { frame, eye: eyeOf(frame.view), round: period('image', towards), taken: [], seen: [], reach, full: 0 };
    sheets.set(ctx, sheet);
  }
  return sheet;
}

interface Drawn {
  shape: Shape;
  rect: Rect;
  area: number;
  /** The lines on screen; none for a dot or an icon. */
  pieces: ScreenPoint[][];
  whole: boolean;
  /** For an area that was cut: whether a point of the screen is inside. */
  covers?: (point: ScreenPoint) => boolean;
  /** Dots and icons that had no room beside this one. */
  more: number;
}

const middleOf = ([x, y, width, height]: Rect): ScreenPoint => ({ x: x + width / 2, y: y + height / 2 });

const around = ({ x, y }: ScreenPoint, half: number): Rect => [x - half, y - half, 2 * half, 2 * half];

export abstract class ShapeOverlay<Options extends AnyOptions> extends Overlay<Options> {
  /** Key of the shape that stands out. */
  protected lit: string | null = null;
  private _shapes: readonly Shape[] = [];
  private _drawn: Drawn[] = [];
  /** What had no room, and what is drawn in its place. */
  private _behind = new Map<Shape, Drawn>();

  private _told = false;

  /** The shapes for this frame; empty when none of them fits it. */
  protected abstract shapes(frame: DrawFrame): readonly Shape[];

  /** Asks a function of the page about a shape. What it throws is told once and counts as no answer: the others are drawn. */
  protected ask<A, R>(answer: (about: A) => R, about: A): R | undefined {
    try {
      return answer(about);
    } catch (error) {
      if (!this._told) console.error(error);
      this._told = true;
      return undefined;
    }
  }

  override attach(host: SceneHost | null): void {
    super.attach(host);
    if (!host) this._shapes = this._drawn = [];
  }

  draw(ctx: CanvasRenderingContext2D, frame: DrawFrame): void {
    const towards = this.host?.towards as Towards | undefined;
    this._shapes = towards ? this.shapes(frame) : [];
    this._drawn = [];
    if (!this._shapes.length) return;
    const sheet = sheetOf(ctx, frame, towards!);
    const all = this._shapes.flatMap((shape) => this._place(shape, sheet, towards!) ?? []);
    const colors = { stroke: ctx.strokeStyle as string, halo: ctx.shadowColor, fill: ctx.fillStyle as string };
    const weight = ({ shape, area }: Drawn): number => (shape.score ?? 1) * area;
    all.sort((a, b) => this._rank(b.shape) - this._rank(a.shape) || weight(b) - weight(a));

    // Dots and icons make room for each other, unless the view moves and there will be another frame soon. Only
    // those of one overlay do: what gives way is counted, and another overlay may have been painted by now.
    this._behind.clear();
    const small = frame.moving ? [] : all.filter(({ pieces }) => !pieces.length);
    const room: Drawn[] = [];
    declutter(small, room).forEach((other, i) => {
      if (other === small[i]) return;
      this._behind.set(small[i]!.shape, other);
      other.more++;
    });
    sheet.taken.push(...room);
    this._drawn = all.filter(({ shape }) => !this._behind.has(shape));
    // The most important ones on top.
    for (const one of [...this._drawn].reverse()) this._paint(ctx, one, colors, frame.moving);
    if (!frame.moving) for (const one of this._drawn) this._name(ctx, one, colors, sheet, frame.view);
  }

  override hitTest(point: ScreenPoint): unknown | null {
    let best: Drawn | null = null;
    for (const one of this.clickable ? this._drawn : []) {
      const { pieces, whole, covers, shape, rect, area } = one;
      const away = !pieces.length
        ? Math.hypot(point.x - middleOf(rect).x, point.y - middleOf(rect).y) - rect[2] / 2
        : covers?.(point)
          ? 0
          : distanceTo(point, pieces, whole && shape.kind === 'area');
      if (away <= SLACK && (!best || area < best.area)) best = one;
    }
    this.area = best?.area ?? 0;
    return best ? (best.shape.detail ?? undefined) : null;
  }

  override mirror(): ReturnType<Overlay['mirror']> {
    const own = super.mirror();
    if (!own || !this._shapes.length) return null;
    if (this._shapes[0]!.key === undefined) return own;
    return { ...own, items: this._shapes.map(({ key, label }) => ({ key: key!, label: label || own.label })) };
  }

  override locate(key?: string): ReturnType<Overlay['locate']> {
    const shape = this._shapes.find((one) => one.key === key);
    const drawn = this._drawn.find((one) => one.shape === shape) ?? this._behind.get(shape!);
    return shape ? { detail: shape.detail, box: drawn?.rect ?? null } : null;
  }

  reveal(key?: string): boolean {
    const shape = this._shapes.find((one) => one.key === key);
    if (shape) this.face(this._centre(shape, period(shape.space, this.host!.towards!)));
    return !!shape;
  }

  /** What is selected goes before what is hovered, and both stand out from the rest. */
  private _rank({ key, detail }: Shape): number {
    if (key !== undefined && key === this.lit) return 2;
    return this.hovered && this.hovered.detail === detail ? 1 : 0;
  }

  private _centre({ space, rings }: Shape, round: number): OverlayPosition {
    const points = unwrap(rings[0]!, round);
    return position(
      space,
      points[0]!.map((_, i) => {
        const [low, high] = span(points.map((point) => point[i] ?? 0));
        return (low + high) / 2;
      }),
    );
  }

  private _place(shape: Shape, sheet: Sheet, towards: Towards): Drawn | null {
    const { eye, frame, seen } = sheet;
    const { width, height } = frame.view;
    const { space, rings, kind, icon } = shape;
    const round = space === 'image' ? sheet.round : period(space, towards);
    const world = towards(this._centre(shape, round));
    const ray = world && eye(world);
    const centre = ray && ray[2] >= eye.limit ? eye.put(ray) : null;
    const away = centre ? Math.hypot(centre.x - width / 2, centre.y - height / 2) : Infinity;
    if (centre) seen.push(away);
    const asDot = (half = (shape.style?.radius ?? 6) - 1): Drawn | null =>
      centre && { shape, rect: around(centre, half), area: 4 * half * half, pieces: [], whole: true, more: 0 };
    if (kind === 'dot') return asDot();
    if (frame.moving && (away > sheet.reach || sheet.full >= FULL)) return asDot(3);

    let whole = true;
    const pieces: ScreenPoint[][] = [];
    const ways: [way: (Vec3 | null)[], side: number][] = [];
    for (const ring of rings) {
      const line = unwrap(kind === 'area' ? [...ring, ring[0]!] : ring, round);
      const way = divide(space, line, !!shape.geodesic, towards);
      const part = clip(way, eye);
      pieces.push(...part.pieces);
      whole &&= part.whole;
      // The sign of twice the size of the ring is its way round. In the image the second number counts downwards.
      const size = line.reduce((sum, [x, y], i) => sum + (i && line[i - 1]![0]! * y! - x! * line[i - 1]![1]!), 0);
      ways.push([way, space === 'image' ? -size : size]);
    }
    // Areas on the ground are left out: they can go around the camera, and then all of the road would be theirs.
    const covers: Drawn['covers'] =
      whole || kind !== 'area' || space === 'geo'
        ? undefined
        : (point) => ways.reduce((inside, [way, side]) => inside !== turnsAround(way, eye.at(point)) * side > 0, false);
    const points = pieces.flat();
    let [left, right] = span(points.map(({ x }) => x));
    let [top, bottom] = span(points.map(({ y }) => y));
    if (left > width || top > height || right < 0 || bottom < 0) {
      // None of its lines is in the picture, but all of the picture may be in it.
      if (!covers?.({ x: width / 2, y: height / 2 })) return null;
      [left, top, right, bottom] = [0, 0, width, height];
      pieces.push([]);
    }
    sheet.full++;
    const size = Math.max(right - left, bottom - top);
    if (kind === 'area' && whole) {
      if (size < DOT) return asDot(3);
      if (size < ICON && icon) return asDot(12);
    }
    return { shape, rect: [left, top, right - left, bottom - top], area: kind === 'line' ? size : (right - left) * (bottom - top), pieces, whole, covers, more: 0 };
  }

  private _paint(ctx: CanvasRenderingContext2D, { shape, rect, pieces, whole }: Drawn, colors: Required<Pick<OverlayStyle, 'stroke' | 'halo' | 'fill'>>, moving: boolean): void {
    const { style = {}, icon } = shape;
    const { stroke = colors.stroke, halo = colors.halo, fill = colors.fill, strokeWidth = 2 } = style;
    const loud = this._rank(shape) > 0;
    if (!pieces.length) {
      if (icon && rect[2] > 20) ctx.drawImage(icon, ...rect);
      else dot(ctx, middleOf(rect), rect[2] / 2 + (loud ? 2 : 0), stroke, moving ? undefined : halo);
      return;
    }
    ctx.beginPath();
    for (const piece of pieces) {
      piece.forEach(({ x, y }, i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
      if (whole && shape.kind === 'area') ctx.closePath();
    }
    if (whole && shape.kind === 'area') {
      ctx.fillStyle = fill;
      ctx.fill('evenodd');
    }
    ctx.lineJoin = 'round';
    const line = strokeWidth + (loud ? 2 : 0);
    if (moving) strokes(ctx, [line, stroke]);
    else strokes(ctx, [line + 2.5, halo], [line, stroke]);
  }

  /** Writes the label where there is room for it, and how many are behind a dot or an icon. */
  private _name(ctx: CanvasRenderingContext2D, { shape, rect, pieces, more }: Drawn, colors: { stroke: string; halo: string }, sheet: Sheet, view: ViewState): void {
    const { style: { stroke = colors.stroke, halo = colors.halo } = {}, label, icon } = shape;
    const [x, y, width, height] = rect;
    if (more) write(ctx, `+${more}`, x + width + 2, y, stroke, halo);
    else if (label && !(icon && !pieces.length)) {
      const long = ctx.measureText(label).width;
      const beside = shape.kind === 'dot';
      const at = {
        x: clamp(beside ? x + width + 6 : x, 4, Math.max(4, view.width - long - 4)),
        y: beside ? y + height / 2 : clamp(y - 10, 10, view.height - 10),
      };
      const thing = { rect: [at.x, at.y - 8, long, 16] as const };
      if (declutter([thing], sheet.taken)[0] === thing) write(ctx, label, at.x, at.y, stroke, halo);
    }
  }
}

/** The outline of a box. Its long edges are divided, or the way across the image could be taken for the shorter one. */
export function boxRing([u0, v0, u1, v1]: readonly [number, number, number, number]): number[][] {
  const width = u1 - u0 + (u0 > u1 ? 1 : 0);
  const across = [0, 1, 2, 3].map((i) => u0 + (width * i) / 3);
  return [...across.map((u) => [u, v0]), ...across.reverse().map((u) => [u, v1])];
}

/** An overlay that is one shape. */
export abstract class SingleShape<Options extends OverlayOptions> extends ShapeOverlay<Options> {
  protected abstract shape(options: Options): Pick<Shape, 'space' | 'rings' | 'kind' | 'geodesic'>;

  protected shapes(frame: DrawFrame): readonly Shape[] {
    const { options } = this;
    const shape = this.shape(options);
    const { label, style, data: detail } = options;
    return this.fits(frame, shape.space) && shape.rings[0]!.length ? [{ ...shape, label, style, detail }] : [];
  }
}

type PathOptions = ConstructorParameters<PolygonConstructor>[0];

/** The common part of polygons and lines. */
export abstract class PathOverlay extends SingleShape<PathOptions> {
  protected abstract readonly kind: Shape['kind'];

  setPath(path: OverlayPath): this {
    return this.change({ path });
  }

  protected shape({ path, edges }: PathOptions): Pick<Shape, 'space' | 'rings' | 'kind' | 'geodesic'> {
    const { space, points } = path;
    return { space, rings: [points as number[][]], kind: this.kind, geodesic: edges ? edges === 'geodesic' : space !== 'image' };
  }
}
