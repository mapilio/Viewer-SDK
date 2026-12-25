import { createImageLoader } from '../../../src/core/load/imageloader.ts';
import type { ImageLoader, TextureStore, TileRef } from '../../../src/core/internal.ts';
import type { DeviceClass, ImageDescriptor } from '../../../src/types/index.ts';

export interface Picture {
  what: string;
  width: number;
  height: number;
  pixel: number[];
}

export interface Harness {
  open(tiles: TileRef[]): void;
  load(image: ImageDescriptor, priority: 0 | 2): Promise<string>;
  show(key: string): void;
  cancel(key: string): void;
  setClass(name: DeviceClass): void;
  pictures: Picture[];
  events: string[];
  options: (ImageBitmapOptions | undefined)[];
  violations: string[];
  unclosed: number;
}

const context = Object.assign(document.createElement('canvas'), { width: 1, height: 1 }).getContext('2d', { willReadFrequently: true })!;
const made: ImageBitmap[] = [];
const decode = window.createImageBitmap.bind(window) as (picture: ImageBitmapSource, ...rest: unknown[]) => Promise<ImageBitmap>;
window.createImageBitmap = (async (picture: ImageBitmapSource, ...rest: unknown[]) => {
  harness.options.push(rest[rest.length - 1] as ImageBitmapOptions);
  const bitmap = await decode(picture, ...rest);
  made.push(bitmap);
  return bitmap;
}) as typeof window.createImageBitmap;

let loader: ImageLoader;
let deviceClass: DeviceClass = 'high';

const harness: Harness = {
  pictures: [],
  events: [],
  options: [],
  violations: [],
  get unclosed() {
    return made.filter((bitmap) => bitmap.width > 0).length;
  },
  open(tiles) {
    const keep = (what: string, bitmap: ImageBitmap): void => {
      const { width, height } = bitmap;
      context.drawImage(bitmap, width >> 1, height >> 1, 1, 1, 0, 0, 1, 1);
      harness.pictures.push({ what, width, height, pixel: [...context.getImageData(0, 0, 1, 1).data] });
    };
    const bases = new Set<string>();
    const resident = new Set<string>();
    const name = ({ level, col, row }: TileRef): string => `${level}/${col}/${row}`;
    let levels = 0;
    const store: TextureStore = {
      get deviceClass() {
        return deviceClass;
      },
      uploadPlaceholder: (_key, bitmap) => keep('placeholder', bitmap),
      uploadBase(key, bitmap) {
        keep('base', bitmap);
        bases.add(key);
      },
      hasBase: (key) => bases.has(key),
      configureTiles: (_key, list) => void (levels = list.length),
      wanted: () => ({ tiles: levels > 1 ? tiles : [], limited: false, steady: true }),
      onWantedChange: () => () => {},
      showTiles: () => {},
      uploadTile(_key, tile, bitmap) {
        keep(name(tile), bitmap);
        bitmap.close();
        resident.add(name(tile));
        return true;
      },
      hasTile: (_key, tile) => resident.has(name(tile)),
      retain: () => {},
      onContextRestored: () => () => {},
    };
    loader = createImageLoader(store, { window });
    loader.onStage((_key, stage, { complete, limited }) => harness.events.push(`${stage} ${complete} ${limited}`));
    loader.onError(({ code }) => harness.events.push(`error ${code}`));
  },
  load: (image, priority) =>
    loader.load(image, priority).then(
      ({ width, height }) => `${width}x${height}`,
      ({ code }: { code: string }) => code,
    ),
  show: (key) => loader.setCurrent(key),
  cancel: (key) => loader.cancel(key),
  setClass: (name) => void (deviceClass = name),
};

document.addEventListener('securitypolicyviolation', ({ violatedDirective }) => harness.violations.push(violatedDirective));
(window as unknown as { harness: Harness }).harness = harness;
