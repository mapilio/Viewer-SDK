// What the loader needs to know about an image: its key, a manifest with every default filled in, and the URLs
// of its files.

import { ViewerError } from '../../shared/errors.ts';
import { isFromImageHost, isImageHost, isThrottled } from '../../shared/image-host.ts';
import { isRelated } from '../../shared/levels.ts';
import type { ImageDescriptor, ImageLevel, ImageSource } from '../../types/index.ts';

/** Longest side of a base texture. */
export const BASE_SIDE = 2048;

/** Longest side of a cell that is cut from a file. */
const CELL_SIDE = 1024;

/** Longest side of a square that is cut out of a picture in one request. Two by two cells are always one. */
const SQUARE_SIDE = 3072;

/** The manifest of a picture that is a single file. */
export const fileSource = (image: ImageDescriptor, { width, height }: { width: number; height: number }): ImageSource => {
  const url = image.url!;
  return { key: imageKey(image), width, height, levels: [{ url, width, height, route: 'file' }], throttled: isImageHost(url) };
};

export interface PlanLevel extends ImageLevel {
  /** The URL is that of one file, from which the loader makes the base or cuts the cells. */
  isFile?: boolean;
}

/** A manifest that has been checked. An image that came as a mere URL has one with the size 0. */
export interface Plan extends ImageSource {
  levels: PlanLevel[];
  maxConcurrent: number;
  timeouts: { base: number; tile: number; fallback: number; stall: number };
}

/** The key an image has in the caches. */
export const imageKey = ({ id, source, url }: ImageDescriptor): string => (source ? source.key : String(id ?? url));

const whole = (...values: (number | undefined)[]): boolean => values.every((value) => Number.isInteger(value) && value! > 0);

const withGrid = (level: ImageLevel): ImageLevel => ({
  ...level,
  cols: Math.ceil(level.width / level.tileWidth!),
  rows: Math.ceil(level.height / level.tileHeight!),
});

/** Throws for a manifest that breaks the rules of ImageSource. It may come from a server or a message. */
export function planOf(image: ImageDescriptor): Plan {
  const { url } = image;
  const key = imageKey(image);
  const source = image.source || fileSource(image, { width: 0, height: 0 });
  let valid: unknown = image.source ? key && whole(source.width, source.height) && source.levels.length : url;
  const hasFilesOnly = image.source && source.levels.every(({ tileWidth }) => !tileWidth);
  let before = 0;
  const complete = (level: ImageLevel, z: number): ImageLevel => {
    const { width, height, tileWidth, tileHeight } = level;
    const isFile = !tileWidth;
    // A rectangle of several tiles has a corner, and no column and row.
    valid &&= !level.anyRect || /^(?!.*\{(col|row)\})(?=.*\{x0\}).*\{y0\}/.test(level.url);
    valid &&= level.url && whole(width, height) && (z ? isFile || whole(tileWidth, tileHeight) : isFile && (hasFilesOnly || Math.max(width, height) <= BASE_SIDE));
    if (isFile) return level;
    valid &&= !before || (width >= before && isRelated(before, width));
    before = width;
    return withGrid(level);
  };
  const levels = image.source && valid ? source.levels.map(complete) : source.levels;
  if (!valid) throw new ViewerError('invalid_options');
  // The care the public image host needs is not left to whoever wrote the manifest.
  const isPublic = isFromImageHost(source);
  const throttled = isThrottled(source);
  const { maxConcurrent = throttled ? 3 : 6, timeouts: { base = 5000, tile = 3000, fallback = 10_000, stall = 4000 } = {} } = source;
  return { ...source, levels, throttled, maxConcurrent: Math.max(1, Math.min(isPublic ? 3 : 6, maxConcurrent) | 0), timeouts: { base, tile, fallback, stall } };
}

/** The part of the image a cell covers, in native pixels with exclusive upper bounds, and its size at the level. */
export interface Cell {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  w: number;
  h: number;
}

