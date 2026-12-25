# Overlays

An overlay is something drawn into the picture that stays in its place while the view turns. The classes come from `@mapilio/viewer`; `@mapilio/viewer/core` has `Marker` and `CustomLayer`. [The guide](../guides/overlays-and-detections.md) shows each of them at work.

```js
import { Marker, Viewer } from '@mapilio/viewer';

const viewer = new Viewer({ container: 'viewer', image: '7490662' });

const pin = viewer.addOverlay(
  new Marker({ imageId: '7490662', position: { space: 'sphere', yaw: 20, pitch: 5 }, label: 'Entrance' }),
);
viewer.on('overlayclick', ({ overlay }) => overlay === pin && console.log('Entrance'));
```

| Class | Options of its own | Methods of its own |
|---|---|---|
| `Marker` | `position`, `element`, `anchor` | `setPosition(position)` |
| `Box` | `box` | |
| `Polygon`, `Polyline` | `path`, `edges` | `setPath(path)` |
| `GeoJsonLayer` | `geojson`, `maxDistance`, `featureLabel`, `style` as a function | `setData(geojson)` |
| `DetectionsLayer` | `source`, `minScore`, `filter`, `labels`, `icon`, `style` as a function | `setData(imageId, detections)`, `highlight(key)` |
| `CustomLayer` | `draw`, `hitTest` | `invalidate()` |

`Overlay` is their common base. It has an `id` and the methods `setVisible(visible)`, `setStyle(style)` and `remove()`. The first two return the overlay.

## Shared options

`OverlayOptions`:

| Option | Default | Meaning |
|---|---|---|
| `id` | Generated | A second overlay with the same id replaces the first |
| `imageId` | The image shown when it is added | The image that an overlay in `image` or `sphere` belongs to |
| `label` | | Text beside it, and its name for keyboard and screen readers |
| `interactive` | `true` | Can be pressed. `false` lets a press through to the picture |
| `visible` | `true` | |
| `minPoseTier` | `'exact'` | Least [tier](images.md#pose) at which an overlay in `geo` is shown: `'exact'`, `'approximate'` or `'assumed'` |
| `style` | | See below |
| `data` | | Anything. It comes back in `overlayclick` |

`OverlayStyle`:

| Member | Default | Meaning |
|---|---|---|
| `stroke` | `--mv-overlay-stroke`, white | Colour of lines and dots |
| `strokeWidth` | `2` | CSS pixels |
| `fill` | `--mv-overlay-fill`, none | Colour of areas |
| `halo` | `--mv-overlay-halo`, `rgba(0, 0, 0, .6)` | Colour under lines and text |
| `radius` | `6` | Radius of a dot in CSS pixels |

An area that reaches out of the view is drawn as an outline without its fill. Labels are hidden while the view moves.

## Positions

`OverlayPosition` is a point, `OverlayPath` a list of points. Both name their `space`:

| `space` | Point | Path |
|---|---|---|
| `'image'` | `u`, `v` from 0 to 1, from the top left corner of the stored picture | `points: [[u, v], …]` |
| `'sphere'` | `yaw`, `pitch` in degrees from the centre of the picture | `points: [[yaw, pitch], …]` |
| `'geo'` | `lngLat`, and `alt` in metres above the ground at the camera, 0 if absent | `points: [[lng, lat, alt], …]` |

`viewer.project(position)` returns the point on the screen, or `null` when it is out of view.

## Marker

A dot, or an element of yours that the viewer moves.

| Option | Default | Meaning |
|---|---|---|
| `position` | Required | `OverlayPosition` |
| `element` | | Your element in place of the dot. It keeps its own styles and clicks, and is not part of `snapshot()` |
| `anchor` | `'center'` | `'bottom'` puts the lower edge of the element on the spot |

## Box, Polygon, Polyline

`box` is `[u0, v0, u1, v1]` in the stored picture. `u0` greater than `u1` runs across the seam of a panorama.

`edges` says what lies between two points of a `path`. `'image'` is a straight line in the file, the default in `image`. `'geodesic'` is a straight line in the world, the default in the other two.

```js
import { Polygon, Viewer } from '@mapilio/viewer';

const viewer = new Viewer({ container: 'viewer', image: '7490662' });

const area = viewer.addOverlay(
  new Polygon({
    imageId: '7490662',
    path: { space: 'sphere', points: [[-10, 0], [10, 0], [10, 12], [-10, 12]] },
    style: { stroke: '#ffd400', fill: 'rgb(255 212 0 / 0.3)' },
    label: 'Facade',
  }),
);
area.setStyle({ stroke: '#ff5a36' });
```

`setStyle()` changes the members you give and leaves the others.

## GeoJsonLayer

Points, lines and polygons with a place on the map.

| Option | Default | Meaning |
|---|---|---|
| `geojson` | Required | Any GeoJSON object. Heights are ignored: everything lies on the ground |
| `maxDistance` | `60` | Metres from the camera |
| `featureLabel` | | `(feature) => string \| null`, the label of a feature |
| `style` | | An `OverlayStyle`, or `(feature) => OverlayStyle` |

Set `minPoseTier` when your images have no measured direction, or nothing will show.

## DetectionsLayer

Objects that were found in the image, as [`Detection`](providers.md#detection). `DetectionsOptions`:

| Option | Default | Meaning |
|---|---|---|
| `source` | `'provider'` | `'provider'` asks the provider for each image. `'manual'` shows what you give to `setData()` |
| `minScore` | `0` | Leave out what has a lower score |
| `filter` | | `(detection) => boolean` |
| `labels` | The class code | Names for classes, as an object or a function |
| `icon` | | `(cls) => CanvasImageSource \| null`, a picture for detections too small for a box |
| `style` | | An `OverlayStyle`, or `(detection) => OverlayStyle` |

`setData()` remembers the detections of 50 images. `highlight(key)` turns the view to one detection and draws it stronger; `null` ends that.

The switch for detected objects in the interface has a layer of its own. Turn it off with `controls: { detections: false }` when you add yours.

## CustomLayer

Draws on a 2D canvas over the picture after every change of the view.

| Option | Meaning |
|---|---|
| `draw(ctx, frame)` | The unit is one CSS pixel. Anything you set on `ctx` is reset afterwards |
| `hitTest(point, frame)` | Return anything but `null` and `undefined` to claim a press. It becomes the `item` of the event |

`DrawFrame` has the `view`, the `imageId`, the `pixelRatio`, `moving` and `project(position)`. Draw less while `moving` is `true`.

Call `invalidate()` when your data changed and the view did not. Give the layer a `label` if it can be pressed, so that it gets a button for the keyboard.

## Clicks

`OverlayClickEvent`, what `overlayclick` carries:

| Member | Meaning |
|---|---|
| `overlay`, `overlayId` | The overlay |
| `item` | The detection, the feature, what `hitTest` returned, or `data` |
| `point` | Where, in CSS pixels |
| `position` | Where, as a direction and on the ground: [`Unprojected`](core.md#unprojected) |
| `source` | `'pointer'`, or `'keyboard'` for the hidden button |

A press up to 24 px beside a small overlay still counts.
