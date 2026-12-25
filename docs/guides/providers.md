# Providers

A provider tells the viewer which images exist and where their files are. The viewer draws, moves and links; it knows nothing about servers. Without the option `provider` you get `mapilio()`, the public Mapilio imagery.

```js
import { Viewer } from '@mapilio/viewer';
import { stac } from '@mapilio/viewer/providers';

const viewer = new Viewer({
  container: 'viewer',
  provider: stac({ url: 'https://panoramax.openstreetmap.fr/api', attribution: 'Panoramax' }),
  target: { lngLat: [2.3522, 48.8566], radius: 100 },
});
```

| Provider | For | Links between images | Detections | Coverage for a map |
| --- | --- | --- | --- | --- |
| `mapilio(options?)` | The public Mapilio imagery | Worked out in the browser | No | Yes |
| `stac(options)` | Panoramax and servers like it | From the server for next and previous, otherwise worked out | No | No |
| `staticProvider(options)` | Images of your own, from a list | From the list or worked out | No | No |
| `mapilioApi(options)` | The coming Mapilio API | From the server | Yes | With `graphTiles` |

All four come from `@mapilio/viewer/providers`. There is no public server for `mapilioApi` yet.

With script tags, `mapilio-viewer.min.js` holds `mapilio` and `staticProvider`. `stac` and `mapilioApi` are in `mapilio-viewer-providers.min.js`.

## Options they share

| Option | Default | Meaning |
| --- | --- | --- |
| `attribution` | `'Mapilio'` for `mapilio()` and `mapilioApi()`, otherwise empty | Text of the line in the corner. An image that states its own wins |
| `credentials` | `'omit'` for `mapilio()` and `mapilioApi()`, `'same-origin'` for the others | Whether cookies go along with requests |
| `transformRequest` | | Called with each URL and its kind before the request goes out: `'image'`, `'tile'` for map tiles, `'data'` for the rest. Return another URL, or `{ url, credentials, headers }` |

A header of your own costs an extra request per URL on another origin, because the browser asks for permission first. Prefer a parameter in the URL.

## mapilio

```js
import { Viewer } from '@mapilio/viewer';
import { mapilio } from '@mapilio/viewer/providers';

const viewer = new Viewer({
  container: 'viewer',
  provider: mapilio({ reportUrl: 'https://www.example.org/report?image={id}' }),
  image: '7490662',
});
```

It needs no key. `reportUrl` switches on the report control and opens your page with the id filled in.

