// A host page and a frame without a browser: two windows on one fake clock that post strings to each other.
//
//   const link = new Link({ search: '?api=1' });
//   const viewer = link.open();                  the endpoint, with a mock viewer behind it
//   const client = await link.connect();         the client, in the host page
//   link.say({ type: 'hello' })                  a message of a host that is written by hand

import { connectEmbed } from '../../../src/embed/client.ts';
import { createFrameEndpoint } from '../../../src/embed/frame.ts';
import type { FrameEndpoint } from '../../../src/embed/frame.ts';
import { parseUrlState } from '../../../src/shared/urlstate.ts';
import type { EmbedClient, EmbedConnectOptions, ViewerOptions } from '../../../src/types/index.ts';
import { Clock } from '../../helpers/clock.ts';
import type { ClockWindow } from '../../helpers/clock.ts';
import { FakeElement, fakeEvent } from '../../helpers/dom.ts';
import { MockViewer } from '../../helpers/mock-viewer.ts';
import type { MockSetup } from '../../helpers/mock-viewer.ts';

export const HOST = 'https://host.example.invalid';
export const FRAME = 'https://frame.example.invalid';

export const last = <T>(list: readonly T[]): T => list[list.length - 1]!;

export interface Posted {
  text: string;
  targetOrigin: string;
  at: number;
  message: any;
}

export interface LinkOptions {
  search?: string;
  hostOrigin?: string;
  frameOrigin?: string;
  /** The page is not in a frame. */
  top?: boolean;
  frameWindow?: object;
}

type Page = ClockWindow & EventTarget & { origin: string; location: { href: string; search: string } };

export class Link {
  readonly clock = new Clock();
  readonly host: Page;
  readonly frame: Page & { parent: unknown };
  readonly iframe: FakeElement & Record<string, unknown>;
  /** In order, whether it arrived or not. */
  readonly toHost: Posted[] = [];
  readonly toFrame: Posted[] = [];
  viewer!: MockViewer;
  endpoint!: FrameEndpoint;
  private _hostEnd: object;
  private _hostOrigin: string;

  constructor({ search = '?api=1', hostOrigin = HOST, frameOrigin = FRAME, top = false, frameWindow = {} }: LinkOptions = {}) {
    this._hostOrigin = hostOrigin;
    this.host = this._page(hostOrigin, `${HOST}/`);
    const frame = this._page(frameOrigin, `${FRAME}/embed/v1/${search}`) as Link['frame'];
    this.frame = Object.assign(frame, frameWindow);
    this._hostEnd = this._end(this.host, this.toHost, () => ({ origin: frame.origin, source: frameEnd }));
    const frameEnd = this._end(this.frame, this.toFrame, () => ({ origin: hostOrigin, source: this._hostEnd }));
    this.frame.parent = top ? this.frame : this._hostEnd;

    this.iframe = new FakeElement({}, this.host) as Link['iframe'];
    Object.assign(this.iframe, { src: frame.location.href, contentWindow: frameEnd, contentDocument: null });
    this.iframe.sandbox = { length: 0, contains: () => false };
    this.iframe.getRootNode = () => this.iframe.ownerDocument;
    this.iframe.style.cssText = 'width: 50%';
  }

  /** A page that was there before is gone. */
  open(options: ViewerOptions = {}, setup: MockSetup = {}): MockViewer {
    this.endpoint?.destroy();
    this.viewer = new MockViewer(options, { window: this.frame, ...setup });
    this.endpoint = createFrameEndpoint(this.viewer, this.frame as unknown as Window, parseUrlState(this.frame.location.search));
    return this.viewer;
  }

  start(options?: EmbedConnectOptions): Promise<EmbedClient> {
    return connectEmbed(this.iframe as unknown as HTMLIFrameElement, options);
  }

  async connect(options?: EmbedConnectOptions): Promise<EmbedClient> {
    const client = this.start(options);
    await this.clock.run(0);
    return client;
  }

  /** The answer to a promise after all that is due within a frame has happened. */
  async now<T>(promise: Promise<T>): Promise<T> {
    promise.catch(() => undefined);
    await this.clock.run(16);
    return promise;
  }

  async say(body: object | string, sender: { origin?: string; source?: unknown } = {}): Promise<Posted['message'][]> {
    const from = this.toHost.length;
    const data = typeof body === 'string' ? body : JSON.stringify({ mapilio: 'viewer', v: 1, cid: 'by-hand', ...body });
    this.frame.dispatchEvent(fakeEvent('message', { data, origin: this._hostOrigin, source: this._hostEnd, ...sender }));
    await this.clock.run(0);
    return this.toHost.slice(from).map(({ message }) => message);
  }

  events(name: string): Posted['message'][] {
    return this.toHost.flatMap(({ message }) => (message.type === 'event' && message.name === name ? [message.data] : []));
  }

  private _page(origin: string, href: string): Page {
    const page = new EventTarget() as Page;
    const location = { href, search: new URL(href).search };
    return Object.assign(page, this.clock.window, { origin, location, AbortController });
  }

  private _end(page: Page, log: Posted[], from: () => { origin: string; source: unknown }): object {
    return {
      postMessage: (text: string, targetOrigin: string) => {
        log.push({ text, targetOrigin, at: this.clock.now, message: JSON.parse(text) });
        if (targetOrigin !== '*' && targetOrigin !== page.origin) return;
        this.clock.window.setTimeout(() => page.dispatchEvent(fakeEvent('message', { data: text, ...from() })), 0);
      },
    };
  }
}
