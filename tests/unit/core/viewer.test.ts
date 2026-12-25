import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CoreViewer } from '../../../src/core/viewer.ts';
import type { ViewerError } from '../../../src/types/index.ts';

class Node extends EventTarget {
  readonly nodeType = 1;
  readonly style = {};
  readonly children: Node[] = [];
  clientWidth = 0;
  clientHeight = 0;
  parent: Node | null = null;
  readonly ownerDocument: object;

  constructor(document: object) {
    super();
    this.ownerDocument = document;
  }

  append(node: Node): void {
    this.children.push(node);
    node.parent = this;
  }

  setAttribute(): void {}

  removeAttribute(): void {}

  prepend(node: Node): void {
    this.children.unshift(node);
    node.parent = this;
  }

  remove(): void {
    const { children = [] } = this.parent ?? {};
    if (children.includes(this)) children.splice(children.indexOf(this), 1);
  }

  focus(): void {}
}

function bareContainer(): Node {
  const timeout = (run: () => void, ms: number): unknown => {
    const timer = setTimeout(run, ms);
    return ms > 1000 ? timer.unref() : timer;
  };
  const document = Object.assign(new EventTarget(), { hidden: true, createElement: () => new Node(document), defaultView: {} });
  Object.assign(document.defaultView, { document, navigator: {}, performance, setTimeout: timeout, clearTimeout });
  return new Node(document);
}

test('a window that can do next to nothing is no reason to throw', async () => {
  const container = bareContainer();
  const log: string[] = [];
  const core = new CoreViewer({ container: container as unknown as HTMLElement, view: { bearing: 20 } });
  core.on('error', ({ code }) => log.push(code));
  core.on('renderer', ({ state }) => log.push(state));
  core.on('destroy', () => log.push('destroy'));
  await core.ready;
  await core.setView({ pitch: 5 }, { duration: 300 });
  core.zoomIn();
  core.setOptions({ maxFov: 90 });
  core.resize();
  core.focus();
  assert.equal(container.children.length, 1);
  core.destroy();
  core.destroy();
  assert.equal(container.children.length, 0);
  assert.deepEqual(log, ['static', 'webgl2_unavailable', 'zero_size', 'destroy']);
  const { bearing, pitch } = core.getView();
  assert.deepEqual([bearing, pitch].map(Math.round), [20, 5]);
  core.setOptions({ minFov: 50 });
  core.zoomOut();
  await assert.rejects(core.setView({ pitch: 1 }), ({ code }: ViewerError) => code === 'destroyed');
});

test('a viewer that is destroyed before it starts says nothing', async () => {
  const container = bareContainer();
  const core = new CoreViewer({ container: container as unknown as HTMLElement });
  core.on('error', () => assert.fail());
  const shown = core.show({ url: 'https://images.example/a.jpg', projection: 'equirectangular' });
  core.destroy();
  await assert.rejects(shown, ({ code }: ViewerError) => code === 'destroyed');
  await core.ready;
  assert.equal(container.children.length, 0);
});

test('only wrong options are thrown', () => {
  const invalid = ({ code }: ViewerError): boolean => code === 'invalid_options';
  assert.throws(() => new CoreViewer({ container: 'nowhere' }), invalid);
  assert.throws(() => new CoreViewer({ container: bareContainer() as unknown as HTMLElement, view: { fov: NaN } }), invalid);
});
