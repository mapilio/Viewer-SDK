import type { Page } from '@playwright/test';
import { expect, test } from '../../fixtures/network.ts';
import { readPixel } from '../../fixtures/pictures.ts';
import { HOST, open, pano, photo } from './town.ts';
import type { bench as Bench } from './pages/scene.ts';

declare global {
  interface Window {
    scene: typeof Bench;
  }
}

test.use({ worldOptions: { images: HOST, fileWidth: 2048 } });

type BoxEdges = [u0: number, v0: number, u1: number, v1: number];

const BLURRED_AT_POLE = 0.95;

interface Seen {
  inked: number;
  far: number[];
  missing: number[][];
  inFrame: number;
}

async function look(page: Page, edges: BoxEdges, view: { bearing: number; pitch: number; fov: number }): Promise<Seen> {
  const { ink, picture, gaps, inFrame } = await page.evaluate(
    async ([box, target]) => {
      const { scene } = window;
      const { core } = scene;
      const overlay = core.addOverlay(new scene.Box({ box, style: { halo: 'transparent' } }));
      await core.setView(target);
      await scene.sharp();
      const mask = scene.canvas()!.getContext('2d')!.getImageData(0, 0, 480, 270).data;
      const { data } = await scene.pixels(480, 270);
      const spots: number[][] = [];
      for (let i = 0; i < mask.length; i += 4) if (mask[i + 3]! > 200) spots.push([(i / 4) % 480, Math.floor(i / 4 / 480)]);
      const step = Math.max(1, Math.floor(spots.length / 400));
      const some = spots.filter((_, i) => i % step === 0);
      const [u0, v0, u1, v1] = box;
      const width = u1 - u0 + (u0 > u1 ? 1 : 0);
      const missing: number[][] = [];
      let expected = 0;
      for (let i = 0; i <= 400; i++) {
        const t = i / 400;
        for (const [u, v] of [[u0 + width * t, v0], [u0 + width * t, v1], [u0, v0 + (v1 - v0) * t], [u0 + width, v0 + (v1 - v0) * t]] as const) {
          const at = core.project({ space: 'image', u, v });
          if (!at || at.x < 2 || at.y < 2 || at.x > 478 || at.y > 268) continue;
          expected++;
          if (!scene.inked(at, 1)) missing.push([u, v]);
        }
      }
      core.removeOverlay(overlay);
      return { ink: spots.length, picture: some.map(([x, y]) => [...data.slice((y! * 480 + x!) * 4, (y! * 480 + x!) * 4 + 4)]), gaps: missing, inFrame: expected };
    },
    [edges, view] as const,
  );
  const [u0, v0, u1, v1] = edges;
  const width = u1 - u0 + (u0 > u1 ? 1 : 0);
  const level = 1 / 255 + 0.003;
  const far = picture.flatMap((pixel) => {
    const at = readPixel(pixel);
    if (!at) return [1];
    if (at.v > BLURRED_AT_POLE) return [];
    const along = (((at.u - u0) % 1) + 1) % 1;
    const across = Math.min(along, 1 - along, Math.abs(along - width), Math.abs(along - 1 - width));
    const turn = level + 0.004 / Math.sin(Math.PI * at.v);
    const inside = along <= width + turn || along >= 1 - turn;
    const down = Math.min(Math.abs(at.v - v0), Math.abs(at.v - v1));
    const beside = at.v >= v0 - level && at.v <= v1 + level;
    return (inside && down <= level) || (beside && across <= turn) ? [] : [Math.min(down, across)];
  });
  return { inked: ink, far, missing: gaps, inFrame };
}

const boxes: Record<string, { box: BoxEdges; pitch: number; seen: number[] }> = {
  'centred at yaw 180': { box: [0.95, 0.4, 0.05, 0.6], pitch: 0, seen: [170] },
  'across the seam': { box: [0.8, 0.2, 0.02, 0.45], pitch: 10, seen: [90, 170] },
  'at the nadir': { box: [0.2, 0.86, 0.75, 1], pitch: -60, seen: [0, 90, 170] },
};

for (const [name, { box, pitch, seen }] of Object.entries(boxes)) {
  test(`a box ${name} is drawn where the picture has it`, async ({ page }) => {
    await open(page, pano(), { size: [480, 270] });
    for (const fov of [60, 100, 150]) {
      for (const bearing of [0, 90, 170]) {
        const { inked, far, missing, inFrame } = await look(page, box, { bearing, pitch, fov });
        const label = `yaw ${bearing}, fov ${fov}`;
        expect(missing, label).toEqual([]);
        expect(far, label).toEqual([]);
        if (seen.includes(bearing) && fov > 60) expect(inFrame, label).toBeGreaterThan(20);
        if (!inFrame) expect(inked, label).toBe(0);
        else expect(inked, label).toBeGreaterThan(20);
      }
    }
  });
}

test('a box turns with the picture, and is hit where it is drawn', async ({ page }) => {
  await open(page, pano());
  const clicks = await page.evaluate(async () => {
    const { scene } = window;
    scene.core.addOverlay(new scene.Box({ box: [0.98, 0.45, 0.02, 0.55], data: 'sign' }));
    await scene.core.setView({ bearing: 170 });
    await scene.settled();
    const at = scene.core.project({ space: 'image', u: 1, v: 0.5 })!;
    return [at.x, at.y] as const;
  });
  await page.mouse.click(...clicks);
  await page.mouse.click(60, 60);
  expect(await page.evaluate(() => window.scene.log)).toEqual([expect.stringMatching(/^overlay "sign" pointer \d+,\d+ [01]\.\d\d$/), 'scene']);
});

