// Writes Mapbox Vector Tiles for tests, the counterpart of src/data/mvt.ts. The small helpers build protobuf fields one
// at a time, `encodeTile` builds a whole tile, and `decodeTile` reads one back with the stored types.

/** A negative number takes ten bytes, as a protobuf int64 does. */
export function varint(n: number): number[] {
  const out: number[] = [];
  let v = BigInt.asUintN(64, BigInt(n));
  do {
    let byte = Number(v & 0x7fn);
    v >>= 7n;
    if (v > 0n) byte |= 0x80;
    out.push(byte);
  } while (v > 0n);
  return out;
}

/** Zigzag form of a signed integer. */
export const zz = (n: number): number => (n < 0 ? -2 * n - 1 : 2 * n);

/** A field header: field number and wire type. */
export const field = (id: number, wire: number): number[] => varint((id << 3) | wire);

/** A length-delimited field. */
export const bytes = (id: number, body: number[]): number[] => [...field(id, 2), ...varint(body.length), ...body];

export const text = (id: number, s: string): number[] => bytes(id, [...new TextEncoder().encode(s)]);

export function double(id: number, v: number): number[] {
  const b = new Uint8Array(8);
  new DataView(b.buffer).setFloat64(0, v, true);
  return [...field(id, 1), ...b];
}

export function float(id: number, v: number): number[] {
  const b = new Uint8Array(4);
  new DataView(b.buffer).setFloat32(0, v, true);
  return [...field(id, 5), ...b];
}

/** `tags` are index pairs into the keys and values of the layer, `geometry` is the command stream. */
export function feature(type: number, tags: number[], geometry: number[], id?: number): number[] {
  return bytes(2, [
    ...(id === undefined ? [] : [...field(1, 0), ...varint(id)]),
    ...bytes(2, tags.flatMap(varint)),
    ...field(3, 0), ...varint(type),
    ...bytes(4, geometry.flatMap(varint)),
  ]);
}

/** The version goes first here, which the format allows: a reader must not count on the order of fields. */
export function layer(name: string, body: number[], extent = 4096): number[] {
  return bytes(3, [...field(15, 0), ...varint(2), ...text(1, name), ...body, ...field(5, 0), ...varint(extent)]);
}

export type TileNumber = { sint: number } | { int: number } | { uint: number } | { float: number } | { double: number };

/** A bare number is stored as a double. */
export type TileProperty = string | boolean | number | TileNumber;

export type TilePosition = readonly [x: number, y: number];

/** Positions in tile units, or several such lists for a line or polygon made of parts. */
export type TileGeometry = readonly TilePosition[] | readonly (readonly TilePosition[])[];

export interface TileFeature {
  /** 1 point, 2 line, 3 polygon. */
  type: 1 | 2 | 3;
  id?: number;
  /** Written in the order of the keys. Null and undefined are left out. */
  properties?: Readonly<Record<string, TileProperty | null | undefined>>;
  geometry: TileGeometry;
}

export interface TileLayer {
  name: string;
  features: readonly TileFeature[];
  extent?: number;
}

/** Stores an integer property as a signed varint. */
export const sint = (n: number): TileNumber => ({ sint: n });

function value(v: TileProperty): number[] {
  if (typeof v === 'string') return text(1, v);
  if (typeof v === 'boolean') return [...field(7, 0), v ? 1 : 0];
  if (typeof v === 'number') return double(3, v);
  if ('sint' in v) return [...field(6, 0), ...varint(zz(v.sint))];
  if ('int' in v) return [...field(4, 0), ...varint(v.int)];
  if ('uint' in v) return [...field(5, 0), ...varint(v.uint)];
  if ('float' in v) return float(2, v.float);
  return double(3, v.double);
}

const isFlat = (geometry: TileGeometry): geometry is readonly TilePosition[] => typeof geometry[0]?.[0] === 'number';

