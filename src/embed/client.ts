import { findElement } from '../shared/env.ts';
import { ViewerError } from '../shared/errors.ts';
import type {
  EmbedClient,
  EmbedConnectOptions,
  EmbedCreateOptions,
  EmbedEvent,
  EmbedReady,
  ErrorCode,
  UrlState,
} from '../types/index.ts';
import { needsSubscription, PROTOCOL_VERSION, randomId, readMessage, writeMessage } from './protocol.ts';
import type { MessageBody } from './protocol.ts';

const HELLO_INTERVAL = 250;

/** What the frame may ask the browser for. */
const ALLOW = 'fullscreen; accelerometer; gyroscope; magnetometer; screen-wake-lock; web-share; clipboard-write';

/** A frame is not told of a notch, so it stays beside it. */
const NOTCH = ['top', 'right', 'bottom', 'left'].map((side) => `env(safe-area-inset-${side},0px)`).join(' ');
const COVER = `;position:fixed;inset:0;box-sizing:border-box;width:100vw;height:100dvh;max-width:none;max-height:none;margin:0;padding:${NOTCH};border:0;background:#000;z-index:2147483647`;

/** Shared by all clients of a page: two that talk to the same frame must not take each other's results. */
let lastSeq = 0;

const SILENT = 'The frame did not answer';

const invalid = (message: string): ViewerError => new ViewerError('invalid_options', message);

/** Callers may ignore the promise; a failure still reaches whoever awaits it. */
function quiet<T>(promise: Promise<T>): Promise<T> {
  promise.catch(() => {});
  return promise;
}

/** Puts the iframe into fullscreen, or into a fixed box over the whole window where the browser refuses that. */
function fullscreenOf(iframe: HTMLIFrameElement): (active: boolean) => void {
  const { style } = iframe;
  let before: string | null = null;
  // The browser may take its time to answer a request, and by then the opposite can be wanted.
  let wanted = false;
  const cover = (): void => {
    if (!wanted || before !== null) return;
    before = style.cssText;
    style.cssText = before + COVER;
    // Without the top layer an ancestor with a transform would be the window of the box, and could clip it.
    iframe.popover = 'manual';
    iframe.showPopover?.();
  };
  const leave = (): void => {
    if (wanted) return;
    if (before !== null) {
      style.cssText = before;
      iframe.popover = before = null;
    }
    if ((iframe.getRootNode() as Document).fullscreenElement === iframe) void quiet(iframe.ownerDocument.exitFullscreen());
  };
  return (active) => {
    wanted = active;
    // On an iPhone the method does not exist, which ends in cover() as well.
    if (active) void (async () => iframe.requestFullscreen())().then(leave, cover);
    else leave();
  };
}

