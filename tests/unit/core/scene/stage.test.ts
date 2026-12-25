import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { SceneItem, StageHit } from '../../../../src/core/internal.ts';
import { CustomLayer, Marker } from '../../../../src/core/scene/items.ts';
import { Box } from '../../../../src/overlays/box.ts';
import { DetectionsLayer } from '../../../../src/overlays/detections.ts';
import { GeoJsonLayer } from '../../../../src/overlays/geojson.ts';
import { RAD } from '../../../../src/shared/angles.ts';
import type { Detection, GroundMarker, ScreenPoint } from '../../../../src/types/index.ts';
import { Element, frameOf, HERE, mount, Page, recorder, towardsPhoto, viewOf } from './dom.ts';
import type { Call } from './dom.ts';

const marker = (id: string, bearing: number, distance?: number): GroundMarker => ({ id, bearing, label: id, ...(distance === undefined ? {} : { distance }) });

const at = (yaw: number, pitch = 0) => ({ space: 'sphere' as const, yaw, pitch });

const count = (calls: Call[], name: string): number => calls.filter(([other]) => other === name).length;

function item(id: string, more: Partial<SceneItem> = {}): SceneItem {
  return { id, draw() {}, hitTest: () => null, ...more };
}

const inksOf = (calls: Call[]): unknown[] => calls.flatMap(([name, color]) => (name === 'ink' ? [color] : []));

const signs = (count: number): Detection[] =>
  Array.from({ length: count }, (_, i) => ({ key: `d${i}`, class: `d${i}`, box: [0.3 + i / 200, 0.45, 0.31 + i / 200, 0.5] }));

function layerOf(detections: Detection[]): DetectionsLayer {
  return new DetectionsLayer({ source: 'manual' }).setData('a', detections);
}

test('the stage is a labelled region that takes the focus', () => {
  const { stage, element, root } = mount();
  assert.equal(root.children[0], element);
  assert.equal(element.tabIndex, 0);
  assert.deepEqual(element.attributes, { role: 'region', 'aria-label': 'Street' });
  const picture = element.children.flatMap(({ children }) => children).find(({ attributes }) => attributes.role === 'img')!;
  assert.equal(picture.hidden, true);
  stage.setLabel('', 'A street in the rain');
  assert.deepEqual(element.attributes, { role: 'region' });
  assert.equal(picture.attributes['aria-label'], 'A street in the rain');
  assert.equal(picture.hidden, false);
});

test('there is a canvas only while something is drawn, of the size of the picture', () => {
  const { stage, element, canvas, frame, add } = mount();
  const own = (): Element | undefined => element.find('canvas')[0];
  frame();
  assert.equal(own(), undefined);
  stage.setGroundMarkers([marker('next', 0)]);
  assert.equal(own(), undefined);
  canvas.width = 1440;
  canvas.height = 810;
  frame();
  assert.deepEqual([own()!.width, own()!.height, own()!.style.pointerEvents], [1440, 810, 'none']);
  assert.equal(element.children[0], own());
  assert.deepEqual(own()!.calls.find(([name, scale]) => name === 'setTransform' && scale !== 1), ['setTransform', 1.5, 0, 0, 1.5, 0, 0]);
  stage.setGroundMarkers([]);
  for (let i = 0; i < 12; i++) frame();
  assert.equal(own(), undefined);
  stage.setCursor({ bearing: 0, distance: 8, state: 'none' });
  frame();
  assert.ok(own());
  stage.setCursor(null);
  const layer = new CustomLayer({ draw() {} });
  add(layer);
  frame();
  assert.ok(own());
  layer.remove();
  frame();
  assert.equal(own(), undefined);
});

test('nothing is drawn without an image', () => {
  const { stage, frame, element, add } = mount();
  let drawn = 0;
  add(item('a', { draw: () => void drawn++ }));
  stage.setImage(null);
  frame();
  assert.equal(drawn, 0);
  assert.equal(element.find('canvas').length, 0);
});

test('a change of the scene asks for a frame, and a scene at rest does not', () => {
  const page = mount();
  const { stage, frame, add } = page;
  const layer = new CustomLayer({ draw() {}, hitTest: () => ({}) });
  const changes: (() => void)[] = [
    () => add(layer),
    () => layer.invalidate(),
    () => layer.setVisible(false),
    () => layer.setVisible(true),
    () => stage.setGroundMarkers([marker('next', 0, 6)]),
    () => stage.setCursor({ bearing: 0, distance: 5, state: 'go' }),
    () => stage.setFocusRing(layer),
    () => stage.restyle(),
    () => void stage.setHover({ x: 480, y: 270 }),
    () => stage.remove(layer),
  ];
  for (const change of changes) {
    for (let i = 0; i < 12; i++) frame();
    assert.equal(page.asked, 0, String(change));
    change();
    assert.ok(page.asked > 0, String(change));
  }
});

