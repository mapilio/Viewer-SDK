/** The subset of the map API that is used. */
export interface MapLike {
  addSource(id: string, source: any): unknown;
  getSource(id: string): any;
  removeSource(id: string): unknown;
  addLayer(layer: any, beforeId?: string): unknown;
  getLayer(id: string): unknown;
  removeLayer(id: string): unknown;
  on(type: string, listener: (event: any) => void): unknown;
  off(type: string, listener: (event: any) => void): unknown;
  easeTo(options: any): unknown;
  /** With it the cone keeps its size on the screen. Without it the cone is 40 m long. */
  getZoom?(): number;
}

export interface MapAdapterOptions {
  /** Camera dot and view cone from `view` events; default true. The cone is 64 px long, from zoom 3 on. */
  cone?: boolean;
  /** Add the provider's coverage tiles as lines and points; default false. */
  coverage?: boolean;
  /** Keep the camera position in view; default true. */
  follow?: boolean;
  /** Map click calls viewer.moveTo({ lngLat }); default true. */
  clickToMove?: boolean;
  /** Metres; default 50. */
  clickRadius?: number;
  /** Insert the layers below this layer. */
  beforeId?: string;
  /**
   * Prefix of source and layer ids; default 'mapilio-viewer', followed by a counter so that two adapters on one
   * map do not collide.
   */
  idPrefix?: string;
  /** Paint overrides. */
  paint?: { cone?: Record<string, unknown>; dot?: Record<string, unknown>; coverage?: Record<string, unknown> };
}

export interface MapAdapter {
  setOptions(options: MapAdapterOptions): void;
  /** Removes every source, layer and listener it added. */
  detach(): void;
}