function connect(
  iframe: HTMLIFrameElement,
  { timeout = 10_000, signal, fullscreen = true }: EmbedConnectOptions = {},
  onDestroy?: () => void,
): Promise<EmbedClient> {
  return new Promise((resolve, reject) => {
    const window = iframe?.ownerDocument?.defaultView;
    const query = new URLSearchParams(/^[^?#]*\?([^#]*)/.exec(iframe?.src)?.[1]);
    if (!window || !/^(1|true)$/i.test(query.get('api')!)) throw invalid('The src of the iframe needs api=1');
    if (signal?.aborted) throw new ViewerError('aborted');

    const cid = query.get('cid') || randomId();
    const audience = new Map<string, Set<(data: never) => void>>();
    const pending = new Map<number, [resolve: (data: never) => void, reject: (error: ViewerError) => void]>();
    const setFullscreen = fullscreenOf(iframe);
    const closed = new AbortController();
    let peer: string | undefined;
    let ready: EmbedReady | undefined;
    /** The frame was connected and did not answer after it was loaded again. */
    let silent = false;
    let helloTimer = 0;
    let deadline = 0;

    const post = (body: MessageBody): void =>
      iframe.contentWindow?.postMessage(writeMessage(cid, body), peer && peer !== 'null' ? peer : '*');
    const rest = (): void => {
      window.clearTimeout(helloTimer);
      window.clearTimeout(deadline);
    };
    const hello = (): void => {
      post({ type: 'hello' });
      helloTimer = window.setTimeout(hello, HELLO_INTERVAL);
    };
    /** Changes the subscriptions to some events, or to all that somebody listens to. */
    const subscribe = (method: 'subscribe' | 'unsubscribe', names: Iterable<string> = audience.keys()): void => {
      const events = [...names].filter(needsSubscription) as EmbedEvent[];
      if (events.length) void client.call(method, { events });
    };
    // Reaches those who listened when the event came, but nobody who has left meanwhile. A listener that throws does
    // not stop the others.
    const emit = (name: string, data: unknown): void => {
      const own = audience.get(name);
      for (const listener of [...(own ?? [])]) {
        try {
          if (own!.has(listener)) listener(data as never);
        } catch (error) {
          console.error(error);
        }
      }
    };
    /** Ends what belonged to the document that was in the frame. */
    const leave = (code: ErrorCode, message: string): void => {
      setFullscreen(false);
      for (const [, reject] of pending.values()) reject(new ViewerError(code, message));
      pending.clear();
    };
    const close = (): void => {
      closed.abort();
      rest();
    };
    const fail = (code: ErrorCode, message?: string): void => {
      close();
      reject(new ViewerError(code, message));
    };
    /** Gives the frame its time to answer. One that was connected before may still come back later. */
    const expect = (): void => {
      deadline = window.setTimeout(() => {
        if (!ready) return fail('timeout', SILENT);
        rest();
        silent = true;
        leave('timeout', SILENT);
      }, timeout);
    };

    const client: EmbedClient = {
      iframe,
      get ready() {
        return ready!;
      },
      call: (name, ...[data]) =>
        quiet(
          new Promise((resolve, reject) => {
            if (closed.signal.aborted) throw new ViewerError('destroyed');
            const seq = ++lastSeq;
            try {
              post({ type: 'call', seq, name, data });
            } catch {
              throw new ViewerError('invalid_params', 'The data cannot be written as JSON');
            }
            pending.set(seq, [resolve, reject]);
            // It was sent all the same: a subscription counts for a frame that was only slow.
            if (silent) leave('timeout', SILENT);
          }),
        ),
      on(name, listener) {
        const own = audience.get(name) ?? new Set();
        const entry: typeof listener = (data) => listener(data);
        if (!own.size) {
          audience.set(name, own);
          subscribe('subscribe', [name]);
        }
        own.add(entry);
        return () => {
          if (own.delete(entry) && !own.size && audience.delete(name)) subscribe('unsubscribe', [name]);
        };
      },
      destroy() {
        if (closed.signal.aborted) return;
        subscribe('unsubscribe');
        for (const own of audience.values()) own.clear();
        close();
        leave('destroyed', 'The client was destroyed');
        onDestroy?.();
      },
    };

    const onMessage = ({ source, origin, data }: MessageEvent): void => {
      if (source !== iframe.contentWindow || (peer && origin !== peer)) return;
      const message = readMessage(data);
      if (message?.cid !== cid) return;
      if (message.type === 'event') emit(message.name, message.data);
      if (message.type === 'result') {
        const [resolve, reject] = pending.get(message.seq) ?? [];
        pending.delete(message.seq);
        if (message.ok) resolve?.(message.data as never);
        else reject?.(new ViewerError(message.error.code as ErrorCode, message.error.message));
      }
      if (message.type !== 'ready') return;
      rest();
      const known = ready;
      if (!message.data.versions.includes(PROTOCOL_VERSION)) {
        if (!known) fail('unsupported_version', `The frame does not speak version ${PROTOCOL_VERSION}`);
        return;
      }
      peer = origin;
      ready = message.data;
      silent = false;
      if (known?.session === ready.session) return;
      // A frame that knows no origin hears nobody before the first hello, and this ready may have come without one.
      post({ type: 'hello' });
      if (known) {
        leave('aborted', 'The frame was loaded again');
        subscribe('subscribe');
        emit('reconnect', ready);
      } else {
        if (fullscreen) client.on('fullscreenrequest', ({ active }) => setFullscreen(active));
        resolve(client);
      }
    };

    window.addEventListener('message', onMessage, closed);
    // The document in the frame may be a new one, which then has to be greeted.
    iframe.addEventListener(
      'load',
      () => {
        rest();
        expect();
        hello();
      },
      closed,
    );
    signal?.addEventListener('abort', () => ready || fail('aborted'), closed);
    hello();

    // The time runs from the load event. Where that is still to come, the frame holds its first, empty document. One
    // that is sandboxed does not let us see which document it has.
    const { sandbox, contentDocument, contentWindow } = iframe;
    const hidden = sandbox.length && !sandbox.contains('allow-same-origin');
    if (contentWindow && !hidden && contentDocument?.URL !== 'about:blank') expect();
  });
}

/**
 * The parameters for a state. The page rounds, clamps and checks what it reads and ignores what it does not know, so
 * values are written as they are; formatUrlState() with its table is bigger than the rest of the client.
 */
function writeParams(query: URLSearchParams, { target, view, lookAt, options = {}, accent }: UrlState): void {
  const goal: unknown = target ?? options.target ?? options.image;
  const { imageId, sequenceId, legacyIndex, lngLat, ...place } = (typeof goal === 'object' ? goal : { imageId: goal }) as Record<string, unknown>;
  const values = {
    ...options,
    ...(view ?? options.view),
    ...place,
    image: imageId,
    lnglat: lngLat && String(lngLat),
    'lookat-lnglat': lookAt && String(lookAt),
    [legacyIndex ? 'sequenceId' : 'sequence']: sequenceId,
    photoId: legacyIndex,
    lang: options.locale ?? options.lang,
    controls: Object.entries(options.controls ?? {})
      .map(([name, on]) => (on ? name : '-' + name))
      .join(),
    accent,
    api: 1,
  };
  for (const [name, value] of Object.entries(values)) {
    // Texts, numbers and booleans.
    if (/^[snb]/.test(typeof value) && value !== '') query.set(/Id$/.test(name) ? name : name.toLowerCase(), String(value));
  }
}

async function create(
  container: HTMLElement | string,
  { src = 'https://mapilio.com/embed/v1/', state = {}, title = 'Street-level photo', ...options }: EmbedCreateOptions = {},
): Promise<EmbedClient> {
  const parent = findElement(container);
  const window = parent?.ownerDocument.defaultView;
  if (!parent || !window) throw invalid('There is no such container');
  const document = parent.ownerDocument;
  let url: URL;
  try {
    url = new URL(src, document.baseURI);
  } catch {
    throw invalid('The src is not a URL');
  }
  const { searchParams: query } = url;
  writeParams(query, state);
  query.set('origin', window.origin);
  query.set('cid', randomId());

  const iframe = document.createElement('iframe');
  const attributes = {
    title,
    loading: 'lazy',
    allow: ALLOW,
    referrerpolicy: 'strict-origin-when-cross-origin',
    src: url.href,
  };
  for (const [name, value] of Object.entries(attributes)) iframe.setAttribute(name, value);
  iframe.style.cssText = 'display:block;width:100%;height:100%;border:0';
  parent.append(iframe);
  const remove = (): void => iframe.remove();
  try {
    return await connect(iframe, options, remove);
  } catch (error) {
    remove();
    throw error;
  }
}

/**
 * Connects to an embed page that is already in an iframe of this page. Rejects 'invalid_options' at once when
 * the src lacks api=1.
 */
export function connectEmbed(iframe: HTMLIFrameElement, options?: EmbedConnectOptions): Promise<EmbedClient> {
  return quiet(connect(iframe, options));
}

/**
 * Builds the iframe with the recommended attributes and connects to it. The iframe belongs to the client: it is
 * removed by destroy(), and when no connection comes about.
 */
export function createEmbed(container: HTMLElement | string, options?: EmbedCreateOptions): Promise<EmbedClient> {
  return quiet(create(container, options));
}
