import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cellOf, cellUrl, fileOf, fileSource, imageKey, planOf, withCells } from '../../../../src/core/load/source.ts';
import { mapilioSource } from '../../../../src/shared/mapilio-source.ts';
import type { ImageLevel, ImageSource } from '../../../../src/types/index.ts';

const HOST = 'https://images.example.invalid';
const base: ImageLevel = { width: 2048, height: 1024, url: `${HOST}/base.jpg` };
const grid = (width: number, height: number, tile: number, more: Partial<ImageLevel> = {}): ImageLevel => ({
  width,
  height,
  url: `${HOST}/{z}/{col}_{row}.jpg`,
  tileWidth: tile,
  tileHeight: tile,
  ...more,
});
const source = (...levels: ImageLevel[]): ImageSource => ({ key: 'a', width: 7680, height: 3840, levels: [base, ...levels] });
const invalid = { name: 'ViewerError', code: 'invalid_options' };

test('the crop route gets the box of a square of cells in its own order', () => {
  const image = mapilioSource({ hash: 'h', filename: 'f.JPG', width: 7680, height: 3840, imageHost: HOST });
  assert.equal(cellUrl(image, 0), `${HOST}/v2/im/extract/h/f.jpg/7680/3840/0/0/1024`);
  assert.equal(cellUrl(image, 1, 3, 1), `${HOST}/v2/im/extract/h/f.jpg/7680/3840/3840/0/1920`);
  assert.equal(cellUrl(image, 2, 5, 2), `${HOST}/v2/im/extract/h/f.jpg/5760/2880/3840/960/1920`);
  assert.equal(cellUrl(image, 2, 4, 1), cellUrl(image, 2, 5, 2));
});

test('the horizon of a panorama runs through the middle of a square', () => {
  const rows = (width: number, z: number): number[][] => {
    const image = mapilioSource({ hash: 'h', filename: 'f.jpg', width, height: width / 2, imageHost: HOST });
    return Array.from({ length: image.levels[z]!.rows! }, (_, row) => fileOf(image, z, 0, row)).map(({ y0, y1 }) => [y0, y1]);
  };
  assert.deepEqual(rows(7680, 2), [[0, 960], [960, 2880], [960, 2880], [2880, 3840]]);
  assert.deepEqual(rows(7680, 1), [[0, 3840], [0, 3840]]);
  const [top, middle, bottom] = [[0, 1376], [1376, 4128], [4128, 5504]];
  assert.deepEqual(rows(11_008, 2), [top, top, middle, middle, middle, middle, bottom, bottom]);
  assert.deepEqual(rows(16_384, 2), [[0, 1024], ...[1, 3, 5].flatMap((row) => [0, 0].map(() => [row * 1024, (row + 2) * 1024])), [7168, 8192]]);
});

const squaresOf = (width: number, height: number): { w: number; h: number }[] => {
  const image = mapilioSource({ hash: 'h', filename: 'f.jpg', width, height, imageHost: HOST });
  const z = image.levels.length - 1;
  const { cols, rows, tileWidth } = image.levels[z]!;
  const squares = new Map<string, { w: number; h: number }>();
  for (let row = 0; row < rows!; row++) {
    for (let col = 0; col < cols!; col++) {
      const cell = cellOf(image, z, col, row);
      const square = fileOf(image, z, col, row);
      assert.ok(square.x0 <= cell.x0 && square.y0 <= cell.y0 && square.x1 >= cell.x1 && square.y1 >= cell.y1);
      assert.ok(Math.max(square.w, square.h) <= 3072);
      assert.deepEqual([square.w, square.h], [square.x1 - square.x0, square.y1 - square.y0]);
      squares.set(cellUrl(image, z, col, row), square);
    }
  }
  return [...squares.values()];
};

test('the squares of a photo cover it once', () => {
  const sizes = [[4032, 3024], [5184, 3888], [3001, 4001], [7680, 3840], [5376, 2688], [11_008, 5504], [2049, 3073], [6000, 4000], [2560, 1440]] as const;
  for (const [width, height] of sizes) {
    assert.equal(squaresOf(width, height).reduce((sum, { w, h }) => sum + w * h, 0), width * height, `${width}x${height}`);
  }
});

test('a narrow rest at the edge of a photo is no request of its own', () => {
  const files = [[4032, 2268, 2], [4000, 2256, 2], [3840, 2160, 2], [4032, 3024, 2], [3024, 4032, 2], [2560, 1440, 1], [5312, 2988, 3], [5184, 3888, 6]] as const;
  for (const [width, height, count] of files) assert.equal(squaresOf(width, height).length, count, `${width}x${height}`);
  assert.deepEqual(squaresOf(4032, 2268).map(({ w, h }) => [w, h]), [[2048, 2268], [1984, 2268]]);
  for (const { w, h } of squaresOf(7681, 5377)) assert.ok(Math.min(w, h) > 1024);
});

