# Navigation

A visitor can go from image to image with the arrows, by pressing on the picture, with the keys or with the buttons. Your code does the same with `moveTo()` and `step()`.

```js
import { Viewer } from '@mapilio/viewer';

const viewer = new Viewer({ container: 'viewer', image: '7490662' });
await viewer.ready;

await viewer.moveTo('7490663');
await viewer.step('forward');
```

## Arrows

Arrows lie on the road at the place they lead to. Where no road is in the picture, or its direction is not known well enough to draw on it, they gather in a ring at the bottom centre, called the pad.

| `linkMarkers` | What you see |
| --- | --- |
| `'road'` | Arrows on the road, on the pad when no road is in view. The default |
| `'pad'` | Always the pad |
| `'none'` | No arrows. The buttons and keys still work |

An arrow stands for a link. There are four kinds: `next` and `prev` along the sequence, `continue` into another sequence that carries on, and `branch` into a crossing street. `viewer.getLinks()` returns them with bearing and distance, or `null` while they are not known yet. The `links` event tells you when they are.

A flat photo shows only the arrows that point somewhere inside the picture.

## Pressing on the picture

A press on the road goes to the image near that spot, up to 100 m away. A press anywhere else takes one step in that direction. Under a mouse pointer, a circle on the ground shows the spot and how far away it is. In detail:

1. A press on an overlay, an arrow or a button belongs to that and moves nothing else.
2. A press on the ground looks for images within 10 m of the spot. Only images that bring you nearer to it are taken.
3. Among those the sequence you are in comes first, then sequences that an arrow leads to, then all others. The nearest one wins.
4. Farther away than 30 m only images count that the road leads to, so that a press on a house does not take you to the street behind it. If none of them is near the spot, the last one within 10 m of the line to it is taken.
5. If the road leads to none, or the spot is farther away than 100 m, the spot counts as 30 m away in that direction.
6. If there is no image near the spot, or the press was above the horizon, it follows the link that is nearest in direction, up to 60° to either side.
7. If there is no such link either, nothing moves, and the viewer says "No photo here".

Ground is known for panoramas, and for flat photos whose field of view was measured or comes from a table of cameras. Over all other flat photos every press counts as one above the horizon. With an unknown direction (`pose.tier` is `'none'`) a press never moves.

`clickToGo: 'ground'` leaves out step 6, and a press that is not on the ground stays without an answer. `clickToGo: false` switches all of it off, while the arrows go on working. The `sceneclick` event comes either way, so you can give a press a meaning of your own:

```js
import { Viewer } from '@mapilio/viewer';

const viewer = new Viewer({ container: 'viewer', image: '7490662', clickToGo: false });

viewer.on('sceneclick', ({ bearing, ground }) => {
  console.log(Math.round(bearing), ground ? `${ground.distance.toFixed(1)} m away` : 'no ground within 30 m');
});
```

`ground` is a measurement, so it ends at 30 m, where a pixel begins to cover too much of the road. A press reaches farther. With `clickToGo` on, the event also has `targetImageId`, the image that the press leads to.

A press waits a quarter of a second for a second one, because a double click zooms. `doubleClickZoom: false` removes the wait.

## Keys

Keys work while the picture or one of the viewer's buttons has the focus. They never act on the rest of the page. The arrow keys turn and walk, Page Up and Page Down follow the sequence, and `?` opens the list of keys. [Accessibility](../accessibility.md#keyboard) has a table for your visitors, [the reference](../reference/core.md#keys) the names of all actions.

Give a map to change them. Names are those of `KeyboardEvent.key`, with `Shift+` in front where needed. An action that you leave out keeps its keys, and `false` takes them away:

```js
import { Viewer } from '@mapilio/viewer';

const viewer = new Viewer({
  container: 'viewer',
  image: '7490662',
  keyboard: { next: ['PageDown', 'n'], prev: ['PageUp', 'p'], togglePlay: false },
});

console.log(viewer.getKeyMap().next); // ['PageDown', 'n']
```

A key that you give to one action is taken from the default of another. `keyboard: false` switches all keys off. Combinations with Ctrl, Alt or Command are always left to the browser.

## step()

