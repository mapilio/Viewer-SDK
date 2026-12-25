import assert from 'node:assert/strict';
import { test } from 'node:test';
import { groupAlternates } from '../../../src/nav/timetravel.ts';
import type { Alternate, Alternates, ImageryProvider, ImageNode, ViewerOptions } from '../../../src/types/index.ts';
import { closest } from '../../fixtures/town.ts';
import { mockProvider, townWorld } from '../../helpers/mock-world.ts';
import { createNavigator } from '../../../src/nav/controller.ts';
import { bindGraph } from '../../../src/nav/graph.ts';
import { FakeHost, last, settle } from './host.ts';
import { at, capabilities, east, nodeOf } from './line.ts';
import { graphFrom, secondsAfter, stub } from './world.ts';

const image = (capturedAt: string | null): ImageNode => ({ id: 'here', capturedAt }) as ImageNode;

const pass = (imageId: string, capturedAt: string | null, distance = 1, sameDirection = true): Alternate => ({
  imageId,
  capturedAt,
  distance,
  sameDirection,
  projection: 'equirectangular',
  sequenceId: imageId,
});

test('days run from the newest to the oldest, and the same direction stands for a day', () => {
  const list = [
    pass('a', '2021-05-02T10:00:00', 1, false),
    pass('b', '2023-01-09T10:00:00', 5),
    pass('c', '2021-05-02T18:00:00', 9),
    pass('d', '2021-05-02T08:00:00', 4),
    pass('e', '2022-12-31T10:00:00', 0),
    pass('f', '2021-05-02T09:00:00', 0.5, false),
    pass('g', null),
  ];
  const { imageId, current, days, hasMore } = groupAlternates(image('2021-05-02T11:00:00'), list);
  assert.deepEqual([imageId, current, hasMore], ['here', '2021-05-02', false]);
  assert.deepEqual(
    days.map(({ date, imageId: id, items }) => [date, id, items.map((item) => item.imageId).join('')]),
    [
      ['2023-01-09', 'b', 'b'],
      ['2022-12-31', 'e', 'e'],
      ['2021-05-02', 'd', 'dcfa'],
    ],
  );
  assert.deepEqual(list.map((item) => item.imageId).join(''), 'abcdefg');
});

test('a capture near midnight stays on the day it was given with', () => {
  const list = [
    pass('late', '2021-05-02T23:59:58.500+02:00'),
    pass('early', '2021-05-03T00:00:01+02:00'),
    pass('utc', '2021-05-03T00:00:01Z'),
    pass('plain', '2021-05-02T23:59:59'),
  ];
  const { current, days } = groupAlternates(image('2021-05-03T00:30:00+09:00'), list);
  assert.equal(current, '2021-05-03');
  assert.deepEqual(days.map(({ date, items }) => [date, items.map(({ imageId }) => imageId)]), [
    ['2021-05-03', ['early', 'utc']],
    ['2021-05-02', ['late', 'plain']],
  ]);
  assert.equal(groupAlternates(image(null), []).current, null);
});

test('thirty days with ten images each, and a word when there are more', () => {
  const day = (i: number): string => `20${10 + Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, '0')}-15T12:00:00`;
  const days = (count: number): Alternate[] => Array.from({ length: count }, (_, i) => pass(`d${i}`, day(i)));
  const items = (count: number): Alternate[] => Array.from({ length: count }, (_, i) => pass(`i${i}`, day(0), count - i));
  assert.deepEqual([groupAlternates(image(null), days(30)).days.length, groupAlternates(image(null), days(30)).hasMore], [30, false]);
  const many = groupAlternates(image(null), days(31));
  assert.deepEqual([many.days.length, many.hasMore, many.days[0]!.imageId, last(many.days).imageId], [30, true, 'd30', 'd1']);
  assert.deepEqual([groupAlternates(image(null), items(10)).days[0]!.items.length, groupAlternates(image(null), items(10)).hasMore], [10, false]);
  const [full] = [groupAlternates(image(null), items(11))];
  assert.deepEqual([full.days[0]!.items.length, full.hasMore, full.days[0]!.imageId, last(full.days[0]!.items).imageId], [10, true, 'i10', 'i1']);
  assert.equal(groupAlternates(image(null), days(2), true).hasMore, true);
});

test('the other dates are told once they are known, and again when they change', async () => {
  const world = townWorld();
  const stubs = world.ids.map((id) => world.near(world.node(id)!.lngLat, 0.5).find((item) => item.id === id)!);
  const graph = graphFrom(stubs);
  const provider = mockProvider(world, { getLinks: async (id) => graph.links(id)! });
  bindGraph(provider, graph);
  const host = new FakeHost();
  const options: ViewerOptions = { prefetch: false };
  const nav = createNavigator(host, provider, options);
  assert.equal(nav.getAlternates(), null);
  const id = String(closest('main-east', 40).id);
  await nav.moveTo(id);
  await settle();
  const [told, ...more] = host.of('alternates');
  assert.equal(more.length, 0);
  assert.deepEqual(told, { imageId: id, alternates: nav.getAlternates() });
  const shape = ({ imageId, current, days, hasMore }: Alternates): unknown => [imageId, current, hasMore, days.map(({ date, items }) => [date, items.map((item) => item.imageId)])];
  assert.deepEqual(shape(nav.getAlternates()!), shape(world.alternates(id)!));
  assert.ok(nav.getAlternates()!.days.length > 1);
  const gone = nav.getAlternates()!.days[0]!.imageId;
  graph.remove(gone);
  assert.equal(host.of('alternates').length, 2);
  assert.notEqual(nav.getAlternates()!.days[0]!.imageId, gone);
  options.timeTravel = false;
  nav.refresh({ timeTravel: options.timeTravel });
  assert.equal(nav.getAlternates(), null);
  await nav.step('next');
  await settle();
  assert.equal(host.of('alternates').length, 2);
  options.timeTravel = true;
  nav.refresh({ timeTravel: options.timeTravel });
  assert.equal(host.of('alternates').length, 3);
  assert.equal(nav.getAlternates()!.imageId, nav.getImage()!.id);
  nav.destroy();
});

test('a server that sends the links with the image is asked for the other dates only where they are wanted', async () => {
  let calls = 0;
  const other = stub('z', 0, 3, { sequenceId: 'z', capturedAt: secondsAfter(9e6) });
  const server: Partial<ImageryProvider> = {
    capabilities: { ...capabilities, links: 'server', alternates: 'server' },
    getImage: async (id) => ({ ...nodeOf(east.find((item) => item.id === id)!), links: [] }),
    getLinks: async () => {
      calls++;
      return { links: [], alternates: [pass('z', other.capturedAt)], alternatesHasMore: true };
    },
  };
  const options: ViewerOptions = { timeTravel: false };
  const { nav, host } = await at('e15', east, server, { bound: false, options });
  assert.equal(calls, 0);
  options.timeTravel = true;
  nav.refresh({ timeTravel: options.timeTravel });
  await settle();
  assert.equal(calls, 1);
  const { days, hasMore, current } = nav.getAlternates()!;
  assert.deepEqual([days.length, hasMore, current], [1, true, '2020-06-01']);
  assert.equal(host.of('links').length, 1);
  await nav.moveTo('e16');
  await settle();
  assert.equal(calls, 2);
  const none = await at('e15', east, { ...server, capabilities: { ...capabilities, links: 'server', alternates: 'none' } }, { bound: false });
  assert.equal(calls, 2);
  assert.equal(none.nav.getAlternates(), null);
  assert.deepEqual(none.host.of('alternates'), []);
});
