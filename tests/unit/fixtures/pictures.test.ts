import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { crc32, inflateSync } from 'node:zlib';
import { PANORAMA, PHOTO, png, writeTestAssets } from '../../../scripts/test-assets.mjs';
import {
  CODE_PERIOD,
  POSITION_TOLERANCE,
  RENDITIONS,
  cropPicture,
  cropSize,
  decodePng,
  pictureCode,
  positionTolerance,
  readPixel,
  sameCode,
  wholePicture,
} from '../../fixtures/pictures.ts';
import type { CropBox, DecodedPicture, Rendition } from '../../fixtures/pictures.ts';
import { TOWN, sequence } from '../../fixtures/town.ts';
import type { TownPoint, TownSequenceName } from '../../fixtures/town.ts';

const LEVEL = 1 / 255;
const EPS = 1e-9;

interface Sheet {
  point: TownPoint;
  rendition: Rendition;
  box: CropBox;
  picture: DecodedPicture;
}

interface Verdict {
  misread: number;
  error: number;
}

const frame = (name: TownSequenceName, n = 0): TownPoint => sequence(name).points[n]!;
const whole = (image: { width: number; height: number }): CropBox => ({ x0: 0, y0: 0, x1: image.width, y1: image.height });
const sizeOf = (file: Buffer): [number, number] => [file.readUInt32BE(16), file.readUInt32BE(20)];
const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;

function cell(point: TownPoint, col: number, row: number): CropBox {
  const width = point.width / 8;
  const height = point.height / 4;
  return { x0: col * width, y0: row * height, x1: (col + 1) * width, y1: (row + 1) * height };
}

function crop(point: TownPoint, box: CropBox, height: number, rendition: Rendition): Sheet {
  return { point, rendition, box, picture: decodePng(cropPicture(point, box, height, rendition)) };
}

function stored(point: TownPoint, width = point.width): Sheet {
  return { point, rendition: 'fallback', box: whole(point), picture: decodePng(wholePicture(point, { width })) };
}

function blend(picture: DecodedPicture, at: number, tx: number, ty: number, into: Uint8Array): Uint8Array {
  const { data, width } = picture;
  const right = tx > 0 ? 4 : 0;
  const below = ty > 0 ? 4 * width : 0;
  for (let c = 0; c < 3; c++) {
    const top = lerp(data[at + c]!, data[at + right + c]!, tx);
    const bottom = lerp(data[at + below + c]!, data[at + below + right + c]!, tx);
    into[c] = Math.round(lerp(top, bottom, ty));
  }
  return into;
}

function read(sheet: Sheet, tx = 0, ty = 0): Verdict {
  const { point, rendition, box, picture } = sheet;
  const { width, height, data } = picture;
  const filtered = tx > 0 || ty > 0;
  const blended = new Uint8Array(3);
  const verdict = { misread: 0, error: 0 };
  for (let y = 0; y < (ty > 0 ? height - 1 : height); y++) {
    const v = (box.y0 + ((y + 0.5 + ty) * (box.y1 - box.y0)) / height) / point.height;
    for (let x = 0; x < (tx > 0 ? width - 1 : width); x++) {
      const u = (box.x0 + ((x + 0.5 + tx) * (box.x1 - box.x0)) / width) / point.width;
      const at = 4 * (y * width + x);
      const seen = filtered ? readPixel(blend(picture, at, tx, ty, blended)) : readPixel(data, at);
      if (seen?.code !== pictureCode(point) || seen.rendition !== rendition) verdict.misread++;
      else verdict.error = Math.max(verdict.error, Math.abs(seen.u - u), Math.abs(seen.v - v));
    }
  }
  return verdict;
}

function halve(sheet: Sheet): Sheet {
  const { box, picture } = sheet;
  const width = picture.width >> 1;
  const height = picture.height >> 1;
  const data = new Uint8Array(4 * width * height).fill(255);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const from = 4 * (2 * y * picture.width + 2 * x);
      const under = from + 4 * picture.width;
      for (let c = 0; c < 3; c++) {
        const sum = picture.data[from + c]! + picture.data[from + 4 + c]! + picture.data[under + c]! + picture.data[under + 4 + c]!;
        data[4 * (y * width + x) + c] = Math.round(sum / 4);
      }
    }
  }
  return {
    ...sheet,
    picture: { width, height, data },
    box: {
      ...box,
      x1: box.x0 + ((box.x1 - box.x0) * 2 * width) / picture.width,
      y1: box.y0 + ((box.y1 - box.y0) * 2 * height) / picture.height,
    },
  };
}

