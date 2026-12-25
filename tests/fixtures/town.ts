// An invented town for tests: a few streets, driven and walked a dozen times. It is built from formulas and a seeded
// generator, so it is the same on every run; tests/unit/fixtures/town.test.ts pins a digest of it.
//
// The main street runs at a bearing of 68 degrees, the cross street at 158 degrees, and they meet at the origin.
// `hidden` frames were left out later: old links still count them, see legacy.ts.

import { RAD, wrap360 } from '../../src/shared/angles.ts';
import { fromLocal, localFrame, metresBetween, toLocal } from '../../src/shared/local.ts';

export type TownSequenceName =
  | 'main-east'
  | 'main-onward'
  | 'main-west'
  | 'main-again'
  | 'cross'
  | 'cross-phone'
  | 'cross-phone-wide'
  | 'lane'
  | 'walk'
  | 'rig'
  | 'small-pano'
  | 'small-flat'
  | 'gallery'
  | 'single';

export interface MapPointProperties {
  device_model: string;
  heading: number;
  project_key?: string;
  fov: number | null;
  /** "WxH", or "nonexnone" where the size is unknown. */
  resolution: string;
  capture_address?: string;
  device_make: string;
  organization_key?: string;
  filename: string;
  sequence_uuid: string;
  uploaded_hash: string;
  created_by_id: number;
  id: number;
  /** "YYYY-MM-DD HH:MM:SS.f" with one to six fractional digits and no zone. */
  capture_time: string;
}

export interface TownPoint {
  id: number;
  /** Position in `TOWN.images`. Pictures carry it modulo CODE_PERIOD of pictures.ts. */
  index: number;
  sequence: string;
  lngLat: readonly [lng: number, lat: number];
  /** Metres east and north of `TOWN.origin`. */
  x: number;
  y: number;
  /** The size of the stored image, whatever `properties.resolution` says. */
  width: number;
  height: number;
  pano: boolean;
  /** `capture_time` read as UTC, in seconds since 1970. */
  time: number;
  /** Frame number as captured, starting at 0 and counting hidden frames. */
  frame: number;
  /** Rank among the public frames of the sequence by capture time, then id. -1 when hidden. */
  order: number;
  /** A frame that was left out later. */
  hidden: boolean;
  properties: MapPointProperties;
}

export interface TownSequence {
  name: TownSequenceName;
  id: string;
  /** The public frames ordered by capture time, then id. */
  points: readonly TownPoint[];
  /** In capture order. */
  hidden: readonly TownPoint[];
  width: number;
  height: number;
  pano: boolean;
  user: number;
  /** Metres between frames as planned. */
  step: number;
}

export interface Town {
  origin: readonly [lng: number, lat: number];
  /** Every captured frame, hidden ones included, by `index`. */
  images: readonly TownPoint[];
  /** The public frames, ordered by id. */
  points: readonly TownPoint[];
  sequences: readonly TownSequence[];
}

const ORIGIN: readonly [number, number] = [-29.9980548, 44.9977619];
const MAIN = 68;
const CROSS = 158;

/** The first sixteen characters are shared by every hash, so a prefix identifies nothing. */
const HASH_PREFIX = '0f0f0f0f0f0f0f0f';
const hash = (pattern: string, length: number): string => HASH_PREFIX + pattern.repeat((length - HASH_PREFIX.length) / pattern.length);
const uuid = (n: number): string => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const numbered = (n: number, digits: number): string => String(n).padStart(digits, '0');
const utc = (year: number, month: number, day: number, hour: number, minute: number, second: number): number =>
  Date.UTC(year, month - 1, day, hour, minute, second) / 1000;

/** A small seeded generator (mulberry32). */
function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

type XY = readonly [x: number, y: number];

const toward = (bearing: number): XY => [Math.sin(bearing * RAD), Math.cos(bearing * RAD)];

/** A position given in metres along the main street and along the cross street. */
function street(alongMain: number, alongCross: number): XY {
  const m = toward(MAIN);
  const c = toward(CROSS);
  return [alongMain * m[0] + alongCross * c[0], alongMain * m[1] + alongCross * c[1]];
}

type Leg = { line: number } | { turn: number; radius: number };

interface Path {
  length: number;
  at(distance: number): { x: number; y: number; bearing: number };
}