test('an overlay shows on its own image only, and a photo has edges, not a seam', async ({ page }) => {
  await open(page, photo());
  const result = await page.evaluate(async (other) => {
    const { scene } = window;
    scene.core.addOverlay(new scene.Polyline({ path: { space: 'image', points: [[0.05, 0.5], [0.95, 0.5]] }, style: { halo: 'transparent' } }));
    await scene.settled();
    const first = scene.ink()!;
    const ends = [0.05, 0.95].map((u) => scene.core.project({ space: 'image', u, v: 0.5 })!.x);
    await scene.core.show(other, { transition: 'cut' });
    await scene.settled();
    return { first, ends, second: scene.ink()?.count };
  }, pano());
  expect(Math.abs(result.first.left - result.ends[0]!)).toBeLessThan(3);
  expect(Math.abs(result.first.right - result.ends[1]!)).toBeLessThan(3);
  expect(result.second).toBe(0);
});

test('an overlay of an image without an id does not stay on the next image', async ({ page }) => {
  await open(page, pano({ id: undefined }));
  const counts = await page.evaluate(
    async ([nameless, named]) => {
      const { scene } = window;
      const { core } = scene;
      core.addOverlay(new scene.Box({ box: [0.45, 0.45, 0.55, 0.55] }));
      await scene.settled();
      const out = [scene.ink()?.count ?? 0];
      for (const image of [named, nameless]) {
        await core.show(image!, { transition: 'cut', view: { bearing: 0, pitch: 0 } });
        await scene.settled();
        out.push(scene.ink()?.count ?? 0);
      }
      return out;
    },
    [pano({ id: undefined }), photo({ id: 'other' })],
  );
  expect(counts[0]).toBeGreaterThan(1000);
  expect(counts[1]).toBe(0);
  expect(counts[2]).toBeGreaterThan(1000);
});

test('an error in a layer of the host leaves the marks and the view events alone', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', ({ message }) => errors.push(message));
  await open(page, pano());
  await page.mouse.move(300, 200);
  const { views, bearing, marked } = await page.evaluate(async () => {
    const { scene } = window;
    const { core } = scene;
    core.setGroundMarkers([{ id: 'next', bearing: 20, label: 'Go forward' }]);
    core.addOverlay(
      new scene.CustomLayer({
        draw() {},
        hitTest() {
          throw new Error('No');
        },
      }),
    );
    await scene.settled();
    let count = 0;
    core.on('view', () => count++);
    await core.setView({ bearing: 20 }, { duration: 300 });
    await scene.settled();
    return { views: count, bearing: core.getView().bearing, marked: scene.inked({ x: 480, y: 440 }, 4) };
  });
  expect(views).toBeGreaterThan(0);
  expect(bearing).toBeCloseTo(20, 3);
  expect(marked).toBe(true);
  expect(errors).toEqual([]);
});

test('the scene canvas follows the picture in size and goes when nothing is drawn', async ({ page }) => {
  await open(page, pano());
  const sizes = await page.evaluate(async () => {
    const { scene } = window;
    const out: unknown[] = [scene.canvas()];
    const box = scene.core.addOverlay(new scene.Box({ box: [0.4, 0.4, 0.6, 0.6] }));
    const size = (): number[] => [scene.canvas()!.width, scene.canvas()!.height, scene.canvas()!.clientWidth, scene.canvas()!.clientHeight];
    await scene.settled();
    out.push(size());
    document.getElementById('photo')!.style.width = '300px';
    for (let i = 0; i < 6; i++) await scene.frame();
    out.push(size());
    const { x, y } = scene.stage.element.getBoundingClientRect();
    out.push(document.elementFromPoint(x + 50, y + 50) === scene.stage.element);
    box.remove();
    await scene.settled();
    return [...out, scene.canvas()];
  });
  expect(sizes).toEqual([null, [960, 540, 960, 540], [300, 540, 300, 540], true, null]);
});

test('the time to draw 500 boxes', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await open(page, pano(), { size: [1280, 720] });
  const times = await page.evaluate(async () => {
    const { scene } = window;
    const detections = Array.from({ length: 500 }, (_, i) => {
      const [u, v] = [0.35 + ((i * 61) % 500) / 1700, 0.35 + ((i * 37) % 500) / 1700];
      return { key: String(i), class: `class ${i % 20}`, box: [u, v, u + 0.02, v + 0.04] as [number, number, number, number], score: (i % 10) / 10 };
    });
    const layer = scene.core.addOverlay(new scene.DetectionsLayer({ source: 'manual' }));
    const imageId = String(scene.core.getImage()!.id);
    layer.setData(imageId, detections);
    await scene.settled();
    const canvas = Object.assign(document.createElement('canvas'), { width: 1280, height: 720 });
    const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
    const view = scene.core.getView();
    const measure = (moving: boolean): number => {
      const runs = Array.from({ length: 15 }, () => {
        const start = performance.now();
        ctx.clearRect(0, 0, 1280, 720);
        Object.assign(ctx, { strokeStyle: '#fff', shadowColor: '#000', fillStyle: 'transparent' });
        layer.draw(ctx, { view, imageId, pixelRatio: 1, moving, project: (position) => scene.core.project(position) });
        ctx.getImageData(0, 0, 1, 1);
        return performance.now() - start;
      });
      return runs.sort((a, b) => a - b)[7]!;
    };
    return { rest: measure(false), moving: measure(true) };
  });
  console.log(`500 boxes at 1280x720: ${times.rest.toFixed(1)} ms at rest, ${times.moving.toFixed(1)} ms while the view moves`);
  expect(times.moving).toBeGreaterThan(0);
});