test('items are drawn in their order with a clean context, and one that fails does not stop the others', (t) => {
  const { frame, add } = mount();
  const failed = t.mock.method(console, 'error', () => {});
  const seen: string[] = [];
  const draw = (id: string) => (ctx: CanvasRenderingContext2D) => {
    seen.push(`${id} ${ctx.strokeStyle} ${ctx.lineWidth}`);
    ctx.strokeStyle = 'red';
    ctx.lineWidth = 9;
    if (id === 'bad') throw new Error('No');
  };
  add(item('top', { order: 3, draw: draw('top') }), item('bad', { draw: draw('bad') }), item('map', { order: 0, draw: draw('map') }), item('shape', { draw: draw('shape') }));
  frame();
  assert.deepEqual(seen, ['map #fff 1', 'bad #fff 1', 'shape #fff 1', 'top #fff 1']);
  assert.equal(failed.mock.callCount(), 1);
});

test('marks go first, then the smallest item, then the upper one of two', () => {
  const { stage, frame, add } = mount();
  const hit = (id: string, area: number | undefined, order = 1): SceneItem => item(id, { area, order, hitTest: () => id });
  add(hit('large', 900, 3), hit('small', 100, 0), hit('also small', 100, 2), item('nothing'));
  frame();
  assert.equal((stage.hitTest(480, 270)!.item as SceneItem).id, 'also small');
  stage.setGroundMarkers([marker('next', 0)]);
  frame();
  assert.deepEqual(stage.hitTest(480, 440), { item: marker('next', 0), detail: null });
  add(hit('claims', undefined));
  frame();
  assert.equal((stage.hitTest(480, 270)!.item as SceneItem).id, 'claims');
});

test('an item without data is hit all the same', () => {
  const { stage, frame, add } = mount();
  const pin = new Marker({ position: at(0) });
  add(pin);
  frame();
  assert.deepEqual(stage.hitTest(480 + 25, 270), { item: pin, detail: undefined });
  assert.equal(stage.hitTest(480 + 40, 270), null);
});

test('hover marks the item, sets the pointer cursor and tells whether there was one', () => {
  const { stage, element, frame, add } = mount();
  const marks: unknown[] = [];
  add(item('a', { hitTest: ({ x }) => (x < 100 ? { x } : null), mark: (hit) => void marks.push(hit && 'marked') }));
  stage.setGroundMarkers([marker('next', 0)]);
  frame();
  assert.equal(element.style.cursor, 'grab');
  assert.equal(stage.setHover({ x: 300, y: 200 }), false);
  assert.equal(stage.setHover({ x: 50, y: 200 }), true);
  assert.equal(element.style.cursor, 'pointer');
  assert.deepEqual(marks, ['marked']);
  assert.equal(stage.setHover({ x: 480, y: 440 }), true);
  assert.deepEqual(marks, ['marked', null]);
  element.fire('pointerdown');
  assert.equal(element.style.cursor, 'pointer');
  assert.equal(stage.setHover(null), false);
  assert.equal(element.style.cursor, 'grabbing');
  element.fire('pointerup');
  assert.equal(element.style.cursor, 'grab');
  stage.setCursor({ bearing: 0, distance: 5, state: 'go' });
  assert.equal(element.style.cursor, 'pointer');
  stage.setCursor({ bearing: 0, distance: 5, state: 'none' });
  assert.equal(element.style.cursor, 'grab');
});

test('a mark under the pointer takes the accent colour', () => {
  const { stage, frame, drawn, page } = mount();
  page.styles['--mv-color-accent'] = 'teal';
  page.styles['--mv-marker-color'] = 'ivory';
  page.styles['--mv-marker-branch-color'] = 'gold';
  stage.setGroundMarkers([marker('next', 0), { ...marker('cross', 90), kind: 'branch' }]);
  const inks = (): unknown[] => {
    drawn().length = 0;
    frame();
    return drawn().flatMap(([name, color]) => (name === 'ink' ? [color] : []));
  };
  const EDGE = 'rgba(0, 0, 0, .5)';
  assert.deepEqual(inks(), [EDGE, 'ivory', EDGE, 'gold']);
  stage.setHover({ x: 480, y: 440 });
  assert.deepEqual(inks(), ['#fff', 'teal', EDGE, 'gold']);
  page.styles['--mv-marker-branch-color'] = 'pink';
  assert.deepEqual(inks(), ['#fff', 'teal', EDGE, 'gold']);
  stage.restyle();
  assert.deepEqual(inks(), ['#fff', 'teal', EDGE, 'pink']);
});

