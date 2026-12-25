# Errors

Everything that goes wrong is a `ViewerError` with a `code`. It reaches you as the event `error`, as the rejection of a promise, or both.

```js
import { Viewer, isViewerError } from '@mapilio/viewer';

const viewer = new Viewer({ container: 'viewer', image: '7490662' });

viewer.on('error', (error) => console.warn(error.code, error.message));

try {
  await viewer.moveTo('7490663');
} catch (error) {
  if (isViewerError(error) && error.code === 'image_not_found') console.log('No such image');
}
```

| Member | Meaning |
|---|---|
| `name` | `'ViewerError'` |
| `code` | An `ErrorCode`, see below. Codes do not change within a major version; messages may |
| `message` | For the console, in English. The interface shows texts of its own |
| `fatal` | `true`: the image that was asked for cannot be shown. `false`: the viewer goes on with less |
| `imageId` | The image, if the error is about one |
| `status` | HTTP status, if there was an answer |
| `cause` | The error below, if there is one |

Use `isViewerError(value)` rather than `instanceof`. It also works when a page has two copies of the package, or the error comes from a frame.

`new ViewerError(code, message?)` makes one, for a [provider of your own](../guides/providers.md#errors).

## Events and rejected promises

- The event `error` is for work that the viewer does by itself: moves, images, data, drawing.
- A rejected promise answers the caller. When a move fails, both happen, except for the codes under [Answers to a call](#answers-to-a-call).
- `invalid_options` is also thrown by the constructor.
- An `image` in the constructor that cannot be an id has no caller to answer. The viewer shows a message, and `navigate` comes with `phase: 'cancel'` and the code `invalid_id`.
- `superseded` and `aborted` are never sent as `error`, because nothing went wrong.

You may ignore a promise. It does not end up as an unhandled rejection.

## Images

| Code | When | Fatal |
|---|---|---|
| `image_not_found` | The provider does not know the id | Yes |
| `no_image_near` | No image within the radius of a place | No |
| `image_unavailable` | The image is known, and its file is gone, or its `source` breaks a rule, with the message `Invalid source` | Yes |
| `image_timeout` | The host of the files does not answer in time | Yes |
| `image_decode_failed` | The file is broken, or there is no memory for it | Yes |
| `image_route_degraded` | A kind of file failed several times, and the viewer uses the fallback for a while | No |
| `local_network_blocked` | The browser does not let this page read from a private network | Yes |

The table shows the usual value of `fatal`. A file that was only loaded ahead is not fatal when it fails.

## Data

| Code | When |
|---|---|
| `provider_error` | The server answered with an error or something unreadable, or a provider threw an error of another kind, which is the `cause` then |
| `network` | No connection |
| `timeout` | No answer in time. Also from `connectEmbed()` and `createEmbed()` |
| `rate_limited` | The server answered 429 |

## Drawing

| Code | When |
|---|---|
| `webgl2_unavailable` | The browser has no WebGL 2. A still picture is shown |
| `renderer_selftest_failed` | WebGL 2 is there and draws wrongly. A still picture is shown |
| `context_lost` | The browser took WebGL away and did not give it back. A still picture is shown |
| `zero_size` | The container has no height or no width. The viewer starts when it gets one |

## Answers to a call

These reject a promise, or are thrown, and are not sent as `error`.

| Code | When |
|---|---|
| `invalid_options` | An option or argument that cannot work |
| `invalid_id`, `invalid_target` | An id or a target that cannot be one |
| `superseded` | A newer move took over |
| `aborted` | Your `signal` said stop, or the provider was replaced |
| `not_ready` | `lookAt()` or `snapshot()` before the first image |
| `pose_insufficient` | `lookAt()` on an image whose direction is unknown |
| `unsupported` | Not possible here: a motion sensor, sharing, `snapshot()` without WebGL 2 |
| `destroyed` | `destroy()` was called in the meantime |
| `unknown_method`, `invalid_params`, `unsupported_version` | From the [messages](embed.md#messages) of an embedded page |