function dice(seed: number): (below: number) => number {
  let state = seed;
  return (below) => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return Math.floor((state / 4294967296) * below);
  };
}

function assertExact(sheet: Sheet): void {
  const { misread, error } = read(sheet);
  assert.equal(misread, 0);
  assert.ok(error <= LEVEL / 2 + EPS, `position off by ${error * 255} levels`);
}

function assertWithinTolerance(sheet: Sheet, tx = 0, ty = 0): void {
  const { misread, error } = read(sheet, tx, ty);
  assert.equal(misread, 0);
  assert.ok(error <= POSITION_TOLERANCE + EPS, `position off by ${error * 255} levels`);
}

test('a pixel of a panorama names its image, its rendition and its place at every size', () => {
  const east = frame('main-east', 3);
  const west = frame('main-west', 40);
  const walk = frame('walk', 11);
  const rig = frame('rig', 30);
  const small = frame('small-pano', 5);
  const sheets = [
    crop(rig, cell(rig, 7, 3), 1024, 'tile'),
    crop(east, cell(east, 5, 2), 960, 'tile'),
    crop(west, cell(west, 0, 0), 672, 'tile'),
    crop(small, cell(small, 3, 3), 360, 'tile'),
    crop(east, whole(east), 1024, 'base'),
    crop(west, whole(west), 256, 'base'),
    crop(walk, { x0: 1440, y0: 0, x1: 4320, y1: 2880 }, 512, 'base'),
    crop(walk, { x0: 4000, y0: 1000, x1: 4240, y1: 1120 }, 240, 'tile'),
    crop(rig, whole(rig), 32, 'placeholder'),
    crop(small, whole(small), 32, 'placeholder'),
  ];
  assert.deepEqual(
    sheets.map((s) => `${s.picture.width}x${s.picture.height}`),
    ['1024x1024', '960x960', '672x672', '360x360', '2048x1024', '512x256', '512x512', '480x240', '64x32', '64x32'],
  );
  sheets.forEach(assertExact);
});

test('a pixel of a flat photo reads the same way', () => {
  const phone = frame('cross-phone', 2);
  const wide = frame('cross-phone-wide', 6);
  const dash = frame('small-flat', 1);
  const sheets = [
    crop(phone, whole(phone), 1024, 'base'),
    crop(phone, { x0: 3000, y0: 1504, x1: 4000, y1: 2256 }, 752, 'tile'),
    crop(phone, whole(phone), 36, 'placeholder'),
    crop(wide, whole(wide), 256, 'base'),
    crop(wide, { x0: 3528, y0: 2520, x1: 4032, y1: 3024 }, 504, 'tile'),
    crop(wide, whole(wide), 48, 'placeholder'),
    crop(dash, whole(dash), 480, 'base'),
    crop(dash, { x0: 7, y0: 911, x1: 1920, y1: 960 }, 49, 'tile'),
  ];
  assert.deepEqual(
    sheets.map((s) => `${s.picture.width}x${s.picture.height}`),
    ['1816x1024', '1000x752', '64x36', '341x256', '504x504', '64x48', '960x480', '1913x49'],
  );
  sheets.forEach(assertExact);
});

