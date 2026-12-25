// <mapilio-viewer>: the viewer as an element, with an attribute and a property for every option. Its
// attributes and properties are those of shared/optionnames.ts.

import { adoptStyles } from '../shared/env.ts';
import { isViewerError, viewerError } from '../shared/errors.ts';
import type { OptionName } from '../shared/optionnames.ts';
import { OPTIONS, readLngLat, readOption } from '../shared/optionnames.ts';
import type {
  LngLat,
  MapilioViewerElement as MapilioViewerElementType,
  MoveTarget,
  Viewer as ViewerType,
  ViewerEventMap,
  ViewerOptions,
  ViewTarget,
} from '../types/index.ts';
import { Viewer } from '../viewer/viewer.ts';

const TAG = 'mapilio-viewer';

/** The second spelling of `lnglat`, with the numbers the other way round. */
const LATLNG = 'latlng';

const EVENTS: readonly (keyof ViewerEventMap)[] = [
  'ready',
  'load',
  'image',
  'sequence',
  'view',
  'links',
  'alternates',
  'navigate',
  'playback',
  'quality',
  'sceneclick',
  'overlayclick',
  'gesturehint',
  'fullscreen',
  'motion',
  'resize',
  'renderer',
  'error',
  'destroy',
];

// Weaker than any rule of the page for the element. The width has to be stated: next to a height of the page the
// ratio would set it otherwise. So has `hidden`, next to `display`.
const STYLE =
  ':host{display:block;box-sizing:border-box;width:-moz-available;width:-webkit-fill-available;width:stretch;aspect-ratio:16/9}:host([hidden]){display:none}';

type Values = Partial<Record<string, unknown>>;

interface Start {
  target?: MoveTarget | undefined;
  view?: ViewTarget | undefined;
}

type OwnMembers = 'viewer' | 'whenReady';

// The module also loads where there is no DOM, for example during server-side rendering.
const Base = (globalThis.HTMLElement || Object) as unknown as new () => Omit<MapilioViewerElementType, OwnMembers>;

/** The options that have a property. `lang` is a property of every element and sets its attribute. */
const PROPERTIES = /* @__PURE__ */ OPTIONS.filter(({ property }) => property && property !== 'lang');

const byAttribute = (name: string): OptionName =>
  OPTIONS.find(({ attribute, alias }) => name === attribute || name === alias) ??
  OPTIONS.find(({ kind }) => kind === 'lnglat')!;

export class MapilioViewerElement extends Base implements Pick<MapilioViewerElementType, OwnMembers> {
  /** The value of each property the page has set, by either way. */
  private _values: Values = {};
  /** Properties that changed since the viewer was last told. */
  private _changed = new Set<string>();
  private _viewer: ViewerType | null = null;
  /** Where a new viewer starts: what the page asked for last, or where the last viewer was at its end. */
  private _start: Start = {};
  /** That start while the viewer is still on its way there. */
  private _asked: Start | null = null;
  private _styled = false;
  /** True while the last viewer is being destroyed. */
  private _closing = false;
  private _ready: Promise<ViewerType> | null = null;
  private _settle: { resolve(viewer: ViewerType): void; reject(error: unknown): void } | null = null;

  static get observedAttributes(): string[] {
    return [...OPTIONS.flatMap(({ attribute, alias = [] }) => (attribute ? [attribute].concat(alias) : [])), LATLNG];
  }

  static {
    for (const row of PROPERTIES) {
      const { property, kind } = row;
      const none = property === 'provider' || kind === 'id' || kind === 'index' || kind === 'lnglat' ? null : undefined;
      Object.defineProperty(MapilioViewerElement.prototype, property!, {
        configurable: true,
        enumerable: true,
        get(this: MapilioViewerElement) {
          return this._values[property!] ?? none;
        },
        set(this: MapilioViewerElement, value: unknown) {
          // Frameworks set a property where there is one, and hand over the text of the markup.
          const isText = kind === 'id' ? value != null : kind !== 'object' && typeof value === 'string';
          this._set(property!, isText ? readOption(row, String(value)) : value);
        },
      });
    }
  }

  get viewer(): ViewerType | null {
    return this._viewer;
  }

  whenReady(): Promise<ViewerType> {
    if (!this._ready) {
      this._ready = new Promise((resolve, reject) => {
        this._settle = { resolve, reject };
      });
      // Whoever ignores the promise hears about a failure through the `error` event.
      this._ready.catch(() => {});
      this._watch();
    }
    return this._ready;
  }

  connectedCallback(): void {
    // Properties set before the element was defined are plain ones and hide those of the class.
    for (const { property } of PROPERTIES) {
      if (!Object.prototype.hasOwnProperty.call(this, property!)) continue;
      const own = this as unknown as Values;
      const value = own[property!];
      delete own[property!];
      own[property!] = value;
    }
    // _close() opens the next viewer itself, once nothing of the last one is left.
    if (this._closing) return;
    if (!this._viewer) return this._open();
    this._update();
    this._watch();
  }

  disconnectedCallback(): void {
    // Moving an element inside the page takes it out and puts it back within one task.
    this._later(() => {
      if (!this.isConnected) this._close();
    });
  }

  adoptedCallback(): void {
    // Everything a viewer holds belongs to the window it was made for, the style sheets too.
    this._styled = false;
    this._close();
  }

