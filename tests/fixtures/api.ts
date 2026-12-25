// Answers of the coming Mapilio API for the town of town.ts.
//
//   const answer = api('GET', apiPath.image(id), { include: 'links,alternates' });
//   answer.status, answer.headers, answer.body      the body is the document, not its text
//
// A request that cannot be served gets a problem document. apiWithdrawn, apiRateLimited and apiUnavailable build the
// answers that no request brings about.

import { NavIndex } from '../../src/nav/nav2.ts';
import type { NavAlternate, NavLink, NavPoint } from '../../src/nav/nav2.ts';
import { RAD, signedDiff, wrap360 } from '../../src/shared/angles.ts';
import { fromLocal, localFrame, metresBetween } from '../../src/shared/local.ts';
import { wholePicture } from './pictures.ts';
import { TOWN, closest, pointsInBox, pointsNear, streetPosition } from './town.ts';
import type { TownPoint, TownSequence, TownSequenceName } from './town.ts';

export const API_BASE = '/api/v1/imagery';

/** The one key the fixture knows. A request without a key is served as well. */
export const API_KEY = 'town-key-0001';

/** The identifier of the rule set behind `links` and `alternates`. */
export const API_ALGORITHM = 'nav-2';

export const apiPath = Object.freeze({
  images: `${API_BASE}/images`,
  image: (id: number): string => `${API_BASE}/images/${id}`,
  imageDetections: (id: number): string => `${API_BASE}/images/${id}/detections`,
  sequenceImages: (id: string): string => `${API_BASE}/sequences/${encodeURIComponent(id)}/images`,
  sequenceDetections: (id: string): string => `${API_BASE}/sequences/${encodeURIComponent(id)}/detections`,
});

/** The most days that an image lists other passes of. */
export const API_ALTERNATE_GROUPS = 30;

export type ApiQuery = URLSearchParams | Readonly<Record<string, string | number | undefined>>;

export interface ApiOptions {
  /** The cap on the days in `alternates`, at least 1. Default: API_ALTERNATE_GROUPS. */
  alternateGroups?: number;
}

export interface ApiAnswer<T = unknown> {
  status: number;
  /** Names in lower case. */
  headers: Readonly<Record<string, string>>;
  /** Null where the answer has no body: HEAD and OPTIONS. */
  body: T | null;
}

export interface ApiPosition {
  type: 'Point';
  coordinates: [lon: number, lat: number];
}

export type ApiProjection = 'equirectangular' | 'perspective';
export type ApiHeadingSource = 'track' | 'gps_course' | 'track_offset' | 'compass' | 'unknown';
export type ApiQuality = 'A' | 'B' | 'C' | 'D';

export interface ApiPose {
  /** Direction of travel. */
  bearing: number | null;
  heading_source: ApiHeadingSource;
  /** Azimuth of the image centre. */
  image_yaw: number | null;
  image_yaw_source: 'measured' | 'direct' | 'assumed' | null;
  mount_offset: number | null;
  pitch: number | null;
  roll: number | null;
  camera_height: number | null;
  camera_height_source: 'measured' | 'assumed' | null;
  quality: ApiQuality;
}

export interface ApiCamera {
  projection: ApiProjection | null;
  width: number;
  height: number;
  hfov: number | null;
  vfov: number | null;
  make: string | null;
  model: string | null;
}

export interface ApiLevel {
  z: number;
  width: number;
  height: number;
  cols: number;
  rows: number;
  tile_width: number;
  tile_height: number;
  /** A template with {format} and, where the level has more than one tile, {col} and {row}. */
  url: string;
}

export interface ApiPlaceholder {
  type: string;
  width: number;
  height: number;
  data: string;
}

export interface ApiManifest {
  version: string;
  formats: string[];
  placeholder: ApiPlaceholder | null;
  thumb: string;
  base: string;
  levels: ApiLevel[];
}

export interface ApiAttribution {
  contributor: { id: number; name: string | null };
  licence: { id: string; name: string; url: string } | null;
  source: { name: string; url: string; contributor: string; changes: string } | null;
}

export interface ApiPreview {
  thumb: string;
  base: string;
}

export interface ApiLink {
  type: 'next' | 'prev' | 'continue' | 'branch';
  id: number;
  /** Azimuth from this image to the target, not the target's direction of travel. */
  bearing: number;
  distance: number;
  geometry: ApiPosition;
  projection: ApiProjection | null;
  captured_at: string | null;
  preview: ApiPreview;
}

export interface ApiAlternate {
  id: number;
  captured_at: string | null;
  distance: number;
  direction: 'same' | 'opposite';
  geometry: ApiPosition;
  projection: ApiProjection | null;
  preview: ApiPreview;
}

export interface ApiAlternateGroup {
  date: string;
  images: ApiAlternate[];
}

export interface ApiDetection {
  key: string;
  object_id: number;
  class: string;
  score: number;
  confidence: number;
  /** x_min, y_min, x_max, y_max as fractions of the image. x_min is above x_max where a box crosses the seam. */
  box: [number, number, number, number];
  position: { lon: number; lat: number; quality: 'triangulated' | 'on_track' } | null;
}

export interface ApiImageDetections {
  image_id: number;
  size: [width: number, height: number];
  projection: ApiProjection | null;
  run: string;
  detections: ApiDetection[];
}