test('a crop has the size the crop route gives it', () => {
  const pano = frame('main-again', 8);
  const rig = frame('rig', 4);
  const phone = frame('cross-phone', 1);
  const wide = frame('cross-phone-wide', 1);
  const square = { x0: 1000, y0: 2000, x1: 1512, y1: 2512 };
  const cases: [TownPoint, CropBox, number, [number, number]][] = [
    [pano, square, 75, [75, 75]],
    [pano, square, 512, [512, 512]],
    [pano, square, 1024, [1024, 1024]],
    [pano, whole(pano), 1080, [2160, 1080]],
    [pano, whole(pano), 2080, [4160, 2080]],
    [pano, whole(pano), 1024, [2048, 1024]],
    [pano, { x0: 1920, y0: 0, x1: 5760, y1: 3840 }, 512, [512, 512]],
    [pano, { x0: 0, y0: 100, x1: 7680, y1: 116 }, 1, [480, 1]],
    [rig, cell(rig, 7, 3), 1024, [1024, 1024]],
    [rig, cell(rig, 7, 3), 512, [512, 512]],
    [phone, whole(phone), 1024, [1816, 1024]],
    [phone, whole(phone), 256, [454, 256]],
    [phone, whole(phone), 75, [133, 75]],
    [wide, whole(wide), 1024, [1365, 1024]],
    [wide, whole(wide), 256, [341, 256]],
    [wide, { x0: 10, y0: 10, x1: 11, y1: 13 }, 2, [1, 2]],
    [wide, { x0: 10, y0: 10, x1: 11, y1: 1010 }, 1, [1, 1]],
  ];
  for (const [point, box, height, size] of cases) {
    assert.deepEqual(sizeOf(cropPicture(point, box, height, 'base')), size);
    assert.deepEqual(cropSize(box, height), { width: size[0], height: size[1] });
  }
});

test('the whole file has the stored size unless a smaller one is asked for', () => {
  const dash = frame('small-flat', 2);
  const full = stored(dash);
  assert.deepEqual([full.picture.width, full.picture.height], [1920, 960]);
  assertExact(full);

  const pano = frame('main-east', 12);
  const smaller = stored(pano, 1024);
  assert.deepEqual([smaller.picture.width, smaller.picture.height], [1024, 512]);
  assertExact(smaller);
  assert.deepEqual(sizeOf(wholePicture(pano, { width: 2048 })), [2048, 1024]);

  const phone = frame('cross-phone', 3);
  assert.deepEqual(sizeOf(wholePicture(phone, { width: 1000 })), [1000, 564]);
  assert.deepEqual(sizeOf(wholePicture(phone, { width: 333 })), [333, 188]);
  assert.equal(readPixel(decodePng(wholePicture(phone, { width: 100, rendition: 'base' })).data)?.rendition, 'base');
});

test('the 32 tiles of a panorama put together are the whole picture', () => {
  const point = frame('small-pano', 1);
  const file = decodePng(wholePicture(point));
  assert.deepEqual([file.width, file.height], [point.width, point.height]);
  let differing = 0;
  for (let row = 0; row < 4; row++) {
    for (let col = 0; col < 8; col++) {
      const box = cell(point, col, row);
      const tile = decodePng(cropPicture(point, box, box.y1 - box.y0, 'tile'));
      for (let y = 0; y < tile.height; y++) {
        for (let x = 0; x < tile.width; x++) {
          const here = 4 * (y * tile.width + x);
          const there = 4 * ((box.y0 + y) * file.width + box.x0 + x);
          if (tile.data[here] !== file.data[there] || tile.data[here + 1] !== file.data[there + 1]) differing++;
        }
      }
    }
  }
  assert.equal(differing, 0);
});

test('crops agree wherever they show the same place', () => {
  const point = frame('cross-phone', 4);
  const position = (p: DecodedPicture, x: number, y: number): number => {
    const at = 4 * (y * p.width + x);
    return (p.data[at]! << 8) | p.data[at + 1]!;
  };

  const a = decodePng(cropPicture(point, { x0: 100, y0: 50, x1: 700, y1: 450 }, 400, 'tile'));
  const b = decodePng(cropPicture(point, { x0: 333, y0: 211, x1: 901, y1: 641 }, 430, 'base'));
  let differing = 0;
  for (let y = 211; y < 450; y++) {
    for (let x = 333; x < 700; x++) if (position(a, x - 100, y - 50) !== position(b, x - 333, y - 211)) differing++;
  }
  assert.equal(differing, 0);

  const joined = decodePng(cropPicture(point, { x0: 300, y0: 600, x1: 1200, y1: 1200 }, 400, 'base'));
  const left = decodePng(cropPicture(point, { x0: 300, y0: 600, x1: 750, y1: 1200 }, 400, 'base'));
  const right = decodePng(cropPicture(point, { x0: 750, y0: 600, x1: 1200, y1: 1200 }, 400, 'base'));
  const upper = decodePng(cropPicture(point, { x0: 300, y0: 600, x1: 1200, y1: 900 }, 200, 'base'));
  const lower = decodePng(cropPicture(point, { x0: 300, y0: 900, x1: 1200, y1: 1200 }, 200, 'base'));
  assert.deepEqual([joined.width, left.width, right.width, upper.width, lower.width], [600, 300, 300, 600, 600]);
  for (let y = 0; y < 400; y++) {
    for (let x = 0; x < 600; x++) {
      const whole = position(joined, x, y);
      if (whole !== (x < 300 ? position(left, x, y) : position(right, x - 300, y))) differing++;
      if (whole !== (y < 200 ? position(upper, x, y) : position(lower, x, y - 200))) differing++;
    }
  }
  assert.equal(differing, 0);
});

