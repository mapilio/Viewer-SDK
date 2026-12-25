// The capture points that are loaded, and the links nav2.ts finds between them. Points come and go by the cell.
// Positions stay in degrees and every distance is measured between the two points in question, so an answer
// depends on nobody's camera and one graph serves every viewer that shares its provider.

import { signedDiff } from '../shared/angles.ts';
import { Emitter } from '../shared/emitter.ts';
import { bearingBetween, localFrame, metresBetween } from '../shared/local.ts';
import type { Alternate, ImageId, ImageryProvider, ImageStub, LngLat, NavLink } from '../types/index.ts';
import { cellKey, cellsAround, everyCellBetween, homeOf, placeInCells, REACH, type CellAddress } from './cells.ts';
import type { BindGraph, ClientGraph, GraphOf, PointColumns } from './internal.ts';
import { classifyHeading } from './heading.ts';
import { compareIds, linkSequence, selectLinks, type Metric, type NavFrame, type NavNode, type Near } from './nav2.ts';

/** Answers kept, of the photos asked about last. */
const KEPT = 32;

interface Cell {
  points: PointColumns;
  /** The points of each sequence. */
  sequences: Map<string, number[]>;
  /** Filled as sequences are wired up. */
  nodes: Node[];
  /** Which point an image is. Made when somebody looks for one by its id. */
  ids?: Map<ImageId, number>;
}

interface Frame extends NavFrame {
  id: ImageId;
  lngLat: LngLat;
  /** The provider's frame number; NaN when it has none. */
  number: number;
  cell: Cell;
  /** Which point of the cell. */
  at: number;
}

type Node = NavNode<Frame>;
type Answer = { links: NavLink[]; alternates: Alternate[] };

const EARTH: Metric<Frame> = {
  distance: (a, b) => metresBetween(a.lngLat, b.lngLat),
  bearing: (a, b) => bearingBetween(a.lngLat, b.lngLat),
};

const stubOf = ({ p }: Node): ImageStub => p.cell.points.stub(p.at);
const positionOf = ({ lng, lat }: PointColumns, i: number): LngLat => [lng[i]!, lat[i]!];

const sequenceOf = ({ sequences, sequence }: PointColumns, i: number): string => sequences[sequence[i]!]!;

/** Orders by a number that may be unknown; unknown comes last. */
const byNumber = (a: number, b: number): number => (isNaN(a) ? 1 : 0) - (isNaN(b) ? 1 : 0) || a - b || 0;

function indexCell(points: PointColumns): Cell {
  const cell: Cell = { points, sequences: new Map(), nodes: [] };
  for (let i = 0; i < points.length; i++) {
    const key = sequenceOf(points, i);
    const members = cell.sequences.get(key);
    if (members) members.push(i);
    else cell.sequences.set(key, [i]);
  }
  return cell;
}

