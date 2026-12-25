import type { LngLat, MoveTarget, UrlState, Viewer, ViewerState } from '../types/index.ts';
import { readLngLat, readOption, URL_OPTIONS, writeOption } from './optionnames.ts';

const BRIDGES = ['rn', 'webkit', 'android', 'object'] as const;

type Values = Record<string, unknown>;

const isEmpty = (values: object): boolean => !Object.keys(values).length;

/** The form `MessageEvent.origin` has. App schemes such as capacitor: have no origin of their own for URL. */
function readOrigin(text: string): string | undefined {
  if (text === 'null') return text;
  try {
    const { origin, protocol, host } = new URL(text);
    return origin !== 'null' ? origin : host ? `${protocol}//${host}` : undefined;
  } catch {
    return undefined;
  }
}

/** Reads the parameters of a link. Never throws: whatever is unknown or invalid is left out. */
export function parseUrlState(search: string | URLSearchParams): UrlState {
  const query = new URLSearchParams(search);
  const get = (name: string): string => (query.get(name) ?? '').trim();
  const place = (name: string): LngLat | undefined =>
    readLngLat(get(name + 'lnglat')) ?? readLngLat(get(name + 'latlng'), true);

  const parts: { target: Values; view: Values } = { target: {}, view: {} };
  const options: Values = {};
  for (const option of URL_OPTIONS) {
    for (const name of [option.param, option.alias ?? option.paramAlias]) {
      const text = name && get(name);
      const value = text ? readOption(option, text) : undefined;
      if (value === undefined) continue;
      const { option: whole, param } = option;
      if (whole === 'view') parts.view[param] = value;
      else if (whole === 'target' || whole === 'image') parts.target[param] = value;
      else options[whole] = value;
      break;
    }
  }

  const state: UrlState = {};
  const { image, sequence, position, radius } = parts.target as {
    image?: string;
    sequence?: string;
    position?: number;
    radius?: number;
  };
  const id = image ?? get('pId');
  const legacyId = get('sequenceId');
  const photoId = get('photoId');
  const lngLat = place('') ?? readLngLat(`${get('lng')},${get('lat')}`);
  if (id) state.target = id;
  else if (sequence) state.target = position === undefined ? { sequenceId: sequence } : { sequenceId: sequence, position };
  else if (legacyId) {
    state.target = { sequenceId: legacyId };
    if (/^[1-9]\d{0,8}$/.test(photoId)) state.target = { sequenceId: legacyId, legacyIndex: Number(photoId) };
  } else if (lngLat) state.target = radius === undefined ? { lngLat } : { lngLat, radius };

  if (!isEmpty(parts.view)) state.view = parts.view;
  if (!isEmpty(options)) state.options = options;

  const lookAt = place('lookat-');
  if (lookAt) state.lookAt = lookAt;

  const accent = /^#?([\da-f]{6})$/i.exec(get('accent'))?.[1];
  if (accent) state.accent = accent;

  const api = /^(1|true)$|^(0|false)$/i.exec(get('api'));
  if (api) state.api = Boolean(api[1]);
  const origin = readOrigin(get('origin'));
  if (origin) state.origin = origin;
  const cid = get('cid');
  if (cid) state.cid = cid;

  const kind = BRIDGES.find((name) => name === get('bridge'));
  const object = get('bridgeobject');
  if (kind && kind !== 'object') state.bridge = { kind };
  else if (kind && /^[a-z_$][\w$]*$/i.test(object)) state.bridge = { kind, object };
  return state;
}

/** The parameters that say what `target` says, by name. */
function targetParams(target: MoveTarget): Values {
  if (typeof target !== 'object') return { image: target };
  if ('imageId' in target) return { image: target.imageId };
  if ('lngLat' in target) return { lnglat: target.lngLat, radius: target.radius };
  if ('legacyIndex' in target) return { sequenceId: target.sequenceId, photoId: target.legacyIndex };
  return { sequence: target.sequenceId, position: target.position };
}

/** Coordinates to about a centimetre. */
const pair = ([lng, lat]: LngLat): string => `${+lng.toFixed(7)},${+lat.toFixed(7)}`;

/**
 * Writes a state as the query of a link, without the question mark: 'image=…&bearing=…&pitch=…&fov=…'.
 * Angles are rounded to 0.1° and then wrapped. The parameters of the message protocol are never part of it,
 * nor is a key or an origin.
 */
export function formatUrlState(state: UrlState | ViewerState): string {
  const { target, view, lookAt, options, accent }: UrlState =
    'imageId' in state ? { target: state.imageId ?? undefined, view: state } : (state as UrlState);
  const { bearing, pitch, fov } = view ?? options?.view ?? {};
  const query = new URLSearchParams();
  const goal = target ?? options?.target ?? options?.image;
  const values: Values = {
    ...options,
    locale: options?.locale ?? options?.lang,
    bearing,
    pitch,
    fov,
    image: undefined,
    ...(goal !== undefined && targetParams(goal)),
  };
  for (const option of URL_OPTIONS) {
    const value = values[option.option === 'view' || option.option === 'target' ? option.param : option.option];
    const text = option.kind === 'lnglat' && value ? pair(value as LngLat) : writeOption(option, value);
    if (text) query.set(option.param, text);
  }
  for (const name of ['sequenceId', 'photoId']) if (values[name] !== undefined) query.set(name, String(values[name]));
  if (lookAt) query.set('lookat-lnglat', pair(lookAt));
  if (accent) query.set('accent', accent);
  // A comma needs no escape in a query, and coordinates are easier to read with it.
  return query.toString().replace(/%2C/g, ',');
}

async function apply(viewer: Viewer, state: UrlState): Promise<void> {
  const { target, view, lookAt, accent } = state;
  // These count at the start of a viewer only.
  const { image, target: first, view: initial, start, deviceClass, powerPreference, ...options } = state.options ?? {};
  const goal = target ?? first ?? image;
  const end = view ?? initial;

  if (accent) viewer.element.style.setProperty('--mv-color-accent', '#' + accent);
  if (!isEmpty(options)) viewer.setOptions(options);
  if (accent) viewer.refreshTheme();

  if (goal !== undefined) {
    const before = viewer.getImage()?.id;
    const reached = await viewer.moveTo(goal, { view: end, lookAt });
    // A move to the image that is already shown ends at once and leaves the view alone.
    if (reached.id !== before) return;
  }
  if (end) await viewer.setView(end);
  if (lookAt) await viewer.lookAt(lookAt);
}

/** Sets the options, moves to the target and applies the view. Options that only count at the start are left out. */
export function applyUrlState(viewer: Viewer, state: UrlState): Promise<void> {
  const done = apply(viewer, state);
  // Callers may ignore the promise; a failure still reaches whoever awaits it.
  done.catch(() => {});
  return done;
}
