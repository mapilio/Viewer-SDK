// Vector tiles of the town: the layer map_roads_line from zoom 6 and map_points from zoom 15.
//
//   tileResponse(z, x, y)      status, headers and body
//   tileBytes(z, x, y)         the bytes, none for an empty tile
//   tilePoints(z, x, y)        the points in it, its buffer included

import { clipLine, encodeTile, sint } from './mvt.ts';
import type { TileFeature, TileLayer, TilePosition, TileProperty } from './mvt.ts';
import { TOWN } from './town.ts';
import type { TownPoint } from './town.ts';

export const POINT_LAYER = 'map_points';
export const LINE_LAYER = 'map_roads_line';
export const EXTENT = 4096;

/** How far outside a tile, in tile units, a point still belongs to it. */
export const POINT_BUFFER = 172;
/** The same for lines. */
export const LINE_BUFFER = 284;

export const POINT_MIN_ZOOM = 15;
export const LINE_MIN_ZOOM = 6;

/** The zoom the viewer reads its points at. */
export const TILE_ZOOM = 17;

const MAX_ZOOM = 30;

export interface TileAddress {
  z: number;
  x: number;
  y: number;
}

export interface TownTilePoint {
  point: TownPoint;
  /** Position in the tile, in tile units: below 0 or above the extent in the buffer. */
  x: number;
  y: number;
}

export interface TileResponse {
  status: number;
  /** Names in lower case. */
  headers: Readonly<Record<string, string>>;
  body: Uint8Array;
}

const HEADERS: Readonly<Record<string, string>> = Object.freeze({
  'content-type': 'application/vnd.mapbox-vector-tile',
  'cache-control': 'public, max-age=14400',
  'access-control-allow-origin': '*',
});

/** Stored as signed integers, every other number as a double. */
const INTEGERS = new Set(['id', 'created_by_id']);

function exists(z: number, x: number, y: number): boolean {
  if (!Number.isInteger(z) || z < 0 || z > MAX_ZOOM) return false;
  return [x, y].every((n) => Number.isInteger(n) && n >= 0 && n < 2 ** z);
}

function check(z: number, x: number, y: number): void {
  if (!exists(z, x, y)) throw new RangeError(`No such tile: ${z}/${x}/${y}`);
}

function checkWritable(z: number, x: number, y: number): void {
  check(z, x, y);
  if (z < LINE_MIN_ZOOM) {
    throw new RangeError(`The town has no tiles below zoom ${LINE_MIN_ZOOM}: ${z}/${x}/${y}`);
  }
}

/** In tiles from the north-west corner. Not borrowed from the viewer, whose projection the tests check with it. */
function inGrid(z: number, lngLat: readonly [lng: number, lat: number]): [column: number, row: number] {
  const size = 2 ** z;
  const north = Math.log(Math.tan(Math.PI / 4 + (lngLat[1] * Math.PI) / 360));
  return [((lngLat[0] + 180) / 360) * size, ((1 - north / Math.PI) / 2) * size];
}

function inUnits(z: number, x: number, y: number, lngLat: readonly [lng: number, lat: number]): [u: number, v: number] {
  const [column, row] = inGrid(z, lngLat);
  return [(column - x) * EXTENT, (row - y) * EXTENT];
}

/** Adding zero keeps -0 out of the tiles. */
const nearest = (v: number): number => Math.round(v) + 0;

/** A different number for every id, in no order that means anything. */
const shuffled = (id: number): number => Math.imul(id, 0x9e3779b1) >>> 0;

/** Column, row, zoom. */
export const tilePath = (z: number, x: number, y: number): string => `/map/${x}/${y}/${z}`;

export function tileOfPath(path: string): TileAddress | null {
  const m = /^\/map\/(\d+)\/(\d+)\/(\d+)$/.exec(path);
  return m ? { z: Number(m[3]), x: Number(m[1]), y: Number(m[2]) } : null;
}

export function tileAt(lngLat: readonly [lng: number, lat: number], z = TILE_ZOOM): TileAddress {
  const [column, row] = inGrid(z, lngLat);
  const last = 2 ** z - 1;
  return { z, x: Math.min(last, Math.max(0, Math.floor(column))), y: Math.min(last, Math.max(0, Math.floor(row))) };
}

