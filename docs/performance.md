# Performance

The viewer shows a small file first and loads detail for the part in view. This page says in which order, how much it keeps, and how to measure it on your own page.

## What is loaded when

1. Creating a viewer costs no request. With `start: 'auto'`, the default, it waits until it is less than one screen away from being visible.
2. Then it asks the provider for the image and its surroundings.
3. The base of the image comes next, a file of at most 2048 px, and is shown at once.
4. If the view needs more detail than the base has and HD is on, the tiles in view follow. The image host of Mapilio cuts any rectangle, so several tiles come in one request there. A level view of a panorama needs one to three, one that looks down or an upright screen up to eight. A flat photo that is seen as a whole mostly needs none on a screen with one pixel to a CSS pixel, and up to four on a finer one.
5. The bases of the next image in the sequence and of the one you face come after the first two of these requests, and before the others.

On a step the tiles of the next image are requested while it is still on its way in, so that it is sharp soon after it has come. For somebody who runs from image to image they wait until a picture has been still for a moment. A host that cuts images on request gets at most three requests at a time, and tiles never take the last of them. It is kept for a base, so that a step does not wait for tiles. A host that answers so badly that it gets one request at a time is asked for no tiles ahead.

During playback the viewer loads the images that it will show in the next 2.5 seconds, at least three and at most eight. Only the nearest are decoded, one to three of them depending on the device. The others wait as compressed files, and there are fewer of them where the files are large. With `prefetch: false` it is one image. No tiles are loaded then.