`tileUrl`, `wfsUrl`, `imageHost` and `legacyApiUrl` name the servers. Set them if you put a cache in front. The provider states no licence with the images. [Using it in production](../production.md#the-pictures) says where the terms are.

## stac, for Panoramax

`stac` reads a STAC API with street-level collections, which is what a Panoramax instance offers at `/api`. It uses the field of view, the direction, the tiles, the licence and the name of the photographer that the server states.

| Option | Meaning |
| --- | --- |
| `url` | The landing page of the API. Required |
| `collections` | Ids of the sequences to look in. Default: all |

The landing page has to state `stac_version` 1.x and link a search by GET. Anything else ends in `provider_error`.

Image ids are those of the server, usually UUIDs. The provider is tested against a stand-in built after the published API, so an instance with unusual settings may behave differently. Please [open an issue](https://github.com/mapilio/Viewer-SDK/issues) if one does.

## How hard a server is hit

You do not have to throttle anything yourself. All viewers on a page share one queue per image host.

| What | Limit |
| --- | --- |
| Images at once from one host | Starts at 2 and rises to 6 while answers come fast. Falls after a timeout, a 429 or a 5xx |
| Images at once from the Mapilio image host | 3 at most |
| A route that fails 4 times in 20 s | Left alone for 30 s. The viewer uses the fallback of the image if it has one, and emits `image_route_degraded`. An image that somebody waits for, and that no other route can give, may try it once after 5 s. Images that are loaded ahead do not count, and playback does without the fallback |
| A tile that could not be had | Asked for again after 2 s and once more after 30 s. After a 429 there is only the second wait. After the second failure the viewer cuts it out of the fallback of the image if it has one, but not on small devices or slow connections. A tile that does not exist is not asked for again |
| A data request | Given up after 10 s |
| Links, other dates and sequence of the current image, when they could not be had | Asked for again after 5 s, then after twice as long each time, up to a minute, but not while the page is hidden. At once when the browser is online again or somebody takes a step |
| Images loaded ahead | The next one and the one you face. During playback those of the next 2.5 seconds, three to eight, up to three at a time. None on a metered connection or on 2G, and with `prefetch: false` only the next one during playback |

A `source` can ask for less with `maxConcurrent`. `throttled: true` goes further: after a burst of eight, the host gets between one and four new requests a second. The faster it answers, the more it gets: four at 0.4 s to the first byte, two at 0.8 s. Each page counts for itself, but the three at once are shared by all tabs of the browser. It is meant for hosts that cut every image on request.

## Your own provider

If your images sit behind an API, write a provider. Two methods are enough: `getImage` for one image and `getNear` for all images around a place. The viewer works out the links from what `getNear` returns.

```ts
import { Viewer, ViewerError } from '@mapilio/viewer';
import type { ImageryProvider, LngLat, RequestOptions } from '@mapilio/viewer';

interface Photo {
  id: number;
  lng: number;
  lat: number;
  heading: number | null;
  taken: string;
  drive: string;
  file: string;
}

async function get<T>(path: string, { signal }: RequestOptions = {}): Promise<T> {
  const response = await fetch(path, { signal });
  if (response.status === 404) throw new ViewerError('image_not_found');
  if (!response.ok) throw new Error(`The archive answered ${response.status}`);
  return response.json();
}

const archive: ImageryProvider = {
  name: 'archive',
  attribution: '© City archive',
  capabilities: {
    links: 'client',
    alternates: 'client',
    nearest: false,
    sequences: false,
    detections: false,
    coverage: false,
    poseQuality: false,
    imageTiles: false,
    report: false,
    blur: false,
    batchSize: 1,
    maxRadius: 200,
    headingSemantics: 'image',
  },

  async getImage(id, options) {
    const photo = await get<Photo>(`/archive/photos/${encodeURIComponent(id)}`, options);
    return {
      id: String(photo.id),
      lngLat: [photo.lng, photo.lat],
      capturedAt: photo.taken,
      capturedAtBasis: 'utc',
      url: photo.file,
      projection: 'equirectangular',
      sequence: { id: photo.drive },
      pose: {
        bearing: photo.heading,
        bearingSource: photo.heading === null ? 'none' : 'direct',
        travelBearing: null,
        mountOffset: 0,
        pitch: 0,
        roll: 0,
        cameraHeight: 2,
        cameraHeightSource: 'assumed',
        hiddenBelow: 0,
        hiddenBelowSource: 'assumed',
        grade: null,
      },
    };
  },

  async getNear([lng, lat]: LngLat, radius, options) {
    const photos = await get<Photo[]>(`/archive/photos?lng=${lng}&lat=${lat}&radius=${radius}`, options);
    return photos.map((photo) => ({
      id: String(photo.id),
      lngLat: [photo.lng, photo.lat] as LngLat,
      sequenceId: photo.drive,
      capturedAt: photo.taken,
      projection: 'equirectangular' as const,
      heading: photo.heading,
    }));
  },
};

const viewer = new Viewer({ container: 'viewer', provider: archive, image: '1' });
```

What to know when you write one:

- Ids are strings, also where your API counts in numbers.
- `getNear` returns every image inside the circle, without paging. The viewer never asks for more than `maxRadius` metres; for larger areas it asks several times.
- `heading` and `bearing` are the direction of the picture's centre. If your API stores the direction of travel instead, set `headingSemantics: 'travel'` and return `bearing: null` with `travelBearing` filled in.
- The pose without a `bearing` is filled in from the track when the image is in a sequence.
- Pass `signal` on to `fetch`. The viewer gives up requests that nobody waits for any more.
- `url` is enough for one file. For several sizes or tiles return a `source`, as described in [Your own images](your-own-images.md#large-images).

The rest is optional. Each method adds a feature:

| Method | Adds |
| --- | --- |
| `getSequence` | The place in the sequence, the slider, and `target: { sequenceId }` |
| `getImages` | Loading ahead in one request. Set `batchSize` to the most ids it takes |
| `findNearest` | One small request for "the image near this place" in place of `getNear` |
| `getLinks` | Links of your own. Set `links: 'server'` |
| `getDetections` | Objects found in the picture. Set `detections: true`. See [Overlays](overlays-and-detections.md#detections) |
| `coverage` | Lines and dots on the map. See [Map](map.md) |
| `requestBlur` | Requests to blur a face or a number plate. Set `blur: true`. See [Faces and plates](interface-and-theming.md#faces-and-plates) |
| `reportUrl`, `permalink` | Links to your own pages |
| `destroy` | Your cleaning up |

## One provider, several viewers

Pass the same object to both. They then share the links and what is known about the images:

```js
import { Viewer } from '@mapilio/viewer';
import { mapilio } from '@mapilio/viewer/providers';

const provider = mapilio();

const left = new Viewer({ container: 'left', provider, image: '7490662' });
const right = new Viewer({ container: 'right', provider, image: '7490663' });
```

A provider of your own needs one step more. The viewer wraps it to work out links, and each viewer would wrap it anew and load the surroundings again. Wrap it yourself, once: `const provider = withClientGraph(archive)`. The function comes from `@mapilio/viewer/providers`.

`viewer.destroy()` leaves a provider that you passed in alone. Call `provider.destroy()` when the last viewer is gone.

## Errors

Throw a `ViewerError` with a code if you know what went wrong. Any other error becomes `provider_error`, with yours as its `cause`.

```js
import { Viewer, isViewerError } from '@mapilio/viewer';

const viewer = new Viewer({ container: 'viewer', image: '7490662' });

viewer.on('error', (error) => {
  console.warn(error.code, error.status, error.fatal);
});

try {
  await viewer.moveTo({ lngLat: [0, 0], radius: 50 });
} catch (error) {
  if (isViewerError(error) && error.code === 'no_image_near') console.log('No image here');
}
```

| Code | Meaning |
| --- | --- |
| `image_not_found` | The provider has no image with this id |
| `no_image_near` | Nothing within the radius of a coordinate |
| `provider_error` | The server answered with an error or with something unreadable. `status` has the number |
| `rate_limited` | The server answered 429 |
| `timeout`, `network` | No answer in time, or no connection |
| `image_unavailable`, `image_timeout`, `image_decode_failed` | The data is there, the picture is not |
| `image_route_degraded` | Images come from the fallback for a while |

`fatal` is `true` when an image that was asked for cannot be shown. A search that finds nothing, `no_image_near`, is not fatal. Either way the image that was open before stays on screen.
