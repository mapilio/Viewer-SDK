# Moving from another viewer

What the names of MapillaryJS, Google Street View and Pannellum are called here, and what has no counterpart. The other sides were read from the published packages: mapillary-js 4.1.2, the types of the Google Maps JavaScript API 3.67.1 and Pannellum 2.5.7, in December 2026.

Whichever you come from:

- Images come from a [provider](providers.md). It decides whose images you see, and you can write your own.
- A place is `[longitude, latitude]`.
- `fov` is measured along the longer side of the viewer. For the horizontal angle, which others use, read `getView().hfov` and write `setView({ hfov })`.

## From MapillaryJS

This viewer does not show Mapillary's images. There is no provider for their API, and image ids of Mapillary mean nothing to `mapilio()`. If you need them, write a [provider of your own](providers.md#your-own-provider), or stay with MapillaryJS.

You also give up the transitions in 3D, which MapillaryJS builds from a reconstruction of the scene, its point clouds, and its fallback for browsers without WebGL 2.

```js
import { Viewer } from '@mapilio/viewer';

const viewer = new Viewer({ container: 'viewer', image: '7490662' });

viewer.on('image', ({ image }) => console.log(image.id, image.lngLat));
viewer.on('view', ({ bearing }) => console.log(bearing));

await viewer.moveTo('7490663');
await viewer.step('next');
```

