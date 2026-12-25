import assert from 'node:assert/strict';
import { test } from 'node:test';
import { toNode, toRecord, toStub } from '../../../src/data/node.ts';
import { poseOf } from '../../../src/data/mapilio/heading.ts';
import { wrap360 } from '../../../src/shared/angles.ts';
import type { ImageryProvider, LngLat, ProviderNode } from '../../../src/types/index.ts';
import { pointById, pointsNear, sequence, TOWN } from '../../fixtures/town.ts';
import type { TownPoint } from '../../fixtures/town.ts';
import { isViewerError } from '../../../src/shared/errors.ts';
import { Clock } from '../../helpers/clock.ts';
import { fakeOf, graphOf, useFakeGraph } from './fake-graph.ts';

useFakeGraph();
const { withClientGraph } = await import('../../../src/data/provider.ts');
const fails = (code: string) => (error: unknown) => isViewerError(error) && error.code === code;
type Wrap = (provider: ImageryProvider, window: Window) => ImageryProvider;

const row = (p: TownPoint) => ({ lngLat: [...p.lngLat] as LngLat, record: toRecord({ ...p.properties }) });
const middle = sequence('main-east').points[10]!;
const id = String(middle.id);

const SIZELESS = String(TOWN.points.find((p) => p.properties.resolution === 'nonexnone')!.id);

class Own {
  name = 'own';
  attribution = 'Own';
  capabilities: ImageryProvider['capabilities'];
  calls: string[] = [];
  asked: unknown[] = [];
  mount = 0;
  destroyed = false;
  constructor(maxRadius: number) {
    this.capabilities = {
      links: 'client',
      alternates: 'none',
      nearest: true,
      sequences: false,
      detections: false,
      coverage: false,
      poseQuality: false,
      imageTiles: false,
      report: false,
      blur: false,
      batchSize: 1,
      maxRadius,
      headingSemantics: 'image',
    };
  }
  async getImage(image: string): Promise<ProviderNode> {
    this.calls.push(`image ${image}`);
    this.asked.push(image);
    const node = toNode(row(pointById(Number(image))!), poseOf(null, null, 'unknown', true));
    return { ...node, pose: { ...node.pose, mountOffset: this.mount } };
  }
  async getNear(center: LngLat, radius: number) {
    this.calls.push(`near ${radius.toFixed(1)}`);
    if (radius > this.capabilities.maxRadius) throw new Error('too far');
    return pointsNear(center, radius).map(({ point }) => toStub(row(point)));
  }
  async findNearest() {
    return this.name as never;
  }
  destroy(): void {
    this.destroyed = true;
  }
}

function wrap(maxRadius = 200) {
  const own = new Own(maxRadius);
  const clock = new Clock();
  return { own, clock, provider: (withClientGraph as Wrap)(own as unknown as ImageryProvider, clock.asWindow()) };
}

test('a provider that has links of its own is left alone', () => {
  const own = Object.assign(new Own(200), { getLinks: async () => ({ links: [], alternates: [] }) }) as unknown as ImageryProvider;
  assert.equal(withClientGraph(own), own);
  assert.equal(graphOf(own), null);
});

test('links come from the images near the place', async () => {
  const { own, provider } = wrap();
  const { links } = await provider.getLinks!(id);
  const frames = sequence('main-east').points;
  assert.deepEqual(links.map((l) => l.imageId), [frames[11]!, frames[9]!].map((p) => String(p.id)));
  assert.deepEqual(own.calls.filter((c) => c.startsWith('image')), [`image ${id}`]);
  const { length } = own.calls;
  await provider.getLinks!(id);
  assert.equal(own.calls.length, length);
  assert.equal(provider.capabilities.alternates, 'client');
});

test('a cell is asked for in quarters where the provider does not reach around it, with the same result', async () => {
  const [whole, quarters] = [wrap(200), wrap(100)];
  await whole.provider.getLinks!(id);
  await quarters.provider.getLinks!(id);
  const near = (calls: string[]) => calls.filter((c) => c.startsWith('near')).length;
  assert.equal(near(quarters.own.calls), 4 * near(whole.own.calls));
  const held = (p: ImageryProvider) => [...fakeOf(p).cells].map(([key, points]) => [key, points!.length]).sort();
  assert.deepEqual(held(quarters.provider), held(whole.provider));
});

test('no part of a cell is further than the provider reaches', async () => {
  const [whole, parts] = [wrap(200), wrap(50)];
  await whole.provider.getLinks!(id);
  await parts.provider.getLinks!(id);
  assert.ok(parts.own.calls.length > 4 * whole.own.calls.length);
  const held = (p: ImageryProvider) => [...fakeOf(p).cells].map(([key, points]) => [key, points!.length]).sort();
  assert.deepEqual(held(parts.provider), held(whole.provider));
  const endless = wrap(Infinity);
  await endless.provider.getLinks!(id);
  assert.deepEqual(endless.own.calls.sort(), whole.own.calls.sort());
});