/** A cell, or a rectangle of cells from this one on, as far as it lies in the image. A level that is one file has one cell. */
export function cellOf(source: ImageSource, z: number, col: number, row: number, wide = 1, high = 1): Cell {
  const { width, height, tileWidth = width, tileHeight = height } = source.levels[z]!;
  const left = col * tileWidth;
  const top = Math.max(0, row * tileHeight);
  const right = Math.min(left + wide * tileWidth, width);
  const bottom = Math.min((row + high) * tileHeight, height);
  const across = (x: number): number => Math.round((x * source.width) / width);
  const down = (y: number): number => Math.round((y * source.height) / height);
  return { x0: across(left), y0: down(top), x1: across(right), y1: down(bottom), w: right - left, h: bottom - top };
}

/**
 * What the file of a cell shows: the cell, or where the host cuts any rectangle the square it belongs to. That is two
 * by two cells, or more where they are small, as long as four squares go across. The horizon of a panorama runs through
 * the middle of a square, so that a level view needs one row of them. Up to half a square that is left over at an edge
 * comes with the one before it if there is room, because a strip costs the host nearly as much time as a square.
 */
export function fileOf(source: ImageSource, z: number, col: number, row: number): Cell {
  const { anyRect, width, height, tileWidth = width, tileHeight = height, cols = 1, rows = 1 } = source.levels[z]!;
  if (!anyRect) return cellOf(source, z, col, row);
  let count = 2;
  while (8 * count <= cols && 2 * count * tileWidth <= SQUARE_SIDE) count *= 2;
  /** The first cell in one direction, and how many there are. The image ends within those of the last square. */
  const span = (i: number, length: number, side: number): [first: number, count: number] => {
    const last = count * side * Math.max(0, Math.ceil(length / (count * side) - 1.5));
    return i * side < last || length - last > Math.max(SQUARE_SIDE, count * side) ? [i - (i % count), count] : [last / side, 2 * count];
  };
  const isLevel = cols === 2 * rows && !((rows / 2) % count);
  const [left, wide] = span(col, width, tileWidth);
  const [top, high] = isLevel ? [row - ((row + count / 2) % count), count] : span(row, height, tileHeight);
  return cellOf(source, z, left, top, wide, high);
}

export function cellUrl(source: ImageSource, z: number, col = 0, row = 0): string {
  const values: Record<string, number> = { z, col, row, ...fileOf(source, z, col, row) };
  return source.levels[z]!.url.replace(/\{(z|col|row|[xy][01]|[wh])\}/g, (_, name: string) => String(values[name]));
}

/**
 * The levels of an image as the renderer takes them: a base that is no larger than its texture, and cells for every
 * larger file. `side`: the longest side of a picture that the device decodes.
 */
export function withCells(source: ImageSource, side: number): PlanLevel[] {
  const fit = (z: number, longest: number): PlanLevel => {
    const level = source.levels[z]!;
    const scale = Math.min(1, longest / Math.max(level.width, level.height));
    const [width, height] = [level.width, level.height].map((size) => Math.round(size * scale) || 1) as [number, number];
    return { ...level, width, height, url: cellUrl(source, z), isFile: true };
  };
  const files = source.levels.map((level, z) => (level.tileWidth ? level : fit(z, side)));
  const finest = files.filter(({ tileWidth }) => tileWidth).pop() || files[files.length - 1]!;
  const { tileWidth = Math.ceil(finest.width / Math.ceil(finest.width / CELL_SIDE)), tileHeight = tileWidth } = finest;
  const base = fit(0, BASE_SIDE);
  base.isFile = base.width < source.levels[0]!.width;
  const levels = [base];
  for (const level of files) {
    if (level.tileWidth) levels.push(level);
    else if (level.width > levels[levels.length - 1]!.width && isRelated(level.width, finest.width)) {
      levels.push(withGrid({ ...level, tileWidth, tileHeight }));
    }
  }
  return levels;
}