export interface ApiNode {
  id: number;
  sequence: { id: string; index: number; count: number };
  captured_at: string | null;
  captured_at_basis: 'utc' | 'local' | 'unknown';
  geometry: ApiPosition;
  pose: ApiPose;
  camera: ApiCamera;
  image: ApiManifest;
  attribution: ApiAttribution;
  detection_count: number | null;
  algorithm?: string;
  links?: ApiLink[];
  alternates?: ApiAlternateGroup[];
  alternates_has_more?: boolean;
  detections?: ApiImageDetections;
}

export interface ApiSequenceRow {
  id: number;
  index: number;
  captured_at: string | null;
  geometry: ApiPosition;
  bearing: number | null;
  image_yaw: number | null;
  pitch: number | null;
  roll: number | null;
  quality: ApiQuality;
  /** What fills {key} and {version} of the sequence's image templates. */
  image: { key: string; version: string };
  detection_count: number | null;
  /** Only where the frame's camera is not the one the page gives for the sequence. */
  camera?: ApiCamera;
}

export interface ApiSequencePage {
  sequence: {
    id: string;
    count: number;
    captured_at_basis: 'utc' | 'local' | 'unknown';
    camera: ApiCamera;
    pose: Pick<ApiPose, 'heading_source' | 'mount_offset' | 'camera_height' | 'camera_height_source'>;
    attribution: ApiAttribution;
    image_templates: ApiPreview;
  };
  images: ApiSequenceRow[];
}

export interface ApiSearchRow {
  id: number;
  sequence: { id: string; index: number };
  captured_at: string | null;
  geometry: ApiPosition;
  bearing: number | null;
  image_yaw: number | null;
  projection: ApiProjection | null;
  quality: ApiQuality;
  /** Metres from the centre. Only in a search by `near`. */
  distance?: number;
  preview: ApiPreview;
  detection_count: number | null;
}

export interface ApiSequenceDetections {
  sequence_id: string;
  run: string;
  images: Omit<ApiImageDetections, 'run'>[];
}

export interface ApiPagination {
  limit: number;
  has_more: boolean;
  next_cursor: string | null;
  prev_cursor?: string | null;
}

export interface ApiDocument<T> {
  data: T;
}

export interface ApiPage<T> {
  data: T;
  pagination: ApiPagination;
}

export interface ApiProblem {
  type: string;
  title: string;
  status: number;
  detail: string;
  message: string;
  errors?: { parameter: string; detail: string }[];
}

const PROBLEMS = 'https://api.example.invalid/problems/';
const FILES = 'https://images.example.invalid/p';

const DETECTION_PAGE = 250;
/** The longest side of a search box, degrees. */
const MAX_BOX = 0.02;
const BOX_SLACK = 1e-9;

const LICENCE = Object.freeze({
  id: 'CC-BY-SA-4.0',
  name: 'Creative Commons Attribution-ShareAlike 4.0 International',
  url: 'https://creativecommons.org/licenses/by-sa/4.0/',
});

const IMPORTED_FROM = Object.freeze({
  name: 'Sample Street Archive',
  url: 'https://archive.example.invalid/',
  contributor: 'sample-author',
  changes: 'resized, faces and number plates blurred',
});

interface Known {
  /** Camera height, metres. */
  height: number | null;
  utc: boolean;
  avif?: true;
  unprocessed?: true;
  imported?: true;
  nameless?: true;
  /** Degrees; `mountOffset` runs from the image centre to the direction of travel. */
  calibration?: { mountOffset: number; pitch: number; roll: number };
}

const KNOWN: Readonly<Record<TownSequenceName, Known>> = {
  'main-east': { height: 2, utc: true },
  'main-onward': { height: 2, utc: true },
  'main-west': { height: 2, utc: true },
  'main-again': { height: 2, utc: true },
  cross: { height: 2, utc: true },
  'cross-phone': { height: 1.25, utc: false },
  'cross-phone-wide': { height: 1.25, utc: false, nameless: true },
  lane: { height: 2, utc: true, unprocessed: true },
  walk: { height: 1.6, utc: true },
  rig: { height: 2.5, utc: true, avif: true, calibration: { mountOffset: -17.5, pitch: 2.4, roll: -1.8 } },
  'small-pano': { height: null, utc: false },
  'small-flat': { height: null, utc: false, imported: true },
  gallery: { height: 1.25, utc: false },
  single: { height: 1.25, utc: false },
};

type Box = [number, number, number, number];

interface Thing {
  seen: TownSequenceName;
  number: number;
  class: string;
  confidence: number;
  /** Metres along the main street and along the cross street. */
  at: readonly [alongMain: number, alongCross: number];
  place: 'on_track' | 'triangulated' | null;
}

const THINGS = {
  eastSign: { seen: 'main-east', number: 5101, class: 'detect-sample-sign-s1', confidence: 0.82, at: [6, -6], place: 'on_track' },
  eastGantry: { seen: 'main-east', number: 5102, class: 'detect-sample-gantry-s1', confidence: 0.91, at: [60, 0], place: 'on_track' },
  againGantry: { seen: 'main-again', number: 5201, class: 'detect-sample-gantry-s1', confidence: 0.77, at: [60, 0], place: 'on_track' },
  phoneSign: { seen: 'cross-phone', number: 5301, class: 'detect-sample-sign-s1', confidence: 0.86, at: [6, -6], place: 'triangulated' },
  phonePost: { seen: 'cross-phone', number: 5302, class: 'detect-sample-post-s1', confidence: 0.48, at: [-4, 44], place: null },
} satisfies Record<string, Thing>;

