// What a page may expect of any viewer, as scripts that write down what they see. The default viewer and the mock have
// to write the same.

import { sequence } from '../../fixtures/town.ts';
import type { ImageryProvider, NavigateEvent, Viewer, ViewerError, ViewerEventMap, ViewerOptions } from '../../../src/types/index.ts';

export interface Bench {
  /** The default provider knows the whole town. */
  open(options?: ViewerOptions): Viewer;
  part(name: 'main-east' | 'lane'): ImageryProvider;
  wait(ms: number): Promise<void>;
}

type Script = (bench: Bench) => Promise<unknown>;

const street = sequence('main-east');
const id = (i: number): string => String(street.points[i]!.id);
const round = (value: number): number => Math.round(value * 100) / 100 + 0;

/** Events whose place in the order is fixed. The others only have to come after their image. */
const ORDERED: readonly string[] = ['ready', 'navigate', 'load', 'image', 'playback', 'sceneclick', 'fullscreen', 'motion', 'error', 'destroy'];
const LATE: readonly string[] = ['links', 'alternates', 'sequence'];

class Story {
  readonly lines: string[] = [];
  readonly late: string[] = [];
  readonly viewer: Viewer;
  private _bench: Bench;

  constructor(bench: Bench, viewer: Viewer) {
    this._bench = bench;
    this.viewer = viewer;
    for (const type of [...ORDERED, ...LATE] as (keyof ViewerEventMap)[]) {
      viewer.on(type, (event) => (LATE.includes(type) ? this.late : this.lines).push(this._line(type, event)));
    }
  }

  private _line(type: string, event: unknown): string {
    const { phase, from, to, cause, error, image, previous, state, stage, imageId, code, active, mode, position } = event as NavigateEvent & Record<string, any>;
    const words: Record<string, unknown[]> = {
      navigate: [phase, from, to, cause, error?.code],
      image: [previous?.id ?? null, image?.id],
      load: [stage, imageId],
      playback: [state],
      links: [imageId],
      alternates: [imageId],
      sequence: [position],
      fullscreen: [active, mode],
      motion: [active],
      error: [code],
    };
    return [type, ...(words[type] ?? [])].filter((word) => word !== undefined).map(String).join(' ');
  }

  /** Waits until a line that begins like this is there, and takes everything out. */
  async take(...beginnings: string[]): Promise<string[]> {
    const has = (beginning: string): boolean => [...this.lines, ...this.late].some((line) => line.startsWith(beginning));
    for (let i = 0; !beginnings.every(has); i++) {
      if (i > 1000) throw new Error(`Still waiting for ${beginnings.join(', ')} after ${[...this.lines, ...this.late].join(' | ')}`);
      await this._bench.wait(10);
    }
    const lines = this.lines.splice(0);
    this.late.splice(0);
    return lines;
  }
}

async function opened(bench: Bench, options: ViewerOptions = {}): Promise<Story> {
  const record = new Story(bench, bench.open({ image: id(5), ...options }));
  await record.take(`load sharp ${id(5)}`, 'links', 'sequence');
  return record;
}

const outcome = (promise: Promise<unknown>): Promise<unknown> =>
  promise.then((value) => (value as { id?: string } | null)?.id ?? value ?? null, (error: ViewerError) => error.code);

