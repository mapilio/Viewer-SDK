import assert from 'node:assert/strict';
import { test } from 'node:test';
import { TOWN, pointsInBox, pointsNear, sequence } from '../../fixtures/town.ts';
import type { TownPoint, TownSequence } from '../../fixtures/town.ts';
import { WFS_BASE, WFS_LAYER, wfs, wfsCollection } from '../../fixtures/wfs.ts';
import type { WfsAnswer, WfsCollection, WfsProperties, WfsQuery } from '../../fixtures/wfs.ts';

const SECOND = { ...WFS_BASE, version: '2.0.0' };
const PLURAL = { ...SECOND, typeName: undefined, typeNames: WFS_LAYER };
const SCHEMA = [
  'heading',
  'capture_time',
  'filename',
  'device_make',
  'device_model',
  'sequence_uuid',
  'uploaded_hash',
  'organization_key',
  'project_key',
  'resolution',
  'fov',
  'created_by_id',
  'id',
  'capture_address',
];
const FEATURE_ID = /^map_points\.fid--?[0-9a-f]+_[0-9a-f]+_-?[0-9a-f]+$/;
const EXCEPTION = new RegExp(
  [
    String.raw`^<\?xml version="1\.0" \?>\n<ServiceExceptionReport\n {3}version="1\.2\.0"\n[^>]*>\n`,
    String.raw` {3}<ServiceException(?: code="\w+")?(?: locator="[^"<>]+")?>\n {6}\S[^<>]*\n`,
    String.raw`</ServiceException></ServiceExceptionReport>$`,
  ].join(''),
);

const read = (query: WfsQuery): WfsCollection => wfsCollection(wfs(query));
const ids = (collection: WfsCollection): number[] => collection.features.map((f) => f.properties.id!);
const ascending = (list: readonly number[]): number[] => list.slice().sort((a, b) => a - b);
const inSequence = (s: TownSequence): string => `sequence_uuid='${s.id}'`;
const millis = (point: TownPoint): number => Math.floor(Math.round(point.time * 1e6) / 1000);
const escaped = (text: string): string => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll("'", '&apos;');
const sameSecond = (s: TownSequence): number => s.points.filter((p, i) => i > 0 && p.time === s.points[i - 1]!.time).length;

const lngs = TOWN.images.map((p) => p.lngLat[0]);
const lats = TOWN.images.map((p) => p.lngLat[1]);
const TOWN_BOX = [Math.min(...lngs), Math.min(...lats), Math.max(...lngs), Math.max(...lats)].join(',');
const HIDDEN = TOWN.images.filter((p) => p.hidden);
const UNUSED_ID = Math.max(...TOWN.images.map((p) => p.id)) + 1;
const LONGEST = TOWN.sequences.slice().sort((a, b) => b.points.length - a.points.length)[0]!;
const BUSIEST = TOWN.sequences.slice().sort((a, b) => sameSecond(b) - sameSecond(a))[0]!;

function assertException(answer: WfsAnswer): void {
  assert.equal(answer.status, 200);
  assert.equal(answer.contentType, 'text/xml;charset=utf-8');
  assert.match(answer.body, EXCEPTION);
  assert.throws(() => wfsCollection(answer), /service exception/);
}

test('an image is read by its id with every attribute of the layer, null where it has none', () => {
  for (const point of TOWN.points) {
    const answer = wfs({ ...WFS_BASE, CQL_FILTER: `id=${point.id}` });
    assert.equal(answer.status, 200);
    assert.equal(answer.contentType, 'application/json;charset=utf-8');
    const collection = wfsCollection(answer);
    assert.equal(collection.features.length, 1);
    const feature = collection.features[0]!;
    const p = point.properties;
    assert.equal(feature.type, 'Feature');
    assert.deepEqual(feature.geometry, { type: 'Point', coordinates: [...point.lngLat] });
    assert.equal(feature.geometry_name, 'geom');
    assert.deepEqual(feature.properties, {
      heading: p.heading,
      capture_time: feature.properties.capture_time,
      filename: p.filename,
      device_make: p.device_make,
      device_model: p.device_model,
      sequence_uuid: point.sequence,
      uploaded_hash: p.uploaded_hash,
      organization_key: p.organization_key ?? null,
      project_key: p.project_key ?? null,
      resolution: p.resolution,
      fov: p.fov,
      created_by_id: p.created_by_id,
      id: point.id,
      capture_address: p.capture_address ?? null,
    });
    assert.deepEqual(Object.keys(feature.properties), SCHEMA);
    assert.deepEqual([collection.totalFeatures, collection.numberMatched, collection.numberReturned], [1, 1, 1]);
    assert.deepEqual(collection.crs, { type: 'name', properties: { name: 'urn:ogc:def:crs:EPSG::4326' } });
  }
});

