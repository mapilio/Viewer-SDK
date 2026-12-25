# Getting started

This page takes you from an empty folder to a page with a street on it, and then through the first things people change.

The package is at version 0.1.0 and not on npm yet. Step 1 builds it from the repository. Once it is published, `npm install @mapilio/viewer` or a script tag from a CDN takes the place of that step.

## A page in five steps

### 1. Build the viewer

You need Git and Node 24.

```sh
git clone https://github.com/mapilio/Viewer-SDK.git
cd Viewer-SDK
npm ci
npm run build
```

### 2. Make a folder for your page

It sits next to the repository and gets a copy of the script.

```sh
mkdir ../street
cp dist/mapilio-viewer.min.js ../street/
cd ../street
```

### 3. Write the page

Save this as `index.html` in that folder.

```html
<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <title>A street</title>
    <style>
      #street { height: 480px }
    </style>
  </head>
  <body>
    <div id="street"></div>
    <script src="mapilio-viewer.min.js"></script>
    <script src="street.js"></script>
  </body>
</html>
```

### 4. Create the viewer

Save this as `street.js`.

```js
const viewer = new mapilio.Viewer({ container: 'street', image: 7490662 });
```

### 5. Serve the folder and open it

Any static web server will do, this one for example:

```sh
python3 -m http.server 8000
```

Open `http://localhost:8000`. Drag to look around. Press an arrow, or the road itself, to move on.

![A street between brick buildings, with a white arrow lying on the road ahead, previous, play and next buttons at the bottom left, a compass and zoom buttons at the bottom right, the source and date of the photo at the top left, and buttons for HD, more and full screen at the top right](images/viewer.jpg)

If you see nothing, look in the console and then in [Troubleshooting](troubleshooting.md).

## With npm and a bundler

`npm pack` in the repository writes the archive that npm will have later. Install it in your project:

```sh
npm install ../Viewer-SDK/mapilio-viewer-0.1.0.tgz
```

From then on the imports are those of the published package.

```js
import { Viewer } from '@mapilio/viewer';

const viewer = new Viewer({ container: 'street', image: 7490662 });
```

The rest of this page uses this form. With the script tag, take the same names from `mapilio`: `mapilio.Viewer`, `mapilio.staticProvider`.

## Choose where it starts

`image` takes an id. `target` also takes a place, or a photo of a sequence. Use one of the two.

```js
import { Viewer } from '@mapilio/viewer';

const viewer = new Viewer({
  container: 'street',
  target: { lngLat: [13.4, 52.5], radius: 100 },
});

viewer.on('error', (error) => {
  if (error.code === 'no_image_near') console.log('No photo within 100 m');
});
```

| Target | Starts at |
| --- | --- |
| `7490662` or `'7490662'` | That image |
| `{ lngLat: [lng, lat], radius: 100 }` | The best image within so many metres; 50 when you leave `radius` out |
| `{ sequenceId, position: 0 }` | That photo of a sequence, counted from 0 |

Longitude comes first, as in GeoJSON.

`view` sets the direction: `view: { bearing: 90, pitch: 0, fov: 80 }` looks east. Without it a panorama opens in the direction of travel, and a flat photo opens with nearly all of it in view, on a phone held upright with [a little more than half](guides/interface-and-theming.md#flat-photos-in-the-frame).

To move later, call `moveTo()` with any of these targets.

```js
import { Viewer } from '@mapilio/viewer';

const viewer = new Viewer({ container: 'street', image: 7490662 });

const image = await viewer.moveTo(7490663);
console.log(image.id, image.capturedAt);
```

## Change what people see

Options go into the constructor. Most of them can change later through `setOptions()`.

```js
import { Viewer } from '@mapilio/viewer';

const viewer = new Viewer({
  container: 'street',
  image: 7490662,
  theme: 'dark',
  controls: { share: false, compass: false },
});

viewer.setOptions({ theme: 'light', units: 'imperial' });
```

| Option | What it does |
| --- | --- |
| `ui` | `'full'` is the default. `'minimal'` leaves the attribution, messages and step buttons. `'none'` leaves the picture and the arrows, and your page has to show the attribution |
| `controls` | Switches single controls on or off |
| `theme` | `'auto'`, `'light'` or `'dark'` |
| `locale` | The language, for example `'tr'`. [Languages](guides/languages.md) says how to load one |
| `linkMarkers` | `'road'` lays the arrows on the road, `'pad'` puts them at the bottom, `'none'` hides them |
| `clickToGo` | `false` turns off moving by a press on the picture |
| `start` | `'auto'` waits until the viewer is near the visible part of the page. `'poster'` waits for a press |

`container`, `image`, `target`, `view` and `start` are read once, in the constructor. [Viewer](reference/viewer.md) lists all options.

## Listen to it

`on()` returns a function that ends the subscription.

```js
import { Viewer } from '@mapilio/viewer';

const viewer = new Viewer({ container: 'street', image: 7490662 });

viewer.on('image', ({ image }) => {
  document.title = `Photo ${image.id}`;
});

const stop = viewer.on('view', ({ bearing, moving, imageId }) => {
  if (imageId && !moving) console.log(`Looking to ${Math.round(bearing)}°`);
});

viewer.on('error', (error) => {
  console.log(error.code, error.message);
});

document.querySelector('#quiet').addEventListener('click', stop);
```

The first `view` comes before there is an image, with `imageId: null`. The last line expects a button with the id `quiet` on your page.

The interface shows a message and a button to try again when an image fails. The `error` event is for your own log, or for a page that has `ui: 'none'`. [Errors](reference/errors.md) has the codes.

## Take it down again

```js
viewer.destroy();
```

This ends requests, removes listeners and what the viewer put into the container, and gives the WebGL context back. The container stays. Call it when a single-page app leaves the page; the React component and the custom element do it themselves.

## Next

- [Concepts](concepts.md) explains sequences, links and directions.
- [Your own images](guides/your-own-images.md) replaces the Mapilio images with yours.
- [Navigation](guides/navigation.md) covers arrows, keys and moving from code.
- [Using it in production](production.md) says what to know before you go live.
