import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { bearing, NavIndex } from '../../../src/nav/nav2.ts';
import type { NavPoint } from '../../../src/nav/nav2.ts';

interface Rows {
  scenes: { name: string; point_fields: string[]; rows: (string | number)[][] }[];
}

interface Every {
  scenes: { name: string; track: (number | null)[]; s: number[]; links: string[]; alternates: string[] }[];
}

const read = <T>(name: string): T => JSON.parse(readFileSync(new URL(`../../vectors/${name}`, import.meta.url), 'utf8')) as T;

const { scenes } = read<Rows>('nav-links.json');
const every = read<Every>('nav-links-every.json').scenes;

test('there is an answer for each of 7465 photos', () => {
  assert.deepEqual(
    every.map(({ name, links }) => [name, links.length]),
    scenes.map(({ name, rows }) => [name, rows.length]),
  );
  assert.equal(every.reduce((sum, { links }) => sum + links.length, 0), 7465);
});

scenes.forEach(({ name, point_fields, rows }, scene) => {
  test(`${name}: links and other passes of every photo`, () => {
    const at = (field: string): number => point_fields.indexOf(field);
    const points = rows.map(
      (row): NavPoint => ({
        id: row[at('id')]!,
        seq: String(row[at('seq')]),
        ord: Number(row[at('i')]),
        x: Number(row[at('x')]),
        y: Number(row[at('y')]),
        t: Number(row[at('t')]),
        pano: row[at('pano')] === 1,
        user: row[at('user')]!,
      }),
    );
    const byId = new Map(points.map((point) => [point.id, point]));
    const index = new NavIndex(points);
    const expected = every[scene]!;

    points.forEach((point, i) => {
      const track = index.track(point.id);
      const wanted = expected.track[i]!;
      if (wanted === null) assert.equal(track, null);
      else assert.ok(Math.abs(track! - wanted) < 0.006 || Math.abs(track! - wanted) > 359.99, `${point.id}: ${track} for ${wanted}`);
      assert.ok(Math.abs(index.spacing(point.id)! - expected.s[i]!) < 0.006, `${point.id}: spacing`);

      const { links, alternates } = index.links(point.id);
      assert.equal(links.map(({ kind, to }) => `${kind[0]}${to.id}`).join(' '), expected.links[i], `links of ${point.id}`);
      const passes = expected.alternates[i]!.split(' ').filter(Boolean);
      const found = alternates.map(({ to, sameDirection }) => `${sameDirection ? '' : '-'}${to.id}`);
      assert.deepEqual([...found].sort(), [...passes].sort(), `passes at ${point.id}`);
      found.forEach((id, at) => {
        const difference = alternates[at]!.distance - alternates[found.indexOf(passes[at]!)]!.distance;
        assert.ok(id === passes[at] || Math.abs(difference) < 1e-12, `order of the passes at ${point.id}`);
      });
      for (const link of links) {
        const to = byId.get(link.to.id)!;
        assert.equal(link.to, to);
        assert.ok(Math.abs(link.distance - Math.hypot(to.x - point.x, to.y - point.y)) < 1e-9);
        assert.ok(Math.abs(link.bearing - bearing(point, to)) < 1e-9);
      }
    });
  });
});
