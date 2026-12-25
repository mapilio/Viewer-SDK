// How far the pose of an image can be trusted, and what the viewer may do with it.

import { angleDiff, RAD, wrap360 } from '../shared/angles.ts';
import { assumedHeight, cameraFor } from '../shared/camera.ts';
import { metresBetween } from '../shared/local.ts';
import type { CameraModel, ImageId, ImageNode, ImageSource, ImageStub, Pose, PoseCorrection, PoseTier, ProviderNode } from '../types/index.ts';
import type { DrawnNode, PosedNode } from './internal.ts';
import { median } from './nav2.ts';

const BY_GRADE = { A: 'exact', B: 'exact', C: 'approximate', D: 'assumed' } as const;
const BY_SOURCE = { measured: 'exact', direct: 'approximate', travel: 'assumed', none: 'none' } as const;

/** `stated`: the host gave the direction of the image. */
export function resolveTier({ bearing, grade, bearingSource }: Omit<Pose, 'tier'>, stated = false): PoseTier {
  if (bearing === null) return 'none';
  if (stated) return 'approximate';
  return grade ? BY_GRADE[grade] : BY_SOURCE[bearingSource];
}

/** The field of view of a flat photo is often a guess, and then nobody can tell where in it the ground is. */
const seesGround = (camera: CameraModel | undefined): boolean =>
  !!camera && (camera.projection === 'equirectangular' || camera.hfovSource === 'measured' || camera.hfovSource === 'table');

/** Radius of the ground that is known to be hidden by the carrier of the camera, in metres. */
export const hiddenRadius = ({ cameraHeight, hiddenBelow, hiddenBelowSource }: Pose): number =>
  hiddenBelow > 0 && hiddenBelowSource !== 'assumed' ? cameraHeight / Math.tan(hiddenBelow * RAD) : 0;

/** Speed of a sequence is taken over so many seconds, because many records are only good to a whole one. */
const WINDOW = 3;
/**
 * Metres per second from which a sequence was taken from a vehicle, and metres between its frames where nobody knows
 * when they were taken. Both cars and people take one every 3 m. That counts as a vehicle: an arrow too far away for a
 * person still lies on the road, one too near for a car lies on its roof.
 */
const VEHICLE = [3, 2.5] as const;
/** Metres of ground that a vehicle hides in a flat photo and in a panorama, and that a person does. */
const HIDES = [4, 9, 1.5] as const;
/**
 * Half as wide as a wide lens sees at a distance of 1. Where the field of view of a photo is a guess, the photo may be
 * of such a lens. Its dashboard ends higher up in the picture than the guess has it.
 */
const WIDE = 1.09;

/**
 * Whether the frames of a sequence were taken from a vehicle; null while nobody can tell. It goes by the faster quarter
 * of them, so that neither a stop at a light nor a position that jumps changes it.
 */
export function isDriven(frames: readonly Pick<ImageStub, 'lngLat' | 'capturedAt'>[]): boolean | null {
  const timed = frames.map(({ lngLat, capturedAt }) => ({ lngLat, time: Date.parse(capturedAt ?? '') / 1000 })).filter(({ time }) => time);
  const speeds: number[] = [];
  let to = 0;
  timed.forEach(({ lngLat, time }, i) => {
    // Of frames with the same time, which may cover a minute, the first is the one it is true of.
    if (timed[i - 1]?.time === time) return;
    while (timed[to] && timed[to]!.time - time < WINDOW) to++;
    const end = timed[to];
    if (end) speeds.push(metresBetween(lngLat, end.lngLat) / (end.time - time));
  });
  if (speeds.length) return speeds.sort((a, b) => a - b)[Math.floor(speeds.length * 0.75)]! >= VEHICLE[0];
  const steps = frames.slice(1).map(({ lngLat }, i) => metresBetween(frames[i]!.lngLat, lngLat));
  return steps.length ? median(steps) >= VEHICLE[1] : null;
}

/** A node with an estimate of what its carrier hides, where nobody has measured it. */
export function withCarrier<N extends PosedNode>(node: N, driven: boolean | null): N {
  const { camera, pose } = node;
  if (!camera || driven === null || pose.hiddenBelow || pose.hiddenBelowSource === 'measured') return node;
  const flat = camera.projection === 'perspective';
  let radius = HIDES[driven ? +!flat : 2]!;
  if (driven && flat && !seesGround(camera)) radius *= Math.max(1, WIDE / Math.tan((camera.hfov * RAD) / 2));
  return { ...node, pose: { ...pose, hiddenBelow: Math.atan(pose.cameraHeight / radius) / RAD, hiddenBelowSource: 'assumed' } };
}

/** A node whose picture is known in full. */
export type WholeNode = ProviderNode & Pick<ImageNode, 'camera' | 'source'>;

/**
 * A node with the size of its picture, which is known once the file is decoded. A provider that did not know it has
 * described the pose of a flat photo. A panorama stands higher, and is only taken to face the way it travels.
 */