/** Each position is written as the step from the one before, across parts too. */
export function commands(type: number, geometry: TileGeometry): number[] {
  const out: number[] = [];
  let x = 0;
  let y = 0;
  const step = (p: TilePosition): void => {
    out.push(zz(p[0] - x), zz(p[1] - y));
    x = p[0];
    y = p[1];
  };
  const parts = isFlat(geometry) ? [geometry] : geometry;
  if (type === 1) {
    const positions = parts.flat();
    if (positions.length) out.push((positions.length << 3) | 1);
    positions.forEach(step);
    return out;
  }
  for (const part of parts) {
    if (!part.length) continue;
    out.push(9);
    step(part[0]!);
    if (part.length > 1) {
      out.push(((part.length - 1) << 3) | 2);
      part.slice(1).forEach(step);
    }
    if (type === 3) out.push(15);
  }
  return out;
}

/** The pieces of a line inside the square from `lo` to `hi`. A line that leaves and comes back gives one per visit. */
export function clipLine(line: readonly TilePosition[], lo: number, hi: number): TilePosition[][] {
  const pieces: TilePosition[][] = [];
  let open: TilePosition[] | null = null;
  for (let i = 1; i < line.length; i++) {
    const [ax, ay] = line[i - 1]!;
    const [bx, by] = line[i]!;
    const dx = bx - ax;
    const dy = by - ay;
    // Liang-Barsky: the stretch of the segment between t0 and t1 is inside.
    let t0 = 0;
    let t1 = 1;
    for (const [step, room] of [[-dx, ax - lo], [dx, hi - ax], [-dy, ay - lo], [dy, hi - ay]] as const) {
      if (step < 0) t0 = Math.max(t0, room / step);
      else if (step > 0) t1 = Math.min(t1, room / step);
      else if (room < 0) t1 = -1;
    }
    if (t0 > t1) {
      open = null;
      continue;
    }
    if (!open) pieces.push((open = [[ax + t0 * dx, ay + t0 * dy]]));
    open.push([ax + t1 * dx, ay + t1 * dy]);
    if (t1 < 1) open = null;
  }
  return pieces;
}

export function encodeLayer(spec: TileLayer): number[] {
  const keys = new Map<string, number>();
  const values = new Map<string, number>();
  const valueBytes: number[][] = [];
  const features: number[] = [];

  for (const f of spec.features) {
    const tags: number[] = [];
    for (const [key, v] of Object.entries(f.properties ?? {})) {
      if (v === undefined || v === null) continue;
      let k = keys.get(key);
      if (k === undefined) keys.set(key, (k = keys.size));
      const encoded = value(v);
      const signature = encoded.join(',');
      let at = values.get(signature);
      if (at === undefined) {
        values.set(signature, (at = valueBytes.length));
        valueBytes.push(encoded);
      }
      tags.push(k, at);
    }
    features.push(...feature(f.type, tags, commands(f.type, f.geometry), f.id));
  }

  return bytes(3, [
    ...text(1, spec.name),
    ...features,
    ...[...keys.keys()].flatMap((key) => text(3, key)),
    ...valueBytes.flatMap((v) => bytes(4, v)),
    ...field(5, 0), ...varint(spec.extent ?? 4096),
    ...field(15, 0), ...varint(2),
  ]);
}

/** No layers give zero bytes. */
export function encodeTile(layers: readonly TileLayer[]): Uint8Array {
  return new Uint8Array(layers.flatMap(encodeLayer));
}

export interface WireValue {
  type: 'string' | 'float' | 'double' | 'int' | 'uint' | 'sint' | 'bool';
  value: string | number | boolean;
}

export interface WireFeature {
  id?: number;
  type: number;
  properties: [key: string, value: WireValue][];
  /** One list of positions per MoveTo command. */
  geometry: TilePosition[][];
  /** Field numbers in the order they were written. */
  fields: number[];
}

export interface WireLayer {
  name: string;
  version: number;
  extent: number;
  keys: string[];
  values: WireValue[];
  features: WireFeature[];
  /** Field numbers in the order they were written, a run of one number counted once. */
  fields: number[];
}

interface Field {
  id: number;
  /** The value of a varint field. */
  int: bigint;
  /** The bytes of any other field. */
  body: Uint8Array;
}

function varintAt(data: Uint8Array, at: number): [value: bigint, next: number] {
  let value = 0n;
  for (let shift = 0n; ; shift += 7n) {
    const byte = data[at++];
    if (byte === undefined) throw new Error('Truncated vector tile');
    value |= BigInt(byte & 0x7f) << shift;
    if (byte < 0x80) return [value, at];
  }
}

