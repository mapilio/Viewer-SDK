import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { bearing, compareIds, NAV2, NavIndex } from '../../../src/nav/nav2.ts';
import type { NavPoint } from '../../../src/nav/nav2.ts';

type ExpectedLink = [kind: string, id: number, distance: number, bearing: number];
type ExpectedAlternate = [id: number, distance: number, sameDirection: number];

interface Case {
  focus: number;
  checks: { track: number | null; s: number };
  expected: { links: ExpectedLink[]; alternates: ExpectedAlternate[] };
}

interface Scene {
  name: string;
  point_fields: string[];
  rows: (string | number)[][];
  cases: Case[];
}

const vectors = JSON.parse(readFileSync(new URL('../../vectors/nav-links.json', import.meta.url), 'utf8')) as {
  thresholds: typeof NAV2;
  scenes: Scene[];
};

function points(scene: Scene): NavPoint[] {
  const at = (name: string): number => scene.point_fields.indexOf(name);
  const [id, seq, ord, x, y, t, pano, user] = ['id', 'seq', 'i', 'x', 'y', 't', 'pano', 'user'].map(at) as [
    number, number, number, number, number, number, number, number,
  ];
  return scene.rows.map((r) => ({
    id: r[id] as number,
    seq: r[seq] as string,
    ord: r[ord] as number,
    x: r[x] as number,
    y: r[y] as number,
    t: r[t] as number,
    pano: Boolean(r[pano]),
    user: r[user] as string,
  }));
}

const close = (a: number, b: number, tolerance: number): boolean => Math.abs(((a - b + 540) % 360) - 180) <= tolerance;

test('the thresholds are those the vectors were made with', () => {
  assert.deepEqual(NAV2, vectors.thresholds);
});

for (const scene of vectors.scenes) {
  test(`links: ${scene.name}`, () => {
    const index = new NavIndex(points(scene));
    assert.equal(index.size, scene.rows.length);

    for (const c of scene.cases) {
      const track = index.track(c.focus);
      assert.equal(track === null, c.checks.track === null, `track of ${c.focus}`);
      if (track !== null && c.checks.track !== null) assert.ok(close(track, c.checks.track, 0.06), `track of ${c.focus}`);
      assert.ok(Math.abs(index.spacing(c.focus) - c.checks.s) <= 0.006, `spacing of ${c.focus}`);

      const want = c.expected;
      const got = index.links(c.focus);
      const where = `${scene.name} / ${c.focus}`;

      assert.deepEqual(
        got.links.map((l) => [l.kind, l.to.id]),
        want.links.map((l) => [l[0], l[1]]),
        `links of ${where}`,
      );
      got.links.forEach((l, i) => {
        const e = want.links[i]!;
        assert.ok(Math.abs(l.distance - e[2]) <= 0.05, `distance ${i} of ${where}`);
        assert.ok(close(l.bearing, e[3], 0.5), `bearing ${i} of ${where}`);
      });

      assert.deepEqual(
        got.alternates.map((a) => [a.to.id, a.sameDirection ? 1 : 0]),
        want.alternates.map((a) => [a[0], a[2]]),
        `alternates of ${where}`,
      );
    }
  });
}

test('bearings on a plane', () => {
  assert.equal(bearing({ x: 0, y: 0 }, { x: 0, y: 1 }), 0);
  assert.equal(bearing({ x: 0, y: 0 }, { x: 1, y: 0 }), 90);
  assert.equal(bearing({ x: 0, y: 0 }, { x: -1, y: 0 }), 270);
});

test('ids are compared by value only where both are whole numbers', () => {
  const sorted = (ids: (string | number)[]): (string | number)[] => ids.sort(compareIds);
  assert.deepEqual(sorted(['10', '9', '100']), ['9', '10', '100']);
  assert.deepEqual(sorted([10, 9]), [9, 10]);
  assert.deepEqual(sorted(['99', '1e2', '0x10', '9']), ['0x10', '1e2', '9', '99']);
  assert.deepEqual(sorted(['b', '-2', '-10', 'a']), ['-10', '-2', 'a', 'b']);
  assert.ok(compareIds('90071992547409930001', '90071992547409930002') < 0);
  assert.equal(compareIds('7', '7'), 0);
});

test('a lone photo has no links, an unknown id gives empty lists', () => {
  const index = new NavIndex([{ id: 'a', seq: 's', ord: 0, x: 0, y: 0, t: 0, pano: true }]);
  assert.deepEqual(index.links('a'), { links: [], alternates: [] });
  assert.deepEqual(index.links('nope'), { links: [], alternates: [] });
});

test('heading stands in for a track that cannot be derived', () => {
  const lone = { id: 'x', seq: 'other', ord: 0, x: 0, y: 0, t: 0, pano: true, heading: 90 };
  const street: NavPoint[] = [];
  for (let i = 0; i < 8; i++) street.push({ id: `p${i}`, seq: 'street', ord: i, x: 6 + i * 6, y: 0.5, t: 100 + i, pano: true });
  const index = new NavIndex([lone, ...street]);
  assert.equal(index.track('x'), 90);
  const { links } = index.links('x');
  assert.equal(links.length, 1);
  assert.equal(links[0]!.kind, 'continue');
  assert.equal(links[0]!.to.id, 'p0');
});