```js
import { Viewer } from '@mapilio/viewer';

const viewer = new Viewer({ container: 'viewer', image: '7490662' });

const image = await viewer.step('left');
console.log(image ? `Now at ${image.id}` : 'No way to the left');
```

| Direction | Which link it takes |
| --- | --- |
| `'forward'`, `'back'` | The one nearest to where you look, or to the opposite, within 60° |
| `'left'`, `'right'` | The one nearest to that side, within 30° |
| `'next'`, `'prev'` | The one of that kind, whatever the view |

It waits until the links are known, and resolves with `null` if none fits.

## moveTo()

```js
import { Viewer } from '@mapilio/viewer';

const viewer = new Viewer({ container: 'viewer', image: '7490662' });

await viewer.moveTo('7490663', { view: { bearing: 90, fov: 60 } });
await viewer.moveTo({ lngLat: viewer.getImage().lngLat, radius: 30 });
```

| Target | Goes to |
| --- | --- |
| `'7490663'`, `7490663` or `{ imageId }` | That image |
| `{ lngLat, radius, prefer }` | An image within `radius` metres, 50 by default. `prefer: 'best'` takes a panorama before a flat photo, then the newest, then the nearest. `'nearest'` looks at the distance alone |
| `{ sequenceId, position }` | A place in a sequence, counted from 0 |

| Option | Default | Meaning |
| --- | --- | --- |
| `keepView` | `true` | [What stays](#what-stays-from-one-image-to-the-next) from one image to the next |
| `view` | | `bearing`, `pitch` and `fov` to end on. What you leave out follows `keepView` |
| `lookAt` | | A `[lng, lat]` to face on arrival |
| `transition` | `'auto'` | `'auto'` walks between neighbours and fades otherwise. `'fade'`, `'cut'` |
| `signal` | | An `AbortSignal` |

The promise resolves with the new image once it is on screen. If another move begins first, it rejects with the code `superseded`: the last call wins. A move to the image that is already open resolves at once and sends no events. If a move fails, the old image stays.

## Events of a move

`navigate` begins and ends a move, `image` says that another image is the current one, and `load` how far its picture has come. [The reference](../reference/viewer.md#order) has the order.

Use `image` to update a caption or a map, and `navigate` for progress and analytics:

```js
import { Viewer } from '@mapilio/viewer';

const viewer = new Viewer({ container: 'viewer', image: '7490662' });

viewer.on('image', ({ image }) => {
  document.title = `${image.id}, ${image.capturedAt?.slice(0, 10) ?? 'no date'}`;
});
viewer.on('navigate', ({ phase, cause, to, error }) => {
  if (phase !== 'start') console.log(cause, phase, to, error?.code);
});
```

## What stays from one image to the next

| | Stays |
| --- | --- |
| Direction | The bearing and pitch you look at. If you look at a house to the east, you still look east after the step |
| Between two flat photos | The place in the picture. If you look at the left edge, you do so again |
| Field of view | Only if somebody chose it by zooming or with `setView()`. Otherwise each image opens at its own: 100° for a panorama, and for a flat photo [what suits the frame](interface-and-theming.md#flat-photos-in-the-frame) |
| With an unknown direction | The place in the picture as well |

`keepView: false` opens the image as if it were the first one: a panorama faces the way the camera moved.

## Links to a view

The viewer never writes the address of the page. It gives you what belongs into it:

```js
import { Viewer, applyUrlState, parseUrlState } from '@mapilio/viewer';

const { target, view, lookAt, options } = parseUrlState(location.search);
const viewer = new Viewer({ container: 'viewer', ...options, target: target ?? '7490662', view });
if (lookAt) viewer.once('image', () => viewer.lookAt(lookAt).catch(() => {}));

viewer.on('view', ({ moving, imageId }) => {
  if (!moving && imageId) history.replaceState(null, '', viewer.getPermalink());
});
addEventListener('popstate', () => applyUrlState(viewer, parseUrlState(location.search)));
```

`getPermalink()` returns the address of the page with `image`, `bearing`, `pitch` and `fov` set and every other parameter as it was. Pass another base to point elsewhere.

`parseUrlState()` leaves out what it does not know or cannot read, and never throws. [URL](../reference/url.md) lists all parameters, also those of older Mapilio links.

Next: [Dates and playback](dates-and-playback.md).
