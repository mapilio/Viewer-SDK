import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { StageImage } from '../../../../src/core/internal.ts';
import { verticalFov } from '../../../../src/core/math/camera.ts';
import { screenOf } from '../../../../src/core/math/screen.ts';
import { fovToFit } from '../../../../src/core/math/view.ts';
import { createGround, drawCursor, placeInView } from '../../../../src/core/scene/ground.ts';
import type { Look, Mark } from '../../../../src/core/scene/ground.ts';
import type { Room } from '../../../../src/shared/room.ts';
import { angleDiff, RAD } from '../../../../src/shared/angles.ts';
import type { GroundMarker, ScreenPoint, ViewState } from '../../../../src/types/index.ts';
import { recorder, viewOf } from './dom.ts';

const image: StageImage = { id: 'a', cameraHeight: 2, hiddenBelow: 0, ground: true };
const look = { pad: 64 } as Look;
const near = (actual: number, expected: number, by = 0.01): void => assert.ok(Math.abs(actual - expected) <= by, `${actual} is not ${expected}`);

const marker = (id: string, bearing: number, distance?: number, more: Partial<GroundMarker> = {}): GroundMarker => ({
  id,
  bearing,
  label: id,
  ...(distance === undefined ? {} : { distance }),
  ...more,
});

type Corners = (ScreenPoint | null)[];

function run(markers: GroundMarker[], stage = image, edges?: (view: ViewState) => Corners) {
  const ground = createGround();
  ground.setMarkers(markers);
  let time = 1000;
  const place = (view: Partial<ViewState> = {}, held: unknown = null, step = 16): Mark[] => {
    const whole = viewOf(view);
    return ground.place(whole, stage, look, held, (time += step), edges?.(whole));
  };
  const settle = (view?: Partial<ViewState>, held?: unknown): Mark[] => {
    let marks = place(view, held);
    for (let i = 0; i < 60 && ground.moving; i++) marks = place(view, held);
    assert.equal(ground.moving, false);
    return marks;
  };
  return { ground, place, settle };
}

const ids = (marks: Mark[]): string[] => marks.map((mark) => `${mark.pad ? 'pad' : 'road'} ${mark.marker.id}`);
const wide = ({ box }: Mark): number => box.x1 - box.x0;
const middle = ({ x, y, box }: Mark): ScreenPoint => ({ x: x + (box.x0 + box.x1) / 2, y: y + (box.y0 + box.y1) / 2 });

test('an arrow lies at its place on the road', () => {
  const [mark] = run([marker('m', 20, 6)]).place({ pitch: -10 });
  const place = screenOf(viewOf({ pitch: -10 }))([6 * Math.sin(20 * RAD), -2, 6 * Math.cos(20 * RAD)])!;
  near(mark!.x, place.x, 1);
  near(mark!.y, place.y, 1);
  assert.deepEqual([mark!.pad, mark!.alpha, mark!.live], [false, 1, true]);
});

test('an arrow is 1.35 m wide between its limits, and larger ahead than aside', () => {
  const at = (distance: number, bearing = 0, view: Partial<ViewState> = {}): number => wide(run([marker('m', bearing, distance)]).place({ pitch: -20, ...view })[0]!);
  assert.ok(at(60) > 56 && at(60) < 80);
  assert.ok(at(9) > at(20) && at(20) >= at(60) - 1);
  assert.ok(at(3) <= 140);
  assert.ok(at(3, 0, { width: 330, height: 250 }) <= 48.01);
  assert.ok(at(3, 0, { width: 390, height: 844 }) < at(3));
});

test('an arrow points up ahead, and to its side of the road beside it', () => {
  const tip = (bearing: number): ScreenPoint => run([marker('m', bearing, 8)]).place({ pitch: -10 })[0]!.shape[5]!;
  near(tip(0).x, 0, 0.5);
  assert.ok(tip(0).y < 0);
  assert.ok(tip(50).x > 10);
  assert.ok(tip(-50).x < -10);
  const turned = run([marker('m', 0, 8, { heading: 90 })]).place({ pitch: -10 })[0]!;
  near(turned.x, 480, 1);
  assert.ok(turned.shape[5]!.x > 10);
});