test('any box at any scale puts each pixel on the ramp at the place of its centre', () => {
  const roll = dice(7);
  for (const name of ['main-again', 'cross-phone-wide'] as const) {
    const point = frame(name, 7);
    for (let n = 0; n < 30; n++) {
      const x0 = roll(point.width - 1);
      const y0 = roll(point.height - 1);
      const box = { x0, y0, x1: x0 + 1 + roll(Math.min(300, point.width - x0)), y1: y0 + 1 + roll(Math.min(300, point.height - y0)) };
      const height = Math.max(1, Math.round(((box.y1 - box.y0) * (1 + roll(32))) / 16));
      const sheet = crop(point, box, height, RENDITIONS[n % RENDITIONS.length]!);
      assert.deepEqual([sheet.picture.width, sheet.picture.height], [cropSize(box, height).width, height]);
      assertExact(sheet);
    }
  }
});

test('a box that is not in the image and a size of nothing are refused', () => {
  const point = frame('lane');
  const refused: [CropBox, number][] = [
    [{ x0: 0, y0: 0, x1: point.width + 1, y1: 10 }, 10],
    [{ x0: 0, y0: 0, x1: 10, y1: point.height + 1 }, 10],
    [{ x0: -1, y0: 0, x1: 10, y1: 10 }, 10],
    [{ x0: 10, y0: 0, x1: 10, y1: 10 }, 10],
    [{ x0: 20, y0: 0, x1: 10, y1: 10 }, 10],
    [{ x0: 0, y0: 30, x1: 10, y1: 10 }, 10],
    [{ x0: 0, y0: 0, x1: 10.5, y1: 10 }, 10],
    [{ x0: 0, y0: 0, x1: 10, y1: 10 }, 0],
    [{ x0: 0, y0: 0, x1: 10, y1: 10 }, 7.5],
  ];
  for (const [box, height] of refused) assert.throws(() => cropPicture(point, box, height, 'tile'), RangeError);
  assert.throws(() => wholePicture(point, { width: 0 }), RangeError);
  assert.throws(() => wholePicture(point, { width: point.width + 1 }), RangeError);
});

test('frames that follow each other in a sequence never look alike', () => {
  for (const { points } of TOWN.sequences) {
    for (let n = 1; n < points.length; n++) {
      assert.equal(sameCode(points[n - 1]!, points[n]!), false);
      if (n > 1) assert.equal(sameCode(points[n - 2]!, points[n]!), false);
    }
  }
  assert.equal(sameCode(frame('main-east', sequence('main-east').points.length - 1), frame('main-onward')), false);
});

test('images a whole period apart share a code and their pictures are the same', () => {
  const images = TOWN.images;
  assert.equal(pictureCode(images[7]!), 7);
  assert.equal(pictureCode(images[7 + CODE_PERIOD]!), 7);
  assert.equal(sameCode(images[7]!, images[7 + CODE_PERIOD]!), true);
  assert.equal(sameCode(images[7]!, images[8 + CODE_PERIOD]!), false);
  assert.equal(new Set(images.map(pictureCode)).size, CODE_PERIOD);

  const box = { x0: 0, y0: 0, x1: 64, y1: 64 };
  assert.deepEqual(cropPicture(images[7]!, box, 64, 'tile'), cropPicture(images[7 + CODE_PERIOD]!, box, 64, 'tile'));
  assert.notDeepEqual(cropPicture(images[7]!, box, 64, 'tile'), cropPicture(images[8]!, box, 64, 'tile'));
  assert.notDeepEqual(cropPicture(images[7]!, box, 64, 'tile'), cropPicture(images[7]!, box, 64, 'base'));
});

