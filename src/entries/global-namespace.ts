// Every build for a script tag ends with one of the two calls below. A page may load several of
// them, in any order: together they fill one object, `window.mapilio`.

import { LANGUAGE_ADDED } from '../shared/i18n.ts';
import { version } from '../shared/version.ts';

// Marks the object as ours. The value is the version, so parts of two releases never mix.
const BRAND = Symbol.for('mapilio.viewer.namespace');

interface Namespace {
  [name: string]: unknown;
  readonly [BRAND]: string;
  version: string;
  locales?: Record<string, object>;
}

function pageNamespace(): Namespace {
  const page = globalThis as { mapilio?: Partial<Namespace> | null };
  const present = page.mapilio;
  if (present?.[BRAND] === version) return present as Namespace;
  // Something else can also be a page element with this id, which browsers offer as a global.
  if (present != null) {
    const owner = present[BRAND] ? `@mapilio/viewer ${present[BRAND]}` : 'something else';
    console.warn(
      `window.mapilio held ${owner} and now holds @mapilio/viewer ${version}. Load scripts of one version only.`,
    );
  }
  const created = Object.defineProperty({ version }, BRAND, { value: version }) as Namespace;
  page.mapilio = created;
  return created;
}

/**
 * Adds the exports of a script to `window.mapilio`. A name that is there already keeps its value, except
 * when the script with the viewer comes after a smaller one: all classes of the viewer have to come from
 * one script, or a Marker would be no Overlay.
 */
export function mergeGlobal(exports: object): void {
  const target = pageNamespace();
  const replace = 'Viewer' in exports && !('Viewer' in target);
  for (const [name, value] of Object.entries(exports)) if (replace || !(name in target)) target[name] = value;
}

/** Adds the string table of a language to `window.mapilio.locales`, also for the viewers that are on the page already. */
export function registerLocale(tag: string, table: object): void {
  const target = pageNamespace();
  (target.locales ??= {})[tag] = table;
  globalThis.dispatchEvent?.(new Event(LANGUAGE_ADDED));
}
