# Viewer

`Viewer` is the street-level viewer with its interface: it loads images from a provider, moves between them and draws the controls.

```js
import { Viewer } from '@mapilio/viewer';

const viewer = new Viewer({ container: 'viewer', image: '7490662' });

viewer.on('image', ({ image }) => console.log(image.id, image.capturedAt));
```

```html
<div id="viewer" style="height: 480px"></div>
```

The container needs a height. The constructor returns at once and loads in the background. It throws a [`ViewerError`](errors.md) with the code `invalid_options` when the container does not exist or an option cannot work: an empty `image`, a number that is none, a `provider` that is not one. Every later failure is an event or a rejected promise. Options and values that the viewer does not know are ignored without a message. TypeScript finds them.

The entry `@mapilio/viewer` exports:

| Export | Page |
|---|---|
| `Viewer`, `version` | This one. `version` is the version of the package as a string |
| `Overlay`, `Marker`, `Box`, `Polygon`, `Polyline`, `GeoJsonLayer`, `DetectionsLayer`, `CustomLayer` | [Overlays](overlays.md) |
| `parseUrlState`, `formatUrlState`, `applyUrlState` | [URL](url.md) |
| `ViewerError`, `isViewerError` | [Errors](errors.md) |

## Options

```text
new Viewer(options: ViewerOptions)
```

### Where it goes and what it opens

These count when the viewer is made. `setOptions()` ignores all of them except `provider`.

