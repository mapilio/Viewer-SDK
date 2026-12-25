import { watchMedia } from '../shared/env.ts';
import type { ViewerWindow } from '../shared/env.ts';
import { isViewerError } from '../shared/errors.ts';
import { version } from '../shared/version.ts';
import type {
  EmbedEvent,
  EmbedEventMap,
  EmbedMethod,
  EmbedMethodMap,
  ImageNode,
  ImageSummary,
  UrlState,
  ViewerApi,
  ViewerEventMap,
  ViewerUpdatableOptions,
} from '../types/index.ts';
import { openBridge } from './bridge.ts';
import {
  createParamsCheck,
  EMBED_EVENTS,
  EMBED_METHODS,
  needsSubscription,
  PROTOCOL_VERSION,
  randomId,
  readMessage,
  writeMessage,
} from './protocol.ts';
import type { MessageBody } from './protocol.ts';

/** The part of the page's URL that says who may talk to the frame, and how. */
export type FrameEndpointOptions = Pick<UrlState, 'origin' | 'cid' | 'bridge'>;

export interface FrameEndpoint {
  /** Hands a request to the host if it has asked for requests of this kind. False when it has not. */
  handOver<K extends 'link' | 'share' | 'fullscreenrequest'>(name: K, data: EmbedEventMap[K]): boolean;
  destroy(): void;
}

/**
 * The options that make a viewer hand over what a frame may not be allowed to do. Two are not public. While
 * `onFullscreen` is set, setFullscreen() calls it instead of doing anything itself. `isFullscreen` tells the viewer
 * that the host has begun or ended to show it in fullscreen, and asks for nothing.
 */
export interface HandOverOptions extends Pick<ViewerUpdatableOptions, 'onLink' | 'onShare'> {
  onFullscreen?: ((active: boolean) => void) | undefined;
  isFullscreen?: boolean;
}

/** Milliseconds between two `view` events. */
const VIEW_INTERVAL = 100;

type Handlers = {
  [K in EmbedMethod]: (params: EmbedMethodMap[K]['params']) => EmbedMethodMap[K]['result'] | Promise<EmbedMethodMap[K]['result']>;
};

function summary<T extends ImageNode | null>(image: T): ImageSummary | (T & null);
function summary(image: ImageNode | null): ImageSummary | null {
  return (
    image && {
      id: image.id,
      lngLat: image.lngLat,
      capturedAt: image.capturedAt,
      projection: image.camera.projection,
      bearing: image.pose.bearing,
      poseTier: image.pose.tier,
      sequence: image.sequence,
      contributor: image.contributor?.name,
      attribution: image.attribution,
    }
  );
}

function failure(error: unknown): { code: string; message: string } {
  return { code: isViewerError(error) ? error.code : 'unsupported', message: String((error as Error).message) };
}

