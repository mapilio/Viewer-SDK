# Interface and theming

The viewer comes with an interface: arrows on the road, a card with the source and the date of the photo, and a few controls at the edges. You choose which of them appear, how they look, and what else stands beside them.

```html
<div id="street" style="height: 480px"></div>

<script type="module">
  import { Viewer } from '@mapilio/viewer';

  const viewer = new Viewer({
    container: 'street',
    image: 7490662,
    controls: { scrubber: true, share: false },
    theme: 'dark',
  });
</script>
```

The container needs a height. The viewer fills it and follows its size.

The short scripts further down go on with this `viewer`. Every option here can be changed later with `viewer.setOptions()`, for example `viewer.setOptions({ controls: { share: true } })`. The object you pass as `controls` replaces the one before.

## How much interface

| `ui` | What the visitor sees |
|---|---|
| `'full'` | Everything in the table below, as far as the viewer has a use for it. This is the default. |
| `'minimal'` | The attribution, messages, and the buttons for the previous and the next photo. |
| `'none'` | The photo and the arrows on the road. You build the rest, see [an interface of your own](#an-interface-of-your-own). |

## Controls

`controls` switches single controls on or off and wins over `ui`. With `ui: 'minimal'`, `controls: { play: true }` adds the play button. With `ui: 'full'`, `controls: { compass: false }` takes the compass away.

| Name | What it is | When it appears |
|---|---|---|
| `step` | Previous photo, next photo | Always. A button without a photo behind it is dimmed. |
| `play` | Play or pause, and the speed (1×, 2×, 4×) under "More" | Always. The play button is dimmed at the end of a sequence that nothing continues. The pause button also shows while something plays with `ui: 'minimal'`, unless `play` is `false`. |
| `dateRail` | "More dates" on the card, which opens the list of other days at this place | When there are photos from other days. |
| `compass` | Compass; a press turns the view to north | When the direction of the photo is known. It does nothing over a flat photo. |
| `zoom` | Zoom in, zoom out | Always. On touch screens the buttons are under "More". |
| `look` | Four buttons under "More" that turn and tilt the view by 15° | Always. They are the way to look around without dragging. |
| `scrubber` | Slider with the place of the photo in its sequence | Off unless you ask for it. The viewer has to be at least 480 px wide. |
| `detections` | Switch under "More" for the objects found in the photo | When the provider knows what is in its images. |
| `quality` | The HD button, and "Photo quality" (Auto, HD, SD) under "More" | Always. The choice holds for every photo. Where the base is enough for the view, as in a small frame, you see the difference once you zoom in. |
| `fullscreen` | Full screen | When the page may go full screen, see [embedding](embedding.md) for frames. |
| `motion` | Switch under "More" that lets the view follow the device | On touch devices with motion sensors, on a page served over HTTPS. |
| `share` | "Share", or "Copy link" where the browser has no share sheet | When either of the two is possible. |
| `report` | "Report photo" under "More" | When you set `onReport` or the provider has an address for reports. |
| `blur` | "Blur a face or plate" under "More", see [below](#faces-and-plates) | When you set `onBlurRequest` or the provider takes such requests, as `mapilio()` does. |
| `help` | List of the keys under "More" | On devices with a mouse or trackpad, unless `keyboard` is `false`. |

`compass`, `zoom`, `look`, `quality` and `motion` need WebGL 2. In a browser without it the viewer shows a still photo and says so.

The arrows on the road are not a control. `linkMarkers` moves them to the lower edge (`'pad'`) or removes them (`'none'`); the default is `'road'`.

### Faces and plates

![A box drawn around the number plate of a van. A bar at the top says what to do, and one at the bottom has a choice between face and number plate, a button to add a box and one to send](../images/mark.jpg)

Not every face and number plate is blurred. With "Blur a face or plate" visitors draw a box around one, or tap it on a phone, and send it. The interface blurs the place on their screen at once, for as long as the viewer exists; for everybody else it is blurred after the provider has dealt with the request. From and to such a photo the picture changes without a transition, which would show the place again. A picture from `snapshot()` still shows it. While somebody marks, the other controls, the arrows and your overlays are hidden.

`mapilio()` sends the request to Mapilio. To take it yourself:

```js
import { Viewer } from '@mapilio/viewer';

const viewer = new Viewer({
  container: 'viewer',
  image: '7490662',
  onBlurRequest: async ({ image, areas }) => {
    const response = await fetch('/blur-requests', { method: 'POST', body: JSON.stringify({ image: image.id, areas }) });
    if (!response.ok) throw new Error('Not taken');
  },
});
```

`areas` has up to ten places with `kind`, `'face'` or `'plate'`, and `box`, from 0 to 1 of the stored image. If the promise rejects, the visitor reads "Could not be sent. Try again." and keeps the boxes. `controls: { blur: false }` takes the entry away.

### Attribution

The card with the source, the date and the licence has no switch: it is there with `'full'` and with `'minimal'`, and hidden only while there is no source, date or licence to show. Data and photos have authors, and most licences ask for their names. A name for the contributor can come from your page:

```js
import { Viewer } from '@mapilio/viewer';

const viewer = new Viewer({
  container: 'street',
  image: 7490662,
  contributorName: (image) => (image.contributor?.id ? `Contributor ${image.contributor.id}` : null),
});
```

The function may return a promise.

## Small frames

The interface looks at the size of the viewer, not of the window.

| Size of the viewer | What changes |
|---|---|
| Under 600 px wide | Full screen moves into "More", where it comes first. |
| Under 480 px wide | The slider goes. |
| At most 400 × 320 px | Controls shrink from 40 to 32 px, zoom moves into "More" as well, the HD button leaves its place to "Photo quality" there, and the button for other dates keeps only its icon. |
| Any size, on a touch screen | Controls are 44 px. In the smallest frames they are drawn smaller and still answer to 44 px. |

## Flat photos in the frame

A panorama fills any frame. A flat photo has a shape of its own, and `photoFit` says how it opens:

| `photoFit` | What the visitor sees first |
|---|---|
| `'auto'` | The photo fills the frame if that cuts off an eighth of it at most. Otherwise all of it is in view. Where that would be a narrow strip, as on a phone held upright, it goes halfway: the photo covers as much of the screen as the screen shows of the photo. The default |
| `'contain'` | All of the photo |
| `'cover'` | The photo fills the frame, whatever is cut off |

The visitor can drag to the parts beside the frame and zoom out until all of the photo is in view. Once somebody has zoomed, the zoom stays from photo to photo.

The limits of the zoom come first: a small photo in a large frame is not stretched beyond `maxScale`, and a long one is not opened closer than `minFov`, also with `'cover'`.

## Colours, sizes and fonts

The interface lives in a shadow root, so the styles of your page do not reach it. CSS custom properties do. Set them on the viewer or on anything around it:

```css
.mapilio-viewer {
  --mv-color-accent: #b3261e;
  --mv-radius: 2px;
  --mv-font: Georgia, serif;
}
```

`.mapilio-viewer` is the element the viewer puts into your container. If you use the custom element, the selector is `mapilio-viewer`.

The ones you need most are `--mv-color-accent`, `--mv-color-fg` with `--mv-color-bg`, `--mv-font`, `--mv-radius` and `--mv-control-size`. [The reference](../reference/theming.md#custom-properties) has all of them with their defaults, also those for overlays and for the mark on the ground.

The accent is the colour of switches that are on and of the main button of a message. The button has it as you wrote it. For the rest the viewer [adapts the shade](../reference/theming.md#the-accent-colour) to the light or dark list.

`--mv-color-fg` and `--mv-color-bg` apply to controls and lists alike. Set both or neither, and check the contrast on a bright and on a dark photo.

The arrows, the mark on the ground, the overlays and the focus rings of these are drawn on a canvas. The viewer reads their colours at the start and when the theme changes. After you change one of those properties, call `refreshTheme()`:

```js
viewer.element.style.setProperty('--mv-marker-color', '#ffd24a');
viewer.refreshTheme();
```

## Light and dark

`theme` is `'auto'`, `'light'` or `'dark'`. `'auto'` follows the setting of the system.

The controls on the photo are dark in both themes, because they have to be readable on any photo. The theme changes what opens from them: lists, messages, hints and the list of keys. The viewer does not know about a theme switch of your page, so pass the choice on with `viewer.setOptions({ theme: 'dark' })`.

## Styling single parts

Where the properties are not enough, `::part()` reaches the elements themselves:

```css
.mapilio-viewer::part(attribution) {
  letter-spacing: 0.02em;
}
.mapilio-viewer::part(play) {
  background-color: #b3261e;
}
```

Every button has the part `button` and one of its own, such as `play`, `compass` or `zoom-in`. The card is `attribution`, the picture `stage`, and the box around the whole interface `root`. [All parts](../reference/theming.md#parts) are in the reference.

Names of parts and custom properties are public and follow the version number. Everything else inside the shadow root may change in any release.

## Your own elements beside the controls

Each corner has a slot of the same name. A child of `viewer.element` with that slot is placed into the row and keeps clear of the controls. A button that closes the viewer has the slot `close`, in the corner itself:

```js
const button = document.createElement('button');
button.slot = 'close';
button.textContent = 'Close';
button.addEventListener('click', () => viewer.destroy());
viewer.element.append(button);
```

The button is an element of your page: your styles apply to it, and the viewer leaves its look alone. A row stretches its children to one height; `align-self: flex-start` keeps the height of your own. With the custom element you write the child into the markup:

```html
<mapilio-viewer image="7490662">
  <button slot="close" type="button">Close</button>
</mapilio-viewer>
```

These styles make a button with an icon look like those of the viewer. In a slot, `--mv-control-size` is the size its buttons have at that moment:

```css
.photo-button {
  display: grid;
  place-items: center;
  width: var(--mv-control-size);
  height: var(--mv-control-size);
  padding: 0;
  border: 0;
  border-radius: 8px;
  color: #fff;
  background: rgba(32, 33, 36, .86);
  cursor: pointer;
}
.photo-button svg { width: 50%; }
.photo-button:focus-visible { outline: 2px solid #fff; outline-offset: -3px; }
```

Children without a `slot` attribute show only when no viewer can be started.

Where it gets narrow the text of the card takes more lines. After that your elements go under "More" and the slot `close`, and at last the card goes under them. An element wider than the viewer is cut off, so let it wrap or shrink.

[The reference](../reference/theming.md#slots) says in which order things stand in each corner.

## Making room for something of the page

If your page lays its own panel over the photo, give the corner some padding. The controls move, and the arrows on the road keep clear of them:

```css
.mapilio-viewer::part(bottom-start),
.mapilio-viewer::part(bottom-end) {
  padding-bottom: 72px;
}
.mapilio-viewer::part(top-start) {
  padding-left: 56px;
}
```

The arrows give way for at most half the height of the viewer.

## Screens with a notch

In full screen the controls keep clear of a notch and of the bar at the lower edge. The browser only says how large they are if the page asks to be drawn below them, with `viewport-fit=cover`:

```html
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
```

If the viewer fills such a page without being in full screen, pass the sizes on:

```css
.mapilio-viewer {
  --mv-safe-top: env(safe-area-inset-top, 0px);
  --mv-safe-right: env(safe-area-inset-right, 0px);
  --mv-safe-bottom: env(safe-area-inset-bottom, 0px);
  --mv-safe-left: env(safe-area-inset-left, 0px);
}
```

Any other length works too. The photo still reaches to the edges; only the controls and the arrows move.

## An interface of your own

With `ui: 'none'` the photo, the arrows, the keys and the announcements for screen readers stay. Buttons, the attribution and the messages are yours.

```html
<style>
  #street { height: 480px; }
  #bar { display: flex; gap: 8px; align-items: center; padding: 8px; }
  #credit { margin-inline-start: auto; }
</style>

<div id="street"></div>
<div id="bar">
  <button id="prev" type="button">Previous</button>
  <button id="play" type="button">Play</button>
  <button id="next" type="button">Next</button>
  <label>Date <select id="days"></select></label>
  <span id="message" role="status"></span>
  <span id="credit"></span>
</div>

<script type="module">
  import { Viewer } from '@mapilio/viewer';

  const viewer = new Viewer({ container: 'street', image: 7490662, ui: 'none' });
  const $ = (id) => document.getElementById(id);

  $('prev').onclick = () => viewer.step('prev');
  $('next').onclick = () => viewer.step('next');
  $('play').onclick = () => (viewer.getPlayback().state === 'playing' ? viewer.pause() : viewer.play());

  viewer.on('image', ({ image }) => {
    $('credit').textContent = [
      image.attribution ?? viewer.provider.attribution,
      image.contributor?.name,
      image.capturedAt?.slice(0, 10),
      image.license?.name ?? image.license?.id,
    ].filter(Boolean).join(' · ');
  });

  viewer.on('links', ({ links }) => {
    $('prev').disabled = !links.some((link) => link.kind === 'prev');
    $('next').disabled = !links.some((link) => link.kind === 'next');
  });

  viewer.on('playback', ({ state }) => {
    $('play').textContent = state === 'playing' ? 'Pause' : 'Play';
  });

  viewer.on('alternates', ({ alternates }) => {
    const other = alternates.days.filter((day) => day.date !== alternates.current);
    $('days').replaceChildren(
      new Option(alternates.current ?? 'This photo', ''),
      ...other.map((day) => new Option(day.date, day.imageId)),
    );
  });
  $('days').onchange = ({ target }) => target.value && viewer.moveTo(target.value);

  viewer.on('navigate', ({ phase, error }) => {
    if (phase === 'start') $('message').textContent = '';
    if (phase === 'cancel' && error && error.code !== 'superseded') $('message').textContent = 'This photo is not available';
  });
</script>
```

- Show the attribution. With `ui: 'none'` that is up to you. `image.attribution` and `viewer.provider.attribution` hold the text, `image.license` the licence.
- A press on an arrow, on the road or on a key moves the viewer as well, so follow the events instead of your own buttons.
- `viewer.getCapabilities()` tells you which buttons make sense here: full screen, motion, sharing and reports are not available everywhere.

The key for the list of keys has nothing to open now. Listen for it if you have a list of your own:

```js
viewer.core.on('keyaction', ({ action }) => {
  if (action === 'help') console.log(viewer.getKeyMap());
});
```

If you need no navigation at all, only a picture to look around in, the core without an interface is smaller: `import { CoreViewer } from '@mapilio/viewer/core'`.

[Languages](languages.md) covers the texts of the interface, [accessibility](../accessibility.md) the keys and what a screen reader hears.
