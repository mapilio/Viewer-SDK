// Draws the pictures the tests look at in place of photographs. One pixel read back from the canvas says what it shows:
//
//   red    how far across the stored image: 0 at the left edge, 255 at the right
//   green  how far down: 0 at the top, 255 at the bottom
//   blue   the image and the rendition: 9 + 60 * rendition + 3 * (index % 20)
//
// Texture filtering inside one picture keeps the code. A pixel that mixes two pictures does not, so read it only once
// the view has settled.
//
//   node scripts/test-assets.mjs [outDir]      writes the fixed set, default: tests/assets

import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { crc32, deflateSync } from 'node:zlib';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));

/** In the order of the blue bands. */
export const RENDITIONS = ['placeholder', 'base', 'tile', 'fallback'];

/** Images whose indices differ by a multiple of this carry the same code. */
export const CODE_PERIOD = 20;

/** Largest error of a position read from mip level `mips`, as a fraction of the width or height. */
export function positionTolerance(mips) {
  if (!Number.isInteger(mips) || mips < 0) throw new RangeError(`Not a mip level: ${mips}`);
  return (2 + mips) / 510;
}

/** The bound for a renderer that goes no deeper than the second mip level. */
export const POSITION_TOLERANCE = positionTolerance(2);

// Each code owns three levels of blue, its own and one either side, starting at 8.
const BLUE_START = 8;
const BLUE_STEP = 3;

function blueOf(index, rendition) {
  const band = RENDITIONS.indexOf(rendition);
  if (band < 0) throw new RangeError(`Unknown rendition: ${rendition}`);
  if (!Number.isInteger(index) || index < 0) throw new RangeError(`Not an image index: ${index}`);
  return BLUE_START + 1 + BLUE_STEP * (CODE_PERIOD * band + (index % CODE_PERIOD));
}

/** What the pixel at byte `at` says, or null when its colour is no picture's. `pixels` is RGBA, or one [r, g, b]. */
export function readPixel(pixels, at = 0) {
  const slot = Math.floor((pixels[at + 2] - BLUE_START) / BLUE_STEP);
  if ((pixels[at + 3] ?? 255) !== 255 || !(slot >= 0 && slot < CODE_PERIOD * RENDITIONS.length)) return null;
  return {
    code: slot % CODE_PERIOD,
    rendition: RENDITIONS[Math.floor(slot / CODE_PERIOD)],
    u: pixels[at] / 255,
    v: pixels[at + 1] / 255,
  };
}

/** The width follows the shape of the box, rounded to a whole pixel. */
export function cropSize(box, height) {
  return { width: Math.max(1, Math.round((height * (box.x1 - box.x0)) / (box.y1 - box.y0))), height };
}

/** `count` levels over `from`..`to` of a side `full` long, in whole numbers so that crops of any box agree. */
function ramp(from, to, count, full) {
  const levels = new Uint8Array(count);
  const whole = 2 * count * full;
  for (let i = 0; i < count; i++) {
    levels[i] = Math.floor((255 * (2 * count * from + (2 * i + 1) * (to - from)) + whole / 2) / whole);
  }
  return levels;
}

function chunk(type, data) {
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0);
  out.write(type, 4, 'latin1');
  data.copy(out, 8);
  out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length);
  return out;
}

function encode(width, height, scanlines) {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 2, 0, 0, 0], 8);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(scanlines, { level: 1 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

/** `pixel(x, y)` returns [r, g, b]. Slow, for small pictures. */
export function png(width, height, pixel) {
  const scanlines = Buffer.alloc((width * 3 + 1) * height);
  let at = 0;
  for (let y = 0; y < height; y++) {
    scanlines[at++] = 0;
    for (let x = 0; x < width; x++) {
      const [r, g, b] = pixel(x, y);
      scanlines[at++] = r;
      scanlines[at++] = g;
      scanlines[at++] = b;
    }
  }
  return encode(width, height, scanlines);
}

/** The scanlines are written already filtered, which keeps large tiles fast. */
function draw(image, box, width, height, rendition) {
  const red = ramp(box.x0, box.x1, width, image.width);
  const green = ramp(box.y0, box.y1, height, image.height);
  const row = 1 + 3 * width;
  const scanlines = Buffer.alloc(row * height);

  scanlines[0] = 1;
  scanlines[1] = red[0];
  scanlines[2] = green[0];
  scanlines[3] = blueOf(image.index, rendition);
  for (let x = 1; x < width; x++) scanlines[1 + 3 * x] = red[x] - red[x - 1];

  const step = Buffer.alloc(3);
  for (let y = 1; y < height; y++) {
    const at = y * row;
    scanlines[at] = 2;
    step[1] = green[y] - green[y - 1];
    if (step[1]) scanlines.fill(step, at + 1, at + row);
  }
  return encode(width, height, scanlines);
}

/** `box` is in pixels of the stored image, upper bounds exclusive; `height` is the output height. */
export function cropPicture(image, box, height, rendition) {
  const { x0, y0, x1, y1 } = box;
  const inside = [x0, y0, x1, y1].every(Number.isInteger) && x0 >= 0 && y0 >= 0 && x1 <= image.width && y1 <= image.height;
  if (!inside || x0 >= x1 || y0 >= y1) {
    throw new RangeError(`No box ${x0},${y0} to ${x1},${y1} in an image of ${image.width}x${image.height}`);
  }
  if (!Number.isInteger(height) || height < 1) throw new RangeError(`Not an output height: ${height}`);
  return draw(image, box, cropSize(box, height).width, height, rendition);
}

/** `width` asks for a file with fewer pixels. Its colours still span the whole image. */
export function wholePicture(image, { rendition = 'fallback', width = image.width } = {}) {
  if (!Number.isInteger(width) || width < 1 || width > image.width) {
    throw new RangeError(`Not a width for a file of an image ${image.width} px wide: ${width}`);
  }
  const height = Math.max(1, Math.round((width * image.height) / image.width));
  return draw(image, { x0: 0, y0: 0, x1: image.width, y1: image.height }, width, height, rendition);
}

// The fixed set belongs to no town: pages load it by plain URL.
export const PANORAMA = { width: 2048, height: 1024, index: 0, cols: 8, rows: 4, tile: 256 };
export const PHOTO = { width: 1600, height: 1200, index: 1, cols: 4, rows: 3, tile: 400 };

export function writeTestAssets(dir = join(ROOT, 'tests/assets')) {
  for (const [name, picture] of [['pano', PANORAMA], ['photo', PHOTO]]) {
    const base = join(dir, name);
    mkdirSync(join(base, 'tiles'), { recursive: true });
    const whole = { x0: 0, y0: 0, x1: picture.width, y1: picture.height };
    const scaled = (width, rendition) => cropPicture(picture, whole, (width * picture.height) / picture.width, rendition);
    writeFileSync(join(base, 'placeholder.png'), scaled(64, 'placeholder'));
    writeFileSync(join(base, 'base.png'), scaled(512, 'base'));
    writeFileSync(join(base, 'file.png'), wholePicture(picture));
    const { tile } = picture;
    for (let row = 0; row < picture.rows; row++) {
      for (let col = 0; col < picture.cols; col++) {
        const cell = { x0: col * tile, y0: row * tile, x1: (col + 1) * tile, y1: (row + 1) * tile };
        writeFileSync(join(base, 'tiles', `${col}_${row}.png`), cropPicture(picture, cell, tile, 'tile'));
      }
    }
  }
  return dir;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  console.log(`Wrote test pictures to ${writeTestAssets(process.argv[2] ? resolve(process.argv[2]) : undefined)}`);
}
