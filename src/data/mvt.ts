// Reads the point layer of a Mapbox Vector Tile. Capture points arrive as vector tiles,
// and this is the only part of the format the viewer needs: one layer, point geometry and
// a flat bag of properties. Lines and polygons are skipped.

export type TileValue = string | number | boolean;

export interface TilePoint {
  /** Position inside the tile, in units of `extent`. May fall outside 0..extent in the tile buffer. */
  x: number;
  y: number;
  properties: Record<string, TileValue>;
}

export interface TilePointLayer {
  extent: number;
  points: TilePoint[];
}

export interface TileFeature {
  /** x and y of every position, one after the other. Empty for a line or a polygon. */
  positions: number[];
  properties: Record<string, TileValue>;
}

/** A layer whose features are read one at a time. It keeps the bytes of the tile. */
export interface PointLayer {
  readonly extent: number;
  /** Number of features. */
  readonly length: number;
  /**
   * Reads a feature. `wanted` leaves out all other properties. `seen` keeps texts by their place in the tile:
   * handing in the same map again saves decoding those that repeat.
   */
  feature(i: number, wanted?: ReadonlySet<string>, seen?: Map<number, string>): TileFeature;
}

const zigzag = (n: number): number => (n % 2 ? -(n + 1) / 2 : n / 2);

/** Fields of a layer between two breaks. */
const FIELDS = 2048;

/**
 * Finds a layer and notes where its features and values are, without reading them. Null when the tile has no such
 * layer. Yields now and then: a large tile takes some milliseconds.
 */
export function* openPointLayer(data: ArrayBuffer | Uint8Array, wantedName: string): Generator<undefined, PointLayer | null, undefined> {
  const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const decoder = new TextDecoder();
  let pos = 0;
  /** Wire type of the field whose header was read last. */
  let type = 0;

  const malformed = (): Error => new Error('Malformed vector tile');

  function varint(): number {
    let result = 0;
    let scale = 1;
    for (let i = 0; i < 10; i++) {
      const byte = bytes[pos++]!;
      result += (byte & 0x7f) * scale;
      if (byte < 0x80) return result;
      scale *= 128;
    }
    throw malformed();
  }

  /** Signed 64-bit varint. A negative one takes all ten bytes and is put together from its complement, which stays exact. */
  function int64(): number {
    const start = pos;
    let value = varint();
    if (pos - start < 10) return value;
    value = -1;
    for (let i = 0, scale = 1; i < 9; i++, scale *= 128) value -= (~bytes[start + i]! & 0x7f) * scale;
    return value;
  }

  /** Reads a field header and returns the field number, with the wire type left in `type`. */
  function tag(): number {
    const v = varint();
    type = v & 7;
    return v >>> 3;
  }

  /** Enters a length-delimited field and returns where it ends. */
  function enter(): number {
    const length = varint();
    return pos + length;
  }

  function text(): string {
    const end = enter();
    const s = decoder.decode(bytes.subarray(pos, end));
    pos = end;
    return s;
  }

  function skip(): void {
    if (type === 0) varint();
    else if (type === 1) pos += 8;
    else if (type === 2) pos = enter();
    else if (type === 5) pos += 4;
    else throw malformed();
  }

  function readValue(): TileValue {
    let value: TileValue = '';
    const end = enter();
    while (pos < end) {
      const field = tag();
      const at = pos;
      if (field === 1) value = text();
      else if (field === 4) value = int64();
      else if (field === 5) value = varint();
      else if (field === 6) value = zigzag(varint());
      else if (field === 7) value = !!varint();
      else {
        skip();
        if (field === 2) value = view.getFloat32(at, true);
        else if (field === 3) value = view.getFloat64(at, true);
      }
    }
    return value;
  }

  while (pos < bytes.length) {
    if (tag() !== 3) {
      skip();
      continue;
    }
    const keys: string[] = [];
    const values: number[] = [];
    const features: number[] = [];
    let extent = 4096;
    let name = '';
    const end = enter();
    for (let n = 1; pos < end; n++) {
      if (n % FIELDS === 0) yield;
      const field = tag();
      if (field === 1) {
        name = text();
        if (name !== wantedName) break;
      } else if (field === 3) keys.push(text());
      else if (field === 5) extent = varint();
      else {
        if (field === 2) features.push(pos);
        else if (field === 4) values.push(pos);
        skip();
      }
    }
    pos = end;
    if (name !== wantedName) continue;

    return {
      extent,
      length: features.length,
      feature(i, wanted, seen) {
        const properties: Record<string, TileValue> = {};
        const positions: number[] = [];
        let kind = 0;
        let geometry = 0;
        pos = features[i]!;
        const last = enter();
        while (pos < last) {
          const field = tag();
          if (field === 2) {
            const tagsEnd = enter();
            while (pos < tagsEnd) {
              const key = keys[varint()];
              const at = values[varint()];
              if (key === undefined || at === undefined || (wanted && !wanted.has(key))) continue;
              let value: TileValue | undefined = seen?.get(at);
              if (value === undefined) {
                const back = pos;
                pos = at;
                value = readValue();
                pos = back;
                if (typeof value === 'string') seen?.set(at, value);
              }
              properties[key] = value;
            }
          } else if (field === 3) kind = varint();
          else {
            if (field === 4) geometry = pos;
            skip();
          }
        }
        if (kind === 1 && geometry) {
          let x = 0;
          let y = 0;
          pos = geometry;
          const geometryEnd = enter();
          while (pos < geometryEnd) {
            const command = varint();
            // MoveTo commands only.
            if ((command & 7) !== 1) break;
            for (let n = command >>> 3; n > 0; n--) {
              x += zigzag(varint());
              y += zigzag(varint());
              positions.push(x, y);
            }
          }
        }
        return { positions, properties };
      },
    };
  }
  return null;
}

/**
 * Returns the points of one layer, or null when the tile has no such layer. A multipoint becomes one entry
 * per position with shared properties.
 */
export function readTilePoints(data: ArrayBuffer | Uint8Array, layer: string): TilePointLayer | null {
  const opening = openPointLayer(data, layer);
  let step = opening.next();
  while (!step.done) step = opening.next();
  const found = step.value;
  if (!found) return null;
  const points: TilePoint[] = [];
  for (let i = 0; i < found.length; i++) {
    const { positions, properties } = found.feature(i);
    for (let n = 0; n < positions.length; n += 2) points.push({ x: positions[n]!, y: positions[n + 1]!, properties });
  }
  return { extent: found.extent, points };
}