test('an image without a field of view has a null there, and a size that was never read is the text nonexnone', () => {
  const gallery = sequence('gallery');
  const rows = new Map(read({ ...WFS_BASE, CQL_FILTER: inSequence(gallery) }).features.map((f) => [f.properties.id, f.properties]));
  const sent = <K extends keyof WfsProperties>(key: K): (WfsProperties[K] | undefined)[] => gallery.points.map((p) => rows.get(p.id)?.[key]);
  assert.deepEqual(sent('fov'), [null, 69.4, 69.4, 69.4, 69.4, 69.4, 69.4]);
  assert.deepEqual(sent('resolution'), ['4000x3000', '4000x3000', '4000x3000', '4000x3000', 'nonexnone', '3000x4000', '4000x3000']);
  assert.deepEqual(sent('filename').slice(1, 4), ['Town Gallery (2).jpg', 'town+gallery_0003.jpg', 'town_gallery.0004.jpg']);
  assert.match(wfs({ ...WFS_BASE, CQL_FILTER: `id=${gallery.points[0]!.id}` }).body, /"resolution":"4000x3000","fov":null,"created_by_id":9008,/);

  const all = read({ ...WFS_BASE, bbox: TOWN_BOX }).features;
  assert.deepEqual(all.filter((f) => f.properties.fov === null).map((f) => f.properties.id), [gallery.points[0]!.id]);
  assert.deepEqual(all.filter((f) => !/^\d+x\d+$/.test(f.properties.resolution ?? '')).map((f) => f.properties.id), [gallery.points[4]!.id]);
});

test('capture times are printed with a Z and with milliseconds only where there are any', () => {
  const all = read({ ...WFS_BASE, bbox: TOWN_BOX }).features;
  const printed = new Map(all.map((f) => [f.properties.id!, f.properties.capture_time!]));
  for (const point of TOWN.points) {
    const text = printed.get(point.id)!;
    assert.match(text, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d{3})?Z$/);
    assert.equal(Date.parse(text), millis(point));
    assert.equal(text.includes('.'), millis(point) % 1000 !== 0);
  }
});

test('the collection and its features list their members in a fixed order', () => {
  const collection = read({ ...WFS_BASE, CQL_FILTER: `id=${TOWN.points[0]!.id}` });
  assert.deepEqual(Object.keys(collection), ['type', 'features', 'totalFeatures', 'numberMatched', 'numberReturned', 'timeStamp', 'crs']);
  assert.equal(collection.type, 'FeatureCollection');
  assert.match(collection.timeStamp, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/);
  assert.deepEqual(Object.keys(collection.features[0]!), ['type', 'id', 'geometry', 'geometry_name', 'properties']);
  assert.deepEqual(Object.keys(collection.features[0]!.properties), SCHEMA);
});

test('an id that no image has gives the empty collection', () => {
  const answer = wfs({ ...WFS_BASE, CQL_FILTER: `id=${UNUSED_ID}` });
  assert.equal(answer.contentType, 'application/json;charset=utf-8');
  assert.equal(
    answer.body.replace(/"timeStamp":"[^"]*"/, '"timeStamp":""'),
    '{"type":"FeatureCollection","features":[],"totalFeatures":0,"numberMatched":0,"numberReturned":0,"timeStamp":"","crs":null}',
  );
});

test('frames that were left out later are in no answer', () => {
  assert.ok(HIDDEN.length > 0);
  for (const frame of HIDDEN) {
    const [lng, lat] = frame.lngLat;
    const filters = [
      `id=${frame.id}`,
      `id BETWEEN ${frame.id - 2} AND ${frame.id + 2}`,
      `sequence_uuid='${frame.sequence}'`,
      `BBOX(geom,${lng},${lat},${lng},${lat})`,
      `DWITHIN(geom,POINT(${lng} ${lat}),30,meters)`,
    ];
    for (const CQL_FILTER of filters) assert.ok(!ids(read({ ...WFS_BASE, CQL_FILTER })).includes(frame.id), CQL_FILTER);
    assert.ok(!ids(read({ ...WFS_BASE, bbox: `${lng},${lat},${lng},${lat}` })).includes(frame.id));
    assert.equal(read({ ...WFS_BASE, CQL_FILTER: `id=${frame.id}` }).numberMatched, 0);
  }
  assert.deepEqual(ascending(ids(read({ ...WFS_BASE, bbox: TOWN_BOX }))), TOWN.points.map((p) => p.id));
});