// Among them: a box across the seam of a panorama (x_min above x_max), one cut in two there, and one at the edge of a
// photo.
const SIGHTINGS: readonly [thing: keyof typeof THINGS, alongMain: number, alongCross: number, score: number, box: Box][] = [
  ['eastSign', -22, 1.75, 0.61, [0.452, 0.478, 0.463, 0.501]],
  ['eastGantry', -22, 1.75, 0.58, [0.488, 0.479, 0.512, 0.488]],
  ['eastSign', -12, 1.75, 0.93, [0.427, 0.469, 0.444, 0.502]],
  ['eastGantry', 48, 1.75, 0.97, [0.426, 0.37, 0.574, 0.415]],
  ['eastGantry', 63, 1.75, 0.88, [0.825, 0.17, 0.175, 0.235]],
  ['againGantry', 68, 1.4, 0.79, [0.8975, 0.322, 1, 0.369]],
  ['againGantry', 68, 1.4, 0.72, [0, 0.322, 0.1025, 0.369]],
  ['phoneSign', 1.75, 23, 0.84, [0.585, 0.402, 0.601, 0.448]],
  ['phoneSign', 1.75, 11, 0.9, [0.644, 0.365, 0.673, 0.442]],
  ['phonePost', 1.75, 50, 0.56, [0, 0.52, 0.07, 0.81]],
];

function hash(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
  return (h >>> 0).toString(16).padStart(8, '0');
}

function median(values: readonly number[]): number {
  const v = values.slice().sort((a, b) => a - b);
  const m = v.length >> 1;
  return v.length % 2 ? v[m]! : (v[m - 1]! + v[m]!) / 2;
}

/** One decimal. Adding zero keeps -0 out. */
const tenth = (v: number): number => Math.round(v * 10) / 10 + 0;
const azimuth = (v: number): number => tenth(wrap360(v)) % 360;
const round7 = (v: number): number => Number(v.toFixed(7));

function bearingOnSphere(from: readonly [lng: number, lat: number], to: readonly [lng: number, lat: number]): number {
  const half = Math.sin(((to[0] - from[0]) * RAD) / 2);
  const east = Math.sin((to[0] - from[0]) * RAD) * Math.cos(to[1] * RAD);
  const north = Math.sin((to[1] - from[1]) * RAD) + 2 * Math.sin(from[1] * RAD) * Math.cos(to[1] * RAD) * half * half;
  return wrap360(Math.atan2(east, north) / RAD);
}

/** Judged by how far the headings are off the steps of 2 to 150 m between frames; five steps are needed. */
function headingSource(frames: readonly TownPoint[]): ApiHeadingSource {
  const off: number[] = [];
  for (let i = 0; i + 1 < frames.length; i++) {
    const [a, b] = [frames[i]!, frames[i + 1]!];
    const step = metresBetween(a.lngLat, b.lngLat);
    const heading = a.properties.heading;
    if (step >= 2 && step <= 150 && heading > 0 && heading < 360) off.push(signedDiff(bearingOnSphere(a.lngLat, b.lngLat), heading));
  }
  if (off.length < 5) return 'unknown';
  const typical = median(off.map(Math.abs));
  if (typical <= 0.1) return 'track';
  const centre = median(off);
  if (Math.abs(centre) > 5 && median(off.map((d) => Math.abs(d - centre))) <= 0.5) return 'track_offset';
  return typical <= 10 ? 'gps_course' : 'compass';
}

function projectionOf(point: TownPoint): ApiProjection | null {
  if (point.width !== 2 * point.height) return 'perspective';
  return point.width >= 4000 ? 'equirectangular' : null;
}

function instant(stored: string): string {
  const [day = '', time = ''] = stored.split(' ');
  const [seconds = '', fraction = ''] = time.split('.');
  const millis = fraction.padEnd(3, '0').slice(0, 3);
  return `${day}T${seconds}${millis === '000' ? '' : `.${millis}`}Z`;
}

interface Pass {
  sequence: TownSequence;
  known: Known;
  /** The public frames in capture order: by time, then id. */
  frames: readonly TownPoint[];
  source: ApiHeadingSource;
  camera: ApiCamera;
  run: string;
}

interface Image {
  point: TownPoint;
  pass: Pass;
  capturedAt: string;
  /** `capturedAt` in milliseconds. */
  time: number;
  projection: ApiProjection | null;
  version: string;
  travel: number | null;
  yaw: number | null;
  yawSource: ApiPose['image_yaw_source'];
  quality: ApiQuality;
}

type TownNavPoint = NavPoint & { id: number };

const PASSES = new Map<string, Pass>();
const IMAGES = new Map<number, Image>();
const DETECTIONS = new Map<number, ApiDetection[]>();

const stops: TownNavPoint[] = [];
for (const sequence of TOWN.sequences) {
  const frames = sequence.points;
  const last = Math.max(...frames.map((p) => p.time));
  const run = `${new Date((Math.floor(last) + 36 * 3600) * 1000).toISOString().slice(0, 19)}Z`;
  PASSES.set(sequence.id, { sequence, known: KNOWN[sequence.name], frames, source: headingSource(frames), camera: usualCamera(frames), run });
  for (const p of frames) {
    stops.push({ id: p.id, seq: p.sequence, ord: p.order, x: p.x, y: p.y, t: p.time, pano: p.pano, user: p.properties.created_by_id });
  }
}
const NAV = new NavIndex(stops);

