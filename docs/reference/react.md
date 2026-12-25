# React

`MapilioViewer` is the [viewer](viewer.md) as a React component, for React 17 and later. [The guide](../guides/react-and-next.md) covers Next.js and state.

```jsx
import { MapilioViewer } from '@mapilio/viewer/react';

export function Street() {
  return <MapilioViewer image="7490662" style={{ height: 480 }} onImage={({ image }) => console.log(image.id)} />;
}
```

It renders a `div`, which needs a height. On a server it renders the `div` and the children and nothing else. The entry also exports the [errors](errors.md).

## Props

`MapilioViewerProps` has every [option of the viewer](viewer.md#options) except `container` and `host`, and:

| Prop | Meaning |
|---|---|
| `className`, `style` | Of the `div` |
| `children` | Shown when no viewer can be made. A child with a `slot` attribute is placed beside the controls, see [Theming](theming.md#slots) |
| `ref` | The [`Viewer`](viewer.md), for its methods |
| `onReady` | Gets the viewer once it is in the page |

And one for each [event](viewer.md#events), called with the same data:

| Prop | Event |
|---|---|
| `onImage` | `image` |
| `onNavigate` | `navigate` |
| `onLoad` | `load` |
| `onView` | `view` |
| `onLinks` | `links` |
| `onAlternates` | `alternates` |
| `onSequence` | `sequence` |
| `onPlayback` | `playback` |
| `onQuality` | `quality` |
| `onSceneClick` | `sceneclick` |
| `onOverlayClick` | `overlayclick` |
| `onGestureHint` | `gesturehint` |
| `onFullscreen` | `fullscreen` |
| `onMotion` | `motion` |
| `onResize` | `resize` |
| `onRenderer` | `renderer` |
| `onError` | `error` |

`onReport`, `onBlurRequest`, `onShare` and `onLink` are [options](viewer.md#links-and-sharing), not events.

## How props behave

| Prop | On change |
|---|---|
| `image`, `target` | The viewer moves there. Visitors can move on, and the prop does not follow them |
| `view`, `start`, `deviceClass`, `powerPreference` | Nothing. They count at the start |
| `provider` | The viewer takes the new one. Create it once, with `useMemo()` or outside the component |
| Other options | The option changes. Objects are compared by content, so you can write them inline |
| Functions | The newest one is called. No `useCallback()` needed |

You can hand the image of `onImage` back in as `image`. That moves nothing.

```jsx
import { MapilioViewer } from '@mapilio/viewer/react';
import { useRef, useState } from 'react';

export function Controlled() {
  const viewer = useRef(null);
  const [image, setImage] = useState('7490662');
  return (
    <>
      <MapilioViewer ref={viewer} image={image} style={{ height: 480 }} onImage={(event) => setImage(event.image.id)} />
      <button onClick={() => viewer.current?.step('next').catch(() => {})}>Next</button>
      <p>Image {image}</p>
    </>
  );
}
```
