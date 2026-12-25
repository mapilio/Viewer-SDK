// What the documents of the Mapilio API say, in the terms of the viewer.
//
// Two names mean different things on the two sides: `bearing` is the direction of travel in a document and the
// direction of the image centre in a pose. The mount offset has the same sign on both: the angle from the image
// centre to the direction of travel, clockwise.

import { isRelated } from '../../shared/levels.ts';
import type { Alternate, Detection, ImageLevel, ImageSource, ImageStub, LinkKind, LngLat, NavLink, Pose, Projection, ProviderNode } from '../../types/index.ts';
import { isPanorama } from '../node.ts';
import { cameraOf, poseOf } from '../static/stated.ts';

/** Null stands for what the server does not know. */
type Maybe<T> = T | null;

interface Point {
  coordinates: LngLat;
}

interface Camera {
  projection: Maybe<string>;
  width: number;
  height: number;
  hfov: Maybe<number>;
  make: Maybe<string>;
  model: Maybe<string>;
}

interface Contributor {
  id: number;
  name: Maybe<string>;
}

interface Attribution {
  contributor: Contributor;
  licence: Maybe<{ id: string; name: string; url: string }>;
  source: Maybe<{ name: string; contributor: string }>;
}

interface Target {
  id: number;
  distance: number;
  projection: Maybe<string>;
  captured_at: Maybe<string>;
}

/** The document of an image. */
export interface NodeDocument {
  id: number;
  sequence: { id: string; index: number; count: number };
  captured_at: Maybe<string>;
  captured_at_basis: string;
  geometry: Point;
  pose: {
    bearing: Maybe<number>;
    image_yaw: Maybe<number>;
    image_yaw_source: Maybe<string>;
    mount_offset: Maybe<number>;
    pitch: Maybe<number>;
    roll: Maybe<number>;
    camera_height: Maybe<number>;
    camera_height_source: Maybe<string>;
    quality: string;
  };
  camera: Camera;
  image: {
    version: string;
    formats: string[];
    placeholder: Maybe<NonNullable<ImageSource['placeholder']>>;
    thumb: string;
    levels: { width: number; height: number; cols: number; rows: number; tile_width: number; tile_height: number; url: string }[];
  };
  attribution: Attribution;
  detection_count: Maybe<number>;
  links?: (Target & { type: string; bearing: number })[];
  alternates?: { images: (Target & { direction: string })[] }[];
  alternates_has_more?: boolean;
}

/** What a row of a search and a row of a sequence have in common. */
interface Row {
  id: number;
  captured_at: Maybe<string>;
  geometry: Point;
  image_yaw: Maybe<number>;
}

export interface SearchRow extends Row {
  sequence: { id: string; index: number };
  projection: Maybe<string>;
}

export interface SequencePage {
  sequence: { id: string; camera: Camera; attribution: Attribution };
  images: (Row & { index: number; camera?: Camera; attribution?: Attribution })[];
}

export interface DetectionRow extends Pick<Detection, 'key' | 'class' | 'box' | 'score' | 'confidence'> {
  object_id: number;
  position: Maybe<{ lon: number; lat: number; quality: string }>;
}

/** An image with what the document says about the ways on. */
export interface Answer {
  node: ProviderNode;
  /** Missing where the document was asked for without them. */
  alternates?: Alternate[];
  alternatesHasMore?: boolean;
}

const KINDS = /^(next|prev|continue|branch)$/;

/** A projection that is not known is shown flat. */
const projectionOf = (name: Maybe<string>): Projection => (name === 'equirectangular' ? name : 'perspective');

/** The server leaves the projection of small 2:1 pictures open. */
const isAround = ({ projection, width, height, hfov }: Camera): boolean =>
  projection === null ? isPanorama(`${width}x${height}`, hfov) : projection === 'equirectangular';

function sourceOf({ id, camera: { width, height }, image }: NodeDocument, credentials: RequestCredentials): ImageSource {
  const { version, formats, placeholder, thumb } = image;
  const levels: ImageLevel[] = [];
  let finer = 0;
  // Finest first. A grid that does not halve into the next one is left out.
  for (const { width, height, cols, rows, tile_width: tileWidth, tile_height: tileHeight, url } of [...image.levels].reverse()) {
    const isGrid = cols * rows > 1;
    if (isGrid && finer && !isRelated(width, finer)) continue;
    if (isGrid) finer = width;
    levels.unshift({ width, height, url: url.replace('{format}', formats[0]!), ...(isGrid && { tileWidth, tileHeight, cols, rows }) });
  }
  return { key: `${id}/${version}`, width, height, levels, poster: thumb, credentials, ...(placeholder && { placeholder }) };
}