test('the pad keeps the distance from the edge that the style sheet asks for', () => {
  const { stage, frame, page } = mount();
  stage.setGroundMarkers([marker('next', 0)]);
  frame();
  assert.ok(stage.hitTest(480, 540 - 64 - 36));
  page.styles['--mv-pad-offset'] = '200px';
  stage.restyle();
  frame();
  assert.equal(stage.hitTest(480, 540 - 64 - 36), null);
  assert.ok(stage.hitTest(480, 540 - 200 - 36));
});

test('every mark and every item has a button, marks first', () => {
  const { stage, frame, add, buttons } = mount();
  add(
    item('layer', { order: 3, mirror: () => ({ label: 'Signs', items: [{ key: '1', label: 'Stop' }, { key: '2', label: 'Yield' }] }) }),
    item('one', { order: 0, mirror: () => ({ label: 'Door' }) }),
    item('silent', { mirror: () => null }),
    item('plain'),
  );
  stage.setGroundMarkers([marker('Go forward', 0, 6), marker('Go back', 180, 6)]);
  assert.deepEqual(buttons(), ['Go forward', 'Go back']);
  frame();
  assert.deepEqual(buttons(), ['Go forward', 'Go back', 'Stop', 'Yield', 'Door']);
});

test('while the view moves the buttons stay as they are', () => {
  const { frame, add, buttons } = mount();
  add(item('one', { mirror: () => ({ label: 'Door' }) }));
  frame({}, true);
  assert.deepEqual(buttons(), []);
  frame();
  assert.deepEqual(buttons(), ['Door']);
});

test('a button leads to the item with its place on screen', () => {
  const { stage, element, frame, add } = mount();
  const hits: (StageHit & { point: ScreenPoint })[] = [];
  const stop = stage.onActivate((hit) => hits.push(hit));
  const [next, back] = [marker('next', 0, 6), marker('back', 180)];
  const layer = item('layer', {
    mirror: () => ({ label: 'Signs', items: [{ key: '1', label: 'Stop' }, { key: '2', label: 'Behind' }] }),
    locate: (key) => ({ detail: `sign ${key}`, box: key === '1' ? [100, 200, 20, 10] : null }),
  });
  add(layer);
  stage.setGroundMarkers([next, back]);
  frame();
  for (const button of element.find('button')) button.fire('click');
  assert.deepEqual(
    hits.map(({ item: hit, detail, point }) => [hit.id, detail, Math.round(point.x), Math.round(point.y)]),
    [['next', null, 480, 430], ['back', null, 480, 512], ['layer', 'sign 1', 110, 205], ['layer', 'sign 2', 480, 270]],
  );
  stop();
  element.find('button')[0]!.fire('click');
  assert.equal(hits.length, 4);
});

test('the focus is drawn as a ring, and the view turns to what cannot be seen', () => {
  const { stage, element, frame, add, drawn, page } = mount();
  page.styles['--mv-color-focus'] = 'lime';
  const revealed: unknown[] = [];
  add(
    item('layer', {
      mirror: () => ({ label: 'Signs', items: [{ key: '1', label: 'Stop' }, { key: '2', label: 'Behind' }] }),
      locate: (key) => ({ detail: null, box: key === '1' ? [100, 200, 20, 10] : null }),
      reveal: (key) => void revealed.push(key),
    }),
  );
  stage.setGroundMarkers([marker('next', 0, 6)]);
  frame();
  const ring = (): Call[] => {
    drawn().length = 0;
    frame();
    return drawn().some(([name, color]) => name === 'ink' && color === 'lime') ? drawn().filter(([name]) => name === 'rect') : [];
  };
  assert.deepEqual(ring(), []);
  const [next, stop, behind] = element.find('button');
  stop!.focus();
  assert.deepEqual(ring(), [['rect', 95, 195, 30, 20]]);
  assert.deepEqual(revealed, []);
  behind!.focus();
  assert.deepEqual(revealed, ['2']);
  assert.deepEqual(ring(), [['rect', 4, 4, 952, 532]]);
  next!.focus();
  frame();
  assert.ok(drawn().some(([name, color]) => name === 'ink' && color === 'lime'));
  element.focus();
  drawn().length = 0;
  frame();
  assert.ok(!drawn().some(([name, color]) => name === 'ink' && color === 'lime'));
});

