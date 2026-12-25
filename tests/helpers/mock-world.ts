// The images the mock viewer moves between: the town or a part of it, all there at once and without a request.
//
//   townWorld({ sequences: ['lane'] })          a dead end with nothing around it
//   mockProvider(world)                         the same images behind the provider interface
//
// `new World({ images: MOCK_IMAGE_HOST })` answers the image URLs behind a page.

import { legacyFrames } from '../fixtures/legacy.ts';
import { LINE_LAYER, LINE_MIN_ZOOM, POINT_LAYER, POINT_MIN_ZOOM, TILE_ZOOM } from '../fixtures/tiles.ts';
import { TOWN, sequence } from '../fixtures/town.ts';
import type { TownPoint, TownSequenceName } from '../fixtures/town.ts';
import { NavIndex } from '../../src/nav/nav2.ts';
import type { NavPoint } from '../../src/nav/nav2.ts';
import { viewerError } from '../../src/shared/errors.ts';
import { metresBetween } from '../../src/shared/local.ts';
import type {
  Alternate,
  AlternateDay,
  Alternates,
  CameraModel,
  ImageId,
  ImageryProvider,
  ImageSource,
  ImageStub,
  LngLat,
  MapilioRecord,
  NavLink,
  ProviderNode,
  SequenceFrames,
} from '../../src/types/index.ts';

export const MOCK_IMAGE_HOST = 'https://images.example.invalid';
export const MOCK_TILE_HOST = 'https://geo.example.invalid';

/** Every answer is a copy, so a caller may change what it gets. Unknown ids give null. */
export interface MockWorld {
  readonly ids: readonly ImageId[];
  node(id: ImageId): ProviderNode | null;
  links(id: ImageId): NavLink[] | null;
  alternates(id: ImageId): Alternates | null;
  passes(id: ImageId): Alternate[] | null;
  sequence(sequenceId: string): SequenceFrames | null;
  near(lngLat: LngLat, radius: number): ImageStub[];
  nearest(lngLat: LngLat, radius?: number, prefer?: 'best' | 'nearest'): ImageId | null;
  /** The image an old link means. `legacyIndex` counts from 1. */
  legacy(sequenceId: string, legacyIndex: number): ImageId | null;
}

export interface TownWorldOptions {
  /** Default: all of them. */
  sequences?: readonly TownSequenceName[];
  imageHost?: string;
  amend?: (node: ProviderNode) => ProviderNode;
}

const MOST_DAYS = 30;
const MOST_ITEMS = 10;

interface Place extends NavPoint {
  id: number;
  point: TownPoint;
}

export function townWorld(options: TownWorldOptions = {}): MockWorld {
  const { imageHost = MOCK_IMAGE_HOST, amend = (node) => node } = options;
  const sequences = options.sequences?.map(sequence) ?? TOWN.sequences;
  const places = sequences.flatMap((s) => s.points.map(placeOf)).sort((a, b) => a.id - b.id);
  const byId = new Map(places.map((place) => [String(place.id), place]));
  const index = new NavIndex(places);

  const near = (lngLat: LngLat, radius: number): { point: TownPoint; distance: number }[] =>
    places
      .map(({ point }) => ({ point, distance: metresBetween(lngLat, point.lngLat) }))
      .filter((hit) => hit.distance <= radius)
      .sort((a, b) => a.distance - b.distance || a.point.id - b.point.id);

  const passes = (id: ImageId): Alternate[] | null => {
    const place = byId.get(id);
    if (!place) return null;
    return index.links(place.id).alternates.map(({ to, distance, sameDirection }) => {
      const { id: imageId, capturedAt, projection, sequenceId } = stubOf(to.point);
      return { imageId, capturedAt, distance, sameDirection, projection, sequenceId };
    });
  };

  return {
    ids: places.map((place) => String(place.id)),
    passes,
    node(id) {
      const place = byId.get(id);
      return place ? amend(nodeOf(place.point, index.track(place.id), imageHost)) : null;
    },
    links(id) {
      const place = byId.get(id);
      if (!place) return null;
      return index.links(place.id).links.map(({ kind, to, bearing, distance }) => {
        const { id: imageId, projection, capturedAt } = stubOf(to.point);
        return { imageId, kind, bearing, distance, projection, capturedAt };
      });
    },
    alternates(id) {
      const list = passes(id);
      return list && { imageId: id, current: dayOf(byId.get(id)!.point), ...byDay(list) };
    },
    sequence(sequenceId) {
      const found = sequences.find((s) => s.id === sequenceId);
      return found ? { sequenceId, frames: found.points.map(stubOf) } : null;
    },
    near: (lngLat, radius) => near(lngLat, radius).map((hit) => stubOf(hit.point)),
    nearest(lngLat, radius = 50, prefer = 'best') {
      const hits = near(lngLat, radius);
      if (prefer === 'best') hits.sort((a, b) => Number(b.point.pano) - Number(a.point.pano) || b.point.time - a.point.time || a.distance - b.distance);
      return hits[0] ? String(hits[0].point.id) : null;
    },
    legacy(sequenceId, legacyIndex) {
      if (!sequences.some((s) => s.id === sequenceId)) return null;
      const frame = legacyFrames(sequenceId)[legacyIndex - 1];
      return frame ? String(frame.id) : null;
    },
  };
}

