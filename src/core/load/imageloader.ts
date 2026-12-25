// Loads images for one viewer: the placeholder, then the base, then the tiles the view needs, and hands the
// decoded pictures to the texture store.
//
// The stages of an image: 'preview' when a placeholder shows, 'base' when its base is on the GPU, 'sharp' when
// the wanted tiles are there or have failed for good. Every load() with priority 0 reports 'base', also when the
// base was there already. 'sharp' comes for the current image only, and again after a view that needed new tiles.
//
// From load() with priority 0 until setCurrent() with the same key, or until the load fails or is cancelled, the
// viewer counts as moving: both bases are kept, and the image on screen gets no new tiles. The files of those that the
// other one needs are asked for while it is still on its way in, unless somebody only passes.
//
// A tile has a file of its own, or shares one with the tiles beside it where the host cuts any rectangle, or is cut from a
// large one: that of its level, or the stored file while the route of the tiles is out of order or hardly answers. What is
// in the cache or on its way needs no request and waits for nothing that keeps requests back.
//
// A failed load rejects, and the same error goes to onError() unless it only answers the caller. A prefetch that
// fails stays quiet, except when the image is gone.

import { Emitter } from '../../shared/emitter.ts';
import { ViewerError, viewerError } from '../../shared/errors.ts';
import type { CoreOptions, ErrorCode, ImageDescriptor } from '../../types/index.ts';
import type { CreateImageLoader, TileRef } from '../internal.ts';
import { pageRecord } from '../page.ts';
import type { Breaker } from '../page.ts';
import { breakerOf, isBlocked } from './breaker.ts';
import { createFetcher, isOnline } from './fetcher.ts';
import type { Download, DownloadOptions, Place, Places } from './fetcher.ts';
import { tileShare } from './limiter.ts';
import { createCutter, inTurn } from './monolith.ts';
import { cellOf, cellUrl, fileOf, planOf, withCells } from './source.ts';
import type { Plan } from './source.ts';

interface Size {
  width: number;
  height: number;
}

type Stage = 'preview' | 'base' | 'sharp';

interface LoaderEvents {
  stage: [key: string, stage: Stage, detail: { complete: boolean; limited: boolean }];
  error: ViewerError;
  hd: void;
}

interface Entry {
  readonly key: string;
  image: ImageDescriptor;
  source: Plan;
  priority: number;
  /** See EnterOptions. */
  isPassing?: boolean | undefined;
  /** Native size; null while the base is loading. */
  size: Size | null;
  /** Downloads of the base and the preview under way. */
  readonly _downloads: Set<Download>;
  promise: Promise<Size>;
  resolve(size: Size): void;
  reject(error: unknown): void;
}

interface Failure {
  /** So many times in a row. */
  readonly _count: number;
  /** When the file may be asked for again. */
  readonly _retryAt: number;
}

/** What is known about the tiles of the current image since it became current. */
interface Shown {
  readonly _at: number;
  readonly _isOpened?: boolean;
  /** Somebody opened this image, or stayed at the one before it for a while, and will hardly go on at once. */
  readonly _isCalm?: boolean;
  /** Whether the view was steady when it was last looked at, and since when it has been that way. */
  _isSteady: boolean;
  _since: number;
  /** The first level wanted. Another one means that the user has zoomed. */
  _level?: number;
  /** Tile requests sent. */
  _sent: number;
  /** By name of the tile. */
  readonly _downloads: Map<string, Download>;
  /** By URL: the time to try again after a failure, or Infinity when there is no use in that. */
  readonly _failed: Map<string, Failure>;
  readonly _places: Places;
  /** Names of the tiles the store took for this view. Where it makes mip levels itself it has them only a moment later. */
  readonly _placed: Set<string>;
  _isSharp: boolean;
  /** As it was reported last. */
  _isLimited?: boolean;
}

