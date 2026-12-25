# Concepts

The words that the options, the events and the other pages use.

## Images

An image is one photo at one place. It has an id, a position, usually a capture date, and a camera. There are two kinds of cameras:

- `equirectangular`: a panorama, 360° around and 180° from top to bottom.
- `perspective`: a flat photo, with a horizontal field of view.

A street can mix both. When a provider gives no more than a file, the size decides: exactly 2:1 and at least 4000 pixels wide is a panorama, anything else a flat photo. A smaller panorama needs `projection: 'equirectangular'`.

## Sequences

A sequence is a row of images that somebody took on one drive or walk, in capture order. The buttons for the previous and next photo and playback go along the sequence. Playback may leave some images out to keep its speed.

`position` counts from 0 within a sequence. The provider can also give a `frame`, which is only for sorting and can have gaps.

## Links

A link leads from one image to another. Links are what the arrows on the road show. There are four kinds:

```text
                      b7
                      │
                      │ branch: a sequence that crosses here
                      │
   a1 ───── a2 ───── a3 ───── a4          c1 ───── c2
              prev  shown  next
                               continue: from the last image of a
                               sequence to one that carries on there
```

The viewer works links out from the positions of the images around the shown one. Nobody has to write them down. Images that belong to no sequence are linked too, by `continue`, if their direction is known. A provider or an item of your own list can also state links.

Links are ready a moment after the image, because the surroundings have to load first. `getLinks()` returns `null` until then, and the `links` event says when.

## Alternates

Alternates are images of the same place from other passes, grouped by day. The list of dates in the interface is made of them. They are apart from links: a link takes you further, an alternate takes you to another time.

## The view and the image have separate directions

All directions are bearings: degrees clockwise from north, so 0 is north and 90 is east.

- The bearing of an image, `image.pose.bearing`, is the direction of the middle of the picture. It does not change when somebody turns.
- The direction of travel, `image.pose.travelBearing`, is where the camera was going. A camera that looks to the side has another bearing than its direction of travel.
- The bearing of the view, `getView().bearing`, is the direction of the middle of the screen. It changes with each drag.
- `getView().yaw` is the angle between the two: the bearing of the view minus that of the image.

`pitch` is the angle above the horizon. `fov` is the field of view along the longer side of the viewer, so a small `fov` means that you are zoomed in.

When you move, the viewer keeps the bearing of the view and not the yaw. You look at the same side of the street from the next image, even if its camera pointed elsewhere. From one flat photo to the next it keeps the place in the picture instead.

## Tiers: how well a direction is known

Positions and directions in street imagery come from phones, dashcams and survey cars, and some are wrong. The viewer sorts each image into a tier, `image.pose.tier`:

| Tier | The direction of the image | Where it comes from |
| --- | --- | --- |
| `exact` | Is measured | Grade A or B of the provider, or worked out from the pictures |
| `approximate` | Is stated by somebody | Grade C, the camera, or your own `bearing` |
| `assumed` | Is taken from the direction of travel | Grade D, or the path of the sequence |
| `none` | Is unknown | Nothing to go by |

What follows from it:

| | `exact` | `approximate` | `assumed` | `none` |
| --- | --- | --- | --- | --- |
| Arrows on the road, presses on the picture | Yes | Yes | Yes | No, only previous and next |
| Compass | Yes | Yes | Yes | Hidden |
| Cone on the map | As wide as the view | The same, paler | The same, paler | A dot without a cone |
| Markers and GeoJSON at a place in the world | Yes | Only if you allow it | Only if you allow it | No |
| `lookAt()` | Yes | Yes | Yes | Rejects with `pose_insufficient` |

You allow it with `minPoseTier` on the overlay. The default is `exact`, because a label on the wrong house is worse than none.

At tier `none` the bearing of the view is relative to the middle of the picture, and 0 does not mean north.

The tier says nothing about the position of an image. A flat photo has one more condition: the viewer places things on the ground only when its field of view was measured or comes from a table of cameras. Otherwise a press on the picture is one step in that direction.

If you know the direction of a camera better than the data does, tell the viewer with [a pose correction](guides/your-own-images.md#correcting-a-pose).

## Providers

A provider is the object that knows where images come from. The viewer asks it for an image by id and for the images around a place, and does the rest. `mapilio()` is the default. [Providers](guides/providers.md) covers the others and how to write one.

## Next

- [Navigation](guides/navigation.md): how links turn into arrows, and what a press does.
- [Overlays and detections](guides/overlays-and-detections.md): placing things in the picture and in the world.
- [Images](reference/images.md): each field of an image.
