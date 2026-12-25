// The default interface. It is built once, with every part a viewer can have, and sync() decides after each event
// what shows and what it says. So an option that changes takes neither the focus nor an open list away.

import { startTimeout } from '../shared/abort.ts';
import { signedDiff } from '../shared/angles.ts';
import { adoptStyles, CALM, isCalm, matchesMedia, watchMedia, windowOf } from '../shared/env.ts';
import type { TextKey, TextValues } from '../shared/i18n.ts';
import type { Alternates, ControlName, KeyAction, PlaybackSpeed, QualityState, ViewerApi, ViewerError, ViewerEventMap, ViewerOptions, ViewerUpdatableOptions, ViewState, ViewTarget } from '../types/index.ts';
import { buttonsIn, maker, put, roam, show, write } from './dom.ts';
import { createLists, createTips } from './float.ts';
import type { UiHost } from './internal.ts';
import { createKeyDialog, keyText } from './keys.ts';
import { arrange, atEdge, LAYOUT } from './layout.ts';
import type { Frame } from './layout.ts';
import { createMarking } from './mark.ts';
import { createParts } from './parts.ts';
import type { Part } from './parts.ts';
import { STYLE } from './style.ts';

/** Degrees that a press of a button turns or tilts. */
const TURN = 15;
/** Ms before a photo that is on its way is worth a sign, and before a press that led nowhere is worth a word. */
const LOADING = 400;
const NOWHERE = 300;

const QUERIES = { coarse: '(pointer: coarse)', dark: '(prefers-color-scheme: dark)', calm: CALM };

/** The luminance of a colour, from 0 to 1. */
const light = (colour: number[]): number => colour.reduce((sum, c, i) => sum + [0.2126, 0.7152, 0.0722][i]! * ((c / 255 + 0.055) / 1.055) ** 2.4, 0);

