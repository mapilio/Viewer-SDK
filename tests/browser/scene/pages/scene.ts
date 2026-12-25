// The page of the scene specs: a CoreViewer with overlays, and ways to read what they left on the canvas.

import type { TextureStore } from '../../../../src/core/internal.ts';
import { imageKey } from '../../../../src/core/load/source.ts';
import { CustomLayer, Marker } from '../../../../src/core/scene/items.ts';
import { CoreViewer, internals } from '../../../../src/core/viewer.ts';
import { Box } from '../../../../src/overlays/box.ts';
import { DetectionsLayer } from '../../../../src/overlays/detections.ts';
import { GeoJsonLayer } from '../../../../src/overlays/geojson.ts';
import { Polygon } from '../../../../src/overlays/polygon.ts';
import { Polyline } from '../../../../src/overlays/polyline.ts';
import type { GroundMarker, ImageDescriptor, OverlayClickEvent, ScreenPoint } from '../../../../src/types/index.ts';

const log: string[] = [];
let core: CoreViewer;

const frame = (): Promise<void> => new Promise((resolve) => requestAnimationFrame(() => resolve()));

export const bench = {
  log,
  Box,
  CustomLayer,
  DetectionsLayer,
  GeoJsonLayer,
  Marker,
  Polygon,
  Polyline,
  get core() {
    return core;
  },
  get stage() {
    return internals(core).stage;
  },

  async open(image: ImageDescriptor): Promise<void> {
    core = new CoreViewer({ container: 'photo', deviceClass: 'high', label: 'Street' });
    core.on('overlayclick', ({ item, source, point, position }: OverlayClickEvent) =>
      log.push(`overlay ${JSON.stringify(item) ?? 'none'} ${source} ${Math.round(point.x)},${Math.round(point.y)} ${position.image ? position.image.u.toFixed(2) : '-'}`),
    );
    core.on('groundmarkerclick', ({ marker, source }: { marker: GroundMarker; source: string }) => log.push(`marker ${marker.id} ${source}`));
    core.on('sceneclick', () => log.push('scene'));
    core.on('error', ({ code }) => log.push(`error ${code}`));
    await core.show(image);
    await bench.settled();
  },

  frame,

  async settled(): Promise<void> {
    internals(core).renderer.invalidate();
    for (let i = 0; i < 4; i++) await frame();
  },

  async sharp(): Promise<void> {
    const store = internals(core).renderer as unknown as TextureStore;
    const key = imageKey(core.getImage()!);
    await bench.settled();
    while (!store.wanted(key).tiles.every((tile) => store.hasTile(key, tile))) await frame();
    await bench.settled();
  },

  canvas: (): HTMLCanvasElement | null => internals(core).stage.element.querySelector('canvas'),

  pixels: (width: number, height: number): Promise<ImageData> => internals(core).renderer.readPixels(width, height),

  inked({ x, y }: ScreenPoint, reach = 2): boolean {
    const canvas = bench.canvas();
    if (!canvas) return false;
    const scale = canvas.width / core.getView().width;
    const size = Math.ceil((2 * reach + 1) * scale);
    const { data } = canvas.getContext('2d')!.getImageData(Math.round((x - reach) * scale), Math.round((y - reach) * scale), size, size);
    return data.some((value, i) => i % 4 === 3 && value > 100);
  },

  /** The most opaque of what is drawn, 0 to 255. */
  peak(): number {
    const canvas = bench.canvas()!;
    const { data } = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height);
    return data.reduce((most, value, i) => (i % 4 === 3 ? Math.max(most, value) : most), 0);
  },

  ink(least = 100): { left: number; top: number; right: number; bottom: number; count: number } | null {
    const canvas = bench.canvas();
    if (!canvas) return null;
    const { width, height } = canvas;
    const { data } = canvas.getContext('2d')!.getImageData(0, 0, width, height);
    let [left, top, right, bottom, count] = [Infinity, Infinity, -1, -1, 0];
    for (let i = 3; i < data.length; i += 4) {
      if (data[i]! < least) continue;
      const [x, y] = [((i - 3) / 4) % width, Math.floor((i - 3) / 4 / width)];
      left = Math.min(left, x);
      right = Math.max(right, x);
      top = Math.min(top, y);
      bottom = Math.max(bottom, y);
      count++;
    }
    return { left, top, right, bottom, count };
  },
};

declare global {
  interface Window {
    scene: typeof bench;
  }
}
window.scene = bench;
