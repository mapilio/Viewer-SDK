// The point tiles.

import type { PointColumns } from '../../nav/internal.ts';
import { CELL_ZOOM } from '../cells.ts';
import { openPointLayer } from '../mvt.ts';
import { headingOf, isPanorama, textOf, timeOf, timeText, toRecord } from '../node.ts';
import { draftPoints } from '../points.ts';
import { tileToLngLat } from '../tilemath.ts';

export const LAYER = 'map_points';

/** What the columns are made of. The other properties are read again when a stub is asked for its record. */
const COLUMNS = new Set(['id', 'sequence_uuid', 'heading', 'fov', 'resolution', 'capture_time', 'created_by_id']);

/** Points between two looks at the clock. */
const BATCH = 32;

/**
 * Reads the points of a cell out of the tile that covers it, and yields after every few. Tiles overlap: a
 * point in the margin belongs to the neighbour and is left out, so each image is in one cell.
 */
export function* readCell(data: ArrayBuffer | Uint8Array, zoom: number, x: number, y: number): Generator<undefined, PointColumns, undefined> {
  const layer = yield* openPointLayer(data, LAYER);
  yield;
  const room = layer ? layer.length : 0;
  const draft = draftPoints(room);
  const ids = new Float64Array(room);
  const headings = new Float64Array(room);
  /** Which feature a point came from. */
  const from = new Uint32Array(room);
  let length = 0;

  if (layer) {
    // A tile of a lower zoom covers several cells.
    const cells = 2 ** (CELL_ZOOM - zoom);
    const side = layer.extent / cells;
    const [column, row] = [Math.floor(x / cells), Math.floor(y / cells)];
    const texts = new Map<number, string>();
    for (let i = 0; i < room; i++) {
      if (i % BATCH === BATCH - 1) yield;
      const { positions, properties: p } = layer.feature(i, COLUMNS, texts);
      const [u, v] = positions as [number, number];
      if (!p.id || !p.sequence_uuid || Math.floor(u / side) !== x % cells || Math.floor(v / side) !== y % cells) continue;
      const [lng, lat] = tileToLngLat(zoom, column, row, u, v, layer.extent);
      draft.push(lng, lat, timeOf(p.capture_time) / 1000, NaN, isPanorama(p.resolution, p.fov), String(p.sequence_uuid), textOf(p.created_by_id));
      ids[length] = +p.id;
      headings[length] = headingOf(p.heading) ?? NaN;
      from[length++] = i;
    }
  }

  const idOf = (i: number): string => String(ids[i]);
  return draft.finish(idOf, ({ lng, lat, time, pano, sequence, sequences, creator, creators }, i) => ({
    id: idOf(i),
    lngLat: [lng[i]!, lat[i]!],
    sequenceId: sequences[sequence[i]!]!,
    projection: pano[i] ? 'equirectangular' : 'perspective',
    heading: isNaN(headings[i]!) ? null : headings[i]!,
    ...(creator[i] && { contributorId: creators[creator[i]!] }),
    // Getters, because the graph goes through all stubs of a cell for less than this.
    get capturedAt() {
      return timeText(Math.round(time[i]! * 1000));
    },
    get raw() {
      return toRecord(layer!.feature(from[i]!).properties);
    },
  }));
}
