# Images

The objects that describe an image: what the viewer returns from `getImage()`, what the core takes in `show()`, and what a provider hands over.

| Type | What it is |
|---|---|
| [`ImageNode`](#imagenode) | Everything about one image. The viewer and its events use it |
| [`ImageStub`](#imagestub) | The little that is needed about a neighbour |
| [`ImageDescriptor`](#imagedescriptor) | What `CoreViewer.show()` takes |
| [`ProviderNode`](#providernode) | What a provider returns |

An id is an `ImageId`, a string. Where you pass an id in, a number works as well.

## ImageNode

```js
import { Viewer } from '@mapilio/viewer';

const viewer = new Viewer({ container: 'viewer', image: '7490662' });

viewer.on('image', ({ image }) => {
  console.log(image.id, image.lngLat, image.capturedAt, image.camera.projection, image.pose.tier);
});
```

| Member | Type | Meaning |
|---|---|---|
| `id` | `string` | |
| `lngLat` | `LngLat` | Where the camera stood, `[lng, lat]` |
| `altitude` | `number?` | Metres, if the provider states it |
| `capturedAt` | `string \| null` | Date and time in ISO 8601 |
| `capturedAtBasis` | `'utc' \| 'local' \| 'unknown'` | What the time refers to |
| `camera` | [`CameraModel`](#cameramodel) | Size, projection and lens |
| `pose` | [`Pose`](#pose) | Direction and tilt, and how far they can be trusted |
| `source` | [`ImageSource`](#imagesource) | The files |
| `sequence` | `{ id, frame?, position?, count? } \| null` | The sequence it belongs to. `position` and `count` are there once the list is known |
| `contributor` | `{ id?, name? }?` | Who took it |
| `device` | `{ make?, model? }?` | The camera |
| `license` | `{ id?, name?, url? }?` | Only if the provider states one |
| `attribution` | `string?` | Text for the attribution line, if the image has its own |
| `description` | `string?` | Text alternative, if the provider has one |
| `detectionCount` | `number?` | How many objects the provider knows in it |
| `links` | `NavLink[]?` | Only from providers that work out links on the server |
| `raw` | `unknown` | The record of the provider as it came |

`raw` of an image from `mapilio()` is a [`MapilioRecord`](providers.md#mapilio).

## ImageStub

One entry of a [sequence](viewer.md#links-sequences-and-other-days), and what `getNear()` of a provider returns.

| Member | Meaning |
|---|---|
| `id`, `lngLat`, `capturedAt`, `projection` | As above |
| `sequenceId` | Its sequence, or `null` |
| `frame` | Number in the sequence, for sorting. Numbers can be missing in between |
| `heading` | Direction as the provider has stored it, or `null`. What it means is said by `headingSemantics` of the [provider](providers.md#capabilities) |
| `contributorId` | Who took it |
| `raw` | The record of the provider |

## CameraModel

`Projection` is `'equirectangular'`, a panorama of 360° by 180°, or `'perspective'`, a flat photo. Both have the `width` and `height` of the stored picture. A flat photo also has:

| Member | Meaning |
|---|---|
| `hfov` | Horizontal field of view in degrees |
| `hfovSource` | `'measured'`: calibrated. `'table'`: from a list of camera models. `'stored'`: written in the data by somebody. `'default'`: nobody knows, 70° is assumed |
| `k1`, `k2` | Radial distortion of the lens, 0 if absent |

With `'stored'` and `'default'` the viewer does not place anything on the ground, because the angle is too often wrong.

## Pose

| Member | Meaning |
|---|---|
| `bearing` | Direction of the centre of the picture, clockwise from true north, or `null` |
| `bearingSource` | `'measured'`: worked out from the pictures. `'direct'`: stated by the camera or by you. `'travel'`: taken from the direction of travel. `'none'` |
| `travelBearing` | Direction in which the camera moved, or `null` |
| `mountOffset` | Degrees from the centre of the picture to the direction of travel, clockwise |
| `pitch`, `roll` | Tilt of the camera. `roll` is positive when the right side dips. `Viewer` applies them at the tier `'exact'` and when they come from a correction, `show()` of the core always |
| `cameraHeight` | Metres above the ground |
| `cameraHeightSource` | `'measured'`, `'rig'` (known for the vehicle) or `'assumed'` |
| `hiddenBelow` | Degrees below the horizon from which the car hides the ground, 0 if unknown |
| `hiddenBelowSource` | `'measured'` or `'assumed'` |
| `grade` | `PoseGrade` of the provider, `'A'` to `'D'`, or `null` |
| `tier` | What the viewer makes of all this |

`PoseTier` has four values. [Concepts](../concepts.md) lists what each one switches on.

| Tier | When |
|---|---|
| `'exact'` | Grade A or B, or no grade and a measured bearing |
| `'approximate'` | Grade C, or no grade and a stated bearing. A [correction](viewer.md#pose-corrections) of yours gives this tier too |
| `'assumed'` | Grade D, or no grade and the direction of travel |
| `'none'` | No bearing |

## ImageSource

The files of an image. One file is enough in most cases, and then `url` of an [`ImageDescriptor`](#imagedescriptor) or a list item does. A `source` is for several sizes and for tiles.

```js
/** @type {import('@mapilio/viewer').ImageSource} */
export const source = {
  key: 'square-1',
  width: 8192,
  height: 4096,
  levels: [
    { width: 2048, height: 1024, url: '/photos/square/base.jpg' },
    { width: 8192, height: 4096, url: '/photos/square/{col}_{row}.jpg', tileWidth: 512, tileHeight: 512 },
  ],
};
```

| Member | Default | Meaning |
|---|---|---|
| `key` | Required | Name in the cache. Change it when the picture changes |
| `width`, `height` | Required | Size of the original in pixels |
| `levels` | Required | [`ImageLevel`](#imagelevel) from small to large. The first is the base: one file, at most 2048 px on the longer side |
| `placeholder` | | A tiny picture inside the data: `type`, `data` in base64, `width`, `height` |
| `poster` | | Flat preview for `start: 'poster'` and for browsers without WebGL 2 |
| `fallback` | | The whole file, for when the levels fail: `url`, `width`, `height`, `route` |
| `throttled` | `false` | For a host that makes each picture on request. After a burst of eight the viewer sends one to four new ones a second, depending on how fast the host answers |
| `maxConcurrent` | `6`, throttled `3` | Most requests to the host at once |
| `credentials` | `'omit'` | `'omit'`, `'same-origin'` or `'include'` |
| `timeouts` | See below | Milliseconds |

`timeouts` has `base` (5000), `tile` (3000) and `fallback` (10000), each the time until an answer begins, and `stall` (4000), the longest pause within one.

If every level is a single file, the first may have any size. The viewer makes a base from it and cuts larger files into tiles itself.

### ImageLevel

| Member | Meaning |
|---|---|
| `width`, `height` | Size of the whole image at this level |
| `url` | A file, or a template for tiles |
| `tileWidth`, `tileHeight` | Size of a tile. Without them the level is one file |
| `cols`, `rows` | How many tiles there are. Worked out from the sizes; the last column and row may be narrower |
| `route` | A name. Levels with the same name are given up together when the host keeps failing |
| `anyRect` | `true` when the host cuts any rectangle, and not only the tiles. Tiles side by side then come in one request, as a rectangle of at most 3072 px a side, or of two tiles where those are larger. The template names the corner with `{x0}` and `{y0}`, and must not use `{col}` and `{row}` |

In a template, `{z}` is the number of the level counted from 0, `{col}` and `{row}` the tile, `{x0}`, `{y0}`, `{x1}` and `{y1}` its corners in pixels of the original, and `{w}` and `{h}` its size at this level. The widths of two tiled levels differ by a power of two, give or take a pixel.

[Large images](../guides/your-own-images.md#large-images) shows how to make the files.

## ImageDescriptor

What `show()` of the [core](core.md) takes. An `ImageNode` is one, too.

| Member | Default | Meaning |
|---|---|---|
| `url` or `source` | | One file, or all the files |
| `id` | | Comes back in events |
| `previewUrl` | | A small file to show first |
| `projection` | By size | A file of exactly 2:1 that is at least 4000 px wide counts as a panorama, everything else as a flat photo |
| `hfov` | 70° assumed | Measured field of view of a flat photo |
| `camera` | From the file | [`CameraModel`](#cameramodel), instead of the two above |
| `bearing` | `pose.bearing` | Direction of the centre of the picture |
| `pose` | | Any members of [`Pose`](#pose). Without a `tier` it is `'approximate'` with a bearing and `'none'` without |
| `lngLat` | | Needed for overlays with a place on the map |
| `description` | | Text alternative of the picture |

## ProviderNode

What `getImage()` of a [provider of your own](providers.md#your-own) returns: an `ImageNode` with less to fill in. `pose` has no `tier`, because the viewer sets it. `camera` and `source` can be left out in favour of `url`, `previewUrl`, `projection` and `hfov`.