const worlds = new WeakMap<ImageryProvider, MockWorld>();

export const worldOf = (provider: ImageryProvider): MockWorld | null => worlds.get(provider) ?? null;

/** Answers in the same turn of the event loop. `overrides` replaces members. */
export function mockProvider(world: MockWorld = townWorld(), overrides: Partial<ImageryProvider> = {}): ImageryProvider {
  const known = <T>(answer: T | null, id: string): T => {
    if (answer === null) throw viewerError('image_not_found', `There is no ${id}`, { imageId: id });
    return answer;
  };
  const provider: ImageryProvider = {
    name: 'mock',
    attribution: 'Example Imagery',
    capabilities: {
      links: 'client',
      alternates: 'client',
      nearest: true,
      sequences: true,
      detections: false,
      coverage: true,
      poseQuality: true,
      imageTiles: true,
      report: false,
      blur: false,
      batchSize: 1,
      maxRadius: 200,
      headingSemantics: 'mixed',
    },
    getImage: async (id) => known(world.node(id), id),
    getNear: async (center, radius) => world.near(center, radius),
    getLinks: async (id) => ({ links: known(world.links(id), id), alternates: known(world.passes(id), id) }),
    getSequence: async (sequenceId) => known(world.sequence(sequenceId), sequenceId),
    findNearest: async (lngLat, { radius, prefer } = {}) => {
      const id = world.nearest(lngLat, radius, prefer);
      return world.near(lngLat, radius ?? 50).find((stub) => stub.id === id) ?? null;
    },
    resolve: async ({ sequenceId, legacyIndex }) => world.legacy(sequenceId, legacyIndex),
    coverage: () => ({
      tiles: [`${MOCK_TILE_HOST}/map/{x}/{y}/{z}`],
      minzoom: LINE_MIN_ZOOM,
      maxzoom: TILE_ZOOM,
      pointLayer: POINT_LAYER,
      pointMinzoom: POINT_MIN_ZOOM,
      idProperty: 'id',
      lineLayer: LINE_LAYER,
    }),
    ...overrides,
  };
  worlds.set(provider, world);
  return provider;
}

function placeOf(point: TownPoint): Place {
  const { heading } = point.properties;
  const place: Place = { point, id: point.id, seq: point.sequence, ord: point.order, x: point.x, y: point.y, t: point.time, pano: point.pano, user: point.properties.created_by_id };
  // 0 and -1 stand for an unknown heading.
  return heading > 0 ? { ...place, heading } : place;
}

const capturedAt = (point: TownPoint): string => point.properties.capture_time.replace(' ', 'T').replace(/\.0$/, '');
const dayOf = (point: TownPoint): string => capturedAt(point).slice(0, 10);

function stubOf(point: TownPoint): ImageStub {
  const { heading, created_by_id: user } = point.properties;
  return {
    id: String(point.id),
    lngLat: [...point.lngLat],
    sequenceId: point.sequence,
    capturedAt: capturedAt(point),
    projection: point.pano ? 'equirectangular' : 'perspective',
    heading: heading > 0 ? heading : null,
    contributorId: String(user),
    raw: recordOf(point),
  };
}

