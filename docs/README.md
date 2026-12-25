# Documentation

New here? Read [Getting started](getting-started.md), then [Concepts](concepts.md).

Samples that begin with `import … from '@mapilio/viewer'` are written for a bundler or a development server that finds packages by name. On a page without one, take the [script tag](getting-started.md#a-page-in-five-steps) and the same names from `mapilio`.

## First steps

| Page | Answers |
| --- | --- |
| [Getting started](getting-started.md) | How do I get a street on my page? |
| [Concepts](concepts.md) | What are sequences, links, directions and tiers? |
| [Troubleshooting](troubleshooting.md) | Why does it not work? |
| [Examples](../examples/README.md) | What does a whole page look like? |

## Images and moving

| Page | Answers |
| --- | --- |
| [Your own images](guides/your-own-images.md) | How do I turn a folder of photos into a street? |
| [Providers](guides/providers.md) | Where can images come from, and how do I connect my server? |
| [Navigation](guides/navigation.md) | How do arrows, presses, keys and `moveTo()` work? |
| [Dates and playback](guides/dates-and-playback.md) | How do I show other years, or play a sequence? |
| [Overlays and detections](guides/overlays-and-detections.md) | How do I draw into the picture? |
| [Map](guides/map.md) | How do I connect the viewer to MapLibre GL or Mapbox GL? |
| [Map editors](guides/map-editors.md) | How do I put the viewer into an editor for map data? |

## In your page

| Page | Answers |
| --- | --- |
| [Interface and theming](guides/interface-and-theming.md) | How do I change buttons, colours and places? |
| [Languages](guides/languages.md) | How do I change or add a language? |
| [Embedding](guides/embedding.md) | How do I use an iframe and talk to it? |
| [React and Next.js](guides/react-and-next.md) | How do I use the component? |
| [Other frameworks](guides/other-frameworks.md) | How do I use it in Vue, Svelte, Angular or plain HTML? |
| [Mobile apps](guides/mobile-apps.md) | How do I show it in a web view? |
| [Migrating](guides/migrating.md) | How do I come from another viewer? |

## Going live

| Page | Answers |
| --- | --- |
| [Using it in production](production.md) | What can change, who helps, and what are the terms of the pictures? |
| [Performance](performance.md) | What loads when, and how much memory does it take? |
| [Accessibility](accessibility.md) | How does it work with a keyboard and a screen reader? |
| [Privacy and security](privacy-and-security.md) | Which hosts are contacted, and which policy fits? |

## Reference

| Page | About |
| --- | --- |
| [Viewer](reference/viewer.md) | Options, methods and events of `Viewer` |
| [Core](reference/core.md) | `CoreViewer`, the picture without an interface |
| [Images](reference/images.md) | Image, camera, pose and source |
| [Providers](reference/providers.md) | Built-in providers and the provider interface |
| [Overlays](reference/overlays.md) | Markers, shapes, GeoJSON, detections, custom layers |
| [Map](reference/map.md) | `attachMap()` |
| [Element](reference/element.md) | `<mapilio-viewer>` |
| [React](reference/react.md) | `<MapilioViewer>` |
| [Embed](reference/embed.md) | The embed client and the messages |
| [URL](reference/url.md) | Parameters in links |
| [Errors](reference/errors.md) | All error codes |
| [Theming](reference/theming.md) | CSS custom properties, parts and slots |

## For contributors

| Page | About |
| --- | --- |
| [Contributing](../CONTRIBUTING.md) | Set-up, scripts, tests, how to propose a change |
| [Architecture](architecture.md) | How the viewer is built |
| [Changelog](../CHANGELOG.md) | What changed |