for (const pass of PASSES.values()) {
  const direct = pass.source === 'compass' || pass.source === 'track_offset';
  const mount = pass.known.calibration?.mountOffset;
  for (const point of pass.frames) {
    const heading = point.properties.heading;
    const recorded = heading < 360 && (heading > 0 || (heading === 0 && pass.source === 'track'));
    const projection = projectionOf(point);
    // The stored heading is the direction of travel, unless it is missing or an azimuth of the camera.
    const course = direct || !recorded ? NAV.track(point.id) : heading;
    const travel = course === null ? null : azimuth(course);
    let yaw: number | null = null;
    if (mount !== undefined) yaw = travel === null ? null : azimuth(travel - mount);
    else if (direct) yaw = recorded ? azimuth(heading) : null;
    else if (pass.source !== 'unknown') yaw = travel;
    const measured = mount !== undefined && yaw !== null;
    const forward = direct ? yaw !== null : pass.source !== 'unknown' && projection === 'perspective' && travel !== null;
    const capturedAt = instant(point.properties.capture_time);
    IMAGES.set(point.id, {
      point,
      pass,
      capturedAt,
      time: Date.parse(capturedAt),
      projection,
      version: hash(`pixels of ${point.id}`),
      travel,
      yaw,
      yawSource: yaw === null ? null : measured ? 'measured' : direct ? 'direct' : 'assumed',
      quality: measured ? 'B' : forward ? 'C' : 'D',
    });
  }
}

const NAMELESS = new Set([...PASSES.values()].filter((pass) => pass.known.nameless).map((pass) => pass.sequence.user));

{
  const frame = localFrame(TOWN.origin);
  for (const [name, alongMain, alongCross, score, box] of SIGHTINGS) {
    const thing: Thing = THINGS[name];
    const image = closest(thing.seen, ...streetPosition(alongMain, alongCross));
    const where = streetPosition(...thing.at);
    const place = thing.place === 'on_track' ? closest(thing.seen, ...where).lngLat : fromLocal(frame, ...where);
    const list = DETECTIONS.get(image.id) ?? [];
    DETECTIONS.set(image.id, list);
    list.push({
      key: hash(`${thing.seen} ${image.id} ${list.length}`),
      object_id: thing.number,
      class: thing.class,
      score,
      confidence: thing.confidence,
      box,
      position: thing.place && { lon: round7(place[0]), lat: round7(place[1]), quality: thing.place },
    });
  }
}

const position = (point: TownPoint): ApiPosition => ({ type: 'Point', coordinates: [point.lngLat[0], point.lngLat[1]] });
const files = (image: Image): string => `${FILES}/${image.point.id}/${image.version}`;
const preview = (image: Image): ApiPreview => ({ thumb: `${files(image)}/thumb.webp`, base: `${files(image)}/base.webp` });
const detectionCount = (image: Image): number => DETECTIONS.get(image.point.id)?.length ?? 0;
const basis = (pass: Pass): 'utc' | 'unknown' => (pass.known.utc ? 'utc' : 'unknown');

function pose(image: Image): ApiPose {
  const { known, source } = image.pass;
  return {
    bearing: image.travel,
    heading_source: source,
    image_yaw: image.yaw,
    image_yaw_source: image.yawSource,
    mount_offset: known.calibration?.mountOffset ?? null,
    pitch: known.calibration?.pitch ?? null,
    roll: known.calibration?.roll ?? null,
    camera_height: known.height,
    camera_height_source: known.height === null ? null : 'assumed',
    quality: image.quality,
  };
}

/** A stored field of view counts up to 120 degrees, and only for a flat image. */
function camera(point: TownPoint): ApiCamera {
  const projection = projectionOf(point);
  const fov = point.properties.fov;
  const text = (stored: string): string | null => (stored === '' || stored === 'none' ? null : stored);
  let angles: [number | null, number | null] = [null, null];
  if (projection === 'equirectangular') angles = [360, 180];
  else if (projection === 'perspective' && fov !== null && fov > 10 && fov <= 120) {
    angles = [fov, tenth((2 * Math.atan((Math.tan((fov * RAD) / 2) * point.height) / point.width)) / RAD)];
  }
  return {
    projection,
    width: point.width,
    height: point.height,
    hfov: angles[0],
    vfov: angles[1],
    make: text(point.properties.device_make),
    model: text(point.properties.device_model),
  };
}

function usualCamera(frames: readonly TownPoint[]): ApiCamera {
  const counted = new Map<string, { camera: ApiCamera; frames: number }>();
  for (const point of frames) {
    const made = camera(point);
    const entry = counted.get(JSON.stringify(made)) ?? { camera: made, frames: 0 };
    counted.set(JSON.stringify(made), entry);
    entry.frames++;
  }
  return [...counted.values()].reduce((usual, entry) => (entry.frames > usual.frames ? entry : usual)).camera;
}

/** A panorama has a base and the stored image in tiles, any other image a ladder of three widths. */
function levels(image: Image): ApiLevel[] {
  const { width, height } = image.point;
  const sizes: [width: number, height: number, cols: number, rows: number][] = [];
  if (image.projection === 'equirectangular') {
    const cols = width > 8192 ? 16 : 8;
    sizes.push([2048, 1024, 1, 1], [width, height, cols, cols / 2]);
  } else {
    const ladder = [1080, 2160].filter((w) => w < width).map((w): [number, number] => [w, Math.round((w * height) / width)]);
    for (const [w, h] of [...ladder, [width, height] as const]) {
      const cut = w > 2048 || h > 2048;
      sizes.push([w, h, cut ? Math.ceil(w / 1024) : 1, cut ? Math.ceil(h / 1024) : 1]);
    }
  }
  return sizes.map(([w, h, cols, rows], z) => ({
    z,
    width: w,
    height: h,
    cols,
    rows,
    tile_width: Math.ceil(w / cols),
    tile_height: Math.ceil(h / rows),
    url: z === 0 ? `${files(image)}/base.{format}` : `${files(image)}/${z}/${cols * rows > 1 ? '{col}_{row}' : '0_0'}.{format}`,
  }));
}

