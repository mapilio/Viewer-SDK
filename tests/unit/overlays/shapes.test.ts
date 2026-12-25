import assert from 'node:assert/strict';
import { test } from 'node:test';
import { bearingPitch } from '../../../src/core/math/mat3.ts';
import type { Vec3 } from '../../../src/core/math/mat3.ts';
import { rayAt } from '../../../src/core/math/view.ts';
import { Box } from '../../../src/overlays/box.ts';
import { Polygon } from '../../../src/overlays/polygon.ts';
import { Polyline } from '../../../src/overlays/polyline.ts';
import { boxRing, clip, declutter, distanceTo, divide, eyeOf, period, turnsAround, unwrap } from '../../../src/overlays/shapes.ts';
import type { ScreenPoint } from '../../../src/types/index.ts';
import { frameOf, HERE, recorder, towardsPano, towardsPhoto, viewOf } from '../core/scene/dom.ts';
import type { Call } from '../core/scene/dom.ts';

const near = (actual: number, expected: number, by = 1e-6): void => assert.ok(Math.abs(actual - expected) <= by, `${actual} is not ${expected}`);

const added = <T extends Box | Polygon | Polyline>(overlay: T, towards = towardsPano): T => {
  overlay.attach({ remove() {}, invalidate() {}, setView: () => Promise.resolve(), getImageId: () => 'a', towards });
  return overlay;
};

const draw = (overlay: Box | Polygon | Polyline, view = {}, more = {}, ctx?: CanvasRenderingContext2D): Call[] => {
  const calls: Call[] = [];
  overlay.draw(ctx ?? recorder(calls), frameOf(view, more));
  return calls;
};

const names = (calls: Call[]): string[] => [...new Set(calls.map(([name]) => name))];

test('a path takes the short way across the seam of a panorama', () => {
  assert.deepEqual(unwrap([[0.9, 0.5], [0.1, 0.5], [0.95, 0.6]], 1).map(([u]) => Math.round(u! * 100)), [90, 110, 95]);
  assert.deepEqual(unwrap([[170, 0], [-170, 5]], 360), [[170, 0], [190, 5]]);
  assert.deepEqual(unwrap([[0.9, 0.5], [0.1, 0.5]], Infinity), [[0.9, 0.5], [0.1, 0.5]]);
});

test('only a full circle has a seam', () => {
  assert.equal(period('image', towardsPano), 1);
  assert.equal(period('image', towardsPhoto), Infinity);
  assert.equal(period('sphere', towardsPhoto), 360);
  assert.equal(period('geo', towardsPano), Infinity);
});

test('a box goes across the seam when its left edge is right of its right edge, and stays as wide as it is', () => {
  const across = unwrap(boxRing([0.95, 0.4, 0.05, 0.6]), 1).map(([u]) => u!);
  near(Math.min(...across), 0.95);
  near(Math.max(...across), 1.05);
  const wide = unwrap(boxRing([0.1, 0.4, 0.9, 0.6]), 1).map(([u]) => u!);
  near(Math.max(...wide) - Math.min(...wide), 0.8);
});

test('an edge in the image follows its parallel, and a geodesic one bulges', () => {
  const ends = [[0.4, 0.25], [0.6, 0.25]];
  const pitches = (geodesic: boolean): number[] => divide('image', ends, geodesic, towardsPano).map((v) => bearingPitch(v!)[1]);
  const image = pitches(false);
  assert.equal(image.length, 37);
  for (const pitch of image) near(pitch, 45);
  const great = pitches(true);
  near(great[0]!, 45);
  assert.ok(Math.max(...great) > 50);
  assert.ok(great.length < image.length);
});

test('an edge on the map is a straight line on the ground', () => {
  const [lng, lat] = HERE;
  const line = divide('geo', [[lng - 0.0001, lat + 0.0001], [lng + 0.0001, lat + 0.0001]], false, towardsPano) as Vec3[];
  assert.ok(line.length > 30);
  for (const [, y, z] of line) near(-z / y, 11.12 / 2, 0.02);
});

