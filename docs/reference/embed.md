# Embed

The client for the viewer in an iframe, and the messages behind it. The entry `@mapilio/viewer/embed` has two functions and no viewer in it; with a script tag they are in `mapilio-embed.min.js`. [The guide](../guides/embedding.md) covers hosting the page, its address and its headers.

```js
import { createEmbed } from '@mapilio/viewer/embed';

const embed = await createEmbed('street', {
  src: 'https://viewer.example.org/embed/v1/',
  state: { target: '7490662', view: { bearing: 90 } },
});

embed.on('image', ({ image }) => console.log(image.id, image.lngLat));

document.getElementById('north').onclick = () => {
  embed.call('setView', { view: { bearing: 0 }, duration: 400 }).catch((error) => console.log(error.code));
};
```

```html
<div id="street" style="height: 480px"></div>
<button id="north" type="button">Look north</button>
```

Pass `src`. The default is `https://mapilio.com/embed/v1/`, and the page there does not answer these messages yet.

## createEmbed()

```text
createEmbed(container: HTMLElement | string, options?: EmbedCreateOptions): Promise<EmbedClient>
```

Puts an iframe into the container and connects to it.

| Option of `EmbedCreateOptions` | Default | Meaning |
|---|---|---|
| `src` | `'https://mapilio.com/embed/v1/'` | Address of the page |
| `state` | | A [`UrlState`](url.md): target, view and options, written into the address |
| `title` | `'Street-level photo'` | Title of the iframe, which screen readers say |

It also takes the options of `connectEmbed()`.

## connectEmbed()

```text
connectEmbed(iframe: HTMLIFrameElement, options?: EmbedConnectOptions): Promise<EmbedClient>
```

Connects to an iframe that is in the page. Its address needs `api=1`, or the promise rejects with `invalid_options`.

| Option of `EmbedConnectOptions` | Default | Meaning |
|---|---|---|
| `timeout` | `10000` | Milliseconds after the iframe has loaded. Then the promise rejects with `timeout` |
| `signal` | | `AbortSignal` to stop waiting |
| `fullscreen` | `true` | Make the iframe large when the viewer in it asks for full screen |

## EmbedClient

