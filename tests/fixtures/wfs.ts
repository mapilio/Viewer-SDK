// Answers of a WFS for the layer mapilio:map_points, with the town of town.ts as its table.
//
//   const answer = wfs(url.searchParams);
//   answer.status, answer.contentType, answer.body      the body is text, JSON or XML
//   wfsCollection(answer).features                       the JSON read, or a throw
//
// Only the requests that the SDK sends are served, and a few close to them. `unserved` on the answer says what the
// fixture does not know, so that a test fails on it instead of passing on an empty list.

import { TOWN } from './town.ts';
import type { TownPoint } from './town.ts';

export const WFS_LAYER = 'mapilio:map_points';

export const WFS_BASE: Readonly<Record<string, string>> = Object.freeze({
  service: 'WFS',
  version: '1.0.0',
  request: 'GetFeature',
  typeName: WFS_LAYER,
  outputFormat: 'application/json',
});

export type WfsQuery = URLSearchParams | Readonly<Record<string, string | number | undefined>>;

export interface WfsOptions {
  /** Which request this is. The feature ids change with it. */
  serial?: number;
}

export interface WfsAnswer {
  /** Always 200: a failure is in the body. */
  status: number;
  contentType: string;
  /** Whether a page on another origin may read the answer. */
  cors: boolean;
  body: string;
  /** What the request asked for that the fixture does not serve, or null. */
  unserved: string | null;
}

export interface WfsProperties {
  heading: number;
  capture_time: string;
  filename: string;
  device_make: string;
  device_model: string;
  sequence_uuid: string;
  uploaded_hash: string;
  organization_key: string | null;
  project_key: string | null;
  resolution: string;
  fov: number | null;
  created_by_id: number;
  id: number;
  capture_address: string | null;
}

export interface WfsFeature {
  type: 'Feature';
  id: string;
  geometry: { type: 'Point'; coordinates: [lng: number, lat: number] } | null;
  geometry_name?: 'geom';
  /** All of them, or the ones the request named. */
  properties: Partial<WfsProperties>;
}

export interface WfsLink {
  title: string;
  type: string;
  rel: 'previous' | 'next';
  href: string;
}

export interface WfsCollection {
  type: 'FeatureCollection';
  features: WfsFeature[];
  totalFeatures: number;
  numberMatched: number;
  numberReturned: number;
  timeStamp: string;
  crs: { type: 'name'; properties: { name: string } } | null;
  /** Only in an answer to a request with startIndex. */
  links?: WfsLink[];
}

const JSON_TYPE = 'application/json;charset=utf-8';
const XML_TYPE = 'text/xml;charset=utf-8';

const ATTRIBUTES = [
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
  'geom',
];

const PARAMETERS = [
  'service',
  'version',
  'request',
  'typename',
  'typenames',
  'outputformat',
  'cql_filter',
  'bbox',
  'propertyname',
  'maxfeatures',
  'srsname',
  'count',
  'startindex',
  'sortby',
];

const LINK_ORDER = [
  'propertyname',
  'request',
  'sortby',
  'outputformat',
  'version',
  'typenames',
  'typename',
  'count',
  'service',
  'cql_filter',
  'startindex',
];

const LINK_BASE = 'https://geo.example.invalid/mapilio/wfs';

/** The time of every answer, and the two numbers that feature ids are built from. */
const NOW = Date.UTC(2026, 11, 1, 8, 0, 0, 250);
const SERVER_NUMBER = -0x4f1d6a2b;
const SERVER_SINCE = Date.UTC(2026, 10, 2, 3, 4, 5, 678);

class Refusal extends Error {
  code: string | undefined;
  locator: string | undefined;
  unserved: string | null = null;

  constructor(message: string, code?: string, locator?: string) {
    super(message);
    this.code = code;
    this.locator = locator;
  }
}

/** A refusal for a request that the fixture does not know. */
function unserved(parameter: string, problem: string, missing = false): Refusal {
  const refusal = new Refusal(`Not served by the town fixture: ${problem}.`, missing ? 'MissingParameterValue' : 'InvalidParameterValue', parameter);
  refusal.unserved = problem;
  return refusal;
}

const escapeXml = (text: string): string =>
  text.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[c]!);

function exceptionReport(refusal: Refusal): string {
  const code = refusal.code === undefined ? '' : ` code="${refusal.code}"`;
  const locator = refusal.locator === undefined ? '' : ` locator="${escapeXml(refusal.locator)}"`;
  return [
    '<?xml version="1.0" ?>',
    '<ServiceExceptionReport',
    '   version="1.2.0"',
    '   xmlns="http://www.opengis.net/ogc"',
    '   xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"',
    '   xsi:schemaLocation="http://www.opengis.net/ogc http://schemas.opengis.net/wfs/1.0.0/OGC-exception.xsd">',
    `   <ServiceException${code}${locator}>`,
    `      ${escapeXml(refusal.message)}`,
    '</ServiceException></ServiceExceptionReport>',
  ].join('\n');
}