test('a line is cut where it leaves the cone around the view', () => {
  for (const fov of [60, 100, 150]) {
    const view = viewOf({ fov });
    const eye = eyeOf(view);
    const level = divide('sphere', [[-179, 0], [0, 0], [179, 0]], false, towardsPano);
    const { pieces, whole } = clip(level, eye);
    assert.equal(whole, false);
    assert.equal(pieces.length, 1);
    const [first, last] = [pieces[0]![0]!, pieces[0]![pieces[0]!.length - 1]!];
    assert.ok(first.x < 0 && last.x > view.width, `${fov}: ${first.x} to ${last.x}`);
    near(first.x + last.x, view.width, 0.5);
    for (const { x, y } of pieces[0]!) assert.ok(Number.isFinite(x) && Math.abs(y - view.height / 2) < 1e-6);
  }
});

test('lines are cut 10 degrees outside of the corners of the picture', () => {
  for (const view of [viewOf({ fov: 40 }), viewOf({ fov: 100 }), viewOf({ fov: 150, width: 540, height: 960 })]) {
    const corner = Math.acos(rayAt(view, 0, 0)[2]);
    near((Math.acos(eyeOf(view).limit) - corner) * (180 / Math.PI), 10);
  }
});

test('a line that comes back into the view is drawn in two parts', () => {
  const ring = divide('sphere', [[-40, 0], [-180, 0], [-320, 0]], false, towardsPano);
  const { pieces } = clip(ring, eyeOf(viewOf()));
  assert.equal(pieces.length, 2);
  assert.ok(pieces[0]![pieces[0]!.length - 1]!.x < 0 && pieces[1]![0]!.x > 960);
});

test('what lies all in the view is whole', () => {
  const { pieces, whole } = clip(divide('sphere', [[-5, 0], [5, 0]], false, towardsPano), eyeOf(viewOf()));
  assert.deepEqual([pieces.length, whole], [1, true]);
});

test('the distance to a shape is that to its lines, and none inside a closed one', () => {
  const square: ScreenPoint[] = [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }, { x: 0, y: 0 }];
  assert.equal(distanceTo({ x: 4, y: 5 }, [square], true), 0);
  assert.equal(distanceTo({ x: 4, y: 5 }, [square], false), 4);
  assert.equal(distanceTo({ x: 13, y: 14 }, [square], true), 5);
  const hole = square.map(({ x, y }) => ({ x: 4 + x / 5, y: 4 + y / 5 }));
  assert.equal(distanceTo({ x: 5, y: 5 }, [square, hole], true), 1);
});

test('things find room in the order they come', () => {
  const thing = (x: number, width = 10) => ({ rect: [x, 0, width, 10] as const });
  const [a, b, c, d] = [thing(0), thing(5), thing(20), thing(8, 15)];
  const taken = [thing(100)];
  assert.deepEqual(declutter([a, b, c, d], taken), [a, a, c, a]);
  assert.equal(taken.length, 3);
});

test('the size on screen decides how a box is drawn', () => {
  const box = (size: number): string[] => names(draw(added(new Box({ box: [0.5, 0.5, 0.5 + size, 0.5 + size], label: 'Sign' }))));
  assert.ok(box(0.002).includes('arc') && !box(0.002).includes('closePath'));
  assert.ok(box(0.05).includes('closePath') && box(0.05).includes('fillText'));
});

test('a shape that was cut is drawn but not filled', () => {
  const square = (half: number) => added(new Polygon({ path: { space: 'sphere', points: [[-half, 10], [half, 10], [half, -10], [-half, -10]] }, edges: 'image' }));
  assert.ok(names(draw(square(20))).includes('fill'));
  const cut = names(draw(square(85)));
  assert.ok(cut.includes('stroke') && !cut.includes('fill') && !cut.includes('closePath'));
});

test('the outline has a halo, and none while the view moves', () => {
  const box = added(new Box({ box: [0.45, 0.45, 0.55, 0.55], label: 'Sign', style: { stroke: 'red', strokeWidth: 3 } }));
  const inks = (moving: boolean): unknown[][] => draw(box, {}, { moving }).flatMap(([name, color, width]) => (name === 'ink' && width !== 1 ? [[color, width]] : []));
  assert.deepEqual(inks(false), [['#111', 5.5], ['red', 3]]);
  assert.deepEqual(inks(true), [['red', 3]]);
});