  attributeChangedCallback(name: string, before: string | null, text: string | null): void {
    if (before === text) return;
    const option = byAttribute(name);
    const { attribute, alias } = option;
    const spelling = [attribute!, alias].find((spelled) => spelled && this.hasAttribute(spelled));
    let value = spelling && readOption(option, this.getAttribute(spelling)!);
    if (!spelling && option.kind === 'lnglat') value = readLngLat(this.getAttribute(LATLNG) ?? '', true);
    this._set(option.property!, value);
  }

  private _set(property: string, value: unknown): void {
    if (value === null) value = undefined;
    const before = this._values[property];
    // A place is often written inline, and then each render brings an equal one.
    if (value === before || (property === 'lngLat' && String(value) === String(before))) return;
    this._values[property] = value;
    this._changed.add(property);
    // Properties that belong together, such as `sequence` and `position`, are set one after the other.
    if (this._changed.size === 1) void Promise.resolve().then(() => this._update());
  }

  /** Where the page wants to go, as far as that is new. */
  private _request(): Start {
    const { image, sequence, position, lngLat, bearing, pitch, fov } = this._values;
    const isNew = (name: string): boolean => this._changed.has(name) && this._values[name] !== undefined;
    let target: MoveTarget | undefined;
    if (isNew('image')) target = image as string;
    else if (sequence !== undefined && (isNew('sequence') || isNew('position'))) {
      target = { sequenceId: sequence as string, position: position as number };
    } else if (isNew('lngLat')) target = { lngLat: lngLat as LngLat };
    const view: Values = {};
    for (const [name, value] of Object.entries({ bearing, pitch, fov })) if (isNew(name)) view[name] = value;
    return { target, view: Object.keys(view).length ? view : undefined };
  }

  /** The options, or those among them that changed and that a viewer takes at any time. */
  private _options(changed?: ReadonlySet<string>): ViewerOptions {
    const options: Values = {};
    for (const { option, property, fixed } of OPTIONS) {
      if (!property || (changed ? fixed || !changed.has(property) : this._values[property] === undefined)) continue;
      if (option !== 'image' && option !== 'target' && option !== 'view') options[option] = this._values[property];
    }
    return options;
  }

  private _update(): void {
    const viewer = this._viewer;
    if (!this._changed.size || !this.isConnected) return;
    // Without a viewer the last attempt failed, and what has changed since may have been the reason.
    if (!viewer) return this._open();
    const { target, view } = this._request();
    const options = this._options(this._changed);
    this._changed.clear();
    if (Object.keys(options).length) viewer.setOptions(options);
    if (target !== undefined) {
      const start = (this._start = this._asked = { target, view });
      const done = (): void => {
        if (this._asked === start) this._asked = null;
      };
      viewer.moveTo(target, { view }).then(done, done);
    } else if (view) void viewer.setView(view);
  }

  private _open(): void {
    const { target, view } = this._request();
    const { _start: last } = this;
    this._start = target === undefined ? { ...last, view: { ...last.view, ...view } } : { target, view };
    this._changed.clear();
    this._renew();
    try {
      const root = this.shadowRoot ?? this.attachShadow({ mode: 'open' });
      root.textContent = '';
      if (!this._styled) adoptStyles(this.ownerDocument.defaultView!, root, STYLE);
      this._styled = true;
      const viewer = new Viewer({ ...this._options(), ...this._start, host: this as unknown as HTMLElement });
      this._viewer = viewer;
      viewer.on('image', () => {
        this._asked = null;
      });
      for (const type of EVENTS) viewer.on(type, (event) => this._send(type, event));
      this._watch();
    } catch (cause) {
      const error = isViewerError(cause) ? cause : viewerError('unsupported', String(cause), { cause });
      // The fallback content is all there is to see now.
      const root = this.shadowRoot;
      if (root) {
        root.textContent = '';
        root.append(this.ownerDocument.createElement('slot'));
      }
      void this.whenReady();
      this._settle!.reject(error);
      this._settle = null;
      // As with `ready`, a script that has just made the element gets the time to listen.
      this._later(() => this._send('error', error));
    }
  }

  /** Forgets the promise of whenReady() if it is settled. Whoever still waits gets the next viewer. */
  private _renew(): void {
    if (!this._settle) this._ready = null;
  }

  /** Keeps that promise once the viewer is ready, unless the element has left the page or got another one. */
  private _watch(): void {
    const viewer = this._viewer;
    void viewer?.ready.then(() => {
      if (viewer !== this._viewer || !this.isConnected) return;
      this._settle?.resolve(viewer);
      this._settle = null;
    });
  }

  private _close(): void {
    const viewer = this._viewer;
    if (!viewer) return;
    const { imageId, bearing, pitch, fov } = viewer.getState();
    if (imageId !== null && !this._asked) this._start = { target: imageId, view: { bearing, pitch, fov } };
    this._renew();
    this._viewer = null;
    this._closing = true;
    viewer.destroy();
    this._closing = false;
    // A listener of `destroy` may have put the element back.
    if (this.isConnected) this._open();
  }

  private _later(run: () => void): void {
    (this.ownerDocument.defaultView ?? globalThis).setTimeout(run);
  }

  private _send<K extends keyof ViewerEventMap>(type: K, detail: ViewerEventMap[K]): void {
    const { CustomEvent } = this.ownerDocument.defaultView ?? globalThis;
    (this as unknown as HTMLElement).dispatchEvent(new CustomEvent(type, { detail }));
  }
}

/** Registers <mapilio-viewer> unless the page has no custom elements or the name is taken. */
export function defineElement(): void {
  if (typeof customElements === 'undefined' || customElements.get(TAG)) return;
  customElements.define(TAG, MapilioViewerElement as unknown as CustomElementConstructor);
}