/** A path of straight legs and arcs. A positive turn is to the right. */
function path(start: XY, bearing: number, ...legs: Leg[]): Path {
  const pieces: { from: number; length: number; x: number; y: number; bearing: number; leg: Leg }[] = [];
  let [x, y] = start;
  let b = bearing;
  let from = 0;
  for (const leg of legs) {
    const length = 'line' in leg ? leg.line : Math.abs(leg.turn) * RAD * leg.radius;
    pieces.push({ from, length, x, y, bearing: b, leg });
    const end = along(x, y, b, leg, length);
    [x, y, b] = [end.x, end.y, end.bearing];
    from += length;
  }
  return {
    length: from,
    at(distance) {
      let piece = pieces[0]!;
      for (const p of pieces) if (distance >= p.from) piece = p;
      return along(piece.x, piece.y, piece.bearing, piece.leg, distance - piece.from);
    },
  };
}

function along(x: number, y: number, bearing: number, leg: Leg, distance: number): { x: number; y: number; bearing: number } {
  if ('line' in leg) {
    const d = toward(bearing);
    return { x: x + d[0] * distance, y: y + d[1] * distance, bearing };
  }
  const side = Math.sign(leg.turn);
  const turned = bearing + (side * distance) / leg.radius / RAD;
  const centre = toward(bearing + side * 90);
  const arm = toward(turned - side * 90);
  return { x: x + leg.radius * (centre[0] + arm[0]), y: y + leg.radius * (centre[1] + arm[1]), bearing: turned };
}

interface Odd {
  size?: readonly [width: number, height: number];
  fov?: null;
  resolution?: string;
}

interface Plan {
  name: TownSequenceName;
  id: string;
  user: number;
  firstId: number;
  seed: number;
  size: readonly [width: number, height: number];
  fov: number;
  make: string;
  model: string;
  address?: string;
  keys?: readonly [organization: string, project: string];
  hash: string;
  file(frame: number): string;
  /** Time of the first frame, or a number of seconds after the end of another sequence. */
  start: number | { after: TownSequenceName; seconds: number };
  /** Metres per second. */
  speed: number;
  step: number;
  frames: number;
  path: Path;
  /** `next` is the bearing to the next captured frame, `course` a noisy device course. */
  heading: 'next' | 'course' | 'zero';
  /** Frames with -1 for a heading. */
  noHeading?: readonly number[];
  /** Frames taken standing still, which end up hidden. */
  stop?: { at: number; frames: number; seconds: number };
  /** A frame far off the track, hidden as well. */
  glitch?: number;
  /** Pairs of frames whose ids are swapped. */
  swapped?: readonly (readonly [number, number])[];
  /** Microseconds from the start to a frame. */
  micros?: (frame: number) => number;
  odd?: Readonly<Record<number, Odd>>;
}

const FIRST_ID = 900_000_000;

/** File names that need escaping in a URL, by frame number. */
const GALLERY_FILES: Readonly<Record<number, string>> = {
  1: 'Town Gallery (2).jpg',
  2: 'town+gallery_0003.jpg',
  3: 'town_gallery.0004.jpg',
};

