import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mapilio } from '../../../src/data/mapilio/provider.ts';
import { withClientGraph } from '../../../src/data/provider.ts';
import { staticProvider } from '../../../src/data/static/provider.ts';
import { graphOf } from '../../../src/nav/graph.ts';
import { fromLocal, localFrame } from '../../../src/shared/local.ts';
import type { ImageryProvider, LngLat, ProviderNode } from '../../../src/types/index.ts';
import { denseAnswer } from '../../fixtures/dense.ts';
import { sequence, TOWN } from '../../fixtures/town.ts';
import { setup } from './setup.ts';

test('the provider and the navigation graph work together', async () => {
  const { provider, done, world, clock } = setup(mapilio);
  const frames = sequence('main-east').points;
  const own = frames[10]!;
  const graph = graphOf(provider)!;
  const { links } = await done(provider.getLinks!(String(own.id)));
  const to = (kind: string) => links.find((l) => l.kind === kind)?.imageId;
  assert.deepEqual([to('next'), to('prev')], [String(frames[11]!.id), String(frames[9]!.id)]);
  assert.deepEqual(graph.missing(String(own.id)), []);
  assert.equal((await done(provider.getImage(String(own.id)))).pose.bearingSource, 'travel');

  const next = String(frames[11]!.id);
  world.behave('wfs', { when: (r) => r.url.includes(`id%3D${next}`), answer: (_, usual) => ({ ...usual(), body: '{"features":[]}' }) });
  await assert.rejects(done(provider.getImage(next)));
  const again = await done(provider.getLinks!(String(own.id)));
  assert.ok(!again.links.some((l) => l.imageId === next));
  assert.ok(!(await done(provider.getNear([...own.lngLat], 60))).some((s) => s.id === next));
  provider.destroy!();

  const dense = setup(mapilio);
  dense.world.behave('tiles', { answer: denseAnswer });
  const near = await dense.done(dense.provider.getNear([...TOWN.origin], 60));
  assert.equal(near.filter((s) => Number(s.id) < 600_000).length, 6_977);
  world.assertNoStrays();
  dense.world.assertNoStrays();
  assert.equal(clock.pending.timeouts, 0);
});

test('a fresh upload keeps its links when the tile it is not in arrives', async () => {
  const { provider, done, world, clock } = setup(mapilio);
  const own = String(sequence('main-east').points[33]!.id);
  const graph = graphOf(provider)!;
  world.behave('tiles', { fail: 503 });
  const before = (await done(provider.getLinks!(own))).links.map((l) => l.imageId);
  world.behave('tiles', { answer: denseAnswer });
  const told: string[] = [];
  graph.onChange((ids) => told.push(...ids));
  await clock.run(31_000);
  const after = graph.links(own)!.links;
  assert.deepEqual(after.filter((l) => l.kind === 'next' || l.kind === 'prev').map((l) => l.imageId), before.slice(0, 2));
  assert.ok(told.includes(own));
  world.assertNoStrays();
});

test('a viewer that walks along a street and back keeps the surroundings of its image', async () => {
  const { provider, done } = setup(mapilio);
  const graph = graphOf(provider)!;
  const street = sequence('main-east').points.map((p) => String(p.id));
  const current = street[0]!;
  let asked = 0;
  for (const id of [...street, ...street.slice(0, -1).reverse()]) {
    await done(provider.getImage(id, { priority: 'high' }));
    if (graph.links(id)) continue;
    asked++;
    await done(provider.getLinks!(id));
  }
  assert.ok(asked < 10);
  const { lngLat } = sequence('main-east').points[0]!;
  const near = graph.near([...lngLat], 30).length;
  for (let i = 1; i <= 24; i++) await done(provider.getNear([lngLat[0] + i * 0.01, lngLat[1]], 10));
  assert.ok(graph.links(current));
  assert.equal(graph.near([...lngLat], 30).length, near);
});

test('the direction of a camera is not passed off as the direction of travel', async () => {
  const items = (['a', 'b'] as const).map((id, i) => ({ id, lngLat: [29.01 + i * 0.0001, 41.02] as LngLat, url: `/${id}.jpg`, bearing: 90 }));
  const own = staticProvider({ items });
  assert.deepEqual((await own.getLinks!('a')).links.map(({ imageId }) => imageId), ['b']);
  const { pose } = await own.getImage('a');
  assert.deepEqual([pose.bearing, pose.bearingSource, pose.travelBearing], [90, 'direct', null]);

  for (const [headingSemantics, travel] of [['image', null], ['travel', 90], ['mixed', 90], ['unknown', 90]] as const) {
    const plain: ImageryProvider = {
      name: 'plain',
      attribution: '',
      capabilities: { ...own.capabilities, headingSemantics },
      async getImage(id) {
        const node = await own.getImage(id);
        return { ...node, pose: { ...node.pose, travelBearing: null } } satisfies ProviderNode;
      },
      getNear: own.getNear,
    };
    const wrapped = withClientGraph(plain);
    assert.equal((await wrapped.getLinks!('a')).links.length, 1);
    assert.equal((await wrapped.getImage('a')).pose.travelBearing, travel, headingSemantics);
    wrapped.destroy!();
  }
});

test('the list of a sequence tells where its cameras point before its frames are loaded', async () => {
  const { provider, done, world } = setup(mapilio);
  const { properties } = sequence('main-east').points[0]!;
  const frame = localFrame([-20, 40]);
  const features = Array.from({ length: 8 }, (_, i) => ({
    geometry: { coordinates: fromLocal(frame, i * 120, 0) },
    properties: { ...properties, id: 700 + i, sequence_uuid: 'compass', heading: 45, capture_time: `2025-06-14T09:12:0${i}Z` },
  }));
  world.behave('wfs', { answer: ({ url }, usual) => ({ ...usual(), body: JSON.stringify({ features: features.filter(({ properties: { id } }) => !url.includes('id%3D7') || url.includes(`id%3D${id}`)) }) }) });
  await done(provider.getLinks!('703'));
  assert.equal((await done(provider.getImage('703'))).pose.travelBearing, 45);
  await done(provider.getSequence!('compass'));
  const { pose } = await done(provider.getImage('703'));
  assert.deepEqual([pose.bearing, pose.bearingSource, pose.travelBearing], [45, 'direct', null]);
});
