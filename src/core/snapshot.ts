// A still picture of what the viewer shows, drawn anew at the size that was asked for.

import type { ViewerWindow } from '../shared/env.ts';
import { ViewerError } from '../shared/errors.ts';
import type { SnapshotOptions, ViewState } from '../types/index.ts';
import type { Engine } from './gl/renderer.ts';
import type { Stage } from './internal.ts';
import { write } from './scene/items.ts';

/** Longest side, px, and most pixels where memory is short. */
const LONGEST = 4096;
const MOST_PIXELS = 8e6;

export async function takeSnapshot(
  win: ViewerWindow,
  engine: Engine,
  stage: Stage,
  view: ViewState,
  { width, height, type = 'image/jpeg', quality = 0.9, overlays = true, attribution }: SnapshotOptions,
): Promise<Blob> {
  const [fullWidth, fullHeight] = engine.buffer;
  const wide = width ?? (height ? (height * fullWidth) / fullHeight : fullWidth);
  const high = height ?? (wide * fullHeight) / fullWidth;
  const fits = Math.min(1, Math.min(LONGEST, engine.maxSide) / Math.max(wide, high), engine.deviceClass === 'low' ? Math.sqrt(MOST_PIXELS / (wide * high)) : 1);
  const size = [wide, high].map((side) => Math.max(1, Math.floor(side * fits))) as [number, number];

  const data = await engine.readPixels(...size);
  const { width: w, height: h } = data;
  const canvas = win.document.createElement('canvas');
  Object.assign(canvas, { width: w, height: h });
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new ViewerError('unsupported', 'No 2D canvas');
  ctx.putImageData(data, 0, 0);
  if (overlays) stage.paint(ctx, view);
  if (attribution) {
    const scale = Math.max(w, h) / Math.max(view.width, view.height);
    ctx.font = '12px system-ui, sans-serif';
    ctx.textAlign = 'right';
    const room = w / scale - 16;
    const fit = scale * Math.min(1, room / ctx.measureText(attribution).width);
    ctx.setTransform(fit, 0, 0, fit, w - 8 * scale, h - 14 * scale);
    write(ctx, attribution, 0, 0, '#fff', 'rgba(0, 0, 0, .7)');
  }
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new ViewerError('unsupported', 'No picture'))), type, quality);
  });
}
