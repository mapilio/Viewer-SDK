# Troubleshooting

Look for the symptom. If nothing here fits, print what the viewer says:

```js
viewer.on('error', (error) => {
  console.log(error.code, error.message, error.status, error.cause);
});
```

The `error` event reports what goes wrong while the viewer works. A method that you call wrongly rejects its own promise and sends no `error`, so `await` your calls or add a `catch`. [Errors](reference/errors.md) lists every code.

- [Nothing starts](#nothing-starts)
- [A message instead of a photo](#a-message-instead-of-a-photo)
- [The photo is there, and something is missing](#the-photo-is-there-and-something-is-missing)
- [Calls that reject](#calls-that-reject)
- [Elements, frameworks and servers](#elements-frameworks-and-servers)

## Nothing starts

### Buttons float over the page, and there is no picture

The container has no height. The viewer fills its container and sets no size of its own, and an empty `<div>` is 0 pixels high. The `error` event has the code `zero_size`.

```html
<div id="street" style="height: 480px"></div>
```

With `height: 100%`, each parent up to `html` needs a height too. The picture appears as soon as the container has a size; there is no need to create the viewer again.

### "Pass an element as `container` or as `host`"

The constructor throws this error with the code `invalid_options`. One of these is the reason:

- No element has the id in `container`.
- The script ran before the element was in the page. Put the script at the end of `body`, or use `type="module"` or `defer`.
- `container` and `host` are both set, or neither is.
- The code ran on a server, where there is no page. See [below](#window-or-document-is-missing-on-the-server).

### "Failed to resolve module specifier '@mapilio/viewer'"

A browser cannot find a package by its name. Lines such as `import { Viewer } from '@mapilio/viewer'` need a bundler or a development server like that of Vite. Without one, load `mapilio-viewer.min.js` with a script tag and write `mapilio.Viewer`, as in [Getting started](getting-started.md#a-page-in-four-steps).

### The network panel shows no requests

With `start: 'auto'`, the default, the viewer waits until it is within one screen height of the visible part of the page and the browser tab is in front. Scroll to it, or set `start: 'eager'`.

### The browser console names a content security policy

The policy of your page blocks the script, the data or the photos. Photos are loaded with `fetch()`, so their host has to be in `connect-src`, not only in `img-src`. [Privacy and security](privacy-and-security.md#content-security-policy) has a policy to copy.

## A message instead of a photo

### "No photo selected"

The viewer has neither `image` nor `target`, and nobody has called `moveTo()` yet.

### "This photo is not available"

| Code | Reason |
| --- | --- |
| `image_not_found` | The provider does not know the id |
| `image_unavailable` | The provider knows the image, and its file answers 404 or 410. Or the provider describes the image in a way that cannot be shown, and `error.message` says why |
| `invalid_id` | The text cannot be an id. `moveTo()` rejects with this code. There is no `error` event, also not for `image` in the constructor, only `navigate` with `phase: 'cancel'` |

For your own list, `image_not_found` often means that the item was left out: `staticProvider()` skips an item without an id, without a file, or with an `lngLat` that is not a pair of numbers with the longitude first.

### "No connection to the photo service"

| Code | Reason |
| --- | --- |
| `network` | The request failed. The browser console has the details |
| `provider_error` | A server answered with an error, see `error.status`, or with something that is not the expected data |
| `timeout` | A server took too long |

A photo that is on screen stays there. If only the data around it is missing, there are no arrows yet, and the viewer asks for that data again by itself: after five seconds, then less often, down to once a minute, and as soon as the browser is online.

When only photos from another host fail, that host most likely sends no CORS header. The console then says "blocked by CORS policy". The host has to answer with `Access-Control-Allow-Origin: *` or with the origin of your page. A photo that shows in an `<img>` can still fail here, because `<img>` needs no such header and `fetch()` does.

### "The photo could not be loaded"

`image_decode_failed` means that the file arrived and is not an image the browser can read. Open its address: it is often an HTML page of the server. `image_timeout` means that the host did not begin to answer in time.

### "Too many requests, try again in a minute"

A server answered 429, code `rate_limited`. The viewer keeps the number of requests low by itself. If you call `moveTo()` in a loop, wait for each call to finish.

### "The browser blocks photos from this network"

The page is public and the photos are on a host in a local network. Some browsers ask people for permission first, and here it was refused, code `local_network_blocked`. Allow it in the settings of the site, or serve the photos from a public address.

### "No photo near ..."

There is no image within `radius` metres of `target.lngLat`, code `no_image_near`. The radius is 50 unless you set it. Check the order as well: `[longitude, latitude]`.

### "Only a still photo can be shown here"

The browser gave the viewer no WebGL 2. Photos show as plain images, and the buttons for the previous and next photo still work. The code of the `error` event tells more:

| Code | Reason |
| --- | --- |
| `webgl2_unavailable` | The browser has none, or hardware acceleration is off. `chrome://gpu` in Chrome and `about:support` in Firefox say why |
| `renderer_selftest_failed` | The graphics driver draws wrongly, and the viewer noticed at its start |
| `context_lost` | The browser took the context away and did not give it back |

`viewer.getCapabilities().webgl2` is `false` in all three cases.

## The photo is there, and something is missing

### A panorama shows as a flat, distorted photo

Without other information, a photo is a panorama when it is exactly 2:1 and at least 4000 pixels wide. State it for smaller ones: `projection: 'equirectangular'` on the item.

### There are no arrows, and a press does nothing

One of these is the reason:

- The direction of the image is unknown: `viewer.getImage().pose.tier` is `'none'`. Give your items a `bearing`, or a `sequenceId` so that the viewer can take the direction from the path.
- There is no image near enough to go to: `viewer.getLinks()` is an empty list.
- The links are not ready yet: `viewer.getLinks()` is `null`. Wait for the `links` event. If the data service cannot be reached, the viewer says so and asks again by itself.
- `linkMarkers: 'none'` hides the arrows, and `clickToGo: false` turns presses off.

### "Could not be sent. Try again."

A request to blur a face or a plate did not arrive. The `error` event has the reason. With `mapilio()` look at the content security policy of your page first: it needs `https://end.mapilio.com` in `connect-src`. The server takes ten requests a minute and refuses the next ones. The browser may not let the page read a refusal, and then the error is `network` instead of `rate_limited`.

### A marker at a place in the world does not show

Overlays with `space: 'geo'` show only where the direction of the image was measured. Images from `mapilio()` are `approximate` or `assumed`, and an item with your own `bearing` is `approximate`. Allow that on the overlay, and accept that it can be some degrees off:

```js
import { Marker, Viewer } from '@mapilio/viewer';

const viewer = new Viewer({ container: 'street', image: 7490662 });

viewer.addOverlay(
  new Marker({
    position: { space: 'geo', lngLat: [13.4, 52.5], alt: 2 },
    label: 'Bus stop',
    minPoseTier: 'assumed',
  }),
);
```

[Concepts](concepts.md#tiers-how-well-a-direction-is-known) explains the tiers. An overlay in `image` or `sphere` space belongs to one image: the one in `imageId`, or the one that was shown when you added it.

### The mouse wheel scrolls the page

On a page that scrolls, and in an iframe, the viewer leaves the wheel, and the up and down of one finger, to the page. Zoom with Ctrl or Command and the wheel. One finger across still turns the view, and two fingers also look up and down. `gesture: 'greedy'` gives both to the viewer.

### Keys do nothing

Keys work while the viewer has the focus: press on the picture first, or call `viewer.focus()`. `keyboard: false` turns them off.

## Calls that reject

| Code | What happened |
| --- | --- |
| `superseded` | A newer `moveTo()` or `step()` took over. This is normal when somebody moves fast; ignore it |
| `aborted` | Your own `signal` ended the call |
| `not_ready` | The call needs a photo, and none is shown yet. Wait for the `image` event |
| `pose_insufficient` | `lookAt()` needs an image whose direction is known |
| `invalid_target` | The target is not an id, a place or a position in a sequence |
| `unsupported` | This browser or this mode cannot do it, for example `snapshot()` without WebGL 2 |
| `destroyed` | `destroy()` was called before |

## Elements, frameworks and servers

### `<mapilio-viewer>` stays empty

- The script with the element is not on the page. `@mapilio/viewer` alone does not register it; import `@mapilio/viewer/element`.
- Something else registered the name `mapilio-viewer` before. A name can be registered once, so the viewer leaves the first definition alone and says nothing. `customElements.get('mapilio-viewer')` shows which class has it.
- The element could not create its viewer. It sends an `error` event, `whenReady()` rejects, and the element shows the content you put inside it.

### "window.mapilio held ... Load scripts of one version only"

Two scripts of different versions are on the page, or something else is called `mapilio`: an element with `id="mapilio"` is enough, since browsers make a global of it. Use the same version in every script tag, and another id.

### A React component starts over all the time

The console says "gets a new provider on each render". `staticProvider()` in the body of a component makes a new provider each time. Create it outside the component, or once with `useMemo()`:

```jsx
import { useMemo } from 'react';
import { MapilioViewer } from '@mapilio/viewer/react';
import { staticProvider } from '@mapilio/viewer/providers';

export function Tour({ items }) {
  const provider = useMemo(() => staticProvider({ items }), [items]);
  return <MapilioViewer provider={provider} image={items[0].id} style={{ height: 480 }} />;
}
```

### `window` or `document` is missing on the server

You can import every entry on a server. Only the constructor needs a page: create the viewer in an effect or in a function that runs in the browser. The React component does this itself and renders an empty wrapper on the server.

### The embed client says "timeout" or "api=1"

`connectEmbed()` needs an iframe whose address has `api=1`. If the page in it does not answer within 10 seconds, the call rejects with `timeout`: the page is not the embed page, or it did not load. [Embedding](guides/embedding.md) shows how to host it.

## Report a bug

If the viewer does something that this page does not explain, [open an issue](https://github.com/mapilio/Viewer-SDK/issues/new/choose) with the version, the browser and a small page that shows it.
