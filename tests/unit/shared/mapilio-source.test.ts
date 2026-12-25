import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isImageHost, isThrottled } from '../../../src/shared/image-host.ts';
import { mapilioFileUrl, mapilioSource } from '../../../src/shared/mapilio-source.ts';
import type { ImageLevel, ImageSource } from '../../../src/types/index.ts';

const HASH = 'invented0hash';
const CROP = `https://cdn.mapilio.com/v2/im/extract/${HASH}/frame-0001.jpg`;
const FILE = `https://cdn.mapilio.com/ai/im/${HASH}/frame-0001.jpg`;

const source = (width: number, height: number): ImageSource => mapilioSource({ hash: HASH, filename: 'frame-0001.jpg', width, height });

function tiles(image: ImageSource, level: ImageLevel): string[] {
  const urls: string[] = [];
  const across = image.width / level.width;
  const down = image.height / level.height;
  for (let row = 0; row < level.rows!; row++) {
    for (let col = 0; col < level.cols!; col++) {
      const left = col * level.tileWidth!;
      const top = row * level.tileHeight!;
      const right = Math.min(left + level.tileWidth!, level.width);
      const bottom = Math.min(top + level.tileHeight!, level.height);
      const values: Record<string, number> = {
        x0: Math.round(left * across),
        y0: Math.round(top * down),
        x1: Math.round(right * across),
        y1: Math.round(bottom * down),
        h: bottom - top,
      };
      urls.push(level.url.replace(/\{(\w+)\}/g, (_, name: string) => String(values[name])));
    }
  }
  return urls;
}

test('a 7680x3840 panorama has a base, a half-resolution grid and a native grid', () => {
  const image = source(7680, 3840);
  assert.deepEqual(image, {
    key: `${HASH}/frame-0001.jpg`,
    width: 7680,
    height: 3840,
    levels: [
      { width: 2048, height: 1024, url: `${CROP}/7680/3840/0/0/1024`, route: 'crop' },
      {
        width: 3840,
        height: 1920,
        url: `${CROP}/{x1}/{y1}/{x0}/{y0}/{h}`,
        tileWidth: 960,
        tileHeight: 960,
        cols: 4,
        rows: 2,
        route: 'crop',
        anyRect: true,
      },
      {
        width: 7680,
        height: 3840,
        url: `${CROP}/{x1}/{y1}/{x0}/{y0}/{h}`,
        tileWidth: 960,
        tileHeight: 960,
        cols: 8,
        rows: 4,
        route: 'crop',
        anyRect: true,
      },
    ],
    poster: `${CROP}/5760/3840/1920/0/512`,
    fallback: { url: FILE, width: 7680, height: 3840, route: 'file' },
    throttled: true,
    maxConcurrent: 3,
    credentials: 'omit',
  });

  const half = tiles(image, image.levels[1]!);
  assert.equal(half.length, 8);
  assert.equal(half[0], `${CROP}/1920/1920/0/0/960`);
  assert.equal(half[7], `${CROP}/7680/3840/5760/1920/960`);

  const native = tiles(image, image.levels[2]!);
  assert.equal(native.length, 32);
  assert.equal(native[0], `${CROP}/960/960/0/0/960`);
  assert.equal(native[9], `${CROP}/1920/1920/960/960/960`);
  assert.equal(native[31], `${CROP}/7680/3840/6720/2880/960`);
});

test('a panorama uses a closed set of URLs', () => {
  const all = (image: ImageSource): Set<string> =>
    new Set([image.levels[0]!.url, image.poster!, image.fallback!.url, ...image.levels.slice(1).flatMap((level) => tiles(image, level))]);
  assert.equal(all(source(7680, 3840)).size, 43);
  assert.equal(all(source(5376, 2688)).size, 35);
});

test('a 5376x2688 panorama has no half-resolution grid', () => {
  const image = source(5376, 2688);
  assert.equal(image.levels.length, 2);
  assert.deepEqual(image.levels[0], { width: 2048, height: 1024, url: `${CROP}/5376/2688/0/0/1024`, route: 'crop' });
  const { tileWidth, tileHeight, cols, rows } = image.levels[1]!;
  assert.deepEqual([tileWidth, tileHeight, cols, rows], [672, 672, 8, 4]);
  assert.equal(tiles(image, image.levels[1]!)[8], `${CROP}/672/1344/0/672/672`);
  assert.equal(image.poster, `${CROP}/4032/2688/1344/0/512`);
});

test('the cell of a panorama is an eighth of its width, up to 1024 px', () => {
  const grid = (width: number): (number | undefined)[] => {
    const { tileWidth, cols, rows } = source(width, width / 2).levels.slice(-1)[0]!;
    return [tileWidth, cols, rows];
  };
  assert.deepEqual(grid(4096), [512, 8, 4]);
  assert.deepEqual(grid(5760), [720, 8, 4]);
  assert.deepEqual(grid(8192), [1024, 8, 4]);
  assert.deepEqual(grid(11008), [688, 16, 8]);
  assert.deepEqual(
    source(11008, 5504).levels.map((level) => level.cols),
    [undefined, 8, 16],
  );
});

