# Architecture

How the viewer is built, for people who want to change it. [Contributing](../CONTRIBUTING.md) has the set-up, the scripts and the rules for pull requests.

## Layers

```text
entries                               what the package exports
element    react    embed             ways into a page
viewer                                options, events, sharing; puts the parts together
ui    data    nav    overlays         interface, providers, moving, shapes
core                                  drawing, loading, input
shared    locales                     helpers, texts
types                                 the public API, no code

map                                   beside them: imports shared and types only
```

A folder imports from the rows below it, never from above; `data` may also import `nav`. [`scripts/check-deps.mjs`](../scripts/check-deps.mjs) holds the exact list, and `npm run check` fails on anything else.

- [`core`](../src/core/viewer.ts) draws one image and knows nothing about a next one, a provider or a button. That is why it can be used alone.
- [`nav`](../src/nav/controller.ts) and [`ui`](../src/ui/ui.ts) do not import `core`. They get what they need as an object from [`Viewer`](../src/viewer/viewer.ts), so their tests need no WebGL. `nav` and `overlays` may use the mathematics in [`core/math`](../src/core/math).
- [`types`](../src/types/index.ts) is the public API. Types that only the parts share are in files called `internal.ts`.

`Viewer` puts the parts together. It owns the shadow root, turns options into calls and events of the parts into its own.

## From a request to the screen

What happens for `moveTo('7490663')`:

```text
Viewer.moveTo()
  │
nav/controller      one move at a time, the latest wins
  │                 provider.getImage() → pose, camera, list of files
  │                 nav/pose: tier; walk or fade
  │
core.show()
  │
load/imageloader    placeholder → base → tiles
  │  load/queue     most urgent first
  │  load/limiter   so many requests per host
  │  load/breaker   leave a failing route alone
  │  load/blobcache compressed files, shared by the page
  │  createImageBitmap()
  │
gl/textures, gl/tilecache     onto the GPU
  │
gl/renderer         draws when something has changed
```

The base is one file of at most 2048 px. As soon as it is on the GPU the move ends and the promise resolves. Tiles come after that, when the view is at rest or turns slowly. For an image that somebody opened they are requested at once. On a step they are requested while the picture is still on its way in, by `lookAhead()` in [`imageloader.ts`](../src/core/load/imageloader.ts). Somebody who steps on quickly gets them once a picture has been still for a moment.

Where a host cuts any rectangle, tiles side by side come in one request and are cut apart in the browser: two by two, or more where they are small, up to 3072 px a side. `fileOf()` in [`source.ts`](../src/core/load/source.ts) decides which.

What waits for a slot is sent in this order: the base of the image being opened, two files with the tiles in the middle of the view, the bases of the neighbours that are likely to be next, and the other tiles.

A new move ends the old one with `superseded`. The image that was shown stays until the new base is there, so a failed move changes nothing on screen.

### Requests

All viewers of a page share one record, also when two copies of the library are loaded. [`core/page.ts`](../src/core/page.ts) describes it and [`shared/registry.ts`](../src/shared/registry.ts) keeps it. In it are the queue and the limits of each image host, the compressed files, how fast files come in, and the WebGL contexts.

[`limiter.ts`](../src/core/load/limiter.ts) starts with two requests at a time and goes up to six while a host answers fast. A host that cuts images on request is `throttled`: after a burst of eight it gets one to four new requests a second, depending on how fast it answers, and a request keeps its slot until it is answered, even if nobody wants it any more. Tiles leave the last slot and the last of these requests to a base, for which somebody may be waiting. A base that is only loaded ahead goes before a tile in this way for two seconds at most. [`breaker.ts`](../src/core/load/breaker.ts) leaves a route alone for 30 s after four failures within 20 s. Images that are loaded ahead do not count.

[`line.ts`](../src/core/load/line.ts) measures how fast files come in. With `quality: 'auto'` the loader asks for no tiles while that is too slow. This is decided in one place, `rate()` in `imageloader.ts`.

A file that is larger than the base and has no tiles is decoded once and cut in the browser, see [`monolith.ts`](../src/core/load/monolith.ts).

## Drawing

There is no sphere and no camera matrix. One triangle covers the canvas, and the fragment shader works out for each pixel which direction it shows and where that direction lies in the image. The code is in [`shader.ts`](../src/core/gl/shader.ts).

