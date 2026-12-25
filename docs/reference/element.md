# Element

`<mapilio-viewer>` is the [viewer](viewer.md) as a custom element. Every option is a property, and nearly every one that can be written as text is an attribute too.

```html
<script type="module">
  import '@mapilio/viewer/element';
</script>

<mapilio-viewer image="7490662" bearing="90" theme="dark">
  <a href="https://mapilio.com/app?pId=7490662">Open this image on Mapilio</a>
</mapilio-viewer>
```

The import registers the element, unless the page has already given that name to something else. `mapilio-viewer.min.js` does it too. The class is exported as `MapilioViewerElement`, together with the [errors](errors.md).

The element is as wide as its parent and 16:9 high. Give it a `height` in CSS for another shape. This rule keeps its place free until the script has run:

```css
mapilio-viewer:not(:defined) {
  display: block;
  aspect-ratio: 16 / 9;
}
```

## Attributes

| Attribute | Property | Value |
|---|---|---|
| `image` | `image` | Id of the image |
| `sequence`, `position` | `sequence`, `position` | Id of a sequence, and the place in it from 0 |
| `lnglat` | `lngLat` | `13.4,52.5`, longitude first. `latlng` takes the two the other way round |
| `bearing`, `pitch`, `fov` | the same | The first view, in degrees |
| `start` | `start` | `auto`, `eager`, `poster` |
| `ui` | `ui` | `full`, `minimal`, `none` |
| `controls` | `controls` | Names with spaces between them; a minus hides one: `scrubber -share` |
| `theme` | `theme` | `auto`, `light`, `dark` |
| `lang` | `lang` | Language tag. `locale` is another name for it |
| `label` | `label` | Name for screen readers |
| `units` | `units` | `metric`, `imperial` |
| `gesture` | `gesture` | `auto`, `greedy`, `cooperative` |
| `link-markers` | `linkMarkers` | `road`, `pad`, `none` |
| `photo-fit` | `photoFit` | `auto`, `contain`, `cover` |
| `click-to-go` | `clickToGo` | Yes, no, or `ground` |
| `transition` | `transition` | `auto`, `fade`, `cut` |
| `quality` | `quality` | `auto`, `high`, `low` |
| `autoplay` | `autoplay` | Yes or no |
| `speed` | `speed` | `1`, `2`, `4` |
| `time-travel`, `prefetch`, `keyboard`, `wheel`, `inertia`, `double-click-zoom` | `timeTravel`, `prefetch`, `keyboard`, `wheel`, `inertia`, `doubleClickZoom` | Yes or no |
| `reduced-motion` | `reducedMotion` | Yes, no, or `auto` |
| `rest-pitch` | `restPitch` | Degrees or `auto` |
| `min-fov`, `max-fov`, `max-scale`, `max-pixel-ratio`, `memory-budget` | `minFov`, `maxFov`, `maxScale`, `maxPixelRatio`, `memoryBudget` | Numbers |
| `device-class` | `deviceClass` | `auto`, `low`, `mid`, `high` |

Yes is an empty value, `1` or `true`. No is `0` or `false`, so write `wheel="false"`: leaving the attribute out gives the default. A value that cannot be read counts as left out.

The meaning and the default of each are those of the [option](viewer.md#options). When several of them name a first image, `image` comes before `sequence`, and that before `lnglat`.

## Properties only

`provider`, `strings`, `poseCorrections`, `contributorName`, `describe`, `transformRequest`, `onReport`, `onBlurRequest`, `onShare`, `onLink` and `shareUrl` hold objects and functions, so they have no attribute. `powerPreference` and the `radius` of a place are missing from the element.

`viewer` is the [`Viewer`](viewer.md) inside, for its methods. It is `null` while the element is not in a page.

```js
import '@mapilio/viewer/element';
import { staticProvider } from '@mapilio/viewer/providers';

const element = document.createElement('mapilio-viewer');
element.provider = staticProvider({
  items: [{ id: 'gate', lngLat: [13.4, 52.5], url: '/photos/gate.jpg', projection: 'equirectangular' }],
});
element.image = 'gate';
document.body.append(element);

const viewer = await element.whenReady();
await viewer.setView({ bearing: 45 });
```

`whenReady()` resolves with the viewer once the element is in the page and ready. It does not wait for an image.

## Changing it

A new `image`, `sequence`, `position` or `lnglat` moves the viewer. Anything else changes the option. What you change in one go is applied together.

`image` is what you asked for, not what is shown: it stays the same when the visitor moves on. Listen to the event `image` to follow. Setting the same value again does nothing, so call `element.viewer.moveTo()` to go back there.

`quality` and `speed` are what you asked for as well, and the visitor can choose others. `element.viewer.getQuality()` and `getPlayback()` tell what is in force, and `element.viewer.setOptions({ quality: 'low' })` sets it again.

## Events

Every [event of the viewer](viewer.md#events) is sent as a `CustomEvent` with the data in `detail`. The type `MapilioViewerEventMap` has them all, so `addEventListener()` and `removeEventListener()` know the data of each. They do not bubble.

```js
import '@mapilio/viewer/element';

const element = document.querySelector('mapilio-viewer');

element?.addEventListener('image', (event) => console.log(event.detail.image.id));
```

## Children

A child without a `slot` attribute is shown only before the script has run and when no viewer can be made. A link to the image is a good one. A child with `slot="top-end"`, or another corner, is placed beside the controls, see [Theming](theming.md#slots).

## Leaving the page

An element that is taken out of the page destroys its viewer. When it is put back, a new viewer starts at the image and view of the old one. Moving it within the page keeps the viewer.
