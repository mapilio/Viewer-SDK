// The viewer as a React component. Everything happens in effects, so on a server it renders its wrapper
// and the children and nothing else. Written with createElement: not every React it works with has the
// JSX runtime.

import type { ForwardRefExoticComponent, RefAttributes } from 'react';
import { createElement, forwardRef, useEffect, useRef } from 'react';
import { OPTIONS } from '../shared/optionnames.ts';
import type { MoveTarget, NavigateEvent, Viewer as ViewerType, ViewerEventMap, ViewerOptions } from '../types/index.ts';
import type { MapilioViewerProps } from '../types/react.ts';
import { Viewer } from '../viewer/viewer.ts';

type Values = Partial<Record<string, unknown>>;
type Callback = ((...args: unknown[]) => unknown) | undefined;

interface Mount {
  viewer: ViewerType | null;
  /** The props the viewer knows about. */
  props: MapilioViewerProps;
  /** The props whose events are listened to. */
  heard: Set<string>;
  /** The image the viewer reported last. */
  shown: string | null;
  /** The start of the move under way. */
  move: NavigateEvent | null;
  /** The latest move did not get there. */
  failed: boolean;
  /** How many commits in a row have brought another provider. */
  swaps: number;
}

const NAMES = /* @__PURE__ */ (() => OPTIONS.map(({ option }) => option))();

declare const process: { env: { NODE_ENV?: string } };

/** Bundlers put the environment in. Where nobody does, there is no `process` to ask. */
function isDevelopment(): boolean {
  try {
    return process.env.NODE_ENV !== 'production';
  } catch {
    return false;
  }
}

/** Calls the function a prop holds by then: hosts write them inline, so each render brings another one. */
const forward =
  (mount: Mount, name: string) =>
  (...args: unknown[]): unknown =>
    ((mount.props as Values)[name] as Callback)?.(...args);

function read(mount: Mount, props: MapilioViewerProps, name: keyof ViewerOptions): unknown {
  const value = name === 'locale' ? (props.locale ?? props.lang) : (props as ViewerOptions)[name];
  return typeof value === 'function' ? forward(mount, name) : (value ?? undefined);
}

/** By content. Two functions are the same, as only their names are handed on. */
const same = (a: unknown, b: unknown): boolean =>
  a === b || (typeof a === typeof b && JSON.stringify(a) === JSON.stringify(b));

/** The id a target names. Null for places and positions, which only the viewer can look up. */
function idOf(target: MoveTarget | undefined): string | null {
  const id = typeof target === 'object' ? 'imageId' in target && target.imageId : target;
  return typeof id === 'string' || typeof id === 'number' ? String(id) : null;
}

/** Subscribes once to every event that has a handler. */
function listen(mount: Mount): void {
  for (const name of Object.keys(mount.props)) {
    if (!/^on[A-Z]/.test(name) || (NAMES as string[]).includes(name) || mount.heard.has(name)) continue;
    mount.heard.add(name);
    const handler = forward(mount, name);
    mount.viewer!.on(name.slice(2).toLowerCase() as keyof ViewerEventMap, (event) =>
      handler(name === 'onReady' ? mount.viewer : event),
    );
  }
}

function open(mount: Mount, props: MapilioViewerProps, host: HTMLElement): void {
  const options: Values = {};
  for (const name of NAMES) options[name] = read(mount, props, name);
  const viewer = new Viewer({ ...options, host });
  Object.assign(mount, { viewer, props, heard: new Set(), shown: null, move: null, failed: false });
  // These come first: the answer of the host to an event may be a render.
  viewer.on('image', ({ image }) => {
    mount.shown = image.id;
    // The start of a move to a place or a position does not tell where it ends.
    if (mount.move) mount.move = { ...mount.move, to: image.id };
  });
  viewer.on('navigate', (event) => {
    mount.move = event.phase === 'start' ? event : null;
    mount.failed = event.phase === 'cancel';
  });
  listen(mount);
}

/** `rendered` is the image that was shown when the props were made. */
function update(mount: Mount, props: MapilioViewerProps, rendered: string | null): void {
  const { viewer, props: last, move } = mount;
  mount.props = props;
  if (!viewer || props === last) return;
  listen(mount);

  const changes: Values = {};
  for (const { option, fixed } of OPTIONS) {
    const [before, after] = [read(mount, last, option), read(mount, props, option)];
    if (!fixed && (option === 'provider' ? before !== after : !same(before, after))) changes[option] = after;
  }
  if (Object.keys(changes).length) viewer.setOptions(changes);
  mount.swaps = 'provider' in changes ? mount.swaps + 1 : 0;
  if (mount.swaps === 2 && isDevelopment()) {
    console.warn('<MapilioViewer> gets a new provider on each render and starts over each time. Create it once, with useMemo().');
  }

  const name = props.image == null ? 'target' : 'image';
  const target = props[name] ?? undefined;
  const id = idOf(target);
  if (target === undefined || (id === null ? same(target, last[name]) : id === idOf(last[name] ?? undefined))) return;
  // A host that keeps the reported image in its state hands it back here, late if the viewer moves fast.
  // While a move of the host itself is under way, the image it leaves is a request like any other.
  const known = move?.cause === 'api' ? [move.to] : [rendered, mount.shown, move?.to];
  // The image on screen, asked for after another one has failed, takes the message about that one away.
  if (id === null || !known.includes(id) || (mount.failed && id === mount.shown)) void viewer.moveTo(target);
}

export const MapilioViewer: ForwardRefExoticComponent<MapilioViewerProps & RefAttributes<ViewerType>> =
  /* @__PURE__ */ forwardRef<ViewerType, MapilioViewerProps>(function MapilioViewer(props, ref) {
    const host = useRef<HTMLDivElement>(null);
    const { current: mount } = useRef<Mount>({ viewer: null, props, heard: new Set(), shown: null, move: null, failed: false, swaps: 0 });
    const { shown } = mount;

    useEffect(() => {
      open(mount, props, host.current!);
      return () => {
        mount.viewer!.destroy();
        mount.viewer = null;
      };
    }, []);
    useEffect(() => update(mount, props, shown));
    useEffect(() => {
      if (typeof ref !== 'function') {
        if (ref) ref.current = mount.viewer;
        return () => {
          if (ref) ref.current = null;
        };
      }
      // Since React 19 such a function may return one that undoes it. Many return what they assign.
      const undo: unknown = ref(mount.viewer);
      return () => void (typeof undo === 'function' ? undo() : ref(null));
    }, [ref]);

    return createElement('div', { ref: host, className: props.className, style: props.style }, props.children);
  });
