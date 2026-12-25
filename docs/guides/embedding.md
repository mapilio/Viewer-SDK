# Embedding with an iframe

The package contains a finished page that shows the viewer and nothing else. You put it on a server of yours, and any page can frame it: a content management system, a dashboard, or a site that lets no scripts of others in.

```html
<iframe
  src="https://viewer.example.org/embed/v1/?image=7490662&bearing=90"
  title="Street-level photo of Main Street"
  style="width: 100%; height: 480px; border: 0"
  loading="lazy"
  allow="fullscreen; accelerometer; gyroscope; magnetometer; screen-wake-lock; web-share; clipboard-write"
  allowfullscreen
  referrerpolicy="strict-origin-when-cross-origin"></iframe>
```

`viewer.example.org` stands for the server with the page, see [hosting the page](#hosting-the-page). There is no public address yet that speaks the protocol described here.

If your page can load a script, use the [viewer itself](../getting-started.md) or the [custom element](other-frameworks.md). You get overlays, providers and slots, which no iframe offers.

## The iframe

`allow` hands permissions from your page to the frame. Leave out what you do not want:

| Token | Without it |
|---|---|
| `fullscreen` | No full screen button |
| `accelerometer`, `gyroscope`, `magnetometer` | The view cannot follow the device |
| `screen-wake-lock` | The screen may go dark during playback |
| `web-share` | The share button copies a link instead of opening the share sheet |
| `clipboard-write` | Copying the link may be refused |

The frame leaves the wheel, and the up and down of one finger, to the page around it. The visitor zooms with Ctrl or Command and the wheel. One finger across still turns the view, and two fingers also look up and down. A hint says so. With `gesture=greedy` the frame takes both.

The page works in a sandbox with `sandbox="allow-scripts"`. Add `allow-popups` if the links to the licence and the source are to open.

## Parameters

The address says what the page shows. These are the ones you need most:

| Parameter | Value |
|---|---|
| `image` | Id of an image |
| `lnglat`, `radius` | Longitude and latitude, `28.9784,41.0082`, and how far to look for a photo in metres (1 to 1000, default 50) |
| `bearing`, `pitch`, `fov` | Where to look: degrees from north, degrees above the horizon, degrees of the picture |
| `start` | `auto` waits until the frame comes near the visible part of the page, `eager` loads at once, `poster` shows a preview with a start button |
| `ui` | `full`, `minimal`, `none` |
| `controls` | Names from the [table of controls](interface-and-theming.md#controls), with commas. A minus switches one off: `controls=scrubber,-share` |
| `theme`, `accent` | `auto`, `light`, `dark`; and a colour as six hexadecimal digits, `accent=b3261e` |
| `lang`, `units` | `en` or `tr`; `metric` or `imperial` |

[The reference](../reference/url.md) has the rest, with the parameters of older Mapilio links. A parameter that is unknown or has a value that makes no sense is ignored.

`formatUrlState()` writes such a query for you:

```js
import { formatUrlState } from '@mapilio/viewer';

const query = formatUrlState({
  target: { lngLat: [28.9784, 41.0082], radius: 30 },
  view: { bearing: 90 },
  options: { theme: 'dark', controls: { share: false } },
});
console.log(query);
// lnglat=28.9784,41.0082&radius=30&bearing=90&controls=-share&theme=dark
```

## Hosting the page

Copy the folder `dist/embed/` of the package to `/embed/v1/` on a server with HTTPS. Its files:

| File | What it is |
|---|---|
| `index.html` | The page |
| `embed-….js` | Its script. The name changes with the content, so browsers may keep it for good. |
| `index.html.headers` | The headers of the page, as JSON |
| `nginx.conf` | The same for nginx, to be included in a `server` block |
| `next-headers.json`, `next-rewrites.json` | The same for `headers()` and `rewrites()` in `next.config.js` |

The page loads its script from `/embed/v1/`, from the root of the host. If you need another path, change that address in `index.html`.

The headers matter:

| Header | Why |
|---|---|
| `Content-Security-Policy` | The page may run its own script and ask Mapilio's hosts for data and photos. Nothing else. |
| `Cross-Origin-Resource-Policy: cross-origin`, `Cross-Origin-Embedder-Policy: require-corp` | Pages that are cross-origin isolated can frame it, too |
| `Cache-Control` | Five minutes for the page, a year for the script |

The script needs `Cross-Origin-Resource-Policy: cross-origin` as well. `nginx.conf` and the Next.js files set it.

The page shows images from Mapilio, with the default addresses of the [provider](providers.md). There is no parameter for another source. For your own images, make a page of your own with the viewer in it and frame that; it will not answer the messages below, because the part that does is not public yet.

### Who may frame it

As it comes, every site may. The page knows no visitor: it sets no cookies, stores nothing and has nothing to click that would change something for them.

To allow your own sites only, add `frame-ancestors` to the policy that `nginx.conf` or your server sends:

```
Content-Security-Policy: default-src 'none'; script-src 'self'; style-src 'self'; img-src https://cdn.mapilio.com; connect-src https://cdn.mapilio.com https://geo.mapilio.com https://end.mapilio.com; base-uri 'none'; form-action 'none'; frame-ancestors 'self' https://www.example.com
```

Do not send `X-Frame-Options`. It cannot name a list of sites, and a value from the general settings of your server blocks the frame everywhere.

A page with a policy of its own needs `frame-src https://viewer.example.org`.

## Talking to the frame

The client creates the iframe, waits until it answers, and gives you methods and events:

```html
<div id="street" style="height: 480px"></div>
<button id="next" type="button">Next photo</button>
<output id="where"></output>

<script type="module">
  import { createEmbed } from '@mapilio/viewer/embed';

  const embed = await createEmbed('street', {
    src: 'https://viewer.example.org/embed/v1/',
    title: 'Street-level photo of Main Street',
    state: {
      target: 7490662,
      view: { bearing: 90 },
      options: { theme: 'dark', controls: { share: false } },
    },
  });

  const where = document.getElementById('where');
  const tell = (image) => {
    if (image) where.textContent = `Photo ${image.id}, ${image.capturedAt?.slice(0, 10)}`;
  };
  tell(await embed.call('getImage'));
  embed.on('image', ({ image }) => tell(image));

  document.getElementById('next').onclick = () => {
    embed.call('step', { direction: 'next' }).then(
      (image) => image || (where.textContent = 'No photo ahead'),
      (error) => console.log(error.code),
    );
  };
</script>
```

Pass `src` always. Its default is `https://mapilio.com/embed/v1/`, which does not answer yet.

`createEmbed` is in `@mapilio/viewer/embed`, which is 3.0 kB<!-- size: embed-client --> with gzip and has no viewer in it. For script tags it is in `mapilio-embed.min.js`. It adds the attributes shown at the top of this page. The iframe has `loading="lazy"`, so below the visible part of the page the promise waits until the visitor scrolls there. After the frame has loaded it has 10 seconds to answer, then the promise rejects with the code `timeout` and the iframe is removed.

If the iframe is already in your page, connect to it. Its address needs `api=1`:

```js
import { connectEmbed } from '@mapilio/viewer/embed';

const embed = await connectEmbed(document.querySelector('iframe'));
await embed.call('moveTo', { target: 7490663 });
```

`embed.ready` says what the frame can do where it runs, for example `embed.ready.caps.fullscreen`. When the frame is loaded again, the client connects again, restores what you listen to and emits `reconnect`. `embed.destroy()` ends the connection, and removes an iframe that `createEmbed` made.

### Calls and events

`embed.call(name, data)` calls a method of the viewer, for example `moveTo`, `step`, `setView`, `play`, `getState` or `setOptions`. `embed.on(name, listener)` hears its events: `image`, `view`, `links`, `playback` and others. [The reference](../reference/embed.md#methods) lists them with their data.

A call returns a promise. It rejects with a `ViewerError` whose `code` names the reason. A move that a newer one overtakes rejects with `superseded`, which happens when somebody presses a button twice, so handle rejections where you wait for a result. A promise you ignore raises no error.

`view` comes at most ten times a second, and the last state of a movement always arrives.

While you listen to one of these events, the frame leaves the action to your page:

| Name | Data | What your page does with it |
|---|---|---|
| `link` | `{ url, kind }` | Opens the link |
| `share` | `{ url, title, text }` | Shares it in its own way |
| `fullscreenrequest` | `{ active }` | Makes the frame large, or small again |

The client answers `fullscreenrequest` for you. iPhones have no full screen for elements. There the client stretches the frame over the whole page and keeps it clear of the notch. Pass `fullscreen: false` if your page does it. When your page then makes the frame large or small without being asked, tell the frame: `embed.call('setFullscreen', { active: false })`. That changes the button in the frame and asks for nothing.

Overlays, snapshots and functions such as `describe` cannot go through messages. They need the viewer in your page.

## Messages without the client

Every message is a string of JSON with the same first members, so any script that can post a message to the frame can speak the protocol:

```html
<iframe id="frame" src="https://viewer.example.org/embed/v1/?image=7490662&api=1&cid=a1"
  title="Street-level photo" allow="screen-wake-lock" style="width: 100%; height: 480px; border: 0"></iframe>
<pre id="log"></pre>

<script>
  const frame = document.getElementById('frame');
  const log = document.getElementById('log');
  const origin = 'https://viewer.example.org';
  const send = (message) =>
    frame.contentWindow.postMessage(JSON.stringify({ mapilio: 'viewer', v: 1, cid: 'a1', ...message }), origin);

  addEventListener('message', (event) => {
    if (event.source !== frame.contentWindow || event.origin !== origin) return;
    const message = JSON.parse(event.data);
    if (message.type === 'ready' && log.textContent === '') {
      send({ type: 'hello' });
      send({ type: 'call', seq: 1, name: 'subscribe', data: { events: ['playback'] } });
      send({ type: 'call', seq: 2, name: 'play', data: { speed: 2 } });
    }
    log.textContent += `${message.type} ${message.name ?? message.seq ?? ''}\n`;
  });
  frame.addEventListener('load', () => send({ type: 'hello' }));
</script>
```

Your page says `hello`, the frame answers `ready`, and from then on it takes calls. It repeats the `seq` of a call in the result. `v` is the version of the protocol, the same as the `v1` in the path. `cid` is a word you choose to tell two frames on one page apart. A frame whose address lacks `api=1` never answers. All types of messages are in [the reference](../reference/embed.md#messages).

## Origins, and what the page is told

The frame listens only to the window that frames it. With the parameter `origin=https://www.example.com` it answers only that origin. Without it, the first page that says `hello` counts from then on. `createEmbed` sets the parameter for you.

`origin` keeps a frame from talking to the wrong window. It is not a lock, since the address is written by whoever frames the page. Use `frame-ancestors` to decide who may.

The frame tells your page which image is shown, where it was taken and when, who made it, the direction of the view, and what the visitor presses inside the picture. That is all public data about photos and the use of this one frame. It cannot read anything of your page and does not ask for it.

A message can move the view and change the options listed above. It cannot make the frame open an address, load a script or ask another host for data.

[Privacy and security](../privacy-and-security.md) lists the hosts that are contacted.
