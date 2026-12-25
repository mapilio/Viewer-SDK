import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { en } from '../../../src/locales/en.ts';
import type { Catalogue, I18nOptions, TextKey } from '../../../src/shared/i18n.ts';
import { createI18n } from '../../../src/shared/i18n.ts';
import type { Strings } from '../../../src/types/index.ts';

const tr: Catalogue = {
  'Control.Play': 'Oynat',
  'Photo.Position': 'fotoğraf {position} / {count}',
  'Direction.N': 'kuzey',
};

const catalogues = { en, tr };

const make = (options: Partial<I18nOptions> = {}): ReturnType<typeof createI18n> => createI18n({ catalogues, ...options });

const plain = (text: string): string => text.replace(/[\u00a0\u202f]/g, ' ');

const RealIntl = globalThis.Intl;

afterEach(() => {
  globalThis.Intl = RealIntl;
});

test('texts come from the language, then from English', () => {
  const i18n = make({ locale: 'tr-TR' });
  assert.equal(i18n.lang, 'tr');
  assert.equal(i18n.text('Control.Play'), 'Oynat');
  assert.equal(i18n.text('Control.Pause'), 'Pause');
});

test('the tag is shortened until a catalogue fits', () => {
  const tags = { en, zh: {}, 'zh-Hant': {}, 'pt-BR': {} };
  const lang = (locale?: string | null): string => createI18n({ locale, catalogues: tags }).lang;
  assert.equal(lang('zh-Hant-TW'), 'zh-Hant');
  assert.equal(lang('zh-CN'), 'zh');
  assert.equal(lang('PT-br'), 'pt-BR');
  assert.equal(lang('pt_BR'), 'pt-BR');
  assert.equal(lang('pt'), 'en');
  assert.equal(lang('fr-FR'), 'en');
  for (const none of [undefined, null, '', '-', '???']) assert.equal(lang(none), 'en');
});

test('a missing text comes from the wider tag before it comes from English', () => {
  const regional = { en, tr, 'tr-TR': { 'Control.Pause': 'Dur' } };
  const i18n = createI18n({ locale: 'tr-TR', catalogues: regional });
  assert.equal(i18n.lang, 'tr-TR');
  assert.equal(i18n.text('Control.Pause'), 'Dur');
  assert.equal(i18n.text('Control.Play'), 'Oynat');
  assert.equal(i18n.direction(0), 'kuzey');
  assert.equal(i18n.text('Control.Share'), 'Share');
});

test('texts of the host win and may be partial', () => {
  const i18n = make({ locale: 'tr', strings: { 'Control.Play': 'Go', 'Control.Pause': 'Hold', 'Direction.N': undefined } });
  assert.equal(i18n.lang, 'tr');
  assert.equal(i18n.text('Control.Play'), 'Go');
  assert.equal(i18n.text('Control.Pause'), 'Hold');
  assert.equal(i18n.text('Direction.N'), 'kuzey');
  assert.equal(make({ locale: 'fr', strings: { 'Control.Play': 'Lire' } }).lang, 'en');
});

test('a table in the strings option brings its language', () => {
  const keys = Object.entries(en);
  const table = (share: number): Partial<Strings> => Object.fromEntries(keys.slice(0, Math.ceil(keys.length * share)));
  const i18n = make({ locale: 'ja-JP', strings: table(0.9) });
  assert.equal(i18n.lang, 'ja-JP');
  assert.equal(i18n.date('2026-05-12'), '2026年5月12日');
  const [key, text] = keys[keys.length - 1]!;
  assert.equal(i18n.text(key as TextKey), text);
  assert.equal(make({ locale: 'ja-JP', strings: table(0.4) }).lang, 'en');
});

test('a text that is nowhere is its key', () => {
  assert.equal(createI18n({ catalogues: { en: {} } }).text('Control.Play'), 'Control.Play');
});

test('placeholders are filled, unknown ones stay', () => {
  const i18n = make();
  assert.equal(i18n.text('Go.Forward', { distance: '12 m' }), 'Go forward, 12 m');
  assert.equal(i18n.text('Go.Forward'), 'Go forward, {distance}');
  assert.equal(i18n.text('Error.NoneNear', { place: '{place} $&' }), 'No photo near {place} $&');
  assert.equal(i18n.text('Photo.Place', { lng: '28.123456', lat: '41.5' }), 'longitude 28.123456, latitude 41.5');
});

