// The view of a viewer: where it looks, how it moves and how far it may go. Input and the public
// methods change it, the renderer asks for it once per frame and moves it on.

import { RAD, clamp, lerpBearing, signedDiff, wrap360 } from '../../shared/angles.ts';
import { ViewerError } from '../../shared/errors.ts';
import type { AnimationOptions, PoseTier, View, ViewEvent, ViewState, ViewTarget } from '../../types/index.ts';
import type { ViewController } from '../internal.ts';
import { apply, basis, bearingPitch } from './mat3.ts';
import { fieldOfView, lens, planetAt, smooth, unproject } from './projection.ts';
import type { Lens } from './projection.ts';

/** The widest field of view a method can ask for; gestures end at `maxFov`. */
const WIDEST = 320;
/** Time constant of the inertia after a release, ms. */
const FADE = 325;
/** Below this speed inertia ends, CSS px per ms. */
const CRAWL = 0.01;
/** A gesture without input for this long is over, ms. */
export const REST = 150;

type Frame = Pick<ViewState, 'fov' | 'width' | 'height'> & { flat?: boolean | undefined };
type Limits = Parameters<ViewController['setLimits']>[0];
type Reason = ViewEvent['reason'];

/** The lens that shows a view. Whatever is drawn over the picture has to use it as well. */
export const viewLens = ({ fov, width, height, flat }: Frame): Lens => lens(fov, width || 1, height || 1, flat ? 0 : planetAt(fov));

/** CSS pixels per radian at the centre of the view. */
export const screenDensity = (view: Frame): number => {
  const { sx, sy } = viewLens(view);
  return Math.max(view.width, view.height, 1) / 2 / Math.max(sx, sy);
};

/** World direction, as bearing and pitch, through a point of the view. */
const lookThrough = (view: View & Frame, x: number, y: number): [bearing: number, pitch: number] =>
  bearingPitch(apply(basis(view.bearing, view.pitch), rayAt(view, x, y)));

/** View-space direction through a point in CSS pixels from the top left corner. Without a size there is only the centre. */
export const rayAt = (view: Frame, x: number, y: number): [number, number, number] =>
  unproject(viewLens(view), view.width && (2 * x) / view.width - 1, view.height && 1 - (2 * y) / view.height);

/** The smallest field of view that opens at least `across` and `down` degrees. */
export function fovToFit(frame: Omit<Frame, 'fov'>, across: number, down = 0): number {
  let low = 1;
  let high = frame.flat ? 179 : WIDEST;
  for (let i = 0; i < 40; i++) {
    const fov = (low + high) / 2;
    const [h, v] = fieldOfView(viewLens({ ...frame, fov }));
    if (h < across || v < down) low = fov;
    else high = fov;
  }
  return high;
}

/** What the view has to know about the image it looks into. */
export interface ViewImage {
  /** Bearing of the image centre; 0 at tier 'none', where bearings are relative to the image. */
  bearing: number;
  tier: PoseTier;
  /** Stored pixels per radian at the image centre; 0 = no limit. */
  density: number;
  flat: boolean;
}

export interface ViewModel extends ViewController {
  /** Size in CSS pixels, drawing-buffer pixels per CSS pixel at full scale, and the scale in use. */
  setFrame(width: number, height: number, pixelRatio: number, scale: number): void;
  setImage(image: ViewImage): void;
  /** Goes to a view at once. What is moving goes on only when the reason is a new size. */
  jump(target: ViewTarget, reason: Reason): void;
  /** Moves on by `dt` ms. True while the view is moving. */
  tick(dt: number): boolean;
  /** What to tell about the changes since the last call; null when there were none. */
  changes(): Pick<ViewEvent, 'reason' | 'moving'> | null;
}

interface Run {
  step(dt: number): boolean;
  end(error?: ViewerError): void;
}