test('an arrow whose place leaves the picture stays behind at the edge', () => {
  const { settle } = run([marker('m', 0, 6)]);
  for (const bearing of [0, 40, 60, 73]) {
    const [mark] = settle({ bearing });
    assert.deepEqual([mark!.pad, mark!.alpha], [false, 1], String(bearing));
    assert.ok(mark!.x + mark!.box.x0 >= 15.9);
  }
  assert.ok(settle({ pitch: 12 })[0]!.y + settle({ pitch: 12 })[0]!.box.y1 <= 540 - 23.9);
});

test('a way has an arrow on the road up to 74 degrees off the view, and keeps it up to 78', () => {
  const { settle } = run([marker('m', 0, 6), marker('other', 120, 6)]);
  const on = (bearing: number): boolean => settle({ bearing }).some(({ marker: { id }, pad }) => id === 'm' && !pad);
  assert.deepEqual([73, 77, 79, 77, 75, 73].map(on), [true, true, false, false, false, true]);
});

test('an arrow keeps out of the room that the controls take', () => {
  const room: Room = { top: 60, right: 60, bottom: 80, left: 20, between: { left: 200, right: 100, bottom: 30 } };
  const { ground, settle } = run([marker('m', 0, 1.2)]);
  ground.room = room;
  const lowest = (bearing: number): number => {
    const [mark] = settle({ bearing, pitch: -5 });
    return mark!.y + mark!.box.y1;
  };
  near(lowest(0), 540 - 30, 0.5);
  near(lowest(60), 540 - 80, 0.5);
  near(lowest(-60), 540 - 80, 0.5);
});

test('no arrow lies on ground that the carrier hides', () => {
  const stage = { ...image, hiddenBelow: 20 };
  const edge = 2 / Math.tan(20 * RAD);
  const [mark] = run([marker('m', 0, edge - 2)], stage).settle({ pitch: -20 });
  const shore = screenOf(viewOf({ pitch: -20 }))([0, -2, edge])!.y;
  assert.ok(mark!.y + mark!.box.y1 <= shore);
  assert.deepEqual(ids(run([marker('m', 0, 6)], { ...image, hiddenBelow: 10 }).settle({ pitch: -60 })), ['pad m']);
});

test('the place at rest is beyond the hidden ground and inside the picture', () => {
  for (const [width, height] of [[1440, 900], [390, 844], [330, 250]] as const) {
    const view = viewOf({ width, height, pitch: -5, fov: 100 });
    const free = placeInView(view, null, 2, 0);
    const car = placeInView(view, null, 2, 9);
    assert.ok(car > 9.4 && car < 16, String(car));
    assert.ok(free > 1 && free < car, String(free));
    assert.ok(placeInView(view, { top: 10, right: 10, bottom: 100, left: 10 }, 2, 0) > free);
    const [mark] = run([marker('m', 0, free)]).settle({ width, height, pitch: -5, fov: 100 });
    const at = screenOf(view)([0, -2, free])!;
    near(mark!.y, at.y, 1);
    const [beyond] = run([marker('m', 0, car)]).settle({ width, height, pitch: -5, fov: 100 });
    near(beyond!.y + beyond!.box.y1, screenOf(view)([0, -2, 9.4])!.y, 4);
  }
});

test('the cursor goes by hidden ground that somebody measured, and is never too small to see', () => {
  const stage = { ...image, hiddenBelow: 20 };
  const edge = 2 / Math.tan(20 * RAD);
  const draw = (distance: number, on: StageImage, pitch = -20) => drawCursor(recorder(), viewOf({ pitch }), on, { bearing: 0, state: 'go', distance }, '#fff');
  assert.equal(draw(edge - 0.1, stage), null);
  assert.ok(draw(edge + 0.1, stage));
  assert.ok(draw(edge - 0.1, { ...stage, isAssumed: true }));
  assert.equal(draw(9, { ...image, ground: false }), null);
  assert.equal(draw(60, image, 0)!.wide, 24);
  assert.equal(draw(2, image, -45)!.wide, 88);
});

