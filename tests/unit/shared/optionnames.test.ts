import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { OptionName } from '../../../src/shared/optionnames.ts';
import { OPTIONS, readLngLat, readOption, writeOption } from '../../../src/shared/optionnames.ts';
import type { MapilioViewerElement, ViewerOptions, ViewerUpdatableOptions } from '../../../src/types/index.ts';

const ON_ELEMENT: [attribute: string, property: keyof MapilioViewerElement, prop: keyof ViewerOptions][] = [
  ['image', 'image', 'image'],
  ['sequence', 'sequence', 'target'],
  ['position', 'position', 'target'],
  ['lnglat', 'lngLat', 'target'],
  ['bearing', 'bearing', 'view'],
  ['pitch', 'pitch', 'view'],
  ['fov', 'fov', 'view'],
  ['start', 'start', 'start'],
  ['ui', 'ui', 'ui'],
  ['controls', 'controls', 'controls'],
  ['theme', 'theme', 'theme'],
  ['lang', 'lang', 'locale'],
  ['units', 'units', 'units'],
  ['gesture', 'gesture', 'gesture'],
  ['quality', 'quality', 'quality'],
  ['transition', 'transition', 'transition'],
  ['link-markers', 'linkMarkers', 'linkMarkers'],
  ['photo-fit', 'photoFit', 'photoFit'],
  ['rest-pitch', 'restPitch', 'restPitch'],
  ['autoplay', 'autoplay', 'autoplay'],
  ['speed', 'speed', 'speed'],
  ['click-to-go', 'clickToGo', 'clickToGo'],
  ['time-travel', 'timeTravel', 'timeTravel'],
  ['keyboard', 'keyboard', 'keyboard'],
  ['prefetch', 'prefetch', 'prefetch'],
  ['wheel', 'wheel', 'wheel'],
  ['inertia', 'inertia', 'inertia'],
  ['double-click-zoom', 'doubleClickZoom', 'doubleClickZoom'],
  ['reduced-motion', 'reducedMotion', 'reducedMotion'],
  ['min-fov', 'minFov', 'minFov'],
  ['max-fov', 'maxFov', 'maxFov'],
  ['max-scale', 'maxScale', 'maxScale'],
  ['max-pixel-ratio', 'maxPixelRatio', 'maxPixelRatio'],
  ['memory-budget', 'memoryBudget', 'memoryBudget'],
  ['device-class', 'deviceClass', 'deviceClass'],
  ['label', 'label', 'label'],
];

const PROPERTY_ONLY: (keyof MapilioViewerElement & keyof ViewerOptions)[] = [
  'provider',
  'strings',
  'poseCorrections',
  'contributorName',
  'describe',
  'transformRequest',
  'onReport',
  'onBlurRequest',
  'onShare',
  'onLink',
  'shareUrl',
];

const IN_URL: Record<string, keyof ViewerOptions> = {
  image: 'image',
  sequence: 'target',
  position: 'target',
  lnglat: 'target',
  radius: 'target',
  bearing: 'view',
  pitch: 'view',
  fov: 'view',
  start: 'start',
  ui: 'ui',
  controls: 'controls',
  theme: 'theme',
  lang: 'locale',
  units: 'units',
  gesture: 'gesture',
  quality: 'quality',
  transition: 'transition',
  linkmarkers: 'linkMarkers',
  photofit: 'photoFit',
  autoplay: 'autoplay',
  speed: 'speed',
  clicktogo: 'clickToGo',
  timetravel: 'timeTravel',
  keyboard: 'keyboard',
};

const UPDATABLE: Record<Exclude<keyof ViewerUpdatableOptions, 'lang'>, true> = {
  provider: true,
  ui: true,
  controls: true,
  theme: true,
  locale: true,
  strings: true,
  units: true,
  linkMarkers: true,
  photoFit: true,
  clickToGo: true,
  restPitch: true,
  transition: true,
  quality: true,
  prefetch: true,
  timeTravel: true,
  autoplay: true,
  speed: true,
  poseCorrections: true,
  contributorName: true,
  describe: true,
  onReport: true,
  onBlurRequest: true,
  onShare: true,
  onLink: true,
  shareUrl: true,
  minFov: true,
  maxScale: true,
  maxFov: true,
  maxPixelRatio: true,
  memoryBudget: true,
  gesture: true,
  wheel: true,
  doubleClickZoom: true,
  inertia: true,
  keyboard: true,
  reducedMotion: true,
  label: true,
  transformRequest: true,
};