test('the ring of an item that is larger than the picture is inside of it', () => {
  const { element, frame, add, drawn } = mount();
  add(new Box({ box: [0.3, 0.35, 0.7, 0.65] }));
  const ring = (fov: number): Call | undefined => {
    frame({ fov });
    element.find('button')[0]!.focus();
    drawn().length = 0;
    frame({ fov });
    return drawn().find(([name]) => name === 'rect');
  };
  assert.deepEqual(ring(20), ['rect', 4, 4, 952, 532]);
  const [, left, top, width, height] = ring(110) as [string, number, number, number, number];
  assert.ok(left === 4 && width === 952 && top >= 4 && top + height <= 536, String([left, top, width, height]));
});

test('walking on by keyboard keeps the focus on the arrow ahead', () => {
  const { stage, element, page } = mount();
  stage.setGroundMarkers([marker('back 1', 250, 6), marker('ahead 1', 70, 6)]);
  element.find('button')[1]!.focus();
  stage.setGroundMarkers([]);
  stage.setGroundMarkers([marker('ahead 2', 62, 6), marker('ahead 1', 242, 6), marker('left', 340, 6)]);
  assert.equal(page.active?.textContent, 'ahead 2');
});

test('the live region speaks the same words twice', () => {
  const { stage, element } = mount();
  const live = element.children.flatMap(({ children }) => children).find(({ attributes }) => attributes.role === 'status')!;
  stage.announce('Moved 12 m');
  assert.equal(live.textContent, 'Moved 12 m');
  stage.announce('Moved 12 m');
  assert.notEqual(live.textContent, 'Moved 12 m');
  assert.equal(live.textContent.trim(), 'Moved 12 m');
  stage.announce('Moved 12 m');
  assert.equal(live.textContent, 'Moved 12 m');
});

test('an element of the host follows its place and hides behind the view', () => {
  const { stage, element, frame, add, page } = mount();
  const own = new Element('a', page);
  const pin = new Marker({ position: at(0), element: own as unknown as HTMLElement, anchor: 'bottom', label: 'Door' });
  const hits: unknown[] = [];
  stage.onActivate(({ item: hit, point, source }) => hits.push([hit === pin, point, source]));
  add(pin);
  assert.equal(own.parent, element);
  assert.equal(own.style.visibility, 'hidden');
  frame();
  assert.equal(element.find('canvas').length, 0);
  assert.equal(own.style.visibility, '');
  assert.equal(own.style.transform, 'translate(480.0px, 270.0px) translate(-50%, -100%)');
  own.fire('click');
  assert.deepEqual(hits, [[true, { x: 480, y: 260 }, 'pointer']]);
  frame({ bearing: 180 });
  assert.equal(own.style.visibility, 'hidden');
  stage.remove(pin);
  assert.equal(own.parent, null);
});

test('the scene can be drawn into a picture of another size', () => {
  const page = mount();
  const { stage, element, frame, add } = page;
  const sizes: number[][] = [];
  let moved = 0;
  const own = new Element('b', page.page) as unknown as HTMLElement;
  add(item('a', { draw: (_ctx, { view }) => void sizes.push([view.width, view.height, view.pixelRatio]) }), item('host', { element: own, draw: () => void moved++ }));
  stage.setGroundMarkers([marker('next', 0)]);
  stage.setCursor({ bearing: 0, distance: 6, state: 'go', label: '6 m' });
  frame();
  element.find('button')[0]!.focus();
  frame();
  sizes.length = moved = 0;
  for (const [width, height] of [[1920, 1080], [480, 480]] as const) {
    const calls: Call[] = [];
    stage.paint(recorder(calls, { width, height }));
    assert.equal(count(calls, 'closePath'), 1);
    assert.equal(count(calls, 'fillText') + count(calls, 'arc'), 0);
    assert.deepEqual(calls.find(([name]) => name === 'scale'), ['scale', width / 960, width / 960]);
  }
  assert.deepEqual(sizes, [[960, 540, 2], [960, 960, 0.5]]);
  assert.equal(moved, 0);
  assert.ok(page.asked > 0);
});

test('destroy() takes everything out', () => {
  const { stage, root, frame, listeners, page, add } = mount();
  const own = new Element('a', page);
  add(new Marker({ position: at(0), element: own as unknown as HTMLElement }));
  frame();
  stage.destroy();
  assert.equal(root.children.length, 0);
  assert.equal(own.parent, null);
  assert.equal(listeners.size, 0);
});

