# Your own images

`staticProvider` shows images from your own server. You give it a list that says where each image was taken. Arrows, dates and playback come from that list, and no other service is asked.

The samples on this page need an element to draw into:

```html
<div id="viewer" style="height: 480px"></div>
```

## One image

```js
import { Viewer } from '@mapilio/viewer';
import { staticProvider } from '@mapilio/viewer/providers';

const viewer = new Viewer({
  container: 'viewer',
  provider: staticProvider({
    items: [{ id: 'gate', lngLat: [13.4, 52.5], url: '/photos/gate.jpg' }],
    attribution: '© City archive',
  }),
  image: 'gate',
});
```

`id`, `lngLat` and `url` are required. An entry that lacks one of them, or has one that cannot be used, is left out without an error.

A file that is twice as wide as high and at least 4000 px wide is taken for a full panorama. For a smaller panorama say `projection: 'equirectangular'`.

`attribution` is the text in the corner of the picture. An item can carry its own, together with a `license` of `{ id, name, url }`.

## A street

Images that belong to one drive or walk share a `sequenceId`. Their order is the order of the list.

```js
import { Viewer } from '@mapilio/viewer';
import { staticProvider } from '@mapilio/viewer/providers';

const drive = { sequenceId: 'mill-street', capturedAt: '2026-05-04T10:12:00Z', width: 8192, height: 4096 };

const viewer = new Viewer({
  container: 'viewer',
  provider: staticProvider({
    items: [
      { id: 'a1', lngLat: [13.4, 52.5], url: '/photos/a1.jpg', bearing: 90, ...drive },
      { id: 'a2', lngLat: [13.4001, 52.5], url: '/photos/a2.jpg', bearing: 90, ...drive },
      { id: 'a3', lngLat: [13.4002, 52.5], url: '/photos/a3.jpg', bearing: 90, ...drive },
    ],
  }),
  image: 'a1',
});
```

`bearing` is the direction the centre of the picture looks to, in degrees clockwise from true north. For a panorama that is the column in the middle of the file, not the direction of travel.

