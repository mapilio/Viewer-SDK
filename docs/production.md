# Using it in production

The terms on which you get the code, the pictures and the servers, and what to check before a page with the viewer goes live.

## Versions

Versions follow [Semantic Versioning](https://semver.org/). Before 1.0 a minor version can change names and options, and [the changelog](../CHANGELOG.md) lists each such change. The entry `^0.1.0` that npm writes into your `package.json` stays below 0.2.0. In a script tag, name the full version.

Public is what [the reference](README.md#reference) names: exports, options, methods, events, error codes, custom properties, parts, slots and the messages of the embed page. Texts of error messages, private members and the elements inside the shadow root may change in any release.

The messages of the embed page have a version of their own, the `v1` in its path. A frame and a client that both speak version 1 need not come from the same release.

## Fixes and help

Fixes go into the latest version, not into older ones. Ask questions and report bugs in the [issues](https://github.com/mapilio/Viewer-SDK/issues), and security problems [in private](../SECURITY.md). Nothing is promised about how soon an answer comes.

## The pictures

The MIT licence covers the code. It gives you no rights to the pictures.

| Images from | Terms |
| --- | --- |
| `mapilio()` | Mapilio describes its public images as CC BY-SA at [mapilio.com/licenses](https://mapilio.com/licenses). Read that page before you reuse them. The provider states no licence with each image, so `image.license` is empty |
| `stac()` | Those of the server. The viewer shows the licence where the server states one |
| `staticProvider()` | Yours. Set `attribution`, and `license` on the items |

CC BY-SA asks for a credit and for the same licence on what you make from the pictures. Commercial use is allowed under these conditions. [The terms of Mapilio](https://mapilio.com/terms) also permit deriving information for OpenStreetMap. Ask Mapilio through [its contact page](https://mapilio.com/contact) if something is unclear.

- The card in the corner is the credit on your page. With `ui: 'none'` you [show it yourself](guides/interface-and-theming.md#an-interface-of-your-own).
- A picture from `snapshot()` has the text of the card in it, with the licence where the provider states one. For images from `mapilio()` name the licence yourself where you publish the picture.

## The servers

`mapilio()` uses public services of Mapilio and needs no key. This project promises nothing about their speed, their availability or how much you may request. The viewer [limits its own requests](guides/providers.md#how-hard-a-server-is-hit).

If your page must not depend on them, put a cache of your own in front and name it in the [options of `mapilio()`](reference/providers.md#mapilio), or show [your own images](guides/your-own-images.md). In any case listen to `error`, and offer something else when no photo can be shown.

Load the script from your own server, or with [a hash](privacy-and-security.md#subresource-integrity) from a CDN.

## Your page

- Try it on the phones of your visitors. The viewer has [not been tested on a real phone](../README.md#browser-support) yet.
- Set the [content security policy](privacy-and-security.md#content-security-policy) on a test server first.
- Give each viewer a [`label`](accessibility.md#what-your-page-adds), and its photos a description if you have one.
- Tell your visitors [which hosts see their address](privacy-and-security.md#which-hosts-are-contacted).
