// Looking around by turning the device.

import { clamp, signedDiff, wrap360 } from '../shared/angles.ts';
import type { ViewerWindow } from '../shared/env.ts';
import { viewerError } from '../shared/errors.ts';
import type { Capabilities, View } from '../types/index.ts';
import { devicePose } from './motion.ts';
import { isAllowed } from './share.ts';

type Sensor = { requestPermission?(): Promise<'granted' | 'denied'> } | undefined;

type Look = Pick<View, 'bearing' | 'pitch'>;

export interface Motion {
  readonly active: boolean;
  /** False when the user does not allow it, or has changed their mind by then. To be called inside a user gesture. */
  set(active: boolean): Promise<boolean>;
  destroy(): void;
}

const sensorOf = (win: ViewerWindow): Sensor => win.DeviceOrientationEvent as unknown as Sensor;

/** Desktop browsers have the event without a sensor behind it. */
export function motionWay(win: ViewerWindow): Capabilities['motion'] {
  const sensor = sensorOf(win);
  if (!sensor || !win.isSecureContext || !win.navigator.maxTouchPoints || !isAllowed(win, 'gyroscope')) return 'unavailable';
  return sensor.requestPermission ? 'needs-permission' : 'available';
}

/** What is left of the first difference in pitch after each reading, some sixty of which come in a second. */
const EASE = 0.96;

export function createMotion(win: ViewerWindow, look: () => Look, turn: (to: Look) => void, changed: (active: boolean) => void): Motion {
  let active = false;
  /** What was asked for last, which the answer to an earlier call must not undo. */
  let wanted = false;
  /** The view after the last reading. */
  let last: Look | null = null;
  // The compass of a phone is not to be trusted, so the bearing only follows its turns. The horizon is where it is.
  let around = 0;
  let up = 0;

  const read = ({ alpha, beta, gamma }: DeviceOrientationEvent): void => {
    if (alpha === null || beta === null || gamma === null) return;
    const pose = devicePose(alpha, beta, gamma, win.screen.orientation?.angle);
    const { bearing, pitch } = look();
    // Somebody may have turned the view by other means since the last reading.
    around += signedDiff(last ? last.bearing : pose.bearing + around, bearing);
    up = (up + pitch - (last ? last.pitch : pose.pitch + up)) * EASE;
    turn({ bearing: wrap360(pose.bearing + around), pitch: clamp(pose.pitch + up, -90, 90) });
    last = look();
  };

  const set = (next: boolean): void => {
    if (next === active) return;
    active = next;
    last = null;
    around = up = 0;
    win[next ? 'addEventListener' : 'removeEventListener']('deviceorientation', read as EventListener);
    changed(next);
  };

  return {
    get active() {
      return active;
    },
    async set(next) {
      wanted = next;
      if (next && !active) {
        if (motionWay(win) === 'unavailable') throw viewerError('unsupported', 'There is no motion sensor');
        // Asked for before anything else: the browser wants to see the press behind it.
        const answer = await sensorOf(win)!.requestPermission?.().catch(() => 'denied');
        if (answer === 'denied' || !wanted) return false;
      }
      set(next);
      return true;
    },
    destroy() {
      wanted = false;
      set(false);
    },
  };
}
