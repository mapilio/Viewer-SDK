# Examples

```sh
npm ci
npm run build
npm run examples
```

The last command prints an address for each folder. Another port: `npm run examples -- --port 5190`.

| Folder | What it shows | Where the images come from |
|---|---|---|
| [script-tag](script-tag/) | One script and two lines: the whole viewer without a build step | Mapilio |
| [element](element/) | The custom element, its attributes and its events | Mapilio |
| [own-images](own-images/) | Pictures of your own from a JSON file, with arrows and dates | this folder |
| [core](core/) | The core without an interface, and buttons, arrows and keys of the page's own | this folder |
| [overlays](overlays/) | A marker, a line, an area and a box, and what a click on them tells | this folder |
| [react](react/) | The React component, with the page keeping the image in its state | Mapilio |
| [embed](embed/) | A frame with the embed page, and the client that talks to it | Mapilio |
| [maplibre](maplibre/) | A map beside the viewer that shows where the camera looks | Mapilio, map from OpenStreetMap |

The examples load the built files from `dist`, so build again after a change in `src`. In a project of your own you import the package by its name. Where a page has a `main.js`, a comment at its top says from where.

Every page has an `index.html.headers` file next to it. The server sends what is in there, and it is the content security policy the page works under. Take it as a start for your own.

The examples with Mapilio images need a connection, and the one with a map also loads MapLibre GL from a CDN. The pictures in `pictures/` are drawn by [`scripts/example-pictures.mjs`](../scripts/example-pictures.mjs). They show a street that does not exist.

[dev](dev/) is the page used to work on the viewer itself. `npm run serve` serves it.