/** A different number for every id, in no order that means anything. */
const shuffled = (id: number): number => Math.imul(id, 0x9e3779b1) >>> 0;

function hash(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
  return h >>> 0;
}

/** Feature ids are made up for every answer and never name the image. */
function featureId(counter: number): string {
  const short = ((counter + 0x8000) & 0xffff) - 0x8000;
  return `map_points.fid-${SERVER_NUMBER.toString(16)}_${SERVER_SINCE.toString(16)}_${short.toString(16)}`;
}

/** Microseconds are cut to milliseconds. */
function printedTime(stored: string): string {
  const [day = '', time = ''] = stored.split(' ');
  const [seconds = '', fraction = ''] = time.split('.');
  const millis = fraction.padEnd(3, '0').slice(0, 3);
  return `${day}T${seconds}${millis === '000' ? '' : `.${millis}`}Z`;
}

function feature(point: TownPoint, id: string, names: ReadonlySet<string> | null): WfsFeature {
  const p = point.properties;
  const all: WfsProperties = {
    heading: p.heading,
    capture_time: printedTime(p.capture_time),
    filename: p.filename,
    device_make: p.device_make,
    device_model: p.device_model,
    sequence_uuid: p.sequence_uuid,
    uploaded_hash: p.uploaded_hash,
    organization_key: p.organization_key ?? null,
    project_key: p.project_key ?? null,
    resolution: p.resolution,
    fov: p.fov,
    created_by_id: p.created_by_id,
    id: p.id,
    capture_address: p.capture_address ?? null,
  };
  const properties: Partial<WfsProperties> = names ? Object.fromEntries(Object.entries(all).filter(([name]) => names.has(name))) : all;
  if (names && !names.has('geom')) return { type: 'Feature', id, geometry: null, properties };
  const geometry: WfsFeature['geometry'] = { type: 'Point', coordinates: [point.lngLat[0], point.lngLat[1]] };
  return { type: 'Feature', id, geometry, geometry_name: 'geom', properties };
}

const SIGNED = String.raw`[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?`;
const UNSIGNED = String.raw`(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?`;
const ID_IS = /^(\w+)\s*=\s*(-?\d+)$/;
const ID_IN = /^(\w+)\s+in\s*\(\s*(-?\d+(?:\s*,\s*-?\d+)*)\s*\)$/i;
const ID_BETWEEN = /^(\w+)\s+between\s+(-?\d+)\s+and\s+(-?\d+)$/i;
const TEXT_IS = /^(\w+)\s*=\s*'((?:[^']|'')*)'$/;
const BBOX = new RegExp(String.raw`^bbox\s*\(\s*(\w+)\s*,\s*(${SIGNED})\s*,\s*(${SIGNED})\s*,\s*(${SIGNED})\s*,\s*(${SIGNED})\s*\)$`, 'i');
const DWITHIN = new RegExp(
  String.raw`^dwithin\s*\(\s*(\w+)\s*,\s*point\s*\(\s*(${SIGNED})\s+(${SIGNED})\s*\)\s*,\s*(${UNSIGNED})\s*,\s*meters\s*\)$`,
  'i',
);
const KVP_BOX = new RegExp(String.raw`^(${SIGNED}),(${SIGNED}),(${SIGNED}),(${SIGNED})$`, 'i');

type Test = (point: TownPoint) => boolean;

/** Compares without regard to case. */
const says = (given: ReadonlyMap<string, string>, name: string, value: string): boolean =>
  given.get(name)?.toLowerCase() === value.toLowerCase();

function inBox(parameter: string, west: number, south: number, east: number, north: number): Test {
  if (west > east || south > north) throw unserved(parameter, 'a box has to run from west to east and from south to north');
  return (p) => p.lngLat[0] >= west && p.lngLat[0] <= east && p.lngLat[1] >= south && p.lngLat[1] <= north;
}

/** Whether a quote or a bracket is left open, or one closed that never opened. */
function unbalanced(cql: string): boolean {
  let depth = 0;
  let quote = '';
  for (const c of cql) {
    if (quote) {
      if (c === quote) quote = '';
    } else if (c === "'" || c === '"') quote = c;
    else if (c === '(') depth++;
    else if (c === ')' && --depth < 0) return true;
  }
  return quote !== '' || depth !== 0;
}

