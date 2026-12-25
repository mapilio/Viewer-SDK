import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import type { ViewerWindow } from '../../../src/shared/env.ts';
import { adoptStyles, findElement, isElement, matchesMedia, watchMedia, windowOf } from '../../../src/shared/env.ts';

const globals = globalThis as Record<string, unknown>;

const asWindow = (value: object): ViewerWindow => value as ViewerWindow;

const elementOf = (view: object | null): HTMLElement =>
  ({ nodeType: 1, ownerDocument: { defaultView: view } }) as unknown as HTMLElement;

afterEach(() => {
  delete globals.window;
  delete globals.document;
});

test('everything answers without a DOM', () => {
  assert.equal(windowOf(), null);
  assert.equal(findElement('street'), null);
  assert.equal(findElement(null), null);
  assert.equal(matchesMedia(null, '(pointer: coarse)'), false);
  watchMedia(null, '(pointer: coarse)', () => assert.fail())();
});

test('the window comes from the element, not from the script', () => {
  const [page, frame] = [{ name: 'page' }, { name: 'frame' }];
  globals.window = page;
  assert.equal(windowOf(), page);
  assert.equal(windowOf(elementOf(frame)), frame);
  assert.equal(windowOf(elementOf(null)), null);
});

test('elements are known by their node type', () => {
  assert.equal(isElement(elementOf(null)), true);
  for (const value of [null, undefined, 'street', 1, {}, { nodeType: 9 }]) assert.equal(isElement(value), false);
});

test('a container is an element or the id of one', () => {
  const element = elementOf(null);
  globals.document = { getElementById: (id: string) => (id === 'street' ? element : null) };
  assert.equal(findElement('street'), element);
  assert.equal(findElement('elsewhere'), null);
  assert.equal(findElement(element), element);
  assert.equal(findElement({} as HTMLElement), null);
});

test('the shadow roots of a document share a style sheet, and each lets go of its own', () => {
  class Sheet {
    css = '';
    replaceSync(css: string): void {
      this.css = css;
    }
  }
  const win = asWindow({ document: {}, CSSStyleSheet: Sheet });
  const other = asWindow({ document: {}, CSSStyleSheet: Sheet });
  const own = new Sheet();
  const [a, b, c] = [[own], [], []].map((adoptedStyleSheets) => ({ adoptedStyleSheets }) as unknown as ShadowRoot) as [ShadowRoot, ShadowRoot, ShadowRoot];
  const undress = adoptStyles(win, a, 'p{}');
  adoptStyles(win, a, 'q{}');
  adoptStyles(win, b, 'p{}');
  adoptStyles(other, c, 'p{}');
  const css = (root: ShadowRoot): string[] => root.adoptedStyleSheets.map((sheet) => (sheet as unknown as Sheet).css);
  assert.deepEqual([a, b, c].map(css), [['', 'p{}', 'q{}'], ['p{}'], ['p{}']]);
  assert.equal(a.adoptedStyleSheets[1], b.adoptedStyleSheets[0]);
  assert.notEqual(b.adoptedStyleSheets[0], c.adoptedStyleSheets[0]);
  undress();
  assert.deepEqual([a, b].map(css), [['', 'q{}'], ['p{}']]);
});

test('without a layout there are no style sheets to adopt', () => {
  adoptStyles(asWindow({ document: {} }), {} as ShadowRoot, 'p{}')();
});

test('media queries can be asked and watched', () => {
  const list = Object.assign(new EventTarget(), { matches: true });
  const win = asWindow({ matchMedia: (query: string) => (query === '(prefers-reduced-motion)' ? list : Object.assign(new EventTarget(), { matches: false })) });
  assert.equal(matchesMedia(win, '(prefers-reduced-motion)'), true);
  assert.equal(matchesMedia(win, '(forced-colors: active)'), false);

  const seen: boolean[] = [];
  const stop = watchMedia(win, '(prefers-reduced-motion)', (matches) => seen.push(matches));
  const change = (matches: boolean): boolean => list.dispatchEvent(Object.assign(new Event('change'), { matches }));
  change(false);
  stop();
  change(true);
  assert.deepEqual(seen, [false]);

  watchMedia(win, '(forced-colors: active)', () => assert.fail())();
});
