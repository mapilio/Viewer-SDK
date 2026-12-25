import type { ImageLevel, ImageSource } from '../types/index.ts';
import { clamp } from './angles.ts';
import { isPanoramic } from './camera.ts';
import { ViewerError } from './errors.ts';
import { IMAGE_HOST, isImageHost } from './image-host.ts';

interface StoredFile {
  hash: string;
  filename: string;
  imageHost?: string;
}

function check(valid: unknown): void {
  if (!valid) throw new ViewerError('invalid_options', 'Invalid image');
}

function address({ hash, filename, imageHost = 'https://' + IMAGE_HOST }: StoredFile, route: string): string {
  check(hash && filename);
  return `${imageHost.replace(/\/+$/, '')}/${route}/${encodeURIComponent(hash)}/${encodeURIComponent(filename)}`;
}

/**
 * URL of the stored file, for images without a usable size: pass it as `ImageDescriptor.url`. Throws a
 * ViewerError 'invalid_options' when `hash` or `filename` is empty.
 */
export function mapilioFileUrl(options: { hash: string; filename: string; imageHost?: string }): string {
  return address(options, 'ai/im');
}

/**
 * The image source for a picture on the Mapilio image host. Every rendition is a crop the host cuts on
 * request, except the fallback, which is the stored file; never the /im route. Throws a ViewerError
 * 'invalid_options' when `hash` or `filename` is empty, or when `width` or `height` is not a positive integer.
 */
export function mapilioSource(options: {
  hash: string;
  filename: string;
  width: number;
  height: number;
  imageHost?: string;
}): ImageSource {
  // Sizes that come out of a 'WIDTHxHEIGHT' text may still be strings.
  const width = +options.width;
  const height = +options.height;
  check(width > 0 && height > 0 && (width % 1) + (height % 1) === 0);
  const file = address(options, 'ai/im');
  // The crop route knows a file by its name with the extension in lower case, however it is stored.
  const crop = address(options, 'v2/im/extract').replace(/\.\w+$/, (extension) => extension.toLowerCase()) + '/';
  const panorama = isPanoramic(width, height);
  // The renderer takes cells of at most 1024 px. A panorama has eight columns, or sixteen where they would be larger.
  const cell = panorama ? Math.ceil(width / (width > 8192 ? 16 : 8)) : 1024;
  /** The image at a fraction of its size, in square cells of which the last column and row may be smaller. */
  const grid = (scale: number): ImageLevel => {
    const w = Math.ceil(width / scale);
    const h = Math.ceil(height / scale);
    return {
      width: w,
      height: h,
      url: `${crop}{x1}/{y1}/{x0}/{y0}/{h}`,
      route: 'crop',
      tileWidth: cell,
      tileHeight: cell,
      cols: Math.ceil(w / cell),
      rows: Math.ceil(h / cell),
      anyRect: true,
    };
  };

  // No side of a base is longer than 2048 px. A larger image gets one that is at most 1024 px high.
  const small = width <= 2048 && height <= 2048;
  const baseHeight = Math.min(small ? height : 1024, ((2048 * height) / width) | 0);
  const levels: ImageLevel[] = [
    {
      width: Math.round((baseHeight * width) / height),
      height: baseHeight,
      url: `${crop}${width}/${height}/0/0/${baseHeight}`,
      route: 'crop',
    },
  ];
  // Then its halves, as long as they are larger than the base. A photo is seen whole, so half of it is enough for most
  // screens, and comes in one piece. Of a panorama only a part is seen, which is a matter of a few cells anyway.
  // The base of a size that cannot be right has a side of 0 px, and the loader refuses it.
  const halves = panorama ? +(width >= 7680) : clamp(Math.floor(Math.log2(width / levels[0]!.width / 1.05)), 0, 8);
  if (!small) for (let i = halves; i >= 0; i--) levels.push(grid(2 ** i));

  // The poster shows the middle half of a panorama, else the whole frame.
  const left = panorama ? Math.round(width / 4) : 0;
  const throttled = isImageHost(file);
  return {
    width,
    height,
    key: options.hash + '/' + options.filename,
    levels,
    poster: `${crop}${width - left}/${height}/${left}/0/${Math.min(512, height)}`,
    fallback: { url: file, width, height, route: 'file' },
    throttled,
    maxConcurrent: throttled ? 3 : 6,
    credentials: 'omit',
  };
}