function manifest(image: Image): ApiManifest {
  const { known } = image.pass;
  let placeholder: ApiPlaceholder | null = null;
  if (!known.unprocessed) {
    const file = wholePicture(image.point, { rendition: 'placeholder', width: 64 });
    // The size is read from the header of the PNG.
    placeholder = { type: 'image/png', width: file.readUInt32BE(16), height: file.readUInt32BE(20), data: file.toString('base64') };
  }
  return {
    version: image.version,
    formats: known.avif ? ['webp', 'avif'] : ['webp'],
    placeholder,
    ...preview(image),
    levels: levels(image),
  };
}

function attribution(pass: Pass): ApiAttribution {
  const id = pass.sequence.user;
  return {
    contributor: { id, name: NAMELESS.has(id) ? null : `town-contributor-${id}` },
    licence: { ...LICENCE },
    source: pass.known.imported ? { ...IMPORTED_FROM } : null,
  };
}

function link(found: NavLink<TownNavPoint>): ApiLink {
  const target = IMAGES.get(found.to.id)!;
  return {
    type: found.kind,
    id: target.point.id,
    bearing: azimuth(found.bearing),
    distance: tenth(found.distance),
    geometry: position(target.point),
    projection: target.projection,
    captured_at: target.capturedAt,
    preview: preview(target),
  };
}

/** Other passes by capture day, newest day first; per day the nearest pass each way, the same way first. */
function alternateGroups(found: readonly NavAlternate<TownNavPoint>[]): ApiAlternateGroup[] {
  const days = new Map<string, { same?: ApiAlternate; opposite?: ApiAlternate }>();
  for (const alternate of found) {
    const target = IMAGES.get(alternate.to.id)!;
    const date = target.capturedAt.slice(0, 10);
    const day = days.get(date) ?? {};
    days.set(date, day);
    const direction = alternate.sameDirection ? 'same' : 'opposite';
    day[direction] ??= {
      id: target.point.id,
      captured_at: target.capturedAt,
      distance: tenth(alternate.distance),
      direction,
      geometry: position(target.point),
      projection: target.projection,
      preview: preview(target),
    };
  }
  return [...days]
    .sort((a, b) => (a[0] < b[0] ? 1 : -1))
    .map(([date, day]) => ({ date, images: [day.same, day.opposite].filter((found) => found !== undefined) }));
}

function imageDetections(image: Image): ApiImageDetections {
  return {
    image_id: image.point.id,
    size: [image.point.width, image.point.height],
    projection: image.projection,
    run: image.pass.run,
    detections: (DETECTIONS.get(image.point.id) ?? []).map((d) => ({ ...d, box: [...d.box], position: d.position && { ...d.position } })),
  };
}

function node(image: Image, include: ReadonlySet<string>, mostGroups: number): ApiNode {
  const { point, pass } = image;
  const out: ApiNode = {
    id: point.id,
    sequence: { id: point.sequence, index: point.frame, count: pass.frames.length },
    captured_at: image.capturedAt,
    captured_at_basis: basis(pass),
    geometry: position(point),
    pose: pose(image),
    camera: camera(point),
    image: manifest(image),
    attribution: attribution(pass),
    detection_count: detectionCount(image),
  };
  if (include.has('links') || include.has('alternates')) {
    const found = NAV.links(point.id);
    out.algorithm = API_ALGORITHM;
    if (include.has('links')) out.links = found.links.map(link);
    if (include.has('alternates')) {
      const groups = alternateGroups(found.alternates);
      out.alternates = groups.slice(0, mostGroups);
      out.alternates_has_more = groups.length > mostGroups;
    }
  }
  if (include.has('detections')) out.detections = imageDetections(image);
  return out;
}

function sequenceRow(image: Image): ApiSequenceRow {
  const { calibration } = image.pass.known;
  const own = camera(image.point);
  return {
    id: image.point.id,
    index: image.point.frame,
    captured_at: image.capturedAt,
    geometry: position(image.point),
    bearing: image.travel,
    image_yaw: image.yaw,
    pitch: calibration?.pitch ?? null,
    roll: calibration?.roll ?? null,
    quality: image.quality,
    image: { key: String(image.point.id), version: image.version },
    detection_count: detectionCount(image),
    ...(JSON.stringify(own) === JSON.stringify(image.pass.camera) ? {} : { camera: own }),
  };
}

function searchRow(image: Image, distance?: number): ApiSearchRow {
  return {
    id: image.point.id,
    sequence: { id: image.point.sequence, index: image.point.frame },
    captured_at: image.capturedAt,
    geometry: position(image.point),
    bearing: image.travel,
    image_yaw: image.yaw,
    projection: image.projection,
    quality: image.quality,
    ...(distance === undefined ? {} : { distance: tenth(distance) }),
    preview: preview(image),
    detection_count: detectionCount(image),
  };
}

class Problem extends Error {
  status: number;
  suffix: string;
  title: string;
  errors: { parameter: string; detail: string }[] | undefined;
  retryAfter: number | undefined;

  constructor(status: number, suffix: string, title: string, detail: string, errors?: Problem['errors'], retryAfter?: number) {
    super(detail);
    this.status = status;
    this.suffix = suffix;
    this.title = title;
    this.errors = errors;
    this.retryAfter = retryAfter;
  }
}

const invalid = (parameter: string, detail: string): Problem =>
  new Problem(422, 'invalid-parameter', 'Invalid parameter', `${parameter} ${detail}.`, [{ parameter, detail }]);
