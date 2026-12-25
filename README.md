# Mapilio Viewer SDK

A viewer for street-level imagery: 360° panoramas and flat photos that people walk through in the browser.

[![CI](https://github.com/mapilio/Viewer-SDK/actions/workflows/ci.yml/badge.svg)](https://github.com/mapilio/Viewer-SDK/actions/workflows/ci.yml)
[![Licence: MIT](https://img.shields.io/badge/licence-MIT-blue.svg)](LICENSE)

<picture>
  <source media="(prefers-reduced-motion: reduce)" srcset="docs/images/walk.jpg">
  <img src="docs/images/walk.webp" width="880" alt="A walk in the viewer: a press on the arrow on a park path leads to the next photo, a drag turns the view to the lawn and back, and a press on the path farther ahead goes there">
</picture>

`@mapilio/viewer` is one package without dependencies, drawn with WebGL 2. It is for web developers who want street imagery on a page, and for map tools that need a photo next to the map. It shows the public images of [Mapilio](https://mapilio.com) unless you say otherwise, and it shows your own images from a list of files or from a STAC server.

The version is 0.1.0, before the first npm release, and names and options can still change before 1.0. The samples below are written for the published package. Until then, build it yourself with Node 24:

```sh
git clone https://github.com/mapilio/Viewer-SDK.git
cd Viewer-SDK
npm ci
npm run build
```

Then use the files in `dist/`, or run `npm pack` and install the archive in your project.

## Quick start

```html
<div id="street" style="height: 480px"></div>
<script src="https://cdn.jsdelivr.net/npm/@mapilio/viewer@0.1.0/dist/mapilio-viewer.min.js"></script>
<script>
  const viewer = new mapilio.Viewer({ container: 'street', image: 7490662 });
  viewer.on('image', ({ image }) => console.log(image.id, image.capturedAt));
</script>
```

The viewer fills its container, so the container needs a height. There is no style sheet to add. [Getting started](docs/getting-started.md) goes on from here.

### With a bundler

```sh
npm install @mapilio/viewer
```

```js
import { Viewer } from '@mapilio/viewer';

const viewer = new Viewer({ container: 'street', image: 7490662 });
```

### As a custom element

```html
<script src="https://cdn.jsdelivr.net/npm/@mapilio/viewer@0.1.0/dist/mapilio-viewer.min.js"></script>
<mapilio-viewer image="7490662"></mapilio-viewer>
```

The element is 16:9 unless your CSS gives it another size. With a bundler, `import '@mapilio/viewer/element'` registers it.

### In React

```jsx
import { MapilioViewer } from '@mapilio/viewer/react';

export function Street() {
  return <MapilioViewer image={7490662} style={{ height: 480 }} onImage={({ image }) => console.log(image.id)} />;
}
```

<details>
<summary>In an iframe</summary>

`dist/embed/` is a static page that takes its options from the URL. Put it on a server of yours under `/embed/v1/`:

```html
<iframe
  src="https://photos.example.org/embed/v1/?image=7490662"
  title="Street-level photo"
  width="640"
  height="400"
  allow="fullscreen; accelerometer; gyroscope; magnetometer; screen-wake-lock; web-share; clipboard-write"
></iframe>
```

The page around it can steer the viewer and listen to it by messages: [Embedding](docs/guides/embedding.md).

</details>

<details>
<summary>Only the picture, without an interface</summary>

The core shows an image and lets people turn and zoom. It knows no provider, no arrows and no buttons:

```js
import { CoreViewer } from '@mapilio/viewer/core';

const viewer = new CoreViewer({ container: 'street' });
await viewer.show({ url: '/photos/market-square.jpg', projection: 'equirectangular' });
```

</details>

## Show your own images

A list with a file and a position for each image is enough. The viewer works out which image leads to which.

```js
import { Viewer } from '@mapilio/viewer';
import { staticProvider } from '@mapilio/viewer/providers';

const provider = staticProvider({
  items: [
    { id: 'a', url: '/photos/a.jpg', lngLat: [13.40001, 52.5], bearing: 90, sequenceId: 'walk' },
    { id: 'b', url: '/photos/b.jpg', lngLat: [13.40013, 52.5], bearing: 90, sequenceId: 'walk' },
  ],
  attribution: 'Town survey',
});

const viewer = new Viewer({ container: 'street', provider, image: 'a' });
```

`bearing` is the compass direction of the middle of the picture. Images on another host need CORS headers. [Your own images](docs/guides/your-own-images.md) covers flat photos, tiles and corrections.

| Provider | Reads | Notes |
| --- | --- | --- |
| `mapilio()` | Public images of Mapilio | The default |
| `staticProvider()` | A list, a GeoJSON file, or the URL of either | Loads the whole list at once |
| `stac()` | A STAC API with search, the kind that Panoramax servers have | Tested against a made-up server, not yet against live ones |
| `mapilioApi()` | The coming Mapilio API | The API is not public yet |
| Your own | Anything | An object with `getImage()` and `getNear()`: [Providers](docs/guides/providers.md) |

## What it does

- [Walk along a street](docs/guides/navigation.md) with arrows on the road, a press on the picture, or keys. Arrows also lead across crossings and into other sequences.
- [Play a sequence](docs/guides/dates-and-playback.md#playback) at 8, 16 or 32 metres of road per second. Where photos lie close together or the line is slow, playback leaves some out and keeps its speed.
- [Open the same place on another day](docs/guides/dates-and-playback.md#other-dates).
- Show [360° panoramas and flat photos](docs/concepts.md#images) in one street. A small picture comes first, then [tiles](docs/performance.md#what-is-loaded-when) for the part in view. An HD button turns the tiles on and off, and by themselves they follow [the connection](docs/performance.md#slow-connections).
- Draw [detections, markers, lines, areas and GeoJSON](docs/guides/overlays-and-detections.md) into the picture.
- Let visitors [mark a face or a number plate](docs/guides/interface-and-theming.md#faces-and-plates) that is not blurred, and send a request to blur it.
- Connect [a map](docs/guides/map.md): position, view and coverage on MapLibre GL or Mapbox GL.
- Put it into [an iframe](docs/guides/embedding.md) and steer it by messages, or make [a link](docs/reference/url.md) that holds image, direction and zoom.
- Use all of it [with the keyboard](docs/accessibility.md). Each arrow is also a button with a name for screen readers, and reduced motion is respected.
- Change [theme, controls and slots](docs/guides/interface-and-theming.md), and [the language](docs/guides/languages.md): English is built in, Turkish is included, others are a table of texts.
- Run it under [a strict content security policy](docs/privacy-and-security.md#content-security-policy). There is no telemetry, and requests go to the provider you chose and to nobody else.

![A flat photo of a road with vans waiting in the lanes, and an open list of dates of which one is ticked](docs/images/dates.jpg)

## Size

Sizes of the 0.1.0 build on 25 December 2026, minified and gzipped at level 9, from `npm run size`:

<!-- sizes -->
| Entry or file | gzip, bytes | What it is |
| --- | --- | --- |
| `@mapilio/viewer` | 93,778 | Viewer, interface, overlays, Mapilio provider |
| `@mapilio/viewer/core` | 41,237 | The picture without an interface |
| `@mapilio/viewer/providers` | 6,723 | The other providers, on top of the viewer |
| `@mapilio/viewer/element` | 1,680 | Custom element, on top of the viewer |
| `@mapilio/viewer/react` | 1,077 | React component, on top of the viewer |
| `@mapilio/viewer/map` | 1,998 | Map adapter |
| `@mapilio/viewer/embed` | 2,955 | Client for the embed page |
| `mapilio-viewer.min.js` | 97,901 | Script tag: viewer, element, lists of files |
| `mapilio-viewer-core.min.js` | 41,539 | Script tag: core only |
<!-- /sizes -->

### Next to other viewers

Script and styles, gzip level 9. The figure of this viewer is the one in the table above. The others were measured on 23 December 2026 from their packages on npm.

| | This viewer 0.1.0 | [MapillaryJS](https://github.com/mapillary/mapillary-js) 4.1.2 | [Panoramax web viewer](https://gitlab.com/panoramax/clients/web-viewer) 5.3.1 | [Photo Sphere Viewer](https://photo-sphere-viewer.js.org/) 5.15.1 | [Pannellum](https://pannellum.org/) 2.5.7 |
| --- | --- | --- | --- | --- | --- |
| Script and styles, gzip | 97,901<!-- size: mapilio-viewer.min.js --> | 295,633 | 524,445 | 191,873 | 20,675 |
| `dependencies` in the package | 0 | 18 | 17 | 1 | 0 |
| WebGL | 2 | 2 or 1 | 2 | 2 | 1 |
| Type declarations in the package | Yes | Yes | No | Yes | No |
| Licence | MIT | MIT | MIT | MIT | MIT |

What was measured: `mapilio-viewer.min.js`, which needs no style sheet; `mapillary.js` with `mapillary.css`; `index_photoviewer.js`, the build of the Panoramax viewer without its map; Photo Sphere Viewer bundled by esbuild with three.js and its tiles, virtual tour, markers and gyroscope plugins (167,856 without the plugins); `pannellum.js` with `pannellum.css`. MapillaryJS bundles its dependencies, and 8 of the 18 are type declarations.

Pannellum is far smaller. If you have one panorama, or a tour that you link by hand, take Pannellum. It leaves out flat photos, links worked out from positions, sequences and dates. MapillaryJS moves between images with a 3D reconstruction, which this viewer does not have. The Panoramax viewer speaks 21 languages where this one has 2, and its full build brings a map with search.

## Browser support

| Browser | From version |
| --- | --- |
| Chrome, Edge | 111 |
| Firefox | 121 |
| Safari | 17.0 |

The test suite runs in the current Chromium, Firefox and WebKit builds of Playwright. On 24 December 2026 a page with the viewer was also run in Chrome 111, Firefox 121 and WebKit 17.0: opening, stepping, keys, menus, a phone layout and a small frame. Nothing has been tested on a real phone yet.

Without WebGL 2 the page gets the photo as a plain image with its attribution and a line of text that says so. The buttons for the previous and next photo still work. Arrows, turning and zooming are gone.

<img src="docs/images/phone.jpg" width="260" alt="The viewer on a narrow upright screen: a paved path through a park, an arrow on the path, and previous, play and next buttons below">

## Documentation

- How do I get a first page running? [Getting started](docs/getting-started.md)
- What are sequences, links and tiers? [Concepts](docs/concepts.md)
- How do I show my own photos? [Your own images](docs/guides/your-own-images.md)
- How do I use it with a framework? [React and Next.js](docs/guides/react-and-next.md), [Vue, Svelte, Angular and plain JavaScript](docs/guides/other-frameworks.md)
- How do I come from MapillaryJS, Google Street View or Pannellum? [Migrating](docs/guides/migrating.md)
- What does this option do? [Reference](docs/reference/viewer.md)
- Why do I see nothing? [Troubleshooting](docs/troubleshooting.md)
- What should I know before I rely on it? [Using it in production](docs/production.md)

[All pages](docs/README.md) and [the examples](examples/README.md) have the rest.

## Contributing

Bug reports, questions and changes are welcome in the [issues](https://github.com/mapilio/Viewer-SDK/issues). [CONTRIBUTING.md](CONTRIBUTING.md) explains the set-up and the tests. Report a security problem in private: [SECURITY.md](SECURITY.md).

## Licence

The code is under the [MIT licence](LICENSE). That licence does not cover the pictures. Mapilio describes the terms of its public images at [mapilio.com/licenses](https://mapilio.com/licenses); [Using it in production](docs/production.md#the-pictures) says what follows for your page.
