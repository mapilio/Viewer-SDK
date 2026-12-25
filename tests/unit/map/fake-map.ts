// A map that keeps its sources and layers in lists and is as strict about them as a map library: nothing before the
// first style, no id twice, no source removed under a layer.
//
//   const map = new FakeMap({ style: null });   it is still waiting for a style
//   map.setStyle(['road', 'label']);            another style, which drops everything else
//   map.remove();                               from now on every change throws

import type { MapLike } from '../../../src/types/index.ts';

export interface FakeLayer {
  id: string;
  type?: string;
  source?: string;
  paint?: Record<string, unknown>;
  [member: string]: unknown;
}

export interface FakeSource {
  type: string;
  data?: { features: { properties: Record<string, unknown>; geometry: { type: string; coordinates: any } }[] };
  tiles?: string[];
  [member: string]: unknown;
}

type Listener = (event: any) => void;

export class FakeMap implements MapLike {
  /** From bottom to top. */
  layers: FakeLayer[] = [];
  sources = new Map<string, FakeSource>();
  readonly moves: { center: [number, number] }[] = [];
  zoom = 17;
  added = 0;
  private _listeners: { type: string; listener: Listener }[] = [];
  private _styled = false;

  constructor({ style = ['background', 'road', 'label'] }: { style?: string[] | null } = {}) {
    if (style) this.setStyle(style);
  }

  get ids(): string[] {
    return this.layers.map(({ id }) => id);
  }

  get listening(): number {
    return this._listeners.length;
  }

  getZoom(): number {
    return this.zoom;
  }

  setStyle(ids: string[], event = 'style.load'): void {
    this._styled = true;
    this.layers = ids.map((id) => ({ id }));
    this.sources.clear();
    this.fire(event);
  }

  remove(): void {
    this._styled = false;
  }

  addSource(id: string, source: FakeSource): void {
    this._check(!this.sources.has(id), `There is a source ${id}`);
    this.added++;
    this.sources.set(id, { ...source });
    this.fire('styledata');
  }

  getSource(id: string): (FakeSource & { setData(data: FakeSource['data']): void }) | undefined {
    this._check(true);
    const source = this.sources.get(id);
    return source && { ...source, setData: (data) => void (source.data = data) };
  }

  removeSource(id: string): void {
    this._check(this.sources.has(id), `There is no source ${id}`);
    this._check(!this.layers.some(({ source }) => source === id), `A layer uses the source ${id}`);
    this.sources.delete(id);
    this.fire('styledata');
  }

  addLayer(layer: FakeLayer, beforeId?: string): void {
    this._check(!this.ids.includes(layer.id), `There is a layer ${layer.id}`);
    this._check(this.sources.has(layer.source!), `There is no source ${layer.source}`);
    this._check(beforeId === undefined || this.ids.includes(beforeId), `There is no layer ${beforeId}`);
    for (const name of Object.keys(layer.paint!)) this._check(name.startsWith(`${layer.type}-`), `${layer.id} takes no ${name}`);
    this.layers.splice(beforeId === undefined ? this.layers.length : this.ids.indexOf(beforeId), 0, layer);
    this.fire('styledata');
  }

  getLayer(id: string): FakeLayer | undefined {
    this._check(true);
    return this.layers.find((layer) => layer.id === id);
  }

  removeLayer(id: string): void {
    this._check(this.ids.includes(id), `There is no layer ${id}`);
    this.layers = this.layers.filter((layer) => layer.id !== id);
    this.fire('styledata');
  }

  on(type: string, listener: Listener): void {
    this._listeners.push({ type, listener });
  }

  off(type: string, listener: Listener): void {
    const at = this._listeners.findIndex((known) => known.type === type && known.listener === listener);
    if (at < 0) throw new Error(`Nobody listens to ${type}`);
    this._listeners.splice(at, 1);
  }

  easeTo(options: { center: [number, number] }): void {
    this.moves.push(options);
    this.fire('movestart', { originalEvent: undefined });
  }

  fire(type: string, event: object = {}): void {
    for (const { listener } of this._listeners.filter((known) => known.type === type)) listener({ type, target: this, ...event });
  }

  private _check(fine: boolean, message = ''): void {
    if (!this._styled) throw new Error('Style is not done loading');
    if (!fine) throw new Error(message);
  }
}