const notFound = (title: string, detail: string): Problem => new Problem(404, 'not-found', title, detail);

interface Made {
  status: number;
  headers: Record<string, string>;
  body: unknown;
}

const NODE_CACHE = 'public, max-age=60, stale-while-revalidate=300';
const DETECTION_CACHE = 'public, max-age=86400, stale-while-revalidate=604800';

function ok(body: unknown, run?: string): Made {
  const text = JSON.stringify(body);
  return {
    status: 200,
    headers: {
      'content-type': 'application/json',
      'cache-control': run === undefined ? NODE_CACHE : DETECTION_CACHE,
      etag: `"${run === undefined ? hash(text) : hash(`${run} ${text.length}`)}"`,
      vary: 'Accept-Encoding',
    },
    body,
  };
}

function refused(problem: Problem): Made {
  const body: ApiProblem = {
    type: PROBLEMS + problem.suffix,
    title: problem.title,
    status: problem.status,
    detail: problem.message,
    message: problem.title,
  };
  if (problem.errors) body.errors = problem.errors;
  const headers: Record<string, string> = { 'content-type': 'application/problem+json', vary: 'Accept-Encoding' };
  if (problem.status === 404 || problem.status === 410) headers['cache-control'] = 'public, max-age=60';
  if (problem.retryAfter !== undefined) {
    headers['cache-control'] = 'no-store';
    headers['retry-after'] = String(problem.retryAfter);
  }
  return { status: problem.status, headers, body };
}

const CORS: Readonly<Record<string, string>> = Object.freeze({
  'access-control-allow-origin': '*',
  'access-control-expose-headers': 'ETag, Retry-After, RateLimit, RateLimit-Policy, Deprecation, Sunset, X-Request-ID',
});

const sealed = <T>(made: Made, request: string, body: unknown): ApiAnswer<T> => ({
  status: made.status,
  headers: { ...made.headers, ...CORS, 'x-request-id': `town-${hash(request)}` },
  body: body as T | null,
});

const NUMBER = String.raw`-?\d+(?:\.\d+)?`;
const NEAR = new RegExp(`^(${NUMBER}),(${NUMBER})$`);
const BBOX = new RegExp(`^(${NUMBER}),(${NUMBER}),(${NUMBER}),(${NUMBER})$`);
const DAY = /^\d{4}-\d\d-\d\d$/;
const INSTANT = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?Z$/;

type Given = ReadonlyMap<string, string>;

function only(given: Given, names: readonly string[]): void {
  for (const name of given.keys()) {
    if (name !== 'key' && !names.includes(name)) throw invalid(name, 'is not a parameter of this request');
  }
}

function imageId(parameter: string, text: string, detail = 'must be a positive integer'): number {
  if (!/^[1-9]\d{0,15}$/.test(text) || !Number.isSafeInteger(Number(text))) throw invalid(parameter, detail);
  return Number(text);
}

function whole(given: Given, name: string, least: number, most: number, otherwise: number): number {
  const text = given.get(name);
  if (text === undefined) return otherwise;
  if (!/^\d+$/.test(text) || Number(text) < least || Number(text) > most) throw invalid(name, `must be between ${least} and ${most}`);
  return Number(text);
}

function included(given: Given, allowed: readonly string[]): Set<string> {
  const text = given.get('include');
  if (text === undefined) return new Set();
  const names = text.split(',');
  if (names.some((name) => !allowed.includes(name)) || new Set(names).size !== names.length) {
    throw invalid('include', `must be a list of ${allowed.join(', ')}, each at most once`);
  }
  return new Set(names);
}

/** A bound on capture time in milliseconds: a day, read as its start in UTC, or an instant with Z. */
function bound(given: Given, name: string): number | undefined {
  const text = given.get(name);
  if (text === undefined) return undefined;
  const time = DAY.test(text) ? Date.parse(`${text}T00:00:00Z`) : INSTANT.test(text) ? Date.parse(text) : Number.NaN;
  if (Number.isNaN(time)) throw invalid(name, 'must be a day as YYYY-MM-DD or a UTC instant with Z');
  return time;
}

const encode = (cursor: object): string => Buffer.from(JSON.stringify(cursor)).toString('base64url');