test('the pad is a flat ring that turns against the view', () => {
  const at = (bearing: number, view: Partial<ViewState> = {}): Mark => run([marker('m', bearing)]).place(view)[0]!;
  const centre = 540 - 64;
  near(at(0).x, 480);
  near(at(0).y, centre - 36);
  near(at(90).x, 552);
  near(at(90).y, centre);
  near(at(180).y, centre + 36);
  near(at(90, { bearing: 90 }).x, 480);
  near(at(90, { width: 500 }).x, 250 + 68);
  near(at(90, { width: 330, height: 250 }).x, 165 + 40);
  near(at(90, { width: 330, height: 420 }).x, 165 + 68);
  near(at(30, { pitch: -60, fov: 40 }).x, at(30).x);
  assert.ok(at(0).shape[5]!.y < 0 && at(90).shape[5]!.x > 0);
});

test('the pad stands on the controls that would reach under it', () => {
  const { ground, place } = run([marker('m', 180)]);
  const lowest = (left: number): number => {
    ground.room = { top: 60, right: 16, bottom: 76, left: 16, between: { left, right: 66, bottom: 24 } };
    const [mark] = place({ width: 640, height: 360 });
    return mark!.y + mark!.box.y1;
  };
  const controls = 360 - 52;
  assert.ok(lowest(150) > controls);
  assert.ok(lowest(260) < controls - 12);
});

test('arrows without a distance always stand on the pad, the one ahead larger, and none near another', () => {
  const { place } = run([marker('back', 170), marker('ahead', 10), marker('beside', 30), marker('left', 280)]);
  const marks = place({ pitch: -10 });
  assert.deepEqual(ids(marks).sort(), ['pad ahead', 'pad back', 'pad left']);
  const size = (mark: Mark): number => Math.max(...mark.shape.map(({ x, y }) => Math.hypot(x, y / 0.56)));
  const by = (id: string): Mark => marks.find((mark) => mark.marker.id === id)!;
  near(size(by('ahead')) / size(by('back')), 1.3, 0.02);
});

test('road and pad change places once, however the view gets over the border', () => {
  const { place } = run([marker('m', 0, 6)]);
  place();
  for (const [from, to] of [[0, 60], [60, 0]] as const) {
    let changes = 0;
    let last = place({ pitch: from })[0]!.pad;
    for (let i = 0; i <= 400; i++) {
      const best = place({ pitch: from + ((to - from) * i) / 400 }).reduce((a, b) => (b.alpha > a.alpha ? b : a));
      if (best.pad !== last) changes++;
      last = best.pad;
    }
    assert.deepEqual([changes, last], [1, to === 60]);
  }
});

test('the pad comes after 100 ms and within 160 more, and a short look up brings none', () => {
  const { ground, place } = run([marker('m', 0, 6)]);
  place();
  const pads = (): number => place({ pitch: 60 }, null, 20).filter(({ pad }) => pad).length;
  assert.deepEqual([pads(), pads(), pads(), pads()], [0, 0, 0, 0]);
  place({}, null, 20);
  assert.deepEqual([pads(), pads(), pads(), pads(), pads()], [0, 0, 0, 0, 0]);
  let steps = 0;
  while (ground.moving) {
    place({ pitch: 60 }, null, 20);
    steps++;
  }
  assert.ok(steps >= 7 && steps <= 9, String(steps));
});

test('the first arrows are there at once, later ones come and go', () => {
  const { ground, place, settle } = run([marker('next', 0, 6)]);
  assert.equal(place()[0]!.alpha, 1);
  ground.setMarkers([marker('next', 0, 6), marker('side', 50, 6)]);
  const alpha = (id: string): number | undefined => place().find((mark) => mark.marker.id === id)?.alpha;
  const first = alpha('side')!;
  assert.ok(first > 0 && first < 0.2);
  assert.equal(alpha('next'), 1);
  assert.deepEqual(ids(settle()), ['road next', 'road side']);
  ground.setMarkers([marker('next', 0, 6)]);
  const going = place().find((mark) => mark.marker.id === 'side')!;
  assert.ok(going.alpha < 1 && !going.live);
  assert.deepEqual(ids(settle()), ['road next']);
});

