import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mapilio } from '../../../src/data/mapilio/provider.ts';
import { withClientGraph } from '../../../src/data/provider.ts';
import { cellKey } from '../../../src/nav/cells.ts';
import { createNavigator } from '../../../src/nav/controller.ts';
import { graphOf } from '../../../src/nav/graph.ts';
import { angleDiff } from '../../../src/shared/angles.ts';
import { metresBetween } from '../../../src/shared/local.ts';
import type { NavLink } from '../../../src/types/index.ts';
import { closest, sequence } from '../../fixtures/town.ts';
import { mockProvider, townWorld } from '../../helpers/mock-world.ts';
import { setup, type Setup } from '../data/setup.ts';
import { FakeHost, last, settle } from './host.ts';
import { cellOf } from './world.ts';

const kinds = (links: readonly NavLink[] | null): string[] => (links ?? []).map(({ kind, imageId }) => `${kind} ${imageId}`);

async function visit({ provider, done }: Setup, id: string) {
  const host = new FakeHost();
  const nav = createNavigator(host, provider, {});
  await done(nav.moveTo(id));
  await done(nav.getSequence());
  for (let i = 0; i < 50 && !nav.getLinks(); i++) await done(settle());
  await done(settle());
  return { host, nav };
}

test('the way goes on beside a tile that failed', async () => {
  const net = setup(mapilio);
  const { points } = sequence('main-east');
  const keys = points.map(({ lngLat }) => cellKey(...cellOf([...lngLat])));
  const edge = keys.findIndex((key, i) => i > 14 && key !== keys[i + 1]);
  const [column, row] = keys[edge + 1]!.split('/');
  net.world.behave('tiles', { when: ({ url }) => url.includes(`/${column}/${row}/17`), fail: 503 });
  const first = points[edge - 14]!;
  assert.ok(metresBetween([...first.lngLat], [...points[edge + 1]!.lngLat]) > 60);
  const { nav } = await visit(net, String(first.id));
  for (const { id } of points.slice(edge - 13, edge + 2)) {
    assert.equal((await net.done(nav.step('next')))?.id, String(id));
  }
  nav.destroy();
  net.provider.destroy!();
});

test('the pose of a first image is the one that is known in the end', async () => {
  const { ids } = townWorld();
  let without = 0;
  for (const id of ids.filter((_, i) => i % 7 === 0)) {
    const net = setup(mapilio);
    const { nav, host } = await visit(net, id);
    const { tier, hiddenBelow, ...pose } = nav.getImage()!.pose;
    const { hiddenBelow: stated, ...known } = (await net.done(net.provider.getImage(id))).pose;
    assert.deepEqual(pose, known, id);
    assert.ok(stated === 0 && pose.hiddenBelowSource === 'assumed' && hiddenBelow < 90);
    const first = host.shows[0]!.node.pose.bearing;
    if (first === null && pose.bearing !== null) without++;
    const drawn = last(host.shows).node.pose.bearing;
    assert.ok(drawn === pose.bearing || angleDiff(drawn!, pose.bearing!) === 0);
    assert.equal(host.markers.length > 0, tier !== 'none' && nav.getLinks()!.length > 0);
    net.world.assertNoStrays();
    nav.destroy();
    net.provider.destroy!();
  }
  assert.ok(without > 0);
});

test('a provider that states no direction gets it from the track', async () => {
  const blind = townWorld({
    amend: (node) => ({ ...node, pose: { ...node.pose, bearing: null, bearingSource: 'none', travelBearing: null, grade: null } }),
  });
  const provider = withClientGraph(mockProvider(blind, { getLinks: undefined }));
  const host = new FakeHost();
  const nav = createNavigator(host, provider, {});
  const id = String(closest('main-east').id);
  await nav.moveTo(id);
  assert.equal(host.shows[0]!.node.pose.tier, 'none');
  for (let i = 0; i < 20 && (nav.getImage()!.pose.tier === 'none' || !nav.getLinks()); i++) await settle();
  const { bearing, travelBearing, tier } = nav.getImage()!.pose;
  assert.equal(tier, 'assumed');
  assert.equal(travelBearing, graphOf(provider)!.track(id));
  assert.equal(bearing, travelBearing);
  assert.ok(host.markers.length > 1);
  const ahead = kinds(nav.getLinks()).find((link) => link.startsWith('next'))!;
  assert.equal(`next ${(await nav.step('forward'))!.id}`, ahead);
  nav.destroy();
  provider.destroy!();
});
