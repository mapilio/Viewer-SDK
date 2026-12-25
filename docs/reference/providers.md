# Providers

A provider tells the viewer which images exist, how they are linked and where their files are. The factories are in `@mapilio/viewer/providers`; the type `ImageryProvider` comes with every entry. [The guide](../guides/providers.md) helps you choose one or write your own.

```js
import { Viewer } from '@mapilio/viewer';
import { staticProvider } from '@mapilio/viewer/providers';

const viewer = new Viewer({
  container: 'viewer',
  provider: staticProvider({
    items: [{ id: 'gate', lngLat: [13.4, 52.5], url: '/photos/gate.jpg', projection: 'equirectangular' }],
  }),
  image: 'gate',
});
```

| Function | Returns a provider for |
|---|---|
| [`mapilio(options?)`](#mapilio) | The public Mapilio imagery. The default |
| [`staticProvider(options)`](#staticprovider) | Images of your own, from a list or a file |
| [`stac(options)`](#stac) | Panoramax, and other STAC servers with street-level collections |
| [`mapilioApi(options)`](#mapilioapi) | The coming Mapilio API |
| [`withClientGraph(provider)`](#withclientgraph) | The same images, with links added |

With script tags, `mapilio`, `staticProvider` and `withClientGraph` are in `mapilio-viewer.min.js`, `stac` and `mapilioApi` in `mapilio-viewer-providers.min.js`.

## Requests

All four factories take the options of `ProviderRequestOptions`:

| Option | Default | Meaning |
|---|---|---|
| `credentials` | `'omit'` for `mapilio` and `mapilioApi`, `'same-origin'` for the others | `'omit'`, `'same-origin'` or `'include'`. With `'include'` the server has to name your origin in `Access-Control-Allow-Origin` |
| `transformRequest` | | Called before each request with the URL and its `RequestKind` |

A `RequestKind` is `'image'` for files of images, `'tile'` for map tiles and `'data'` for everything else. A `TransformRequest` returns a URL, or `RequestParameters` with `url`, `credentials` and `headers`, or `undefined` to change nothing:

```js
import { Viewer } from '@mapilio/viewer';
import { staticProvider } from '@mapilio/viewer/providers';

const token = 'YOUR_TOKEN';

const viewer = new Viewer({
  container: 'viewer',
  provider: staticProvider({
    items: '/photos.json',
    transformRequest: (url, kind) => (kind === 'image' ? `${url}?token=${token}` : undefined),
  }),
  image: 'gate',
});
```

Files are kept by the URL that was returned, so it should stay the same for some minutes. Headers cost a second request for each URL on another origin. The still pictures without WebGL 2 and before `start()` cannot carry them.

The viewer has an option of the same name. It sees image requests only, after the one of the provider.

A data request gives up after 10 seconds and fails with `timeout`. A 429 is `rate_limited`, any other bad answer `provider_error`, no connection `network`.

## mapilio

Reads the public services of Mapilio. No key is needed.

| Option of `MapilioOptions` | Default | Meaning |
|---|---|---|
| `attribution` | `'Mapilio'` | Text of the attribution line |
| `reportUrl` | | Address of a report page with `{id}` in it, starting with `https:`. Shows the report control |
| `imageHost` | `'https://cdn.mapilio.com'` | Host of the image files |
| `tileUrl` | `'https://geo.mapilio.com/map/{x}/{y}/{z}'` | Vector tiles with the positions of images |
| `tileZoom` | `17` | Zoom of those tiles, 15 to 17 |
| `wfsUrl` | `'https://geo.mapilio.com/mapilio/ows'` | Service for single images and sequences |
| `legacyApiUrl` | `'https://end.mapilio.com'` | Asked for old links with `sequenceId` and `photoId`, and gets requests to blur a face or a number plate |

Set the addresses when you put a cache of your own in front. The viewer never has more than three image requests open at the default host.

The provider states no licence, see [the pictures](../production.md#the-pictures). `capturedAt` has no time zone, so `capturedAtBasis` is `'unknown'`.

`raw` of its images is a `MapilioRecord`:

| Member | Meaning |
|---|---|
| `id`, `sequence_uuid` | Image and sequence |
| `heading`, `fov` | As stored |
| `resolution` | `'8192x4096'` |
| `capture_time` | Date and time |
| `filename`, `uploaded_hash` | Name of the file on the image host, see [`mapilioSource()`](core.md#images-on-the-mapilio-host) |
| `created_by_id` | The contributor |
| `device_make`, `device_model` | The camera |

Other properties of the service are passed through under their own names.

## staticProvider

| Option of `StaticOptions` | Default | Meaning |
|---|---|---|
| `items` | Required | An array of items, a GeoJSON `FeatureCollection` of points with the members below as properties, or the URL of a JSON file with either |
| `links` | `'auto'` | `'auto'`: links of the items where they have some, worked out for the others. `'items'`: only those of the items. `'none'` |
| `attribution` | `''` | Text of the attribution line |

`StaticItem`:

| Member | Meaning |
|---|---|
| `id` | Required. A string or a number |
| `lngLat` | Required, except in GeoJSON |
| `url` or `source` | Required. One file, or an [`ImageSource`](images.md#imagesource) |
| `previewUrl` | A small file to show first |
| `projection`, `width`, `height`, `hfov` | See [Images](images.md#imagedescriptor). Without them the file itself decides |
| `bearing` | Direction of the centre of the picture |
| `cameraHeight` | Metres above the ground |
| `pitch`, `roll` | Tilt of the camera in degrees. Counts only with the `grade` `'A'` or `'B'`; otherwise use a [pose correction](viewer.md#pose-corrections) |
| `grade` | `'A'` to `'D'`: how good `bearing` is. `'A'` and `'B'` make the [pose](images.md#pose) `'exact'`. `'D'` makes it `'assumed'`. Ignored without a `bearing` |
| `capturedAt` | ISO 8601 |
| `sequenceId`, `frame` | The sequence, and the place in it. Without `frame` on every item the order of the list counts |
| `links` | `[{ imageId, kind }]`. `kind` can be left out |
| `attribution`, `license`, `description` | As in [`ImageNode`](images.md#imagenode) |

An item without an id, a place or a file is left out without an error. Addresses of images are relative to the page, also in a list that came from a URL.

[Your own images](../guides/your-own-images.md) shows lists, tiles and hosting. `GeoJsonObject` is any GeoJSON object, with `features` where it is a collection. A `GeoJsonFeature` has `id`, `geometry` and `properties`.

## stac

| Option of `StacOptions` | Default | Meaning |
|---|---|---|
| `url` | Required | Landing page of the API, such as `https://panoramax.openstreetmap.fr/api` |
| `collections` | All | Ids of the collections to search |
| `attribution` | `''` | Text of the attribution line |

The landing page has to state `stac_version` 1.x and link a search that answers GET. Anything else fails with `provider_error`. The provider reads tiles, lens, direction, licence and contributor where the server states them.

It has been tested against a stand-in that follows the published API, not yet against a live server.

## mapilioApi

| Option of `MapilioApiOptions` | Default | Meaning |
|---|---|---|
| `baseUrl` | Required | The provider appends `/imagery/…` |
| `key` | | Sent as `?key=` |
| `graphTiles` | `false` | The server has map tiles, so `coverage()` works |
| `attribution` | `'Mapilio'` | Text of the attribution line |

No public server speaks this API yet.

## withClientGraph

`withClientGraph(provider)` returns a provider with links and other days that are worked out in the browser from `getNear()`. It also fills in the direction of travel. The viewer does this by itself for a provider without `getLinks()`. Call it when several viewers share one provider, so that they share the result too.

## Your own

`ImageryProvider` is the interface. Three members and two methods are required:

| Member | Meaning |
|---|---|
| `name` | For messages |
| `attribution` | Text of the attribution line |
| `capabilities` | [What it can do](#capabilities) |
| `getImage(id, options?)` | One image as a [`ProviderNode`](images.md#providernode). Rejects with `image_not_found` |
| `getNear(center, radius, options?)` | Every image within `radius` metres, as [`ImageStub`](images.md#imagestub) |

The others are optional:

| Member | Meaning |
|---|---|
| `getImages(ids, options?)` | Several images at once. Leave out the ones you do not know |
| `getSequence(sequenceId, options?)` | [`SequenceFrames`](viewer.md#links-sequences-and-other-days) in capture order |
| `findNearest(lngLat, options?)` | One image near a place, or `null`. `options` has `radius` and `prefer` as well |
| `getLinks(id, options?)` | `{ links, alternates, alternatesHasMore? }`, worked out by you |
| `getDetections(id, options?)` | A list of [`Detection`](#detection) |
| `resolve({ sequenceId, legacyIndex }, options?)` | The id for an old link, or `null` |
| `coverage()` | A [`CoverageSource`](#coveragesource) for the map, or `null` |
| `reportUrl(image)` | An `https:` address of a page to report the image |
| `requestBlur(request, options?)` | Passes on a [request to blur](../guides/interface-and-theming.md#faces-and-plates) faces and number plates. `request` is a `BlurRequest`: `image`, `areas`, `view` and `permalink`. A `BlurArea` has `kind`, `'face'` or `'plate'`, and `box`, as a [`Detection`](#detection) has |
| `permalink(image, view)` | An `https:` address of the image on your site. It is shared, and linked from the attribution |
| `transformRequest` | See [Requests](#requests). The viewer applies it to the image files |
| `destroy()` | Clean up. The viewer never calls it on a provider you passed in |

`options` are `RequestOptions`: a `signal` to pass on to `fetch()`, and a `priority`, `'high'` for what somebody waits for and `'low'` for what is loaded ahead.

[The guide](../guides/providers.md#your-own-provider) has a complete provider to start from.

### Capabilities

`ProviderCapabilities` tells the viewer what it can count on:

| Member | Meaning |
|---|---|
| `links` | `'server'`: `getLinks()` exists. `'client'`: work them out from `getNear()`. `'none'` |
| `alternates` | The same for other days |
| `nearest`, `sequences`, `detections`, `report`, `blur` | `findNearest()`, `getSequence()`, `getDetections()`, `reportUrl()`, `requestBlur()` exist |
| `coverage` | `coverage()` returns tiles |
| `poseQuality` | Images have a `pose.grade` |
| `imageTiles` | Sources have tiles |
| `batchSize` | Most ids for one call of `getImages()`. 1 means do not use it |
| `maxRadius` | Largest radius `getNear()` takes, in metres |
| `headingSemantics` | What `heading` of a stub is: `'image'`, the centre of the picture; `'travel'`, the direction of travel; `'mixed'` or `'unknown'` |

### Detection

An object that somebody or something found in an image.

| Member | Meaning |
|---|---|
| `key` | Unique within the image |
| `class` | Code of the class, such as `'traffic-sign'` |
| `box` | `[x0, y0, x1, y1]` from 0 to 1, from the top left corner of the stored picture. `x0` greater than `x1` runs across the seam of a panorama |
| `score` | How sure the detector is of this box, 0 to 1 |
| `objectId`, `confidence`, `position` | The object on the map it belongs to, how sure that is, and where it stands: `{ lngLat, quality }` |

### CoverageSource

Vector tiles that show where there are images, for [`attachMap()`](map.md).

| Member | Meaning |
|---|---|
| `tiles` | Addresses with `{x}`, `{y}` and `{z}` |
| `minzoom`, `maxzoom` | Zoom levels that exist |
| `pointLayer`, `pointMinzoom` | Layer with one point per image, and the zoom it starts at |
| `idProperty` | Property with the image id. Without it the id of the feature counts |
| `lineLayer` | Layer with lines of sequences |