test('a box is hit within 24 px, inside and around it', () => {
  const box = added(new Box({ box: [0.45, 0.45, 0.55, 0.55], data: 'sign' }));
  draw(box);
  assert.equal(box.hitTest({ x: 480, y: 270 }), 'sign');
  const [left, top] = box.locate()!.box!;
  assert.equal(box.hitTest({ x: left - 23, y: 270 }), 'sign');
  assert.ok(box.area > 0);
  assert.equal(box.hitTest({ x: left - 25, y: 270 }), null);
  assert.equal(box.hitTest({ x: left - 20, y: top - 20 }), null);
});

test('a box across the seam is hit on both sides of it', () => {
  const box = added(new Box({ box: [0.97, 0.45, 0.03, 0.55], data: 'sign' }));
  draw(box, { bearing: 180 });
  for (const x of [400, 480, 560]) assert.equal(box.hitTest({ x, y: 270 }), 'sign');
  assert.equal(box.hitTest({ x: 700, y: 270 }), null);
  draw(box, { bearing: 0 });
  assert.equal(box.hitTest({ x: 480, y: 270 }), null);
});

test('a line is hit along its way only, and is smaller than the area it goes around', () => {
  const line = added(new Polyline({ path: { space: 'image', points: [[0.45, 0.45], [0.55, 0.55]] }, data: 'line' }));
  const area = added(new Box({ box: [0.45, 0.45, 0.55, 0.55] }));
  draw(line);
  draw(area);
  assert.equal(line.hitTest({ x: 480, y: 270 }), 'line');
  assert.equal(line.hitTest({ x: 540, y: 220 }), null);
  area.hitTest({ x: 480, y: 270 });
  assert.ok(line.area < area.area);
});

test('while the view moves the 60 shapes nearest to its centre are drawn in full', () => {
  const ctx = recorder();
  const boxes = Array.from({ length: 100 }, (_, i) => {
    const u = 0.4 + ((i * 37) % 100) / 500;
    return { u, box: added(new Box({ box: [u, 0.48, u + 0.02, 0.52] })) };
  });
  const frames = [frameOf(), frameOf({}, { moving: true })];
  const full: number[] = [];
  for (const frame of frames) {
    full.length = 0;
    for (const { u, box } of boxes) {
      box.draw(ctx, frame);
      if (box.locate()!.box![2] > 20) full.push(Math.abs(u + 0.01 - 0.5));
    }
  }
  assert.equal(full.length, 60);
  assert.ok(Math.max(...full) < 0.0625, String(Math.max(...full)));
});

test('overlays do not take each other away: only labels look for room between them', () => {
  const calls: Call[] = [];
  const [ctx, frame] = [recorder(calls), frameOf()];
  const tiny = ['A', 'B', 'C'].map((label) => added(new Box({ box: [0.5, 0.5, 0.501, 0.501], label, data: label })));
  const named = added(new Box({ box: [0.4, 0.5, 0.45, 0.55], label: 'A long label' }));
  for (const overlay of [named, ...tiny]) overlay.draw(ctx, frame);
  const [x, y] = named.locate()!.box!;
  const u = 0.5 + Math.atan((x + 40 - 480) / 480) / (2 * Math.PI);
  const under = added(new Box({ box: [u, 0.4999 + (y - 280) / 4000, u + 0.0005, 0.5 + (y - 280) / 4000] }));
  under.draw(ctx, frame);
  const at = under.locate()!.box!;
  assert.ok(at[0] > x && at[0] < x + 80 && Math.abs(at[1] - (y - 10)) < 12, String([x, y, at]));
  for (const overlay of tiny) {
    assert.ok(overlay.locate()!.box);
    assert.equal(overlay.hitTest({ x: 480, y: 270 }), overlay.locate()!.detail);
  }
  assert.deepEqual(calls.flatMap(([name, value]) => (name === 'fillText' ? [value] : [])), ['A long label', 'A']);
});

test('a label gives way to one that is there already', () => {
  const ctx = recorder();
  const calls: Call[] = [];
  const frame = frameOf();
  const first = added(new Box({ box: [0.45, 0.45, 0.55, 0.55], label: 'First' }));
  const second = added(new Box({ box: [0.451, 0.451, 0.55, 0.55], label: 'Second' }));
  const text = recorder(calls);
  first.draw(text, frame);
  second.draw(text, frame);
  assert.deepEqual(calls.flatMap(([name, value]) => (name === 'fillText' ? [value] : [])), ['First']);
  second.draw(ctx, frame);
});

