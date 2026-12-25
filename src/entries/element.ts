import { defineElement, MapilioViewerElement as MapilioViewerElementClass } from '../element/element.ts';
import type {
  MapilioViewerElement as MapilioViewerElementType,
  MapilioViewerElementConstructor,
} from '../types/index.ts';

defineElement();

export interface MapilioViewerElement extends MapilioViewerElementType {}
export const MapilioViewerElement: {
  new (...args: ConstructorParameters<MapilioViewerElementConstructor>): MapilioViewerElement;
  readonly prototype: MapilioViewerElement;
} = MapilioViewerElementClass;

declare global {
  interface HTMLElementTagNameMap {
    'mapilio-viewer': MapilioViewerElement;
  }
}

export { isViewerError, ViewerError } from './errors.ts';
export * from './viewer-types.ts';
export type { MapilioViewerEventMap } from '../types/index.ts';
