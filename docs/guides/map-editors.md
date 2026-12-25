# Map editors

Editors such as iD show a street photo in a small frame next to the map. They bring their own list of photos, their own buttons and their own attribution. For that there is `CoreViewer`: the canvas, turning and zooming, and no interface around it.

```html
<div id="photo" style="width: 330px; height: 250px"></div>
```

```js
import { CoreViewer, isViewerError, mapilioSource } from '@mapilio/viewer/core';

const viewer = new CoreViewer({
  container: 'photo',
  keyboard: false,
  minFov: 20,
  quality: 'low',
  label: 'Street photo',
});

/** `photo`: the properties of a point from the Mapilio tiles. */
export async function show(photo, lngLat) {
  const [width, height] = photo.resolution.split('x').map(Number);
  const source = mapilioSource({ hash: photo.uploaded_hash, filename: photo.filename, width, height });

  // Only a value above 0 is a heading.
  const bearing = photo.heading > 0 ? photo.heading : undefined;
  try {
    await viewer.show({ id: photo.id, source, bearing, hfov: photo.fov || undefined, lngLat }, { keepView: true, transition: 'cut' });
  } catch (error) {
    if (!isViewerError(error) || error.code !== 'superseded') throw error;
  }
}
```

`show()` takes any image, not only those of Mapilio: `{ url, projection, bearing }` is enough. The last call wins. Whoever clicks quickly through ten photos sees the tenth, and the promises of the others reject with `superseded`.

`keyboard: false` keeps the arrow keys for the editor. If you want the viewer to have them while it has the focus, leave the option out.

## Keeping the direction

`keepView: true` keeps looking east when the next photo is opened, provided that the direction of both is known. The core starts each photo at its centre by default, unlike `Viewer`.

Leave `bearing` out when you do not know it. The view then stays at the same place in the picture, and the viewer makes no claim about north.

## The cone on the map

The `view` event comes at most once per frame, while the photo is turned and when a new one is shown:

```js
import { CoreViewer } from '@mapilio/viewer/core';

const viewer = new CoreViewer({ container: 'photo', keyboard: false });
const cone = document.querySelector('#cone');

viewer.on('view', ({ bearing, hfov, bearingAccuracy }) => {
  cone.hidden = bearingAccuracy === 'none';
  cone.style.setProperty('--turn', `${bearing}deg`);
  cone.style.setProperty('--width', `${hfov}deg`);
});

viewer.show({ url: '/photos/a1.jpg', projection: 'equirectangular', bearing: 90 });
```

`bearing` is the true direction of the centre of the view and `hfov` its width. This element turns with them:

```html
<div id="photo" style="width: 330px; height: 250px"></div>
<div id="cone"></div>
<style>
  #cone {
    width: 80px;
    height: 80px;
    border-radius: 50%;
    background: conic-gradient(from calc(var(--turn) - var(--width) / 2), rgb(0 86 241 / 0.4) var(--width), transparent 0);
  }
</style>
```

`viewer.setView({ bearing: 180 })` works the other way, for an editor that lets people turn the cone on the map.

## Fewer requests

In a frame of 330 × 250 px the first level of an image is sharp until somebody zooms in. Only a panorama on a screen with two or more pixels to a CSS pixel needs tiles at once: one to three requests for a level view, up to eight for one that looks down. `quality: 'low'` leaves the tiles out, so each photo costs one request. Without it they are loaded while the [connection is good](../performance.md#slow-connections). For a box that switches between the two, call `viewer.setOptions({ quality: 'high' })`.

The full `Viewer` also asks for data about the surroundings. These options bring it down to one picture per photo:

```js
import { Viewer } from '@mapilio/viewer';

const viewer = new Viewer({
  container: 'photo',
  image: '7490662',
  ui: 'minimal',
  quality: 'low',
  prefetch: false,
  timeTravel: false,
});
```

`quality: 'low'` loads no tiles until the visitor turns HD on, for which `ui: 'minimal'` has no button, and `prefetch: false` loads nothing ahead. Up to 400 × 320 px the interface arranges itself for the small space:

![The full viewer in a frame of 330 by 250 pixels](../images/small.jpg)

## Your own arrows

The core knows nothing about sequences. You tell it where arrows go and what they mean:

```js
import { CoreViewer } from '@mapilio/viewer/core';

const viewer = new CoreViewer({ container: 'photo' });
await viewer.show({ url: '/photos/a1.jpg', projection: 'equirectangular', bearing: 90 });

viewer.setGroundMarkers([
  { id: 'a2', bearing: 90, label: 'Next photo' },
  { id: 'a0', bearing: 270, label: 'Previous photo', kind: 'prev' },
]);
viewer.on('groundmarkerclick', ({ marker }) => console.log('Go to', marker.id));
```

A marker without `distance` stands in a ring at the bottom of the view. With `distance` in metres it lies on the road at that place. `label` is the name for screen readers.

## The frame

- The canvas follows the size of its container by itself. Call `viewer.resize()` only if your editor scales the frame with a CSS transform.
- A hidden frame draws nothing. Ten seconds after it left the screen the viewer gives its WebGL context back and shows a still picture until it is needed again.
- Without WebGL 2 it shows the photo as a plain picture that cannot be turned. The `renderer` event says so with `state: 'static'`.
- `viewer.destroy()` removes everything it added to the page.

## Content security policy

The core runs under the same [strict policy](../privacy-and-security.md#content-security-policy) as the full viewer and needs fewer hosts. With images from Mapilio, `https://cdn.mapilio.com` in `connect-src` is enough, and in `img-src` for the plain picture without WebGL 2. The other hosts on that page are for `Viewer`, which looks images up by id and place.

## Size

The core is 41.2 kB<!-- size: core --> with gzip and the full viewer 93.8 kB<!-- size: index -->, measured on 25 December 2026 with `npm run size` for version 0.1.0. Neither needs a style sheet or another package.

Next: [Performance](../performance.md).
