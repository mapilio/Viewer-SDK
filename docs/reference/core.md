# Core

`CoreViewer` draws one image and lets people look around in it. It has no buttons, no provider and no idea of a next image: you tell it what to show. Use it when you build an interface of your own, or need a picture and nothing around it.

```js
import { CoreViewer } from '@mapilio/viewer/core';

const viewer = new CoreViewer({ container: 'viewer', label: 'Station square' });

await viewer.show({ url: '/photos/square.jpg', projection: 'equirectangular' });
await viewer.setView({ bearing: 90, fov: 60 }, { duration: 400 });
```

```html
<div id="viewer" style="height: 480px"></div>
```

The entry `@mapilio/viewer/core` exports `CoreViewer`, `Marker`, `CustomLayer`, `mapilioSource()`, `mapilioFileUrl()` and the [errors](errors.md). With a script tag the same is in `mapilio-viewer-core.min.js`.

You can also reach the core of a full viewer. `viewer.core` is a `CoreHandle`: everything below except `show()`, `preload()`, `setGroundMarkers()`, `setGroundCursor()`, `setOptions()` and `destroy()`, which the viewer calls itself.

## Options

`new CoreViewer(options: CoreOptions)`

| Option | Type | Default | Meaning |
|---|---|---|---|
| `container` | `HTMLElement \| string` | Required | Element, or the id of one. The viewer adds one child and leaves the styles of the container alone |
| `view` | `ViewTarget` | Image centre, level, 100° | First view |
| `minFov`, `maxFov` | `number` | `10`, `120` | Zoom limits in degrees. `setView()` may go up to 320 |
| `maxScale` | `number` | `3` | Zooming in stops when a stored pixel covers this many screen pixels |
| `maxPixelRatio` | `number` | `2` | Most canvas pixels for one CSS pixel. The device class limits the canvas as well |
| `quality` | `'auto' \| 'high' \| 'low'` | `'auto'` | HD is the image in its full resolution, loaded in tiles. `'auto'`: while the [connection is good](../performance.md#slow-connections), `'high'`: always, `'low'`: never, which leaves the first level |
| `memoryBudget` | `number` | By device: 46, 96 or 171 | Texture memory in MiB |
| `deviceClass` | `'auto' \| DeviceClass` | `'auto'` | `'low'`, `'mid'` or `'high'`. Counts at the start only |
| `powerPreference` | `'default' \| 'high-performance' \| 'low-power'` | `'default'` | Hint for the browser about which GPU to take. Counts at the start only |
| `gesture` | `'auto' \| 'greedy' \| 'cooperative'` | `'auto'` | See [Gestures](#gestures) |
| `wheel` | `boolean` | `true` | Zoom with the wheel |
| `doubleClickZoom` | `boolean` | `true` | Zoom with a double click or double tap |
| `inertia` | `boolean` | `true` | Keep turning for a moment after a drag. At the opening zoom that is half a turn at most |
| `keyboard` | `boolean \| KeyMap` | `true` | See [Keys](#keys) |
| `reducedMotion` | `boolean \| 'auto'` | `'auto'` | No animation. `'auto'` follows the setting of the system |
| `label` | `string` | `''` | Name of the picture for screen readers. Always give one |
| `transformRequest` | `TransformRequest` | | Change image requests before they go out, see [Requests](providers.md#requests) |

`setOptions()` takes the same options except `container`, `deviceClass` and `powerPreference`.

## Methods

| Method | Returns | Meaning |
|---|---|---|
| `show(image, options?)` | `Promise<void>` | Show an [`ImageDescriptor`](images.md#imagedescriptor). Resolves when it is on screen. A newer call rejects it with `superseded` |
| `preload(image, { signal }?)` | `Promise<void>` | Load the base of an image, so that a later `show()` is quick |
| `getImage()` | `ImageDescriptor \| null` | What is shown |
| `getView()` | `ViewState` | See [View](#view) |
| `setView(view, options?)` | `Promise<void>` | Turn and zoom. Resolves when the view is there |
| `zoomIn()`, `zoomOut()` | `void` | One step: `fov` times or divided by 0.7 |
| `project(position)` | `ScreenPoint \| null` | Where something is on screen. `null`: out of view, or it cannot be placed |
| `unproject(point)` | `Unprojected \| null` | What is at a point of the screen, see [Unprojected](#unprojected) |
| `addOverlay(overlay)`, `removeOverlay(overlay)` | | `Marker` and `CustomLayer`, see [Overlays](overlays.md). The other classes need the full viewer |
| `setGroundMarkers(markers)` | `void` | Arrows on the road. Replaces the ones before; `[]` removes them |
| `setGroundCursor(cursor)` | `void` | The mark on the ground under the pointer. `null` removes it |
| `announce(message)` | `void` | Have a screen reader say something, when it is done with what it is saying |
| `getKeyMap()` | `Record<KeyAction, string[] \| false>` | Keys in use |
| `snapshot(options?)` | `Promise<Blob>` | See [Snapshots](#snapshots) |
| `setOptions(options)` | `void` | Options you leave out keep their value |
| `resize()` | `void` | Measure again. Needed only when the size changed without a change of the layout |
| `focus()` | `void` | Give the picture the focus |
| `destroy()` | `void` | Remove everything and free the memory |
| `on()`, `once()`, `off()` | | See [Events](#events) |

`ready` is a promise that resolves one task after the constructor, when the viewer is in the page. `container` is the element it is in.

### show()

`ShowOptions`:

| Option | Default | Meaning |
|---|---|---|
| `view` | | View to end on |
| `keepView` | `false` | Go on looking the same way. In the full viewer this is on |
| `transition` | `'fade'` | `'fade'`, `'cut'`, or `{ walk: { bearing, distance } }` |
| `signal` | | `AbortSignal` that calls the load off |

`walk` moves the camera from the old place to the new one. `bearing` and `distance` say where the new image lies as seen from the old one, in degrees and metres. It is taken for 1.5 to 25 m between two images of the same projection whose directions are known. Otherwise, and when `view` turns the camera, the images fade.

Loading waits until the viewer is less than one screen away from being visible.

## Arrows

A `GroundMarker` is an arrow that people can press. Each one is a button for the keyboard and for screen readers too.

```js
import { CoreViewer } from '@mapilio/viewer/core';

const viewer = new CoreViewer({ container: 'viewer', label: 'Station square' });
await viewer.show({ url: '/photos/square.jpg', projection: 'equirectangular', bearing: 0 });

viewer.setGroundMarkers([{ id: 'market', bearing: 40, distance: 8, label: 'To the market', hint: '8 m' }]);
viewer.on('groundmarkerclick', ({ marker }) => console.log(marker.id));
```

| Member | Default | Meaning |
|---|---|---|
| `id` | Required | Comes back in `groundmarkerclick` |
| `bearing` | Required | Direction from the camera to the arrow |
| `label` | Required | Name of its button |
| `distance` | | Metres to the middle of the arrow. Without it the arrow stands on the pad, a ring at the bottom centre |
| `heading` | `bearing` | Direction the arrow points in |
| `kind` | `'next'` | [`LinkKind`](viewer.md#links-sequences-and-other-days). `'branch'` takes its colour from `--mv-marker-branch-color`, which is the same white unless you set it |
| `hint` | | Short text beside the arrow while the mouse is on it |

An arrow whose place is out of the picture stands at the edge while it is within 74° of the view. When none has a place on the road, all go to the pad.

A `GroundCursor` has a `bearing`, a `distance`, a `state` and a `label`. The state is `'go'` where a click leads somewhere and `'none'` where it does not.

## View

`View` has three numbers:

| Member | Meaning |
|---|---|
| `bearing` | Direction of the centre of the view, 0 to 360, clockwise from north. Relative to the centre of the picture when nobody knows where north is |
| `pitch` | Degrees above the horizon |
| `fov` | Degrees along the longer side of the viewer |

`ViewTarget` is what you pass in: any of the three, or `hfov`, the horizontal field of view, in place of `fov`. What you leave out stays.

`AnimationOptions` are `duration` in milliseconds and a `signal` that stops the animation where it is. Visitors with reduced motion get the new view at once.

`ViewState` is what you get back. In addition to the three numbers it has:

| Member | Meaning |
|---|---|
| `hfov`, `vfov` | Horizontal and vertical field of view |
| `yaw` | Direction from the centre of the picture, -180 to 180 |
| `minFov`, `maxFov` | Zoom limits for this image and this size |
| `width`, `height` | Size of the viewer in CSS pixels |
| `pixelRatio` | Canvas pixels for one CSS pixel at the moment |
| `flat` | `true` over a flat photo |
| `bearingAccuracy` | How far `bearing` can be trusted, a [`PoseTier`](images.md#pose) |

A panorama that is seen at more than 90° bends straight lines, so that the edges do not stretch. A flat photo never does.

Places are `LngLat`, `[lng, lat]` in degrees with the longitude first. Points on the screen are `ScreenPoint`, `{ x, y }` in CSS pixels from the top left corner of the viewer.

## Unprojected

What `unproject()` returns and `sceneclick` carries:

| Member | Meaning |
|---|---|
| `bearing`, `pitch` | Direction in the world |
| `sphere` | The same as `yaw` and `pitch` from the centre of the picture |
| `image` | `u` and `v` from 0 to 1 in the stored picture, `null` beside a flat photo |
| `ground` | `distance` in metres and `lngLat` of the spot on the ground, or `null` |
| `accuracy` | How far `bearing` and `ground` can be trusted |

`ground` is `null` above the horizon, farther away than 30 m, under the car, over a flat photo whose field of view was neither measured nor comes from a table of cameras, and where the direction is unknown. The ground is taken to be flat.

## Gestures

`gesture` decides who gets the wheel, and the up and down of one finger, when the page itself can scroll:

| Value | Meaning |
|---|---|
| `'auto'` | Leave them to the page where it scrolls and the viewer is not almost as high as the window. In a frame always |
| `'greedy'` | The viewer takes them |
| `'cooperative'` | The page gets them |

When the page gets them, people zoom with Ctrl or Command and the wheel. One finger across still turns the view, and two fingers also look up and down. The event `gesturehint` tells you that somebody tried without; the full viewer shows a note then.

## Keys

Keys work while the picture or an arrow in it has the focus. In the full viewer they also work on its buttons. `KeyMap` changes them: names are those of `KeyboardEvent.key`, with `Shift+` in front where needed, and `false` takes an action away.

| `KeyAction` | Key | What it does |
|---|---|---|
| `rotateLeft`, `rotateRight` | `ArrowLeft`, `ArrowRight` | Turn by 15° |
| `tiltUp`, `tiltDown` | `Shift+ArrowUp`, `Shift+ArrowDown` | Tilt by 15° |
| `zoomIn`, `zoomOut` | `+`, `-` | Zoom |
| `reset` | `Home` | Back to the opening view |
| `stepForward`, `stepBack` | `ArrowUp`, `ArrowDown` | One step the way you look, or away from it |
| `next`, `prev` | `PageDown`, `PageUp` | Along the sequence |
| `togglePlay` | Space, written `' '` | Start or pause playback |
| `help` | `?` | List of keys |
| `escape` | `Escape` | Close a list, leave full screen |

The core does the first seven itself. For the others it emits `keyaction`. Call `originalEvent.preventDefault()` when you use the key, or the page gets it:

```js
import { CoreViewer } from '@mapilio/viewer/core';

const viewer = new CoreViewer({ container: 'viewer', label: 'Station square', keyboard: { next: ['n'] } });

viewer.on('keyaction', ({ action, originalEvent }) => {
  if (action !== 'next') return;
  originalEvent.preventDefault();
  viewer.announce('There is no other photo');
});
```

## Snapshots

`snapshot()` draws the current view into a picture file. `SnapshotOptions`:

| Option | Default | Meaning |
|---|---|---|
| `width`, `height` | The canvas | Size in pixels. With one of them the other follows. At most 4096 on a side, and 8 megapixels on small devices; more is scaled down |
| `type` | `'image/jpeg'` | Or `'image/png'` |
| `quality` | `0.9` | For JPEG, 0 to 1 |
| `overlays` | `true` | Draw the overlays too. HTML markers are never in the picture |
| `attribution` | | Text for the lower right corner. The full viewer always writes its attribution line here |

It rejects with `not_ready` before the first image, and with `unsupported` without WebGL 2.

## Events

`on()` and `once()` return a function that ends the subscription (type `Unsubscribe`). The three methods together are the type `Emitter`. `CoreEventMap` names the events:

| Event | Members | When |
|---|---|---|
| `load` | `LoadEvent`: `imageId`, `stage`, `complete`, `limited` | The picture reached `'preview'`, `'base'` or `'sharp'` |
| `view` | `ViewEvent`: `ViewState`, `reason`, `moving` | The view changed, at most once per frame |
| `sceneclick` | `SceneClickEvent`: `Unprojected`, `point`, `pointerType` | A press that hit no overlay and no arrow |
| `overlayclick` | [`OverlayClickEvent`](overlays.md#clicks) | A press on an overlay |
| `groundmarkerclick` | `marker`, `source` | An arrow was pressed. `source` is `'pointer'` or `'keyboard'` |
| `keyaction` | `action`, `originalEvent` | A key that the core has no use for itself |
| `gesturehint` | `kind` | The wheel (`'wheel'`), or one finger that moved up or down (`'touch'`), was left to the page |
| `resize` | `width`, `height`, `pixelRatio` | The size changed |
| `renderer` | `RendererEvent`: `state`, `deviceClass`, `selfTest` | See below |
| `error` | [`ViewerError`](errors.md) | An image did not load, or the renderer failed |
| `destroy` | | The viewer is gone |

`reason` of `view` is `'user'`, `'api'`, `'animation'`, `'motion'`, `'image'` or `'resize'`. `moving` is `false` in the last event of a movement, which is the moment to save a view or to load something for it.

`state` of `renderer`:

| State | Meaning |
|---|---|
| `'ready'` | WebGL 2 works |
| `'released'` | The viewer is out of sight and gave its WebGL context up. It takes a new one when it comes back |
| `'lost'` | The browser took the context away. The last picture stays until it is back |
| `'restored'` | It is back |
| `'static'` | No WebGL 2, or it draws wrongly. The viewer shows a still picture |

`selfTest` holds the results of four small test pictures, `seam`, `pageTable`, `direction` and `mipBlit`, or `null` if they were not drawn. It is of use in a bug report.

## Images on the Mapilio host

Two functions describe a file on the Mapilio image host when you have its record from somewhere else, for example from a map tile. With an image id the full viewer does this for you.

```js
import { CoreViewer, mapilioSource } from '@mapilio/viewer/core';

/** Shows the image of a record with the members of `MapilioRecord`. */
export async function showRecord(record) {
  const [width, height] = record.resolution.split('x').map(Number);
  const viewer = new CoreViewer({ container: 'viewer', label: 'Street-level photo' });
  await viewer.show({
    source: mapilioSource({ hash: record.uploaded_hash, filename: record.filename, width, height }),
    bearing: record.heading ?? undefined,
  });
}
```

| Function | Returns |
|---|---|
| `mapilioSource({ hash, filename, width, height, imageHost? })` | An [`ImageSource`](images.md#imagesource) with a base and tiles, as far as the size calls for them |
| `mapilioFileUrl({ hash, filename, imageHost? })` | The address of the stored file, for records without a size |

Both throw `invalid_options` when something is missing. `imageHost` is `https://cdn.mapilio.com` unless you put a cache in front.
