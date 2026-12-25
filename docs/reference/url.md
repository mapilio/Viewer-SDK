# URL

Three functions turn a link into the state of a viewer and back. They are in `@mapilio/viewer`. The [embed page](embed.md) reads its address with them, so the parameters are the same there.

```js
import { Viewer, formatUrlState, parseUrlState } from '@mapilio/viewer';

const { target, view, options } = parseUrlState(location.search);
const viewer = new Viewer({ container: 'viewer', ...options, target: target ?? '7490662', view });

const query = formatUrlState({ target: '7490663', view: { bearing: 90, pitch: -5 }, options: { theme: 'dark' } });
console.log(query); // image=7490663&bearing=90&pitch=-5&theme=dark
```

| Function | Returns | Meaning |
|---|---|---|
| `parseUrlState(search)` | `UrlState` | Reads a query, as a string or as `URLSearchParams`. Never throws; what it does not know or cannot read is left out |
| `formatUrlState(state)` | `string` | Writes a query without the question mark, from a `UrlState` or from `viewer.getState()` |
| `applyUrlState(viewer, state)` | `Promise<void>` | Sets the options, moves and turns a viewer that is there already. Options that count at the start only are left out |

`formatUrlState()` rounds angles to 0.1° and coordinates to seven decimals, about a centimetre.

The viewer never reads or changes the address of your page by itself. [Links to a view](../guides/navigation.md#links-to-a-view) shows how to keep the address up to date.

## Where to begin

The first of these that is there counts:

| Parameter | Example | Meaning |
|---|---|---|
| `image` | `7490662` | Id of an image |
| `pId` | `7490662` | The same in older Mapilio links |
| `sequence`, `position` | `position=0` | Id of a sequence, and the place in it from 0 |
| `sequenceId`, `photoId` | `photoId=1` | The same in older Mapilio links, where `photoId` counts from 1 |
| `lnglat`, `radius` | `lnglat=13.4,52.5&radius=30` | An image near a place, within 1 to 1000 metres. 50 if left out |
| `latlng` | `latlng=52.5,13.4` | The same with the latitude first |
| `lat`, `lng` | `lat=52.5&lng=13.4` | The same in older Mapilio links |

## View

| Parameter | Example | Meaning |
|---|---|---|
| `bearing` | `90` | Degrees from north. `heading` is another name for it |
| `pitch` | `-5` | Degrees above the horizon |
| `fov` | `60` | Degrees along the longer side |
| `lookat-lnglat` | `13.4001,52.5` | A place to face. `lookat-latlng` has the latitude first |

## Options

Each has the values of the [option](viewer.md#options) of the same name. Yes is `1` or `true`, no is `0` or `false`.

| Parameter | Option |
|---|---|
| `ui`, `theme`, `units`, `gesture`, `quality`, `transition`, `start`, `speed` | The same name |
| `controls` | Names with commas between them; a minus hides one: `scrubber,-share` |
| `lang` | `locale`, which is also accepted as a parameter |
| `linkmarkers` | `linkMarkers` |
| `photofit` | `photoFit` |
| `clicktogo` | `clickToGo`: yes, no or `ground` |
| `timetravel` | `timeTravel` |
| `autoplay`, `keyboard` | The same name, yes or no |
| `accent` | Accent colour as six hex digits, `b3261e`. Not an option of the viewer; `applyUrlState()` and the embed page set `--mv-color-accent` |

`start` counts when you pass it to the constructor.

## Only for the embed page

| Parameter | Meaning |
|---|---|
| `api` | `1`: answer [messages](embed.md#messages) |
| `origin` | Answer this origin only |
| `cid` | Word that tells several frames on a page apart |
| `bridge`, `bridgeobject` | How messages leave a page in a [native app](embed.md#in-a-native-app) |

`parseUrlState()` reads them, `formatUrlState()` never writes them.

## UrlState

| Member | Meaning |
|---|---|
| `target` | A [`MoveTarget`](viewer.md#targets) |
| `view` | `bearing`, `pitch` and `fov` |
| `lookAt` | `[lng, lat]` |
| `options` | Options of the viewer |
| `accent` | `'b3261e'`, without the `#` |
| `api`, `origin`, `cid`, `bridge` | As above. `bridge` is `{ kind, object? }` |
