import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mapilio } from '../../../src/data/mapilio/provider.ts';
import { graphOf } from '../../../src/nav/graph.ts';
import type { Alternate, NavLink } from '../../../src/types/index.ts';
import { setup } from '../data/setup.ts';
import { readVectors } from './world.ts';

interface Scene {
  name: string;
  tiles: { column: number; row: number; missing: [number, number][] };
  rows: [id: number, ...rest: unknown[]][];
  expected: { links: string[]; alternates: string[] };
}

type Answer = { links: NavLink[]; alternates: Alternate[] };

const { scenes } = readVectors<{ scenes: Scene[] }>('nav-frame-order.json');

function reference(name: string): { tiles: Scene['tiles']; answers: Map<string, string> } {
  const { tiles, rows, expected } = scenes.find((scene) => scene.name === name)!;
  return { tiles, answers: new Map(rows.map(([id], i) => [String(id), `${expected.links[i]} | ${expected.alternates[i]}`])) };
}

const written = ({ links, alternates }: Answer): string =>
  `${links.map(({ kind, imageId }) => kind[0] + imageId).join(' ')} | ${alternates.map(({ imageId, sameDirection }) => (sameDirection ? '' : '-') + imageId).join(' ')}`;

const whole = reference('town');
const cut = reference('town-cut');

test('the provider answers with the links of the reference for every image of the town', async () => {
  const { provider, done, world } = setup(mapilio);
  assert.ok(whole.answers.size > 350);
  for (const [id, wanted] of whole.answers) assert.equal(written(await done(provider.getLinks!(id))), wanted, id);
  assert.deepEqual(new Set(world.requests.map(({ route }) => route)), new Set(['wfs', 'tiles']));
  world.assertNoStrays();
  provider.destroy!();
});

test('without one tile the links are those of the tiles that are there, and the late tile completes them', async () => {
  const { provider, done, world, clock } = setup(mapilio);
  const graph = graphOf(provider)!;
  const { column, row, missing } = cut.tiles;
  assert.equal(missing.length, 1);
  const [across, down] = missing[0]!;
  const late = `/map/${column + across}/${row + down}/17`;
  world.behave('tiles', { when: ({ url }) => url.endsWith(late), fail: 503 });
  world.behave('wfs', { when: ({ url }) => url.toLowerCase().includes('bbox'), fail: 503 });

  const touched = [...cut.answers].filter(([id, answer]) => answer !== whole.answers.get(id));
  assert.ok(touched.length >= 10);
  for (const [id, wanted] of cut.answers) assert.equal(written(await done(provider.getLinks!(id))), wanted, id);

  const told: string[] = [];
  graph.onChange((ids) => told.push(...ids));
  for (const [id] of touched) await done(provider.getLinks!(id));
  world.behave('tiles', null);
  await clock.run(130_000);
  for (const [id] of touched) {
    assert.ok(told.includes(id), id);
    assert.equal(written(await done(provider.getLinks!(id))), whole.answers.get(id), id);
  }
  world.assertNoStrays();
  provider.destroy!();
});