| Option | Type | Default | Meaning |
|---|---|---|---|
| `container` | `HTMLElement \| string` | | Element, or the id of one, that the viewer puts its own element into |
| `host` | `HTMLElement` | | Use this element itself instead of a new one inside a container. Give either `container` or `host` |
| `image` | `string \| number` | | Id of the first image |
| `target` | `MoveTarget` | | First image by place or by its position in a sequence, see [Targets](#targets) |
| `view` | `ViewTarget` | The way the camera moved | First direction and zoom, see [View](core.md#view) |
| `start` | `'auto' \| 'eager' \| 'poster'` | `'auto'` | `'auto'` loads once the viewer is less than one screen away from being visible, `'eager'` at once, `'poster'` shows a flat preview with a start button |
| `provider` | `ImageryProvider` | `mapilio()` | Where the images come from, see [Providers](providers.md) |
| `deviceClass` | `'auto' \| 'low' \| 'mid' \| 'high'` | `'auto'` | How much memory the viewer may use, see [Performance](../performance.md#memory) |
| `powerPreference` | `'default' \| 'high-performance' \| 'low-power'` | `'default'` | Hint for the browser about which GPU to take |

A viewer without `image` and `target` stays empty until `moveTo()`.

### Moving

| Option | Type | Default | Meaning |
|---|---|---|---|
| `linkMarkers` | `'road' \| 'pad' \| 'none'` | `'road'` | Arrows on the road, always in the ring at the bottom centre, or none |
| `clickToGo` | `boolean \| 'ground'` | `true` | A press on the picture moves. `'ground'`: only a press on the road does |
| `transition` | `'auto' \| 'fade' \| 'cut'` | `'auto'` | `'auto'` walks between neighbours and fades otherwise |
| `prefetch` | `boolean` | `true` | Load the likely next images ahead |
| `timeTravel` | `boolean` | `true` | Look for images of the same place from other days |
| `autoplay` | `boolean` | `false` | Start playback after the first image. Ignored for visitors who asked for reduced motion |
| `speed` | `1 \| 2 \| 4` | `1` | Speed of playback |
| `poseCorrections` | `PoseCorrection[]` | `[]` | What you know better about directions than the data, see [Pose corrections](#pose-corrections) |

### Interface

| Option | Type | Default | Meaning |
|---|---|---|---|
| `ui` | `'full' \| 'minimal' \| 'none'` | `'full'` | `'minimal'` has the step buttons, the attribution and messages; `'none'` has nothing |
| `controls` | `{ [name]: boolean }` | By `ui` | Switch single controls on or off |
| `theme` | `'auto' \| 'light' \| 'dark'` | `'auto'` | Colours of lists and messages. Controls on the photo are always dark |
| `locale` | `string` | Language of the page, then `'en'` | Language tag, such as `'tr'`. `lang` is another name for it |
| `strings` | `Partial<Strings>` | | Texts of your own by `StringKey`, or a whole language, see [Languages](../guides/languages.md) |
| `units` | `'metric' \| 'imperial'` | `'metric'` | Distances in labels |
| `label` | `string` | `'Street-level photo'` | Name of the viewer for screen readers, translated by default |
| `contributorName` | `(image) => string \| null` | | Name for the attribution when the image has none. May return a promise |
| `describe` | `(image) => string \| null` | Place, date and direction | Text alternative of the image |

Names for `controls` (type `ControlName`): `compass`, `zoom`, `look`, `step`, `play`, `scrubber`, `dateRail`, `detections`, `quality`, `fullscreen`, `motion`, `share`, `report`, `blur`, `help`. With `ui: 'full'` all are on except `scrubber`, which also needs a viewer at least 480 px wide. A control appears only where it can do something: `report` needs `onReport` or a provider with a report page, `motion` a device with a sensor.

### Input and picture

The same as in the [core](core.md#options).

| Option | Type | Default | Meaning |
|---|---|---|---|
| `gesture` | `'auto' \| 'greedy' \| 'cooperative'` | `'auto'` | Whether the wheel, and the up and down of one finger, belong to the viewer or to the scrolling page, see [Gestures](core.md#gestures) |
| `wheel` | `boolean` | `true` | Zoom with the wheel |
| `doubleClickZoom` | `boolean` | `true` | Zoom with a double click or double tap |
| `inertia` | `boolean` | `true` | Keep turning for a moment after a drag. At the opening zoom that is half a turn at most |
| `keyboard` | `boolean \| KeyMap` | `true` | Keys, see [Keys](core.md#keys) |
| `reducedMotion` | `boolean \| 'auto'` | `'auto'` | No animation. `'auto'` follows the setting of the system |
| `restPitch` | `number \| 'auto'` | `'auto'` | Tilt a panorama opens with. `'auto'` looks slightly up so that the road takes less room |
| `photoFit` | `'auto' \| 'contain' \| 'cover'` | `'auto'` | How a flat photo opens: `'contain'` shows all of it, `'cover'` fills the frame as far as `minFov` and `maxScale` allow, `'auto'` [decides by the shapes](../guides/interface-and-theming.md#flat-photos-in-the-frame). A change counts from the next image on |
| `minFov`, `maxFov` | `number` | `10`, `120` | Zoom limits in degrees. `setView()` may go up to 320, which shows a panorama as a little planet |
| `maxScale` | `number` | `3` | Zooming in stops when a stored pixel covers this many screen pixels |
| `maxPixelRatio` | `number` | `2` | Most canvas pixels for one CSS pixel |
| `memoryBudget` | `number` | By device: 46, 96 or 171 | Texture memory in MiB |
| `quality` | `'auto' \| 'high' \| 'low'` | `'auto'` | HD is the photo in its full resolution, loaded in tiles. `'auto'`: while the [connection is good](../performance.md#slow-connections), `'high'`: always, `'low'`: never, which leaves the base of at most 2048 px. A change shows at once |
| `transformRequest` | `(url, kind) => string \| RequestParameters \| undefined` | | Change image requests before they go out, see [Requests](providers.md#requests) |

### Links and sharing

These functions take over what the viewer would do itself.

| Option | Type | Meaning |
|---|---|---|
| `onReport` | `(context: ReportContext) => void` | Shows the report control and gets its clicks. `context` has `image`, `view` and `permalink` |
| `onBlurRequest` | `(request: BlurRequest) => void \| Promise<void>` | Takes [requests to blur](../guides/interface-and-theming.md#faces-and-plates) in place of the provider. A rejection counts as a failure. `request` has `image`, `areas`, `view` and `permalink` |
| `onShare` | `(payload: SharePayload) => void` | Gets `url`, `title` and `text` in place of the share sheet |
| `onLink` | `(link: LinkRequest) => void` | Gets the `url` and `kind` of a link of the interface in place of a new tab. `kind` is `'attribution'`, `'license'`, `'report'` or `'permalink'` |
| `shareUrl` | `(state: ViewerState) => string` | The address to share. Default: the page the provider has for the image, else `getPermalink()` |

## Changing options

```text
viewer.setOptions(options: ViewerUpdatableOptions): void
```

`ViewerUpdatableOptions` is `ViewerOptions` without the options that count at the start only. Options you leave out keep their value. `undefined` brings back the default.

```js
import { Viewer } from '@mapilio/viewer';

const viewer = new Viewer({ container: 'viewer', image: '7490662' });

viewer.setOptions({ theme: 'dark', controls: { share: false } });
```

`controls`, `strings` and `poseCorrections` are replaced as a whole, not merged. With another `provider` the image stays if the new one has it too, and the viewer is empty otherwise.

## Properties

| Property | Meaning |
|---|---|
| `ready` | Promise that resolves one task after the constructor, when the viewer is in the page. Never rejects. No image is loaded by then |
| `element` | The element of the viewer: `host`, or a `div` with the class `mapilio-viewer` |
| `core` | The engine below, as `CoreHandle`: a [`CoreViewer`](core.md) without the methods that the viewer calls itself |
| `provider` | The provider in use. Where the viewer added links to yours, it is the wrapped one |

## Methods

### Images and moving

| Method | Returns | Meaning |
|---|---|---|
| `moveTo(target, options?)` | `Promise<ImageNode>` | Go to an image. Resolves when it is on screen; a newer move rejects it with `superseded` |
| `step(direction, options?)` | `Promise<ImageNode \| null>` | Take the link in a direction (`StepDirection`): `'forward'`, `'back'`, `'left'`, `'right'`, `'next'`, `'prev'`. `null` when there is none |
| `start()` | `void` | Load now, whatever `start` says |
| `getImage()` | `ImageNode \| null` | The [image](images.md#imagenode) on screen |
| `getLinks()` | `NavLink[] \| null` | Ways out of it, `null` while they are not known |
| `getAlternates()` | `Alternates \| null` | The same place on other days, `null` while not known |
| `getSequence()` | `Promise<SequenceFrames \| null>` | All images of its sequence in capture order |

Pressing "next" twice supersedes the first move, so handle the rejection where you wait for a move. A promise that you ignore raises no error.

### View

| Method | Returns | Meaning |
|---|---|---|
| `getView()` | `ViewState` | Direction, zoom and size, see [View](core.md#view) |
| `setView(view, options?)` | `Promise<void>` | Turn and zoom. `{ duration: 400 }` animates |
| `lookAt(lngLat, options?)` | `Promise<PoseTier>` | Turn to a place. Resolves with how far the direction can be trusted, rejects with `pose_insufficient` when it is unknown |
| `zoomIn()`, `zoomOut()` | `void` | One step |
| `project(position)` | `ScreenPoint \| null` | Where something is on screen, see [Overlays](overlays.md#positions) |
| `unproject(point)` | `Unprojected \| null` | What is at a point of the screen |

### Playback

| Method | Returns | Meaning |
|---|---|---|
| `play(options?)` | `void` | Drive along the sequence. `options` can set `speed` and `direction`, `'forward'` or `'back'` |
| `pause()` | `void` | Stop |
| `getPlayback()` | `PlaybackState` | `state`, `speed`, `direction` and `buffering` |

### Overlays and corrections

| Method | Returns | Meaning |
|---|---|---|
| `addOverlay(overlay)` | The overlay | Draw something into the picture, see [Overlays](overlays.md) |
| `removeOverlay(overlay)` | `void` | By object or id |
| `setPoseCorrection(correction)` | `void` | Add a correction, or replace the one for the same image or sequence. Shows at once |
| `removePoseCorrection({ sequenceId?, imageId? })` | `void` | Take one away |
| `getPoseCorrections()` | `PoseCorrection[]` | Copies of all |

### Interface and page

| Method | Returns | Meaning |
|---|---|---|
| `setFullscreen(active)` | `Promise<void>` | Full screen, or a box over the whole page where the browser has none for elements. Always resolves; the `fullscreen` event says what happened |
| `setMotion(active)` | `Promise<boolean>` | Turn the view with the device. Call it in a click handler, because phones ask for permission. `false`: not allowed. Rejects with `unsupported` where there is no sensor |
| `share(options?)` | `Promise<'shared' \| 'copied' \| 'cancelled'>` | `onShare`, else the share sheet, else the clipboard |
| `snapshot(options?)` | `Promise<Blob>` | Picture of the view with the attribution line in it, see [Snapshots](core.md#snapshots) |
| `getPermalink(baseUrl?)` | `string` | Address of the page with `image`, `bearing`, `pitch` and `fov` in its query. The viewer never changes the address itself |
| `getQuality()` | `QualityState` | `quality`, the option, and `hd`: whether HD is on now. Always `false` without WebGL 2 |
| `getState()` | `ViewerState` | What is shown, see [State](#state) |
| `getCapabilities()` | `Capabilities` | What works here, see [Capabilities](#capabilities) |
| `getKeyMap()` | `Record<KeyAction, string[] \| false>` | Keys in use |
| `refreshTheme()` | `void` | Read the custom properties for the canvas again, see [Theming](theming.md) |
| `resize()` | `void` | Measure again. Needed only when a transform or something similar changed the size |
| `focus()` | `void` | Give the picture the focus, so that its keys work |
| `destroy()` | `void` | Remove everything and free the memory. Pending promises reject with `destroyed` |
| `on(type, listener)` | `() => void` | Listen. Call the returned function to stop |
| `once(type, listener)` | `() => void` | Listen for one event |
| `off(type, listener)` | `void` | Stop listening |

`share()` takes `ShareOptions`: a `title`, a `text` and `snapshot: true`, which adds a picture where the system can share files.

## Targets

`MoveTarget` is what `moveTo()` and the option `target` accept:

| Target | Goes to |
|---|---|
| `'7490662'`, `7490662` or `{ imageId }` | That image |
| `{ lngLat, radius?, prefer? }` | An image near a place, within `radius` metres (default 50). `prefer: 'best'`, the default, takes a panorama before a flat photo, then the newest, then the nearest. `'nearest'` takes the nearest |
| `{ sequenceId, position? }` | An image of a sequence, counted from 0 |
| `{ sequenceId, legacyIndex }` | The same in old Mapilio links. The number is not `position` |

`MoveOptions`:

| Option | Default | Meaning |
|---|---|---|
| `keepView` | `true` | Go on looking the same way. `false`: open the image as if it were the first |
| `view` | | View to end on |
| `lookAt` | | Place to face on arrival, `[lng, lat]` |
| `transition` | The option of the viewer | `'auto'`, `'fade'` or `'cut'` |
| `signal` | | `AbortSignal` that calls the move off |

[Navigation](../guides/navigation.md) explains what `keepView` keeps and which image a press on the road leads to.

## Links, sequences and other days

`NavLink`, one way out of the image:

| Member | Meaning |
|---|---|
| `imageId` | Where it leads |
| `kind` | `LinkKind`: `'next'` or `'prev'` in the sequence, `'continue'` into a sequence that carries on, `'branch'` into a crossing one |
| `bearing`, `distance` | From here to there, in degrees and metres |
| `projection`, `capturedAt`, `sequenceId` | Of the other image. `projection` is `'perspective'` also where the provider cannot tell, for example in a list that states no size |

`SequenceFrames` has the `sequenceId` and the `frames`, a list of [`ImageStub`](images.md#imagestub) in capture order. The place in that list is the `position`.

`Alternates` has the `imageId` it belongs to, the day of that image as `current`, and `days`, newest first. At most 30 days are listed; `hasMore` says that there are others. Each `AlternateDay`:

| Member | Meaning |
|---|---|
| `date` | `'2026-06-02'`, as the provider states it |
| `imageId` | The image that stands for the day: one driven in the same direction if there is one, then the nearest |
| `items` | At most ten images of the day |

An item, `Alternate`, has `imageId`, `capturedAt`, `distance` in metres, `sameDirection`, `projection` and `sequenceId`.

`PlaybackState` and `PlayOptions`:

| Member | Values |
|---|---|
| `state` | `'playing'`, `'paused'`, or `'ended'` when the way does not go on |
| `speed` | `PlaybackSpeed`: `1`, `2` or `4` |
| `direction` | `'forward'` or `'back'` along the sequence |
| `buffering` | `true` while playback waits for an image |

## Pose corrections

A `PoseCorrection` says how the camera stood. It belongs to a whole sequence, or to one image, which wins.

| Member | Meaning |
|---|---|
| `sequenceId`, `imageId` | What it is for |
| `mountOffset` | Degrees from the centre of the picture to the direction of travel, clockwise. For a camera fixed to a car |
| `bearing` | Direction of the centre of the picture. For a camera that keeps its direction while the path bends. Wins over `mountOffset` |
| `pitch`, `roll` | Tilt of the camera in degrees |
| `cameraHeight` | Metres above the ground |
| `hiddenBelow` | Degrees below the horizon from which the car or the tripod hides the ground |
| `hfov` | Measured horizontal field of view of flat photos |

```js
import { Viewer } from '@mapilio/viewer';

const viewer = new Viewer({ container: 'viewer', image: '7490662' });

viewer.once('image', ({ image }) => {
  if (image.sequence) viewer.setPoseCorrection({ sequenceId: image.sequence.id, mountOffset: 90 });
});
```

## State

`getState()` returns a `ViewerState`, plain data that you can store or send:

| Member | Meaning |
|---|---|
| `imageId`, `lngLat` | The image and where it was taken, `null` before the first one |
| `bearing`, `pitch`, `fov` | The view |
| `sequenceId`, `position`, `count` | The sequence, the place in it from 0, and how many images it has. `null` while not known |
| `playing`, `fullscreen`, `motion` | Whether each is on |

[`formatUrlState()`](url.md) takes it as it is.

## Capabilities

`getCapabilities()` and the `ready` event tell what works in this browser and at this place of the page:

| Member | Values |
|---|---|
| `webgl2` | `false`: only a still picture can be shown |
| `fullscreen` | `'native'`, `'pseudo'` (a box over the page) or `'none'` (in a frame without permission) |
| `motion` | `'available'`, `'needs-permission'` or `'unavailable'` |
| `share` | `'native'`, `'clipboard'` or `'none'` |
| `report` | There is somewhere to report an image to |
| `blur` | Somebody takes requests to blur a face or a number plate, and there is a picture to mark it on |
| `detections` | The provider knows what is in its images |
| `popups` | Links can open a new tab |

## Events

`ViewerEventMap` names every event and what its listener gets.

| Event | Members | When |
|---|---|---|
| `ready` | `renderer`, `capabilities` | Once, when the viewer is in the page. `renderer` is `'webgl2'` or `'static'` |
| `navigate` | `NavigateEvent`: `phase`, `cause`, `from`, `to`, `error` | A move begins (`'start'`), is done (`'end'`) or did not work out (`'cancel'`) |
| `image` | `image`, `previous` | Another image is the current one |
| `load` | `imageId`, `stage`, `complete`, `limited` | Its picture reached `'preview'`, `'base'` or `'sharp'` |
| `links` | `imageId`, `links` | The ways out are known, or changed because more of the surroundings was loaded |
| `alternates` | `imageId`, `alternates` | The other days are known |
| `sequence` | `sequenceId`, `frames`, `position` | The list of the sequence is known |
| `view` | [`ViewState`](core.md#view), `reason`, `moving`, `imageId`, `lngLat` | The view changed, at most once per frame |
| `playback` | `state`, `speed`, `direction`, `buffering` | Playback started, stopped or waits |
| `quality` | `quality`, `hd` | One of the two changed: by `setOptions()`, by the visitor, or `hd` by the connection |
| `sceneclick` | [`Unprojected`](core.md#unprojected), `point`, `pointerType`, `targetImageId` | A press on the picture. `targetImageId` is the image it leads to, or `null` |
| `overlayclick` | [`OverlayClickEvent`](overlays.md#clicks) | A press on an overlay |
| `gesturehint` | `kind` | The wheel (`'wheel'`), or one finger that moved up or down (`'touch'`), was left to the page |
| `fullscreen` | `active`, `mode` | Full screen began or ended |
| `motion` | `active` | Turning with the device began or ended |
| `resize` | `width`, `height`, `pixelRatio` | The size changed |
| `renderer` | `state`, `deviceClass`, `selfTest` | See [Core](core.md#events) |
| `error` | [`ViewerError`](errors.md) | Something failed that the viewer does by itself |
| `destroy` | | The viewer is gone |

`cause` of `navigate` is `'init'` for the first image, `'api'`, `'click'`, `'marker'`, `'keyboard'`, `'control'`, `'playback'` or `'timetravel'`. `to` is `null` until a place or a sequence has been looked up. A move that a newer one replaced has an `error` with the code `superseded`.

A load is `complete: false` when a tile failed for good. It is `limited: true` when the photo has more to give than is shown: HD is off, the host is slow and was asked for less, or the device has too little memory for the whole view in full detail. When that changes while the photo is on screen, `'sharp'` comes again.

### Order

For one move:

```text
navigate start
load preview          first image only, if it has a small picture in its data or a `previewUrl`
image                 getImage() returns the new image from here on
load base             the picture is on screen
navigate end          the promise of moveTo() resolves
load sharp            nothing more is on its way for the view
```

`links`, `alternates` and `sequence` come any time after `image`, as soon as each is known. `load sharp` comes again after more tiles were loaded, because the view turned or HD came on. A move that fails or is overtaken ends with `navigate cancel`, and the old image stays.

A listener may call any method, also `destroy()`.