test('kinds of overlays lie on top of each other in a fixed order, whichever was added first', () => {
  const { stage, frame, add, drawn } = mount({ tier: 'exact' });
  const style = (stroke: string) => ({ stroke, halo: 'transparent' });
  add(
    new Marker({ position: at(0), style: style('marker') }),
    new DetectionsLayer({ source: 'manual', style: style('detection') }).setData('a', signs(40)),
    new Box({ box: [0.4, 0.4, 0.5, 0.5], style: style('box') }),
    new CustomLayer({ draw: (ctx) => ctx.fill() }),
    new GeoJsonLayer({ geojson: { type: 'Point', coordinates: [HERE[0], HERE[1] + 0.0001] }, style: style('map') }),
  );
  stage.setGroundMarkers([marker('next', 0)]);
  frame();
  const WHITE = 'rgba(255, 255, 255, .92)';
  const known = ['map', 'box', '#fff', 'detection', 'marker'];
  const order = inksOf(drawn()).filter((color, i, all) => known.includes(color as string) && all.indexOf(color) === i);
  assert.deepEqual(order, ['map', 'box', '#fff', 'detection', 'marker']);
  const all = inksOf(drawn());
  assert.equal(all[all.length - 1], WHITE);
});

test('the rest of many items is reached by keyboard while frames are drawn', () => {
  const { stage, frame, add, page, buttons } = mount();
  add(layerOf(signs(50)));
  stage.setGroundMarkers([marker('next', 0), marker('back', 180)]);
  frame();
  assert.equal(buttons().length, 2 + 38 + 1);
  assert.equal(buttons()[40], '+12');
  stage.setGroundMarkers([]);
  frame();
  assert.equal(buttons().length, 41);
  const press = (key: string): void => {
    page.active!.fire('keydown', { key });
    frame();
    frame();
  };
  const [first] = (stage.element as unknown as Element).find('button');
  first!.focus();
  frame();
  press('End');
  assert.equal(page.active?.textContent, '+10');
  page.active!.fire('click');
  frame();
  assert.equal(page.active?.textContent, 'd40');
  press('End');
  page.active!.fire('click');
  frame();
  assert.equal(page.active?.textContent, 'd0');
});

test('an error in the code of an item stops neither the frame nor the rest of the scene', (t) => {
  const { stage, element, frame, add, drawn } = mount();
  const failed = t.mock.method(console, 'error', () => {});
  const no = (): never => {
    throw new Error('No');
  };
  const good = item('good', { hitTest: ({ x }) => (x < 100 ? 'good' : null), mirror: () => ({ label: 'Good' }) });
  const parts = ['hitTest', 'mark', 'mirror', 'locate', 'reveal'] as const;
  for (const part of parts) {
    const bad = item('bad', { hitTest: ({ x }) => (x < 200 ? 'bad' : null), mirror: () => ({ label: 'Bad' }), [part]: no });
    add(bad, good);
    stage.setGroundMarkers([marker('next', 0)]);
    stage.setHover({ x: 150, y: 100 });
    frame();
    failed.mock.resetCalls();
    drawn().length = 0;
    element.find('button')[1]!.focus();
    element.find('button').find(({ textContent }) => textContent === 'Bad')?.focus();
    stage.setHover({ x: 50, y: 100 });
    stage.setHover({ x: 150, y: 100 });
    frame();
    assert.ok(failed.mock.callCount() > 0, part);
    assert.ok(inksOf(drawn()).includes('#fff'), part);
    assert.equal(stage.hitTest(50, 100)?.detail, 'good', part);
    assert.ok(element.find('button').some(({ textContent }) => textContent === 'Good'), part);
    stage.setHover(null);
    stage.remove(bad);
    stage.remove(good);
    frame();
  }
});

test('an element of the host needs no label to be pressed, but has to be interactive', () => {
  const { stage, frame, add, page, buttons } = mount();
  const hits: unknown[] = [];
  stage.onActivate(({ detail, source }) => hits.push([detail, source]));
  const press = (options: object): void => {
    const own = new Element('b', page);
    const inner = new Element('i', page);
    own.append(inner);
    add(new Marker({ position: at(0), element: own as unknown as HTMLElement, ...options }));
    frame();
    inner.fire('click');
  };
  press({ data: 'note' });
  press({ data: null });
  press({ data: 'still', interactive: false });
  assert.deepEqual(hits, [['note', 'pointer'], [null, 'pointer']]);
  assert.deepEqual(buttons(), []);
});