| MapillaryJS 4 | Here |
|---|---|
| `accessToken` | None needed for `mapilio()` |
| `imageId`, `container` | `image`, `container` |
| `dataProvider` | `provider` |
| `component` | [`controls` and `ui`](interface-and-theming.md) |
| `component: { cover }` | `start: 'poster'` |
| `transitionMode` | `transition` |
| `imageTiling: false` | `quality: 'low'` |
| `trackResize` | Always on |
| `renderMode: Letterbox`, `Fill` | `photoFit: 'contain'`, `'cover'` |
| `combinedPanning`, `cameraControls` | None |
| `moveTo(id)` | `moveTo(id)`, also with a place |
| `moveDir(NavigationDirection.Next)`, `Prev` | `step('next')`, `step('prev')` |
| `moveDir()` with `StepForward`, `StepBackward`, `StepLeft`, `StepRight` | `step()` with `'forward'`, `'back'`, `'left'`, `'right'` |
| `TurnLeft`, `TurnRight`, `TurnU`, `Spherical` | `getLinks()`, where `kind` is `'branch'` for a crossing sequence |
| `Similar` | `getAlternates()` |
| `getImage()` | `getImage()`, not a promise |
| `getPosition()` | `getImage().lngLat` |
| `getBearing()`, `getPointOfView()` | `getView()`. `tilt` is `pitch` |
| `setCenter()`, `setZoom()`, `setFieldOfView()` | `setView()`, in degrees |
| `project()`, `unproject()` | `project({ space: 'geo', lngLat })`, `unproject(point)` |
| `setFilter()` | None |
| `addCustomRenderer()` | [`CustomLayer`](../reference/overlays.md#customlayer), which draws in 2D. There is no hook into WebGL |
| `remove()` | `destroy()` |

| Event of MapillaryJS 4 | Here |
|---|---|
| `load` | `ready` |
| `image`, `position` | `image` |
| `pov`, `bearing`, `fov`, `movestart`, `moveend` | `view`, with `moving` |
| `sequenceedges`, `spatialedges`, `navigable` | `links` |
| `dataloading` | `navigate` and `load` |
| `click` | `sceneclick` |
| Other mouse events | None. Listen on `viewer.element` |

| Component of MapillaryJS 4 | Here |
|---|---|
| `marker`, `popup` | [`Marker`](overlays-and-detections.md), with your own element if you like |
| `tag` | `Box`, `Polygon`, `Polyline`. No tools for drawing |
| `sequence` | The controls `step`, `play` and `scrubber` |
| `direction` | Arrows on the road, `linkMarkers` |
| `bearing`, `zoom`, `attribution` | `compass`, `zoom`, and the attribution line, which is always there |
| `slider`, `spatial` | None |

A data provider of MapillaryJS maps onto one of ours like this. `getCoreImages(cellId)` becomes `getNear(center, radius)`, without cells. `getImages()` and `getSpatialImages()` become `getImage()` and `getImages()`, and `getSequence()` stays. Return addresses of image files; the viewer fetches them. `getMesh()` and `getCluster()` have no counterpart.

## From Google Street View

There is no provider for Google's images. This viewer replaces `google.maps.StreetViewPanorama` where you have images of your own, or where images from Mapilio cover the place.

```js
import { Viewer } from '@mapilio/viewer';

const viewer = new Viewer({
  container: 'viewer',
  target: { lngLat: [28.9784, 41.0082], radius: 50 },
  view: { bearing: 90, pitch: 5, hfov: 90 },
});

viewer.on('image', ({ image }) => console.log(image.id));
viewer.on('error', ({ code }) => {
  if (code === 'no_image_near') console.log('No photo here');
});
```

| `StreetViewPanorama` | Here |
|---|---|
| `pano`, `getPano()`, `setPano()` | `image`, `getImage().id`, `moveTo(id)` |
| `position`, `setPosition({ lat, lng })` | `target: { lngLat }`, `moveTo({ lngLat: [lng, lat] })` |
| `getPosition()`, `getLocation()` | `getImage().lngLat`, `getImage()` |
| `pov`, `getPov()`, `setPov()` | `view`, `getView()`, `setView()`. `heading` is `bearing` |
| `zoom`, `getZoom()`, `setZoom(z)` | `setView({ hfov: 180 / 2 ** z })`. By hand, people zoom out to 120° unless you set `maxFov` |
| `getPhotographerPov()` | `getImage().pose` |
| `getLinks()`, with `pano` and `heading` | `getLinks()`, with `imageId` and `bearing` |
| `setLinks()` | `links` in an item of [`staticProvider`](your-own-images.md#links) |
| `getStatus()` | The promise of `moveTo()`. It rejects with `no_image_near` or `image_not_found` for `ZERO_RESULTS` |
| `registerPanoProvider()` | `provider` |
| `setVisible(false)` | Hide the container, or call `destroy()` |
| `motionTracking`, `setMotionTracking()` | `setMotion()`, in a click handler |
| `disableDefaultUI` | `ui: 'none'` |
| `zoomControl`, `fullscreenControl`, `motionTrackingControl` | `controls`, with `zoom`, `fullscreen` and `motion` |
| `imageDateControl` | `controls: { dateRail }` |
| `panControl` | `controls: { look }` for buttons that turn, `compass` for north |
| `linksControl` | `linkMarkers: 'none'` hides the arrows |
| `clickToGo`, `scrollwheel` | `clickToGo`, `wheel` |
| `disableDoubleClickZoom` | `doubleClickZoom: false` |
| `controlSize` | The CSS property `--mv-control-size` |
| `addressControl`, `showRoadLabels`, `enableCloseButton` | None |
| `StreetViewService.getPanorama()` | `viewer.provider.findNearest(lngLat, { radius, prefer })`, which gives `null` when there is none |

| Event of `StreetViewPanorama` | Here |
|---|---|
| `pano_changed`, `position_changed` | `image` |
| `pov_changed`, `zoom_changed` | `view` |
| `links_changed` | `links` |
| `status_changed` | `navigate`, `error` |
| `resize` | `resize` |
| `visible_changed`, `closeclick` | None |

`position` and `target` do not choose alike. By default a panorama comes before a flat photo here, and a new image before an old one. `prefer: 'nearest'` takes the nearest.

## From Pannellum

Pannellum is far smaller and has no opinion about streets. If you show one panorama, or a tour through a building that you link by hand, there is little reason to move. This viewer is for many images with positions: it works out the links, keeps the direction from one to the next, and offers other days and playback.

A tour with Pannellum:

```html
<link rel="stylesheet" href="pannellum.css">
<script src="pannellum.js"></script>
<div id="tour" style="height: 480px"></div>
<script>
  pannellum.viewer('tour', {
    default: { firstScene: 'hall', autoLoad: true },
    scenes: {
      hall: {
        panorama: '/photos/hall.jpg',
        northOffset: 90,
        hotSpots: [{ type: 'scene', sceneId: 'yard', yaw: 0, pitch: -10, text: 'Yard' }],
      },
      yard: {
        panorama: '/photos/yard.jpg',
        northOffset: 90,
        hotSpots: [{ type: 'scene', sceneId: 'hall', yaw: 180, pitch: -10, text: 'Hall' }],
      },
    },
  });
</script>
```

The same here. The arrows need no angles, since they follow from the positions:

```js
import { Viewer } from '@mapilio/viewer';
import { staticProvider } from '@mapilio/viewer/providers';

const viewer = new Viewer({
  container: 'viewer',
  provider: staticProvider({
    items: [
      { id: 'hall', url: '/photos/hall.jpg', lngLat: [13.4, 52.5], bearing: 90, projection: 'equirectangular', links: [{ imageId: 'yard' }] },
      { id: 'yard', url: '/photos/yard.jpg', lngLat: [13.4001, 52.5], bearing: 90, projection: 'equirectangular', links: [{ imageId: 'hall' }] },
    ],
  }),
  image: 'hall',
});
```

| Pannellum | Here |
|---|---|
| `panorama` | `url` of an item |
| `northOffset` | `bearing` of an item |
| `autoLoad: false`, `preview` | `start: 'poster'`, with `previewUrl` of the item |
| `type: 'multires'` | [Tiles](your-own-images.md#large-images) of the equirectangular picture |
| `type: 'cubemap'` | None. Convert the faces to one equirectangular file |
| `haov`, `vaov`, `vOffset` | None. A panorama covers 360° by 180° |
| `horizonPitch`, `horizonRoll` | [Pose corrections](your-own-images.md#correcting-a-pose) |
| `yaw`, `getYaw()`, `setYaw()` | `bearing`, which counts from north. `getView().yaw` counts from the centre of the picture |
| `pitch`, `hfov`, `lookAt()` | `setView({ bearing, pitch, hfov }, { duration })` |
| `minHfov`, `maxHfov` | `minFov`, `maxFov` |
| `minYaw`, `maxYaw`, `minPitch`, `maxPitch` | None |
| `autoRotate` | None |
| `compass` | On where the direction is known, `controls: { compass }` |
| `showControls`, `showZoomCtrl`, `showFullscreenCtrl` | `ui: 'none'`, `controls: { zoom, fullscreen }` |
| `mouseZoom`, `disableKeyboardCtrl` | `wheel`, `keyboard: false` |
| `draggable: false` | None |
| `startOrientation()` | `setMotion(true)` |
| `hotSpots` with `type: 'scene'` | `links` of an item |
| `hotSpots` with `type: 'info'` | [`Marker`](overlays-and-detections.md), at `{ space: 'sphere', yaw, pitch }` |
| `loadScene(id)`, `getScene()` | `moveTo(id)`, `getImage().id` |
| `title`, `author` | `attribution`, for the author. There is no title |
| `strings` | `strings`, with [other keys](languages.md) |
| Events `load`, `scenechange`, `zoomchange` | `load`, `image`, `view` |
