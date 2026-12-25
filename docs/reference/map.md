# Map

`attachMap()` shows the camera of a viewer on a map and lets a click on the map move the viewer. It works with MapLibre GL and Mapbox GL. [The guide](../guides/map.md) has the versions it was tried with.

```js
import { Viewer } from '@mapilio/viewer';
import { attachMap } from '@mapilio/viewer/map';
import { Map } from 'maplibre-gl';

const viewer = new Viewer({ container: 'viewer', image: '7490662' });
const map = new Map({ container: 'map', style: 'https://demotiles.maplibre.org/style.json', zoom: 16 });

const adapter = attachMap(viewer, map, { coverage: true });
```

```text
attachMap(viewer: Viewer, map: MapLike, options?: MapAdapterOptions): MapAdapter
```

You can call it before the map or the viewer has loaded anything. With a script tag the function is in `mapilio-viewer-map.min.js`.

## Options

| Option of `MapAdapterOptions` | Default | Meaning |
|---|---|---|
| `cone` | `true` | A dot for the camera and a cone for the view |
| `follow` | `true` | Keep the camera in sight. Rests after somebody has moved the map, until the viewer is used again |
| `clickToMove` | `true` | A click on the map opens an image near it |
| `clickRadius` | `50` | How far away that image may be, in metres |
| `coverage` | `false` | Lines and dots where the provider has images |
| `beforeId` | | Id of the map layer to stay below |
| `idPrefix` | `'mapilio-viewer'` | Start of the ids of sources and layers |
| `paint` | | Paint properties for `cone`, `dot` and `coverage`, as the map names them |

The cone is 64 px long at every zoom from 3 on. It is as wide as the horizontal field of view, and paler when the direction is not exact. When the direction is unknown there is only the dot.

A click opens a panorama before a flat photo, and a new image before an old one. It need not be the nearest. A click that your own handler has answered with `preventDefault()` does nothing.

## MapAdapter

| Method | Meaning |
|---|---|
| `setOptions(options)` | Change options. `{ follow: true }` also goes back to the camera |
| `detach()` | Remove all sources, layers and listeners. Happens by itself when the viewer is destroyed |

## Layers

| Id | What |
|---|---|
| `mapilio-viewer-1-lines` | Coverage, lines of sequences |
| `mapilio-viewer-1-points` | Coverage, one dot per image |
| `mapilio-viewer-1-cone` | The view |
| `mapilio-viewer-1-dot` | The camera |

The number counts the adapters of the page. All of it comes back after `map.setStyle()`.

## Other maps

`MapLike` lists the methods that the adapter calls: `addSource()`, `getSource()`, `removeSource()`, `addLayer()`, `getLayer()`, `removeLayer()`, `on()`, `off()` and `easeTo()`. With `getZoom()` and the event `zoom` the cone keeps its size on the screen; without them it is 40 m long. A map with another API needs its own code. The [`view` event](viewer.md#events) has what a cone needs:

```js
import { Viewer } from '@mapilio/viewer';

const viewer = new Viewer({ container: 'viewer', image: '7490662' });

viewer.on('view', ({ lngLat, bearing, hfov, bearingAccuracy }) => {
  if (lngLat) console.log('Camera at', lngLat, 'looking to', bearing, 'with', hfov, 'degrees,', bearingAccuracy);
});
```