test('a sequence is read whole and sorts into capture order by time and then id', () => {
  for (const s of TOWN.sequences) {
    const collection = read({ ...WFS_BASE, propertyName: 'id,capture_time', CQL_FILTER: inSequence(s) });
    const count = s.points.length;
    assert.deepEqual([collection.totalFeatures, collection.numberMatched, collection.numberReturned], [count, count, count]);
    const rows = collection.features.map((f) => ({ id: f.properties.id!, time: Date.parse(f.properties.capture_time!) }));
    rows.sort((a, b) => a.time - b.time || a.id - b.id);
    assert.deepEqual(rows.map((r) => r.id), s.points.map((p) => p.id), s.name);
  }
  assert.equal(read({ ...WFS_BASE, CQL_FILTER: "sequence_uuid='no such sequence'" }).numberMatched, 0);
});

test('rows come in no useful order unless the request sorts them', () => {
  assert.ok(sameSecond(BUSIEST) > 0);
  const captured = BUSIEST.points.map((p) => p.id);
  const unsorted = ids(read({ ...WFS_BASE, CQL_FILTER: inSequence(BUSIEST) }));
  assert.deepEqual(ascending(unsorted), ascending(captured));
  assert.notDeepEqual(unsorted, captured);
  assert.notDeepEqual(unsorted, ascending(captured));

  assert.deepEqual(ids(read({ ...SECOND, sortBy: 'id', CQL_FILTER: inSequence(BUSIEST) })), ascending(captured));

  const byTime = read({ ...SECOND, sortBy: 'capture_time', CQL_FILTER: inSequence(BUSIEST) });
  const times = byTime.features.map((f) => Date.parse(f.properties.capture_time!));
  assert.deepEqual(times, ascending(times));
  assert.deepEqual(ascending(ids(byTime)), ascending(captured));
  assert.notDeepEqual(ids(byTime), captured);
});

test('a box is honoured exactly at its edges in both spellings', () => {
  const inside = (west: number, south: number, east: number, north: number): number[] => {
    const cql = ascending(ids(read({ ...WFS_BASE, CQL_FILTER: `BBOX(geom,${west},${south},${east},${north})` })));
    const kvp = ascending(ids(read({ ...WFS_BASE, bbox: `${west},${south},${east},${north}` })));
    assert.deepEqual(kvp, cql);
    assert.deepEqual(cql, pointsInBox(west, south, east, north).map((p) => p.id));
    return cql;
  };
  for (const s of TOWN.sequences) {
    const a = s.points[0]!;
    const b = s.points[s.points.length - 1]!;
    const west = Math.min(a.lngLat[0], b.lngLat[0]);
    const east = Math.max(a.lngLat[0], b.lngLat[0]);
    const south = Math.min(a.lngLat[1], b.lngLat[1]);
    const north = Math.max(a.lngLat[1], b.lngLat[1]);
    const onEdge = [a, b].filter((p) => p.lngLat[0] === west).map((p) => p.id);

    const whole = inside(west, south, east, north);
    assert.ok(whole.includes(a.id) && whole.includes(b.id), s.name);
    if (west < east) {
      const narrower = inside(west + 1e-9, south, east, north);
      assert.ok(onEdge.every((id) => !narrower.includes(id)), s.name);
    }

    assert.ok(inside(a.lngLat[0], a.lngLat[1], a.lngLat[0], a.lngLat[1]).includes(a.id));
  }
});

test('DWITHIN turns metres into degrees with one factor, so its footprint is not a circle', () => {
  const [lng, lat] = TOWN.origin;
  const cos = Math.cos((lat * Math.PI) / 180);
  let missed = 0;
  let beyond = 0;
  for (const radius of [25, 40, 60]) {
    const degrees = radius / ((110574.2727 * Math.sqrt(1 + cos * cos)) / Math.SQRT2);
    const CQL_FILTER = `DWITHIN(geom,POINT(${lng} ${lat}),${radius},meters)`;
    const found = ascending(ids(read({ ...WFS_BASE, maxFeatures: 5000, CQL_FILTER })));
    assert.deepEqual(found, TOWN.points.filter((p) => Math.hypot(p.lngLat[0] - lng, p.lngLat[1] - lat) <= degrees).map((p) => p.id));

    const circle = pointsNear(TOWN.origin, radius).map((r) => r.point.id);
    missed += circle.filter((id) => !found.includes(id)).length;
    beyond += found.filter((id) => !circle.includes(id)).length;
  }
  assert.ok(missed > 0);
  assert.ok(beyond > 0);
});

