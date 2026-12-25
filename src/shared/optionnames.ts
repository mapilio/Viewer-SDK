// The one list of what an option is called as an option, as an attribute of the element, as a URL
// parameter and as a React prop, and of the values it takes as text. The element, the URL state and
// the React component are built from it.

import type { ControlName, LngLat, ViewerOptions } from '../types/index.ts';
import { clamp, signedDiff, wrap360 } from './angles.ts';

export type OptionKind =
  | 'boolean'
  | 'number'
  | 'bearing' // wrapped into 0..360
  | 'index' // a whole number from 0
  | 'text'
  | 'id'
  | 'lang' // BCP 47 tag
  | 'lnglat' // 'lng,lat'
  | 'controls' // names separated by spaces or commas; '-name' hides one
  | 'enum'
  | 'object'; // objects and functions: no spelling as text

type Option = Exclude<keyof ViewerOptions, 'container' | 'host'>;

/** Properties that are a part of `target` or `view`. */
type Part = 'sequence' | 'position' | 'lngLat' | 'radius' | 'bearing' | 'pitch' | 'fov';

export interface OptionName {
  /** The viewer option. The React prop has the same name. */
  readonly option: Option;
  /** Property of the element. Differs from `option` where it is a part of it, and for the language. */
  readonly property: Option | Part | null;
  readonly attribute: string | null;
  readonly param: string | null;
  /** A second spelling, read as attribute and as parameter when the first one is missing. */
  readonly alias?: string;
  /** A second spelling that only links have. */
  readonly paramAlias?: string;
  readonly kind: OptionKind;
  /** The values of an 'enum', or words accepted next to the values of another kind. */
  readonly values?: readonly (string | number)[];
  /** 'auto' is accepted next to the values of the kind. */
  readonly auto?: boolean;
  readonly range?: readonly [min: number, max: number];
  /** Used once, at the start: setOptions() does not take the option. */
  readonly fixed?: boolean;
}

const CONTROLS: readonly ControlName[] = [
  'compass',
  'zoom',
  'look',
  'step',
  'play',
  'scrubber',
  'dateRail',
  'detections',
  'quality',
  'fullscreen',
  'motion',
  'share',
  'report',
  'blur',
  'help',
];

type Row = [
  name: Option | Part,
  kind: Exclude<OptionKind, 'enum'> | readonly (string | number)[],
  rest?: Partial<OptionName>,
];

// Unless the last column says otherwise, the attribute is the name in kebab case and the URL
// parameter the name in lower case.
const IN_URL: readonly Row[] = [
  ['image', 'id', { fixed: true }],
  ['sequence', 'id', { option: 'target', fixed: true }],
  ['position', 'index', { option: 'target', fixed: true }],
  ['lngLat', 'lnglat', { option: 'target', fixed: true, attribute: 'lnglat' }],
  ['radius', 'number', { option: 'target', fixed: true, property: null, attribute: null, range: [1, 1000] }],
  ['bearing', 'bearing', { option: 'view', fixed: true, paramAlias: 'heading' }],
  ['pitch', 'number', { option: 'view', fixed: true, range: [-90, 90] }],
  ['fov', 'number', { option: 'view', fixed: true, range: [1, 320] }],
  ['start', ['auto', 'eager', 'poster'], { fixed: true }],
  ['ui', ['full', 'minimal', 'none']],
  ['controls', 'controls'],
  ['theme', ['auto', 'light', 'dark']],
  ['lang', 'lang', { option: 'locale', alias: 'locale' }],
  ['units', ['metric', 'imperial']],
  ['gesture', ['auto', 'greedy', 'cooperative']],
  ['quality', ['auto', 'high', 'low']],
  ['transition', ['auto', 'fade', 'cut']],
  ['linkMarkers', ['road', 'pad', 'none']],
  ['photoFit', ['auto', 'contain', 'cover']],
  ['autoplay', 'boolean'],
  ['speed', [1, 2, 4]],
  ['clickToGo', 'boolean', { values: ['ground'] }],
  ['timeTravel', 'boolean'],
  ['keyboard', 'boolean'],
];

const NOT_IN_URL: readonly Row[] = [
  ['restPitch', 'number', { auto: true, range: [-90, 90] }],
  ['prefetch', 'boolean'],
  ['wheel', 'boolean'],
  ['inertia', 'boolean'],
  ['doubleClickZoom', 'boolean'],
  ['reducedMotion', 'boolean', { auto: true }],
  ['minFov', 'number'],
  ['maxFov', 'number'],
  ['maxScale', 'number'],
  ['maxPixelRatio', 'number'],
  ['memoryBudget', 'number'],
  ['deviceClass', ['auto', 'low', 'mid', 'high'], { fixed: true }],
  ['powerPreference', ['default', 'high-performance', 'low-power'], { fixed: true, property: null, attribute: null }],
  ['label', 'text'],
  ['provider', 'object'],
  ['strings', 'object'],
  ['poseCorrections', 'object'],
  ['contributorName', 'object'],
  ['describe', 'object'],
  ['transformRequest', 'object'],
  ['onReport', 'object'],
  ['onBlurRequest', 'object'],
  ['onShare', 'object'],
  ['onLink', 'object'],
  ['shareUrl', 'object'],
];