test('half of a photo comes in one piece', () => {
  for (const [width, height] of [[4032, 3024], [3000, 4000], [3264, 2448]] as const) {
    const image = planOf({ source: mapilioSource({ hash: 'h', filename: 'f.jpg', width, height, imageHost: HOST }) });
    const { cols, rows } = image.levels[1]!;
    const urls = Array.from({ length: cols! * rows! }, (_, i) => cellUrl(image, 1, i % cols!, Math.floor(i / cols!)));
    assert.equal(urls.length, 4);
    assert.deepEqual([...new Set(urls)], [`${HOST}/v2/im/extract/h/f.jpg/${width}/${height}/0/0/${height / 2}`]);
  }
});

test('a level that can be cut anywhere has a corner and no column or row in its URL', () => {
  const url = `${HOST}/{x0},{y0},{w},{h}.jpg`;
  assert.equal(planOf({ source: source(grid(7680, 3840, 960, { url, anyRect: true })) }).levels[1]!.anyRect, true);
  for (const name of ['col', 'row']) {
    assert.throws(() => planOf({ source: source(grid(7680, 3840, 960, { url: `${url}?{${name}}`, anyRect: true })) }), invalid);
  }
  for (const name of ['{x0}', '{y0}']) {
    assert.throws(() => planOf({ source: source(grid(7680, 3840, 960, { url: url.replace(name, '0'), anyRect: true })) }), invalid);
  }
});

test('every variable of a template is filled in, and nothing else is touched', () => {
  const url = `${HOST}/{z}/{col}/{row}/{x0}/{y0}/{x1}/{y1}/{w}/{h}/{other}/{col}`;
  const image = source(grid(3840, 1920, 960, { url }));
  assert.equal(cellUrl(image, 1, 2, 1), `${HOST}/1/2/1/3840/1920/5760/3840/960/960/{other}/2`);
  assert.equal(cellUrl({ ...image, levels: [{ ...base, url: `${HOST}/{x1}x{y1}/{w}x{h}` }] }, 0), `${HOST}/7680x3840/2048x1024`);
});

test('the last column and row may be smaller', () => {
  const image = { key: 'a', width: 4000, height: 2256, levels: [base, grid(4000, 2256, 1024)] };
  assert.deepEqual(cellOf(image, 1, 3, 2), { x0: 3072, y0: 2048, x1: 4000, y1: 2256, w: 928, h: 208 });
});

test('cells lie on whole native pixels and cover the image once, whatever the scale', () => {
  for (const [width, height, scale] of [[7681, 3841, 2], [5000, 3333, 3], [1001, 777, 1], [4097, 2049, 4]] as const) {
    const w = Math.ceil(width / scale);
    const h = Math.ceil(height / scale);
    const image = { key: 'a', width, height, levels: [base, grid(w, h, 256)] };
    const cols = Math.ceil(w / 256);
    const rows = Math.ceil(h / 256);
    let area = 0;
    for (let row = 0; row < rows; row++) {
      for (let col = 0; col < cols; col++) {
        const cell = cellOf(image, 1, col, row);
        assert.ok(Object.values(cell).every(Number.isInteger));
        if (col) assert.equal(cell.x0, cellOf(image, 1, col - 1, row).x1);
        if (row) assert.equal(cell.y0, cellOf(image, 1, col, row - 1).y1);
        area += (cell.x1 - cell.x0) * (cell.y1 - cell.y0);
      }
    }
    assert.equal(area, width * height);
    const last = cellOf(image, 1, cols - 1, rows - 1);
    assert.deepEqual([last.x1, last.y1], [width, height]);
  }
});

test('the key is that of the source, else the id, else the url', () => {
  assert.equal(imageKey({ id: 1, url: 'u', source: source() }), 'a');
  assert.equal(imageKey({ id: 7, url: 'u' }), '7');
  assert.equal(imageKey({ url: 'u' }), 'u');
});

test('a plan has every default', () => {
  const plan = planOf({ source: source() });
  assert.deepEqual(plan.timeouts, { base: 5000, tile: 3000, fallback: 10000, stall: 4000 });
  assert.equal(plan.maxConcurrent, 6);
  assert.equal(planOf({ source: { ...source(), throttled: true } }).maxConcurrent, 3);
  assert.equal(planOf({ source: { ...source(), maxConcurrent: 20 } }).maxConcurrent, 6);
  assert.equal(planOf({ source: { ...source(), maxConcurrent: 0 } }).maxConcurrent, 1);
  assert.equal(planOf({ source: { ...source(), maxConcurrent: Infinity } }).maxConcurrent, 6);
  assert.equal(planOf({ source: { ...source(), maxConcurrent: 2.5 } }).maxConcurrent, 2);
  assert.equal(planOf({ source: { ...source(), maxConcurrent: NaN } }).maxConcurrent, 1);
  assert.deepEqual(planOf({ source: { ...source(), timeouts: { tile: 9, base: undefined } } }).timeouts, { base: 5000, tile: 9, fallback: 10000, stall: 4000 });
});