test('a list of properties keeps the order of the schema and drops the geometry unless geom is named', () => {
  const CQL_FILTER = `id=${TOWN.points[0]!.id}`;
  const slim = read({ ...WFS_BASE, propertyName: 'id,capture_time,heading', CQL_FILTER });
  assert.deepEqual(Object.keys(slim.features[0]!), ['type', 'id', 'geometry', 'properties']);
  assert.equal(slim.features[0]!.geometry, null);
  assert.deepEqual(Object.keys(slim.features[0]!.properties), ['heading', 'capture_time', 'id']);
  assert.equal(slim.crs, null);

  const placed = read({ ...WFS_BASE, propertyName: 'geom,sequence_uuid,id', CQL_FILTER });
  assert.deepEqual(Object.keys(placed.features[0]!), ['type', 'id', 'geometry', 'geometry_name', 'properties']);
  assert.deepEqual(placed.features[0]!.properties, { sequence_uuid: TOWN.points[0]!.sequence, id: TOWN.points[0]!.id });
  assert.notEqual(placed.crs, null);

  const everything = read({ ...WFS_BASE, propertyName: [...SCHEMA, 'geom'].reverse().join(','), CQL_FILTER }).features[0]!;
  const plain = read({ ...WFS_BASE, CQL_FILTER }).features[0]!;
  assert.deepEqual(Object.keys(everything.properties), SCHEMA);
  assert.deepEqual({ ...everything, id: plain.id }, plain);
});

test('maxFeatures and count cut the answer short and leave the totals alone', () => {
  const total = LONGEST.points.length;
  assert.ok(total > 5);
  for (const limit of [{ ...WFS_BASE, maxFeatures: 5 }, { ...SECOND, count: 5 }, { ...PLURAL, count: 5 }]) {
    const collection = read({ ...limit, CQL_FILTER: inSequence(LONGEST) });
    assert.equal(collection.features.length, 5);
    assert.deepEqual([collection.totalFeatures, collection.numberMatched, collection.numberReturned], [total, total, 5]);
    assert.equal('links' in collection, false);
  }
  assert.equal(read({ ...WFS_BASE, maxFeatures: total + 5, CQL_FILTER: inSequence(LONGEST) }).numberReturned, total);
});

test('paging links come with startIndex and lead to the pages on either side', () => {
  const all = ascending(LONGEST.points.map((p) => p.id));
  assert.ok(all.length > 14);
  const page = (startIndex: number, count: number): WfsCollection =>
    read({ ...PLURAL, count, startIndex, sortBy: 'id', propertyName: 'id', CQL_FILTER: inSequence(LONGEST) });
  const follow = (collection: WfsCollection, rel: string): WfsCollection => {
    const href = collection.links!.find((link) => link.rel === rel)!.href;
    assert.equal(new URL(href).hostname.endsWith('.invalid'), true);
    return read(new URL(href).searchParams);
  };

  const middle = page(6, 4);
  const members = ['type', 'features', 'totalFeatures', 'numberMatched', 'numberReturned', 'timeStamp', 'crs', 'links'];
  assert.deepEqual(Object.keys(middle), members);
  assert.deepEqual(ids(middle), all.slice(6, 10));
  assert.equal(middle.numberMatched, all.length);
  assert.deepEqual(
    middle.links!.map((link) => [link.title, link.type, link.rel]),
    [
      ['previous page', 'application/json', 'previous'],
      ['next page', 'application/json', 'next'],
    ],
  );
  assert.deepEqual(Object.keys(middle.links![0]!), ['title', 'type', 'rel', 'href']);
  assert.deepEqual(ids(follow(middle, 'previous')), all.slice(2, 6));
  assert.deepEqual(ids(follow(middle, 'next')), all.slice(10, 14));

  assert.deepEqual(page(0, 4).links!.map((link) => link.rel), ['next']);
  assert.deepEqual(ids(follow(page(3, 4), 'previous')), all.slice(0, 3));

  const last = page(all.length - 2, 4);
  assert.deepEqual(ids(last), all.slice(-2));
  assert.deepEqual(last.links!.map((link) => link.rel), ['previous']);

  const full = page(0, all.length);
  assert.deepEqual(ids(full), all);
  const beyond = follow(full, 'next');
  assert.deepEqual(beyond.features, []);
  assert.equal(beyond.numberMatched, all.length);
  assert.deepEqual(beyond.links!.map((link) => link.rel), ['previous']);
});

test('feature ids change with every request and never name the image', () => {
  const query = { ...WFS_BASE, bbox: TOWN_BOX };
  const first = read(query);
  const again = wfsCollection(wfs(query, { serial: 1 }));
  assert.deepEqual(read(query), first);
  assert.deepEqual(ids(again), ids(first));
  for (const feature of first.features) assert.match(feature.id, FEATURE_ID);
  assert.equal(new Set(first.features.map((f) => f.id)).size, first.features.length);
  assert.ok(first.features.every((f, i) => f.id !== again.features[i]!.id));

  const point = TOWN.points[0]!;
  const alone = read({ ...WFS_BASE, CQL_FILTER: `id=${point.id}` }).features[0]!;
  assert.notEqual(alone.id, first.features.find((f) => f.properties.id === point.id)!.id);
  assert.ok(!alone.id.includes(String(point.id)));
});