/** One way to a tile, as things stand at the moment: its own file, or a large one it is cut from. */
interface Way {
  readonly _url: string;
  readonly _route: string;
  readonly _timeout: number;
  readonly _isFile?: boolean;
  /** Undefined for a URL that no request can be made for. */
  readonly _breaker?: Breaker;
  /** It takes no request of its own, because the file is in the cache or on its way, or there cannot be one. */
  readonly _isFree: boolean;
  readonly _isShut: boolean;
  /** See tileShare(). */
  readonly _share: number;
  /** No tile takes this way before that. */
  readonly _pausedUntil?: number;
  /** One request at a time, which a tile would keep from the next image. */
  readonly _isNarrow?: boolean;
  readonly _failure: Failure;
}

const NO_FAILURE: Failure = { _count: 0, _retryAt: 0 };

/** How long an image has been current before its tiles are requested where somebody runs through. Who has stayed longer does not. */
const DWELL = 150;
const DWELL_THROTTLED = 500;
/** How long the view has rested by then. */
const REST = 100;
/** A throttled source gives an image only so many tiles in its first moments. */
const CAP_TIME = 2000;
/** So many files with tiles, those for the middle of the view, come before the images beside this one. The others come after them. */
const FIRST = 2;
/** A host may stumble, so the file of a tile is asked for again soon, and once more later. A large file and a host that is asked for too much get only the long wait. */
const RETRY_SOON = 2000;
const RETRY = 30_000;

/** Longest side of a large file as the smallest devices decode it. */
const SMALL_SIDE = 4096;

/** Connections that are not helped by a file many times the size. */
const SLOW_CONNECTION = /save|2g|3g/;

/** Nothing was sent, because the breaker of the route is open. */
const isRefusal = (error: unknown): boolean => (error as ViewerError).code === 'image_route_degraded';

const dwellOf = (throttled?: boolean): number => (throttled ? DWELL_THROTTLED : DWELL);

/** Route of the small file of an image without a manifest. */
const PREVIEW = 'preview';