const INITIAL: Record<Exclude<keyof ViewerOptions, keyof ViewerUpdatableOptions | 'container' | 'host'>, true> = {
  image: true,
  target: true,
  view: true,
  start: true,
  deviceClass: true,
  powerPreference: true,
};

const byProperty = (name: string): OptionName => OPTIONS.find((option) => option.property === name)!;

const read = (name: string, text: string): unknown => readOption(byProperty(name), text);

test('attributes and properties are those of the element', () => {
  const listed = OPTIONS.filter((option) => option.attribute).map(({ attribute, property, option }) => [attribute, property, option]);
  assert.deepEqual(listed.sort(), [...ON_ELEMENT].sort());
  assert.deepEqual(
    OPTIONS.filter((option) => option.property && !option.attribute).map((option) => option.property),
    PROPERTY_ONLY,
  );
});

test('parameters are those of the URL', () => {
  const listed = OPTIONS.filter((option) => option.param).map(({ param, option }) => [param, option]);
  assert.deepEqual(Object.fromEntries(listed), IN_URL);
  assert.equal(listed.length, Object.keys(IN_URL).length);
  assert.deepEqual(
    OPTIONS.filter((option) => option.alias).map(({ param, attribute, alias }) => [param, attribute, alias]),
    [['lang', 'lang', 'locale']],
  );
  assert.deepEqual(
    OPTIONS.filter((option) => option.paramAlias).map(({ param, paramAlias }) => [param, paramAlias]),
    [['bearing', 'heading']],
  );
});

test('every option of the viewer is listed, and whether it can change later', () => {
  const names = (fixed: boolean): string[] => [...new Set(OPTIONS.filter((option) => Boolean(option.fixed) === fixed).map(({ option }) => option))];
  assert.deepEqual(names(false).sort(), Object.keys(UPDATABLE).sort());
  assert.deepEqual(names(true).sort(), Object.keys(INITIAL).sort());
});

test('enumerations take their values only', () => {
  const values: Record<string, readonly (string | number)[]> = {
    start: ['auto', 'eager', 'poster'],
    ui: ['full', 'minimal', 'none'],
    theme: ['auto', 'light', 'dark'],
    units: ['metric', 'imperial'],
    gesture: ['auto', 'greedy', 'cooperative'],
    quality: ['auto', 'high', 'low'],
    transition: ['auto', 'fade', 'cut'],
    linkMarkers: ['road', 'pad', 'none'],
    photoFit: ['auto', 'contain', 'cover'],
    deviceClass: ['auto', 'low', 'mid', 'high'],
    speed: [1, 2, 4],
  };
  for (const [name, expected] of Object.entries(values)) {
    assert.deepEqual(byProperty(name).values, expected);
    for (const value of expected) assert.equal(read(name, ` ${String(value).toUpperCase()} `), value);
    for (const text of ['', 'other', '3', 'constructor']) assert.equal(read(name, text), undefined);
  }
});

test('booleans', () => {
  for (const text of ['', '1', 'true', 'TRUE']) assert.equal(read('wheel', text), true);
  for (const text of ['0', 'false', ' 0 ']) assert.equal(read('wheel', text), false);
  for (const text of ['no', '2', 'auto']) assert.equal(read('wheel', text), undefined);
  assert.equal(read('reducedMotion', 'auto'), 'auto');
  assert.equal(read('reducedMotion', 'true'), true);
});

test('a press on the picture is switched on, off, or limited to the ground', () => {
  for (const text of ['', '1', 'true']) assert.equal(read('clickToGo', text), true);
  for (const text of ['0', 'False']) assert.equal(read('clickToGo', text), false);
  assert.equal(read('clickToGo', ' Ground '), 'ground');
  for (const text of ['sky', 'auto', '2']) assert.equal(read('clickToGo', text), undefined);
});