test('other origins can read the answers only to requests spelled with typeName', () => {
  const CQL_FILTER = `id=${TOWN.points[0]!.id}`;
  assert.equal(wfs({ ...WFS_BASE, CQL_FILTER }).cors, true);
  assert.equal(wfs({ ...SECOND, count: 3, sortBy: 'id', CQL_FILTER }).cors, true);
  assert.equal(wfs({ ...PLURAL, count: 3, sortBy: 'id', CQL_FILTER }).cors, false);
  assert.equal(wfsCollection(wfs({ ...PLURAL, count: 3, sortBy: 'id', CQL_FILTER })).numberMatched, 1);
  const shouted = new URLSearchParams({
    SERVICE: 'wfs',
    VERSION: '1.0.0',
    REQUEST: 'getfeature',
    TYPENAME: WFS_LAYER,
    OUTPUTFORMAT: 'application/json',
    CQL_FILTER,
  });
  assert.equal(wfs(shouted).cors, true);

  const refused = wfs({ ...WFS_BASE, CQL_FILTER: 'no filter at all' });
  assertException(refused);
  assert.equal(refused.cors, true);
  const otherLayer = wfs({ ...WFS_BASE, typeName: 'mapilio:features', CQL_FILTER });
  assertException(otherLayer);
  assert.equal(otherLayer.cors, false);
});

test('every spelling the SDK uses is served, and a few more', () => {
  const [lng, lat] = TOWN.origin;
  const [onLng, onLat] = TOWN.points[0]!.lngLat;
  const box = `${lng - 0.0005},${lat - 0.0004},${lng + 0.0005},${lat + 0.0004}`;
  const slim = 'id,sequence_uuid,heading,fov,capture_time,geom';
  const scrubber = 'id,capture_time,heading,fov,filename,geom';
  const spellings: WfsQuery[] = [
    { ...WFS_BASE, CQL_FILTER: `id=${TOWN.points[0]!.id}` },
    { ...WFS_BASE, propertyName: scrubber, CQL_FILTER: inSequence(LONGEST) },
    { ...WFS_BASE, propertyName: slim, maxFeatures: 5000, CQL_FILTER: `BBOX(geom,${box})` },
    { ...WFS_BASE, propertyName: 'id', maxFeatures: 1, CQL_FILTER: `BBOX(geom,${box})` },
    { ...WFS_BASE, propertyName: slim, maxFeatures: 1000, bbox: box },
    { ...WFS_BASE, maxFeatures: 200, CQL_FILTER: `DWITHIN(geom,POINT(${lng} ${lat}),25,meters)` },
    { ...WFS_BASE, maxFeatures: 200, propertyName: slim, CQL_FILTER: `DWITHIN(geom,POINT(${onLng} ${onLat}),0.0005,meters)` },
    { ...PLURAL, count: 3, startIndex: 10, sortBy: 'id', propertyName: 'id,capture_time,heading', CQL_FILTER: inSequence(LONGEST) },
    { ...PLURAL, count: 2000, sortBy: 'capture_time', propertyName: scrubber, CQL_FILTER: inSequence(LONGEST) },
    { ...SECOND, count: 5000, sortBy: 'capture_time', CQL_FILTER: inSequence(LONGEST) },
    { ...SECOND, count: 3, sortBy: 'id', CQL_FILTER: `id BETWEEN ${LONGEST.points[0]!.id} AND ${LONGEST.points[0]!.id + 500}` },
    { ...WFS_BASE, CQL_FILTER: ` id = ${TOWN.points[0]!.id} ` },
    { ...WFS_BASE, CQL_FILTER: `dwithin( geom , point( ${lng}  ${lat} ) , 25 , meters )` },
  ];
  for (const query of spellings) {
    const answer = wfs(query);
    assert.equal(answer.contentType, 'application/json;charset=utf-8', JSON.stringify(query));
    assert.ok(wfsCollection(answer).numberMatched > 0, JSON.stringify(query));
  }
});