const targetOf = ({ id, distance, projection, captured_at: capturedAt }: Target) => ({
  imageId: String(id),
  distance,
  projection: projectionOf(projection),
  capturedAt,
});

export function readNode(document: NodeDocument, credentials: RequestCredentials): Answer {
  const { id, sequence, geometry, pose, camera, attribution, detection_count: detectionCount, captured_at_basis: basis } = document;
  const { contributor, licence, source } = attribution;
  const { make, model } = camera;
  const { image_yaw_source: yawSource, quality } = pose;
  // Where something is in a picture of another projection nobody can tell, so its direction is of no use.
  const isKnown = /^(equirectangular|perspective|null)$/.test(String(camera.projection));
  const yaw = isKnown ? pose.image_yaw : null;
  const panorama = isAround(camera);
  const node: ProviderNode = {
    id: String(id),
    lngLat: geometry.coordinates,
    capturedAt: document.captured_at,
    capturedAtBasis: basis === 'utc' || basis === 'local' ? basis : 'unknown',
    camera: cameraOf(panorama, camera.width, camera.height, isKnown && camera.hfov, 'stored'),
    pose: {
      ...poseOf(yaw, panorama, pose.camera_height),
      ...(yaw !== null && { bearingSource: yawSource === 'measured' || yawSource === 'direct' ? yawSource : 'travel' }),
      travelBearing: pose.bearing,
      mountOffset: pose.mount_offset ?? 0,
      pitch: pose.pitch ?? 0,
      roll: pose.roll ?? 0,
      cameraHeightSource: pose.camera_height_source === 'measured' ? 'measured' : 'assumed',
      grade: /^[A-D]$/.test(quality) ? (quality as Pose['grade']) : 'D',
    },
    source: sourceOf(document, credentials),
    sequence: { id: sequence.id, frame: sequence.index, count: sequence.count },
    contributor: { id: String(contributor.id), ...(contributor.name && { name: contributor.name }) },
    ...((make || model) && { device: { ...(make && { make }), ...(model && { model }) } }),
    ...(licence && { license: { id: licence.id, name: licence.name, url: licence.url } }),
    // Imported pictures name their first author and where they come from.
    ...(source && { attribution: `${source.contributor}, ${source.name}` }),
    ...(detectionCount !== null && { detectionCount }),
    links: (document.links ?? [])
      .filter(({ type }) => KINDS.test(type))
      .map((link): NavLink => {
        const kind = link.type as LinkKind;
        // Of the other links the document does not say where they lead.
        return { ...targetOf(link), kind, bearing: link.bearing, ...(/next|prev/.test(kind) && { sequenceId: sequence.id }) };
      }),
    raw: document,
  };
  if (!document.alternates) return { node };
  const alternates = document.alternates.flatMap(({ images }) =>
    images.map((image): Alternate => ({ ...targetOf(image), sameDirection: image.direction === 'same', sequenceId: null })),
  );
  return { node, alternates, alternatesHasMore: !!document.alternates_has_more };
}

const stubOf = (row: Row, sequenceId: string, frame: number, projection: Projection): ImageStub => ({
  id: String(row.id),
  lngLat: row.geometry.coordinates,
  sequenceId,
  frame,
  capturedAt: row.captured_at,
  projection,
  heading: row.image_yaw,
  raw: row,
});

export const readRow = (row: SearchRow): ImageStub => stubOf(row, row.sequence.id, row.sequence.index, projectionOf(row.projection));

/** What is the same for all frames is said once, for the sequence. */
export const readFrames = ({ sequence, images }: SequencePage): ImageStub[] =>
  images.map((row) => ({
    ...stubOf(row, sequence.id, row.index, isAround(row.camera ?? sequence.camera) ? 'equirectangular' : 'perspective'),
    contributorId: String((row.attribution ?? sequence.attribution).contributor.id),
  }));

export const readDetection = ({ key, class: code, box, score, confidence, object_id: objectId, position }: DetectionRow): Detection => ({
  key,
  class: code,
  box,
  score,
  confidence,
  objectId: String(objectId),
  ...(position && { position: { lngLat: [position.lon, position.lat], quality: position.quality } }),
});