/** `wake` is called when the view needs frames, `calm` tells whether motion is unwanted. */
export function createView(wake: () => void, calm: () => boolean): ViewModel {
  let view: View = { bearing: 0, pitch: 0, fov: 100 };
  let image: ViewImage = { bearing: 0, tier: 'none', density: 0, flat: false };
  let limits: Limits = { minFov: 10, maxFov: 120, maxScale: 3 };
  let width = 0;
  let height = 0;
  let ratio = 1;
  let scale = 1;
  let run: Run | null = null;
  let moving = false;
  /** Time since the frame of the latest gesture, ms; negative until that frame. */
  let still = 0;
  let change: Reason | null = null;

  const range = (): [min: number, max: number] => {
    const { minFov, maxFov, maxScale } = limits;
    const half = (Math.max(width, height) * ratio) / 2;
    const sharp = image.density ? (2 * Math.atan(half / (maxScale * image.density))) / RAD : 0;
    return [Math.min(Math.max(minFov, sharp), maxFov), maxFov];
  };

  const yawOf = (bearing: number): number => {
    const yaw = signedDiff(image.bearing, bearing);
    return yaw === -180 ? 180 : yaw;
  };

  const frame = (): View & Frame => ({ ...view, width, height, flat: image.flat });

  /** A target in full, within the limits. `widest` is the upper one for the field of view. */
  const aim = (target: ViewTarget, widest: number): View => {
    const [min, max] = range();
    const fov = target.fov ?? (target.hfov === undefined ? view.fov : fovToFit(frame(), target.hfov));
    let bearing = wrap360(target.bearing ?? view.bearing);
    if (limits.yaw) {
      const [from, to] = limits.yaw;
      const open = to - from;
      const past = wrap360(yawOf(bearing) - from) - open;
      // Outside: back to the nearer end.
      if (past > 0) bearing = wrap360(image.bearing + (past < (360 - open) / 2 ? to : from));
    }
    return {
      bearing,
      pitch: clamp(target.pitch ?? view.pitch, ...(limits.pitch ?? [-90, 90])),
      fov: clamp(fov, min, Math.max(max, widest)),
    };
  };

  /** The limit for methods. A flat photo has nothing to show beyond its own. */
  const widest = (): number => (limits.yaw ? 0 : WIDEST);

  /** Of several reasons in one frame, a new image or size explains the others. */
  const note = (reason: Reason): void => {
    if (change !== 'image' && change !== 'resize') change = reason;
  };

  const put = (next: View, reason: Reason): void => {
    if (next.bearing === view.bearing && next.pitch === view.pitch && next.fov === view.fov) return;
    view = next;
    note(reason);
    wake();
  };

  const settle = (reason: Reason): void => {
    if (!moving) return;
    change ||= reason;
    moving = false;
    wake();
  };

  const stop = (): void => {
    const ended = run;
    run = null;
    still = 0;
    ended?.end(new ViewerError('superseded'));
  };

  const start = (next: Run): void => {
    run = next;
    moving = true;
    wake();
  };

  const gesture = (target: ViewTarget): void => {
    moving = true;
    still = -1;
    put(aim(target, view.fov), 'user');
    wake();
  };

  const pan = (dx: number, dy: number): void => {
    const turn = 1 / screenDensity(frame()) / RAD;
    // The picture keeps up with the pointer at the centre; near the poles that would be a spin.
    const across = Math.max(Math.cos(view.pitch * RAD), 0.3);
    gesture({ bearing: view.bearing - (dx * turn) / across, pitch: view.pitch + dy * turn });
  };

  const self: ViewModel = {
    getView() {
      const [minFov, maxFov] = range();
      const [hfov, vfov] = fieldOfView(viewLens(frame()));
      return {
        ...view,
        hfov,
        vfov,
        yaw: yawOf(view.bearing),
        minFov,
        maxFov,
        width,
        height,
        pixelRatio: ratio * scale,
        flat: image.flat,
        bearingAccuracy: image.tier,
      };
    },
    panBy(dx, dy) {
      stop();
      pan(dx, dy);
    },
    zoomAt(factor, x, y) {
      stop();
      const before = frame();
      const [min, max] = range();
      const fov = clamp(view.fov * factor, min, Math.max(max, view.fov));
      // The direction under the point stays under it: solve for the pitch, then for the bearing.
      const [bearing, pitch] = lookThrough(before, x, y);
      const ray = rayAt({ ...before, fov }, x, y);
      const lift = Math.atan2(ray[1], ray[2]);
      const reach = Math.asin(clamp(Math.sin(pitch * RAD) / Math.hypot(ray[1], ray[2]), -1, 1));
      const near = [reach, Math.PI - reach].map((a) => signedDiff(0, (a - lift) / RAD));
      const tilt = Math.abs(near[0]! - view.pitch) <= Math.abs(near[1]! - view.pitch) ? near[0]! : near[1]!;
      const ahead = ray[2] * Math.cos(tilt * RAD) - ray[1] * Math.sin(tilt * RAD);
      gesture({ fov, pitch: tilt, bearing: bearing - Math.atan2(ray[0], ahead) / RAD });
    },
    animateTo(target, { duration = 0, signal } = {}) {
      stop();
      const to = aim(target, widest());
      const now = !(duration > 0) || calm() || !width;
      if (now && !signal?.aborted) self.jump(target, 'api');
      const from = view;
      let time = 0;
      const done = new Promise<void>((resolve, reject) => {
        if (signal?.aborted) return reject(new ViewerError('aborted'));
        if (now) return resolve();
        const abort = (): void => {
          if (run !== own) return;
          run = null;
          own.end(new ViewerError('aborted'));
          settle('animation');
        };
        const own: Run = {
          step(dt) {
            time += dt;
            const t = Math.min(1, time / duration);
            const k = smooth(t);
            const next =
              t < 1
                ? {
                    bearing: lerpBearing(from.bearing, to.bearing, k),
                    pitch: from.pitch + (to.pitch - from.pitch) * k,
                    fov: from.fov * (to.fov / from.fov) ** k,
                  }
                : to;
            put(next, 'animation');
            return t < 1;
          },
          end(error) {
            signal?.removeEventListener('abort', abort);
            if (error) reject(error);
            else resolve();
          },
        };
        signal?.addEventListener('abort', abort);
        start(own);
      });
      done.catch(() => {});
      return done;
    },
    fling(vx, vy) {
      stop();
      if (calm() || Math.hypot(vx, vy) < CRAWL) return settle('user');
      start({
        step(dt) {
          const left = Math.exp(-dt / FADE);
          pan(vx * FADE * (1 - left), vy * FADE * (1 - left));
          vx *= left;
          vy *= left;
          return Math.hypot(vx, vy) > CRAWL;
        },
        end() {},
      });
    },
    stop,
    setLimits(next) {
      limits = next;
      put(aim({}, limits.yaw ? 0 : view.fov), 'api');
    },
    setFrame(...frame) {
      const same = frame[0] === width && frame[1] === height && frame[2] === ratio;
      [width, height, ratio, scale] = frame;
      if (same) return;
      view = aim({}, view.fov);
      note('resize');
    },
    setImage(next) {
      image = next;
      change = 'image';
      wake();
    },
    jump(target, reason) {
      if (reason !== 'resize') {
        stop();
        settle(reason);
      }
      put(aim(target, widest()), reason);
    },
    tick(dt) {
      if (run) {
        const { step, end } = run;
        if (!step(dt)) {
          run = null;
          settle('user');
          end();
        }
      } else if (moving && (still = still < 0 ? 0 : still + dt) >= REST) settle('user');
      return moving;
    },
    changes() {
      const reason = change;
      change = null;
      return reason && { reason, moving };
    },
  };
  return self;
}