test('data that is null is not a miss', () => {
  const { stage, frame, add } = mount();
  const pin = new Marker({ position: at(0), data: null });
  add(pin);
  frame();
  assert.deepEqual(stage.hitTest(480, 270), { item: pin, detail: null });
  stage.remove(pin);
  const box = new Box({ box: [0.45, 0.45, 0.55, 0.55], data: null });
  add(box);
  frame();
  assert.deepEqual(stage.hitTest(480, 270), { item: box, detail: null });
});

test('the button of an item that was taken out does nothing', () => {
  const { stage, element, frame, add, drawn } = mount();
  const hits: unknown[] = [];
  stage.onActivate((hit) => hits.push(hit));
  const box = new Box({ box: [0.45, 0.45, 0.55, 0.55], label: 'Sign' });
  add(box);
  frame();
  const [button] = element.find('button');
  button!.fire('click');
  assert.equal(hits.length, 1);
  box.remove();
  frame({}, true);
  button!.fire('click');
  assert.equal(hits.length, 1);
  assert.equal(count(drawn(), 'rect'), 0);
});

test('a mark that has the focus takes the accent colour', () => {
  const { stage, element, frame, drawn, page } = mount();
  page.styles['--mv-color-accent'] = 'teal';
  page.styles['--mv-color-focus'] = 'lime';
  stage.setGroundMarkers([marker('next', 0), marker('left', 270)]);
  frame();
  element.find('button')[1]!.focus();
  drawn().length = 0;
  frame();
  assert.deepEqual(inksOf(drawn()), ['#fff', 'teal', 'rgba(0, 0, 0, .5)', 'rgba(255, 255, 255, .92)', '#fff', 'lime']);
});

test('the cursor is a circle of 0.6 m that keeps a size one can see, filled where one can go', () => {
  const { stage, frame, drawn, page } = mount();
  page.styles['--mv-cursor-color'] = 'pink';
  const look = (state: 'go' | 'none', distance: number, view = {}) => {
    stage.setCursor({ bearing: 0, distance, state });
    frame(view);
    drawn().length = 0;
    frame(view);
    const [, rightX, rightY, forwardX, forwardY] = drawn().find(([name]) => name === 'transform') as [string, number, number, number, number];
    return {
      wide: 2 * Math.hypot(rightX, forwardX),
      deep: 2 * Math.hypot(rightY, forwardY),
      inks: drawn().filter(([name]) => name === 'ink').map(([, color, , alpha]) => [color, alpha]),
    };
  };
  const down = look('go', 0, { pitch: -90 });
  assert.equal(down.wide, 88);
  const small = look('go', 60);
  assert.ok(Math.abs(small.wide - 24) < 1e-9 && Math.abs(small.deep - 7) < 1e-9);
  const between = look('go', 9, { fov: 90 });
  assert.ok(Math.abs(between.wide - (960 * 0.6) / 9) < 1, String(between.wide));
  const dark = 'rgba(0, 0, 0, .35)';
  assert.deepEqual(between.inks, [['pink', 0.3], [dark, 1], ['pink', 1]]);
  assert.deepEqual(look('none', 9).inks, [[dark, 0.45], ['pink', 0.45]]);
});

test('the label of the cursor stays in the picture', () => {
  const { stage, frame, drawn } = mount();
  const left = (bearing: number): number => {
    stage.setCursor({ bearing, distance: 8, state: 'go', label: '8 m' });
    drawn().length = 0;
    frame();
    drawn().length = 0;
    frame();
    return drawn().find(([name]) => name === 'fillText')![2] as number;
  };
  assert.ok(left(0) > 480 + 24);
  const last = left(43);
  assert.ok(last > 800 && last + 21 <= 960, String(last));
});

test('without a canvas to draw on only the elements of the host are placed', (t) => {
  const { stage, frame, add, page } = mount();
  const failed = t.mock.method(console, 'error', () => {});
  page.canDraw = false;
  const own = new Element('b', page);
  add(new Marker({ position: at(0) }), new Marker({ position: at(0), element: own as unknown as HTMLElement }));
  stage.setGroundMarkers([marker('next', 0)]);
  stage.setCursor({ bearing: 0, distance: 8, state: 'go', label: '8 m' });
  frame();
  assert.equal(own.style.visibility, '');
  assert.equal(failed.mock.callCount(), 0);
});