test('a 4000x2256 photo is cut into cells of 1024 px with a partial last column and row', () => {
  const image = source(4000, 2256);
  assert.equal(image.levels.length, 3);
  assert.deepEqual(image.levels[0], { width: 1816, height: 1024, url: `${CROP}/4000/2256/0/0/1024`, route: 'crop' });
  const { width, height, tileWidth, tileHeight, cols, rows } = image.levels[2]!;
  assert.deepEqual([width, height, tileWidth, tileHeight, cols, rows], [4000, 2256, 1024, 1024, 4, 3]);
  const urls = tiles(image, image.levels[2]!);
  assert.equal(urls.length, 12);
  assert.equal(urls[0], `${CROP}/1024/1024/0/0/1024`);
  assert.equal(urls[3], `${CROP}/4000/1024/3072/0/1024`);
  assert.equal(urls[11], `${CROP}/4000/2256/3072/2048/208`);
  assert.equal(image.poster, `${CROP}/4000/2256/0/0/512`);
});

test('between the base of a photo and its full size lie the halves that are larger than the base', () => {
  const widths = (width: number, height: number): number[] => source(width, height).levels.map((level) => level.width);
  assert.deepEqual(widths(4032, 3024), [1365, 2016, 4032]);
  assert.deepEqual(widths(3001, 4001), [768, 1501, 3001]);
  assert.deepEqual(widths(5184, 3888), [1365, 2592, 5184]);
  assert.deepEqual(widths(8000, 6000), [1365, 2000, 4000, 8000]);
  assert.deepEqual(widths(3840, 2160), [1820, 1920, 3840]);
  assert.deepEqual(widths(3800, 2138), [1820, 3800]);
  assert.deepEqual(widths(2592, 1944), [1365, 2592]);
  assert.deepEqual(widths(2100, 500), [2045, 2100]);
});

test('a panorama that does not divide evenly keeps its boxes on whole pixels', () => {
  const image = source(5500, 2750);
  const { tileWidth, cols, rows } = image.levels[1]!;
  assert.deepEqual([tileWidth, cols, rows], [688, 8, 4]);
  const urls = tiles(image, image.levels[1]!);
  assert.equal(urls[0], `${CROP}/688/688/0/0/688`);
  assert.equal(urls[31], `${CROP}/5500/2750/4816/2064/686`);
  assert.equal(image.poster, `${CROP}/4125/2750/1375/0/512`);

  const odd = source(7702, 3851);
  assert.deepEqual([odd.levels[1]!.width, odd.levels[1]!.height, odd.levels[1]!.cols, odd.levels[1]!.rows], [3851, 1926, 4, 2]);
  assert.equal(odd.poster, `${CROP}/5776/3851/1926/0/512`);
  for (const level of [...image.levels, ...odd.levels]) {
    for (const size of [level.width, level.height, level.tileWidth ?? 0]) assert.ok(Number.isInteger(size));
  }
});

test('a photo of at most 2048 px has its full frame as the only level', () => {
  const image = source(1920, 1080);
  assert.deepEqual(image.levels, [{ width: 1920, height: 1080, url: `${CROP}/1920/1080/0/0/1080`, route: 'crop' }]);
  assert.equal(image.poster, `${CROP}/1920/1080/0/0/512`);
  assert.equal(source(480, 360).poster, `${CROP}/480/360/0/0/360`);
});

test('no base is longer than 2048 px', () => {
  for (const [width, height] of [[1944, 2592], [2268, 4032], [9000, 2000], [3840, 1920], [2049, 2048]] as const) {
    const { levels } = source(width, height);
    assert.ok(Math.max(levels[0]!.width, levels[0]!.height) <= 2048, `${width}x${height}`);
    assert.ok(levels.length > 1);
  }
  assert.equal(source(9000, 2000).levels[0]!.url, `${CROP}/9000/2000/0/0/455`);
});

test('the crop route gets the extension in lower case, the file route the stored name', () => {
  const image = mapilioSource({ hash: HASH, filename: 'Trip.One.JPG', width: 1920, height: 1080 });
  assert.equal(image.levels[0]!.url, `https://cdn.mapilio.com/v2/im/extract/${HASH}/Trip.One.jpg/1920/1080/0/0/1080`);
  assert.equal(image.fallback!.url, `https://cdn.mapilio.com/ai/im/${HASH}/Trip.One.JPG`);
  assert.equal(image.key, `${HASH}/Trip.One.JPG`);
});

test('names are escaped, so that they add neither a path nor a placeholder', () => {
  const filename = 'a b/{x0}?.jpg';
  const image = mapilioSource({ hash: HASH, filename, width: 4000, height: 2256 });
  assert.ok(image.levels[1]!.url.startsWith(`https://cdn.mapilio.com/v2/im/extract/${HASH}/a%20b%2F%7Bx0%7D%3F.jpg/{x1}/`));
  assert.equal(mapilioFileUrl({ hash: HASH, filename }), `https://cdn.mapilio.com/ai/im/${HASH}/a%20b%2F%7Bx0%7D%3F.jpg`);
});

