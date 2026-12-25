# Security policy

## Report a vulnerability

Please report it in private, not in an issue: use [the advisory form of this repository](https://github.com/mapilio/Viewer-SDK/security/advisories/new). Only the maintainers can read what you write there.

Tell us which version and browser you used, what an attacker can do, and how to see it. A small page that shows the problem helps most.

We answer in the advisory, and keep you informed there until a fixed version is out. The advisory is published with that version, with your name if you want it there.

## Supported versions

Fixes go into the latest version. Before the first release on npm, that is the `main` branch.

## In scope

- Text or addresses from a provider, a URL or an overlay that run as script, or that change the page around the viewer.
- Messages to the embed page or its client that are accepted from an origin that should not be heard, or that tell more than they should.
- A way around the content security policy or Trusted Types that the viewer is meant to work under.
- Requests to hosts that neither the provider nor the page asked for.
- The published files: something in the package that is not built from this repository.

## Out of scope

- The servers that provide images or data, and the Mapilio website and apps.
- Pages that use the viewer, unless the viewer is the cause.
- What your own code does in hooks such as `transformRequest`, `onLink` or `draw`.
- Vulnerabilities in development tools that do not reach the published files. A normal issue is fine for those.
