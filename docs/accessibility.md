# Accessibility

The whole viewer works with a keyboard, and what is drawn on the photo has a text for screen readers. No screen reader has been used on it yet: see [what was tested](#what-was-tested).

## What your page adds

```html
<h2 id="place">The market hall</h2>
<div id="viewer" style="height: 480px"></div>

<script type="module">
  import { Viewer } from '@mapilio/viewer';

  const viewer = new Viewer({
    container: 'viewer',
    image: '7490662',
    label: 'Street in front of the market hall',
    describe: (image) => (image.id === '7490662' ? 'A tram stop on a paved square, with the market hall behind it.' : null),
  });
</script>
```

`label` is the name of the viewer. Without it every viewer is called "Street-level photo", which does not help on a page with three of them.

`describe` is the text alternative of a photo. The viewer knows when and where a picture was taken but not what is in it. If you know, say so here, or as `description` in a list of [your own images](guides/your-own-images.md). For `null` the viewer makes a sentence: "Street-level photo, taken Jun 14, 2025, facing east, longitude 28.97736, latitude 41.00786".

The language is that of the page's `lang`, if the viewer has it. English is always there. [Languages](guides/languages.md) says how to add others.

## Keyboard

The picture is one stop of the Tab key. These keys work while the picture or one of the viewer's buttons has the focus:

| Key | What it does |
|---|---|
| Left, Right | Turn |
| Shift with Up, Down | Look up and down |
| Up, Down | Go forward, go back |
| Page Down, Page Up | Next photo, previous photo |
| `+`, `-` | Zoom |
| Home | The view the photo opened with |
| Space | Play or pause |
| `?` | List of the keys |
| Escape | Closes a list, ends marking, then full screen |

A button keeps the keys it needs itself: Enter and Space, and within a group the arrow keys, Home and End. After a press with the mouse or a finger the arrow keys turn the picture again. Combinations with Ctrl, Alt or Command stay with the browser. Keys outside the viewer are never touched.

`keyboard` changes keys or turns them off, by the [names of the actions](reference/core.md#keys). The buttons work without them; those that turn and tilt are in the list behind "More".

```js
import { Viewer } from '@mapilio/viewer';

const viewer = new Viewer({
  container: 'viewer',
  image: '7490662',
  keyboard: { next: ['n'], prev: ['p'], togglePlay: false },
});
```

After the picture, Tab goes to the arrows, then to the controls. All arrows together are one stop, and so are all overlays; the arrow keys, Home and End move within them. Of a layer with many objects 40 are offered at a time, and a last button brings more.

Lists open with Enter or Space and take the focus. Up and Down go from row to row, Left and Right along the buttons in a row. Escape closes the list and gives the focus back. If the control that has the focus goes away, because the next photo has no other dates for example, the picture gets the focus.

To [blur a face or plate](guides/interface-and-theming.md#faces-and-plates), "Add a box" puts a box in the middle and gives it the focus:

| Key | What it does to the box |
|---|---|
| Arrow keys | Move it |
| Shift with an arrow key | Change its size |
| Delete, Backspace | Remove it |
| Tab | The button that removes it, then the next box |

From everywhere else the arrow keys turn and tilt the view, and no key leads to another photo while somebody marks.

`viewer.focus()` puts the focus on the picture. Call it after an action of the visitor that opens the viewer, not when the page loads.

## What a screen reader hears

The picture is a region with the name from `label`. In it are the description of the photo and a button for each arrow, such as "Go forward, 12 m".

Changes are announced politely, when the reader has finished its sentence:

| When | Announcement |
|---|---|
| A move ends | "Moved 12 m north-east, photo 34 of 210, May 2026" |
| Playback starts, stops or reaches the end | "Playback started", "Playback stopped", "End of coverage" |
| There is no arrow in that direction | "No photo here" |
| The connection turns HD off, and on again, for the first time | "Slow connection, HD is off", "HD is on again" |
| Something fails | The message that is on the screen |
| A face or a plate is marked | How to do it, what a new box is, that one was removed, that there are ten already, and whether it was sent |

The photos that pass during playback are not announced one by one.

## Overlays of your own

What is drawn on the photo needs a text, and only you know it. `label` is shown beside the object and names the hidden button that stands for it. For the shapes of a `GeoJsonLayer` use `featureLabel`, for classes of a `DetectionsLayer` use `labels`.

```js
import { Box, Marker, Viewer } from '@mapilio/viewer';

const viewer = new Viewer({ container: 'viewer', image: '7490662' });

viewer.addOverlay(new Box({ imageId: '7490662', box: [0.52, 0.42, 0.56, 0.48], label: 'Speed limit 30' }));

const pin = document.createElement('button');
pin.textContent = 'Town hall';
viewer.addOverlay(new Marker({ position: { space: 'sphere', yaw: 10, pitch: 5 }, element: pin }));
```

A marker with an `element` gets no hidden button, because your element is in the page itself. Make it a real `button` or link if it can be pressed, at least 24 px in size. A `CustomLayer` is a drawing and gets a button only with a `label`.

With `interactive: false` an overlay has no button either. Then say in the text of your page what it shows.

## Sizes, colours and movement

Controls are 40 px high, 44 px on touch devices and 32 px in small frames, where a finger still has 44 px around each. Rows of lists are 32 px, 28 px in small frames and 44 px on touch devices. Nothing is under 24 px.

Texts have a contrast of more than 4.5 to 1 and icons of more than 3 to 1, in both themes, on a white and on a black photo. If you set colours, [measure them again](guides/interface-and-theming.md). Captions of your overlays and markers of your own stand on the photo, so give them a background.

With "increase contrast" in the system, the surfaces lose their transparency. With forced colours they get borders.

With "reduce motion" nothing glides: photos fade instead of walking, turns are instant, buttons and lists do not animate, and `autoplay` is ignored. Playback still works when the visitor presses Play. `reducedMotion: true` does the same for everybody, for a switch in your page.

Nothing depends on turning a phone, on two fingers or on dragging. There is a button or a key for each.

## Without WebGL 2

The page shows the photo as a normal image with its text alternative, and the buttons for the previous and the next photo. Turning, zooming and the arrows are gone.

## What was tested

| What | How |
|---|---|
| Rules that a program can check | axe 4.14 with `target-size`, in 12 states of the interface, each in four combinations of size, theme and photo. No findings |
| Contrast | Measured from screenshots, in both themes on a white and a black photo |
| Keys, order of the focus, roles, names and announcements | Tests in Chromium, Firefox and WebKit |
| Forced colours | A test in Chromium |
| Screen readers such as NVDA, JAWS, VoiceOver and TalkBack | Not tested |
| Voice control, switches, magnifiers | Not tested |
| People who depend on these things | Nobody has been asked yet |

Programs find only a part of the problems. If something does not work with the tools you use, please [open an issue](https://github.com/mapilio/Viewer-SDK/issues) and name the browser and the tool.
