// Pictures as items of a STAC catalogue, in the shape Panoramax gives them.

import type { ImageLevel, ImageStub, LngLat, ProviderNode } from '../../types/index.ts';
import { isPanorama } from '../node.ts';
import { basisOf, bearingOf, cameraOf, poseOf } from '../static/stated.ts';

export interface StacLink {
  rel: string;
  href: string;
  method?: string;
  /** On links to other pictures: which one and where it was taken. */
  id?: string;
  geometry?: StacItem['geometry'];
}

interface Asset {
  href: string;
  roles?: string[];
}

interface Matrix {
  identifier?: string;
  tileWidth: number;
  tileHeight: number;
  matrixWidth: number;
  matrixHeight: number;
}

interface Party {
  name: string;
  roles?: string[];
}

export interface StacItem {
  id: string;
  geometry?: { type: string; coordinates: number[] } | null;
  collection?: string;
  properties: Record<string, unknown> & {
    datetime?: string | null;
    updated?: string;
    license?: string;
    providers?: Party[];
    'pers:interior_orientation'?: {
      camera_manufacturer?: string;
      camera_model?: string;
      field_of_view?: number;
      sensor_array_dimensions?: [width: number, height: number];
    };
    'tiles:tile_matrix_sets'?: Record<string, { tileMatrix: Matrix[] }>;
  };
  providers?: Party[];
  links?: StacLink[];
  assets?: Record<string, Asset>;
  asset_templates?: Record<string, Asset>;
}

/** Width of the smaller file. */
const SMALL = 2048;

/** Where a link leads. Servers may write addresses relative to the document. The braces of a template get escaped then. */
export const resolve = (href: string, base: string): string => (/^https?:/i.test(href) ? href : new URL(href, base).href);

export const placeOf = (geometry: StacItem['geometry']): LngLat | null =>
  geometry?.type === 'Point' && geometry.coordinates.slice(0, 2).every(Number.isFinite) ? [geometry.coordinates[0]!, geometry.coordinates[1]!] : null;

const lensOf = ({ properties }: StacItem) => properties['pers:interior_orientation'] ?? {};

/** The tiles of a panorama, and the size of the whole picture. Only that is said of a picture without tiles. */
function gridOf(item: StacItem): { width?: number; height?: number; tiles?: ImageLevel } {
  const [width, height] = lensOf(item).sensor_array_dimensions ?? [];
  const template = item.asset_templates?.tiles?.href;
  const [name, set] = Object.entries(item.properties['tiles:tile_matrix_sets'] ?? {})[0] ?? [];
  // One grid is enough: the picture shown first covers what is coarser.
  const matrix = set?.tileMatrix.slice().sort((a, b) => b.matrixWidth - a.matrixWidth)[0];
  if (!template || !matrix) return { width, height };
  const { tileWidth, tileHeight, matrixWidth: cols, matrixHeight: rows, identifier = '0' } = matrix;
  // The last column and row may be smaller than the others. The size of the sensor may also be another one.
  const isExact = Math.ceil(width! / tileWidth) === cols && Math.ceil(height! / tileHeight) === rows;
  const size = isExact ? { width: width!, height: height! } : { width: cols * tileWidth, height: rows * tileHeight };
  const names: Record<string, string> = { TileCol: '{col}', TileRow: '{row}', TileMatrix: identifier, TileMatrixSet: name! };
  const url = template.replace(/\{(\w+)\}/g, (all, key: string) => names[key] ?? all);
  return { ...size, tiles: { ...size, url, tileWidth, tileHeight, cols, rows } };
}

const isAround = (item: StacItem, { width, height } = gridOf(item)): boolean => {
  const fov = lensOf(item).field_of_view;
  return fov === 360 || isPanorama(`${width}x${height}`, fov);
};

export function toStub(item: StacItem): ImageStub {
  const { id, collection = null, geometry, properties } = item;
  const rank = properties['geovisio:rank_in_collection'];
  return {
    id,
    lngLat: placeOf(geometry)!,
    sequenceId: collection,
    ...(Number.isFinite(rank) && { frame: rank as number }),
    capturedAt: properties.datetime ?? null,
    projection: isAround(item) ? 'equirectangular' : 'perspective',
    heading: bearingOf(properties['view:azimuth']),
    raw: item,
  };
}

/**
 * The node of an item. A picture that has no file of a known size to begin with has `url` in place of `source`. One
 * without a size has a projection only where the server says how much it shows; else its size tells later on.
 */
export function toNode(item: StacItem, base: string, credentials: RequestCredentials): ProviderNode {
  const { id, lngLat, capturedAt, projection, heading, sequenceId, frame } = toStub(item);
  const { properties, assets = {}, links = [] } = item;
  const { license, updated = '' } = properties;
  const { camera_manufacturer: make, camera_model: model, field_of_view: fov } = lensOf(item);
  const { width, height, tiles } = gridOf(item);
  const panorama = projection === 'equirectangular';

  const file = (name: string, role: string): string | undefined => {
    const asset = assets[name] ?? Object.values(assets).find(({ roles }) => roles?.includes(role));
    return asset && resolve(asset.href, base);
  };
  const [full, first, thumb] = [file('hd', 'data'), file('sd', 'visual'), file('thumb', 'thumbnail')];

  let picture: Pick<ProviderNode, 'source' | 'url' | 'previewUrl'> = { url: first ?? full, previewUrl: thumb };
  if (width && height && first) {
    // The smaller file is 2048 px wide, whatever its height.
    const scale = Math.min(1, SMALL / width);
    const levels: ImageLevel[] = [{ width: Math.round(width * scale), height: Math.round(height * scale), url: first }];
    // Next to tiles the first level must not be higher than wide.
    if (tiles && levels[0]!.height <= SMALL) levels.push({ ...tiles, url: resolve(tiles.url, base).replace(/%7B/g, '{').replace(/%7D/g, '}') });
    else if (full && scale < 1) levels.push({ width, height, url: full });
    picture = {
      source: { key: `${id}/${updated}`, width, height, levels, poster: thumb, credentials, ...(full && { fallback: { url: full, width, height } }) },
    };
  }

  const parties = item.providers ?? properties.providers ?? [];
  const isProducer = ({ roles }: Party): boolean => !!roles?.includes('producer');
  const producer = parties.find(isProducer)?.name;
  const attribution = parties.filter((party) => !isProducer(party)).map(({ name }) => name).join(', ');
  const terms = links.find(({ rel }) => rel === 'license')?.href;
  return {
    id,
    lngLat,
    capturedAt,
    capturedAtBasis: basisOf(capturedAt),
    ...picture,
    ...(width && height ? { camera: cameraOf(panorama, width, height, fov, 'stored') } : fov && { projection }),
    pose: poseOf(heading, panorama),
    sequence: sequenceId === null ? null : { id: sequenceId, frame },
    ...(producer && { contributor: { name: producer } }),
    ...((make || model) && { device: { ...(make && { make }), ...(model && { model }) } }),
    ...(license && { license: { id: license, ...(terms && { url: resolve(terms, base) }) } }),
    ...(attribution && { attribution }),
    raw: item,
  };
}