test('the arrows of the next image take over from those of the last, by direction', () => {
  const { ground, place, settle } = run([marker('a', 0, 6), marker('b', 180, 6)]);
  settle();
  ground.pace = 320;
  ground.setMarkers([marker('c', 170, 8), marker('d', 40, 8)]);
  const seen: number[] = [];
  let marks = place();
  while (ground.moving) {
    const [mark] = marks.filter(({ pad }) => !pad);
    assert.deepEqual([mark!.marker.id, mark!.alpha, mark!.live], ['d', 1, true]);
    seen.push(mark!.x);
    marks = place();
  }
  assert.ok(seen.length >= 19 && seen.length <= 21, String(seen.length));
  assert.ok(seen.every((x, i) => !i || (x >= seen[i - 1]! && x - seen[i - 1]! < 60)));
  near(marks[0]!.x, settle()[0]!.x);
});

test('an arrow stays where it is when the view jumps with the next image, and turns over from there', () => {
  const { ground, place, settle } = run([marker('a', 58, 6)]);
  const { x } = settle({ bearing: 58 })[0]!;
  ground.turn(-6);
  near(place({ bearing: 52 })[0]!.x, x);
  assert.equal(ground.moving, false);
  ground.setMarkers([marker('b', 55, 6)]);
  const seen = [place({ bearing: 52 })[0]!.x];
  while (ground.moving) seen.push(place({ bearing: 52 })[0]!.x);
  near(seen[0]!, x, 3);
  assert.ok(seen.length > 5 && seen.every((at, i) => !i || at >= seen[i - 1]!));
  near(seen[seen.length - 1]!, run([marker('b', 55, 6)]).settle({ bearing: 52 })[0]!.x);
});

test('an arrow turns to its own way when nobody else takes its place', () => {
  const { ground, place, settle } = run([marker('a', 58, 6)]);
  settle({ bearing: 58 });
  ground.turn(-6);
  ground.setMarkers([marker('a', 58, 6)]);
  place({ bearing: 52 });
  assert.equal(ground.moving, true);
  near(settle({ bearing: 52 })[0]!.x, run([marker('a', 58, 6)]).settle({ bearing: 52 })[0]!.x);
});

test('a view that jumps further than an arrow turns has nothing to do with the last one', () => {
  const { ground, place, settle } = run([marker('a', 0, 6)]);
  settle();
  ground.turn(61);
  near(place({ bearing: 20 })[0]!.x, run([marker('a', 0, 6)]).settle({ bearing: 20 })[0]!.x);
});

test('an arrow does not turn over to a way more than 60 degrees off', () => {
  for (const [turn, swings] of [[59, true], [61, false]] as const) {
    const { ground, place, settle } = run([marker('a', 0, 6)]);
    settle();
    ground.setMarkers([marker('b', turn, 6)]);
    const marks = place();
    assert.deepEqual(ids(marks), swings ? ['road b'] : ['road b', 'road a']);
    assert.equal(marks[0]!.alpha === 1, swings);
    assert.equal(marks[0]!.x < 500, swings);
  }
});

test('markers that say the same again move nothing', () => {
  const { ground, settle, place } = run([marker('a', 10, 6)]);
  settle();
  ground.setMarkers([marker('a', 10, 6, { label: 'other' })]);
  assert.equal(place()[0]!.marker.label, 'other');
  assert.equal(ground.moving, false);
});

test('the arrow that has the focus is always there', () => {
  const [ahead, back] = [marker('ahead', 0, 6), marker('back', 180, 6)];
  const { settle } = run([ahead, back]);
  assert.deepEqual(ids(settle()), ['road ahead']);
  assert.deepEqual(ids(settle({}, back)), ['road ahead', 'pad back']);
  assert.deepEqual(ids(settle({}, ahead)), ['road ahead']);
});

