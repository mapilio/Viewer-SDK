// Draws the invented street of the examples: two drives past the same houses, five panoramas each. The pictures are
// in the repository, so this only has to run after a change to the street.
//
//   node scripts/example-pictures.mjs      writes examples/pictures/

import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { crc32, deflateSync } from 'node:zlib';

const OUT = resolve(fileURLToPath(new URL('../examples/pictures', import.meta.url)));
const WIDTH = 2048;
const HEIGHT = 1024;
const EYE = 2;

/** Metres: x to the east, y to the north, z up. The road runs north and is 7 m wide. */
const house = (side, y0, y1, height, colour) => ({ min: [side > 0 ? 9 : -17, y0, 0], max: [side > 0 ? 17 : -9, y1, height], colour });
const streetOf = (repainted) => [
  house(1, -14, -3, 6, [214, 178, 140]),
  house(1, 1, 13, 7.5, repainted ? [122, 160, 190] : [196, 110, 92]),
  house(1, 17, 27, 5.5, [226, 214, 190]),
  house(1, 31, 45, 7, [168, 176, 150]),
  house(-1, -12, 2, 7, [190, 196, 204]),
  house(-1, 6, 16, 5.5, [222, 190, 120]),
  house(-1, 21, 34, 8, [178, 142, 150]),
  house(-1, 38, 50, 6, [206, 206, 196]),
  // A sign on a post.
  { min: [4.45, 21.9, 0], max: [4.55, 22, 2.2], colour: [120, 124, 128] },
  { min: [4.1, 21.85, 2.2], max: [4.9, 22.05, 3], colour: [36, 92, 200] },
];

const shade = (colour, light) => colour.map((value) => value * light);

function wall({ min, max, colour }, axis, [x, y, z]) {
  if (axis === 2) return shade(colour, 0.6);
  const [across, from, to] = axis ? [x, min[0], max[0]] : [y, min[1], max[1]];
  if (to - from < 2) return shade(colour, axis ? 1 : 0.85);
  const light = axis ? 0.78 : 1;
  const along = (across - from) / (to - from);
  const count = Math.round((to - from) / 3);
  const cell = (along * count) % 1;
  const floor = (z - 0.9) % 2.6;
  const isWindow = cell > 0.3 && cell < 0.7 && floor > 0.1 && floor < 1.5 && z < max[2] - 0.8;
  const isDoor = Math.floor(along * count) === 1 && cell > 0.32 && cell < 0.68 && z < 2.1;
  if (isDoor) return shade([92, 64, 48], light);
  return shade(isWindow ? [70, 86, 104] : colour, light);
}

function ground(x, y) {
  const side = Math.abs(x);
  if (side < 0.08 && ((y % 4) + 4) % 4 < 2) return [236, 236, 230];
  if (side < 3.5) return [104, 106, 110];
  if (side < 3.65) return [168, 168, 164];
  if (side < 6) return [188, 184, 176];
  return [126, 150, 96];
}

function look(boxes, from, direction) {
  let near = Infinity;
  let hit = null;
  for (const box of boxes) {
    let enter = 0;
    let leave = Infinity;
    let side = 0;
    for (let axis = 0; axis < 3; axis++) {
      const a = (box.min[axis] - from[axis]) / direction[axis];
      const b = (box.max[axis] - from[axis]) / direction[axis];
      if (Math.min(a, b) > enter) [enter, side] = [Math.min(a, b), axis];
      leave = Math.min(leave, Math.max(a, b));
    }
    if (enter < leave && enter > 0 && enter < near) [near, hit] = [enter, { box, side }];
  }
  const at = (t) => from.map((start, i) => start + t * direction[i]);
  if (hit) return wall(hit.box, hit.side, at(near));
  if (direction[2] >= 0) return [150 + 70 * (1 - direction[2]), 190 + 40 * (1 - direction[2]), 236];
  const t = -from[2] / direction[2];
  const [x, y] = at(t);
  const colour = ground(x, y);
  const haze = Math.min(1, t / 250);
  return colour.map((value, i) => value + ([220, 230, 236][i] - value) * haze);
}

function draw(boxes, x, y, bearing) {
  const rows = Buffer.alloc((3 * WIDTH + 1) * HEIGHT);
  const sum = new Float64Array(3);
  let at = 0;
  for (let row = 0; row < HEIGHT; row++) {
    at++;
    for (let col = 0; col < WIDTH; col++) {
      sum.fill(0);
      for (const [u, v] of [[0.25, 0.25], [0.75, 0.25], [0.25, 0.75], [0.75, 0.75]]) {
        const yaw = ((col + u) / WIDTH) * 2 * Math.PI - Math.PI + (bearing * Math.PI) / 180;
        const pitch = Math.PI / 2 - ((row + v) / HEIGHT) * Math.PI;
        const flat = Math.cos(pitch);
        look(boxes, [x, y, EYE], [flat * Math.sin(yaw), flat * Math.cos(yaw), Math.sin(pitch)]).forEach((value, i) => (sum[i] += value));
      }
      for (const value of sum) rows[at++] = Math.round(value / 4);
    }
  }
  return rows;
}

function png(rows) {
  const chunk = (type, data) => {
    const out = Buffer.alloc(12 + data.length);
    out.writeUInt32BE(data.length, 0);
    out.write(type, 4, 'latin1');
    data.copy(out, 8);
    out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length);
    return out;
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(WIDTH, 0);
  header.writeUInt32BE(HEIGHT, 4);
  header.set([8, 2, 0, 0, 0], 8);
  return Buffer.concat([Buffer.from('\x89PNG\r\n\x1a\n', 'latin1'), chunk('IHDR', header), chunk('IDAT', deflateSync(rows, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}

mkdirSync(OUT, { recursive: true });
for (const [name, x, bearing, boxes] of [['north', 1.75, 0, streetOf(false)], ['south', -1.75, 180, streetOf(true)]]) {
  for (let i = 0; i < 5; i++) {
    const y = bearing ? 32 - 8 * i : 8 * i;
    writeFileSync(resolve(OUT, `${name}-${i + 1}.png`), png(draw(boxes, x, y, bearing)));
  }
}
console.log(`Wrote the street to ${OUT}`);
