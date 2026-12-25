// Pictures for the images of the town, and the way back from one pixel to the image it shows. They are drawn by
// scripts/test-assets.mjs, where the colour code is described.
//
//   const tile = cropPicture(point, { x0: 960, y0: 0, x1: 1920, y1: 960 }, 960, 'tile');
//   const seen = readPixel(rgba);    // { code, rendition, u, v }, or null for no picture
//   seen.code === pictureCode(point)
//
// Images whose index differs by a multiple of CODE_PERIOD look alike: ask `sameCode` first.

import { crc32, inflateSync } from 'node:zlib';
import { CODE_PERIOD, cropPicture as drawCrop, wholePicture as drawWhole } from '../../scripts/test-assets.mjs';
import type { CropBox, Rendition } from '../../scripts/test-assets.mjs';
import type { TownPoint } from './town.ts';

export { CODE_PERIOD, POSITION_TOLERANCE, RENDITIONS, cropSize, positionTolerance, readPixel } from '../../scripts/test-assets.mjs';
export type { CropBox, PixelReading, Rendition } from '../../scripts/test-assets.mjs';

/** The number `readPixel` reports for an image. */
export const pictureCode = (point: TownPoint): number => point.index % CODE_PERIOD;

export const sameCode = (a: TownPoint, b: TownPoint): boolean => pictureCode(a) === pictureCode(b);

/** `box` is in pixels of the stored image, upper bounds exclusive; `height` is the output height. */
export function cropPicture(point: TownPoint, box: CropBox, height: number, rendition: Rendition): Buffer {
  return drawCrop(point, box, height, rendition);
}

/** `width` asks for a smaller file, which is quicker to draw and to decode. Its colours still span the whole image. */
export function wholePicture(point: TownPoint, options?: { rendition?: Rendition; width?: number }): Buffer {
  return drawWhole(point, options);
}

export interface DecodedPicture {
  width: number;
  height: number;
  /** RGBA, rows from the top, as in ImageData. */
  data: Uint8Array;
}

const SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

/** Reads what test-assets.mjs writes: 8-bit RGB, not interlaced, filters None, Sub and Up. */
export function decodePng(file: Uint8Array): DecodedPicture {
  const bytes = Buffer.from(file.buffer, file.byteOffset, file.byteLength);
  if (!SIGNATURE.every((byte, i) => bytes[i] === byte)) throw new Error('Not a PNG file');

  let width = 0;
  let height = 0;
  const packed: Buffer[] = [];
  for (let at = 8, type = ''; type !== 'IEND'; ) {
    const length = bytes.readUInt32BE(at);
    const end = at + 8 + length;
    type = bytes.toString('latin1', at + 4, at + 8);
    if (crc32(bytes.subarray(at + 4, end)) !== bytes.readUInt32BE(end)) throw new Error(`PNG chunk ${type} fails its checksum`);
    const body = bytes.subarray(at + 8, end);
    if (type === 'IHDR') {
      width = body.readUInt32BE(0);
      height = body.readUInt32BE(4);
      if (body[8] !== 8 || body[9] !== 2 || body[12] !== 0) throw new Error('Only 8-bit RGB without interlacing is read');
    } else if (type === 'IDAT') packed.push(body);
    at = end + 4;
  }

  const scanlines = inflateSync(Buffer.concat(packed));
  const row = 3 * width;
  if (!width || scanlines.length !== height * (row + 1)) throw new Error('PNG data does not fit its size');

  // `line` holds the row being rebuilt. Before a row is read it still holds the row above.
  const data = new Uint8Array(4 * width * height);
  const line = new Uint8Array(row);
  let at = 0;
  let to = 0;
  for (let y = 0; y < height; y++) {
    const filter = scanlines[at++]!;
    if (filter > 2) throw new Error(`PNG filter ${filter} is not read`);
    for (let i = 0; i < row; i++) {
      const before = filter === 2 ? line[i]! : filter === 1 && i >= 3 ? line[i - 3]! : 0;
      line[i] = scanlines[at++]! + before;
    }
    for (let i = 0; i < row; i += 3) {
      data[to++] = line[i]!;
      data[to++] = line[i + 1]!;
      data[to++] = line[i + 2]!;
      data[to++] = 255;
    }
  }
  return { width, height, data };
}