const recordOf = (point: TownPoint): MapilioRecord => ({ ...point.properties });

function nodeOf(point: TownPoint, track: number | null, imageHost: string): ProviderNode {
  const { width, height, pano, properties } = point;
  const { id, lngLat, heading } = stubOf(point);
  const travelBearing = track ?? heading;
  const camera: CameraModel = pano
    ? { projection: 'equirectangular', width, height }
    : { projection: 'perspective', width, height, hfov: 70, hfovSource: 'default' };
  const make = properties.device_make === 'none' ? null : { make: properties.device_make, model: properties.device_model };
  return {
    id,
    lngLat,
    capturedAt: capturedAt(point),
    capturedAtBasis: 'unknown',
    camera,
    pose: {
      bearing: travelBearing,
      bearingSource: travelBearing === null ? 'none' : 'travel',
      travelBearing,
      mountOffset: 0,
      pitch: 0,
      roll: 0,
      cameraHeight: pano ? 2 : 1.3,
      cameraHeightSource: 'assumed',
      hiddenBelow: 0,
      hiddenBelowSource: 'assumed',
      grade: pano ? 'D' : 'C',
    },
    source: sourceOf(point, imageHost),
    sequence: { id: point.sequence },
    contributor: { id: String(properties.created_by_id) },
    ...(make ? { device: make } : {}),
    raw: recordOf(point),
  };
}

/** Two grey pixels. */
const GREY = 'iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAIAAAB7QOjdAAAAC0lEQVR4AWNoAAMACocDAfCTHD8AAAAASUVORK5CYII=';

function sourceOf(point: TownPoint, host: string): ImageSource {
  const { width, height, pano } = point;
  const { uploaded_hash: hash, filename } = point.properties;
  const lower = filename.replace(/\.\w+$/, (extension) => extension.toLowerCase());
  const crop = (box: string, output: number | string): string => `${host}/v2/im/extract/${hash}/${lower}/${box}/${output}`;
  const whole = `${width}/${height}/0/0`;

  const baseHeight = pano ? 1024 : Math.min(height, Math.round((2048 * height) / Math.max(width, height)));
  const cell = pano ? width / 8 : 1024;
  return {
    key: `${hash}/${filename}`,
    width,
    height,
    levels: [
      { width: Math.round((baseHeight * width) / height), height: baseHeight, url: crop(whole, baseHeight), route: 'crop' },
      {
        width,
        height,
        url: crop('{x1}/{y1}/{x0}/{y0}', '{h}'),
        tileWidth: cell,
        tileHeight: cell,
        cols: Math.ceil(width / cell),
        rows: Math.ceil(height / cell),
        route: 'crop',
      },
    ].slice(0, width > 2048 ? 2 : 1),
    placeholder: { type: 'image/png', data: GREY, width: 2, height: 1 },
    poster: crop(pano ? `${width * 0.75}/${height * 0.75}/${width / 4}/${height / 4}` : whole, 512),
    fallback: { url: `${host}/ai/im/${hash}/${filename}`, width, height, route: 'file' },
    throttled: true,
    maxConcurrent: 3,
    credentials: 'omit',
  };
}

function byDay(list: readonly Alternate[]): Pick<Alternates, 'days' | 'hasMore'> {
  const groups = new Map<string, Alternate[]>();
  for (const alternate of list) {
    const date = alternate.capturedAt!.slice(0, 10);
    groups.set(date, [...(groups.get(date) ?? []), alternate]);
  }
  const days = [...groups]
    .sort(([a], [b]) => (a < b ? 1 : -1))
    .map(([date, items]): AlternateDay => {
      items.sort((a, b) => Number(b.sameDirection) - Number(a.sameDirection) || a.distance - b.distance);
      return { date, imageId: items[0]!.imageId, items: items.slice(0, MOST_ITEMS) };
    });
  const cut = days.length > MOST_DAYS || [...groups.values()].some((items) => items.length > MOST_ITEMS);
  return { days: days.slice(0, MOST_DAYS), hasMore: cut };
}