```text
pixel ──lens──> direction ──rotation──> direction in the image ──camera──> u, v
                                                                            │
                                         page table: is there a tile for u, v?
                                              │ yes                │ no
                                        tile array             base texture
```

Lines stay exact at every zoom, because there are no triangles that approximate a sphere. Panoramas and flat photos go through the same steps, only the last one differs. Wide views can bend: beyond 90° the lens moves from a straight perspective towards a stereographic one, so the corners do not stretch.

The same formulas exist in [`core/math`](../src/core/math) for the CPU, which needs them for clicks and overlays. Whoever changes one has to change the other. A self-test at the start draws four small pictures and compares their pixels. If a driver gets the directions or the tiles wrong, the viewer goes into static mode. If only the seam of a panorama is wrong, it does without anisotropic filtering.

The programs are compiled in up to four variants, with and without flat photos and a second image, because a slow GPU pays for code it does not use.

### Tiles

All tiles have a place in one array texture, each in a layer. A small table per image, the page table, says for each cell of the finest level which layer covers it and how much coarser that tile is. The shader reads the table, and falls back to the base where there is nothing. Loading a tile means to fill a layer and to change some entries of the table.

[`wanted.ts`](../src/core/gl/wanted.ts) decides what to load. It looks up a grid of 18 by 18 points of the screen, takes the coarsest level that has enough pixels, and sorts the cells by their distance from the centre. Enough is 1.25 times what the screen shows at its centre, because a view spreads a panorama towards its edges. For a flat photo it is just what the screen shows, and devices with little memory are content with 0.8 of that. If the cells do not fit into memory, the next coarser level takes over, provided that it has 0.8 as well, and stays until the finer one fits with a quarter to spare. The shader then chooses for each pixel how much of the detail it can show. When the array is full, [`tilecache.ts`](../src/core/gl/tilecache.ts) throws out tiles of other images first, then those unused for longest.

[`governor.ts`](../src/core/gl/governor.ts) sets how much memory and how many pixels a device gets. If frames take too long while the view moves, it lowers the resolution until the view rests.

### WebGL contexts

Browsers allow 8 to 16 WebGL contexts in a tab. A page has at most 8 viewers with a context, or 3 on touch devices. A viewer that is out of sight for ten seconds gives its context up, keeps showing its last frame and gets a new one when it comes back. [`context.ts`](../src/core/gl/context.ts) does this, and also tries to recover when the browser takes a context away.

### Static mode

Without WebGL 2, after a failed self-test or when a context is lost for good, an `<img>` takes the place of the canvas. It shows the image as a flat picture. Moving, dates, playback and the interface go on working. The view does not turn or zoom, and there are no overlays and no snapshots.

## Links

A provider can return links. If it does not, the browser works them out from the positions of the images around. [`withClientGraph()`](../src/data/provider.ts) does it for any provider that has `getNear()`.

1. [`data/cells.ts`](../src/data/cells.ts) loads the surroundings in squares, the map tiles of zoom 17. Every square that reaches within 140 m of an image has a say in its links.
2. [`nav/graph.ts`](../src/nav/graph.ts) keeps the images of these squares in columns of numbers and sorts them into sequences.
3. [`nav/nav2.ts`](../src/nav/nav2.ts) decides. It looks at the track that each sequence draws on the ground: which images come next, which other sequence carries on where this one ends, which one crosses, and which ones run along the same street. The first three become links, the last becomes the list of other dates.

An answer has at most six links, at least 35° apart. When a square arrives late, answers that depend on it are worked out again and the event `links` comes once more.

[`nav2.ts`](../src/nav/nav2.ts) sees only positions, times and sequences, never pixels, and does not import anything from the browser. [`tests/vectors/nav-links.json`](../tests/vectors/nav-links.json) holds cases with the expected answers. Add one there when you find a street that it gets wrong.

## How far a direction can be trusted