export function complete(node: ProviderNode, found: ImageSource): WholeNode {
  const { camera, source = found, pose } = node;
  if (camera) return { ...node, camera, source };
  const known = cameraFor(node, source);
  const panorama = known.projection === 'equirectangular';
  return {
    ...node,
    camera: known,
    source,
    pose: {
      ...pose,
      ...(pose.cameraHeightSource === 'assumed' && { cameraHeight: assumedHeight(panorama) }),
      ...(panorama && pose.bearingSource === 'travel' && pose.grade === 'C' && { grade: 'D' }),
    },
  };
}

/** Whether markers and clicks go by bearing, and whether they go by place on the ground as well. */
export function poseFeatures({ pose, camera }: PosedNode): { directions: boolean; ground: boolean } {
  const directions = pose.tier !== 'none';
  return { directions, ground: directions && seesGround(camera) };
}

/** Whether the camera may walk so many metres along the sequence from one image to another. */
export const canWalk = (a: ImageNode, b: PosedNode, distance: number): boolean =>
  distance >= 1.5 &&
  distance <= 25 &&
  a.camera.projection === b.camera?.projection &&
  [a, b].every(({ pose }) => pose.tier !== 'none' && pose.travelBearing !== null);

/** Metres between two frames of a sequence from which something is missing there. */
export const BREAK = 60;

/** Whether a sequence leads from one of its frames to another without a break. */
export function isConnected(frames: readonly ImageStub[], ...ends: [ImageId, ImageId]): boolean {
  const [from, to] = ends.map((end) => frames.findIndex(({ id }) => id === end)).sort((a, b) => a - b) as [number, number];
  return from >= 0 && frames.slice(from + 1, to + 1).every(({ lngLat }, i) => metresBetween(frames[from + i]!.lngLat, lngLat) <= BREAK);
}

/** The corrections for an image as one. What is said about the image wins over what is said about its sequence. */
function correctionFor({ id, sequence }: Pick<ProviderNode, 'id' | 'sequence'>, corrections: readonly PoseCorrection[]): PoseCorrection {
  // A value that is there but undefined says nothing.
  const said = (correction?: PoseCorrection): PoseCorrection =>
    Object.fromEntries(Object.entries(correction ?? {}).filter(([, value]) => value !== undefined));
  const forSequence = corrections.find((c) => c.imageId === undefined && c.sequenceId !== undefined && c.sequenceId === sequence?.id);
  // Hosts give ids as numbers too.
  const forImage = corrections.find((c) => String(c.imageId) === id);
  const merged = { ...said(forSequence), ...said(forImage) };
  // The two ways to give the direction of the image are one statement.
  if (forImage && forImage.mountOffset !== undefined) merged.bearing = forImage.bearing;
  return merged;
}

/** A node as the viewer hands it out: with the corrections of the host, and with its tier. */
export function correctPose<N extends ProviderNode>(node: N, corrections: readonly PoseCorrection[]): Omit<N, 'pose'> & { pose: Pose } {
  const { sequenceId: _, imageId: __, hfov, bearing, ...values } = correctionFor(node, corrections);
  const { mountOffset, cameraHeight } = values;
  const { camera } = node;
  const pose = { ...node.pose, ...values };
  const { travelBearing } = pose;
  if (cameraHeight !== undefined) pose.cameraHeightSource = 'measured';
  if (values.hiddenBelow !== undefined) pose.hiddenBelowSource = 'measured';
  if (bearing !== undefined) {
    pose.bearing = wrap360(bearing);
    pose.bearingSource = 'direct';
  } else if (mountOffset !== undefined && travelBearing !== null) {
    pose.bearing = wrap360(travelBearing - mountOffset);
    pose.bearingSource = 'travel';
  }
  return {
    ...node,
    ...(hfov !== undefined && (camera ? camera.projection === 'perspective' && { camera: { ...camera, hfov, hfovSource: 'measured' } } : { hfov })),
    pose: { ...pose, tier: resolveTier(pose, bearing !== undefined || mountOffset !== undefined) },
  };
}

/**
 * The node as it is drawn. A stored tilt is used where the pose is exact; one that the host states always is. A height
 * that goes by the projection is left to the engine as long as that is not known.
 */
export function levelled<N extends PosedNode>(image: N, corrections: readonly PoseCorrection[]): Omit<N, 'pose'> & Pick<DrawnNode, 'pose'> {
  const { pitch = 0, roll = 0 } = correctionFor(image, corrections);
  const { camera, pose } = image;
  return {
    ...image,
    pose: {
      ...pose,
      ...(pose.tier !== 'exact' && { pitch, roll }),
      ...(!camera && pose.cameraHeightSource === 'assumed' && { cameraHeight: undefined }),
    },
  };
}

/** Whether something in this direction is inside a flat photo, or not far outside. */
export const inPhoto = ({ camera, pose }: ImageNode, bearing: number): boolean =>
  camera.projection === 'equirectangular' || angleDiff(bearing, pose.bearing ?? bearing) <= camera.hfov / 2 + 20;
