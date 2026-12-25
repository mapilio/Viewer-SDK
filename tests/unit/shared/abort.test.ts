import assert from 'node:assert/strict';
import { getEventListeners } from 'node:events';
import { test } from 'node:test';
import type { Timers } from '../../../src/shared/abort.ts';
import { isAborted, linkAbort, startTimeout, throwIfAborted } from '../../../src/shared/abort.ts';
import { ViewerError, isViewerError } from '../../../src/shared/errors.ts';

const listeners = (signal: AbortSignal): number => getEventListeners(signal, 'abort').length;

class Clock implements Timers {
  now = 0;
  private _next = 1;
  private _due = new Map<number, { at: number; run: () => void }>();

  setTimeout(run: () => void, ms: number): number {
    this._due.set(this._next, { at: this.now + ms, run });
    return this._next++;
  }

  clearTimeout(id: unknown): void {
    this._due.delete(id as number);
  }

  tick(ms: number): void {
    this.now += ms;
    for (const [id, { at, run }] of [...this._due]) {
      if (at > this.now) continue;
      this._due.delete(id);
      run();
    }
  }
}

test('a child aborts with the reason of the first parent that does', () => {
  const [a, b] = [new AbortController(), new AbortController()];
  const child = linkAbort(a.signal, undefined, null, b.signal);
  assert.equal(child.signal.aborted, false);
  b.abort('enough');
  assert.equal(child.signal.aborted, true);
  assert.equal(child.signal.reason, 'enough');
  a.abort('late');
  assert.equal(child.signal.reason, 'enough');
  assert.equal(listeners(a.signal), 0);
});

test('a child of an aborted parent starts aborted', () => {
  const live = new AbortController();
  const child = linkAbort(live.signal, AbortSignal.abort('before'));
  assert.equal(child.signal.aborted, true);
  assert.equal(child.signal.reason, 'before');
  assert.equal(listeners(live.signal), 0);
});

test('aborting a child leaves its parents and siblings alone', () => {
  const parent = new AbortController();
  const [one, two] = [linkAbort(parent.signal), linkAbort(parent.signal)];
  one.abort();
  assert.equal(one.signal.aborted, true);
  assert.equal(one.signal.reason.name, 'AbortError');
  assert.equal(parent.signal.aborted, false);
  assert.equal(two.signal.aborted, false);
  assert.equal(listeners(parent.signal), 1);
});

test('a released child no longer follows, and leaves no listener behind', () => {
  const parent = new AbortController();
  for (let i = 0; i < 20; i++) linkAbort(parent.signal).release();
  const child = linkAbort(parent.signal);
  child.release();
  assert.equal(listeners(parent.signal), 0);
  parent.abort();
  assert.equal(child.signal.aborted, false);
  child.abort();
  assert.equal(child.signal.aborted, true);
});

test('a timeout runs once when its time is up', () => {
  const clock = new Clock();
  let runs = 0;
  startTimeout(100, () => runs++, clock);
  clock.tick(99);
  assert.equal(runs, 0);
  clock.tick(1);
  clock.tick(500);
  assert.equal(runs, 1);
});

test('a timeout can be stopped and started over', () => {
  const clock = new Clock();
  let runs = 0;
  const timeout = startTimeout(100, () => runs++, clock);
  clock.tick(80);
  timeout.restart();
  clock.tick(80);
  assert.equal(runs, 0);
  timeout.restart(300);
  clock.tick(299);
  assert.equal(runs, 0);
  timeout.stop();
  clock.tick(1000);
  assert.equal(runs, 0);
  timeout.restart();
  clock.tick(300);
  assert.equal(runs, 1);
});

test('a timeout uses the timers of the script by default', async () => {
  await new Promise<void>((resolve) => startTimeout(1, resolve));
});

test('errors of a cancelled piece of work are told from failures', () => {
  assert.equal(isAborted(new DOMException('stop', 'AbortError')), true);
  assert.equal(isAborted(new ViewerError('aborted')), true);
  assert.equal(isAborted(new ViewerError('superseded')), true);
  assert.equal(isAborted(new ViewerError('timeout')), false);
  assert.equal(isAborted(new TypeError('failed')), false);
  for (const value of [undefined, null, 'AbortError', 3]) assert.equal(isAborted(value), false);
});

test('throwIfAborted throws the error of the package', () => {
  throwIfAborted(undefined);
  throwIfAborted(new AbortController().signal);
  assert.throws(
    () => throwIfAborted(AbortSignal.abort('why')),
    (error) => isViewerError(error) && error.code === 'aborted' && error.cause === 'why',
  );
});
