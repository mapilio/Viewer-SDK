// Shows the camera of a viewer on a map of the host and moves the viewer on map clicks. The map is
// MapLibre GL JS or Mapbox GL JS, or anything else with the methods of MapLike.

import { signedDiff } from '../shared/angles.ts';
import { pageTable } from '../shared/registry.ts';
import type {
  ImageryProvider,
  MapAdapter,
  MapAdapterOptions,
  MapLike,
  Unsubscribe,
  Viewer,
  ViewerEventMap,
} from '../types/index.ts';
import type { Sight } from './cone.ts';
import { drawSight } from './cone.ts';

const COLOR = '#0056f1';

type Sources = Record<string, Record<string, unknown>>;

interface Layer {
  id: string;
  type: string;
  source: string;
  [member: string]: unknown;
}

/** A map refuses changes before its first style has arrived and after its removal. */
function attempt(change: () => void): void {
  try {
    change();
  } catch {
    // The next style asks for everything again.
  }
}

/** Shows the camera of a viewer on a MapLibre or Mapbox map and moves it on map clicks. */
export function attachMap(viewer: Viewer, map: MapLike, options: MapAdapterOptions = {}): MapAdapter {
  let id = '';
  let prefix: string | undefined;
  let sources: Sources = {};
  /** From bottom to top. */
  let layers: Layer[] = [];
  let provider: ImageryProvider | null = null;
  let sight: Sight = { ...viewer.getView(), lngLat: viewer.getState().lngLat };
  /** False from the moment somebody moves the map by hand until the viewer is used again. */
  let following = true;
  /** The move that a click on the map has started: where it ends is in view already. */
  let picked: Promise<unknown> | null = null;

  /** The camera as the map is to show it. */
  function drawing(): object {
    let zoom: number | undefined;
    attempt(() => (zoom = map.getZoom?.()));
    return drawSight(sight, zoom);
  }

  /** Works out what belongs on the map. */
  function plan(): [Sources, Layer[]] {
    const { cone = true, coverage, idPrefix = 'mapilio-viewer', paint = {} } = options;
    if (prefix !== idPrefix) {
      prefix = idPrefix;
      // Counted across all copies of the library on the page: their adapters may share a map.
      id = `${prefix}-${++pageTable('maps', 1, () => ({ adapters: 0 })).adapters}`;
    }
    provider = viewer.provider;
    const sources: Sources = {};
    const layers: Layer[] = [];
    // Paint for the coverage names lines and points together, and a layer takes only its own.
    const layer = (name: string, type: string, source: string, paint: Record<string, unknown>, rest?: object): void => {
      const own = Object.entries(paint).filter(([property]) => property.startsWith(type));
      layers.push({ id: `${id}-${name}`, type, source, paint: Object.fromEntries(own), ...rest });
    };

    const tiles = coverage && provider.coverage?.();
    if (tiles) {
      const source = id + '-coverage';
      const { minzoom, maxzoom, pointLayer, pointMinzoom, lineLayer } = tiles;
      // Maps take an attribution for HTML.
      const attribution = provider.attribution.replace(/[&<>"]/g, (sign) => `&#${sign.charCodeAt(0)};`);
      sources[source] = { type: 'vector', tiles: tiles.tiles, minzoom, maxzoom, attribution };
      const looks = {
        'line-color': COLOR,
        'line-width': 2,
        'line-opacity': 0.6,
        'circle-color': COLOR,
        'circle-radius': 3,
        'circle-opacity': 0.6,
        ...paint.coverage,
      };
      if (lineLayer) layer('lines', 'line', source, looks, { 'source-layer': lineLayer });
      layer('points', 'circle', source, looks, { 'source-layer': pointLayer, minzoom: pointMinzoom });
    }
    if (cone) {
      const source = id + '-camera';
      sources[source] = { type: 'geojson', data: drawing() };
      const shade = ['match', ['get', 'accuracy'], 'exact', 0.4, 0.2];
      // Without the filter each corner of the cone gets a dot as well.
      const only = (type: string): object => ({ filter: ['==', ['geometry-type'], type] });
      layer('cone', 'fill', source, { 'fill-color': COLOR, 'fill-opacity': shade, ...paint.cone }, only('Polygon'));
      const looks = { 'circle-color': COLOR, 'circle-radius': 7, 'circle-stroke-color': '#fff', 'circle-stroke-width': 2 };
      layer('dot', 'circle', source, { ...looks, ...paint.dot }, only('Point'));
    }
    return [sources, layers];
  }

  /** Adds what is missing. A new style brings only its own sources and layers. */
  function add(): void {
    attempt(() => {
      for (const name in sources) if (!map.getSource(name)) map.addSource(name, { ...sources[name] });
      let above = options.beforeId && map.getLayer(options.beforeId) ? options.beforeId : undefined;
      for (const layer of [...layers].reverse()) {
        if (!map.getLayer(layer.id)) map.addLayer({ ...layer }, above);
        above = layer.id;
      }
    });
  }

  /** Takes the layers off the map, and the sources except for those to `keep`. */
  function clear(keep: object = {}): void {
    const old = { sources, layers };
    // The map may report the change at once, and then nothing must come back.
    sources = {};
    layers = [];
    attempt(() => {
      for (const { id } of old.layers) if (map.getLayer(id)) map.removeLayer(id);
      for (const name in old.sources) if (!(name in keep) && map.getSource(name)) map.removeSource(name);
    });
  }

  /** Brings the map in line with the options. Tiles stay loaded as long as they come from the same provider. */
  function apply(): void {
    const before = provider;
    const next = plan();
    clear(before === provider ? next[0] : {});
    [sources, layers] = next;
    add();
  }

  function follow(): void {
    const center = sight.lngLat;
    if (center && following && !picked && options.follow !== false) attempt(() => map.easeTo({ center }));
  }

  function draw(next: Sight): void {
    sight = next;
    if (viewer.provider !== provider) return apply();
    const source = sources[id + '-camera'];
    if (!source) return;
    source.data = drawing();
    attempt(() => map.getSource(id + '-camera')?.setData(source.data));
  }

  const listeners: Unsubscribe[] = [];
  // An event still reaches the listeners that were removed while it was delivered. Nothing may change then.
  const attached =
    <E>(listener: (event: E) => void) =>
    (event: E): void => {
      if (listeners.length) listener(event);
    };
  const onMap = (type: string, listener: (event: any) => void): void => {
    const guarded = attached(listener);
    map.on(type, guarded);
    listeners.push(() => map.off(type, guarded));
  };
  const onViewer = <K extends keyof ViewerEventMap>(type: K, listener: (event: ViewerEventMap[K]) => void): void => {
    listeners.push(viewer.on(type, attached(listener)));
  };

  function detach(): void {
    for (const remove of listeners.splice(0)) remove();
    clear();
  }

  // A style that is changed in place comes without 'style.load'.
  onMap('style.load', add);
  onMap('styledata', add);
  onMap('zoom', () => draw(sight));
  onMap('movestart', ({ originalEvent }) => {
    if (originalEvent) following = false;
  });
  onMap('click', ({ lngLat: { lng, lat }, defaultPrevented }) => {
    if (options.clickToMove === false || defaultPrevented) return;
    // Next to the 180th meridian a map counts on beyond 180.
    const move = viewer.moveTo({ lngLat: [Math.abs(lng) > 180 ? signedDiff(0, lng) : lng, lat], radius: options.clickRadius ?? 50 });
    const done = (): void => {
      if (picked === move) picked = null;
    };
    picked = move;
    move.then(done, done);
  });

  onViewer('view', draw);
  onViewer('navigate', ({ phase, cause }) => {
    if (phase === 'start' && cause !== 'playback') following = true;
  });
  onViewer('image', ({ image }) => {
    // The `view` event that follows draws it.
    sight = { ...sight, lngLat: image.lngLat };
    follow();
  });
  onViewer('destroy', detach);

  apply();
  follow();

  return {
    setOptions(next) {
      if (!listeners.length) return;
      options = { ...options, ...next };
      apply();
      if (next.follow) {
        following = true;
        follow();
      }
    },
    detach,
  };
}