test('numbers in a text are written the way of the language', () => {
  assert.equal(make().text('Photo.Position', { position: 1234, count: 5000 }), 'photo 1,234 of 5,000');
  assert.equal(make({ locale: 'tr' }).text('Photo.Position', { position: 1234, count: 5000 }), 'fotoğraf 1.234 / 5.000');
});

test('distances', () => {
  const metric = make();
  const imperial = make({ units: 'imperial' });
  const rows: [metres: number, metric: string, imperial: string][] = [
    [0, '0 m', '0 ft'],
    [12.4, '12 m', '41 ft'],
    [304, '304 m', '997 ft'],
    [400, '400 m', '0.2 mi'],
    [999.4, '999 m', '0.6 mi'],
    [999.6, '1 km', '0.6 mi'],
    [1449, '1.4 km', '0.9 mi'],
    [1500000, '1,500 km', '932.1 mi'],
  ];
  for (const [metres, m, ft] of rows) {
    assert.equal(plain(metric.distance(metres)), m);
    assert.equal(plain(imperial.distance(metres)), ft);
  }
  assert.equal(plain(make({ locale: 'tr' }).distance(1449)), '1,4 km');
});

test('dates are taken as they are written', () => {
  const i18n = make();
  assert.equal(i18n.date('2026-05-12'), 'May 12, 2026');
  assert.equal(i18n.date('2026-05-12T23:30:00-11:00'), 'May 12, 2026');
  assert.equal(i18n.date('2026-05-12T00:10:00+03:00', 'month'), 'May 2026');
  assert.equal(i18n.date('2026-05'), 'May 2026');
  assert.equal(i18n.date('2026-05-12', { weekday: 'long' }), 'Tuesday');
  assert.equal(make({ locale: 'en-GB' }).date('2026-05-12'), '12 May 2026');
  assert.equal(make({ locale: 'tr' }).date('2026-05-12'), '12 May 2026');
  for (const none of [null, undefined, '', 'yesterday', '2026-13-01', '12.05.2026']) assert.equal(i18n.date(none), '');
});

test('numbers and dates stay in the language of the texts', () => {
  const i18n = make({ locale: 'de-DE' });
  assert.equal(i18n.date('2026-05-12'), 'May 12, 2026');
  assert.equal(i18n.number(1234.5), '1,234.5');
});

test('directions', () => {
  const i18n = make();
  const names = [0, 22, 23, 90, 135, 180, 225, 270, 315, 337, 338, 360, -45].map((bearing) => i18n.direction(bearing));
  assert.deepEqual(names, [
    'north',
    'north',
    'north-east',
    'east',
    'south-east',
    'south',
    'south-west',
    'west',
    'north-west',
    'north-west',
    'north',
    'north',
    'north-west',
  ]);
});

test('a tag or a unit that Intl rejects does no harm', () => {
  const odd = createI18n({ locale: 'x', catalogues: { en, x: { 'Control.Play': 'Los' } } });
  assert.equal(odd.text('Control.Play'), 'Los');
  assert.equal(odd.distance(12), '12 m');
  assert.equal(odd.date('2026-05-12T10:00:00Z'), '2026-05-12');

  const RealFormat = RealIntl.NumberFormat;
  globalThis.Intl = {
    ...RealIntl,
    NumberFormat: function (tags: string[], options?: Intl.NumberFormatOptions) {
      if (options?.style === 'unit') throw new RangeError('unit');
      return new RealFormat(tags, options);
    },
  } as unknown as typeof Intl;
  assert.equal(make().distance(1234), '1.2 km');
});

test('without Intl the texts are still there', () => {
  globalThis.Intl = undefined as unknown as typeof Intl;
  const i18n = make({ locale: 'tr' });
  assert.equal(i18n.text('Photo.Position', { position: 3, count: 1200 }), 'fotoğraf 3 / 1200');
  assert.equal(i18n.date('2026-05-12'), '2026-05-12');
  assert.equal(i18n.distance(12), '12 m');
});
