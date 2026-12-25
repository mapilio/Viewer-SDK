# Changelog

Changes that matter to people who use the package. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow [Semantic Versioning](https://semver.org/). Before 1.0, a minor version can change names and options; each such change is listed here.

## 0.1.0 (unreleased)

The first version.

### Added

- `Viewer` for 360° panoramas and flat photos, drawn with WebGL 2, with an interface: attribution, dates, previous, play and next, compass, zoom, HD, full screen, share, and a list of keys.
- Moving through a street: arrows on the road, a press on the ground up to 100 m away or in a direction, keys, and photos of the same place from other days.
- Playback at 8, 16 or 32 metres of road per second. Where images lie close together or come slowly, it leaves some out and keeps its speed.
- HD while the connection is good, with a button and the option `quality` to turn it on and off, `getQuality()` and the event `quality`.
- Marking of faces and number plates that are not blurred. `mapilio()` passes the requests on, `onBlurRequest` hands them to your application, and a provider of your own takes them with `requestBlur()`.
- `CoreViewer`, the picture without an interface and without navigation.
- Providers: `mapilio()` for the public images of Mapilio, `staticProvider()` for lists and GeoJSON, `stac()` for STAC servers such as those of Panoramax, `mapilioApi()` for the coming Mapilio API. A provider of your own needs two methods.
- Overlays: `Marker`, `Box`, `Polygon`, `Polyline`, `GeoJsonLayer`, `DetectionsLayer` and `CustomLayer`.
- `<mapilio-viewer>`, a custom element.
- `MapilioViewer`, a component for React 17 and later.
- `attachMap()`, which shows position, direction and coverage on a MapLibre GL or Mapbox GL map.
- An embed page for iframes, with a client and a message protocol.
- Links that hold image, direction, zoom and options.
- English and Turkish. Other languages are a table of texts.
- Theme through CSS custom properties, with light and dark.
- Script files for pages without a bundler, with hashes for subresource integrity.

### Known limits

- The API behind `mapilioApi()` is not public yet.
- The embed page has to be hosted by you. The page at mapilio.com/embed does not speak the new protocol yet.
- Nothing has been tested on a real phone. The oldest supported browsers were tried by hand and are not part of the test suite.