export const SCRIPTS: Record<string, Script> = {
  async 'the first image'(bench) {
    const record = new Story(bench, bench.open({ image: Number(id(5)) }));
    const { viewer } = record;
    const before = [viewer.getImage(), viewer.getLinks(), viewer.getAlternates(), await viewer.getSequence(), await viewer.step('next'), viewer.getState().imageId];
    const lines = await record.take(`load sharp ${id(5)}`, 'links', 'alternates', 'sequence');
    const { sequence: place, pose } = viewer.getImage()!;
    const { bearing, pitch, fov } = viewer.getView();
    return { before, lines, place, along: round(bearing - pose.travelBearing!), pitch: round(pitch), fov, links: viewer.getLinks()!.length > 0 };
  },

  async 'moves by every kind of target'(bench) {
    const record = await opened(bench);
    const { viewer } = record;
    const seen: unknown[] = [];
    const go = async (run: Promise<unknown>): Promise<void> => {
      const reached = await outcome(run);
      seen.push([reached, await record.take(`load sharp ${reached}`, 'links')]);
    };
    await go(viewer.step('next'));
    await go(viewer.moveTo(id(9)));
    await go(viewer.moveTo({ sequenceId: street.id, position: 4 }));
    await go(viewer.moveTo({ sequenceId: street.id, legacyIndex: 3 }));
    await go(viewer.moveTo({ lngLat: [...street.points[12]!.lngLat], radius: 5, prefer: 'nearest' }));
    return seen;
  },

  async 'the image that is shown already'(bench) {
    const { viewer, lines } = await opened(bench);
    const reached = await outcome(viewer.moveTo(id(5)));
    return [reached, lines];
  },

  async 'the latest move wins'(bench) {
    const record = await opened(bench);
    const { viewer } = record;
    const control = new AbortController();
    const outcomes = [viewer.moveTo(id(10)), viewer.moveTo(id(11)), viewer.moveTo(id(12), { signal: control.signal })].map(outcome);
    control.abort();
    return [await Promise.all(outcomes), viewer.getImage()!.id, record.lines];
  },

  async 'targets that lead nowhere'(bench) {
    const record = await opened(bench);
    const { viewer } = record;
    const seen = [];
    for (const target of ['no-such-image', { lngLat: [0, 0] }, { sequenceId: street.id, position: 9999 }, '', {}, { lngLat: [1] }] as never[]) {
      seen.push([await outcome(viewer.moveTo(target)), record.lines.splice(0)]);
    }
    return [seen, viewer.getImage()!.id];
  },

  async 'the view'(bench) {
    const { viewer } = await opened(bench, { view: { bearing: 20, fov: 60 } });
    const look = (): number[] => {
      const { bearing, pitch, fov } = viewer.getView();
      return [bearing, pitch, fov].map(round);
    };
    const seen: unknown[] = [look()];
    await viewer.setView({ bearing: 370, pitch: -12, fov: 50 });
    seen.push(look());
    await viewer.moveTo(id(6));
    seen.push(look());
    await viewer.moveTo(id(7), { view: { bearing: 90 } });
    seen.push(look());
    seen.push(await outcome(viewer.lookAt([...street.points[20]!.lngLat])), look());
    seen.push(await outcome(viewer.lookAt([1] as never)), await outcome(viewer.setView({ fov: NaN })));
    await viewer.moveTo(id(8), { keepView: false });
    seen.push(look()[1], look()[2]);
    return seen;
  },

  async 'a view that is asked for before the first image'(bench) {
    const viewer = bench.open();
    const early = await outcome(viewer.lookAt([0, 0]));
    void viewer.setView({ bearing: 200 });
    viewer.zoomIn();
    await viewer.moveTo(id(5));
    const { bearing, pitch, fov } = viewer.getView();
    return [early, round(bearing), pitch > 0, round(fov)];
  },

  async 'playback'(bench) {
    const record = await opened(bench);
    const { viewer } = record;
    viewer.play({ speed: 4 });
    const first = (await record.take(`navigate end ${id(5)} ${id(6)}`)).filter((line) => !line.startsWith('load'));
    const playing = [viewer.getState().playing, viewer.getPlayback().speed];
    viewer.pause();
    await record.take('playback paused');
    viewer.play();
    void viewer.moveTo(id(30));
    const paused = (await record.take(`navigate end`)).filter((line) => /playback|end/.test(line)).map((line) => line.replace(/end \d+/, 'end'));
    return { first: [...new Set(first)], playing, paused, state: viewer.getPlayback().state };
  },

  async 'another provider'(bench) {
    const record = await opened(bench);
    const { viewer } = record;
    const move = outcome(viewer.moveTo(id(9)));
    viewer.setOptions({ provider: bench.part('main-east') });
    const kept = [await move, viewer.getImage()!.id, viewer.getLinks()];
    const lines = await record.take('navigate end', 'links', 'sequence');
    let told: unknown = null;
    viewer.on('view', ({ imageId, lngLat }) => (told = [imageId, lngLat]));
    viewer.setOptions({ provider: bench.part('lane') });
    while (!told) await bench.wait(10);
    return { kept, lines, told, after: [viewer.getImage(), viewer.getState().imageId, await viewer.getSequence(), record.lines] };
  },

  async 'calls before the first image that lead nowhere'(bench) {
    const seen: unknown[] = [];
    const calls: ((viewer: Viewer, control: AbortController) => Promise<unknown>)[] = [
      (viewer) => viewer.moveTo({} as never),
      (viewer, control) => (control.abort(), viewer.moveTo(id(9), { signal: control.signal })),
      (viewer, control) => {
        const move = viewer.moveTo(id(9), { signal: control.signal });
        control.abort();
        return move;
      },
      (viewer) => viewer.moveTo(id(9)),
    ];
    for (const call of calls) {
      const record = new Story(bench, bench.open({ image: id(5) }));
      const reached = await outcome(call(record.viewer, new AbortController()));
      seen.push([reached, (await record.take('load sharp')).filter((line) => !line.startsWith('load preview')), record.viewer.getImage()!.id]);
      record.viewer.destroy();
    }
    return seen;
  },

  async 'a move that fails after another provider has come'(bench) {
    const seen: unknown[] = [];
    for (const name of ['main-east', 'lane'] as const) {
      const record = await opened(bench);
      const { viewer } = record;
      viewer.setOptions({ provider: bench.part(name) });
      const reached = await outcome(viewer.moveTo('no-such-image'));
      if (name === 'main-east') await record.take('navigate end', 'links');
      else while (viewer.getImage()) await bench.wait(10);
      const next = await outcome(viewer.step('next'));
      seen.push([reached, viewer.getState().imageId, viewer.getLinks() !== null, next, record.lines.filter((line) => /error|cancel/.test(line))]);
      viewer.destroy();
    }
    return seen;
  },

  async 'another provider that does not answer'(bench) {
    const record = await opened(bench);
    const { viewer } = record;
    const provider = bench.part('main-east');
    const { getImage } = provider;
    let isOut = true;
    provider.getImage = async (...request) => {
      if (isOut) throw new Error('out of order');
      return getImage(...request);
    };
    viewer.setOptions({ provider });
    const lines = await record.take('error');
    const left = viewer.getImage();
    isOut = false;
    return [lines, left, await outcome(viewer.moveTo(id(5)))];
  },

  async 'functions of the host that throw'(bench) {
    const fail = (): never => {
      throw null;
    };
    const { viewer } = await opened(bench, { describe: fail });
    viewer.setOptions({ onShare: fail, shareUrl: fail, onFullscreen: fail } as ViewerOptions);
    viewer.provider.permalink = fail;
    const outcomes = [await outcome(viewer.share()), await outcome(viewer.share(null as never)), await outcome(viewer.setFullscreen(true)), viewer.getState().fullscreen];
    await viewer.setFullscreen(false);
    const step = await outcome(viewer.step('next'));
    return [...outcomes, step];
  },

  async 'what is handed over to the host'(bench) {
    const { viewer, lines } = await opened(bench, { label: 'Harbour' });
    const given: unknown[] = [];
    viewer.setOptions({
      onShare: (payload) => given.push(payload),
      onFullscreen: (active: boolean) => given.push(active),
      shareUrl: ({ imageId }: { imageId: string | null }) => `https://host.example/i/${imageId}`,
    } as ViewerOptions);
    const { share, fullscreen } = viewer.getCapabilities();
    const shared = await viewer.share();
    await viewer.setFullscreen(true);
    const { fullscreen: on } = viewer.getState();
    await viewer.setFullscreen(false);
    viewer.setOptions({ onShare: undefined, onFullscreen: undefined } as ViewerOptions);
    return { given, share, fullscreen, shared, on, lines };
  },

  async 'corrections of the pose'(bench) {
    const { viewer } = await opened(bench);
    const pose = (): unknown[] => {
      const { bearing, tier } = viewer.getImage()!.pose;
      return [round(bearing!), tier, round(viewer.getView().yaw)];
    };
    const before = pose();
    viewer.setPoseCorrection({ sequenceId: street.id, mountOffset: 90 });
    const turned = pose();
    viewer.setPoseCorrection({ imageId: id(5), bearing: 10 });
    const stated = pose();
    const known = viewer.getPoseCorrections();
    viewer.removePoseCorrection({ imageId: id(5) });
    viewer.removePoseCorrection({ sequenceId: street.id });
    return { before, turned, stated, known, after: pose(), left: viewer.getPoseCorrections() };
  },

  async 'a poster'(bench) {
    const record = new Story(bench, bench.open({ image: id(5), start: 'poster' }));
    const { viewer } = record;
    const waiting = await record.take(`image null ${id(5)}`);
    await bench.wait(100);
    const quiet = [...record.lines];
    viewer.start();
    return { waiting, quiet, started: await record.take('load sharp') };
  },

  async 'the end'(bench) {
    const record = await opened(bench);
    const { viewer } = record;
    const pending = [viewer.moveTo(id(9)), viewer.setView({ bearing: 0 }, { duration: 5000 })].map(outcome);
    viewer.on('destroy', () => viewer.destroy());
    const last = viewer.getState();
    viewer.destroy();
    const late = [viewer.moveTo(id(10)), viewer.step('next'), viewer.setView({ fov: 50 }), viewer.lookAt([0, 0]), viewer.getSequence(), viewer.share(), viewer.snapshot(), viewer.setFullscreen(true)];
    viewer.play();
    viewer.zoomIn();
    viewer.setOptions({ theme: 'dark' });
    await bench.wait(50);
    return {
      pending: await Promise.all(pending),
      late: await Promise.all(late.map(outcome)),
      same: JSON.stringify(viewer.getState()) === JSON.stringify(last),
      image: viewer.getImage()!.id,
      lines: record.lines.slice(-1),
    };
  },
};