test('a photo that is hardly more than a line is refused', () => {
  for (const [width, height] of [[1, 2049], [2, 5000], [5000, 2], [3000, 1]] as const) {
    const image = mapilioSource({ hash: 'h', filename: 'f.jpg', width, height, imageHost: HOST });
    assert.ok(image.levels.length <= 10, `${width} x ${height}`);
    assert.throws(() => planOf({ source: image }), invalid, `${width} x ${height}`);
  }
});

test('columns and rows are filled in where the manifest leaves them out', () => {
  const { levels } = planOf({ source: source(grid(3840, 1920, 960), grid(7680, 3840, 960)) });
  assert.deepEqual(levels.map(({ cols, rows }) => [cols, rows]), [[undefined, undefined], [4, 2], [8, 4]]);
});

test('a level may be a half that was rounded, whatever that makes of its columns', () => {
  const { levels } = planOf({ source: source(grid(1501, 2001, 1024), grid(3001, 4001, 1024)) });
  assert.deepEqual(levels.map(({ cols, rows }) => [cols, rows]), [[undefined, undefined], [2, 2], [3, 4]]);
  assert.throws(() => planOf({ source: source(grid(1503, 2001, 1024), grid(3001, 4001, 1024)) }), invalid);
});

test('an image without a manifest has a single file of unknown size', () => {
  const { key, width, levels } = planOf({ id: 'x', url: `${HOST}/a.jpg` });
  assert.deepEqual([key, width, levels.length, levels[0]!.url], ['x', 0, 1, `${HOST}/a.jpg`]);
});

test('a single file is a manifest whatever its size, and stays as it was given', () => {
  const file = fileSource({ id: 'x', url: `${HOST}/a.jpg` }, { width: 8000, height: 4000 });
  assert.deepEqual([file.key, file.width, file.height, file.throttled], ['x', 8000, 4000, false]);
  const plan = planOf({ id: 'other', source: file });
  assert.deepEqual([plan.key, plan.levels], ['x', file.levels]);
});

test('a file of the public image host is always loaded with care', () => {
  const url = 'https://cdn.mapilio.com/ai/im/h/f.jpg';
  const own = source(grid(7680, 3840, 960));
  const plans = [
    planOf({ url }),
    planOf({ url: 'https://CDN.mapilio.com./v2/im/extract/h/f.jpg/7680/3840/0/0/1024' }),
    planOf({ source: { ...own, throttled: false, maxConcurrent: 6, fallback: { url, width: 1, height: 1 } } }),
    planOf({ source: { ...own, levels: [{ ...base, url }] } }),
  ];
  for (const { throttled, maxConcurrent } of plans) assert.deepEqual([throttled, maxConcurrent], [true, 3]);
  assert.equal(planOf({ source: { ...own, fallback: { url, width: 1, height: 1 }, maxConcurrent: 1 } }).maxConcurrent, 1);
  for (const other of ['/photos/a.jpg', 'https://cdn.mapilio.com.example.org/a.jpg', 'https://cache.example.org/a.jpg?from=cdn.mapilio.com']) {
    assert.deepEqual([planOf({ url: other }).throttled, planOf({ url: other }).maxConcurrent], [false, 6]);
  }
});

const broken: Record<string, ImageSource> = {
  'no levels': { ...source(), levels: [] },
  'no key': { ...source(), key: '' },
  'no size': { ...source(), width: 0 },
  'a size that is not whole': { ...source(), height: 1.5 },
  'a base with cells': source(),
  'a base that is too large': { ...source(grid(7680, 3840, 960)), levels: [{ ...base, width: 4096 }, grid(7680, 3840, 960)] },
  'a level without a url': source(grid(7680, 3840, 960, { url: '' })),
  'a cell without a height': source(grid(7680, 3840, 960, { tileHeight: undefined })),
  'a base that is too large among levels with cells': { ...source(), levels: [{ ...base, width: 8000 }, base, grid(7680, 3840, 960)] },
  'column counts that do not fit each other': source(grid(2880, 1440, 960), grid(7680, 3840, 960)),
  'tile levels that do not ascend': source(grid(7680, 3840, 960), grid(3840, 1920, 960)),
};
broken['a base with cells']!.levels = [grid(2048, 1024, 512)];

for (const [what, image] of Object.entries(broken)) {
  test(`a manifest with ${what} is refused`, () => {
    assert.throws(() => planOf({ source: image }), invalid);
  });
}

test('an image needs a source or a url', () => {
  assert.throws(() => planOf({ id: 'x' }), invalid);
});