test('arrows are hit in fields of 44 px and more, the nearer centre first', () => {
  const { ground, settle } = run([marker('ahead', 0), marker('right', 40), marker('back', 180)]);
  const marks = settle();
  const [ahead, right] = ['ahead', 'right'].map((id) => middle(marks.find((mark) => mark.marker.id === id)!)) as [ScreenPoint, ScreenPoint];
  assert.equal(ground.hit(ahead.x, ahead.y - 21)?.id, 'ahead');
  assert.equal(ground.hit(ahead.x, ahead.y - 23), null);
  assert.equal(ground.hit(ahead.x + 0.4 * (right.x - ahead.x), ahead.y + 0.4 * (right.y - ahead.y))?.id, 'ahead');
  assert.equal(ground.hit(right.x, right.y)?.id, 'right');
  assert.equal(ground.hit(20, 20), null);
});

const flat = { projection: 'perspective', width: 4000, height: 3000, hfov: 70, hfovSource: 'default' } as const;
const TALL = verticalFov(flat);

const corners = (view: ViewState): Corners => {
  const [x, y] = [Math.tan(35 * RAD), Math.tan((TALL / 2) * RAD)];
  return [[-x, y], [x, y], [x, -y], [-x, -y]].map(([right, up]) => screenOf(view)([right!, up!, 1]));
};

test('the arrows of a flat photo stay inside it', () => {
  const { settle } = run([marker('m', 0, 4)], { ...image, cameraHeight: 1.3, ground: false }, corners);
  const view = { width: 900, height: 500, flat: true, fov: fovToFit({ width: 900, height: 500, flat: true }, 70, TALL) };
  for (const bearing of [0, 20, -30, 45]) {
    const whole = viewOf({ ...view, bearing });
    const [a, b, , d] = corners(whole) as ScreenPoint[];
    const [mark] = settle({ ...view, bearing });
    assert.equal(mark!.pad, false);
    for (const { x, y } of mark!.shape) {
      assert.ok(mark!.x + x > Math.max(a!.x, d!.x) && mark!.x + x < b!.x, String(bearing));
      assert.ok(mark!.y + y < Math.max(d!.y, corners(whole)[2]!.y));
    }
  }
});

test('a flat photo that is small in the frame has its arrows on the pad below it', () => {
  const frame = { width: 390, height: 844, flat: true };
  const { settle } = run([marker('m', 0, 4)], { ...image, cameraHeight: 1.3, ground: false }, corners);
  const fov = fovToFit(frame, 70, TALL);
  const [mark] = settle({ ...frame, fov });
  assert.equal(mark!.pad, true);
  assert.ok(mark!.y + mark!.box.y0 > corners(viewOf({ ...frame, fov }))[2]!.y);
  assert.equal(settle({ ...frame, fov: 40 })[0]!.pad, false);
});

const FRAMES = [[1440, 900], [844, 390], [640, 360], [390, 844], [320, 568], [330, 250]] as const;
const WAYS = [[0, 180], [0, 100, 180], [0, 18, 180], [0, 95, 180, 268], [0, 40, 75, 200], [0, 33, 66, 100], [350, 5, 20, 100]] as const;

const roomFor = (width: number, height: number): Room => {
  const small = width <= 400 && height <= 320;
  return small
    ? { top: 40, right: 10, bottom: 50, left: 10, between: { left: 76, right: 44, bottom: 14 } }
    : { top: 60, right: 16, bottom: height > 500 ? 74 : 66, left: 16, between: { left: 150, right: 66, bottom: 24 } };
};

const apart = (a: Mark, b: Mark): number => Math.max(a.x + a.box.x0 - b.x - b.box.x1, b.x + b.box.x0 - a.x - a.box.x1, a.y + a.box.y0 - b.y - b.box.y1, b.y + b.box.y0 - a.y - a.box.y1);