| Member | Meaning |
|---|---|
| `iframe` | The iframe |
| `ready` | An [`EmbedReady`](#embedready): what the frame said about itself last |
| `call(name, data?)` | Call a [method](#methods). Rejects with a [`ViewerError`](errors.md), for example with `superseded` when a visitor turns the view during an animation |
| `on(name, listener)` | Listen to an [event](#events). Returns a function that stops it |
| `destroy()` | End the connection. An iframe made by `createEmbed()` is removed |

When the page in the iframe is loaded again, calls that wait for an answer reject with `aborted`. The client connects again, restores the events you listen to and emits `reconnect`.

## Methods

`EmbedMethodMap` has the data and the result of each. They do what the [method of the viewer](viewer.md#methods) with the same name does.

| Name | Data | Result |
|---|---|---|
| `moveTo` | `{ target, options? }` | `ImageSummary` |
| `step` | `{ direction }` | `ImageSummary` or `null` |
| `start` | | |
| `getImage` | | `ImageSummary` or `null` |
| `getLinks` | | `NavLink[]` or `null` |
| `getAlternates` | | `Alternates` or `null` |
| `getView` | | `ViewState` |
| `setView` | `{ view, duration? }` | |
| `lookAt` | `{ lngLat, duration? }` | `PoseTier` |
| `zoomIn`, `zoomOut` | | |
| `play` | `{ speed?, direction? }`, or nothing | |
| `pause` | | |
| `getPlayback` | | `PlaybackState` |
| `getQuality` | | `QualityState` |
| `getState` | | `ViewerState` |
| `getPermalink` | | `string` |
| `setOptions` | `EmbedOptions` | |
| `setFullscreen` | `{ active }`: whether your page shows the frame in full screen now | |
| `subscribe`, `unsubscribe` | `{ events }` | The client does this for you |

`EmbedOptions` are `ui`, `controls`, `theme`, `locale`, `units`, `linkMarkers`, `photoFit`, `clickToGo`, `transition`, `quality`, `timeTravel`, `speed` and `gesture`.

`ImageSummary` is a short [`ImageNode`](images.md#imagenode): `id`, `lngLat`, `capturedAt`, `projection`, `bearing`, `poseTier`, `sequence`, the name of the `contributor`, and `attribution`.

The types `EmbedMethod`, `EmbedEvent` and `EmbedArgs` help when you wrap `call()` and `on()` in functions of your own.

## Events

`EmbedClientEventMap` is `EmbedEventMap` with `reconnect` added.

| Name | Data |
|---|---|
| `image` | `{ image, previousImageId }` |
| `error` | `{ code, message, fatal, imageId? }` |
| `view` | As the [event of the viewer](viewer.md#events), at most ten times a second. The last one of a movement always comes |
| `load`, `links`, `alternates`, `playback`, `quality`, `sceneclick`, `fullscreen` | As the event of the viewer |
| `navigate` | The same, with `error` as `{ code, message }` |
| `sequence` | `{ sequenceId, position, count }` |
| `link` | `{ url, kind }` |
| `share` | `{ url, title, text }` |
| `fullscreenrequest` | `{ active }` |
| `reconnect` | [`EmbedReady`](#embedready) |

While you listen to `link` or `share`, the frame leaves it to you to open the link or to share. The client answers `fullscreenrequest` itself unless `fullscreen` is `false`. If you answer it, and later begin or leave full screen without being asked, call `setFullscreen`. It only tells the frame, so that its button changes and its controls keep clear of a notch; the frame asks for nothing in return.

## Messages

You need this part only when you write a client of your own, for example in an app. Every message is a string of JSON with these members (`EmbedEnvelope`):

| Member | Value |
|---|---|
| `mapilio` | `'viewer'` |
| `v` | `1`, the version of the protocol |
| `cid` | A word that the host chooses for this frame. The frame repeats it |

`EmbedMessage` is that and one of these:

| `type` | From | Members |
|---|---|---|
| `'hello'` | Host | |
| `'ready'` | Frame | `data`: [`EmbedReady`](#embedready) |
| `'call'` | Host | `seq`, a number of your choice; `name`; `data` |
| `'result'` | Frame | `seq` of the call; `ok`; `data`, or `error` with `code` and `message` |
| `'event'` | Frame | `name`; `data` |

```text
host                                     frame
 │  {"type":"hello"}  every 250 ms         │
 │ ──────────────────────────────────────> │
 │                      {"type":"ready"}   │
 │ <────────────────────────────────────── │
 │  {"type":"call","seq":1,"name":"step"}  │
 │ ──────────────────────────────────────> │
 │               {"type":"event", …}       │
 │ <────────────────────────────────────── │
 │     {"type":"result","seq":1,"ok":true} │
 │ <────────────────────────────────────── │
```

Say `hello` until `ready` comes, because the page may still be loading. `image` and `error` are sent without `subscribe`, all other events after it.

Three codes of errors belong to the messages: `unknown_method`, `invalid_params` when the data does not fit, and `unsupported_version`.

### EmbedReady

| Member | Meaning |
|---|---|
| `sdk` | Version of the package in the frame |
| `versions` | Versions of the protocol it speaks |
| `session` | Changes each time the page is loaded |
| `methods`, `events` | Names it knows |
| `caps` | [`Capabilities`](viewer.md#capabilities) at that place. A missing permission of the iframe shows here |
| `state` | [`ViewerState`](viewer.md#state) at that moment |

### Origins

The frame listens to the window that frames it and to nothing else. With `origin` in its address it answers that origin only. Without it, the first page that says `hello` is the one from then on. `createEmbed()` writes `origin`, `api` and `cid` into the address for you.

### In a native app

A web view has no parent window. Name the way messages go out in the address of the page:

| Parameter | The page calls |
|---|---|
| `bridge=rn` | `ReactNativeWebView.postMessage(text)` |
| `bridge=webkit` | `webkit.messageHandlers.mapilio.postMessage(text)` |
| `bridge=android` | `MapilioHost.postMessage(text)` |
| `bridge=object&bridgeobject=Name` | `Name.postMessage(text)` |

The app calls `window.MapilioBridge.receive(text)` in the page to send one. The page says `ready` once by itself. This part has been tested in browsers with stand-ins for these objects, not in an app.
