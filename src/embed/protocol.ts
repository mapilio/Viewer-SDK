// The message protocol between a page and the embed page in its iframe. Every message is a JSON string.

import { readOption, URL_OPTIONS } from '../shared/optionnames.ts';
import type { EmbedEnvelope, EmbedEvent, EmbedMessage, EmbedMethod, EmbedOptions } from '../types/index.ts';

/** Value of the `mapilio` member that marks a message as ours. */
export const PROTOCOL_MARK: EmbedEnvelope['mapilio'] = 'viewer';

/** Protocol major. */
export const PROTOCOL_VERSION = 1;

export const EMBED_METHODS: readonly EmbedMethod[] = [
  'moveTo',
  'step',
  'start',
  'getImage',
  'getLinks',
  'getAlternates',
  'getView',
  'setView',
  'lookAt',
  'zoomIn',
  'zoomOut',
  'play',
  'pause',
  'getPlayback',
  'getQuality',
  'getState',
  'getPermalink',
  'setOptions',
  'setFullscreen',
  'subscribe',
  'unsubscribe',
];

export const EMBED_EVENTS: readonly EmbedEvent[] = [
  'image',
  'error',
  'load',
  'view',
  'links',
  'alternates',
  'sequence',
  'navigate',
  'playback',
  'quality',
  'sceneclick',
  'fullscreen',
  'link',
  'share',
  'fullscreenrequest',
];

/** Whether an event is only sent to those who subscribed to it. 'reconnect' comes from the client itself. */
export const needsSubscription = (name: string): boolean => !/^(image|error|reconnect)$/.test(name);

type Values = Record<string, unknown>;
type Check = (value: unknown) => boolean;

const isObject = (value: unknown): value is Values => typeof value === 'object' && value !== null && !Array.isArray(value);
const isText: Check = (value) => typeof value === 'string';

/** What the readers rely on. The payload of a call has a check of its own. */
const isMessage = ({ type, seq, name, ok, error, data }: Values): boolean =>
  type === 'hello' ||
  (type === 'ready' && isObject(data) && Array.isArray(data.versions)) ||
  (type === 'event' && isText(name)) ||
  (Number.isSafeInteger(seq) &&
    ((type === 'call' && isText(name)) ||
      (type === 'result' && (ok === true || (ok === false && isObject(error) && isText(error.code))))));

type Body<M> = M extends unknown ? Omit<M, keyof EmbedEnvelope> : never;

/** A message without its envelope. */
export type MessageBody = Body<EmbedMessage>;

export function writeMessage(cid: string, body: MessageBody): string {
  return JSON.stringify({ mapilio: PROTOCOL_MARK, v: PROTOCOL_VERSION, cid, ...body });
}

/**
 * Reads what a `message` event carried. Null for everything that is not a complete message of this protocol. The
 * version may be another one, the method of a call unknown, and its data is not looked at.
 */
export function readMessage(text: unknown): EmbedMessage | null {
  if (typeof text !== 'string') return null;
  try {
    const message: unknown = JSON.parse(text);
    const ours = isObject(message) && message.mapilio === PROTOCOL_MARK && Number.isInteger(message.v) && isText(message.cid);
    return ours && isMessage(message) ? (message as unknown as EmbedMessage) : null;
  } catch {
    return null;
  }
}

export const randomId = (): string => Math.random().toString(36).slice(2);

/** Checks the data of a call. */
export type ParamsCheck = (name: EmbedMethod, data: unknown) => boolean;

/** Makes the check for the data of every method. In a function, so that the client of the protocol goes without it. */
export function createParamsCheck(): ParamsCheck {
  const isFlag: Check = (value) => typeof value === 'boolean';
  // JSON has no Infinity, but 1e999 is read as one.
  const isNumber: Check = Number.isFinite;
  const from =
    (min: number, whole?: boolean): Check =>
    (value) =>
      (whole ? Number.isSafeInteger(value) : isNumber(value)) && (value as number) >= min;
  const among =
    (values: readonly unknown[]): Check =>
    (value) =>
      values.includes(value);
  const either =
    (...checks: Check[]): Check =>
    (value) =>
      checks.some((check) => check(value));
  /** An object with all of the `required` members, any of the `optional` ones, and no other. */
  const shape =
    (required: Record<string, Check>, optional: Record<string, Check> = {}): Check =>
    (value) => {
      const known = new Map(Object.entries({ ...required, ...optional }));
      return (
        isObject(value) &&
        Object.keys(required).every((key) => key in value) &&
        Object.entries(value).every(([key, member]) => known.get(key)?.(member))
      );
    };

  const isId = either(Number.isSafeInteger, (value) => isText(value) && value !== '');
  const isPlace: Check = (value) =>
    Array.isArray(value) && value.length === 2 && value.every(isNumber) && Math.abs(value[1] as number) <= 90;
  const isView = shape({}, { bearing: isNumber, pitch: isNumber, fov: isNumber, hfov: isNumber });
  const isDuration = from(0);
  const isNames = shape({ events: (value) => Array.isArray(value) && value.every(among(EMBED_EVENTS)) });

  const isTarget = either(
    isId,
    shape({ imageId: isId }),
    shape({ lngLat: isPlace }, { radius: from(0), prefer: among(['best', 'nearest']) }),
    shape({ sequenceId: isId }, { position: from(0, true) }),
    shape({ sequenceId: isId, legacyIndex: from(1, true) }),
  );

  /** The options that can be set through messages take the values that a link takes. */
  const option = (name: keyof EmbedOptions): Check => {
    const entry = URL_OPTIONS.find((one) => one.option === name)!;
    if (entry.kind === 'controls') {
      const isControl = (key: string): boolean => Object.keys(readOption(entry, key) ?? {}).includes(key);
      return (value) => isObject(value) && Object.entries(value).every(([key, on]) => isControl(key) && isFlag(on));
    }
    if (entry.kind === 'lang') return (value) => isText(value) && readOption(entry, value as string) !== undefined;
    return either(among(entry.values ?? []), (value) => entry.kind === 'boolean' && isFlag(value));
  };
  const options: Record<keyof EmbedOptions, Check> = {
    ui: option('ui'),
    controls: option('controls'),
    theme: option('theme'),
    locale: option('locale'),
    units: option('units'),
    linkMarkers: option('linkMarkers'),
    photoFit: option('photoFit'),
    clickToGo: option('clickToGo'),
    transition: option('transition'),
    quality: option('quality'),
    timeTravel: option('timeTravel'),
    speed: option('speed'),
    gesture: option('gesture'),
  };

  // Methods that are not here take no data. Native hosts tend to write null for what they leave out.
  const isNothing: Check = (value) => value === undefined || value === null;
  const methods: Partial<Record<EmbedMethod, Check>> = {
    moveTo: shape(
      { target: isTarget },
      { options: shape({}, { keepView: isFlag, view: isView, lookAt: isPlace, transition: options.transition }) },
    ),
    step: shape({ direction: among(['forward', 'back', 'left', 'right', 'next', 'prev']) }),
    setView: shape({ view: isView }, { duration: isDuration }),
    lookAt: shape({ lngLat: isPlace }, { duration: isDuration }),
    play: either(isNothing, shape({}, { speed: options.speed, direction: among(['forward', 'back']) })),
    setOptions: shape({}, options),
    setFullscreen: shape({ active: isFlag }),
    subscribe: isNames,
    unsubscribe: isNames,
  };
  return (name, data) => (methods[name] ?? isNothing)(data);
}