test('a path of a photo is not wrapped, and an empty path is nothing', () => {
  const line = added(new Polyline({ path: { space: 'image', points: [[0.1, 0.5], [0.9, 0.5]] } }), towardsPhoto);
  const calls: Call[] = [];
  line.draw(recorder(calls), frameOf());
  const [x, , width] = line.locate()!.box!;
  assert.ok(x < 300 && x + width > 660);
  line.setPath({ space: 'image', points: [] });
  assert.deepEqual(draw(line), []);
  assert.equal(line.mirror(), null);
});

test('a shape turns the view to its middle, also across the seam', () => {
  const box = new Box({ box: [0.95, 0.4, 0.05, 0.5], label: 'Sign' });
  const views: object[] = [];
  box.attach({ remove() {}, invalidate() {}, setView: (view) => Promise.resolve(void views.push(view)), getImageId: () => 'a', towards: towardsPano });
  draw(box);
  assert.deepEqual(box.mirror(), { label: 'Sign' });
  assert.equal(box.locate()!.box, null);
  box.reveal();
  const { bearing, pitch } = views[0] as { bearing: number; pitch: number };
  near(bearing, 180);
  near(pitch, 9);
});

test('a line goes around what lies on one side of it, and around the opposite the other way', () => {
  const ring = divide('sphere', [[-60, -30], [60, -30], [60, 30], [-60, 30], [-60, -30]], false, towardsPano);
  const turns = (yaw: number, pitch: number): number => turnsAround(ring, towardsPano({ space: 'sphere', yaw, pitch })!) + 0;
  assert.deepEqual([turns(0, 0), turns(50, 25), turns(70, 0), turns(0, 40), turns(180, 0), turns(0, 90), turns(0, -90)], [1, 1, 0, 0, -1, 0, 0]);
  const cap = divide('sphere', [[0, -60], [120, -60], [240, -60], [360, -60]], false, towardsPano);
  assert.deepEqual([turnsAround(cap, [0, -1, 0]), turnsAround(cap, [0, 1, 0])].map(Math.abs), [1, 1]);
});

test('an area of which only a part can be seen is hit inside, however far one zooms in', () => {
  const middle = { x: 480, y: 270 };
  const box = added(new Box({ box: [0.3, 0.35, 0.7, 0.65], data: 'truck' }));
  for (const fov of [110, 90, 60, 40, 15]) {
    draw(box, { fov });
    assert.equal(box.hitTest(middle), 'truck', String(fov));
    assert.ok(box.locate()!.box, String(fov));
  }
  draw(box, { bearing: 85, fov: 60 });
  assert.equal(box.hitTest({ x: 10, y: 270 }), 'truck');
  assert.equal(box.hitTest(middle), null);
  draw(box, { bearing: 180, fov: 60 });
  assert.equal(box.hitTest(middle), null);
  assert.equal(box.locate()!.box, null);
  const points: [number, number][] = [[70, 40], [70, -40], [-70, -40], [-70, 40]];
  for (const path of [points, [...points].reverse()]) {
    const area = added(new Polygon({ path: { space: 'sphere', points: path }, data: 'wall' }));
    draw(area, { fov: 60 });
    assert.equal(area.hitTest(middle), 'wall');
    draw(area, { bearing: 180, fov: 60 });
    assert.equal(area.hitTest(middle), null);
  }
  const line = added(new Polyline({ path: { space: 'sphere', points }, data: 'line' }));
  draw(line, { fov: 60 });
  assert.equal(line.hitTest(middle), null);
});

test('an area on the ground around the camera leaves the road free', () => {
  const [lng, lat] = HERE;
  const plot = added(new Polygon({ path: { space: 'geo', points: [[lng - 0.0002, lat - 0.0002], [lng + 0.0002, lat - 0.0002], [lng + 0.0002, lat + 0.0002], [lng - 0.0002, lat + 0.0002]] } }));
  draw(plot, { bearingAccuracy: 'exact', pitch: -30 });
  assert.ok(plot.locate()!.box);
  assert.equal(plot.hitTest({ x: 480, y: 400 }), null);
});

test('a path can have more points than a function takes arguments', () => {
  const count = 200_000;
  const points = Array.from({ length: count }, (_, i): [number, number] => [0.45 + (0.1 * i) / count, 0.5]);
  const line = added(new Polyline({ path: { space: 'image', points }, data: 'line' }));
  draw(line);
  assert.equal(line.hitTest({ x: 480, y: 270 }), 'line');
});