test('an id list, filters joined by AND and the stored reference system are served by their meaning', () => {
  const [lng, lat] = TOWN.origin;
  const some = [LONGEST.points[3]!.id, BUSIEST.points[0]!.id, TOWN.points[0]!.id];
  const listed = read({ ...WFS_BASE, CQL_FILTER: `id IN (${some.join(', ')}, ${HIDDEN[0]!.id},${UNUSED_ID})` });
  assert.deepEqual(ascending(ids(listed)), ascending(some));
  assert.equal(listed.numberMatched, some.length);
  assert.deepEqual(ids(read({ ...WFS_BASE, CQL_FILTER: `id in(${some[0]})` })), [some[0]]);

  const from = LONGEST.points[2]!.id;
  const part = LONGEST.points.map((p) => p.id).filter((id) => id >= from && id <= from + 6);
  assert.ok(part.length > 3 && part.length < LONGEST.points.length);
  const joined = [
    `${inSequence(LONGEST)} AND id BETWEEN ${from} AND ${from + 6}`,
    `id BETWEEN ${from} AND ${from + 6} AND ${inSequence(LONGEST)}`,
    `id BETWEEN ${from} and ${from + 6}  and  ${inSequence(LONGEST)} and BBOX(geom,${TOWN_BOX})`,
  ];
  for (const CQL_FILTER of joined) assert.deepEqual(ascending(ids(read({ ...WFS_BASE, CQL_FILTER }))), part, CQL_FILTER);

  const box = [lng - 0.0005, lat - 0.0004, lng + 0.0005, lat + 0.0004] as const;
  const boxed = pointsInBox(...box).filter((p) => p.sequence === LONGEST.id).map((p) => p.id);
  assert.ok(boxed.length > 0 && boxed.length < LONGEST.points.length);
  assert.deepEqual(ascending(ids(read({ ...WFS_BASE, CQL_FILTER: `BBOX(geom,${box.join(',')}) AND ${inSequence(LONGEST)}` }))), boxed);

  const near = `DWITHIN(geom,POINT(${lng} ${lat}),40,meters)`;
  const within = ids(read({ ...WFS_BASE, maxFeatures: 5000, CQL_FILTER: near }));
  const both = read({ ...WFS_BASE, maxFeatures: 5000, CQL_FILTER: `${near} AND id IN (${some.join(',')})` });
  assert.deepEqual(ascending(ids(both)), ascending(some.filter((id) => within.includes(id))));

  const quoted = wfs({ ...WFS_BASE, CQL_FILTER: `sequence_uuid='this and that' AND id=${some[0]}` });
  assert.equal(wfsCollection(quoted).numberMatched, 0);
  assert.equal(quoted.unserved, null);

  const CQL_FILTER = inSequence(BUSIEST);
  const plain = read({ ...WFS_BASE, CQL_FILTER });
  for (const srsName of ['EPSG:4326', 'epsg:4326']) {
    const answer = wfs({ ...WFS_BASE, CQL_FILTER, srsName });
    assert.equal(answer.unserved, null);
    assert.equal(answer.cors, true);
    const stated = wfsCollection(answer);
    assert.deepEqual(stated.crs, plain.crs);
    assert.deepEqual(stated.features.map((f) => [f.geometry, f.properties]), plain.features.map((f) => [f.geometry, f.properties]));
  }
});