const PLANS: readonly Plan[] = [
  {
    name: 'main-east',
    id: uuid(1),
    user: 9001,
    firstId: FIRST_ID,
    seed: 100000,
    size: [7680, 3840],
    fov: 0,
    make: 'none',
    model: 'none',
    address: 'Main Street',
    hash: hash('01ab', 160),
    file: (n) => `town_main_east-${numbered(n + 1, 6)}.jpg`,
    start: utc(2025, 6, 14, 9, 12, 4),
    speed: 11,
    step: 5,
    frames: 69,
    path: path(street(-160, 1.75), MAIN, { line: 340 }),
    heading: 'next',
    stop: { at: 31, frames: 3, seconds: 2 },
  },
  {
    name: 'main-onward',
    id: uuid(2),
    user: 9001,
    firstId: FIRST_ID + 69,
    seed: 100069,
    size: [7680, 3840],
    fov: 0,
    make: 'none',
    model: 'none',
    address: 'Main Street',
    hash: hash('02ab', 160),
    file: (n) => `town_main_onward-${numbered(n + 1, 6)}.jpg`,
    start: { after: 'main-east', seconds: 2 },
    speed: 11,
    step: 5,
    frames: 22,
    path: path(street(167, 1.75), MAIN, { line: 60 }, { turn: 25, radius: 80 }, { line: 40 }),
    heading: 'next',
  },
  {
    name: 'main-west',
    id: uuid(3),
    user: 9002,
    firstId: FIRST_ID + 1000,
    seed: 101000,
    size: [5376, 2688],
    fov: 360,
    make: 'Examplecam',
    model: 'EX-360',
    hash: hash('03cd', 128),
    file: (n) => `town_main_west-${numbered(n + 1, 6)}.jpg`,
    start: utc(2025, 9, 2, 16, 45, 10),
    speed: 12.5,
    step: 5,
    frames: 64,
    path: path(street(158, -1.75), MAIN + 180, { line: 330 }),
    heading: 'next',
  },
  {
    name: 'main-again',
    id: uuid(4),
    user: 9001,
    firstId: FIRST_ID + 2000,
    seed: 102000,
    size: [7680, 3840],
    fov: 0,
    make: 'none',
    model: 'none',
    address: '',
    hash: hash('04ab', 160),
    file: (n) => `town_main_again-${numbered(n + 1, 6)}.jpg`,
    start: utc(2026, 4, 19, 11, 3, 27),
    speed: 10,
    step: 5.1,
    frames: 62,
    path: path(street(-150, 1.4), MAIN, { line: 330 }),
    heading: 'next',
  },
  {
    name: 'cross',
    id: uuid(5),
    user: 9001,
    firstId: FIRST_ID + 3000,
    seed: 103000,
    size: [5376, 2688],
    fov: 0,
    make: 'none',
    model: 'none',
    address: 'Cross Street',
    hash: hash('05ab', 160),
    file: (n) => `town_cross-${numbered(n + 1, 6)}.jpg`,
    start: utc(2025, 6, 14, 9, 31, 40),
    speed: 9,
    step: 5,
    frames: 43,
    path: path(street(-1.75, -100), CROSS, { line: 230 }),
    heading: 'next',
    glitch: 27,
  },
  {
    name: 'cross-phone',
    id: uuid(6),
    user: 9003,
    firstId: FIRST_ID + 4000,
    seed: 104000,
    size: [4000, 2256],
    fov: 76.4,
    make: 'Samplephone',
    model: 'SP-1',
    address: 'Cross Street',
    hash: hash('06ef', 96),
    file: (n) => `town_cross_phone_${numbered(n + 1, 4)}.jpeg`,
    start: utc(2024, 11, 9, 13, 20, 15),
    speed: 5,
    step: 6,
    frames: 26,
    path: path(street(1.75, 95), CROSS + 180, { line: 170 }),
    heading: 'course',
    swapped: [[6, 7], [15, 16]],
  },
  {
    name: 'cross-phone-wide',
    id: uuid(7),
    user: 9004,
    firstId: FIRST_ID + 5000,
    seed: 105000,
    size: [4032, 3024],
    fov: 151.2,
    make: 'Otherphone',
    model: 'OP 11',
    hash: hash('07ef', 96),
    file: (n) => `TOWN_PHONE_${numbered(n + 1, 4)}.JPG`,
    start: utc(2025, 1, 25, 8, 5, 40),
    speed: 5.5,
    step: 6.5,
    frames: 12,
    path: path(street(-1.6, 18), CROSS, { line: 90 }),
    heading: 'course',
    noHeading: [4, 5, 9],
  },
  {
    name: 'lane',
    id: uuid(8),
    user: 9001,
    firstId: FIRST_ID + 6000,
    seed: 106000,
    size: [7680, 3840],
    fov: 0,
    make: 'none',
    model: 'none',
    address: 'Main Street',
    hash: hash('08ab', 160),
    file: (n) => `town_lane-${numbered(n + 1, 6)}.jpg`,
    start: utc(2026, 4, 19, 11, 9, 2),
    speed: 6,
    step: 5,
    frames: 12,
    path: path(street(-84, -4), CROSS + 180, { line: 70 }),
    heading: 'next',
  },
  {
    name: 'walk',
    id: uuid(9),
    user: 9005,
    firstId: FIRST_ID + 7000,
    seed: 107000,
    size: [5760, 2880],
    fov: 360,
    make: 'none',
    model: 'none',
    address: '',
    hash: hash('09cd', 128),
    file: (n) => `town_walk-${numbered(n + 1, 6)}.jpg`,
    start: utc(2026, 2, 8, 10, 14, 0),
    speed: 1.4,
    step: 1.5,
    frames: 42,
    path: path(street(60, 9), CROSS, { turn: -60, radius: 60 }),
    heading: 'next',
    stop: { at: 18, frames: 2, seconds: 3 },
  },
  {
    name: 'rig',
    // Not a UUID, on purpose.
    id: 'TownRigs-0000-0000-0001-NotAUuid',
    user: 9006,
    firstId: FIRST_ID + 8000,
    seed: 108000,
    size: [8192, 4096],
    fov: 360,
    make: 'Rigworks',
    model: 'RW-6',
    address: 'Sample Town',
    keys: ['org0org0org0org0org0org0', 'project001'],
    hash: hash('0a12', 256),
    file: (n) => `town_rig_${numbered(n + 1, 8)}.jpg`,
    start: utc(2023, 7, 30, 7, 55, 12),
    speed: 7.8,
    step: 4,
    frames: 31,
    path: path(street(-70, 1.9), MAIN, { line: 64.25 }, { turn: 90, radius: 4 }, { line: 60 }),
    heading: 'next',
    micros: rigClock,
  },
  {
    name: 'small-pano',
    id: uuid(11),
    user: 9004,
    firstId: FIRST_ID + 9000,
    seed: 109000,
    size: [2880, 1440],
    fov: 360,
    make: 'Examplecam',
    model: 'EX-Mini',
    hash: hash('0bcd', 128),
    file: (n) => `town_small_pano_${numbered(n + 1, 4)}.jpg`,
    start: utc(2024, 5, 11, 15, 2, 33),
    speed: 1.6,
    step: 8,
    frames: 6,
    path: path(street(196, -6), MAIN, { line: 50 }),
    heading: 'zero',
  },
  {
    name: 'small-flat',
    id: uuid(12),
    user: 9007,
    firstId: FIRST_ID + 10000,
    seed: 110000,
    size: [1920, 960],
    fov: 0,
    make: 'Examplecam',
    model: 'EX-Dash',
    address: 'Main Street',
    hash: hash('0cab', 160),
    file: (n) => `town_small_flat_${numbered(n + 1, 4)}.jpg`,
    start: utc(2022, 10, 3, 12, 40, 0),
    speed: 8,
    step: 10,
    frames: 4,
    path: path(street(-150, -5.5), MAIN, { line: 40 }),
    heading: 'course',
  },
  {
    name: 'gallery',
    id: uuid(13),
    user: 9008,
    firstId: FIRST_ID + 11000,
    seed: 111000,
    size: [4000, 3000],
    fov: 69.4,
    make: 'Samplephone',
    model: 'SP-2',
    hash: hash('0def', 96),
    file: (n) => GALLERY_FILES[n] ?? `town_gallery_${numbered(n + 1, 4)}.jpg`,
    start: utc(2025, 8, 23, 17, 41, 9),
    speed: 1.2,
    step: 6,
    frames: 7,
    path: path(street(100, -105), MAIN, { line: 40 }),
    heading: 'course',
    odd: { 0: { fov: null }, 4: { resolution: 'nonexnone' }, 5: { size: [3000, 4000] } },
  },
  {
    name: 'single',
    id: uuid(14),
    user: 9009,
    firstId: FIRST_ID + 12000,
    seed: 112000,
    size: [4032, 3024],
    fov: 66.8,
    make: 'Otherphone',
    model: 'OP 9',
    hash: hash('0eef', 96),
    file: (n) => `town_single_${numbered(n + 1, 4)}.jpg`,
    start: utc(2024, 3, 17, 14, 26, 51),
    speed: 1,
    step: 1,
    frames: 1,
    path: path(street(196, 155), 301, { line: 1 }),
    heading: 'course',
  },
];