const file = (width: number, height: number): ImageLevel => ({ width, height, url: `${HOST}/${width}.jpg` });
const levelsOf = (source: ImageSource, side = Infinity): (number | undefined)[][] =>
  withCells(source, side).map(({ width, height, tileWidth, tileHeight, cols, rows }) => (tileWidth ? [width, height, tileWidth, tileHeight, cols, rows] : [width, height]));
const files = (...sizes: [number, number][]): ImageSource => {
  const [width, height] = sizes[sizes.length - 1]!;
  return { key: 'a', width, height, levels: sizes.map((size) => file(...size)) };
};

test('a file larger than a base gets cells of at most 1024 px that fill a row', () => {
  assert.deepEqual(levelsOf(files([2048, 1024], [7680, 3840])), [[2048, 1024], [7680, 3840, 960, 960, 8, 4]]);
  assert.deepEqual(levelsOf(files([2048, 1536], [4000, 3000])), [[2048, 1536], [4000, 3000, 1000, 1000, 4, 3]]);
  assert.deepEqual(levelsOf(files([1536, 2048], [3000, 4000])), [[1536, 2048], [3000, 4000, 1000, 1000, 3, 4]]);
});

test('a base that is too large is made smaller, and its file stays as a level', () => {
  assert.deepEqual(levelsOf(files([8192, 4096])), [[2048, 1024], [8192, 4096, 1024, 1024, 8, 4]]);
  assert.deepEqual(levelsOf(files([2048, 2731])), [[1536, 2048], [2048, 2731, 1024, 1024, 2, 3]]);
  assert.deepEqual(withCells(files([8192, 4096]), Infinity).map(({ url, isFile }) => [url, isFile]), [[`${HOST}/8192.jpg`, true], [`${HOST}/8192.jpg`, true]]);
});

test('files that a base has room for stay as they are', () => {
  for (const size of [[2048, 2048], [1, 1], [640, 480]] as [number, number][]) {
    assert.deepEqual(levelsOf(files(size)), [size]);
    assert.equal(withCells(files(size), Infinity)[0]!.isFile, false);
  }
});

test('files whose sizes are related by powers of two become levels of one grid, others are passed over', () => {
  assert.deepEqual(levelsOf(files([2048, 1024], [4096, 2048], [8192, 4096])), [[2048, 1024], [4096, 2048, 1024, 1024, 4, 2], [8192, 4096, 1024, 1024, 8, 4]]);
  assert.deepEqual(levelsOf(files([2048, 2731], [3000, 4000], [4000, 5333])), [[1536, 2048], [4000, 5333, 1000, 1000, 4, 6]]);
  assert.deepEqual(levelsOf(files([2048, 2731], [4080, 5440])), [[1536, 2048], [4080, 5440, 1020, 1020, 4, 6]]);
  assert.deepEqual(levelsOf({ ...files([2048, 1024], [7680, 3840]), levels: [base, grid(3840, 1920, 960), file(7680, 3840)] }), [
    [2048, 1024],
    [3840, 1920, 960, 960, undefined, undefined],
    [7680, 3840, 960, 960, 8, 4],
  ]);
});

test('a size that was rounded to a whole pixel still counts as half', () => {
  for (const half of [2500, 2501]) {
    assert.deepEqual(levelsOf(files([2048, 1024], [half, half >> 1], [5001, 2501])).map(([width, , , , cols]) => [width, cols]), [[2048, undefined], [half, 3], [5001, 5]]);
  }
  assert.equal(levelsOf(files([2048, 1024], [2502, 1251], [5001, 2501])).length, 2);
  assert.equal(levelsOf(files([1024, 512], [2049, 1025], [4096, 2048])).length, 2);
});

test('no file is decoded larger than the device takes', () => {
  assert.deepEqual(levelsOf(files([2048, 1024], [7680, 3840]), 4096), [[2048, 1024], [4096, 2048, 1024, 1024, 4, 2]]);
  assert.deepEqual(levelsOf(files([2048, 1024], [4096, 2048], [8192, 4096]), 4096), [[2048, 1024], [4096, 2048, 1024, 1024, 4, 2]]);
  assert.deepEqual(levelsOf(files([1536, 2048], [6000, 8000]), 4096), [[1536, 2048], [3072, 4096, 1024, 1024, 3, 4]]);
});

test('the url of a file is filled in for the whole of it', () => {
  const url = `${HOST}/{x0}/{y0}/{x1}/{y1}/{h}`;
  const image = { key: 'a', width: 4096, height: 2048, levels: [{ width: 4096, height: 2048, url }] };
  assert.deepEqual(withCells(image, Infinity).map((level) => level.url), Array(2).fill(`${HOST}/0/0/4096/2048/2048`));
  assert.equal(image.levels[0]!.url, url);
});