for (const [kind, pitch] of [['a panorama', -3], ['a panorama looking down', -25], ['a flat photo', 0]] as const) {
  test(`in ${kind} no arrow jumps, meets another or gets under a control, all the way round`, () => {
    for (const [width, height] of FRAMES) {
      for (const all of WAYS) {
        for (const room of [null, roomFor(width, height)]) {
          const isFlat = kind === 'a flat photo';
          const ways = all.filter((bearing) => !isFlat || angleDiff(bearing, 0) <= 55);
          const stage = { ...image, hiddenBelow: isFlat ? 0 : 12.5, ...(isFlat && { cameraHeight: 1.3, ground: false }) };
          const frame = { width, height, ...(isFlat ? { flat: true, fov: fovToFit({ width, height, flat: true }, 70, TALL) } : { fov: 100, pitch }) };
          const down = isFlat ? 1.3 / Math.tan((TALL / 2) * RAD) : 9;
          const distance = placeInView(viewOf({ ...frame, pitch: Math.max(pitch, -3) }), room, stage.cameraHeight, down);
          const { ground, place } = run(ways.map((bearing) => marker(`w${bearing}`, bearing, distance)), stage, isFlat ? corners : undefined);
          ground.room = room;
          const where = `${width}x${height} ${ways.join()} ${room ? 'room' : 'free'}`;
          let former = new Map<string, Mark>();
          const [least, most] = isFlat ? [-60, 60] : [-180, 180];
          for (let bearing = least; bearing <= most; bearing += 0.25) {
            const all = place({ ...frame, bearing }, null, 10);
            const marks = all.filter(({ pad, alpha }) => !pad && alpha > 0);
            const at = `${where} at ${bearing}`;
            const now = new Map(marks.map((mark) => [mark.marker.id, mark]));
            for (const [id, mark] of now) {
              const before = former.get(id);
              if (before) assert.ok(Math.hypot(mark.x - before.x, mark.y - before.y) < 9, `${at}: ${id} jumps by ${Math.hypot(mark.x - before.x, mark.y - before.y)}`);
              for (const other of marks) assert.ok(other === mark || apart(mark, other) > 4, `${at}: ${id} and ${other.marker.id}, ${apart(mark, other)}`);
              if (width === 330) assert.ok(wide(mark) <= 48.01, at);
              if (!room) continue;
              for (const point of mark.shape) {
                const [x, y] = [mark.x + point.x, mark.y + point.y];
                const covered = y > height - room.between!.bottom || (y > height - room.bottom && (x < room.between!.left || x > width - room.between!.right));
                assert.ok(!covered, `${at}: ${id} is under a control`);
              }
            }
            if (!isFlat) {
              const live = new Set(all.filter(({ alpha }) => alpha > 0).map(({ marker: { id }, pad }) => (pad ? 'pad' : id)));
              for (const way of ways) assert.ok(angleDiff(way, bearing) > 74 || live.has(`w${way}`) || live.has('pad'), `${at}: ${way} is missing`);
            }
            former = now;
          }
        }
      }
    }
  });
}

test('no arrow jumps while the view tilts and zooms', () => {
  for (const [width, height] of FRAMES) {
    const { place } = run([0, 18, 95].map((bearing) => marker(`w${bearing}`, bearing, 11)), { ...image, hiddenBelow: 12.5 });
    for (const path of [(t: number) => ({ pitch: -30 + 80 * t, fov: 100 }), (t: number) => ({ pitch: -10, fov: 120 * (1 - t) + 20 * t }), (t: number) => ({ pitch: 50 - 80 * t, fov: 70 })]) {
      let former = new Map<string, Mark>();
      for (let i = 0; i <= 600; i++) {
        const view = path(i / 600);
        const now = new Map(place({ width, height, bearing: 20, ...view }, null, 10).map((mark) => [`${mark.pad} ${mark.marker.id}`, mark]));
        for (const [id, mark] of now) {
          const before = former.get(id);
          const jump = before && i > 20 ? Math.hypot(mark.x - before.x, mark.y - before.y) : 0;
          assert.ok(jump < 12, `${width}x${height} ${id} by ${jump} at ${JSON.stringify(view)}`);
        }
        former = now;
      }
    }
  }
});