/** Every tile of one zoom that a box of degrees touches, row by row from the north-west. */
export function tilesInBox(west: number, south: number, east: number, north: number, z = TILE_ZOOM): TileAddress[] {
  const from = tileAt([west, north], z);
  const to = tileAt([east, south], z);
  const out: TileAddress[] = [];
  for (let y = from.y; y <= to.y; y++) {
    for (let x = from.x; x <= to.x; x++) out.push({ z, x, y });
  }
  return out;
}

/** The points of a tile, its buffer included, in the order the tile has them. */
export function tilePoints(z: number, x: number, y: number): TownTilePoint[] {
  check(z, x, y);
  if (z < POINT_MIN_ZOOM) return [];
  const edge = EXTENT + POINT_BUFFER;
  const out: TownTilePoint[] = [];
  for (const point of TOWN.points) {
    const [u, v] = inUnits(z, x, y, point.lngLat);
    if (u >= -POINT_BUFFER && u <= edge && v >= -POINT_BUFFER && v <= edge) out.push({ point, x: nearest(u), y: nearest(v) });
  }
  return out.sort((a, b) => shuffled(a.point.id) - shuffled(b.point.id));
}

function pointFeature({ point, x, y }: TownTilePoint): TileFeature {
  const properties: Record<string, TileProperty | null> = {};
  for (const [key, value] of Object.entries(point.properties) as [string, string | number | null][]) {
    properties[key] = typeof value === 'number' && INTEGERS.has(key) ? sint(value) : value;
  }
  return { type: 1, properties, geometry: [[x, y]] };
}

/** Rounds a piece of a line and drops the positions that repeat the one before. */
function rounded(piece: readonly TilePosition[]): TilePosition[] {
  const out: TilePosition[] = [];
  for (const [u, v] of piece) {
    const last = out[out.length - 1];
    const x = nearest(u);
    const y = nearest(v);
    if (!last || last[0] !== x || last[1] !== y) out.push([x, y]);
  }
  return out;
}

function lineFeatures(z: number, x: number, y: number): TileFeature[] {
  if (z < LINE_MIN_ZOOM) return [];
  const out: TileFeature[] = [];
  for (const sequence of TOWN.sequences) {
    const first = sequence.points[0];
    if (!first) continue;
    const track = sequence.points.map((p) => inUnits(z, x, y, p.lngLat));
    const pieces = clipLine(track, -LINE_BUFFER, EXTENT + LINE_BUFFER)
      .map(rounded)
      .filter((piece) => piece.length > 1);
    if (!pieces.length) continue;
    out.push({
      type: 2,
      properties: {
        organization_key: first.properties.organization_key ?? '',
        sequence_uuid: sequence.id,
        project_key: first.properties.project_key ?? '',
        created_by_id: sint(sequence.user),
        fov: first.properties.fov,
        capture_time: first.properties.capture_time.replace(/\.0$/, ''),
      },
      geometry: pieces,
    });
  }
  return out;
}

/** Throws a RangeError for a tile outside the grid and for one below zoom 6, which the town does not have. */
export function tileBytes(z: number, x: number, y: number): Uint8Array {
  checkWritable(z, x, y);
  const layers: TileLayer[] = [
    { name: LINE_LAYER, features: lineFeatures(z, x, y) },
    { name: POINT_LAYER, features: tilePoints(z, x, y).map(pointFeature) },
  ];
  return encodeTile(layers.filter((layer) => layer.features.length > 0));
}

export function tileResponse(z: number, x: number, y: number): TileResponse {
  return { status: 200, headers: HEADERS, body: tileBytes(z, x, y) };
}

/** The tiles of one zoom that are not empty. */
export function townTiles(z = TILE_ZOOM): TileAddress[] {
  const lngs = TOWN.points.map((p) => p.lngLat[0]);
  const lats = TOWN.points.map((p) => p.lngLat[1]);
  const from = tileAt([Math.min(...lngs), Math.max(...lats)], z);
  const to = tileAt([Math.max(...lngs), Math.min(...lats)], z);
  const out: TileAddress[] = [];
  // One more row and column all round: a buffer is narrower than a tile.
  for (let y = from.y - 1; y <= to.y + 1; y++) {
    for (let x = from.x - 1; x <= to.x + 1; x++) {
      if (exists(z, x, y) && tileBytes(z, x, y).length > 0) out.push({ z, x, y });
    }
  }
  return out;
}