test('an image whose size is not known has a node and links like any other', async () => {
  const { provider } = wrap();
  const node = await provider.getImage(SIZELESS);
  assert.equal(node.id, SIZELESS);
  assert.equal(node.camera, undefined);
  assert.ok(await provider.getLinks!(SIZELESS));
});

test('ids are text for the provider and the graph, and checked before they are used', async () => {
  const { own, provider } = wrap();
  await provider.getLinks!(middle.id as unknown as string);
  assert.deepEqual(own.calls.filter((c) => c.startsWith('image')), [`image ${id}`]);
  const there = fakeOf(provider).near([...middle.lngLat], 0.5);
  assert.deepEqual(there.map((stub) => stub.id), [id]);
  assert.equal(typeof own.asked[0], 'string');
  assert.equal((await provider.getImage(middle.id as unknown as string)).pose.travelBearing, fakeOf(provider).track(id));
  const { length } = own.calls;
  for (const bad of ['', null, undefined, {}, 1.5] as string[]) {
    await assert.rejects(provider.getImage(bad), fails('invalid_id'));
    await assert.rejects(provider.getLinks!(bad), fails('invalid_id'));
  }
  assert.equal(own.calls.length, length);
});

test('an image that is opened keeps its surroundings while others are looked up', async () => {
  for (const priority of ['high', 'low'] as const) {
    const { own, provider } = wrap();
    const { getImage } = own;
    own.getImage = async (image) => {
      const i = Number(image);
      return i > 100 ? getImage.call(own, image) : { ...(await getImage.call(own, id)), id: image, lngLat: [10 + i * 0.02, 45] };
    };
    await provider.getLinks!(id, { priority: 'low' });
    const held = [...fakeOf(provider).cells.keys()];
    await provider.getImage(id, { priority });
    for (let i = 1; i <= 12; i++) await provider.getLinks!(String(i), { priority: 'low' });
    assert.equal(held.every((key) => fakeOf(provider).cells.has(key)), priority === 'high');
  }
});

test('destroy ends what is under way, and nothing is taken on after it', { timeout: 5_000 }, async () => {
  const { own, provider, clock } = wrap();
  const { getImage } = own;
  own.getNear = () => new Promise(() => {});
  const links = assert.rejects(provider.getLinks!(id), fails('destroyed'));
  const near = assert.rejects(provider.getNear([...middle.lngLat], 10), fails('destroyed'));
  own.getImage = () => new Promise(() => {});
  const image = assert.rejects(provider.getImage(id), fails('destroyed'));
  await clock.settle();
  provider.destroy!();
  await Promise.all([links, near, image]);
  own.getImage = getImage;
  const { length } = own.calls;
  await assert.rejects(provider.getLinks!(id), fails('destroyed'));
  await assert.rejects(provider.getImage(id), fails('destroyed'));
  await assert.rejects(provider.getNear([...middle.lngLat], 10), fails('destroyed'));
  assert.equal(own.calls.length, length);
  assert.equal(fakeOf(provider).cells.size, 0);
  assert.equal(clock.pending.timeouts, 0);
});

test('a provider that throws at once is a rejection', async () => {
  const { own, provider } = wrap();
  own.getNear = () => {
    throw new Error('at once');
  };
  const work = provider.getNear([...middle.lngLat], 10);
  await assert.rejects(work, /at once/);
});

test('the track gives the direction of travel, and the bearing where there is none', async () => {
  const { own, provider } = wrap();
  own.mount = 90;
  assert.equal((await provider.getImage(id)).pose.bearing, null);
  await provider.getLinks!(id);
  const { pose } = await provider.getImage(id);
  const track = fakeOf(provider).track(id)!;
  assert.equal(pose.travelBearing, track);
  assert.equal(pose.bearing, wrap360(track - 90));
  assert.equal(pose.bearingSource, 'travel');
});

test('methods of a class keep their object, and those it lacks are not there', async () => {
  const { own, provider } = wrap();
  assert.equal(await provider.findNearest!([0, 0]), 'own');
  assert.equal(provider.getSequence, undefined);
  assert.equal(provider.resolve, undefined);
  provider.destroy!();
  assert.equal(own.destroyed, true);
});

test('when nothing near can be had the failure is told', async () => {
  const { own, provider, clock } = wrap();
  own.getNear = async () => {
    throw new Error('down');
  };
  await assert.rejects(provider.getLinks!(id), /down/);
  provider.destroy!();
  assert.equal(clock.pending.timeouts, 0);
});

test('an image that is asked for again comes from memory, with what is known about its pose by then', async () => {
  const { own, provider } = wrap();
  const first = await provider.getImage(id);
  assert.equal(first.pose.travelBearing, null);
  await provider.getLinks!(id);
  const again = await provider.getImage(id);
  assert.notEqual(again.pose.travelBearing, null);
  assert.equal(again.pose.bearingSource, 'travel');
  assert.deepEqual({ ...again, pose: first.pose }, first);
  assert.deepEqual(own.calls.filter((call) => call.startsWith('image')), [`image ${id}`]);
  provider.destroy!();
  await assert.rejects(provider.getImage(id), fails('destroyed'));
});
