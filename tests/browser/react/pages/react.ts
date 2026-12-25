import { createElement, createRef, StrictMode, useState, version } from 'react';
import type { FunctionComponent, ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { MapilioViewer } from '../../../../src/react/index.ts';
import { OPTIONS } from '../../../../src/shared/optionnames.ts';
import type { Viewer as ViewerType } from '../../../../src/types/index.ts';
import type { MapilioViewerProps } from '../../../../src/types/react.ts';
import { sequence } from '../../../fixtures/town.ts';
import { mockProvider } from '../../../helpers/mock-world.ts';
import { pause, viewers } from '../../element/viewer.ts';

const drive = sequence('main-east');
const root = createRoot(document.querySelector('#root')!);

/** Renders with the props a function makes from the state it holds. */
const Host: FunctionComponent<{ initial: unknown; make: (state: any, set: (state: any) => void) => MapilioViewerProps }> = ({ initial, make }) => {
  const [state, set] = useState(initial);
  bench.renders++;
  bench.set = set;
  return createElement(MapilioViewer, { ref: bench.ref, ...make(state, set) });
};

/** React works in tasks of its own. Those it has asked for are done by then, also on a busy computer. */
const turns = async (): Promise<void> => {
  const { port1, port2 } = new MessageChannel();
  for (let i = 0; i < 5; i++) {
    const turn = new Promise((done) => (port1.onmessage = done));
    port2.postMessage(null);
    await turn;
  }
  port1.close();
};

const bench = {
  version,
  viewers,
  options: OPTIONS,
  places: drive.points.map(({ lngLat }) => lngLat),
  ids: drive.points.map(({ id }) => String(id)),
  provider: () => mockProvider(),
  ref: createRef<ViewerType>(),
  renders: 0,
  set: (_state: any): void => {},
  async task(ms?: number): Promise<void> {
    await pause(ms);
    await turns();
  },
  async until(come: () => boolean, longest = 2000): Promise<void> {
    for (const end = performance.now() + longest; !come() && performance.now() < end; ) await new Promise((done) => setTimeout(done, 1));
  },
  settled: () => bench.until(() => Boolean(viewers[0]?.mock.events.some(({ type, event }) => type === 'navigate' && 'phase' in event && event.phase === 'end')), 20_000),
  render(props: MapilioViewerProps & { ref?: unknown }, children?: ReactNode): void {
    root.render(createElement(MapilioViewer, { ref: bench.ref, ...props } as MapilioViewerProps, children));
  },
  host(initial: unknown, make: (state: any, set: (state: any) => void) => MapilioViewerProps): void {
    root.render(createElement(Host, { initial, make }));
  },
  strict(props: MapilioViewerProps): void {
    const button = createElement('button', { slot: 'top-start' }, 'Close street');
    root.render(createElement(StrictMode, null, createElement(MapilioViewer, { ref: bench.ref, ...props }, button)));
  },
  /** A child that calls back when React has changed the page and not yet run the effects. */
  committed: (run: () => void): ReactNode => createElement('i', { ref: (node: Element | null) => void (node && run()) }),
  unmount: () => root.unmount(),
};

declare global {
  interface Window {
    reactBench: typeof bench;
  }
}

window.reactBench = bench;
