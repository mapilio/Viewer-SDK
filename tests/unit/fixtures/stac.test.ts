import assert from 'node:assert/strict';
import { test } from 'node:test';
import { STAC_ROOT, StacHost, pictureUrl, pointOfItem, stacAnswer, stacId, stacItem } from '../../fixtures/stac.ts';
import type { StacFixtureItem, StacFixtureLink, StacOptions } from '../../fixtures/stac.ts';
import { TOWN, pointsNear, sequence } from '../../fixtures/town.ts';

interface List {
  features: StacFixtureItem[];
  links: StacFixtureLink[];
}

const get = <T = List>(path: string, options?: StacOptions): T => {
  const answer = stacAnswer(STAC_ROOT + path, options);
  assert.equal(answer?.status, 200, path);
  return answer.body as T;
};
const status = (path: string): number | undefined => stacAnswer(STAC_ROOT + path)?.status;
const rels = (links: readonly StacFixtureLink[]) => links.map(({ rel }) => rel);
const own = sequence('main-east').points;

test('the landing page leads to the search and to the collections', () => {
  const { stac_version: version, links } = get<{ stac_version: string; links: StacFixtureLink[] }>('');
  assert.match(version, /^1\./);
  assert.deepEqual(links.filter(({ rel }) => rel === 'search').map(({ method }) => method), ['POST', undefined]);
  assert.equal(links.find(({ rel }) => rel === 'data')!.href, `${STAC_ROOT}/collections`);
});

test('every public picture is an item with an id of its own, and no other is', () => {
  assert.equal(new Set(TOWN.points.map(stacId)).size, TOWN.points.length);
  for (const point of TOWN.points) {
    assert.equal(pointOfItem(stacId(point)), point);
    const [item] = get(`/search?ids=${stacId(point)}`).features;
    assert.deepEqual(item, JSON.parse(JSON.stringify(stacItem(point, true))));
    assert.deepEqual(item!.geometry.coordinates, [...point.lngLat]);
  }
  for (const hidden of TOWN.images.filter((p) => p.hidden)) assert.deepEqual(get(`/search?ids=${stacId(hidden)}`).features, []);
});

test('the tiles of a panorama cover its stored size', () => {
  for (const point of TOWN.points) {
    const item = stacItem(point);
    const matrix = item.properties['tiles:tile_matrix_sets']?.geovisio.tileMatrix[0];
    assert.equal(!!matrix, point.pano);
    assert.equal(!!item.asset_templates, point.pano);
    if (matrix) assert.deepEqual([matrix.matrixWidth * matrix.tileWidth, matrix.matrixHeight * matrix.tileHeight], [point.width, point.height]);
  }
  assert.equal(stacItem(sequence('rig').points[0]!).properties['tiles:tile_matrix_sets']!.geovisio.tileMatrix[0]!.matrixWidth, 16);
});

test('neighbours are named for a single picture only', () => {
  const [a, b, c] = own as unknown as [typeof own[0], typeof own[0], typeof own[0]];
  const { links } = get(`/search?ids=${stacId(b)}`).features[0]!;
  const to = (rel: string) => links.filter((link) => link.rel === rel);
  assert.deepEqual([to('next')[0]!.id, to('prev')[0]!.id], [stacId(c), stacId(a)]);
  assert.deepEqual(to('next')[0]!.geometry!.coordinates, [...c.lngLat]);
  const item = get<StacFixtureItem>(`/collections/${b.sequence}/items/${stacId(b)}`);
  assert.deepEqual(item.links, links);
  assert.equal(rels(get(`/search?ids=${stacId(a)}`).features[0]!.links).includes('prev'), false);
  for (const list of [get(`/search?ids=${stacId(a)},${stacId(b)}`), get(`/collections/${b.sequence}/items`), get(`/search?ids=${stacId(b)}`, { chain: false })]) {
    assert.ok(list.features.length);
    for (const { links } of list.features) assert.equal(rels(links).some((rel) => /next|prev|related/.test(rel)), false);
  }
  const busy = TOWN.points.find((p) => new Set(pointsNear(p.lngLat, 15).map(({ point }) => point.sequence)).size > 3)!;
  const related = get(`/search?ids=${stacId(busy)}`).features[0]!.links.filter(({ rel }) => rel === 'related');
  assert.ok(related.length > 2);
  assert.ok(related.every(({ id, datetime }) => datetime && pointOfItem(id!)!.sequence !== busy.sequence));
});

