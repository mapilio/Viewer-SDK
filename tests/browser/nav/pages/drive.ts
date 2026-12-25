import { mapilio } from '../../../../src/data/mapilio/provider.ts';
import type { PlaybackSpeed, ViewerOptions } from '../../../../src/types/index.ts';
import { Viewer } from '../../../../src/viewer/viewer.ts';

/** Seconds that are left out at the start, and seconds that count. */
const [LEAD, SPAN] = [2000, 10_000];
const REST = 2500;

export interface Drive {
  /** Metres per second. */
  speed: number;
  /** Images per second. */
  images: number;
  /** Part of the time spent waiting for an image. */
  waiting: number;
  /** The longest that an image was on screen, ms. */
  longest: number;
  /** When the measured part began and ended, as Date.now(). */
  from: number;
  to: number;
}

const wait = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/** Plays along a road whose images are `step` metres apart, from a host that is treated as the public one. */
async function drive(origin: string, first: number, step: number, speed: PlaybackSpeed, more: ViewerOptions = {}): Promise<Drive> {
  const provider = mapilio({ tileUrl: `${origin}/map/{x}/{y}/{z}`, wfsUrl: `${origin}/mapilio/ows`, imageHost: origin });
  const { getImage } = provider;
  provider.getImage = async (...args) => {
    const node = await getImage(...args);
    return { ...node, source: { ...node.source!, throttled: true, maxConcurrent: 3 } };
  };
  const viewer = new Viewer({ container: 'photo', provider, image: String(first), ui: 'none', ...more });
  await new Promise<void>((resolve) => viewer.on('load', ({ stage }) => stage === 'sharp' && resolve()));
  await wait(REST);
  const seen: { at: number; place: number }[] = [];
  const waits: [from: number, to: number][] = [];
  viewer.on('image', ({ image }) => seen.push({ at: performance.now(), place: (Number(image.id) - first) * step }));
  viewer.on('playback', ({ buffering }) => {
    const now = performance.now();
    if (buffering) waits.push([now, Infinity]);
    else if (waits.length) waits[waits.length - 1]![1] = Math.min(now, waits[waits.length - 1]![1]);
  });
  viewer.play({ speed });
  await wait(LEAD);
  const [start, from] = [performance.now(), Date.now()];
  await wait(SPAN);
  const [end, to] = [performance.now(), Date.now()];
  const measured = seen.filter(({ at }) => at >= start);
  const [a, b] = [measured[0]!, measured[measured.length - 1]!];
  const lost = waits.reduce((sum, [begin, over]) => sum + Math.max(0, Math.min(over, end) - Math.max(begin, start)), 0);
  viewer.destroy();
  return {
    speed: ((b.place - a.place) / (b.at - a.at)) * 1000,
    images: measured.length / (SPAN / 1000),
    waiting: lost / SPAN,
    longest: Math.max(...measured.slice(1).map(({ at }, i) => at - measured[i]!.at)),
    from,
    to,
  };
}

declare global {
  interface Window {
    drive: typeof drive;
  }
}
window.drive = drive;
