import assert from 'node:assert/strict';
import { test } from 'node:test';
import { World } from '../../fixtures/world.ts';
import { TOWN, closest, imageById, sequence } from '../../fixtures/town.ts';
import { legacyFrames } from '../../fixtures/legacy.ts';
import { MOCK_IMAGE_HOST, mockProvider, townWorld, worldOf } from '../../helpers/mock-world.ts';
import { angleDiff } from '../../../src/shared/angles.ts';

const world = townWorld();
const at = (index: number): string => String(sequence('main-east').points[index]!.id);

test('the whole town is there, or the sequences asked for', () => {
  assert.equal(world.ids.length, TOWN.points.length);
  const lane = townWorld({ sequences: ['lane'] });
  assert.deepEqual(lane.ids, sequence('lane').points.map((p) => String(p.id)));
  assert.equal(lane.node(at(0)), null);
  assert.equal(lane.sequence(sequence('main-east').id), null);
  assert.equal(lane.legacy(sequence('main-east').id, 1), null);
});

test('links lead along the sequence and into the crossing street', () => {
  const links = world.links(at(5))!;
  assert.deepEqual(links.slice(0, 2).map((link) => [link.kind, link.imageId]), [['next', at(6)], ['prev', at(4)]]);
  assert.ok(angleDiff(links[0]!.bearing, 68) < 10);
  const junction = String(closest('main-east').id);
  assert.ok(world.links(junction)!.some((link) => link.kind === 'branch'));
  const end = sequence('main-east').points.slice(-1)[0]!;
  assert.ok(world.links(String(end.id))!.some((link) => link.kind === 'continue'));
});

test('other dates are grouped by day, newest first', () => {
  const id = String(closest('main-east', -40, -16).id);
  const { current, days, hasMore } = world.alternates(id)!;
  assert.equal(current, '2025-06-14');
  assert.equal(hasMore, false);
  const dates = days.map((day) => day.date);
  assert.ok(dates.includes('2026-04-19') && dates.includes('2025-09-02'));
  assert.deepEqual(dates, [...dates].sort().reverse());
  for (const day of days) {
    assert.equal(day.imageId, day.items[0]!.imageId);
    assert.ok(day.items.every((item) => item.capturedAt!.startsWith(day.date)));
  }
});

test('the nearest image is the best or the closest one', () => {
  const flat = closest('cross-phone', 0, 0);
  const place = [...flat.lngLat] as [number, number];
  assert.equal(world.nearest(place, 50, 'nearest'), String(flat.id));
  const best = imageById(Number(world.nearest(place)))!;
  assert.equal(best.pano, true);
  assert.equal(world.nearest([0, 0]), null);
});

test('an old link counts the legacy list', () => {
  const phone = sequence('cross-phone').id;
  assert.equal(world.legacy(phone, 7), String(legacyFrames(phone)[6]!.id));
  assert.equal(world.legacy(phone, 1000), null);
});

test('an answer can be changed without changing the world', () => {
  const node = world.node(at(3))!;
  node.pose.bearing = 1;
  world.links(at(3))!.length = 0;
  assert.notEqual(world.node(at(3))!.pose.bearing, 1);
  assert.notEqual(world.links(at(3))!.length, 0);
});

test('the network fixture answers the image URLs', async () => {
  const network = new World({ images: MOCK_IMAGE_HOST, fileWidth: 256 });
  for (const name of ['main-east', 'cross-phone', 'cross-phone-wide', 'small-flat'] as const) {
    const { source } = world.node(String(sequence(name).points[0]!.id))!;
    const level = source!.levels[1];
    const cell = level && { x0: 0, y0: 0, x1: level.tileWidth!, y1: level.tileHeight!, h: level.tileHeight! };
    const tile = level && level.url.replace(/\{(\w+)\}/g, (_, key: string) => String(cell![key as 'x0']));
    for (const url of [source!.levels[0]!.url, source!.poster!, source!.fallback!.url, tile]) {
      if (url) assert.equal((await network.fetch(url)).status, 200, url);
    }
  }
  network.assertNoStrays();
});

test('a provider serves the same world', async () => {
  const provider = mockProvider(world, { attribution: 'Town survey' });
  assert.equal(worldOf(provider), world);
  assert.equal(worldOf({ ...provider }), null);
  assert.equal(provider.attribution, 'Town survey');
  assert.deepEqual(await provider.getImage(at(2)), world.node(at(2)));
  assert.equal((await provider.getLinks!(at(2))).links.length, world.links(at(2))!.length);
  assert.equal((await provider.findNearest!(world.node(at(2))!.lngLat, { prefer: 'nearest' }))!.id, at(2));
  await assert.rejects(provider.getImage('no-such-image'), { code: 'image_not_found', imageId: 'no-such-image' });
});