/** The stored text drops trailing zeros; the round values give every number of digits from none to six. */
function rigClock(frame: number): number {
  const round: Record<number, number> = { 5: 2_562_000, 9: 5_000_000, 13: 6_500_000, 17: 8_750_000 };
  return round[frame] ?? frame * 512_345;
}

/** The SDK's size rule: 2:1 and at least 4000 px wide is a panorama; smaller 2:1 only with fov 360. */
function isPano(width: number, height: number, fov: number | null): boolean {
  return width === 2 * height && (width >= 4000 || fov === 360);
}

function captureTime(micros: number): string {
  const whole = Math.floor(micros / 1e6);
  const fraction = String(micros - whole * 1e6).padStart(6, '0').replace(/0+$/, '') || '0';
  return `${new Date(whole * 1000).toISOString().slice(0, 19).replace('T', ' ')}.${fraction}`;
}

const round = (v: number, digits: number): number => Number(v.toFixed(digits));

/** Along a great circle, written so that steps of a few metres keep their digits. */
function bearingOnSphere(from: readonly [lng: number, lat: number], to: readonly [lng: number, lat: number]): number {
  const dLng = (to[0] - from[0]) * RAD;
  const dLat = (to[1] - from[1]) * RAD;
  const half = Math.sin(dLng / 2);
  const east = Math.sin(dLng) * Math.cos(to[1] * RAD);
  const north = Math.sin(dLat) + 2 * Math.sin(from[1] * RAD) * Math.cos(to[1] * RAD) * half * half;
  return wrap360(Math.atan2(east, north) / RAD);
}

