# Overlays and detections

An overlay is anything drawn on top of the picture: a box around a sign, the outline of a parcel, a pin with a label. It stays in its place while the view turns.

```js
import { Box, Marker, Viewer } from '@mapilio/viewer';

const viewer = new Viewer({ container: 'viewer', image: '7490662' });

const sign = viewer.addOverlay(
  new Box({ imageId: '7490662', box: [0.52, 0.42, 0.56, 0.48], label: 'Sign', style: { stroke: '#ffcc00' }, data: { id: 17 } }),
);
viewer.addOverlay(new Marker({ imageId: '7490662', position: { space: 'sphere', yaw: 40, pitch: 5 }, label: 'Entrance' }));

viewer.on('overlayclick', ({ overlay, item }) => {
  if (overlay === sign) console.log('Sign', item);
});
```

The classes come from `@mapilio/viewer`, or from `window.mapilio` with a script tag. `@mapilio/viewer/core` has `Marker` and `CustomLayer` only.

## Three ways to say where

| Space | Coordinates | Use it for |
| --- | --- | --- |
| `image` | `u` and `v` from 0 to 1, from the top left corner of the stored picture | Results of image recognition, annotations |
| `sphere` | `yaw` and `pitch` in degrees from the centre of the picture | Notes on a panorama |
| `geo` | `lngLat`, and `alt` in metres above the ground | Things that have a place on the map |

Overlays in `image` and `sphere` belong to one picture. Give `imageId`. Without it they belong to the image that is open when you add them.

