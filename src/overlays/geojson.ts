import type { DrawFrame, GeoJsonFeature, GeoJsonLayer as GeoJsonLayerType, GeoJsonLayerConstructor, GeoJsonObject } from '../types/index.ts';
import { numbers, readEach, ShapeOverlay, within } from './shapes.ts';
import type { Flat, Shape } from './shapes.ts';

type GeoJsonOptions = ConstructorParameters<GeoJsonLayerConstructor>[0];

type Part = Pick<Shape, 'rings' | 'kind'> & { feature: GeoJsonFeature; key: string };

/** The features of any GeoJSON object: a collection, a single feature or a bare geometry. */
function featuresOf(data: GeoJsonObject): GeoJsonFeature[] {
  if (data.features) return data.features;
  if (data.type === 'Feature') return [data as unknown as GeoJsonFeature];
  return [{ type: 'Feature', geometry: data as unknown as GeoJsonFeature['geometry'], properties: null }];
}

/** The shapes of a geometry. Heights are left out: they count from the sea, not from the ground at the camera. */
function shapesOf(geometry: GeoJsonFeature['geometry'] | undefined): Pick<Shape, 'rings' | 'kind'>[] {
  if (!geometry) return [];
  const { type, coordinates } = geometry;
  if (type === 'GeometryCollection') return (geometry as unknown as { geometries: (typeof geometry)[] }).geometries.flatMap(shapesOf);
  const flat = (points: unknown): number[][] => (points as number[][]).map((point) => numbers(point, 2));
  const list = (type.startsWith('Multi') ? coordinates : [coordinates]) as unknown[];
  if (type.endsWith('Point')) return list.map((point) => ({ kind: 'dot', rings: [flat([point])] }));
  if (type.endsWith('LineString')) return [{ kind: 'line', rings: list.map(flat) }];
  return type.endsWith('Polygon') ? [{ kind: 'area', rings: (list as unknown[][]).flat().map(flat) }] : [];
}

export class GeoJsonLayer extends ShapeOverlay<GeoJsonOptions> implements GeoJsonLayerType {
  override readonly order = 0;
  private _parts: Part[] | null = null;
  /** What is near enough to the image it was made for. */
  private _near: { imageId: DrawFrame['imageId']; parts: Part[] } | null = null;

  setData(geojson: GeoJsonObject): this {
    this._parts = this._near = null;
    return this.change({ geojson });
  }

  protected shapes(frame: DrawFrame): readonly Shape[] {
    if (!this.fits(frame, 'geo')) return [];
    const { geojson, featureLabel, maxDistance = 60, style } = this.options;
    this._parts ||= readEach(featuresOf(geojson), (feature, i) =>
      shapesOf(feature.geometry).map((part, j) => ({ ...part, feature, key: `${feature.id ?? i}.${j}` })),
    );
    if (this._near?.imageId !== frame.imageId || frame.imageId === null) {
      this._near = { imageId: frame.imageId, parts: this._parts.flatMap((part) => this._cut(part, maxDistance) ?? []) };
    }
    return this._near!.parts.map(({ feature, ...part }) => ({
      ...part,
      space: 'geo',
      label: featureLabel && this.ask(featureLabel, feature),
      detail: feature,
      style: (typeof style === 'function' ? this.ask(style, feature) : style) ?? undefined,
    }));
  }

  /** Leaves out what is too far away: points, parts of lines, and areas no edge of which is near. */
  private _cut(part: Part, distance: number): Part | null {
    const place = ([lng, lat]: readonly number[]): Flat => {
      const world = this.host!.towards!({ space: 'geo', lngLat: [lng!, lat!] });
      return world ? [world[0], world[2]] : [Infinity, 0];
    };
    const { kind, rings } = part;
    if (kind === 'dot') return Math.hypot(...place(rings[0]![0]!)) <= distance ? part : null;
    const lines: number[][][] = [];
    for (const ring of rings) {
      let open = false;
      ring.forEach((b, i) => {
        const a = ring[i - 1];
        const cut = a && within(place(a), place(b), distance);
        if (!cut) return void (open = false);
        const [from, to] = cut.map((t) => a.map((start, k) => start + (b[k]! - start) * t)) as [number[], number[]];
        if (open && !cut[0]) lines[lines.length - 1]!.push(to);
        else lines.push([from, to]);
        open = true;
      });
    }
    if (!lines.length) return null;
    return kind === 'line' ? { ...part, rings: lines } : part;
  }
}