Once it is under way, playback asks for at most one image every 160 ms, or every 250 ms where the host is [`throttled`](reference/images.md#imagesource), and for fewer where the images lie far apart. When images come late the time grows, up to 1.2 s, and more of them are left out. The speed over the ground stays the same until that is not enough either.

This is what `mapilio()` asked for, counted on 24 December 2026 in Chromium with a viewer of 960 × 540 px and the made-up town that the tests use:

| | First image: data | Images | One step on: data | Images |
| --- | --- | --- | --- | --- |
| Defaults | 8 | 3 bases, 2 for tiles | 0 | 1 base, 2 for tiles |
| `quality: 'low'` | 8 | 3 bases | 0 | 1 base |
| `quality: 'low'`, `prefetch: false` | 8 | 1 base | 0 | 1 base |

Six of the data requests are map tiles with the positions of images. They are kept, and asked for again only some streets further on. One is the whole sequence, so a step along it asks for no more data.

Visitors with the data saver on, or on a 2G connection, get no loading ahead.

## Slow connections

With `quality: 'auto'`, the default, tiles are loaded while the connection is good. It is not when

- the browser reports the data saver or a 2G connection, or
- the files of images come in at less than 120 KB a second, measured over the last few seconds of loading. From 200 KB a second on it is good again. Files from the browser cache do not count.

Until 100 KB have come in, the connection counts as good, unless the browser calls it 3G. After that the measured rate decides, because a fast line to a distant server is called 3G as well. All viewers of a page share what was measured. What is sharp already stays when HD goes off, and because the bases go on loading, the viewer finds out by itself when the connection has recovered. It tells the visitor with a short note, once for off and once for on; after that only the button shows it.

The HD button settles it by hand, and so does your page:

```js
import { Viewer } from '@mapilio/viewer';

const viewer = new Viewer({ container: 'viewer', image: '7490662' });

viewer.on('quality', ({ quality, hd }) => console.log(quality, hd ? 'HD' : 'SD'));
viewer.setOptions({ quality: 'high' });
```

`'high'` loads tiles over any connection, also with the data saver on. A change takes effect on the photo on screen. Tiles that were loaded stay in memory, so switching off and on again costs no request.

## Lazy start with a poster

`start: 'poster'` shows a flat preview with a start button. The full viewer begins when somebody presses it:

```js
import { Viewer } from '@mapilio/viewer';

const viewer = new Viewer({ container: 'viewer', image: '7490662', start: 'poster' });

document.querySelector('#look-around').addEventListener('click', () => viewer.start());
```

The button of the page is optional: `<button id="look-around">Look around</button>`. The provider is still asked once, to learn which picture to show. The provider has to know a preview: `mapilio()` does, and in a list of your own it is `previewUrl`. On a page with many viewers the previews take turns at the image host, like all other pictures.

To keep even the script away until then, import it on the press:

```js
const button = document.querySelector('#look-around');

button.addEventListener('click', async () => {
  const { Viewer } = await import('@mapilio/viewer');
  new Viewer({ container: 'viewer', image: '7490662', start: 'eager' });
}, { once: true });
```

## Image sizes and tiles

For images of your own, [Large images](guides/your-own-images.md#large-images) shows how to describe sizes and tiles. What pays off:

- A base of 2048 × 1024 px for every panorama. It is the picture people see first, and the only one during a walk or playback.
- Tiles of 512 px. A device keeps a fixed amount of tile memory, so larger tiles mean fewer of them, and less of the view is sharp.
- `anyRect: true` in a [level](reference/images.md#imagelevel) whose host cuts on request. Tiles side by side then come in one request.
- A long `Cache-Control`. The viewer keeps the files it used last in memory, up to the limit under [Memory](#memory), so a step back costs no request. A second visit depends on the browser cache.
- HTTP/2 or HTTP/3 on the image host. The viewer sends up to six requests at once and orders them by what is in view.

The `load` event tells you whether the view got all the detail there is: with `limited: true` HD was off, the host was slow, or the memory was not enough and the edges of the view stay at a coarser level.

## Memory

The viewer puts each device in one of three classes and stays within the limits of the class:

| | `low` | `mid` | `high` |
| --- | --- | --- | --- |
| Which devices | Phones, and anything that reports 4 GB of memory or less | Tablets and other touch devices | Everything else |
| Texture memory, tiles and bases | 46 MiB | 96 MiB | 171 MiB |
| Tiles of 512 px it can hold | 18 | 48 | 97 |
| Tiles of 1024 px | 4 | 12 | 24 |
| Largest canvas | 4 megapixels | 4 megapixels | 8.3 megapixels |
| Files kept, for the whole page | 24 MB | 48 MB | 96 MB |

These numbers are starting values. They were worked out, not measured on phones. If you have measurements, [open an issue](https://github.com/mapilio/Viewer-SDK/issues).

| Option | Use |
| --- | --- |
| `memoryBudget` | Texture memory in MiB, for a page that needs the GPU for other things as well |
| `maxPixelRatio` | Default 2. A value of 1 draws a quarter of the pixels on a dense screen |
| `quality: 'low'` | No tiles at all, and no memory set aside for them |
| `deviceClass` | Fixes the class, for a kiosk or a test |

Nothing is drawn while the picture stands still. If the GPU does not keep up while it moves, the viewer lowers the resolution in steps down to three eighths, and is sharp again once it stops.

## Several viewers on one page

Browsers allow a limited number of WebGL contexts per page. The viewers share them out among themselves, so you can put as many on a page as you like:

```js
import { Viewer } from '@mapilio/viewer';
import { mapilio } from '@mapilio/viewer/providers';

const provider = mapilio();

for (const image of ['7490662', '7490663', '4131938', '827519']) {
  const container = document.createElement('div');
  container.style.height = '300px';
  document.body.append(container);
  new Viewer({ container, provider, image, ui: 'minimal', prefetch: false });
}
```

- At most 8 viewers draw at the same time, 3 on touch devices. The others show their last picture.
- A viewer that has been out of sight for ten seconds gives its context back, and takes one again when it returns.
- Only the two viewers used last keep tiles, on small devices only one.
- Requests to an image host count for the whole page, not per viewer.

Share the provider as above, so that the surroundings are loaded once.

## What to measure

`load` and `navigate` tell you when the first picture is there, when it is sharp, and how long a step took:

```js
import { Viewer } from '@mapilio/viewer';

const start = performance.now();
const viewer = new Viewer({ container: 'viewer', image: '7490662', start: 'eager' });

viewer.on('load', ({ stage, imageId, complete, limited }) => {
  const ms = Math.round(performance.now() - start);
  console.log(stage, imageId, `${ms} ms`, complete ? '' : 'a tile is missing', limited ? 'memory full' : '');
});
viewer.on('navigate', ({ phase, cause }) => console.log(phase, cause, Math.round(performance.now() - start)));
```

| What | From | To |
| --- | --- | --- |
| First picture | `new Viewer()` | The first `load`, `'preview'` or `'base'` |
| Sharp picture | `new Viewer()` | `load` with `'sharp'` |
| One step | `navigate` with `'start'` | `navigate` with `'end'` |

Measure with the cache off and with a slowed network in the tools of your browser, and state both when you compare numbers. A headless browser on a server draws without a GPU, so its frame times say nothing about a visitor's device.

## Measuring a device

The repository has a page that measures a phone with the parts of the engine itself:

```sh
npm run device-page
```

This writes one HTML file, `dist/device/index.html`, with everything inside. Put it on any web server, open it on the device and leave it in front until the report appears. It lists the GPU and its limits, the class the viewer chose, frame times at each resolution, how many contexts the browser allows and the largest tile memory that worked.

Add `?quick=1` for a short run that shows whether everything works. If the browser closes the page because memory ran out, open it again: it goes on with the next step and notes where it ended.