/** Builds the default interface into a shadow root, from the public API of the viewer and what `host` adds to it. */
export function mountUi(
  viewer: ViewerApi,
  root: ShadowRoot,
  given: ViewerOptions,
  host: UiHost,
): { update(options: ViewerUpdatableOptions): void; restyle(): void; forgive(): void; destroy(): void } {
  const win = windowOf(viewer.element)!;
  const stage = root.querySelector('[part="stage"]')!;
  const make = maker(win.document);
  const parts = createParts(make, () => texts);
  const { button, group } = parts;
  const options: ViewerOptions = { ...given };
  const endings = [adoptStyles(win, root, STYLE + LAYOUT)];

  let texts = host.texts();
  let can = viewer.getCapabilities();
  let state = viewer.getState();
  let playback = viewer.getPlayback();
  let quality = viewer.getQuality();
  let frame!: Frame;
  let days: Alternates | null = null;
  let hasPrev = false;
  let hasNext = false;
  let canPlay = false;
  /** `ready` is over, and the first move has begun if there is one. */
  let isReady = false;
  let isMoving = false;
  let isWaiting = host.waiting();
  /** When the wait for a photo began, and when it was called off. A move that follows at once goes on with it. */
  let since = 0;
  let left = -1000;
  let failure: ViewerError | null = null;
  let objects: ReturnType<UiHost['createDetections']> | null = null;
  /** The place that the slider asks for, until the viewer is there. */
  let wanted: string | null = null;

  const say = (key: TextKey, values?: TextValues): string => texts.text(key, values);
  const isEmpty = (): boolean => isReady && !isMoving && !failure && !state.imageId;
  /** There is a photo, or one is on its way. */
  const isLive = (): boolean => !host.waiting() && !isEmpty();
  const wants = (name: ControlName): boolean => isLive() && (options.controls?.[name] ?? (options.ui === 'minimal' ? name === 'step' : name !== 'scrubber'));
  /** For controls that a plain picture has no use for. */
  const wantsView = (name: ControlName): boolean => can.webgl2 && wants(name);
  const canMark = (): boolean => can.blur && wants('blur');
  const opensLinks = (): boolean => can.popups || !!options.onLink;
  /** What goes wrong with a move is told by an event. */
  const quietly = (task: Promise<unknown>): void => void task.catch(() => {});

  /** Whoever presses a button and is refused gets to know it. */
  const openly = (task: Promise<unknown>): void =>
    void task.then(
      (done) => done === false && tell(say('Error.Unsupported')),
      (error) => tell(host.errorText(error) ?? ''),
    );

  // ---- Controls ----

  const list = (part: string, trigger: HTMLElement, ...children: Node[]): HTMLElement => {
    put(trigger, 'aria-haspopup', 'dialog');
    put(trigger, 'aria-expanded', 'false');
    const element = make('div', { class: 'pop', part, role: 'dialog', hidden: '' }, ...children);
    roam(element, /^(Arrow(Up|Down)|Home|End)$/, true);
    return element;
  };

  /** What the last press of a button turns to, while it does. */
  let aim: ViewTarget | null = null;
  const turn = (name: string, label: TextKey, angle: number, right: number, up: number): Part =>
    button('c', name, {
      icon: 'arrow',
      turn: angle,
      label,
      run() {
        const { bearing, pitch } = { ...viewer.getView(), ...aim };
        const mine = (aim = { bearing: bearing + right * TURN, pitch: pitch + up * TURN });
        const end = (): void => void (aim === mine && (aim = null));
        viewer.setView(mine, { duration: 200 }).then(end, end);
      },
    });

  const zoom = (isEdge: boolean): Part =>
    group(
      { label: 'Control.Zoom', icon: isEdge ? undefined : 'zoom', shown: () => wantsView('zoom') && atEdge.zoom(frame) === isEdge },
      button('c', 'zoom-in', { icon: 'plus', label: 'Action.ZoomIn', run: () => viewer.zoomIn() }),
      button('c', 'zoom-out', { icon: 'minus', label: 'Action.ZoomOut', run: () => viewer.zoomOut() }),
    );

  const fullscreen = (isEdge: boolean): Part =>
    button(isEdge ? 'c' : 'item', 'fullscreen', {
      icon: () => (state.fullscreen ? 'unfull' : 'full'),
      label: () => (state.fullscreen ? 'Control.ExitFullscreen' : 'Control.Fullscreen'),
      shown: () => wants('fullscreen') && can.fullscreen !== 'none' && atEdge.fullscreen(frame) === isEdge,
      run() {
        lists.close();
        openly(viewer.setFullscreen(!state.fullscreen));
      },
    });

  const hd = button('c', 'hd', {
    icon: () => (quality.hd ? 'hd' : 'sd'),
    label: 'Control.Hd',
    shown: () => wantsView('quality') && atEdge.quality(frame),
    on: () => quality.hd,
    run: () => viewer.setOptions({ quality: quality.hd ? 'low' : 'high' }),
  });

  const step = (name: 'prev' | 'next', label: TextKey, has: () => boolean): Part =>
    button('c', name, { icon: name, label, shown: () => wants('step'), off: () => !has(), run: () => quietly(host.step(name, {}, 'control')) });

  const isPlaying = (): boolean => playback.state === 'playing';
  const play = button('c', 'play', {
    icon: () => (isPlaying() ? 'pause' : 'play'),
    label: () => (isPlaying() ? 'Control.Pause' : 'Control.Play'),
    key: 'togglePlay',
    // What moves by itself can be stopped.
    shown: () => wants('play') || (isPlaying() && options.controls?.play !== false),
    off: () => !isPlaying() && !canPlay,
    run: () => (isPlaying() ? viewer.pause() : viewer.play()),
  });
  const sequence = group({ label: 'Control.Sequence' }, step('prev', 'Action.Prev', () => hasPrev), play, step('next', 'Action.Next', () => hasNext));

  const compass = button('c', 'compass', {
    icon: 'needle',
    label: 'Control.North',
    shown: () => wantsView('compass') && viewer.getImage()?.pose.tier !== 'none',
    // A flat photo is seen from one side.
    off: () => viewer.getView().flat,
    run: () => void viewer.setView({ bearing: 0 }, { duration: 300 }),
  });
  const needle = compass.element.querySelector<SVGElement>('.needle')!;

  // ---- The slider ----

  const slider = make('input', { type: 'range', min: '1', part: 'scrubber' });
  const count = make('span', { class: 'count' });
  const range = make('div', { class: 'range' }, slider, count);
  const syncRange = (): void => {
    const { position, count: total } = state;
    if (!show(range, wants('scrubber') && frame.width >= 480 && position !== null && !!total)) return;
    slider.max = String(total);
    slider.value = wanted ?? String(position! + 1);
    const place = { position: +slider.value, count: total! };
    put(slider, 'aria-label', say('Control.Scrubber'));
    put(slider, 'aria-valuetext', say('Photo.Position', place));
    write(count, `${texts.number(place.position)} / ${texts.number(total!)}`);
  };
  slider.addEventListener('input', () => {
    wanted = slider.value;
    syncRange();
  });
  slider.addEventListener('change', async () => {
    const mine = (wanted = slider.value);
    try {
      const target = (await viewer.getSequence())?.frames[+mine - 1];
      if (target && wanted === mine) await host.moveTo(target.id, {}, 'control');
    } catch {}
    if (wanted === mine) wanted = null;
    syncRange();
  });

  // ---- The card and the days ----

  const credits = make('div');
  const attribution = make('div', { class: 'credits', part: 'attribution' }, credits);
  const dates = button('dates', 'rail-button', {
    icon: 'clock',
    label: 'Control.Dates',
    shown: () => wants('dateRail') && !!days && days.days.some(({ date }) => date !== days!.current),
    run: () => lists.toggle(rail, dates.element, card),
  });
  const rail = list('rail', dates.element);
  const card = make('div', { class: 'info' }, attribution, dates.element);

  /** Fills an element again when what it is made from has changed. */
  const filled = (element: Element, source: () => unknown, fill: () => Node[]): (() => void) => {
    let former = '';
    return () => {
      const next = JSON.stringify([texts.lang, source()]);
      if (next === former) return;
      former = next;
      element.textContent = '';
      element.append(...fill());
    };
  };

  const syncCredits = filled(
    credits,
    () => [host.attribution().parts, opensLinks()],
    () =>
      host.attribution().parts.map(({ kind, text, url }) => {
        if (!url || !opensLinks()) return make('span', {}, text);
        const link = make('a', { href: url, target: '_blank', rel: 'noopener', 'aria-label': `${text}, ${say('Hint.NewTab')}` }, text);
        link.addEventListener('click', (event) => {
          event.preventDefault();
          host.open({ url, kind: kind === 'license' ? kind : 'attribution' });
        });
        return make('span', {}, link);
      }),
  );

  const fillRail = filled(
    rail,
    () => days,
    () => {
      const { days: found, current } = days!;
      const ids = new Map(found.map(({ date, imageId }) => [date, imageId]));
      if (current && !ids.has(current)) ids.set(current, '');
      return [...ids].sort().reverse().map(([date, id]) => {
        const item = make('button', { type: 'button', class: 'item', part: 'button rail-item' }, make.icon('check'), make('span', { class: 't' }, texts.date(date)));
        if (date === current) put(item, 'aria-current', 'date');
        item.addEventListener('click', () => {
          lists.close();
          if (date !== current) quietly(host.moveTo(id, { keepView: true }, 'timetravel'));
        });
        return item;
      });
    },
  );
  const syncRail = (): void => {
    if (!dates.sync() || lists.open !== rail) return;
    const hadFocus = rail.contains(root.activeElement);
    fillRail();
    if (hadFocus && !rail.contains(root.activeElement)) rail.querySelector<HTMLElement>('[aria-current]')?.focus();
  };

  // ---- What is needed now and then ----

  const showObjects = (shown: boolean): void => {
    if (shown === !!objects) return;
    if (objects) viewer.removeOverlay(objects);
    objects = shown ? viewer.addOverlay(host.createDetections()) : null;
  };

  const entries: Part[] = [
    // First, because small frames cut the list off.
    fullscreen(false),
    group(
      { label: 'Control.Look', icon: 'move', shown: () => wantsView('look') },
      turn('turn-left', 'Action.RotateLeft', 0, -1, 0),
      turn('turn-right', 'Action.RotateRight', 180, 1, 0),
      turn('tilt-up', 'Action.TiltUp', 90, 0, 1),
      turn('tilt-down', 'Action.TiltDown', 270, 0, -1),
    ),
    zoom(false),
    button('item', 'detections', {
      icon: 'objects',
      label: 'Control.Detections',
      shown: () => wants('detections') && can.detections,
      on: () => !!objects,
      run() {
        showObjects(!objects);
        sync();
      },
    }),
    group(
      { label: 'Control.Speed', icon: 'speed', shown: () => wants('play') },
      // A text of its own: the key is not in the tables.
      ...([1, 2, 4] as PlaybackSpeed[]).map((speed) => button('c', 'speed', { label: `${speed}×` as TextKey, on: () => playback.speed === speed, run: () => viewer.setOptions({ speed }) })),
    ),
    group(
      { label: 'Control.Quality', icon: 'hd', shown: () => wantsView('quality') },
      // Two of them are written the same in every language.
      ...([['auto', 'Quality.Auto'], ['high', 'HD'], ['low', 'SD']] as [QualityState['quality'], string][]).map(([value, label]) =>
        button('c', 'quality', { label: label as TextKey, on: () => quality.quality === value, run: () => viewer.setOptions({ quality: value }) }),
      ),
    ),
    button('item', 'motion', {
      icon: 'device',
      label: 'Control.Motion',
      shown: () => wantsView('motion') && can.motion !== 'unavailable',
      on: () => state.motion,
      run: () => openly(viewer.setMotion(!state.motion)),
    }),
    button('item', 'share', {
      icon: 'share',
      label: () => (can.share === 'native' ? 'Control.Share' : 'Control.CopyLink'),
      shown: () => wants('share') && can.share !== 'none',
      run() {
        lists.close();
        openly(viewer.share());
      },
    }),
    button('item', 'report', {
      icon: 'flag',
      label: 'Control.Report',
      shown: () => wants('report') && can.report && !!state.imageId && (opensLinks() || !!options.onReport),
      run() {
        lists.close();
        host.report();
      },
    }),
    button('item', 'blur', {
      icon: 'blur',
      label: 'Control.Blur',
      shown: () => canMark() && !!state.imageId,
      run() {
        lists.close();
        marking.open();
      },
    }),
    button('item', 'help', {
      icon: 'keys',
      label: 'Action.Help',
      shown: () => wants('help') && !frame.touch && Object.values(viewer.getKeyMap()).some(Boolean),
      run() {
        lists.close();
        help();
      },
    }),
  ];
  let hasEntries = false;
  const more = button('c', 'more', { icon: 'dots', label: 'Control.More', shown: () => hasEntries, run: () => lists.toggle(menu, more.element) });
  const menu = list('controls', more.element, ...entries.map(({ element }) => element));

  // ---- Messages ----

  const load = make('div', { class: 'load', role: 'progressbar', hidden: '' });
  const line = make('div', { class: 'line', part: 'status' });
  const note = make('div', { class: 'note', part: 'hint', hidden: '' });
  const words = make('p');
  const retry = button('b first', 'retry', { label: 'Control.Retry', run: () => host.retry() });
  const dismiss = button('b', 'close', { label: 'Control.Close', shown: () => !!state.imageId, run: () => void forgive() });
  const answers = make('div', { class: 'buttons' }, retry.element, dismiss.element);
  const message = make('div', { class: 'msg', part: 'status' }, words, answers);
  const start = button('b first', 'start', {
    icon: 'play',
    label: 'Viewer.Start',
    shown: () => host.waiting(),
    run: () => viewer.start(),
  });
  const done = button('c', 'close', { icon: 'close', label: 'Control.Close', run: () => void keys.close() });
  const keys = createKeyDialog(make, done.element);
  const help = (): void => keys.open(texts, viewer.getKeyMap());

  /** Something that happens some time after the last call. */
  const later = (ms: number, run: () => void): ReturnType<typeof startTimeout> => {
    const timeout = startTimeout(ms, run, win);
    timeout.stop();
    endings.push(timeout.stop);
    return timeout;
  };
  const loading = later(LOADING, () => show(load, !isWaiting));
  const noted = later(0, () => show(note, false));
  const nowhere = later(NOWHERE, () => tell(say('Go.None')));

  /** A few words that go away by themselves. Whoever cannot see them hears them from the viewer. */
  const tell = (text: string): void => {
    write(note, text);
    show(note, !!text);
    noted.restart(1500 + 40 * text.length);
  };
  /** Takes a message about a failure away, if there is a photo behind it. */
  const forgive = (): boolean => {
    if (!failure || !state.imageId) return false;
    failure = null;
    sync();
    return true;
  };

  // ---- Marking ----

  const marking = createMarking({
    viewer,
    host,
    stage,
    make,
    parts,
    isWanted: canMark,
    isTouch: () => frame.touch,
    isSmall: () => frame.size === 'small',
    tell,
    changed(isOpen) {
      for (const element of [box, stage]) put(element, 'data-mark', isOpen ? '' : null);
    },
  });

  // ---- Putting it together ----

  const pill = zoom(true);
  const full = fullscreen(true);
  const layout = arrange(make, {
    card: [card, rail],
    quality: [hd.element],
    more: [more.element, menu],
    fullscreen: [full.element],
    sequence: [sequence.element],
    scrubber: [range],
    compass: [compass.element],
    zoom: [pill.element],
    note: [note],
    line: [line],
  });
  const box = make('div', { class: 'ui', part: 'root', role: 'region' }, load, ...layout.rows, ...marking.elements, message, start.element, keys.element);
  // Beside the picture, wherever it is: a full screen of its own may hold both.
  stage.parentNode!.append(box);
  const lists = createLists(win, box, stage, () => sync());
  const tips = createTips(win, make, box, ({ dataset: { key } }) => {
    const names = key && viewer.getKeyMap()[key as KeyAction];
    return names && names[0] ? keyText(texts, names[0]) : '';
  });
  const zooms = [...box.querySelectorAll('.zoom-in, .zoom-out')];

  /** All that is done while the picture moves. Nothing here causes layout. */
  const look = ({ bearing, fov, minFov, maxFov }: ViewState): void => {
    needle.style.transform = `rotate(${Math.round(-signedDiff(0, bearing) * 2) / 2}deg)`;
    for (const element of zooms) put(element, 'aria-disabled', String(element.matches('.zoom-in') ? fov <= minFov + 0.05 : fov >= maxFov - 0.05));
    marking.look();
  };

  /** Adapts the accent, which may be any colour of the host, to what lies behind marks and to the words on it. */
  const tint = (): void => {
    const colour = win.getComputedStyle(box).caretColor;
    // Others are taken as they are.
    if (!/^rgb/.test(colour)) return;
    const isDark = box.dataset.theme === 'dark';
    const given = colour.match(/[\d.]+/g)!.slice(0, 3).map(Number);
    let marks = given;
    while (isDark ? marks === given || light(marks) < 0.15 : light(marks) > 0.3) marks = marks.map((c) => 0.7 * c + (isDark ? 76.5 : 0));
    box.style.setProperty('--accent', marks === given ? '' : `rgb(${marks})`);
    box.style.setProperty('--on-accent', light(given) > 0.183 ? '#000' : '#fff');
  };

  /** The size class, the kind of pointer, the theme and the direction of writing. */
  const fit = (width: number, height: number): void => {
    const touch = matchesMedia(win, QUERIES.coarse);
    const { theme = 'auto' } = options;
    frame = { size: width <= 400 && height <= 320 ? 'small' : width < 600 ? 'compact' : 'full', touch, width, height };
    put(box, 'data-theme', theme === 'auto' ? (matchesMedia(win, QUERIES.dark) ? 'dark' : 'light') : theme);
    put(box, 'data-calm', isCalm(win, options) ? '' : null);
    put(box, 'dir', win.getComputedStyle(viewer.element).direction || null);
    for (const element of [box, stage]) {
      put(element, 'data-size', frame.size);
      put(element, 'data-touch', touch ? '' : null);
    }
    tint();
    // The stage reads the place of its arrows from the style sheet.
    viewer.refreshTheme();
    sync();
    lists.settle();
  };
  const measure = (): void => host.setRoom(layout.room(frame, stage.getBoundingClientRect()));
  const refit = (): void => {
    fit(frame.width, frame.height);
    // Another direction of writing swaps the corners, whose sizes stay.
    measure();
  };

  const sync = (): void => {
    if (isOver) return;
    // A poster waits for the visitor, not for the photo.
    if (isWaiting && !host.waiting() && isMoving) loading.restart();
    isWaiting = host.waiting();
    // Asked first: what is hidden may lose the focus at once.
    const focused = root.activeElement;
    texts = host.texts();
    can = viewer.getCapabilities();
    state = viewer.getState();
    quality = viewer.getQuality();
    // While they are on their way the buttons stay as they are.
    const links = viewer.getLinks();
    if (links) {
      [hasPrev, hasNext] = ['prev', 'next'].map((kind) => links.some((link) => link.kind === kind)) as [boolean, boolean];
      canPlay = host.canPlay();
    }
    days = viewer.getAlternates() ?? (options.timeTravel === false || !state.imageId ? null : days);
    if (!wants('detections') || !can.detections) showObjects(false);

    const text = failure ? host.errorText(failure) : isEmpty() ? say('Status.Empty') : '';
    write(words, text ?? '');
    show(message, !!text);
    show(answers, !!failure);
    write(line, say('Status.Static'));
    show(line, isLive() && isReady && !can.webgl2);

    hasEntries = entries.map((entry) => entry.sync()).includes(true);
    for (const part of [hd, more, full, sequence, compass, pill, retry, dismiss, start, done]) part.sync();
    syncCredits();
    syncRail();
    show(card, !!credits.firstChild || !dates.element.hidden);
    syncRange();
    look(viewer.getView());
    marking.sync();
    for (const [element, key] of [[box, 'Viewer.Controls'], [menu, 'Control.More'], [rail, 'Control.Rail'], [load, 'Status.Loading']] as const) put(element, 'aria-label', say(key));
    put(box, 'lang', texts.lang);
    put(box, 'data-empty', isEmpty() ? '' : null);
    if (box.hasAttribute('data-full') !== state.fullscreen) {
      for (const element of [box, stage]) put(element, 'data-full', state.fullscreen ? '' : null);
      // The size may stay, but the arrows have to keep clear of other edges.
      viewer.refreshTheme();
    }

    // Nothing that is gone keeps a list open or the focus, which goes to the next best place.
    if (lists.open && !buttonsIn(lists.open.parentElement!).some((trigger) => trigger.getAttribute('aria-expanded') === 'true')) lists.close();
    if (focused?.closest('[hidden]') && box.contains(focused) && [null, focused].includes(root.activeElement)) ((lists.open && buttonsIn(lists.open)[0]) || viewer).focus();
  };

  // ---- Events ----

  const on = <K extends keyof ViewerEventMap>(type: K, run: (event: ViewerEventMap[K]) => void): void => void endings.push(viewer.on(type, run));
  for (const type of ['image', 'links', 'alternates', 'sequence', 'fullscreen', 'motion', 'quality', 'renderer'] as const) on(type, () => sync());
  on('view', (event) => {
    nowhere.stop();
    look(event);
  });
  on('ready', () => {
    // The first move begins right after this event.
    void Promise.resolve().then(() => {
      isReady = true;
      sync();
    });
  });
  on('playback', (event) => {
    playback = event;
    sync();
  });
  on('navigate', ({ phase, error }) => {
    const now = win.performance.now();
    isMoving = phase === 'start';
    nowhere.stop();
    if (isMoving) {
      failure = null;
      if (now - left > 50) since = now;
      loading.restart(Math.max(0, since + LOADING - now));
    } else {
      loading.stop();
      show(load, false);
      if (error?.code === 'superseded') left = now;
      else if (error && host.errorText(error)) failure = error;
    }
    sync();
  });
  on('sceneclick', ({ targetImageId, pitch }) => {
    const { clickToGo = true } = options;
    // Not at once: the press may be the first of two, which zoom.
    if (targetImageId === null && (clickToGo === true || (clickToGo && host.onGround(pitch)))) nowhere.restart();
    else nowhere.stop();
  });
  on('gesturehint', ({ kind }) => tell(kind === 'touch' ? say('Hint.Touch') : say('Hint.Wheel', { key: /Mac/.test(win.navigator.platform) ? '⌘' : say('Key.Control') })));
  on('resize', ({ width, height }) => fit(width, height));
  endings.push(
    host.onChange(() => sync()),
    host.onNote(tell),
    viewer.core.on('keyaction', ({ action, originalEvent }) => {
      const tilt = Number(action === 'stepForward') - Number(action === 'stepBack');
      if (action === 'escape' ? !escape() : !marking.isOpen && !(action === 'help' && wants('help'))) return;
      // What would lead to another photo turns the view there, or does nothing.
      if (marking.isOpen) void viewer.setView({ pitch: viewer.getView().pitch + tilt * TURN }, { duration: 200 });
      else if (action === 'help') help();
      originalEvent.preventDefault();
    }),
    ...Object.values(QUERIES).map((query) => watchMedia(win, query, refit)),
  );
  /** Closes what lies on top. */
  const escape = (): boolean => keys.close() || lists.close() || tips.hide() || marking.close() || forgive();

  // The keys of the picture go on working after a press on a button beside it.
  const picture = stage.querySelector<HTMLElement>('[role="region"]')!;
  /** Something happened to a button while no list was open. */
  const isBeside = ({ target }: Event): boolean => !lists.open && keys.element.hidden && box.contains((target as Element).closest('button, .mark'));
  const offer = (event: KeyboardEvent): boolean => {
    const { key, shiftKey, altKey, ctrlKey, metaKey, repeat } = event;
    if (event.defaultPrevented || !isBeside(event) || /^(Enter| |Tab)$/.test(key)) return false;
    return !picture.dispatchEvent(new win.KeyboardEvent('keydown', { key, shiftKey, altKey, ctrlKey, metaKey, repeat, cancelable: true }));
  };
  /** Else a key would do something in the page as well. */
  const keep = (event: Event): void => {
    event.preventDefault();
    event.stopPropagation();
  };
  /** The button with the focus was pressed, so it has no ring. Then the arrow keys do not lead through its group. */
  let isPressed = false;
  let isMouse = false;
  const setRing = (ring: string): void => void Object.assign(picture.style, { outline: ring, boxShadow: ring });
  box.addEventListener('keydown', (event) => isPressed && offer(event) && keep(event), true);
  box.addEventListener('keydown', (event) => ((event.key === 'Escape' && escape()) || (!isPressed && offer(event))) && keep(event));
  box.addEventListener('focusin', () => (isPressed = false));
  box.addEventListener('pointerdown', ({ pointerType }) => (isMouse = pointerType === 'mouse'));
  box.addEventListener('click', (event) => {
    // A box that a press has added takes the keys itself.
    isPressed = event.detail > 0 && !root.activeElement?.matches('.mark');
    if (!isPressed || !isMouse || root.activeElement || !isBeside(event)) return;
    // Safari does not give the focus to a button that is pressed. Nobody has asked for a ring then.
    setRing('none');
    picture.addEventListener('blur', () => setRing(''), { once: true });
    picture.focus({ preventScroll: true });
  });

  let isOver = false;
  fit(viewer.element.clientWidth, viewer.element.clientHeight);
  if (win.ResizeObserver) {
    const watch = new win.ResizeObserver(measure);
    for (const element of [box, ...layout.corners]) watch.observe(element, { box: 'border-box' });
    endings.push(() => watch.disconnect());
  }

  return {
    update(changed) {
      Object.assign(options, changed);
      if ('provider' in changed) days = null;
      refit();
      if (!keys.element.hidden) help();
    },
    restyle: tint,
    forgive,
    destroy() {
      showObjects(false);
      lists.close();
      marking.close();
      isOver = true;
      tips.destroy();
      for (const end of endings) end();
      const hadFocus = box.contains(root.activeElement);
      box.remove();
      for (const name of ['data-size', 'data-touch', 'data-full', 'data-mark']) stage.removeAttribute(name);
      host.setRoom(null);
      viewer.refreshTheme();
      if (hadFocus) viewer.focus();
    },
  };
}
