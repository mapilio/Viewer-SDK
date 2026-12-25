// The invented town of the tests behind the development page: scripts/serve.mjs answers /town/geo/... and
// /town/images/... with it. The pictures have lines and numbers to look at in place of the colour code of the
// tests: a line every 15 degrees, the degrees from the image centre along the horizon, and the last digits of
// the image id below them.

import { World } from '../../tests/fixtures/world.ts';
import type { WorldAnswer } from '../../tests/fixtures/world.ts';
import { imageByFile } from '../../tests/fixtures/town.ts';
import { cropSize, png } from '../../scripts/test-assets.mjs';

const world = new World();
const HOSTS: Record<string, string> = { geo: world.hosts.geo, images: world.hosts.images, legacy: world.hosts.legacy };

type Rgb = [red: number, green: number, blue: number];

/** Digits of 3 by 5 dots, row by row, and the minus sign. */
const GLYPHS: Record<string, number> = { 0: 0x7b6f, 1: 0x2c97, 2: 0x73e7, 3: 0x73cf, 4: 0x5bc9, 5: 0x79cf, 6: 0x79ef, 7: 0x7249, 8: 0x7bef, 9: 0x7bcf, '-': 0x01c0 };

/** Whether a dot of a text is set. The text is centred on x = 0 and one dot high per unit, y down. */
function inText(text: string, x: number, y: number): boolean {
  const dot = Math.floor(x + text.length * 2 - 0.5);
  const row = Math.floor(y);
  const glyph = GLYPHS[text[Math.floor(dot / 4)] ?? ''];
  const column = dot % 4;
  return glyph !== undefined && row >= 0 && row < 5 && column < 3 && ((glyph >> (14 - row * 3 - column)) & 1) === 1;
}

/** The colour of a panorama at a place, in degrees right of the centre and above the horizon. */
function paint(name: string, yaw: number, pitch: number, dot: number): Rgb {
  const near = (value: number, step: number): number => Math.abs(value - Math.round(value / step) * step);
  const label = Math.round(yaw / 15) * 15;
  if (inText(String(label), (yaw - label) / 0.6, (4 - pitch) / 0.6)) return [255, 255, 255];
  if (label % 45 === 0 && inText(name, (yaw - label) / 0.9, (-8 - pitch) / 0.9)) return [255, 214, 90];
  const across = near(yaw, 15) * Math.cos((pitch * Math.PI) / 180);
  const line = Math.min(across, near(pitch, 15));
  if (line < Math.max(dot, 0.06)) return near(pitch, 90) < 0.5 || Math.abs(pitch) < 0.5 ? [255, 120, 90] : [225, 232, 238];
  const light = 1 - Math.abs(pitch) / 140;
  return pitch > 0 ? [70 * light, 120 * light, 175 * light] : [82 * light, 88 * light, 80 * light];
}

world.behave('crop', {
  answer({ url }, usual): WorldAnswer {
    const [hash, file, x1, y1, x0, y0, height] = new URL(url).pathname.split('/').slice(4).map(decodeURIComponent) as [string, string, ...string[]];
    const point = imageByFile(hash, file);
    const answer = usual();
    if (!point?.pano || answer.status !== 200) return answer;
    const box = { x0: Number(x0), y0: Number(y0), x1: Number(x1), y1: Number(y1) };
    const size = cropSize(box, Number(height));
    const scale = (box.x1 - box.x0) / size.width;
    const degrees = 360 / point.width;
    const name = String(point.id).slice(-3);
    const body = png(size.width, size.height, (x, y) =>
      paint(name, (box.x0 + (x + 0.5) * scale) * degrees - 180, 90 - (box.y0 + (y + 0.5) * scale) * degrees, scale * degrees * 0.75),
    );
    return { ...answer, body };
  },
});

/** Answers a request to one of the hosts of the town. `path` has the query with it. */
export function answerTown(host: string, path: string): WorldAnswer {
  const name = HOSTS[host];
  const { plan, close } = world.receive('GET', `https://${name}${path}`);
  close();
  if (plan.kind === 'answer') return plan.answer;
  return { status: 404, headers: { 'content-type': 'text/plain; charset=utf-8' }, body: plan.kind === 'stray' ? plan.reason : '' };
}