test('blue may be one level off without changing what a pixel names', () => {
  const blues = new Set<number>();
  for (const point of TOWN.images.slice(0, CODE_PERIOD)) {
    for (const rendition of RENDITIONS) {
      const { data } = decodePng(cropPicture(point, { x0: 0, y0: 0, x1: 1, y1: 1 }, 1, rendition));
      blues.add(data[2]!);
      for (const off of [-1, 0, 1]) {
        const seen = readPixel([data[0]!, data[1]!, data[2]! + off, 255]);
        assert.deepEqual([seen?.code, seen?.rendition], [pictureCode(point), rendition]);
      }
    }
  }
  assert.equal(blues.size, CODE_PERIOD * RENDITIONS.length);
});

test('a colour that no picture has reads as nothing', () => {
  const point = frame('walk', 4);
  const { data } = decodePng(cropPicture(point, { x0: 2000, y0: 1000, x1: 2002, y1: 1002 }, 2, 'tile'));
  assert.equal(readPixel([0, 0, 0, 255]), null);
  assert.equal(readPixel([255, 255, 255, 255]), null);
  assert.equal(readPixel([0, 0, 0, 0]), null);
  assert.equal(readPixel([data[0]!, data[1]!, 7, 255]), null);
  assert.equal(readPixel([data[0]!, data[1]!, 248, 255]), null);
  assert.equal(readPixel([data[0]!, data[1]!, data[2]!, 254]), null);
  assert.deepEqual(readPixel([data[0]!, data[1]!, data[2]!]), readPixel(data));
  assert.deepEqual(readPixel(data, 12), { code: pictureCode(point), rendition: 'tile', u: data[12]! / 255, v: data[13]! / 255 });
});

const TEXTURES: Sheet[] = [
  crop(frame('small-pano', 2), cell(frame('small-pano', 2), 6, 1), 360, 'tile'),
  crop(frame('main-east', 20), whole(frame('main-east', 20)), 128, 'base'),
  crop(frame('cross-phone', 9), whole(frame('cross-phone', 9)), 128, 'base'),
  crop(frame('rig', 5), whole(frame('rig', 5)), 32, 'placeholder'),
];

test('a 2x2 box filter keeps the image and reads the middle of the block', () => {
  for (const sheet of TEXTURES) assertWithinTolerance(sheet, 0.5, 0.5);
});

test('a mip level and the one after it read like the picture they were made from', () => {
  for (const sheet of TEXTURES) {
    const first = halve(sheet);
    assertWithinTolerance(first);
    assertWithinTolerance(halve(first));
  }
});

test('a bilinear sample reads the place between the texels, on the picture and on its mip levels', () => {
  const fractions: [number, number][] = [[0.5, 0], [0, 0.5], [0.25, 0.75], [0.9, 0.3]];
  for (const sheet of TEXTURES) {
    for (const level of [sheet, halve(sheet), halve(halve(sheet))]) {
      for (const [tx, ty] of fractions) assertWithinTolerance(level, tx, ty);
    }
  }
});

test('every mip level reads within the bound for its depth, and the deep ones are past the bound for two levels', () => {
  const rig = frame('rig', 5);
  const east = frame('main-east', 3);
  const sheets = [...TEXTURES, crop(rig, cell(rig, 3, 2), 1024, 'tile'), crop(east, cell(east, 5, 2), 960, 'tile')];
  const fractions: [number, number][] = [[0, 0], [0.5, 0.5], [0.25, 0.75], [0.9, 0.3]];
  const worst: number[] = [];
  for (const sheet of sheets) {
    let level = sheet;
    for (let mips = 0; level.picture.width >= 2 && level.picture.height >= 2; mips++) {
      for (const [tx, ty] of fractions) {
        const { misread, error } = read(level, tx, ty);
        assert.equal(misread, 0);
        assert.ok(error <= positionTolerance(mips) + EPS, `mip level ${mips} is off by ${error * 255} levels`);
        worst[mips] = Math.max(worst[mips] ?? 0, error);
      }
      level = halve(level);
    }
  }
  assert.ok(worst.length >= 8);
  assert.ok(worst.slice(0, 3).every((error) => error <= POSITION_TOLERANCE + EPS));
  assert.ok(worst.slice(3).some((error) => error > POSITION_TOLERANCE + LEVEL / 10));

  assert.equal(positionTolerance(0), LEVEL);
  assert.equal(positionTolerance(2), POSITION_TOLERANCE);
  assert.equal(positionTolerance(5), 3.5 * LEVEL);
  for (const depth of [-1, 0.5, Number.NaN]) assert.throws(() => positionTolerance(depth), RangeError);
});