test('a request outside what the fixture serves is refused by the fixture, which says so, and never gets an empty list', () => {
  const CQL_FILTER = `id=${TOWN.points[0]!.id}`;
  const { outputFormat: _format, ...noFormat } = WFS_BASE;
  const { version: _version, ...noVersion } = WFS_BASE;
  const reversed = TOWN_BOX.split(',').reverse().join(',');
  const refused: WfsQuery[] = [
    {},
    { ...WFS_BASE },
    { ...noFormat, CQL_FILTER },
    { ...noVersion, CQL_FILTER },
    { ...WFS_BASE, outputFormat: 'json', CQL_FILTER },
    { ...WFS_BASE, outputFormat: 'GML2', CQL_FILTER },
    { ...WFS_BASE, version: '1.1.0', CQL_FILTER },
    { ...WFS_BASE, service: 'WMS', CQL_FILTER },
    { ...WFS_BASE, request: 'GetCapabilities' },
    { ...WFS_BASE, request: 'DescribeFeatureType', CQL_FILTER },
    { ...WFS_BASE, typeName: 'mapilio:features', CQL_FILTER },
    { ...WFS_BASE, typeName: 'mapilio:no_such_layer', CQL_FILTER },
    { ...WFS_BASE, typeName: 'map_points', CQL_FILTER },
    { ...WFS_BASE, typeName: undefined, typeNames: WFS_LAYER, CQL_FILTER },
    { ...SECOND, typeNames: WFS_LAYER, CQL_FILTER },
    { ...WFS_BASE, bbox: `${TOWN_BOX},EPSG:4326` },
    { ...WFS_BASE, bbox: reversed },
    { ...SECOND, bbox: TOWN_BOX },
    { ...WFS_BASE, CQL_FILTER: `BBOX(geom,${reversed})` },
    { ...WFS_BASE, CQL_FILTER: `BBOX(geom,${reversed}) AND ${CQL_FILTER}` },
    { ...WFS_BASE, CQL_FILTER: `id=${TOWN.points[0]!.id} OR id=${TOWN.points[1]!.id}` },
    { ...WFS_BASE, CQL_FILTER: `(${CQL_FILTER}) AND (${inSequence(LONGEST)})` },
    { ...WFS_BASE, CQL_FILTER: `${CQL_FILTER} AND heading > 10` },
    { ...WFS_BASE, CQL_FILTER: `${CQL_FILTER} AND` },
    { ...WFS_BASE, CQL_FILTER: `NOT ${CQL_FILTER}` },
    { ...WFS_BASE, CQL_FILTER: 'id IN ()' },
    { ...WFS_BASE, CQL_FILTER: "id IN ('1')" },
    { ...WFS_BASE, CQL_FILTER: `sequence_uuid IN ('${LONGEST.id}')` },
    { ...WFS_BASE, CQL_FILTER: `ID=${TOWN.points[0]!.id}` },
    { ...WFS_BASE, CQL_FILTER: `created_by_id=${TOWN.points[0]!.properties.created_by_id}` },
    { ...WFS_BASE, CQL_FILTER: `sequence_uuid=${LONGEST.id}` },
    { ...WFS_BASE, CQL_FILTER: `DWITHIN(geom,POINT(${TOWN.origin[0]} ${TOWN.origin[1]}),0.04,kilometers)` },
    { ...WFS_BASE, CQL_FILTER: `DWITHIN(geom,POINT(${TOWN.origin[0]},${TOWN.origin[1]}),40,meters)` },
    { ...WFS_BASE, CQL_FILTER: 'no filter at all' },
    { ...WFS_BASE, CQL_FILTER: '' },
    { ...WFS_BASE, featureID: 'map_points.1' },
    { ...WFS_BASE, CQL_FILTER, propertyName: 'heading,geom' },
    { ...WFS_BASE, CQL_FILTER, propertyName: '(id,heading)' },
    { ...WFS_BASE, CQL_FILTER, propertyName: 'id, heading' },
    { ...WFS_BASE, CQL_FILTER, maxFeatures: 0 },
    { ...WFS_BASE, CQL_FILTER, maxFeatures: 'all' },
    { ...WFS_BASE, CQL_FILTER, count: 5 },
    { ...WFS_BASE, CQL_FILTER, sortBy: 'id' },
    { ...WFS_BASE, CQL_FILTER, startIndex: 0 },
    { ...SECOND, CQL_FILTER, maxFeatures: 5 },
    { ...SECOND, CQL_FILTER, sortBy: 'heading' },
    { ...SECOND, CQL_FILTER, sortBy: 'capture_time,id' },
    { ...SECOND, CQL_FILTER, sortBy: 'id D' },
    { ...SECOND, CQL_FILTER, count: 5, startIndex: -1, sortBy: 'id' },
    { ...SECOND, CQL_FILTER, startIndex: 0, sortBy: 'id' },
    { ...WFS_BASE, CQL_FILTER, srsName: 'EPSG:3857' },
    { ...WFS_BASE, CQL_FILTER, srsName: 'urn:ogc:def:crs:EPSG::4326' },
    { ...SECOND, CQL_FILTER, srsName: 'EPSG:4326' },
    { ...WFS_BASE, CQL_FILTER, _: 1 },
  ];
  const twice = new URLSearchParams({ ...WFS_BASE, CQL_FILTER });
  twice.append('cql_filter', CQL_FILTER);

  for (const query of [...refused, twice]) {
    const answer = wfs(query);
    const asked = JSON.stringify(query instanceof URLSearchParams ? [...query] : query);
    assertException(answer);
    assert.equal(typeof answer.unserved, 'string', asked);
    assert.match(answer.unserved!, /^\S.*[^.\s]$/s, asked);
    assert.ok(answer.body.includes(`Not served by the town fixture: ${escaped(answer.unserved!)}.\n</ServiceException>`), asked);
  }
  assert.equal(wfs({ ...WFS_BASE, typeName: 'mapilio:features', CQL_FILTER }).unserved, 'the only layer is mapilio:map_points');
  assert.equal(wfs({ ...WFS_BASE }).unserved, 'a request has to carry CQL_FILTER or bbox');
  assert.match(wfs({ ...WFS_BASE, CQL_FILTER: 'heading > 10' }).unserved!, /^CQL_FILTER has to be one of id=N, id IN \(a,b\), /);
});

