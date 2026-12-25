# React and Next.js

The React component is in the same package, under `@mapilio/viewer/react`. It works with React 17 and later.

```jsx
import { MapilioViewer } from '@mapilio/viewer/react';

export function Street() {
  return <MapilioViewer image="7490662" theme="dark" style={{ height: 480 }} />;
}
```

The component renders one `div`, and the viewer fills it. Give it a height through `style` or `className`; without one there is nothing to see.

Every option of the [viewer](interface-and-theming.md) is a prop of the same name: `ui`, `controls`, `theme`, `locale`, `provider` and so on. A prop that changes is passed on to the running viewer. A prop you take away goes back to its default.

## Following the visitor

The visitor walks through the photos, and `onImage` tells you where they are:

```jsx
import { useState } from 'react';
import { MapilioViewer } from '@mapilio/viewer/react';

export function Street() {
  const [image, setImage] = useState('7490662');

  return (
    <>
      <MapilioViewer
        image={image}
        onImage={(event) => setImage(event.image.id)}
        style={{ height: 480 }}
      />
      <p>Photo {image}</p>
      <button type="button" onClick={() => setImage('4131938')}>Go to the crossing</button>
    </>
  );
}
```

`image` is a request, not a lock. When the prop changes to an image that is not shown yet, the viewer goes there. When it changes to the image the viewer has just reported, nothing happens, so state and viewer do not chase each other. If you leave `onImage` out, the visitor can walk on and the prop stays where it was; set it to another id to move again.

`target` does the same for places and sequences: `target={{ lngLat: [28.9784, 41.0082], radius: 30 }}`. If both are set, `image` counts.

| Props | What they do |
|---|---|
| `image`, `target` | Move the viewer when they change |
| `view`, `start`, `deviceClass`, `powerPreference` | Count at the start only. Give the component another `key` to start again. |
| All others | Applied at once when they change |

The direction of the view has no controlled prop. It changes with each frame while somebody drags, and a render per frame would be too slow. Listen to `onView` where you need it and turn the view through the ref.

## Calling methods

The ref holds the viewer itself, with all its methods:

```jsx
import { useRef } from 'react';
import { MapilioViewer } from '@mapilio/viewer/react';

export function Street() {
  const viewer = useRef(null);

  return (
    <>
      <MapilioViewer ref={viewer} image="7490662" style={{ height: 480 }} />
      <button type="button" onClick={() => viewer.current?.setView({ bearing: 0 }, { duration: 300 })}>
        Look north
      </button>
      <button type="button" onClick={() => viewer.current?.step('next')}>
        Next photo
      </button>
    </>
  );
}
```

The ref is `null` until the component is on the page and after it has gone. `onReady` gets the viewer as its argument, which is the place to add overlays:

```jsx
import { Marker } from '@mapilio/viewer';
import { MapilioViewer } from '@mapilio/viewer/react';

const addEntrance = (viewer) => {
  viewer.addOverlay(
    new Marker({
      position: { space: 'geo', lngLat: [28.97738, 41.0079], alt: 2 },
      label: 'Entrance',
      minPoseTier: 'assumed',
    }),
  );
};

export function Street() {
  return <MapilioViewer image="7490662" onReady={addEntrance} style={{ height: 480 }} />;
}
```

`minPoseTier: 'assumed'` shows the marker although nobody has measured which way the camera looked. Without it the marker appears only over photos with an exact pose.

## Events

Each event of the viewer has a prop, such as `onImage`, `onView`, `onPlayback` or `onError`. They get what the event carries, not a DOM event. [The reference](../reference/react.md#props) lists them.

Write handlers inline if you like. The viewer always calls the latest one, and a new function does not touch the running viewer. The same holds for the options that are functions, such as `describe`, `onShare` or `transformRequest`.

## Providers

A provider holds connections and a cache, so it has to stay the same object from render to render. Create it outside the component or with `useMemo`:

```jsx
import { useMemo } from 'react';
import { staticProvider } from '@mapilio/viewer/providers';
import { MapilioViewer } from '@mapilio/viewer/react';

export function Tour({ items }) {
  const provider = useMemo(() => staticProvider({ items }), [items]);
  return <MapilioViewer provider={provider} image={items[0].id} style={{ height: 480 }} />;
}
```

A new provider makes the viewer drop everything and start over. If that happens on several renders in a row, a development build warns in the console. Plain objects such as `controls` or `strings` are compared by content, so you can write those inline.

## Children

Children end up inside the element of the viewer. With a `slot` they stand [beside the controls](interface-and-theming.md#your-own-elements-beside-the-controls):

```jsx
import { MapilioViewer } from '@mapilio/viewer/react';

export function Street({ onClose }) {
  return (
    <MapilioViewer image="7490662" style={{ height: 480 }}>
      <button slot="close" type="button" onClick={onClose}>Close</button>
      <a href="/photos/7490662">Open the photo</a>
    </MapilioViewer>
  );
}
```

A child without a slot is there for pages without JavaScript and for search engines. Once the viewer runs it is hidden.

## StrictMode

React mounts each component twice in development under `StrictMode`. The first viewer is destroyed, the second one takes its place in the same `div`, and nothing is requested twice for that reason: a viewer asks for nothing in the moment it is created.

## Server rendering

On a server the component renders its `div` and the children. The viewer itself starts in an effect in the browser. The modules can be imported where there is no `window`.

### Next.js, app router

The component is marked with `"use client"`, so a server component can use it as long as all props are data:

```jsx
// app/page.jsx
import { MapilioViewer } from '@mapilio/viewer/react';

export default function Page() {
  return (
    <main>
      <h1>Main Street</h1>
      <MapilioViewer image="7490662" controls={{ share: false }} style={{ height: 480 }} />
    </main>
  );
}
```

Functions cannot cross from the server to the browser. As soon as you need a handler, a ref or a provider, put the viewer into a client component of your own:

```jsx
// app/street.jsx
'use client';

import { useState } from 'react';
import { MapilioViewer } from '@mapilio/viewer/react';

export default function Street({ first }) {
  const [image, setImage] = useState(first);
  return (
    <>
      <MapilioViewer image={image} onImage={(event) => setImage(event.image.id)} style={{ height: 480 }} />
      <p>Photo {image}</p>
    </>
  );
}
```

```jsx
// app/walk/page.jsx
import Street from '../street';

export default function Page() {
  return <Street first="7490662" />;
}
```

### Next.js, pages router

Nothing is special here. Handlers may be used directly:

```jsx
// pages/street.jsx
import { useState } from 'react';
import { MapilioViewer } from '@mapilio/viewer/react';

export default function StreetPage({ first }) {
  const [image, setImage] = useState(first);
  return (
    <MapilioViewer image={image} onImage={(event) => setImage(event.image.id)} style={{ height: 480 }} />
  );
}

export const getServerSideProps = async () => ({ props: { first: '7490662' } });
```

If your site sends a content security policy, see [which addresses it has to allow](../privacy-and-security.md#content-security-policy).

## What is tested

| Setup | How |
|---|---|
| React 17.0.2 with Next.js 12.2.6, pages router, server-rendered and prerendered, with `swcMinify` | Part of the test suite (`npm run test:consumers`) |
| React 18.3.1 with StrictMode | Part of the test suite |
| React 19.3.1 | Part of the test suite |
| React 19.3.1 with Next.js 16.5.3, app and pages router, production build | Run by hand with the samples of this page, 23 December 2026 |

Other versions between these should work, and nobody has tried them.