function fields(data: Uint8Array): Field[] {
  const out: Field[] = [];
  let at = 0;
  while (at < data.length) {
    const [tag, afterTag] = varintAt(data, at);
    const wire = Number(tag & 7n);
    let int = 0n;
    let length = 0;
    at = afterTag;
    if (wire === 0) {
      [int, at] = varintAt(data, at);
    } else if (wire === 2) {
      const [size, afterSize] = varintAt(data, at);
      length = Number(size);
      at = afterSize;
    } else if (wire === 1 || wire === 5) {
      length = wire === 1 ? 8 : 4;
    } else {
      throw new Error(`Unknown wire type ${wire}`);
    }
    if (at + length > data.length) throw new Error('Truncated vector tile');
    out.push({ id: Number(tag >> 3n), int, body: data.subarray(at, at + length) });
    at += length;
  }
  return out;
}

function packed(data: Uint8Array | undefined): number[] {
  const out: number[] = [];
  for (let at = 0; data && at < data.length; ) {
    const [value, next] = varintAt(data, at);
    out.push(Number(value));
    at = next;
  }
  return out;
}

const unzz = (n: number): number => (n % 2 ? -(n + 1) / 2 : n / 2);

function wireValue(data: Uint8Array): WireValue {
  const f = fields(data)[0];
  if (!f) throw new Error('Empty value');
  const view = new DataView(f.body.buffer, f.body.byteOffset, f.body.byteLength);
  if (f.id === 1) return { type: 'string', value: new TextDecoder().decode(f.body) };
  if (f.id === 2) return { type: 'float', value: view.getFloat32(0, true) };
  if (f.id === 3) return { type: 'double', value: view.getFloat64(0, true) };
  if (f.id === 4) return { type: 'int', value: Number(BigInt.asIntN(64, f.int)) };
  if (f.id === 5) return { type: 'uint', value: Number(f.int) };
  if (f.id === 6) return { type: 'sint', value: unzz(Number(f.int)) };
  return { type: 'bool', value: f.int !== 0n };
}

function wireFeature(data: Uint8Array, keys: readonly string[], values: readonly WireValue[]): WireFeature {
  const parts = fields(data);
  const one = (id: number): Field | undefined => parts.find((f) => f.id === id);

  const properties: [string, WireValue][] = [];
  const tags = packed(one(2)?.body);
  for (let i = 0; i + 1 < tags.length; i += 2) {
    const key = keys[tags[i]!];
    const value = values[tags[i + 1]!];
    if (key === undefined || value === undefined) throw new Error('Tag without a key or a value');
    properties.push([key, value]);
  }

  const geometry: TilePosition[][] = [];
  const stream = packed(one(4)?.body);
  let x = 0;
  let y = 0;
  for (let i = 0; i < stream.length; ) {
    const command = stream[i]! & 7;
    let count = stream[i++]! >> 3;
    if (command === 7) continue;
    if (command === 1) geometry.push([]);
    for (; count > 0; count--) {
      x += unzz(stream[i++]!);
      y += unzz(stream[i++]!);
      geometry[geometry.length - 1]?.push([x, y]);
    }
  }

  const id = one(1);
  return {
    ...(id ? { id: Number(id.int) } : {}),
    type: Number(one(3)?.int ?? 0n),
    properties,
    geometry,
    fields: parts.map((f) => f.id),
  };
}

function wireLayer(data: Uint8Array): WireLayer {
  const parts = fields(data);
  const utf8 = new TextDecoder();
  const one = (id: number): Field | undefined => parts.find((f) => f.id === id);
  const keys = parts.filter((f) => f.id === 3).map((f) => utf8.decode(f.body));
  const values = parts.filter((f) => f.id === 4).map((f) => wireValue(f.body));
  return {
    name: utf8.decode(one(1)?.body),
    version: Number(one(15)?.int ?? 1n),
    extent: Number(one(5)?.int ?? 4096n),
    keys,
    values,
    features: parts.filter((f) => f.id === 2).map((f) => wireFeature(f.body, keys, values)),
    fields: parts.map((f) => f.id).filter((id, i, all) => id !== all[i - 1]),
  };
}

/** Integers are exact up to 2^52. */
export function decodeTile(data: Uint8Array): WireLayer[] {
  return fields(data)
    .filter((f) => f.id === 3)
    .map((f) => wireLayer(f.body));
}