Phones, dash cams and car rigs state directions of very different quality, and many images have none. Instead of asking everywhere where a bearing comes from, [`nav/pose.ts`](../src/nav/pose.ts) turns it into one of four tiers once. [Concepts](concepts.md#tiers-how-well-a-direction-is-known) lists them with what follows from each.

All other parts go by the tier. Overlays with a place on the map need `exact` unless told otherwise, a map draws a paler cone below it, and without a tier there is no arrow on the road and no press on the ground. A new feature should do the same.

## Moving through a street

A walk is a transition in which the camera moves from one place to the other. The images have no depth, so the shader makes some up: everything below the horizon lies on flat ground, everything else on a sphere far away. For each pixel it works out where the ray hits that model and asks both images for the colour there. In the middle of a walk one image fades into the other.

Where the car hides the road in one image, the other one is taken. The angle comes from the provider or from a [correction](reference/viewer.md#pose-corrections). If nobody states it, it is estimated from the speed of the sequence.

[`canWalk()`](../src/nav/pose.ts) allows a walk for 1.5 to 25 m between images of one kind whose directions are known and which follow each other. Everything else fades, because the model is wrong too often there. The step takes 380 ms and 12 ms more for each metre, 650 ms at most.

[`nav/prefetch.ts`](../src/nav/prefetch.ts) loads the bases of the next image and of the one the visitor faces, so that a step begins at once. Of the image after the next only the data is loaded.

[`nav/playback.ts`](../src/nav/playback.ts) keeps a route: the images it will show, in their order. It grows at its far end and loses the ones that have been shown, so nothing is loaded in vain. The next image is the first along the way that is far enough for the speed and for the time a picture takes to load. A late image makes that time longer, a while without one makes it shorter again. An image that cannot be had leaves the route, and so does one that keeps playback waiting for too long while a later one is there. The route is followed from the links in the client graph, or from the list of the sequence where the provider keeps the links to itself.

The first images of the route are decoded, as many as the device has room for beside the one on screen. Of the others only the file is loaded into the cache of the page.

## What is drawn over the picture

Arrows, overlays and the mark on the ground are drawn on a 2D canvas over the WebGL one, see [`stage.ts`](../src/core/scene/stage.ts). A canvas means nothing to a keyboard or a screen reader. So [`mirror.ts`](../src/core/scene/mirror.ts) keeps an invisible button for everything that can be pressed, in the same order.

The arrows lie on the road in [`ground.ts`](../src/core/scene/ground.ts): the camera height and the pitch say where a point on flat ground is in the picture. They move to the pad at the bottom when no road is in view.

## Size

The package has no runtime dependencies. [`scripts/size.mjs`](../scripts/size.mjs) compares every entry with [`size-budget.json`](../size-budget.json), gzipped, and the budget also covers the parts, so that you can see which one has grown.

- Everything is a function or a class, so that a bundler can drop what a page does not use. Calls at the top of a module are marked `/* @__PURE__ */`.
- Private members start with an underscore. The build shortens those names, also across files, and with them the members that only internal interfaces declare. A second pass by terser then renames variables so that the files compress better.
- In the modules a class is the last thing in its statement. webpack before 5.90 takes what follows a class in the same statement for a part of that class, and drops it when nobody uses the class. `scripts/build.mjs` splits such statements and `scripts/check-dist.mjs` looks for them.
- The minifier of Next.js 12 (`swcMinify`) misreads two things. It drops the condition of `a ??= b` where nobody uses the value, and it puts `this` into a getter that reaches it through a constant, where it is another object. The sources do without both, `scripts/check-dist.mjs` looks for them, and the Next.js project in `tests/consumers` is built with that minifier.
- Texts live once, in [`src/locales/en.ts`](../src/locales/en.ts). Options are listed once, in [`optionnames.ts`](../src/shared/optionnames.ts), from which the attributes, the URL parameters and the React props are made.

## Tests

| Folder | What |
|---|---|
| [`tests/unit`](../tests/unit) | Logic, in Node, without a browser |
| [`tests/browser`](../tests/browser) | Single parts in a real browser |
| [`tests/e2e`](../tests/e2e) | The whole viewer in a made-up town |
| [`tests/examples`](../tests/examples) | Every folder of [`examples`](../examples/README.md) |
| [`tests/consumers`](../tests/consumers) | The packed package in projects of other people: bundlers, CommonJS, old TypeScript, script tags |

The town is in [`tests/fixtures`](../tests/fixtures). It answers in the place of the servers, and a request to anywhere else fails the test. Its pictures are painted so that the colour of a pixel tells which image and which part of it is on screen.
