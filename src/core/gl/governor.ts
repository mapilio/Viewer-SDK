// How much memory and how many pixels a device gets.

import { matchesMedia } from '../../shared/env.ts';
import type { ViewerWindow } from '../../shared/env.ts';
import type { DeviceClass } from '../../types/index.ts';

export const MIB = 1 << 20;

/** Megabytes for tiles, number of base textures, and most pixels of the drawing buffer. */
const CLASSES: Record<DeviceClass, readonly [tiles: number, bases: number, pixels: number]> = {
  low: [24, 2, 4e6],
  mid: [64, 3, 4e6],
  high: [128, 4, 3840 * 2160],
};

/** A base of 2048x1024 px with its mip levels, MiB. */
const BASE = 32 / 3;
/** Bytes of a tile pixel, with the levels 1 and 2 of its layer. */
const TILE_PIXEL = 4 * 1.3125;

export interface Budget {
  /** Bytes for the tile array. */
  tiles: number;
  bases: number;
  pixels: number;
}

/** `memory` is what the host allows for all textures, in MiB. */
export function budgetOf(device: DeviceClass, memory?: number): Budget {
  const [tiles, bases, pixels] = CLASSES[device];
  return { tiles: (memory === undefined ? tiles : Math.max(0, memory - bases * BASE)) * MIB, bases, pixels };
}

/** Bytes of a tile array. */
export const arrayBytes = (layers: number, tileWidth: number, tileHeight: number): number => layers * tileWidth * tileHeight * TILE_PIXEL;

/** Tiles that fit. The page table can address 254 layers, and fewer than 4 are not worth the array. */
export function layerCount(bytes: number, tileWidth: number, tileHeight: number): number {
  const count = Math.min(254, Math.floor(bytes / arrayBytes(1, tileWidth, tileHeight)));
  return count < 4 ? 0 : count;
}

export function detectDevice(win: ViewerWindow): DeviceClass {
  const coarse = matchesMedia(win, '(pointer: coarse)');
  const { width = 0, height = 0 } = win.screen ?? {};
  const memory = (win.navigator as { deviceMemory?: number }).deviceMemory ?? 8;
  if (memory <= 4 || (coarse && Math.min(width, height) < 600)) return 'low';
  return coarse ? 'mid' : 'high';
}

/** Drawing-buffer pixels per CSS pixel at full scale. */
export function bufferRatio(width: number, height: number, deviceRatio: number, most: number, pixels: number): number {
  return Math.min(deviceRatio, most, Math.sqrt(pixels / (width * height || 1)));
}

/** Steps down when the GPU cannot keep up. The first one only gives up anisotropic filtering. */
const SCALES = [1, 1, 0.75, 0.5, 0.375];
/** Frames a decision is based on. */
const SPAN = 8;
/** No browser caps the frame rate below 30 per second: a longer interval is a missed frame. */
const SLOWEST = 45;
const PROBE = 2000;
const LONGEST_PROBE = 30_000;
/** The governor rests this long when a smaller buffer did not help. */
const PAUSE = 10_000;

const median = (values: readonly number[]): number => [...values].sort((a, b) => a - b)[values.length >> 1]!;

export interface Governor {
  /** Part of the full resolution to draw with while the view moves. */
  readonly scale: number;
  readonly anisotropic: boolean;
  /** True once a lower resolution has proved useful: no fades from then on. */
  readonly strained: boolean;
  /**
   * One interval between two frames in a row. `drawn` says that the first of them was drawn and carried no
   * upload; only such an interval tells something about the GPU. `mixed`: it had two images in it. Those frames are
   * judged by themselves, because they take longer.
   */
  sample(interval: number, drawn: boolean, mixed?: boolean): void;
}

export function createGovernor(): Governor {
  let level = 0;
  let strained = false;
  let period = Infinity;
  let recent: number[] = [];
  let drawnOnes: [plain: number[], mixed: number[]] = [[], []];
  /** Median interval before a step down, while that step is on trial, and the level it was made from. */
  let before = 0;
  /** The kind of frames it was measured with. */
  let kind = 0;
  let start = 0;
  let probing = false;
  let clean = 0;
  let wait = PROBE;
  let pause = 0;

  const go = (next: number, trial = 0): void => {
    level = next;
    before = trial;
    drawnOnes = [[], []];
    clean = 0;
  };

  return {
    get scale() {
      return SCALES[level]!;
    },
    get anisotropic() {
      return !level;
    },
    get strained() {
      return strained;
    },
    sample(interval, drawn, mixed) {
      // The display period: the shortest interval that came three times.
      recent = [...recent, interval].slice(-2 * SPAN);
      const sorted = [...recent].sort((a, b) => a - b);
      period = Math.min(period, sorted.find((value, i) => sorted[i + 2]! <= value * 1.1) ?? Infinity);

      if (!drawn) return;
      if (pause > 0) {
        pause -= interval;
        return;
      }
      const limit = Math.min(1.5 * period, SLOWEST);
      clean = interval > limit ? 0 : clean + interval;
      const own = Number(!!mixed);
      const span = (drawnOnes[own] = [...drawnOnes[own]!, interval].slice(-SPAN));
      if (span.length < SPAN) return;

      const middle = median(span);
      if (before) {
        if (own !== kind) return;
        if (middle > 0.8 * before) {
          // Frames wait for the display, so a gain can stay hidden until the next step.
          if (level === start + 1 && SCALES[level + 1]) return go(level + 1, before);
          // Not the GPU then. The period may have changed, a power saver for example.
          pause = PAUSE;
          period = Infinity;
          recent = [];
          return go(start);
        }
        before = 0;
        strained = true;
      }
      if (span.filter((value) => value > limit).length >= SPAN / 2) {
        if (level === SCALES.length - 1) return;
        const failed = probing;
        probing = false;
        if (failed) wait = Math.min(2 * wait, LONGEST_PROBE);
        start = level;
        kind = own;
        go(level + 1, failed || !level ? 0 : middle);
      } else if (clean >= wait) {
        if (probing) wait = PROBE;
        probing = level > 0;
        if (level) go(level - 1);
      }
    },
  };
}
