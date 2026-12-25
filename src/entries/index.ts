import { Overlay as OverlayClass } from '../core/scene/items.ts';
import { Box as BoxClass } from '../overlays/box.ts';
import { DetectionsLayer as DetectionsLayerClass } from '../overlays/detections.ts';
import { GeoJsonLayer as GeoJsonLayerClass } from '../overlays/geojson.ts';
import { Polygon as PolygonClass } from '../overlays/polygon.ts';
import { Polyline as PolylineClass } from '../overlays/polyline.ts';
import { Viewer as ViewerClass } from '../viewer/viewer.ts';
import type {
  Box as BoxType,
  BoxConstructor,
  DetectionsLayer as DetectionsLayerType,
  DetectionsLayerConstructor,
  GeoJsonLayer as GeoJsonLayerType,
  GeoJsonLayerConstructor,
  Overlay as OverlayType,
  Polygon as PolygonType,
  PolygonConstructor,
  Polyline as PolylineType,
  PolylineConstructor,
  Viewer as ViewerType,
  ViewerConstructor,
} from '../types/index.ts';

export interface Viewer extends ViewerType {}
export const Viewer: {
  new (...args: ConstructorParameters<ViewerConstructor>): Viewer;
  readonly prototype: Viewer;
} = ViewerClass;

export interface Overlay extends OverlayType {}
export const Overlay: abstract new () => Overlay = OverlayClass;

export interface Box extends BoxType {}
export const Box: {
  new (...args: ConstructorParameters<BoxConstructor>): Box;
  readonly prototype: Box;
} = BoxClass;

export interface Polygon extends PolygonType {}
export const Polygon: {
  new (...args: ConstructorParameters<PolygonConstructor>): Polygon;
  readonly prototype: Polygon;
} = PolygonClass;

export interface Polyline extends PolylineType {}
export const Polyline: {
  new (...args: ConstructorParameters<PolylineConstructor>): Polyline;
  readonly prototype: Polyline;
} = PolylineClass;

export interface GeoJsonLayer extends GeoJsonLayerType {}
export const GeoJsonLayer: {
  new (...args: ConstructorParameters<GeoJsonLayerConstructor>): GeoJsonLayer;
  readonly prototype: GeoJsonLayer;
} = GeoJsonLayerClass;

export interface DetectionsLayer extends DetectionsLayerType {}
export const DetectionsLayer: {
  new (...args: ConstructorParameters<DetectionsLayerConstructor>): DetectionsLayer;
  readonly prototype: DetectionsLayer;
} = DetectionsLayerClass;

export { applyUrlState, formatUrlState, parseUrlState } from '../shared/urlstate.ts';
export { version } from '../shared/version.ts';
export { CustomLayer, Marker } from './core.ts';
export { isViewerError, ViewerError } from './errors.ts';
export * from './viewer-types.ts';
export type {
  DetectionsOptions,
  DrawFrame,
  GeoJsonFeature,
  GeoJsonObject,
  ImageSummary,
  OverlayOptions,
  OverlayPath,
  UrlState,
} from '../types/index.ts';