test('what the server itself turns down is an exception of its own, and an answer has nothing unserved', () => {
  const CQL_FILTER = `id=${TOWN.points[0]!.id}`;
  const turnedDown: WfsQuery[] = [
    { ...WFS_BASE, CQL_FILTER, bbox: TOWN_BOX },
    { ...WFS_BASE, CQL_FILTER, propertyName: 'id,altitude' },
    { ...WFS_BASE, CQL_FILTER, propertyName: 'altitude' },
    { ...SECOND, CQL_FILTER, count: 5, startIndex: 5 },
    { ...SECOND, CQL_FILTER, startIndex: 2 },
    { ...WFS_BASE, CQL_FILTER: "sequence_uuid='left open" },
    { ...WFS_BASE, CQL_FILTER: `${CQL_FILTER} AND sequence_uuid='left open` },
    { ...WFS_BASE, CQL_FILTER: `BBOX(geom,${TOWN_BOX}` },
    { ...WFS_BASE, CQL_FILTER: `id IN (${TOWN.points[0]!.id}` },
    { ...WFS_BASE, CQL_FILTER: `${CQL_FILTER})` },
    { ...WFS_BASE, CQL_FILTER: `"id=${TOWN.points[0]!.id}` },
  ];
  for (const query of turnedDown) {
    const answer = wfs(query);
    assertException(answer);
    assert.equal(answer.unserved, null, JSON.stringify(query));
    assert.ok(!answer.body.includes('town fixture'), JSON.stringify(query));
  }

  const served: WfsQuery[] = [
    { ...WFS_BASE, CQL_FILTER },
    { ...WFS_BASE, CQL_FILTER: `id=${UNUSED_ID}` },
    { ...WFS_BASE, CQL_FILTER: "sequence_uuid='it''s (closed' AND id=1" },
    { ...PLURAL, count: 3, sortBy: 'id', CQL_FILTER },
  ];
  for (const query of served) {
    const answer = wfs(query);
    assert.equal(answer.contentType, 'application/json;charset=utf-8', JSON.stringify(query));
    assert.equal(answer.unserved, null, JSON.stringify(query));
  }
});

test('an exception names what was wrong, with a code and a locator where the server gives them', () => {
  const CQL_FILTER = `id=${TOWN.points[0]!.id}`;
  const text = (query: WfsQuery): string => wfs(query).body;
  assert.match(
    text({ ...WFS_BASE, CQL_FILTER, bbox: TOWN_BOX }),
    /<ServiceException>\n {6}bbox and cql_filter both specified but are mutually exclusive\n</,
  );
  assert.match(
    text({ ...SECOND, CQL_FILTER, startIndex: 2 }),
    /<ServiceException>\n {6}Error occurred getting features\nA page needs a sort[^\n]*\n</,
  );
  assert.match(
    text({ ...WFS_BASE, CQL_FILTER, propertyName: 'id,altitude' }),
    /Requested property: altitude is not available for mapilio:map_points\. {2}The possible propertyName values are: \[heading, .*, geom\]/,
  );
  assert.match(
    text({ ...WFS_BASE, CQL_FILTER: "sequence_uuid='left open" }),
    /<ServiceException code="InvalidParameterValue" locator="cql_filter">\n {6}Could not parse CQL filter list\.\n</,
  );
  assert.match(
    text({ ...WFS_BASE, CQL_FILTER: 'heading > 10' }),
    /<ServiceException code="InvalidParameterValue" locator="cql_filter">\n {6}Not served by the town fixture: CQL_FILTER has to be one of /,
  );
  assert.match(text({ ...WFS_BASE }), /<ServiceException code="MissingParameterValue" locator="cql_filter">/);
  assert.match(text({ ...WFS_BASE, version: '3.0.0', CQL_FILTER }), /<ServiceException code="InvalidParameterValue" locator="version">/);
  assert.match(
    text({ ...WFS_BASE, CQL_FILTER, propertyName: `id,it's<b>&"` }),
    /Requested property: it&apos;s&lt;b&gt;&amp;&quot; is not available/,
  );
});

test('parameter names are read without regard to case, from a parsed query or a plain record', () => {
  const record = { ...WFS_BASE, propertyName: 'id,geom', maxFeatures: 7, CQL_FILTER: inSequence(LONGEST) };
  const upper = new URLSearchParams(Object.entries(record).map(([name, value]) => [name.toUpperCase(), String(value)]));
  const lower = new URLSearchParams(Object.entries(record).map(([name, value]) => [name.toLowerCase(), String(value)]));
  assert.deepEqual(wfs(upper), wfs(record));
  assert.deepEqual(wfs(lower), wfs(record));
  assert.deepEqual(wfs(new URL(`https://geo.example.invalid/mapilio/ows?${upper}`).searchParams), wfs(record));
  assert.equal(wfsCollection(wfs(record)).numberReturned, 7);
});

test('the JSON is written the way JSON.stringify writes it and survives a round trip', () => {
  const queries: WfsQuery[] = [
    { ...WFS_BASE, bbox: TOWN_BOX },
    { ...WFS_BASE, CQL_FILTER: `id=${UNUSED_ID}` },
    { ...WFS_BASE, propertyName: 'id,heading', CQL_FILTER: inSequence(LONGEST) },
    { ...PLURAL, count: 3, startIndex: 3, sortBy: 'id', CQL_FILTER: inSequence(LONGEST) },
  ];
  for (const query of queries) {
    const { body } = wfs(query);
    const parsed: unknown = JSON.parse(body);
    assert.equal(JSON.stringify(parsed), body);
    assert.deepEqual(JSON.parse(JSON.stringify(parsed)), parsed);
  }
});