test('numbers', () => {
  assert.equal(read('minFov', '12.5'), 12.5);
  for (const text of ['', ' ', 'wide', '1,5', 'NaN', 'Infinity', '12px']) assert.equal(read('minFov', text), undefined);
  assert.equal(read('pitch', '-120'), -90);
  assert.equal(read('fov', '900'), 320);
  assert.equal(read('fov', '0'), 1);
  assert.equal(read('restPitch', 'auto'), 'auto');
  assert.equal(read('restPitch', '95'), 90);
  assert.equal(read('bearing', '-90'), 270);
  assert.equal(read('bearing', '360'), 0);
  assert.equal(read('bearing', '123.4'), 123.4);
  assert.equal(read('position', '0'), 0);
  for (const text of ['-1', '1.5', '1e3', '9'.repeat(20)]) assert.equal(read('position', text), undefined);
});

test('numbers are decimal', () => {
  for (const text of ['0x5A', '0b11', '0o7', 'Infinity', '1e999', '1_000', '1.2.3', '.', '-', 'e5', '']) {
    assert.equal(read('bearing', text), undefined, text);
  }
  assert.equal(read('bearing', ' +90.5 '), 90.5);
  assert.equal(read('pitch', '-.5'), -0.5);
  assert.equal(readLngLat('0x1C,0x29'), undefined);
  assert.deepEqual(readLngLat('1e-7,-2.5e-7'), [1e-7, -2.5e-7]);
});

test('texts', () => {
  assert.equal(read('image', ' 100042 '), '100042');
  assert.equal(read('image', '  '), undefined);
  assert.equal(read('label', 'Old town '), 'Old town ');
  assert.equal(read('lang', 'pt_BR'), 'pt-BR');
  for (const text of ['', 'x', 'en us', '../en', 'en-']) assert.equal(read('lang', text), undefined);
  assert.equal(read('strings', '{}'), undefined);
});

test('controls', () => {
  assert.deepEqual(read('controls', 'compass zoom  -share'), { compass: true, zoom: true, share: false });
  assert.deepEqual(read('controls', '-dateRail,HELP, nothing'), { dateRail: false, help: true });
  assert.deepEqual(read('controls', '-date-rail zoom'), { dateRail: false, zoom: true });
  assert.deepEqual(read('controls', 'date-rail'), { dateRail: true });
  assert.equal(read('controls', ''), undefined);
  assert.equal(read('controls', 'constructor'), undefined);
});

test('coordinates', () => {
  assert.deepEqual(readLngLat('10.5, 20.25'), [10.5, 20.25]);
  assert.deepEqual(readLngLat('20.25,10.5', true), [10.5, 20.25]);
  assert.deepEqual(readLngLat('190,20'), [-170, 20]);
  assert.deepEqual(readLngLat('180,-90'), [180, -90]);
  for (const text of ['', ',', '10', '10,', '10,20,30', '10,91', 'a,b', '10;20']) assert.equal(readLngLat(text), undefined, text);
});

test('what is written reads back', () => {
  const cases: [name: string, value: unknown, text: string | undefined][] = [
    ['bearing', 359.96, '0'],
    ['bearing', -0.04, '0'],
    ['bearing', -90.26, '269.7'],
    ['bearing', 123.449, '123.4'],
    ['bearing', NaN, undefined],
    ['pitch', -12.34, '-12.3'],
    ['pitch', 100, '90'],
    ['autoplay', true, '1'],
    ['autoplay', false, '0'],
    ['speed', 2, '2'],
    ['theme', 'dark', 'dark'],
    ['clickToGo', 'ground', 'ground'],
    ['clickToGo', true, '1'],
    ['controls', { zoom: true, dateRail: false, help: undefined }, 'zoom,-dateRail'],
    ['controls', {}, ''],
    ['controls', undefined, ''],
    ['keyboard', { next: ['n'] }, undefined],
    ['image', 100042, '100042'],
    ['image', null, undefined],
    ['label', undefined, undefined],
  ];
  for (const [name, value, text] of cases) assert.equal(writeOption(byProperty(name), value), text, `${name} ${String(value)}`);
});
