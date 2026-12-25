# Mobile apps

There is no native version. An app shows the [embed page](embedding.md) in a web view and talks to it with the same messages as a web page does.

No phone, tablet or app has run this page yet. The page's side of the bridge is tested in browsers, with stand-ins for the objects an app provides. The Swift, Kotlin and Dart code below was written from the documentation of the platforms and has not been compiled. If you try it, please [tell us](https://github.com/mapilio/Viewer-SDK/issues) what you found.

## The address

Put the page on a server of yours, as described in [hosting the page](embedding.md#hosting-the-page), and open it with a few parameters more:

```text
https://viewer.example.org/embed/v1/?image=7490662&controls=-fullscreen&api=1&cid=app&bridge=webkit
```

`api=1` turns the messages on, and `bridge` says how they reach the app. The page calls `postMessage(text)` on an object that the app puts into the page:

| `bridge` | Object |
|---|---|
| `webkit` | `webkit.messageHandlers.mapilio`, for WKWebView |
| `android` | `MapilioHost`, for Android WebView |
| `rn` | `ReactNativeWebView`, for react-native-webview |
| `object` | Any other, named in `bridgeobject`: `bridge=object&bridgeobject=StreetHost` |

In the other direction the app calls `MapilioBridge.receive(text)` in the page. Every message is a string of JSON, see [the messages](../reference/embed.md#messages). `image` and `error` come by themselves; for other events call `subscribe`.

The page sends `ready` once when it has started. Send nothing before that.

`bridge` works only where the page is the whole web view, not in an iframe inside it.

## iOS and iPadOS

Not run on a device.

```swift
import UIKit
import WebKit

final class StreetViewController: UIViewController, WKScriptMessageHandler {
  private var web: WKWebView!
  private var seq = 0

  override func viewDidLoad() {
    super.viewDidLoad()
    let configuration = WKWebViewConfiguration()
    configuration.userContentController.add(self, name: "mapilio")

    web = WKWebView(frame: .zero, configuration: configuration)
    web.scrollView.isScrollEnabled = false
    web.translatesAutoresizingMaskIntoConstraints = false
    view.addSubview(web)
    let area = view.safeAreaLayoutGuide
    NSLayoutConstraint.activate([
      web.topAnchor.constraint(equalTo: area.topAnchor),
      web.bottomAnchor.constraint(equalTo: area.bottomAnchor),
      web.leadingAnchor.constraint(equalTo: area.leadingAnchor),
      web.trailingAnchor.constraint(equalTo: area.trailingAnchor),
    ])

    let page = "https://viewer.example.org/embed/v1/"
    let query = "?image=7490662&controls=-fullscreen&api=1&cid=app&bridge=webkit"
    web.load(URLRequest(url: URL(string: page + query)!))
  }

  func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
    guard let text = message.body as? String,
          let content = try? JSONSerialization.jsonObject(with: Data(text.utf8)) as? [String: Any]
    else { return }

    if content["type"] as? String == "ready" {
      call("subscribe", ["events": ["link", "share"]])
    } else if content["name"] as? String == "link",
              let data = content["data"] as? [String: Any],
              let address = data["url"] as? String, let url = URL(string: address) {
      UIApplication.shared.open(url)
    }
  }

  func call(_ name: String, _ data: [String: Any]) {
    seq += 1
    let message: [String: Any] = [
      "mapilio": "viewer", "v": 1, "cid": "app", "type": "call", "seq": seq, "name": name, "data": data,
    ]
    guard let json = try? JSONSerialization.data(withJSONObject: message),
          let text = String(data: json, encoding: .utf8)
    else { return }
    web.callAsyncJavaScript("MapilioBridge.receive(text)", arguments: ["text": text], in: nil, in: .page)
  }
}
```

The user content controller keeps a strong reference to the handler. Call `removeScriptMessageHandler(forName: "mapilio")` when the screen closes.

`callAsyncJavaScript` needs iOS 14. It passes the text as an argument, so there is nothing to escape.

## Android

Not run on a device. The bridge uses `androidx.webkit`, which lets you name the origin that may talk to the app.

```kotlin
import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.webkit.WebView
import androidx.activity.ComponentActivity
import androidx.webkit.WebViewCompat
import org.json.JSONArray
import org.json.JSONObject

class StreetActivity : ComponentActivity() {
  private lateinit var web: WebView
  private var seq = 0

  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    web = WebView(this)
    web.settings.javaScriptEnabled = true
    setContentView(web)

    WebViewCompat.addWebMessageListener(web, "MapilioHost", setOf("https://viewer.example.org")) { _, message, _, _, _ ->
      message.data?.let { receive(JSONObject(it)) }
    }
    web.loadUrl(
      "https://viewer.example.org/embed/v1/" +
        "?image=7490662&controls=-fullscreen&api=1&cid=app&bridge=android"
    )
  }

  private fun receive(message: JSONObject) {
    if (message.optString("type") == "ready") {
      call("subscribe", JSONObject().put("events", JSONArray(listOf("link", "share"))))
    } else if (message.optString("name") == "link") {
      val url = message.getJSONObject("data").getString("url")
      startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url)))
    }
  }

  private fun call(name: String, data: JSONObject) {
    val message = JSONObject()
      .put("mapilio", "viewer").put("v", 1).put("cid", "app")
      .put("type", "call").put("seq", ++seq).put("name", name).put("data", data)
    web.evaluateJavascript("MapilioBridge.receive(${JSONObject.quote(message.toString())})", null)
  }

  override fun onDestroy() {
    web.destroy()
    super.onDestroy()
  }
}
```

JavaScript is off by default in a WebView, so `javaScriptEnabled` is needed. DOM storage can stay off, since the viewer stores nothing. Hardware acceleration has to stay on, or there is no WebGL.

Before you call `addWebMessageListener`, `WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)` tells you whether the WebView of the phone knows it. `addJavascriptInterface` works with the same page if you name the object `MapilioHost` and give it a method `postMessage(text: String)`. It is open to every page the web view loads, so keep the web view on your own page.

## React Native

The code was checked against the types of react-native-webview 17.2.0 and not run on a device.

```jsx
import { useRef } from 'react';
import { Button, Linking, View } from 'react-native';
import { WebView } from 'react-native-webview';

const PAGE =
  'https://viewer.example.org/embed/v1/?image=7490662&controls=-fullscreen&api=1&cid=app&bridge=rn';

export function Street() {
  const web = useRef(null);
  const seq = useRef(0);

  const call = (name, data) => {
    const message = { mapilio: 'viewer', v: 1, cid: 'app', type: 'call', seq: ++seq.current, name, data };
    web.current?.injectJavaScript(`MapilioBridge.receive(${JSON.stringify(JSON.stringify(message))}); true;`);
  };

  const receive = (event) => {
    const message = JSON.parse(event.nativeEvent.data);
    if (message.type === 'ready') call('subscribe', { events: ['link', 'share'] });
    if (message.name === 'image') console.log('Photo', message.data.image.id);
    if (message.name === 'link') Linking.openURL(message.data.url);
  };

  return (
    <View style={{ flex: 1 }}>
      <WebView ref={web} source={{ uri: PAGE }} onMessage={receive} />
      <Button title="Next photo" onPress={() => call('step', { direction: 'next' })} />
    </View>
  );
}
```

The message is turned into JSON twice: once into the text the page expects, and once more into a string that is safe inside a script.

## Flutter

Not run on a device. The package is `webview_flutter`.

```dart
import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:webview_flutter/webview_flutter.dart';

class Street extends StatefulWidget {
  const Street({super.key});

  @override
  State<Street> createState() => _StreetState();
}

class _StreetState extends State<Street> {
  late final WebViewController _web;
  int _seq = 0;

  @override
  void initState() {
    super.initState();
    _web = WebViewController()
      ..setJavaScriptMode(JavaScriptMode.unrestricted)
      ..addJavaScriptChannel('StreetHost', onMessageReceived: (message) => _receive(message.message))
      ..loadRequest(Uri.parse(
        'https://viewer.example.org/embed/v1/'
        '?image=7490662&controls=-fullscreen&api=1&cid=app&bridge=object&bridgeobject=StreetHost',
      ));
  }

  void _receive(String text) {
    final message = jsonDecode(text) as Map<String, dynamic>;
    if (message['type'] == 'ready') _call('subscribe', {'events': ['link', 'share']});
    if (message['name'] == 'image') debugPrint('Photo ${message['data']['image']['id']}');
  }

  void _call(String name, Map<String, dynamic> data) {
    final text = jsonEncode({
      'mapilio': 'viewer', 'v': 1, 'cid': 'app', 'type': 'call', 'seq': ++_seq, 'name': name, 'data': data,
    });
    _web.runJavaScript('MapilioBridge.receive(${jsonEncode(text)})');
  }

  @override
  Widget build(BuildContext context) => SafeArea(child: WebViewWidget(controller: _web));
}
```

## What an app has to take care of

This section describes the page from its code, and the platforms from their documentation. None of it was seen on a device.

### Edges and gestures

The photo fills the web view, and the controls stand close to its edges. Where the web view reaches under a notch or a home bar, the controls keep clear of them, as far as the web view says how large they are (`env(safe-area-inset-top)` and its three siblings). The safer way is to keep the whole web view inside the safe area. The Swift and Flutter samples do; on Android and in React Native, pad the view by the insets of the window.

A drag that starts at the edge of the screen competes with the back gesture of the system. On Android `View.setSystemGestureExclusionRects()` can take back up to 200 dp of each edge. On iOS you can turn off `interactivePopGestureRecognizer` of the navigation controller while the viewer is open. Leave another visible way back in both cases.

The page adds nothing to the history of the web view. The back button leaves the screen, however many photos the visitor has seen.

Give the viewer a screen or a fixed area. Inside a list that scrolls, the list and the viewer both want the same finger.

### Full screen

Elements cannot go full screen in a web view unless the app allows it. The page then covers the web view, which it fills already, so the button has no use. That is why the addresses above say `controls=-fullscreen`.

If the viewer is a small part of a screen, put a button of your own beside it and enlarge the web view. You can also subscribe to `fullscreenrequest` and keep the button in the page. When your app then shrinks the view by itself, for example after the back button, call `setFullscreen` with `{ active: false }`. Otherwise the page goes on showing "Exit full screen".

### Links and sharing

Links open in a new window, which most web views ignore. Subscribe to `link` and open the address in the browser.

Android WebView has no share sheet for web pages, so the page would copy the link. Subscribe to `share` and pass `url`, `title` and `text` to the share sheet of the system. When you subscribe, act on the event, because the page no longer does.

### Following the movement of the device

"Follow device movement" appears when the page has a touch screen, motion sensors and a secure address, which means HTTPS.

On iOS the system asks the visitor when they press the button. From iOS 15 an app can answer in their place with `webView(_:requestDeviceOrientationAndMotionPermissionFor:initiatedByFrame:decisionHandler:)` of `WKUIDelegate`. Android WebView does not ask.

### Memory and restarts

The system may end the process of a web view that takes much memory. Load the page again in `webViewWebContentProcessDidTerminate` on iOS. On Android return `true` from `onRenderProcessGone`, remove the web view and create another one. To start where the visitor was, remember the id from the last `image` event and put it into the address.

## The script inside the app

You can ship `dist/embed/` or a page of your own with the app, so that a new version arrives only with an update. Data and photos still come from the network.

The page has to be loaded from an address with a host. From `file:` its script is not found, because its path starts at the root, and the motion sensors stay closed. On Android `WebViewAssetLoader` serves files of the app from `https://appassets.androidplatform.net`. On iOS a `WKURLSchemeHandler` serves them from a scheme of your own; whether WebKit then opens the motion sensors is not documented.
