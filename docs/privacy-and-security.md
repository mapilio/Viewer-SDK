# Privacy and security

What the viewer sends and keeps, and the headers it works under. To report a vulnerability, see the [security policy](../SECURITY.md).

## Which hosts are contacted

The provider decides. There is no other traffic: no telemetry, no fonts, no styles and no script from elsewhere.

| Provider | Host | What for |
|---|---|---|
| `mapilio()` | `geo.mapilio.com` | Data of photos, and map tiles with their positions |
| | `cdn.mapilio.com` | The files of the photos |
| | `end.mapilio.com` | Only for old links that count photos in a sequence, and when a visitor asks to blur a face or a number plate |
| `staticProvider()` | Yours | The list, if it is a URL, and the files it names |
| `stac()` | The one in `url`, and those its answers name | Data and photos |

A request to blur has the id of the photo, the places that were marked and whether each is a face or a number plate. It says nothing about the visitor or your page.

As with any request, the server sees the IP address of the visitor, the browser and the origin of your page. It also learns which photos somebody looks at. The viewer adds nothing to that. Requests to Mapilio's hosts carry no cookies.

If a visitor has to agree before another host is contacted, make the viewer afterwards. With a script of your own server, nothing has left the page until then:

```html
<div id="viewer" style="height: 480px">
  <p>The photo comes from mapilio.com, which will see your IP address.</p>
  <button id="agree" type="button">Show the photo</button>
</div>

<script type="module">
  document.getElementById('agree').addEventListener('click', async () => {
    const { Viewer } = await import('@mapilio/viewer');
    document.getElementById('viewer').replaceChildren();
    new Viewer({ container: 'viewer', image: '7490662' });
  });
</script>
```

`start: 'poster'` is not enough for this, because the preview and its data are loaded before anybody presses the button. By default, `start: 'auto'`, requests begin when the viewer is less than one screen away from being visible.

## What is stored

Nothing. The viewer sets no cookies and writes nothing to `localStorage`, `sessionStorage`, IndexedDB or the Cache API. A choice such as the speed of playback is gone when the page is.

Photos and data are kept in memory while a viewer uses them. Files are dropped 30 seconds after the last viewer that needed them was destroyed. The browser has its own cache and treats the photos like any other image, as the headers of the server say.

The viewer does not change the address of your page. `getPermalink()` returns an address, and what you do with it is up to you.

## What visitors are asked for

| Permission | When |
|---|---|
| Movement of the device | On the press of "Follow device movement", where the system asks |
| Clipboard, share sheet | On the press of "Share" or "Copy link" |
| Keeping the screen on | During playback. Browsers do not ask |

The viewer never asks where the visitor is.

## Content security policy

The viewer runs under a strict policy without `unsafe-inline` or `unsafe-eval`. For the Mapilio provider, with the script on your own host:

```text
Content-Security-Policy: default-src 'none';
  script-src 'self';
  style-src 'self';
  img-src 'self' https://cdn.mapilio.com;
  connect-src https://cdn.mapilio.com https://geo.mapilio.com https://end.mapilio.com;
  require-trusted-types-for 'script'
```

It is shown on several lines for reading. In a header it is one.

| Directive | Why |
|---|---|
| `connect-src` | Data, and the photos too: they are loaded with `fetch()` |
| `img-src` | The still photo with `start: 'poster'` and without WebGL 2 |
| `script-src` | Your bundle, or the script from your host. The viewer adds no scripts and no workers |
| `style-src` | The styles of your page. Those of the viewer need no entry |

You can leave out `https://end.mapilio.com` if you do not open old links and take [requests to blur](guides/interface-and-theming.md#faces-and-plates) yourself or switch them off with `controls: { blur: false }`. With another provider, put its hosts in place of these.

The tests run this policy in Chromium, Firefox and WebKit, for the module, the element, the React component and the script tag. The viewer needs no policy of Trusted Types, so `trusted-types 'none'` works as well, as long as the rest of your page needs none.

A page that shows the [embed page](guides/embedding.md) needs only `frame-src` with its host.

In a frame, `Permissions-Policy` has to leave `fullscreen`, `gyroscope`, `accelerometer`, `magnetometer`, `screen-wake-lock`, `web-share` and `clipboard-write` to the frame, if you want what they are for. Under `Cross-Origin-Embedder-Policy: require-corp`, photos from other hosts load if those hosts answer with CORS headers.

## Subresource integrity

Each script for a script tag has its hash in `dist/integrity.json` of the package. With it, the browser refuses a file that was changed on the way or on the server:

```sh
node -p "JSON.parse(fs.readFileSync('node_modules/@mapilio/viewer/dist/integrity.json'))['mapilio-viewer.min.js']"
```

Put the output into the tag:

```html
<script src="/vendor/mapilio-viewer.min.js" integrity="sha384-…" crossorigin="anonymous"></script>
```

The hash belongs to one version. Name that version in the address if you load the file from a CDN, and copy the new hash when you update.

## Texts and addresses from others

Texts from a provider, such as names, attributions and descriptions, are shown as text. HTML in them is not run. The same holds for labels of overlays, `strings` and options from the address of a page.

Addresses are checked too:

- Photos are loaded from `http:`, `https:`, `blob:` and `data:` addresses only. The viewer makes no `blob:` or `data:` address of its own.
- Links in the interface need `https:`. With any other address the text stays and is no link.
- Links open in a new tab that cannot reach your page.

The viewer passes these on as they are, so check them yourself:

- A `Marker` with an `element` puts your element into the page as it is. Fill it with `textContent`, not `innerHTML`, if the text comes from somebody else.
- `image.raw` is the record of the provider, unchecked. So is `data` of an overlay that you filled from elsewhere.
- `transformRequest` can send headers and tokens. It is called for each address, whatever its host, so look at the host before you add a secret. Everything in a page can be read by its visitors.
- `onLink` and `onShare` get addresses. Open them as links, and nothing else.

A list or a `source` from somebody else decides which hosts your visitors contact. `connect-src` sets the limit.

Options in an address, read with `parseUrlState()`, can choose a photo, a view and parts of the interface. They cannot name a provider, a host or a function. They can hide the controls and, with `ui=none`, the attribution. If the licence of your photos asks for that line, take `ui` out before you pass the options on.

## Messages of the embed page

The frame and the client check the window and the origin of each message, and ignore what does not belong to the conversation. A message cannot open an address or load anything from a host that the page does not use already. [Embedding](guides/embedding.md#origins-and-what-the-page-is-told) says what your page is told.

In an [app](guides/mobile-apps.md) the messages go through the bridge, and there is no origin to check. Load only your own page in that web view.
