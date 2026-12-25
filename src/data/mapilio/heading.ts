import type { HeadingClass } from '../../nav/heading.ts';
import { assumedHeight } from '../../shared/camera.ts';
import type { ProviderNode } from '../../types/index.ts';

/** The pose of an image from its stored heading, the direction of its track and the class of its sequence. */
export function poseOf(heading: number | null, track: number | null, kind: HeadingClass, panorama: boolean): ProviderNode['pose'] {
  const direct = kind === 'direct' && heading !== null;
  // The heading stands in for a missing track, unless it says where the camera points.
  const travelBearing = track ?? (kind === 'direct' ? null : heading);
  const bearing = direct ? heading : travelBearing;
  return {
    bearing,
    bearingSource: direct ? 'direct' : bearing === null ? 'none' : 'travel',
    travelBearing,
    mountOffset: 0,
    pitch: 0,
    roll: 0,
    cameraHeight: assumedHeight(panorama),
    cameraHeightSource: 'assumed',
    hiddenBelow: 0,
    hiddenBelowSource: 'assumed',
    // Panoramas are taken to face the way they travel, which not all of them do.
    grade: direct || (kind === 'travel' && !panorama) ? 'C' : 'D',
  };
}
