# Contributing

Thank you for looking into this. Bug reports, questions, translations and code are all welcome.

For a bug, [open an issue](https://github.com/mapilio/Viewer-SDK/issues/new/choose) with a small page that shows it. For a new feature or a change to the public API, open an issue first and describe what you want to do with it. That saves you work that may not fit. Small fixes can go straight into a pull request. Report security problems in private, as [SECURITY.md](SECURITY.md) says.

## Set up

You need Node 24, the version in `.nvmrc`.

```sh
git clone https://github.com/mapilio/Viewer-SDK.git
cd Viewer-SDK
npm ci
npm run serve
```

Open `http://localhost:5173/examples/dev/`. This page runs the sources, so a reload shows your change. Its images come from an invented town that the server draws itself, and nothing is requested from Mapilio.

For the browser tests, install the browsers once:

```sh
npx playwright install chromium firefox webkit
```

## Scripts

| Command | What it does |
| --- | --- |
| `npm run serve` | Serves the repository, with the development page |
| `npm run examples` | Serves the [examples](examples/README.md), after a build |
| `npm run build` | Writes `dist/`: modules, script files, types, the embed page |
| `npm run typecheck` | Compiles everything without output. `node scripts/typecheck.mjs src/nav` takes one folder |
| `npm test` | Unit tests in Node |
| `npm run test:browser` | Browser tests in Chromium |
| `npm run test:engines` | The same tests in Firefox and WebKit |
| `npm run test:consumers` | Installs the packed package into small projects and runs them |
| `npm run size` | Compares the size of each entry with its limit |
| `npm run check-api` | Compares the public types with the recorded ones |
| `npm run check-docs` | Checks links, samples and sizes in the documentation |
| `npm run check` | Types, layering, build, package, API, documentation, size |
| `npm run device-page` | Builds one HTML file that measures a phone |

Before you open a pull request, run `npm run check`, `npm test` and `npm run test:browser`. CI runs all of it, and the other browsers and projects too.

## Tests

A change in behaviour needs a test that fails without it. Pick the lowest level that can show the problem.

- Unit tests, `tests/unit/`, run with the test runner of Node, without a DOM. The folders are those of `src/`. Mathematics, links, providers and parsing are tested here.
- Browser tests, `tests/browser/` and `tests/e2e/`, run with Playwright. They read pixels, press keys and count requests.
- Engines: the same specs in Firefox and WebKit. Run them when you touch drawing, input, full screen or styles.
  CI runs Firefox with a window on a virtual display: `VIEWER_HEADED=firefox xvfb-run --auto-servernum npm run test:engines`.
- Consumers, `tests/consumers/`: small projects that install the package like a stranger would, among them React 18, Next.js 12, TypeScript 4.7, CommonJS, a bundler and a plain script tag.

To run one file or one test:

```sh
node --test tests/unit/nav/pose.test.ts
npm run test:browser -- tests/e2e/walk.spec.ts --workers=1
```

The React tests also run against React 17 and 18 if you install those once: `npm ci --prefix tests/consumers/react18 --ignore-scripts`, and the same for `next12`. Without them these tests are skipped.

No test talks to the internet, except that the consumers install their packages from npm. The invented town in `tests/fixtures/` answers for the servers, and a request to anywhere else fails the test. Take `test` and `expect` from `tests/fixtures/network.ts`, not from Playwright. Do not add photographs: test pictures are drawn by a formula, so that a pixel tells which image and which part of it is on screen.

## Documentation

`npm run check-docs` reads every page. It follows the links inside the repository, compiles the samples against the types of the build, looks for each public name in the reference, and compares sizes with those of the build. A size outside the table in the README gets a mark behind it, such as `<!-- size: core -->`, with a name from `size-budget.json`.

What it cannot see is whether a sentence is true. If you change a default, change it in the reference too. `node scripts/check-docs.mjs --links` prints the addresses outside the repository, for you to try.

## How the source is layered

Each folder in `src/` may import from a few others only. `scripts/check-deps.mjs` holds the list and fails on anything else.

| Folder | Holds | May import |
| --- | --- | --- |
| `types` | Public types | Nothing |
| `shared` | Small helpers | `types` |
| `core` | Drawing, loading, input, `CoreViewer` | `types`, `shared` |
| `nav` | Links, moving, playback, dates | `types`, `shared`, `core/math` |
| `data` | Providers | `types`, `shared`, `nav` |
| `overlays` | Boxes, shapes, GeoJSON, detections | `types`, `shared`, `core/math`, `core/scene/items.ts` |
| `locales` | Texts | `types` |
| `ui` | The interface | `types`, `shared`, `locales` |
| `viewer` | `Viewer`, which puts the parts together | All of the above |
| `element`, `react` | Custom element, component | `types`, `shared`, `viewer`, `embed/protocol.ts` |
| `embed` | Embed page, messages, client | `types`, `shared`, `viewer`; the client less, the page more |
| `map` | Map adapter | `types`, `shared` |
| `entries` | What the package exports | Everything |

So the core knows nothing about sequences, and the map adapter does not bring the viewer with it. [Architecture](docs/architecture.md) explains the parts.

## Size

Every entry has a limit in `size-budget.json`, in bytes after gzip, with about five percent of room. `npm run size` fails when an entry is over its limit. Look for something to leave out first. If the feature is worth its bytes, run `npm run size -- --update`, which sets every limit to the present size and five percent, and say in the pull request what the bytes buy.

The build shortens the names of private members (`_name`) and of members that only our own interfaces declare. Where a key is looked up under a name that is put together at run time, write its name out as a string somewhere, or the two no longer match in the built files. The browser tests in `tests/e2e/package.spec.ts` run the built files and notice.

The package has no runtime dependencies, and stays that way.

## Public API

What people can import is recorded in `etc/viewer.api.d.ts`. If you change it on purpose, run `npm run build` and `npm run check-api -- --update`, and commit the record with your change. Describe the change in [CHANGELOG.md](CHANGELOG.md) and in the [reference](docs/reference/viewer.md).

## Code

- TypeScript that Node can run as it is: no enums, no namespaces, and imports with `.ts` at the end.
- The build targets ES2020. Newer methods of the browser need a check first.
- No `a ??= b` as a statement, because the minifier of Next.js 12 drops the condition. Write `a ||= b` or an `if`. `npm run build` followed by `node scripts/check-dist.mjs` finds it.
- Comments say why something is the way it is, in British spelling.
- Texts that people see go into `src/locales/en.ts` and every other language.
- Everything works with a keyboard, and has a name for screen readers.

## Translations

Copy `src/locales/en.ts`, translate the values and keep the keys and the `{placeholders}`. [Languages](docs/guides/languages.md) has the details.

## Pull requests

- One change per pull request, on a branch from `main`.
- Commit messages are plain sentences that say what changes: "Keep the direction when a sequence ends".
- The description says what was wrong or missing, and how you tested it. Add a picture when something looks different.

By sending a change you agree that it is published under the [MIT licence](LICENSE) of this project.