/** Answers protocol messages that reach `window` with the given viewer. */
export function createFrameEndpoint(viewer: ViewerApi, window: Window, options: FrameEndpointOptions): FrameEndpoint {
  const { parent } = window;
  const framed = parent !== window;
  if (!framed && !options.bridge) return { handOver: () => false, destroy() {} };

  let { cid = '' } = options;
  // 'null' stands for every opaque origin, so it says as little as no origin at all.
  let peer = options.origin === 'null' ? undefined : options.origin;
  const session = randomId();
  const subscriptions = new Set<string>();
  const isValid = createParamsCheck();
  let closed = false;

  const onMessage = ({ source, origin, data }: MessageEvent): void => {
    if (source === parent && (!peer || origin === peer)) receive(data, origin);
  };
  const bridge = framed ? null : openBridge(window, options.bridge!, (text) => receive(text));
  if (framed) window.addEventListener('message', onMessage);

  const send = (body: MessageBody, to = cid): void => {
    if (closed) return;
    const text = writeMessage(to, body);
    if (bridge) bridge.send(text);
    else parent.postMessage(text, !peer || peer === 'null' ? '*' : peer);
  };

  const sendReady = (): void =>
    send({
      type: 'ready',
      data: {
        sdk: version,
        versions: [PROTOCOL_VERSION],
        session,
        methods: [...EMBED_METHODS],
        events: [...EMBED_EVENTS],
        caps: viewer.getCapabilities(),
        state: viewer.getState(),
      },
    });

  function receive(text: unknown, origin?: string): void {
    const message = readMessage(text);
    if (message?.type === 'hello') {
      peer ||= origin;
      cid = message.cid;
      sendReady();
    } else if (message?.type === 'call' && (peer || bridge)) {
      const { seq, name, data } = message;
      const refuse = (code: string, text: string): void =>
        send({ type: 'result', seq, ok: false, error: { code, message: text } }, message.cid);
      if (message.v !== PROTOCOL_VERSION) refuse('unsupported_version', `This frame speaks version ${PROTOCOL_VERSION}`);
      else if (!EMBED_METHODS.includes(name)) refuse('unknown_method', `There is no method ${name}`);
      else if (!isValid(name, data)) refuse('invalid_params', `The data does not fit ${name}`);
      else {
        run(name, data).then(
          (result) => send({ type: 'result', seq, ok: true, data: result }, message.cid),
          (error: unknown) => {
            const { code, message: reason } = failure(error);
            refuse(code, reason);
          },
        );
      }
    }
  }

  // Async for the sake of a method that throws. The method itself is called at once.
  const run = async (name: EmbedMethod, data: unknown): Promise<unknown> =>
    (methods[name] as (params: unknown) => unknown)(data ?? undefined);

  function emit<K extends EmbedEvent>(name: K, data: EmbedEventMap[K]): boolean {
    const wanted = Boolean(peer || bridge) && (!needsSubscription(name) || subscriptions.has(name));
    if (wanted) send({ type: 'event', name, data });
    return wanted;
  }

  function subscribe(names: EmbedEvent[], on: boolean): void {
    for (const name of names) subscriptions[on ? 'add' : 'delete'](name);
    const handler = <K extends EmbedEvent>(name: K) =>
      subscriptions.has(name) ? (data: EmbedEventMap[K]) => void emit(name, data) : undefined;
    const ask = handler('fullscreenrequest');
    const services: HandOverOptions = {
      onLink: handler('link'),
      onShare: handler('share'),
      onFullscreen: ask && ((active) => ask({ active })),
    };
    viewer.setOptions(services);
  }

  const methods: Handlers = {
    moveTo: ({ target, options }) => viewer.moveTo(target, options).then(summary),
    step: ({ direction }) => viewer.step(direction).then(summary),
    start: () => viewer.start(),
    getImage: () => summary(viewer.getImage()),
    getLinks: () => viewer.getLinks(),
    getAlternates: () => viewer.getAlternates(),
    getView: () => viewer.getView(),
    setView: ({ view, duration }) => viewer.setView(view, { duration }),
    lookAt: ({ lngLat, duration }) => viewer.lookAt(lngLat, { duration }),
    zoomIn: () => viewer.zoomIn(),
    zoomOut: () => viewer.zoomOut(),
    play: (options) => viewer.play(options),
    pause: () => viewer.pause(),
    getPlayback: () => viewer.getPlayback(),
    getQuality: () => viewer.getQuality(),
    getState: () => viewer.getState(),
    getPermalink: () => viewer.getPermalink(),
    setOptions: (options) => viewer.setOptions(options),
    setFullscreen: ({ active }) => viewer.setOptions({ isFullscreen: active } as HandOverOptions),
    subscribe: ({ events }) => subscribe(events, true),
    unsubscribe: ({ events }) => subscribe(events, false),
  };

  let latest: ViewerEventMap['view'] | null = null;
  let timer = 0;
  /** Sends the latest view, and looks again after a while whether there is a newer one. */
  const sendView = (): void => {
    timer = 0;
    if (!latest) return;
    emit('view', latest);
    latest = null;
    timer = window.setTimeout(sendView, VIEW_INTERVAL);
  };

  const pass = <K extends keyof ViewerEventMap & EmbedEvent>(name: K) =>
    viewer.on(name, (event) => void emit(name, event as unknown as EmbedEventMap[K]));

  const cancels = [
    viewer.on('image', ({ image, previous }) => emit('image', { image: summary(image), previousImageId: previous?.id ?? null })),
    viewer.on('error', (error) => emit('error', { ...failure(error), fatal: error.fatal, imageId: error.imageId })),
    viewer.on('view', (view) => {
      latest = view;
      if (!timer) sendView();
    }),
    viewer.on('sequence', ({ sequenceId, position, frames }) => emit('sequence', { sequenceId, position, count: frames.length })),
    viewer.on('navigate', ({ error, ...rest }) => emit('navigate', { ...rest, error: error && failure(error) })),
    ...(['load', 'links', 'alternates', 'playback', 'quality', 'sceneclick', 'fullscreen'] as const).map(pass),
    // The host can leave fullscreen without the frame, with the Esc key of the browser for one.
    watchMedia(window as ViewerWindow, '(display-mode: fullscreen)', (full) => {
      if (!full && subscriptions.has('fullscreenrequest')) methods.setFullscreen({ active: false });
    }),
  ];

  sendReady();

  return {
    handOver: (name, data) => emit(name, data),
    destroy() {
      closed = true;
      // The viewer has its links, its shares and fullscreen back.
      subscribe([...EMBED_EVENTS], false);
      window.removeEventListener('message', onMessage);
      bridge?.close();
      window.clearTimeout(timer);
      for (const cancel of cancels) cancel();
    },
  };
}