test('a search by area and by collection', () => {
  const [lng, lat] = own[10]!.lngLat;
  const box = [lng - 0.0004, lat - 0.0003, lng + 0.0004, lat + 0.0003].join();
  const all = get(`/search?bbox=${box}&limit=10000`).features;
  const one = get(`/search?bbox=${box}&collections=${own[0]!.sequence}&limit=10000`).features;
  assert.equal(get(`/search?bbox=${box}`).features.length, 10);
  assert.ok(one.length > 5 && one.length < all.length);
  assert.ok(one.every(({ collection }) => collection === own[0]!.sequence));
});

test('a sequence comes by rank, page after page', () => {
  const ids: string[] = [];
  let path: string | undefined = `/collections/${own[0]!.sequence}/items?limit=1000`;
  let pages = 0;
  while (path) {
    const { features, links }: List = get(path, { page: 25 });
    ids.push(...features.map(({ id }) => id));
    path = links.find(({ rel }) => rel === 'next')?.href.replace(STAC_ROOT, '');
    pages++;
  }
  assert.deepEqual(ids, own.map(stacId));
  assert.equal(pages, Math.ceil(own.length / 25));
  assert.equal(rels(get(`/collections/${own[0]!.sequence}/items?limit=1000`).links).includes('next'), false);
});

test('addresses can come without the host', () => {
  const { links } = get<{ links: StacFixtureLink[] }>('', { relative: true });
  assert.ok(links.every(({ href }) => href.startsWith('/api')));
});

test('what cannot be answered', () => {
  assert.equal(status('/collections/none/items'), 404);
  assert.equal(status(`/collections/${own[0]!.sequence}/items/none`), 404);
  for (const query of ['limit=0', 'limit=10001', 'limit=x', 'bbox=1,2,3', 'bbox=1,2,3,x', 'token=x']) assert.equal(status(`/search?${query}`), 400, query);
  assert.equal(stacAnswer(`${STAC_ROOT}/pictures/x/hd.jpg`), null);
  assert.equal(stacAnswer('https://other.example.invalid/api/search'), null);
  assert.equal(stacAnswer(`${STAC_ROOT}x`), null);
});

test('the server keeps a record, misbehaves when told to, and names strays', async () => {
  const host = new StacHost();
  const url = `${STAC_ROOT}/search?ids=${stacId(own[0]!)}`;
  assert.equal((await host.fetch(url, { credentials: 'omit' })).status, 200);
  host.behave({ when: /search/, status: 503, first: 1 });
  assert.equal((await host.fetch(STAC_ROOT)).status, 200);
  assert.equal((await host.fetch(url)).status, 503);
  assert.equal((await host.fetch(url)).status, 200);
  host.behave({ status: 'network' });
  await assert.rejects(host.fetch(url), TypeError);
  host.behave({ hang: true });
  const control = new AbortController();
  const pending = host.fetch(url, { signal: control.signal });
  control.abort(new Error('enough'));
  await assert.rejects(pending, /enough/);
  host.behave({ answer: () => ({ features: [] }) });
  assert.deepEqual(await (await host.fetch(url)).json(), { features: [] });
  assert.deepEqual(host.requests.map(({ outcome }) => outcome), ['answered', 'answered', 'answered', 'answered', 'dropped', 'aborted', 'answered']);
  assert.equal(host.requests[0]!.credentials, 'omit');
  assert.equal(host.asked[1], '');
  host.assertNoStrays();
  await assert.rejects(host.fetch(url, { method: 'POST' }));
  await assert.rejects(host.fetch(url, { headers: { 'x-key': '1' } }));
  await assert.rejects(host.fetch(pictureUrl(own[0]!, 'sd.jpg')));
  assert.throws(() => host.assertNoStrays(), /POST[^]*header[^]*route/);
});