export function createClientGraph(): ClientGraph {
  /** By address; null for a cell that failed. */
  const cells = new Map<string, Cell | null>();
  const removed = new Set<ImageId>();
  const answers = new Map<ImageId, Answer>();
  /** The photos that were asked about, with the cells that have a say in the answer. */
  const asked = new Map<ImageId, string[]>();
  const changes = new Emitter<{ links: readonly ImageId[] }>();

  // Worked out when somebody asks, and good until the next cell comes or goes.
  const sequences = new Map<string, Node[]>();

  const isLoaded = (x: number, y: number): boolean => !!cells.get(cellKey(x, y));

  function sequence(key: string): Node[] {
    let list = sequences.get(key);
    if (!list) {
      const frames: Frame[] = [];
      for (const cell of cells.values()) {
        for (const at of cell?.sequences.get(key) ?? []) {
          const { points } = cell!;
          const { id, heading } = points.stub(at);
          const lngLat = positionOf(points, at);
          if (removed.has(id)) continue;
          frames.push({
            id,
            seq: key,
            ord: 0,
            t: points.time[at]!,
            pano: !!points.pano[at],
            user: points.creators[points.creator[at]!] || undefined,
            heading,
            lngLat,
            number: points.frame[at]!,
            cell: cell!,
            at,
          });
        }
      }
      const numbered = !frames.some((f) => isNaN(f.number));
      frames.sort((a, b) => (numbered && a.number - b.number) || byNumber(a.t, b.t) || compareIds(a.id, b.id));
      frames.forEach((f, i) => {
        const last = frames[i - 1];
        if (!last) return;
        // Where the way between two frames leads through a cell that is not there, frames may be missing.
        f.ord = last.ord + (everyCellBetween(placeInCells(last.lngLat), placeInCells(f.lngLat), isLoaded) ? 1 : 2);
      });
      // Headings that keep away from the direction of the next frame tell where the camera points, not where it goes.
      if (classifyHeading(frames) === 'direct') for (const f of frames) f.heading = null;
      sequences.set(key, (list = linkSequence(frames, EARTH)));
      for (const n of list) n.p.cell.nodes[n.p.at] = n;
    }
    return list;
  }

  /** The node of a point, unless its image was taken out. */
  function nodeAt(cell: Cell, at: number): Node | undefined {
    if (!cell.nodes[at]) sequence(sequenceOf(cell.points, at));
    return cell.nodes[at];
  }

  function find(id: ImageId): Node | undefined {
    for (const cell of cells.values()) {
      if (!cell) continue;
      const { points } = cell;
      cell.ids ||= new Map(Array.from(points.lng, (_, i) => [points.id(i), i]));
      const at = cell.ids.get(id);
      if (at !== undefined) return nodeAt(cell, at);
    }
    return undefined;
  }

  /** Every loaded photo around a position, with its distance. */
  function around(lngLat: LngLat, radius: number): Near<Frame>[] {
    const found: Near<Frame>[] = [];
    const { east, north } = localFrame(lngLat);
    const reach = radius + 1;
    for (const { x, y } of cellsAround(lngLat, reach)) {
      const cell = cells.get(cellKey(x, y));
      if (!cell) continue;
      const { points } = cell;
      // One number rules most of them out, so there is no need for an index within the cell.
      for (let at = 0; at < points.length; at++) {
        if (Math.abs(points.lat[at]! - lngLat[1]) * north > reach || Math.abs(signedDiff(points.lng[at]!, lngLat[0])) * east > reach) continue;
        const distance = metresBetween(lngLat, positionOf(points, at));
        const node = distance <= radius && nodeAt(cell, at);
        if (node) found.push([distance, node]);
      }
    }
    return found;
  }

  function links(id: ImageId): Answer | null {
    const known = answers.get(id);
    if (known) return known;
    const node = find(id);
    if (!node) return null;
    const { lngLat } = node.p;
    const area = cellsAround(lngLat, REACH).map(({ x, y }) => cellKey(x, y));
    asked.set(id, area);
    if (!area.every((key) => cells.has(key))) return null;
    const found = selectLinks(node, EARTH, (radius) => around(lngLat, radius).filter((near) => near[1] !== node));
    const target = ({ id: imageId, cell, at }: Frame) => {
      const { projection, capturedAt, sequenceId } = cell.points.stub(at);
      return { imageId, projection, capturedAt, sequenceId };
    };
    const answer = {
      links: found.links.map(({ to, kind, bearing, distance }): NavLink => ({ ...target(to), kind, bearing, distance })),
      alternates: found.alternates.map(({ to, distance, sameDirection }): Alternate => ({ ...target(to), distance, sameDirection })),
    };
    answers.set(id, answer);
    for (const oldest of answers.keys()) if (answers.size > KEPT) answers.delete(oldest);
    return answer;
  }

  function missing(id: ImageId): CellAddress[] {
    const node = find(id);
    return node ? cellsAround(node.p.lngLat, REACH).filter(({ x, y }) => !cells.has(cellKey(x, y))) : [];
  }

  /**
   * Something in a cell is different now. Whoever shows one of the photos around it asks again; no answer is
   * worked out for a photo that nobody looks at any more.
   */
  function changed(key: string): void {
    sequences.clear();
    for (const cell of cells.values()) if (cell) cell.nodes = [];
    const ids = [...asked.keys()].filter((id) => asked.get(id)!.includes(key));
    for (const id of ids) {
      asked.delete(id);
      answers.delete(id);
    }
    if (ids.length) changes.emit('links', ids);
  }

  return {
    addCell(x, y, points) {
      const key = cellKey(x, y);
      cells.set(key, points && indexCell(points));
      changed(key);
    },
    removeCell(x, y) {
      const key = cellKey(x, y);
      cells.delete(key);
      changed(key);
    },
    remove(id) {
      if (removed.has(id)) return;
      const node = find(id);
      removed.add(id);
      if (node) changed(homeOf(node.p.lngLat));
    },
    restore(id) {
      if (!removed.delete(id)) return;
      sequences.clear();
      const node = find(id);
      if (node) changed(homeOf(node.p.lngLat));
    },
    near: (lngLat, radius) =>
      around(lngLat, radius)
        .sort((a, b) => a[0] - b[0] || compareIds(a[1].p.id, b[1].p.id))
        .map((near) => stubOf(near[1])),
    frames: (sequenceId) => sequence(sequenceId).map(stubOf),
    track(id, azimuth) {
      const node = find(id);
      return node && !(azimuth && node.headed) ? node.track : null;
    },
    missing,
    links,
    onChange: (cb) => changes.on('links', cb),
  };
}

const graphs = /* @__PURE__ */ new WeakMap<ImageryProvider, ClientGraph>();

export const bindGraph: BindGraph = (provider, graph) => {
  graphs.set(provider, graph);
};

export const graphOf: GraphOf = (provider) => graphs.get(provider) ?? null;