export const createImageLoader: CreateImageLoader = (store, { window: win, transformRequest }) => {
  const events = new Emitter<LoaderEvents>();
  const fetcher = createFetcher(win, store, transformRequest);
  const page = pageRecord(win);
  const cutPiece = createCutter(page);
  const entries = new Map<string, Entry>();
  /** The opening of a breaker that was reported last. */
  const reported = new Map<Breaker, number>();
  let timer: number | undefined;
  let current: string | null = null;
  let shown: Shown | null = null;
  /** The image being moved to. */
  let target: string | null = null;
  /** When that began. */
  let movedAt = -Infinity;
  /** See `_isCalm` of Shown. */
  let isCalm = false;
  /** Files of its tiles that are asked for ahead, by URL. */
  let ahead = new Map<string, Download>();
  /** The URLs of all that were sent, with those that are not wanted any more. */
  let asked = new Set<string>();
  /** Those that did not come. See `_failed` of Shown. */
  let missed = new Map<string, Failure>();
  let places: Places = new Map();
  let held = false;
  let quality: CoreOptions['quality'];
  let hd = true;
  /** Bytes of the latest base. */
  let weight = 0;
  let isDestroyed = false;

  const now = (): number => win.performance.now();
  /** Not every browser has it. */
  const info = (win.navigator as { connection?: Partial<EventTarget> & { saveData?: boolean; effectiveType?: string } } | undefined)?.connection;

  /** The type of the connection as the browser puts it, or 'save' where the user asked to save data. */
  const connection = (): string => {
    const { saveData, effectiveType = '' } = info || {};
    return saveData ? 'save' : effectiveType;
  };

  const report = (key: string, stage: Stage, complete = true, limited = false): void =>
    events.emit('stage', [key, stage, { complete, limited }]);

  const warn = (breaker: Breaker): void => {
    const { until } = breaker;
    if (until <= now() || reported.get(breaker) === until) return;
    reported.set(breaker, until);
    events.emit('error', viewerError('image_route_degraded'));
  };

  const longestSide = (): number => (store.deviceClass === 'low' ? SMALL_SIDE : Infinity);

  /** Tile requests of an image in its first moments. A view needs up to eight files that hold several tiles, and waits for the last of them. */
  const mostAtFirst = ({ levels }: Plan): number => (levels.some(({ anyRect }) => anyRect) ? 8 : store.deviceClass === 'low' ? 4 : 6);

  const isNarrow = ({ _limiter: limiter }: Place): boolean => limiter.concurrency < 2;

  /** Asks the hook of the host only once where a file is. */
  const placeOf = (url: string, source: Plan, known: Places): Place | null => {
    let place = known.get(url);
    if (place === undefined) known.set(url, (place = fetcher._find(url, source)));
    return place;
  };

  const isLive = (entry: Entry): boolean => entries.get(entry.key) === entry;

  /** Whether a file that nobody waits for is better not asked for now. */
  const isUnwise = (source: Plan): boolean =>
    (!isOnline(win) || /save|2g/.test(connection()) || !!win.document?.hidden) && !fetcher._find(cellUrl(source, 0), source)?._isKnown();

  /**
   * `box`: the part to take, as left, top, width and height. It needs a size as well, even its own: Firefox (seen in 162)
   * gives WebGL the top left corner of the picture instead of a part that was not resized.
   */
  const decode = (picture: ImageBitmapSource, width?: number, height?: number, ...box: number[]): Promise<ImageBitmap> =>
    (win.createImageBitmap as (picture: ImageBitmapSource, ...rest: (number | ImageBitmapOptions)[]) => Promise<ImageBitmap>)(picture, ...box, {
      premultiplyAlpha: 'none',
      colorSpaceConversion: 'default',
      imageOrientation: 'from-image',
      ...(width && { resizeWidth: width, resizeHeight: height, resizeQuality: 'high' }),
    }).catch((cause: unknown) => {
      throw viewerError('image_decode_failed', undefined, { cause });
    });

  type Read = (file: Blob) => Promise<ImageBitmap>;

  const picture = async (download: Download, isWanted: () => boolean, read: Read = decode): Promise<ImageBitmap> => {
    try {
      const file = await download._promise;
      if (!isWanted()) throw new ViewerError('aborted');
      return await read(file);
    } catch (error) {
      if ((error as ViewerError).code === 'image_decode_failed') download._forget();
      if (isWanted()) warn(download._breaker);
      throw error;
    }
  };

  /** Gets a picture of an image that is being loaded. */
  const part = async (entry: Entry, url: string, options: DownloadOptions, read?: Read): Promise<ImageBitmap> => {
    const download = fetcher._get(url, entry.source, options);
    entry._downloads.add(download);
    return picture(download, () => isLive(entry), read).finally(() => entry._downloads.delete(download));
  };

  const showPreview = async (entry: Entry): Promise<void> => {
    const { source, key } = entry;
    const { previewUrl, camera, projection } = entry.image;
    const tiny = source.placeholder;
    // Before the size is known, a picture can be shown only where somebody said what it is.
    if (!tiny && !(previewUrl && (source.width || camera || projection))) return;
    try {
      const bitmap = await (tiny
        ? decode(new Blob([Uint8Array.from(atob(tiny.data), (char) => char.charCodeAt(0))], { type: tiny.type }))
        : part(entry, previewUrl!, { route: PREVIEW, priority: 0, timeout: source.timeouts.base }));
      if (isLive(entry) && !entry.size) {
        store.uploadPlaceholder(key, bitmap);
        report(key, 'preview');
      }
      bitmap.close();
    } catch {
      // The base is on its way.
    }
  };

  const loadBase = async (entry: Entry): Promise<ImageBitmap> => {
    const { source } = entry;
    const { fallback, timeouts } = source;
    const base = source.levels[0]!;
    /** Makes the base from a larger file, or from one of unknown size. */
    const shrink: Read = (file) =>
      inTurn(page, async () => {
        if (!isLive(entry)) throw new ViewerError('aborted');
        if (source.width) return decode(file, source.levels[0]!.width, source.levels[0]!.height);
        const all = await decode(file);
        const { width, height } = all;
        Object.assign(source, { width, height, levels: [{ ...base, width, height }] });
        source.levels = withCells(source, longestSide());
        const [small] = source.levels;
        return small!.isFile ? decode(all, small!.width, small!.height).finally(() => all.close()) : all;
      });
    const ask = (isLast?: boolean): Promise<ImageBitmap> =>
      part(
        entry,
        cellUrl(source, 0),
        { route: base.route || 'base', priority: entry.priority, timeout: timeouts.base, isLast },
        (file) => {
          weight = file.size;
          return (base.isFile || !source.width ? shrink : decode)(file);
        },
      );
    try {
      return await ask();
    } catch (error) {
      const { code } = error as ViewerError;
      if (!isLive(entry) || entry.priority || entry.isPassing || code === 'image_unavailable' || code === 'invalid_options') throw error;
      const isRefused = isRefusal(error);
      if (code === 'timeout' || SLOW_CONNECTION.test(connection())) return ask(isRefused);
      try {
        if (!fallback) throw error;
        return await part(entry, fallback.url, { route: fallback.route || 'fallback', priority: 0, timeout: timeouts.fallback }, shrink);
      } catch (failure) {
        if (!isRefused || !isRefusal(failure) || !isLive(entry)) throw failure;
        return ask(true);
      }
    }
  };

  const failureOf = ({ id }: ImageDescriptor, error: unknown, fatal: boolean): ViewerError => {
    const { code = 'network', status, message } = error as Partial<ViewerError>;
    return viewerError(code === 'timeout' ? 'image_timeout' : code === 'image_route_degraded' ? 'network' : code, message, {
      fatal,
      imageId: id === undefined ? id : String(id),
      status,
      cause: error,
    });
  };

  const fail = (entry: Entry, error: unknown): void => {
    const isMove = !entry.priority;
    const failure = failureOf(entry.image, error, isMove);
    const { code } = failure;
    entries.delete(entry.key);
    if (entry.key === target) target = null;
    retain();
    lookAhead();
    entry.reject(failure);
    if (code === 'image_unavailable' || (isMove && code !== 'invalid_options')) events.emit('error', failure);
    update();
  };

  const begin = async (entry: Entry): Promise<void> => {
    const { key, source } = entry;
    entry.size = null;
    entry.promise = new Promise((resolve, reject) => Object.assign(entry, { resolve, reject }));
    entry.promise.catch(() => {});
    if (!entry.priority) void showPreview(entry);
    try {
      const bitmap = await loadBase(entry);
      if (isLive(entry)) {
        store.uploadBase(key, bitmap);
        entry.size = { width: source.width, height: source.height };
        entry.resolve(entry.size);
        const isCurrent = key === current;
        report(key, 'base');
        // Who heard of it may have moved on.
        if (key === (isCurrent ? current : target) && isLive(entry)) store.configureTiles(key, source.levels);
      }
      bitmap.close();
      update();
    } catch (error) {
      if (isLive(entry)) fail(entry, error);
    }
  };

  const retain = (): void => store.retain([...new Set([current, target])].filter((key) => key !== null));

  /** Ends the load of an image. */
  const drop = (entry: Entry, code: ErrorCode): void => {
    entries.delete(entry.key);
    for (const download of entry._downloads) download._giveUp();
    if (!entry.size) entry.reject(new ViewerError(code));
  };

  /** Drops the tile requests that wait for a slot, or gives up all of them. */
  const dropTiles = (all?: boolean): void => {
    if (!shown) return;
    for (const [name, download] of shown._downloads) {
      const waits = download._waits();
      if (!all && !waits) continue;
      shown._downloads.delete(name);
      if (waits && download._isNew) shown._sent--;
      download._giveUp();
    }
  };

  /** Notes that a file did not come, and when it may be asked for again. */
  const noteFailure = (failed: Map<string, Failure>, url: string, { code, status = 0 }: ViewerError, isLarge?: boolean): boolean => {
    // These say nothing about the file.
    if (code === 'image_route_degraded' || !isOnline(win)) return false;
    const { _count: count, _retryAt: retryAt } = failed.get(url) || NO_FAILURE;
    const isTooMuch = status === 429;
    const waits = isLarge || isTooMuch ? [RETRY] : [RETRY_SOON, RETRY];
    const isRefused = status >= 400 && status < 500 && !isTooMuch;
    // Several tiles can come from the file that failed.
    if (retryAt <= now()) failed.set(url, { _count: count + 1, _retryAt: isRefused ? Infinity : now() + (waits[count] || Infinity) });
    return true;
  };

  const loadTile = async (entry: Entry, owner: Shown, tile: TileRef, name: string, way: Way, priority: number): Promise<void> => {
    const { key, source } = entry;
    const { _url: url, _isFile: isLarge } = way;
    const level = source.levels[tile.level]!;
    let own: Download | undefined;
    const isWanted = (): boolean => owner === shown && owner._downloads.get(name) === own;
    const cut: Read = (file) => {
      const { x0, y0, x1, y1, w, h } = cellOf(source, tile.level, tile.col, tile.row);
      const shows = isLarge ? { x0: 0, y0: 0, x1: source.width, y1: source.height } : fileOf(source, tile.level, tile.col, tile.row);
      return cutPiece(
        file,
        () => (level.isFile && level.width < source.width ? decode(file, level.width, level.height) : decode(file)),
        isWanted,
        (all) => {
          const across = (x: number): number => Math.round(((x - shows.x0) * all.width) / (shows.x1 - shows.x0));
          const down = (y: number): number => Math.round(((y - shows.y0) * all.height) / (shows.y1 - shows.y0));
          return decode(all, w, h, across(x0), down(y0), across(x1) - across(x0), down(y1) - down(y0));
        },
      );
    };
    try {
      own = fetcher._get(url, source, { route: way._route, priority, timeout: way._timeout }, owner._places);
      // The hook of the host may have moved on.
      if (owner !== shown) return own._giveUp();
      owner._downloads.set(name, own);
      if (own._isNew) owner._sent++;
      const bitmap = await picture(own, isWanted, isLarge || level.anyRect ? cut : decode);
      if (!isWanted()) {
        bitmap.close();
        return;
      }
      owner._downloads.delete(name);
      // The store closes the bitmap, because it may keep it for a later frame. Nothing follows a refusal: the
      // store tells when it wants something else.
      if (store.uploadTile(key, tile, bitmap)) {
        owner._placed.add(name);
        update();
      }
    } catch (error) {
      if (!isWanted()) return;
      owner._downloads.delete(name);
      // It is asked for again when the route is open or the connection back.
      if (!noteFailure(owner._failed, url, error as ViewerError, isLarge) && own && own._isNew) owner._sent--;
      updateSoon();
    }
  };

  /**
   * '3g' may be said of a fast line to a distant host, so it counts only until the line is known. What is on its way
   * still comes when the connection gets worse, but not when somebody turns HD off.
   */
  const rate = (): void => {
    const network = connection();
    const isHd = quality === 'high' || (quality !== 'low' && !/save|2g/.test(network) && !(page.line.isSlow ?? network === '3g'));
    if (isHd === hd) return;
    hd = isHd;
    if (!hd) {
      dropTiles(quality === 'low');
      lookAhead();
    }
    events.emit('hd', undefined);
  };

  /**
   * Asks for the files of the tiles that the image on its way in needs, so that it is sharp soon after it has come. Who
   * runs through would only make the host work for nothing, and wait longer for the next base. So would anybody who
   * walks on while the host gets one request at a time.
   */
  const lookAhead = (): void => {
    const before = ahead;
    ahead = new Map();
    const entry = target === current ? undefined : entries.get(target!);
    if (entry?.size && !entry.isPassing && isCalm && hd && isOnline(win)) {
      const { source, key } = entry;
      const found = places;
      const { timeouts } = source;
      for (const tile of store.wanted(key).tiles) {
        const { route = 'tile', isFile } = source.levels[tile.level]!;
        // A large file is worth loading only for who stays.
        if (isFile || store.hasTile(key, tile)) continue;
        const url = cellUrl(source, tile.level, tile.col, tile.row);
        const known = ahead.get(url) || before.get(url);
        const place = known ? null : placeOf(url, source, found);
        // The hook of the host may have moved on, or ended the viewer.
        if (target !== key) break;
        if (known) ahead.set(url, known);
        else if (
          place &&
          (place._isKnown() ||
            (asked.size < mostAtFirst(source) &&
              !isNarrow(place) &&
              !(missed.get(url)?._retryAt! > now()) &&
              !isBlocked(breakerOf(place._limiter, route), now()) &&
              tileShare(place._limiter, route, timeouts.tile, now()) === 1))
        ) {
          try {
            const download = fetcher._get(url, source, { route, priority: ahead.size < FIRST ? 1 : 3, timeout: timeouts.tile }, found);
            if (target !== key) {
              download._giveUp();
              break;
            }
            ahead.set(url, download);
            if (download._isNew) asked.add(url);
            // One that nobody wants any more may be broken off, which is no failure.
            download._promise.catch((error: ViewerError) => ahead.get(url) === download && noteFailure(missed, url, error));
          } catch {
            // It did so only now. Nothing is lost: the tile is asked for once the image has come.
          }
        }
      }
    }
    for (const [url, download] of before) {
      if (ahead.has(url)) continue;
      if (download._waits()) asked.delete(url);
      download._giveUp();
    }
  };

  /** Requests the tiles that are due, reports 'sharp' when there are none, and comes back when more are due. */
  const update = (): void => {
    rate();
    const entry = entries.get(current!);
    const own = shown;
    if (!own || !entry?.size || !store.hasBase(entry.key)) return;
    const { key, source } = entry;
    const { throttled, fallback, timeouts } = source;
    // May find that something else is wanted by now and come back here through onWantedChange().
    const { tiles, limited, steady } = store.wanted(key);
    if (shown !== own) return;
    win.clearTimeout(timer);
    const time = now();
    let wake = Infinity;
    const later = (at: number): void => {
      wake = Math.min(wake, at);
    };
    if (steady !== own._isSteady) Object.assign(own, { _isSteady: steady, _since: time });
    // A view that nobody sees can go without rest for long, so it is looked at less and less often.
    const restedAt = steady ? own._since + REST : time + Math.min(1000, Math.max(REST, (time - own._since) / 10));
    const from = Math.max(own._at + (own._isCalm ? 0 : dwellOf(throttled)), restedAt);
    const isStopped = held || (target !== null && target !== current) || !isOnline(win);
    const network = connection();
    const isLow = store.deviceClass === 'low';
    const cap = mostAtFirst(source);

    const wayTo = (url: string, route: string, timeout: number, isFile?: boolean): Way => {
      const place = placeOf(url, source, own._places);
      const isFree = !place || place._isKnown();
      const breaker = place ? breakerOf(place._limiter, route) : undefined;
      return {
        _url: url,
        _route: route,
        _timeout: timeout,
        _isFile: isFile,
        _breaker: breaker,
        _isFree: isFree,
        _isShut: !isFree && isBlocked(breaker!, time),
        _share: isFree ? 1 : hd ? tileShare(place!._limiter, route, timeout, time) : 0,
        _pausedUntil: place?._limiter.tilesAfter.get(route),
        _isNarrow: !!place && isNarrow(place),
        _failure: own._failed.get(url) || NO_FAILURE,
      };
    };

    let isDue = false;
    let complete = true;
    let cut = limited;
    const files = new Set<string>();
    for (const [rank, tile] of tiles.entries()) {
      const name = `${tile.level}/${tile.col}/${tile.row}`;
      const url = cellUrl(source, tile.level, tile.col, tile.row);
      files.add(url);
      if (store.hasTile(key, tile) || own._placed.has(name)) continue;
      const level = source.levels[tile.level]!;
      if (own._level === undefined) own._level = tile.level;
      let way = wayTo(url, level.route || 'tile', timeouts.tile, level.isFile);
      if (way._isShut) warn(way._breaker!);
      // Neither a route that is out of order nor one that hardly answers is waited for, nor a file that failed again.
      if ((way._isShut || !way._share || way._failure._count > 1) && fallback && !isLow && !SLOW_CONNECTION.test(network)) {
        const spare = wayTo(fallback.url, fallback.route || 'fallback', timeouts.fallback, true);
        if (!spare._isShut && spare._share && spare._failure._retryAt <= time) way = spare;
      }
      // The hook of the host, or who heard of the breaker, may have moved on.
      if (shown !== own) return;
      const at = way._failure._retryAt;
      // Who has opened an image looks at it, and does not wait for a base yet.
      const priority = files.size > FIRST ? 3 : own._isOpened ? 0 : 1;
      if (own._downloads.has(name)) isDue = true;
      else if (at === Infinity) complete = false;
      else if (way._isFree) {
        isDue = true;
        if (at > time) later(at);
        // A large file is not decoded again and again while the view turns.
        else if (way._isFile && time < restedAt) later(restedAt);
        else void loadTile(entry, own, tile, name, way, priority);
      } else {
        // A slow host is asked for the middle of the view only, one that hardly answers for nothing.
        if (rank >= tiles.length * way._share) {
          cut = true;
          if (way._pausedUntil! > time) later(way._pausedUntil!);
          continue;
        }
        isDue = true;
        // Whatever ends this state calls again.
        if (isStopped) continue;
        const start = way._isNarrow && !own._isOpened ? Math.max(from, own._at + dwellOf(throttled)) : from;
        if (time < start) later(start);
        else if (way._isShut) later(Math.max(way._breaker!.until, time + 1000));
        else if (at > time) later(at);
        else if (throttled && tile.level === own._level && time < own._at + CAP_TIME && own._sent >= cap) later(own._at + CAP_TIME);
        else void loadTile(entry, own, tile, name, way, priority);
      }
    }
    if (shown !== own) return;
    if (isDue) own._isSharp = false;
    else if (!own._isSharp || own._isLimited !== cut) {
      Object.assign(own, { _isSharp: true, _isLimited: cut });
      report(key, 'sharp', complete, cut);
    }
    if (wake < Infinity) timer = win.setTimeout(update, Math.ceil(wake - time));
  };

  /** Not at once: something else may follow in the same turn. */
  const updateSoon = (): void => {
    win.clearTimeout(timer);
    timer = win.setTimeout(update, 0);
  };

  const endings = [
    store.onWantedChange((key) => {
      if (key === target && key !== current) lookAhead();
      if (key !== current || !shown) return;
      shown._placed.clear();
      dropTiles();
      update();
    }),
    store.onContextRestored(() => {
      shown?._placed.clear();
      for (const key of new Set([current, target])) {
        const entry = entries.get(key!);
        if (entry?.size) void begin(entry);
        // One that came before there was a context did not get anywhere.
        else if (entry && !entry.priority) void showPreview(entry);
      }
    }),
  ];
  win.addEventListener?.('online', update);
  info?.addEventListener?.('change', update);
  page.line.listeners.add(update);

  return {
    load(image, priority, isPassing) {
      const refuse = (code: ErrorCode, message?: string): Promise<never> => {
        const refusal = Promise.reject(new ViewerError(code, message));
        refusal.catch(() => {});
        return refusal;
      };
      if (isDestroyed) return refuse('destroyed');
      let source: Plan;
      try {
        source = planOf(image);
        if (source.width) source.levels = withCells(source, longestSide());
      } catch {
        return refuse('invalid_options', 'Invalid source');
      }
      const { key } = source;
      for (const old of entries.values()) {
        if (old.key === key || old.key === current) continue;
        if (old.size ? !store.hasBase(old.key) : !priority && !old.priority) drop(old, 'superseded');
      }
      if (!priority) {
        if (key !== target) {
          isCalm = !!shown && now() >= Math.max(shown._at, movedAt) + dwellOf(source.throttled);
          movedAt = now();
          missed = new Map();
          asked = new Set();
          places = new Map();
        }
        target = key;
        retain();
        dropTiles();
        lookAhead();
      }
      let entry = entries.get(key);
      const isLoading = entry && !entry.size;
      if (!entry || !(isLoading || store.hasBase(key))) {
        if (priority && isUnwise(source)) return refuse('aborted');
        entry = { key, image, source, priority, isPassing, size: null, _downloads: new Set() } as unknown as Entry;
        entries.set(key, entry);
        void begin(entry);
      } else if (!priority) {
        if (isLoading) {
          for (const download of entry._downloads) download._raise(0);
          if (entry.priority) void showPreview(entry);
        } else report(key, 'base');
        Object.assign(entry, { priority, isPassing });
        if (!isLoading && key === target) store.configureTiles(key, entry.source.levels);
        update();
      }
      return entry.promise;
    },
    async fetch(image, signal) {
      const source = planOf(image);
      if (isUnwise(source)) throw new ViewerError('aborted');
      const { route = 'base' } = source.levels[0]!;
      const download = fetcher._get(cellUrl(source, 0), source, { route, priority: 2, timeout: source.timeouts.base });
      signal?.addEventListener('abort', download._giveUp);
      try {
        weight = (await download._promise).size;
      } catch (error) {
        const failure = failureOf(image, error, false);
        if (failure.code === 'image_unavailable') events.emit('error', failure);
        throw failure;
      }
    },
    // The other half goes to those that were decoded, which the cache keeps longer than one that waits.
    room: () => (weight ? Math.floor(page.blobs.limit / 2 / weight) : Infinity),
    setCurrent(key, isOpened) {
      const isExpected = target === key;
      if (isExpected) target = null;
      if (key === current || isDestroyed) return;
      dropTiles(true);
      current = key;
      const entry = entries.get(key!);
      shown =
        key === null
          ? null
          : {
              _at: now(),
              _isOpened: isOpened,
              _isCalm: isOpened || isCalm,
              _isSteady: true,
              _since: -Infinity,
              _sent: isExpected ? asked.size : 0,
              _downloads: new Map(),
              _failed: isExpected ? missed : new Map(),
              _places: isExpected ? places : new Map(),
              _placed: new Set(),
              _isSharp: false,
            };
      retain();
      if (entry?.size) store.configureTiles(entry.key, entry.source.levels);
      update();
      // What is still wanted has been joined by now.
      lookAhead();
    },
    holdTiles(hold) {
      held = hold;
      if (hold) dropTiles();
      // Whoever hears that a move is over may begin the next one, or playback.
      updateSoon();
    },
    setQuality(next) {
      quality = next;
      store.showTiles(next !== 'low');
      update();
    },
    get hd() {
      return hd;
    },
    onHd: (cb) => events.on('hd', cb),
    cancel(key) {
      if (isDestroyed) return;
      const entry = entries.get(key);
      if (key === target) target = null;
      if (entry && !entry.size) drop(entry, 'aborted');
      retain();
      lookAhead();
      // Usually the next move follows, and tiles in between would take the slots its base needs.
      updateSoon();
    },
    queue(image, start) {
      const { source, camera, previewUrl } = image;
      const plan = planOf(image);
      // The size of a picture that nobody has stated is that of the file itself.
      fetcher._queue(source?.poster ?? (source || camera ? previewUrl : undefined) ?? image.url ?? cellUrl(plan, 0), plan, start);
    },
    onStage: (cb) => events.on('stage', (event) => cb(...event)),
    onError: (cb) => events.on('error', cb),
    destroy() {
      if (isDestroyed) return;
      isDestroyed = true;
      for (const end of endings) end();
      win.removeEventListener?.('online', update);
      info?.removeEventListener?.('change', update);
      page.line.listeners.delete(update);
      win.clearTimeout(timer);
      dropTiles(true);
      shown = target = null;
      lookAhead();
      for (const entry of entries.values()) drop(entry, 'destroyed');
      fetcher._destroy();
      events.removeAll();
    },
  };
};