test('a picture can be drawn right after the style sheet has changed', () => {
  const { stage, frame, page } = mount();
  stage.setGroundMarkers([marker('next', 0)]);
  frame();
  page.styles['--mv-marker-color'] = 'gold';
  stage.restyle();
  const calls: Call[] = [];
  stage.paint(recorder(calls, { width: 960, height: 540 }));
  assert.ok(inksOf(calls).includes('gold'));
});

test('a picture shows neither the pointer nor marks on their way, and leaves the screen alone', () => {
  const { stage, frame, add, page, drawn } = mount();
  add(new Marker({ position: at(0) }), new Box({ box: [0.55, 0.45, 0.6, 0.5] }));
  stage.setGroundMarkers([marker('next', 0, 6)]);
  frame();
  const paint = (width: number, height: number): Call[] => {
    const calls: Call[] = [];
    stage.paint(recorder(calls, { width, height }));
    return calls;
  };
  const shown = (): Call[] => {
    drawn().length = 0;
    frame();
    return [...drawn()];
  };
  const plain = paint(960, 540);
  stage.setHover({ x: 480, y: 270 });
  frame();
  const hovered = shown();
  assert.deepEqual(paint(960, 540), plain);
  page.now += 30;
  const alphas = paint(1600, 300).flatMap(([name, , , alpha]) => (name === 'ink' ? [alpha] : []));
  assert.ok(alphas.length > 4 && alphas.every((alpha) => alpha === 1), String(alphas));
  assert.deepEqual(shown(), hovered);
});

test('destroy() lets go of the items', () => {
  const { stage, frame, add } = mount();
  const layer = new DetectionsLayer();
  add(layer);
  let signal: AbortSignal | undefined;
  layer.attach({
    remove() {},
    invalidate() {},
    setView: () => Promise.resolve(),
    getDetections: (_id, options) => {
      signal = options!.signal;
      return new Promise(() => {});
    },
  });
  frame();
  assert.equal(signal!.aborted, false);
  const seen: unknown[] = [];
  const own = item('own', { attach: (host) => void seen.push(host) });
  stage.add(own);
  stage.destroy();
  assert.equal(signal!.aborted, true);
  assert.deepEqual(seen, [null]);
});

test('during a walk nothing that belongs to a place is drawn, but the arrows are', () => {
  const { stage, frame, add, drawn, page } = mount();
  let shapes = 0;
  const element = new Element('div', page);
  add(item('shape', { draw: () => void shapes++, hitTest: () => ({}) }), new Marker({ position: at(0), element: element as unknown as HTMLElement }));
  const next = marker('next', 0, 6);
  stage.setGroundMarkers([next]);
  stage.setCursor({ bearing: 0, distance: 5, state: 'go' });
  frame();
  assert.equal(element.style.visibility, '');
  assert.ok(stage.hitTest(480, 270));
  assert.ok(count(drawn(), 'arc') > 0);
  const before = shapes;
  drawn().length = 0;
  for (let i = 0; i < 12; i++) frame({}, false, true);
  assert.equal(shapes, before);
  assert.equal(element.style.visibility, 'hidden');
  assert.equal(count(drawn(), 'arc'), 0);
  assert.deepEqual([...new Set(drawn().flatMap(([name, , , alpha]) => (name === 'ink' ? [alpha] : [])))], [1]);
  assert.equal(stage.hitTest(480, 100), null);
  const { x, y } = placeOf(next);
  assert.equal(stage.hitTest(x, y)!.item, next);
});

const placeOf = ({ bearing, distance }: GroundMarker): ScreenPoint => frameOf().project(at(bearing, -Math.atan(2 / distance!) / RAD))!;

test('the distance shows beside an arrow the pointer rests on, and at once beside the next one', () => {
  const { stage, frame, drawn, page } = mount();
  const [ahead, right, silent] = [{ ...marker('ahead', 0, 6), hint: '10 m' }, { ...marker('right', 28, 6), hint: '7 m' }, marker('silent', -28, 6)];
  stage.setGroundMarkers([ahead, right, silent]);
  stage.setCursor({ bearing: 0, distance: 6, state: 'go', label: '6 m' });
  frame();
  const told = (wait = 0): unknown[] => {
    drawn().length = 0;
    page.now += wait;
    frame();
    return [...new Set(drawn().flatMap(([name, text]) => (name === 'fillText' ? [text] : [])))];
  };
  const go = (to: GroundMarker): void => void stage.setHover(placeOf(to));
  assert.deepEqual(told(), ['6 m']);
  go(ahead);
  assert.deepEqual(told(), []);
  assert.deepEqual(told(400), []);
  assert.deepEqual(page.timers.map(({ at: due }) => due >= page.now - 10), [true]);
  assert.deepEqual(told(40), ['10 m']);
  go(right);
  assert.deepEqual(told(), ['7 m']);
  stage.setHover({ x: 480, y: 100 });
  assert.deepEqual(told(100), ['6 m']);
  go(ahead);
  assert.deepEqual(told(), ['10 m']);
  stage.setHover({ x: 480, y: 100 });
  assert.deepEqual(told(400), ['6 m']);
  go(ahead);
  assert.deepEqual(told(), []);
  assert.deepEqual(told(450), ['10 m']);
  stage.setGroundMarkers([{ ...ahead, id: 'later', hint: '12 m' }]);
  assert.deepEqual(told(), ['12 m']);
});