test('a 1024 px tile is written as one row of steps and rows that mostly repeat the row above', () => {
  const point = frame('rig', 9);
  const file = cropPicture(point, cell(point, 3, 1), 1024, 'tile');
  const row = 1 + 3 * 1024;
  const scanlines = inflateSync(file.subarray(41, 41 + file.readUInt32BE(33)));
  assert.equal(scanlines.length, 1024 * row);
  assert.equal(scanlines[0], 1);
  let repeated = 0;
  for (let y = 1; y < 1024; y++) {
    assert.equal(scanlines[y * row], 2);
    if (scanlines.subarray(y * row + 1, (y + 1) * row).every((byte) => byte === 0)) repeated++;
  }
  assert.ok(repeated > 900 && repeated < 1023);
  assert.ok(file.length < scanlines.length / 100);
  assertExact({ point, rendition: 'tile', box: cell(point, 3, 1), picture: decodePng(file) });
});

test('the PNG reader gives back what the plain encoder was given', () => {
  const colour = (x: number, y: number): [number, number, number] => [(37 * x + 101 * y) % 256, (x * y) % 256, 255 - x];
  const picture = decodePng(png(5, 4, colour));
  assert.deepEqual([picture.width, picture.height], [5, 4]);
  for (let y = 0; y < 4; y++) {
    for (let x = 0; x < 5; x++) {
      const at = 4 * (5 * y + x);
      assert.deepEqual([...picture.data.subarray(at, at + 4)], [...colour(x, y), 255]);
    }
  }
});

test('the PNG reader refuses a damaged file and a kind of PNG it does not know', () => {
  const file = cropPicture(frame('lane'), { x0: 0, y0: 0, x1: 64, y1: 64 }, 64, 'tile');
  assert.equal(decodePng(file).width, 64);

  const damaged = Buffer.from(file);
  damaged[damaged.length - 20]! ^= 1;
  assert.throws(() => decodePng(damaged), /checksum/);

  const grey = Buffer.from(file);
  grey[25] = 0;
  grey.writeUInt32BE(crc32(grey.subarray(12, 29)), 29);
  assert.throws(() => decodePng(grey), /8-bit RGB/);

  assert.throws(() => decodePng(file.subarray(0, file.length - 12)));
  assert.throws(() => decodePng(Buffer.from('GIF89a')), /Not a PNG/);
});

test('the fixed set is written as files a page can load by name', () => {
  const dir = mkdtempSync(join(tmpdir(), 'viewer-pictures-'));
  try {
    assert.equal(writeTestAssets(dir), dir);
    for (const [name, picture] of [['pano', PANORAMA], ['photo', PHOTO]] as const) {
      const open = (file: string): DecodedPicture => decodePng(readFileSync(join(dir, name, file)));
      const named = (file: string): unknown => {
        const { width, height, data } = open(file);
        const seen = readPixel(data, data.length - 4);
        return [width, height, seen?.code, seen?.rendition, seen && seen.u > 0.97 && seen.v > 0.97];
      };
      const { index, cols, rows, tile } = picture;
      const small = (64 * picture.height) / picture.width;
      assert.deepEqual(named('placeholder.png'), [64, small, index, 'placeholder', true]);
      assert.deepEqual(named('base.png'), [512, 8 * small, index, 'base', true]);
      assert.deepEqual(named('file.png'), [picture.width, picture.height, index, 'fallback', true]);
      assert.deepEqual(named(`tiles/${cols - 1}_${rows - 1}.png`), [tile, tile, index, 'tile', true]);
      const first = readPixel(open('tiles/0_0.png').data);
      assert.ok(first && first.u < 0.01 && first.v < 0.01);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