/** Null for a filter the fixture does not read. DWITHIN turns metres into degrees with one factor for both axes. */
function reading(cql: string): Test | null {
  let m = ID_IS.exec(cql);
  if (m && m[1] === 'id') {
    const id = Number(m[2]);
    return (p) => p.id === id;
  }
  m = ID_IN.exec(cql);
  if (m && m[1] === 'id') {
    const ids = new Set(m[2]!.split(',').map(Number));
    return (p) => ids.has(p.id);
  }
  m = ID_BETWEEN.exec(cql);
  if (m && m[1] === 'id') {
    const [from, to] = [Number(m[2]), Number(m[3])];
    return (p) => p.id >= from && p.id <= to;
  }
  m = TEXT_IS.exec(cql);
  if (m && m[1] === 'sequence_uuid') {
    const id = m[2]!.replaceAll("''", "'");
    return (p) => p.sequence === id;
  }
  m = BBOX.exec(cql);
  if (m && m[1] === 'geom') return inBox('cql_filter', Number(m[2]), Number(m[3]), Number(m[4]), Number(m[5]));
  m = DWITHIN.exec(cql);
  if (m && m[1] === 'geom') {
    const [lng, lat, metres] = [Number(m[2]), Number(m[3]), Number(m[4])];
    const cos = Math.cos((lat * Math.PI) / 180);
    const degrees = metres / ((110574.2727 * Math.sqrt(1 + cos * cos)) / Math.SQRT2);
    return (p) => Math.hypot(p.lngLat[0] - lng, p.lngLat[1] - lat) <= degrees;
  }

  // The AND of a BETWEEN joins no filters, so every AND is tried until both sides read.
  for (const and of cql.matchAll(/\s+and\s+/gi)) {
    const before = cql.slice(0, and.index);
    if (unbalanced(before)) continue;
    const left = reading(before.trim());
    const right = left && reading(cql.slice(and.index + and[0].length).trim());
    if (left && right) return (p) => left(p) && right(p);
  }
  return null;
}

function filter(text: string): Test {
  const cql = text.trim();
  if (unbalanced(cql)) throw new Refusal('Could not parse CQL filter list.', 'InvalidParameterValue', 'cql_filter');
  const test = reading(cql);
  if (test) return test;
  throw unserved(
    'cql_filter',
    "CQL_FILTER has to be one of id=N, id IN (a,b), id BETWEEN a AND b, sequence_uuid='text', BBOX(geom,w,s,e,n) and " +
      'DWITHIN(geom,POINT(lng lat),r,meters), or several of them joined by AND',
  );
}

function propertyNames(list: string | undefined): ReadonlySet<string> | null {
  if (list === undefined) return null;
  if (/[()\s]/.test(list)) throw unserved('propertyName', 'propertyName is read as a plain list, without brackets or spaces');
  const names = list.split(',');
  for (const name of names) {
    if (!ATTRIBUTES.includes(name)) {
      const possible = `The possible propertyName values are: [${ATTRIBUTES.join(', ')}]`;
      throw new Refusal(`Requested property: ${name} is not available for ${WFS_LAYER}.  ${possible}`);
    }
  }
  if (!names.includes('id')) throw unserved('propertyName', 'propertyName has to name id, which is what identifies an image');
  return new Set(names);
}

