# Dates and playback

## Other dates

If the same street was recorded on several days, the date in the corner opens a list of them. Picking one goes to that day's image at the same place and keeps the direction you look in. Nothing has to be set up: the viewer finds the other days itself, from positions and capture times.

![A flat photo of a road with vans waiting in the lanes, and an open list of dates of which one is ticked](../images/dates.jpg)

```js
import { Viewer } from '@mapilio/viewer';

const viewer = new Viewer({ container: 'viewer', image: '7490662' });

viewer.on('alternates', ({ alternates }) => {
  console.log('This image:', alternates.current);
  for (const day of alternates.days) console.log(day.date, day.imageId, day.items.length);
});
```

`days` starts with the newest. `imageId` stands for the day: of all its images here, the one that was taken while moving the same way, then the nearest. `items` lists up to ten of them. There are 30 days at most, and `hasMore` says when some were left out.

An image counts as another date when it lies close by, at most 12 m to the side of yours, and its sequence runs along the same street in either direction. A crossing street does not count, and neither do the images next to yours in the same sequence.

A day is the date as the provider writes it. The viewer does not convert time zones, because many archives do not say which one a time is in. Images without a date are left out.

To build a list of your own, switch off the one in the corner and call `moveTo()`:

```html
<div id="viewer" style="height: 480px"></div>
<select id="days" aria-label="Date"></select>
```

```js
import { Viewer } from '@mapilio/viewer';

const viewer = new Viewer({ container: 'viewer', image: '7490662', controls: { dateRail: false } });
const days = document.querySelector('#days');

viewer.on('alternates', ({ imageId, alternates }) => {
  days.replaceChildren(
    new Option(alternates.current ?? 'No date', imageId),
    ...alternates.days.filter((day) => day.date !== alternates.current).map((day) => new Option(day.date, day.imageId)),
  );
});
days.addEventListener('change', () => viewer.moveTo(days.value).catch(console.warn));
```

`timeTravel: false` leaves out the list and the work behind it.

## Playback

Playback follows the sequence like a film. The play button, the space key and `play()` start it.

```js
import { Viewer } from '@mapilio/viewer';

const viewer = new Viewer({ container: 'viewer', image: '7490662', controls: { scrubber: true } });

viewer.on('playback', ({ state, speed, direction, buffering }) => {
  console.log(state, `${speed}x`, direction, buffering ? 'waiting for an image' : '');
});
viewer.play({ speed: 2 });
```

| Call or option | Meaning |
| --- | --- |
| `play({ speed, direction })` | `speed` is 1, 2 or 4, `direction` is `'forward'` or `'back'`. Called before the first image is there, it starts with it |
| `pause()` | Stops at the image that is open |
| `setOptions({ speed: 4 })` | Changes the speed while it plays |
| `getPlayback()` | The state now, the same object as in the event |
| `autoplay: true` | Starts after the first image. Has no effect for visitors who asked their system for less motion |
| `controls: { scrubber: true }` | A slider for the place in the sequence. Off by default, and shown only where the viewer is at least 480 px wide |

The speed is one over the ground: 8 metres of road per second at 1×, 16 at 2× and 32 at 4×. Where the images lie close together, playback leaves some of them out to keep it. How many depends on how fast they load, and on a slow line it leaves out more. It never leaves out more than 40 metres of road, and in a bend it leaves out fewer images, so that no corner is skipped. Previous and next still go to every image.

An image stays for 120 ms at least and 1.5 s at most, whatever the distance. If the next one is not there yet, `buffering` turns `true` and the picture waits. An image that cannot be loaded is passed over, and so is one that is a second and a half late while a later one is there. After three failures in a row playback pauses.

An `image` event comes for each image that is shown, which can be several a second. Do nothing slow in the listener while `getPlayback().state` is `'playing'`.

Where the sequence ends, playback goes on into one that continues it. If there is none, the state becomes `'ended'`. Any other move pauses it, and so does a press on an arrow. Dragging does not: you can look around while it plays, and the view turns with the road.

While it plays the viewer loads no tiles, so the picture is as sharp as the base of each image. The detail follows when it pauses.

Next: [Overlays and detections](overlays-and-detections.md).