test('the distance beside an arrow or the cursor keeps clear of the controls', () => {
  const { stage, frame, drawn, page } = mount();
  const ahead = { ...marker('ahead', 0, 3), hint: '1234567 m' };
  stage.setGroundMarkers([ahead]);
  const told = (room: Parameters<typeof stage.setRoom>[0], view: { bearing: number; pitch?: number }): { x: number; y: number; arrow: number } => {
    stage.setRoom(room);
    stage.setHover(null);
    for (let i = 0; i < 4; i++) frame(view);
    let [arrow, y] = [0, 0];
    for (let down = 300; down < 540; down += 10) for (let across = 0; across < 960; across += 4) if (stage.hitTest(across, down)) [arrow, y] = [Math.max(arrow, across), down];
    stage.setHover({ x: arrow - 10, y: y - 10 });
    frame(view);
    drawn().length = 0;
    page.now += 500;
    frame(view);
    const [, , x] = drawn().find(([name]) => name === 'fillText')!;
    return { x: x as number, y, arrow };
  };
  const long = 9 * 7;
  const free = told({ top: 0, right: 16, bottom: 24, left: 16 }, { bearing: -25 });
  assert.ok(free.x > free.arrow - 20);
  const beside = told({ top: 0, right: 960 - free.x - long + 4, bottom: 24, left: 16 }, { bearing: -25 });
  assert.ok(beside.x + long <= free.x + long - 4 && beside.x < beside.arrow - 60, `${beside.x} ${beside.arrow}`);
  const low = { top: 0, right: 16, bottom: 160, left: 16 };
  const level = told({ ...low, between: { left: 16, right: 960 - free.x - long + 4, bottom: 24 } }, { bearing: -25, pitch: 10 });
  assert.ok(level.y > 540 - 160 && level.x < level.arrow - 60, `${level.x} ${level.arrow}`);
});

test('an arrow under a finger is lit while it is pressed', () => {
  const { stage, element, frame, drawn, page } = mount();
  page.styles['--mv-color-accent'] = 'teal';
  const next = marker('next', 0, 6);
  stage.setGroundMarkers([next]);
  frame();
  const lit = (): boolean => {
    drawn().length = 0;
    frame();
    return inksOf(drawn()).includes('teal');
  };
  const { x: clientX, y: clientY } = placeOf(next);
  assert.equal(lit(), false);
  element.fire('pointerdown', { clientX, clientY });
  assert.equal(lit(), true);
  element.fire('pointerup', { clientX, clientY });
  assert.equal(lit(), false);
  element.fire('pointerdown', { clientX: 20, clientY: 20 });
  assert.equal(lit(), false);
});

test('the arrows of a flat photo stay inside it', () => {
  const { stage, frame } = mount({ towards: towardsPhoto });
  stage.setGroundMarkers([marker('next', 0, 4)]);
  const right = (): number => {
    const edge = frameOf({ flat: true, bearing: 50 }, {}, towardsPhoto).project({ space: 'image', u: 1, v: 0.5 })!.x;
    let most = 0;
    for (let x = 0; x < 960; x += 4) for (let y = 270; y < 540; y += 8) if (stage.hitTest(x, y)) most = Math.max(most, x);
    return most - edge;
  };
  frame({ flat: true, bearing: 50 });
  assert.ok(right() < 10);
});

test('a picture of the scene can be of another view than the latest frame', () => {
  const { stage, frame, add } = mount();
  const seen: number[] = [];
  add(item('shape', { draw: (_ctx, { view }) => void seen.push(view.bearing) }));
  frame({ bearing: 10 });
  const ctx = recorder([], { width: 300, height: 150 });
  stage.paint(ctx, { ...viewOf({ bearing: 80 }) });
  stage.paint(ctx);
  assert.deepEqual(seen, [10, 80, 10]);
});
