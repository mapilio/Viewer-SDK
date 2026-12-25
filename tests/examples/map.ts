// Stands in for MapLibre GL in the example that loads it from a CDN.

import { FakeMap } from '../unit/map/fake-map.ts';

declare global {
  interface Window {
    maps: FakeMap[];
  }
}

export class Map extends FakeMap {
  constructor() {
    super();
    (window.maps ??= []).push(this);
  }
}
