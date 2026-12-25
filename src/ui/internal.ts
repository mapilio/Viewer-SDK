// Contract between the default interface and the viewer it belongs to. Nothing here is exported from a package entry.

import type { I18n } from '../shared/i18n.ts';
import type { Room } from '../shared/room.ts';
import type { BlurArea, DetectionsLayer, ImageId, ImageNode, LinkRequest, MoveOptions, MoveTarget, NavigateEvent, ScreenPoint, StepDirection, ViewerError } from '../types/index.ts';

/** One statement of the attribution line. */
export interface AttributionPart {
  /** 'provider': where the image comes from; its link leads to the page of the image. */
  kind: 'provider' | 'date' | 'license' | 'contributor';
  text: string;
  /** Always https. */
  url?: string;
}

export interface Attribution {
  parts: readonly AttributionPart[];
  /** All of it on one line. */
  text: string;
}

/** What the interface gets from its viewer on top of the public API. */
export interface UiHost {
  /** Texts in the language and the units of the viewer. Another object after either has changed. */
  texts(): I18n;
  /** Only the preview shows, and everything else waits for start(). */
  waiting(): boolean;
  attribution(): Attribution;
  /** Playback has a way on from the image. */
  canPlay(): boolean;
  /** Calls back when the attribution or waiting() changes, also when the name of a contributor arrives late. */
  onChange(cb: () => void): () => void;
  /** What to tell a visitor about a move that failed; null where there is nothing to tell. The live region says the same. */
  errorText(error: ViewerError): string | null;
  /** A press at this pitch means a place on the ground, as far out as one can point. */
  onGround(pitch: number): boolean;
  /** Calls back with a few words worth showing for a moment. The live region says the same. */
  onNote(cb: (text: string) => void): () => void;
  /** A layer with what the provider has found in the images. */
  createDetections(): DetectionsLayer;
  /** Asks once more for the image that was asked for last. */
  retry(): void;
  /** Moves under the name of what caused them: 'control' or 'timetravel'. */
  moveTo(target: MoveTarget, options: MoveOptions, cause: NavigateEvent['cause']): Promise<ImageNode>;
  step(direction: StepDirection, options: MoveOptions, cause: NavigateEvent['cause']): Promise<ImageNode | null>;
  /** Tells the picture where its arrows may lie. To be called again whenever the controls take another place. */
  setRoom(room: Room | null): void;
  /** Opens a link in a new browsing context, or hands it to the host of the viewer. */
  open(link: LinkRequest): void;
  /** Hands the shown image to the report hook, or opens the report page. */
  report(): void;
  /** Hands every press on the picture to `take`: none leads anywhere until this is called with null. */
  seize(take: ((point: ScreenPoint) => void) | null): void;
  /** Where a point of the screen is in the stored image, also beyond the edges of either. Null behind a flat photo. */
  imagePoint(point: ScreenPoint): [u: number, v: number] | null;
  /** The picture of the view alone, drawn anew in this size, or a smaller one where memory is short. Rejects while there is none. */
  readPixels(width: number, height: number): Promise<ImageData>;
  /** Places that were sent, by image, as lines around them. Nothing walks or fades between such a photo and another one. */
  readonly blurred: Map<ImageId | undefined, [u: number, v: number][][]>;
  /** Asks the application or the provider to blur these places of the shown image. */
  requestBlur(areas: BlurArea[]): Promise<void>;
}
