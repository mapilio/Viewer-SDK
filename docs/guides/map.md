# Map

`attachMap` ties a viewer to a map on the same page. The map shows where the camera stands and which way it looks. A click on the map opens the image near that place.

With [MapLibre GL](https://maplibre.org):

```html
<div id="viewer" style="height: 480px"></div>
<div id="map" style="height: 320px"></div>
```

```js
import { Viewer } from '@mapilio/viewer';
import { attachMap } from '@mapilio/viewer/map';
import * as maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';

const viewer = new Viewer({ container: 'viewer', image: '7490662' });
const map = new maplibregl.Map({
  container: 'map',
  style: 'https://demotiles.maplibre.org/style.json',
  zoom: 16,
});

const link = attachMap(viewer, map);
```

With Mapbox GL the map is made with a token and the rest is the same:

```js
import { Viewer } from '@mapilio/viewer';
import { attachMap } from '@mapilio/viewer/map';
import mapboxgl from 'mapbox-gl';
import 'mapbox-gl/dist/mapbox-gl.css';

mapboxgl.accessToken = 'YOUR_MAPBOX_TOKEN';

const viewer = new Viewer({ container: 'viewer', image: '7490662' });
const map = new mapboxgl.Map({ container: 'map', style: 'mapbox://styles/mapbox/streets-v12', zoom: 16 });

const link = attachMap(viewer, map);
```

You can call `attachMap` right away. It waits for the style of the map and for the first image. The package contains no map library and does not depend on one. It uses nine methods that both have in common, listed as the type `MapLike`. The versions it was tried with are [at the end](#versions).

## Options

| Option | Default | Meaning |
| --- | --- | --- |
| `cone` | `true` | The dot at the camera and the cone of the view |
| `follow` | `true` | Moves the map along with the image |
| `clickToMove` | `true` | A click on the map opens the image near it |
| `clickRadius` | 50 | How far that image may be, in metres |
| `coverage` | `false` | Lines and dots where the provider has images. Works with `mapilio()`, and with `mapilioApi()` when `graphTiles` is on |
| `beforeId` | | Id of the layer to stay below, for example the first one with labels |
| `idPrefix` | `'mapilio-viewer'` | Start of the ids of sources and layers |
| `paint` | | Paint properties for `cone`, `dot` and `coverage` |

```js
import { Viewer } from '@mapilio/viewer';
import { attachMap } from '@mapilio/viewer/map';
import * as maplibregl from 'maplibre-gl';

const viewer = new Viewer({ container: 'viewer', image: '7490662' });
const map = new maplibregl.Map({ container: 'map', style: 'https://demotiles.maplibre.org/style.json', zoom: 16 });

const link = attachMap(viewer, map, {
  coverage: true,
  clickRadius: 25,
  paint: { cone: { 'fill-color': '#d6336c' }, dot: { 'circle-color': '#d6336c' } },
});

document.querySelector('#follow').addEventListener('change', (event) => {
  link.setOptions({ follow: event.target.checked });
});
```

This one expects a checkbox: `<input type="checkbox" id="follow" checked>`.

## From the viewer to the map

The cone is as wide as the horizontal field of view and points where the visitor looks. If the direction of the image is not certain, the cone is paler. At the tier `'none'` there is a dot and no cone. The cone is 64 px long at every zoom from 3 on, so it neither covers a map that is close nor gets lost on one that is far away.

When the visitor drags the map, it stops following, so nobody is pulled back while looking around. The next move to another image takes it up again. Playback alone does not.

## From the map to the viewer

A click asks the provider for an image within `clickRadius`. A panorama comes before a flat photo, and a newer image before an older one. If there is none, the viewer stays where it is. The map does not move after a click on it, so the visitor can go on clicking along a street.

If a click hits something of your own, call `event.preventDefault()` in your handler and the adapter leaves it alone. Register that handler before you call `attachMap`.

## Sources and layers

For the first adapter on a page the ids start with `mapilio-viewer-1`, for the next with `mapilio-viewer-2`:

| Id | Type | Content |
| --- | --- | --- |
| `mapilio-viewer-1-camera` | Source, `geojson` | Position and cone |
| `mapilio-viewer-1-coverage` | Source, `vector` | Tiles of the provider, with `coverage` only |
| `mapilio-viewer-1-lines` | Layer, `line` | Sequences, with `coverage` only |
| `mapilio-viewer-1-points` | Layer, `circle` | Images, with `coverage` only |
| `mapilio-viewer-1-cone` | Layer, `fill` | The cone |
| `mapilio-viewer-1-dot` | Layer, `circle` | The camera |

`map.setStyle()` removes everything that is not part of the new style. The adapter notices and adds its sources and layers again.

## Taking it off

```js
import { Viewer } from '@mapilio/viewer';
import { attachMap } from '@mapilio/viewer/map';
import * as maplibregl from 'maplibre-gl';

const viewer = new Viewer({ container: 'viewer', image: '7490662' });
const map = new maplibregl.Map({ container: 'map', style: 'https://demotiles.maplibre.org/style.json', zoom: 16 });
const link = attachMap(viewer, map);

function close() {
  viewer.destroy();
  map.remove();
}
```

`link.detach()` removes every source, layer and listener it added and leaves the map and the viewer running. `viewer.destroy()` does that too, so call it before `map.remove()`.

## Another map library

For Leaflet, OpenLayers or a map of your own the events of the viewer are enough. `view` has the position and the direction on every change:

```js
import { Viewer } from '@mapilio/viewer';

const viewer = new Viewer({ container: 'viewer', image: '7490662' });

viewer.on('view', ({ lngLat, bearing, hfov, bearingAccuracy }) => {
  if (!lngLat) return;
  const direction = bearingAccuracy === 'none' ? null : { from: bearing - hfov / 2, to: bearing + hfov / 2 };
  drawCamera(lngLat, direction);
});

function drawCamera(lngLat, direction) {
  console.log(lngLat, direction);
}
```

The other way round, call `viewer.moveTo({ lngLat, radius: 50 })` from the click handler of the map.

## Versions

`attachMap` was last tried on 23 December 2026 with MapLibre GL 6.23.1 and Mapbox GL 2.15.0 in Chromium. Other versions should work as long as they have the methods of `MapLike`.

Next: [Map editors](map-editors.md) if the viewer has to live in a corner of a larger tool.
