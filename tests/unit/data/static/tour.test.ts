import assert from 'node:assert/strict';
import { test } from 'node:test';
import { staticProvider } from '../../../../src/data/static/provider.ts';
import { createNavigator } from '../../../../src/nav/controller.ts';
import type { ImageStub, StaticItem } from '../../../../src/types/index.ts';
import { FakeHost, settle, type Shown } from '../../nav/host.ts';
import { nodeOf, setup } from '../../nav/line.ts';
import { stub } from '../../nav/world.ts';

const items: StaticItem[] = [
  { id: 'a', lngLat: [29.01, 41.02], url: '/tour/a.jpg', bearing: 90, sequenceId: 's' },
  { id: 'b', lngLat: [29.0101, 41.02], url: '/tour/b.jpg', bearing: 90, sequenceId: 's', hfov: 95 },
];

test('two pictures of unknown size can be opened and walked between', async () => {
  const host = new FakeHost();
  const nav = createNavigator(host, staticProvider({ items }), {});
  assert.equal((await nav.moveTo('a')).id, 'a');
  await settle();
  const [{ node }] = host.shows as [Shown];
  assert.deepEqual([node.url, node.camera, node.source], ['/tour/a.jpg', undefined, undefined]);
  const { image } = host.of('image')[0]!;
  assert.deepEqual(image.camera, { projection: 'equirectangular', width: 6000, height: 3000 });
  assert.deepEqual(image.source, { key: 'a', width: 6000, height: 3000, levels: [{ url: '/tour/a.jpg', width: 6000, height: 3000 }] });
  assert.deepEqual([image.pose.cameraHeight, image.pose.cameraHeightSource], [2, 'assumed']);
  assert.deepEqual([host.shows[0]!.node.pose.cameraHeight, nav.getImage()!.pose.cameraHeight], [undefined, 2]);
  assert.ok(host.markers.some(({ id, distance }) => id === 'b' && distance === host.place));

  host.size = { width: 4000, height: 3000 };
  assert.equal((await nav.step('next'))?.id, 'b');
  await settle();
  assert.deepEqual(nav.getImage()!.camera, { projection: 'perspective', width: 4000, height: 3000, hfov: 95, hfovSource: 'measured' });
  assert.equal(nav.getImage()!.pose.cameraHeight, 1.3);
  assert.deepEqual(host.shows.map(({ node }) => node.id), ['a', 'a', 'b', 'b']);
  assert.deepEqual(host.of('error'), []);
  nav.destroy();
});

test('a correction of the field of view counts for a picture of unknown size too', async () => {
  const host = new FakeHost();
  host.size = { width: 4000, height: 3000 };
  const nav = createNavigator(host, staticProvider({ items }), { poseCorrections: [{ imageId: 'a', hfov: 60 }] });
  await nav.moveTo('a');
  await settle();
  assert.equal(host.shows[0]!.node.hfov, 60);
  const { length } = host.shows;
  assert.deepEqual(nav.getImage()!.camera, { projection: 'perspective', width: 4000, height: 3000, hfov: 60, hfovSource: 'measured' });
  nav.setPoseCorrections([]);
  assert.deepEqual(nav.getImage()!.camera, { projection: 'perspective', width: 4000, height: 3000, hfov: 70, hfovSource: 'default' });
  assert.equal(host.shows.length, length + 1);
  nav.destroy();
});

test('a height that somebody has measured counts before the size is known', async () => {
  const host = new FakeHost();
  const nav = createNavigator(host, staticProvider({ items: [{ ...items[0]!, cameraHeight: 2.6 }, items[1]!] }), { poseCorrections: [{ imageId: 'b', cameraHeight: 3 }] });
  await nav.moveTo('a');
  await nav.moveTo('b');
  await settle();
  assert.deepEqual([...new Set(host.shows.map(({ node }) => node.pose.cameraHeight))], [2.6, 3]);
  assert.deepEqual(host.of('image').map(({ image }) => image.pose.cameraHeight), [2.6, 3]);
  nav.setPoseCorrections([]);
  assert.equal(nav.getImage()!.pose.cameraHeight, 2);
  nav.destroy();
});

test('a panorama is not trusted to face the way it travels, also where its size came late', async () => {
  const street: ImageStub[] = [0, 1, 2].map((i) => stub(`p${i}`, i * 10, 0));
  for (const [size, tier, height] of [[{ width: 6000, height: 3000 }, 'assumed', 2], [{ width: 4000, height: 3000 }, 'approximate', 1.3]] as const) {
    const { host, nav } = setup(street, {
      async getImage(id) {
        const { camera: _, source: __, ...node } = nodeOf(street.find((item) => item.id === id)!, { grade: 'C', cameraHeight: 1.3 });
        return { ...node, url: `/${id}.jpg` };
      },
    });
    host.size = size;
    await nav.moveTo('p1');
    await settle();
    const { pose } = nav.getImage()!;
    assert.deepEqual([pose.tier, pose.cameraHeight], [tier, height]);
    const drawn = host.shows[host.shows.length - 1]!.node.pose;
    assert.deepEqual([drawn.tier, drawn.hiddenBelow > 0], [tier, true]);
    nav.destroy();
  }
});