function decode(text: string): Record<string, unknown> {
  try {
    const value: unknown = JSON.parse(Buffer.from(text, 'base64url').toString());
    return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

const badCursor = (): Problem => invalid('cursor', 'is not a cursor of this listing');

function batch(given: Given): Made {
  only(given, ['ids', 'include']);
  const ids = given.get('ids')!.split(',');
  if (ids.length > 50) throw invalid('ids', 'must name at most 50 images');
  const include = included(given, ['links']);
  return ok({
    data: ids.map((text) => {
      const image = IMAGES.get(imageId('ids', text, 'must be positive integers with commas between them'));
      return image ? node(image, include, API_ALTERNATE_GROUPS) : null;
    }),
  });
}

function search(given: Given): Made {
  const near = given.get('near');
  const filters = ['projection', 'captured_after', 'captured_before', 'limit', 'cursor'];
  only(given, near === undefined ? ['bbox', ...filters] : ['near', 'radius', 'sort', ...filters]);

  let found: { image: Image; distance?: number }[];
  let asked: unknown[];
  if (near !== undefined) {
    const m = NEAR.exec(near);
    const [lon, lat] = [Number(m?.[1]), Number(m?.[2])];
    if (!m || Math.abs(lon) > 180 || Math.abs(lat) > 90) throw invalid('near', 'must be a longitude and a latitude, as lon,lat');
    const text = given.get('radius') ?? '50';
    const radius = Number(text);
    if (!/^\d+(\.\d+)?$/.test(text) || radius < 1 || radius > 200) throw invalid('radius', 'must be between 1 and 200');
    const sort = given.get('sort') ?? 'distance';
    if (sort !== 'distance' && sort !== 'newest') throw invalid('sort', 'must be distance or newest');
    found = pointsNear([lon, lat], radius).map((r) => ({ image: IMAGES.get(r.point.id)!, distance: r.distance }));
    if (sort === 'newest') found.sort((a, b) => b.image.time - a.image.time || b.image.point.id - a.image.point.id);
    asked = ['near', lon, lat, radius, sort];
  } else {
    const m = BBOX.exec(given.get('bbox')!);
    const [west, south, east, north] = [Number(m?.[1]), Number(m?.[2]), Number(m?.[3]), Number(m?.[4])];
    if (!m || Math.abs(west) > 180 || Math.abs(east) > 180 || Math.abs(south) > 90 || Math.abs(north) > 90) {
      throw invalid('bbox', 'must be four numbers, as west,south,east,north');
    }
    if (west > east || south > north) {
      throw invalid('bbox', 'must run from west to east and from south to north, and may not cross the antimeridian');
    }
    if (east - west > MAX_BOX + BOX_SLACK || north - south > MAX_BOX + BOX_SLACK) {
      const detail = `may span at most ${MAX_BOX} degrees on each side`;
      throw new Problem(422, 'area-too-large', 'Area too large', `bbox ${detail}.`, [{ parameter: 'bbox', detail }]);
    }
    found = pointsInBox(west, south, east, north).map((point) => ({ image: IMAGES.get(point.id)! }));
    asked = ['bbox', west, south, east, north];
  }

  const projection = given.get('projection');
  if (projection !== undefined && projection !== 'equirectangular' && projection !== 'perspective') {
    throw invalid('projection', 'must be equirectangular or perspective');
  }
  const after = bound(given, 'captured_after');
  const before = bound(given, 'captured_before');
  found = found.filter(({ image }) => {
    if (projection !== undefined && image.projection !== projection) return false;
    return (after === undefined || image.time >= after) && (before === undefined || image.time < before);
  });

  // A cursor names the last row of the page before and belongs to the search it came from.
  const limit = whole(given, 'limit', 1, 500, near === undefined ? 500 : 20);
  const query = hash(JSON.stringify([...asked, projection, after, before]));
  let start = 0;
  const cursor = given.get('cursor');
  if (cursor !== undefined) {
    const held = decode(cursor);
    const at = held['q'] === query ? found.findIndex((r) => r.image.point.id === held['i']) : -1;
    if (at < 0) throw badCursor();
    start = at + 1;
  }
  const page = found.slice(start, start + limit);
  const more = start + limit < found.length;
  return ok({
    data: page.map((r) => searchRow(r.image, r.distance)),
    pagination: { limit, has_more: more, next_cursor: more ? encode({ q: query, i: page[page.length - 1]!.image.point.id }) : null },
  });
}

/** Cursors of a sequence page say "after the frame with this index" or "before" it. */
function sequencePage(pass: Pass, given: Given): Made {
  only(given, ['limit', 'cursor', 'around']);
  const limit = whole(given, 'limit', 1, 1000, 500);
  const cursor = given.get('cursor');
  const around = given.get('around');
  if (cursor !== undefined && around !== undefined) throw invalid('around', 'cannot be combined with cursor');

  const rows = pass.frames;
  const name = hash(pass.sequence.id);
  let start = 0;
  let end = Math.min(rows.length, limit);
  if (around !== undefined) {
    const id = imageId('around', around);
    const at = rows.findIndex((p) => p.id === id);
    if (at < 0) throw invalid('around', 'must be a public image of this sequence');
    start = Math.max(0, at - Math.floor(limit / 2));
    end = Math.min(rows.length, at - Math.floor(limit / 2) + limit);
  } else if (cursor !== undefined) {
    const held = decode(cursor);
    const sides = ['after', 'before'].filter((side) => side in held);
    const forward = sides[0] === 'after';
    const at = rows.findIndex((p) => p.frame === held[sides[0] ?? '']);
    // A cursor is handed out only for a frame with rows on that side of it.
    if (held['s'] !== name || sides.length !== 1 || at < 0 || at === (forward ? rows.length - 1 : 0)) throw badCursor();
    if (forward) {
      start = at + 1;
      end = Math.min(rows.length, start + limit);
    } else {
      end = at;
      start = Math.max(0, end - limit);
    }
  }

  const more = end < rows.length;
  const page: ApiSequencePage = {
    sequence: {
      id: pass.sequence.id,
      count: rows.length,
      captured_at_basis: basis(pass),
      camera: { ...pass.camera },
      pose: {
        heading_source: pass.source,
        mount_offset: pass.known.calibration?.mountOffset ?? null,
        camera_height: pass.known.height,
        camera_height_source: pass.known.height === null ? null : 'assumed',
      },
      attribution: attribution(pass),
      image_templates: { thumb: `${FILES}/{key}/{version}/thumb.webp`, base: `${FILES}/{key}/{version}/base.webp` },
    },
    images: rows.slice(start, end).map((p) => sequenceRow(IMAGES.get(p.id)!)),
  };
  return ok({
    data: page,
    pagination: {
      limit,
      has_more: more,
      next_cursor: more ? encode({ s: name, after: rows[end - 1]!.frame }) : null,
      prev_cursor: start > 0 ? encode({ s: name, before: rows[start]!.frame }) : null,
    },
  });
}

function sequenceDetections(pass: Pass, given: Given): Made {
  only(given, ['cursor']);
  // All detections of a sequence fit into one answer, so no cursor can be right.
  if (given.has('cursor')) throw badCursor();
  const images = pass.frames
    .filter((p) => DETECTIONS.has(p.id))
    .slice(0, DETECTION_PAGE)
    .map((p) => imageDetections(IMAGES.get(p.id)!));
  const data: ApiSequenceDetections = {
    sequence_id: pass.sequence.id,
    run: pass.run,
    images: images.map(({ image_id, size, projection, detections }) => ({ image_id, size, projection, detections })),
  };
  return ok({ data, pagination: { limit: DETECTION_PAGE, has_more: false, next_cursor: null } }, pass.run);
}

function unescaped(segment: string): string {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

const IMAGE_ROUTE = new RegExp(`^${API_BASE}/images/([^/?#]+)(/detections)?$`);
const SEQUENCE_ROUTE = new RegExp(`^${API_BASE}/sequences/([^/?#]+)/(images|detections)$`);

function route(path: string, given: Given, mostGroups: number): Made {
  const one = IMAGE_ROUTE.exec(path);
  const many = SEQUENCE_ROUTE.exec(path);
  if (path !== apiPath.images && !one && !many) throw notFound('Not found', `No route of the imagery API matches ${path}.`);
  const key = given.get('key');
  if (key !== undefined && key !== API_KEY) throw new Problem(403, 'key-not-allowed', 'Key not allowed', 'The key is unknown or disabled.');

  if (one) {
    only(given, one[2] ? [] : ['include']);
    const id = imageId('id', one[1]!);
    const include = included(given, ['links', 'alternates', 'detections']);
    const image = IMAGES.get(id);
    if (!image) throw notFound('Image not found', `No public image has the id ${id}.`);
    return one[2] ? ok({ data: imageDetections(image) }, image.pass.run) : ok({ data: node(image, include, mostGroups) });
  }
  if (many) {
    const id = unescaped(many[1]!);
    const pass = PASSES.get(id);
    if (!pass) throw notFound('Sequence not found', `No public sequence has the id ${id}.`);
    return many[2] === 'images' ? sequencePage(pass, given) : sequenceDetections(pass, given);
  }
  const modes = ['ids', 'near', 'bbox'].filter((name) => given.has(name));
  if (modes.length !== 1) throw invalid(modes[1] ?? 'ids', 'is one of ids, near and bbox, of which a request gives exactly one');
  return modes[0] === 'ids' ? batch(given) : search(given);
}

function parameters(query: ApiQuery): [name: string, value: string][] {
  if (query instanceof URLSearchParams) return [...query];
  const entries: [string, string][] = [];
  for (const [name, value] of Object.entries(query)) {
    if (value !== undefined) entries.push([name, String(value)]);
  }
  return entries;
}

/** Throws for a method other than GET, HEAD and OPTIONS, and for an option that makes no sense. */
export function api<T = unknown>(method: string, path: string, query: ApiQuery = {}, options: ApiOptions = {}): ApiAnswer<T> {
  if (method !== 'GET' && method !== 'HEAD' && method !== 'OPTIONS') {
    throw new Error(`The API fixture answers GET, HEAD and OPTIONS only, not ${method} ${path}`);
  }
  const { alternateGroups = API_ALTERNATE_GROUPS } = options;
  if (!Number.isInteger(alternateGroups) || alternateGroups < 1) {
    throw new RangeError(`alternateGroups has to be a whole number of at least 1, not ${alternateGroups}`);
  }
  const entries = parameters(query);
  const request = `${path}?${new URLSearchParams(entries)}`;
  if (method === 'OPTIONS') {
    const preflight = { 'access-control-allow-methods': 'GET, HEAD, OPTIONS', 'access-control-max-age': '7200' };
    return sealed({ status: 204, headers: preflight, body: null }, request, null);
  }

  let made: Made;
  try {
    const given = new Map<string, string>();
    for (const [name, value] of entries) {
      if (given.has(name)) throw invalid(name, 'is given more than once');
      given.set(name, value);
    }
    made = route(path, given, alternateGroups);
  } catch (error) {
    if (!(error instanceof Problem)) throw error;
    made = refused(error);
  }
  return sealed(made, request, method === 'GET' ? made.body : null);
}

const unasked = (problem: Problem): ApiAnswer<ApiProblem> => {
  const made = refused(problem);
  return sealed(made, `${problem.suffix} ${problem.message}`, made.body);
};

export function apiWithdrawn(id: number): ApiAnswer<ApiProblem> {
  return unasked(new Problem(410, 'gone', 'Image withdrawn', `The image ${id} has been withdrawn.`));
}

/** `retryAfter` in seconds. */
export function apiRateLimited(retryAfter = 12): ApiAnswer<ApiProblem> {
  const detail = `The request quota for this key is used up. Retry after ${retryAfter} seconds.`;
  const answer = unasked(new Problem(429, 'rate-limited', 'Too many requests', detail, undefined, retryAfter));
  return { ...answer, headers: { ...answer.headers, 'ratelimit-policy': '"key";q=10000;w=60', ratelimit: `"key";a=0;w=${retryAfter}` } };
}

export function apiUnavailable(retryAfter = 5): ApiAnswer<ApiProblem> {
  const detail = `The service is not available at the moment. Retry after ${retryAfter} seconds.`;
  return unasked(new Problem(503, 'unavailable', 'Service unavailable', detail, undefined, retryAfter));
}