const named = ([name, kind, rest]: Row): OptionName => ({
  option: name as Option,
  property: name,
  attribute: kind === 'object' ? null : name.replace(/[A-Z]/g, '-$&').toLowerCase(),
  param: null,
  ...(typeof kind === 'string' ? { kind } : { kind: 'enum', values: kind }),
  ...rest,
});

/** The options a URL can carry. Apart from the rest, so that a page which only writes links does without it. */
export const URL_OPTIONS: readonly (OptionName & { readonly param: string })[] = /* @__PURE__ */ IN_URL.map((row) => ({
  ...named(row),
  param: row[0].toLowerCase(),
}));

export const OPTIONS: readonly OptionName[] = /* @__PURE__ */ (() => [...URL_OPTIONS, ...NOT_IN_URL.map(named)])();

/** Decimal numbers only: Number() also takes '', '0x1F' and 'Infinity'. */
function toNumber(text: string): number | undefined {
  const value = /^\s*[-+.\d]+(e[-+]?\d+)?\s*$/i.test(text) ? Number(text) : NaN;
  return Number.isFinite(value) ? value : undefined;
}

/** Reads 'lng,lat', or 'lat,lng' when `mirrored`. A latitude beyond the poles makes the pair invalid. */
export function readLngLat(text: string, mirrored?: boolean): LngLat | undefined {
  const pair = text.split(',').map(toNumber);
  const [lng, lat] = mirrored ? pair.reverse() : pair;
  if (pair.length !== 2 || lng === undefined || lat === undefined || Math.abs(lat) > 90) return undefined;
  return [Math.abs(lng) > 180 ? signedDiff(0, lng) : lng, lat];
}

function readControls(text: string): Partial<Record<ControlName, boolean>> | undefined {
  const controls: Partial<Record<ControlName, boolean>> = {};
  for (const word of text.toLowerCase().split(/[\s,]+/)) {
    const name = CONTROLS.find((control) => control.toLowerCase() === word.replace(/-/g, ''));
    if (name) controls[name] = word[0] !== '-';
  }
  return Object.keys(controls).length ? controls : undefined;
}

/** The value a text stands for, or undefined when it stands for none. An empty text is a boolean's true. */
export function readOption({ kind, values, auto, range }: OptionName, text: string): unknown {
  const trimmed = text.trim();
  const word = trimmed.toLowerCase();
  if (auto && word === 'auto') return word;
  const named = values?.find((value) => String(value) === word);
  if (named !== undefined || kind === 'enum') return named;
  if (kind === 'boolean') return /^(1|true|)$/.test(word) || (/^(0|false)$/.test(word) ? false : undefined);
  if (kind === 'text') return text;
  if (kind === 'id') return trimmed || undefined;
  if (kind === 'lang') return /^[a-z]{2,8}([-_][a-z\d]{1,8})*$/.test(word) ? trimmed.replace(/_/g, '-') : undefined;
  if (kind === 'lnglat') return readLngLat(text);
  if (kind === 'controls') return readControls(text);
  if (kind === 'index') return /^\d{1,15}$/.test(word) ? Number(word) : undefined;
  const number = toNumber(text);
  if (number === undefined || kind === 'object') return undefined;
  if (kind === 'bearing') return number >= 0 && number < 360 ? number : wrap360(number);
  return range ? clamp(number, range[0], range[1]) : number;
}

/** The text of a value for a URL, or undefined when it has none. The reader checks it, not the writer. */
export function writeOption({ kind, range }: OptionName, value: unknown): string | undefined {
  if (typeof value === 'boolean') return value ? '1' : '0';
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return undefined;
    // Angles get one decimal. They are wrapped after that, so 359.96 becomes 0 and never 360.
    if (kind === 'bearing') return String((Math.round(wrap360(value) * 10) % 3600) / 10);
    return String(range ? Math.round(clamp(value, range[0], range[1]) * 10) / 10 : value);
  }
  if (kind === 'controls') {
    return Object.entries(value ?? {})
      .filter(([, on]) => on !== undefined)
      .map(([name, on]) => (on ? name : '-' + name))
      .join();
  }
  return typeof value === 'string' ? value : undefined;
}