function build(): Town {
  const frame = localFrame(ORIGIN);
  const images: TownPoint[] = [];
  const sequences: TownSequence[] = [];
  const lastTime = new Map<TownSequenceName, number>();

  for (const plan of PLANS) {
    const random = seeded(plan.seed);
    const start = typeof plan.start === 'number' ? plan.start : lastTime.get(plan.start.after)! + plan.start.seconds;
    const stop = plan.stop;

    const taken: { x: number; y: number; micros: number; bearing: number; hidden: boolean }[] = [];
    let distance = 0;
    let seconds = 0;
    for (let n = 0; n < plan.frames; n++) {
      const still = stop !== undefined && n >= stop.at && n < stop.at + stop.frames;
      if (still) seconds += stop.seconds;
      else if (n > 0) {
        const resumed = stop !== undefined && n === stop.at + stop.frames;
        const length = (resumed ? 0.4 : 1) * plan.step * (0.97 + 0.06 * random());
        distance += length;
        seconds += resumed ? stop.seconds + 1 : length / plan.speed;
      }
      const on = plan.path.at(distance);
      const across = toward(on.bearing + 90);
      const glitch = plan.glitch === n;
      const drift = still ? 1.2 : glitch ? 0 : Math.min(0.4, 0.08 * plan.step);
      const sideways = (random() - 0.5) * drift + (glitch ? 18 : 0);
      const forward = still ? (random() - 0.5) * drift : 0;
      const ahead = toward(on.bearing);
      taken.push({
        x: on.x + across[0] * sideways + ahead[0] * forward,
        y: on.y + across[1] * sideways + ahead[1] * forward,
        micros: plan.micros ? start * 1e6 + plan.micros(n) : Math.floor(start + seconds) * 1e6,
        bearing: on.bearing,
        hidden: still || glitch,
      });
    }
    lastTime.set(plan.name, taken[taken.length - 1]!.micros / 1e6);

    const ids = taken.map((_, n) => plan.firstId + n);
    for (const [a, b] of plan.swapped ?? []) [ids[a], ids[b]] = [ids[b]!, ids[a]!];

    const places = taken.map((t) => fromLocal(frame, t.x, t.y));

    const frames: TownPoint[] = taken.map((t, n) => {
      const lngLat = places[n]!.map((v) => round(v, 8)) as [number, number];
      const [x, y] = toLocal(frame, lngLat);
      // The last frame has no next one and repeats the bearing of the step that led to it.
      const to = Math.min(n + 1, taken.length - 1);
      let heading = 0;
      if (plan.noHeading?.includes(n)) heading = -1;
      else if (plan.heading === 'next' && to > 0) heading = round(bearingOnSphere(places[to - 1]!, places[to]!), 7) % 360;
      else if (plan.heading === 'course') heading = round(wrap360(t.bearing + (random() - 0.5) * 6), 4);

      const odd = plan.odd?.[n] ?? {};
      const [width, height] = odd.size ?? plan.size;
      const fov = odd.fov === undefined ? plan.fov : odd.fov;

      // The order of the keys is that of the tags in a tile.
      const properties: MapPointProperties = {
        device_model: plan.model,
        heading,
        ...(plan.keys ? { project_key: plan.keys[1] } : {}),
        fov,
        resolution: odd.resolution ?? `${width}x${height}`,
        ...(plan.address === undefined ? {} : { capture_address: plan.address }),
        device_make: plan.make,
        ...(plan.keys ? { organization_key: plan.keys[0] } : {}),
        filename: plan.file(n),
        sequence_uuid: plan.id,
        uploaded_hash: plan.hash,
        created_by_id: plan.user,
        id: ids[n]!,
        capture_time: captureTime(t.micros),
      };
      return {
        id: ids[n]!,
        index: images.length + n,
        sequence: plan.id,
        lngLat,
        x: round(x, 4),
        y: round(y, 4),
        width,
        height,
        pano: isPano(width, height, fov),
        time: t.micros / 1e6,
        frame: n,
        order: -1,
        hidden: t.hidden,
        properties,
      };
    });
    images.push(...frames);

    const points = frames.filter((p) => !p.hidden).sort((a, b) => a.time - b.time || a.id - b.id);
    points.forEach((p, order) => (p.order = order));
    sequences.push({
      name: plan.name,
      id: plan.id,
      points,
      hidden: frames.filter((p) => p.hidden),
      width: plan.size[0],
      height: plan.size[1],
      pano: isPano(...plan.size, plan.fov),
      user: plan.user,
      step: plan.step,
    });
  }

  const points = images.filter((p) => !p.hidden).sort((a, b) => a.id - b.id);
  return deepFreeze({ origin: ORIGIN, images, points, sequences });
}