| Field | What it does | Without it |
| --- | --- | --- |
| `bearing` | Places arrows, compass and map cone | See [when the direction is unknown](#when-the-direction-is-unknown) |
| `sequenceId` | Gives next, previous and playback, and a direction to images without a `bearing` | No next, previous or playback. With a `bearing`, arrows still lead to the images near it |
| `frame` | Orders a sequence, if every item of the list has one | The order of the list counts |
| `capturedAt` | Shows the date and offers other days at the same place | No date, no other days |
| `width`, `height` | Tells panoramas and flat photos apart before a file is loaded | Known only once the image is open. Until then links and dates take it for a flat photo |
| `previewUrl` | A small file that is shown until the large one is there | The view stays empty until then |
| `cameraHeight` | Metres above the ground. Places the arrows on the road | 2 m for a panorama, 1.3 m for a flat photo |
| `pitch`, `roll` | Tilt of the camera in degrees, to level the horizon. Counts only with the `grade` `'A'` or `'B'`; otherwise use [a pose correction](#correcting-a-pose) | The camera counts as level |
| `grade` | How good the `bearing` is, from `'A'`, measured, to `'D'`, a guess | The `bearing` counts as [`'approximate'`](#when-the-direction-is-unknown) |
| `description` | Text alternative for screen readers | A sentence made of place, date and direction |

Write `capturedAt` with a `Z` or an offset if you know the time zone. The day of a picture is taken from the text as it stands.

## The list as a file

`items` can also be the URL of a JSON file: an array like the one above, or a GeoJSON `FeatureCollection` of points with the other fields as `properties`. It is fetched once, when the viewer needs it.

```js
import { Viewer } from '@mapilio/viewer';
import { staticProvider } from '@mapilio/viewer/providers';

const viewer = new Viewer({
  container: 'viewer',
  provider: staticProvider({ items: '/photos.json' }),
  target: { lngLat: [13.4001, 52.5], radius: 30 },
});
```

`target` opens an image near a place, so the page does not have to know an id. Within the radius a panorama comes before a flat photo and a new image before an old one; `prefer: 'nearest'` takes the nearest.

Cameras with a GPS write most of what the list needs into each file. [ExifTool](https://exiftool.org) reads it:

```sh
exiftool -json -n -Composite:GPSLongitude -Composite:GPSLatitude -PoseHeadingDegrees -DateTimeOriginal \
  -ImageWidth -ImageHeight -FileName photos > exif.json
```

This script turns the answer into the list. It takes the whole folder for one sequence. For several drives run it once for each, with a `sequenceId` of its own, and join the lists:

```js
// make-list.mjs
import { readFile, writeFile } from 'node:fs/promises';

const photos = JSON.parse(await readFile('exif.json', 'utf8'));

const items = photos
  .filter((photo) => photo.GPSLongitude !== undefined && photo.DateTimeOriginal)
  .sort((a, b) => a.DateTimeOriginal.localeCompare(b.DateTimeOriginal))
  .map((photo) => ({
    id: photo.FileName.replace(/\.\w+$/, ''),
    lngLat: [photo.GPSLongitude, photo.GPSLatitude],
    url: `/photos/${encodeURIComponent(photo.FileName)}`,
    width: photo.ImageWidth,
    height: photo.ImageHeight,
    bearing: photo.PoseHeadingDegrees,
    // '2026:05:04 10:12:00' becomes '2026-05-04T10:12:00'
    capturedAt: photo.DateTimeOriginal.replace(/^(\d+):(\d+):(\d+) /, '$1-$2-$3T'),
    sequenceId: 'mill-street',
  }));

await writeFile('photos.json', JSON.stringify(items));
console.log(`${items.length} of ${photos.length} photos have a place and a time`);
```

Many cameras write no `PoseHeadingDegrees`. The field is then missing from the item, which is better than a zero: a zero means north.

## Links

With the default, `links: 'auto'`, the viewer works out which images you can go to: the neighbours in the sequence, sequences that carry on where one ends, and crossing streets. It needs the positions, and for each image a `sequenceId`, a `bearing` or both. For crossing streets a pass needs three images or more near the junction.

If you know better, say so per item. The bearing and the distance are worked out from the positions:

```js
import { Viewer } from '@mapilio/viewer';
import { staticProvider } from '@mapilio/viewer/providers';

const viewer = new Viewer({
  container: 'viewer',
  provider: staticProvider({
    items: [
      { id: 'hall', lngLat: [13.4, 52.5], url: '/photos/hall.jpg', bearing: 0, links: [{ imageId: 'yard' }] },
      { id: 'yard', lngLat: [13.4001, 52.5], url: '/photos/yard.jpg', bearing: 0, links: [{ imageId: 'hall' }] },
    ],
  }),
  image: 'hall',
});
```

| `links` | Items with their own links | All other items |
| --- | --- | --- |
| `'auto'` | Use them | Links are worked out |
| `'items'` | Use them | No links |
| `'none'` | No links | No links |

## Flat photos

```js
import { Viewer } from '@mapilio/viewer';
import { staticProvider } from '@mapilio/viewer/providers';

const viewer = new Viewer({
  container: 'viewer',
  provider: staticProvider({
    items: [{ id: 'front', lngLat: [13.4, 52.5], url: '/photos/front.jpg', width: 4000, height: 3000, bearing: 40, hfov: 67 }],
  }),
  image: 'front',
});
```

`hfov` is the horizontal field of view of the photo in degrees. The viewer trusts a value that you give, and then a press on the road finds the image near that spot. Without one it assumes 70°, and it makes no statement about places on the ground.

From the focal length in 35 mm terms, for a photo in landscape format:

```js
const hfov = (focalLength35) => (2 * Math.atan(36 / 2 / focalLength35) * 180) / Math.PI;

console.log(hfov(27).toFixed(1)); // 67.4
```

This is right for a picture in the shape 3:2. Other shapes are off by a few degrees, because makers convert along the diagonal.

## When the direction is unknown

The viewer sorts each image into a tier by how well its direction is known. Read it with `viewer.getImage().pose.tier`.

| Tier | Your item has |
| --- | --- |
| `'exact'` | A `bearing` with the `grade` `'A'` or `'B'` |
| `'approximate'` | A `bearing` without a grade or with a `'C'`, or a [correction](#correcting-a-pose) |
| `'assumed'` | No `bearing`, but a `sequenceId`: it is taken to face the way the camera moved. Or a `bearing` with a `'D'` |
| `'none'` | Neither |

[Concepts](../concepts.md#tiers-how-well-a-direction-is-known) lists what works at each tier. Overlays at coordinates show only at `'exact'` unless you set their `minPoseTier`, and at `'none'` there are no arrows and no compass.

A wrong bearing is worse than none. If your camera's compass is unreliable, leave `bearing` out and let the sequence decide.

## Correcting a pose

If a camera was mounted sideways on the car, every picture of that drive is off by the same angle. Correct the sequence and leave the data alone:

```js
import { Viewer } from '@mapilio/viewer';
import { staticProvider } from '@mapilio/viewer/providers';

const viewer = new Viewer({
  container: 'viewer',
  provider: staticProvider({ items: '/photos.json' }),
  target: { sequenceId: 'mill-street' },
  poseCorrections: [{ sequenceId: 'mill-street', mountOffset: 90, cameraHeight: 2.4 }],
});
```

`mountOffset` is the angle from the centre of the picture to the road ahead, clockwise. Here the road ahead appears a quarter turn to the right of the centre.

| Field | Meaning |
| --- | --- |
| `sequenceId` or `imageId` | What the correction is for. An entry for an image wins over one for its sequence, field by field |
| `mountOffset` | For a camera that turns with the car |
| `bearing` | For a camera that keeps its compass direction. Wins over `mountOffset` |
| `cameraHeight` | Metres above the ground |
| `hiddenBelow` | Degrees below the horizon from which the roof or the tripod hides the ground |
| `pitch`, `roll` | Tilt of the camera, to level the horizon |
| `hfov` | Field of view of a flat photo |

`viewer.setPoseCorrection(correction)` does the same later and redraws the open image at once, which is what a calibration page needs. `removePoseCorrection({ sequenceId })` takes it back.

## Large images

One file per image is enough to start with. A panorama of 8192 × 4096 px is downloaded whole, shown at 2048 × 1024 and cut into tiles in the browser where the view needs more. The cost is the download: the visitor pays for the whole file at every step.

Several sizes of the same picture avoid that. Describe them with `source` in place of `url`:

```js
import { Viewer } from '@mapilio/viewer';
import { staticProvider } from '@mapilio/viewer/providers';

const viewer = new Viewer({
  container: 'viewer',
  provider: staticProvider({
    items: [
      {
        id: 'gate',
        lngLat: [13.4, 52.5],
        bearing: 90,
        source: {
          key: 'gate-1',
          width: 8192,
          height: 4096,
          levels: [
            { url: '/sizes/gate-2048.jpg', width: 2048, height: 1024 },
            { url: '/sizes/gate-8192.jpg', width: 8192, height: 4096 },
          ],
        },
      },
    ],
  }),
  image: 'gate',
});
```

The first level is the base. While somebody walks on, only the base loads; the larger file follows once they stand still. Give levels in ascending order, each two, four or eight times as wide as the one before. `key` names the pixels in the cache, so change it when you replace a file.

Tiles go one step further: only the part in view is loaded.

```js
import { Viewer } from '@mapilio/viewer';
import { staticProvider } from '@mapilio/viewer/providers';

const url = '/tiles/gate/{z}/{col}_{row}.jpg';
const grid = { url, tileWidth: 512, tileHeight: 512 };

const viewer = new Viewer({
  container: 'viewer',
  provider: staticProvider({
    items: [
      {
        id: 'gate',
        lngLat: [13.4, 52.5],
        bearing: 90,
        source: {
          key: 'gate-1',
          width: 8192,
          height: 4096,
          levels: [
            { url: '/tiles/gate/0/0_0.jpg', width: 2048, height: 1024 },
            { ...grid, width: 4096, height: 2048 },
            { ...grid, width: 8192, height: 4096 },
          ],
        },
      },
    ],
  }),
  image: 'gate',
});
```

This script writes those files with [Pillow](https://python-pillow.org) 9.1 or later:

```python
# make-tiles.py photo.jpg tiles/gate
import sys
from pathlib import Path
from PIL import Image

TILE = 512
photo = Image.open(sys.argv[1]).convert("RGB")
out = Path(sys.argv[2])

for z, width in enumerate([2048, 4096, 8192]):
    size = (width, width // 2)
    level = photo if photo.size == size else photo.resize(size, Image.Resampling.LANCZOS)
    cell = width if z == 0 else TILE
    (out / str(z)).mkdir(parents=True, exist_ok=True)
    for top in range(0, size[1], cell):
        for left in range(0, size[0], cell):
            box = (left, top, min(left + cell, size[0]), min(top + cell, size[1]))
            level.crop(box).save(out / str(z) / f"{left // cell}_{top // cell}.jpg", quality=85)
```

The rules for a `source`:

- With tiles, the first level is one file of at most 2048 px on its longer side.
- Each tiled level is two, four or eight times as wide as the one before, give or take a pixel. Halve the width, round up and keep the tile size.
- Tiles in the last column and row may be smaller.
- `{z}` is the place of the level in `levels`. `{col}` and `{row}` count from 0 at the top left. For servers that cut on request there are also `{x0}`, `{y0}`, `{x1}` and `{y1}`, the box in pixels of the full image, and `{w}` and `{h}`, its size at the level. If such a server cuts any box, add `anyRect: true` to the level and name the box by its corner, `{x0}` and `{y0}`. Tiles side by side then come in one request.

An image whose `source` breaks a rule is not shown. The event `error` has the code `image_unavailable` and the message `Invalid source`. [Performance](../performance.md) says what a good tile size is.

## A file from the visitor

A photo does not have to be on a server. An address from `URL.createObjectURL()` works like any other, so visitors can look at a panorama from their own disk before they upload it, or without ever doing so:

```html
<input id="file" type="file" accept="image/*">
<div id="viewer" style="height: 480px"></div>

<script type="module">
  import { Viewer } from '@mapilio/viewer';
  import { staticProvider } from '@mapilio/viewer/providers';

  let viewer;
  let url;

  document.getElementById('file').onchange = ({ target }) => {
    viewer?.destroy();
    if (url) URL.revokeObjectURL(url);
    url = URL.createObjectURL(target.files[0]);
    viewer = new Viewer({
      container: 'viewer',
      provider: staticProvider({ items: [{ id: 'own', lngLat: [0, 0], url }] }),
      image: 'own',
      controls: { step: false, play: false, share: false },
    });
  };
</script>
```

The file stays on the device. It has no `bearing` and no sequence, so there are no arrows and no compass, and nothing to share or to step to. If your page sends a Content-Security-Policy, add `blob:` to `connect-src`. `data:` addresses work the same way, and need `data:` there.

## Hosting and CORS

The viewer reads images with `fetch` and hands them to WebGL. If they lie on another origin than your page, that host has to allow it with a header on every image:

```http
Access-Control-Allow-Origin: https://www.example.org
```

`*` works too, as long as no cookies are involved. Without the header the browser keeps the picture from the page. The viewer then sends an `error` event with the code `network`, and the console of the browser names the missing header.

For images behind a login pass `credentials: 'include'` to `staticProvider`. The host must then name your origin in the header and also send `Access-Control-Allow-Credentials: true`. For signed URLs use `transformRequest`, which sees every request before it goes out:

```js
import { Viewer } from '@mapilio/viewer';
import { staticProvider } from '@mapilio/viewer/providers';

const viewer = new Viewer({
  container: 'viewer',
  provider: staticProvider({
    items: '/photos.json',
    transformRequest: (url, kind) => (kind === 'image' ? `${url}?token=abc` : undefined),
  }),
  target: { sequenceId: 'mill-street' },
});
```

Give a file the same signed URL for some minutes, for example by rounding up the time at which it expires. The viewer loads files ahead and keeps them by the URL that `transformRequest` returned, so one that differs on each call is loaded twice or more.

Serve images with a long `Cache-Control`. The viewer keeps only the files it used last in memory, and a second visit depends on the browser cache.

Next: [Navigation](navigation.md) for what a press and the keys do, or [Providers](providers.md) if your images already sit behind an API.
