import type { StringKey, Strings } from '../types/index.ts';
import { wrap360 } from './angles.ts';

export type TextKey = StringKey;

export type TextValues = Record<string, string | number>;

/** Texts by key. A catalogue may lack keys. */
export type Catalogue = Readonly<Record<string, string | undefined>>;

/** Event of the window: a script has added a language, which viewers that are there already may have been waiting for. */
export const LANGUAGE_ADDED = 'mapilio:language';

export interface I18nOptions {
  /** BCP 47 tag of the wanted language. */
  locale?: string | null;
  /** The known languages by tag. 'en' is the last resort and has to be there. */
  catalogues: Readonly<Record<string, Catalogue>>;
  /** Texts of the host, which win over every catalogue. Most of the keys make it a catalogue of the wanted language. */
  strings?: Partial<Strings>;
  units?: 'metric' | 'imperial';
}

export interface I18n {
  /** Language of the texts, for the `lang` attribute. */
  readonly lang: string;
  /** Texts for a key. Numbers among the values are written the way of the language, strings as they are. */
  text(key: TextKey, values?: TextValues): string;
  number(value: number, options?: Intl.NumberFormatOptions): string;
  /** A length given in metres, in the units of the viewer: '12 m', '1.4 km', '39 ft', '0.9 mi'. */
  distance(metres: number): string;
  /**
   * The day (default) or month of an ISO 8601 date or time, as it is written there: no time zone is
   * applied. Empty when there is no date.
   */
  date(iso: string | null | undefined, style?: 'day' | 'month' | Intl.DateTimeFormatOptions): string;
  /** The name of the nearest of the eight compass directions. */
  direction(bearing: number): string;
}

const DATE_STYLES: Record<'day' | 'month', Intl.DateTimeFormatOptions> = {
  day: { year: 'numeric', month: 'short', day: 'numeric' },
  month: { year: 'numeric', month: 'long' },
};

const DIRECTIONS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'] as const;

const FOOT = 0.3048;
const MILE = 1609.344;

/** The catalogues for 'zh-Hant-TW': those of that tag, of 'zh-Hant' and of 'zh', as far as they exist. */
function findTags(catalogues: I18nOptions['catalogues'], locale: string): string[] {
  const tags = Object.keys(catalogues);
  const found: string[] = [];
  for (let tag = locale.toLowerCase(); tag; tag = tag.slice(0, Math.max(0, tag.lastIndexOf('-')))) {
    found.push(...tags.filter((name) => name.toLowerCase() === tag));
  }
  return found;
}

export function createI18n({ locale, catalogues, strings, units }: I18nOptions): I18n {
  const wanted = (locale || 'en').replace(/_/g, '-');
  const english = catalogues.en ?? {};
  const own: Record<string, string | undefined> = strings ?? {};
  const isCatalogue = Object.keys(own).length * 2 > Object.keys(english).length;
  const tags = findTags(catalogues, wanted);
  const tag = tags[0] ?? (isCatalogue ? wanted : undefined);
  const lang = tag ?? 'en';
  // Numbers and dates follow the region that was asked for, but only when the texts are in its language.
  const region = tag ? wanted : 'en';

  const table: Record<string, string | undefined> = { ...catalogues[lang] };
  for (const key of Object.keys(own)) table[key] = own[key] ?? table[key];
  const layers = [table, ...tags.slice(1).map((name) => catalogues[name]!), english];

  const cache = new Map<string, unknown>();
  /** Runs `use` with a formatter that is made once. Null when Intl rejects the tag or lacks an option. */
  function intl<T>(name: string, create: (tags: string[]) => T, use: (format: T) => string): string | null {
    try {
      // Without 'en' at the end, a language unknown to Intl would give the format of the system.
      if (!cache.has(name)) cache.set(name, create([region, 'en']));
      return use(cache.get(name) as T);
    } catch {
      return null;
    }
  }

  const number = (value: number, options?: Intl.NumberFormatOptions): string =>
    intl(`n${JSON.stringify(options)}`, (tags) => new Intl.NumberFormat(tags, options), (format) => format.format(value)) ??
    String(value);

  function text(key: TextKey, values: TextValues = {}): string {
    const found = layers.find((table) => table[key] !== undefined);
    return (found ? found[key]! : key).replace(/\{(\w+)\}/g, (placeholder, name: string) => {
      const value = values[name];
      return typeof value === 'number' ? number(value) : (value ?? placeholder);
    });
  }

  function length(value: number, unit: string, short: string, digits: number): string {
    const options = { maximumFractionDigits: digits };
    return (
      intl(
        unit,
        (tags) => new Intl.NumberFormat(tags, { ...options, style: 'unit', unit }),
        (format) => format.format(value),
      ) ?? `${number(value, options)} ${short}`
    );
  }

  return {
    lang,
    text,
    number,
    distance(metres) {
      if (units === 'imperial') {
        return metres < 999.5 * FOOT ? length(metres / FOOT, 'foot', 'ft', 0) : length(metres / MILE, 'mile', 'mi', 1);
      }
      return metres < 999.5 ? length(metres, 'meter', 'm', 0) : length(metres / 1000, 'kilometer', 'km', 1);
    },
    date(iso, style = 'day') {
      const given = /^\d{4}-\d\d(-\d\d)?/.exec(iso ?? '')?.[0];
      if (!given) return '';
      const time = Date.parse(given);
      if (Number.isNaN(time)) return '';
      if (given.length < 10 && style === 'day') style = 'month';
      const options = { ...(typeof style === 'string' ? DATE_STYLES[style] : style), timeZone: 'UTC' };
      return (
        intl(`d${JSON.stringify(options)}`, (tags) => new Intl.DateTimeFormat(tags, options), (format) => format.format(time)) ??
        given
      );
    },
    direction: (bearing) => text(`Direction.${DIRECTIONS[Math.round(wrap360(bearing) / 45) % 8]!}`),
  };
}