test('one rule tells the public image host from every other', () => {
  const file = { url: 'https://cdn.mapilio.com/ai/im/h/f.jpg', width: 1, height: 1 };
  const plain: ImageSource = { key: 'a', width: 1, height: 1, levels: [{ ...file, url: '/a.jpg' }] };
  assert.equal(isThrottled(plain), false);
  assert.equal(isThrottled({ ...plain, throttled: true }), true);
  assert.equal(isThrottled({ ...plain, throttled: false, levels: [file] }), true);
  assert.equal(isThrottled({ ...plain, fallback: file }), true);
  assert.deepEqual(['https://cdn.mapilio.com', 'http://cdn.mapilio.com/x', '/x', '', 'https://', 'https://geo.mapilio.com'].map(isImageHost), [true, true, false, false, false, false]);
});

test('another image host is not throttled', () => {
  const options = { hash: HASH, filename: 'frame-0001.jpg', width: 7680, height: 3840 };
  const image = mapilioSource({ ...options, imageHost: 'https://cache.example.org/photos/' });
  assert.equal(image.levels[0]!.url, `https://cache.example.org/photos/v2/im/extract/${HASH}/frame-0001.jpg/7680/3840/0/0/1024`);
  assert.equal(image.fallback!.url, `https://cache.example.org/photos/ai/im/${HASH}/frame-0001.jpg`);
  assert.deepEqual([image.throttled, image.maxConcurrent], [false, 6]);

  assert.equal(mapilioSource({ ...options, imageHost: 'https://cdn.mapilio.com.example.org' }).throttled, false);
  assert.equal(mapilioSource({ ...options, imageHost: 'https://example.org/cdn.mapilio.com' }).throttled, false);
  assert.equal(mapilioSource({ ...options, imageHost: '/photos' }).throttled, false);
});

test('the default host is throttled however it is spelled', () => {
  const spellings = [
    'https://cdn.mapilio.com/',
    'https://CDN.mapilio.com',
    'https://cdn.mapilio.com:443',
    '//cdn.mapilio.com',
    'https://cdn.mapilio.com.',
    'https://user@cdn.mapilio.com',
    'https:\\\\cdn.mapilio.com',
  ];
  for (const imageHost of spellings) {
    const image = mapilioSource({ hash: HASH, filename: 'frame-0001.jpg', width: 7680, height: 3840, imageHost });
    assert.deepEqual([image.throttled, image.maxConcurrent], [true, 3], imageHost);
  }
});

test('an image host may have the name of a route in its path', () => {
  const imageHost = 'https://cache.example.org/ai/im/mirror';
  const image = mapilioSource({ hash: HASH, filename: 'frame-0001.jpg', width: 1920, height: 1080, imageHost });
  assert.equal(image.levels[0]!.url, `${imageHost}/v2/im/extract/${HASH}/frame-0001.jpg/1920/1080/0/0/1080`);
  assert.equal(image.fallback!.url, `${imageHost}/ai/im/${HASH}/frame-0001.jpg`);
});

test('a size cut out of a text counts as a number', () => {
  const [width, height] = '7680x3840'.split('x') as unknown as [number, number];
  assert.deepEqual(source(width, height), source(7680, 3840));
});

test('a size that is not a positive whole number is refused', () => {
  const sizes: [unknown, unknown][] = [[0, 0], [7680, 0], [-7680, -3840], [7680.5, 3840], [1920, 1080.5], [0.5, 0.5], [NaN, 3840], [Infinity, 3840], [7680, undefined], [null, 3840], ['7680x3840', 3840], ['', '']];
  for (const [width, height] of sizes) {
    assert.throws(() => source(width as number, height as number), { name: 'ViewerError', code: 'invalid_options' }, `${width} x ${height}`);
  }
});

test('an image without a hash or a file name is refused', () => {
  const size = { width: 7680, height: 3840 };
  const files = [{ hash: '', filename: 'frame-0001.jpg' }, { hash: HASH, filename: '' }, { filename: 'frame-0001.jpg' }, { hash: HASH, filename: null }] as { hash: string; filename: string }[];
  for (const file of files) {
    assert.throws(() => mapilioSource({ ...file, ...size }), { name: 'ViewerError', code: 'invalid_options' }, JSON.stringify(file));
    assert.throws(() => mapilioFileUrl(file), { name: 'ViewerError', code: 'invalid_options' }, JSON.stringify(file));
  }
  assert.equal(mapilioFileUrl({ hash: HASH, filename: 'frame-0001.jpg', width: 0 } as { hash: string; filename: string }), FILE);
});

test('the derivative route is never used', () => {
  for (const [width, height] of [[7680, 3840], [4000, 2256], [640, 480]] as const) {
    for (const url of JSON.stringify(source(width, height)).match(/https:[^"]+/g)!) {
      assert.match(new URL(url).pathname, /^\/(v2\/im\/extract|ai\/im)\//);
    }
  }
});