function deepFreeze<T>(value: T): T {
  if (typeof value === 'object' && value !== null && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const inner of Object.values(value)) deepFreeze(inner);
  }
  return value;
}

/** Builds the town again, for the test that it is the same on every run. */
export const buildTown = build;

export const TOWN: Town = build();

const byId = new Map(TOWN.images.map((p) => [p.id, p]));
const bySequence = new Map(TOWN.sequences.map((s) => [s.id, s]));
const byName = new Map(TOWN.sequences.map((s) => [s.name, s]));
const byFile = new Map(TOWN.images.map((p) => [`${p.properties.uploaded_hash}/${p.properties.filename}`, p]));

/** Hidden frames are not found. */
export function pointById(id: number): TownPoint | undefined {
  const p = byId.get(id);
  return p && !p.hidden ? p : undefined;
}

/** Hidden frames included. */
export function imageById(id: number): TownPoint | undefined {
  return byId.get(id);
}

export function imageByFile(uploadedHash: string, filename: string): TownPoint | undefined {
  return byFile.get(`${uploadedHash}/${filename}`);
}

export function sequenceById(id: string): TownSequence | undefined {
  return bySequence.get(id);
}

export function sequence(name: TownSequenceName): TownSequence {
  return byName.get(name)!;
}

/** Public images inside a box of degrees, edges included, ordered by id. */
export function pointsInBox(west: number, south: number, east: number, north: number): TownPoint[] {
  return TOWN.points.filter((p) => p.lngLat[0] >= west && p.lngLat[0] <= east && p.lngLat[1] >= south && p.lngLat[1] <= north);
}

/** Public images within `radius` metres of a position, nearest first. */
export function pointsNear(lngLat: readonly [number, number], radius: number): { point: TownPoint; distance: number }[] {
  return TOWN.points
    .map((point) => ({ point, distance: metresBetween(lngLat, point.lngLat) }))
    .filter((r) => r.distance <= radius)
    .sort((a, b) => a.distance - b.distance || a.point.id - b.point.id);
}

/** The public frame of a sequence closest to a position given in metres from the origin. */
export function closest(name: TownSequenceName, x = 0, y = 0): TownPoint {
  let best = sequence(name).points[0]!;
  for (const p of sequence(name).points) if (Math.hypot(p.x - x, p.y - y) < Math.hypot(best.x - x, best.y - y)) best = p;
  return best;
}

export const streetPosition = street;