Overlays in `geo` show on every picture near them, but only if the direction of the picture is known well enough. A direction that is off by ten degrees puts a pin on the wrong house, so by default they show at the tier `'exact'` only. Most sources do not reach that. Lower the bar with `minPoseTier: 'approximate'` or `'assumed'` and check the result with your own images. [Concepts](../concepts.md#tiers-how-well-a-direction-is-known) explains the tiers.

The ground is taken to be flat and level with the road at the camera. On a slope, things far away are drawn too high or too low.

## Boxes, polygons and lines

```js
import { Polygon, Polyline, Viewer } from '@mapilio/viewer';

const viewer = new Viewer({ container: 'viewer', image: '7490662' });

viewer.addOverlay(
  new Polygon({
    imageId: '7490662',
    path: { space: 'image', points: [[0.4, 0.4], [0.45, 0.38], [0.46, 0.5], [0.4, 0.5]] },
    style: { stroke: '#ff5a36', fill: 'rgb(255 90 54 / 0.25)' },
    label: 'Facade',
  }),
);

const line = viewer.addOverlay(
  new Polyline({
    imageId: '7490662',
    path: { space: 'sphere', points: [[-60, 0], [0, 0], [60, 0]] },
    interactive: false,
  }),
);
line.setPath({ space: 'sphere', points: [[-90, 0], [0, 10], [90, 0]] });
```

In a panorama a line that is straight in the file is a curve in the world. `edges: 'image'` follows the file, which is right for boxes and masks from image recognition and is the default in `image`. `edges: 'geodesic'` draws the straight line you would see standing there, and is the default in the other two.

A box whose left edge is greater than its right one runs across the seam of a panorama, where the file begins and ends.

## Markers with HTML

Without `element` a marker is a dot. With one, the viewer moves your element to the place and hides it when that is out of view:

```js
import { Marker, Viewer } from '@mapilio/viewer';

const viewer = new Viewer({ container: 'viewer', image: '7490662' });

const pin = document.createElement('button');
pin.textContent = 'Town hall';
pin.addEventListener('click', () => console.log('Opening hours: 8 to 12'));

viewer.addOverlay(
  new Marker({
    position: { space: 'sphere', yaw: 10, pitch: 5 },
    element: pin,
    anchor: 'bottom',
  }),
);
```

`anchor: 'bottom'` puts the lower edge on the spot, for pins. The element keeps its own clicks and its own styles. It is not part of `viewer.snapshot()`, which draws dots, boxes and lines only.

## GeoJSON

```js
import { GeoJsonLayer, Viewer } from '@mapilio/viewer';

const viewer = new Viewer({ container: 'viewer', image: '7490662' });
const { lngLat } = await new Promise((done) => viewer.once('image', ({ image }) => done(image)));

viewer.addOverlay(
  new GeoJsonLayer({
    geojson: {
      type: 'FeatureCollection',
      features: [
        {
          type: 'Feature',
          properties: { ref: 'H-12' },
          geometry: { type: 'Point', coordinates: [lngLat[0] + 0.0001, lngLat[1]] },
        },
      ],
    },
    maxDistance: 40,
    minPoseTier: 'assumed',
    style: (feature) => ({ stroke: '#0a7d32', radius: feature.properties?.ref ? 8 : 5 }),
    featureLabel: (feature) => String(feature.properties?.ref),
  }),
);
```

The layer draws points, lines and polygons that lie within `maxDistance` metres, 60 by default. Heights in the coordinates are ignored: everything lies on the ground. `setData()` replaces the content, so you can load what is near on every `image` event.

## Detections

A provider that knows what is in its pictures, such as `mapilioApi` or [one of your own](providers.md#your-own-provider) with `getDetections()`, puts the switch "Detected objects" into the menu behind the three dots. It shows all objects in one style. For a style or a selection of your own, hide the switch with `controls: { detections: false }` and add a `DetectionsLayer`.

`style` can be a function, so that each class gets a colour of its own:

```js
import { DetectionsLayer, Viewer } from '@mapilio/viewer';

const viewer = new Viewer({ container: 'viewer', image: '7490662' });

const colours = { 'traffic-sign': '#ffcc00', 'street-light': '#36a3ff' };
const names = { 'traffic-sign': 'Traffic sign', 'street-light': 'Street light' };

/** @type {import('@mapilio/viewer').Detection[]} */
const found = [
  { key: 'a', class: 'traffic-sign', box: [0.55, 0.42, 0.57, 0.46], score: 0.93 },
  { key: 'b', class: 'street-light', box: [0.45, 0.3, 0.46, 0.5], score: 0.71 },
  { key: 'c', class: 'street-light', box: [0.6, 0.35, 0.61, 0.5], score: 0.32 },
];

const layer = new DetectionsLayer({
  source: 'manual',
  minScore: 0.5,
  labels: names,
  style: (detection) => ({ stroke: colours[detection.class] }),
});
layer.setData('7490662', found);
viewer.addOverlay(layer);
```

| Option | Default | Meaning |
| --- | --- | --- |
| `source` | `'provider'` | `'provider'` asks the provider for each image. `'manual'` shows what you pass to `setData(imageId, detections)` |
| `minScore` | 0 | Leaves out detections with a lower score |
| `filter` | | A function that says which to show |
| `labels` | The class code | An object or a function that gives readable names |
| `icon` | | A function that returns a picture for a class, for detections too small for a box |
| `style` | White | A style, or a function that returns one for a detection |

The size on screen decides the shape: under 10 px a detection is a dot, under 32 px an icon if there is one, and a box above that.

`layer.highlight(key)` turns the view to one detection and draws it stronger, which suits a list next to the viewer. `highlight(null)` ends it.

## Clicks

`overlayclick` comes for a press on an overlay and for the keyboard:

| Field | Content |
| --- | --- |
| `overlay`, `overlayId` | The overlay |
| `item` | The detection, the GeoJSON feature, what `hitTest` returned, or the option `data` |
| `point`, `position` | Where, in pixels and as a direction |
| `source` | `'pointer'` or `'keyboard'` |

A press that hits an overlay does not move the viewer. Small things have a margin of up to 24 px around them, for fingers.

Every overlay that can be pressed also has a hidden button with its `label` as the name. That is how people who use a keyboard or a screen reader reach it, so give one. `interactive: false` leaves out the button and lets presses through.

## Changing and removing

```js
import { Box, Viewer } from '@mapilio/viewer';

const viewer = new Viewer({ container: 'viewer', image: '7490662' });

const box = viewer.addOverlay(new Box({ id: 'sign', imageId: '7490662', box: [0.52, 0.42, 0.56, 0.48], label: 'Sign' }));
box.setStyle({ stroke: 'red', strokeWidth: 4 });
box.setVisible(false);
box.remove();
```

A second overlay with the same `id` replaces the first. For all overlays at once, set the custom properties `--mv-overlay-stroke`, `--mv-overlay-fill` and `--mv-overlay-halo` on the container.

## Drawing it yourself

`CustomLayer` gives you a 2D canvas context after every change of the view. The unit is one CSS pixel, and `frame.project()` turns a position into a point on screen, or `null` when it is out of view. This one draws the horizon with a tick every ten degrees:

```js
import { CustomLayer, Viewer } from '@mapilio/viewer';

const viewer = new Viewer({ container: 'viewer', image: '7490662' });

viewer.addOverlay(
  new CustomLayer({
    interactive: false,
    draw(ctx, frame) {
      ctx.fillStyle = '#fff';
      for (let yaw = -180; yaw < 180; yaw += frame.moving ? 30 : 10) {
        const point = frame.project({ space: 'sphere', yaw, pitch: 0 });
        if (point) ctx.fillRect(point.x - 1, point.y - 6, 2, 12);
      }
    },
  }),
);
```

Call `layer.invalidate()` when your data changes and the view does not. With a `hitTest(point, frame)` the layer takes part in clicks: whatever you return, other than `null` or `undefined`, becomes the `item` of `overlayclick`.

Next: [Map](map.md).