function collect(given: ReadonlyMap<string, string>, serial: number): WfsCollection {
  for (const name of given.keys()) {
    if (!PARAMETERS.includes(name)) throw unserved(name, `the parameter ${name} is not one the fixture knows`);
  }
  if (!says(given, 'service', 'WFS')) throw unserved('service', 'service has to be WFS', !given.has('service'));
  if (!says(given, 'request', 'GetFeature')) throw unserved('request', 'request has to be GetFeature', !given.has('request'));
  if (given.get('outputformat') !== 'application/json') {
    throw unserved('outputFormat', 'outputFormat has to be application/json', !given.has('outputformat'));
  }

  const version = given.get('version');
  if (version !== '1.0.0' && version !== '2.0.0') throw unserved('version', 'version has to be 1.0.0 or 2.0.0', version === undefined);
  const second = version === '2.0.0';
  if (given.has('typenames') && (!second || given.has('typename'))) {
    throw unserved('typeNames', 'typeNames belongs to version 2.0.0 and cannot stand beside typeName');
  }
  const layer = given.get('typename') ?? given.get('typenames');
  if (layer !== WFS_LAYER) throw unserved('typeName', `the only layer is ${WFS_LAYER}`, layer === undefined);
  for (const name of second ? ['maxfeatures', 'bbox', 'srsname'] : ['count', 'startindex', 'sortby']) {
    if (given.has(name)) throw unserved(name, `${name} is not served with version ${version}`);
  }
  if (given.has('srsname') && !says(given, 'srsname', 'EPSG:4326')) {
    throw unserved('srsName', 'srsName has to be EPSG:4326, which the layer is stored in');
  }

  const cql = given.get('cql_filter');
  const box = given.get('bbox');
  if (cql !== undefined && box !== undefined) throw new Refusal('bbox and cql_filter both specified but are mutually exclusive');
  let matches: Test;
  if (cql !== undefined) matches = filter(cql);
  else if (box !== undefined) {
    const m = KVP_BOX.exec(box);
    if (!m) throw unserved('bbox', 'bbox has to be four numbers: west,south,east,north');
    matches = inBox('bbox', Number(m[1]), Number(m[2]), Number(m[3]), Number(m[4]));
  } else throw unserved('cql_filter', 'a request has to carry CQL_FILTER or bbox', true);

  const names = propertyNames(given.get('propertyname'));
  const whole = (name: string, least: number): number | undefined => {
    const text = given.get(name);
    if (text === undefined) return undefined;
    if (!/^\d+$/.test(text) || Number(text) < least) throw unserved(name, `${name} has to be a whole number, ${least} or more`);
    return Number(text);
  };
  const limit = whole(second ? 'count' : 'maxfeatures', 1);
  const start = whole('startindex', 0);
  const sortBy = given.get('sortby');
  if (sortBy !== undefined && sortBy !== 'capture_time' && sortBy !== 'id') throw unserved('sortBy', 'sortBy has to be capture_time or id');
  if (start !== undefined && sortBy === undefined) {
    throw new Refusal(
      'Error occurred getting features\n' +
        'A page needs a sort, please specify one over existing attributes',
    );
  }
  if (start !== undefined && limit === undefined) throw unserved('count', 'startIndex is served together with count', true);

  const rows = TOWN.points.filter(matches);
  if (sortBy === 'id') rows.sort((a, b) => a.id - b.id);
  else if (sortBy === 'capture_time') rows.sort((a, b) => a.time - b.time || shuffled(a.id) - shuffled(b.id));
  else rows.sort((a, b) => shuffled(a.id) - shuffled(b.id));
  const first = start ?? 0;
  const page = rows.slice(first, limit === undefined ? undefined : first + limit);

  const counter = hash(`${[...given].sort().join('&')}#${serial}`);
  const features = page.map((point, i) => feature(point, featureId(counter + i), names));
  const collection: WfsCollection = {
    type: 'FeatureCollection',
    features,
    totalFeatures: rows.length,
    numberMatched: rows.length,
    numberReturned: features.length,
    timeStamp: new Date(NOW).toISOString(),
    crs: features.some((f) => f.geometry) ? { type: 'name', properties: { name: 'urn:ogc:def:crs:EPSG::4326' } } : null,
  };

  // The next link is there whenever the page came back full, also when nothing follows it.
  if (start !== undefined && limit !== undefined) {
    const link = (title: string, rel: WfsLink['rel'], startIndex: number, count: number): WfsLink => {
      const again = new Map<string, string>([...given, ['count', String(count)], ['startindex', String(startIndex)]]);
      const query = new URLSearchParams(LINK_ORDER.filter((name) => again.has(name)).map((name) => [name.toUpperCase(), again.get(name)!]));
      return { title, type: 'application/json', rel, href: `${LINK_BASE}?${query}` };
    };
    const links: WfsLink[] = [];
    const before = Math.max(start - limit, 0);
    if (start > 0) links.push(link('previous page', 'previous', before, start - before));
    if (page.length === limit) links.push(link('next page', 'next', start + limit, limit));
    if (links.length) collection.links = links;
  }
  return collection;
}

/** A request that cannot be served is answered with a service exception; nothing is thrown. */
export function wfs(query: WfsQuery, options: WfsOptions = {}): WfsAnswer {
  const entries = query instanceof URLSearchParams ? [...query] : Object.entries(query).filter(([, value]) => value !== undefined);
  const given = new Map<string, string>();
  let twice: string | undefined;
  for (const [name, value] of entries) {
    const key = name.toLowerCase();
    if (given.has(key)) twice ??= name;
    else given.set(key, String(value));
  }
  const cors = says(given, 'service', 'WFS') && says(given, 'request', 'GetFeature') && says(given, 'typename', WFS_LAYER);
  try {
    if (twice !== undefined) throw unserved(twice, `the parameter ${twice} is given more than once`);
    return { status: 200, contentType: JSON_TYPE, cors, body: JSON.stringify(collect(given, options.serial ?? 0)), unserved: null };
  } catch (error) {
    if (!(error instanceof Refusal)) throw error;
    return { status: 200, contentType: XML_TYPE, cors, body: exceptionReport(error), unserved: error.unserved };
  }
}

export function wfsCollection(answer: WfsAnswer): WfsCollection {
  if (answer.contentType !== JSON_TYPE) throw new Error(`The WFS answered with a service exception:\n${answer.body}`);
  return JSON.parse(answer.body) as WfsCollection;
}
