# Theming

The interface lives in a shadow root. CSS custom properties, parts and slots are the ways in. Their names are public and follow the version number; everything else inside may change in any release. [The guide](../guides/interface-and-theming.md) shows them in use.

```css
.mapilio-viewer {
  --mv-color-accent: #b3261e;
  --mv-radius: 2px;
}

.mapilio-viewer::part(attribution) {
  letter-spacing: 0.02em;
}
```

`.mapilio-viewer` is the element that the viewer puts into your container. With the custom element the selector is `mapilio-viewer`, with React the class of the component.

## Custom properties

Set them on the viewer or on anything around it.

| Property | Default | For |
|---|---|---|
| `--mv-color-accent` | `#0056f1` | The main button of a message. In a [shade that stands out](#the-accent-colour) also switches that are on, the loading bar and focus in lists |
| `--mv-color-fg` | `#fff` on controls, `#1f2328` in lists, dark `#f0f2f5` | Text and icons |
| `--mv-color-bg` | `rgba(32, 33, 36, .86)` for controls, `#fff` for lists, dark `#1c1f24` | Surfaces |
| `--mv-color-focus` | `#fff` on controls and around the picture, in lists the accent | Focus rings |
| `--mv-color-scrim` | `rgba(0, 0, 0, .5)` | Behind the list of keys |
| `--mv-font` | The font of the system | Font family |
| `--mv-font-size` | `12px`, touch `13px` | Text |
| `--mv-radius` | `8px` for controls, `6px` in lists | Corners |
| `--mv-control-size` | `40px`, touch `44px`, small viewers `32px` | Buttons. At least `24px`, and `44px` for touch |
| `--mv-gap` | `8px` between controls, `12px` to the edge | Distances |
| `--mv-marker-color` * | `rgba(255, 255, 255, .92)` | Arrows along the road |
| `--mv-marker-branch-color` * | `rgba(255, 255, 255, .92)` | Arrows into another road |
| `--mv-cursor-color` * | `#fff` | The mark under the pointer on the ground |
| `--mv-overlay-stroke` * | `#fff` | Lines of [overlays](overlays.md) |
| `--mv-overlay-halo` * | `rgba(0, 0, 0, .6)` | Under those lines |
| `--mv-overlay-fill` * | `transparent` | Areas of overlays |
| `--mv-safe-top`, `--mv-safe-right`, `--mv-safe-bottom`, `--mv-safe-left` | `0px`, in full screen the safe area of the screen | Edges that the controls keep clear of, for example of a notch |
| `--mv-z-index` | `2147483647` | The box over the page, where the browser has neither full screen nor `<dialog>` |

The ones with a star are drawn on a canvas, and so is the focus ring of an arrow or an overlay. The viewer reads them at the start and when the theme changes. After any other change call `viewer.refreshTheme()`.

A light or dark theme comes with the option [`theme`](viewer.md#interface). It changes lists and messages; the controls on the photo stay dark.

### The accent colour

The main button of a message has the colour as you wrote it, with black or white text on it, whichever is easier to read. Elsewhere the viewer adapts it to the theme: a light colour becomes darker on white lists, and in the dark theme it becomes lighter.

## Parts

| Part | Element |
|---|---|
| `root` | The box around the interface |
| `stage` | The picture |
| `poster` | The preview with `start: 'poster'` |
| `top-start`, `top-end`, `bottom-start`, `bottom-end` | The four corners |
| `controls` | A group of buttons |
| `button` | Every button |
| `scrubber` | The slider |
| `attribution` | Source, date and licence |
| `rail`, `rail-item` | The list of days, and a day in it |
| `status` | Messages |
| `hint` | Short notes |
| `dialog` | The list of keys |
| `marking` | The line of help and the bar while somebody marks a face or a number plate |

A button also has a part of its own: `prev`, `play`, `next`, `compass`, `zoom-in`, `zoom-out`, `turn-left`, `turn-right`, `tilt-up`, `tilt-down`, `speed`, `hd`, `quality`, `rail-button`, `detections`, `motion`, `fullscreen`, `share`, `report`, `blur`, `kind`, `add`, `remove`, `send`, `help`, `more`, `start`, `retry` or `close`.

## Slots

A child of the viewer element with one of these in `slot` stands beside the controls of that corner:

| Slot | Order in that corner |
|---|---|
| `top-start` | The card with the attribution, then your elements below it |
| `top-end` | Your elements, HD, "More", full screen, then the slot `close` |
| `close` | The corner itself. The place for a button that closes the viewer |
| `bottom-start` | Previous, play, next, the slider, then your elements |
| `bottom-end` | Your elements, then the column with compass and zoom |

"Start" is the left side, and the right side where the text runs [from right to left](../guides/languages.md#right-to-left).

Inside a slot `--mv-control-size` is the size the buttons of the viewer have at that moment: 40, 44 or 32 px, or what you have set. [A button that looks like them](../guides/interface-and-theming.md#your-own-elements-beside-the-controls) takes its width and height from it.
