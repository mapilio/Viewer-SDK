// One zoom-17 tile around the junction of the town with 19,022 points: the two streets driven some hundred times.
//
//   world.behave('tiles', { answer: denseAnswer });    this tile in place of the town's own
//   DENSE.points                                        what it holds, in its order

import { RAD, wrap360 } from '../../src/shared/angles.ts';
import { fromLocal, localFrame } from '../../src/shared/local.ts';
import { encodeTile, sint } from './mvt.ts';
import { EXTENT, POINT_LAYER, tileAt, tileOfPath } from './tiles.ts';
import type { TileAddress } from './tiles.ts';
import { streetPosition, TOWN } from './town.ts';
import type { MapPointProperties } from './town.ts';
import type { WorldAnswer, WorldRequest } from './world.ts';

export const DENSE_COUNT = 19_022;

export interface DensePoint {
  id: number;
  /** Position in the tile, in tile units. */
  x: number;
  y: number;
  pano: boolean;
  properties: MapPointProperties & { fov: number };
}

const STREETS = [68, 158] as const;
const CAMERAS = [
  { size: [7680, 3840], fov: 0, make: 'none', model: 'none' },
  { size: [5376, 2688], fov: 360, make: 'Examplecam', model: 'EX-360' },
  { size: [4032, 3024], fov: 73.7, make: 'Samplephone', model: 'SP-1' },
] as const;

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

/** In whole units. Not borrowed from the viewer, whose projection the tests check. */
function inTile(tile: TileAddress, [lng, lat]: readonly [number, number]): [x: number, y: number] {
  const size = 2 ** tile.z;
  const north = Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360));
  return [
    Math.round((((lng + 180) / 360) * size - tile.x) * EXTENT),
    Math.round((((1 - north / Math.PI) / 2) * size - tile.y) * EXTENT),
  ];
}

function build(tile: TileAddress): DensePoint[] {
  const random = seeded(19_022);
  const plane = localFrame(TOWN.origin);
  const points: DensePoint[] = [];
  const inside = (v: number): boolean => v >= 0 && v < EXTENT;

  for (let pass = 0; points.length < DENSE_COUNT; pass++) {
    const street = pass % 2;
    const back = random() < 0.5;
    const camera = CAMERAS[Math.floor(random() * CAMERAS.length)]!;
    const side = (back ? -1 : 1) * (1.5 + random());
    const step = 3 + 4 * random();
    const bearing = wrap360(STREETS[street]! + (back ? 180 : 0));
    const start = Date.UTC(2016, 0, 1) + Math.floor(random() * 3800) * 86_400_000 + Math.floor(random() * 36_000) * 1000;
    const number = String(1000 + pass).padStart(12, '0');
    for (let n = 0; n * step < 500 && points.length < DENSE_COUNT; n++) {
      const along = (back ? 1 : -1) * (250 - n * step);
      const across = side + (random() - 0.5) * 0.6;
      const [east, north] = street ? streetPosition(-across, along) : streetPosition(along, across);
      const [x, y] = inTile(tile, fromLocal(plane, east, north));
      if (!inside(x) || !inside(y)) continue;
      const id = 500_000 + points.length;
      points.push({
        id,
        x,
        y,
        pano: camera.size[0] === 2 * camera.size[1],
        properties: {
          device_model: camera.model,
          heading: Number(wrap360(bearing + (random() - 0.5) * 4).toFixed(7)),
          fov: camera.fov,
          resolution: camera.size.join('x'),
          capture_address: street ? 'Cross Street' : 'Main Street',
          device_make: camera.make,
          filename: `town_dense_${number}-${String(n + 1).padStart(6, '0')}.jpg`,
          sequence_uuid: `00000000-0000-4000-9000-${number}`,
          uploaded_hash: `0f0f0f0f0f0f0f0f${number.repeat(12)}`,
          created_by_id: 9100 + (pass % 9),
          id,
          capture_time: `${new Date(start + Math.floor((n * step * 1000) / 9)).toISOString().slice(0, 19).replace('T', ' ')}.0`,
        },
      });
    }
  }
  // No order that means anything.
  const shuffled = (id: number): number => Math.imul(id, 0x9e3779b1) >>> 0;
  return points.sort((a, b) => shuffled(a.id) - shuffled(b.id));
}

const TILE: TileAddress = tileAt(TOWN.origin);

export const DENSE: { readonly tile: TileAddress; readonly points: readonly DensePoint[] } = { tile: TILE, points: build(TILE) };

/** Builds the points again, for the test that they are the same on every run. */
export const buildDense = (): DensePoint[] => build(TILE);

let bytes: Uint8Array | null = null;

export function denseBytes(): Uint8Array {
  return (bytes ??= encodeTile([
    {
      name: POINT_LAYER,
      features: DENSE.points.map(({ x, y, properties }) => ({
        type: 1,
        geometry: [[x, y]],
        properties: { ...properties, id: sint(properties.id), created_by_id: sint(properties.created_by_id) },
      })),
    },
  ]));
}

/** A behaviour for the route `tiles` of a World: the dense tile where it lies, the town everywhere else. */
export function denseAnswer(request: Readonly<WorldRequest>, usual: () => WorldAnswer): WorldAnswer {
  const answer = usual();
  const tile = tileOfPath(new URL(request.url).pathname);
  const here = tile?.x === TILE.x && tile.y === TILE.y && tile.z === TILE.z;
  return here ? { ...answer, body: denseBytes() } : answer;
}
